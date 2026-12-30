import { formatMoney, roundToDecimals } from './currency';
import type {
  AuditLogEntry,
  CartItem,
  Customer,
  PlanId,
  PosAppState,
  Product,
  SaleRecord,
  ShiftRecord,
} from '../types/pos';

export interface CartTotals {
  subtotal: number;
  discount: number;
  total: number;
  totalCost: number;
  netProfit: number;
  changeAmount: number;
  itemCount: number;
  isPaymentSufficient: boolean;
}

export function roundMoney(value: number, decimals = 2): number {
  return roundToDecimals(value, decimals);
}

function safeFiniteNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function calculateCartTotals(
  cart: CartItem[],
  rawDiscount: number,
  rawPaidAmount: number,
  paymentMode: 'cash' | 'credit',
  decimals = 2
): CartTotals {
  const safeCart = cart.map((item) => ({
    qty: Math.max(0, Math.floor(safeFiniteNumber(item.qty, 0))),
    price: Math.max(0, safeFiniteNumber(item.price, 0)),
    cost: Math.max(0, safeFiniteNumber(item.cost, 0)),
  }));
  const subtotal = roundMoney(safeCart.reduce((sum, item) => sum + item.price * item.qty, 0), decimals);
  const totalCost = roundMoney(safeCart.reduce((sum, item) => sum + item.cost * item.qty, 0), decimals);
  const discountInput = Math.max(0, safeFiniteNumber(rawDiscount, 0));
  const discount = roundMoney(Math.min(discountInput, subtotal), decimals);
  const total = roundMoney(Math.max(0, subtotal - discount), decimals);
  const netProfit = roundMoney(total - totalCost, decimals);
  const paid = roundMoney(Math.max(0, safeFiniteNumber(rawPaidAmount, 0)), decimals);
  const changeAmount = paymentMode === 'cash' ? roundMoney(Math.max(0, paid - total), decimals) : 0;
  const itemCount = safeCart.reduce((sum, item) => sum + item.qty, 0);
  const isPaymentSufficient =
    itemCount > 0 && (paymentMode === 'credit' || paid >= total);

  return {
    subtotal,
    discount,
    total,
    totalCost,
    netProfit,
    changeAmount,
    itemCount,
    isPaymentSufficient,
  };
}

export function filterProducts(
  products: Product[],
  query: string,
  category: string
): Product[] {
  const trimmed = query.trim().toLowerCase();
  return products.filter((p) => {
    const categoryMatch = category === 'الكل' || p.category === category;
    if (!categoryMatch) return false;
    if (!trimmed) return true;
    return (
      p.name.toLowerCase().includes(trimmed) ||
      p.barcode.toLowerCase().includes(trimmed) ||
      p.category.toLowerCase().includes(trimmed)
    );
  });
}

export function isCustomerOverLimit(customer: Customer): boolean {
  return customer.creditLimit > 0 && customer.debt > customer.creditLimit;
}

export function getStockAlerts(
  products: Product[],
  referenceDate: Date = new Date(),
  expiryThresholdDays = 30
): {
  lowStock: Product[];
  expiringSoon: Array<Product & { daysLeft: number }>;
  expired: Product[];
} {
  const lowStock = products.filter((p) => p.stock <= p.minStock);
  const expiringSoon: Array<Product & { daysLeft: number }> = [];
  const expired: Product[] = [];

  // Use UTC midnight calendar arithmetic so DST transitions never cause off-by-one expiry counts
  const todayUtcMs = Date.UTC(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  for (const product of products) {
    if (!product.expiryDate || !isValidIsoDate(product.expiryDate)) continue;
    const [y, m, d] = product.expiryDate.split('-').map(Number);
    const expUtcMs = Date.UTC(y, m - 1, d);
    const daysLeft = Math.round((expUtcMs - todayUtcMs) / (1000 * 60 * 60 * 24));
    if (daysLeft < 0) {
      expired.push(product);
    } else if (daysLeft <= expiryThresholdDays) {
      expiringSoon.push({ ...product, daysLeft });
    }
  }

  expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft);
  return { lowStock, expiringSoon, expired };
}

export function findProductsByBarcode(products: Product[], rawCode: string): Product[] {
  const normalized = rawCode
    .trim()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase();
  if (!normalized) return [];
  return products.filter((p) => (p.barcode || '').trim().toLowerCase() === normalized);
}

