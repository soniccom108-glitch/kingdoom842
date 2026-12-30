import React, { useMemo, useRef, useState } from 'react';
import {
  Lock,
  TrendingUp,
  DollarSign,
  Percent,
  Wallet,
  Download,
  Upload,
  Clock,
  AlertTriangle,
  History,
  KeyRound,
  ArrowLeftRight,
  RotateCcw,
} from 'lucide-react';
import type { AuditLogEntry, Product, SaleRecord, ShiftRecord, StoreRole, UserProfile } from '../types/pos';
import { computeSalesKpis, formatCurrency, formatDateTimeAr, getStockAlerts } from '../utils/posMath';
import { UsersManagerCard } from './UsersManagerCard';

interface ReportsTabProps {
  role: StoreRole;
  products: Product[];
  sales: SaleRecord[];
  shifts: ShiftRecord[];
  auditLogs: AuditLogEntry[];
  currency: string;
  primaryDecimals?: number;
  currentShiftCashSales?: number;
  currentShiftInvoiceCount?: number;
  onUnlockOwner: () => void;
  onOpenPasswordChange: () => void;
  onOpenShiftModal: () => void;
  onPreviewSale?: (sale: SaleRecord) => void;
  onExportJsonBackup: () => void;
  onImportJsonBackup: (file: File) => void;
  onResetDemoData: () => void;
  users: UserProfile[];
  currentUserId: string | null;
  usersLoading: boolean;
  onCreateUser: (payload: {
    displayName: string;
    email: string;
    username: string;
    password: string;
    role: StoreRole;
  }) => Promise<string | null>;
  onUpdateUser: (
    id: string,
    payload: {
      role?: StoreRole;
      active?: boolean;
      newPassword?: string;
    }
  ) => Promise<string | null>;
  onDeleteUser: (id: string) => Promise<string | null>;
}

