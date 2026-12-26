# Complete Handoff Guide — Mamlakat Al-Ghadha POS (Windows Desktop)

**CRITICAL INSTRUCTION FOR GOOGLE AI STUDIO:**
Target **Windows Desktop** (NOT Android/Mobile). Do **NOT** redesign the UI, do **NOT** create a generic WinUI/Fluent/WPF layout, and do **NOT** change the visual structure. Wrap and preserve the exact UI, colors, RTL layout, typography, and component hierarchy of `index.html` (e.g., via **Electron**, **Tauri**, or **WebView2** with native bridges for local SQLite, ESC/POS USB/Serial/Network thermal printing, USB/HID barcode scanners, and server-backed license verification).

---

## 1. Project Summary & Identity
* **App Name:** Mamlakat Al-Ghadha POS (`v2.4`)
* **Category:** Offline-first Point of Sale (POS) for supermarkets, grocery stores, and food markets
* **Language & Direction:** Arabic (`RTL`) with `Cairo` Google Font
* **Primary Platform:** Windows Desktop (`EXE / MSIX` installer for Windows 10/11, x64)
* **Source of Truth for UI/UX:** `index.html` (must look identical to the prototype)

---

## 2. Exact Visual System (Must Match `index.html`)
* **Font:** `Cairo` (weights 400, 600, 700, 800), `dir="rtl"`
* **Top Sticky Header:**
  * Left/Start: Secret 8-tap logo button (`btn-accent`, rounded-xl) + title `مملكة الغذاء POS` + clickable `v2.4` pill + 3 badges (`أوفلاين`, license status, `دور: كاشير` / `دور: مالك المحل`).
  * Right/End: `🔐 تبديل صلاحية المحل` button + theme toggle button (`☀️ فاتح` / `🌙 داكن`).
  * Navigation tabs bar right below header: `🛒 الكاشير`, `📦 المخزون والديون`, `🧾 قوالب الفاتورة`, `📊 الأرباح والورديات`, `💎 الباقات والتفعيل`, and hidden `👑 لوحة مالك التطبيق` (unlocked only via 8 taps + vendor login).
* **Dark Theme (`data-theme="dark"`):**
  * `--bg-app: #0D0E12`
  * `--bg-surface: #171920`
  * `--bg-surface-hover: #1E212B`
  * `--bg-input: #111319`
  * `--border-color: #2A2E39`
  * `--text-primary: #F8FAFC`
  * `--text-secondary: #94A3B8`
  * `--accent: #D4AF37` (gold)
  * `--success: #10B981`
  * `--danger: #EF4444`
  * `--warning: #F59E0B`
* **Light Theme (`data-theme="light"`):**
  * `--bg-app: #F4F6F9`
  * `--bg-surface: #FFFFFF`
  * `--bg-surface-hover: #F8FAFC`
  * `--bg-input: #F1F5F9`
  * `--border-color: #E2E8F0`
  * `--text-primary: #0F172A`
  * `--text-secondary: #64748B`
  * `--accent: #0F766E` (teal)
  * `--success: #16A34A`
  * `--danger: #DC2626`
  * `--warning: #EA580C`
* **Rule:** Keep identical button/icon positions, card radii (`rounded-2xl`), and borders in both themes.

---

## 3. Core Modules & Features (Preserve Exact Flows)
1. **POS (`#tab-pos`):**
   * 12-column desktop grid (`8` cols products + search/barcode/cash-credit pills + category pills; `4` cols sticky cart with subtotal, discount, total, paid amount, change calculation, and checkout).
2. **Inventory & Debts (`#tab-inventory`):**
   * Product table (hide cost, edit price, and CSV import for cashiers; allow CSV export).
   * Customer debts cards with credit limit, over-limit badge, partial payment, and WhatsApp statement link.
3. **Receipt Templates & Customizer (`#tab-receipt`):**
   * Templates: `80mm`, `58mm`, `A4`.
   * Live preview with editable shop name, text logo or uploaded image logo, phone, address, footer note, QR toggle, and print action.
4. **Reports, Shifts & Logs (`#tab-reports`):**
   * Locked for cashiers; visible for Store Owner.
   * KPI cards (Sales, Net Profit, Margin %, Cash Drawer), shift handover reconciliation, JSON backup/restore, expiry/low-stock alerts, Audit Log, and profit-by-item table.
5. **Plans & Activation (`#tab-plans`):**
   * 4 pricing cards: Weekly `$5`, Monthly `$15`, Yearly `$120` (highlighted), Lifetime `$250–$300`.
   * Device ID display + copy, activation code input, and WhatsApp request button.

---

## 4. Roles & Security (Two Separate Boundaries)
1. **Store-Level Roles (Cashier ↔ Store Owner):**
   * Switching to Store Owner requires **a single password set by the customer** (first-time setup + confirm, later verification, and change option).
   * Cashier: sell & print only (no cost price, no profit reports, no price editing).
2. **App Vendor Panel (`#tab-vendor`):**
   * Triggered by **8 taps** on the logo or `v2.4` badge within 3 seconds, then vendor login (`owner` / `2026` in prototype; move auth & code generation to backend in production).
   * Generate codes tied to `Device ID`, extend `+30 days`, revoke, and share via WhatsApp.

---

## 5. Native Windows Bridges (Without Changing UI)
* **Storage:** Replace `localStorage` persistence with a local **SQLite** database in `AppData` (via Electron/Tauri/WebView2 IPC) while keeping the exact same state shape and JSON backup/restore.
* **Printing:** Connect receipt print actions to Windows spooler / **ESC/POS USB, Serial (COM), & Network** thermal printing (`80mm` / `58mm`) + silent `A4/PDF` printing.
* **Barcode:** Support **USB/HID keyboard-wedge barcode scanners** globally in `#tab-pos` (fast enter-terminated scans without requiring manual focus).
* **Hardware Device ID:** Derive `Device ID` from Windows machine/BIOS/volume identifiers (hashed) and verify activation codes against your backend API while keeping the exact `#tab-plans` and `#tab-vendor` UI.

---

## 6. Copy-Paste Prompt for Google AI Studio
> "Build a Windows Desktop application (EXE/MSIX installer) using Electron, Tauri, or WebView2 that keeps `index.html` as the EXACT visual UI without redesigning it into WinUI/Fluent/WPF. Preserve the RTL Cairo layout, Dark Luxury (`#0D0E12` / `#D4AF37`) and Clean Daylight (`#F4F6F9` / `#0F766E`) themes, all 6 tabs, the single-password Store Owner toggle, and the 8-tap Vendor Panel. Wire local SQLite storage in AppData, ESC/POS USB/Network 80mm/58mm thermal printing + A4 PDF printing, global USB/HID barcode scanner support, and backend license verification."