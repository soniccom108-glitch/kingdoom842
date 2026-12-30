import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  Customer,
  PosAppState,
  Product,
  ReceiptTemplate,
  SaleRecord,
  ShiftRecord,
} from '../types/pos';
import { db, handleFirestoreError, OperationType } from './firebaseClient';

const MAX_PRODUCTS_SYNC = 500;
const MAX_CUSTOMERS_SYNC = 300;
const MAX_SALES_SYNC = 300;
const MAX_SHIFTS_SYNC = 100;
const MAX_BATCH_OPS = 400;

export type CloudSyncStatus = 'disconnected' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudPullResult {
  exists: boolean;
  partialState?: {
    products: Product[];
    customers: Customer[];
    sales: SaleRecord[];
    shifts: ShiftRecord[];
    nextInvoiceNumber: number;
    receiptMeta: {
      shopName: string;
      phone: string;
      address: string;
      footerNote: string;
      taxNumber: string;
      currency: string;
      template: ReceiptTemplate;
      showQr: boolean;
    };
  };
}

interface StoreSyncSnapshot {
  uid: string;
  storeJson: string;
  storeCreatedAt: Timestamp | null;
  products: Map<string, { json: string; createdAt: Timestamp | null }>;
  customers: Map<string, { json: string; createdAt: Timestamp | null }>;
  sales: Map<string, { json: string; createdAt: Timestamp | null }>;
  shifts: Map<string, { json: string; createdAt: Timestamp | null }>;
  canDeleteMissing: boolean;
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

export function buildStoreCloudPayload(ownerId: string, state: PosAppState) {
  const s = state.receiptSettings;
  return {
    ownerId: toSafeDocId(ownerId),
    shopName: clampStr(s.shopName, 80, 'مملكة الغذاء') || 'مملكة الغذاء',
    phone: clampStr(s.phone, 40),
    address: clampStr(s.address, 200),
    footerNote: clampStr(s.footerNote, 300),
    taxNumber: clampStr(s.taxNumber, 60),
    currency: clampStr(s.currency, 12, '$') || '$',
    template: validTemplate(s.template),
    showQr: Boolean(s.showQr),
    nextInvoiceNumber: Math.max(1, Math.floor(clampNum(state.nextInvoiceNumber, 1, 100000000, 1))),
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

export function buildCustomerCloudPayload(ownerId: string, c: Customer) {
  const payments = Array.isArray(c.payments)
    ? c.payments.slice(0, 50).map((pay) => ({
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
  return {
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

function emptySnapshot(uid: string): StoreSyncSnapshot {
  return {
    uid,
    storeJson: '',
    storeCreatedAt: null,
    products: new Map(),
    customers: new Map(),
    sales: new Map(),
    shifts: new Map(),
    canDeleteMissing: false,
  };
}

export async function pullStoreFromCloud(uid: string): Promise<CloudPullResult> {
  const safeUid = toSafeDocId(uid);
  const storePath = `stores/${safeUid}`;
  let storeSnap;
  try {
    storeSnap = await getDoc(doc(db, 'stores', safeUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, storePath);
  }

  if (!storeSnap.exists()) {
    activeSnapshot = emptySnapshot(safeUid);
    return { exists: false };
  }

  const storeData = storeSnap.data();
  const snap = emptySnapshot(safeUid);
  let canDeleteMissing = true;
  snap.storeCreatedAt = storeData.createdAt instanceof Timestamp ? storeData.createdAt : null;

  const receiptMeta = {
    shopName: String(storeData.shopName || 'مملكة الغذاء'),
    phone: String(storeData.phone || ''),
    address: String(storeData.address || ''),
    footerNote: String(storeData.footerNote || ''),
    taxNumber: String(storeData.taxNumber || ''),
    currency: String(storeData.currency || '$'),
    template: validTemplate(storeData.template),
    showQr: Boolean(storeData.showQr),
  };
  const nextInvoiceNumber = Math.max(1, Number(storeData.nextInvoiceNumber) || 1);
  snap.storeJson = JSON.stringify({
    ownerId: safeUid,
    ...receiptMeta,
    nextInvoiceNumber,
  });

  const products: Product[] = [];
  try {
    const q = query(
      collection(db, 'stores', safeUid, 'products'),
      where('ownerId', '==', safeUid),
      limit(MAX_PRODUCTS_SYNC)
    );
    const docs = await getDocs(q);
    if (docs.size >= MAX_PRODUCTS_SYNC) canDeleteMissing = false;
    docs.forEach((d) => {
      const data = d.data();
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
      };
      products.push(prod);
      snap.products.set(d.id, {
        json: JSON.stringify(buildProductCloudPayload(safeUid, prod)),
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
      });
    });
  } catch (error) {
    canDeleteMissing = false;
    handleFirestoreError(error, OperationType.LIST, `${storePath}/products`);
  }

  const customers: Customer[] = [];
  try {
    const q = query(
      collection(db, 'stores', safeUid, 'customers'),
      where('ownerId', '==', safeUid),
      limit(MAX_CUSTOMERS_SYNC)
    );
    const docs = await getDocs(q);
    if (docs.size >= MAX_CUSTOMERS_SYNC) canDeleteMissing = false;
    docs.forEach((d) => {
      const data = d.data();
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
      };
      customers.push(cust);
      snap.customers.set(d.id, {
        json: JSON.stringify(buildCustomerCloudPayload(safeUid, cust)),
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
      });
    });
  } catch (error) {
    canDeleteMissing = false;
    handleFirestoreError(error, OperationType.LIST, `${storePath}/customers`);
  }

  const sales: SaleRecord[] = [];
  try {
    const q = query(
      collection(db, 'stores', safeUid, 'sales'),
      where('ownerId', '==', safeUid),
      limit(MAX_SALES_SYNC)
    );
    const docs = await getDocs(q);
    if (docs.size >= MAX_SALES_SYNC) canDeleteMissing = false;
    docs.forEach((d) => {
      const data = d.data();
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
      };
      sales.push(sale);
      const payload = buildSaleCloudPayload(safeUid, sale);
      if (payload) {
        snap.sales.set(d.id, {
          json: JSON.stringify(payload),
          createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
        });
      }
    });
    sales.sort((a, b) => b.invoiceNumber - a.invoiceNumber);
  } catch (error) {
    canDeleteMissing = false;
    handleFirestoreError(error, OperationType.LIST, `${storePath}/sales`);
  }

  const shifts: ShiftRecord[] = [];
  try {
    const q = query(
      collection(db, 'stores', safeUid, 'shifts'),
      where('ownerId', '==', safeUid),
      limit(MAX_SHIFTS_SYNC)
    );
    const docs = await getDocs(q);
    if (docs.size >= MAX_SHIFTS_SYNC) canDeleteMissing = false;
    docs.forEach((d) => {
      const data = d.data();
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
      };
      shifts.push(shift);
      snap.shifts.set(d.id, {
        json: JSON.stringify(buildShiftCloudPayload(safeUid, shift)),
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
      });
    });
    shifts.sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  } catch (error) {
    canDeleteMissing = false;
    handleFirestoreError(error, OperationType.LIST, `${storePath}/shifts`);
  }

  snap.canDeleteMissing = canDeleteMissing;
  activeSnapshot = snap;
  return {
    exists: true,
    partialState: {
      products,
      customers,
      sales,
      shifts,
      nextInvoiceNumber,
      receiptMeta,
    },
  };
}

interface PendingOp {
  type: 'set' | 'update' | 'delete';
  refPath: string[];
  data?: Record<string, unknown>;
}

async function commitOpsInChunks(ops: PendingOp[]): Promise<void> {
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
      await batch.commit();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        chunk[0]?.refPath.join('/') || 'stores'
      );
    }
  }
}

export async function pushStoreToCloud(uid: string, state: PosAppState): Promise<{ opsCount: number }> {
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
      await setDoc(doc(db, 'stores', safeUid), {
        ...storePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      snap.storeCreatedAt = Timestamp.now();
      snap.storeJson = storeJson;
      storeMetaWritten = 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, storePath);
    }
  } else if (storeJson !== snap.storeJson) {
    try {
      const { ownerId: _ignored, ...mutableFields } = storePayload;
      await updateDoc(doc(db, 'stores', safeUid), {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
      snap.storeJson = storeJson;
      storeMetaWritten = 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, storePath);
    }
  }

  const ops: PendingOp[] = [];

  // Products diff
  const nextProducts = new Map<string, { json: string; createdAt: Timestamp | null }>();
  for (const p of state.products.slice(0, MAX_PRODUCTS_SYNC)) {
    const id = toSafeDocId(p.id);
    const payload = buildProductCloudPayload(safeUid, p);
    const json = JSON.stringify(payload);
    const prev = snap.products.get(id);
    if (!prev) {
      ops.push({
        type: 'set',
        refPath: ['stores', safeUid, 'products', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    } else if (prev.json !== json) {
      const { ownerId: _ignored, ...mutableFields } = payload;
      ops.push({
        type: 'update',
        refPath: ['stores', safeUid, 'products', id],
        data: {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        },
      });
    }
    nextProducts.set(id, { json, createdAt: prev?.createdAt || Timestamp.now() });
  }
  if (snap.canDeleteMissing) for (const prevId of snap.products.keys()) {
    if (!nextProducts.has(prevId)) {
      ops.push({ type: 'delete', refPath: ['stores', safeUid, 'products', prevId] });
    }
  }

  // Customers diff
  const nextCustomers = new Map<string, { json: string; createdAt: Timestamp | null }>();
  for (const c of state.customers.slice(0, MAX_CUSTOMERS_SYNC)) {
    const id = toSafeDocId(c.id);
    const payload = buildCustomerCloudPayload(safeUid, c);
    const json = JSON.stringify(payload);
    const prev = snap.customers.get(id);
    if (!prev) {
      ops.push({
        type: 'set',
        refPath: ['stores', safeUid, 'customers', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    } else if (prev.json !== json) {
      const { ownerId: _ignored, ...mutableFields } = payload;
      ops.push({
        type: 'update',
        refPath: ['stores', safeUid, 'customers', id],
        data: {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        },
      });
    }
    nextCustomers.set(id, { json, createdAt: prev?.createdAt || Timestamp.now() });
  }
  if (snap.canDeleteMissing) for (const prevId of snap.customers.keys()) {
    if (!nextCustomers.has(prevId)) {
      ops.push({ type: 'delete', refPath: ['stores', safeUid, 'customers', prevId] });
    }
  }

  // Sales (immutable create/delete only — never update existing sales)
  const nextSales = new Map<string, { json: string; createdAt: Timestamp | null }>();
  for (const s of state.sales.slice(0, MAX_SALES_SYNC)) {
    const id = toSafeDocId(s.id);
    const payload = buildSaleCloudPayload(safeUid, s);
    if (!payload) continue;
    const json = JSON.stringify(payload);
    const prev = snap.sales.get(id);
    if (!prev) {
      ops.push({
        type: 'set',
        refPath: ['stores', safeUid, 'sales', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
    nextSales.set(id, { json: prev?.json || json, createdAt: prev?.createdAt || Timestamp.now() });
  }
  if (snap.canDeleteMissing) for (const prevId of snap.sales.keys()) {
    if (!nextSales.has(prevId)) {
      ops.push({ type: 'delete', refPath: ['stores', safeUid, 'sales', prevId] });
    }
  }

  // Shifts (immutable create/delete only)
  const nextShifts = new Map<string, { json: string; createdAt: Timestamp | null }>();
  for (const sh of state.shifts.slice(0, MAX_SHIFTS_SYNC)) {
    const id = toSafeDocId(sh.id);
    const payload = buildShiftCloudPayload(safeUid, sh);
    const json = JSON.stringify(payload);
    const prev = snap.shifts.get(id);
    if (!prev) {
      ops.push({
        type: 'set',
        refPath: ['stores', safeUid, 'shifts', id],
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
    nextShifts.set(id, { json: prev?.json || json, createdAt: prev?.createdAt || Timestamp.now() });
  }
  if (snap.canDeleteMissing) for (const prevId of snap.shifts.keys()) {
    if (!nextShifts.has(prevId)) {
      ops.push({ type: 'delete', refPath: ['stores', safeUid, 'shifts', prevId] });
    }
  }

  if (ops.length > 0) {
    await commitOpsInChunks(ops);
  }

  snap.products = nextProducts;
  snap.customers = nextCustomers;
  snap.sales = nextSales;
  snap.shifts = nextShifts;
  activeSnapshot = snap;

  return { opsCount: ops.length + storeMetaWritten };
}
