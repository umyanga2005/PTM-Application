const { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const express = require('express');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRemoteJWKSet, jwtVerify } = require('jose');

const DEFAULT_GITHUB_REPO = 'umyanga2005/PTM-Application';

const DESKTOP_PORT = Number(process.env.DRAGON_DESKTOP_PORT || process.env.PORT || 9999);
const DESKTOP_DEV_URL = process.env.DRAGON_DESKTOP_DEV_URL || '';
const ALLOWED_EMAIL = 'isurukarunarathna2050@gmail.com';
const AUTH_SESSION_TTL_MS = 5 * 60 * 1000;

let mainWindow = null;
let embeddedServer = null;

function resolveAssetPath(...segments) {
  return path.join(__dirname, '..', ...segments);
}

function getAppIconPath() {
  const winIco = resolveAssetPath('build', 'icon.ico');
  const pngIcon = resolveAssetPath('build', 'icon.png');
  const fallbackPng = resolveAssetPath('public', 'pwa-512x512.png');
  if (process.platform === 'win32' && fs.existsSync(winIco)) return winIco;
  if (fs.existsSync(pngIcon)) return pngIcon;
  return fallbackPng;
}

async function waitForHealth(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const resp = await fetch(`${url}/api/health`);
      if (resp.ok) return true;
    } catch {
      // retry until timeout
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function startEmbeddedDesktopServer() {
  return new Promise((resolve, reject) => {
    const firebaseConfigPath = resolveAssetPath('firebase-applet-config.json');
    const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
    const FIREBASE_JWKS = createRemoteJWKSet(
      new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
    );

    const authSessions = new Map();
    const cleanup = () => {
      const now = Date.now();
      for (const [k, v] of authSessions.entries()) {
        if (now - v.createdAt > AUTH_SESSION_TTL_MS) authSessions.delete(k);
      }
    };

    const isLoopback = (req) => {
      const ip = req.ip || req.socket.remoteAddress || '';
      return (
        ip === '127.0.0.1' ||
        ip === '::1' ||
        ip === '::ffff:127.0.0.1' ||
        req.hostname === 'localhost' ||
        req.hostname === '127.0.0.1'
      );
    };

    const expressApp = express();
    expressApp.set('trust proxy', true);
    expressApp.use(express.json({ limit: '5mb' }));

    expressApp.get('/api/health', (_req, res) => {
      res.json({ ok: true, app: 'Dragon DevDesk', port: DESKTOP_PORT, mode: 'electron' });
    });

    expressApp.get('/api/config', (_req, res) => {
      res.json({
        app: 'Dragon DevDesk',
        allowedEmail: ALLOWED_EMAIL,
        firebaseProjectId: firebaseConfig.projectId,
        port: DESKTOP_PORT,
      });
    });

    expressApp.post('/api/verify-session', async (req, res) => {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      }
      const token = authHeader.slice(7).trim();
      try {
        const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
          issuer: `https://securetoken.google.com/${firebaseConfig.projectId}`,
          audience: firebaseConfig.projectId,
        });
        const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
        const provider = payload.firebase?.sign_in_provider;
        if (payload.email_verified !== true || email !== ALLOWED_EMAIL || provider !== 'google.com') {
          return res.status(403).json({ error: `Access denied for ${email || 'unknown account'}.` });
        }
        return res.json({ verified: true, user: { uid: String(payload.sub || ''), email } });
      } catch (err) {
        return res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid token' });
      }
    });

    expressApp.post('/api/desktop-auth/start', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ error: 'Loopback only.' });
      cleanup();
      const state = crypto.randomUUID();
      authSessions.set(state, { createdAt: Date.now(), ready: false, idToken: null, accessToken: null });
      return res.json({ state });
    });

    expressApp.post('/api/desktop-auth/complete', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ error: 'Loopback only.' });
      cleanup();
      const { state, idToken, accessToken } = req.body || {};
      if (!state || !authSessions.has(state)) {
        return res.status(400).json({ error: 'Invalid or expired desktop auth session.' });
      }
      if (!idToken && !accessToken) {
        return res.status(400).json({ error: 'Missing OAuth credentials.' });
      }
      authSessions.set(state, {
        createdAt: Date.now(),
        ready: true,
        idToken: typeof idToken === 'string' ? idToken : null,
        accessToken: typeof accessToken === 'string' ? accessToken : null,
      });
      return res.json({ ok: true });
    });

    expressApp.get('/api/desktop-auth/result', (req, res) => {
      if (!isLoopback(req)) return res.status(403).json({ error: 'Loopback only.' });
      cleanup();
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const session = authSessions.get(state);
      if (!session) return res.status(404).json({ ready: false, error: 'Session not found.' });
      if (!session.ready) return res.json({ ready: false });
      authSessions.delete(state);
      return res.json({ ready: true, idToken: session.idToken, accessToken: session.accessToken });
    });

    const distPath = resolveAssetPath('dist');
    if (!fs.existsSync(path.join(distPath, 'index.html'))) {
      reject(new Error('Built web bundle (dist/index.html) is missing. Run "npm run build" first.'));
      return;
    }

    expressApp.use(express.static(distPath));
    expressApp.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });

    const server = http.createServer(expressApp);
    server.on('error', async (err) => {
      if (err.code === 'EADDRINUSE') {
        try {
          const resp = await fetch(`http://127.0.0.1:${DESKTOP_PORT}/api/health`);
          const body = await resp.json();
          if (resp.ok && body?.app === 'Dragon DevDesk') {
            resolve(null);
            return;
          }
        } catch {
          // occupied by another application
        }
      }
      reject(err);
    });

    server.listen(DESKTOP_PORT, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

function createMainWindow(targetUrl) {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 380,
    minHeight: 620,
    title: 'Dragon DevDesk',
    icon: getAppIconPath(),
    backgroundColor: '#0B1120',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://localhost:${DESKTOP_PORT}`) || url.startsWith(`http://127.0.0.1:${DESKTOP_PORT}`)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(targetUrl);
}

ipcMain.handle('desktop-google-auth', async () => {
  const baseUrl = `http://localhost:${DESKTOP_PORT}`;
  const startResp = await fetch(`${baseUrl}/api/desktop-auth/start`, { method: 'POST' });
  if (!startResp.ok) {
    return { error: 'Could not initialize local desktop authentication session.' };
  }
  const { state } = await startResp.json();
  await shell.openExternal(`${baseUrl}/desktop-auth?state=${encodeURIComponent(state)}`);

  const deadline = Date.now() + 3 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 450));
    try {
      const pollResp = await fetch(
        `${baseUrl}/api/desktop-auth/result?state=${encodeURIComponent(state)}`
      );
      if (pollResp.status === 404) {
        return { error: 'Authentication session expired. Please try again.' };
      }
      const data = await pollResp.json();
      if (data.ready) {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
        return { idToken: data.idToken, accessToken: data.accessToken };
      }
    } catch {
      // keep polling until deadline
    }
  }
  return { error: 'Google Sign-In timed out. Please try again.' };
});

