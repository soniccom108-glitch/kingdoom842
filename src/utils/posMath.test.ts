import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCartTotals,
  calculateShiftReconciliation,
  computeInventorySummary,
  computeSalesKpis,
  computeShiftWindowSales,
  escapeCsvCell,
  filterProducts,
  findProductsByBarcode,
  getStockAlerts,
  isCustomerOverLimit,
  isValidIsoDate,
  parseCsvRecords,
  parseProductsCsv,
  productsToCsv,
  sanitizeRestoredState,
  validateProductInput,
} from './posMath';
import { BarcodeWedgeDetector } from './barcodeScanner';
import type { CartItem, Customer, PosAppState, Product, SaleRecord, ShiftRecord } from '../types/pos';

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

test('parseProductsCsv handles quoted commas, escaped quotes, multiline Arabic fields, and BOM', () => {
  const csv =
    '\uFEFFname,barcode,category,price,cost,stock,minStock,unit,expiryDate\r\n' +
    '"زيت زيتون, ""بكر ممتاز""\nعبوة عائلية",6289990001,"الزيوت, والدهون",15.5,10,12,3,تنكة,2027-12-31\r\n';
  const raw = parseCsvRecords(csv);
  assert.equal(raw.error, null);
  assert.equal(raw.rows[1][0], 'زيت زيتون, "بكر ممتاز"\nعبوة عائلية');

  const result = parseProductsCsv(csv);
  assert.equal(result.errors.length, 0);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].name, 'زيت زيتون, "بكر ممتاز" عبوة عائلية');
  assert.equal(result.products[0].category, 'الزيوت, والدهون');
  assert.equal(result.products[0].price, 15.5);
});

test('parseProductsCsv reports unclosed quotes, invalid fields, and intra-file/existing duplicates', () => {
  const badQuote = 'name,barcode,price\n"صنف غير مغلق,123,5';
  const badQuoteRes = parseProductsCsv(badQuote);
  assert.ok(badQuoteRes.errors.length > 0);
  assert.equal(badQuoteRes.products.length, 0);

  const dupAndInvalid =
    'name,barcode,category,price,cost,stock,minStock,unit,expiryDate\n' +
    'أرز بسمتي 5 كجم,6281001001,الحبوب,12,8,10,2,كيس,2027-01-01\n' +
    'شاي فاخر,6285550001,مشروبات,6,4,10,2,علبة,2027-05-01\n' +
    'شاي فاخر مكرر,6285550001,مشروبات,7,4,10,2,علبة,2027-05-01\n' +
    'صنف خاطئ,6285550002,عام,-5,2,10,2,حبة,bad-date\n';
  const res = parseProductsCsv(dupAndInvalid, sampleProducts);
  assert.equal(res.products.length, 1);
  assert.equal(res.products[0].barcode, '6285550001');
  assert.equal(res.duplicates.length, 2);
  assert.ok(res.errors.length >= 1);
});

test('computeSalesKpis allocates invoice discount proportionally so sum(profitByItem) matches totalProfit', () => {
  const sales: SaleRecord[] = [
    {
      id: 's-disc',
      invoiceNumber: 201,
      createdAt: '2026-12-26T12:00:00Z',
      paymentMode: 'cash',
      items: [
        { productId: 'p1', name: 'أرز', qty: 1, price: 60, cost: 40, lineTotal: 60, lineProfit: 20 },
        { productId: 'p2', name: 'زيت', qty: 1, price: 40, cost: 30, lineTotal: 40, lineProfit: 10 },
      ],
      subtotal: 100,
      discount: 10,
      total: 90,
      totalCost: 70,
      netProfit: 20,
      paidAmount: 90,
      changeAmount: 0,
      cashierRole: 'owner',
    },
  ];
  const kpis = computeSalesKpis(sales);
  const summedItemProfit = Number(
    kpis.profitByItem.reduce((acc, item) => acc + item.profit, 0).toFixed(2)
  );
  assert.equal(kpis.totalProfit, 20);
  assert.equal(summedItemProfit, kpis.totalProfit);
});