export const ReportsTab: React.FC<ReportsTabProps> = ({
  role,
  products,
  sales,
  shifts,
  auditLogs,
  currency,
  primaryDecimals = 2,
  currentShiftCashSales,
  currentShiftInvoiceCount,
  onUnlockOwner,
  onOpenPasswordChange,
  onOpenShiftModal,
  onPreviewSale,
  onExportJsonBackup,
  onImportJsonBackup,
  onResetDemoData,
  users,
  currentUserId,
  usersLoading,
  onCreateUser,
  onUpdateUser,
  onDeleteUser,
}) => {
  const backupFileRef = useRef<HTMLInputElement>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [profitLimit, setProfitLimit] = useState(50);
  const [recentSalesLimit, setRecentSalesLimit] = useState(20);

  const kpis = useMemo(() => computeSalesKpis(sales, primaryDecimals), [sales, primaryDecimals]);
  const alerts = useMemo(() => getStockAlerts(products), [products]);
  const drawerCash = currentShiftCashSales ?? kpis.cashSales;
  const displayedProfitRows = useMemo(
    () => kpis.profitByItem.slice(0, profitLimit),
    [kpis.profitByItem, profitLimit]
  );
  const displayedSales = useMemo(
    () => sales.slice(0, recentSalesLimit),
    [sales, recentSalesLimit]
  );

  if (role !== 'owner') {
    return (
      <section id="tab-reports" aria-label="الأرباح والورديات مقفل" className="py-12">
        <div className="pos-surface max-w-lg mx-auto rounded-2xl p-8 text-center space-y-4">
          <div
            className="h-14 w-14 mx-auto rounded-2xl flex items-center justify-center border"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)',
              borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
            }}
          >
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-extrabold">تقارير الأرباح والورديات محمية</h2>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            هذه الشاشة متاحة فقط لـ <strong>مالك المحل</strong>. أدخل كلمة مرور المالك للاطلاع على صافي الأرباح، هامش الربح، تسليم الورديات، النسخ الاحتياطي، وسجل التدقيق.
          </p>
          <button
            type="button"
            onClick={onUnlockOwner}
            className="btn-accent rounded-xl px-6 py-3 text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            تسجيل دخول مالك المحل
          </button>
        </div>
      </section>
    );
  }

  return (
    <section id="tab-reports" aria-label="الأرباح والورديات" className="space-y-5">
      {/* Owner Action Bar */}
      <div className="pos-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold">لوحة الأرباح والورديات والرقابة</h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            عرض حصري لمالك المحل — {kpis.invoiceCount} فاتورة مسجلة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenShiftModal}
            className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm cursor-pointer"
          >
            <ArrowLeftRight className="w-4 h-4" />
            تسليم وردية
          </button>
          <button
            type="button"
            onClick={onExportJsonBackup}
            className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
          >
            <Download className="w-4 h-4" />
            نسخة احتياطية JSON
          </button>
          <input
            ref={backupFileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportJsonBackup(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => backupFileRef.current?.click()}
            className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            استعادة JSON
          </button>
          <button
            type="button"
            onClick={onOpenPasswordChange}
            className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            تغيير كلمة المرور
          </button>
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="btn-danger-soft inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            بدء متجر جديد
          </button>
        </div>
      </div>

      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد تصفير بيانات التجربة"
        >
          <div className="pos-surface animate-modal-in max-w-md w-full rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold" style={{ color: 'var(--danger)' }}>
              تصفير البيانات التجريبية وبدء متجر جديد؟
            </h3>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              سيتم حذف المنتجات والمبيعات والديون التجريبية الحالية للبدء ببيانات متجرك الحقيقية. ننصح بأخذ نسخة احتياطية JSON قبل المتابعة.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="btn-surface rounded-xl px-4 py-2 text-sm font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmResetOpen(false);
                  onResetDemoData();
                }}
                className="btn-danger-soft rounded-xl px-5 py-2 text-sm font-extrabold cursor-pointer"
              >
                نعم، ابدأ متجراً نظيفاً
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="pos-surface rounded-2xl p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>إجمالي المبيعات</p>
            <p className="text-2xl font-extrabold mt-1 tabular-nums">{formatCurrency(kpis.totalSales, currency, primaryDecimals)}</p>
            <p className="text-[11px] mt-1 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              آجل: {formatCurrency(kpis.creditSales, currency, primaryDecimals)}
            </p>
          </div>
          <div className="h-12 w-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}>
            <DollarSign className="w-6 h-6" />
          </div>
        </div>

        <div className="pos-surface rounded-2xl p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>صافي الربح</p>
            <p className="text-2xl font-extrabold mt-1 tabular-nums" style={{ color: 'var(--success)' }}>
              {formatCurrency(kpis.totalProfit, currency, primaryDecimals)}
            </p>
            <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
              بعد خصم التكلفة والخصومات
            </p>
          </div>
          <div className="h-12 w-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}>
            <TrendingUp className="w-6 h-6" />
          </div>
        </div>

        <div className="pos-surface rounded-2xl p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>هامش الربح %</p>
            <p className="text-2xl font-extrabold mt-1 tabular-nums" style={{ color: 'var(--accent)' }}>
              {kpis.marginPct.toFixed(1)}%
            </p>
            <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
              من إجمالي الإيرادات
            </p>
          </div>
          <div className="h-12 w-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}>
            <Percent className="w-6 h-6" />
          </div>
        </div>

        <div className="pos-surface rounded-2xl p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>النقد في الدرج</p>
            <p className="text-2xl font-extrabold mt-1 tabular-nums">
              {formatCurrency(drawerCash, currency, primaryDecimals)}
            </p>
            <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
              {typeof currentShiftInvoiceCount === 'number'
                ? `نقد الوردية المفتوحة (${currentShiftInvoiceCount} فاتورة)`
                : 'مبيعات نقدية خلال الوردية'}
            </p>
          </div>
          <div className="h-12 w-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}>
            <Wallet className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Profit by item + Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 pos-surface rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-color)' }}>
            <h3 className="font-extrabold text-base">ربحية الأصناف</h3>
            <span className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>مرتبة حسب أعلى ربح</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[560px]">
              <thead>
                <tr className="text-xs font-bold border-b" style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)', borderColor: 'var(--border-color)' }}>
                  <th className="py-2.5 px-4 text-right">الصنف</th>
                  <th className="py-2.5 px-3 text-center">الكمية المباعة</th>
                  <th className="py-2.5 px-3 text-center">المبيعات</th>
                  <th className="py-2.5 px-3 text-center">التكلفة</th>
                  <th className="py-2.5 px-3 text-center">صافي الربح</th>
                  <th className="py-2.5 px-4 text-center">الهامش</th>
                </tr>
              </thead>
              <tbody>
                {kpis.profitByItem.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                      لا توجد مبيعات مسجلة بعد
                    </td>
                  </tr>
                ) : (
                  displayedProfitRows.map((row) => (
                    <tr key={row.productId} className="border-b hover:bg-[var(--bg-surface-hover)]" style={{ borderColor: 'var(--border-color)' }}>
                      <td className="py-2.5 px-4 font-bold">{row.name}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums">{row.qtySold}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums">{formatCurrency(row.revenue, currency, primaryDecimals)}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums" style={{ color: 'var(--text-secondary)' }}>{formatCurrency(row.cost, currency, primaryDecimals)}</td>
                      <td className="py-2.5 px-3 text-center font-extrabold tabular-nums" style={{ color: 'var(--success)' }}>
                        {formatCurrency(row.profit, currency, primaryDecimals)}
                      </td>
                      <td className="py-2.5 px-4 text-center font-bold tabular-nums" style={{ color: 'var(--accent)' }}>
                        {row.marginPct.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {kpis.profitByItem.length > profitLimit && (
            <div className="p-3 border-t flex justify-center" style={{ borderColor: 'var(--border-color)' }}>
              <button
                type="button"
                onClick={() => setProfitLimit((prev) => prev + 50)}
                className="btn-surface rounded-xl px-4 py-1.5 text-xs font-bold cursor-pointer"
              >
                عرض المزيد ({kpis.profitByItem.length - profitLimit} صنف متبقي)
              </button>
            </div>
          )}
        </div>

        {/* Expiry & Low Stock Alerts */}
        <div className="xl:col-span-4 pos-surface rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5" style={{ color: 'var(--warning)' }} />
            <h3 className="font-extrabold text-base">تنبيهات الصلاحية والنواقص</h3>
          </div>

          <div className="space-y-2 max-h-[300px] overflow-y-auto pl-1">
            {alerts.expired.map((p) => (
              <div
                key={`exp-${p.id}`}
                className="rounded-xl p-3 border text-xs flex justify-between items-center gap-2"
                style={{
                  backgroundColor: 'var(--danger-soft)',
                  borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
                }}
              >
                <div>
                  <div className="font-bold" style={{ color: 'var(--danger)' }}>منتهي الصلاحية: {p.name}</div>
                  <div className="opacity-80 tabular-nums">{p.expiryDate}</div>
                </div>
                <span className="font-extrabold tabular-nums" style={{ color: 'var(--danger)' }}>{p.stock}</span>
              </div>
            ))}

            {alerts.expiringSoon.map((p) => (
              <div
                key={`soon-${p.id}`}
                className="rounded-xl p-3 border text-xs flex justify-between items-center gap-2"
                style={{
                  backgroundColor: 'var(--warning-soft)',
                  borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
                }}
              >
                <div>
                  <div className="font-bold" style={{ color: 'var(--warning)' }}>قريب الانتهاء: {p.name}</div>
                  <div className="opacity-85">متبقي {p.daysLeft} يوم ({p.expiryDate})</div>
                </div>
                <span className="font-extrabold tabular-nums" style={{ color: 'var(--warning)' }}>{p.stock}</span>
              </div>
            ))}

            {alerts.lowStock.map((p) => (
              <div
                key={`low-${p.id}`}
                className="rounded-xl p-3 border text-xs flex justify-between items-center gap-2"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-color)',
                }}
              >
                <div>
                  <div className="font-bold">مخزون منخفض: {p.name}</div>
                  <div style={{ color: 'var(--text-secondary)' }}>الحد الأدنى: {p.minStock} {p.unit}</div>
                </div>
                <span className="font-extrabold tabular-nums" style={{ color: 'var(--danger)' }}>{p.stock}</span>
              </div>
            ))}

            {alerts.expired.length === 0 && alerts.expiringSoon.length === 0 && alerts.lowStock.length === 0 && (
              <p className="text-sm text-center py-6" style={{ color: 'var(--success)' }}>
                المخزون سليم ولا توجد تنبيهات حالياً
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Shifts & Audit Log */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Shifts History */}
        <div className="pos-surface rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="w-5 h-5" style={{ color: 'var(--accent)' }} />
            <h3 className="font-extrabold text-base">سجل تسليم الورديات</h3>
          </div>
          <div className="space-y-2.5 max-h-[260px] overflow-y-auto pl-1">
            {shifts.length === 0 ? (
              <p className="text-sm text-center py-6" style={{ color: 'var(--text-secondary)' }}>
                لم يتم إغلاق أي وردية بعد
              </p>
            ) : (
              shifts.map((sh) => (
                <div
                  key={sh.id}
                  className="rounded-xl border p-3.5 text-xs space-y-1.5"
                  style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
                >
                  <div className="flex justify-between font-bold">
                    <span>{sh.closedBy}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>{formatDateTimeAr(sh.closedAt)}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-1 tabular-nums">
                    <div>المتوقع: <strong>{formatCurrency(sh.expectedCash, currency, primaryDecimals)}</strong></div>
                    <div>الفعلي: <strong>{formatCurrency(sh.actualCash, currency, primaryDecimals)}</strong></div>
                    <div style={{ color: sh.variance === 0 ? 'var(--success)' : 'var(--danger)' }}>
                      الفرق: <strong>{sh.variance > 0 ? '+' : ''}{formatCurrency(sh.variance, currency, primaryDecimals)}</strong>
                    </div>
                  </div>
                  {sh.note && <div style={{ color: 'var(--text-secondary)' }}>{sh.note}</div>}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Audit Log */}
        <div className="pos-surface rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5" style={{ color: 'var(--accent)' }} />
            <h3 className="font-extrabold text-base">سجل التدقيق (Audit Log)</h3>
          </div>
          <div className="space-y-2 max-h-[260px] overflow-y-auto pl-1">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="rounded-xl border p-3 text-xs flex items-start justify-between gap-2"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
              >
                <div className="space-y-0.5">
                  <div className="font-bold">{log.action}</div>
                  <div style={{ color: 'var(--text-secondary)' }}>{log.details}</div>
                </div>
                <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  {formatDateTimeAr(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* Recent Invoices (Preview / Refund) */}
      {onPreviewSale && (
        <div className="pos-surface rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-color)' }}>
            <h3 className="font-extrabold text-base">آخر الفواتير (معاينة أو استرجاع)</h3>
            {kpis.refundedCount > 0 && (
              <span className="text-xs font-bold" style={{ color: 'var(--danger)' }}>
                مسترجعة: {kpis.refundedCount} ({formatCurrency(kpis.refundedTotal, currency, primaryDecimals)})
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[560px]">
              <thead>
                <tr className="text-xs font-bold border-b" style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)', borderColor: 'var(--border-color)' }}>
                  <th className="py-2.5 px-4 text-right">رقم الفاتورة</th>
                  <th className="py-2.5 px-3 text-center">التاريخ</th>
                  <th className="py-2.5 px-3 text-center">النوع</th>
                  <th className="py-2.5 px-3 text-center">الإجمالي</th>
                  <th className="py-2.5 px-3 text-center">الحالة</th>
                  <th className="py-2.5 px-4 text-center">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {displayedSales.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                      لا توجد فواتير مسجلة بعد
                    </td>
                  </tr>
                ) : (
                  displayedSales.map((s) => {
                    const isRef = s.status === 'refunded';
                    return (
                      <tr key={s.id} className="border-b hover:bg-[var(--bg-surface-hover)]" style={{ borderColor: 'var(--border-color)' }}>
                        <td className="py-2.5 px-4 font-extrabold tabular-nums">#{s.invoiceNumber}</td>
                        <td className="py-2.5 px-3 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>{formatDateTimeAr(s.createdAt)}</td>
                        <td className="py-2.5 px-3 text-center text-xs font-bold">{s.paymentMode === 'cash' ? 'نقدي' : 'آجل'}</td>
                        <td className="py-2.5 px-3 text-center font-extrabold tabular-nums">{formatCurrency(s.total, s.currency || currency, s.primaryDecimals ?? 2)}</td>
                        <td className="py-2.5 px-3 text-center text-xs font-bold" style={{ color: isRef ? 'var(--danger)' : 'var(--success)' }}>
                          {isRef ? 'مسترجعة' : 'مكتملة'}
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => onPreviewSale(s)}
                            className="btn-surface rounded-lg px-3 py-1 text-xs font-bold cursor-pointer"
                          >
                            {isRef ? 'عرض' : 'معاينة / استرجاع'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {sales.length > recentSalesLimit && (
            <div className="p-3 border-t flex justify-center" style={{ borderColor: 'var(--border-color)' }}>
              <button
                type="button"
                onClick={() => setRecentSalesLimit((prev) => prev + 25)}
                className="btn-surface rounded-xl px-4 py-1.5 text-xs font-bold cursor-pointer"
              >
                عرض المزيد ({sales.length - recentSalesLimit} فاتورة متبقية)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Staff Accounts Management (Owner Only) */}
      <UsersManagerCard
        users={users}
        currentUserId={currentUserId}
        loading={usersLoading}
        onCreateUser={onCreateUser}
        onUpdateUser={onUpdateUser}
        onDeleteUser={onDeleteUser}
      />
    </section>
  );
};
