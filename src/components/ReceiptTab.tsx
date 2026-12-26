import React, { useRef } from 'react';
import { Printer, Image as ImageIcon, Type, QrCode, RotateCcw, Trash2 } from 'lucide-react';
import type { ReceiptSettings, ReceiptTemplate, SaleRecord } from '../types/pos';
import { ReceiptPaper } from './ReceiptPaper';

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
