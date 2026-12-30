import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Download,
  Upload,
  Pencil,
  Trash2,
  Lock,
  MessageCircle,
  Wallet,
  AlertTriangle,
  Search,
  UserPlus,
  Package,
  Users,
} from 'lucide-react';
import type { Customer, Product, StoreRole } from '../types/pos';
import { buildWhatsAppUrl, formatCurrency, isCustomerOverLimit, roundMoney } from '../utils/posMath';

interface InventoryTabProps {
  role: StoreRole;
  products: Product[];
  customers: Customer[];
  currency: string;
  primaryDecimals?: number;
  shopName: string;
  onAddProduct: () => void;
  onEditProduct: (product: Product) => void;
  onDeleteProduct: (productId: string) => void;
  onExportCsv: () => void;
  onImportCsvFile: (file: File) => void;
  onAddCustomer: () => void;
  onOpenPaymentModal: (customer: Customer) => void;
  onUnlockOwner: () => void;
}

export const InventoryTab: React.FC<InventoryTabProps> = ({
  role,
  products,
  customers,
  currency,
  primaryDecimals = 2,
  shopName,
  onAddProduct,
  onEditProduct,
  onDeleteProduct,
  onExportCsv,
  onImportCsvFile,
  onAddCustomer,
  onOpenPaymentModal,
  onUnlockOwner,
}) => {
  const isOwner = role === 'owner';
  const [search, setSearch] = useState('');
  const [subView, setSubView] = useState<'products' | 'debts'>('products');
  const [productLimit, setProductLimit] = useState(50);
  const [customerLimit, setCustomerLimit] = useState(48);
  const fileRef = useRef<HTMLInputElement>(null);

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [products, search]);

  const displayedProducts = useMemo(
    () => visibleProducts.slice(0, productLimit),
    [visibleProducts, productLimit]
  );

  const displayedCustomers = useMemo(
    () => customers.slice(0, customerLimit),
    [customers, customerLimit]
  );

  const totalDebt = useMemo(
    () => roundMoney(customers.reduce((sum, c) => sum + c.debt, 0)),
    [customers]
  );
  const overLimitCount = useMemo(
    () => customers.filter(isCustomerOverLimit).length,
    [customers]
  );

  return (
    <section id="tab-inventory" aria-label="المخزون والديون" className="space-y-5">
      {/* Top Toolbar */}
      <div className="pos-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('products')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold cursor-pointer ${
              subView === 'products' ? 'btn-accent' : 'btn-surface'
            }`}
          >
            <Package className="w-4 h-4" />
            المنتجات ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('debts')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold cursor-pointer ${
              subView === 'debts' ? 'btn-accent' : 'btn-surface'
            }`}
          >
            <Users className="w-4 h-4" />
            ديون العملاء ({customers.length})
            {overLimitCount > 0 && (
              <span
                className="rounded-md px-1.5 py-0.5 text-[10px] font-extrabold"
                style={{ backgroundColor: 'var(--danger)', color: '#FFFFFF' }}
              >
                {overLimitCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'products' ? (
            <>
              <button
                type="button"
                onClick={onExportCsv}
                className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
              >
                <Download className="w-4 h-4" />
                تصدير CSV
              </button>

              {isOwner ? (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onImportCsvFile(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    استيراد CSV
                  </button>
                  <button
                    type="button"
                    onClick={onAddProduct}
                    className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    إضافة صنف
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onUnlockOwner}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--warning-soft)',
                    color: 'var(--warning)',
                    borderColor: 'color-mix(in srgb, var(--warning) 40%, transparent)',
                  }}
                >
                  <Lock className="w-3.5 h-3.5" />
                  صلاحية الكاشير: التكلفة والتعديل والاستيراد مخفية
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={onAddCustomer}
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              إضافة عميل جديد
            </button>
          )}
        </div>
      </div>

      {/* PRODUCTS TABLE */}
      {subView === 'products' && (
        <div className="pos-surface rounded-2xl overflow-hidden">
          <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3" style={{ borderColor: 'var(--border-color)' }}>
            <div className="relative w-full sm:w-80">
              <Search
                className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-secondary)' }}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setProductLimit(50);
                }}
                placeholder="بحث في المخزون..."
                className="pos-input w-full rounded-xl pr-10 pl-3 py-2 text-sm font-semibold"
              />
            </div>
            <div className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
              عرض {visibleProducts.length} من {products.length} صنف
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[700px]">
              <thead>
                <tr
                  className="text-xs font-bold border-b"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-secondary)',
                    borderColor: 'var(--border-color)',
                  }}
                >
                  <th className="py-3 px-4 text-right">الصنف</th>
                  <th className="py-3 px-3 text-right">الباركود</th>
                  <th className="py-3 px-3 text-right">التصنيف</th>
                  <th className="py-3 px-3 text-center">سعر البيع</th>
                  {isOwner && <th className="py-3 px-3 text-center">التكلفة</th>}
                  {isOwner && <th className="py-3 px-3 text-center">الربح/وحدة</th>}
                  <th className="py-3 px-3 text-center">الكمية</th>
                  <th className="py-3 px-3 text-center">الانتهاء</th>
                  {isOwner && <th className="py-3 px-4 text-center">إجراءات</th>}
                </tr>
              </thead>
              <tbody>
                {displayedProducts.map((p) => {
                  const low = p.stock <= p.minStock;
                  const margin = roundMoney(p.price - p.cost);
                  return (
                    <tr
                      key={p.id}
                      className="border-b transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={{ borderColor: 'var(--border-color)' }}
                    >
                      <td className="py-3 px-4 font-bold">{p.name}</td>
                      <td className="py-3 px-3 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }} dir="ltr">
                        {p.barcode}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className="rounded-md px-2 py-0.5 text-[11px] font-bold border"
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-secondary)',
                            borderColor: 'var(--border-color)',
                          }}
                        >
                          {p.category}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center font-extrabold tabular-nums" style={{ color: 'var(--accent)' }}>
                        {formatCurrency(p.price, currency, primaryDecimals)}
                      </td>
                      {isOwner && (
                        <td className="py-3 px-3 text-center tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {formatCurrency(p.cost, currency, primaryDecimals)}
                        </td>
                      )}
                      {isOwner && (
                        <td className="py-3 px-3 text-center font-bold tabular-nums" style={{ color: 'var(--success)' }}>
                          {formatCurrency(margin, currency, primaryDecimals)}
                        </td>
                      )}
                      <td className="py-3 px-3 text-center">
                        <span
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums border"
                          style={
                            low
                              ? {
                                  backgroundColor: 'var(--danger-soft)',
                                  color: 'var(--danger)',
                                  borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
                                }
                              : {
                                  backgroundColor: 'var(--success-soft)',
                                  color: 'var(--success)',
                                  borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
                                }
                          }
                        >
                          {p.stock} {p.unit}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {p.expiryDate || '—'}
                      </td>
                      {isOwner && (
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onEditProduct(p)}
                              aria-label={`تعديل ${p.name}`}
                              className="btn-surface p-1.5 rounded-lg cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteProduct(p.id)}
                              aria-label={`حذف ${p.name}`}
                              className="btn-danger-soft p-1.5 rounded-lg cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {visibleProducts.length > productLimit && (
            <div className="p-3 border-t flex justify-center" style={{ borderColor: 'var(--border-color)' }}>
              <button
                type="button"
                onClick={() => setProductLimit((prev) => prev + 50)}
                className="btn-surface rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
              >
                عرض المزيد ({visibleProducts.length - productLimit} صنف متبقي)
              </button>
            </div>
          )}
        </div>
      )}

      {/* CUSTOMER DEBTS CARDS */}
      {subView === 'debts' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="pos-surface rounded-2xl p-4">
              <div className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                إجمالي الديون المستحقة
              </div>
              <div className="text-2xl font-extrabold mt-1 tabular-nums" style={{ color: 'var(--accent)' }}>
                {formatCurrency(totalDebt, currency, primaryDecimals)}
              </div>
            </div>
            <div className="pos-surface rounded-2xl p-4">
              <div className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                عدد العملاء المدينين
              </div>
              <div className="text-2xl font-extrabold mt-1 tabular-nums">
                {customers.filter((c) => c.debt > 0).length} عميل
              </div>
            </div>
            <div className="pos-surface rounded-2xl p-4">
              <div className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                متجاوزو السقف الائتماني
              </div>
              <div
                className="text-2xl font-extrabold mt-1 tabular-nums"
                style={{ color: overLimitCount > 0 ? 'var(--danger)' : 'var(--success)' }}
              >
                {overLimitCount} عميل
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {displayedCustomers.map((customer) => {
              const over = isCustomerOverLimit(customer);
              const pct =
                customer.creditLimit > 0
                  ? Math.min(100, Math.round((customer.debt / customer.creditLimit) * 100))
                  : 0;

              const statementMsg = `مرحباً ${customer.name}،\nنذكركم بكشف حسابكم لدى ${shopName}:\nالرصيد المستحق حالياً: ${formatCurrency(customer.debt, currency, primaryDecimals)}\nالسقف الائتماني: ${formatCurrency(customer.creditLimit, currency, primaryDecimals)}\nشاكرين تعاملكم معنا.`;
              const waUrl = buildWhatsAppUrl(customer.phone, statementMsg);

              return (
                <div
                  key={customer.id}
                  className="pos-surface rounded-2xl p-5 flex flex-col justify-between gap-4"
                  style={over ? { borderColor: 'var(--danger)' } : undefined}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-extrabold text-base">{customer.name}</h3>
                        <p className="text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }} dir="ltr">
                          {customer.phone || 'بدون رقم'}
                        </p>
                      </div>
                      {over ? (
                        <span
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold border shrink-0"
                          style={{
                            backgroundColor: 'var(--danger-soft)',
                            color: 'var(--danger)',
                            borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
                          }}
                        >
                          <AlertTriangle className="w-3 h-3" />
                          متجاوز السقف
                        </span>
                      ) : (
                        <span
                          className="rounded-md px-2 py-0.5 text-[11px] font-bold border shrink-0"
                          style={{
                            backgroundColor: 'var(--success-soft)',
                            color: 'var(--success)',
                            borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
                          }}
                        >
                          ضمن الحد
                        </span>
                      )}
                    </div>

                    <div
                      className="rounded-xl p-3 border grid grid-cols-2 gap-2"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
                    >
                      <div>
                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          الدين الحالي
                        </div>
                        <div
                          className="text-lg font-extrabold tabular-nums"
                          style={{ color: over ? 'var(--danger)' : 'var(--accent)' }}
                        >
                          {formatCurrency(customer.debt, currency, primaryDecimals)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          السقف الائتماني
                        </div>
                        <div className="text-lg font-extrabold tabular-nums">
                          {formatCurrency(customer.creditLimit, currency, primaryDecimals)}
                        </div>
                      </div>
                      <div className="col-span-2 pt-1">
                        <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border-color)' }}>
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: over ? 'var(--danger)' : pct > 75 ? 'var(--warning)' : 'var(--success)',
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {customer.notes && (
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {customer.notes}
                      </p>
                    )}

                    {customer.payments.length > 0 && (
                      <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        آخر سداد:{' '}
                        <span className="font-bold tabular-nums" style={{ color: 'var(--success)' }}>
                          {formatCurrency(customer.payments[0].amount, currency, primaryDecimals)}
                        </span>{' '}
                        — {customer.payments[0].note}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
                    <button
                      type="button"
                      onClick={() => onOpenPaymentModal(customer)}
                      disabled={customer.debt <= 0}
                      className="btn-accent flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs cursor-pointer"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      سداد جزئي / كامل
                    </button>
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-surface inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                      style={{ color: 'var(--success)' }}
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      واتساب
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
          {customers.length > customerLimit && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setCustomerLimit((prev) => prev + 48)}
                className="btn-surface rounded-xl px-5 py-2 text-xs font-bold cursor-pointer"
              >
                عرض المزيد ({customers.length - customerLimit} عميل متبقي)
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
