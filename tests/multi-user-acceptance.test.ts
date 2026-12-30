import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import type { Customer, PosAppState, Product, SaleRecord, ShiftRecord } from '../src/types/pos';
import {
  buildCustomerCloudPayload,
  buildProductCloudPayload,
  buildSaleCloudPayload,
  buildShiftCloudPayload,
  mergeLocalAndCloudState,
  type CloudPartialState,
} from '../src/utils/cloudSync';
import { filterProducts, findProductsByBarcode } from '../src/utils/posMath';

const require = createRequire(import.meta.url);
const authCore = require('../desktop/auth-core.cjs');
const { PosSqliteDatabase } = require('../desktop/database.cjs');

const ROOT = process.cwd();
const rulesText = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const blueprintText = fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf8');
const cloudSyncSource = fs.readFileSync(path.join(ROOT, 'src/utils/cloudSync.ts'), 'utf8');
const serverSource = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
const mainCjsSource = fs.readFileSync(path.join(ROOT, 'desktop/main.cjs'), 'utf8');
const appSource = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

function makeBaseState(overrides: Partial<PosAppState> = {}): PosAppState {
  return {
    products: [],
    customers: [],
    sales: [],
    shifts: [],
    auditLogs: [],
    receiptSettings: {
      template: '80mm',
      shopName: 'متجر اختبار التعدد',
      logoMode: 'text',
      logoText: 'م',
      logoImageDataUrl: '',
      phone: '0500000000',
      address: 'الرياض',
      footerNote: 'شكراً لزيارتكم',
      showQr: true,
      taxNumber: '3000000000',
      currency: '',
      primaryDecimals: 2,
    },
    theme: 'dark',
    deviceId: 'TEST-DEVICE-0',
    nextInvoiceNumber: 1,
    updatedAt: '2026-12-30T10:00:00.000Z',
    ...overrides,
  };
}

function makeLargeDataset(productCount = 1000, invoiceCount = 3000, customerCount = 100, shiftCount = 50) {
  const categories = ['الحبوب والبقوليات', 'الألبان والأجبان', 'المشروبات', 'المخبوزات', 'المعلبات', 'المنظفات'];
  const products: Product[] = Array.from({ length: productCount }, (_, i) => ({
    id: `prod_${i + 1}`,
    name: `صنف غذائي تجريبي رقم ${i + 1} عبوة قياسية`,
    barcode: `628100${String(i + 1).padStart(6, '0')}`,
    category: categories[i % categories.length],
    price: Number((2 + (i % 50) * 0.75).toFixed(2)),
    cost: Number((1 + (i % 50) * 0.5).toFixed(2)),
    stock: 100 + (i % 200),
    minStock: 10,
    unit: i % 2 === 0 ? 'حبة' : 'كيس',
    expiryDate: '2028-06-30',
    updatedAt: '2026-12-30T08:00:00.000Z',
  }));

  const customers: Customer[] = Array.from({ length: customerCount }, (_, i) => ({
    id: `cust_${i + 1}`,
    name: `عميل تجريبي رقم ${i + 1}`,
    phone: `050${String(1000000 + i)}`,
    debt: Number(((i % 20) * 12.5).toFixed(2)),
    creditLimit: 1000,
    notes: 'حساب اختبار سعة',
    payments: Array.from({ length: i === 0 ? 65 : 5 }, (_, p) => ({
      id: `pay_${i + 1}_${p + 1}`,
      amount: 10,
      date: `2026-12-${String((p % 28) + 1).padStart(2, '0')}T10:${String(p % 60).padStart(2, '0')}:00.000Z`,
      note: `دفعة رقم ${p + 1}`,
    })),
    updatedAt: '2026-12-30T08:00:00.000Z',
  }));

  const sales: SaleRecord[] = Array.from({ length: invoiceCount }, (_, i) => {
    const p1 = products[i % products.length];
    const p2 = products[(i + 7) % products.length];
    const items = [
      {
        productId: p1.id,
        name: p1.name,
        qty: 2,
        price: p1.price,
        cost: p1.cost,
        lineTotal: Number((p1.price * 2).toFixed(2)),
        lineProfit: Number(((p1.price - p1.cost) * 2).toFixed(2)),
      },
      {
        productId: p2.id,
        name: p2.name,
        qty: 1,
        price: p2.price,
        cost: p2.cost,
        lineTotal: p2.price,
        lineProfit: Number((p2.price - p2.cost).toFixed(2)),
      },
    ];
    const subtotal = Number((items[0].lineTotal + items[1].lineTotal).toFixed(2));
    const totalCost = Number((p1.cost * 2 + p2.cost).toFixed(2));
    const isCredit = i % 10 === 0;
    const cust = isCredit ? customers[i % customers.length] : undefined;
    return {
      id: `sale_${i + 1}`,
      invoiceNumber: i + 1,
      createdAt: new Date(Date.UTC(2026, 11, 1 + (i % 29), i % 24, i % 60, i % 60)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 11, 1 + (i % 29), i % 24, i % 60, i % 60)).toISOString(),
      paymentMode: isCredit ? 'credit' : 'cash',
      customerId: cust?.id,
      customerName: cust?.name,
      items,
      subtotal,
      discount: 0,
      total: subtotal,
      totalCost,
      netProfit: Number((subtotal - totalCost).toFixed(2)),
      paidAmount: isCredit ? 0 : subtotal,
      changeAmount: 0,
      cashierRole: i % 5 === 0 ? 'owner' : 'cashier',
      currency: '',
      primaryDecimals: 2,
    };
  });

  const shifts: ShiftRecord[] = Array.from({ length: shiftCount }, (_, i) => ({
    id: `shift_${i + 1}`,
    openedAt: new Date(Date.UTC(2026, 10, 1 + (i % 28), 8, 0, 0)).toISOString(),
    closedAt: new Date(Date.UTC(2026, 10, 1 + (i % 28), 20, 0, 0)).toISOString(),
    openingCash: 200,
    cashSales: 1500,
    creditSales: 300,
    expectedCash: 1700,
    actualCash: 1700,
    variance: 0,
    note: 'مطابق',
    closedBy: `كاشير ${1 + (i % 9)}`,
    updatedAt: new Date(Date.UTC(2026, 10, 1 + (i % 28), 20, 0, 0)).toISOString(),
  }));

  return { products, customers, sales, shifts };
}

