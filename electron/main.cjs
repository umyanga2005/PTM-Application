const { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } = require('electron');
const { execSync, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const express = require('express');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const zlib = require('node:zlib');
const { createRemoteJWKSet, jwtVerify } = require('jose');

const DEFAULT_GITHUB_REPO = 'umyanga2005/PTM-Application';
const DEFAULT_GITHUB_BRANCH = 'main';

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
  const macIcns = resolveAssetPath('build', 'icon.icns');
  const winIco = resolveAssetPath('build', 'icon.ico');
  const pngIcon = resolveAssetPath('build', 'icon.png');
  const fallbackPng = resolveAssetPath('public', 'pwa-512x512.png');
  if (process.platform === 'darwin' && fs.existsSync(macIcns)) return macIcns;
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

function getBundledCommitSha() {
  try {
    const metaPath = resolveAssetPath('dist', 'build-meta.json');
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (typeof parsed.commitSha === 'string' && parsed.commitSha.trim()) {
        return parsed.commitSha.trim().slice(0, 7);
      }
    }
  } catch {
    // fallback to local git in dev mode
  }
  try {
    return execSync('git rev-parse --short=7 HEAD', {
      cwd: resolveAssetPath(),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString('utf8')
      .trim()
      .slice(0, 7);
  } catch {
    return '';
  }
}

function isValidGithubRepo(repo) {
  return typeof repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim());
}

function isValidGithubBranch(branch) {
  if (typeof branch !== 'string') return false;
  const clean = branch.trim();
  if (!clean || clean.length > 120) return false;
  if (clean.includes('..') || clean.startsWith('/') || clean.endsWith('/')) return false;
  return /^[A-Za-z0-9._/-]+$/.test(clean);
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
      host.endsWith('.githubusercontent.com') ||
      host.endsWith('.blob.core.windows.net')
    );
  } catch {
    return false;
  }
}

function readRawUpdaterConfig() {
  const cfgPath = getUpdaterConfigPath();
  const fallback = {
    repo: DEFAULT_GITHUB_REPO,
    branch: DEFAULT_GITHUB_BRANCH,
    installedCommitSha: '',
    tokenCipher: null,
    tokenPlain: null,
    tokenEncrypted: false,
  };
  try {
    if (!fs.existsSync(cfgPath)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return {
      repo: isValidGithubRepo(parsed.repo) ? parsed.repo.trim() : DEFAULT_GITHUB_REPO,
      branch: isValidGithubBranch(parsed.branch) ? parsed.branch.trim() : DEFAULT_GITHUB_BRANCH,
      installedCommitSha:
        typeof parsed.installedCommitSha === 'string'
          ? parsed.installedCommitSha.trim().slice(0, 7)
          : '',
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

function writeUpdaterConfig(nextRepo, nextBranch, nextToken, nextInstalledSha) {
  const existing = readRawUpdaterConfig();
  const repo = isValidGithubRepo(nextRepo) ? nextRepo.trim() : existing.repo;
  const branch = isValidGithubBranch(nextBranch) ? nextBranch.trim() : existing.branch;
  const installedCommitSha =
    typeof nextInstalledSha === 'string'
      ? nextInstalledSha.trim().slice(0, 7)
      : existing.installedCommitSha;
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
    branch,
    installedCommitSha,
    tokenCipher,
    tokenPlain,
    tokenEncrypted,
  };
  const cfgPath = getUpdaterConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });

  return {
    repo,
    branch,
    hasToken: Boolean(resolvedToken),
    maskedToken: maskToken(resolvedToken),
    storageKind: safeStorage.isEncryptionAvailable() ? 'keychain' : 'local-file',
    installedCommitSha: installedCommitSha || getBundledCommitSha(),
  };
}

function getSafeUpdateSettings() {
  const cfg = readRawUpdaterConfig();
  const token = decryptStoredToken(cfg);
  return {
    repo: cfg.repo,
    branch: cfg.branch,
    hasToken: Boolean(token),
    maskedToken: maskToken(token),
    storageKind: safeStorage.isEncryptionAvailable() ? 'keychain' : 'local-file',
    installedCommitSha: cfg.installedCommitSha || getBundledCommitSha(),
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

function classifyArtifactPlatform(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.includes('android') || lower.endsWith('.apk')) {
    return { platform: 'android', expectedInstallerPattern: 'apk' };
  }
  if (lower.includes('win') || lower.endsWith('.exe')) {
    return { platform: 'windows', expectedInstallerPattern: 'exe' };
  }
  if (lower.includes('mac') || lower.includes('darwin') || lower.endsWith('.dmg')) {
    return { platform: 'macos', expectedInstallerPattern: 'dmg|zip' };
  }
  if (lower.includes('linux') || lower.endsWith('.appimage') || lower.endsWith('.deb')) {
    return { platform: 'linux', expectedInstallerPattern: 'AppImage|deb' };
  }
  return { platform: 'other', expectedInstallerPattern: '' };
}

function pickDesktopBuildArtifact(assets) {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  if (process.platform === 'win32') {
    return assets.find((a) => a.platform === 'windows') || null;
  }
  if (process.platform === 'darwin') {
    return assets.find((a) => a.platform === 'macos') || null;
  }
  if (process.platform === 'linux') {
    return assets.find((a) => a.platform === 'linux') || null;
  }
  return null;
}

function emitUpdateProgress(progress) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop-updater-progress', progress);
  }
}

