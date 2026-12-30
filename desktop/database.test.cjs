const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const initSqlJs = require('sql.js');
const { PosSqliteDatabase } = require('./database.cjs');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kingdom-pos-db-test-'));
}

function makeSampleState() {
  return {
    products: [
      {
        id: 'p1',
        name: 'أرز بسمتي',
        barcode: '6281001',
        category: 'الحبوب',
        price: 12.5,
        cost: 8,
        stock: 20,
        minStock: 5,
        unit: 'كيس',
        expiryDate: '2028-01-01',
        updatedAt: '2026-12-01T10:00:00Z',
      },
    ],
    customers: [
      {
        id: 'c1',
        name: 'سعيد',
        phone: '0500001111',
        debt: 50,
        creditLimit: 500,
        payments: [{ id: 'pay1', amount: 25, date: '2026-12-01', note: 'دفعة' }],
        updatedAt: '2026-12-01T10:00:00Z',
      },
    ],
    sales: [
      {
        id: 's1',
        invoiceNumber: 1001,
        createdAt: '2026-12-01T11:00:00Z',
        updatedAt: '2026-12-01T11:00:00Z',
        paymentMode: 'cash',
        items: [{ productId: 'p1', name: 'أرز بسمتي', qty: 2, price: 12.5, cost: 8, lineTotal: 25, lineProfit: 9 }],
        subtotal: 25,
        discount: 0,
        total: 25,
        totalCost: 16,
        netProfit: 9,
        paidAmount: 25,
        changeAmount: 0,
        cashierRole: 'owner',
        currency: 'USD',
        primaryDecimals: 2,
        secondaryCurrency: 'SYP',
        secondaryDecimals: 0,
        exchangeRate: 15000,
        secondaryTotal: 375000,
      },
    ],
    shifts: [
      {
        id: 'sh1',
        openedAt: '2026-12-01T08:00:00Z',
        closedAt: '2026-12-01T16:00:00Z',
        updatedAt: '2026-12-01T16:00:00Z',
        openingCash: 100,
        cashSales: 25,
        creditSales: 0,
        expectedCash: 125,
        actualCash: 125,
        variance: 0,
        note: 'مطابق',
        closedBy: 'مالك المحل',
      },
    ],
    auditLogs: [
      { id: 'a1', createdAt: '2026-12-01T11:00:00Z', actor: 'owner', action: 'بيع', details: 'فاتورة #1001' },
    ],
    receiptSettings: { currency: 'USD', primaryDecimals: 2, template: '80mm', showQr: true },
    theme: 'dark',
    deviceId: 'MG-TEST-0001',
    nextInvoiceNumber: 1002,
    updatedAt: '2026-12-01T16:00:00Z',
    pendingDeletes: { products: ['p-old'] },
  };
}

