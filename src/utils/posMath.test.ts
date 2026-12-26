import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCartTotals,
  calculateShiftReconciliation,
  computeSalesKpis,
  escapeCsvCell,
  filterProducts,
  getStockAlerts,
  isCustomerOverLimit,
  parseProductsCsv,
  productsToCsv,
} from './posMath';
import { BarcodeWedgeDetector } from './barcodeScanner';
import type { CartItem, Customer, Product, SaleRecord } from '../types/pos';

const sampleProducts: Product[] = [
  {
    id: 'p1',
    name: 'أرز بسمتي 5 كجم',
    barcode: '6281001001',
    category: 'الحبوب والبقوليات',
    price: 12,
    cost: 8.5,
    stock: 20,
    minStock: 5,
    unit: 'كيس',
    expiryDate: '2027-06-01',
  },
  {
    id: 'p2',
    name: 'حليب كامل الدسم 1 لتر',
    barcode: '6281001002',
    category: 'الألبان والأجبان',
    price: 2.5,
    cost: 1.7,
    stock: 3,
    minStock: 6,
    unit: 'عبوة',
    expiryDate: '2026-12-30',
  },
  {
    id: 'p3',
    name: 'لبن رائب 500 مل',
    barcode: '6281001003',
    category: 'الألبان والأجبان',
    price: 1.5,
    cost: 0.9,
    stock: 8,
    minStock: 4,
    unit: 'عبوة',
    expiryDate: '2026-12-20',
  },
];

test('calculateCartTotals computes subtotal, discount, net profit, and cash change', () => {
  const cart: CartItem[] = [
    { productId: 'p1', name: 'أرز', barcode: '1', price: 12, cost: 8.5, qty: 2, unit: 'كيس' },
    { productId: 'p2', name: 'حليب', barcode: '2', price: 2.5, cost: 1.7, qty: 2, unit: 'عبوة' },
  ];
  const totals = calculateCartTotals(cart, 3, 30, 'cash');
  assert.equal(totals.subtotal, 29);
  assert.equal(totals.discount, 3);
  assert.equal(totals.total, 26);
  assert.equal(totals.totalCost, 20.4);
  assert.equal(totals.netProfit, 5.6);
  assert.equal(totals.changeAmount, 4);
  assert.equal(totals.itemCount, 4);
  assert.equal(totals.isPaymentSufficient, true);
});

test('calculateCartTotals caps discount at subtotal and flags insufficient cash', () => {
  const cart: CartItem[] = [
    { productId: 'p1', name: 'أرز', barcode: '1', price: 10, cost: 6, qty: 1, unit: 'كيس' },
  ];
  const cashLow = calculateCartTotals(cart, 0, 5, 'cash');
  assert.equal(cashLow.isPaymentSufficient, false);
  assert.equal(cashLow.changeAmount, 0);

  const credit = calculateCartTotals(cart, 50, 0, 'credit');
  assert.equal(credit.discount, 10);
  assert.equal(credit.total, 0);
  assert.equal(credit.isPaymentSufficient, true);
});

test('filterProducts filters by category and Arabic name/barcode', () => {
  assert.equal(filterProducts(sampleProducts, '', 'الكل').length, 3);
  assert.equal(filterProducts(sampleProducts, '', 'الألبان والأجبان').length, 2);
  assert.equal(filterProducts(sampleProducts, '6281001001', 'الكل').length, 1);
  assert.equal(filterProducts(sampleProducts, 'حليب', 'الألبان والأجبان').length, 1);
});

test('isCustomerOverLimit detects customers exceeding credit limit', () => {
  const ok: Customer = { id: 'c1', name: 'أحمد', phone: '123', debt: 50, creditLimit: 100, payments: [] };
  const over: Customer = { id: 'c2', name: 'سالم', phone: '456', debt: 120, creditLimit: 100, payments: [] };
  assert.equal(isCustomerOverLimit(ok), false);
  assert.equal(isCustomerOverLimit(over), true);
});

test('getStockAlerts classifies low stock, expiring soon, and expired products', () => {
  const alerts = getStockAlerts(sampleProducts, new Date('2026-12-26T00:00:00'), 14);
  assert.deepEqual(alerts.lowStock.map((p) => p.id), ['p2']);
  assert.deepEqual(alerts.expiringSoon.map((p) => p.id), ['p2']);
  assert.deepEqual(alerts.expired.map((p) => p.id), ['p3']);
});

test('computeSalesKpis aggregates sales, profit, margin, and profit-by-item', () => {
  const sales: SaleRecord[] = [
    {
      id: 's1',
      invoiceNumber: 101,
      createdAt: '2026-12-26T10:00:00Z',
      paymentMode: 'cash',
      items: [{ productId: 'p1', name: 'أرز', qty: 2, price: 12, cost: 8, lineTotal: 24, lineProfit: 8 }],
      subtotal: 24,
      discount: 0,
      total: 24,
      totalCost: 16,
      netProfit: 8,
      paidAmount: 24,
      changeAmount: 0,
      cashierRole: 'cashier',
    },
    {
      id: 's2',
      invoiceNumber: 102,
      createdAt: '2026-12-26T11:00:00Z',
      paymentMode: 'credit',
      items: [{ productId: 'p2', name: 'حليب', qty: 4, price: 2.5, cost: 1.5, lineTotal: 10, lineProfit: 4 }],
      subtotal: 10,
      discount: 0,
      total: 10,
      totalCost: 6,
      netProfit: 4,
      paidAmount: 0,
      changeAmount: 0,
      cashierRole: 'owner',
    },
  ];
  const kpis = computeSalesKpis(sales);
  assert.equal(kpis.totalSales, 34);
  assert.equal(kpis.totalProfit, 12);
  assert.equal(kpis.cashSales, 24);
  assert.equal(kpis.creditSales, 10);
  assert.equal(kpis.marginPct, 35.29);
  assert.equal(kpis.profitByItem[0].productId, 'p1');
});

test('calculateShiftReconciliation computes expected cash and variance', () => {
  const balanced = calculateShiftReconciliation(100, 250.5, 350.5);
  assert.equal(balanced.expectedCash, 350.5);
  assert.equal(balanced.variance, 0);

  const short = calculateShiftReconciliation(100, 250, 342);
  assert.equal(short.variance, -8);
});

test('CSV export hides cost for cashiers, neutralizes formula injection, and round-trips', () => {
  const cashierCsv = productsToCsv(sampleProducts, false);
  assert.equal(cashierCsv.includes('cost'), false);

  const ownerCsv = productsToCsv(sampleProducts, true);
  assert.equal(ownerCsv.includes('cost'), true);
  const parsed = parseProductsCsv(ownerCsv);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.products.length, 3);
  assert.equal(parsed.products[0].cost, 8.5);

  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
});

test('BarcodeWedgeDetector catches rapid bursts ending with Enter and ignores slow typing', () => {
  const detector = new BarcodeWedgeDetector({ maxIntervalMs: 65, minLength: 4 });
  assert.equal(detector.feed('6', 1000), null);
  assert.equal(detector.feed('2', 1020), null);
  assert.equal(detector.feed('8', 1040), null);
  assert.equal(detector.feed('1', 1060), null);
  assert.equal(detector.feed('Enter', 1080), '6281');

  // Slow manual typing should NOT trigger scan
  assert.equal(detector.feed('6', 2000), null);
  assert.equal(detector.feed('2', 2200), null);
  assert.equal(detector.feed('8', 2400), null);
  assert.equal(detector.feed('1', 2600), null);
  assert.equal(detector.feed('Enter', 2800), null);
});
