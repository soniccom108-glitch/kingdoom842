import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(__dirname, 'data');
const AUTH_FILE = path.resolve(DATA_DIR, 'mamlakat-auth.json');
const STATE_FILE = path.resolve(DATA_DIR, 'mamlakat-state.json');

// Session signing secret kept strictly in server memory (never written to disk)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

type PlanId = 'weekly' | 'monthly' | 'yearly' | 'lifetime';

interface PasswordRecord {
  salt: string;
  hash: string;
}

interface LicenseRecord {
  id: string;
  code: string;
  deviceId: string;
  plan: PlanId;
  customerName: string;
  status: 'active' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string | null; // null for lifetime
  activatedAt: string | null;
  revokedAt: string | null;
}

interface AuthStore {
  ownerPassword: PasswordRecord | null;
  vendorAccount: {
    username: string;
    password: PasswordRecord;
  } | null;
  licenses: LicenseRecord[];
  activeDeviceLicenses: Record<string, string>; // deviceId -> license id
  config?: {
    supportWhatsapp: string;
    licenseServerUrl: string;
  };
  updatedAt: string;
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

const PLAN_DAYS: Record<PlanId, number | null> = {
  weekly: 7,
  monthly: 30,
  yearly: 365,
  lifetime: null,
};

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
    vendorAccount: null,
    licenses: [],
    activeDeviceLicenses: {},
    updatedAt: new Date().toISOString(),
  };
}

