import React, { useState } from 'react';
import {
  Copy,
  Check,
  KeyRound,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Laptop,
} from 'lucide-react';
import type { LicenseStatus, PlanId } from '../types/pos';
import { buildWhatsAppUrl, formatDateTimeAr, getPlanLabel } from '../utils/posMath';

interface PlansTabProps {
  deviceId: string;
  license: LicenseStatus;
  supportWhatsapp: string;
  licensePublicKeyConfigured: boolean;
  licenseServerConfigured: boolean;
  onActivateCode: (code: string) => Promise<void>;
  onCopyText: (text: string, label: string) => void;
}

const PLANS: Array<{
  id: PlanId;
  name: string;
  price: string;
  period: string;
  features: string[];
  highlight?: boolean;
}> = [
  {
    id: 'weekly',
    name: 'الباقة الأسبوعية',
    price: '$5',
    period: '7 أيام',
    features: ['تشغيل كامل أوفلاين', 'طباعة حرارية 80mm / 58mm', 'إدارة المخزون والديون'],
  },
  {
    id: 'monthly',
    name: 'الباقة الشهرية',
    price: '$15',
    period: '30 يوماً',
    features: ['كل مزايا الباقة الأسبوعية', 'تقارير الأرباح والورديات', 'نسخ احتياطي واستعادة JSON', 'دعم فني عبر واتساب'],
  },
  {
    id: 'yearly',
    name: 'الباقة السنوية',
    price: '$120',
    period: '365 يوماً — الأفضل قيمة',
    highlight: true,
    features: ['وفر 33% مقارنة بالاشتراك الشهري', 'تحديثات النظام v2.x مجاناً', 'ربط طابعات ESC/POS و A4', 'دعم أولوية مباشر عبر واتساب'],
  },
  {
    id: 'lifetime',
    name: 'باقة مدى الحياة',
    price: '$250–$300',
    period: 'ترخيص دائم لجهاز واحد',
    features: ['بدون أي اشتراكات متكررة', 'ترخيص دائم مرتبط بمعرّف الجهاز', 'أولوية التحديثات والتخصيص', 'تسليم وإعداد كامل على ويندوز'],
  },
];

