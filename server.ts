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

interface PasswordRecord {
  salt: string;
  hash: string;
}

interface StoredUser {
  id: string;
  displayName: string;
  username: string;
  email: string;
  password: PasswordRecord;
  role: 'owner' | 'cashier';
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  tokenVersion?: number;
}

interface SafeUser {
  id: string;
  displayName: string;
  username: string;
  email: string;
  role: 'owner' | 'cashier';
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

const {
  hashPassword,
  verifyPassword,
  timingSafeStringEqual,
  sanitizeUser,
  findUserByIdentifier,
  validateProfileFields,
  validatePasswordPair,
  countActiveOwners,
  createLoginThrottle,
} = require('./desktop/auth-core.cjs') as {
  hashPassword: (pw: string) => PasswordRecord;
  verifyPassword: (pw: string, rec: PasswordRecord | null) => boolean;
  timingSafeStringEqual: (a: string, b: string) => boolean;
  sanitizeUser: (u: StoredUser) => SafeUser;
  findUserByIdentifier: (users: StoredUser[], id: string) => StoredUser | null;
  validateProfileFields: (
    fields: { displayName?: unknown; email?: unknown; username?: unknown },
    existing: StoredUser[],
    excludeId?: string | null
  ) => { ok: true; displayName: string; email: string; username: string } | { ok: false; error: string };
  validatePasswordPair: (
    pw: unknown,
    confirm: unknown,
    minLen?: number
  ) => { ok: true; password: string } | { ok: false; error: string };
  countActiveOwners: (users: StoredUser[]) => number;
  createLoginThrottle: (opts?: { maxAttempts?: number; windowMs?: number; blockMs?: number }) => {
    check: (key: string, now?: number) => { allowed: boolean; waitSec?: number };
    recordFailure: (key: string, now?: number) => void;
    clear: (key: string) => void;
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
const loginThrottle = createLoginThrottle();

interface StoredSignedLicense {
  code: string;
  deviceId: string;
  activatedAt: string;
  lastVerifiedAt: string;
}

interface AuthStore {
  ownerPassword: PasswordRecord | null;
  ownerTokenVersion?: number;
  users: StoredUser[];
  signedLicenses: Record<string, StoredSignedLicense>;
  updatedAt: string;
}

// In-process async mutex to prevent concurrent registration/auth read-modify-write races
let authLockChain: Promise<unknown> = Promise.resolve();
function withAuthLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const next = authLockChain.then(fn, fn);
  authLockChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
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
  const nonce = crypto.randomBytes(4).toString('hex');
  const tmpPath = ensureSafePath(`${safePath}.${process.pid}.${Date.now()}.${nonce}.tmp`);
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
    users: [],
    signedLicenses: {},
    updatedAt: new Date().toISOString(),
  };
}

function loadAuthStore(): AuthStore {
  const parsed = readJsonSafe<Partial<AuthStore>>(AUTH_FILE, defaultAuthStore());
  return {
    ownerPassword: parsed.ownerPassword ?? null,
    ownerTokenVersion: typeof parsed.ownerTokenVersion === 'number' ? parsed.ownerTokenVersion : 1,
    users: Array.isArray(parsed.users) ? parsed.users : [],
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

interface SessionPayload {
  role: 'owner' | 'cashier';
  userId: string;
  sub: string;
  exp: number;
  tv?: number;
}

interface AuthedRequest extends Request {
  auth?: {
    payload: SessionPayload;
    user: SafeUser;
    isLegacyOwner: boolean;
  };
}

function signToken(
  role: 'owner' | 'cashier',
  userId: string,
  sub: string,
  ttlSeconds = 60 * 60 * 12,
  tokenVersion = 1
): string {
  const payload: SessionPayload = {
    role,
    userId,
    sub,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    tv: tokenVersion,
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
    if (payload.role !== 'owner' && payload.role !== 'cashier') return null;
    if (!payload.userId || typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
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

function resolveSessionUser(token: string): { payload: SessionPayload; user: SafeUser; isLegacyOwner: boolean } | null {
  const payload = verifyToken(token);
  if (!payload) return null;
  const store = loadAuthStore();

  if (payload.userId === 'legacy-owner') {
    if (!store.ownerPassword) return null;
    const currentTv = store.ownerTokenVersion ?? 1;
    if (payload.tv !== undefined && payload.tv !== currentTv) return null;
    return {
      payload,
      isLegacyOwner: true,
      user: {
        id: 'legacy-owner',
        displayName: 'مالك المحل',
        username: 'owner',
        email: '',
        role: 'owner',
        active: true,
        createdAt: store.updatedAt,
        lastLoginAt: null,
      },
    };
  }

  const found = store.users.find((u) => u.id === payload.userId);
  if (!found || found.active === false) return null;
  const currentTv = found.tokenVersion ?? 1;
  if (payload.tv !== undefined && payload.tv !== currentTv) return null;
  return {
    payload: { ...payload, role: found.role },
    user: sanitizeUser(found),
    isLegacyOwner: false,
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  const resolved = token ? resolveSessionUser(token) : null;
  if (!resolved) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً' });
    return;
  }
  req.auth = resolved;
  next();
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  const resolved = token ? resolveSessionUser(token) : null;
  if (!resolved || resolved.user.role !== 'owner') {
    res.status(403).json({ error: 'هذا الإجراء متاح لمالك المحل فقط' });
    return;
  }
  req.auth = resolved;
  next();
}

async function createApp(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: '2.4' });
  });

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
    const hasOwners = countActiveOwners(store.users) > 0 || Boolean(store.ownerPassword);
    res.json({
      hasUsers: store.users.length > 0,
      ownerConfigured: hasOwners,
      legacyOwnerOnly: store.users.length === 0 && Boolean(store.ownerPassword),
      vendorLocked: true,
    });
  });

