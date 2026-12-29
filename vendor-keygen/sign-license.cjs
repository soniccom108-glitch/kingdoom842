const fs = require('fs');
const path = require('path');
const { signLicenseCode } = require('../desktop/license-crypto.cjs');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return '';
  return process.argv[idx + 1];
}

const deviceId = getArg('--device');
const plan = getArg('--plan') || 'yearly';
const customerName = getArg('--customer') || '';
const daysRaw = getArg('--days');
const days = daysRaw ? Number(daysRaw) : undefined;
const keyPath = getArg('--key') || path.join(__dirname, 'vendor-private.pem');

if (!deviceId) {
  console.log('الاستخدام:');
  console.log('  node vendor-keygen/sign-license.cjs --device MG-XXXX-XXXX --plan yearly --customer "اسم المحل"');
  console.log('الباقات المتاحة: weekly | monthly | yearly | lifetime');
  console.log('يمكن أيضاً تحديد عدد أيام مخصص باستخدام: --days 90');
  process.exit(1);
}

if (!fs.existsSync(keyPath)) {
  console.error(`لم يتم العثور على المفتاح الخاص: ${keyPath}`);
  console.error('شغّل أولاً: node vendor-keygen/generate-keys.cjs');
  process.exit(1);
}

const privateKeyPem = fs.readFileSync(keyPath, 'utf8');
const { code, payload } = signLicenseCode({
  deviceId,
  plan,
  customerName,
  days,
  privateKeyPem,
});

console.log('\n=== كود التفعيل الموقّع (جاهز للإرسال للعميل عبر واتساب) ===');
console.log(code);
console.log('\nالتفاصيل:');
console.log(`- معرّف الجهاز: ${payload.d}`);
console.log(`- الباقة: ${payload.p}`);
console.log(`- العميل: ${payload.n || 'غير محدد'}`);
console.log(`- تاريخ الانتهاء: ${payload.e || 'مدى الحياة'}`);
