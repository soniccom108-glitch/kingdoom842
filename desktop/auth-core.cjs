const crypto = require('crypto');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Supports Latin letters, digits, dot, underscore, hyphen, and Arabic letters
const USERNAME_RE = /^[\p{L}\p{N}._-]{3,32}$/u;

function normalizeEmail(input) {
  if (typeof input !== 'string') return '';
  return input.trim().toLowerCase().slice(0, 120);
}

function normalizeUsername(input) {
  if (typeof input !== 'string') return '';
  return input.trim().toLowerCase().slice(0, 32);
}

function normalizeIdentifier(input) {
  if (typeof input !== 'string') return '';
  return input.trim().toLowerCase().slice(0, 120);
}

function isValidEmail(email) {
  return EMAIL_RE.test(email);
}

function isValidUsername(username) {
  return USERNAME_RE.test(username);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, record) {
  if (!record || typeof record.salt !== 'string' || typeof record.hash !== 'string') {
    return false;
  }
  try {
    const computed = crypto.scryptSync(String(password), record.salt, 64);
    const stored = Buffer.from(record.hash, 'hex');
    if (computed.length !== stored.length) return false;
    return crypto.timingSafeEqual(computed, stored);
  } catch {
    return false;
  }
}

function timingSafeStringEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sanitizeUser(user) {
  if (!user || typeof user !== 'object') return null;
  return {
    id: String(user.id),
    displayName: String(user.displayName || user.username || user.email || 'مستخدم'),
    username: user.username ? String(user.username) : '',
    email: user.email ? String(user.email) : '',
    role: user.role === 'owner' ? 'owner' : 'cashier',
    active: user.active !== false,
    createdAt: String(user.createdAt || new Date().toISOString()),
    lastLoginAt: user.lastLoginAt ? String(user.lastLoginAt) : null,
  };
}

function findUserByIdentifier(users, rawIdentifier) {
  const id = normalizeIdentifier(rawIdentifier);
  if (!id || !Array.isArray(users)) return null;
  return (
    users.find((u) => {
      const emailMatch = u.email && normalizeEmail(u.email) === id;
      const userMatch = u.username && normalizeUsername(u.username) === id;
      return Boolean(emailMatch || userMatch);
    }) || null
  );
}

function validateProfileFields({ displayName, email, username }, existingUsers = [], excludeUserId = null) {
  const cleanName = typeof displayName === 'string' ? displayName.trim().slice(0, 60) : '';
  const cleanEmail = normalizeEmail(email);
  const cleanUsername = normalizeUsername(username);

  if (!cleanEmail && !cleanUsername) {
    return {
      ok: false,
      error: 'يرجى إدخال البريد الإلكتروني أو اسم المستخدم على الأقل',
    };
  }
  if (cleanEmail && !isValidEmail(cleanEmail)) {
    return { ok: false, error: 'صيغة البريد الإلكتروني غير صحيحة' };
  }
  if (cleanUsername && !isValidUsername(cleanUsername)) {
    return {
      ok: false,
      error: 'اسم المستخدم يجب أن يكون 3–32 حرفاً أو رقماً بدون مسافات',
    };
  }

  for (const u of existingUsers) {
    if (excludeUserId && u.id === excludeUserId) continue;
    if (cleanEmail && u.email && normalizeEmail(u.email) === cleanEmail) {
      return { ok: false, error: 'هذا البريد الإلكتروني مستخدم في حساب آخر' };
    }
    if (cleanUsername && u.username && normalizeUsername(u.username) === cleanUsername) {
      return { ok: false, error: 'اسم المستخدم هذا مستخدم في حساب آخر' };
    }
  }

  return {
    ok: true,
    displayName: cleanName || cleanUsername || cleanEmail.split('@')[0],
    email: cleanEmail,
    username: cleanUsername,
  };
}

function validatePasswordPair(password, confirmPassword, minLen = 4) {
  const pw = typeof password === 'string' ? password : '';
  if (pw.length < minLen) {
    return { ok: false, error: `كلمة المرور يجب أن تكون ${minLen} أحرف أو أرقام على الأقل` };
  }
  if (typeof confirmPassword === 'string' && pw !== confirmPassword) {
    return { ok: false, error: 'كلمتا المرور غير متطابقتين' };
  }
  return { ok: true, password: pw };
}

function countActiveOwners(users) {
  if (!Array.isArray(users)) return 0;
  return users.filter((u) => u.role === 'owner' && u.active !== false).length;
}

/**
 * Simple in-memory login throttle to slow brute-force attempts per identifier.
 */
function createLoginThrottle({ maxAttempts = 8, windowMs = 5 * 60 * 1000, blockMs = 60 * 1000 } = {}) {
  const map = new Map();

  function check(key, now = Date.now()) {
    const k = normalizeIdentifier(key) || '__global__';
    const entry = map.get(k);
    if (!entry) return { allowed: true };
    if (entry.blockedUntil && entry.blockedUntil > now) {
      const waitSec = Math.ceil((entry.blockedUntil - now) / 1000);
      return { allowed: false, waitSec };
    }
    if (now - entry.firstAt > windowMs) {
      map.delete(k);
      return { allowed: true };
    }
    return { allowed: true };
  }

  function recordFailure(key, now = Date.now()) {
    const k = normalizeIdentifier(key) || '__global__';
    const entry = map.get(k);
    if (!entry || now - entry.firstAt > windowMs) {
      map.set(k, { count: 1, firstAt: now, blockedUntil: 0 });
      return;
    }
    entry.count += 1;
    if (entry.count >= maxAttempts) {
      entry.blockedUntil = now + blockMs;
    }
  }

  function clear(key) {
    const k = normalizeIdentifier(key) || '__global__';
    map.delete(k);
  }

  return { check, recordFailure, clear };
}

module.exports = {
  normalizeEmail,
  normalizeUsername,
  normalizeIdentifier,
  isValidEmail,
  isValidUsername,
  hashPassword,
  verifyPassword,
  timingSafeStringEqual,
  sanitizeUser,
  findUserByIdentifier,
  validateProfileFields,
  validatePasswordPair,
  countActiveOwners,
  createLoginThrottle,
};
