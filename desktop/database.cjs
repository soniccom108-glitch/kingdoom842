const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const SCHEMA_VERSION = 2;
const MAX_BACKUPS = 10;

function safeJsonParse(raw, fallback) {
  try {
    const parsed = JSON.parse(raw);
    return parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

/**
 * Pure WebAssembly SQLite persistence engine (zero native compilation).
 * Stores real relational tables inside %APPDATA%\MamlakatAlGhadhaPOS\mamlakat-pos.sqlite
 * using strictly parameterized SQL queries, schema migrations, integrity checks,
 * rotating backups, and atomic disk flushes.
 */
class PosSqliteDatabase {
  constructor(appDataDir) {
    this.appDataDir = appDataDir;
    this.dbFile = path.join(appDataDir, 'mamlakat-pos.sqlite');
    this.backupDir = path.join(appDataDir, 'backups');
    this.legacyStateFile = path.join(appDataDir, 'pos-state.json');
    this.legacyAuthFile = path.join(appDataDir, 'auth.json');
    this.db = null;
    this.SQL = null;
    this.recoveredFromCorruption = false;
    this.quarantinedFile = null;
  }

  ensureDir() {
    if (!fs.existsSync(this.appDataDir)) {
      fs.mkdirSync(this.appDataDir, { recursive: true });
    }
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  checkIntegrity(dbInstance = this.db) {
    try {
      const res = dbInstance.exec('PRAGMA integrity_check');
      if (!res || !res.length || !res[0].values || !res[0].values.length) return false;
      return String(res[0].values[0][0]).toLowerCase() === 'ok';
    } catch {
      return false;
    }
  }

  tryOpenDbFile(filePath) {
    const buffer = fs.readFileSync(filePath);
    if (!buffer || buffer.length < 16) {
      throw new Error('SQLite file is empty or truncated');
    }
    const instance = new this.SQL.Database(buffer);
    if (!this.checkIntegrity(instance)) {
      instance.close();
      throw new Error('SQLite integrity check failed');
    }
    return instance;
  }

  async init() {
    this.ensureDir();
    this.SQL = await initSqlJs();

    if (fs.existsSync(this.dbFile)) {
      try {
        this.db = this.tryOpenDbFile(this.dbFile);
      } catch {
        // Quarantine corrupt database file — never silently delete user data
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const corruptPath = `${this.dbFile}.corrupt.${stamp}.bak`;
        try {
          fs.renameSync(this.dbFile, corruptPath);
          this.quarantinedFile = corruptPath;
        } catch {
          // Leave in place if rename fails
        }
        this.recoveredFromCorruption = true;
        this.db = this.tryRecoverFromLatestBackup() || new this.SQL.Database();
      }
    } else {
      this.db = new this.SQL.Database();
    }

    this.createSchema();
    this.runMigrations();
    this.createIndexes();
    this.migrateLegacyJsonIfNeeded();
    return this;
  }

  tryRecoverFromLatestBackup() {
    const backups = this.listBackups();
    for (const name of backups) {
      const fullPath = path.join(this.backupDir, name);
      try {
        const instance = this.tryOpenDbFile(fullPath);
        return instance;
      } catch {
        // Try older backup
      }
    }
    return null;
  }

  createSchema() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        barcode TEXT,
        category TEXT,
        price REAL NOT NULL,
        cost REAL NOT NULL DEFAULT 0,
        stock INTEGER NOT NULL DEFAULT 0,
        min_stock INTEGER NOT NULL DEFAULT 5,
        unit TEXT NOT NULL DEFAULT 'حبة',
        expiry_date TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT,
        debt REAL NOT NULL DEFAULT 0,
        credit_limit REAL NOT NULL DEFAULT 0,
        notes TEXT,
        payments_json TEXT NOT NULL DEFAULT '[]',
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sales (
        id TEXT PRIMARY KEY,
        invoice_number INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        payment_mode TEXT NOT NULL,
        customer_id TEXT,
        customer_name TEXT,
        items_json TEXT NOT NULL,
        subtotal REAL NOT NULL,
        discount REAL NOT NULL,
        total REAL NOT NULL,
        total_cost REAL NOT NULL,
        net_profit REAL NOT NULL,
        paid_amount REAL NOT NULL,
        change_amount REAL NOT NULL,
        cashier_role TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shifts (
        id TEXT PRIMARY KEY,
        opened_at TEXT NOT NULL,
        closed_at TEXT NOT NULL,
        opening_cash REAL NOT NULL,
        cash_sales REAL NOT NULL,
        credit_sales REAL NOT NULL,
        expected_cash REAL NOT NULL,
        actual_cash REAL NOT NULL,
        variance REAL NOT NULL,
        note TEXT,
        closed_by TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        details TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS licenses (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        device_id TEXT NOT NULL,
        plan TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT,
        activated_at TEXT,
        revoked_at TEXT
      );

      CREATE TABLE IF NOT EXISTS device_licenses (
        device_id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        username TEXT,
        email TEXT,
        password_json TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'cashier',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        last_login_at TEXT,
        token_version INTEGER NOT NULL DEFAULT 1
      );
    `);
    this.flush();
  }

  ensureColumn(table, column, definition) {
    const allowedTables = new Set(['products', 'customers', 'sales', 'shifts', 'audit_logs', 'users']);
    if (!allowedTables.has(table)) return;
    if (!/^[a-z_][a-z0-9_]*$/i.test(column)) return;
    const cols = this.queryAll(`PRAGMA table_info(${table})`);
    if (!cols.some((c) => String(c.name).toLowerCase() === column.toLowerCase())) {
      this.db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  runMigrations() {
    const currentVersion = Number(this.getKv('schema_version', 1)) || 1;
    if (currentVersion < SCHEMA_VERSION && fs.existsSync(this.dbFile)) {
      try {
        this.createBackup(`pre-v${SCHEMA_VERSION}`, { skipIfEmpty: true });
      } catch {
        // Proceed with additive non-destructive ALTER TABLE migrations
      }
    }

    // v2 additive columns (lossless for existing databases)
    this.ensureColumn('products', 'updated_at', 'TEXT');
    this.ensureColumn('customers', 'updated_at', 'TEXT');
    this.ensureColumn('sales', 'currency_meta_json', 'TEXT');
    this.ensureColumn('sales', 'updated_at', 'TEXT');
    this.ensureColumn('shifts', 'updated_at', 'TEXT');
    this.ensureColumn('users', 'token_version', 'INTEGER NOT NULL DEFAULT 1');

    if (currentVersion < SCHEMA_VERSION) {
      this.setKv('schema_version', SCHEMA_VERSION);
      this.flush();
    }
  }

  createIndexes() {
    this.db.run(`
      CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
      CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
      CREATE INDEX IF NOT EXISTS idx_sales_invoice_number ON sales(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
      CREATE INDEX IF NOT EXISTS idx_shifts_closed_at ON shifts(closed_at);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
    `);
  }

  flush() {
    this.ensureDir();
    const data = this.db.export();
    const nonce = crypto.randomBytes(4).toString('hex');
    const tmp = `${this.dbFile}.${process.pid}.${Date.now()}.${nonce}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, Buffer.from(data));
      try {
        fs.fsyncSync(fd);
      } catch {
        // fsync may be unsupported on some virtual filesystems
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.dbFile);
  }

  createBackup(label = 'manual', options = {}) {
    if (options && options.skipIfEmpty && !this.getKv('state_initialized', false)) {
      return null;
    }
    this.ensureDir();
    const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'backup';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `mamlakat-pos-${stamp}-${safeLabel}.sqlite`;
    const dest = path.join(this.backupDir, fileName);
    const data = this.db.export();
    const tmp = `${dest}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, dest);

    // Rotate oldest backups beyond MAX_BACKUPS
    const backups = this.listBackups();
    while (backups.length > MAX_BACKUPS) {
      const oldest = backups.pop();
      if (oldest) {
        try {
          fs.unlinkSync(path.join(this.backupDir, oldest));
        } catch {
          // ignore cleanup failure
        }
      }
    }
    return { fileName, path: dest, createdAt: new Date().toISOString() };
  }

  listBackups() {
    try {
      this.ensureDir();
      return fs
        .readdirSync(this.backupDir)
        .filter((f) => /^mamlakat-pos-.*\.sqlite$/.test(f))
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  restoreBackup(fileName) {
    const cleanName = path.basename(String(fileName || ''));
    if (!/^mamlakat-pos-.*\.sqlite$/.test(cleanName)) {
      throw new Error('اسم ملف النسخة الاحتياطية غير صالح');
    }
    const source = path.join(this.backupDir, cleanName);
    if (!fs.existsSync(source)) {
      throw new Error('ملف النسخة الاحتياطية غير موجود');
    }
    const verified = this.tryOpenDbFile(source);
    // Backup current database before overwriting
    try {
      this.createBackup('pre-restore', { skipIfEmpty: true });
    } catch {
      // ignore if current DB is empty
    }
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore close errors
      }
    }
    this.db = verified;
    this.createSchema();
    this.runMigrations();
    this.createIndexes();
    this.flush();
    return true;
  }

  close() {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
    }
  }

  setKv(key, value) {
    const stmt = this.db.prepare(
      'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    stmt.run([key, JSON.stringify(value), new Date().toISOString()]);
    stmt.free();
  }

  getKv(key, fallback = null) {
    const stmt = this.db.prepare('SELECT value FROM kv_store WHERE key = ?');
    stmt.bind([key]);
    const hasRow = stmt.step();
    const val = hasRow ? stmt.get()[0] : null;
    stmt.free();
    if (val === null || val === undefined) return fallback;
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }

  queryAll(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  migrateLegacyJsonIfNeeded() {
    const migrated = this.getKv('legacy_json_migrated', false);
    if (migrated) return;

    try {
      if (fs.existsSync(this.legacyStateFile)) {
        const legacyState = JSON.parse(fs.readFileSync(this.legacyStateFile, 'utf8'));
        if (legacyState && Array.isArray(legacyState.products)) {
          this.saveState(legacyState);
        }
      }
      if (fs.existsSync(this.legacyAuthFile)) {
        const legacyAuth = JSON.parse(fs.readFileSync(this.legacyAuthFile, 'utf8'));
        if (legacyAuth && typeof legacyAuth === 'object') {
          this.saveAuthStore(legacyAuth);
        }
      }
      this.setKv('legacy_json_migrated', true);
      this.flush();
    } catch {
      // Skip legacy migration safely on malformed files
    }
  }

  loadState() {
    const hasMeta = this.getKv('state_initialized', false);
    if (!hasMeta) return null;

    const products = this.queryAll('SELECT * FROM products ORDER BY sort_order ASC').map((r) => ({
      id: r.id,
      name: r.name,
      barcode: r.barcode || '',
      category: r.category || 'مواد غذائية',
      price: Number(r.price),
      cost: Number(r.cost),
      stock: Number(r.stock),
      minStock: Number(r.min_stock),
      unit: r.unit || 'حبة',
      expiryDate: r.expiry_date || undefined,
      updatedAt: r.updated_at || undefined,
    }));

    const customers = this.queryAll('SELECT * FROM customers ORDER BY sort_order ASC').map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone || '',
      debt: Number(r.debt),
      creditLimit: Number(r.credit_limit),
      notes: r.notes || undefined,
      payments: safeJsonParse(r.payments_json || '[]', []),
      updatedAt: r.updated_at || undefined,
    }));

    const sales = this.queryAll('SELECT * FROM sales ORDER BY invoice_number DESC').map((r) => {
      const meta = r.currency_meta_json ? safeJsonParse(r.currency_meta_json, {}) : {};
      return {
        id: r.id,
        invoiceNumber: Number(r.invoice_number),
        createdAt: r.created_at,
        paymentMode: r.payment_mode,
        customerId: r.customer_id || undefined,
        customerName: r.customer_name || undefined,
        items: safeJsonParse(r.items_json || '[]', []),
        subtotal: Number(r.subtotal),
        discount: Number(r.discount),
        total: Number(r.total),
        totalCost: Number(r.total_cost),
        netProfit: Number(r.net_profit),
        paidAmount: Number(r.paid_amount),
        changeAmount: Number(r.change_amount),
        cashierRole: r.cashier_role,
        ...(meta && typeof meta === 'object' ? meta : {}),
        updatedAt: r.updated_at || undefined,
      };
    });

    const shifts = this.queryAll('SELECT * FROM shifts ORDER BY closed_at DESC').map((r) => ({
      id: r.id,
      openedAt: r.opened_at,
      closedAt: r.closed_at,
      openingCash: Number(r.opening_cash),
      cashSales: Number(r.cash_sales),
      creditSales: Number(r.credit_sales),
      expectedCash: Number(r.expected_cash),
      actualCash: Number(r.actual_cash),
      variance: Number(r.variance),
      note: r.note || '',
      closedBy: r.closed_by || 'مالك المحل',
      updatedAt: r.updated_at || undefined,
    }));

    const auditLogs = this.queryAll('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      actor: r.actor,
      action: r.action,
      details: r.details,
    }));

    return {
      products,
      customers,
      sales,
      shifts,
      auditLogs,
      receiptSettings: this.getKv('receipt_settings', {}),
      theme: this.getKv('theme', 'dark'),
      deviceId: this.getKv('device_id', ''),
      nextInvoiceNumber: this.getKv('next_invoice_number', 1001),
      updatedAt: this.getKv('state_updated_at', undefined),
      pendingDeletes: this.getKv('pending_deletes', undefined),
    };
  }

  saveState(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new Error('Invalid state payload');
    }
    this.db.run('BEGIN TRANSACTION');
    try {
      // Only replace a table when the caller explicitly passes an array — never wipe on partial/invalid payloads
      if (Array.isArray(state.products)) {
        this.db.run('DELETE FROM products');
        const stmt = this.db.prepare(
          'INSERT OR REPLACE INTO products (id, name, barcode, category, price, cost, stock, min_stock, unit, expiry_date, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.products.forEach((p, idx) => {
          if (!p || typeof p !== 'object' || !p.id) return;
          stmt.run([
            String(p.id),
            String(p.name || 'منتج بدون اسم'),
            p.barcode ? String(p.barcode) : '',
            p.category ? String(p.category) : 'مواد غذائية',
            Number.isFinite(Number(p.price)) ? Math.max(0, Number(p.price)) : 0,
            Number.isFinite(Number(p.cost)) ? Math.max(0, Number(p.cost)) : 0,
            Number.isFinite(Number(p.stock)) ? Math.max(0, Math.floor(Number(p.stock))) : 0,
            Number.isFinite(Number(p.minStock)) ? Math.max(0, Math.floor(Number(p.minStock))) : 0,
            p.unit ? String(p.unit) : 'حبة',
            p.expiryDate ? String(p.expiryDate) : null,
            idx,
            p.updatedAt ? String(p.updatedAt) : null,
          ]);
        });
        stmt.free();
      }

      if (Array.isArray(state.customers)) {
        this.db.run('DELETE FROM customers');
        const stmt = this.db.prepare(
          'INSERT OR REPLACE INTO customers (id, name, phone, debt, credit_limit, notes, payments_json, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.customers.forEach((c, idx) => {
          if (!c || typeof c !== 'object' || !c.id) return;
          stmt.run([
            String(c.id),
            String(c.name || 'عميل'),
            c.phone ? String(c.phone) : '',
            Number.isFinite(Number(c.debt)) ? Math.max(0, Number(c.debt)) : 0,
            Number.isFinite(Number(c.creditLimit)) ? Math.max(0, Number(c.creditLimit)) : 0,
            c.notes ? String(c.notes) : null,
            JSON.stringify(Array.isArray(c.payments) ? c.payments : []),
            idx,
            c.updatedAt ? String(c.updatedAt) : null,
          ]);
        });
        stmt.free();
      }

      if (Array.isArray(state.sales)) {
        this.db.run('DELETE FROM sales');
        const stmt = this.db.prepare(
          'INSERT OR REPLACE INTO sales (id, invoice_number, created_at, payment_mode, customer_id, customer_name, items_json, subtotal, discount, total, total_cost, net_profit, paid_amount, change_amount, cashier_role, currency_meta_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.sales.forEach((s) => {
          if (!s || typeof s !== 'object' || !s.id) return;
          const currencyMeta = {};
          for (const k of [
            'currency',
            'primaryDecimals',
            'secondaryCurrency',
            'secondaryDecimals',
            'exchangeRate',
            'secondarySubtotal',
            'secondaryDiscount',
            'secondaryTotal',
            'secondaryPaidAmount',
            'secondaryChangeAmount',
            'status',
            'refundedAt',
            'refundReason',
          ]) {
            if (s[k] !== undefined && s[k] !== null) {
              currencyMeta[k] = s[k];
            }
          }
          stmt.run([
            String(s.id),
            Number.isFinite(Number(s.invoiceNumber)) ? Math.max(0, Math.floor(Number(s.invoiceNumber))) : 0,
            String(s.createdAt || new Date().toISOString()),
            s.paymentMode === 'credit' ? 'credit' : 'cash',
            s.customerId ? String(s.customerId) : null,
            s.customerName ? String(s.customerName) : null,
            JSON.stringify(Array.isArray(s.items) ? s.items : []),
            Number.isFinite(Number(s.subtotal)) ? Number(s.subtotal) : 0,
            Number.isFinite(Number(s.discount)) ? Number(s.discount) : 0,
            Number.isFinite(Number(s.total)) ? Number(s.total) : 0,
            Number.isFinite(Number(s.totalCost)) ? Number(s.totalCost) : 0,
            Number.isFinite(Number(s.netProfit)) ? Number(s.netProfit) : 0,
            Number.isFinite(Number(s.paidAmount)) ? Number(s.paidAmount) : 0,
            Number.isFinite(Number(s.changeAmount)) ? Number(s.changeAmount) : 0,
            s.cashierRole === 'owner' ? 'owner' : 'cashier',
            Object.keys(currencyMeta).length > 0 ? JSON.stringify(currencyMeta) : null,
            s.updatedAt ? String(s.updatedAt) : null,
          ]);
        });
        stmt.free();
      }

      if (Array.isArray(state.shifts)) {
        this.db.run('DELETE FROM shifts');
        const stmt = this.db.prepare(
          'INSERT OR REPLACE INTO shifts (id, opened_at, closed_at, opening_cash, cash_sales, credit_sales, expected_cash, actual_cash, variance, note, closed_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.shifts.forEach((sh) => {
          if (!sh || typeof sh !== 'object' || !sh.id) return;
          stmt.run([
            String(sh.id),
            String(sh.openedAt || sh.closedAt || new Date().toISOString()),
            String(sh.closedAt || new Date().toISOString()),
            Number.isFinite(Number(sh.openingCash)) ? Number(sh.openingCash) : 0,
            Number.isFinite(Number(sh.cashSales)) ? Number(sh.cashSales) : 0,
            Number.isFinite(Number(sh.creditSales)) ? Number(sh.creditSales) : 0,
            Number.isFinite(Number(sh.expectedCash)) ? Number(sh.expectedCash) : 0,
            Number.isFinite(Number(sh.actualCash)) ? Number(sh.actualCash) : 0,
            Number.isFinite(Number(sh.variance)) ? Number(sh.variance) : 0,
            sh.note ? String(sh.note) : '',
            sh.closedBy ? String(sh.closedBy) : 'مالك المحل',
            sh.updatedAt ? String(sh.updatedAt) : null,
          ]);
        });
        stmt.free();
      }

      if (Array.isArray(state.auditLogs)) {
        this.db.run('DELETE FROM audit_logs');
        const stmt = this.db.prepare(
          'INSERT OR REPLACE INTO audit_logs (id, created_at, actor, action, details) VALUES (?, ?, ?, ?, ?)'
        );
        state.auditLogs.slice(0, 200).forEach((log) => {
          if (!log || typeof log !== 'object' || !log.id) return;
          stmt.run([
            String(log.id),
            String(log.createdAt || new Date().toISOString()),
            String(log.actor || 'system'),
            String(log.action || ''),
            String(log.details || ''),
          ]);
        });
        stmt.free();
      }

      if (state.receiptSettings && typeof state.receiptSettings === 'object') {
        this.setKv('receipt_settings', state.receiptSettings);
      }
      if (state.theme === 'dark' || state.theme === 'light') {
        this.setKv('theme', state.theme);
      }
      if (typeof state.deviceId === 'string' && state.deviceId) {
        this.setKv('device_id', state.deviceId);
      }
      if (typeof state.nextInvoiceNumber === 'number' && Number.isFinite(state.nextInvoiceNumber)) {
        this.setKv('next_invoice_number', Math.max(1, Math.floor(state.nextInvoiceNumber)));
      }
      if (state.pendingDeletes && typeof state.pendingDeletes === 'object') {
        this.setKv('pending_deletes', state.pendingDeletes);
      }
      this.setKv('state_updated_at', typeof state.updatedAt === 'string' ? state.updatedAt : new Date().toISOString());
      this.setKv('state_initialized', true);

      this.db.run('COMMIT');
      this.flush();
    } catch (err) {
      this.db.run('ROLLBACK');
      throw err;
    }
  }

  loadAuthStore() {
    const licenses = this.queryAll('SELECT * FROM licenses ORDER BY created_at DESC').map((r) => ({
      id: r.id,
      code: r.code,
      deviceId: r.device_id,
      plan: r.plan,
      customerName: r.customer_name,
      status: r.status,
      createdAt: r.created_at,
      expiresAt: r.expires_at || null,
      activatedAt: r.activated_at || null,
      revokedAt: r.revoked_at || null,
    }));

    const activeDeviceLicenses = {};
    this.queryAll('SELECT device_id, license_id FROM device_licenses').forEach((r) => {
      activeDeviceLicenses[r.device_id] = r.license_id;
    });

    const users = this.queryAll('SELECT * FROM users ORDER BY created_at ASC').map((r) => {
      let password = null;
      try {
        password = JSON.parse(r.password_json || 'null');
      } catch {
        password = null;
      }
      return {
        id: r.id,
        displayName: r.display_name,
        username: r.username || '',
        email: r.email || '',
        password,
        role: r.role === 'owner' ? 'owner' : 'cashier',
        active: Number(r.active) !== 0,
        createdAt: r.created_at,
        lastLoginAt: r.last_login_at || null,
        tokenVersion: Math.max(1, Number(r.token_version) || 1),
      };
    });

    return {
      ownerPassword: this.getKv('owner_password', null),
      ownerTokenVersion: Math.max(1, Number(this.getKv('owner_token_version', 1)) || 1),
      users,
      licenses,
      activeDeviceLicenses,
      updatedAt: this.getKv('auth_updated_at', new Date().toISOString()),
    };
  }

  saveAuthStore(store) {
    this.db.run('BEGIN TRANSACTION');
    try {
      this.setKv('owner_password', store.ownerPassword || null);
      this.setKv('owner_token_version', Math.max(1, Number(store.ownerTokenVersion) || 1));
      this.setKv('auth_updated_at', new Date().toISOString());

      this.db.run('DELETE FROM users');
      if (Array.isArray(store.users)) {
        const stmt = this.db.prepare(
          'INSERT INTO users (id, display_name, username, email, password_json, role, active, created_at, last_login_at, token_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        store.users.forEach((u) => {
          stmt.run([
            String(u.id),
            String(u.displayName || u.username || u.email || 'مستخدم'),
            u.username ? String(u.username) : '',
            u.email ? String(u.email) : '',
            JSON.stringify(u.password || null),
            u.role === 'owner' ? 'owner' : 'cashier',
            u.active === false ? 0 : 1,
            String(u.createdAt || new Date().toISOString()),
            u.lastLoginAt ? String(u.lastLoginAt) : null,
            Math.max(1, Number(u.tokenVersion) || 1),
          ]);
        });
        stmt.free();
      }

      this.db.run('DELETE FROM licenses');
      if (Array.isArray(store.licenses)) {
        const stmt = this.db.prepare(
          'INSERT INTO licenses (id, code, device_id, plan, customer_name, status, created_at, expires_at, activated_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        store.licenses.forEach((l) => {
          stmt.run([
            String(l.id),
            String(l.code),
            String(l.deviceId),
            String(l.plan),
            String(l.customerName || 'عميل مملكة الغذاء'),
            String(l.status || 'active'),
            String(l.createdAt),
            l.expiresAt ? String(l.expiresAt) : null,
            l.activatedAt ? String(l.activatedAt) : null,
            l.revokedAt ? String(l.revokedAt) : null,
          ]);
        });
        stmt.free();
      }

      this.db.run('DELETE FROM device_licenses');
      if (store.activeDeviceLicenses && typeof store.activeDeviceLicenses === 'object') {
        const stmt = this.db.prepare(
          'INSERT INTO device_licenses (device_id, license_id) VALUES (?, ?)'
        );
        Object.entries(store.activeDeviceLicenses).forEach(([devId, licId]) => {
          stmt.run([String(devId), String(licId)]);
        });
        stmt.free();
      }

      this.db.run('COMMIT');
      this.flush();
    } catch (err) {
      this.db.run('ROLLBACK');
      throw err;
    }
  }

  getConfig() {
    return this.getKv('desktop_config', {
      licenseServerUrl: '',
      supportWhatsapp: '',
    });
  }

  saveConfig(cfg) {
    this.setKv('desktop_config', cfg);
    this.flush();
  }

  getDbPath() {
    return this.dbFile;
  }
}

module.exports = { PosSqliteDatabase };
