const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const crypto = require('node:crypto');
const express = require('express');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRemoteJWKSet, jwtVerify } = require('jose');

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
