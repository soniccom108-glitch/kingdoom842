import React, { useEffect, useState } from 'react';
import {
  X,
  Lock,
  KeyRound,
  Crown,
  Printer,
  CheckCircle2,
  UserCheck,
  Wallet,
  ArrowLeftRight,
} from 'lucide-react';
import type { Customer, Product, ReceiptSettings, SaleRecord, StoreRole } from '../types/pos';
import { calculateShiftReconciliation, formatCurrency } from '../utils/posMath';
import { ReceiptPaper } from './ReceiptPaper';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}

const ModalShell: React.FC<ModalShellProps> = ({
  title,
  onClose,
  children,
  maxWidthClass = 'max-w-md',
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`pos-surface animate-modal-in w-full ${maxWidthClass} rounded-2xl overflow-hidden max-h-[92vh] flex flex-col`}>
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <h2 className="text-base font-extrabold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="p-1.5 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

/* ---------- STORE OWNER ROLE MODAL ---------- */
interface OwnerRoleModalProps {
  role: StoreRole;
  ownerConfigured: boolean;
  forceChangeMode?: boolean;
  onClose: () => void;
  onSetupOwner: (password: string, confirmPassword: string) => Promise<string | null>;
  onLoginOwner: (password: string) => Promise<string | null>;
  onChangeOwnerPassword: (current: string, next: string, confirm: string) => Promise<string | null>;
  onLockToCashier: () => void;
}

export const OwnerRoleModal: React.FC<OwnerRoleModalProps> = ({
  role,
  ownerConfigured,
  forceChangeMode = false,
  onClose,
  onSetupOwner,
  onLoginOwner,
  onChangeOwnerPassword,
  onLockToCashier,
}) => {
  const [mode, setMode] = useState<'setup' | 'login' | 'manage' | 'change'>(
    forceChangeMode && role === 'owner'
      ? 'change'
      : role === 'owner'
      ? 'manage'
      : ownerConfigured
      ? 'login'
      : 'setup'
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      let err: string | null = null;
      if (mode === 'setup') {
        err = await onSetupOwner(password, confirmPassword);
      } else if (mode === 'login') {
        err = await onLoginOwner(password);
      } else if (mode === 'change') {
        err = await onChangeOwnerPassword(currentPassword, password, confirmPassword);
      }
      if (err) {
        setError(err);
      } else {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={
        mode === 'setup'
          ? 'إعداد كلمة مرور مالك المحل (أول مرة)'
          : mode === 'change'
          ? 'تغيير كلمة مرور مالك المحل'
          : mode === 'manage'
          ? 'إدارة صلاحية المحل'
          : 'الدخول بصلاحية مالك المحل'
      }
      onClose={onClose}
    >
      {mode === 'manage' ? (
        <div className="space-y-4">
          <div
            className="rounded-xl p-4 border flex items-center gap-3"
            style={{
              backgroundColor: 'var(--accent-soft)',
              borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
            }}
          >
            <UserCheck className="w-6 h-6 shrink-0" style={{ color: 'var(--accent)' }} />
            <div className="text-sm">
              <div className="font-extrabold">أنت الآن في وضع: مالك المحل</div>
              <div className="text-xs opacity-80">كل الصلاحيات مفعّلة (التكلفة، الأرباح، التعديل، الاستيراد).</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => {
                setError('');
                setMode('change');
              }}
              className="btn-surface w-full rounded-xl py-2.5 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              تغيير كلمة مرور مالك المحل
            </button>
            <button
              type="button"
              onClick={() => {
                onLockToCashier();
                onClose();
              }}
              className="btn-accent w-full rounded-xl py-2.5 text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              العودة إلى وضع الكاشير (قفل الصلاحية)
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {mode === 'setup'
              ? 'عيّن كلمة مرور واحدة خاصة بمالك المحل لحماية أسعار التكلفة، تعديل الأسعار، وتقارير الأرباح عن الكاشير.'
              : mode === 'change'
              ? 'أدخل كلمة المرور الحالية ثم كلمة المرور الجديدة لتحديث حماية المحل.'
              : 'أدخل كلمة مرور مالك المحل لفتح شاشة الأرباح وتكلفة الأصناف.'}
          </p>

          {mode === 'change' && (
            <div>
              <label htmlFor="owner-current-pw" className="block text-xs font-bold mb-1">
                كلمة المرور الحالية
              </label>
              <input
                id="owner-current-pw"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
              />
            </div>
          )}

          <div>
            <label htmlFor="owner-pw" className="block text-xs font-bold mb-1">
              {mode === 'change' ? 'كلمة المرور الجديدة' : 'كلمة المرور'}
            </label>
            <input
              id="owner-pw"
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="4 أحرف أو أرقام على الأقل"
              className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
            />
          </div>

          {(mode === 'setup' || mode === 'change') && (
            <div>
              <label htmlFor="owner-pw-confirm" className="block text-xs font-bold mb-1">
                تأكيد كلمة المرور
              </label>
              <input
                id="owner-pw-confirm"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
              />
            </div>
          )}

          {error && (
            <div
              className="rounded-xl p-2.5 text-xs font-bold border"
              style={{
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
                borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
              }}
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-accent w-full rounded-xl py-2.5 text-sm cursor-pointer"
          >
            {busy
              ? 'جارٍ التحقق...'
              : mode === 'setup'
              ? 'حفظ كلمة المرور وفتح صلاحية المالك'
              : mode === 'change'
              ? 'تحديث كلمة المرور'
              : 'فتح صلاحية مالك المحل'}
          </button>
        </form>
      )}
    </ModalShell>
  );
};

/* ---------- VENDOR AUTH MODAL (AFTER 8 TAPS) ---------- */
interface VendorAuthModalProps {
  vendorConfigured: boolean;
  onClose: () => void;
  onSetupVendor: (username: string, password: string, confirmPassword: string) => Promise<string | null>;
  onLoginVendor: (username: string, password: string) => Promise<string | null>;
}

export const VendorAuthModal: React.FC<VendorAuthModalProps> = ({
  vendorConfigured,
  onClose,
  onSetupVendor,
  onLoginVendor,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const err = vendorConfigured
        ? await onLoginVendor(username, password)
        : await onSetupVendor(username, password, confirmPassword);
      if (err) {
        setError(err);
      } else {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={vendorConfigured ? 'دخول مالك التطبيق (لوحة التراخيص)' : 'إعداد حساب مالك التطبيق (أول تشغيل)'}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div
          className="rounded-xl p-3.5 border flex items-start gap-2.5 text-xs"
          style={{
            backgroundColor: 'var(--accent-soft)',
            borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
          }}
        >
          <Crown className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
          <p className="leading-relaxed">
            {vendorConfigured
              ? 'أدخل بيانات مالك التطبيق لفتح لوحة توليد وإدارة أكواد التفعيل.'
              : 'قم بتعيين اسم مستخدم وكلمة مرور مالك التطبيق لمرة واحدة، أو عيّنها عبر VENDOR_USERNAME و VENDOR_PASSWORD في إعدادات الخادم.'}
          </p>
        </div>

        <div>
          <label htmlFor="vendor-user" className="block text-xs font-bold mb-1">
            اسم المستخدم
          </label>
          <input
            id="vendor-user"
            type="text"
            required
            autoFocus
            dir="ltr"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
          />
        </div>

        <div>
          <label htmlFor="vendor-pw" className="block text-xs font-bold mb-1">
            كلمة المرور
          </label>
          <input
            id="vendor-pw"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
          />
        </div>

        {!vendorConfigured && (
          <div>
            <label htmlFor="vendor-pw-confirm" className="block text-xs font-bold mb-1">
              تأكيد كلمة المرور
            </label>
            <input
              id="vendor-pw-confirm"
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
            />
          </div>
        )}

        {error && (
          <div
            className="rounded-xl p-2.5 text-xs font-bold border"
            style={{
              backgroundColor: 'var(--danger-soft)',
              color: 'var(--danger)',
              borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
            }}
          >
            {error}
          </div>
        )}

        <button type="submit" disabled={busy} className="btn-accent w-full rounded-xl py-2.5 text-sm cursor-pointer">
          {busy ? 'جارٍ التحقق...' : vendorConfigured ? 'فتح لوحة مالك التطبيق' : 'حفظ الحساب والدخول'}
        </button>
      </form>
    </ModalShell>
  );
};

/* ---------- PRODUCT ADD / EDIT MODAL ---------- */
interface ProductModalProps {
  product: Product | null;
  onClose: () => void;
  onSave: (product: Product) => void;
}

export const ProductModal: React.FC<ProductModalProps> = ({ product, onClose, onSave }) => {
  const [name, setName] = useState(product?.name ?? '');
  const [barcode, setBarcode] = useState(product?.barcode ?? `6281${String(Date.now()).slice(-8)}`);
  const [category, setCategory] = useState(product?.category ?? 'الحبوب والبقوليات');
  const [price, setPrice] = useState(product ? String(product.price) : '');
  const [cost, setCost] = useState(product ? String(product.cost) : '');
  const [stock, setStock] = useState(product ? String(product.stock) : '10');
  const [minStock, setMinStock] = useState(product ? String(product.minStock) : '5');
  const [unit, setUnit] = useState(product?.unit ?? 'حبة');
  const [expiryDate, setExpiryDate] = useState(product?.expiryDate ?? '');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numPrice = Number(price);
    const numCost = Number(cost || 0);
    if (!name.trim() || Number.isNaN(numPrice) || numPrice < 0) return;

    onSave({
      id: product?.id ?? `p-${Date.now()}`,
      name: name.trim(),
      barcode: barcode.trim(),
      category: category.trim() || 'مواد غذائية',
      price: Math.round(numPrice * 100) / 100,
      cost: Math.max(0, Math.round(numCost * 100) / 100),
      stock: Math.max(0, Math.floor(Number(stock) || 0)),
      minStock: Math.max(0, Math.floor(Number(minStock) || 0)),
      unit: unit.trim() || 'حبة',
      expiryDate: expiryDate || undefined,
    });
    onClose();
  };

  return (
    <ModalShell title={product ? 'تعديل بيانات الصنف' : 'إضافة صنف جديد للمخزون'} onClose={onClose} maxWidthClass="max-w-lg">
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label htmlFor="prod-name" className="block text-xs font-bold mb-1">اسم الصنف</label>
          <input id="prod-name" type="text" required value={name} onChange={(e) => setName(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="prod-barcode" className="block text-xs font-bold mb-1">الباركود</label>
            <input id="prod-barcode" type="text" required dir="ltr" value={barcode} onChange={(e) => setBarcode(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums" />
          </div>
          <div>
            <label htmlFor="prod-cat" className="block text-xs font-bold mb-1">التصنيف</label>
            <input id="prod-cat" type="text" required value={category} onChange={(e) => setCategory(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="prod-price" className="block text-xs font-bold mb-1">سعر البيع</label>
            <input id="prod-price" type="number" step="0.01" min={0} required value={price} onChange={(e) => setPrice(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold tabular-nums" />
          </div>
          <div>
            <label htmlFor="prod-cost" className="block text-xs font-bold mb-1">سعر التكلفة</label>
            <input id="prod-cost" type="number" step="0.01" min={0} required value={cost} onChange={(e) => setCost(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold tabular-nums" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label htmlFor="prod-stock" className="block text-xs font-bold mb-1">الكمية</label>
            <input id="prod-stock" type="number" min={0} required value={stock} onChange={(e) => setStock(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold tabular-nums" />
          </div>
          <div>
            <label htmlFor="prod-min" className="block text-xs font-bold mb-1">الحد الأدنى</label>
            <input id="prod-min" type="number" min={0} required value={minStock} onChange={(e) => setMinStock(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold tabular-nums" />
          </div>
          <div>
            <label htmlFor="prod-unit" className="block text-xs font-bold mb-1">الوحدة</label>
            <input id="prod-unit" type="text" required value={unit} onChange={(e) => setUnit(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold" />
          </div>
        </div>
        <div>
          <label htmlFor="prod-exp" className="block text-xs font-bold mb-1">تاريخ الانتهاء (اختياري)</label>
          <input id="prod-exp" type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold" />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-surface rounded-xl px-4 py-2 text-sm font-bold cursor-pointer">إلغاء</button>
          <button type="submit" className="btn-accent rounded-xl px-5 py-2 text-sm cursor-pointer">حفظ الصنف</button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------- CUSTOMER MODAL ---------- */
interface CustomerModalProps {
  onClose: () => void;
  onSave: (customer: Customer) => void;
}

export const CustomerModal: React.FC<CustomerModalProps> = ({ onClose, onSave }) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [creditLimit, setCreditLimit] = useState('150');
  const [notes, setNotes] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({
      id: `c-${Date.now()}`,
      name: name.trim(),
      phone: phone.trim(),
      debt: 0,
      creditLimit: Math.max(0, Number(creditLimit) || 0),
      notes: notes.trim() || undefined,
      payments: [],
    });
    onClose();
  };

  return (
    <ModalShell title="إضافة عميل جديد لحسابات الآجل" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label htmlFor="cust-name" className="block text-xs font-bold mb-1">اسم العميل</label>
          <input id="cust-name" type="text" required value={name} onChange={(e) => setName(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold" />
        </div>
        <div>
          <label htmlFor="cust-phone" className="block text-xs font-bold mb-1">رقم الجوال (لواتساب)</label>
          <input id="cust-phone" type="text" dir="ltr" placeholder="9665XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums" />
        </div>
        <div>
          <label htmlFor="cust-limit" className="block text-xs font-bold mb-1">السقف الائتماني</label>
          <input id="cust-limit" type="number" min={0} step="10" required value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold tabular-nums" />
        </div>
        <div>
          <label htmlFor="cust-notes" className="block text-xs font-bold mb-1">ملاحظات</label>
          <textarea id="cust-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold resize-none" />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-surface rounded-xl px-4 py-2 text-sm font-bold cursor-pointer">إلغاء</button>
          <button type="submit" className="btn-accent rounded-xl px-5 py-2 text-sm cursor-pointer">حفظ العميل</button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------- PARTIAL PAYMENT MODAL ---------- */
interface DebtPaymentModalProps {
  customer: Customer;
  currency: string;
  onClose: () => void;
  onConfirmPayment: (customerId: string, amount: number, note: string) => void;
}

export const DebtPaymentModal: React.FC<DebtPaymentModalProps> = ({
  customer,
  currency,
  onClose,
  onConfirmPayment,
}) => {
  const [amount, setAmount] = useState(String(customer.debt));
  const [note, setNote] = useState('دفعة نقدية');

  const numAmount = Math.max(0, Math.min(customer.debt, Number(amount) || 0));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (numAmount <= 0) return;
    onConfirmPayment(customer.id, Math.round(numAmount * 100) / 100, note.trim() || 'دفعة سداد');
    onClose();
  };

  return (
    <ModalShell title={`تسجيل سداد — ${customer.name}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div
          className="rounded-xl p-3.5 border flex items-center justify-between"
          style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
        >
          <span className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>الدين الحالي</span>
          <span className="text-xl font-extrabold tabular-nums" style={{ color: 'var(--accent)' }}>
            {formatCurrency(customer.debt, currency)}
          </span>
        </div>

        <div>
          <label htmlFor="pay-amount" className="block text-xs font-bold mb-1">المبلغ المدفوع ({currency})</label>
          <input
            id="pay-amount"
            type="number"
            min={0.01}
            max={customer.debt}
            step="0.25"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="pos-input w-full rounded-xl px-3.5 py-2.5 text-base font-extrabold tabular-nums"
          />
        </div>

        <div>
          <label htmlFor="pay-note" className="block text-xs font-bold mb-1">ملاحظة الدفعة</label>
          <input
            id="pay-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold"
          />
        </div>

        <button type="submit" className="btn-accent w-full rounded-xl py-2.5 text-sm inline-flex items-center justify-center gap-2 cursor-pointer">
          <Wallet className="w-4 h-4" />
          تأكيد سداد {formatCurrency(numAmount, currency)}
        </button>
      </form>
    </ModalShell>
  );
};

/* ---------- SHIFT HANDOVER MODAL ---------- */
interface ShiftHandoverModalProps {
  cashSales: number;
  creditSales: number;
  currency: string;
  onClose: () => void;
  onCloseShift: (payload: { openingCash: number; actualCash: number; note: string }) => void;
}

export const ShiftHandoverModal: React.FC<ShiftHandoverModalProps> = ({
  cashSales,
  creditSales,
  currency,
  onClose,
  onCloseShift,
}) => {
  const [openingCash, setOpeningCash] = useState('100');
  const [actualCash, setActualCash] = useState(String(Math.round((100 + cashSales) * 100) / 100));
  const [note, setNote] = useState('');

  const { expectedCash, variance } = calculateShiftReconciliation(
    Number(openingCash) || 0,
    cashSales,
    Number(actualCash) || 0
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCloseShift({
      openingCash: Math.max(0, Number(openingCash) || 0),
      actualCash: Math.max(0, Number(actualCash) || 0),
      note: note.trim(),
    });
    onClose();
  };

  return (
    <ModalShell title="تسليم وإغلاق الوردية (مطابقة الصندوق)" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div
          className="rounded-xl p-3.5 border grid grid-cols-2 gap-3 text-xs"
          style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
        >
          <div>
            <div style={{ color: 'var(--text-secondary)' }}>المبيعات النقدية</div>
            <div className="text-base font-extrabold tabular-nums">{formatCurrency(cashSales, currency)}</div>
          </div>
          <div>
            <div style={{ color: 'var(--text-secondary)' }}>المبيعات الآجلة</div>
            <div className="text-base font-extrabold tabular-nums">{formatCurrency(creditSales, currency)}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="sh-open" className="block text-xs font-bold mb-1">رصيد بداية الوردية</label>
            <input id="sh-open" type="number" step="0.5" min={0} value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold tabular-nums" />
          </div>
          <div>
            <label htmlFor="sh-actual" className="block text-xs font-bold mb-1">النقد الفعلي في الدرج</label>
            <input id="sh-actual" type="number" step="0.5" min={0} value={actualCash} onChange={(e) => setActualCash(e.target.value)} className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold tabular-nums" />
          </div>
        </div>

        <div
          className="rounded-xl p-3 border flex items-center justify-between text-sm font-bold"
          style={
            variance === 0
              ? { backgroundColor: 'var(--success-soft)', color: 'var(--success)', borderColor: 'var(--success)' }
              : { backgroundColor: 'var(--danger-soft)', color: 'var(--danger)', borderColor: 'var(--danger)' }
          }
        >
          <span>المتوقع: {formatCurrency(expectedCash, currency)}</span>
          <span>
            الفرق: {variance > 0 ? '+' : ''}
            {formatCurrency(variance, currency)}
          </span>
        </div>

        <div>
          <label htmlFor="sh-note" className="block text-xs font-bold mb-1">ملاحظات التسليم</label>
          <textarea id="sh-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظة عن العجز أو الزيادة إن وجدت..." className="pos-input w-full rounded-xl px-3 py-2 text-sm font-semibold resize-none" />
        </div>

        <button type="submit" className="btn-accent w-full rounded-xl py-2.5 text-sm inline-flex items-center justify-center gap-2 cursor-pointer">
          <ArrowLeftRight className="w-4 h-4" />
          حفظ تسليم الوردية
        </button>
      </form>
    </ModalShell>
  );
};

/* ---------- RECEIPT PREVIEW MODAL AFTER CHECKOUT ---------- */
interface SaleReceiptModalProps {
  sale: SaleRecord;
  settings: ReceiptSettings;
  onClose: () => void;
  onPrint: () => void;
}

export const SaleReceiptModal: React.FC<SaleReceiptModalProps> = ({
  sale,
  settings,
  onClose,
  onPrint,
}) => {
  return (
    <ModalShell
      title={`تم إتمام البيع — فاتورة #${sale.invoiceNumber}`}
      onClose={onClose}
      maxWidthClass={settings.template === 'a4' ? 'max-w-3xl' : 'max-w-md'}
    >
      <div className="space-y-4">
        <div
          className="rounded-xl p-3 border flex items-center gap-2 text-sm font-bold"
          style={{
            backgroundColor: 'var(--success-soft)',
            color: 'var(--success)',
            borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
          }}
        >
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>
            تم تسجيل الفاتورة بنجاح بإجمالي {formatCurrency(sale.total, settings.currency)}
          </span>
        </div>

        <div className="rounded-xl p-3 border" style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}>
          <ReceiptPaper settings={settings} sale={sale} />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPrint}
            className="btn-accent flex-1 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            طباعة الفاتورة ({settings.template.toUpperCase()})
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-surface rounded-xl px-5 py-2.5 text-sm font-bold cursor-pointer"
          >
            بيع جديد
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
