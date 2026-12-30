import type { PosAppState, PrinterMode, ReceiptSettings, SaleRecord } from '../types/pos';
import { createSeedState, generateBrowserDeviceId } from './seedData';

const STORAGE_KEY = 'mamlakat_al_ghadha_pos_v24';

export interface DesktopPrinterInfo {
  name: string;
  displayName: string;
  isDefault: boolean;
}

export interface PrintDispatchResult {
  ok: boolean;
  delivery?: 'network_sent' | 'spooler_accepted';
  verifiedPhysical?: boolean;
}

export interface DesktopBridge {
  isDesktop?: boolean;
  loadState?: () => Promise<PosAppState | null>;
  saveState?: (state: PosAppState) => Promise<void>;
  getDeviceId?: () => Promise<string>;
  getDbPath?: () => Promise<string>;
  listPrinters?: () => Promise<DesktopPrinterInfo[]>;
  openDrawer?: (options: { host: string; port?: number }) => Promise<boolean | PrintDispatchResult>;
  createBackup?: (label?: string) => Promise<{ fileName: string; path: string; createdAt: string }>;
  listBackups?: () => Promise<string[]>;
  restoreBackup?: (fileName: string) => Promise<boolean>;
  printReceipt?: (options: {
    mode?: PrinterMode;
    template: '80mm' | '58mm' | 'a4';
    printerName?: string;
    host?: string;
    port?: number;
    autoCut?: boolean;
    openDrawer?: boolean;
    settings?: ReceiptSettings;
    sale?: SaleRecord | null;
  }) => Promise<boolean | PrintDispatchResult>;
}

export interface SaveStateResult {
  ok: boolean;
  error?: string;
}

declare global {
  interface Window {
    desktopAPI?: DesktopBridge;
  }
}

export function isElectronDesktop(): boolean {
  return Boolean(window.desktopAPI?.isDesktop);
}

export async function loadInitialPosState(authToken?: string | null): Promise<PosAppState> {
  // 1. Native Windows Desktop SQLite bridge
  if (window.desktopAPI?.loadState) {
    try {
      const nativeState = await window.desktopAPI.loadState();
      if (nativeState && Array.isArray(nativeState.products)) {
        if (window.desktopAPI.getDeviceId) {
          const hwId = await window.desktopAPI.getDeviceId().catch(() => '');
          if (hwId) nativeState.deviceId = hwId;
        }
        return nativeState;
      }
    } catch {
      // Fallback below
    }
  }

  // 2. Offline-first browser localStorage
  let localState: PosAppState | null = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PosAppState;
      if (parsed && Array.isArray(parsed.products)) {
        localState = parsed;
      }
    }
  } catch {
    localState = null;
  }

  if (localState) {
    if (window.desktopAPI?.getDeviceId) {
      try {
        const hwId = await window.desktopAPI.getDeviceId();
        if (hwId) localState.deviceId = hwId;
      } catch {
        // Keep stored deviceId
      }
    }
    return localState;
  }

  // 3. Server backup state if localStorage is empty and user has an authenticated session token
  if (authToken) {
    try {
      const res = await fetch('/api/store/state', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { state?: PosAppState | null };
        if (data.state && Array.isArray(data.state.products)) {
          if (window.desktopAPI?.getDeviceId) {
            try {
              const hwId = await window.desktopAPI.getDeviceId();
              if (hwId) data.state.deviceId = hwId;
            } catch {
              // Keep backup deviceId
            }
          }
          savePosStateLocal(data.state);
          return data.state;
        }
      }
    } catch {
      // Offline mode — fall back to seed
    }
  }

  let deviceId = generateBrowserDeviceId();
  if (window.desktopAPI?.getDeviceId) {
    try {
      deviceId = (await window.desktopAPI.getDeviceId()) || deviceId;
    } catch {
      // Ignore
    }
  }

  const seeded = createSeedState(deviceId);
  savePosStateLocal(seeded);
  return seeded;
}

export function savePosStateLocal(
  state: PosAppState,
  onAsyncError?: (message: string) => void
): SaveStateResult {
  let result: SaveStateResult = { ok: true };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === 'QuotaExceededError'
        ? 'مساحة التخزين المحلي ممتلئة — يرجى أخذ نسخة احتياطية وتفريغ السجلات القديمة'
        : 'تعذر حفظ البيانات محلياً في المتصفح';
    result = { ok: false, error: msg };
  }

  if (window.desktopAPI?.saveState) {
    window.desktopAPI.saveState(state).catch(() => {
      onAsyncError?.('تعذر حفظ البيانات في قاعدة البيانات المحلية (SQLite)');
    });
  }

  return result;
}

let syncTimer: number | null = null;
let pendingSyncState: PosAppState | null = null;
let pendingAuthToken: string | null = null;

function sendStateSync(state: PosAppState, authToken: string, keepalive = false): void {
  fetch('/api/store/state', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify({ state }),
    keepalive,
  }).catch(() => {
    // Offline-first: ignore sync error silently
  });
}

export function scheduleServerSync(state: PosAppState, authToken?: string | null): void {
  if (isElectronDesktop() || !authToken) return;
  pendingSyncState = state;
  pendingAuthToken = authToken;
  if (syncTimer !== null) {
    window.clearTimeout(syncTimer);
  }
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    const snap = pendingSyncState;
    const token = pendingAuthToken;
    pendingSyncState = null;
    pendingAuthToken = null;
    if (snap && token) sendStateSync(snap, token, false);
  }, 600);
}

export function flushServerSync(authToken?: string | null): void {
  if (isElectronDesktop()) return;
  if (syncTimer !== null) {
    window.clearTimeout(syncTimer);
    syncTimer = null;
  }
  const snap = pendingSyncState;
  const token = authToken || pendingAuthToken;
  pendingSyncState = null;
  pendingAuthToken = null;
  if (snap && token) sendStateSync(snap, token, true);
}
