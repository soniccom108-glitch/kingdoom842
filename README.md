# KINGDOM POS — Mamlakat Al-Ghadha POS (`مملكة الغذاء POS`) v2.4.0

Offline-first Arabic (`RTL`) supermarket Point of Sale web application with a Windows 10/11 (x64) Electron desktop wrapper, SQLite (`sql.js`) local persistence, optional Firebase Firestore cloud sync, dual-currency billing, RFC 4180 CSV import/export, and Arabic thermal ESC/POS printing.

## Architecture Overview
- **Frontend (`src/`):** React 19 + TypeScript + Vite + Tailwind CSS v4, Arabic `RTL` layout with bundled `@fontsource/cairo` font and Dark/Light themes.
  - `src/components/PosTab.tsx` — Barcode scanning (`BarcodeWedgeDetector`), cart, discount/payment handling, dual-currency display.
  - `src/components/InventoryTab.tsx` — Stock management, expiry/low-stock alerts, CSV import/export.
  - `src/components/CustomersTab.tsx` — Credit customers, limits, debt payments.
  - `src/components/ReportsTab.tsx` — KPIs (discount-reconciled profit by item), shift handover reconciliation, audit logs.
  - `src/components/ReceiptTab.tsx` — Receipt templates (`80mm`, `58mm`, `A4`), configurable dual currency & exchange rate, thermal printer settings.
  - `src/utils/currency.ts` — Safe rounding, exchange-rate conversion, and historical invoice currency snapshots.
  - `src/utils/posMath.ts` — Cart totals, KPI aggregation, shift math, RFC 4180 CSV parser & formula-safe exporter.
  - `src/utils/cloudSync.ts` — Cursor-paginated Firestore sync, non-destructive conflict merge (`updatedAt` last-write-wins), retry backoff, explicit `pendingDeletes` tracking.
- **Web Dev/Preview Server (`server.ts`):** Express + Vite middleware for local/web runtime with multi-user `scryptSync` auth, session revocation (`tokenVersion`), brute-force throttling, mutex-protected initial owner registration, and atomic JSON storage.
- **Desktop Wrapper (`desktop/`):**
  - `desktop/main.cjs` & `desktop/preload.cjs` — Electron 33 hardened runtime (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), embedded `127.0.0.1` API server, backup/restore IPC, Windows silent printing & ESC/POS bridge.
  - `desktop/database.cjs` — `sql.js` SQLite database (schema v2), lossless additive migrations, query indexes, corruption quarantine & backup recovery, rotating backups.
  - `desktop/escpos.cjs` — Pure-JS Arabic shaping (contextual forms + Lam-Alef ligatures), BiDi RTL reordering, Windows-1256 encoding, native ESC/POS QR codes, strict LAN host validation, TCP retries.
  - `desktop/auth-core.cjs` & `desktop/license-crypto.cjs` — Shared password hashing/verification, rate limiting, and Ed25519 offline license verification.

## Installation & Local Development
```bash
npm install --legacy-peer-deps
npm run dev
```
The server runs on port `3000`. Configure environment variables via `.env.example` (never commit secrets).

## Firebase Setup & Cloud Sync
1. Provision or attach a Firebase project with Firestore and Google Sign-In enabled.
2. Place client config in `firebase-applet-config.json` (including `firestoreDatabaseId` when using a named database).
3. Validate and deploy security rules:
   ```bash
   npx eslint firestore.rules
   ```
   Deploy `firestore.rules` to your Firebase project via Firebase CLI (`firebase deploy --only firestore:rules`) or your project console.
4. Notes on sync behavior:
   - Missing local records **never** trigger cloud deletion. Deletions are propagated only when explicitly recorded in `pendingDeletes`.
   - Cursor pagination uses `where('ownerId', '==', uid)` + `orderBy(documentId())` + `startAfter(...)` (covered by Firestore's automatic `(ownerId, __name__)` index).
   - Dual-currency fields on `Store` and `Sale` are optional so legacy documents remain readable without migration.

## Database Backup & Restoration
- **Desktop (SQLite):** Automatic rotating snapshots (`MAX_BACKUPS = 10`) are stored inside `%APPDATA%\MamlakatAlGhadhaPOS\backups\`. On startup, `PRAGMA integrity_check` verifies the database; if corrupted, it is quarantined as `*.corrupt.<timestamp>.bak` and restored from the latest valid backup.
- **In-App JSON Export/Import:** Use the backup/restore actions to export or import full store state as JSON. Restores validate structure and preserve the local `deviceId`.

## Currency & Exchange Rate Management
- Configure the primary currency symbol, decimals, optional secondary currency, secondary decimals, and exchange rate under the **الفاتورة / الطابعة** tab (**العملات وسعر الصرف**).
- No currency is hardcoded as primary. Each completed sale snapshots its currency, decimals, exchange rate, and converted amounts so historical invoices never change when rates are updated.

## Authentication & Security
- Multi-user accounts support email or username login with `scryptSync` password hashing, `timingSafeEqual` comparison, and login attempt throttling (including legacy owner login).
- Changing or resetting a password, deactivating a user, or changing a role increments `tokenVersion` and immediately revokes old tokens.
- Legacy vendor panel routes (`/api/auth/vendor*`, `/api/vendor*`) are permanently locked (`403`).

## Testing & Verification
```bash
npx eslint firestore.rules
npx tsx --test src/utils/posMath.test.ts src/utils/currency.test.ts src/utils/cloudSync.test.ts firestore.rules.test.ts
node --test desktop/license-crypto.test.cjs desktop/auth-core.test.cjs desktop/database.test.cjs desktop/escpos.test.cjs
npm run lint
npm run build
```

## Windows EXE Build & Release
- Push to `main` or `master` (or trigger `workflow_dispatch`) to run `.github/workflows/build-windows.yml`.
- The workflow lints Firestore rules, runs all automated tests, type-checks, builds the Vite bundle, and packages Windows x64 NSIS Installer + Portable `.exe` artifacts via Electron Builder.
- See `desktop/README.md` for optional GitHub Secrets/Vars (`LICENSE_PUBLIC_KEY`, `SUPPORT_WHATSAPP`, `LICENSE_SERVER_URL`).