  // ---------- MULTI-USER REGISTER / LOGIN / PROFILE ----------
  app.post('/api/auth/register', async (req, res) => {
    await withAuthLock(() => {
      const store = loadAuthStore();
      const profile = validateProfileFields(
        {
          displayName: req.body?.displayName,
          email: req.body?.email,
          username: req.body?.username,
        },
        store.users
      );
      if (!profile.ok) {
        res.status(400).json({ error: profile.error });
        return;
      }

      const pw = validatePasswordPair(req.body?.password, req.body?.confirmPassword, 4);
      if (!pw.ok) {
        res.status(400).json({ error: pw.error });
        return;
      }

      const hasExistingOwner = countActiveOwners(store.users) > 0 || Boolean(store.ownerPassword);
      const assignedRole: 'owner' | 'cashier' = hasExistingOwner ? 'cashier' : 'owner';
      const nowIso = new Date().toISOString();

      const newUser: StoredUser = {
        id: `usr_${crypto.randomBytes(6).toString('hex')}`,
        displayName: profile.displayName,
        username: profile.username,
        email: profile.email,
        password: hashPassword(pw.password),
        role: assignedRole,
        active: true,
        createdAt: nowIso,
        lastLoginAt: nowIso,
        tokenVersion: 1,
      };

      store.users.push(newUser);
      saveAuthStore(store);

      const safe = sanitizeUser(newUser);
      const token = signToken(safe.role, safe.id, safe.username || safe.email, 60 * 60 * 12, newUser.tokenVersion);
      res.status(201).json({ token, user: safe });
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const rawId = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!rawId || !password) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني أو اسم المستخدم وكلمة المرور' });
      return;
    }

    const throttleCheck = loginThrottle.check(rawId);
    if (!throttleCheck.allowed) {
      res.status(429).json({
        error: `تم إيقاف المحاولات مؤقتاً لكثرة الأخطاء. أعد المحاولة بعد ${throttleCheck.waitSec} ثانية`,
      });
      return;
    }

    const store = loadAuthStore();
    const user = findUserByIdentifier(store.users, rawId);

    if (user) {
      if (user.active === false) {
        res.status(403).json({ error: 'هذا الحساب معطّل. راجع مالك المحل لتفعيله.' });
        return;
      }
      if (!verifyPassword(password, user.password)) {
        loginThrottle.recordFailure(rawId);
        res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
        return;
      }
      loginThrottle.clear(rawId);
      user.lastLoginAt = new Date().toISOString();
      saveAuthStore(store);
      const safe = sanitizeUser(user);
      res.json({
        token: signToken(safe.role, safe.id, safe.username || safe.email, 60 * 60 * 12, user.tokenVersion ?? 1),
        user: safe,
      });
      return;
    }

    // Legacy single-password owner login support when no named users exist yet (or identifier is "owner")
    const lowered = rawId.toLowerCase();
    if (
      store.ownerPassword &&
      (store.users.length === 0 || lowered === 'owner' || lowered === 'مالك') &&
      verifyPassword(password, store.ownerPassword)
    ) {
      loginThrottle.clear(rawId);
      const legacyUser: SafeUser = {
        id: 'legacy-owner',
        displayName: 'مالك المحل',
        username: 'owner',
        email: '',
        role: 'owner',
        active: true,
        createdAt: store.updatedAt,
        lastLoginAt: new Date().toISOString(),
      };
      res.json({
        token: signToken('owner', 'legacy-owner', 'owner', 60 * 60 * 12, store.ownerTokenVersion ?? 1),
        user: legacyUser,
      });
      return;
    }

    loginThrottle.recordFailure(rawId);
    res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.auth!.user });
  });

  app.put('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const store = loadAuthStore();

    // Upgrading legacy owner into a real named/email user account
    if (auth.isLegacyOwner) {
      const profile = validateProfileFields(
        {
          displayName: req.body?.displayName,
          email: req.body?.email,
          username: req.body?.username,
        },
        store.users
      );
      if (!profile.ok) {
        res.status(400).json({ error: profile.error });
        return;
      }
      if (!store.ownerPassword) {
        res.status(400).json({ error: 'تعذر ترقية الحساب القديم' });
        return;
      }
      const nowIso = new Date().toISOString();
      const upgraded: StoredUser = {
        id: `usr_${crypto.randomBytes(6).toString('hex')}`,
        displayName: profile.displayName,
        username: profile.username,
        email: profile.email,
        password: store.ownerPassword,
        role: 'owner',
        active: true,
        createdAt: nowIso,
        lastLoginAt: nowIso,
        tokenVersion: 1,
      };
      store.users.push(upgraded);
      store.ownerPassword = null;
      saveAuthStore(store);
      const safe = sanitizeUser(upgraded);
      res.json({
        token: signToken('owner', safe.id, safe.username || safe.email, 60 * 60 * 12, upgraded.tokenVersion),
        user: safe,
      });
      return;
    }

    const user = store.users.find((u) => u.id === auth.user.id);
    if (!user) {
      res.status(404).json({ error: 'الحساب غير موجود' });
      return;
    }

    const profile = validateProfileFields(
      {
        displayName: req.body?.displayName ?? user.displayName,
        email: req.body?.email ?? user.email,
        username: req.body?.username ?? user.username,
      },
      store.users,
      user.id
    );
    if (!profile.ok) {
      res.status(400).json({ error: profile.error });
      return;
    }

    user.displayName = profile.displayName;
    user.email = profile.email;
    user.username = profile.username;
    saveAuthStore(store);
    res.json({ user: sanitizeUser(user) });
  });

  app.post('/api/auth/me/password', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const pw = validatePasswordPair(req.body?.newPassword, req.body?.confirmPassword, 4);
    if (!pw.ok) {
      res.status(400).json({ error: pw.error });
      return;
    }

    const store = loadAuthStore();
    if (auth.isLegacyOwner) {
      if (!store.ownerPassword || !verifyPassword(currentPassword, store.ownerPassword)) {
        res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
        return;
      }
      store.ownerPassword = hashPassword(pw.password);
      store.ownerTokenVersion = (store.ownerTokenVersion ?? 1) + 1;
      saveAuthStore(store);
      const token = signToken('owner', 'legacy-owner', 'owner', 60 * 60 * 12, store.ownerTokenVersion);
      res.json({ ok: true, token });
      return;
    }

    const user = store.users.find((u) => u.id === auth.user.id);
    if (!user || !verifyPassword(currentPassword, user.password)) {
      res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
      return;
    }
    user.password = hashPassword(pw.password);
    user.tokenVersion = (user.tokenVersion ?? 1) + 1;
    saveAuthStore(store);
    const token = signToken(user.role, user.id, user.username || user.email, 60 * 60 * 12, user.tokenVersion);
    res.json({ ok: true, token });
  });

  // ---------- STAFF USER MANAGEMENT (STORE OWNER ONLY) ----------
  app.get('/api/users', requireOwner, (_req, res) => {
    const store = loadAuthStore();
    res.json({ users: store.users.map(sanitizeUser) });
  });

  app.post('/api/users', requireOwner, (req, res) => {
    const store = loadAuthStore();
    const profile = validateProfileFields(
      {
        displayName: req.body?.displayName,
        email: req.body?.email,
        username: req.body?.username,
      },
      store.users
    );
    if (!profile.ok) {
      res.status(400).json({ error: profile.error });
      return;
    }
    const pw = validatePasswordPair(req.body?.password, req.body?.confirmPassword ?? req.body?.password, 4);
    if (!pw.ok) {
      res.status(400).json({ error: pw.error });
      return;
    }
    const role: 'owner' | 'cashier' = req.body?.role === 'owner' ? 'owner' : 'cashier';
    const user: StoredUser = {
      id: `usr_${crypto.randomBytes(6).toString('hex')}`,
      displayName: profile.displayName,
      username: profile.username,
      email: profile.email,
      password: hashPassword(pw.password),
      role,
      active: true,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      tokenVersion: 1,
    };
    store.users.push(user);
    saveAuthStore(store);
    res.status(201).json({ user: sanitizeUser(user) });
  });

  app.put('/api/users/:id', requireOwner, (req, res) => {
    const id = String(req.params.id || '').trim();
    const store = loadAuthStore();
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'الحساب غير موجود' });
      return;
    }

    const profile = validateProfileFields(
      {
        displayName: req.body?.displayName ?? user.displayName,
        email: req.body?.email ?? user.email,
        username: req.body?.username ?? user.username,
      },
      store.users,
      user.id
    );
    if (!profile.ok) {
      res.status(400).json({ error: profile.error });
      return;
    }

    const nextRole: 'owner' | 'cashier' =
      req.body?.role === 'owner' ? 'owner' : req.body?.role === 'cashier' ? 'cashier' : user.role;
    const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : user.active;

    if (
      user.role === 'owner' &&
      user.active !== false &&
      (nextRole !== 'owner' || !nextActive) &&
      countActiveOwners(store.users) <= 1 &&
      !store.ownerPassword
    ) {
      res.status(400).json({ error: 'لا يمكن تعطيل أو خفض صلاحية آخر مالك محل فعّال' });
      return;
    }

    let bumpTokenVersion = false;
    if (typeof req.body?.newPassword === 'string' && req.body.newPassword.length > 0) {
      const pw = validatePasswordPair(req.body.newPassword, req.body.newPassword, 4);
      if (!pw.ok) {
        res.status(400).json({ error: pw.error });
        return;
      }
      user.password = hashPassword(pw.password);
      bumpTokenVersion = true;
    }
    if (nextActive === false || nextRole !== user.role) {
      bumpTokenVersion = true;
    }
    if (bumpTokenVersion) {
      user.tokenVersion = (user.tokenVersion ?? 1) + 1;
    }

    user.displayName = profile.displayName;
    user.email = profile.email;
    user.username = profile.username;
    user.role = nextRole;
    user.active = nextActive;
    saveAuthStore(store);
    res.json({ user: sanitizeUser(user) });
  });

  app.delete('/api/users/:id', requireOwner, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const store = loadAuthStore();
    const idx = store.users.findIndex((u) => u.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'الحساب غير موجود' });
      return;
    }
    const target = store.users[idx];
    if (
      target.role === 'owner' &&
      target.active !== false &&
      countActiveOwners(store.users) <= 1 &&
      !store.ownerPassword
    ) {
      res.status(400).json({ error: 'لا يمكن حذف آخر مالك محل فعّال' });
      return;
    }
    store.users.splice(idx, 1);
    saveAuthStore(store);
    res.json({ ok: true });
  });

  // ---------- LEGACY OWNER PASSWORD COMPATIBILITY ROUTES ----------
  app.post('/api/auth/owner/login', (req, res) => {
    const throttleKey = '__legacy_owner__';
    const throttleCheck = loginThrottle.check(throttleKey);
    if (!throttleCheck.allowed) {
      res.status(429).json({
        error: `تم إيقاف المحاولات مؤقتاً لكثرة الأخطاء. أعد المحاولة بعد ${throttleCheck.waitSec} ثانية`,
      });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const store = loadAuthStore();
    if (store.ownerPassword && verifyPassword(password, store.ownerPassword)) {
      loginThrottle.clear(throttleKey);
      res.json({
        token: signToken('owner', 'legacy-owner', 'owner', 60 * 60 * 12, store.ownerTokenVersion ?? 1),
        user: {
          id: 'legacy-owner',
          displayName: 'مالك المحل',
          username: 'owner',
          email: '',
          role: 'owner',
          active: true,
          createdAt: store.updatedAt,
          lastLoginAt: new Date().toISOString(),
        },
      });
      return;
    }
    const ownerUser = store.users.find((u) => u.role === 'owner' && u.active !== false && verifyPassword(password, u.password));
    if (ownerUser) {
      loginThrottle.clear(throttleKey);
      const safe = sanitizeUser(ownerUser);
      res.json({
        token: signToken('owner', safe.id, safe.username || safe.email, 60 * 60 * 12, ownerUser.tokenVersion ?? 1),
        user: safe,
      });
      return;
    }
    loginThrottle.recordFailure(throttleKey);
    res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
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
    const arrayKeys = ['products', 'customers', 'sales', 'shifts', 'auditLogs'];
    for (const k of arrayKeys) {
      if (k in payload) {
        const val = (payload as Record<string, unknown>)[k];
        if (!Array.isArray(val)) {
          res.status(400).json({ error: `Invalid ${k} array` });
          return;
        }
        for (const item of val) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            res.status(400).json({ error: `Invalid element in ${k}` });
            return;
          }
        }
      }
    }
    try {
      const existing = readJsonSafe<Record<string, unknown>>(STATE_FILE, {});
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
        'pendingDeletes',
        'updatedAt',
      ];
      const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
      const sanitized: Record<string, unknown> = Object.create(null);
      for (const [ek, ev] of Object.entries(existing)) {
        if (!forbiddenKeys.has(ek)) sanitized[ek] = ev;
      }
      for (const key of allowedKeys) {
        if (Object.prototype.hasOwnProperty.call(payload, key) && !forbiddenKeys.has(key)) {
          sanitized[key] = (payload as Record<string, unknown>)[key];
        }
      }
      sanitized.syncedAt = new Date().toISOString();
      writeJsonAtomic(STATE_FILE, sanitized);
      res.json({ ok: true, syncedAt: sanitized.syncedAt });
    } catch (err) {
      console.error('Failed to persist store state:', err instanceof Error ? err.message : 'unknown error');
      res.status(500).json({ error: 'تعذر حفظ بيانات المتجر على الخادم' });
    }
  });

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

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Mamlakat Al-Ghadha POS v2.4 running on http://localhost:${PORT}`);
  });

  const gracefulClose = (signal: string) => {
    console.log(`Received ${signal}, shutting down server cleanly...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => gracefulClose('SIGINT'));
  process.on('SIGTERM', () => gracefulClose('SIGTERM'));
}

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err instanceof Error ? err.message : String(err));
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason instanceof Error ? reason.message : String(reason));
});

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
