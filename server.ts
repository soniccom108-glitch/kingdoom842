import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';

dotenv.config();

const require = createRequire(import.meta.url);
const {
  normalizeDeviceId,
  parsePublicKey,
  verifySignedLicense,
} = require('./desktop/license-crypto.cjs') as {
  normalizeDeviceId: (input: unknown) => string;
  parsePublicKey: (input: string) => unknown | null;
  verifySignedLicense: (opts: {
    code: string;
    expectedDeviceId: string;
    publicKeyInput: string;
    nowMs?: number;
    lastVerifiedAtMs?: number;
  }) => {
    ok: boolean;
    httpStatus: number;
    status: 'trial' | 'active' | 'expired';
    license?: {
      status: 'active' | 'expired';
      plan: 'weekly' | 'monthly' | 'yearly' | 'lifetime';
      expiresAt: string | null;
      code: string;
      customerName?: string;
      id?: string;
      issuedAt?: string;
    };
    error?: string;
  };
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(__dirname, 'data');
const AUTH_FILE = path.resolve(DATA_DIR, 'mamlakat-auth.json');
const STATE_FILE = path.resolve(DATA_DIR, 'mamlakat-state.json');
const APP_CONFIG_FILE = path.resolve(__dirname, 'desktop', 'app-config.json');
const PUBLIC_KEY_FILE = path.resolve(__dirname, 'desktop', 'license-public.pem');

// Session signing secret kept strictly in server memory (never written to disk)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface PasswordRecord {
  salt: string;
  hash: string;
}

interface StoredSignedLicense {
  code: string;
  deviceId: string;
  activatedAt: string;
  lastVerifiedAt: string;
}

interface AuthStore {
  ownerPassword: PasswordRecord | null;
  signedLicenses: Record<string, StoredSignedLicense>; // deviceId -> verified signed code
  updatedAt: string;
}

interface PublicBuildConfig {
  supportWhatsapp: string;
  licenseServerUrl: string;
  licensePublicKey: string;
}

