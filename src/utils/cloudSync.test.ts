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
