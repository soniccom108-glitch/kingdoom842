import React, { useEffect, useState } from 'react';
import {
  X,
  User,
  UserPlus,
  LogIn,
  LogOut,
  KeyRound,
  Mail,
  AtSign,
  ShieldCheck,
  UserCheck,
  Save,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import type { UserProfile } from '../types/pos';
import type { CloudSyncStatus } from '../utils/cloudSync';
import { CloudSyncCard } from './CloudSyncCard';

interface AccountModalProps {
  currentUser: UserProfile | null;
  ownerConfigured: boolean;
  legacyOwnerOnly: boolean;
  initialMode?: 'login' | 'register' | 'profile' | 'password';
  onClose: () => void;
  onLogin: (identifier: string, password: string) => Promise<string | null>;
  onRegister: (payload: {
    displayName: string;
    email: string;
    username: string;
    password: string;
    confirmPassword: string;
  }) => Promise<string | null>;
  onUpdateProfile: (payload: {
    displayName: string;
    email: string;
    username: string;
  }) => Promise<string | null>;
  onChangePassword: (
    currentPassword: string,
    newPassword: string,
    confirmPassword: string
  ) => Promise<string | null>;
  onLogout: () => void;
  cloudUser: FirebaseUser | null;
  cloudStatus: CloudSyncStatus;
  lastSyncedAt: string | null;
  cloudError: string | null;
  onConnectGoogle: () => void;
  onDisconnectGoogle: () => void;
  onPushCloudNow: () => void;
  onPullCloudNow: () => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  currentUser,
  ownerConfigured,
  legacyOwnerOnly,
  initialMode,
  onClose,
  onLogin,
  onRegister,
  onUpdateProfile,
  onChangePassword,
  onLogout,
  cloudUser,
  cloudStatus,
  lastSyncedAt,
  cloudError,
  onConnectGoogle,
  onDisconnectGoogle,
  onPushCloudNow,
  onPullCloudNow,
}) => {
  const defaultMode: 'login' | 'register' | 'profile' | 'password' =
    currentUser
      ? initialMode === 'password'
        ? 'password'
        : 'profile'
      : initialMode === 'register' || (!ownerConfigured && !legacyOwnerOnly)
      ? 'register'
      : 'login';

  const [mode, setMode] = useState<'login' | 'register' | 'profile' | 'password'>(defaultMode);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register / Profile fields
  const [displayName, setDisplayName] = useState(currentUser?.displayName ?? '');
  const [email, setEmail] = useState(currentUser?.email ?? '');
  const [username, setUsername] = useState(currentUser?.username ?? '');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');

  // Change password fields
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (currentUser) {
      setDisplayName(currentUser.displayName);
      setEmail(currentUser.email);
      setUsername(currentUser.username);
    }
  }, [currentUser]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const err = await onLogin(identifier, loginPassword);
      if (err) setError(err);
      else onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const err = await onRegister({
        displayName,
        email,
        username,
        password: regPassword,
        confirmPassword: regConfirm,
      });
      if (err) setError(err);
      else onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const err = await onUpdateProfile({ displayName, email, username });
      if (err) setError(err);
      else onClose();
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const err = await onChangePassword(currentPassword, newPassword, confirmNewPassword);
      if (err) setError(err);
      else onClose();
    } finally {
      setBusy(false);
    }
  };

  const title =
    mode === 'login'
      ? 'تسجيل الدخول إلى حسابك'
      : mode === 'register'
      ? 'إنشاء حساب جديد'
      : mode === 'password'
      ? 'تغيير كلمة المرور'
      : 'إدارة حسابي';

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
      <div className="pos-surface animate-modal-in w-full max-w-md rounded-2xl overflow-hidden max-h-[92vh] flex flex-col">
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

        <div className="p-5 overflow-y-auto space-y-4">
          <CloudSyncCard
            cloudUser={cloudUser}
            cloudStatus={cloudStatus}
            lastSyncedAt={lastSyncedAt}
            cloudError={cloudError}
            onConnectGoogle={onConnectGoogle}
            onDisconnectGoogle={onDisconnectGoogle}
            onPushNow={onPushCloudNow}
            onPullNow={onPullCloudNow}
          />

          {/* Switcher tabs when logged out */}
          {!currentUser && (
            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setMode('login');
                }}
                className={`rounded-lg py-2 text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  mode === 'login' ? 'btn-accent' : ''
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                تسجيل الدخول
              </button>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setMode('register');
                }}
                className={`rounded-lg py-2 text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  mode === 'register' ? 'btn-accent' : ''
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                إنشاء حساب جديد
              </button>
            </div>
          )}

          {/* Switcher tabs when logged in */}
          {currentUser && (
            <div
              className="rounded-xl p-3.5 border flex items-center justify-between gap-3"
              style={{
                backgroundColor: currentUser.role === 'owner' ? 'var(--accent-soft)' : 'var(--bg-input)',
                borderColor:
                  currentUser.role === 'owner'
                    ? 'color-mix(in srgb, var(--accent) 40%, transparent)'
                    : 'var(--border-color)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    color: currentUser.role === 'owner' ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {currentUser.role === 'owner' ? <UserCheck className="w-5 h-5" /> : <User className="w-5 h-5" />}
                </div>
                <div className="min-w-0">
                  <div className="font-extrabold text-sm truncate">{currentUser.displayName}</div>
                  <div className="text-[11px] font-bold truncate" style={{ color: 'var(--text-secondary)' }}>
                    {currentUser.role === 'owner' ? 'مالك المحل' : 'كاشير'}
                    {currentUser.email ? ` • ${currentUser.email}` : currentUser.username ? ` • @${currentUser.username}` : ''}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onLogout();
                  onClose();
                }}
                className="btn-danger-soft rounded-xl px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                خروج
              </button>
            </div>
          )}

          {currentUser && (
            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setMode('profile');
                }}
                className={`rounded-lg py-2 text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  mode === 'profile' ? 'btn-accent' : ''
                }`}
              >
                <User className="w-3.5 h-3.5" />
                بيانات الحساب
              </button>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setMode('password');
                }}
                className={`rounded-lg py-2 text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  mode === 'password' ? 'btn-accent' : ''
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                تغيير كلمة السر
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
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

          {/* LOGIN FORM */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-3.5">
              {legacyOwnerOnly && (
                <div
                  className="rounded-xl p-3 border text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--warning-soft)',
                    color: 'var(--warning)',
                    borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
                  }}
                >
                  لديك حساب مالك قديم بكلمة مرور فقط. للدخول به اكتب <strong dir="ltr">owner</strong> مع كلمة المرور القديمة، ثم يمكنك إضافة بريدك الإلكتروني أو اسم مستخدم خاص بك.
                </div>
              )}

              <div>
                <label htmlFor="acc-login-id" className="block text-xs font-bold mb-1">
                  البريد الإلكتروني أو اسم المستخدم
                </label>
                <input
                  id="acc-login-id"
                  type="text"
                  required
                  autoFocus
                  dir="auto"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="أدخل البريد الإلكتروني أو اسم المستخدم"
                  className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold text-right"
                />
              </div>

              <div>
                <label htmlFor="acc-login-pw" className="block text-xs font-bold mb-1">
                  كلمة المرور
                </label>
                <input
                  id="acc-login-pw"
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="pos-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-accent w-full rounded-xl py-2.5 text-sm cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <LogIn className="w-4 h-4" />
                {busy ? 'جارٍ الدخول...' : 'دخول'}
              </button>
            </form>
          )}

          {/* REGISTER FORM */}
          {mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3">
              <div
                className="rounded-xl p-3 border text-xs flex items-start gap-2 leading-relaxed"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  borderColor: 'color-mix(in srgb, var(--accent) 35%, transparent)',
                }}
              >
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
                <span>
                  {!ownerConfigured
                    ? 'أول حساب يتم إنشاؤه سيحصل تلقائياً على صلاحية مالك المحل الكاملة.'
                    : 'يمكنك إنشاء حسابك ببريدك الإلكتروني أو اسم المستخدم وكلمة مرور خاصة بك. يُنشأ الحساب بصلاحية كاشير ويمكن لمالك المحل ترقيته لاحقاً.'}
                </span>
              </div>

              <div>
                <label htmlFor="acc-reg-name" className="block text-xs font-bold mb-1">
                  الاسم الكامل
                </label>
                <input
                  id="acc-reg-name"
                  type="text"
                  autoFocus
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="مثال: أحمد محمد"
                  className="pos-input w-full rounded-xl px-3.5 py-2 text-sm font-bold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="acc-reg-email" className="block text-xs font-bold mb-1">
                    <span className="inline-flex items-center gap-1">
                      <Mail className="w-3 h-3" /> البريد الإلكتروني
                    </span>
                  </label>
                  <input
                    id="acc-reg-email"
                    type="email"
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@email.com"
                    className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold text-right"
                  />
                </div>
                <div>
                  <label htmlFor="acc-reg-username" className="block text-xs font-bold mb-1">
                    <span className="inline-flex items-center gap-1">
                      <AtSign className="w-3 h-3" /> اسم المستخدم
                    </span>
                  </label>
                  <input
                    id="acc-reg-username"
                    type="text"
                    dir="ltr"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ahmad_pos"
                    className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold text-right"
                  />
                </div>
              </div>
              <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                يكفي إدخال البريد الإلكتروني أو اسم المستخدم (أو كليهما).
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="acc-reg-pw" className="block text-xs font-bold mb-1">
                    كلمة المرور
                  </label>
                  <input
                    id="acc-reg-pw"
                    type="password"
                    required
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="4 أحرف على الأقل"
                    className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label htmlFor="acc-reg-confirm" className="block text-xs font-bold mb-1">
                    تأكيد كلمة المرور
                  </label>
                  <input
                    id="acc-reg-confirm"
                    type="password"
                    required
                    value={regConfirm}
                    onChange={(e) => setRegConfirm(e.target.value)}
                    className="pos-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-accent w-full rounded-xl py-2.5 text-sm cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <UserPlus className="w-4 h-4" />
                {busy ? 'جارٍ الإنشاء...' : 'إنشاء الحساب والدخول'}
              </button>
            </form>
          )}

          {/* PROFILE UPDATE FORM */}
          {mode === 'profile' && currentUser && (
            <form onSubmit={handleProfileSubmit} className="space-y-3">
              {currentUser.id === 'legacy-owner' && (
                <div
                  className="rounded-xl p-3 border text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'color-mix(in srgb, var(--accent) 35%, transparent)',
                  }}
                >
                  أضف بريدك الإلكتروني أو اسم مستخدمك الآن لترقية حساب مالك المحل القديم إلى حساب شخصي كامل.
                </div>
              )}

              <div>
                <label htmlFor="acc-prof-name" className="block text-xs font-bold mb-1">
                  الاسم المعروض
                </label>
                <input
                  id="acc-prof-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="pos-input w-full rounded-xl px-3.5 py-2 text-sm font-bold"
                />
              </div>

              <div>
                <label htmlFor="acc-prof-email" className="block text-xs font-bold mb-1">
                  البريد الإلكتروني
                </label>
                <input
                  id="acc-prof-email"
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@email.com"
                  className="pos-input w-full rounded-xl px-3.5 py-2 text-sm font-bold text-right"
                />
              </div>

              <div>
                <label htmlFor="acc-prof-username" className="block text-xs font-bold mb-1">
                  اسم المستخدم
                </label>
                <input
                  id="acc-prof-username"
                  type="text"
                  dir="ltr"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="username"
                  className="pos-input w-full rounded-xl px-3.5 py-2 text-sm font-bold text-right"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-accent w-full rounded-xl py-2.5 text-sm cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <Save className="w-4 h-4" />
                {busy ? 'جارٍ الحفظ...' : 'حفظ بيانات الحساب'}
              </button>
            </form>
          )}

          {/* CHANGE PASSWORD FORM */}
          {mode === 'password' && currentUser && (
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              <div>
                <label htmlFor="acc-pw-current" className="block text-xs font-bold mb-1">
                  كلمة المرور الحالية
                </label>
                <input
                  id="acc-pw-current"
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="pos-input w-full rounded-xl px-3.5 py-2 text-sm font-bold"
                />
              </div>

              <div>
                <label htmlFor="acc-pw-new" className="block text-xs font-bold mb-1">
                  كلمة المرور الجديدة
                </label>
                <input
                  id="acc-pw-new"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="4 أحرف على الأقل"
                  className="pos-input w-full rounded-xl px-3.5 py-2 text-sm font-bold"
                />
              </div>

              <div>
                <label htmlFor="acc-pw-confirm" className="block text-xs font-bold mb-1">
                  تأكيد كلمة المرور الجديدة
                </label>
                <input
                  id="acc-pw-confirm"
                  type="password"
                  required
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="pos-input w-full rounded-xl px-3.5 py-2 text-sm font-bold"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-accent w-full rounded-xl py-2.5 text-sm cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4" />
                {busy ? 'جارٍ التحديث...' : 'تحديث كلمة المرور'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
