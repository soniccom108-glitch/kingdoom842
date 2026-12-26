const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// Stores SQLite/JSON app state inside %APPDATA%\MamlakatAlGhadhaPOS
const APPDATA_DIR = path.join(app.getPath('appData'), 'MamlakatAlGhadhaPOS');
const DB_FALLBACK_FILE = path.join(APPDATA_DIR, 'pos-state.json');

function ensureAppData() {
  if (!fs.existsSync(APPDATA_DIR)) {
    fs.mkdirSync(APPDATA_DIR, { recursive: true });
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

// IPC: Hardware Device ID
ipcMain.handle('pos:get-device-id', () => getHardwareDeviceId());

// IPC: Load offline state (swap to better-sqlite3 in packaged build if desired)
ipcMain.handle('pos:load-state', () => {
  try {
    ensureAppData();
    if (!fs.existsSync(DB_FALLBACK_FILE)) return null;
    return JSON.parse(fs.readFileSync(DB_FALLBACK_FILE, 'utf8'));
  } catch {
    return null;
  }
});

// IPC: Save offline state atomically inside AppData
ipcMain.handle('pos:save-state', (_event, state) => {
  ensureAppData();
  const tmp = `${DB_FALLBACK_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FALLBACK_FILE);
  return true;
});

// IPC: Windows Spooler silent print for 80mm / 58mm / A4
ipcMain.handle('pos:print-receipt', async (event, options) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  return new Promise((resolve) => {
    const pageWidthMicrons =
      options?.template === '58mm' ? 58000 : options?.template === '80mm' ? 80000 : 210000;
    const pageHeightMicrons = options?.template === 'a4' ? 297000 : 200000;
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

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'مملكة الغذاء POS v2.4',
    backgroundColor: '#0D0E12',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.POS_DEV_URL) {
    mainWindow.loadURL(process.env.POS_DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
