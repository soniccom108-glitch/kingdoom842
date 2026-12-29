const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PRIVATE_KEY_PATH = path.join(__dirname, 'vendor-private.pem');
const PUBLIC_KEY_PATH = path.resolve(__dirname, '..', 'desktop', 'license-public.pem');
const APP_CONFIG_PATH = path.resolve(__dirname, '..', 'desktop', 'app-config.json');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

fs.writeFileSync(PRIVATE_KEY_PATH, privateKey, { encoding: 'utf8', mode: 0o600 });
fs.writeFileSync(PUBLIC_KEY_PATH, publicKey, { encoding: 'utf8' });

// Also save the public key (NEVER the private key!) into desktop/app-config.json
let cfg = { supportWhatsapp: '', licenseServerUrl: '', licensePublicKey: '' };
if (fs.existsSync(APP_CONFIG_PATH)) {
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(APP_CONFIG_PATH, 'utf8')) };
  } catch {
    // keep defaults
  }
}
cfg.licensePublicKey = publicKey.trim();
fs.writeFileSync(APP_CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');

const spkiB64 = publicKey
  .replace('-----BEGIN PUBLIC KEY-----', '')
  .replace('-----END PUBLIC KEY-----', '')
  .replace(/\s+/g, '');

console.log('=== تم توليد مفاتيح التراخيص Ed25519 بنجاح ===');
console.log('المفتاح الخاص (سري جداً - لا ترفعه على GitHub أبداً):');
console.log('  ' + PRIVATE_KEY_PATH);
console.log('المفتاح العام (آمن للتضمين في التطبيق و GitHub):');
console.log('  ' + PUBLIC_KEY_PATH);
console.log('\nقيمة LICENSE_PUBLIC_KEY لوضعها في GitHub Secrets أو .env:');
console.log(spkiB64);
