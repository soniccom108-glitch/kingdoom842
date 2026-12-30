import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import type {
  Customer,
  PendingCloudDeletes,
  PosAppState,
  Product,
  ReceiptTemplate,
  SaleRecord,
  ShiftRecord,
} from '../types/pos';
import { db, handleFirestoreError, OperationType } from './firebaseClient';

const PAGE_SIZE = 200;
const MAX_PAGES = 100; // Up to 20,000 docs per collection safely paginated
const MAX_BATCH_OPS = 400;

export type CloudSyncStatus = 'disconnected' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudReceiptMeta {
  shopName: string;
  phone: string;
  address: string;
  footerNote: string;
  taxNumber: string;
  currency: string;
  primaryDecimals?: number;
  secondaryCurrency?: string;
  secondaryDecimals?: number;
  exchangeRate?: number;
  showDualCurrency?: boolean;
  template: ReceiptTemplate;
  showQr: boolean;
}

export interface CloudRefundRecord {
  saleId: string;
  invoiceNumber: number;
  refundedAt: string;
  reason: string;
  updatedAt?: string;
}

export interface CloudPartialState {
  products: Product[];
  customers: Customer[];
  sales: SaleRecord[];
  shifts: ShiftRecord[];
  refunds?: CloudRefundRecord[];
  truncatedCollections?: string[];
  nextInvoiceNumber: number;
  receiptMeta: CloudReceiptMeta;
  updatedAt?: string;
}

export interface CloudPullResult {
  exists: boolean;
  partialState?: CloudPartialState;
}

interface SnapshotEntry {
  json: string;
  createdAt: Timestamp | null;
  updatedAtMs: number;
}

interface StoreSyncSnapshot {
  uid: string;
  storeJson: string;
  storeCreatedAt: Timestamp | null;
  storeUpdatedAtMs: number;
  products: Map<string, SnapshotEntry>;
  customers: Map<string, SnapshotEntry>;
  sales: Map<string, SnapshotEntry>;
  shifts: Map<string, SnapshotEntry>;
  refunds: Map<string, SnapshotEntry>;
}

let activeSnapshot: StoreSyncSnapshot | null = null;

export function clearCloudSyncCache(): void {
  activeSnapshot = null;
}

export function toSafeDocId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return cleaned || `doc_${Date.now()}`;
}

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val.trim() : fallback;
  return s.slice(0, maxLen);
}

function clampNum(val: unknown, minVal: number, maxVal: number, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(maxVal, Math.max(minVal, n));
}

function validTemplate(val: unknown): ReceiptTemplate {
  return val === '58mm' || val === 'a4' ? val : '80mm';
}

function parseIsoMs(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function timestampToIso(ts: unknown): string | undefined {
  if (ts instanceof Timestamp) {
    try {
      return ts.toDate().toISOString();
    } catch {
      return undefined;
    }
  }
  if (typeof ts === 'string' && !Number.isNaN(Date.parse(ts))) {
    return ts;
  }
  return undefined;
}

export function isTransientCloudError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((error as { message?: unknown })?.message || '').toLowerCase();
  if (
    code.includes('permission-denied') ||
    code.includes('invalid-argument') ||
    code.includes('unauthenticated') ||
    code.includes('failed-precondition')
  ) {
    return false;
  }
  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('resource-exhausted') ||
    code.includes('aborted') ||
    code.includes('internal') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('offline')
  );
}

