import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ScanBarcode,
  Banknote,
  BookOpen,
  Plus,
  Minus,
  Trash2,
  ShoppingBag,
  AlertTriangle,
  CheckCircle2,
  Package,
} from 'lucide-react';
import type { CartItem, Customer, PaymentMode, Product } from '../types/pos';
import { calculateCartTotals, filterProducts, isCustomerOverLimit } from '../utils/posMath';
import { convertCurrency, formatMoney, isDualCurrencyEnabled } from '../utils/currency';

interface PosTabProps {
  products: Product[];
  customers: Customer[];
  cart: CartItem[];
  paymentMode: PaymentMode;
  onChangePaymentMode: (mode: PaymentMode) => void;
  selectedCustomerId: string;
  onChangeCustomerId: (id: string) => void;
  discount: number;
  onChangeDiscount: (val: number) => void;
  paidAmount: number;
  onChangePaidAmount: (val: number) => void;
  onAddToCart: (product: Product) => void;
  onUpdateCartQty: (productId: string, delta: number) => void;
  onRemoveCartItem: (productId: string) => void;
  onClearCart: () => void;
  onCheckout: () => void;
  onBarcodeSubmit: (code: string) => boolean;
  currency: string;
  primaryDecimals?: number;
  secondaryCurrency?: string;
  secondaryDecimals?: number;
  exchangeRate?: number;
  showDualCurrency?: boolean;
  lastScannedBarcode: string | null;
}