function getUpdaterConfigPath() {
  return path.join(app.getPath('userData'), 'github-updater-config.json');
}

function isValidGithubRepo(repo) {
  return typeof repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim());
}

function maskToken(token) {
  if (!token || typeof token !== 'string') return '';
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 4)}••••${token.slice(-4)}`;
}

function isAllowedGithubDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'api.github.com' ||
      host === 'github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

function readRawUpdaterConfig() {
  const cfgPath = getUpdaterConfigPath();
  const fallback = {
    repo: DEFAULT_GITHUB_REPO,
    includePrereleases: false,
    tokenCipher: null,
    tokenPlain: null,
    tokenEncrypted: false,
  };
  try {
    if (!fs.existsSync(cfgPath)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return {
      repo: isValidGithubRepo(parsed.repo) ? parsed.repo.trim() : DEFAULT_GITHUB_REPO,
      includePrereleases: Boolean(parsed.includePrereleases),
      tokenCipher: typeof parsed.tokenCipher === 'string' ? parsed.tokenCipher : null,
      tokenPlain: typeof parsed.tokenPlain === 'string' ? parsed.tokenPlain : null,
      tokenEncrypted: Boolean(parsed.tokenEncrypted),
    };
  } catch {
    return fallback;
  }
}

function decryptStoredToken(cfg) {
  if (cfg.tokenCipher && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(cfg.tokenCipher, 'base64'));
    } catch {
      return '';
    }
  }
  return cfg.tokenPlain || '';
}

function writeUpdaterConfig(nextRepo, includePrereleases, nextToken) {
  const existing = readRawUpdaterConfig();
  const repo = isValidGithubRepo(nextRepo) ? nextRepo.trim() : existing.repo;
  const resolvedToken =
    typeof nextToken === 'string'
      ? nextToken.trim()
      : decryptStoredToken(existing);

  let tokenCipher = null;
  let tokenPlain = null;
  let tokenEncrypted = false;

  if (resolvedToken) {
    if (safeStorage.isEncryptionAvailable()) {
      tokenCipher = safeStorage.encryptString(resolvedToken).toString('base64');
      tokenEncrypted = true;
    } else {
      tokenPlain = resolvedToken;
      tokenEncrypted = false;
    }
  }

  const payload = {
    repo,
    includePrereleases: Boolean(includePrereleases),
    tokenCipher,
    tokenPlain,
    tokenEncrypted,
  };
  const cfgPath = getUpdaterConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });

  return {
    repo,
    includePrereleases: payload.includePrereleases,
    hasToken: Boolean(resolvedToken),
    maskedToken: maskToken(resolvedToken),
    storageKind: safeStorage.isEncryptionAvailable() ? 'keychain' : 'local-file',
  };
}

function getSafeUpdateSettings() {
  const cfg = readRawUpdaterConfig();
  const token = decryptStoredToken(cfg);
  return {
    repo: cfg.repo,
    includePrereleases: cfg.includePrereleases,
    hasToken: Boolean(token),
    maskedToken: maskToken(token),
    storageKind: safeStorage.isEncryptionAvailable() ? 'keychain' : 'local-file',
  };
}

function buildGithubHeaders(token, accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Dragon-DevDesk-Updater',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function pickDesktopReleaseAsset(assets) {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const lower = (a) => String(a.name || '').toLowerCase();

  if (process.platform === 'win32') {
    return (
      assets.find((a) => lower(a).endsWith('.exe') && lower(a).includes('setup')) ||
      assets.find((a) => lower(a).endsWith('.exe')) ||
      null
    );
  }

  if (process.platform === 'linux') {
    if (process.env.APPIMAGE) {
      return (
        assets.find((a) => lower(a).endsWith('.appimage')) ||
        assets.find((a) => lower(a).endsWith('.deb')) ||
        null
      );
    }
    return (
      assets.find((a) => lower(a).endsWith('.deb')) ||
      assets.find((a) => lower(a).endsWith('.appimage')) ||
      null
    );
  }

  return null;
}

function emitUpdateProgress(progress) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop-updater-progress', progress);
  }
}

ipcMain.on('desktop-get-app-version', (event) => {
  event.returnValue = app.getVersion();
});

ipcMain.handle('desktop-updater-get-settings', () => {
  return getSafeUpdateSettings();
});

ipcMain.handle('desktop-updater-save-settings', (_event, payload) => {
  const repo = typeof payload?.repo === 'string' ? payload.repo.trim() : DEFAULT_GITHUB_REPO;
  if (!isValidGithubRepo(repo)) {
    throw new Error('Repository must use owner/repo format (for example: umyanga2005/PTM-Application).');
  }
  const includePrereleases = Boolean(payload?.includePrereleases);
  const token = typeof payload?.token === 'string' ? payload.token : undefined;
  return writeUpdaterConfig(repo, includePrereleases, token);
});

ipcMain.handle('desktop-updater-clear-token', () => {
  const cfg = readRawUpdaterConfig();
  return writeUpdaterConfig(cfg.repo, cfg.includePrereleases, '');
});

ipcMain.handle('desktop-updater-test-connection', async (_event, payload) => {
  const cfg = readRawUpdaterConfig();
  const repo =
    typeof payload?.repo === 'string' && payload.repo.trim()
      ? payload.repo.trim()
      : cfg.repo;
  if (!isValidGithubRepo(repo)) {
    return { ok: false, error: 'Repository must use owner/repo format.' };
  }
  const token =
    typeof payload?.token === 'string' && payload.token.trim()
      ? payload.token.trim()
      : decryptStoredToken(cfg);

  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: buildGithubHeaders(token),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: false,
        error:
          resp.status === 404 || resp.status === 401
            ? 'Repository not found or GitHub token lacks read access (Contents/Metadata).'
            : `GitHub returned HTTP ${resp.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`,
      };
    }
    const body = await resp.json();
    return {
      ok: true,
      repoFullName: String(body.full_name || repo),
      private: Boolean(body.private),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error connecting to GitHub.' };
  }
});

ipcMain.handle('desktop-updater-check', async () => {
  const cfg = readRawUpdaterConfig();
  const token = decryptStoredToken(cfg);
  const repo = cfg.repo;
  if (!isValidGithubRepo(repo)) {
    return { ok: false, error: 'Invalid GitHub repository setting.' };
  }

  try {
    const endpoint = cfg.includePrereleases
      ? `https://api.github.com/repos/${repo}/releases?per_page=10`
      : `https://api.github.com/repos/${repo}/releases/latest`;
    const resp = await fetch(endpoint, { headers: buildGithubHeaders(token) });
    if (!resp.ok) {
      if (resp.status === 404) {
        return {
          ok: false,
          error: token
            ? 'No published GitHub Releases found yet in this repository (or token lacks Contents read access).'
            : 'Repository is private or has no Releases. Add your GitHub Personal Access Token in Settings.',
        };
      }
      return { ok: false, error: `GitHub API returned HTTP ${resp.status}.` };
    }

    const rawData = await resp.json();
    const releaseObj = Array.isArray(rawData)
      ? rawData.find((r) => !r.draft) || null
      : rawData;

    if (!releaseObj || !releaseObj.tag_name) {
      return { ok: false, error: 'No published GitHub Release was found.' };
    }

    const allAssets = Array.isArray(releaseObj.assets)
      ? releaseObj.assets.map((a) => ({
          id: Number(a.id),
          name: String(a.name || ''),
          size: Number(a.size || 0),
          apiUrl: String(a.url || ''),
          browserDownloadUrl: String(a.browser_download_url || ''),
          contentType: String(a.content_type || 'application/octet-stream'),
        }))
      : [];

    const matchedAsset = pickDesktopReleaseAsset(allAssets);
    const tagName = String(releaseObj.tag_name);
    return {
      ok: true,
      release: {
        tagName,
        version: tagName.replace(/^v/i, ''),
        name: String(releaseObj.name || tagName),
        body: String(releaseObj.body || ''),
        publishedAt: String(releaseObj.published_at || releaseObj.created_at || ''),
        htmlUrl: String(releaseObj.html_url || ''),
        prerelease: Boolean(releaseObj.prerelease),
        matchedAsset,
        allAssets,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to check GitHub Releases.' };
  }
});

