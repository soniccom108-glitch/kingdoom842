const crypto = require('crypto');

const LICENSE_PREFIX = 'MGP1';
const VALID_PLANS = new Set(['weekly', 'monthly', 'yearly', 'lifetime']);
const PLAN_DAYS = {
  weekly: 7,
  monthly: 30,
  yearly: 365,
  lifetime: null,
};

const MAX_CLOCK_ROLLBACK_MS = 48 * 60 * 60 * 1000; // 48 hours tolerance

function normalizeDeviceId(input) {
  if (typeof input !== 'string') return '';
  return input.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40);
}

function isValidPlanId(plan) {
  return typeof plan === 'string' && VALID_PLANS.has(plan);
}

/**
 * Accepts either a full SPKI PEM string (with \n or escaped \\n) or a raw Base64 SPKI DER string.
 * Returns a Node KeyObject for Ed25519 verification, or null if empty/invalid.
 */
function parsePublicKey(publicKeyInput) {
  if (typeof publicKeyInput !== 'string') return null;
  const trimmed = publicKeyInput.replace(/\\n/g, '\n').trim();
  if (!trimmed) return null;

  try {
    if (trimmed.includes('BEGIN PUBLIC KEY')) {
      const keyObj = crypto.createPublicKey(trimmed);
      return keyObj.asymmetricKeyType === 'ed25519' ? keyObj : null;
    }
    const cleanB64 = trimmed.replace(/\s+/g, '');
    const der = Buffer.from(cleanB64, 'base64');
    if (der.length === 0) return null;
    const keyObj = crypto.createPublicKey({
      key: der,
      format: 'der',
      type: 'spki',
    });
    return keyObj.asymmetricKeyType === 'ed25519' ? keyObj : null;
  } catch {
    return null;
  }
}

function parsePrivateKey(privateKeyPem) {
  if (typeof privateKeyPem !== 'string') return null;
  const trimmed = privateKeyPem.replace(/\\n/g, '\n').trim();
  if (!trimmed) return null;
  try {
    const keyObj = crypto.createPrivateKey(trimmed);
    return keyObj.asymmetricKeyType === 'ed25519' ? keyObj : null;
  } catch {
    return null;
  }
}

/**
 * Signs an offline license code using the owner's Ed25519 private key.
 * Format: MGP1.<payload_b64url>.<ed25519_sig_b64url>
 */