export function validateProductInput(
  candidate: {
    name: string;
    barcode: string;
    category: string;
    price: number;
    cost: number;
    stock: number;
    minStock: number;
    unit: string;
    expiryDate?: string;
  },
  existingProducts: Product[],
  editingId?: string
): { ok: true } | { ok: false; error: string } {
  const name = (candidate.name || '').trim();
  const barcode = (candidate.barcode || '').trim();
  if (!name || name.length > 160) {
    return { ok: false, error: 'اسم الصنف مطلوب ويجب ألا يتجاوز 160 حرفاً' };
  }
  if (!Number.isFinite(candidate.price) || candidate.price < 0 || candidate.price > 1_000_000_000) {
    return { ok: false, error: 'سعر البيع غير صالح' };
  }
  if (!Number.isFinite(candidate.cost) || candidate.cost < 0 || candidate.cost > 1_000_000_000) {
    return { ok: false, error: 'سعر التكلفة غير صالح' };
  }
  if (!Number.isFinite(candidate.stock) || candidate.stock < 0 || !Number.isInteger(candidate.stock) || candidate.stock > 1_000_000_000) {
    return { ok: false, error: 'الكمية يجب أن تكون عدداً صحيحاً غير سالب' };
  }
  if (!Number.isFinite(candidate.minStock) || candidate.minStock < 0 || !Number.isInteger(candidate.minStock) || candidate.minStock > 1_000_000_000) {
    return { ok: false, error: 'الحد الأدنى للمخزون غير صالح' };
  }
  if (candidate.expiryDate && !isValidIsoDate(candidate.expiryDate)) {
    return { ok: false, error: 'تاريخ الصلاحية يجب أن يكون بصيغة YYYY-MM-DD' };
  }
  if (barcode) {
    const lower = barcode.toLowerCase();
    const conflict = existingProducts.find(
      (p) => p.id !== editingId && (p.barcode || '').trim().toLowerCase() === lower
    );
    if (conflict) {
      return { ok: false, error: `الباركود "${barcode}" مستخدم مسبقاً للصنف "${conflict.name}"` };
    }
  }
  return { ok: true };
}

export function computeInventorySummary(products: Product[]): {
  productCount: number;
  totalUnits: number;
  totalCostValue: number;
  totalRetailValue: number;
  potentialProfit: number;
  outOfStockCount: number;
} {
  let totalUnits = 0;
  let totalCostValue = 0;
  let totalRetailValue = 0;
  let outOfStockCount = 0;
  for (const p of products) {
    const stock = Math.max(0, safeFiniteNumber(p.stock, 0));
    const cost = Math.max(0, safeFiniteNumber(p.cost, 0));
    const price = Math.max(0, safeFiniteNumber(p.price, 0));
    totalUnits += stock;
    totalCostValue += stock * cost;
    totalRetailValue += stock * price;
    if (stock <= 0) outOfStockCount++;
  }
  return {
    productCount: products.length,
    totalUnits,
    totalCostValue: roundMoney(totalCostValue),
    totalRetailValue: roundMoney(totalRetailValue),
    potentialProfit: roundMoney(totalRetailValue - totalCostValue),
    outOfStockCount,
  };
}

export interface ProfitByItemRow {
  productId: string;
  name: string;
  qtySold: number;
  revenue: number;
  cost: number;
  profit: number;
  marginPct: number;
}