test('isValidIsoDate and DST-proof getStockAlerts reject impossible calendar dates', () => {
  assert.equal(isValidIsoDate('2026-02-28'), true);
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('2026-13-01'), false);
  assert.equal(isValidIsoDate('not-a-date'), false);

  const products: Product[] = [
    { id: 'd1', name: 'تاريخ غير صالح', barcode: '111', category: 'عام', price: 5, cost: 3, stock: 5, minStock: 1, unit: 'حبة', expiryDate: '2026-02-30' },
    { id: 'd2', name: 'منتهي أمس UTC', barcode: '222', category: 'عام', price: 5, cost: 3, stock: 5, minStock: 1, unit: 'حبة', expiryDate: '2026-03-07' },
    { id: 'd3', name: 'قريب الانتهاء', barcode: '333', category: 'عام', price: 5, cost: 3, stock: 5, minStock: 1, unit: 'حبة', expiryDate: '2026-03-09' },
  ];
  // Crosses US DST spring-forward date (2026-03-08)
  const alerts = getStockAlerts(products, new Date('2026-03-08T23:30:00Z'), 1);
  assert.deepEqual(alerts.expired.map((p) => p.id), ['d2']);
  assert.deepEqual(alerts.expiringSoon.map((p) => p.id), ['d3']);
  assert.equal(alerts.expiringSoon[0].daysLeft, 1);
});

test('findProductsByBarcode normalizes Arabic-Indic digits and exposes duplicates', () => {
  const dupProducts: Product[] = [
    ...sampleProducts,
    {
      id: 'p4',
      name: 'أرز مكرر',
      barcode: '6281001001',
      category: 'الحبوب',
      price: 13,
      cost: 9,
      stock: 5,
      minStock: 2,
      unit: 'كيس',
    },
  ];
  const arabicDigitsMatches = findProductsByBarcode(dupProducts, '٦٢٨١٠٠١٠٠١');
  assert.equal(arabicDigitsMatches.length, 2);
  const singleMatch = findProductsByBarcode(dupProducts, '۶۲۸۱۰۰۱۰۰۲');
  assert.equal(singleMatch.length, 1);
  assert.equal(singleMatch[0].id, 'p2');
});

test('validateProductInput enforces bounds, valid expiry dates, and unique barcodes', () => {
  assert.equal(
    validateProductInput(
      { name: 'زيت', barcode: '6281001001', category: 'زيوت', unit: 'عبوة', price: 10, cost: 7, stock: 5, minStock: 2 },
      sampleProducts
    ).ok,
    false
  );
  assert.equal(
    validateProductInput(
      { name: 'زيت', barcode: '999999', category: 'زيوت', unit: 'عبوة', price: NaN, cost: 7, stock: 5, minStock: 2 },
      sampleProducts
    ).ok,
    false
  );
  assert.equal(
    validateProductInput(
      { name: 'زيت', barcode: '999999', category: 'زيوت', unit: 'عبوة', price: 10, cost: 7, stock: 5, minStock: 2, expiryDate: '2026-02-30' },
      sampleProducts
    ).ok,
    false
  );
  assert.equal(
    validateProductInput(
      { name: 'زيت', barcode: '6281001001', category: 'زيوت', unit: 'عبوة', price: 10, cost: 7, stock: 5, minStock: 2, expiryDate: '2027-01-15' },
      sampleProducts,
      'p1'
    ).ok,
    true
  );
});

