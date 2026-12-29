import React, { useEffect, useState } from 'react';
import {
  Crown,
  KeyRound,
  Plus,
  CalendarPlus,
  Ban,
  MessageCircle,
  Copy,
  LogOut,
  RefreshCw,
  Globe,
  Save,
} from 'lucide-react';
import type { PlanId, VendorConfig, VendorLicenseRecord } from '../types/pos';
import { buildWhatsAppUrl, formatDateTimeAr, getPlanLabel } from '../utils/posMath';

interface VendorTabProps {
  vendorUsername: string;
  currentDeviceId: string;
  licenses: VendorLicenseRecord[];
  loading: boolean;
  vendorConfig: VendorConfig;
  onSaveVendorConfig: (cfg: VendorConfig) => Promise<void>;
  onGenerateLicense: (payload: { deviceId: string; plan: PlanId; customerName: string }) => Promise<void>;
  onExtendLicense: (id: string) => Promise<void>;
  onRevokeLicense: (id: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
  onCopyText: (text: string, label: string) => void;
}

export const VendorTab: React.FC<VendorTabProps> = ({
  vendorUsername,
  currentDeviceId,
  licenses,
  loading,
  vendorConfig,
  onSaveVendorConfig,
  onGenerateLicense,
  onExtendLicense,
  onRevokeLicense,
  onRefresh,
  onLogout,
  onCopyText,
}) => {
  const [deviceId, setDeviceId] = useState(currentDeviceId);
  const [plan, setPlan] = useState<PlanId>('yearly');
  const [customerName, setCustomerName] = useState('');
  const [generating, setGenerating] = useState(false);
  const [waNumber, setWaNumber] = useState(vendorConfig.supportWhatsapp);
  const [serverUrl, setServerUrl] = useState(vendorConfig.licenseServerUrl);
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    setWaNumber(vendorConfig.supportWhatsapp);
    setServerUrl(vendorConfig.licenseServerUrl);
  }, [vendorConfig.supportWhatsapp, vendorConfig.licenseServerUrl]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await onSaveVendorConfig({
        supportWhatsapp: waNumber.replace(/[^\d]/g, ''),
        licenseServerUrl: serverUrl.trim(),
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deviceId.trim()) return;
    setGenerating(true);
    try {
      await onGenerateLicense({
        deviceId: deviceId.trim().toUpperCase(),
        plan,
        customerName: customerName.trim() || 'عميل مملكة الغذاء',
      });
      setCustomerName('');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <section id="tab-vendor" aria-label="لوحة مالك التطبيق" className="space-y-5">
      {/* Header Banner */}
      <div
        className="pos-surface rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--accent)' }}
      >
        <div className="flex items-center gap-3">
          <div className="btn-accent h-11 w-11 rounded-xl flex items-center justify-center">
            <Crown className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold">لوحة مالك التطبيق — إدارة التراخيص</h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              الحساب النشط: <strong>{vendorUsername}</strong> • التوليد والتحقق يتم بأمان عبر الخادم
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="btn-danger-soft inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            إغلاق اللوحة
          </button>
        </div>
      </div>

      {/* Vendor Support & Remote License Server Settings */}
      <form onSubmit={handleSaveConfig} className="pos-surface rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <h3 className="font-extrabold text-sm">إعدادات واتساب الدعم وخادم التراخيص المركزي (اختياري)</h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4">
            <label htmlFor="vnd-wa" className="block text-xs font-bold mb-1">
              رقم واتساب الدعم (مع رمز الدولة)
            </label>
            <input
              id="vnd-wa"
              type="text"
              dir="ltr"
              value={waNumber}
              onChange={(e) => setWaNumber(e.target.value)}
              placeholder="966501234567"
              className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums"
            />
          </div>
          <div className="md:col-span-6">
            <label htmlFor="vnd-srv" className="block text-xs font-bold mb-1">
              رابط خادم التراخيص السحابي (للتحقق عن بُعد في نسخة ويندوز)
            </label>
            <input
              id="vnd-srv"
              type="url"
              dir="ltr"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://licenses.yourdomain.com"
              className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={savingConfig}
              className="btn-surface w-full rounded-xl py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              {savingConfig ? '...' : 'حفظ الإعدادات'}
            </button>
          </div>
        </div>
      </form>

      {/* License Generator */}
      <form onSubmit={handleCreate} className="pos-surface rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-5 h-5" style={{ color: 'var(--accent)' }} />
          <h3 className="font-extrabold text-base">توليد كود تفعيل جديد مرتبط بجهاز</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4">
            <label htmlFor="vnd-device" className="block text-xs font-bold mb-1">
              معرّف الجهاز (Device ID)
            </label>
            <input
              id="vnd-device"
              type="text"
              required
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value.toUpperCase())}
              dir="ltr"
              className="pos-input w-full rounded-xl px-3 py-2.5 text-sm font-bold tabular-nums"
              placeholder="MG-XXXX-XXXX"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="vnd-customer" className="block text-xs font-bold mb-1">
              اسم المتجر / العميل
            </label>
            <input
              id="vnd-customer"
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="سوبرماركت النور"
              className="pos-input w-full rounded-xl px-3 py-2.5 text-sm font-semibold"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="vnd-plan" className="block text-xs font-bold mb-1">
              الباقة
            </label>
            <select
              id="vnd-plan"
              value={plan}
              onChange={(e) => setPlan(e.target.value as PlanId)}
              className="pos-input w-full rounded-xl px-3 py-2.5 text-sm font-bold"
            >
              <option value="weekly">أسبوعية (7 أيام — $5)</option>
              <option value="monthly">شهرية (30 يوماً — $15)</option>
              <option value="yearly">سنوية (365 يوماً — $120)</option>
              <option value="lifetime">مدى الحياة ($250–$300)</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={generating || !deviceId.trim()}
              className="btn-accent w-full rounded-xl py-2.5 text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {generating ? '...' : 'توليد الكود'}
            </button>
          </div>
        </div>
      </form>

