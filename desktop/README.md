# Windows Desktop Packaging — Mamlakat Al-Ghadha POS v2.4.0

This project builds a **Windows 10/11 (x64) Desktop EXE** automatically on GitHub Actions while keeping the Arabic RTL UI unchanged.

## Download the EXE from GitHub Actions
1. Push changes to the `main` (or `master`) branch on GitHub.
2. Open the **Actions** tab in your GitHub repository.
3. Click the latest **Build Windows Desktop EXE** workflow run.
4. Scroll to **Artifacts** and download **`Mamlakat-Al-Ghadha-POS-Windows-x64`** (contains both the NSIS installer `Setup` and the `Portable` `.exe`).

## Included Native Bridges (`desktop/main.cjs`)
- **Offline Embedded Server:** Runs strictly on `127.0.0.1` (random free port) with loopback/Origin checks, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store` so Store Owner / Cashier authentication, offline Ed25519 licensing, and static assets work 100% offline.
- **Locked Vendor Panel:** Legacy vendor panel endpoints (`/api/auth/vendor*`, `/api/vendor*`) always return `403`. Customer licenses are activated strictly with offline Ed25519-signed keys.
- **SQLite (sql.js) Database v2:** Stored inside `%APPDATA%\MamlakatAlGhadhaPOS\` with additive schema migrations (`updated_at`, `currency_meta_json`), query indexes, startup `PRAGMA integrity_check`, automatic quarantine & recovery for corrupted files, and rotating backups (up to 10 snapshots via `pos:create-backup`, `pos:list-backups`, `pos:restore-backup`).
- **Hardware Device ID:** SHA-256 derived `MG-XXXX-XXXX` identifier from machine hardware metadata.
- **Printing & Arabic Thermal Support:** Supports Windows silent spooler (with dynamic receipt height so long receipts do not clip) and raw ESC/POS over LAN TCP (`desktop/escpos.cjs`) featuring pure-JS Arabic contextual shaping, Lam-Alef ligatures, RTL BiDi ordering, Windows-1256 encoding (`ESC t 22`), native Model 2 QR codes, dual-currency totals, and retry backoff.
- **USB/HID Barcode Scanners:** Supported globally inside the POS tab.
- **Sandboxed Navigation & Popups:** Blocks arbitrary navigation and popups; allows only `https://wa.me` externally and sandboxed Google/Firebase Auth popup origins (`accounts.google.com`, `*.firebaseapp.com`, `*.web.app`).

## Optional Public Configuration (GitHub Secrets / Vars)
- `LICENSE_PUBLIC_KEY` (Secret): Base64/PEM Ed25519 public key used to verify offline activation codes.
- `SUPPORT_WHATSAPP` (Var or Secret): Digits-only WhatsApp number for support links.
- `LICENSE_SERVER_URL` (Var or Secret): Optional HTTPS license server endpoint.

> Never commit private signing keys (`vendor-keygen/`). Keep the Ed25519 private key strictly offline.

## Local Windows Build (Optional)
```bash
npm install --legacy-peer-deps
npx eslint firestore.rules
npx tsx --test src/utils/posMath.test.ts src/utils/currency.test.ts src/utils/cloudSync.test.ts firestore.rules.test.ts
node --test desktop/license-crypto.test.cjs desktop/auth-core.test.cjs desktop/database.test.cjs desktop/escpos.test.cjs
npm run lint
npm run build
npm install --legacy-peer-deps --no-save electron@33 electron-builder@25 rcedit@3
npx electron-builder --win --x64 --config electron-builder.yml --publish never
```