test('computeInventorySummary and refunded sale exclusion preserve financial consistency', () => {
  const summary = computeInventorySummary(sampleProducts);
  assert.equal(summary.productCount, 3);
  assert.equal(summary.totalUnits, 31);
  assert.equal(summary.totalCostValue, 182.3);
  assert.equal(summary.totalRetailValue, 259.5);
  assert.equal(summary.potentialProfit, 77.2);

  const sales: SaleRecord[] = [
    {
      id: 'active1',
      invoiceNumber: 1,
      createdAt: '2026-12-26T10:00:00Z',
      paymentMode: 'cash',
      items: [{ productId: 'p1', name: 'أرز', qty: 1, price: 20, cost: 12, lineTotal: 20, lineProfit: 8 }],
      subtotal: 20,
      discount: 0,
      total: 20,
      totalCost: 12,
      netProfit: 8,
      paidAmount: 20,
      changeAmount: 0,
      cashierRole: 'owner',
    },
    {
      id: 'ref1',
      invoiceNumber: 2,
      createdAt: '2026-12-26T11:00:00Z',
      paymentMode: 'cash',
      items: [{ productId: 'p2', name: 'حليب', qty: 2, price: 5, cost: 3, lineTotal: 10, lineProfit: 4 }],
      subtotal: 10,
      discount: 0,
      total: 10,
      totalCost: 6,
      netProfit: 4,
      paidAmount: 10,
      changeAmount: 0,
      cashierRole: 'owner',
      status: 'refunded',
      refundedAt: '2026-12-26T11:05:00Z',
      refundReason: 'خطأ',
    },
  ];
  const kpis = computeSalesKpis(sales);
  assert.equal(kpis.invoiceCount, 1);
  assert.equal(kpis.totalSales, 20);
  assert.equal(kpis.totalProfit, 8);
  assert.equal(kpis.cashSales, 20);
  assert.equal(kpis.refundedCount, 1);
  assert.equal(kpis.refundedTotal, 10);
});

test('computeShiftWindowSales includes only active sales created after the latest closed shift', () => {
  const shifts: ShiftRecord[] = [
    {
      id: 'sh1',
      openedAt: '2026-12-25T08:00:00Z',
      closedAt: '2026-12-25T16:00:00Z',
      openingCash: 0,
      cashSales: 100,
      creditSales: 0,
      expectedCash: 100,
      actualCash: 100,
      variance: 0,
      note: '',
      closedBy: 'مالك',
    },
  ];
  const sales: SaleRecord[] = [
    {
      id: 'old',
      invoiceNumber: 1,
      createdAt: '2026-12-25T15:59:59Z',
      paymentMode: 'cash',
      items: [],
      subtotal: 100,
      discount: 0,
      total: 100,
      totalCost: 70,
      netProfit: 30,
      paidAmount: 100,
      changeAmount: 0,
      cashierRole: 'owner',
    },
    {
      id: 'newCash',
      invoiceNumber: 2,
      createdAt: '2026-12-25T17:00:00Z',
      paymentMode: 'cash',
      items: [],
      subtotal: 45,
      discount: 0,
      total: 45,
      totalCost: 30,
      netProfit: 15,
      paidAmount: 50,
      changeAmount: 5,
      cashierRole: 'cashier',
    },
    {
      id: 'newRefunded',
      invoiceNumber: 3,
      createdAt: '2026-12-25T17:10:00Z',
      paymentMode: 'cash',
      items: [],
      subtotal: 30,
      discount: 0,
      total: 30,
      totalCost: 20,
      netProfit: 10,
      paidAmount: 30,
      changeAmount: 0,
      cashierRole: 'cashier',
      status: 'refunded',
    },
    {
      id: 'newCredit',
      invoiceNumber: 4,
      createdAt: '2026-12-25T17:20:00Z',
      paymentMode: 'credit',
      items: [],
      subtotal: 20,
      discount: 0,
      total: 20,
      totalCost: 12,
      netProfit: 8,
      paidAmount: 0,
      changeAmount: 0,
      cashierRole: 'cashier',
    },
  ];
  const win = computeShiftWindowSales(sales, shifts);
  assert.equal(win.openedAt, '2026-12-25T16:00:00Z');
  assert.equal(win.cashSales, 45);
  assert.equal(win.creditSales, 20);
  assert.equal(win.invoiceCount, 2);
});

