import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCustomerCloudPayload,
  buildProductCloudPayload,
  buildSaleCloudPayload,
  buildShiftCloudPayload,
  buildStoreCloudPayload,
  toSafeDocId,
} from './cloudSync';
import type { PosAppState } from '../types/pos';

test('toSafeDocId sanitizes unsafe characters and enforces 128-char cap', () => {
  assert.equal(toSafeDocId('prod/123 abc@!'), 'prod_123_abc__');
  assert.equal(toSafeDocId('a'.repeat(200)).length, 128);
  assert.match(toSafeDocId('hello-world_99'), /^[a-zA-Z0-9_-]+$/);
});

test('buildStoreCloudPayload omits base64 logoImageDataUrl and clamps string sizes', () => {
  const state = {
    products: [],
    customers: [],
    sales: [],
    shifts: [],
    auditLogs: [],
    receiptSettings: {
      template: '80mm',
      shopName: 'س'.repeat(120),
      logoMode: 'image',
      logoText: 'م',
      logoImageDataUrl: 'data:image/png;base64,HUGEBLOB',
      phone: '0500000000',
      address: 'دمشق',
      footerNote: 'شكراً لزيارتكم',
      showQr: true,
      taxNumber: '12345',
      currency: '$',
    },
    theme: 'dark',
    deviceId: 'DEV-1',
    nextInvoiceNumber: 12,
  } as PosAppState;

  const payload = buildStoreCloudPayload('uid-owner-1', state);
  assert.equal(payload.shopName.length, 80);
  assert.equal('logoImageDataUrl' in payload, false);
  assert.equal(payload.template, '80mm');
  assert.equal(payload.nextInvoiceNumber, 12);
});

test('buildProductCloudPayload clamps negative numbers and enforces required keys', () => {
  const p = buildProductCloudPayload('uid-1', {
    id: 'p1',
    name: 'أرز بسمتي',
    barcode: '628100100101',
    category: 'الحبوب',
    price: -10,
    cost: 5,
    stock: 20,
    minStock: 3,
    unit: 'كيس',
    expiryDate: '2028-01-01',
  });
  assert.equal(p.price, 0);
  assert.equal(p.cost, 5);
  assert.equal(p.ownerId, 'uid-1');
});

test('buildCustomerCloudPayload caps payments array to 50 entries', () => {
  const payments = Array.from({ length: 75 }, (_, i) => ({
    id: `pay-${i}`,
    amount: 10,
    date: '2026-01-01',
    note: 'دفعة',
  }));
  const c = buildCustomerCloudPayload('uid-1', {
    id: 'c1',
    name: 'مخبز النخيل',
    phone: '0551234567',
    debt: 100,
    creditLimit: 500,
    payments,
  });
  assert.equal(c.payments.length, 50);
});

test('buildSaleCloudPayload rejects empty items and clamps line items to 200', () => {
  const empty = buildSaleCloudPayload('uid-1', {
    id: 's0',
    invoiceNumber: 1,
    createdAt: '2026-01-01T00:00:00Z',
    paymentMode: 'cash',
    items: [],
    subtotal: 0,
    discount: 0,
    total: 0,
    totalCost: 0,
    netProfit: 0,
    paidAmount: 0,
    changeAmount: 0,
    cashierRole: 'owner',
  });
  assert.equal(empty, null);

  const manyItems = Array.from({ length: 240 }, (_, i) => ({
    productId: `p-${i}`,
    name: 'صنف',
    qty: 1,
    price: 2,
    cost: 1,
    lineTotal: 2,
    lineProfit: 1,
  }));
  const sale = buildSaleCloudPayload('uid-1', {
    id: 's1',
    invoiceNumber: 2,
    createdAt: '2026-01-01T00:00:00Z',
    paymentMode: 'cash',
    items: manyItems,
    subtotal: 480,
    discount: 0,
    total: 480,
    totalCost: 240,
    netProfit: 240,
    paidAmount: 480,
    changeAmount: 0,
    cashierRole: 'cashier',
  });
  assert.ok(sale);
  assert.equal(sale.items.length, 200);
});

test('buildShiftCloudPayload guarantees safe closedBy default', () => {
  const sh = buildShiftCloudPayload('uid-1', {
    id: 'sh1',
    openedAt: '2026-01-01T08:00:00Z',
    closedAt: '2026-01-01T16:00:00Z',
    openingCash: 100,
    cashSales: 200,
    creditSales: 50,
    expectedCash: 300,
    actualCash: 300,
    variance: 0,
    note: '',
    closedBy: '',
  });
  assert.equal(sh.closedBy, 'مالك المحل');
});