      {/* Issued Licenses Table */}
      <div className="pos-surface rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-color)' }}>
          <h3 className="font-extrabold text-base">التراخيص المُصدرة ({licenses.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[780px]">
            <thead>
              <tr
                className="text-xs font-bold border-b"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-secondary)',
                  borderColor: 'var(--border-color)',
                }}
              >
                <th className="py-3 px-4 text-right">العميل</th>
                <th className="py-3 px-3 text-center">معرّف الجهاز</th>
                <th className="py-3 px-3 text-center">كود التفعيل</th>
                <th className="py-3 px-3 text-center">الباقة</th>
                <th className="py-3 px-3 text-center">الحالة</th>
                <th className="py-3 px-3 text-center">الانتهاء</th>
                <th className="py-3 px-4 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {licenses.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                    لا توجد أكواد تفعيل مُصدرة بعد — أنشئ أول كود بالأعلى
                  </td>
                </tr>
              ) : (
                licenses.map((lic) => {
                  const statusTone =
                    lic.status === 'active'
                      ? { bg: 'var(--success-soft)', color: 'var(--success)', label: 'فعّال' }
                      : lic.status === 'revoked'
                      ? { bg: 'var(--danger-soft)', color: 'var(--danger)', label: 'ملغي' }
                      : { bg: 'var(--warning-soft)', color: 'var(--warning)', label: 'منتهي' };

                  const waMsg = `مرحباً ${lic.customerName}،\nتم تفعيل اشتراكك في مملكة الغذاء POS v2.4:\nالباقة: ${getPlanLabel(lic.plan)}\nمعرّف الجهاز: ${lic.deviceId}\nكود التفعيل: ${lic.code}\n${lic.expiresAt ? `صالح حتى: ${formatDateTimeAr(lic.expiresAt)}` : 'صلاحية مدى الحياة'}`;

                  return (
                    <tr
                      key={lic.id}
                      className="border-b hover:bg-[var(--bg-surface-hover)]"
                      style={{ borderColor: 'var(--border-color)' }}
                    >
                      <td className="py-3 px-4 font-bold">{lic.customerName}</td>
                      <td className="py-3 px-3 text-center text-xs tabular-nums" dir="ltr">
                        {lic.deviceId}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => onCopyText(lic.code, 'كود التفعيل')}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-extrabold tabular-nums border cursor-pointer"
                          style={{
                            backgroundColor: 'var(--accent-soft)',
                            color: 'var(--accent)',
                            borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
                          }}
                          dir="ltr"
                        >
                          {lic.code}
                          <Copy className="w-3 h-3" />
                        </button>
                      </td>
                      <td className="py-3 px-3 text-center text-xs font-bold">
                        {getPlanLabel(lic.plan).split(' ')[0]}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className="rounded-md px-2 py-0.5 text-[11px] font-bold"
                          style={{ backgroundColor: statusTone.bg, color: statusTone.color }}
                        >
                          {statusTone.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {lic.expiresAt ? formatDateTimeAr(lic.expiresAt) : 'دائم'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1.5">
                          {lic.plan !== 'lifetime' && lic.status !== 'revoked' && (
                            <button
                              type="button"
                              onClick={() => onExtendLicense(lic.id)}
                              title="تمديد +30 يوم"
                              className="btn-surface inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold cursor-pointer"
                            >
                              <CalendarPlus className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
                              +30 يوم
                            </button>
                          )}
                          {lic.status !== 'revoked' && (
                            <button
                              type="button"
                              onClick={() => onRevokeLicense(lic.id)}
                              title="إلغاء الترخيص"
                              className="btn-danger-soft inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              إلغاء
                            </button>
                          )}
                          <a
                            href={buildWhatsAppUrl('', waMsg)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`مشاركة كود ${lic.customerName} عبر واتساب`}
                            className="btn-surface p-1.5 rounded-lg"
                            style={{ color: 'var(--success)' }}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