// =========================================================================
// 1. MULTI-USER ACCESS (10 INDEPENDENT USERS)
// =========================================================================

test('[MULTI-USER][PASS] Local SQLite auth supports 10 independent accounts (1 owner + 9 cashiers) with scrypt & tokenVersion persistence', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kpos-audit-10u-'));
  try {
    const db = new PosSqliteDatabase(tmpDir);
    await db.init();

    const users: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 10; i++) {
      const role = i === 0 ? 'owner' : 'cashier';
      const profile = authCore.validateProfileFields(
        {
          displayName: i === 0 ? 'مالك المتجر' : `كاشير ${i}`,
          email: `user${i + 1}@kingdom-test.local`,
          username: i === 9 ? 'موظف_عربي' : `user_${i + 1}`,
        },
        users
      ) as { ok: boolean; displayName: string; email: string; username: string };
      assert.equal(profile.ok, true, `Profile ${i + 1} should validate`);
      users.push({
        id: `usr_${i + 1}`,
        displayName: profile.displayName,
        email: profile.email,
        username: profile.username,
        password: authCore.hashPassword(`Pass#${i + 1}!`),
        role,
        active: i !== 9, // Disable 10th user to test disabled enforcement
        createdAt: new Date().toISOString(),
        lastLoginAt: null,
        tokenVersion: i === 0 ? 3 : 1,
      });
    }

    // Duplicate email & duplicate username must be rejected
    const dupEmail = authCore.validateProfileFields({ email: 'USER1@kingdom-test.local', username: 'unique_x' }, users);
    assert.equal(dupEmail.ok, false);
    const dupUser = authCore.validateProfileFields({ email: 'unique@x.com', username: 'موظف_عربي' }, users);
    assert.equal(dupUser.ok, false);

    db.saveAuthStore({ ownerPassword: null, ownerTokenVersion: 1, users, licenses: [], activeDeviceLicenses: {} });
    db.close();

    // Reopen fresh instance and verify all 10 users survived with exact password hashes & tokenVersion
    const db2 = new PosSqliteDatabase(tmpDir);
    await db2.init();
    const loaded = db2.loadAuthStore();
    assert.equal(loaded.users.length, 10);
    assert.equal(authCore.countActiveOwners(loaded.users), 1);

    for (let i = 0; i < 10; i++) {
      const byEmail = authCore.findUserByIdentifier(loaded.users, `user${i + 1}@kingdom-test.local`);
      assert.ok(byEmail, `User ${i + 1} must be findable by email`);
      assert.equal(authCore.verifyPassword(`Pass#${i + 1}!`, byEmail.password), true);
      assert.equal(authCore.verifyPassword('wrong-password', byEmail.password), false);
    }
    const arabicUser = authCore.findUserByIdentifier(loaded.users, 'موظف_عربي');
    assert.ok(arabicUser);
    assert.equal(arabicUser.active, false);
    assert.equal(loaded.users[0].tokenVersion, 3);
    db2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[MULTI-USER][ACCEPTANCE] Firestore rules allow 10 independent Firebase accounts to access a shared store via membership', () => {
  // Expected: a /members/{uid} subcollection (or storeMembers map) and rules allowing authorized non-owner UIDs.
  const hasMembersMatch = /match\s+\/members\/\{memberId\}/.test(rulesText) || /match\s+\/members\/\{uid\}/.test(rulesText);
  const hasNonOwnerAccess = !/function\s+isStoreOwnerPath\(storeId\)\s*\{\s*return\s+isVerifiedUser\(\)\s*&&\s*storeId\s*==\s*request\.auth\.uid;\s*\}/.test(
    rulesText
  );
  assert.ok(
    hasMembersMatch && hasNonOwnerAccess,
    'BLOCKER: firestore.rules restricts every store strictly to storeId == request.auth.uid && ownerId == request.auth.uid; no /members collection exists so 10 independent Firebase accounts CANNOT share one store.'
  );
});