async function fetchGithubStreamSafeRedirects(initialUrl, token) {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 6; hop += 1) {
    if (!isAllowedGithubDownloadUrl(currentUrl)) {
      throw new Error('GitHub returned an untrusted download redirect host.');
    }
    const headers =
      hop === 0
        ? buildGithubHeaders(token, 'application/vnd.github+json')
        : { 'User-Agent': 'Dragon-DevDesk-Updater' };

    const resp = await fetch(currentUrl, { headers, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const location = resp.headers.get('location');
      if (!location) {
        throw new Error('Download redirect missing target location.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return resp;
  }
  throw new Error('Too many redirects while downloading artifact.');
}

async function extractInstallerFromZip(zipPath, updateDir) {
  const stat = fs.statSync(zipPath);
  const fileSize = stat.size;
  if (fileSize < 22) {
    throw new Error('Downloaded artifact archive is empty or corrupted.');
  }

  const fd = fs.openSync(zipPath, 'r');
  try {
    const tailLen = Math.min(fileSize, 65557);
    const tailBuf = Buffer.alloc(tailLen);
    fs.readSync(fd, tailBuf, 0, tailLen, fileSize - tailLen);

    let eocdOffsetInTail = -1;
    for (let i = tailLen - 22; i >= 0; i -= 1) {
      if (tailBuf.readUInt32LE(i) === 0x06054b50) {
        const commentLen = tailBuf.readUInt16LE(i + 20);
        if (i + 22 + commentLen === tailLen) {
          eocdOffsetInTail = i;
          break;
        }
      }
    }
    if (eocdOffsetInTail === -1) {
      throw new Error('Invalid ZIP archive: End of Central Directory not found.');
    }

    let totalEntries = tailBuf.readUInt16LE(eocdOffsetInTail + 10);
    let cdSize = tailBuf.readUInt32LE(eocdOffsetInTail + 12);
    let cdOffset = tailBuf.readUInt32LE(eocdOffsetInTail + 16);

    // Handle ZIP64 EOCD if values overflow 32-bit limits
    if (cdOffset === 0xffffffff || cdSize === 0xffffffff || totalEntries === 0xffff) {
      const locatorPos = fileSize - tailLen + eocdOffsetInTail - 20;
      if (locatorPos >= 0) {
        const locBuf = Buffer.alloc(20);
        fs.readSync(fd, locBuf, 0, 20, locatorPos);
        if (locBuf.readUInt32LE(0) === 0x07064b50) {
          const zip64EocdOffset = Number(locBuf.readBigUInt64LE(8));
          const z64Buf = Buffer.alloc(56);
          fs.readSync(fd, z64Buf, 0, 56, zip64EocdOffset);
          if (z64Buf.readUInt32LE(0) === 0x06064b50) {
            totalEntries = Number(z64Buf.readBigUInt64LE(32));
            cdSize = Number(z64Buf.readBigUInt64LE(40));
            cdOffset = Number(z64Buf.readBigUInt64LE(48));
          }
        }
      }
    }

    if (cdSize <= 0 || cdOffset + cdSize > fileSize) {
      throw new Error('Invalid ZIP central directory bounds.');
    }

    const cdBuf = Buffer.alloc(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    const entries = [];
    let ptr = 0;
    for (let idx = 0; idx < totalEntries && ptr + 46 <= cdBuf.length; idx += 1) {
      if (cdBuf.readUInt32LE(ptr) !== 0x02014b50) {
        throw new Error('Corrupt ZIP central directory entry.');
      }
      const compressionMethod = cdBuf.readUInt16LE(ptr + 10);
      let compressedSize = cdBuf.readUInt32LE(ptr + 20);
      let uncompressedSize = cdBuf.readUInt32LE(ptr + 24);
      const nameLen = cdBuf.readUInt16LE(ptr + 28);
      const extraLen = cdBuf.readUInt16LE(ptr + 30);
      const commentLen = cdBuf.readUInt16LE(ptr + 32);
      let localHeaderOffset = cdBuf.readUInt32LE(ptr + 42);

      const fileName = cdBuf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
      const extraBuf = cdBuf.subarray(ptr + 46 + nameLen, ptr + 46 + nameLen + extraLen);

      if (
        compressedSize === 0xffffffff ||
        uncompressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff
      ) {
        let ep = 0;
        while (ep + 4 <= extraBuf.length) {
          const headerId = extraBuf.readUInt16LE(ep);
          const dataSize = extraBuf.readUInt16LE(ep + 2);
          if (headerId === 0x0001) {
            let zOff = ep + 4;
            if (uncompressedSize === 0xffffffff && zOff + 8 <= ep + 4 + dataSize) {
              uncompressedSize = Number(extraBuf.readBigUInt64LE(zOff));
              zOff += 8;
            }
            if (compressedSize === 0xffffffff && zOff + 8 <= ep + 4 + dataSize) {
              compressedSize = Number(extraBuf.readBigUInt64LE(zOff));
              zOff += 8;
            }
            if (localHeaderOffset === 0xffffffff && zOff + 8 <= ep + 4 + dataSize) {
              localHeaderOffset = Number(extraBuf.readBigUInt64LE(zOff));
            }
            break;
          }
          ep += 4 + dataSize;
        }
      }

      ptr += 46 + nameLen + extraLen + commentLen;
      if (!fileName || fileName.endsWith('/')) continue;
      entries.push({
        fileName,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }

    const pickEntry = () => {
      const lower = (e) => e.fileName.toLowerCase();
      if (process.platform === 'win32') {
        return (
          entries.find((e) => lower(e).endsWith('.exe') && lower(e).includes('setup')) ||
          entries.find((e) => lower(e).endsWith('.exe') && !lower(e).includes('uninstall')) ||
          null
        );
      }
      if (process.platform === 'linux') {
        if (process.env.APPIMAGE) {
          return (
            entries.find((e) => lower(e).endsWith('.appimage')) ||
            entries.find((e) => lower(e).endsWith('.deb')) ||
            null
          );
        }
        return (
          entries.find((e) => lower(e).endsWith('.deb')) ||
          entries.find((e) => lower(e).endsWith('.appimage')) ||
          null
        );
      }
      if (process.platform === 'darwin') {
        return (
          entries.find((e) => lower(e).endsWith('.dmg')) ||
          entries.find((e) => lower(e).endsWith('.zip')) ||
          null
        );
      }
      return null;
    };

    const chosen = pickEntry();
    if (!chosen) {
      throw new Error('Downloaded build archive did not contain a matching installer for this OS.');
    }
    if (chosen.compressionMethod !== 0 && chosen.compressionMethod !== 8) {
      throw new Error(`Unsupported ZIP compression method (${chosen.compressionMethod}).`);
    }

    const safeName = path.basename(chosen.fileName).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!safeName || !/\.(exe|appimage|deb|dmg|zip)$/i.test(safeName)) {
      throw new Error('Archive entry is not a supported installer.');
    }

    const destPath = path.resolve(updateDir, safeName);
    if (!destPath.startsWith(updateDir + path.sep)) {
      throw new Error('Blocked unsafe archive extraction path.');
    }

    const lfh = Buffer.alloc(30);
    fs.readSync(fd, lfh, 0, 30, chosen.localHeaderOffset);
    if (lfh.readUInt32LE(0) !== 0x04034b50) {
      throw new Error('Invalid local ZIP header for installer entry.');
    }
    const lfhNameLen = lfh.readUInt16LE(26);
    const lfhExtraLen = lfh.readUInt16LE(28);
    const dataStart = chosen.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    if (chosen.compressedSize <= 0 || dataStart + chosen.compressedSize > fileSize) {
      throw new Error('Corrupt ZIP entry byte range.');
    }

    const partDest = `${destPath}.part`;
    const readStream = fs.createReadStream(zipPath, {
      start: dataStart,
      end: dataStart + chosen.compressedSize - 1,
    });
    const writeStream = fs.createWriteStream(partDest, { mode: 0o755 });

    if (chosen.compressionMethod === 8) {
      await pipeline(readStream, zlib.createInflateRaw(), writeStream);
    } else {
      await pipeline(readStream, writeStream);
    }

    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    fs.renameSync(partDest, destPath);
    return { destPath, safeName };
  } finally {
    fs.closeSync(fd);
  }
}

ipcMain.on('desktop-get-app-version', (event) => {
  event.returnValue = app.getVersion();
});

ipcMain.on('desktop-get-app-commit', (event) => {
  const cfg = readRawUpdaterConfig();
  event.returnValue = cfg.installedCommitSha || getBundledCommitSha();
});

ipcMain.handle('desktop-updater-get-settings', () => {
  return getSafeUpdateSettings();
});

ipcMain.handle('desktop-updater-save-settings', (_event, payload) => {
  const repo = typeof payload?.repo === 'string' ? payload.repo.trim() : DEFAULT_GITHUB_REPO;
  if (!isValidGithubRepo(repo)) {
    throw new Error('Repository must use owner/repo format (for example: umyanga2005/PTM-Application).');
  }
  const branch = typeof payload?.branch === 'string' ? payload.branch.trim() : DEFAULT_GITHUB_BRANCH;
  if (!isValidGithubBranch(branch)) {
    throw new Error('Enter a valid Git branch name (for example: main).');
  }
  const token = typeof payload?.token === 'string' ? payload.token : undefined;
  return writeUpdaterConfig(repo, branch, token);
});

ipcMain.handle('desktop-updater-clear-token', () => {
  const cfg = readRawUpdaterConfig();
  return writeUpdaterConfig(cfg.repo, cfg.branch, '');
});

ipcMain.handle('desktop-updater-test-connection', async (_event, payload) => {
  const cfg = readRawUpdaterConfig();
  const repo =
    typeof payload?.repo === 'string' && payload.repo.trim() ? payload.repo.trim() : cfg.repo;
  const branch =
    typeof payload?.branch === 'string' && payload.branch.trim() ? payload.branch.trim() : cfg.branch;
  if (!isValidGithubRepo(repo)) {
    return { ok: false, error: 'Repository must use owner/repo format.' };
  }
  if (!isValidGithubBranch(branch)) {
    return { ok: false, error: 'Enter a valid Git branch name.' };
  }
  const token =
    typeof payload?.token === 'string' && payload.token.trim()
      ? payload.token.trim()
      : decryptStoredToken(cfg);

  try {
    const repoResp = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: buildGithubHeaders(token),
    });
    if (!repoResp.ok) {
      return {
        ok: false,
        error:
          repoResp.status === 404 || repoResp.status === 401
            ? 'Repository not found or GitHub token lacks Contents: Read access.'
            : `GitHub API returned HTTP ${repoResp.status}.`,
      };
    }
    const repoBody = await repoResp.json();

    const branchResp = await fetch(
      `https://api.github.com/repos/${repo}/branches/${encodeURIComponent(branch)}`,
      { headers: buildGithubHeaders(token) }
    );
    if (!branchResp.ok) {
      return {
        ok: false,
        error:
          branchResp.status === 404
            ? `Branch "${branch}" was not found in ${repo}.`
            : `Could not read branch "${branch}" (HTTP ${branchResp.status}).`,
      };
    }
    const branchBody = await branchResp.json();
    const headCommitShort = String(branchBody?.commit?.sha || '').slice(0, 7);

    const actionsResp = await fetch(
      `https://api.github.com/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=1`,
      { headers: buildGithubHeaders(token) }
    );
    const actionsAccessible = actionsResp.ok;

    return {
      ok: true,
      repoFullName: String(repoBody.full_name || repo),
      branch,
      headCommitShort,
      actionsAccessible,
      private: Boolean(repoBody.private),
      warning: actionsAccessible
        ? undefined
        : 'Branch connected, but token needs Actions: Read-only permission to download automated builds.',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error connecting to GitHub.',
    };
  }
});

ipcMain.handle('desktop-updater-check', async () => {
  const cfg = readRawUpdaterConfig();
  const token = decryptStoredToken(cfg);
  const repo = cfg.repo;
  const branch = cfg.branch || DEFAULT_GITHUB_BRANCH;
  if (!isValidGithubRepo(repo) || !isValidGithubBranch(branch)) {
    return { ok: false, error: 'Invalid GitHub repository or branch setting.' };
  }

  try {
    const branchResp = await fetch(
      `https://api.github.com/repos/${repo}/branches/${encodeURIComponent(branch)}`,
      { headers: buildGithubHeaders(token) }
    );
    if (!branchResp.ok) {
      if (branchResp.status === 404 || branchResp.status === 401) {
        return {
          ok: false,
          error: token
            ? `Branch "${branch}" not found or token lacks Contents: Read access.`
            : 'Repository is private. Add your GitHub Personal Access Token in Settings.',
        };
      }
      return { ok: false, error: `GitHub API returned HTTP ${branchResp.status}.` };
    }

    const branchData = await branchResp.json();
    const headCommitSha = String(branchData?.commit?.sha || '');
    const headCommitShort = headCommitSha.slice(0, 7);
    const headCommitMessage = String(branchData?.commit?.commit?.message || '').split('\n')[0];
    const headCommitDate = String(
      branchData?.commit?.commit?.author?.date || branchData?.commit?.commit?.committer?.date || ''
    );
    const headCommitUrl = String(branchData?.commit?.html_url || '');

    let remoteVersion = app.getVersion();
    try {
      const pkgResp = await fetch(
        `https://api.github.com/repos/${repo}/contents/package.json?ref=${encodeURIComponent(branch)}`,
        { headers: buildGithubHeaders(token, 'application/vnd.github.raw+json') }
      );
      if (pkgResp.ok) {
        const pkgJson = await pkgResp.json();
        if (pkgJson && typeof pkgJson.version === 'string') {
          remoteVersion = pkgJson.version.trim();
        }
      }
    } catch {
      // fall back if package.json cannot be parsed
    }

    const runsResp = await fetch(
      `https://api.github.com/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&status=completed&per_page=15`,
      { headers: buildGithubHeaders(token) }
    );
    if (!runsResp.ok) {
      if (runsResp.status === 403 || runsResp.status === 401 || runsResp.status === 404) {
        return {
          ok: false,
          error:
            'Could not list GitHub Actions builds. Ensure your PAT includes Actions: Read-only (or classic repo scope).',
        };
      }
      return { ok: false, error: `GitHub Actions API returned HTTP ${runsResp.status}.` };
    }

    const runsData = await runsResp.json();
    const successfulRuns = Array.isArray(runsData?.workflow_runs)
      ? runsData.workflow_runs.filter((r) => r.conclusion === 'success')
      : [];

    let chosenRun = null;
    let allAssets = [];

    for (const run of successfulRuns) {
      const artResp = await fetch(
        `https://api.github.com/repos/${repo}/actions/runs/${run.id}/artifacts?per_page=20`,
        { headers: buildGithubHeaders(token) }
      );
      if (!artResp.ok) continue;
      const artData = await artResp.json();
      const mapped = (Array.isArray(artData?.artifacts) ? artData.artifacts : [])
        .filter((a) => !a.expired && a.archive_download_url)
        .map((a) => {
          const classified = classifyArtifactPlatform(a.name);
          return {
            id: Number(a.id),
            name: String(a.name || ''),
            size: Number(a.size_in_bytes || 0),
            archiveDownloadUrl: String(a.archive_download_url || ''),
            platform: classified.platform,
            expectedInstallerPattern: classified.expectedInstallerPattern,
            expiresAt: String(a.expires_at || ''),
          };
        })
        .filter((a) => a.platform !== 'other');

      if (mapped.length > 0) {
        chosenRun = run;
        allAssets = mapped;
        break;
      }
    }

    const matchedAsset = pickDesktopBuildArtifact(allAssets);
    const buildCommitSha = chosenRun ? String(chosenRun.head_sha || '') : '';
    const buildCommitShort = buildCommitSha.slice(0, 7);

    return {
      ok: true,
      release: {
        repo,
        branch,
        remoteVersion,
        headCommitSha,
        headCommitShort,
        headCommitMessage,
        headCommitDate,
        headCommitUrl,
        buildRunId: chosenRun ? Number(chosenRun.id) : null,
        buildRunNumber: chosenRun ? Number(chosenRun.run_number) : null,
        buildCommitSha,
        buildCommitShort,
        buildCreatedAt: chosenRun ? String(chosenRun.created_at || '') : '',
        buildUrl: chosenRun ? String(chosenRun.html_url || '') : '',
        buildMatchesHead: Boolean(chosenRun && headCommitSha && buildCommitSha === headCommitSha),
        matchedAsset,
        allAssets,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to check Git branch updates.',
    };
  }
});

ipcMain.handle('desktop-updater-download-install', async (_event, payload) => {
  const cfg = readRawUpdaterConfig();
  const token = decryptStoredToken(cfg);
  const asset = payload?.asset || payload;
  const commitSha = typeof payload?.commitSha === 'string' ? payload.commitSha.trim().slice(0, 7) : '';

  const archiveUrl = String(asset?.archiveDownloadUrl || '');
  if (!isAllowedGithubDownloadUrl(archiveUrl)) {
    return { ok: false, error: 'Invalid GitHub Actions artifact URL.' };
  }

  const updateDir = path.resolve(app.getPath('temp'), 'dragon-devdesk-updates');
  fs.mkdirSync(updateDir, { recursive: true });
  const zipPath = path.resolve(updateDir, 'dragon-update-artifact.zip');
  const partZipPath = `${zipPath}.part`;

  try {
    emitUpdateProgress({
      stage: 'downloading',
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: Number(asset?.size || 0),
      message: `Connecting to GitHub for ${asset?.name || 'branch build'}...`,
    });

    const streamResp = await fetchGithubStreamSafeRedirects(archiveUrl, token);
    if (!streamResp.ok || !streamResp.body) {
      throw new Error(`Failed to download build archive (HTTP ${streamResp.status}).`);
    }

    const totalBytes = Number(streamResp.headers.get('content-length') || asset?.size || 0);
    let bytesDownloaded = 0;

    const fileStream = fs.createWriteStream(partZipPath);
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
              totalBytes > 0 ? Math.min(88, Math.round((bytesDownloaded / totalBytes) * 88)) : 45;
            emitUpdateProgress({
              stage: 'downloading',
              percent,
              bytesDownloaded,
              totalBytes,
              message: `Downloading build archive (${percent}%)...`,
            });
          }
          fileStream.end(resolve);
        } catch (readErr) {
          fileStream.destroy();
          reject(readErr);
        }
      })();
    });

    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    fs.renameSync(partZipPath, zipPath);

    emitUpdateProgress({
      stage: 'extracting',
      percent: 92,
      bytesDownloaded,
      totalBytes: totalBytes || bytesDownloaded,
      message: 'Extracting installer from GitHub Actions archive...',
    });

    const { destPath, safeName } = await extractInstallerFromZip(zipPath, updateDir);
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

    if (process.platform === 'linux' && safeName.toLowerCase().endsWith('.appimage')) {
      fs.chmodSync(destPath, 0o755);
    }

    if (commitSha) {
      writeUpdaterConfig(cfg.repo, cfg.branch, undefined, commitSha);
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
        message: `Extracted ${safeName}. Complete package installation in your Linux software installer.`,
      };
    }

    if (process.platform === 'darwin') {
      const openErr = await shell.openPath(destPath);
      if (openErr) {
        shell.showItemInFolder(destPath);
      }
      return {
        ok: true,
        message: safeName.toLowerCase().endsWith('.dmg')
          ? `Mounted ${safeName}. Drag Dragon DevDesk into Applications to finish updating.`
          : `Extracted ${safeName}. Open the archive and move Dragon DevDesk to Applications.`,
      };
    }

    shell.showItemInFolder(destPath);
    return { ok: true, message: `Extracted update to ${destPath}.` };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to download build archive.';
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
