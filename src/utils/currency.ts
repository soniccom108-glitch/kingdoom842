import type { ReceiptSettings, SaleRecord } from '../types/pos';

export interface DualCurrencyConfig {
  currency: string;
  primaryDecimals?: number;
  secondaryCurrency?: string;
  secondaryDecimals?: number;
  exchangeRate?: number;
  showDualCurrency?: boolean;
}

export interface SaleCurrencySnapshot {
  currency: string;
  primaryDecimals: number;
  secondaryCurrency?: string;
  secondaryDecimals?: number;
  exchangeRate?: number;
  secondarySubtotal?: number;
  secondaryDiscount?: number;
  secondaryTotal?: number;
  secondaryPaidAmount?: number;
  secondaryChangeAmount?: number;
}

export function normalizeDecimals(decimals?: number, fallback = 2): number {
  if (typeof decimals !== 'number' || !Number.isFinite(decimals)) return fallback;
  return Math.max(0, Math.min(4, Math.round(decimals)));
}

export function roundToDecimals(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const d = normalizeDecimals(decimals, 2);
  const factor = Math.pow(10, d);
  const scaled = value * factor;
  // Bias slightly away from zero by scaled epsilon to prevent 1.005 -> 1.00 drift
  const rounded = Math.round(scaled + (scaled >= 0 ? 1e-9 : -1e-9)) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function isValidExchangeRate(rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= 1_000_000_000;
}

export function convertCurrency(
  amount: number,
  exchangeRate: number,
  targetDecimals = 2
): number {
  if (!Number.isFinite(amount) || !isValidExchangeRate(exchangeRate)) return 0;
  // Use 6-decimal fixed scaling on the rate to reduce floating-point multiplication noise
  const scaledRate = Math.round(exchangeRate * 1_000_000);
  const raw = (amount * scaledRate) / 1_000_000;
  return roundToDecimals(raw, targetDecimals);
}

export function formatMoney(
  value: number,
  currency = '',
  decimals = 2
): string {
  const d = normalizeDecimals(decimals, 2);
  const formatted = roundToDecimals(value, d).toFixed(d);
  const sym = (currency || '').trim();
  return sym ? `${formatted} ${sym}` : formatted;
}

export function isDualCurrencyEnabled(
  cfg?: Pick<DualCurrencyConfig, 'showDualCurrency' | 'secondaryCurrency' | 'exchangeRate'> | null
): boolean {
  if (!cfg || !cfg.showDualCurrency) return false;
  const secondary = (cfg.secondaryCurrency || '').trim();
  return Boolean(secondary) && isValidExchangeRate(cfg.exchangeRate);
}

export function buildSaleCurrencySnapshot(
  amounts: {
    subtotal: number;
    discount: number;
    total: number;
    paidAmount: number;
    changeAmount: number;
  },
  settings: Pick<
    ReceiptSettings,
    'currency' | 'primaryDecimals' | 'secondaryCurrency' | 'secondaryDecimals' | 'exchangeRate' | 'showDualCurrency'
  >
): SaleCurrencySnapshot {
  const primaryDecimals = normalizeDecimals(settings.primaryDecimals, 2);
  // An empty currency remains empty until the user configures one; never silently assume USD or another currency.
  const primaryCurrency = (settings.currency || '').trim();

  if (!isDualCurrencyEnabled(settings)) {
    return {
      currency: primaryCurrency,
      primaryDecimals,
    };
  }

  const secondaryCurrency = (settings.secondaryCurrency || '').trim();
  const secondaryDecimals = normalizeDecimals(settings.secondaryDecimals, 2);
  const exchangeRate = settings.exchangeRate as number;

  return {
    currency: primaryCurrency,
    primaryDecimals,
    secondaryCurrency,
    secondaryDecimals,
    exchangeRate,
    secondarySubtotal: convertCurrency(amounts.subtotal, exchangeRate, secondaryDecimals),
    secondaryDiscount: convertCurrency(amounts.discount, exchangeRate, secondaryDecimals),
    secondaryTotal: convertCurrency(amounts.total, exchangeRate, secondaryDecimals),
    secondaryPaidAmount: convertCurrency(amounts.paidAmount, exchangeRate, secondaryDecimals),
    secondaryChangeAmount: convertCurrency(amounts.changeAmount, exchangeRate, secondaryDecimals),
  };
}

export function getSaleCurrencyDisplay(
  sale: SaleRecord | null | undefined,
  fallbackSettings: Pick<ReceiptSettings, 'currency' | 'primaryDecimals'>
): {
  currency: string;
  primaryDecimals: number;
  hasSecondary: boolean;
  secondaryCurrency: string;
  secondaryDecimals: number;
  exchangeRate: number | null;
  secondarySubtotal: number;
  secondaryDiscount: number;
  secondaryTotal: number;
  secondaryPaidAmount: number;
  secondaryChangeAmount: number;
} {
  // Do not infer a currency when neither the historical sale nor settings specify one.
  const fallbackCurrency = (fallbackSettings.currency || '').trim();
  const fallbackDecimals = normalizeDecimals(fallbackSettings.primaryDecimals, 2);

  if (!sale) {
    return {
      currency: fallbackCurrency,
      primaryDecimals: fallbackDecimals,
      hasSecondary: false,
      secondaryCurrency: '',
      secondaryDecimals: 2,
      exchangeRate: null,
      secondarySubtotal: 0,
      secondaryDiscount: 0,
      secondaryTotal: 0,
      secondaryPaidAmount: 0,
      secondaryChangeAmount: 0,
    };
  }

  const currency = (sale.currency || fallbackCurrency).trim() || fallbackCurrency;
  const primaryDecimals = normalizeDecimals(sale.primaryDecimals, fallbackDecimals);
  const secondaryCurrency = (sale.secondaryCurrency || '').trim();
  const hasSecondary = Boolean(secondaryCurrency && isValidExchangeRate(sale.exchangeRate));
  const secondaryDecimals = normalizeDecimals(sale.secondaryDecimals, 2);

  if (!hasSecondary) {
    return {
      currency,
      primaryDecimals,
      hasSecondary: false,
      secondaryCurrency: '',
      secondaryDecimals,
      exchangeRate: null,
      secondarySubtotal: 0,
      secondaryDiscount: 0,
      secondaryTotal: 0,
      secondaryPaidAmount: 0,
      secondaryChangeAmount: 0,
    };
  }

  const rate = sale.exchangeRate as number;
  // Always prefer the exact values saved at checkout time; only fall back to conversion using the sale's OWN historical rate
  return {
    currency,
    primaryDecimals,
    hasSecondary: true,
    secondaryCurrency,
    secondaryDecimals,
    exchangeRate: rate,
    secondarySubtotal:
      typeof sale.secondarySubtotal === 'number' && Number.isFinite(sale.secondarySubtotal)
        ? sale.secondarySubtotal
        : convertCurrency(sale.subtotal, rate, secondaryDecimals),
    secondaryDiscount:
      typeof sale.secondaryDiscount === 'number' && Number.isFinite(sale.secondaryDiscount)
        ? sale.secondaryDiscount
        : convertCurrency(sale.discount, rate, secondaryDecimals),
    secondaryTotal:
      typeof sale.secondaryTotal === 'number' && Number.isFinite(sale.secondaryTotal)
        ? sale.secondaryTotal
        : convertCurrency(sale.total, rate, secondaryDecimals),
    secondaryPaidAmount:
      typeof sale.secondaryPaidAmount === 'number' && Number.isFinite(sale.secondaryPaidAmount)
        ? sale.secondaryPaidAmount
        : convertCurrency(sale.paidAmount, rate, secondaryDecimals),
    secondaryChangeAmount:
      typeof sale.secondaryChangeAmount === 'number' && Number.isFinite(sale.secondaryChangeAmount)
        ? sale.secondaryChangeAmount
        : convertCurrency(sale.changeAmount, rate, secondaryDecimals),
  };
}