export function computeSalesKpis(sales: SaleRecord[], decimals = 2): {
  totalSales: number;
  totalProfit: number;
  marginPct: number;
  cashSales: number;
  creditSales: number;
  invoiceCount: number;
  refundedCount: number;
  refundedTotal: number;
  profitByItem: ProfitByItemRow[];
} {
  let totalSales = 0;
  let totalProfit = 0;
  let cashSales = 0;
  let creditSales = 0;
  let invoiceCount = 0;
  let refundedCount = 0;
  let refundedTotal = 0;
  const itemMap = new Map<string, ProfitByItemRow>();

  for (const sale of sales) {
    if (sale.status === 'refunded') {
      refundedCount++;
      refundedTotal += safeFiniteNumber(sale.total, 0);
      continue;
    }
    invoiceCount++;
    totalSales += safeFiniteNumber(sale.total, 0);
    totalProfit += safeFiniteNumber(sale.netProfit, 0);
    if (sale.paymentMode === 'cash') {
      cashSales += safeFiniteNumber(sale.total, 0);
    } else {
      creditSales += safeFiniteNumber(sale.total, 0);
    }

    const discountShareBase = sale.subtotal > 0 ? sale.subtotal : sale.items.reduce((s, it) => s + it.lineTotal, 0);
    const saleDiscount = Math.max(0, Math.min(safeFiniteNumber(sale.discount, 0), discountShareBase));
    let remainingDiscount = roundMoney(saleDiscount, decimals);

    sale.items.forEach((item, idx) => {
      // Allocate invoice-level discount proportionally across line items so item profits sum to netProfit
      let allocatedDiscount = 0;
      if (saleDiscount > 0 && discountShareBase > 0) {
        if (idx === sale.items.length - 1) {
          allocatedDiscount = remainingDiscount;
        } else {
          allocatedDiscount = roundMoney((item.lineTotal / discountShareBase) * saleDiscount, decimals);
          remainingDiscount = roundMoney(remainingDiscount - allocatedDiscount, decimals);
        }
      }
      const adjustedRevenue = roundMoney(Math.max(0, item.lineTotal - allocatedDiscount), decimals);
      const adjustedProfit = roundMoney(item.lineProfit - allocatedDiscount, decimals);

      const existing = itemMap.get(item.productId);
      if (existing) {
        existing.qtySold += item.qty;
        existing.revenue = roundMoney(existing.revenue + adjustedRevenue, decimals);
        existing.cost = roundMoney(existing.cost + item.cost * item.qty, decimals);
        existing.profit = roundMoney(existing.profit + adjustedProfit, decimals);
      } else {
        itemMap.set(item.productId, {
          productId: item.productId,
          name: item.name,
          qtySold: item.qty,
          revenue: adjustedRevenue,
          cost: roundMoney(item.cost * item.qty, decimals),
          profit: adjustedProfit,
          marginPct: 0,
        });
      }
    });
  }

  const profitByItem = Array.from(itemMap.values())
    .map((row) => ({
      ...row,
      marginPct: row.revenue > 0 ? roundMoney((row.profit / row.revenue) * 100, 2) : 0,
    }))
    .sort((a, b) => b.profit - a.profit);

  return {
    totalSales: roundMoney(totalSales, decimals),
    totalProfit: roundMoney(totalProfit, decimals),
    marginPct: totalSales > 0 ? roundMoney((totalProfit / totalSales) * 100, 2) : 0,
    cashSales: roundMoney(cashSales, decimals),
    creditSales: roundMoney(creditSales, decimals),
    invoiceCount,
    refundedCount,
    refundedTotal: roundMoney(refundedTotal, decimals),
    profitByItem,
  };
}

/**
 * Computes cash/credit sales strictly for the current open shift (since the latest closed shift timestamp).
 * Uses UTC epoch comparison to avoid timezone mismatches across devices.
 */
export function computeShiftWindowSales(
  sales: SaleRecord[],
  shifts: ShiftRecord[],
  decimals = 2
): {
  openedAt: string | null;
  cashSales: number;
  creditSales: number;
  invoiceCount: number;
} {
  let latestClosedMs = 0;
  let latestClosedIso: string | null = null;
  for (const sh of shifts) {
    const ms = Date.parse(sh.closedAt);
    if (Number.isFinite(ms) && ms > latestClosedMs) {
      latestClosedMs = ms;
      latestClosedIso = sh.closedAt;
    }
  }

  let cashSales = 0;
  let creditSales = 0;
  let invoiceCount = 0;
  let earliestSaleMs = Infinity;
  let earliestSaleIso: string | null = null;

  for (const sale of sales) {
    if (sale.status === 'refunded') continue;
    const saleMs = Date.parse(sale.createdAt);
    if (!Number.isFinite(saleMs)) continue;
    if (latestClosedMs > 0 && saleMs <= latestClosedMs) continue;

    invoiceCount++;
    if (saleMs < earliestSaleMs) {
      earliestSaleMs = saleMs;
      earliestSaleIso = sale.createdAt;
    }
    if (sale.paymentMode === 'cash') {
      cashSales += safeFiniteNumber(sale.total, 0);
    } else {
      creditSales += safeFiniteNumber(sale.total, 0);
    }
  }

  return {
    openedAt: latestClosedIso || earliestSaleIso,
    cashSales: roundMoney(cashSales, decimals),
    creditSales: roundMoney(creditSales, decimals),
    invoiceCount,
  };
}

