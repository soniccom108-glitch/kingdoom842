const { app, BrowserWindow, ipcMain, nativeImage, shell } = require('electron');
const { execFileSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { PosSqliteDatabase } = require('./database.cjs');
const {
  buildReceiptBuffer,
  buildDrawerKickBuffer,
  sendTcpPrint,
} = require('./escpos.cjs');
const {
  normalizeDeviceId,
  parsePublicKey,
  verifySignedLicense,
} = require('./license-crypto.cjs');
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
} = require('./auth-core.cjs');

// Set explicit AppUserModelId so Windows Taskbar displays our app icon instead of generic Electron
if (process.platform === 'win32') {
  app.setAppUserModelId('com.mamlakatalghadha.pos');
}

// Persistent AppData directory: %APPDATA%\MamlakatAlGhadhaPOS
const APPDATA_DIR = path.join(app.getPath('appData'), 'MamlakatAlGhadhaPOS');
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const APP_CONFIG_FILE = path.join(__dirname, 'app-config.json');
const PUBLIC_KEY_FILE = path.join(__dirname, 'license-public.pem');

// In-memory session signing secret (per app launch)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const loginThrottle = createLoginThrottle();
let authLockChain = Promise.resolve();
function withAuthLock(fn) {
  const next = authLockChain.then(fn, fn);
  authLockChain = next.then(() => undefined, () => undefined);
  return next;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

let db = null;
let cachedDeviceId = null;
let embeddedServer = null;
let trustedAppOrigin = null;
let shutdownCompleted = false;

function assertTrustedIpcSender(event) {
  if (!trustedAppOrigin) return;
  const senderUrl = (event && event.senderFrame && event.senderFrame.url) || '';
  if (!senderUrl) {
    throw new Error('طلب غير مصرح به');
  }
  try {
    if (new URL(senderUrl).origin !== trustedAppOrigin) {
      throw new Error('مصدر الطلب غير موثوق');
    }
  } catch {
    throw new Error('مصدر الطلب غير موثوق');
  }
}

function safeLogError(label, err) {
  const message = err instanceof Error ? err.message : String(err || 'unknown error');
  console.error(`[MamlakatPOS] ${label}: ${message}`);
}

process.on('uncaughtException', (err) => {
  safeLogError('Uncaught exception', err);
});
process.on('unhandledRejection', (reason) => {
  safeLogError('Unhandled rejection', reason);
});

function getLatestBackupAgeMs() {
  if (!db) return Infinity;
  const backups = db.listBackups();
  if (!backups.length) return Infinity;
  try {
    const stat = fs.statSync(path.join(db.backupDir, backups[0]));
    return Math.max(0, Date.now() - stat.mtimeMs);
  } catch {
    return Infinity;
  }
}

function runSafeAutoBackup(label, minAgeMs) {
  if (!db) return;
  try {
    if (minAgeMs > 0 && getLatestBackupAgeMs() < minAgeMs) return;
    db.createBackup(label, { skipIfEmpty: true });
  } catch (err) {
    safeLogError(`Auto backup (${label}) failed`, err);
  }
}

function performGracefulShutdown() {
  if (shutdownCompleted) return;
  shutdownCompleted = true;
  if (embeddedServer) {
    try {
      embeddedServer.close();
    } catch {
      // ignore close errors
    }
    embeddedServer = null;
  }
  if (db) {
    runSafeAutoBackup('auto-exit', 10 * 60 * 1000);
    db.close();
    db = null;
  }
}

function safeExec(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function getHardwareDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;

  const parts = [];
  if (process.platform === 'win32') {
    const regOut = safeExec('reg.exe', [
      'query',
      'HKLM\\SOFTWARE\\Microsoft\\Cryptography',
      '/v',
      'MachineGuid',
    ]);
    const guidMatch = regOut.match(/MachineGuid\s+REG_SZ\s+([A-Fa-f0-9-]+)/);
    if (guidMatch) parts.push(guidMatch[1]);

    const biosSerial = safeExec('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '(Get-CimInstance Win32_BIOS).SerialNumber',
    ]);
    if (biosSerial) parts.push(biosSerial);
  }

  parts.push(
    os.hostname(),
    os.platform(),
    os.arch(),
    (os.cpus()[0] && os.cpus()[0].model) || '',
    String(os.totalmem())
  );

  const hash = crypto.createHash('sha256').update(parts.join('|')).digest('hex').toUpperCase();
  cachedDeviceId = `MG-${hash.slice(0, 4)}-${hash.slice(4, 8)}`;
  return cachedDeviceId;
}

function isSafeHttpUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const parsed = new URL(urlStr.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function readBuildConfig() {
  let fileCfg = {};
  try {
    if (fs.existsSync(APP_CONFIG_FILE)) {
      fileCfg = JSON.parse(fs.readFileSync(APP_CONFIG_FILE, 'utf8'));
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

  const supportWhatsapp = String(process.env.SUPPORT_WHATSAPP || fileCfg.supportWhatsapp || '')
    .replace(/[^\d]/g, '')
    .slice(0, 20);
  const rawServerUrl = String(process.env.LICENSE_SERVER_URL || fileCfg.licenseServerUrl || '').trim();
  const licenseServerUrl = isSafeHttpUrl(rawServerUrl) ? rawServerUrl.replace(/\/+$/, '') : '';
  const licensePublicKey = String(
    process.env.LICENSE_PUBLIC_KEY || filePubKey || fileCfg.licensePublicKey || ''
  ).trim();

  return { supportWhatsapp, licenseServerUrl, licensePublicKey };
}

function signToken(role, userId, sub, ttlSeconds = 60 * 60 * 12, tokenVersion = 1) {
  const payload = { role, userId, sub, exp: Math.floor(Date.now() / 1000) + ttlSeconds, tv: tokenVersion };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
    if (!timingSafeStringEqual(sig, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.role !== 'owner' && payload.role !== 'cashier') return null;
    if (!payload.userId || typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function extractBearer(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
}

function resolveSessionUser(req) {
  const token = extractBearer(req);
  const payload = token ? verifyToken(token) : null;
  if (!payload) return null;
  const store = db.loadAuthStore();
  if (payload.userId === 'legacy-owner') {
    if (!store.ownerPassword) return null;
    const currentTv = store.ownerTokenVersion || 1;
    if (payload.tv !== currentTv) return null;
    return {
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
  const found = (store.users || []).find((u) => u.id === payload.userId);
  if (!found || found.active === false) return null;
  const currentTv = found.tokenVersion || 1;
  if (payload.tv !== currentTv) return null;
  return { isLegacyOwner: false, user: sanitizeUser(found) };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBodyJson(req, maxBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function handleApiRequest(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, version: '2.4', desktop: true, storage: 'sqlite' });
  }

  // Explicitly block vendor panel & local license generation in customer desktop builds
  if (pathname.startsWith('/api/auth/vendor') || pathname.startsWith('/api/vendor')) {
    return sendJson(res, 403, {
      error: 'تم إغلاق لوحة مالك التطبيق في نسخة العملاء. يتم التفعيل عبر كود موقّع رقمياً فقط.',
    });
  }

  if (method === 'GET' && pathname === '/api/config/public') {
    const cfg = readBuildConfig();
    return sendJson(res, 200, {
      supportWhatsapp: cfg.supportWhatsapp,
      licenseServerConfigured: Boolean(cfg.licenseServerUrl),
      licensePublicKeyConfigured: Boolean(parsePublicKey(cfg.licensePublicKey)),
      storageEngine: 'sqlite',
    });
  }

  if (method === 'GET' && pathname === '/api/auth/status') {
    const store = db.loadAuthStore();
    const users = Array.isArray(store.users) ? store.users : [];
    const hasOwners = countActiveOwners(users) > 0 || Boolean(store.ownerPassword);
    return sendJson(res, 200, {
      hasUsers: users.length > 0,
      ownerConfigured: hasOwners,
      legacyOwnerOnly: users.length === 0 && Boolean(store.ownerPassword),
      vendorLocked: true,
    });
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const auth = resolveSessionUser(req);
    if (!auth) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً' });
    return sendJson(res, 200, { user: auth.user });
  }

  if (method === 'GET' && pathname === '/api/users') {
    const auth = resolveSessionUser(req);
    if (!auth || auth.user.role !== 'owner') {
      return sendJson(res, 403, { error: 'هذا الإجراء متاح لمالك المحل فقط' });
    }
    const store = db.loadAuthStore();
    return sendJson(res, 200, { users: (store.users || []).map(sanitizeUser) });
  }

  let body = {};
  if (method === 'POST' || method === 'PUT') {
    try {
      body = await readBodyJson(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // Register account (email and/or username + password) — serialized via mutex to prevent dual-owner races
  if (method === 'POST' && pathname === '/api/auth/register') {
    return withAuthLock(() => {
      const store = db.loadAuthStore();
      const users = Array.isArray(store.users) ? store.users : [];
      const profile = validateProfileFields(
        { displayName: body.displayName, email: body.email, username: body.username },
        users
      );
      if (!profile.ok) return sendJson(res, 400, { error: profile.error });
      const pw = validatePasswordPair(body.password, body.confirmPassword, 4);
      if (!pw.ok) return sendJson(res, 400, { error: pw.error });

      const hasExistingOwner = countActiveOwners(users) > 0 || Boolean(store.ownerPassword);
      const nowIso = new Date().toISOString();
      const newUser = {
        id: `usr_${crypto.randomBytes(6).toString('hex')}`,
        displayName: profile.displayName,
        username: profile.username,
        email: profile.email,
        password: hashPassword(pw.password),
        role: hasExistingOwner ? 'cashier' : 'owner',
        active: true,
        createdAt: nowIso,
        lastLoginAt: nowIso,
        tokenVersion: 1,
      };
      users.push(newUser);
      store.users = users;
      db.saveAuthStore(store);
      const safe = sanitizeUser(newUser);
      return sendJson(res, 201, { token: signToken(safe.role, safe.id, safe.username || safe.email, 60 * 60 * 12, 1), user: safe });
    });
  }

  // Login by email or username + password
  if (method === 'POST' && pathname === '/api/auth/login') {
    const rawId = typeof body.identifier === 'string' ? body.identifier.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!rawId || !password) {
      return sendJson(res, 400, { error: 'يرجى إدخال البريد الإلكتروني أو اسم المستخدم وكلمة المرور' });
    }
    const throttleCheck = loginThrottle.check(rawId);
    if (!throttleCheck.allowed) {
      return sendJson(res, 429, {
        error: `تم إيقاف المحاولات مؤقتاً لكثرة الأخطاء. أعد المحاولة بعد ${throttleCheck.waitSec} ثانية`,
      });
    }

    const store = db.loadAuthStore();
    const users = Array.isArray(store.users) ? store.users : [];
    const user = findUserByIdentifier(users, rawId);
    if (user) {
      if (user.active === false) {
        return sendJson(res, 403, { error: 'هذا الحساب معطّل. راجع مالك المحل لتفعيله.' });
      }
      if (!verifyPassword(password, user.password)) {
        loginThrottle.recordFailure(rawId);
        return sendJson(res, 401, { error: 'بيانات الدخول غير صحيحة' });
      }
      loginThrottle.clear(rawId);
      user.lastLoginAt = new Date().toISOString();
      store.users = users;
      db.saveAuthStore(store);
      const safe = sanitizeUser(user);
      return sendJson(res, 200, {
        token: signToken(safe.role, safe.id, safe.username || safe.email, 60 * 60 * 12, user.tokenVersion || 1),
        user: safe,
      });
    }

    const lowered = rawId.toLowerCase();
    if (
      store.ownerPassword &&
      (users.length === 0 || lowered === 'owner' || lowered === 'مالك') &&
      verifyPassword(password, store.ownerPassword)
    ) {
      loginThrottle.clear(rawId);
      return sendJson(res, 200, {
        token: signToken('owner', 'legacy-owner', 'owner', 60 * 60 * 12, store.ownerTokenVersion || 1),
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
    }

    loginThrottle.recordFailure(rawId);
    return sendJson(res, 401, { error: 'بيانات الدخول غير صحيحة' });
  }

  // Update own profile (name/email/username) or upgrade legacy owner
  if (method === 'PUT' && pathname === '/api/auth/me') {
    const auth = resolveSessionUser(req);
    if (!auth) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً' });
    const store = db.loadAuthStore();
    const users = Array.isArray(store.users) ? store.users : [];

    if (auth.isLegacyOwner) {
      const profile = validateProfileFields(
        { displayName: body.displayName, email: body.email, username: body.username },
        users
      );
      if (!profile.ok) return sendJson(res, 400, { error: profile.error });
      if (!store.ownerPassword) return sendJson(res, 400, { error: 'تعذر ترقية الحساب القديم' });
      const nowIso = new Date().toISOString();
      const upgraded = {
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
      users.push(upgraded);
      store.users = users;
      store.ownerPassword = null;
      db.saveAuthStore(store);
      const safe = sanitizeUser(upgraded);
      return sendJson(res, 200, {
        token: signToken('owner', safe.id, safe.username || safe.email, 60 * 60 * 12, upgraded.tokenVersion),
        user: safe,
      });
    }

    const user = users.find((u) => u.id === auth.user.id);
    if (!user) return sendJson(res, 404, { error: 'الحساب غير موجود' });
    const profile = validateProfileFields(
      {
        displayName: body.displayName !== undefined ? body.displayName : user.displayName,
        email: body.email !== undefined ? body.email : user.email,
        username: body.username !== undefined ? body.username : user.username,
      },
      users,
      user.id
    );
    if (!profile.ok) return sendJson(res, 400, { error: profile.error });
    user.displayName = profile.displayName;
    user.email = profile.email;
    user.username = profile.username;
    store.users = users;
    db.saveAuthStore(store);
    return sendJson(res, 200, { user: sanitizeUser(user) });
  }

  // Change own password
  if (method === 'POST' && pathname === '/api/auth/me/password') {
    const auth = resolveSessionUser(req);
    if (!auth) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً' });
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const pw = validatePasswordPair(body.newPassword, body.confirmPassword, 4);
    if (!pw.ok) return sendJson(res, 400, { error: pw.error });
    const store = db.loadAuthStore();
    if (auth.isLegacyOwner) {
      if (!store.ownerPassword || !verifyPassword(currentPassword, store.ownerPassword)) {
        return sendJson(res, 401, { error: 'كلمة المرور الحالية غير صحيحة' });
      }
      store.ownerPassword = hashPassword(pw.password);
      store.ownerTokenVersion = (store.ownerTokenVersion || 1) + 1;
      db.saveAuthStore(store);
      return sendJson(res, 200, {
        ok: true,
        token: signToken('owner', 'legacy-owner', 'owner', 60 * 60 * 12, store.ownerTokenVersion),
      });
    }
    const users = Array.isArray(store.users) ? store.users : [];
    const user = users.find((u) => u.id === auth.user.id);
    if (!user || !verifyPassword(currentPassword, user.password)) {
      return sendJson(res, 401, { error: 'كلمة المرور الحالية غير صحيحة' });
    }
    user.password = hashPassword(pw.password);
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    store.users = users;
    db.saveAuthStore(store);
    const safe = sanitizeUser(user);
    return sendJson(res, 200, {
      ok: true,
      token: signToken(safe.role, safe.id, safe.username || safe.email, 60 * 60 * 12, user.tokenVersion),
    });
  }

  // Staff Management (Owner only)
  if (method === 'POST' && pathname === '/api/users') {
    const auth = resolveSessionUser(req);
    if (!auth || auth.user.role !== 'owner') {
      return sendJson(res, 403, { error: 'هذا الإجراء متاح لمالك المحل فقط' });
    }
    const store = db.loadAuthStore();
    const users = Array.isArray(store.users) ? store.users : [];
    const profile = validateProfileFields(
      { displayName: body.displayName, email: body.email, username: body.username },
      users
    );
    if (!profile.ok) return sendJson(res, 400, { error: profile.error });
    const pw = validatePasswordPair(body.password, body.confirmPassword !== undefined ? body.confirmPassword : body.password, 4);
    if (!pw.ok) return sendJson(res, 400, { error: pw.error });
    const user = {
      id: `usr_${crypto.randomBytes(6).toString('hex')}`,
      displayName: profile.displayName,
      username: profile.username,
      email: profile.email,
      password: hashPassword(pw.password),
      role: body.role === 'owner' ? 'owner' : 'cashier',
      active: true,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      tokenVersion: 1,
    };
    users.push(user);
    store.users = users;
    db.saveAuthStore(store);
    return sendJson(res, 201, { user: sanitizeUser(user) });
  }

  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (userMatch && method === 'PUT') {
    const auth = resolveSessionUser(req);
    if (!auth || auth.user.role !== 'owner') {
      return sendJson(res, 403, { error: 'هذا الإجراء متاح لمالك المحل فقط' });
    }
    const id = decodeURIComponent(userMatch[1]);
    const store = db.loadAuthStore();
    const users = Array.isArray(store.users) ? store.users : [];
    const user = users.find((u) => u.id === id);
    if (!user) return sendJson(res, 404, { error: 'الحساب غير موجود' });

    const profile = validateProfileFields(
      {
        displayName: body.displayName !== undefined ? body.displayName : user.displayName,
        email: body.email !== undefined ? body.email : user.email,
        username: body.username !== undefined ? body.username : user.username,
      },
      users,
      user.id
    );
    if (!profile.ok) return sendJson(res, 400, { error: profile.error });

    const nextRole = body.role === 'owner' ? 'owner' : body.role === 'cashier' ? 'cashier' : user.role;
    const nextActive = typeof body.active === 'boolean' ? body.active : user.active;
    if (
      user.role === 'owner' &&
      user.active !== false &&
      (nextRole !== 'owner' || !nextActive) &&
      countActiveOwners(users) <= 1 &&
      !store.ownerPassword
    ) {
      return sendJson(res, 400, { error: 'لا يمكن تعطيل أو خفض صلاحية آخر مالك محل فعّال' });
    }
    let bumpTokenVersion = false;
    if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
      const pw = validatePasswordPair(body.newPassword, body.newPassword, 4);
      if (!pw.ok) return sendJson(res, 400, { error: pw.error });
      user.password = hashPassword(pw.password);
      bumpTokenVersion = true;
    }
    if (nextActive === false || nextRole !== user.role) {
      bumpTokenVersion = true;
    }
    if (bumpTokenVersion) {
      user.tokenVersion = (user.tokenVersion || 1) + 1;
    }
    user.displayName = profile.displayName;
    user.email = profile.email;
    user.username = profile.username;
    user.role = nextRole;
    user.active = nextActive;
    store.users = users;
    db.saveAuthStore(store);
    return sendJson(res, 200, { user: sanitizeUser(user) });
  }

  if (userMatch && method === 'DELETE') {
    const auth = resolveSessionUser(req);
    if (!auth || auth.user.role !== 'owner') {
      return sendJson(res, 403, { error: 'هذا الإجراء متاح لمالك المحل فقط' });
    }
    const id = decodeURIComponent(userMatch[1]);
    const store = db.loadAuthStore();
    const users = Array.isArray(store.users) ? store.users : [];
    const idx = users.findIndex((u) => u.id === id);
    if (idx === -1) return sendJson(res, 404, { error: 'الحساب غير موجود' });
    const target = users[idx];
    if (
      target.role === 'owner' &&
      target.active !== false &&
      countActiveOwners(users) <= 1 &&
      !store.ownerPassword
    ) {
      return sendJson(res, 400, { error: 'لا يمكن حذف آخر مالك محل فعّال' });
    }
    users.splice(idx, 1);
    store.users = users;
    db.saveAuthStore(store);
    return sendJson(res, 200, { ok: true });
  }

  // Legacy owner password login compatibility (rate-limited)
  if (method === 'POST' && pathname === '/api/auth/owner/login') {
    const throttleKey = '__legacy_owner__';
    const throttleCheck = loginThrottle.check(throttleKey);
    if (!throttleCheck.allowed) {
      return sendJson(res, 429, {
        error: `تم إيقاف المحاولات مؤقتاً لكثرة الأخطاء. أعد المحاولة بعد ${throttleCheck.waitSec} ثانية`,
      });
    }
    const password = typeof body.password === 'string' ? body.password : '';
    const store = db.loadAuthStore();
    if (store.ownerPassword && verifyPassword(password, store.ownerPassword)) {
      loginThrottle.clear(throttleKey);
      return sendJson(res, 200, {
        token: signToken('owner', 'legacy-owner', 'owner', 60 * 60 * 12, store.ownerTokenVersion || 1),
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
    }
    const ownerUser = (store.users || []).find(
      (u) => u.role === 'owner' && u.active !== false && verifyPassword(password, u.password)
    );
    if (ownerUser) {
      loginThrottle.clear(throttleKey);
      const safe = sanitizeUser(ownerUser);
      return sendJson(res, 200, {
        token: signToken('owner', safe.id, safe.username || safe.email, 60 * 60 * 12, ownerUser.tokenVersion || 1),
        user: safe,
      });
    }
    loginThrottle.recordFailure(throttleKey);
    return sendJson(res, 401, { error: 'كلمة المرور غير صحيحة' });
  }

  // Signed offline license status
  if (method === 'GET' && pathname === '/api/license/status') {
    const deviceId = normalizeDeviceId(parsedUrl.searchParams.get('deviceId') || '') || getHardwareDeviceId();
    const cfg = readBuildConfig();

    if (cfg.licenseServerUrl && deviceId) {
      try {
        const resp = await fetch(
          `${cfg.licenseServerUrl}/api/license/status?deviceId=${encodeURIComponent(deviceId)}`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (resp.ok) {
          const remoteData = await resp.json();
          if (remoteData && remoteData.status) {
            db.setKv(`cached_license_${deviceId}`, remoteData);
            db.flush();
            return sendJson(res, 200, remoteData);
          }
        }
      } catch {
        const cached = db.getKv(`cached_license_${deviceId}`, null);
        if (cached && cached.status) return sendJson(res, 200, cached);
      }
    }

    const saved = db.getKv(`signed_license_${deviceId}`, null);
    if (!saved || !saved.code) {
      return sendJson(res, 200, { status: 'trial', plan: null, expiresAt: null, code: null });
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
        return sendJson(res, 200, verified.license);
      }
      return sendJson(res, 200, { status: 'trial', plan: null, expiresAt: null, code: null });
    }

    if (nowMs > lastVerifiedMs) {
      db.setKv(`signed_license_${deviceId}`, {
        code: saved.code,
        deviceId,
        activatedAt: saved.activatedAt || new Date(nowMs).toISOString(),
        lastVerifiedAt: new Date(nowMs).toISOString(),
      });
      db.flush();
    }

    return sendJson(res, 200, verified.license);
  }

  if (method === 'POST' && pathname === '/api/license/activate') {
    const deviceId = getHardwareDeviceId();
    const code = typeof body.code === 'string' ? body.code.trim().replace(/\s+/g, '') : '';
    if (!code) return sendJson(res, 400, { error: 'يرجى إدخال كود التفعيل الموقّع' });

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
          db.setKv(`cached_license_${deviceId}`, remoteData.license);
          db.flush();
        }
        return sendJson(res, resp.status, remoteData);
      } catch {
        return sendJson(res, 502, { error: 'تعذر الوصول إلى خادم التراخيص المركزي' });
      }
    }

    const prev = db.getKv(`signed_license_${deviceId}`, null);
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
      return sendJson(res, verified.httpStatus, { error: verified.error || 'كود التفعيل غير صالح' });
    }

    db.setKv(`signed_license_${deviceId}`, {
      code,
      deviceId,
      activatedAt: new Date(nowMs).toISOString(),
      lastVerifiedAt: new Date(Math.max(nowMs, lastVerifiedMs)).toISOString(),
    });
    db.flush();

    return sendJson(res, 200, { ok: true, license: verified.license });
  }

  // SQLite state sync (auth protected on embedded HTTP server)
  if (method === 'GET' && pathname === '/api/store/state') {
    const auth = resolveSessionUser(req);
    if (!auth) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً' });
    return sendJson(res, 200, { state: db.loadState() });
  }

  if (method === 'PUT' && pathname === '/api/store/state') {
    const auth = resolveSessionUser(req);
    if (!auth) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً' });
    const payload = body.state;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return sendJson(res, 400, { error: 'Invalid state payload' });
    }
    db.saveState(payload);
    return sendJson(res, 200, { ok: true, syncedAt: new Date().toISOString() });
  }

  return sendJson(res, 404, { error: 'API route not found' });
}

function serveStaticFile(req, res, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    res.writeHead(400, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('Bad Request');
    return;
  }
  const safeRelative = decodedPath.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, safeRelative);

  if (resolved.startsWith(DIST_DIR + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(resolved).pipe(res);
    return;
  }

  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(indexHtml).pipe(res);
    return;
  }

  res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
  res.end('Not Found');
}

function isLoopbackHost(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  const host = hostHeader.split(':')[0].trim().toLowerCase();
  return host === '127.0.0.1' || host === 'localhost';
}

function isAllowedOrigin(originHeader, serverPort) {
  if (!originHeader) return true; // Non-browser / Electron internal
  try {
    const parsed = new URL(originHeader);
    return (
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      Number(parsed.port) === serverPort
    );
  } catch {
    return false;
  }
}

function startEmbeddedServer() {
  return new Promise((resolve, reject) => {
    let boundPort = 0;
    const server = http.createServer((req, res) => {
      // Block DNS rebinding & cross-origin CSRF against loopback server
      if (!isLoopbackHost(req.headers.host)) {
        sendJson(res, 403, { error: 'Forbidden host' });
        return;
      }
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (parsedUrl.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && !isAllowedOrigin(req.headers.origin, boundPort)) {
          sendJson(res, 403, { error: 'Forbidden origin' });
          return;
        }
        handleApiRequest(req, res, parsedUrl).catch(() => {
          sendJson(res, 500, { error: 'Internal server error' });
        });
      } else {
        serveStaticFile(req, res, parsedUrl.pathname);
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      boundPort = addr.port;
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// IPC bridges (strictly origin- and payload-validated)
ipcMain.handle('pos:get-device-id', (event) => {
  assertTrustedIpcSender(event);
  return getHardwareDeviceId();
});
ipcMain.handle('pos:get-db-path', (event) => {
  assertTrustedIpcSender(event);
  return db ? db.getDbPath() : '';
});
ipcMain.handle('pos:load-state', (event) => {
  assertTrustedIpcSender(event);
  return db ? db.loadState() : null;
});
ipcMain.handle('pos:save-state', (event, state) => {
  assertTrustedIpcSender(event);
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw new Error('بيانات الحفظ غير صالحة');
  }
  if (db) db.saveState(state);
  return true;
});
ipcMain.handle('pos:create-backup', (event, label) => {
  assertTrustedIpcSender(event);
  if (!db) throw new Error('قاعدة البيانات غير جاهزة');
  return db.createBackup(typeof label === 'string' ? label : 'manual');
});
ipcMain.handle('pos:list-backups', (event) => {
  assertTrustedIpcSender(event);
  return db ? db.listBackups() : [];
});
ipcMain.handle('pos:restore-backup', (event, fileName) => {
  assertTrustedIpcSender(event);
  if (!db) throw new Error('قاعدة البيانات غير جاهزة');
  if (typeof fileName !== 'string' || !fileName.trim()) {
    throw new Error('اسم ملف النسخة الاحتياطية غير صالح');
  }
  return db.restoreBackup(fileName.trim());
});

ipcMain.handle('pos:list-printers', async (event) => {
  assertTrustedIpcSender(event);
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !win.webContents.getPrintersAsync) return [];
  try {
    const printers = await win.webContents.getPrintersAsync();
    return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean(p.isDefault) }));
  } catch {
    return [];
  }
});

ipcMain.handle('pos:open-drawer', async (event, options) => {
  assertTrustedIpcSender(event);
  const host = options && options.host;
  const port = Number((options && options.port) || 9100);
  if (!host) throw new Error('أدخل عنوان IP الطابعة الشبكية لفتح درج الكاش');
  await sendTcpPrint({ host, port, buffer: buildDrawerKickBuffer() });
  return { ok: true, delivery: 'network_sent', verifiedPhysical: false };
});

ipcMain.handle('pos:print-receipt', async (event, options) => {
  assertTrustedIpcSender(event);
  const rawMode = options && options.mode;
  const mode =
    rawMode === 'silent' || rawMode === 'escpos_network' ? rawMode : 'spooler';
  const settings = options && options.settings && typeof options.settings === 'object' ? options.settings : {};
  const sale = options && options.sale && typeof options.sale === 'object' ? options.sale : null;

  if (mode === 'escpos_network') {
    const buf = buildReceiptBuffer({
      sale,
      settings,
      autoCut: options.autoCut !== false,
      openDrawer: Boolean(options.openDrawer),
    });
    await sendTcpPrint({
      host: options.host,
      port: Number(options.port || 9100),
      buffer: buf,
    });
    return { ok: true, delivery: 'network_sent', verifiedPhysical: false };
  }

  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    throw new Error('نافذة الطباعة غير متاحة');
  }
  const requestedPrinter = options && options.printerName ? String(options.printerName).trim() : '';
  if (mode === 'silent' && requestedPrinter && win.webContents.getPrintersAsync) {
    const available = await win.webContents.getPrintersAsync().catch(() => []);
    const found = available.some((p) => p.name === requestedPrinter || p.displayName === requestedPrinter);
    if (!found) {
      throw new Error(`الطابعة "${requestedPrinter}" غير متصلة أو غير معرفة على الجهاز`);
    }
  }
  return new Promise((resolve, reject) => {
    const rawTemplate = (options && options.template) || settings.template || '80mm';
    const template = rawTemplate === '58mm' || rawTemplate === 'a4' ? rawTemplate : '80mm';
    const itemCount = sale && Array.isArray(sale.items) ? sale.items.length : 4;
    const pageWidthMicrons = template === '58mm' ? 58000 : template === '80mm' ? 80000 : 210000;
    const pageHeightMicrons =
      template === 'a4'
        ? 297000
        : Math.min(1500000, Math.max(180000, 120000 + itemCount * 16000));
    const printOpts = {
      silent: mode === 'silent',
      printBackground: true,
      pageSize: { width: pageWidthMicrons, height: pageHeightMicrons },
    };
    if (requestedPrinter) {
      printOpts.deviceName = requestedPrinter;
    }
    win.webContents.print(printOpts, (success, failureReason) => {
      if (success) {
        resolve({ ok: true, delivery: 'spooler_accepted', verifiedPhysical: false });
      } else {
        reject(new Error(failureReason ? `فشلت الطباعة: ${failureReason}` : 'تم إلغاء الطباعة أو تعذر الاتصال بالطابعة'));
      }
    });
  });
});

async function createWindow() {
  db = await new PosSqliteDatabase(APPDATA_DIR).init();
  if (db.recoveredFromCorruption) {
    console.warn(
      `[MamlakatPOS] Recovered database from backup after detecting corruption. Quarantined file: ${db.quarantinedFile || 'n/a'}`
    );
  } else {
    // Automatic daily backup on launch when database is initialized
    runSafeAutoBackup('auto-startup', 24 * 60 * 60 * 1000);
  }

  const icoPath = path.join(__dirname, 'icon.ico');
  const pngPath = path.join(__dirname, 'icon.png');
  const preferredIconPath =
    process.platform === 'win32' && fs.existsSync(icoPath)
      ? icoPath
      : fs.existsSync(pngPath)
      ? pngPath
      : undefined;
  const appIcon = preferredIconPath ? nativeImage.createFromPath(preferredIconPath) : undefined;
  const validIcon = appIcon && !appIcon.isEmpty() ? appIcon : preferredIconPath;

  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'مملكة الغذاء POS v2.4',
    backgroundColor: '#0D0E12',
    icon: validIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (appIcon && !appIcon.isEmpty() && typeof mainWindow.setIcon === 'function') {
    mainWindow.setIcon(appIcon);
  }

  const targetUrl = process.env.POS_DEV_URL
    ? process.env.POS_DEV_URL
    : await (async () => {
        const started = await startEmbeddedServer();
        embeddedServer = started.server;
        return started.url;
      })();

  const allowedOrigin = new URL(targetUrl).origin;
  trustedAppOrigin = allowedOrigin;

  // Lock down arbitrary navigation and popups; allow WhatsApp externally and sandboxed Firebase Google Auth popups
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && parsed.hostname === 'wa.me') {
        shell.openExternal(parsed.toString());
        return { action: 'deny' };
      }
      const isAllowedAuthPopup =
        parsed.protocol === 'https:' &&
        (parsed.hostname === 'accounts.google.com' ||
          parsed.hostname.endsWith('.firebaseapp.com') ||
          parsed.hostname.endsWith('.web.app'));
      if (isAllowedAuthPopup) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      // Allow Firebase Google Auth popups/redirects on google/firebase domains only when needed
      if (parsed.origin === allowedOrigin) return;
      event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });

  await mainWindow.loadURL(targetUrl);
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  performGracefulShutdown();
});

app.on('window-all-closed', () => {
  performGracefulShutdown();
  if (process.platform !== 'darwin') app.quit();
});
