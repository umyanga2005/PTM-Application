<div align="center">
  <img src="public/assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png" alt="Dragon DevDesk Emblem" width="140" />

  <h1>Dragon DevDesk</h1>
  <p><strong>Personal Task, Time Tracking, Quotation, Calendar &amp; LKR Finance Workspace</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Version-1.0.0-d97706?style=for-the-badge" alt="Version 1.0.0" />
    <img src="https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android%20%7C%20PWA-0f172a?style=for-the-badge" alt="Platforms" />
    <img src="https://img.shields.io/badge/Currency-LKR%20Billing-059669?style=for-the-badge" alt="LKR Billing" />
    <img src="https://img.shields.io/badge/Sync-Firebase%20Firestore%20(14%20Collections)-0284c7?style=for-the-badge" alt="Firebase Firestore" />
  </p>
</div>

---

**Dragon DevDesk** is a cross-platform developer workspace built for freelance engineers and product builders who manage multiple client systems, track billable engineering time, issue LKR quotations and invoices, monitor cash flow, and back up workspace history securely.

Every record syncs live across **Windows**, **macOS**, **Linux**, **Android**, and **Web (PWA)** over Firebase Firestore with offline local caching and strict single-owner Google Sign-In enforcement.

---

## Cross-Platform Parity & Live Sync

All desktop, mobile, and browser clients share the exact same **14-collection Firebase Firestore** schema and feature set:

| Platform | Packaging | Local Runtime | Auth Method | Live Sync & Offline Cache | Auto-Updater |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Windows 10/11** | NSIS Installer (`.exe`) | Electron on `localhost:9999` | System Browser OAuth (`127.0.0.1:9999`) | 14 Collections + IndexedDB | Private GitHub Branch + PAT |
| **macOS (Apple Silicon & Intel)** | Universal `.dmg` & `.zip` | Electron on `localhost:9999` | System Browser OAuth (`127.0.0.1:9999`) | 14 Collections + IndexedDB | Private GitHub Branch + PAT |
| **Linux** | `.AppImage` & `.deb` | Electron on `localhost:9999` | System Browser OAuth (`127.0.0.1:9999`) | 14 Collections + IndexedDB | Private GitHub Branch + PAT |
| **Android** | Capacitor APK (`com.dragon.devdesk`) | Native WebView + Capacitor | Native Google Play Services | 14 Collections + IndexedDB | In-App APK Installer (`AppUpdaterPlugin`) |
| **Web / PWA** | Vite + Service Worker | Browser (`:3000` / Hosting) | Firebase Google Popup/Redirect | 14 Collections + IndexedDB | Service Worker Auto-Update |

---

## Key Capabilities in v1.0.0

### 1. Tasks, Projects & Deadline Calendar
- Group tasks under color-coded client projects with priority tags (`Low`, `Medium`, `High`, `Urgent`), agreed LKR rates, descriptions, notes, and audit trails.
- Support for **Recurring Tasks** (`Daily`, `Weekly`, `Monthly` with optional end date) that automatically schedule the next cycle upon completion.
- Interactive **Monthly Deadline Calendar** with quick-add task creation directly on any day.

### 2. Time Tracking & Hourly LKR Billing
- **Live Persistent Stopwatch**: Start, pause, resume, or save sessions from the global stopwatch bar or directly via the quick **Play** action on any task row or drawer. Runs locally with zero per-second Firestore writes.
- **Manual Time Logs & Rates**: Log historical hours per project and task with optional hourly `LKR/hr` rates and billable status.
- **Direct Billing Conversion**: Turn unbilled tracked sessions or completed tasks into **Quotations** or **Draft Invoices**.

### 3. Quotation Generator (`QT-YYYY-NNN`)
- Create itemized LKR quotations with client details, validity windows, discounts, taxes, and status tracking (`Draft`, `Sent`, `Accepted`, `Declined`, `Expired`, `Converted`).
- Export clean **A4 PDF Quotations** via `jsPDF`.
- **One-Click Invoice Conversion**: Atomically generate a linked Draft Invoice from any quotation without re-typing line items.

### 4. LKR Invoicing, Split Advances & Automatic Payment Reminders
- Build numbered LKR invoices (`INV-YYYY-NNN`), record direct invoice payments, track operational expenses, and allocate client advances across multiple open invoices with balance validation.
- **Automatic Overdue Payment Reminders**: Invoices past their due date with unpaid balances trigger an in-app **Overdue Reminders** dashboard banner, optional desktop/browser notifications, `3d` / `7d` snooze controls, and one-click copyable polite LKR client reminder messages.