export function calculateShiftReconciliation(
  openingCash: number,
  cashSales: number,
  actualCash: number,
  decimals = 2
): { expectedCash: number; variance: number } {
  const safeOpen = Math.max(0, safeFiniteNumber(openingCash, 0));
  const safeSales = Math.max(0, safeFiniteNumber(cashSales, 0));
  const safeActual = Math.max(0, safeFiniteNumber(actualCash, 0));
  const expectedCash = roundMoney(safeOpen + safeSales, decimals);
  const variance = roundMoney(safeActual - expectedCash, decimals);
  return { expectedCash, variance };
}

/**
 * Validates and sanitizes an imported JSON backup so malformed or corrupt records cannot crash the app.
 */
export function sanitizeRestoredState(
  raw: unknown,
  fallback: PosAppState
): { ok: true; state: PosAppState; skippedCount: number } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'ملف النسخة الاحتياطية غير صالح' };
  }
  const obj = raw as Record<string, unknown>;
  if (
    !Array.isArray(obj.products) ||
    !Array.isArray(obj.customers) ||
    !Array.isArray(obj.sales) ||
    !Array.isArray(obj.shifts)
  ) {
    return { ok: false, error: 'ملف النسخة الاحتياطية ناقص أو لا يحتوي على الجداول الأساسية' };
  }

  let skippedCount = 0;

  const products: Product[] = [];
  for (const p of obj.products) {
    if (!p || typeof p !== 'object' || !('id' in p) || !('name' in p)) {
      skippedCount++;
      continue;
    }
    const r = p as Record<string, unknown>;
    const id = String(r.id || '').trim();
    const name = String(r.name || '').trim().slice(0, 160);
    if (!id || !name) {
      skippedCount++;
      continue;
    }
    const exp = typeof r.expiryDate === 'string' && isValidIsoDate(r.expiryDate) ? r.expiryDate : undefined;
    products.push({
      id,
      name,
      barcode: String(r.barcode || '').trim().slice(0, 64),
      category: String(r.category || 'مواد غذائية').trim().slice(0, 80) || 'مواد غذائية',
      price: roundMoney(Math.max(0, safeFiniteNumber(r.price, 0))),
      cost: roundMoney(Math.max(0, safeFiniteNumber(r.cost, 0))),
      stock: Math.max(0, Math.floor(safeFiniteNumber(r.stock, 0))),
      minStock: Math.max(0, Math.floor(safeFiniteNumber(r.minStock, 0))),
      unit: String(r.unit || 'حبة').trim().slice(0, 40) || 'حبة',
      expiryDate: exp,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
    });
  }

  const customers: Customer[] = [];
  for (const c of obj.customers) {
    if (!c || typeof c !== 'object' || !('id' in c) || !('name' in c)) {
      skippedCount++;
      continue;
    }
    const r = c as Record<string, unknown>;
    const id = String(r.id || '').trim();
    const name = String(r.name || '').trim().slice(0, 120);
    if (!id || !name) {
      skippedCount++;
      continue;
    }
    const payments = Array.isArray(r.payments)
      ? r.payments
          .filter((pay): pay is Record<string, unknown> => Boolean(pay && typeof pay === 'object'))
          .map((pay) => ({
            id: String(pay.id || `pay-${Date.now()}`),
            amount: roundMoney(Math.max(0, safeFiniteNumber(pay.amount, 0))),
            date: String(pay.date || new Date().toISOString()),
            note: String(pay.note || '').slice(0, 200),
          }))
      : [];
    customers.push({
      id,
      name,
      phone: String(r.phone || '').slice(0, 40),
      debt: roundMoney(Math.max(0, safeFiniteNumber(r.debt, 0))),
      creditLimit: roundMoney(Math.max(0, safeFiniteNumber(r.creditLimit, 0))),
      notes: typeof r.notes === 'string' ? r.notes.slice(0, 300) : undefined,
      payments,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
    });
  }

  const sales: SaleRecord[] = [];
  for (const s of obj.sales) {
    if (!s || typeof s !== 'object' || !('id' in s) || !Array.isArray((s as Record<string, unknown>).items)) {
      skippedCount++;
      continue;
    }
    const r = s as Record<string, unknown>;
    const id = String(r.id || '').trim();
    const items = (r.items as unknown[])
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it) => ({
        productId: String(it.productId || ''),
        name: String(it.name || 'صنف').slice(0, 160),
        qty: Math.max(0, Math.floor(safeFiniteNumber(it.qty, 0))),
        price: roundMoney(Math.max(0, safeFiniteNumber(it.price, 0))),
        cost: roundMoney(Math.max(0, safeFiniteNumber(it.cost, 0))),
        lineTotal: roundMoney(Math.max(0, safeFiniteNumber(it.lineTotal, 0))),
        lineProfit: roundMoney(safeFiniteNumber(it.lineProfit, 0)),
      }))
      .filter((it) => it.qty > 0);
    if (!id || items.length === 0) {
      skippedCount++;
      continue;
    }
    const saleDecimals =
      typeof r.primaryDecimals === 'number' && Number.isFinite(r.primaryDecimals)
        ? r.primaryDecimals
        : (fallback.receiptSettings.primaryDecimals ?? 2);
    sales.push({
      id,
      invoiceNumber: Math.max(1, Math.floor(safeFiniteNumber(r.invoiceNumber, 1))),
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
      paymentMode: r.paymentMode === 'credit' ? 'credit' : 'cash',
      customerId: typeof r.customerId === 'string' ? r.customerId : undefined,
      customerName: typeof r.customerName === 'string' ? r.customerName.slice(0, 120) : undefined,
      items,
      subtotal: roundMoney(Math.max(0, safeFiniteNumber(r.subtotal, 0)), saleDecimals),
      discount: roundMoney(Math.max(0, safeFiniteNumber(r.discount, 0)), saleDecimals),
      total: roundMoney(Math.max(0, safeFiniteNumber(r.total, 0)), saleDecimals),
      totalCost: roundMoney(Math.max(0, safeFiniteNumber(r.totalCost, 0)), saleDecimals),
      netProfit: roundMoney(safeFiniteNumber(r.netProfit, 0), saleDecimals),
      paidAmount: roundMoney(Math.max(0, safeFiniteNumber(r.paidAmount, 0)), saleDecimals),
      changeAmount: roundMoney(Math.max(0, safeFiniteNumber(r.changeAmount, 0)), saleDecimals),
      cashierRole: r.cashierRole === 'owner' ? 'owner' : 'cashier',
      currency: typeof r.currency === 'string' ? r.currency.trim().slice(0, 12) : undefined,
      primaryDecimals: typeof r.primaryDecimals === 'number' && Number.isFinite(r.primaryDecimals) ? r.primaryDecimals : undefined,
      secondaryCurrency: typeof r.secondaryCurrency === 'string' ? r.secondaryCurrency.slice(0, 12) : undefined,
      secondaryDecimals: typeof r.secondaryDecimals === 'number' && Number.isFinite(r.secondaryDecimals) ? r.secondaryDecimals : undefined,
      exchangeRate: typeof r.exchangeRate === 'number' && Number.isFinite(r.exchangeRate) && r.exchangeRate > 0 ? r.exchangeRate : undefined,
      secondarySubtotal: typeof r.secondarySubtotal === 'number' && Number.isFinite(r.secondarySubtotal) ? r.secondarySubtotal : undefined,
      secondaryDiscount: typeof r.secondaryDiscount === 'number' && Number.isFinite(r.secondaryDiscount) ? r.secondaryDiscount : undefined,
      secondaryTotal: typeof r.secondaryTotal === 'number' && Number.isFinite(r.secondaryTotal) ? r.secondaryTotal : undefined,
      secondaryPaidAmount: typeof r.secondaryPaidAmount === 'number' && Number.isFinite(r.secondaryPaidAmount) ? r.secondaryPaidAmount : undefined,
      secondaryChangeAmount: typeof r.secondaryChangeAmount === 'number' && Number.isFinite(r.secondaryChangeAmount) ? r.secondaryChangeAmount : undefined,
      status: r.status === 'refunded' ? 'refunded' : undefined,
      refundedAt: typeof r.refundedAt === 'string' ? r.refundedAt : undefined,
      refundReason: typeof r.refundReason === 'string' ? r.refundReason.slice(0, 200) : undefined,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
    });
  }

  const shifts: ShiftRecord[] = [];
  for (const sh of obj.shifts) {
    if (!sh || typeof sh !== 'object' || !('id' in sh)) {
      skippedCount++;
      continue;
    }
    const r = sh as Record<string, unknown>;
    const id = String(r.id || '').trim();
    if (!id) {
      skippedCount++;
      continue;
    }
    const shiftDecimals = fallback.receiptSettings.primaryDecimals ?? 2;
    shifts.push({
      id,
      openedAt: typeof r.openedAt === 'string' ? r.openedAt : new Date().toISOString(),
      closedAt: typeof r.closedAt === 'string' ? r.closedAt : new Date().toISOString(),
      openingCash: roundMoney(Math.max(0, safeFiniteNumber(r.openingCash, 0)), shiftDecimals),
      cashSales: roundMoney(Math.max(0, safeFiniteNumber(r.cashSales, 0)), shiftDecimals),
      creditSales: roundMoney(Math.max(0, safeFiniteNumber(r.creditSales, 0)), shiftDecimals),
      expectedCash: roundMoney(Math.max(0, safeFiniteNumber(r.expectedCash, 0)), shiftDecimals),
      actualCash: roundMoney(Math.max(0, safeFiniteNumber(r.actualCash, 0)), shiftDecimals),
      variance: roundMoney(safeFiniteNumber(r.variance, 0), shiftDecimals),
      note: String(r.note || '').slice(0, 300),
      closedBy: String(r.closedBy || 'مالك المحل').slice(0, 80),
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
    });
  }

  const auditLogs: AuditLogEntry[] = Array.isArray(obj.auditLogs)
    ? obj.auditLogs
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && 'id' in a))
        .slice(0, 200)
        .map((a) => ({
          id: String(a.id),
          createdAt: typeof a.createdAt === 'string' ? a.createdAt : new Date().toISOString(),
          actor:
            a.actor === 'owner' || a.actor === 'cashier' || a.actor === 'vendor' || a.actor === 'system'
              ? a.actor
              : 'system',
          action: String(a.action || '').slice(0, 80),
          details: String(a.details || '').slice(0, 300),
        }))
    : fallback.auditLogs;

  const maxInv = sales.reduce((max, s) => Math.max(max, s.invoiceNumber), 0);
  const receiptSettings =
    obj.receiptSettings && typeof obj.receiptSettings === 'object' && !Array.isArray(obj.receiptSettings)
      ? { ...fallback.receiptSettings, ...(obj.receiptSettings as Partial<PosAppState['receiptSettings']>) }
      : fallback.receiptSettings;

  return {
    ok: true,
    skippedCount,
    state: {
      ...fallback,
      products,
      customers,
      sales,
      shifts,
      auditLogs,
      receiptSettings,
      theme: obj.theme === 'light' || obj.theme === 'dark' ? obj.theme : fallback.theme,
      // Always preserve hardware deviceId so licensing stays bound to this machine
      deviceId: fallback.deviceId,
      nextInvoiceNumber: Math.max(Math.floor(safeFiniteNumber(obj.nextInvoiceNumber, 1)), maxInv + 1),
      updatedAt: new Date().toISOString(),
    },
  };
}

