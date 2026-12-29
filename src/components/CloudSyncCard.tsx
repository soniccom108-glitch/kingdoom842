import React from 'react';
import { Cloud, CloudOff, DownloadCloud, LogOut, RefreshCw, UploadCloud } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { CloudSyncStatus } from '../utils/cloudSync';

interface CloudSyncCardProps {
  cloudUser: User | null;
  cloudStatus: CloudSyncStatus;
  lastSyncedAt: string | null;
  cloudError: string | null;
  onConnectGoogle: () => void;
  onDisconnectGoogle: () => void;
  onPushNow: () => void;
  onPullNow: () => void;
}

export const CloudSyncCard: React.FC<CloudSyncCardProps> = ({
  cloudUser,
  cloudStatus,
  lastSyncedAt,
  cloudError,
  onConnectGoogle,
  onDisconnectGoogle,
  onPushNow,
  onPullNow,
}) => {
  const statusLabel =
    cloudStatus === 'syncing'
      ? 'جارٍ المزامنة...'
      : cloudStatus === 'synced'
      ? 'محفوظ سحابياً'
      : cloudStatus === 'offline'
      ? 'أوفلاين — محفوظ محلياً'
      : cloudStatus === 'error'
      ? 'تعذرت المزامنة مؤقتاً'
      : 'غير مربوط بالسحابة';

  const statusTone =
    cloudStatus === 'synced'
      ? { bg: 'var(--success-soft)', color: 'var(--success)', border: 'var(--success)' }
      : cloudStatus === 'syncing'
      ? { bg: 'var(--accent-soft)', color: 'var(--accent)', border: 'var(--accent)' }
      : cloudStatus === 'error'
      ? { bg: 'var(--danger-soft)', color: 'var(--danger)', border: 'var(--danger)' }
      : { bg: 'var(--bg-input)', color: 'var(--text-secondary)', border: 'var(--border-color)' };

  const formattedTime = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div
      className="rounded-xl p-3.5 border space-y-3"
      style={{
        backgroundColor: 'var(--bg-input)',
        borderColor: 'var(--border-color)',
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {cloudUser ? (
            <Cloud className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
          ) : (
            <CloudOff className="w-4 h-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
          )}
          <div className="min-w-0">
            <p className="text-xs font-extrabold">الحفظ والمزامنة السحابية</p>
            <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
              {cloudUser
                ? cloudUser.email || cloudUser.displayName || 'حساب Google متصل'
                : 'احفظ منتجاتك وعملائك سحابياً لتنزل تلقائياً على أي جهاز'}
            </p>
          </div>
        </div>

        <span
          className="rounded-md px-2 py-0.5 text-[10px] font-extrabold border whitespace-nowrap shrink-0"
          style={{
            backgroundColor: statusTone.bg,
            color: statusTone.color,
            borderColor: `color-mix(in srgb, ${statusTone.border} 35%, transparent)`,
          }}
        >
          {statusLabel}
        </span>
      </div>

      {cloudError && (
        <div
          className="rounded-lg px-2.5 py-2 text-[11px] font-bold border"
          style={{
            backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)',
            borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
          }}
        >
          {cloudError}
        </div>
      )}

      {!cloudUser ? (
        <button
          type="button"
          onClick={onConnectGoogle}
          disabled={cloudStatus === 'syncing'}
          className="btn-accent w-full rounded-xl py-2.5 px-3 text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-2"
        >
          <Cloud className="w-4 h-4" />
          <span>ربط الحساب السحابي عبر Google</span>
        </button>
      ) : (
        <div className="space-y-2">
          {formattedTime && (
            <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              آخر مزامنة: {formattedTime}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onPullNow}
              disabled={cloudStatus === 'syncing'}
              className="btn-surface rounded-xl py-2 px-2.5 text-[11px] font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              <DownloadCloud className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              تنزيل من السحابة
            </button>
            <button
              type="button"
              onClick={onPushNow}
              disabled={cloudStatus === 'syncing'}
              className="btn-surface rounded-xl py-2 px-2.5 text-[11px] font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              {cloudStatus === 'syncing' ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
              ) : (
                <UploadCloud className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              )}
              حفظ للسحابة الآن
            </button>
          </div>
          <button
            type="button"
            onClick={onDisconnectGoogle}
            className="w-full rounded-lg py-1.5 text-[11px] font-bold cursor-pointer inline-flex items-center justify-center gap-1 opacity-75 hover:opacity-100"
            style={{ color: 'var(--text-secondary)' }}
          >
            <LogOut className="w-3 h-3" />
            فصل الحساب السحابي
          </button>
        </div>
      )}
    </div>
  );
};