test('mergeLocalAndCloudState never deletes missing records, resolves conflicts by updatedAt, honors pendingDeletes, and preserves local device/logo', async () => {
  const { mergeLocalAndCloudState } = await import('./cloudSync');
  const local: PosAppState = {
    products: [
      {
        id: 'p-shared',
        name: 'منتج أحدث محلياً',
        barcode: '111',
        category: 'عام',
        price: 15,
        cost: 10,
        stock: 5,
        minStock: 2,
        unit: 'حبة',
        updatedAt: '2026-12-10T12:00:00Z',
      },
      {
        id: 'p-local-only',
        name: 'منتج محلي فقط',
        barcode: '222',
        category: 'عام',
        price: 5,
        cost: 3,
        stock: 10,
        minStock: 2,
        unit: 'حبة',
        updatedAt: '2026-12-10T09:00:00Z',
      },
    ],
    customers: [
      {
        id: 'c1',
        name: 'أحمد',
        phone: '0500',
        debt: 50,
        creditLimit: 500,
        payments: [{ id: 'pay-local', amount: 20, date: '2026-12-10', note: 'محلي' }],
        updatedAt: '2026-12-10T12:00:00Z',
      },
    ],
    sales: [
      {
        id: 's1',
        invoiceNumber: 1050,
        createdAt: '2026-12-10T10:00:00Z',
        paymentMode: 'cash',
        items: [{ productId: 'p-shared', name: 'x', qty: 1, price: 15, cost: 10, lineTotal: 15, lineProfit: 5 }],
        subtotal: 15,
        discount: 0,
        total: 15,
        totalCost: 10,
        netProfit: 5,
        paidAmount: 15,
        changeAmount: 0,
        cashierRole: 'owner',
      },
    ],
    shifts: [],
    auditLogs: [],
    receiptSettings: {
      template: '80mm',
      shopName: 'محلي',
      logoMode: 'image',
      logoText: 'م',
      logoImageDataUrl: 'data:image/png;base64,LOCAL_LOGO',
      phone: '050',
      address: 'دمشق',
      footerNote: '',
      showQr: true,
      taxNumber: '',
      currency: 'USD',
      printer: { mode: 'spooler', printerName: 'XP-80', networkHost: '', networkPort: 9100, autoCut: true, openDrawerOnCash: false, autoPrintOnSale: false },
    },
    theme: 'dark',
    deviceId: 'LOCAL-DEVICE-ID',
    nextInvoiceNumber: 1051,
    pendingDeletes: { products: ['p-deleted'] },
  };

  const merged = mergeLocalAndCloudState(local, {
    products: [
      {
        id: 'p-shared',
        name: 'منتج أقدم سحابياً',
        barcode: '111',
        category: 'عام',
        price: 12,
        cost: 10,
        stock: 9,
        minStock: 2,
        unit: 'حبة',
        updatedAt: '2026-12-10T08:00:00Z',
      },
      {
        id: 'p-cloud-only',
        name: 'منتج سحابي فقط',
        barcode: '333',
        category: 'عام',
        price: 7,
        cost: 4,
        stock: 20,
        minStock: 2,
        unit: 'حبة',
        updatedAt: '2026-12-10T09:00:00Z',
      },
      {
        id: 'p-deleted',
        name: 'منتج محذوف صراحة',
        barcode: '444',
        category: 'عام',
        price: 1,
        cost: 1,
        stock: 1,
        minStock: 1,
        unit: 'حبة',
      },
    ],
    customers: [
      {
        id: 'c1',
        name: 'أحمد',
        phone: '0500',
        debt: 40,
        creditLimit: 500,
        payments: [{ id: 'pay-cloud', amount: 10, date: '2026-12-09', note: 'سحابي' }],
        updatedAt: '2026-12-09T12:00:00Z',
      },
    ],
    sales: [
      {
        id: 's1',
        invoiceNumber: 1050,
        createdAt: '2026-12-10T10:00:00Z',
        paymentMode: 'cash',
        items: [{ productId: 'p-shared', name: 'x', qty: 1, price: 15, cost: 10, lineTotal: 15, lineProfit: 5 }],
        subtotal: 15,
        discount: 0,
        total: 15,
        totalCost: 10,
        netProfit: 5,
        paidAmount: 15,
        changeAmount: 0,
        cashierRole: 'owner',
      },
      {
        id: 's2',
        invoiceNumber: 1055,
        createdAt: '2026-12-10T11:00:00Z',
        paymentMode: 'cash',
        items: [{ productId: 'p-cloud-only', name: 'y', qty: 1, price: 7, cost: 4, lineTotal: 7, lineProfit: 3 }],
        subtotal: 7,
        discount: 0,
        total: 7,
        totalCost: 4,
        netProfit: 3,
        paidAmount: 7,
        changeAmount: 0,
        cashierRole: 'cashier',
      },
    ],
    shifts: [],
    nextInvoiceNumber: 1056,
    receiptMeta: {
      shopName: 'مملكة الغذاء السحابية',
      phone: '051',
      address: 'دمشق',
      footerNote: '',
      taxNumber: '999',
      currency: 'USD',
      secondaryCurrency: 'SYP',
      exchangeRate: 15000,
      showDualCurrency: true,
      template: '80mm',
      showQr: true,
    },
  });

  // Never drops cloud-only or local-only; removes only explicit pendingDeletes
  assert.equal(merged.products.some((p) => p.id === 'p-local-only'), true);
  assert.equal(merged.products.some((p) => p.id === 'p-cloud-only'), true);
  assert.equal(merged.products.some((p) => p.id === 'p-deleted'), false);
  // Newer local timestamp wins conflict
  assert.equal(merged.products.find((p) => p.id === 'p-shared')?.price, 15);
  // Payment entries merged by union
  assert.equal(merged.customers[0].payments.length, 2);
  // Sales deduplicated and invoice sequence monotonic
  assert.equal(merged.sales.length, 2);
  assert.equal(merged.nextInvoiceNumber, 1056);
  // Hardware/local assets preserved
  assert.equal(merged.deviceId, 'LOCAL-DEVICE-ID');
  assert.equal(merged.receiptSettings.logoImageDataUrl, 'data:image/png;base64,LOCAL_LOGO');
  assert.equal(merged.receiptSettings.printer?.printerName, 'XP-80');
  assert.equal(merged.receiptSettings.secondaryCurrency, 'SYP');
});