export const PlansTab: React.FC<PlansTabProps> = ({
  deviceId,
  license,
  supportWhatsapp,
  licensePublicKeyConfigured,
  licenseServerConfigured,
  onActivateCode,
  onCopyText,
}) => {
  const [codeInput, setCodeInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<PlanId>('yearly');

  const handleCopy = () => {
    onCopyText(deviceId, 'معرّف الجهاز');
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim().replace(/\s+/g, '');
    if (!cleaned) return;
    setSubmitting(true);
    try {
      await onActivateCode(cleaned);
      setCodeInput('');
    } finally {
      setSubmitting(false);
    }
  };

  const waMessage = `مرحباً، أرغب في تفعيل تطبيق مملكة الغذاء POS v2.4.\nالباقة المختارة: ${getPlanLabel(selectedPlan)}\nمعرّف الجهاز (Device ID): ${deviceId}`;
  const waUrl = buildWhatsAppUrl(supportWhatsapp, waMessage);

  const badgeTone =
    license.status === 'active'
      ? {
          bg: 'var(--success-soft)',
          color: 'var(--success)',
          border: 'color-mix(in srgb, var(--success) 35%, transparent)',
          text: `مفعّل (${getPlanLabel(license.plan).split(' ')[0]})`,
        }
      : license.status === 'expired' || license.status === 'revoked'
      ? {
          bg: 'var(--danger-soft)',
          color: 'var(--danger)',
          border: 'color-mix(in srgb, var(--danger) 35%, transparent)',
          text: license.status === 'expired' ? 'منتهي الصلاحية' : 'ترخيص ملغي',
        }
      : {
          bg: 'var(--warning-soft)',
          color: 'var(--warning)',
          border: 'color-mix(in srgb, var(--warning) 35%, transparent)',
          text: 'نسخة تجريبية',
        };

  return (
    <section id="tab-plans" aria-label="الباقات والتفعيل" className="space-y-6">
      {!licensePublicKeyConfigured && !licenseServerConfigured && (
        <div
          className="rounded-2xl p-4 border text-xs font-bold leading-relaxed"
          style={{
            backgroundColor: 'var(--warning-soft)',
            color: 'var(--warning)',
            borderColor: 'color-mix(in srgb, var(--warning) 40%, transparent)',
          }}
        >
          ملاحظة إعداد: لم يتم ربط المفتاح العام للتراخيص الرقمية (Ed25519) في هذه النسخة بعد. يمكنك توليده عبر أداة المالك الخاصة (vendor-keygen) وإضافة المفتاح العام فقط قبل تسليم البرنامج للعملاء.
        </div>
      )}

      {/* Device ID & Activation Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 pos-surface rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div
                className="h-10 w-10 rounded-xl flex items-center justify-center"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <Laptop className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold">معرّف هذا الجهاز (Device ID)</h2>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  أرسل هذا المعرّف لمالك التطبيق للحصول على كود تفعيل موقّع مرتبط بجهازك
                </p>
              </div>
            </div>
            <span
              className="rounded-md px-2.5 py-1 text-xs font-extrabold border shrink-0"
              style={{
                backgroundColor: badgeTone.bg,
                color: badgeTone.color,
                borderColor: badgeTone.border,
              }}
            >
              {badgeTone.text}
            </span>
          </div>

          <div
            className="rounded-xl border p-4 flex items-center justify-between gap-3"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
          >
            <code className="text-xl font-extrabold tracking-widest tabular-nums" dir="ltr" style={{ color: 'var(--accent)' }}>
              {deviceId}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer shrink-0"
            >
              {copied ? <Check className="w-4 h-4" style={{ color: 'var(--success)' }} /> : <Copy className="w-4 h-4" />}
              {copied ? 'تم النسخ' : 'نسخ المعرّف'}
            </button>
          </div>

          {license.status === 'active' && (
            <div
              className="rounded-xl p-3 border text-xs flex items-center gap-2"
              style={{
                backgroundColor: 'var(--success-soft)',
                color: 'var(--success)',
                borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
              }}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                الترخيص فعّال — {license.expiresAt ? `ينتهي في ${formatDateTimeAr(license.expiresAt)}` : 'صلاحية دائمة مدى الحياة'}
              </span>
            </div>
          )}

          {license.status === 'expired' && (
            <div
              className="rounded-xl p-3 border text-xs flex items-center gap-2"
              style={{
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
                borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
              }}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>انتهت صلاحية الترخيص السابق — أرسل معرّف الجهاز لتجديد الباقة.</span>
            </div>
          )}

          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-success w-full inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm"
          >
            <MessageCircle className="w-4 h-4" />
            طلب كود التفعيل عبر واتساب
          </a>
        </div>

        {/* Activation Form */}
        <form onSubmit={handleActivate} className="lg:col-span-6 pos-surface rounded-2xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div
                className="h-10 w-10 rounded-xl flex items-center justify-center"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold">تفعيل التطبيق بالكود الموقّع</h2>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  يتم التحقق من التوقيع الرقمي ومطابقة معرّف الجهاز محلياً دون الحاجة لإنترنت
                </p>
              </div>
            </div>

            <div className="pt-3">
              <label htmlFor="activation-code" className="block text-xs font-bold mb-1.5">
                كود التفعيل الموقّع (MGP1)
              </label>
              <textarea
                id="activation-code"
                rows={3}
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder="MGP1.eyJ2IjoxLC... . ..."
                dir="ltr"
                spellCheck={false}
                className="pos-input w-full rounded-xl px-4 py-3 text-xs font-mono leading-relaxed break-all resize-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !codeInput.trim()}
            className="btn-accent w-full rounded-xl py-3 text-sm cursor-pointer inline-flex items-center justify-center gap-2"
          >
            <ShieldCheck className="w-4 h-4" />
            {submitting ? 'جارٍ التحقق من التوقيع...' : 'تحقق وتفعيل الآن'}
          </button>
        </form>
      </div>

      {/* 4 Pricing Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {PLANS.map((plan) => {
          const isSelected = selectedPlan === plan.id;
          return (
            <div
              key={plan.id}
              className="pos-surface relative rounded-2xl p-5 flex flex-col justify-between gap-5 transition-all"
              style={
                plan.highlight
                  ? {
                      borderColor: 'var(--accent)',
                      boxShadow: '0 0 0 1px var(--accent), var(--shadow-card)',
                    }
                  : isSelected
                  ? { borderColor: 'var(--accent)' }
                  : undefined
              }
            >
              {plan.highlight && (
                <div
                  className="absolute -top-3 right-5 inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[11px] font-extrabold shadow"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-contrast)',
                  }}
                >
                  <Sparkles className="w-3 h-3" />
                  الأكثر طلباً
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <h3 className="font-extrabold text-base">{plan.name}</h3>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{plan.period}</p>
                </div>

                <div
                  className="text-3xl font-extrabold tabular-nums text-right"
                  dir="ltr"
                  style={{ color: 'var(--accent)' }}
                >
                  {plan.price}
                </div>

                <ul className="space-y-2 text-xs pt-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-center gap-2 font-semibold">
                      <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={() => setSelectedPlan(plan.id)}
                className={`w-full rounded-xl py-2.5 text-sm cursor-pointer ${
                  plan.highlight || isSelected ? 'btn-accent' : 'btn-surface font-bold'
                }`}
              >
                {isSelected ? 'الباقة المختارة للطلب' : 'اختيار هذه الباقة'}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
};
