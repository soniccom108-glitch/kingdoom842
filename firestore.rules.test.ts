import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Static contract verification for firestore.rules against the Dirty Dozen security spec.
 * (Emulator-based rules execution can run when @firebase/rules-unit-testing + JVM are installed.)
 */
const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const rulesText = fs.readFileSync(fs.existsSync(rulesPath) ? rulesPath : draftPath, 'utf8');

test('Default deny catch-all exists and rules_version is 2', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('All collections from firebase-blueprint.json have explicit match blocks', () => {
  for (const col of [
    'match /stores/{storeId}',
    'match /products/{productId}',
    'match /customers/{customerId}',
    'match /sales/{saleId}',
    'match /shifts/{shiftId}',
    'match /refunds/{refundId}',
  ]) {
    assert.ok(rulesText.includes(col), `Missing rule block for ${col}`);
  }
});

test('Verified email, Master Gate, validation helpers, and immutable fields are enforced', () => {
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /function parentStoreExists\(storeId\)/);
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rulesText, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly/);
  assert.match(rulesText, /isValidId\(storeId\)/);
  assert.match(rulesText, /isValidStore\(incoming\(\)\)/);
  assert.match(rulesText, /isValidProduct\(incoming\(\)\)/);
  assert.match(rulesText, /isValidCustomer\(incoming\(\)\)/);
  assert.match(rulesText, /isValidSale\(incoming\(\)\)/);
  assert.match(rulesText, /isValidShift\(incoming\(\)\)/);
});

test('No blanket signed-in reads or list queries exist', () => {
  assert.doesNotMatch(rulesText, /allow\s+(read|list|get)\s*:\s*if\s+isSignedIn\(\)\s*;/);
});

test('Arrays are bounded with size limits and first-element type checks', () => {
  assert.match(rulesText, /data\.payments\.size\(\) <= 50/);
  assert.match(rulesText, /data\.payments\[0\] is map/);
  assert.match(rulesText, /data\.items\.size\(\) <= 200/);
  assert.match(rulesText, /data\.items\[0\] is map/);
});

test('Optional dual-currency fields are allowlisted and bounded on Store and Sale', () => {
  assert.match(rulesText, /\(!\('primaryDecimals' in data\) \|\| isValidNumberRange\(data\.primaryDecimals, 0, 4\)\)/);
  assert.match(rulesText, /\(!\('secondaryCurrency' in data\) \|\| \(data\.secondaryCurrency is string && data\.secondaryCurrency\.size\(\) <= 12\)\)/);
  assert.match(rulesText, /\(!\('exchangeRate' in data\) \|\| isValidNumberRange\(data\.exchangeRate, 0\.000001, 1000000000\)\)/);
  assert.match(rulesText, /\(!\('showDualCurrency' in data\) \|\| data\.showDualCurrency is bool\)/);
  assert.match(rulesText, /\(!\('secondaryTotal' in data\) \|\| isValidNumberRange\(data\.secondaryTotal, 0, 1000000000000\)\)/);
  assert.match(rulesText, /match \/sales\/\{saleId\}[\s\S]*allow update: if false;/);
  assert.match(rulesText, /match \/shifts\/\{shiftId\}[\s\S]*allow update: if false;/);
});

test('Refunds subcollection is immutable, owner-scoped, and binds saleId to refundId', () => {
  assert.match(rulesText, /function isValidRefund\(data\)/);
  assert.match(rulesText, /match \/refunds\/\{refundId\}[\s\S]*incoming\(\)\.saleId == refundId/);
  assert.match(rulesText, /match \/refunds\/\{refundId\}[\s\S]*allow update: if false;/);
  assert.match(rulesText, /match \/refunds\/\{refundId\}[\s\S]*allow delete: if false;/);
});

test('Store currency allows unconfigured empty string without forcing USD or $', () => {
  assert.match(rulesText, /data\.currency is string && data\.currency\.size\(\) <= 12/);
  assert.doesNotMatch(rulesText, /data\.currency\.size\(\) >= 1/);
});

