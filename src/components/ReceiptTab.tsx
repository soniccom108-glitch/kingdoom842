import React, { useEffect, useRef, useState } from 'react';
import {
  Printer,
  Image as ImageIcon,
  Type,
  QrCode,
  RotateCcw,
  Trash2,
  Settings2,
  ChevronDown,
  ChevronUp,
  Scissors,
  Inbox,
  Coins,
} from 'lucide-react';
import type { PrinterMode, PrinterSettings, ReceiptSettings, ReceiptTemplate, SaleRecord } from '../types/pos';
import type { DesktopPrinterInfo } from '../utils/storageBridge';
import { ReceiptPaper } from './ReceiptPaper';

const DEFAULT_PRINTER: PrinterSettings = {
  mode: 'spooler',
  printerName: '',
  networkHost: '192.168.1.100',
  networkPort: 9100,
  autoCut: true,
  openDrawerOnCash: false,
  autoPrintOnSale: false,
};

interface ReceiptTabProps {
  settings: ReceiptSettings;
  onChangeSettings: (next: ReceiptSettings) => void;
  lastSale: SaleRecord | null;
  onPrint: () => void;
  onNotify: (text: string, type?: 'success' | 'error' | 'info') => void;
}

export const ReceiptTab: React.FC<ReceiptTabProps> = ({
  settings,
  onChangeSettings,
  lastSale,
  onPrint,
  onNotify,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [printerOpen, setPrinterOpen] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [systemPrinters, setSystemPrinters] = useState<DesktopPrinterInfo[]>([]);
  const printer: PrinterSettings = settings.printer || DEFAULT_PRINTER;

  useEffect(() => {
    if (!printerOpen || !window.desktopAPI?.listPrinters) return;
    window.desktopAPI
      .listPrinters()
      .then((list) => setSystemPrinters(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, [printerOpen]);

  const updatePrinter = (patch: Partial<PrinterSettings>) => {
    onChangeSettings({
      ...settings,
      printer: { ...printer, ...patch },
    });
  };

  const handleOpenDrawerTest = async () => {
    if (!window.desktopAPI?.openDrawer) {
      onNotify('فتح درج الكاش المباشر متاح داخل نسخة ويندوز (Electron)', 'info');
      return;
    }
    try {
      await window.desktopAPI.openDrawer({ host: printer.networkHost, port: printer.networkPort });
      onNotify('تم إرسال أمر فتح درج الكاش للطابعة — يرجى التحقق من الدرج', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر فتح درج الكاش', 'error');
    }
  };

  const templates: Array<{ id: ReceiptTemplate; title: string; subtitle: string }> = [
    { id: '80mm', title: 'حراري 80mm', subtitle: 'الطابعة القياسية للسوبرماركت' },
    { id: '58mm', title: 'حراري 58mm', subtitle: 'الطابعات المدمجة والمتنقلة' },
    { id: 'a4', title: 'ورق A4', subtitle: 'فواتير الشركات والآجل الرسمية' },
  ];

  const handleLogoUpload = (file: File) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type)) {
      onNotify('يرجى رفع صورة بصيغة PNG أو JPG أو WebP', 'error');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      onNotify('حجم الشعار كبير جداً (الحد الأقصى 1.5 ميجابايت)', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChangeSettings({
          ...settings,
          logoMode: 'image',
          logoImageDataUrl: reader.result,
        });
        onNotify('تم تحديث شعار الفاتورة بنجاح', 'success');
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <section
      id="tab-receipt"
      aria-label="قوالب الفاتورة"
      className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
    >
      {/* Controls Column */}
      <div className="lg:col-span-5 space-y-4">
        <div className="pos-surface rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-extrabold">تخصيص قالب الفاتورة</h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                معاينة مباشرة متوافقة مع طابعات ESC/POS و Windows Spooler
              </p>
            </div>
            <button
              type="button"
              onClick={onPrint}
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              طباعة
            </button>
          </div>

          {/* Template Picker */}
          <div className="grid grid-cols-3 gap-2">
            {templates.map((tpl) => {
              const active = settings.template === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, template: tpl.id })}
                  className={`rounded-xl p-3 text-right border cursor-pointer transition-all ${
                    active ? 'btn-accent border-transparent shadow-sm' : 'btn-surface'
                  }`}
                >
                  <div className="text-sm font-extrabold">{tpl.title}</div>
                  <div
                    className="text-[10px] mt-0.5 leading-snug"
                    style={active ? { opacity: 0.88 } : { color: 'var(--text-secondary)' }}
                  >
                    {tpl.subtitle}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Shop Info Fields */}
          <div className="space-y-3 pt-1">
            <div>
              <label htmlFor="rc-shop-name" className="block text-xs font-bold mb-1">
                اسم المتجر
              </label>
              <input
                id="rc-shop-name"
                type="text"
                value={settings.shopName}
                onChange={(e) => onChangeSettings({ ...settings, shopName: e.target.value })}
                className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
              />
            </div>

            {/* Logo Mode */}
            <div className="space-y-2">
              <span className="block text-xs font-bold">الشعار في رأس الفاتورة</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, logoMode: 'text' })}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold border cursor-pointer ${
                    settings.logoMode === 'text' ? 'btn-accent border-transparent' : 'btn-surface'
                  }`}
                >
                  <Type className="w-3.5 h-3.5" />
                  شعار نصي
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, logoMode: 'image' })}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold border cursor-pointer ${
                    settings.logoMode === 'image' ? 'btn-accent border-transparent' : 'btn-surface'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  شعار صورة
                </button>
              </div>

              {settings.logoMode === 'text' ? (
                <input
                  type="text"
                  value={settings.logoText}
                  onChange={(e) => onChangeSettings({ ...settings, logoText: e.target.value })}
                  placeholder="نص الشعار المختصر"
                  aria-label="نص الشعار"
                  className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
                />
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleLogoUpload(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="btn-surface flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    {settings.logoImageDataUrl ? 'تغيير صورة الشعار' : 'رفع صورة الشعار'}
                  </button>
                  {settings.logoImageDataUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeSettings({ ...settings, logoImageDataUrl: '', logoMode: 'text' })
                      }
                      aria-label="حذف صورة الشعار"
                      className="btn-danger-soft p-2 rounded-xl cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="rc-phone" className="block text-xs font-bold mb-1">
                  رقم الهاتف
                </label>
                <input
                  id="rc-phone"
                  type="text"
                  value={settings.phone}
                  onChange={(e) => onChangeSettings({ ...settings, phone: e.target.value })}
                  className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums"
                  dir="ltr"
                />
              </div>
              <div>
                <label htmlFor="rc-tax" className="block text-xs font-bold mb-1">
                  الرقم الضريبي
                </label>
                <input
                  id="rc-tax"
                  type="text"
                  value={settings.taxNumber}
                  onChange={(e) => onChangeSettings({ ...settings, taxNumber: e.target.value })}
                  className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums"
                  dir="ltr"
                />
              </div>
            </div>

            <div>
              <label htmlFor="rc-address" className="block text-xs font-bold mb-1">
                العنوان
              </label>
              <input
                id="rc-address"
                type="text"
                value={settings.address}
                onChange={(e) => onChangeSettings({ ...settings, address: e.target.value })}
                className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
              />
            </div>

            <div>
              <label htmlFor="rc-footer" className="block text-xs font-bold mb-1">
                رسالة تذييل الفاتورة
              </label>
              <textarea
                id="rc-footer"
                rows={2}
                value={settings.footerNote}
                onChange={(e) => onChangeSettings({ ...settings, footerNote: e.target.value })}
                className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold resize-none"
              />
            </div>

            {/* QR Toggle */}
            <label
              className="flex items-center justify-between gap-3 rounded-xl border p-3 cursor-pointer"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
            >
              <span className="inline-flex items-center gap-2 text-sm font-bold">
                <QrCode className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                إظهار رمز QR للفاتورة الإلكترونية
              </span>
              <input
                type="checkbox"
                checked={settings.showQr}
                onChange={(e) => onChangeSettings({ ...settings, showQr: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
              />
            </label>

            <button
              type="button"
              onClick={() =>
                onChangeSettings({
                  ...settings,
                  shopName: 'مملكة الغذاء للمواد الغذائية',
                  logoMode: 'text',
                  logoText: 'مملكة الغذاء',
                  logoImageDataUrl: '',
                  phone: '0500-123-456',
                  address: 'الرياض — حي الياسمين — شارع الملك عبد العزيز',
                  footerNote: 'شكراً لتسوقكم معنا • البضاعة المباعة ترد أو تستبدل خلال 3 أيام مع الفاتورة',
                  showQr: true,
                })
              }
              className="btn-surface w-full inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              استعادة الإعدادات الافتراضية
            </button>
          </div>
        </div>

        {/* Collapsible Dual Currency & Exchange Rate Card */}
        <div className="pos-surface rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setCurrencyOpen((v) => !v)}
            aria-expanded={currencyOpen}
            className="w-full flex items-center justify-between px-5 py-3.5 cursor-pointer hover:bg-[var(--bg-surface-hover)] transition-colors"
          >
            <span className="inline-flex items-center gap-2 font-extrabold text-sm">
              <Coins className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              العملات وسعر الصرف (العملة الأساسية والثانوية)
            </span>
            {currencyOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {currencyOpen && (
            <div className="px-5 pb-5 pt-2 border-t space-y-3" style={{ borderColor: 'var(--border-color)' }}>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rc-primary-cur" className="block text-xs font-bold mb-1">
                    العملة الأساسية
                  </label>
                  <input
                    id="rc-primary-cur"
                    type="text"
                    maxLength={12}
                    value={settings.currency}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settings,
                        currency: e.target.value.slice(0, 12),
                      })
                    }
                    placeholder="مثال: ر.س / د.أ / ل.س / € / $"
                    className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label htmlFor="rc-primary-dec" className="block text-xs font-bold mb-1">
                    خانات عشرية (الأساسية)
                  </label>
                  <select
                    id="rc-primary-dec"
                    value={settings.primaryDecimals ?? 2}
                    onChange={(e) =>
                      onChangeSettings({ ...settings, primaryDecimals: Number(e.target.value) })
                    }
                    className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                  >
                    <option value={0}>0 (بدون كسور)</option>
                    <option value={2}>2 (مثال: 10.50)</option>
                    <option value={3}>3 (مثال: 10.500)</option>
                  </select>
                </div>
              </div>

              <label
                className="flex items-center justify-between gap-3 rounded-xl border p-2.5 cursor-pointer text-xs font-bold"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
              >
                <span>عرض عملة ثانوية ومعادلها على الفاتورة</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.showDualCurrency)}
                  onChange={(e) =>
                    onChangeSettings({ ...settings, showDualCurrency: e.target.checked })
                  }
                  className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
                />
              </label>

              {settings.showDualCurrency && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="rc-sec-cur" className="block text-xs font-bold mb-1">
                        العملة الثانوية
                      </label>
                      <input
                        id="rc-sec-cur"
                        type="text"
                        maxLength={12}
                        value={settings.secondaryCurrency || ''}
                        onChange={(e) =>
                          onChangeSettings({
                            ...settings,
                            secondaryCurrency: e.target.value.slice(0, 12),
                          })
                        }
                        placeholder="ل.س / TRY / SAR"
                        className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                      />
                    </div>
                    <div>
                      <label htmlFor="rc-sec-dec" className="block text-xs font-bold mb-1">
                        خانات عشرية (الثانوية)
                      </label>
                      <select
                        id="rc-sec-dec"
                        value={settings.secondaryDecimals ?? 0}
                        onChange={(e) =>
                          onChangeSettings({ ...settings, secondaryDecimals: Number(e.target.value) })
                        }
                        className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                      >
                        <option value={0}>0 (مثال: 150000)</option>
                        <option value={2}>2 (مثال: 350.50)</option>
                        <option value={3}>3 (مثال: 12.500)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="rc-ex-rate" className="block text-xs font-bold mb-1">
                      سعر الصرف (1 {settings.currency || 'أساسية'} = كم {settings.secondaryCurrency || 'ثانوية'})
                    </label>
                    <input
                      id="rc-ex-rate"
                      type="number"
                      min="0.0001"
                      step="any"
                      dir="ltr"
                      value={settings.exchangeRate ?? ''}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        onChangeSettings({
                          ...settings,
                          exchangeRate: Number.isFinite(val) && val > 0 ? val : undefined,
                        });
                      }}
                      placeholder="15000"
                      className="pos-input w-full rounded-xl px-3 py-2 text-sm font-extrabold tabular-nums"
                    />
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    يُحفظ سعر الصرف مع كل فاتورة لحظة إصدارها، ولا تتأثر الفواتير السابقة عند تغيير السعر لاحقاً.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Collapsible Thermal Printer & Cash Drawer Card */}
        <div className="pos-surface rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setPrinterOpen((v) => !v)}
            aria-expanded={printerOpen}
            className="w-full flex items-center justify-between px-5 py-3.5 cursor-pointer hover:bg-[var(--bg-surface-hover)] transition-colors"
          >
            <span className="inline-flex items-center gap-2 font-extrabold text-sm">
              <Settings2 className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              إعدادات الطابعة الحرارية (ESC/POS) ودرج الكاش
            </span>
            {printerOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {printerOpen && (
            <div className="px-5 pb-5 pt-2 border-t space-y-3" style={{ borderColor: 'var(--border-color)' }}>
              <div>
                <label htmlFor="pr-mode" className="block text-xs font-bold mb-1">
                  وضع الطباعة
                </label>
                <select
                  id="pr-mode"
                  value={printer.mode}
                  onChange={(e) => updatePrinter({ mode: e.target.value as PrinterMode })}
                  className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                >
                  <option value="spooler">نافذة الطباعة القياسية (Windows Spooler)</option>
                  <option value="silent">طباعة صامتة مباشرة عبر طابعة ويندوز</option>
                  <option value="escpos_network">طابعة حرارية شبكية ESC/POS (TCP/9100)</option>
                </select>
              </div>

              {printer.mode === 'silent' && (
                <div>
                  <label htmlFor="pr-name" className="block text-xs font-bold mb-1">
                    اسم الطابعة المثبتة
                  </label>
                  {systemPrinters.length > 0 ? (
                    <select
                      id="pr-name"
                      value={printer.printerName}
                      onChange={(e) => updatePrinter({ printerName: e.target.value })}
                      className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
                    >
                      <option value="">الطابعة الافتراضية في ويندوز</option>
                      {systemPrinters.map((sp) => (
                        <option key={sp.name} value={sp.name}>
                          {sp.displayName} {sp.isDefault ? '(افتراضية)' : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="pr-name"
                      type="text"
                      value={printer.printerName}
                      onChange={(e) => updatePrinter({ printerName: e.target.value })}
                      placeholder="اتركه فارغاً للطابعة الافتراضية"
                      className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
                    />
                  )}
                </div>
              )}

              {printer.mode === 'escpos_network' && (
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label htmlFor="pr-host" className="block text-xs font-bold mb-1">
                      عنوان IP الطابعة
                    </label>
                    <input
                      id="pr-host"
                      type="text"
                      dir="ltr"
                      value={printer.networkHost}
                      onChange={(e) => updatePrinter({ networkHost: e.target.value })}
                      placeholder="192.168.1.100"
                      className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="pr-port" className="block text-xs font-bold mb-1">
                      المنفذ
                    </label>
                    <input
                      id="pr-port"
                      type="number"
                      min={1}
                      max={65535}
                      dir="ltr"
                      value={printer.networkPort}
                      onChange={(e) => updatePrinter({ networkPort: Number(e.target.value) || 9100 })}
                      className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-2 text-xs font-bold">
                <label className="flex items-center justify-between gap-2 rounded-xl border p-2.5 cursor-pointer" style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}>
                  <span className="inline-flex items-center gap-1.5">
                    <Printer className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    طباعة تلقائية عند إتمام كل بيع
                  </span>
                  <input
                    type="checkbox"
                    checked={printer.autoPrintOnSale}
                    onChange={(e) => updatePrinter({ autoPrintOnSale: e.target.checked })}
                    className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 rounded-xl border p-2.5 cursor-pointer" style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}>
                  <span className="inline-flex items-center gap-1.5">
                    <Scissors className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    قص الورق تلقائياً (ESC/POS Auto-Cut)
                  </span>
                  <input
                    type="checkbox"
                    checked={printer.autoCut}
                    onChange={(e) => updatePrinter({ autoCut: e.target.checked })}
                    className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 rounded-xl border p-2.5 cursor-pointer" style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}>
                  <span className="inline-flex items-center gap-1.5">
                    <Inbox className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    فتح درج الكاش تلقائياً عند البيع النقدي
                  </span>
                  <input
                    type="checkbox"
                    checked={printer.openDrawerOnCash}
                    onChange={(e) => updatePrinter({ openDrawerOnCash: e.target.checked })}
                    className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={onPrint}
                  className="btn-surface inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  اختبار الطباعة
                </button>
                <button
                  type="button"
                  onClick={handleOpenDrawerTest}
                  className="btn-surface inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold cursor-pointer"
                >
                  <Inbox className="w-3.5 h-3.5" />
                  فتح درج الكاش
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live Preview Column */}
      <div className="lg:col-span-7">
        <div
          className="pos-surface rounded-2xl p-6 min-h-[540px] flex flex-col items-center justify-start gap-4"
          style={{ backgroundColor: 'var(--bg-input)' }}
        >
          <div className="w-full flex items-center justify-between text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
            <span>المعاينة الحية ({settings.template.toUpperCase()})</span>
            <span>{lastSale ? `آخر فاتورة: #${lastSale.invoiceNumber}` : 'فاتورة تجريبية للمعاينة'}</span>
          </div>
          <ReceiptPaper settings={settings} sale={lastSale} />
        </div>
      </div>
    </section>
  );
};
