const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  signLicenseCode,
  verifySignedLicense,
  normalizeDeviceId,
} = require('./license-crypto.cjs');

function makeKeyPair() {
  return crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

test('signs and verifies valid monthly, yearly, and lifetime licenses offline', () => {
  const { publicKey, privateKey } = makeKeyPair();
  const nowMs = Date.parse('2026-12-29T12:00:00.000Z');
  const issuedAt = new Date(nowMs).toISOString();

  for (const plan of ['weekly', 'monthly', 'yearly', 'lifetime']) {
    const { code } = signLicenseCode({
      deviceId: 'mg-1234-abcd',
      plan,
      customerName: 'سوبرماركت النور',
      privateKeyPem: privateKey,
      issuedAt,
    });

    assert.ok(code.startsWith('MGP1.'));
    const res = verifySignedLicense({
      code,
      expectedDeviceId: 'MG-1234-ABCD',
      publicKeyInput: publicKey,
      nowMs: nowMs + 1000,
    });
    assert.equal(res.ok, true);
    assert.equal(res.license.status, 'active');
    assert.equal(res.license.plan, plan);
    assert.equal(res.license.customerName, 'سوبرماركت النور');
    if (plan === 'lifetime') {
      assert.equal(res.license.expiresAt, null);
    } else {
      assert.ok(Date.parse(res.license.expiresAt) > nowMs);
    }
  }
});

test('accepts raw base64 SPKI public key as well as full PEM', () => {
  const { publicKey, privateKey } = makeKeyPair();
  const spkiB64 = publicKey
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s+/g, '');

  const { code } = signLicenseCode({
    deviceId: 'MG-AA11-BB22',
    plan: 'yearly',
    privateKeyPem: privateKey,
  });

  const res = verifySignedLicense({
    code,
    expectedDeviceId: 'MG-AA11-BB22',
    publicKeyInput: spkiB64,
  });
  assert.equal(res.ok, true);
});

test('rejects license bound to a different device ID', () => {
  const { publicKey, privateKey } = makeKeyPair();
  const { code } = signLicenseCode({
    deviceId: 'MG-AAAA-1111',
    plan: 'lifetime',
    privateKeyPem: privateKey,
  });

  const res = verifySignedLicense({
    code,
    expectedDeviceId: 'MG-BBBB-2222',
    publicKeyInput: publicKey,
  });
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 403);
});

test('rejects tampered payload (plan upgrade attempt)', () => {
  const { publicKey, privateKey } = makeKeyPair();
  const { code } = signLicenseCode({
    deviceId: 'MG-AAAA-1111',
    plan: 'monthly',
    privateKeyPem: privateKey,
  });

  const [prefix, payloadB64, sigB64] = code.split('.');
  const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  decoded.p = 'lifetime';
  decoded.e = null;
  const tamperedB64 = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
  const forged = `${prefix}.${tamperedB64}.${sigB64}`;

  const res = verifySignedLicense({
    code: forged,
    expectedDeviceId: 'MG-AAAA-1111',
    publicKeyInput: publicKey,
  });
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 403);
});

test('rejects license signed by a different private key', () => {
  const ownerKeys = makeKeyPair();
  const attackerKeys = makeKeyPair();

  const { code } = signLicenseCode({
    deviceId: 'MG-AAAA-1111',
    plan: 'lifetime',
    privateKeyPem: attackerKeys.privateKey,
  });

  const res = verifySignedLicense({
    code,
    expectedDeviceId: 'MG-AAAA-1111',
    publicKeyInput: ownerKeys.publicKey,
  });
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 403);
});

test('rejects expired licenses and clock rollback beyond 48h', () => {
  const { publicKey, privateKey } = makeKeyPair();
  const issuedMs = Date.parse('2026-01-01T00:00:00.000Z');
  const { code } = signLicenseCode({
    deviceId: 'MG-CCCC-3333',
    plan: 'weekly',
    privateKeyPem: privateKey,
    issuedAt: new Date(issuedMs).toISOString(),
  });

  // Expired normally
  const expiredRes = verifySignedLicense({
    code,
    expectedDeviceId: 'MG-CCCC-3333',
    publicKeyInput: publicKey,
    nowMs: issuedMs + 8 * 86400000,
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.status, 'expired');

  // Clock rolled back to day 1 after system already saw day 10
  const rollbackRes = verifySignedLicense({
    code,
    expectedDeviceId: 'MG-CCCC-3333',
    publicKeyInput: publicKey,
    nowMs: issuedMs + 1 * 86400000,
    lastVerifiedAtMs: issuedMs + 10 * 86400000,
  });
  assert.equal(rollbackRes.ok, false);
  assert.equal(rollbackRes.status, 'expired');
});

test('rejects legacy unsigned codes and missing public key safely', () => {
  const { publicKey } = makeKeyPair();

  const legacyRes = verifySignedLicense({
    code: 'MG-Y-1234-ABCD-5678',
    expectedDeviceId: 'MG-1234-ABCD',
    publicKeyInput: publicKey,
  });
  assert.equal(legacyRes.ok, false);

  const noKeyRes = verifySignedLicense({
    code: 'MGP1.abc.def',
    expectedDeviceId: 'MG-1234-ABCD',
    publicKeyInput: '',
  });
  assert.equal(noKeyRes.ok, false);
  assert.equal(noKeyRes.httpStatus, 503);
});

test('normalizeDeviceId strips unsafe chars and uppercases', () => {
  assert.equal(normalizeDeviceId('  mg-ab12_cd34! '), 'MG-AB12CD34');
});