// Protect spreadsheet apps from CSV formula injection
export function escapeCsvCell(value: string | number | undefined | null): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function productsToCsv(products: Product[], includeCost: boolean): string {
  const headers = includeCost
    ? ['name', 'barcode', 'category', 'price', 'cost', 'stock', 'minStock', 'unit', 'expiryDate']
    : ['name', 'barcode', 'category', 'price', 'stock', 'minStock', 'unit', 'expiryDate'];

  const rows = products.map((p) => {
    const vals = includeCost
      ? [p.name, p.barcode, p.category, p.price, p.cost, p.stock, p.minStock, p.unit, p.expiryDate ?? '']
      : [p.name, p.barcode, p.category, p.price, p.stock, p.minStock, p.unit, p.expiryDate ?? ''];
    return vals.map(escapeCsvCell).join(',');
  });

  return '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
}

/**
 * Full RFC 4180 CSV parser handling quoted commas, escaped quotes (""),
 * multiline quoted fields, CRLF/LF/CR endings, and UTF-8 Arabic text.
 */
export function parseCsvRecords(csvText: string): {
  rows: string[][];
  error: string | null;
} {
  const input = String(csvText ?? '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStartedQuoted = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
      fieldStartedQuoted = true;
    } else if (ch === ',') {
      row.push(fieldStartedQuoted ? field : field.trim());
      field = '';
      fieldStartedQuoted = false;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(fieldStartedQuoted ? field : field.trim());
      if (row.some((c) => c.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
      fieldStartedQuoted = false;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    return {
      rows: [],
      error: 'ملف CSV غير صالح: توجد علامة اقتباس غير مغلقة',
    };
  }

  row.push(fieldStartedQuoted ? field : field.trim());
  if (row.some((c) => c.trim().length > 0)) {
    rows.push(row);
  }

  return { rows, error: null };
}

function unescapeFormulaNeutralized(value: string): string {
  const trimmed = value.trim();
  if (/^'[=+\-@\t\r]/.test(trimmed)) {
    return trimmed.slice(1);
  }
  return trimmed;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export interface CsvImportResult {
  products: Product[];
  errors: string[];
  duplicates: string[];
  skipped: number;
}

export function parseProductsCsv(
  csvText: string,
  existingProducts: Product[] = []
): CsvImportResult {
  const MAX_ROWS = 10_000;
  const { rows, error } = parseCsvRecords(csvText);
  if (error) {
    return { products: [], errors: [error], duplicates: [], skipped: 0 };
  }
  if (rows.length < 2) {
    return {
      products: [],
      errors: ['ملف CSV فارغ أو لا يحتوي على صفوف بيانات'],
      duplicates: [],
      skipped: 0,
    };
  }
  if (rows.length - 1 > MAX_ROWS) {
    return {
      products: [],
      errors: [`يتجاوز الملف الحد الأقصى المسموح (${MAX_ROWS} منتج)`],
      duplicates: [],
      skipped: 0,
    };
  }

  const headers = rows[0].map((h) => unescapeFormulaNeutralized(h).toLowerCase());
  const idx = (name: string) => headers.indexOf(name.toLowerCase());

  const nameIdx = idx('name');
  const priceIdx = idx('price');
  if (nameIdx === -1 || priceIdx === -1) {
    return {
      products: [],
      errors: ['يجب أن يحتوي الملف على أعمدة name و price على الأقل'],
      duplicates: [],
      skipped: 0,
    };
  }

  const barcodeIdx = idx('barcode');
  const categoryIdx = idx('category');
  const costIdx = idx('cost');
  const stockIdx = idx('stock');
  const minStockIdx = idx('minstock');
  const unitIdx = idx('unit');
  const expiryIdx = idx('expirydate');

  const seenBarcodes = new Set<string>(
    existingProducts
      .map((p) => (p.barcode || '').trim().toLowerCase())
      .filter((b) => b.length > 0)
  );
  const seenNames = new Set<string>(
    existingProducts
      .map((p) => (p.name || '').trim().toLowerCase())
      .filter((n) => n.length > 0)
  );

  const products: Product[] = [];
  const errors: string[] = [];
  const duplicates: string[] = [];
  const nowIso = new Date().toISOString();
  const stamp = Date.now();
  let skipped = 0;

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const rowNum = r + 1;
    const rawName = cols[nameIdx] ?? '';
    const name = unescapeFormulaNeutralized(rawName).replace(/\r\n|\r|\n/g, ' ').trim();
    const rawPrice = unescapeFormulaNeutralized(cols[priceIdx] ?? '');
    const price = rawPrice === '' ? NaN : Number(rawPrice);

    if (!name || name.length > 160) {
      errors.push(`تخطي الصف ${rowNum}: اسم المنتج فارغ أو طويل جداً`);
      skipped++;
      continue;
    }
    if (!Number.isFinite(price) || price < 0 || price > 1_000_000_000) {
      errors.push(`تخطي الصف ${rowNum} (${name}): سعر غير صالح`);
      skipped++;
      continue;
    }

    const rawCost = costIdx >= 0 ? unescapeFormulaNeutralized(cols[costIdx] ?? '') : '';
    const cost = rawCost === '' ? 0 : Number(rawCost);
    if (!Number.isFinite(cost) || cost < 0 || cost > 1_000_000_000) {
      errors.push(`تخطي الصف ${rowNum} (${name}): سعر التكلفة غير صالح`);
      skipped++;
      continue;
    }

    const rawStock = stockIdx >= 0 ? unescapeFormulaNeutralized(cols[stockIdx] ?? '') : '';
    const stock = rawStock === '' ? 0 : Number(rawStock);
    if (!Number.isFinite(stock) || stock < 0 || stock > 1_000_000_000) {
      errors.push(`تخطي الصف ${rowNum} (${name}): كمية المخزون غير صالحة`);
      skipped++;
      continue;
    }

    const rawMinStock = minStockIdx >= 0 ? unescapeFormulaNeutralized(cols[minStockIdx] ?? '') : '';
    const minStock = rawMinStock === '' ? 5 : Number(rawMinStock);
    if (!Number.isFinite(minStock) || minStock < 0 || minStock > 1_000_000_000) {
      errors.push(`تخطي الصف ${rowNum} (${name}): الحد الأدنى للمخزون غير صالح`);
      skipped++;
      continue;
    }

    const providedBarcode =
      barcodeIdx >= 0 ? unescapeFormulaNeutralized(cols[barcodeIdx] ?? '').slice(0, 64) : '';
    const barcode = providedBarcode || `6280${String(stamp).slice(-6)}${r}`;

    const normBarcode = barcode.trim().toLowerCase();
    const normName = name.trim().toLowerCase();

    if (providedBarcode && seenBarcodes.has(normBarcode)) {
      duplicates.push(`الصف ${rowNum}: الباركود "${barcode}" مكرر (${name})`);
      skipped++;
      continue;
    }
    if (seenNames.has(normName)) {
      duplicates.push(`الصف ${rowNum}: اسم المنتج "${name}" مكرر`);
      skipped++;
      continue;
    }

    let expiryDate: string | undefined;
    if (expiryIdx >= 0) {
      const rawExp = unescapeFormulaNeutralized(cols[expiryIdx] ?? '');
      if (rawExp) {
        if (!isValidIsoDate(rawExp)) {
          errors.push(`تخطي الصف ${rowNum} (${name}): تاريخ الصلاحية يجب أن يكون بصيغة YYYY-MM-DD`);
          skipped++;
          continue;
        }
        expiryDate = rawExp;
      }
    }

    const category =
      categoryIdx >= 0 && unescapeFormulaNeutralized(cols[categoryIdx] ?? '')
        ? unescapeFormulaNeutralized(cols[categoryIdx]).slice(0, 80)
        : 'مواد غذائية';
    const unit =
      unitIdx >= 0 && unescapeFormulaNeutralized(cols[unitIdx] ?? '')
        ? unescapeFormulaNeutralized(cols[unitIdx]).slice(0, 40)
        : 'حبة';

    seenBarcodes.add(normBarcode);
    seenNames.add(normName);

    products.push({
      id: `p_${stamp}_${r}`,
      name,
      barcode,
      category,
      price: roundMoney(price),
      cost: roundMoney(cost),
      stock: Math.floor(stock),
      minStock: Math.floor(minStock),
      unit,
      expiryDate,
      updatedAt: nowIso,
    });
  }

  return { products, errors, duplicates, skipped };
}

export function buildWhatsAppUrl(phone: string | undefined, message: string): string {
  const digits = (phone || '').replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function formatCurrency(value: number, currency = '', decimals = 2): string {
  return formatMoney(value, currency, decimals);
}

export function formatDateTimeAr(isoString: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

export function getPlanLabel(plan: PlanId | null): string {
  switch (plan) {
    case 'weekly':
      return 'أسبوعية ($5)';
    case 'monthly':
      return 'شهرية ($15)';
    case 'yearly':
      return 'سنوية ($120)';
    case 'lifetime':
      return 'مدى الحياة ($250–$300)';
    default:
      return 'تجريبية';
  }
}

export function daysUntil(isoDate: string | null): number | null {
  if (!isoDate) return null;
  const diff = new Date(isoDate).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
}
