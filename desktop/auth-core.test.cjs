const test = require('node:test');
const assert = require('node:assert/strict');
const {
  hashPassword,
  verifyPassword,
  sanitizeUser,
  findUserByIdentifier,
  validateProfileFields,
  validatePasswordPair,
  countActiveOwners,
  createLoginThrottle,
} = require('./auth-core.cjs');

test('hashPassword and verifyPassword work securely with unique salts', () => {
  const h1 = hashPassword('Secret123!');
  const h2 = hashPassword('Secret123!');
  assert.notEqual(h1.salt, h2.salt);
  assert.notEqual(h1.hash, h2.hash);
  assert.equal(verifyPassword('Secret123!', h1), true);
  assert.equal(verifyPassword('WrongPass', h1), false);
});

test('validateProfileFields supports email only, username only, or both and enforces uniqueness', () => {
  const existing = [
    { id: 'u1', email: 'owner@shop.com', username: 'admin' },
  ];

  assert.equal(validateProfileFields({ displayName: 'علي', email: 'Ali@Example.com', username: '' }, existing).ok, true);
  assert.equal(validateProfileFields({ displayName: 'سارة', email: '', username: 'sara_cashier' }, existing).ok, true);
  assert.equal(validateProfileFields({ displayName: 'خالد', email: '', username: 'خالد1' }, existing).ok, true);
  assert.equal(validateProfileFields({ displayName: 'بدون', email: '', username: '' }, existing).ok, false);
  assert.equal(validateProfileFields({ displayName: 'سيئ', email: 'not-an-email', username: '' }, existing).ok, false);
  assert.equal(validateProfileFields({ displayName: 'مكرر', email: 'OWNER@shop.com', username: '' }, existing).ok, false);
  assert.equal(validateProfileFields({ displayName: 'مكرر', email: '', username: 'ADMIN' }, existing).ok, false);
  assert.equal(validateProfileFields({ displayName: 'تعديل نفسه', email: 'owner@shop.com', username: 'admin' }, existing, 'u1').ok, true);
});

test('findUserByIdentifier matches email or username case-insensitively', () => {
  const users = [
    { id: 'u1', email: 'ahmad@test.com', username: 'ahmad_pos', password: hashPassword('123456') },
  ];
  assert.equal(findUserByIdentifier(users, 'AHMAD@TEST.COM').id, 'u1');
  assert.equal(findUserByIdentifier(users, '  Ahmad_Pos ').id, 'u1');
  assert.equal(findUserByIdentifier(users, 'nobody'), null);
});

test('sanitizeUser strips password salt and hash completely', () => {
  const clean = sanitizeUser({
    id: 'u1',
    displayName: 'أحمد',
    email: 'a@b.com',
    username: 'ahmad',
    role: 'owner',
    active: true,
    password: { salt: 'abc', hash: 'def' },
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal('password' in clean, false);
  assert.equal(clean.role, 'owner');
});

test('validatePasswordPair enforces minimum length and matching confirmation', () => {
  assert.equal(validatePasswordPair('123', '123', 4).ok, false);
  assert.equal(validatePasswordPair('123456', '654321', 6).ok, false);
  assert.equal(validatePasswordPair('123456', '123456', 6).ok, true);
});

test('countActiveOwners counts only active owners', () => {
  const users = [
    { role: 'owner', active: true },
    { role: 'owner', active: false },
    { role: 'cashier', active: true },
  ];
  assert.equal(countActiveOwners(users), 1);
});

test('login throttle blocks repeated failures and resets on clear', () => {
  const throttle = createLoginThrottle({ maxAttempts: 3, windowMs: 60000, blockMs: 30000 });
  throttle.recordFailure('user@test.com', 1000);
  throttle.recordFailure('user@test.com', 2000);
  assert.equal(throttle.check('user@test.com', 2500).allowed, true);
  throttle.recordFailure('user@test.com', 3000);
  assert.equal(throttle.check('user@test.com', 4000).allowed, false);
  throttle.clear('user@test.com');
  assert.equal(throttle.check('user@test.com', 4000).allowed, true);
});
