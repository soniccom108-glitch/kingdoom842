const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

/**
 * Pure WebAssembly SQLite persistence engine (zero native compilation).
 * Stores real relational tables inside %APPDATA%\MamlakatAlGhadhaPOS\mamlakat-pos.sqlite
 * using strictly parameterized SQL queries and atomic disk flushes.
 */
class PosSqliteDatabase {
  constructor(appDataDir) {
    this.appDataDir = appDataDir;
    this.dbFile = path.join(appDataDir, 'mamlakat-pos.sqlite');
    this.legacyStateFile = path.join(appDataDir, 'pos-state.json');
    this.legacyAuthFile = path.join(appDataDir, 'auth.json');
    this.db = null;
    this.SQL = null;
  }

  ensureDir() {
    if (!fs.existsSync(this.appDataDir)) {
      fs.mkdirSync(this.appDataDir, { recursive: true });
    }
  }

  async init() {
    this.ensureDir();
    this.SQL = await initSqlJs();

    if (fs.existsSync(this.dbFile)) {
      const buffer = fs.readFileSync(this.dbFile);
      this.db = new this.SQL.Database(buffer);
    } else {
      this.db = new this.SQL.Database();
    }

    this.createSchema();
    this.migrateLegacyJsonIfNeeded();
    return this;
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
        last_login_at TEXT
      );
    `);
    this.flush();
  }

  flush() {
    this.ensureDir();
    const data = this.db.export();
    const tmp = `${this.dbFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, this.dbFile);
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
    }));

    const customers = this.queryAll('SELECT * FROM customers ORDER BY sort_order ASC').map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone || '',
      debt: Number(r.debt),
      creditLimit: Number(r.credit_limit),
      notes: r.notes || undefined,
      payments: JSON.parse(r.payments_json || '[]'),
    }));

    const sales = this.queryAll('SELECT * FROM sales ORDER BY invoice_number DESC').map((r) => ({
      id: r.id,
      invoiceNumber: Number(r.invoice_number),
      createdAt: r.created_at,
      paymentMode: r.payment_mode,
      customerId: r.customer_id || undefined,
      customerName: r.customer_name || undefined,
      items: JSON.parse(r.items_json || '[]'),
      subtotal: Number(r.subtotal),
      discount: Number(r.discount),
      total: Number(r.total),
      totalCost: Number(r.total_cost),
      netProfit: Number(r.net_profit),
      paidAmount: Number(r.paid_amount),
      changeAmount: Number(r.change_amount),
      cashierRole: r.cashier_role,
    }));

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
    };
  }

  saveState(state) {
    if (!state || typeof state !== 'object') return;
    this.db.run('BEGIN TRANSACTION');
    try {
      this.db.run('DELETE FROM products');
      if (Array.isArray(state.products)) {
        const stmt = this.db.prepare(
          'INSERT INTO products (id, name, barcode, category, price, cost, stock, min_stock, unit, expiry_date, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.products.forEach((p, idx) => {
          stmt.run([
            String(p.id),
            String(p.name),
            p.barcode ? String(p.barcode) : '',
            p.category ? String(p.category) : 'مواد غذائية',
            Number(p.price) || 0,
            Number(p.cost) || 0,
            Math.floor(Number(p.stock) || 0),
            Math.floor(Number(p.minStock) || 0),
            p.unit ? String(p.unit) : 'حبة',
            p.expiryDate ? String(p.expiryDate) : null,
            idx,
          ]);
        });
        stmt.free();
      }

      this.db.run('DELETE FROM customers');
      if (Array.isArray(state.customers)) {
        const stmt = this.db.prepare(
          'INSERT INTO customers (id, name, phone, debt, credit_limit, notes, payments_json, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.customers.forEach((c, idx) => {
          stmt.run([
            String(c.id),
            String(c.name),
            c.phone ? String(c.phone) : '',
            Number(c.debt) || 0,
            Number(c.creditLimit) || 0,
            c.notes ? String(c.notes) : null,
            JSON.stringify(Array.isArray(c.payments) ? c.payments : []),
            idx,
          ]);
        });
        stmt.free();
      }

      this.db.run('DELETE FROM sales');
      if (Array.isArray(state.sales)) {
        const stmt = this.db.prepare(
          'INSERT INTO sales (id, invoice_number, created_at, payment_mode, customer_id, customer_name, items_json, subtotal, discount, total, total_cost, net_profit, paid_amount, change_amount, cashier_role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.sales.forEach((s) => {
          stmt.run([
            String(s.id),
            Number(s.invoiceNumber) || 0,
            String(s.createdAt),
            String(s.paymentMode),
            s.customerId ? String(s.customerId) : null,
            s.customerName ? String(s.customerName) : null,
            JSON.stringify(Array.isArray(s.items) ? s.items : []),
            Number(s.subtotal) || 0,
            Number(s.discount) || 0,
            Number(s.total) || 0,
            Number(s.totalCost) || 0,
            Number(s.netProfit) || 0,
            Number(s.paidAmount) || 0,
            Number(s.changeAmount) || 0,
            String(s.cashierRole || 'cashier'),
          ]);
        });
        stmt.free();
      }

      this.db.run('DELETE FROM shifts');
      if (Array.isArray(state.shifts)) {
        const stmt = this.db.prepare(
          'INSERT INTO shifts (id, opened_at, closed_at, opening_cash, cash_sales, credit_sales, expected_cash, actual_cash, variance, note, closed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        state.shifts.forEach((sh) => {
          stmt.run([
            String(sh.id),
            String(sh.openedAt),
            String(sh.closedAt),
            Number(sh.openingCash) || 0,
            Number(sh.cashSales) || 0,
            Number(sh.creditSales) || 0,
            Number(sh.expectedCash) || 0,
            Number(sh.actualCash) || 0,
            Number(sh.variance) || 0,
            sh.note ? String(sh.note) : '',
            sh.closedBy ? String(sh.closedBy) : 'مالك المحل',
          ]);
        });
        stmt.free();
      }

      this.db.run('DELETE FROM audit_logs');
      if (Array.isArray(state.auditLogs)) {
        const stmt = this.db.prepare(
          'INSERT INTO audit_logs (id, created_at, actor, action, details) VALUES (?, ?, ?, ?, ?)'
        );
        state.auditLogs.slice(0, 200).forEach((log) => {
          stmt.run([
            String(log.id),
            String(log.createdAt),
            String(log.actor || 'system'),
            String(log.action || ''),
            String(log.details || ''),
          ]);
        });
        stmt.free();
      }

      if (state.receiptSettings) this.setKv('receipt_settings', state.receiptSettings);
      if (state.theme) this.setKv('theme', state.theme);
      if (state.deviceId) this.setKv('device_id', state.deviceId);
      if (typeof state.nextInvoiceNumber === 'number') {
        this.setKv('next_invoice_number', state.nextInvoiceNumber);
      }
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
      };
    });

    return {
      ownerPassword: this.getKv('owner_password', null),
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
      this.setKv('auth_updated_at', new Date().toISOString());

      this.db.run('DELETE FROM users');
      if (Array.isArray(store.users)) {
        const stmt = this.db.prepare(
          'INSERT INTO users (id, display_name, username, email, password_json, role, active, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
