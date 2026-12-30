import React, { useState } from 'react';
import { Users, UserPlus, Trash2, Shield, UserCheck, UserX, KeyRound } from 'lucide-react';
import type { StoreRole, UserProfile } from '../types/pos';
import { formatDateTimeAr } from '../utils/posMath';

interface UsersManagerCardProps {
  users: UserProfile[];
  currentUserId: string | null;
  loading: boolean;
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

export const UsersManagerCard: React.FC<UsersManagerCardProps> = ({
  users,
  currentUserId,
  loading,
  onCreateUser,
  onUpdateUser,
  onDeleteUser,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<StoreRole>('cashier');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const err = await onCreateUser({ displayName, email, username, password, role });
      if (err) {
        setError(err);
      } else {
        setDisplayName('');
        setEmail('');
        setUsername('');
        setPassword('');
        setRole('cashier');
        setFormOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResetPw = async (userId: string) => {
    if (!resetPassword) return;
    setError('');
    setBusy(true);
    try {
      const err = await onUpdateUser(userId, { newPassword: resetPassword });
      if (err) {
        setError(err);
      } else {
        setResetUserId(null);
        setResetPassword('');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pos-surface rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className="h-10 w-10 rounded-xl flex items-center justify-center"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-extrabold text-base">حسابات المستخدمين والموظفين ({users.length})</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              يمكن لكل شخص تسجيل الدخول ببريده الإلكتروني أو اسم المستخدم وكلمة المرور الخاصة به
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setError('');
            setFormOpen((v) => !v);
          }}
          className="btn-accent rounded-xl px-4 py-2 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          {formOpen ? 'إغلاق النموذج' : 'إضافة حساب موظف'}
        </button>
      </div>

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

      {formOpen && (
        <form
          onSubmit={handleAddSubmit}
          className="rounded-xl border p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end"
          style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}
        >
          <div>
            <label htmlFor="staff-name" className="block text-[11px] font-bold mb-1">
              الاسم الكامل
            </label>
            <input
              id="staff-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="مثال: سارة"
              className="pos-input w-full rounded-lg px-3 py-2 text-xs font-bold"
            />
          </div>
          <div>
            <label htmlFor="staff-email" className="block text-[11px] font-bold mb-1">
              البريد الإلكتروني (اختياري)
            </label>
            <input
              id="staff-email"
              type="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="sara@shop.com"
              className="pos-input w-full rounded-lg px-3 py-2 text-xs font-bold text-right"
            />
          </div>
          <div>
            <label htmlFor="staff-user" className="block text-[11px] font-bold mb-1">
              اسم المستخدم (اختياري)
            </label>
            <input
              id="staff-user"
              type="text"
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="sara"
              className="pos-input w-full rounded-lg px-3 py-2 text-xs font-bold text-right"
            />
          </div>
          <div>
            <label htmlFor="staff-pw" className="block text-[11px] font-bold mb-1">
              كلمة المرور
            </label>
            <input
              id="staff-pw"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="4 أحرف+"
              className="pos-input w-full rounded-lg px-3 py-2 text-xs font-bold"
            />
          </div>
          <div>
            <label htmlFor="staff-role" className="block text-[11px] font-bold mb-1">
              الصلاحية
            </label>
            <select
              id="staff-role"
              value={role}
              onChange={(e) => setRole(e.target.value === 'owner' ? 'owner' : 'cashier')}
              className="pos-input w-full rounded-lg px-3 py-2 text-xs font-bold"
            >
              <option value="cashier">كاشير</option>
              <option value="owner">مالك محل</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="btn-accent rounded-lg py-2 px-3 text-xs font-extrabold cursor-pointer"
          >
            {busy ? 'جارٍ الحفظ...' : 'إنشاء الحساب'}
          </button>
        </form>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse min-w-[660px]">
          <thead>
            <tr
              className="font-bold border-b"
              style={{
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-secondary)',
                borderColor: 'var(--border-color)',
              }}
            >
              <th className="py-2.5 px-3 text-right">المستخدم</th>
              <th className="py-2.5 px-3 text-right">البريد / اسم المستخدم</th>
              <th className="py-2.5 px-3 text-center">الصلاحية</th>
              <th className="py-2.5 px-3 text-center">الحالة</th>
              <th className="py-2.5 px-3 text-center">آخر دخول</th>
              <th className="py-2.5 px-3 text-center">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {loading && users.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center" style={{ color: 'var(--text-secondary)' }}>
                  جارٍ تحميل الحسابات...
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center" style={{ color: 'var(--text-secondary)' }}>
                  لا توجد حسابات شخصية بعد — أضف أول حساب أو رقّي حسابك الحالي بإضافة بريدك الإلكتروني.
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const isMe = u.id === currentUserId;
                return (
                  <React.Fragment key={u.id}>
                    <tr className="border-b hover:bg-[var(--bg-surface-hover)]" style={{ borderColor: 'var(--border-color)' }}>
                      <td className="py-2.5 px-3 font-extrabold">
                        {u.displayName} {isMe && <span className="opacity-60 font-bold">(أنت)</span>}
                      </td>
                      <td className="py-2.5 px-3" dir="ltr" style={{ textAlign: 'right' }}>
                        {u.email && <div className="font-bold">{u.email}</div>}
                        {u.username && (
                          <div style={{ color: 'var(--text-secondary)' }}>@{u.username}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            if (busy) return;
                            setBusy(true);
                            setError('');
                            try {
                              const err = await onUpdateUser(u.id, {
                                role: u.role === 'owner' ? 'cashier' : 'owner',
                              });
                              if (err) setError(err);
                            } finally {
                              setBusy(false);
                            }
                          }}
                          title="انقر لتغيير الصلاحية"
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-extrabold border cursor-pointer disabled:opacity-50"
                          style={
                            u.role === 'owner'
                              ? {
                                  backgroundColor: 'var(--accent-soft)',
                                  color: 'var(--accent)',
                                  borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
                                }
                              : {
                                  backgroundColor: 'var(--bg-input)',
                                  color: 'var(--text-secondary)',
                                  borderColor: 'var(--border-color)',
                                }
                          }
                        >
                          <Shield className="w-3 h-3" />
                          {u.role === 'owner' ? 'مالك محل' : 'كاشير'}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            if (busy) return;
                            setBusy(true);
                            setError('');
                            try {
                              const err = await onUpdateUser(u.id, { active: !u.active });
                              if (err) setError(err);
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-bold border cursor-pointer disabled:opacity-50"
                          style={
                            u.active
                              ? {
                                  backgroundColor: 'var(--success-soft)',
                                  color: 'var(--success)',
                                  borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
                                }
                              : {
                                  backgroundColor: 'var(--danger-soft)',
                                  color: 'var(--danger)',
                                  borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
                                }
                          }
                        >
                          {u.active ? <UserCheck className="w-3 h-3" /> : <UserX className="w-3 h-3" />}
                          {u.active ? 'مفعّل' : 'معطّل'}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-center" style={{ color: 'var(--text-secondary)' }}>
                        {u.lastLoginAt ? formatDateTimeAr(u.lastLoginAt) : 'لم يدخل بعد'}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setResetUserId(resetUserId === u.id ? null : u.id);
                              setResetPassword('');
                              setDeleteConfirmId(null);
                            }}
                            title="إعادة تعيين كلمة المرور"
                            className="btn-surface rounded-lg px-2 py-1 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <KeyRound className="w-3 h-3" />
                            كلمة سر
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteConfirmId(deleteConfirmId === u.id ? null : u.id);
                              setResetUserId(null);
                            }}
                            title="حذف الحساب"
                            className="btn-danger-soft rounded-lg px-2 py-1 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {resetUserId === u.id && (
                      <tr className="border-b" style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-color)' }}>
                        <td colSpan={6} className="p-3">
                          <div className="flex flex-wrap items-center gap-2 justify-end">
                            <span className="font-bold">كلمة سر جديدة لـ {u.displayName}:</span>
                            <input
                              type="password"
                              value={resetPassword}
                              onChange={(e) => setResetPassword(e.target.value)}
                              placeholder="4 أحرف على الأقل"
                              className="pos-input rounded-lg px-3 py-1.5 text-xs font-bold"
                            />
                            <button
                              type="button"
                              disabled={busy || !resetPassword}
                              onClick={() => handleResetPw(u.id)}
                              className="btn-accent rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer"
                            >
                              حفظ
                            </button>
                            <button
                              type="button"
                              onClick={() => setResetUserId(null)}
                              className="btn-surface rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                    {deleteConfirmId === u.id && (
                      <tr className="border-b" style={{ backgroundColor: 'var(--danger-soft)', borderColor: 'var(--border-color)' }}>
                        <td colSpan={6} className="p-3">
                          <div className="flex flex-wrap items-center gap-2 justify-end">
                            <span className="font-bold" style={{ color: 'var(--danger)' }}>
                              تأكيد حذف حساب "{u.displayName}" نهائياً؟
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                if (busy) return;
                                setBusy(true);
                                setError('');
                                try {
                                  const err = await onDeleteUser(u.id);
                                  if (err) setError(err);
                                  else setDeleteConfirmId(null);
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="btn-danger-soft rounded-lg px-3 py-1.5 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                            >
                              {busy ? 'جارٍ الحذف...' : 'نعم، حذف'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteConfirmId(null)}
                              className="btn-surface rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