// =========================================================================
// 2. FIREBASE & BACKEND SECURITY
// =========================================================================

test('[SECURITY][PASS] Firestore rules block unauthorized cross-store access, enforce default-deny, and lock immutable records', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /storeId == request\.auth\.uid/);
  assert.match(rulesText, /data\.ownerId == request\.auth\.uid/);
  assert.match(rulesText, /match \/sales\/\{saleId\}[\s\S]*allow update: if false;/);
  assert.match(rulesText, /match \/shifts\/\{shiftId\}[\s\S]*allow update: if false;/);
  assert.match(rulesText, /match \/refunds\/\{refundId\}[\s\S]*allow update: if false;[\s\S]*allow delete: if false;/);
});

test('[SECURITY][ACCEPTANCE] Firestore rules enforce employee roles (cashier vs owner) instead of single-owner equality', () => {
  const hasRoleRuleCheck = /memberRole|hasRole|\.role\s*==\s*['"]owner['"]|\.role\s*in\s*\[/.test(rulesText);
  assert.ok(
    hasRoleRuleCheck,
    'BLOCKER: firestore.rules contains zero RBAC checks separating owner-only writes (settings/prices/products/refunds) from employee/cashier operations.'
  );
});

test('[SECURITY][ACCEPTANCE] Backend PUT /api/store/state enforces owner-only protection on prices/settings/deletes and hides cost/profit from cashiers', () => {
  const serverPutRoute = serverSource.match(/app\.put\('\/api\/store\/state',\s*([^,]+),/);
  const serverGetRoute = serverSource.match(/app\.get\('\/api\/store\/state',\s*([^,]+),/);
  const putEnforcesOwnerOrRbac = Boolean(
    serverPutRoute && /requireOwner|requireStoreWritePolicy|role\s*===\s*'owner'/.test(serverPutRoute[1])
  );
  const getFiltersForCashier = /\/api\/store\/state[\s\S]{0,600}role\s*===\s*'cashier'/.test(serverSource);
  assert.ok(
    putEnforcesOwnerOrRbac && getFiltersForCashier,
    `BLOCKER: server.ts /api/store/state uses ${serverPutRoute?.[1] || 'unknown'} for PUT and ${serverGetRoute?.[1] || 'unknown'} for GET without role-scoped authorization — any cashier can read cost/profit or overwrite/wipe all products, sales, shifts, and auditLogs via direct HTTP call.`
  );
});

test('[SECURITY][ACCEPTANCE] Electron desktop HTTP PUT/DELETE /api/users/:id safely catches malformed URI components and serializes auth mutations', () => {
  const unsafeDecode = /const\s+id\s*=\s*decodeURIComponent\(userMatch\[1\]\);/.test(mainCjsSource);
  assert.equal(
    unsafeDecode,
    false,
    'MEDIUM: desktop/main.cjs lines 621 & 677 call decodeURIComponent(userMatch[1]) outside try/catch (malformed %E0%A4%A returns 500 instead of 400).'
  );
});

test('[SECURITY][ACCEPTANCE] App.tsx handlers enforce owner role internally rather than relying only on UI hiding', () => {
  const saveProdBody = appSource.match(/const handleSaveProduct = [\s\S]{0,250}/)?.[0] || '';
  const deleteProdBody = appSource.match(/const handleDeleteProduct = [\s\S]{0,250}/)?.[0] || '';
  const resetBody = appSource.match(/const handleResetDemoData = [\s\S]{0,250}/)?.[0] || '';
  const settingsBody = appSource.match(/const handleChangeReceiptSettings = [\s\S]{0,200}/)?.[0] || '';
  const allGuarded =
    /role\s*!==\s*'owner'/.test(saveProdBody) &&
    /role\s*!==\s*'owner'/.test(deleteProdBody) &&
    /role\s*!==\s*'owner'/.test(resetBody) &&
    /role\s*!==\s*'owner'/.test(settingsBody);
  assert.ok(
    allGuarded,
    'HIGH: handleSaveProduct, handleDeleteProduct, handleResetDemoData, and handleChangeReceiptSettings in src/App.tsx lack internal role === "owner" guards (only UI tabs hide buttons).'
  );
});

test('[SECURITY][PASS] Live server (http://localhost:3000) rejects unauthenticated read/write requests without mutating data', async () => {
  const [storeGet, storePut, usersGet, usersPost, meGet, vendorGet] = await Promise.all([
    fetch('http://localhost:3000/api/store/state'),
    fetch('http://localhost:3000/api/store/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: { products: [] } }),
    }),
    fetch('http://localhost:3000/api/users'),
    fetch('http://localhost:3000/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'hacker', password: '1234', role: 'owner' }),
    }),
    fetch('http://localhost:3000/api/auth/me'),
    fetch('http://localhost:3000/api/vendor/licenses'),
  ]);
  assert.equal(storeGet.status, 401);
  assert.equal(storePut.status, 401);
  assert.equal(usersGet.status, 403);
  assert.equal(usersPost.status, 403);
  assert.equal(meGet.status, 401);
  assert.equal(vendorGet.status, 403);
});

// =========================================================================
// 3. REAL-TIME SYNCHRONIZATION
// =========================================================================

test('[SYNC][ACCEPTANCE] cloudSync.ts uses real-time onSnapshot listeners for live multi-device synchronization', () => {
  const hasOnSnapshot = /\bonSnapshot\s*\(/.test(cloudSyncSource);
  assert.ok(
    hasOnSnapshot,
    'BLOCKER: src/utils/cloudSync.ts has zero onSnapshot listeners — changes made by one user/device do NOT propagate in real time to other devices.'
  );
});

test('[SYNC][ACCEPTANCE] Audit logs are synchronized to Firestore with blueprint and security rule coverage', () => {
  const hasAuditInRules = /match\s+\/auditLogs\//.test(rulesText);
  const hasAuditInBlueprint = /auditLogs/.test(blueprintText);
  const hasAuditInSync = /fetchAllPaginated\([^)]*'auditLogs'/.test(cloudSyncSource);
  assert.ok(
    hasAuditInRules && hasAuditInBlueprint && hasAuditInSync,
    'HIGH: auditLogs are strictly local (capped at 200 entries) and completely absent from firestore.rules, firebase-blueprint.json, and cloudSync.ts.'
  );
});

test('[SYNC][PASS] Merging independent records created by 10 users preserves every unique product, customer, payment, sale, and shift', () => {
  let state = makeBaseState({ nextInvoiceNumber: 1 });
  for (let u = 1; u <= 10; u++) {
    const cloud: CloudPartialState = {
      products: [
        {
          id: `p_u${u}`,
          name: `صنف من مستخدم ${u}`,
          barcode: `628999000${String(u).padStart(3, '0')}`,
          category: 'عام',
          price: 10 + u,
          cost: 5,
          stock: 20,
          minStock: 2,
          unit: 'حبة',
          updatedAt: `2026-12-30T10:0${u % 10}:00.000Z`,
        },
      ],
      customers: [
        {
          id: 'cust_shared',
          name: 'عميل مشترك',
          phone: '0500000001',
          debt: 10 * u,
          creditLimit: 5000,
          payments: [
            { id: `pay_u${u}`, amount: 10, date: `2026-12-30T10:${String(u).padStart(2, '0')}:00.000Z`, note: `دفعة مستخدم ${u}` },
          ],
          updatedAt: `2026-12-30T10:${String(u).padStart(2, '0')}:00.000Z`,
        },
      ],
      sales: [
        {
          id: `sale_u${u}`,
          invoiceNumber: u,
          createdAt: `2026-12-30T10:${String(u).padStart(2, '0')}:00.000Z`,
          paymentMode: 'cash',
          items: [{ productId: `p_u${u}`, name: `صنف ${u}`, qty: 1, price: 10 + u, cost: 5, lineTotal: 10 + u, lineProfit: 5 + u }],
          subtotal: 10 + u,
          discount: 0,
          total: 10 + u,
          totalCost: 5,
          netProfit: 5 + u,
          paidAmount: 10 + u,
          changeAmount: 0,
          cashierRole: u === 1 ? 'owner' : 'cashier',
        },
      ],
      shifts: [
        {
          id: `shift_u${u}`,
          openedAt: '2026-12-30T08:00:00.000Z',
          closedAt: `2026-12-30T${String(10 + u).padStart(2, '0')}:00:00.000Z`,
          openingCash: 100,
          cashSales: 10 + u,
          creditSales: 0,
          expectedCash: 110 + u,
          actualCash: 110 + u,
          variance: 0,
          note: '',
          closedBy: `مستخدم ${u}`,
        },
      ],
      nextInvoiceNumber: u + 1,
      receiptMeta: {
        shopName: 'متجر اختبار التعدد',
        phone: '0500000000',
        address: 'الرياض',
        footerNote: '',
        taxNumber: '',
        currency: '',
        template: '80mm',
        showQr: true,
      },
    };
    state = mergeLocalAndCloudState(state, cloud);
  }
  assert.equal(state.products.length, 10);
  assert.equal(state.sales.length, 10);
  assert.equal(state.shifts.length, 10);
  assert.equal(state.customers[0].payments.length, 10);
  assert.equal(state.nextInvoiceNumber, 11);
});

// =========================================================================
// 4. DATA INTEGRITY & CONFLICT HANDLING
// =========================================================================

test('[INTEGRITY][PASS] Incomplete cloud pull (truncatedCollections or empty) never deletes valid local records', () => {
  const local = makeBaseState({
    products: [{ id: 'p_keep', name: 'محفوظ', barcode: '111', category: 'عام', price: 5, cost: 2, stock: 10, minStock: 1, unit: 'حبة' }],
    sales: [
      {
        id: 's_keep',
        invoiceNumber: 55,
        createdAt: '2026-12-30T09:00:00.000Z',
        paymentMode: 'cash',
        items: [{ productId: 'p_keep', name: 'محفوظ', qty: 1, price: 5, cost: 2, lineTotal: 5, lineProfit: 3 }],
        subtotal: 5,
        discount: 0,
        total: 5,
        totalCost: 2,
        netProfit: 3,
        paidAmount: 5,
        changeAmount: 0,
        cashierRole: 'cashier',
      },
    ],
    nextInvoiceNumber: 56,
  });
  const merged = mergeLocalAndCloudState(local, {
    products: [],
    customers: [],
    sales: [],
    shifts: [],
    truncatedCollections: ['products', 'sales'],
    nextInvoiceNumber: 1,
    receiptMeta: {
      shopName: 'متجر',
      phone: '',
      address: '',
      footerNote: '',
      taxNumber: '',
      currency: '',
      template: '80mm',
      showQr: true,
    },
  });
  assert.equal(merged.products.length, 1);
  assert.equal(merged.sales.length, 1);
  assert.equal(merged.nextInvoiceNumber, 56);
});

test('[INTEGRITY][ACCEPTANCE] Concurrent offline sales of the same product preserve BOTH stock deductions (expected 5, not 7)', () => {
  // Initial stock = 10. Device A sells 2 -> stock 8 (10:00). Device B sells 3 -> stock 7 (10:01).
  const deviceALocal = makeBaseState({
    products: [{ id: 'p1', name: 'أرز', barcode: '1', category: 'عام', price: 10, cost: 5, stock: 8, minStock: 1, unit: 'كيس', updatedAt: '2026-12-30T10:00:00.000Z' }],
  });
  const cloudFromDeviceB: CloudPartialState = {
    products: [{ id: 'p1', name: 'أرز', barcode: '1', category: 'عام', price: 10, cost: 5, stock: 7, minStock: 1, unit: 'كيس', updatedAt: '2026-12-30T10:01:00.000Z' }],
    customers: [],
    sales: [],
    shifts: [],
    nextInvoiceNumber: 1,
    receiptMeta: { shopName: 'م', phone: '', address: '', footerNote: '', taxNumber: '', currency: '', template: '80mm', showQr: true },
  };
  const merged = mergeLocalAndCloudState(deviceALocal, cloudFromDeviceB);
  assert.equal(
    merged.products[0].stock,
    5,
    `CRITICAL: Stock delta lost! Expected 5 after concurrent sales (-2 and -3 from 10), got ${merged.products[0].stock} (last-write-wins overwrote Device A's deduction).`
  );
});

test('[INTEGRITY][ACCEPTANCE] Concurrent offline credit sales to the same customer preserve BOTH debt increases (expected 100, not 80)', () => {
  // Initial debt = 50. Device A adds +20 -> 70 (10:00). Device B adds +30 -> 80 (10:01).
  const deviceALocal = makeBaseState({
    customers: [{ id: 'c1', name: 'أحمد', phone: '05', debt: 70, creditLimit: 500, payments: [], updatedAt: '2026-12-30T10:00:00.000Z' }],
  });
  const cloudFromDeviceB: CloudPartialState = {
    products: [],
    customers: [{ id: 'c1', name: 'أحمد', phone: '05', debt: 80, creditLimit: 500, payments: [], updatedAt: '2026-12-30T10:01:00.000Z' }],
    sales: [],
    shifts: [],
    nextInvoiceNumber: 1,
    receiptMeta: { shopName: 'م', phone: '', address: '', footerNote: '', taxNumber: '', currency: '', template: '80mm', showQr: true },
  };
  const merged = mergeLocalAndCloudState(deviceALocal, cloudFromDeviceB);
  assert.equal(
    merged.customers[0].debt,
    100,
    `CRITICAL: Customer debt delta lost! Expected 100 after +20 and +30 from 50, got ${merged.customers[0].debt}.`
  );
});

test('[INTEGRITY][ACCEPTANCE] Simultaneous offline invoices from 2 devices never persist duplicate invoiceNumber values', () => {
  const deviceALocal = makeBaseState({
    sales: [
      {
        id: 'sale_devA',
        invoiceNumber: 1001,
        createdAt: '2026-12-30T10:00:00.000Z',
        paymentMode: 'cash',
        items: [{ productId: 'p1', name: 'أرز', qty: 1, price: 10, cost: 5, lineTotal: 10, lineProfit: 5 }],
        subtotal: 10,
        discount: 0,
        total: 10,
        totalCost: 5,
        netProfit: 5,
        paidAmount: 10,
        changeAmount: 0,
        cashierRole: 'cashier',
      },
    ],
    nextInvoiceNumber: 1002,
  });
  const cloudFromDeviceB: CloudPartialState = {
    products: [],
    customers: [],
    sales: [
      {
        id: 'sale_devB',
        invoiceNumber: 1001,
        createdAt: '2026-12-30T10:00:05.000Z',
        paymentMode: 'cash',
        items: [{ productId: 'p2', name: 'سكر', qty: 1, price: 4, cost: 2, lineTotal: 4, lineProfit: 2 }],
        subtotal: 4,
        discount: 0,
        total: 4,
        totalCost: 2,
        netProfit: 2,
        paidAmount: 4,
        changeAmount: 0,
        cashierRole: 'cashier',
      },
    ],
    shifts: [],
    nextInvoiceNumber: 1002,
    receiptMeta: { shopName: 'م', phone: '', address: '', footerNote: '', taxNumber: '', currency: '', template: '80mm', showQr: true },
  };
  const merged = mergeLocalAndCloudState(deviceALocal, cloudFromDeviceB);
  const invNumbers = merged.sales.map((s) => s.invoiceNumber);
  assert.equal(
    new Set(invNumbers).size,
    invNumbers.length,
    `CRITICAL: Duplicate invoiceNumber detected after merge: [${invNumbers.join(', ')}]. Two devices issuing offline invoices collide on #1001.`
  );
});

test('[INTEGRITY][ACCEPTANCE] Deleting a product on Device A does NOT resurrect when Device B syncs without local pendingDeletes', () => {
  // Device A deleted p_del and pushed delete to Firestore (cloud no longer contains p_del).
  // Device B still has p_del locally with no pendingDeletes tombstone.
  const deviceBLocal = makeBaseState({
    products: [{ id: 'p_del', name: 'محذوف من الجهاز أ', barcode: '999', category: 'عام', price: 5, cost: 2, stock: 10, minStock: 1, unit: 'حبة', updatedAt: '2026-12-30T09:00:00.000Z' }],
    pendingDeletes: undefined,
  });
  const cloudAfterDeviceADelete: CloudPartialState = {
    products: [],
    customers: [],
    sales: [],
    shifts: [],
    nextInvoiceNumber: 1,
    receiptMeta: { shopName: 'م', phone: '', address: '', footerNote: '', taxNumber: '', currency: '', template: '80mm', showQr: true },
  };
  const mergedOnDeviceB = mergeLocalAndCloudState(deviceBLocal, cloudAfterDeviceADelete);
  assert.equal(
    mergedOnDeviceB.products.some((p) => p.id === 'p_del'),
    false,
    'HIGH: Deleted product p_del was resurrected by Device B because no shared cloud tombstone collection exists (pendingDeletes is local-only).'
  );
});

// =========================================================================
// 5. CAPACITY & PERFORMANCE (1,000 PRODUCTS + 3,000 INVOICES + 100 CUSTOMERS)
// =========================================================================

test('[CAPACITY][PASS] SQLite persists & reloads 1,000 products + 3,000 invoices + 100 customers + 50 shifts accurately', async () => {
  const { products, customers, sales, shifts } = makeLargeDataset(1000, 3000, 100, 50);
  const fullState = makeBaseState({ products, customers, sales, shifts, nextInvoiceNumber: 3001 });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kpos-audit-cap-'));
  try {
    const db = new PosSqliteDatabase(tmpDir);
    await db.init();
    const t0 = performance.now();
    db.saveState(fullState);
    const saveMs = Math.round(performance.now() - t0);
    db.close();

    const dbSizeBytes = fs.statSync(db.getDbPath()).size;
    const db2 = new PosSqliteDatabase(tmpDir);
    await db2.init();
    const t1 = performance.now();
    const reloaded = db2.loadState();
    const loadMs = Math.round(performance.now() - t1);
    db2.close();

    assert.equal(reloaded.products.length, 1000);
    assert.equal(reloaded.sales.length, 3000);
    assert.equal(reloaded.customers.length, 100);
    assert.equal(reloaded.shifts.length, 50);
    assert.equal(reloaded.nextInvoiceNumber, 3001);

    // Performance & search sanity on 1,000 products
    const tSearch = performance.now();
    assert.equal(findProductsByBarcode(reloaded.products, '628100000999').length, 1);
    assert.ok(filterProducts(reloaded.products, '999', 'الكل').length >= 1);
    const searchMs = Number((performance.now() - tSearch).toFixed(2));

    console.log(
      `[METRICS] SQLite save=${saveMs}ms load=${loadMs}ms file=${(dbSizeBytes / 1024 / 1024).toFixed(2)}MB search=${searchMs}ms`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[CAPACITY][PASS] cloudSync payload builders & merge handle 4,150 records cleanly and stay within batch limits', () => {
  const { products, customers, sales, shifts } = makeLargeDataset(1000, 3000, 100, 50);
  const t0 = performance.now();
  const prodPayloads = products.map((p) => buildProductCloudPayload('uid_1', p));
  const custPayloads = customers.map((c) => buildCustomerCloudPayload('uid_1', c));
  const salePayloads = sales.map((s) => buildSaleCloudPayload('uid_1', s)).filter(Boolean);
  const shiftPayloads = shifts.map((sh) => buildShiftCloudPayload('uid_1', sh));
  const buildMs = Math.round(performance.now() - t0);

  assert.equal(prodPayloads.length, 1000);
  assert.equal(custPayloads.length, 100);
  assert.equal(salePayloads.length, 3000);
  assert.equal(shiftPayloads.length, 50);

  // Check Firestore 50-payment cap drops oldest 15 payments for cust_1 (65 -> 50)
  assert.equal(custPayloads[0].payments.length, 50);

  const localEmpty = makeBaseState();
  const t1 = performance.now();
  const merged = mergeLocalAndCloudState(localEmpty, {
    products,
    customers,
    sales,
    shifts,
    nextInvoiceNumber: 3001,
    receiptMeta: { shopName: 'م', phone: '', address: '', footerNote: '', taxNumber: '', currency: '', template: '80mm', showQr: true },
  });
  const mergeMs = Math.round(performance.now() - t1);

  assert.equal(merged.products.length, 1000);
  assert.equal(merged.sales.length, 3000);
  const batchCount = Math.ceil((1000 + 100 + 3000 + 50) / 400);
  console.log(`[METRICS] cloudSync build=${buildMs}ms merge=${mergeMs}ms batches(400)=${batchCount}`);
});

test('[CAPACITY][ACCEPTANCE] Serialized state (1,000 products + 3,000 invoices) fits safely under 5 MB server.ts & localStorage limit', () => {
  const { products, customers, sales, shifts } = makeLargeDataset(1000, 3000, 100, 50);
  const fullState = makeBaseState({ products, customers, sales, shifts, nextInvoiceNumber: 3001 });
  const bytes = Buffer.byteLength(JSON.stringify({ state: fullState }), 'utf8');
  const mb = bytes / (1024 * 1024);
  console.log(`[METRICS] JSON payload size (1000p + 3000s + 100c + 50sh) = ${mb.toFixed(2)} MB (${bytes} bytes)`);
  assert.ok(
    bytes <= 5 * 1024 * 1024,
    `CAPACITY: Payload is ${mb.toFixed(2)} MB — exceeds 5 MB express.json / desktop readBodyJson / browser localStorage quota.`
  );
});

test('[CAPACITY][ACCEPTANCE] 10 users performing 2 full cloud pulls/day stay within Firestore 50k free-tier daily read units', () => {
  const docsPerStore = 1000 + 100 + 3000 + 50 + 1; // 4,151 docs
  const dailyReads = docsPerStore * 10 * 2; // 10 devices × 2 full pulls/day
  console.log(`[METRICS] Estimated Firestore reads (10 users x 2 full pulls/day @ 4,151 docs) = ${dailyReads.toLocaleString()} reads/day`);
  assert.ok(
    dailyReads <= 50000,
    `CAPACITY/QUOTA: ${dailyReads.toLocaleString()} reads/day exceeds 50,000 free-tier read units because pullStoreFromCloud performs full collection scans instead of incremental delta sync.`
  );
});