test('retryWithBackoff retries transient errors and skips permission-denied errors', async () => {
  const { retryWithBackoff } = await import('./cloudSync');
  let transientAttempts = 0;
  const ok = await retryWithBackoff(
    async () => {
      transientAttempts++;
      if (transientAttempts < 3) throw Object.assign(new Error('network unavailable'), { code: 'unavailable' });
      return 'done';
    },
    { maxRetries: 3, baseDelayMs: 1 }
  );
  assert.equal(ok, 'done');
  assert.equal(transientAttempts, 3);

  let permAttempts = 0;
  await assert.rejects(() =>
    retryWithBackoff(
      async () => {
        permAttempts++;
        throw Object.assign(new Error('Permission denied'), { code: 'permission-denied' });
      },
      { maxRetries: 3, baseDelayMs: 1 }
    )
  );
  assert.equal(permAttempts, 1);
});

test('buildStoreCloudPayload and buildSaleCloudPayload include optional dual-currency fields', () => {
  const storePayload = buildStoreCloudPayload('uid-1', {
    products: [],
    customers: [],
    sales: [],
    shifts: [],
    auditLogs: [],
    receiptSettings: {
      template: '80mm',
      shopName: 'المتجر',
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
    deviceId: 'D1',
    nextInvoiceNumber: 1,
  });
  assert.equal(storePayload.secondaryCurrency, 'SYP');
  assert.equal(storePayload.exchangeRate, 15000);
  assert.equal(storePayload.showDualCurrency, true);

  const salePayload = buildSaleCloudPayload('uid-1', {
    id: 's-dual',
    invoiceNumber: 10,
    createdAt: '2026-12-01T00:00:00Z',
    paymentMode: 'cash',
    items: [{ productId: 'p1', name: 'أرز', qty: 1, price: 10, cost: 6, lineTotal: 10, lineProfit: 4 }],
    subtotal: 10,
    discount: 0,
    total: 10,
    totalCost: 6,
    netProfit: 4,
    paidAmount: 10,
    changeAmount: 0,
    cashierRole: 'cashier',
    currency: 'USD',
    primaryDecimals: 2,
    secondaryCurrency: 'SYP',
    secondaryDecimals: 0,
    exchangeRate: 15000,
    secondaryTotal: 150000,
  });
  assert.ok(salePayload);
  assert.equal(salePayload.currency, 'USD');
  assert.equal(salePayload.exchangeRate, 15000);
  assert.equal(salePayload.secondaryTotal, 150000);
});