export const PosTab: React.FC<PosTabProps> = ({
  products,
  customers,
  cart,
  paymentMode,
  onChangePaymentMode,
  selectedCustomerId,
  onChangeCustomerId,
  discount,
  onChangeDiscount,
  paidAmount,
  onChangePaidAmount,
  onAddToCart,
  onUpdateCartQty,
  onRemoveCartItem,
  onClearCart,
  onCheckout,
  onBarcodeSubmit,
  currency,
  primaryDecimals = 2,
  secondaryCurrency,
  secondaryDecimals = 0,
  exchangeRate,
  showDualCurrency,
  lastScannedBarcode,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('الكل');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const searchRef = useRef<HTMLInputElement>(null);
  const barcodeRef = useRef<HTMLInputElement>(null);

  const categories = useMemo(() => {
    const set = new Set<string>(['الكل']);
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(
    () => filterProducts(products, searchQuery, selectedCategory),
    [products, searchQuery, selectedCategory]
  );

  const displayedProducts = useMemo(
    () => filteredProducts.slice(0, visibleLimit),
    [filteredProducts, visibleLimit]
  );

  useEffect(() => {
    setVisibleLimit(60);
  }, [searchQuery, selectedCategory]);

  const totals = useMemo(
    () => calculateCartTotals(cart, discount, paidAmount, paymentMode, primaryDecimals),
    [cart, discount, paidAmount, paymentMode, primaryDecimals]
  );

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);
  const wouldExceedLimit =
    paymentMode === 'credit' &&
    selectedCustomer &&
    selectedCustomer.creditLimit > 0 &&
    selectedCustomer.debt + totals.total > selectedCustomer.creditLimit;

  const canCheckout =
    totals.isPaymentSufficient && (paymentMode === 'cash' || Boolean(selectedCustomerId));

  const checkoutStateRef = useRef({ canCheckout, onCheckout });
  checkoutStateRef.current = { canCheckout, onCheckout };

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        barcodeRef.current?.focus();
      } else if (e.key === 'F9') {
        if (checkoutStateRef.current.canCheckout) {
          e.preventDefault();
          checkoutStateRef.current.onCheckout();
        }
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  const handleBarcodeForm = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    if (onBarcodeSubmit(code)) {
      setBarcodeInput('');
    }
  };

  const quickCashAmounts = [5, 10, 20, 50, 100];

  return (
    <section
      id="tab-pos"
      aria-label="شاشة الكاشير"
      className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
    >
      {/* 8 Columns: Search, Barcode, Payment Mode, Categories, Products */}
      <div className="lg:col-span-8 space-y-4">
        {/* Controls Card */}
        <div className="pos-surface rounded-2xl p-4 space-y-3.5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Search Input */}
            <div className="md:col-span-5 relative">
              <Search
                className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-secondary)' }}
              />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم الصنف أو التصنيف أو الباركود..."
                aria-label="البحث عن صنف"
                className="pos-input w-full rounded-xl pr-10 pl-3 py-2.5 text-sm font-semibold"
              />
            </div>

            {/* Direct Barcode Input */}
            <form onSubmit={handleBarcodeForm} className="md:col-span-4 flex gap-2">
              <div className="relative flex-1">
                <ScanBarcode
                  className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--accent)' }}
                />
                <input
                  ref={barcodeRef}
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder="امسح أو أدخل الباركود"
                  aria-label="إدخال الباركود"
                  className="pos-input w-full rounded-xl pr-10 pl-2.5 py-2.5 text-sm font-semibold tabular-nums"
                  dir="ltr"
                />
              </div>
              <button
                type="submit"
                className="btn-accent rounded-xl px-3.5 py-2.5 text-sm shrink-0 cursor-pointer"
              >
                إضافة
              </button>
            </form>

            {/* Cash / Credit Pills */}
            <div
              className="md:col-span-3 flex rounded-xl p-1 border"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
              role="group"
              aria-label="طريقة الدفع"
            >
              <button
                type="button"
                onClick={() => onChangePaymentMode('cash')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold cursor-pointer transition-all ${
                  paymentMode === 'cash' ? 'btn-accent shadow-sm' : ''
                }`}
                style={paymentMode === 'cash' ? undefined : { color: 'var(--text-secondary)' }}
              >
                <Banknote className="w-3.5 h-3.5" />
                نقدي
              </button>
              <button
                type="button"
                onClick={() => onChangePaymentMode('credit')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold cursor-pointer transition-all ${
                  paymentMode === 'credit' ? 'btn-accent shadow-sm' : ''
                }`}
                style={paymentMode === 'credit' ? undefined : { color: 'var(--text-secondary)' }}
              >
                <BookOpen className="w-3.5 h-3.5" />
                آجل
              </button>
            </div>
          </div>

          {/* Categories + USB Barcode status */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {categories.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer transition-all shrink-0 border ${
                      active ? 'btn-accent border-transparent' : ''
                    }`}
                    style={
                      active
                        ? undefined
                        : {
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-secondary)',
                            borderColor: 'var(--border-color)',
                          }
                    }
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            {lastScannedBarcode && (
              <div
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold border"
                style={{
                  backgroundColor: 'var(--success-soft)',
                  color: 'var(--success)',
                  borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
                }}
              >
                <ScanBarcode className="w-3.5 h-3.5" />
                آخر مسح: <span className="tabular-nums" dir="ltr">{lastScannedBarcode}</span>
              </div>
            )}
          </div>
        </div>

        {/* Product Grid */}
        {filteredProducts.length === 0 ? (
          <div className="pos-surface rounded-2xl p-12 text-center space-y-2">
            <Package className="w-10 h-10 mx-auto opacity-40" style={{ color: 'var(--text-secondary)' }} />
            <p className="font-bold text-base">لا توجد أصناف مطابقة للبحث</p>
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              جرّب تعديل كلمة البحث أو اختيار تصنيف آخر
            </p>
          </div>
        ) : (
          <>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
            {displayedProducts.map((product) => {
              const inCart = cart.find((i) => i.productId === product.id);
              const outOfStock = product.stock <= 0;
              const lowStock = product.stock > 0 && product.stock <= product.minStock;

              return (
                <button
                  key={product.id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => onAddToCart(product)}
                  className="pos-surface group relative rounded-2xl p-3.5 text-right flex flex-col justify-between gap-3 cursor-pointer transition-all hover:border-[var(--accent)] hover:-translate-y-0.5 disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:translate-y-0"
                  style={
                    inCart
                      ? {
                          borderColor: 'var(--accent)',
                          boxShadow: '0 0 0 1px var(--accent)',
                        }
                      : undefined
                  }
                >
                  {inCart && (
                    <span
                      className="absolute -top-2 -left-2 h-6 min-w-6 px-1.5 rounded-full text-xs font-extrabold flex items-center justify-center shadow"
                      style={{
                        backgroundColor: 'var(--accent)',
                        color: 'var(--accent-contrast)',
                      }}
                    >
                      {inCart.qty}
                    </span>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="text-[10px] font-bold px-2 py-0.5 rounded-md border"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border-color)',
                        }}
                      >
                        {product.category}
                      </span>
                      <span
                        className="text-[11px] font-bold tabular-nums"
                        style={{
                          color: outOfStock
                            ? 'var(--danger)'
                            : lowStock
                            ? 'var(--warning)'
                            : 'var(--text-secondary)',
                        }}
                      >
                        {outOfStock ? 'نفد' : `${product.stock} ${product.unit}`}
                      </span>
                    </div>

                    <h3 className="font-bold text-sm leading-snug line-clamp-2 min-h-[2.5rem]">
                      {product.name}
                    </h3>
                    <p
                      className="text-[11px] tabular-nums text-right"
                      style={{ color: 'var(--text-secondary)' }}
                      dir="ltr"
                    >
                      {product.barcode}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
                    <span className="text-base font-extrabold tabular-nums" style={{ color: 'var(--accent)' }}>
                      {formatMoney(product.price, currency, primaryDecimals)}
                    </span>
                    <span
                      className="inline-flex items-center justify-center h-7 w-7 rounded-lg transition-colors"
                      style={{
                        backgroundColor: 'var(--accent-soft)',
                        color: 'var(--accent)',
                      }}
                    >
                      <Plus className="w-4 h-4" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {filteredProducts.length > visibleLimit && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 60)}
                className="btn-surface rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
              >
                عرض المزيد ({filteredProducts.length - visibleLimit} متبقي)
              </button>
            </div>
          )}
          </>
        )}
      </div>

      {/* 4 Columns: Sticky Cart */}
      <aside className="lg:col-span-4 lg:sticky lg:top-[132px]">
        <div className="pos-surface rounded-2xl overflow-hidden flex flex-col max-h-[calc(100vh-150px)]">
          {/* Cart Header */}
          <div
            className="flex items-center justify-between px-4 py-3.5 border-b"
            style={{ borderColor: 'var(--border-color)' }}
          >
            <div className="flex items-center gap-2">
              <div
                className="h-9 w-9 rounded-xl flex items-center justify-center"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <ShoppingBag className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-extrabold text-base leading-tight">سلة البيع الحالية</h2>
                <p className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {totals.itemCount} قطعة • {cart.length} صنف
                </p>
              </div>
            </div>

            {cart.length > 0 && (
              <button
                type="button"
                onClick={onClearCart}
                className="btn-danger-soft inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                إفراغ
              </button>
            )}
          </div>

          {/* Credit customer picker */}
          {paymentMode === 'credit' && (
            <div
              className="px-4 py-3 border-b space-y-2"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-color)',
              }}
            >
              <label htmlFor="pos-credit-customer" className="block text-xs font-bold">
                العميل (للبيع الآجل / الذمة):
              </label>
              <select
                id="pos-credit-customer"
                value={selectedCustomerId}
                onChange={(e) => onChangeCustomerId(e.target.value)}
                className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
              >
                <option value="">— اختر العميل —</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} (الدين: {formatMoney(c.debt, currency, primaryDecimals)}
                    {isCustomerOverLimit(c) ? ' — متجاوز السقف!' : ''})
                  </option>
                ))}
              </select>
              {wouldExceedLimit && selectedCustomer && (
                <div
                  className="flex items-start gap-2 rounded-xl p-2.5 text-xs font-bold border"
                  style={{
                    backgroundColor: 'var(--warning-soft)',
                    color: 'var(--warning)',
                    borderColor: 'color-mix(in srgb, var(--warning) 40%, transparent)',
                  }}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    تنبيه: هذه الفاتورة ستتجاوز سقف ائتمان العميل (
                    {formatMoney(selectedCustomer.creditLimit, currency, primaryDecimals)})
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Cart Items List */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2 min-h-[150px]">
            {cart.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <ScanBarcode
                  className="w-9 h-9 mx-auto opacity-35"
                  style={{ color: 'var(--text-secondary)' }}
                />
                <p className="text-sm font-bold" style={{ color: 'var(--text-secondary)' }}>
                  السلة فارغة — اضغط على صنف أو امسح الباركود
                </p>
              </div>
            ) : (
              cart.map((item) => (
                <div
                  key={item.productId}
                  className="rounded-xl border p-2.5 flex items-center justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-color)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate">{item.name}</div>
                    <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {formatMoney(item.price, currency, primaryDecimals)} × {item.qty} ={' '}
                      <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                        {formatMoney(item.price * item.qty, currency, primaryDecimals)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onUpdateCartQty(item.productId, -1)}
                      aria-label={`تقليل كمية ${item.name}`}
                      className="btn-surface h-7 w-7 rounded-lg flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-7 text-center text-xs font-extrabold tabular-nums">
                      {item.qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdateCartQty(item.productId, 1)}
                      aria-label={`زيادة كمية ${item.name}`}
                      className="btn-surface h-7 w-7 rounded-lg flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveCartItem(item.productId)}
                      aria-label={`حذف ${item.name}`}
                      className="p-1.5 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
                      style={{ color: 'var(--danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Totals & Payment Footer */}
          <div
            className="border-t px-4 py-3.5 space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-color)',
            }}
          >
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>المجموع الفرعي</span>
                <span className="font-bold tabular-nums">{formatMoney(totals.subtotal, currency, primaryDecimals)}</span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <label htmlFor="pos-discount" style={{ color: 'var(--text-secondary)' }}>
                  {currency.trim() ? `الخصم (${currency.trim()})` : 'الخصم'}
                </label>
                <input
                  id="pos-discount"
                  type="number"
                  min={0}
                  step="0.25"
                  value={discount === 0 ? '' : discount}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    onChangeDiscount(Number.isFinite(n) ? Math.min(1_000_000_000, Math.max(0, n)) : 0);
                  }}
                  placeholder="0.00"
                  className="pos-input w-28 rounded-lg px-2.5 py-1 text-left text-sm font-bold tabular-nums"
                />
              </div>

              <div
                className="flex justify-between items-center pt-2 border-t text-lg font-extrabold"
                style={{ borderColor: 'var(--border-color)' }}
              >
                <span>الإجمالي</span>
                <span className="tabular-nums" style={{ color: 'var(--accent)' }}>
                  {formatMoney(totals.total, currency, primaryDecimals)}
                </span>
              </div>

              {isDualCurrencyEnabled({ showDualCurrency, secondaryCurrency, exchangeRate }) && (
                <div className="flex justify-between items-center text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                  <span>المعادل ({secondaryCurrency})</span>
                  <span className="tabular-nums" dir="ltr">
                    {formatMoney(
                      convertCurrency(totals.total, exchangeRate as number, secondaryDecimals),
                      secondaryCurrency,
                      secondaryDecimals
                    )}
                  </span>
                </div>
              )}
            </div>

            {paymentMode === 'cash' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="pos-paid" className="text-sm font-bold">
                    المبلغ المدفوع
                  </label>
                  <input
                    id="pos-paid"
                    type="number"
                    min={0}
                    step="0.5"
                    value={paidAmount === 0 ? '' : paidAmount}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      onChangePaidAmount(Number.isFinite(n) ? Math.min(1_000_000_000, Math.max(0, n)) : 0);
                    }}
                    placeholder={totals.total.toFixed(primaryDecimals)}
                    className="pos-input w-32 rounded-lg px-2.5 py-1.5 text-left text-sm font-extrabold tabular-nums"
                  />
                </div>

                {/* Quick cash buttons */}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onChangePaidAmount(totals.total)}
                    className="btn-surface rounded-lg px-2 py-1 text-[11px] font-bold cursor-pointer"
                  >
                    مطابق
                  </button>
                  {quickCashAmounts.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => onChangePaidAmount(amt)}
                      className="btn-surface rounded-lg px-2 py-1 text-[11px] font-bold cursor-pointer tabular-nums"
                    >
                      {amt}
                    </button>
                  ))}
                </div>

                <div
                  className="flex justify-between items-center rounded-xl px-3 py-2 border text-sm font-bold"
                  style={
                    paidAmount >= totals.total && totals.total > 0
                      ? {
                          backgroundColor: 'var(--success-soft)',
                          color: 'var(--success)',
                          borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
                        }
                      : {
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border-color)',
                        }
                  }
                >
                  <span>الباقي للعميل</span>
                  <span className="text-base font-extrabold tabular-nums">
                    {formatMoney(totals.changeAmount, currency, primaryDecimals)}
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={!canCheckout}
              onClick={onCheckout}
              className="btn-accent w-full rounded-xl py-3 text-base inline-flex items-center justify-center gap-2 cursor-pointer shadow-lg"
            >
              <CheckCircle2 className="w-5 h-5" />
              {paymentMode === 'cash' ? 'إتمام البيع وطباعة الفاتورة' : 'تسجيل فاتورة آجلة'}
            </button>
          </div>
        </div>
      </aside>
    </section>
  );
};
