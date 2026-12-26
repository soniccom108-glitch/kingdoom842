import type {
  CartItem,
  Customer,
  PlanId,
  Product,
  SaleRecord,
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

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function calculateCartTotals(
  cart: CartItem[],
  rawDiscount: number,
  rawPaidAmount: number,
  paymentMode: 'cash' | 'credit'
): CartTotals {
  const subtotal = roundMoney(cart.reduce((sum, item) => sum + item.price * item.qty, 0));
  const totalCost = roundMoney(cart.reduce((sum, item) => sum + item.cost * item.qty, 0));
  const discount = roundMoney(Math.max(0, Math.min(rawDiscount || 0, subtotal)));
  const total = roundMoney(Math.max(0, subtotal - discount));
  const netProfit = roundMoney(total - totalCost);
  const paid = roundMoney(Math.max(0, rawPaidAmount || 0));
  const changeAmount = paymentMode === 'cash' ? roundMoney(Math.max(0, paid - total)) : 0;
  const itemCount = cart.reduce((sum, item) => sum + item.qty, 0);
  const isPaymentSufficient =
    cart.length > 0 && (paymentMode === 'credit' || paid >= total);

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

  const todayMs = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();

  for (const product of products) {
    if (!product.expiryDate) continue;
    const expMs = new Date(`${product.expiryDate}T00:00:00`).getTime();
    if (Number.isNaN(expMs)) continue;
    const daysLeft = Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
    if (daysLeft < 0) {
      expired.push(product);
    } else if (daysLeft <= expiryThresholdDays) {
      expiringSoon.push({ ...product, daysLeft });
    }
  }

  expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft);
  return { lowStock, expiringSoon, expired };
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

export function computeSalesKpis(sales: SaleRecord[]): {
  totalSales: number;
  totalProfit: number;
  marginPct: number;
  cashSales: number;
  creditSales: number;
  invoiceCount: number;
  profitByItem: ProfitByItemRow[];
} {
  let totalSales = 0;
  let totalProfit = 0;
  let cashSales = 0;
  let creditSales = 0;
  const itemMap = new Map<string, ProfitByItemRow>();

  for (const sale of sales) {
    totalSales += sale.total;
    totalProfit += sale.netProfit;
    if (sale.paymentMode === 'cash') {
      cashSales += sale.total;
    } else {
      creditSales += sale.total;
    }

    for (const item of sale.items) {
      const existing = itemMap.get(item.productId);
      if (existing) {
        existing.qtySold += item.qty;
        existing.revenue = roundMoney(existing.revenue + item.lineTotal);
        existing.cost = roundMoney(existing.cost + item.cost * item.qty);
        existing.profit = roundMoney(existing.profit + item.lineProfit);
      } else {
        itemMap.set(item.productId, {
          productId: item.productId,
          name: item.name,
          qtySold: item.qty,
          revenue: roundMoney(item.lineTotal),
          cost: roundMoney(item.cost * item.qty),
          profit: roundMoney(item.lineProfit),
          marginPct: 0,
        });
      }
    }
  }

  const profitByItem = Array.from(itemMap.values())
    .map((row) => ({
      ...row,
      marginPct: row.revenue > 0 ? roundMoney((row.profit / row.revenue) * 100) : 0,
    }))
    .sort((a, b) => b.profit - a.profit);

  return {
    totalSales: roundMoney(totalSales),
    totalProfit: roundMoney(totalProfit),
    marginPct: totalSales > 0 ? roundMoney((totalProfit / totalSales) * 100) : 0,
    cashSales: roundMoney(cashSales),
    creditSales: roundMoney(creditSales),
    invoiceCount: sales.length,
    profitByItem,
  };
}

export function calculateShiftReconciliation(
  openingCash: number,
  cashSales: number,
  actualCash: number
): { expectedCash: number; variance: number } {
  const expectedCash = roundMoney(openingCash + cashSales);
  const variance = roundMoney(actualCash - expectedCash);
  return { expectedCash, variance };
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

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseProductsCsv(csvText: string): {
  products: Product[];
  errors: string[];
} {
  const clean = csvText.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { products: [], errors: ['ملف CSV فارغ أو لا يحتوي على صفوف بيانات'] };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = (name: string) => headers.indexOf(name.toLowerCase());

  const nameIdx = idx('name');
  const priceIdx = idx('price');
  if (nameIdx === -1 || priceIdx === -1) {
    return {
      products: [],
      errors: ['يجب أن يحتوي الملف على أعمدة name و price على الأقل'],
    };
  }

  const products: Product[] = [];
  const errors: string[] = [];

  for (let r = 1; r < lines.length; r++) {
    const cols = splitCsvLine(lines[r]);
    const name = (cols[nameIdx] || '').replace(/^'/, '').trim();
    const price = Number(cols[priceIdx]);
    if (!name || Number.isNaN(price) || price < 0) {
      errors.push(`تخطي الصف ${r + 1}: اسم أو سعر غير صالح`);
      continue;
    }
    const costRaw = idx('cost') >= 0 ? Number(cols[idx('cost')]) : 0;
    const stockRaw = idx('stock') >= 0 ? Number(cols[idx('stock')]) : 0;
    const minStockRaw = idx('minstock') >= 0 ? Number(cols[idx('minstock')]) : 5;
    const barcode =
      idx('barcode') >= 0 && cols[idx('barcode')]
        ? cols[idx('barcode')].replace(/^'/, '').trim()
        : `6280${String(Date.now()).slice(-6)}${r}`;
    const category =
      idx('category') >= 0 && cols[idx('category')]
        ? cols[idx('category')].replace(/^'/, '').trim()
        : 'مواد غذائية';
    const unit =
      idx('unit') >= 0 && cols[idx('unit')]
        ? cols[idx('unit')].replace(/^'/, '').trim()
        : 'حبة';
    const expiryDate =
      idx('expirydate') >= 0 && cols[idx('expirydate')]
        ? cols[idx('expirydate')].replace(/^'/, '').trim()
        : undefined;

    products.push({
      id: `p_${Date.now()}_${r}`,
      name,
      barcode,
      category,
      price: roundMoney(price),
      cost: Number.isNaN(costRaw) || costRaw < 0 ? 0 : roundMoney(costRaw),
      stock: Number.isNaN(stockRaw) || stockRaw < 0 ? 0 : Math.floor(stockRaw),
      minStock: Number.isNaN(minStockRaw) || minStockRaw < 0 ? 5 : Math.floor(minStockRaw),
      unit,
      expiryDate: expiryDate || undefined,
    });
  }

  return { products, errors };
}

export function buildWhatsAppUrl(phone: string | undefined, message: string): string {
  const digits = (phone || '').replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function formatCurrency(value: number, currency = '$'): string {
  const formatted = roundMoney(value).toFixed(2);
  return `${formatted} ${currency}`;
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
