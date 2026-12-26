const { app, BrowserWindow, ipcMain } = require('electron');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// Persistent AppData directory: %APPDATA%\MamlakatAlGhadhaPOS
const APPDATA_DIR = path.join(app.getPath('appData'), 'MamlakatAlGhadhaPOS');
const AUTH_FILE = path.join(APPDATA_DIR, 'auth.json');
const STATE_FILE = path.join(APPDATA_DIR, 'pos-state.json');
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

// In-memory session signing secret (per app launch)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const PLAN_DAYS = {
  weekly: 7,
  monthly: 30,
  yearly: 365,
  lifetime: null,
};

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

function ensureAppData() {
  if (!fs.existsSync(APPDATA_DIR)) {
    fs.mkdirSync(APPDATA_DIR, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  ensureAppData();
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function getHardwareDeviceId() {
  const fingerprint = [
    os.hostname(),
    os.platform(),
    os.arch(),
    (os.cpus()[0] && os.cpus()[0].model) || '',
    os.totalmem(),
  ].join('|');
  const hash = crypto.createHash('sha256').update(fingerprint).digest('hex').toUpperCase();
  return `MG-${hash.slice(0, 4)}-${hash.slice(4, 8)}`;
}

function loadAuthStore() {
  const parsed = readJsonSafe(AUTH_FILE, {});
  return {
    ownerPassword: parsed.ownerPassword || null,
    vendorAccount: parsed.vendorAccount || null,
    licenses: Array.isArray(parsed.licenses) ? parsed.licenses : [],
    activeDeviceLicenses:
      parsed.activeDeviceLicenses && typeof parsed.activeDeviceLicenses === 'object'
        ? parsed.activeDeviceLicenses
        : {},
    updatedAt: parsed.updatedAt || new Date().toISOString(),
  };
}

function saveAuthStore(store) {
  store.updatedAt = new Date().toISOString();
  writeJsonAtomic(AUTH_FILE, store);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, record) {
  const computed = crypto.scryptSync(password, record.salt, 64);
  const stored = Buffer.from(record.hash, 'hex');
  if (computed.length !== stored.length) return false;
  return crypto.timingSafeEqual(computed, stored);
}

function timingSafeStringEqual(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function hasEnvVendorCreds() {
  return Boolean(process.env.VENDOR_USERNAME && process.env.VENDOR_USERNAME.trim() && process.env.VENDOR_PASSWORD);
}

function signToken(role, sub, ttlSeconds = 60 * 60 * 12) {
  const payload = { role, sub, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token, expectedRole) {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
    if (!timingSafeStringEqual(sig, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.role !== expectedRole) return null;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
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

function requireRole(req, expectedRole) {
  const token = extractBearer(req);
  if (!token) return false;
  return Boolean(verifyToken(token, expectedRole));
}

function normalizeDeviceId(input) {
  if (typeof input !== 'string') return '';
  return input.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40);
}

function computeLicenseStatus(record) {
  if (record.status === 'revoked') return 'revoked';
  if (record.expiresAt && new Date(record.expiresAt).getTime() < Date.now()) return 'expired';
  return 'active';
}

function generateLicenseCode(deviceId, plan) {
  const prefixMap = { weekly: 'W', monthly: 'M', yearly: 'Y', lifetime: 'L' };
  const nonce = crypto.randomBytes(3).toString('hex').toUpperCase();
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${deviceId}:${plan}:${nonce}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  return `MG-${prefixMap[plan]}-${nonce.slice(0, 4)}-${sig.slice(0, 4)}-${sig.slice(4, 8)}`;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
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
    return sendJson(res, 200, { ok: true, version: '2.4', desktop: true });
  }

  if (method === 'GET' && pathname === '/api/auth/status') {
    const store = loadAuthStore();
    return sendJson(res, 200, {
      ownerConfigured: Boolean(store.ownerPassword),
      vendorConfigured: hasEnvVendorCreds() || Boolean(store.vendorAccount),
      vendorUsesEnv: hasEnvVendorCreds(),
    });
  }

  let body = {};
  if (method === 'POST' || method === 'PUT') {
    try {
      body = await readBodyJson(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  // Store Owner Auth
  if (method === 'POST' && pathname === '/api/auth/owner/setup') {
    const password = typeof body.password === 'string' ? body.password : '';
    const confirm = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    if (password.length < 4) return sendJson(res, 400, { error: 'كلمة المرور يجب أن تكون 4 أحرف أو أرقام على الأقل' });
    if (password !== confirm) return sendJson(res, 400, { error: 'كلمتا المرور غير متطابقتين' });
    const store = loadAuthStore();
    if (store.ownerPassword) return sendJson(res, 409, { error: 'تم إعداد كلمة مرور مالك المحل مسبقاً' });
    store.ownerPassword = hashPassword(password);
    saveAuthStore(store);
    return sendJson(res, 200, { token: signToken('owner', 'store-owner'), ownerConfigured: true });
  }

  if (method === 'POST' && pathname === '/api/auth/owner/login') {
    const password = typeof body.password === 'string' ? body.password : '';
    const store = loadAuthStore();
    if (!store.ownerPassword) return sendJson(res, 400, { error: 'لم يتم تعيين كلمة مرور مالك المحل بعد' });
    if (!verifyPassword(password, store.ownerPassword)) return sendJson(res, 401, { error: 'كلمة المرور غير صحيحة' });
    return sendJson(res, 200, { token: signToken('owner', 'store-owner') });
  }

  if (method === 'POST' && pathname === '/api/auth/owner/change') {
    if (!requireRole(req, 'owner')) return sendJson(res, 401, { error: 'Authentication required' });
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    if (newPassword.length < 4) return sendJson(res, 400, { error: 'كلمة المرور الجديدة يجب أن تكون 4 أحرف أو أرقام على الأقل' });
    if (newPassword !== confirmPassword) return sendJson(res, 400, { error: 'كلمتا المرور الجديدتان غير متطابقتين' });
    const store = loadAuthStore();
    if (!store.ownerPassword || !verifyPassword(currentPassword, store.ownerPassword)) {
      return sendJson(res, 401, { error: 'كلمة المرور الحالية غير صحيحة' });
    }
    store.ownerPassword = hashPassword(newPassword);
    saveAuthStore(store);
    return sendJson(res, 200, { ok: true });
  }

  // Vendor Auth
  if (method === 'POST' && pathname === '/api/auth/vendor/setup') {
    if (hasEnvVendorCreds()) return sendJson(res, 409, { error: 'حساب مالك التطبيق مُعد مسبقاً عبر متغيرات البيئة' });
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirm = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    if (username.length < 3) return sendJson(res, 400, { error: 'اسم المستخدم يجب أن يكون 3 أحرف على الأقل' });
    if (password.length < 4) return sendJson(res, 400, { error: 'كلمة المرور يجب أن تكون 4 أحرف أو أرقام على الأقل' });
    if (password !== confirm) return sendJson(res, 400, { error: 'كلمتا المرور غير متطابقتين' });
    const store = loadAuthStore();
    if (store.vendorAccount) return sendJson(res, 409, { error: 'تم إعداد حساب مالك التطبيق مسبقاً' });
    store.vendorAccount = { username, password: hashPassword(password) };
    saveAuthStore(store);
    return sendJson(res, 200, { token: signToken('vendor', username), username });
  }

  if (method === 'POST' && pathname === '/api/auth/vendor/login') {
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (hasEnvVendorCreds()) {
      const envUser = process.env.VENDOR_USERNAME.trim();
      const envPass = process.env.VENDOR_PASSWORD;
      if (timingSafeStringEqual(username, envUser) && timingSafeStringEqual(password, envPass)) {
        return sendJson(res, 200, { token: signToken('vendor', envUser), username: envUser });
      }
      return sendJson(res, 401, { error: 'بيانات دخول مالك التطبيق غير صحيحة' });
    }
    const store = loadAuthStore();
    if (!store.vendorAccount) return sendJson(res, 400, { error: 'يرجى إعداد حساب مالك التطبيق أولاً' });
    if (
      !timingSafeStringEqual(username, store.vendorAccount.username) ||
      !verifyPassword(password, store.vendorAccount.password)
    ) {
      return sendJson(res, 401, { error: 'بيانات دخول مالك التطبيق غير صحيحة' });
    }
    return sendJson(res, 200, {
      token: signToken('vendor', store.vendorAccount.username),
      username: store.vendorAccount.username,
    });
  }

  // Licenses
  if (method === 'GET' && pathname === '/api/license/status') {
    const deviceId = normalizeDeviceId(parsedUrl.searchParams.get('deviceId') || '');
    const store = loadAuthStore();
    const licenseId = deviceId ? store.activeDeviceLicenses[deviceId] : null;
    const record = licenseId ? store.licenses.find((l) => l.id === licenseId) : null;
    if (!record) return sendJson(res, 200, { status: 'trial', plan: null, expiresAt: null, code: null });
    return sendJson(res, 200, {
      status: computeLicenseStatus(record),
      plan: record.plan,
      expiresAt: record.expiresAt,
      code: record.code,
      customerName: record.customerName,
    });
  }

  if (method === 'POST' && pathname === '/api/license/activate') {
    const deviceId = normalizeDeviceId(body.deviceId);
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (!deviceId || !code) return sendJson(res, 400, { error: 'يرجى إدخال كود التفعيل مع توفر معرّف الجهاز' });
    const store = loadAuthStore();
    const record = store.licenses.find((l) => l.code.toUpperCase() === code);
    if (!record) return sendJson(res, 404, { error: 'كود التفعيل غير صالح أو غير مسجّل' });
    if (record.deviceId !== deviceId) return sendJson(res, 403, { error: 'هذا الكود مرتبط بمعرّف جهاز آخر' });
    const currentStatus = computeLicenseStatus(record);
    if (currentStatus === 'revoked') return sendJson(res, 403, { error: 'تم إلغاء هذا الترخيص من قِبل مالك التطبيق' });
    if (currentStatus === 'expired') return sendJson(res, 403, { error: 'انتهت صلاحية هذا الترخيص، يرجى التجديد' });
    record.activatedAt = new Date().toISOString();
    store.activeDeviceLicenses[deviceId] = record.id;
    saveAuthStore(store);
    return sendJson(res, 200, {
      ok: true,
      license: {
        status: 'active',
        plan: record.plan,
        expiresAt: record.expiresAt,
        code: record.code,
        customerName: record.customerName,
      },
    });
  }

  // Vendor License Management
  if (pathname === '/api/vendor/licenses' && method === 'GET') {
    if (!requireRole(req, 'vendor')) return sendJson(res, 401, { error: 'Authentication required' });
    const store = loadAuthStore();
    const list = store.licenses
      .map((item) => ({ ...item, status: computeLicenseStatus(item) }))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return sendJson(res, 200, { licenses: list });
  }

  if (pathname === '/api/vendor/licenses' && method === 'POST') {
    if (!requireRole(req, 'vendor')) return sendJson(res, 401, { error: 'Authentication required' });
    const deviceId = normalizeDeviceId(body.deviceId);
    const plan = body.plan;
    const customerName =
      typeof body.customerName === 'string' && body.customerName.trim()
        ? body.customerName.trim().slice(0, 80)
        : 'عميل مملكة الغذاء';
    if (!deviceId || deviceId.length < 4) return sendJson(res, 400, { error: 'يرجى إدخال معرّف جهاز صحيح' });
    if (!(plan in PLAN_DAYS)) return sendJson(res, 400, { error: 'نوع الباقة غير صحيح' });
    const days = PLAN_DAYS[plan];
    const record = {
      id: `lic_${crypto.randomBytes(6).toString('hex')}`,
      code: generateLicenseCode(deviceId, plan),
      deviceId,
      plan,
      customerName,
      status: 'active',
      createdAt: new Date().toISOString(),
      expiresAt: days === null ? null : new Date(Date.now() + days * 86400000).toISOString(),
      activatedAt: null,
      revokedAt: null,
    };
    const store = loadAuthStore();
    store.licenses.unshift(record);
    saveAuthStore(store);
    return sendJson(res, 201, { license: record });
  }

  const extendMatch = pathname.match(/^\/api\/vendor\/licenses\/([^/]+)\/extend$/);
  if (extendMatch && method === 'POST') {
    if (!requireRole(req, 'vendor')) return sendJson(res, 401, { error: 'Authentication required' });
    const id = decodeURIComponent(extendMatch[1]);
    const store = loadAuthStore();
    const record = store.licenses.find((l) => l.id === id);
    if (!record) return sendJson(res, 404, { error: 'الترخيص غير موجود' });
    if (record.plan === 'lifetime') return sendJson(res, 400, { error: 'الباقة مدى الحياة لا تحتاج إلى تمديد' });
    const baseMs =
      record.expiresAt && new Date(record.expiresAt).getTime() > Date.now()
        ? new Date(record.expiresAt).getTime()
        : Date.now();
    record.expiresAt = new Date(baseMs + 30 * 86400000).toISOString();
    if (record.status !== 'revoked') record.status = 'active';
    saveAuthStore(store);
    return sendJson(res, 200, { license: { ...record, status: computeLicenseStatus(record) } });
  }

  const revokeMatch = pathname.match(/^\/api\/vendor\/licenses\/([^/]+)\/revoke$/);
  if (revokeMatch && method === 'POST') {
    if (!requireRole(req, 'vendor')) return sendJson(res, 401, { error: 'Authentication required' });
    const id = decodeURIComponent(revokeMatch[1]);
    const store = loadAuthStore();
    const record = store.licenses.find((l) => l.id === id);
    if (!record) return sendJson(res, 404, { error: 'الترخيص غير موجود' });
    record.status = 'revoked';
    record.revokedAt = new Date().toISOString();
    saveAuthStore(store);
    return sendJson(res, 200, { license: record });
  }

  // Offline state sync
  if (method === 'GET' && pathname === '/api/store/state') {
    return sendJson(res, 200, { state: readJsonSafe(STATE_FILE, null) });
  }

  if (method === 'PUT' && pathname === '/api/store/state') {
    const payload = body.state;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return sendJson(res, 400, { error: 'Invalid state payload' });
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
    const sanitized = {};
    for (const key of allowedKeys) {
      if (key in payload) sanitized[key] = payload[key];
    }
    sanitized.syncedAt = new Date().toISOString();
    writeJsonAtomic(STATE_FILE, sanitized);
    return sendJson(res, 200, { ok: true, syncedAt: sanitized.syncedAt });
  }

  return sendJson(res, 404, { error: 'API route not found' });
}

function serveStaticFile(req, res, pathname) {
  const safeRelative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname).replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, safeRelative);

  if (resolved.startsWith(DIST_DIR + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(resolved).pipe(res);
    return;
  }

  // SPA fallback
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(indexHtml).pipe(res);
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
}

function startEmbeddedServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (parsedUrl.pathname.startsWith('/api/')) {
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
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// IPC bridges
ipcMain.handle('pos:get-device-id', () => getHardwareDeviceId());
ipcMain.handle('pos:load-state', () => readJsonSafe(STATE_FILE, null));
ipcMain.handle('pos:save-state', (_event, state) => {
  writeJsonAtomic(STATE_FILE, state);
  return true;
});
ipcMain.handle('pos:print-receipt', async (event, options) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  return new Promise((resolve) => {
    const pageWidthMicrons =
      options && options.template === '58mm'
        ? 58000
        : options && options.template === '80mm'
        ? 80000
        : 210000;
    const pageHeightMicrons = options && options.template === 'a4' ? 297000 : 200000;
    win.webContents.print(
      {
        silent: false,
        printBackground: true,
        pageSize: { width: pageWidthMicrons, height: pageHeightMicrons },
      },
      (success) => resolve(success)
    );
  });
});

let embeddedServer = null;

async function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'مملكة الغذاء POS v2.4',
    backgroundColor: '#0D0E12',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.POS_DEV_URL) {
    await mainWindow.loadURL(process.env.POS_DEV_URL);
  } else {
    const started = await startEmbeddedServer();
    embeddedServer = started.server;
    await mainWindow.loadURL(started.url);
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (embeddedServer) {
    embeddedServer.close();
    embeddedServer = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