### 5. Monthly Financial Analytics
- Interactive SVG **Monthly Financial Performance** chart comparing **Invoiced**, **Cash Received**, **Expenses**, and **Net Cash Profit** (`6 Months`, `12 Months`, or `All Time`).
- Expense category distribution and live collection rate KPIs.

### 6. Zero-Knowledge Encrypted Backups & Restore Points (`AES-256-GCM`)
- Configure scheduled automatic backups (**Off**, **Daily**, or **Weekly**) in **Finance -> Backups & Export**.
- Data is encrypted client-side using **PBKDF2-HMAC-SHA256** (150,000 iterations) and **AES-256-GCM** before creating cloud restore points (`encryptedBackups`, rolling 10 auto snapshots) or exporting `.ddenc` backup files.
- **Your passphrase never leaves your device** — it is stored strictly in local browser/app storage and never written to Firestore.
- Also supports plain JSON full snapshots and CSV exports.

### 7. Private Git-Branch Auto-Updater
- Pulls packaged builds directly from your private GitHub repository branch (`umyanga2005/PTM-Application` `@ main`, configurable in **Settings**) using GitHub Actions artifacts without requiring public GitHub Releases.
- GitHub Personal Access Tokens are encrypted locally via Electron `safeStorage` (OS Keychain / DPAPI / Secret Service) on desktop or stored locally in the Android APK.

---

## Tech Stack

- **Frontend**: React 19, TypeScript 7, Tailwind CSS v4, Lucide Icons, `jsPDF`
- **Desktop**: Electron 45 + Express loopback bridge (`127.0.0.1:9999`), `electron-builder` (NSIS, Universal macOS DMG/ZIP, AppImage, DEB)
- **Mobile**: Capacitor 8 Android (`com.dragon.devdesk`) + native `AppUpdaterPlugin.java` + `@capacitor-firebase/authentication`
- **Backend / Sync**: Firebase Authentication (Google Sign-In, strict owner whitelist) + Cloud Firestore (14 collections + hardened `firestore.rules`)

---

## Local Development & Building

```bash
# 1. Install dependencies
npm install

# 2. Run web development server (port 3000)
npm run dev

# 3. Launch Desktop App locally on port 9999
npm run desktop:start

# 4. Build Desktop Installers (into release/)
npm run desktop:build:linux   # .AppImage & .deb
npm run desktop:build:win     # Windows Setup .exe
npm run desktop:build:mac     # Universal macOS .dmg & .zip

# 5. Regenerate Web, PWA, Desktop & Android Emblem Icons
npm run icons:generate

# 6. Build & Sync Capacitor Android APK Project
npm run android:sync
cd android && ./gradlew assembleDebug
```

---

## Firebase & GitHub Actions Setup

### Firebase Configuration
1. Ensure Google Sign-In is enabled in **Firebase Console -> Authentication -> Sign-in method**.
2. Add `localhost` and `127.0.0.1` under **Authentication -> Settings -> Authorized domains** for desktop sign-in.
3. For Android APK native sign-in, register `com.dragon.devdesk` with your keystore SHA-1/SHA-256 fingerprints and place `google-services.json` at `android/app/google-services.json`.
4. Deploy `firestore.rules` (validated with `@firebase/eslint-plugin-security-rules`) to enforce strict owner-only access across all 14 collections.

### Automated CI/CD (`.github/workflows/release-builds.yml`)
Every push to `main` or `master` (or tagged `v*`) automatically builds:
- `dragon-devdesk-linux` (`.AppImage`, `.deb`)
- `dragon-devdesk-windows` (`.exe`)
- `dragon-devdesk-macos` (Universal `.dmg`, `.zip`)
- `dragon-devdesk-android-apk` (`Dragon-DevDesk-Android.apk`)

Optional GitHub Repository Secrets for Android CI builds:
- `GOOGLE_SERVICES_JSON_BASE64`: Base64-encoded `google-services.json` for native Android Firebase Auth.
- `ANDROID_KEYSTORE_BASE64`: Base64-encoded persistent debug keystore so in-place APK updates keep the same signature.

---

<p align="center">
  <sub>Built and maintained for personal developer productivity &amp; LKR client operations · Dragon DevDesk v1.0.0</sub>
</p>