test('sanitizeRestoredState filters corrupt items, clamps non-finite values, and preserves deviceId', () => {
  const fallback: PosAppState = {
    products: [],
    customers: [],
    sales: [],
    shifts: [],
    auditLogs: [],
    receiptSettings: {
      template: '80mm',
      shopName: 'متجر',
      logoMode: 'text',
      logoText: 'م',
      logoImageDataUrl: '',
      phone: '',
      address: '',
      footerNote: '',
      showQr: true,
      taxNumber: '',
      currency: 'USD',
      primaryDecimals: 2,
      secondaryCurrency: 'SYP',
      secondaryDecimals: 0,
      exchangeRate: 15000,
      showDualCurrency: true,
    },
    theme: 'dark',
    deviceId: 'MG-KEEP-9999',
    nextInvoiceNumber: 1,
  };
  const raw = {
    deviceId: 'MG-STOLEN-0000',
    theme: 'light',
    products: [
      { id: 'ok1', name: 'منتج صالح', barcode: '123', price: '12.5', cost: Infinity, stock: -3, minStock: 2 },
      null,
      { broken: true },
    ],
    customers: [{ id: 'c1', name: 'عميل', debt: 'NaN', payments: [null, { id: 'p1', amount: 5, date: '2026-01-01', note: 'دفعة' }] }],
    sales: [
      {
        id: 's1',
        invoiceNumber: 10,
        items: [{ productId: 'ok1', name: 'منتج', qty: 2, price: 12.5, cost: 8, lineTotal: 25, lineProfit: 9 }],
        total: 25,
        status: 'refunded',
      },
      { id: 'emptySale', items: [] },
    ],
    shifts: [],
  };
  const res = sanitizeRestoredState(raw, fallback);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.state.deviceId, 'MG-KEEP-9999');
  assert.equal(res.state.products.length, 1);
  assert.equal(res.state.products[0].cost, 0);
  assert.equal(res.state.products[0].stock, 0);
  assert.equal(res.state.customers[0].debt, 0);
  assert.equal(res.state.customers[0].payments.length, 1);
  assert.equal(res.state.sales.length, 1);
  assert.equal(res.state.sales[0].status, 'refunded');
  assert.equal(res.state.nextInvoiceNumber, 11);
  assert.equal(res.skippedCount, 3);
});

test('BarcodeWedgeDetector normalizes Arabic-Indic digits, resets on Escape/Tab, and enforces maxLength', () => {
  const detector = new BarcodeWedgeDetector({ maxIntervalMs: 65, minLength: 4, maxLength: 6 });
  assert.equal(detector.feed('٦', 100), null);
  assert.equal(detector.feed('٢', 120), null);
  assert.equal(detector.feed('٨', 140), null);
  assert.equal(detector.feed('١', 160), null);
  assert.equal(detector.feed('Enter', 180), '6281');

  // Escape clears buffered scan
  detector.feed('1', 300);
  detector.feed('2', 320);
  detector.feed('Escape', 330);
  detector.feed('3', 340);
  detector.feed('4', 350);
  assert.equal(detector.feed('Enter', 360), null);

  // Oversized burst (> maxLength) is completely rejected and never emits a trailing prefix
  for (let i = 0; i < 12; i++) {
    detector.feed(String(i % 10), 500 + i * 10);
  }
  assert.equal(detector.feed('Enter', 630), null);

  // Subsequent normal scan after overflow works cleanly
  assert.equal(detector.feed('1', 800), null);
  assert.equal(detector.feed('2', 820), null);
  assert.equal(detector.feed('3', 840), null);
  assert.equal(detector.feed('4', 860), null);
  assert.equal(detector.feed('Enter', 880), '1234');
});