test('PosSqliteDatabase initializes v2 schema, indexes, and round-trips state with currencyMeta & pendingDeletes', async () => {
  const dir = makeTempDir();
  try {
    const db = new PosSqliteDatabase(dir);
    await db.init();
    assert.equal(db.getKv('schema_version'), 2);

    const indexes = db.queryAll("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'");
    assert.ok(indexes.length >= 6, `Expected >= 6 custom indexes, got ${indexes.length}`);

    const sample = makeSampleState();
    db.saveState(sample);
    db.close();

    const reopened = new PosSqliteDatabase(dir);
    await reopened.init();
    const loaded = reopened.loadState();
    assert.equal(loaded.products.length, 1);
    assert.equal(loaded.products[0].updatedAt, '2026-12-01T10:00:00Z');
    assert.equal(loaded.sales[0].exchangeRate, 15000);
    assert.equal(loaded.sales[0].secondaryTotal, 375000);
    assert.equal(loaded.sales[0].secondaryCurrency, 'SYP');
    assert.deepEqual(loaded.pendingDeletes, { products: ['p-old'] });
    assert.equal(loaded.deviceId, 'MG-TEST-0001');
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('saveState preserves existing tables when partial payload omits arrays', async () => {
  const dir = makeTempDir();
  try {
    const db = new PosSqliteDatabase(dir);
    await db.init();
    db.saveState(makeSampleState());

    // Partial update: only theme & nextInvoiceNumber changed; products/customers/sales/shifts omitted
    db.saveState({ theme: 'light', nextInvoiceNumber: 1005 });

    const loaded = db.loadState();
    assert.equal(loaded.theme, 'light');
    assert.equal(loaded.nextInvoiceNumber, 1005);
    assert.equal(loaded.products.length, 1);
    assert.equal(loaded.customers.length, 1);
    assert.equal(loaded.sales.length, 1);
    assert.equal(loaded.shifts.length, 1);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v1 database migrates losslessly to v2 adding updated_at and currency_meta_json', async () => {
  const dir = makeTempDir();
  try {
    const SQL = await initSqlJs();
    const v1 = new SQL.Database();
    v1.run(`
      CREATE TABLE kv_store (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE products (id TEXT PRIMARY KEY, sort_order INTEGER NOT NULL, name TEXT NOT NULL, barcode TEXT, category TEXT, price REAL NOT NULL, cost REAL NOT NULL, stock REAL NOT NULL, min_stock REAL NOT NULL, unit TEXT, expiry_date TEXT);
      CREATE TABLE sales (id TEXT PRIMARY KEY, invoice_number INTEGER NOT NULL, created_at TEXT NOT NULL, payment_mode TEXT NOT NULL, customer_id TEXT, customer_name TEXT, items_json TEXT NOT NULL, subtotal REAL NOT NULL, discount REAL NOT NULL, total REAL NOT NULL, total_cost REAL NOT NULL, net_profit REAL NOT NULL, paid_amount REAL NOT NULL, change_amount REAL NOT NULL, cashier_role TEXT NOT NULL);
      INSERT INTO kv_store VALUES ('state_initialized', 'true', '2026-01-01T00:00:00Z');
      INSERT INTO products VALUES ('old-p1', 0, 'زيت زيتون', '12345', 'زيوت', 10, 7, 15, 3, 'عبوة', '2027-01-01');
    `);
    fs.writeFileSync(path.join(dir, 'mamlakat-pos.sqlite'), Buffer.from(v1.export()));
    v1.close();

    const db = new PosSqliteDatabase(dir);
    await db.init();
    assert.equal(db.getKv('schema_version'), 2);
    const loaded = db.loadState();
    assert.equal(loaded.products.length, 1);
    assert.equal(loaded.products[0].name, 'زيت زيتون');
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backup, list, restore, and path-traversal protection work safely', async () => {
  const dir = makeTempDir();
  try {
    const db = new PosSqliteDatabase(dir);
    await db.init();
    db.saveState(makeSampleState());

    const { fileName: backupName } = db.createBackup('test');
    assert.ok(backupName);
    const backups = db.listBackups();
    assert.ok(backups.includes(backupName));

    // Modify live DB after backup
    db.saveState({ ...makeSampleState(), nextInvoiceNumber: 9999 });
    assert.equal(db.loadState().nextInvoiceNumber, 9999);

    // Path traversal must be rejected
    assert.throws(() => db.restoreBackup('../mamlakat-pos.sqlite'));
    assert.throws(() => db.restoreBackup('../../etc/passwd'));

    // Valid restore reverts live DB
    db.restoreBackup(backupName);
    assert.equal(db.loadState().nextInvoiceNumber, 1002);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupted SQLite file is quarantined and auto-recovered from latest valid backup', async () => {
  const dir = makeTempDir();
  try {
    const db = new PosSqliteDatabase(dir);
    await db.init();
    db.saveState(makeSampleState());
    db.createBackup('pre-corrupt');
    db.close();

    // Corrupt main sqlite file
    fs.writeFileSync(path.join(dir, 'mamlakat-pos.sqlite'), Buffer.from('NOT_A_VALID_SQLITE_FILE_CORRUPTED'));

    const recovered = new PosSqliteDatabase(dir);
    await recovered.init();
    assert.equal(recovered.recoveredFromCorruption, true);
    assert.ok(recovered.quarantinedFile && fs.existsSync(recovered.quarantinedFile));
    assert.equal(recovered.loadState().products.length, 1);
    assert.equal(recovered.loadState().products[0].id, 'p1');
    recovered.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sale refund metadata round-trips in currency_meta_json and skipIfEmpty avoids blank backups', async () => {
  const dir = makeTempDir();
  try {
    const db = new PosSqliteDatabase(dir);
    await db.init();
    assert.equal(db.createBackup('empty', { skipIfEmpty: true }), null);
    assert.equal(db.listBackups().length, 0);

    const sample = makeSampleState();
    sample.sales[0].status = 'refunded';
    sample.sales[0].refundedAt = '2026-12-01T12:00:00Z';
    sample.sales[0].refundReason = 'بضاعة تالفة';
    db.saveState(sample);

    const created = db.createBackup('with-data', { skipIfEmpty: true });
    assert.ok(created && created.fileName);

    db.close();
    const reopened = new PosSqliteDatabase(dir);
    await reopened.init();
    const loaded = reopened.loadState();
    assert.equal(loaded.sales[0].status, 'refunded');
    assert.equal(loaded.sales[0].refundedAt, '2026-12-01T12:00:00Z');
    assert.equal(loaded.sales[0].refundReason, 'بضاعة تالفة');
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('large dataset smoke test (2000 products + 1000 sales) saves and reloads cleanly', async () => {
  const dir = makeTempDir();
  try {
    const db = new PosSqliteDatabase(dir);
    await db.init();
    const products = Array.from({ length: 2000 }, (_, i) => ({
      id: `p-${i}`,
      name: `صنف اختبار رقم ${i}`,
      barcode: `628000${String(i).padStart(6, '0')}`,
      category: i % 2 === 0 ? 'مواد غذائية' : 'مشروبات',
      price: 10 + (i % 50),
      cost: 6 + (i % 20),
      stock: 100,
      minStock: 10,
      unit: 'حبة',
      updatedAt: '2026-12-01T10:00:00Z',
    }));
    const sales = Array.from({ length: 1000 }, (_, i) => ({
      id: `s-${i}`,
      invoiceNumber: i + 1,
      createdAt: new Date(Date.UTC(2026, 11, 1, 8, 0, i)).toISOString(),
      paymentMode: i % 4 === 0 ? 'credit' : 'cash',
      items: [{ productId: `p-${i % 200}`, name: 'صنف', qty: 1, price: 15, cost: 10, lineTotal: 15, lineProfit: 5 }],
      subtotal: 15,
      discount: 0,
      total: 15,
      totalCost: 10,
      netProfit: 5,
      paidAmount: 15,
      changeAmount: 0,
      cashierRole: 'cashier',
    }));

    const startMs = Date.now();
    db.saveState({ products, customers: [], sales, shifts: [], auditLogs: [], nextInvoiceNumber: 1001 });
    const loaded = db.loadState();
    const elapsedMs = Date.now() - startMs;

    assert.equal(loaded.products.length, 2000);
    assert.equal(loaded.sales.length, 1000);
    assert.equal(loaded.sales[0].invoiceNumber, 1000);
    assert.ok(elapsedMs < 15000, `Expected save+load < 15s, took ${elapsedMs}ms`);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('auth store persists user tokenVersion and ownerTokenVersion across restarts and upgrades legacy users table', async () => {
  const dir = makeTempDir();
  try {
    const SQL = await initSqlJs();
    const legacy = new SQL.Database();
    legacy.run(`
      CREATE TABLE kv_store (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE users (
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
      INSERT INTO users VALUES ('u-old', 'كاشير قديم', 'oldcash', '', '{"salt":"s","hash":"h"}', 'cashier', 1, '2026-01-01T00:00:00Z', NULL);
    `);
    fs.writeFileSync(path.join(dir, 'mamlakat-pos.sqlite'), Buffer.from(legacy.export()));
    legacy.close();

    const db = new PosSqliteDatabase(dir);
    await db.init();
    const initialAuth = db.loadAuthStore();
    assert.equal(initialAuth.ownerTokenVersion, 1);
    assert.equal(initialAuth.users[0].tokenVersion, 1);

    db.saveAuthStore({
      ownerPassword: { salt: 'os', hash: 'oh' },
      ownerTokenVersion: 4,
      users: [
        {
          ...initialAuth.users[0],
          tokenVersion: 3,
        },
      ],
      licenses: [],
      activeDeviceLicenses: {},
    });
    db.close();

    const reopened = new PosSqliteDatabase(dir);
    await reopened.init();
    const loaded = reopened.loadAuthStore();
    assert.equal(loaded.ownerTokenVersion, 4);
    assert.equal(loaded.users[0].tokenVersion, 3);
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
