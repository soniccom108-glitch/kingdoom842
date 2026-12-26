# Windows Desktop Packaging — Mamlakat Al-Ghadha POS v2.4

This project builds a **Windows 10/11 (x64) Desktop EXE** automatically on GitHub Actions while keeping the exact Arabic RTL UI unchanged.

## Download the EXE from GitHub Actions
1. Push changes to the `main` branch on GitHub.
2. Open the **Actions** (الإجراءات) tab in your GitHub repository.
3. Click the latest **Build Windows Desktop EXE** workflow run.
4. Scroll to **Artifacts** and download **`Mamlakat-Al-Ghadha-POS-Windows-x64`** (contains both the NSIS installer `Setup` and the `Portable` `.exe`).

## Included Native Bridges (`desktop/main.cjs`)
- **Offline Embedded Server:** Runs strictly on `127.0.0.1` (random free port) so Store Owner auth, Vendor licensing, and static assets work 100% offline with zero external server required.
- **AppData Storage:** Atomic JSON storage inside `%APPDATA%\MamlakatAlGhadhaPOS\`.
- **Hardware Device ID:** SHA-256 derived `MG-XXXX-XXXX` identifier from machine hardware metadata.
- **Printing:** Windows Spooler bridge sized for `80mm`, `58mm`, and `A4` templates.
- **USB/HID Barcode Scanners:** Supported globally inside `#tab-pos`.

## Local Windows Build (Optional)
```bash
npm install
npm run build
npm install --no-save electron@33 electron-builder@25
npx electron-builder --win --x64 --config electron-builder.yml --publish never
```