function isSafeHttpUrl(urlStr: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function readBuildConfig(): PublicBuildConfig {
  let fileCfg: Partial<PublicBuildConfig> = {};
  try {
    if (fs.existsSync(APP_CONFIG_FILE)) {
      fileCfg = JSON.parse(fs.readFileSync(APP_CONFIG_FILE, 'utf8')) as Partial<PublicBuildConfig>;
    }
  } catch {
    fileCfg = {};
  }

  let filePubKey = '';
  try {
    if (fs.existsSync(PUBLIC_KEY_FILE)) {
      filePubKey = fs.readFileSync(PUBLIC_KEY_FILE, 'utf8').trim();
    }
  } catch {
    filePubKey = '';
  }

  const supportWhatsapp = (process.env.SUPPORT_WHATSAPP || fileCfg.supportWhatsapp || '')
    .replace(/[^\d]/g, '')
    .slice(0, 20);
  const rawServerUrl = (process.env.LICENSE_SERVER_URL || fileCfg.licenseServerUrl || '').trim();
  const licenseServerUrl = isSafeHttpUrl(rawServerUrl) ? rawServerUrl.replace(/\/+$/, '') : '';
  const licensePublicKey = (
    process.env.LICENSE_PUBLIC_KEY ||
    filePubKey ||
    fileCfg.licensePublicKey ||
    ''
  ).trim();

  return { supportWhatsapp, licenseServerUrl, licensePublicKey };
}

function ensureSafePath(target: string): string {
  const resolved = path.resolve(target);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return resolved;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDataDir();
  const safePath = ensureSafePath(filePath);
  const tmpPath = ensureSafePath(`${safePath}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, safePath);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    const safePath = ensureSafePath(filePath);
    if (!fs.existsSync(safePath)) {
      return fallback;
    }
    const raw = fs.readFileSync(safePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function defaultAuthStore(): AuthStore {
  return {
    ownerPassword: null,
    signedLicenses: {},
    updatedAt: new Date().toISOString(),
  };
}

function loadAuthStore(): AuthStore {
  const parsed = readJsonSafe<Partial<AuthStore>>(AUTH_FILE, defaultAuthStore());
  return {
    ownerPassword: parsed.ownerPassword ?? null,
    signedLicenses:
      parsed.signedLicenses && typeof parsed.signedLicenses === 'object'
        ? parsed.signedLicenses
        : {},
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
  };
}

function saveAuthStore(store: AuthStore): void {
  store.updatedAt = new Date().toISOString();
  writeJsonAtomic(AUTH_FILE, store);
}

function hashPassword(password: string): PasswordRecord {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, record: PasswordRecord): boolean {
  const computed = crypto.scryptSync(password, record.salt, 64);
  const stored = Buffer.from(record.hash, 'hex');
  if (computed.length !== stored.length) return false;
  return crypto.timingSafeEqual(computed, stored);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

interface SessionPayload {
  role: 'owner';
  sub: string;
  exp: number;
}

function signToken(sub: string, ttlSeconds = 60 * 60 * 12): string {
  const payload: SessionPayload = {
    role: 'owner',
    sub,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
    if (!timingSafeStringEqual(sig, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (payload.role !== 'owner') return null;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
}

function requireOwner(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token || !verifyToken(token)) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

async function createApp(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  // Basic security headers (do not set X-Frame-Options because preview runs in an iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: '2.4' });
  });

  // Public non-sensitive app configuration
  app.get('/api/config/public', (_req, res) => {
    const cfg = readBuildConfig();
    res.json({
      supportWhatsapp: cfg.supportWhatsapp,
      licenseServerConfigured: Boolean(cfg.licenseServerUrl),
      licensePublicKeyConfigured: Boolean(parsePublicKey(cfg.licensePublicKey)),
      storageEngine: 'json-server',
    });
  });

  // Explicitly block legacy vendor panel routes in customer builds
  app.all(['/api/auth/vendor*', '/api/vendor*'], (_req, res) => {
    res.status(403).json({
      error: 'تم إغلاق لوحة مالك التطبيق في نسخة العملاء. يتم التفعيل عبر كود موقّع رقمياً فقط.',
    });
  });

  // ---------- AUTH STATUS ----------
  app.get('/api/auth/status', (_req, res) => {
    const store = loadAuthStore();
    res.json({
      ownerConfigured: Boolean(store.ownerPassword),
      vendorLocked: true,
    });
  });

  // ---------- STORE OWNER AUTH ----------
  app.post('/api/auth/owner/setup', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirm = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';
    if (password.length < 4) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف أو أرقام على الأقل' });
      return;
    }
    if (password !== confirm) {
      res.status(400).json({ error: 'كلمتا المرور غير متطابقتين' });
      return;
    }
    const store = loadAuthStore();
    if (store.ownerPassword) {
      res.status(409).json({ error: 'تم إعداد كلمة مرور مالك المحل مسبقاً' });
      return;
    }
    store.ownerPassword = hashPassword(password);
    saveAuthStore(store);
    res.json({ token: signToken('store-owner'), ownerConfigured: true });
  });

  app.post('/api/auth/owner/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const store = loadAuthStore();
    if (!store.ownerPassword) {
      res.status(400).json({ error: 'لم يتم تعيين كلمة مرور مالك المحل بعد' });
      return;
    }
    if (!verifyPassword(password, store.ownerPassword)) {
      res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
      return;
    }
    res.json({ token: signToken('store-owner') });
  });

  app.post('/api/auth/owner/change', requireOwner, (req, res) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';

    if (newPassword.length < 4) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 4 أحرف أو أرقام على الأقل' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'كلمتا المرور الجديدتان غير متطابقتين' });
      return;
    }
    const store = loadAuthStore();
    if (!store.ownerPassword || !verifyPassword(currentPassword, store.ownerPassword)) {
      res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
      return;
    }
    store.ownerPassword = hashPassword(newPassword);
    saveAuthStore(store);
    res.json({ ok: true });
  });

  // ---------- SIGNED OFFLINE LICENSE STATUS & ACTIVATION ----------
  app.get('/api/license/status', async (req, res) => {
    const deviceId = normalizeDeviceId(req.query.deviceId);
    if (!deviceId) {
      res.json({ status: 'trial', plan: null, expiresAt: null, code: null });
      return;
    }

    const cfg = readBuildConfig();
    if (cfg.licenseServerUrl) {
      try {
        const resp = await fetch(
          `${cfg.licenseServerUrl}/api/license/status?deviceId=${encodeURIComponent(deviceId)}`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (resp.ok) {
          const remoteData = await resp.json();
          if (remoteData && remoteData.status) {
            res.json(remoteData);
            return;
          }
        }
      } catch {
        // Fall back to re-verifying locally cached signed license code
      }
    }

    const store = loadAuthStore();
    const saved = store.signedLicenses[deviceId];
    if (!saved || !saved.code) {
      res.json({ status: 'trial', plan: null, expiresAt: null, code: null });
      return;
    }

    const lastVerifiedMs = Date.parse(saved.lastVerifiedAt || '') || 0;
    const nowMs = Date.now();
    const verified = verifySignedLicense({
      code: saved.code,
      expectedDeviceId: deviceId,
      publicKeyInput: cfg.licensePublicKey,
      nowMs,
      lastVerifiedAtMs: lastVerifiedMs,
    });

    if (!verified.ok) {
      if (verified.status === 'expired' && verified.license) {
        res.json(verified.license);
        return;
      }
      res.json({ status: 'trial', plan: null, expiresAt: null, code: null });
      return;
    }

    if (nowMs > lastVerifiedMs) {
      saved.lastVerifiedAt = new Date(nowMs).toISOString();
      store.signedLicenses[deviceId] = saved;
      saveAuthStore(store);
    }

    res.json(verified.license);
  });

  app.post('/api/license/activate', async (req, res) => {
    const deviceId = normalizeDeviceId(req.body?.deviceId);
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().replace(/\s+/g, '') : '';
    if (!deviceId || !code) {
      res.status(400).json({ error: 'يرجى إدخال كود التفعيل مع توفر معرّف الجهاز' });
      return;
    }

    const cfg = readBuildConfig();
    if (cfg.licenseServerUrl) {
      try {
        const resp = await fetch(`${cfg.licenseServerUrl}/api/license/activate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId, code }),
          signal: AbortSignal.timeout(5000),
        });
        const remoteData = await resp.json();
        if (resp.ok && remoteData.license) {
          const store = loadAuthStore();
          const nowIso = new Date().toISOString();
          store.signedLicenses[deviceId] = {
            code,
            deviceId,
            activatedAt: nowIso,
            lastVerifiedAt: nowIso,
          };
          saveAuthStore(store);
        }
        res.status(resp.status).json(remoteData);
        return;
      } catch {
        res.status(502).json({ error: 'تعذر الوصول إلى خادم التراخيص المركزي' });
        return;
      }
    }

    const store = loadAuthStore();
    const prev = store.signedLicenses[deviceId];
    const lastVerifiedMs = prev ? Date.parse(prev.lastVerifiedAt || '') || 0 : 0;
    const nowMs = Date.now();
    const verified = verifySignedLicense({
      code,
      expectedDeviceId: deviceId,
      publicKeyInput: cfg.licensePublicKey,
      nowMs,
      lastVerifiedAtMs: lastVerifiedMs,
    });

    if (!verified.ok) {
      res.status(verified.httpStatus).json({ error: verified.error || 'كود التفعيل غير صالح' });
      return;
    }

    const nowIso = new Date(Math.max(nowMs, lastVerifiedMs)).toISOString();
    store.signedLicenses[deviceId] = {
      code,
      deviceId,
      activatedAt: new Date(nowMs).toISOString(),
      lastVerifiedAt: nowIso,
    };
    saveAuthStore(store);

    res.json({ ok: true, license: verified.license });
  });

  // ---------- OFFLINE-FIRST STATE BACKUP SYNC ----------
  app.get('/api/store/state', (_req, res) => {
    const state = readJsonSafe<Record<string, unknown> | null>(STATE_FILE, null);
    res.json({ state });
  });

  app.put('/api/store/state', (req, res) => {
    const payload = req.body?.state;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      res.status(400).json({ error: 'Invalid state payload' });
      return;
    }
    const allowedKeys = [
      'products',
      'customers',
      'sales',
      'shifts',
      'auditLogs',
      'receiptSettings',
      'theme',
      'deviceId',
      'nextInvoiceNumber',
    ];
    const sanitized: Record<string, unknown> = {};
    for (const key of allowedKeys) {
      if (key in payload) {
        sanitized[key] = (payload as Record<string, unknown>)[key];
      }
    }
    sanitized.syncedAt = new Date().toISOString();
    writeJsonAtomic(STATE_FILE, sanitized);
    res.json({ ok: true, syncedAt: sanitized.syncedAt });
  });

  // Reject unknown /api routes cleanly
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Mamlakat Al-Ghadha POS v2.4 running on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