test('financial helpers respect configurable 0-decimal and 3-decimal currencies', () => {
  // 3-decimal currency (e.g., KWD / JOD / BHD)
  const kwdCart: CartItem[] = [
    { productId: 'k1', name: 'عطر', barcode: '1', price: 1.255, cost: 0.75, qty: 3, unit: 'حبة' },
  ];
  const kwdTotals = calculateCartTotals(kwdCart, 0.255, 5, 'cash', 3);
  assert.equal(kwdTotals.subtotal, 3.765);
  assert.equal(kwdTotals.total, 3.51);
  assert.equal(kwdTotals.totalCost, 2.25);
  assert.equal(kwdTotals.netProfit, 1.26);
  assert.equal(kwdTotals.changeAmount, 1.49);

  const kwdShift = calculateShiftReconciliation(10.125, 3.51, 13.63, 3);
  assert.equal(kwdShift.expectedCash, 13.635);
  assert.equal(kwdShift.variance, -0.005);

  // 0-decimal currency (e.g., SYP / JPY)
  const sypCart: CartItem[] = [
    { productId: 'y1', name: 'خبز', barcode: '2', price: 1500, cost: 1000, qty: 3, unit: 'ربطة' },
  ];
  const sypTotals = calculateCartTotals(sypCart, 200.4, 5000, 'cash', 0);
  assert.equal(sypTotals.subtotal, 4500);
  assert.equal(sypTotals.discount, 200);
  assert.equal(sypTotals.total, 4300);
  assert.equal(sypTotals.changeAmount, 700);

  const sypSales: SaleRecord[] = [
    {
      id: 'sy1',
      invoiceNumber: 1,
      createdAt: '2026-12-30T08:00:00Z',
      paymentMode: 'cash',
      items: [{ productId: 'y1', name: 'خبز', qty: 3, price: 1500, cost: 1000, lineTotal: 4500, lineProfit: 1500 }],
      subtotal: 4500,
      discount: 200,
      total: 4300,
      totalCost: 3000,
      netProfit: 1300,
      paidAmount: 5000,
      changeAmount: 700,
      cashierRole: 'cashier',
    },
  ];
  const sypKpis = computeSalesKpis(sypSales, 0);
  assert.equal(sypKpis.totalSales, 4300);
  assert.equal(sypKpis.totalProfit, 1300);
  assert.equal(computeShiftWindowSales(sypSales, [], 0).cashSales, 4300);
});

test('sanitizeRestoredState preserves 3-decimal sale precision and empty currency never prints $', async () => {
  const { formatCurrency } = await import('./posMath');
  assert.equal(formatCurrency(12.5, '', 2), '12.50');
  assert.equal(formatCurrency(12.5), '12.50');

  const fallback: PosAppState = {
    products: [],
    customers: [],
    sales: [],
    shifts: [],
    auditLogs: [],
    receiptSettings: {
      template: '80mm',
      shopName: 'متجر',
      logoMode: 'text',
      logoText: 'م',
      logoImageDataUrl: '',
      phone: '',
      address: '',
      footerNote: '',
      showQr: true,
      taxNumber: '',
      currency: '',
      primaryDecimals: 2,
    },
    theme: 'dark',
    deviceId: 'D-KEEP',
    nextInvoiceNumber: 1,
  };
  const restored = sanitizeRestoredState(
    {
      products: [],
      customers: [],
      shifts: [],
      sales: [
        {
          id: 's-kwd',
          invoiceNumber: 5,
          createdAt: '2026-12-30T10:00:00Z',
          paymentMode: 'cash',
          items: [{ productId: 'p1', name: 'عطر', qty: 1, price: 1.255, cost: 0.75, lineTotal: 1.255, lineProfit: 0.505 }],
          subtotal: 1.255,
          discount: 0,
          total: 1.255,
          totalCost: 0.75,
          netProfit: 0.505,
          paidAmount: 2,
          changeAmount: 0.745,
          cashierRole: 'cashier',
          currency: 'KWD',
          primaryDecimals: 3,
        },
      ],
    },
    fallback
  );
  assert.equal(restored.ok, true);
  if (!restored.ok) return;
  assert.equal(restored.state.sales[0].total, 1.255);
  assert.equal(restored.state.sales[0].changeAmount, 0.745);
  assert.equal(restored.state.sales[0].currency, 'KWD');
});




