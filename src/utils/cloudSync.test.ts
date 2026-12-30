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
      currency: '',
    },
    theme: 'dark',
    deviceId: 'DEV-1',
    nextInvoiceNumber: 12,
  } as PosAppState;

  const payload = buildStoreCloudPayload('uid-owner-1', state);
  assert.equal(payload.shopName.length, 80);
  assert.equal('logoImageDataUrl' in payload, false);
  assert.equal(payload.template, '80mm');
  assert.equal(payload.currency, '');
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

test('buildRefundCloudPayload creates immutable validated refund marker', async () => {
  const { buildRefundCloudPayload } = await import('./cloudSync');
  const payload = buildRefundCloudPayload('uid-1', {
    id: 'sale/99',
    invoiceNumber: 99,
    createdAt: '2026-12-01T10:00:00Z',
    paymentMode: 'cash',
    items: [],
    subtotal: 10,
    discount: 0,
    total: 10,
    totalCost: 5,
    netProfit: 5,
    paidAmount: 10,
    changeAmount: 0,
    cashierRole: 'owner',
    status: 'refunded',
    refundedAt: '2026-12-01T11:00:00Z',
    refundReason: 'إرجاع صنف تالف',
  });
  assert.equal(payload.ownerId, 'uid-1');
  assert.equal(payload.saleId, 'sale_99');
  assert.equal(payload.invoiceNumber, 99);
  assert.equal(payload.reason, 'إرجاع صنف تالف');
});

test('mergeLocalAndCloudState preserves sticky refunds and keeps newest 50 customer payments', async () => {
  const { mergeLocalAndCloudState } = await import('./cloudSync');
  const oldestPayments = Array.from({ length: 40 }, (_, i) => ({
    id: `old-${String(i).padStart(2, '0')}`,
    amount: 1,
    date: `2025-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`,
    note: 'قديم',
  }));
  const newestPayments = Array.from({ length: 20 }, (_, i) => ({
    id: `new-${String(i).padStart(2, '0')}`,
    amount: 5,
    date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T12:00:00Z`,
    note: 'جديد',
  }));

  const baseLocal: PosAppState = {
    products: [],
    customers: [
      {
        id: 'c-pay',
        name: 'عميل سداد',
        phone: '',
        debt: 100,
        creditLimit: 500,
        payments: oldestPayments,
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ],
    sales: [
      {
        id: 's-ref',
        invoiceNumber: 10,
        createdAt: '2026-12-10T10:00:00Z',
        paymentMode: 'cash',
        items: [{ productId: 'p1', name: 'x', qty: 1, price: 20, cost: 10, lineTotal: 20, lineProfit: 10 }],
        subtotal: 20,
        discount: 0,
        total: 20,
        totalCost: 10,
        netProfit: 10,
        paidAmount: 20,
        changeAmount: 0,
        cashierRole: 'owner',
      },
    ],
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
    },
    theme: 'dark',
    deviceId: 'D1',
    nextInvoiceNumber: 11,
  };

  const merged = mergeLocalAndCloudState(baseLocal, {
    products: [],
    customers: [
      {
        id: 'c-pay',
        name: 'عميل سداد',
        phone: '',
        debt: 80,
        creditLimit: 500,
        payments: newestPayments,
        updatedAt: '2026-12-20T00:00:00Z',
      },
    ],
    sales: [
      {
        ...baseLocal.sales[0],
      },
    ],
    refunds: [
      {
        saleId: 's-ref',
        invoiceNumber: 10,
        refundedAt: '2026-12-10T12:00:00Z',
        reason: 'استرجاع سحابي',
      },
    ],
    shifts: [],
    nextInvoiceNumber: 11,
    receiptMeta: {
      shopName: 'متجر',
      phone: '',
      address: '',
      footerNote: '',
      taxNumber: '',
      currency: 'USD',
      template: '80mm',
      showQr: true,
    },
  });

  // Refund marker from cloud refunds subcollection is applied even though base sale doc is immutable
  const refSale = merged.sales.find((s) => s.id === 's-ref');
  assert.equal(refSale?.status, 'refunded');
  assert.equal(refSale?.refundReason, 'استرجاع سحابي');

  // Customer payments sorted newest-first and capped at 50 so newest entries are never dropped
  const mergedPays = merged.customers[0].payments;
  assert.equal(mergedPays.length, 50);
  assert.equal(mergedPays[0].date.startsWith('2026-12-20'), true);
  assert.equal(mergedPays.filter((p) => p.id.startsWith('new-')).length, 20);
});

test('buildCustomerCloudPayload sorts payments newest-first before capping at 50', () => {
  const mixed = [
    ...Array.from({ length: 50 }, (_, i) => ({
      id: `old-${i}`,
      amount: 1,
      date: `2025-01-01T00:00:${String(i % 60).padStart(2, '0')}Z`,
      note: 'قديم',
    })),
    {
      id: 'newest-pay',
      amount: 99,
      date: '2026-12-30T10:00:00Z',
      note: 'أحدث دفعة',
    },
  ];
  const payload = buildCustomerCloudPayload('uid-1', {
    id: 'c1',
    name: 'عميل',
    phone: '',
    debt: 0,
    creditLimit: 100,
    payments: mixed,
  });
  assert.equal(payload.payments.length, 50);
  assert.equal(payload.payments[0].id, 'newest-pay');
});




test('buildStoreCloudPayload preserves an explicitly empty currency instead of defaulting to dollars', () => {
  const state = {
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
      currency: '',
    },
    theme: 'dark',
    deviceId: 'D1',
    nextInvoiceNumber: 1,
  } as PosAppState;

  assert.equal(buildStoreCloudPayload('uid-1', state).currency, '');
});
