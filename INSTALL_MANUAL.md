# Dragon DevDesk — User Installation Manual

Dragon DevDesk runs locally on your **Linux** PC, **Windows** PC (on `http://localhost:9999`), and **Android** phone (`.apk`), connecting directly to your Firebase Auth & Firestore database (`isurukarunarathna2050@gmail.com`) without needing an external online web server URL.

---

## Before You Begin (Firebase Checklist)

1. **Desktop (`localhost:9999`)**: In Firebase Console -> **Authentication -> Settings -> Authorized domains**, confirm `localhost` is listed (enabled by default).
2. **Android APK (`com.dragon.devdesk`)**: Register the Android app in Firebase Console with your SHA-1 fingerprint and place `google-services.json` inside `android/app/` (steps detailed in Section 3 below).

---

## 1. Linux Installation Manual

### Option A: Packaged AppImage or `.deb` Installer (Recommended)

1. **Download the Linux release** from GitHub Actions (`dragon-devdesk-linux` artifact) or build locally:
   ```bash
   npm install
   npm run desktop:build:linux
   ```
   Output files are created in `release/` (`*.AppImage` and `*.deb`).
2. **If installing via `.deb` (Ubuntu / Debian / Linux Mint)**:
   ```bash
   sudo apt install ./release/dragon-devdesk_*.deb
   ```
   This installs **Dragon DevDesk** into your Applications menu automatically.
3. **If running via `.AppImage` (Any Linux distro)**:
   ```bash
   chmod +x release/Dragon-DevDesk-*.AppImage
   ./release/Dragon-DevDesk-*.AppImage
   ```
   *(If Ubuntu 22.04/24.04 shows a FUSE or sandbox error, install `libfuse2` or run with `--no-sandbox`.)*

### Option B: Local Desktop Icon Installer (Port `9999`, From Source)

1. Ensure **Node.js 22+** and **npm** are installed.
2. In the project folder, run:
   ```bash
   npm install
   bash scripts/install-desktop-linux.sh
   ```
3. This builds the app and creates a clickable **Dragon DevDesk** desktop icon at `~/Desktop/Dragon DevDesk.desktop` and in `~/.local/share/applications/`.
4. **GNOME / Ubuntu Note**: On first launch from the Desktop, right-click `Dragon DevDesk.desktop` -> click **Allow Launching**.

### First Launch & Sign-In (Linux)
1. Double-click the **Dragon DevDesk** desktop icon.
2. The desktop window opens automatically connected to `http://localhost:9999`.
3. Click **Continue with Google** -> your default Linux browser opens `http://localhost:9999/desktop-auth` -> sign in with `isurukarunarathna2050@gmail.com` -> close the browser tab and your desktop window unlocks automatically.

### Linux Troubleshooting
- **Port 9999 busy**: Check if another app is using port 9999 (`ss -tulpn | grep 9999`) and close it before launching.
- **Desktop icon doesn't open on double-click**: Run `chmod +x ~/Desktop/"Dragon DevDesk.desktop"` and select **Allow Launching** in the right-click menu.

---

## 2. Windows Installation Manual

### Option A: Windows `.exe` Installer (Recommended)

1. **Download `Dragon-DevDesk-Setup-*.exe`** from GitHub Actions (`dragon-devdesk-windows` artifact) or build locally on Windows:
   ```cmd
   npm install
   npm run desktop:build:win
   ```
2. **Run the `.exe` installer**:
   - If Windows SmartScreen appears, click **More info** -> **Run anyway**.
   - Complete the setup wizard. It automatically creates the **Dragon DevDesk** Desktop Icon and Start Menu shortcut.

### Option B: Local Desktop Icon Installer (Port `9999`, From Source)

1. Ensure **Node.js 22+** is installed (`node -v`).
2. Open **Command Prompt** or **PowerShell** in the project folder and run `npm install`.
3. Double-click `scripts\install-desktop-windows.bat` (or run it from terminal).
4. The script builds the app and creates **Dragon DevDesk** shortcuts on your **Desktop** and **Start Menu**, launching silently on `http://localhost:9999` without keeping a console window open.

### First Launch & Sign-In (Windows)
1. Double-click the **Dragon DevDesk** icon on your Windows Desktop.
2. The native desktop window starts its embedded local server on `http://localhost:9999`.
3. Click **Continue with Google** -> Chrome or Edge opens `http://localhost:9999/desktop-auth` -> sign in with `isurukarunarathna2050@gmail.com` -> return to the desktop window.

### Windows Troubleshooting
- **Windows Defender Firewall prompt**: Allow access on Private networks if prompted for local loopback (`127.0.0.1:9999`).
- **Port 9999 already in use**: Check in PowerShell with `netstat -ano | findstr :9999` and close the conflicting process.

---

## 3. Android APK Installation Manual

### Step 1: One-Time Firebase Android Registration (Required for Google Sign-In)

1. Open **Firebase Console -> Project Settings -> Your apps -> Add app -> Android**.
2. Enter Android Package Name: `com.dragon.devdesk`.
3. Generate your **SHA-1** fingerprint:
   - **On Linux/macOS**:
     ```bash
     cd android && ./gradlew signingReport
     ```
   - **On Windows**:
     ```cmd
     cd android && gradlew.bat signingReport
     ```
   - Or from your debug keystore directly:
     ```bash
     keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
     ```
4. Copy the **SHA-1** value into Firebase Console -> **Save**, then download **`google-services.json`**.
5. Place `google-services.json` into **`android/app/google-services.json`** (or for GitHub Actions CI builds, base64-encode it and save as a repository secret named `GOOGLE_SERVICES_JSON_BASE64`).

### Step 2: Build or Download the `.apk`

- **Option A — Automated GitHub Actions Build**:
  1. Push your repository to GitHub (with optional `GOOGLE_SERVICES_JSON_BASE64` secret configured).
  2. Open the **Actions** tab -> select **Build Desktop & Android Releases** -> download **`dragon-devdesk-android-apk`** (`app-debug.apk`).
- **Option B — Local Gradle / Android Studio Build**:
  ```bash
  npm install
  npm run android:sync
  cd android
  ./gradlew assembleDebug
  ```
  *(On Windows use `gradlew.bat assembleDebug`.)*
  Your APK is generated at `android/app/build/outputs/apk/debug/app-debug.apk`.

### Step 3: Install APK on Your Android Phone

1. Copy `app-debug.apk` to your Android phone (via USB cable, Google Drive, or local share).
2. Tap `app-debug.apk` in your phone's **Files** app.
3. If Android asks for permission, tap **Settings -> Allow from this source** (Install unknown apps), then tap **Install**.

### Step 4: Launch & Sync
1. Tap the **Dragon DevDesk** icon on your Android home screen.
2. Tap **Continue with Google** -> choose `isurukarunarathna2050@gmail.com` from the native Android Google Account picker.
3. Your tasks, calendar, invoices, advances, and LKR finances sync live with your Linux and Windows desktops via Firebase.

### Android Troubleshooting
- **Sign-In Error 10 / `DEVELOPER_ERROR`**: Your APK signing keystore SHA-1 is missing or does not match Firebase Console -> re-run `signingReport`, add the SHA-1 to Firebase Console, re-download `google-services.json`, and rebuild the APK.
- **Offline Usage**: Cached workspace data remains readable when offline and resumes Firebase sync automatically once mobile data or Wi-Fi reconnects.
