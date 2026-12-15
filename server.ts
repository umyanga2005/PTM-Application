import 'dotenv/config';
import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOWED_EMAIL = 'isurukarunarathna2050@gmail.com';

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
};

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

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
    res.json({ ok: true, app: 'Dragon DevDesk', timestamp: new Date().toISOString() });
  });

  app.get('/api/config', (_req: ExpressRequest, res: ExpressResponse) => {
    res.json({
      app: 'Dragon DevDesk',
      allowedEmail: ALLOWED_EMAIL,
      firebaseProjectId: firebaseConfig.projectId,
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Dragon DevDesk server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
