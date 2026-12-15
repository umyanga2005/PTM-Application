import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || (PORT === 9999 ? '127.0.0.1' : '0.0.0.0');
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOWED_EMAIL = 'isurukarunarathna2050@gmail.com';

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
};

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

interface DesktopAuthSession {
  createdAt: number;
  ready: boolean;
  idToken: string | null;
  accessToken: string | null;
}

const desktopAuthSessions = new Map<string, DesktopAuthSession>();
const AUTH_SESSION_TTL_MS = 5 * 60 * 1000;

function cleanupExpiredAuthSessions() {
  const now = Date.now();
  for (const [key, val] of desktopAuthSessions.entries()) {
    if (now - val.createdAt > AUTH_SESSION_TTL_MS) {
      desktopAuthSessions.delete(key);
    }
  }
}

function isLoopbackRequest(req: ExpressRequest): boolean {
  const ip = req.ip || req.socket.remoteAddress || '';
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1' ||
    req.hostname === 'localhost' ||
    req.hostname === '127.0.0.1'
  );
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
}

async function verifyFirebaseGoogleBearer(
  req: ExpressRequest
): Promise<{ user: VerifiedFirebaseUser | null; error: string | null; status: number }> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { user: null, error: 'Missing Authorization Bearer token.', status: 401 };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { user: null, error: 'Empty Bearer token.', status: 401 };
  }

  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${firebaseConfig.projectId}`,
      audience: firebaseConfig.projectId,
    });

    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    const emailVerified = payload.email_verified === true;
    const firebaseClaim = payload.firebase as { sign_in_provider?: string } | undefined;
    const provider = firebaseClaim?.sign_in_provider;

    if (!emailVerified || email !== ALLOWED_EMAIL || provider !== 'google.com') {
      return {
        user: null,
        error: `Access denied. Only Google sign-in for ${ALLOWED_EMAIL} is permitted.`,
        status: 403,
      };
    }

    return {
      user: {
        uid: String(payload.sub || ''),
        email,
      },
      error: null,
      status: 200,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid Firebase ID token';
    return { user: null, error: message, status: 401 };
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req: ExpressRequest, res: ExpressResponse) => {
    res.json({ ok: true, app: 'Dragon DevDesk', port: PORT, timestamp: new Date().toISOString() });
  });

  app.get('/api/config', (_req: ExpressRequest, res: ExpressResponse) => {
    res.json({
      app: 'Dragon DevDesk',
      allowedEmail: ALLOWED_EMAIL,
      firebaseProjectId: firebaseConfig.projectId,
      port: PORT,
    });
  });

  app.post('/api/verify-session', async (req: ExpressRequest, res: ExpressResponse) => {
    const verified = await verifyFirebaseGoogleBearer(req);
    if (!verified.user) {
      return res.status(verified.status).json({ error: verified.error });
    }
    return res.json({
      verified: true,
      user: verified.user,
    });
  });

  // Local Desktop OAuth Handoff Endpoints (used on localhost:9999 by Electron)
  app.post('/api/desktop-auth/start', (req: ExpressRequest, res: ExpressResponse) => {
    if (!isLoopbackRequest(req)) {
      return res.status(403).json({ error: 'Desktop auth bridge only accepts loopback requests.' });
    }
    cleanupExpiredAuthSessions();
    const state = crypto.randomUUID();
    desktopAuthSessions.set(state, {
      createdAt: Date.now(),
      ready: false,
      idToken: null,
      accessToken: null,
    });
    return res.json({ state });
  });

  app.post('/api/desktop-auth/complete', (req: ExpressRequest, res: ExpressResponse) => {
    if (!isLoopbackRequest(req)) {
      return res.status(403).json({ error: 'Desktop auth bridge only accepts loopback requests.' });
    }
    cleanupExpiredAuthSessions();
    const { state, idToken, accessToken } = (req.body || {}) as {
      state?: string;
      idToken?: string | null;
      accessToken?: string | null;
    };
    if (!state || !desktopAuthSessions.has(state)) {
      return res.status(400).json({ error: 'Invalid or expired desktop auth session.' });
    }
    if (!idToken && !accessToken) {
      return res.status(400).json({ error: 'Missing OAuth token payload.' });
    }
    desktopAuthSessions.set(state, {
      createdAt: Date.now(),
      ready: true,
      idToken: typeof idToken === 'string' ? idToken : null,
      accessToken: typeof accessToken === 'string' ? accessToken : null,
    });
    return res.json({ ok: true });
  });

  app.get('/api/desktop-auth/result', (req: ExpressRequest, res: ExpressResponse) => {
    if (!isLoopbackRequest(req)) {
      return res.status(403).json({ error: 'Desktop auth bridge only accepts loopback requests.' });
    }
    cleanupExpiredAuthSessions();
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const session = desktopAuthSessions.get(state);
    if (!session) {
      return res.status(404).json({ ready: false, error: 'Session expired or not found.' });
    }
    if (!session.ready) {
      return res.json({ ready: false });
    }
    desktopAuthSessions.delete(state);
    return res.json({
      ready: true,
      idToken: session.idToken,
      accessToken: session.accessToken,
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: ExpressRequest, res: ExpressResponse) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Dragon DevDesk server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