function loadAuthStore(): AuthStore {
  const parsed = readJsonSafe<Partial<AuthStore>>(AUTH_FILE, defaultAuthStore());
  return {
    ownerPassword: parsed.ownerPassword ?? null,
    vendorAccount: parsed.vendorAccount ?? null,
    licenses: Array.isArray(parsed.licenses) ? parsed.licenses : [],
    activeDeviceLicenses:
      parsed.activeDeviceLicenses && typeof parsed.activeDeviceLicenses === 'object'
        ? parsed.activeDeviceLicenses
        : {},
    config:
      parsed.config && typeof parsed.config === 'object'
        ? {
            supportWhatsapp: String(parsed.config.supportWhatsapp || ''),
            licenseServerUrl: String(parsed.config.licenseServerUrl || ''),
          }
        : { supportWhatsapp: '', licenseServerUrl: '' },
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

function hasEnvVendorCreds(): boolean {
  return Boolean(process.env.VENDOR_USERNAME?.trim() && process.env.VENDOR_PASSWORD);
}

interface SessionPayload {
  role: 'owner' | 'vendor';
  sub: string;
  exp: number;
}

function signToken(role: 'owner' | 'vendor', sub: string, ttlSeconds = 60 * 60 * 12): string {
  const payload: SessionPayload = {
    role,
    sub,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string, expectedRole: 'owner' | 'vendor'): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
    if (!timingSafeStringEqual(sig, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (payload.role !== expectedRole) return null;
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

function requireRole(role: 'owner' | 'vendor') {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const payload = verifyToken(token, role);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    next();
  };
}

function normalizeDeviceId(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40);
}

function isPlanId(value: unknown): value is PlanId {
  return value === 'weekly' || value === 'monthly' || value === 'yearly' || value === 'lifetime';
}

function computeLicenseStatus(record: LicenseRecord): 'active' | 'revoked' | 'expired' {
  if (record.status === 'revoked') return 'revoked';
  if (record.expiresAt && new Date(record.expiresAt).getTime() < Date.now()) {
    return 'expired';
  }
  return 'active';
}

function generateLicenseCode(deviceId: string, plan: PlanId): string {
  const prefixMap: Record<PlanId, string> = {
    weekly: 'W',
    monthly: 'M',
    yearly: 'Y',
    lifetime: 'L',
  };
  const nonce = crypto.randomBytes(3).toString('hex').toUpperCase();
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${deviceId}:${plan}:${nonce}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  return `MG-${prefixMap[plan]}-${nonce.slice(0, 4)}-${sig.slice(0, 4)}-${sig.slice(4, 8)}`;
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
    const store = loadAuthStore();
    const envWa = (process.env.SUPPORT_WHATSAPP || '').replace(/[^\d]/g, '');
    const wa = envWa || (store.config?.supportWhatsapp || '').replace(/[^\d]/g, '');
    const licenseUrl = (process.env.LICENSE_SERVER_URL || store.config?.licenseServerUrl || '').trim();
    res.json({
      supportWhatsapp: wa,
      licenseServerConfigured: isSafeHttpUrl(licenseUrl),
      storageEngine: 'json-server',
    });
  });

  // Vendor configuration management
  app.get('/api/vendor/config', requireRole('vendor'), (_req, res) => {
    const store = loadAuthStore();
    res.json({
      supportWhatsapp: (process.env.SUPPORT_WHATSAPP || store.config?.supportWhatsapp || '').replace(/[^\d]/g, ''),
      licenseServerUrl: (process.env.LICENSE_SERVER_URL || store.config?.licenseServerUrl || '').trim(),
    });
  });

  app.put('/api/vendor/config', requireRole('vendor'), (req, res) => {
    const supportWhatsapp =
      typeof req.body?.supportWhatsapp === 'string'
        ? req.body.supportWhatsapp.replace(/[^\d]/g, '').slice(0, 20)
        : '';
    const rawUrl = typeof req.body?.licenseServerUrl === 'string' ? req.body.licenseServerUrl.trim() : '';
    if (rawUrl && !isSafeHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'رابط خادم التراخيص يجب أن يبدأ بـ https:// أو http://' });
      return;
    }
    const store = loadAuthStore();
    store.config = { supportWhatsapp, licenseServerUrl: rawUrl };
    saveAuthStore(store);
    res.json({ ok: true, supportWhatsapp, licenseServerUrl: rawUrl });
  });

  // ---------- AUTH STATUS ----------
  app.get('/api/auth/status', (_req, res) => {
    const store = loadAuthStore();
    res.json({
      ownerConfigured: Boolean(store.ownerPassword),
      vendorConfigured: hasEnvVendorCreds() || Boolean(store.vendorAccount),
      vendorUsesEnv: hasEnvVendorCreds(),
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
    const token = signToken('owner', 'store-owner');
    res.json({ token, ownerConfigured: true });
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
    const token = signToken('owner', 'store-owner');
    res.json({ token });
  });

  app.post('/api/auth/owner/change', requireRole('owner'), (req, res) => {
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

  // ---------- VENDOR AUTH (HIDDEN 8-TAP PANEL) ----------
  app.post('/api/auth/vendor/setup', (req, res) => {
    if (hasEnvVendorCreds()) {
      res.status(409).json({ error: 'حساب مالك التطبيق مُعد مسبقاً عبر متغيرات البيئة' });
      return;
    }
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirm = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';
    if (username.length < 3) {
      res.status(400).json({ error: 'اسم المستخدم يجب أن يكون 3 أحرف على الأقل' });
      return;
    }
    if (password.length < 4) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف أو أرقام على الأقل' });
      return;
    }
    if (password !== confirm) {
      res.status(400).json({ error: 'كلمتا المرور غير متطابقتين' });
      return;
    }
    const store = loadAuthStore();
    if (store.vendorAccount) {
      res.status(409).json({ error: 'تم إعداد حساب مالك التطبيق مسبقاً' });
      return;
    }
    store.vendorAccount = {
      username,
      password: hashPassword(password),
    };
    saveAuthStore(store);
    const token = signToken('vendor', username);
    res.json({ token, username });
  });

  app.post('/api/auth/vendor/login', (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (hasEnvVendorCreds()) {
      const envUser = process.env.VENDOR_USERNAME!.trim();
      const envPass = process.env.VENDOR_PASSWORD!;
      if (timingSafeStringEqual(username, envUser) && timingSafeStringEqual(password, envPass)) {
        res.json({ token: signToken('vendor', envUser), username: envUser });
        return;
      }
      res.status(401).json({ error: 'بيانات دخول مالك التطبيق غير صحيحة' });
      return;
    }

    const store = loadAuthStore();
    if (!store.vendorAccount) {
      res.status(400).json({ error: 'يرجى إعداد حساب مالك التطبيق أولاً' });
      return;
    }
    if (
      !timingSafeStringEqual(username, store.vendorAccount.username) ||
      !verifyPassword(password, store.vendorAccount.password)
    ) {
      res.status(401).json({ error: 'بيانات دخول مالك التطبيق غير صحيحة' });
      return;
    }
    res.json({
      token: signToken('vendor', store.vendorAccount.username),
      username: store.vendorAccount.username,
    });
  });

  // ---------- LICENSE STATUS & ACTIVATION ----------
  app.get('/api/license/status', (req, res) => {
    const deviceId = normalizeDeviceId(req.query.deviceId);
    if (!deviceId) {
      res.json({ status: 'trial', plan: null, expiresAt: null, code: null });
      return;
    }
    const store = loadAuthStore();
    const licenseId = store.activeDeviceLicenses[deviceId];
    if (!licenseId) {
      res.json({ status: 'trial', plan: null, expiresAt: null, code: null });
      return;
    }
    const record = store.licenses.find((l) => l.id === licenseId);
    if (!record) {
      res.json({ status: 'trial', plan: null, expiresAt: null, code: null });
      return;
    }
    const currentStatus = computeLicenseStatus(record);
    res.json({
      status: currentStatus,
      plan: record.plan,
      expiresAt: record.expiresAt,
      code: record.code,
      customerName: record.customerName,
    });
  });

  app.post('/api/license/activate', (req, res) => {
    const deviceId = normalizeDeviceId(req.body?.deviceId);
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    if (!deviceId || !code) {
      res.status(400).json({ error: 'يرجى إدخال كود التفعيل مع توفر معرّف الجهاز' });
      return;
    }
    const store = loadAuthStore();
    const record = store.licenses.find((l) => l.code.toUpperCase() === code);
    if (!record) {
      res.status(404).json({ error: 'كود التفعيل غير صالح أو غير مسجّل' });
      return;
    }
    if (record.deviceId !== deviceId) {
      res.status(403).json({ error: 'هذا الكود مرتبط بمعرّف جهاز آخر' });
      return;
    }
    const currentStatus = computeLicenseStatus(record);
    if (currentStatus === 'revoked') {
      res.status(403).json({ error: 'تم إلغاء هذا الترخيص من قِبل مالك التطبيق' });
      return;
    }
    if (currentStatus === 'expired') {
      res.status(403).json({ error: 'انتهت صلاحية هذا الترخيص، يرجى التجديد' });
      return;
    }
    record.activatedAt = new Date().toISOString();
    store.activeDeviceLicenses[deviceId] = record.id;
    saveAuthStore(store);

    res.json({
      ok: true,
      license: {
        status: 'active',
        plan: record.plan,
        expiresAt: record.expiresAt,
        code: record.code,
        customerName: record.customerName,
      },
    });
  });

  // ---------- VENDOR LICENSE MANAGEMENT ----------
  app.get('/api/vendor/licenses', requireRole('vendor'), (_req, res) => {
    const store = loadAuthStore();
    const list = store.licenses
      .map((item) => ({
        ...item,
        status: computeLicenseStatus(item),
      }))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ licenses: list });
  });

  app.post('/api/vendor/licenses', requireRole('vendor'), (req, res) => {
    const deviceId = normalizeDeviceId(req.body?.deviceId);
    const plan = req.body?.plan;
    const customerName =
      typeof req.body?.customerName === 'string' && req.body.customerName.trim()
        ? req.body.customerName.trim().slice(0, 80)
        : 'عميل مملكة الغذاء';

    if (!deviceId || deviceId.length < 4) {
      res.status(400).json({ error: 'يرجى إدخال معرّف جهاز صحيح' });
      return;
    }
    if (!isPlanId(plan)) {
      res.status(400).json({ error: 'نوع الباقة غير صحيح' });
      return;
    }

    const days = PLAN_DAYS[plan];
    const expiresAt =
      days === null ? null : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

    const record: LicenseRecord = {
      id: `lic_${crypto.randomBytes(6).toString('hex')}`,
      code: generateLicenseCode(deviceId, plan),
      deviceId,
      plan,
      customerName,
      status: 'active',
      createdAt: new Date().toISOString(),
      expiresAt,
      activatedAt: null,
      revokedAt: null,
    };

    const store = loadAuthStore();
    store.licenses.unshift(record);
    saveAuthStore(store);

    res.status(201).json({ license: record });
  });

  app.post('/api/vendor/licenses/:id/extend', requireRole('vendor'), (req, res) => {
    const id = String(req.params.id || '').trim();
    const store = loadAuthStore();
    const record = store.licenses.find((l) => l.id === id);
    if (!record) {
      res.status(404).json({ error: 'الترخيص غير موجود' });
      return;
    }
    if (record.plan === 'lifetime') {
      res.status(400).json({ error: 'الباقة مدى الحياة لا تحتاج إلى تمديد' });
      return;
    }
    const baseMs =
      record.expiresAt && new Date(record.expiresAt).getTime() > Date.now()
        ? new Date(record.expiresAt).getTime()
        : Date.now();
    record.expiresAt = new Date(baseMs + 30 * 24 * 60 * 60 * 1000).toISOString();
    if (record.status !== 'revoked') {
      record.status = 'active';
    }
    saveAuthStore(store);
    res.json({ license: { ...record, status: computeLicenseStatus(record) } });
  });

  app.post('/api/vendor/licenses/:id/revoke', requireRole('vendor'), (req, res) => {
    const id = String(req.params.id || '').trim();
    const store = loadAuthStore();
    const record = store.licenses.find((l) => l.id === id);
    if (!record) {
      res.status(404).json({ error: 'الترخيص غير موجود' });
      return;
    }
    record.status = 'revoked';
    record.revokedAt = new Date().toISOString();
    saveAuthStore(store);
    res.json({ license: record });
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
    // Strip any unexpected auth/secret keys before storing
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
