const { app, BrowserWindow, ipcMain } = require('electron');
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

// Persistent AppData directory: %APPDATA%\MamlakatAlGhadhaPOS
const APPDATA_DIR = path.join(app.getPath('appData'), 'MamlakatAlGhadhaPOS');
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const APP_CONFIG_FILE = path.join(__dirname, 'app-config.json');
const PUBLIC_KEY_FILE = path.join(__dirname, 'license-public.pem');

// In-memory session signing secret (per app launch)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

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

/**
 * Derives a stable SHA-256 hardware Device ID using Windows MachineGuid & BIOS SerialNumber
 * when available, falling back cleanly to OS hardware metadata.
 */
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

function signToken(sub, ttlSeconds = 60 * 60 * 12) {
  const payload = { role: 'owner', sub, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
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
    if (payload.role !== 'owner') return null;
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

function requireOwner(req) {
  const token = extractBearer(req);
  if (!token) return false;
  return Boolean(verifyToken(token));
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
    return sendJson(res, 200, {
      ownerConfigured: Boolean(store.ownerPassword),
      vendorLocked: true,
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
    const store = db.loadAuthStore();
    if (store.ownerPassword) return sendJson(res, 409, { error: 'تم إعداد كلمة مرور مالك المحل مسبقاً' });
    store.ownerPassword = hashPassword(password);
    db.saveAuthStore(store);
    return sendJson(res, 200, { token: signToken('store-owner'), ownerConfigured: true });
  }

  if (method === 'POST' && pathname === '/api/auth/owner/login') {
    const password = typeof body.password === 'string' ? body.password : '';
    const store = db.loadAuthStore();
    if (!store.ownerPassword) return sendJson(res, 400, { error: 'لم يتم تعيين كلمة مرور مالك المحل بعد' });
    if (!verifyPassword(password, store.ownerPassword)) return sendJson(res, 401, { error: 'كلمة المرور غير صحيحة' });
    return sendJson(res, 200, { token: signToken('store-owner') });
  }

  if (method === 'POST' && pathname === '/api/auth/owner/change') {
    if (!requireOwner(req)) return sendJson(res, 401, { error: 'Authentication required' });
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    if (newPassword.length < 4) return sendJson(res, 400, { error: 'كلمة المرور الجديدة يجب أن تكون 4 أحرف أو أرقام على الأقل' });
    if (newPassword !== confirmPassword) return sendJson(res, 400, { error: 'كلمتا المرور الجديدتان غير متطابقتين' });
    const store = db.loadAuthStore();
    if (!store.ownerPassword || !verifyPassword(currentPassword, store.ownerPassword)) {
      return sendJson(res, 401, { error: 'كلمة المرور الحالية غير صحيحة' });
    }
    store.ownerPassword = hashPassword(newPassword);
    db.saveAuthStore(store);
    return sendJson(res, 200, { ok: true });
  }

  // Signed offline license status (strict Ed25519 re-verification or central server)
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

  // SQLite state sync
  if (method === 'GET' && pathname === '/api/store/state') {
    return sendJson(res, 200, { state: db.loadState() });
  }

  if (method === 'PUT' && pathname === '/api/store/state') {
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
  const safeRelative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname).replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, safeRelative);

  if (resolved.startsWith(DIST_DIR + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(resolved).pipe(res);
    return;
  }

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
ipcMain.handle('pos:get-db-path', () => (db ? db.getDbPath() : ''));
ipcMain.handle('pos:load-state', () => (db ? db.loadState() : null));
ipcMain.handle('pos:save-state', (_event, state) => {
  if (db) db.saveState(state);
  return true;
});

ipcMain.handle('pos:list-printers', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !win.webContents.getPrintersAsync) return [];
  try {
    const printers = await win.webContents.getPrintersAsync();
    return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean(p.isDefault) }));
  } catch {
    return [];
  }
});

ipcMain.handle('pos:open-drawer', async (_event, options) => {
  const host = options && options.host;
  const port = (options && options.port) || 9100;
  if (!host) throw new Error('أدخل عنوان IP الطابعة الشبكية لفتح درج الكاش');
  await sendTcpPrint({ host, port, buffer: buildDrawerKickBuffer() });
  return true;
});

ipcMain.handle('pos:print-receipt', async (event, options) => {
  const mode = (options && options.mode) || 'spooler';
  const settings = (options && options.settings) || {};
  const sale = (options && options.sale) || null;

  if (mode === 'escpos_network') {
    const buf = buildReceiptBuffer({
      sale,
      settings,
      autoCut: options.autoCut !== false,
      openDrawer: Boolean(options.openDrawer),
    });
    await sendTcpPrint({
      host: options.host,
      port: options.port || 9100,
      buffer: buf,
    });
    return true;
  }

  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  return new Promise((resolve) => {
    const template = (options && options.template) || settings.template || '80mm';
    const pageWidthMicrons = template === '58mm' ? 58000 : template === '80mm' ? 80000 : 210000;
    const pageHeightMicrons = template === 'a4' ? 297000 : 200000;
    const printOpts = {
      silent: mode === 'silent',
      printBackground: true,
      pageSize: { width: pageWidthMicrons, height: pageHeightMicrons },
    };
    if (options && options.printerName) {
      printOpts.deviceName = String(options.printerName);
    }
    win.webContents.print(printOpts, (success) => resolve(success));
  });
});

async function createWindow() {
  db = await new PosSqliteDatabase(APPDATA_DIR).init();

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