function signLicenseCode({
  deviceId,
  plan,
  customerName = '',
  days,
  privateKeyPem,
  issuedAt = new Date().toISOString(),
  id = `L-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
}) {
  const normalizedDevice = normalizeDeviceId(deviceId);
  if (!normalizedDevice || normalizedDevice.length < 4) {
    throw new Error('معرّف الجهاز غير صالح');
  }
  if (!isValidPlanId(plan)) {
    throw new Error('نوع الباقة غير صالح');
  }
  const privateKey = parsePrivateKey(privateKeyPem);
  if (!privateKey) {
    throw new Error('المفتاح الخاص Ed25519 غير صالح');
  }

  const effectiveDays =
    plan === 'lifetime'
      ? null
      : typeof days === 'number' && Number.isFinite(days) && days > 0
      ? Math.round(days)
      : PLAN_DAYS[plan];

  const issuedMs = Date.parse(issuedAt);
  if (Number.isNaN(issuedMs)) {
    throw new Error('تاريخ الإصدار غير صالح');
  }

  const expiresAt =
    effectiveDays === null
      ? null
      : new Date(issuedMs + effectiveDays * 24 * 60 * 60 * 1000).toISOString();

  const payload = {
    v: 1,
    d: normalizedDevice,
    p: plan,
    n: String(customerName || '').trim().slice(0, 80),
    i: new Date(issuedMs).toISOString(),
    e: expiresAt,
    id: String(id).trim().slice(0, 24),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigBuf = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKey);
  const sigB64 = sigBuf.toString('base64url');

  return {
    code: `${LICENSE_PREFIX}.${payloadB64}.${sigB64}`,
    payload,
  };
}

/**
 * Verifies a signed Ed25519 license code strictly offline using ONLY the public key.
 * Never modifies state and never falls back to unsigned codes.
 */
function verifySignedLicense({
  code,
  expectedDeviceId,
  publicKeyInput,
  nowMs = Date.now(),
  lastVerifiedAtMs = 0,
}) {
  const publicKey = parsePublicKey(publicKeyInput);
  if (!publicKey) {
    return {
      ok: false,
      httpStatus: 503,
      status: 'trial',
      error: 'لم يتم ضبط المفتاح العام للتراخيص في هذه النسخة بعد. يرجى التواصل مع مالك التطبيق.',
    };
  }

  if (typeof code !== 'string') {
    return {
      ok: false,
      httpStatus: 400,
      status: 'trial',
      error: 'يرجى إدخال كود التفعيل الموقّع',
    };
  }

  const trimmedCode = code.trim().replace(/\s+/g, '');
  const parts = trimmedCode.split('.');
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) {
    return {
      ok: false,
      httpStatus: 400,
      status: 'trial',
      error: 'صيغة كود التفعيل غير صحيحة (يجب أن يبدأ بـ MGP1.)',
    };
  }

  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    return {
      ok: false,
      httpStatus: 400,
      status: 'trial',
      error: 'كود التفعيل ناقص أو تالف',
    };
  }

  let sigBuf;
  try {
    sigBuf = Buffer.from(sigB64, 'base64url');
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      status: 'trial',
      error: 'توقيع كود التفعيل غير صالح',
    };
  }

  if (sigBuf.length !== 64) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'trial',
      error: 'كود التفعيل غير صالح أو تم التلاعب به',
    };
  }

  const isSigValid = crypto.verify(
    null,
    Buffer.from(payloadB64, 'utf8'),
    publicKey,
    sigBuf
  );
  if (!isSigValid) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'trial',
      error: 'التوقيع الرقمي غير صحيح — الكود غير صادر من مالك التطبيق أو تم تعديله',
    };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      status: 'trial',
      error: 'تعذر قراءة بيانات كود التفعيل',
    };
  }

  if (!payload || payload.v !== 1 || !isValidPlanId(payload.p)) {
    return {
      ok: false,
      httpStatus: 400,
      status: 'trial',
      error: 'بيانات كود التفعيل غير مدعومة',
    };
  }

  const normalizedExpected = normalizeDeviceId(expectedDeviceId);
  const normalizedTokenDevice = normalizeDeviceId(payload.d);
  if (!normalizedExpected || normalizedTokenDevice !== normalizedExpected) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'trial',
      error: 'هذا الكود مخصّص لمعرّف جهاز آخر ولا يعمل على هذا الجهاز',
    };
  }

  let expiresAt = null;
  if (payload.p === 'lifetime') {
    if (payload.e !== null && payload.e !== undefined) {
      return {
        ok: false,
        httpStatus: 400,
        status: 'trial',
        error: 'بيانات تاريخ انتهاء الترخيص غير صالحة',
      };
    }
  } else {
    if (typeof payload.e !== 'string') {
      return {
        ok: false,
        httpStatus: 400,
        status: 'trial',
        error: 'تاريخ انتهاء الترخيص مفقود',
      };
    }
    const expMs = Date.parse(payload.e);
    if (Number.isNaN(expMs)) {
      return {
        ok: false,
        httpStatus: 400,
        status: 'trial',
        error: 'تاريخ انتهاء الترخيص غير صالح',
      };
    }
    expiresAt = new Date(expMs).toISOString();

    const effectiveNowMs =
      typeof lastVerifiedAtMs === 'number' && lastVerifiedAtMs > nowMs + MAX_CLOCK_ROLLBACK_MS
        ? lastVerifiedAtMs
        : nowMs;

    if (expMs <= effectiveNowMs) {
      return {
        ok: false,
        httpStatus: 403,
        status: 'expired',
        license: {
          status: 'expired',
          plan: payload.p,
          expiresAt,
          code: trimmedCode,
          customerName: typeof payload.n === 'string' ? payload.n : '',
        },
        error: 'انتهت صلاحية هذا الترخيص، يرجى التواصل للتجديد',
      };
    }
  }

  return {
    ok: true,
    httpStatus: 200,
    status: 'active',
    license: {
      status: 'active',
      plan: payload.p,
      expiresAt,
      code: trimmedCode,
      customerName: typeof payload.n === 'string' ? payload.n : '',
      id: typeof payload.id === 'string' ? payload.id : '',
      issuedAt: typeof payload.i === 'string' ? payload.i : '',
    },
  };
}

module.exports = {
  LICENSE_PREFIX,
  PLAN_DAYS,
  normalizeDeviceId,
  isValidPlanId,
  parsePublicKey,
  parsePrivateKey,
  signLicenseCode,
  verifySignedLicense,
};
