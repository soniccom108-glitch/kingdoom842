import React from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  text: string;
  type: ToastType;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export const Toast: React.FC<ToastProps> = ({ toast, onDismiss }) => {
  if (!toast) return null;

  const toneStyle: React.CSSProperties =
    toast.type === 'success'
      ? {
          borderColor: 'var(--success)',
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-primary)',
        }
      : toast.type === 'error'
      ? {
          borderColor: 'var(--danger)',
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-primary)',
        }
      : {
          borderColor: 'var(--accent)',
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-primary)',
        };

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] animate-toast-in px-4 w-full max-w-md pointer-events-none"
    >
      <div
        style={toneStyle}
        className="pointer-events-auto flex items-center gap-3 rounded-2xl border px-4 py-3 shadow-2xl"
      >
        {toast.type === 'success' && (
          <CheckCircle2 className="w-5 h-5 shrink-0" style={{ color: 'var(--success)' }} />
        )}
        {toast.type === 'error' && (
          <AlertTriangle className="w-5 h-5 shrink-0" style={{ color: 'var(--danger)' }} />
        )}
        {toast.type === 'info' && (
          <Info className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
        )}
        <span className="text-sm font-semibold flex-1">{toast.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="إغلاق الإشعار"
          className="p-1 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
