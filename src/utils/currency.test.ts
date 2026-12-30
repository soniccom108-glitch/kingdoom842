import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSaleCurrencySnapshot,
  convertCurrency,
  formatMoney,
  getSaleCurrencyDisplay,
  isDualCurrencyEnabled,
  isValidExchangeRate,
  normalizeDecimals,
  roundToDecimals,
} from './currency';
import type { ReceiptSettings, SaleRecord } from '../types/pos';

const baseSettings: ReceiptSettings = {
  template: '80mm',
  shopName: 'مملكة الغذاء',
  logoMode: 'text',
  logoText: 'مملكة الغذاء',
  logoImageDataUrl: '',
  phone: '0500000000',
  address: 'دمشق',
  footerNote: 'شكراً لكم',
  showQr: true,
  taxNumber: '123',
  currency: 'USD',
  primaryDecimals: 2,
  secondaryCurrency: 'SYP',
  secondaryDecimals: 0,
  exchangeRate: 15000,
  showDualCurrency: true,
};

test('normalizeDecimals and roundToDecimals avoid floating drift and -0', () => {
  assert.equal(normalizeDecimals(-2), 0);
  assert.equal(normalizeDecimals(9), 4);
  assert.equal(normalizeDecimals(undefined, 3), 3);
  assert.equal(roundToDecimals(1.005, 2), 1.01);
  assert.equal(roundToDecimals(-0, 2), 0);
  assert.equal(Object.is(roundToDecimals(-0.0001, 2), -0), false);
});

test('isValidExchangeRate validates positive finite bounded rates', () => {
  assert.equal(isValidExchangeRate(15000), true);
  assert.equal(isValidExchangeRate(0.85), true);
  assert.equal(isValidExchangeRate(0), false);
  assert.equal(isValidExchangeRate(-10), false);
  assert.equal(isValidExchangeRate(Number.NaN), false);
  assert.equal(isValidExchangeRate(Number.POSITIVE_INFINITY), false);
  assert.equal(isValidExchangeRate(2_000_000_000), false);
});

test('convertCurrency uses 6-decimal scaled rate and target decimals', () => {
  assert.equal(convertCurrency(10, 15000, 0), 150000);
  assert.equal(convertCurrency(12.5, 3.6725, 2), 45.91);
  assert.equal(convertCurrency(100, 0, 2), 0);
});

test('formatMoney formats configurable currency and decimals cleanly', () => {
  assert.equal(formatMoney(12.5, 'JOD', 3), '12.500 JOD');
  assert.equal(formatMoney(150000, 'ل.س', 0), '150000 ل.س');
  assert.equal(formatMoney(9.99, '', 2), '9.99');
});

test('isDualCurrencyEnabled requires flag, non-empty secondary code, and valid rate', () => {
  assert.equal(isDualCurrencyEnabled(baseSettings), true);
  assert.equal(isDualCurrencyEnabled({ ...baseSettings, showDualCurrency: false }), false);
  assert.equal(isDualCurrencyEnabled({ ...baseSettings, secondaryCurrency: '   ' }), false);
  assert.equal(isDualCurrencyEnabled({ ...baseSettings, exchangeRate: 0 }), false);
});

test('buildSaleCurrencySnapshot captures configured primary and secondary values at checkout', () => {
  const snap = buildSaleCurrencySnapshot(
    { subtotal: 100, discount: 10, total: 90, paidAmount: 100, changeAmount: 10 },
    baseSettings
  );
  assert.equal(snap.currency, 'USD');
  assert.equal(snap.primaryDecimals, 2);
  assert.equal(snap.secondaryCurrency, 'SYP');
  assert.equal(snap.secondaryDecimals, 0);
  assert.equal(snap.exchangeRate, 15000);
  assert.equal(snap.secondaryTotal, 1350000);
  assert.equal(snap.secondaryDiscount, 150000);
  assert.equal(snap.secondaryChangeAmount, 150000);

  const single = buildSaleCurrencySnapshot(
    { subtotal: 10, discount: 0, total: 10, paidAmount: 10, changeAmount: 0 },
    { ...baseSettings, showDualCurrency: false }
  );
  assert.equal(single.secondaryCurrency, undefined);
  assert.equal(single.exchangeRate, undefined);
});

test('getSaleCurrencyDisplay preserves historical invoice rate and values after settings change', () => {
  const oldSale: SaleRecord = {
    id: 's-old',
    invoiceNumber: 1,
    createdAt: '2026-01-01T00:00:00Z',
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
    currency: 'EUR',
    primaryDecimals: 2,
    secondaryCurrency: 'SYP',
    secondaryDecimals: 0,
    exchangeRate: 14000,
    secondaryTotal: 140000,
  };

  // Current store settings have completely different currency and exchange rate
  const display = getSaleCurrencyDisplay(oldSale, { currency: 'SAR', primaryDecimals: 3 });
  assert.equal(display.currency, 'EUR');
  assert.equal(display.primaryDecimals, 2);
  assert.equal(display.hasSecondary, true);
  assert.equal(display.secondaryCurrency, 'SYP');
  assert.equal(display.exchangeRate, 14000);
  assert.equal(display.secondaryTotal, 140000);
});

test('missing or empty currency settings never assume USD or $', () => {
  const emptySnap = buildSaleCurrencySnapshot(
    { subtotal: 50, discount: 0, total: 50, paidAmount: 50, changeAmount: 0 },
    {
      currency: '',
      primaryDecimals: 2,
      secondaryCurrency: '',
      secondaryDecimals: 0,
      exchangeRate: 1,
      showDualCurrency: false,
    }
  );
  assert.equal(emptySnap.currency, '');
  assert.equal(formatMoney(50, emptySnap.currency, emptySnap.primaryDecimals), '50.00');

  const whitespaceSnap = buildSaleCurrencySnapshot(
    { subtotal: 10, discount: 0, total: 10, paidAmount: 10, changeAmount: 0 },
    { currency: '   ', primaryDecimals: 3 }
  );
  assert.equal(whitespaceSnap.currency, '');

  const displayEmpty = getSaleCurrencyDisplay(null, { currency: '', primaryDecimals: 2 });
  assert.equal(displayEmpty.currency, '');
  assert.equal(displayEmpty.hasSecondary, false);

  const saleNoCurrency: SaleRecord = {
    id: 's-empty-cur',
    invoiceNumber: 2,
    createdAt: '2026-12-30T00:00:00Z',
    paymentMode: 'cash',
    items: [{ productId: 'p1', name: 'خبز', qty: 1, price: 10, cost: 5, lineTotal: 10, lineProfit: 5 }],
    subtotal: 10,
    discount: 0,
    total: 10,
    totalCost: 5,
    netProfit: 5,
    paidAmount: 10,
    changeAmount: 0,
    cashierRole: 'cashier',
  };
  const displayFromSale = getSaleCurrencyDisplay(saleNoCurrency, { currency: '   ', primaryDecimals: 2 });
  assert.equal(displayFromSale.currency, '');
  assert.equal(displayFromSale.currency.includes('USD'), false);
  assert.equal(displayFromSale.currency.includes('$'), false);
});