export async function retryWithBackoff<T>(
  operation: () => Promise<T>,
  options: { maxRetries?: number; baseDelayMs?: number; shouldRetry?: (err: unknown) => boolean } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 350;
  const shouldRetry = options.shouldRetry ?? isTransientCloudError;

  let attempt = 0;
  for (;;) {
    try {
      return await operation();
    } catch (err) {
      attempt++;
      if (attempt > maxRetries || !shouldRetry(err)) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export function buildStoreCloudPayload(ownerId: string, state: PosAppState) {
  const s = state.receiptSettings;
  const base: Record<string, unknown> = {
    ownerId: toSafeDocId(ownerId),
    shopName: clampStr(s.shopName, 80, 'مملكة الغذاء') || 'مملكة الغذاء',
    phone: clampStr(s.phone, 40),
    address: clampStr(s.address, 200),
    footerNote: clampStr(s.footerNote, 300),
    taxNumber: clampStr(s.taxNumber, 60),
    currency: clampStr(s.currency, 12, ''),
    template: validTemplate(s.template),
    showQr: Boolean(s.showQr),
    nextInvoiceNumber: Math.max(1, Math.floor(clampNum(state.nextInvoiceNumber, 1, 100000000, 1))),
  };
  if (typeof s.primaryDecimals === 'number' && Number.isFinite(s.primaryDecimals)) {
    base.primaryDecimals = Math.max(0, Math.min(4, Math.round(s.primaryDecimals)));
  }
  if (typeof s.secondaryCurrency === 'string') {
    base.secondaryCurrency = clampStr(s.secondaryCurrency, 12);
  }
  if (typeof s.secondaryDecimals === 'number' && Number.isFinite(s.secondaryDecimals)) {
    base.secondaryDecimals = Math.max(0, Math.min(4, Math.round(s.secondaryDecimals)));
  }
  if (typeof s.exchangeRate === 'number' && Number.isFinite(s.exchangeRate) && s.exchangeRate > 0) {
    base.exchangeRate = clampNum(s.exchangeRate, 0.000001, 1_000_000_000, 1);
  }
  if (typeof s.showDualCurrency === 'boolean') {
    base.showDualCurrency = s.showDualCurrency;
  }
  return base as {
    ownerId: string;
    shopName: string;
    phone: string;
    address: string;
    footerNote: string;
    taxNumber: string;
    currency: string;
    template: ReceiptTemplate;
    showQr: boolean;
    nextInvoiceNumber: number;
    primaryDecimals?: number;
    secondaryCurrency?: string;
    secondaryDecimals?: number;
    exchangeRate?: number;
    showDualCurrency?: boolean;
  };
}

export function buildProductCloudPayload(ownerId: string, p: Product) {
  return {
    ownerId: toSafeDocId(ownerId),
    name: clampStr(p.name, 120, 'صنف') || 'صنف',
    barcode: clampStr(p.barcode, 64),
    category: clampStr(p.category, 60, 'عام') || 'عام',
    price: clampNum(p.price, 0, 10000000, 0),
    cost: clampNum(p.cost, 0, 10000000, 0),
    stock: clampNum(p.stock, 0, 10000000, 0),
    minStock: clampNum(p.minStock, 0, 10000000, 0),
    unit: clampStr(p.unit, 30, 'حبة') || 'حبة',
    expiryDate: clampStr(p.expiryDate, 20),
  };
}

function sortPaymentsNewestFirst(
  payments: Customer['payments']
): Customer['payments'] {
  return [...payments].sort((a, b) => {
    const diff = parseIsoMs(b.date) - parseIsoMs(a.date);
    if (diff !== 0) return diff;
    return String(b.id || '').localeCompare(String(a.id || ''));
  });
}

export function buildCustomerCloudPayload(ownerId: string, c: Customer) {
  const payments = Array.isArray(c.payments)
    ? sortPaymentsNewestFirst(c.payments)
        .slice(0, 50)
        .map((pay) => ({
          id: clampStr(pay.id, 64),
          amount: clampNum(pay.amount, 0, 10000000, 0),
          date: clampStr(pay.date, 40),
          note: clampStr(pay.note, 160),
        }))
    : [];
  return {
    ownerId: toSafeDocId(ownerId),
    name: clampStr(c.name, 100, 'عميل') || 'عميل',
    phone: clampStr(c.phone, 40),
    debt: clampNum(c.debt, 0, 10000000, 0),
    creditLimit: clampNum(c.creditLimit, 0, 10000000, 0),
    notes: clampStr(c.notes, 300),
    payments,
  };
}

export function buildSaleCloudPayload(ownerId: string, s: SaleRecord) {
  const items = Array.isArray(s.items)
    ? s.items.slice(0, 200).map((item) => ({
        productId: clampStr(item.productId, 128),
        name: clampStr(item.name, 120),
        qty: clampNum(item.qty, 0, 1000000, 1),
        price: clampNum(item.price, 0, 10000000, 0),
        cost: clampNum(item.cost, 0, 10000000, 0),
        lineTotal: clampNum(item.lineTotal, 0, 100000000, 0),
        lineProfit: clampNum(item.lineProfit, -100000000, 100000000, 0),
      }))
    : [];
  if (items.length === 0) return null;

  const payload: Record<string, unknown> = {
    ownerId: toSafeDocId(ownerId),
    invoiceNumber: Math.max(1, Math.floor(clampNum(s.invoiceNumber, 1, 100000000, 1))),
    saleDate: clampStr(s.createdAt, 40, new Date().toISOString()) || new Date().toISOString(),
    paymentMode: s.paymentMode === 'credit' ? 'credit' : 'cash',
    customerId: clampStr(s.customerId, 128),
    customerName: clampStr(s.customerName, 100),
    items,
    subtotal: clampNum(s.subtotal, 0, 100000000, 0),
    discount: clampNum(s.discount, 0, 100000000, 0),
    total: clampNum(s.total, 0, 100000000, 0),
    totalCost: clampNum(s.totalCost, 0, 100000000, 0),
    netProfit: clampNum(s.netProfit, -100000000, 100000000, 0),
    paidAmount: clampNum(s.paidAmount, 0, 100000000, 0),
    changeAmount: clampNum(s.changeAmount, 0, 100000000, 0),
    cashierRole: s.cashierRole === 'owner' ? 'owner' : 'cashier',
  };

  if (typeof s.currency === 'string' && s.currency.trim()) {
    payload.currency = clampStr(s.currency, 12);
  }
  if (typeof s.primaryDecimals === 'number' && Number.isFinite(s.primaryDecimals)) {
    payload.primaryDecimals = Math.max(0, Math.min(4, Math.round(s.primaryDecimals)));
  }
  if (typeof s.secondaryCurrency === 'string' && s.secondaryCurrency.trim()) {
    payload.secondaryCurrency = clampStr(s.secondaryCurrency, 12);
  }
  if (typeof s.secondaryDecimals === 'number' && Number.isFinite(s.secondaryDecimals)) {
    payload.secondaryDecimals = Math.max(0, Math.min(4, Math.round(s.secondaryDecimals)));
  }
  if (typeof s.exchangeRate === 'number' && Number.isFinite(s.exchangeRate) && s.exchangeRate > 0) {
    payload.exchangeRate = clampNum(s.exchangeRate, 0.000001, 1_000_000_000, 1);
  }
  for (const k of [
    'secondarySubtotal',
    'secondaryDiscount',
    'secondaryTotal',
    'secondaryPaidAmount',
    'secondaryChangeAmount',
  ] as const) {
    if (typeof s[k] === 'number' && Number.isFinite(s[k])) {
      payload[k] = clampNum(s[k], 0, 1_000_000_000_000, 0);
    }
  }

  return payload as {
    ownerId: string;
    invoiceNumber: number;
    saleDate: string;
    paymentMode: 'cash' | 'credit';
    customerId: string;
    customerName: string;
    items: SaleRecord['items'];
    subtotal: number;
    discount: number;
    total: number;
    totalCost: number;
    netProfit: number;
    paidAmount: number;
    changeAmount: number;
    cashierRole: 'cashier' | 'owner';
    currency?: string;
    primaryDecimals?: number;
    secondaryCurrency?: string;
    secondaryDecimals?: number;
    exchangeRate?: number;
    secondarySubtotal?: number;
    secondaryDiscount?: number;
    secondaryTotal?: number;
    secondaryPaidAmount?: number;
    secondaryChangeAmount?: number;
  };
}

export function buildShiftCloudPayload(ownerId: string, sh: ShiftRecord) {
  return {
    ownerId: toSafeDocId(ownerId),
    openedAt: clampStr(sh.openedAt, 40, new Date().toISOString()) || new Date().toISOString(),
    closedAt: clampStr(sh.closedAt, 40, new Date().toISOString()) || new Date().toISOString(),
    openingCash: clampNum(sh.openingCash, 0, 100000000, 0),
    cashSales: clampNum(sh.cashSales, 0, 100000000, 0),
    creditSales: clampNum(sh.creditSales, 0, 100000000, 0),
    expectedCash: clampNum(sh.expectedCash, 0, 100000000, 0),
    actualCash: clampNum(sh.actualCash, 0, 100000000, 0),
    variance: clampNum(sh.variance, -100000000, 100000000, 0),
    note: clampStr(sh.note, 300),
    closedBy: clampStr(sh.closedBy, 80, 'مالك المحل') || 'مالك المحل',
  };
}

export function buildRefundCloudPayload(ownerId: string, sale: SaleRecord) {
  const safeSaleId = toSafeDocId(sale.id);
  return {
    ownerId: toSafeDocId(ownerId),
    saleId: safeSaleId,
    invoiceNumber: Math.max(1, Math.floor(clampNum(sale.invoiceNumber, 1, 100000000, 1))),
    refundedAt:
      clampStr(sale.refundedAt, 40, sale.updatedAt || new Date().toISOString()) ||
      new Date().toISOString(),
    reason: clampStr(sale.refundReason, 240, ''),
  };
}

/**
 * Pure, conflict-safe merge between local POS state and pulled cloud state.
 * - Never deletes records simply because they are missing from one side.
 * - Only omits IDs explicitly marked in local.pendingDeletes.
 * - Uses last-write-wins by updatedAt timestamp for mutable entities (products, customers).
 * - Deduplicates sales and shifts safely without losing distinct records.
 * - Always preserves local hardware deviceId, logoImageDataUrl, and printer settings.
 */
export function mergeLocalAndCloudState(
  local: PosAppState,
  cloud: CloudPartialState
): PosAppState {
  const delProducts = new Set((local.pendingDeletes?.products || []).map(toSafeDocId));
  const delCustomers = new Set((local.pendingDeletes?.customers || []).map(toSafeDocId));
  const delSales = new Set((local.pendingDeletes?.sales || []).map(toSafeDocId));
  const delShifts = new Set((local.pendingDeletes?.shifts || []).map(toSafeDocId));

  // Products: union + newest updatedAt wins
  const productMap = new Map<string, Product>();
  for (const p of cloud.products) {
    const safeId = toSafeDocId(p.id);
    if (delProducts.has(safeId)) continue;
    productMap.set(safeId, p);
  }
  for (const p of local.products) {
    const safeId = toSafeDocId(p.id);
    if (delProducts.has(safeId)) continue;
    const existing = productMap.get(safeId);
    if (!existing) {
      productMap.set(safeId, p);
    } else {
      const localMs = parseIsoMs(p.updatedAt);
      const cloudMs = parseIsoMs(existing.updatedAt);
      // Local wins on tie ONLY if local has a timestamp; otherwise preserve cloud canonical record
      if (localMs > cloudMs) {
        productMap.set(safeId, p);
      }
    }
  }

  // Customers: union + newest updatedAt wins (union payment entries by id to avoid losing payments)
  const customerMap = new Map<string, Customer>();
  for (const c of cloud.customers) {
    const safeId = toSafeDocId(c.id);
    if (delCustomers.has(safeId)) continue;
    customerMap.set(safeId, c);
  }
  for (const c of local.customers) {
    const safeId = toSafeDocId(c.id);
    if (delCustomers.has(safeId)) continue;
    const existing = customerMap.get(safeId);
    if (!existing) {
      customerMap.set(safeId, c);
    } else {
      const localMs = parseIsoMs(c.updatedAt);
      const cloudMs = parseIsoMs(existing.updatedAt);
      const winner = localMs > cloudMs ? c : existing;
      const paymentMap = new Map<string, Customer['payments'][number]>();
      for (const pay of [...existing.payments, ...c.payments]) {
        if (pay && pay.id) paymentMap.set(pay.id, pay);
      }
      customerMap.set(safeId, {
        ...winner,
        payments: sortPaymentsNewestFirst(Array.from(paymentMap.values())).slice(0, 50),
      });
    }
  }

  // Sales: immutable union deduplicated by doc ID and exact duplicate signature.
  // Refunded status is sticky (never reverted by an older un-refunded copy).
  const refundMap = new Map<string, CloudRefundRecord>();
  for (const r of cloud.refunds || []) {
    if (!r || !r.saleId) continue;
    refundMap.set(toSafeDocId(r.saleId), r);
  }
  const saleMap = new Map<string, SaleRecord>();
  const saleIdBySignature = new Map<string, string>();
  const applyRefundIfNeeded = (base: SaleRecord, candidate?: SaleRecord): SaleRecord => {
    if (base.status === 'refunded') return base;
    if (candidate?.status === 'refunded') {
      return {
        ...base,
        status: 'refunded',
        refundedAt: candidate.refundedAt || base.refundedAt,
        refundReason: candidate.refundReason ?? base.refundReason,
        updatedAt: candidate.updatedAt || base.updatedAt,
      };
    }
    const cloudRef = refundMap.get(toSafeDocId(base.id));
    if (cloudRef) {
      return {
        ...base,
        status: 'refunded',
        refundedAt: cloudRef.refundedAt || base.refundedAt,
        refundReason: cloudRef.reason || base.refundReason,
        updatedAt: cloudRef.updatedAt || base.updatedAt,
      };
    }
    return base;
  };
  const addSale = (s: SaleRecord) => {
    const safeId = toSafeDocId(s.id);
    if (delSales.has(safeId)) return;
    const existingById = saleMap.get(safeId);
    if (existingById) {
      saleMap.set(safeId, applyRefundIfNeeded(existingById, s));
      return;
    }
    const sig = `${s.invoiceNumber}|${s.createdAt}|${s.total}`;
    const existingSigId = saleIdBySignature.get(sig);
    if (existingSigId) {
      const prev = saleMap.get(existingSigId);
      if (prev) {
        saleMap.set(existingSigId, applyRefundIfNeeded(prev, s));
      }
      return;
    }
    saleIdBySignature.set(sig, safeId);
    saleMap.set(safeId, applyRefundIfNeeded(s));
  };
  cloud.sales.forEach(addSale);
  local.sales.forEach(addSale);
  const mergedSales = Array.from(saleMap.values()).sort((a, b) => b.invoiceNumber - a.invoiceNumber);

  // Shifts: immutable union by ID
  const shiftMap = new Map<string, ShiftRecord>();
  const addShift = (sh: ShiftRecord) => {
    const safeId = toSafeDocId(sh.id);
    if (delShifts.has(safeId) || shiftMap.has(safeId)) return;
    shiftMap.set(safeId, sh);
  };
  cloud.shifts.forEach(addShift);
  local.shifts.forEach(addShift);
  const mergedShifts = Array.from(shiftMap.values()).sort((a, b) =>
    b.closedAt.localeCompare(a.closedAt)
  );

  // Next invoice number is always strictly ahead of every existing invoice
  const maxInvoice = mergedSales.reduce((max, s) => Math.max(max, Number(s.invoiceNumber) || 0), 0);
  const nextInvoiceNumber = Math.max(
    local.nextInvoiceNumber || 1,
    cloud.nextInvoiceNumber || 1,
    maxInvoice + 1
  );

  const localStoreMs = parseIsoMs(local.updatedAt);
  const cloudStoreMs = parseIsoMs(cloud.updatedAt);
  const useCloudMeta = cloudStoreMs >= localStoreMs;
  const meta = cloud.receiptMeta;

  return {
    ...local,
    products: Array.from(productMap.values()),
    customers: Array.from(customerMap.values()),
    sales: mergedSales,
    shifts: mergedShifts,
    nextInvoiceNumber,
    receiptSettings: useCloudMeta
      ? {
          ...local.receiptSettings,
          shopName: meta.shopName || local.receiptSettings.shopName,
          phone: meta.phone ?? local.receiptSettings.phone,
          address: meta.address ?? local.receiptSettings.address,
          footerNote: meta.footerNote ?? local.receiptSettings.footerNote,
          taxNumber: meta.taxNumber ?? local.receiptSettings.taxNumber,
          currency: meta.currency || local.receiptSettings.currency,
          primaryDecimals: meta.primaryDecimals ?? local.receiptSettings.primaryDecimals,
          secondaryCurrency: meta.secondaryCurrency ?? local.receiptSettings.secondaryCurrency,
          secondaryDecimals: meta.secondaryDecimals ?? local.receiptSettings.secondaryDecimals,
          exchangeRate: meta.exchangeRate ?? local.receiptSettings.exchangeRate,
          showDualCurrency: meta.showDualCurrency ?? local.receiptSettings.showDualCurrency,
          template: meta.template || local.receiptSettings.template,
          showQr: meta.showQr,
        }
      : local.receiptSettings,
    updatedAt:
      localStoreMs >= cloudStoreMs
        ? local.updatedAt || new Date().toISOString()
        : cloud.updatedAt || new Date().toISOString(),
  };
}

function emptySnapshot(uid: string): StoreSyncSnapshot {
  return {
    uid,
    storeJson: '',
    storeCreatedAt: null,
    storeUpdatedAtMs: 0,
    products: new Map(),
    customers: new Map(),
    sales: new Map(),
    shifts: new Map(),
    refunds: new Map(),
  };
}

async function fetchAllPaginated(
  safeUid: string,
  subcollection: 'products' | 'customers' | 'sales' | 'shifts' | 'refunds'
): Promise<{ docs: QueryDocumentSnapshot[]; complete: boolean }> {
  const allDocs: QueryDocumentSnapshot[] = [];
  let cursor: QueryDocumentSnapshot | null = null;
  let complete = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const constraints: QueryConstraint[] = cursor
      ? [
          where('ownerId', '==', safeUid),
          orderBy(documentId()),
          startAfter(cursor),
          limit(PAGE_SIZE),
        ]
      : [where('ownerId', '==', safeUid), orderBy(documentId()), limit(PAGE_SIZE)];

    const q = query(collection(db, 'stores', safeUid, subcollection), ...constraints);
    const snap: QuerySnapshot = await retryWithBackoff(() => getDocs(q));
    if (snap.empty) {
      complete = true;
      break;
    }

    allDocs.push(...snap.docs);
    if (snap.docs.length < PAGE_SIZE) {
      complete = true;
      break;
    }
    cursor = snap.docs[snap.docs.length - 1];
  }

  return { docs: allDocs, complete };
}

export async function pullStoreFromCloud(uid: string): Promise<CloudPullResult> {
  const safeUid = toSafeDocId(uid);
  const storePath = `stores/${safeUid}`;
  let storeSnap;
  try {
    storeSnap = await retryWithBackoff(() => getDoc(doc(db, 'stores', safeUid)));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, storePath);
  }

  if (!storeSnap.exists()) {
    activeSnapshot = emptySnapshot(safeUid);
    return { exists: false };
  }

  const storeData = storeSnap.data();
  const snap = emptySnapshot(safeUid);
  snap.storeCreatedAt = storeData.createdAt instanceof Timestamp ? storeData.createdAt : null;
  const storeUpdatedIso = timestampToIso(storeData.updatedAt);
  snap.storeUpdatedAtMs = parseIsoMs(storeUpdatedIso);

  const receiptMeta: CloudReceiptMeta = {
    shopName: String(storeData.shopName || 'مملكة الغذاء'),
    phone: String(storeData.phone || ''),
    address: String(storeData.address || ''),
    footerNote: String(storeData.footerNote || ''),
    taxNumber: String(storeData.taxNumber || ''),
    currency: typeof storeData.currency === 'string' ? storeData.currency.trim() : '',
    primaryDecimals:
      typeof storeData.primaryDecimals === 'number' ? storeData.primaryDecimals : undefined,
    secondaryCurrency:
      typeof storeData.secondaryCurrency === 'string' ? storeData.secondaryCurrency : undefined,
    secondaryDecimals:
      typeof storeData.secondaryDecimals === 'number' ? storeData.secondaryDecimals : undefined,
    exchangeRate:
      typeof storeData.exchangeRate === 'number' && storeData.exchangeRate > 0
        ? storeData.exchangeRate
        : undefined,
    showDualCurrency:
      typeof storeData.showDualCurrency === 'boolean' ? storeData.showDualCurrency : undefined,
    template: validTemplate(storeData.template),
    showQr: Boolean(storeData.showQr),
  };
  const nextInvoiceNumber = Math.max(1, Number(storeData.nextInvoiceNumber) || 1);
  snap.storeJson = JSON.stringify({
    ownerId: safeUid,
    ...receiptMeta,
    nextInvoiceNumber,
  });

  const truncatedCollections: string[] = [];
  const products: Product[] = [];
  try {
    const { docs, complete } = await fetchAllPaginated(safeUid, 'products');
    if (!complete) truncatedCollections.push('products');
    docs.forEach((d) => {
      const data = d.data();
      const updatedAt = timestampToIso(data.updatedAt);
      const prod: Product = {
        id: d.id,
        name: String(data.name || ''),
        barcode: String(data.barcode || ''),
        category: String(data.category || 'عام'),
        price: Number(data.price) || 0,
        cost: Number(data.cost) || 0,
        stock: Number(data.stock) || 0,
        minStock: Number(data.minStock) || 0,
        unit: String(data.unit || 'حبة'),
        expiryDate: data.expiryDate ? String(data.expiryDate) : undefined,
        updatedAt,
      };
      products.push(prod);
      snap.products.set(d.id, {
        json: JSON.stringify(buildProductCloudPayload(safeUid, prod)),
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
        updatedAtMs: parseIsoMs(updatedAt),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${storePath}/products`);
  }

  const customers: Customer[] = [];
  try {
    const { docs, complete } = await fetchAllPaginated(safeUid, 'customers');
    if (!complete) truncatedCollections.push('customers');
    docs.forEach((d) => {
      const data = d.data();
      const updatedAt = timestampToIso(data.updatedAt);
      const cust: Customer = {
        id: d.id,
        name: String(data.name || ''),
        phone: String(data.phone || ''),
        debt: Number(data.debt) || 0,
        creditLimit: Number(data.creditLimit) || 0,
        notes: data.notes ? String(data.notes) : undefined,
        payments: Array.isArray(data.payments)
          ? data.payments.map((pay: Record<string, unknown>) => ({
              id: String(pay.id || ''),
              amount: Number(pay.amount) || 0,
              date: String(pay.date || ''),
              note: String(pay.note || ''),
            }))
          : [],
        updatedAt,
      };
      customers.push(cust);
      snap.customers.set(d.id, {
        json: JSON.stringify(buildCustomerCloudPayload(safeUid, cust)),
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
        updatedAtMs: parseIsoMs(updatedAt),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${storePath}/customers`);
  }

  const sales: SaleRecord[] = [];
  try {
    const { docs, complete } = await fetchAllPaginated(safeUid, 'sales');
    if (!complete) truncatedCollections.push('sales');
    docs.forEach((d) => {
      const data = d.data();
      const updatedAt = timestampToIso(data.updatedAt);
      const sale: SaleRecord = {
        id: d.id,
        invoiceNumber: Number(data.invoiceNumber) || 1,
        createdAt: String(data.saleDate || new Date().toISOString()),
        paymentMode: data.paymentMode === 'credit' ? 'credit' : 'cash',
        customerId: data.customerId ? String(data.customerId) : undefined,
        customerName: data.customerName ? String(data.customerName) : undefined,
        items: Array.isArray(data.items) ? data.items : [],
        subtotal: Number(data.subtotal) || 0,
        discount: Number(data.discount) || 0,
        total: Number(data.total) || 0,
        totalCost: Number(data.totalCost) || 0,
        netProfit: Number(data.netProfit) || 0,
        paidAmount: Number(data.paidAmount) || 0,
        changeAmount: Number(data.changeAmount) || 0,
        cashierRole: data.cashierRole === 'owner' ? 'owner' : 'cashier',
        currency: typeof data.currency === 'string' ? data.currency : undefined,
        primaryDecimals: typeof data.primaryDecimals === 'number' ? data.primaryDecimals : undefined,
        secondaryCurrency:
          typeof data.secondaryCurrency === 'string' ? data.secondaryCurrency : undefined,
        secondaryDecimals:
          typeof data.secondaryDecimals === 'number' ? data.secondaryDecimals : undefined,
        exchangeRate: typeof data.exchangeRate === 'number' ? data.exchangeRate : undefined,
        secondarySubtotal:
          typeof data.secondarySubtotal === 'number' ? data.secondarySubtotal : undefined,
        secondaryDiscount:
          typeof data.secondaryDiscount === 'number' ? data.secondaryDiscount : undefined,
        secondaryTotal: typeof data.secondaryTotal === 'number' ? data.secondaryTotal : undefined,
        secondaryPaidAmount:
          typeof data.secondaryPaidAmount === 'number' ? data.secondaryPaidAmount : undefined,
        secondaryChangeAmount:
          typeof data.secondaryChangeAmount === 'number' ? data.secondaryChangeAmount : undefined,
        updatedAt,
      };
      sales.push(sale);
      const payload = buildSaleCloudPayload(safeUid, sale);
      if (payload) {
        snap.sales.set(d.id, {
          json: JSON.stringify(payload),
          createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
          updatedAtMs: parseIsoMs(updatedAt),
        });
      }
    });
    sales.sort((a, b) => b.invoiceNumber - a.invoiceNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${storePath}/sales`);
  }

  const shifts: ShiftRecord[] = [];
  try {
    const { docs, complete } = await fetchAllPaginated(safeUid, 'shifts');
    if (!complete) truncatedCollections.push('shifts');
    docs.forEach((d) => {
      const data = d.data();
      const updatedAt = timestampToIso(data.updatedAt);
      const shift: ShiftRecord = {
        id: d.id,
        openedAt: String(data.openedAt || ''),
        closedAt: String(data.closedAt || ''),
        openingCash: Number(data.openingCash) || 0,
        cashSales: Number(data.cashSales) || 0,
        creditSales: Number(data.creditSales) || 0,
        expectedCash: Number(data.expectedCash) || 0,
        actualCash: Number(data.actualCash) || 0,
        variance: Number(data.variance) || 0,
        note: String(data.note || ''),
        closedBy: String(data.closedBy || 'مالك المحل'),
        updatedAt,
      };
      shifts.push(shift);
      snap.shifts.set(d.id, {
        json: JSON.stringify(buildShiftCloudPayload(safeUid, shift)),
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
        updatedAtMs: parseIsoMs(updatedAt),
      });
    });
    shifts.sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${storePath}/shifts`);
  }

  const refunds: CloudRefundRecord[] = [];
  try {
    const { docs, complete } = await fetchAllPaginated(safeUid, 'refunds');
    if (!complete) truncatedCollections.push('refunds');
    docs.forEach((d) => {
      const data = d.data();
      const updatedAt = timestampToIso(data.updatedAt);
      const rec: CloudRefundRecord = {
        saleId: String(data.saleId || d.id),
        invoiceNumber: Number(data.invoiceNumber) || 1,
        refundedAt: String(data.refundedAt || updatedAt || new Date().toISOString()),
        reason: String(data.reason || ''),
        updatedAt,
      };
      refunds.push(rec);
      snap.refunds.set(d.id, {
        json: JSON.stringify({
          ownerId: safeUid,
          saleId: toSafeDocId(rec.saleId),
          invoiceNumber: Math.max(1, Math.floor(rec.invoiceNumber)),
          refundedAt: rec.refundedAt,
          reason: rec.reason,
        }),
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
        updatedAtMs: parseIsoMs(updatedAt),
      });
    });
  } catch (error) {
    // Do not fail whole pull if legacy rules without /refunds haven't been deployed yet
    const code = String((error as { code?: unknown })?.code || '').toLowerCase();
    if (!code.includes('permission-denied')) {
      handleFirestoreError(error, OperationType.LIST, `${storePath}/refunds`);
    }
  }

  // Apply cloud refund markers to pulled sales immediately
  const pulledRefundBySaleId = new Map(refunds.map((r) => [toSafeDocId(r.saleId), r]));
  const salesWithRefunds = sales.map((s) => {
    const ref = pulledRefundBySaleId.get(toSafeDocId(s.id));
    if (!ref) return s;
    return {
      ...s,
      status: 'refunded' as const,
      refundedAt: ref.refundedAt,
      refundReason: ref.reason || s.refundReason,
    };
  });

  activeSnapshot = snap;
  return {
    exists: true,
    partialState: {
      products,
      customers,
      sales: salesWithRefunds,
      shifts,
      refunds,
      ...(truncatedCollections.length > 0 ? { truncatedCollections } : {}),
      nextInvoiceNumber,
      receiptMeta,
      updatedAt: storeUpdatedIso,
    },
  };
}

interface PendingOp {
  collection: 'products' | 'customers' | 'sales' | 'shifts' | 'refunds';
  docId: string;
  type: 'set' | 'update' | 'delete';
  refPath: string[];
  data?: Record<string, unknown>;
  snapshotJson?: string;
  updatedAtMs?: number;
}

function applyOpToSnapshot(snap: StoreSyncSnapshot, op: PendingOp): void {
  const map = snap[op.collection];
  if (op.type === 'delete') {
    map.delete(op.docId);
  } else {
    const prev = map.get(op.docId);
    map.set(op.docId, {
      json: op.snapshotJson || prev?.json || '',
      createdAt: prev?.createdAt || Timestamp.now(),
      updatedAtMs: op.updatedAtMs || Date.now(),
    });
  }
}

async function commitOpsInChunksWithSnapshot(
  ops: PendingOp[],
  snap: StoreSyncSnapshot
): Promise<{ committed: number; deletedConfirmed: PendingCloudDeletes }> {
  let committed = 0;
  const deletedConfirmed: PendingCloudDeletes = {};

  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const chunk = ops.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.refPath[0], ...op.refPath.slice(1));
      if (op.type === 'delete') {
        batch.delete(ref);
      } else if (op.type === 'update' && op.data) {
        batch.update(ref, op.data);
      } else if (op.data) {
        batch.set(ref, op.data);
      }
    }
    try {
      await retryWithBackoff(() => batch.commit());
      // Update snapshot ONLY for chunks that actually committed
      for (const op of chunk) {
        applyOpToSnapshot(snap, op);
        if (op.type === 'delete' && op.collection !== 'refunds') {
          if (!deletedConfirmed[op.collection]) deletedConfirmed[op.collection] = [];
          deletedConfirmed[op.collection]!.push(op.docId);
        }
      }
      committed += chunk.length;
    } catch (error) {
      activeSnapshot = snap;
      handleFirestoreError(
        error,
        OperationType.WRITE,
        chunk[0]?.refPath.join('/') || 'stores'
      );
    }
  }

  return { committed, deletedConfirmed };
}

export async function pushStoreToCloud(
  uid: string,
  state: PosAppState
): Promise<{ opsCount: number; deletedConfirmed: PendingCloudDeletes }> {
  const safeUid = toSafeDocId(uid);
  const storePath = `stores/${safeUid}`;
  const snap =
    activeSnapshot && activeSnapshot.uid === safeUid
      ? activeSnapshot
      : emptySnapshot(safeUid);

  // Step 1: Ensure parent store doc exists first (Master Gate requirement)
  const storePayload = buildStoreCloudPayload(safeUid, state);
  const storeJson = JSON.stringify(storePayload);
  let storeMetaWritten = 0;
  if (!snap.storeCreatedAt) {
    try {
      await retryWithBackoff(() =>
        setDoc(doc(db, 'stores', safeUid), {
          ...storePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      snap.storeCreatedAt = Timestamp.now();
      snap.storeJson = storeJson;
      snap.storeUpdatedAtMs = Date.now();
      storeMetaWritten = 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, storePath);
    }
  } else if (storeJson !== snap.storeJson) {
    try {
      const { ownerId: _ignored, ...mutableFields } = storePayload;
      await retryWithBackoff(() =>
        updateDoc(doc(db, 'stores', safeUid), {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        })
      );
      snap.storeJson = storeJson;
      snap.storeUpdatedAtMs = Date.now();
      storeMetaWritten = 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, storePath);
    }
  }

  const ops: PendingOp[] = [];
  const deletes = state.pendingDeletes || {};

  // Products upsert (NO blind deletes of missing records!)
  for (const p of state.products) {
    const id = toSafeDocId(p.id);
    const payload = buildProductCloudPayload(safeUid, p);
    const json = JSON.stringify(payload);
    const localMs = parseIsoMs(p.updatedAt);
    const prev = snap.products.get(id);
    if (!prev) {
      ops.push({
        collection: 'products',
        docId: id,
        type: 'set',
        refPath: ['stores', safeUid, 'products', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        snapshotJson: json,
        updatedAtMs: localMs,
      });
    } else if (prev.json !== json && localMs >= prev.updatedAtMs) {
      const { ownerId: _ignored, ...mutableFields } = payload;
      ops.push({
        collection: 'products',
        docId: id,
        type: 'update',
        refPath: ['stores', safeUid, 'products', id],
        data: {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        },
        snapshotJson: json,
        updatedAtMs: localMs,
      });
    }
  }
  for (const rawId of deletes.products || []) {
    const id = toSafeDocId(rawId);
    if (snap.products.has(id)) {
      ops.push({
        collection: 'products',
        docId: id,
        type: 'delete',
        refPath: ['stores', safeUid, 'products', id],
      });
    }
  }

  // Customers upsert (NO blind deletes!)
  for (const c of state.customers) {
    const id = toSafeDocId(c.id);
    const payload = buildCustomerCloudPayload(safeUid, c);
    const json = JSON.stringify(payload);
    const localMs = parseIsoMs(c.updatedAt);
    const prev = snap.customers.get(id);
    if (!prev) {
      ops.push({
        collection: 'customers',
        docId: id,
        type: 'set',
        refPath: ['stores', safeUid, 'customers', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        snapshotJson: json,
        updatedAtMs: localMs,
      });
    } else if (prev.json !== json && localMs >= prev.updatedAtMs) {
      const { ownerId: _ignored, ...mutableFields } = payload;
      ops.push({
        collection: 'customers',
        docId: id,
        type: 'update',
        refPath: ['stores', safeUid, 'customers', id],
        data: {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        },
        snapshotJson: json,
        updatedAtMs: localMs,
      });
    }
  }
  for (const rawId of deletes.customers || []) {
    const id = toSafeDocId(rawId);
    if (snap.customers.has(id)) {
      ops.push({
        collection: 'customers',
        docId: id,
        type: 'delete',
        refPath: ['stores', safeUid, 'customers', id],
      });
    }
  }

  // Sales (immutable create-only unless explicitly queued for deletion)
  for (const s of state.sales) {
    const id = toSafeDocId(s.id);
    const payload = buildSaleCloudPayload(safeUid, s);
    if (!payload) continue;
    const json = JSON.stringify(payload);
    const prev = snap.sales.get(id);
    if (!prev) {
      ops.push({
        collection: 'sales',
        docId: id,
        type: 'set',
        refPath: ['stores', safeUid, 'sales', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        snapshotJson: json,
        updatedAtMs: parseIsoMs(s.createdAt) || Date.now(),
      });
    }
    if (s.status === 'refunded' && !snap.refunds.has(id)) {
      const refundPayload = buildRefundCloudPayload(safeUid, s);
      ops.push({
        collection: 'refunds',
        docId: id,
        type: 'set',
        refPath: ['stores', safeUid, 'refunds', id],
        data: {
          ...refundPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        snapshotJson: JSON.stringify(refundPayload),
        updatedAtMs: parseIsoMs(refundPayload.refundedAt) || Date.now(),
      });
    }
  }
  for (const rawId of deletes.sales || []) {
    const id = toSafeDocId(rawId);
    if (snap.sales.has(id)) {
      ops.push({
        collection: 'sales',
        docId: id,
        type: 'delete',
        refPath: ['stores', safeUid, 'sales', id],
      });
    }
  }

  // Shifts (immutable create-only unless explicitly queued for deletion)
  for (const sh of state.shifts) {
    const id = toSafeDocId(sh.id);
    const payload = buildShiftCloudPayload(safeUid, sh);
    const json = JSON.stringify(payload);
    const prev = snap.shifts.get(id);
    if (!prev) {
      ops.push({
        collection: 'shifts',
        docId: id,
        type: 'set',
        refPath: ['stores', safeUid, 'shifts', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        snapshotJson: json,
        updatedAtMs: parseIsoMs(sh.closedAt) || Date.now(),
      });
    }
  }
  for (const rawId of deletes.shifts || []) {
    const id = toSafeDocId(rawId);
    if (snap.shifts.has(id)) {
      ops.push({
        collection: 'shifts',
        docId: id,
        type: 'delete',
        refPath: ['stores', safeUid, 'shifts', id],
      });
    }
  }

  activeSnapshot = snap;
  let committed = 0;
  let deletedConfirmed: PendingCloudDeletes = {};

  if (ops.length > 0) {
    const res = await commitOpsInChunksWithSnapshot(ops, snap);
    committed = res.committed;
    deletedConfirmed = res.deletedConfirmed;
  }

  activeSnapshot = snap;
  return { opsCount: committed + storeMetaWritten, deletedConfirmed };
}