ipcMain.handle('desktop-updater-download-install', async (_event, asset) => {
  const cfg = readRawUpdaterConfig();
  const token = decryptStoredToken(cfg);

  const safeName = path.basename(String(asset?.name || ''));
  if (!safeName || !/\.(exe|appimage|deb)$/i.test(safeName)) {
    return { ok: false, error: 'Unsupported installer asset type.' };
  }

  const assetApiUrl = String(asset?.apiUrl || '');
  if (!isAllowedGithubDownloadUrl(assetApiUrl)) {
    return { ok: false, error: 'Invalid GitHub asset download URL.' };
  }

  const updateDir = path.resolve(app.getPath('temp'), 'dragon-devdesk-updates');
  fs.mkdirSync(updateDir, { recursive: true });
  const destPath = path.resolve(updateDir, safeName);
  if (!destPath.startsWith(updateDir + path.sep)) {
    return { ok: false, error: 'Invalid download destination path.' };
  }

  try {
    emitUpdateProgress({
      stage: 'downloading',
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: Number(asset?.size || 0),
      message: `Connecting to GitHub for ${safeName}...`,
    });

    // Two-step fetch: authenticate only against api.github.com, then follow signed redirect without Authorization
    const initialResp = await fetch(assetApiUrl, {
      headers: buildGithubHeaders(token, 'application/octet-stream'),
      redirect: 'manual',
    });

    let streamResp = initialResp;
    if ([301, 302, 303, 307, 308].includes(initialResp.status)) {
      const redirectLocation = initialResp.headers.get('location');
      if (!redirectLocation || !isAllowedGithubDownloadUrl(redirectLocation)) {
        throw new Error('GitHub returned an unexpected download redirect host.');
      }
      streamResp = await fetch(redirectLocation);
    }

    if (!streamResp.ok || !streamResp.body) {
      throw new Error(`Failed to download update package (HTTP ${streamResp.status}).`);
    }

    const totalBytes = Number(streamResp.headers.get('content-length') || asset?.size || 0);
    let bytesDownloaded = 0;

    const partPath = `${destPath}.part`;
    const fileStream = fs.createWriteStream(partPath, { mode: 0o755 });
    const reader = streamResp.body.getReader();

    await new Promise((resolve, reject) => {
      fileStream.on('error', reject);
      (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytesDownloaded += value.byteLength;
            if (!fileStream.write(value)) {
              await new Promise((res) => fileStream.once('drain', res));
            }
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((bytesDownloaded / totalBytes) * 100)) : 50;
            emitUpdateProgress({
              stage: 'downloading',
              percent,
              bytesDownloaded,
              totalBytes,
              message: `Downloading ${safeName} (${percent}%)...`,
            });
          }
          fileStream.end(resolve);
        } catch (readErr) {
          fileStream.destroy();
          reject(readErr);
        }
      })();
    });

    fs.renameSync(partPath, destPath);
    if (process.platform === 'linux' && safeName.toLowerCase().endsWith('.appimage')) {
      fs.chmodSync(destPath, 0o755);
    }

    emitUpdateProgress({
      stage: 'installing',
      percent: 100,
      bytesDownloaded,
      totalBytes: totalBytes || bytesDownloaded,
      message: `Launching update installer (${safeName})...`,
      downloadedPath: destPath,
    });

    if (process.platform === 'win32') {
      const child = spawn(destPath, [], { detached: true, stdio: 'ignore' });
      child.unref();
      setTimeout(() => app.quit(), 600);
      return { ok: true, message: 'Windows installer launched. Closing Dragon DevDesk to apply the update.' };
    }

    if (process.platform === 'linux') {
      const runningAppImage = process.env.APPIMAGE;
      if (runningAppImage && safeName.toLowerCase().endsWith('.appimage')) {
        try {
          const backupPath = `${runningAppImage}.bak`;
          if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
          fs.copyFileSync(runningAppImage, backupPath);
          fs.copyFileSync(destPath, runningAppImage);
          fs.chmodSync(runningAppImage, 0o755);
          app.relaunch({ execPath: runningAppImage });
          setTimeout(() => app.exit(0), 500);
          return { ok: true, message: 'AppImage updated. Relaunching Dragon DevDesk...' };
        } catch {
          const child = spawn(destPath, [], { detached: true, stdio: 'ignore' });
          child.unref();
          setTimeout(() => app.quit(), 600);
          return { ok: true, message: `Launched downloaded AppImage from ${destPath}.` };
        }
      }

      if (safeName.toLowerCase().endsWith('.appimage')) {
        const child = spawn(destPath, [], { detached: true, stdio: 'ignore' });
        child.unref();
        setTimeout(() => app.quit(), 600);
        return { ok: true, message: `Updated AppImage launched from ${destPath}.` };
      }

      const openErr = await shell.openPath(destPath);
      if (openErr) {
        shell.showItemInFolder(destPath);
      }
      return {
        ok: true,
        message: `Downloaded ${safeName}. Complete package installation in your Linux software installer.`,
      };
    }

    shell.showItemInFolder(destPath);
    return { ok: true, message: `Downloaded update to ${destPath}.` };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to download update package.';
    emitUpdateProgress({
      stage: 'error',
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: 0,
      message,
    });
    return { ok: false, error: message };
  }
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const targetUrl = DESKTOP_DEV_URL || `http://localhost:${DESKTOP_PORT}`;
      if (DESKTOP_DEV_URL) {
        const healthy = await waitForHealth(DESKTOP_DEV_URL, 20000);
        if (!healthy) {
          throw new Error(`Local server at ${DESKTOP_DEV_URL} did not respond in time.`);
        }
      } else {
        embeddedServer = await startEmbeddedDesktopServer();
      }
      createMainWindow(targetUrl);
    } catch (err) {
      dialog.showErrorBox(
        'Dragon DevDesk Startup Error',
        err instanceof Error ? err.message : `Failed to start local server on port ${DESKTOP_PORT}.`
      );
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (embeddedServer) {
      embeddedServer.close();
      embeddedServer = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(DESKTOP_DEV_URL || `http://localhost:${DESKTOP_PORT}`);
    }
  });
}
