# Windows Desktop Packaging — Mamlakat Al-Ghadha POS v2.4

This folder wraps the **exact web UI (`dist/`)** as a Windows 10/11 desktop app using **Electron** without redesigning any screen.

## Quick Build Steps (on Windows)
1. Install dependencies in the project root:
   ```bash
   npm install
   npm install --save-dev electron electron-builder
   ```
2. Build the web UI:
   ```bash
   npm run build
   ```
3. Add `"main": "desktop/main.cjs"` and an `electron-builder` NSIS/MSIX target to your local packaging config, then run:
   ```bash
   npx electron-builder --win nsis
   ```

## What `desktop/main.cjs` Wires Automatically
- **AppData Storage:** Atomic JSON storage inside `%APPDATA%\MamlakatAlGhadhaPOS\pos-state.json` (ready to swap to `better-sqlite3` with identical IPC methods `pos:load-state` / `pos:save-state`).
- **Hardware Device ID:** SHA-256 derived `MG-XXXX-XXXX` identifier from machine host/CPU/RAM metadata.
- **Printing:** Direct Windows Spooler bridge sized for `80mm`, `58mm`, and `A4` templates.
- **USB/HID Barcode Scanners:** Already supported globally inside `#tab-pos` via keyboard-wedge detection.
