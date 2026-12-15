import 'dotenv/config';
import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyAuth, createContextClient } from '@supabase/server/core';
import type { SupabaseEnv } from '@supabase/server';
import { DRAGON_WORKDESK_SQL } from './src/lib/supabaseSchema.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function isAllowedSupabaseUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return false;
    return /^[a-z0-9-]+\.supabase\.co$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

function resolveSupabaseRuntimeEnv(req: ExpressRequest): Partial<SupabaseEnv> {
  const envUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const envPubKey =
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';
  const envSecretKey = process.env.SUPABASE_SECRET_KEY || '';
  const envJwksUrl = process.env.SUPABASE_JWKS_URL || '';

  const headerUrl = typeof req.headers['x-supabase-url'] === 'string' ? req.headers['x-supabase-url'].trim() : '';
  const headerPubKey =
    typeof req.headers['x-supabase-apikey'] === 'string' ? req.headers['x-supabase-apikey'].trim() : '';

  const url = envUrl || (isAllowedSupabaseUrl(headerUrl) ? headerUrl : '');
  const publishableKey = envPubKey || (/^sb_publishable_[A-Za-z0-9_-]+$/.test(headerPubKey) ? headerPubKey : '');

  const jwksSource =
    envJwksUrl ||
    (url ? `${url.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json` : '');

  const overrides: Partial<SupabaseEnv> = {};
  if (url) overrides.url = url;
  if (publishableKey) overrides.publishableKeys = { default: publishableKey };
  if (envSecretKey) overrides.secretKeys = { default: envSecretKey };
  if (jwksSource) {
    try {
      overrides.jwks = new URL(jwksSource);
    } catch {
      // Ignore invalid JWKS URL format
    }
  }
  return overrides;
}

function toWebRequest(req: ExpressRequest): Request {
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const fullUrl = `${protocol}://${host}${req.originalUrl}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    }
  }
  return new Request(fullUrl, {
    method: req.method,
    headers,
  });
}

const BACKUP_TABLES = [
  'dw_projects',
  'dw_tasks',
  'dw_task_activity',
  'dw_invoices',
  'dw_invoice_items',
  'dw_payments',
  'dw_advances',
  'dw_advance_allocations',
  'dw_expenses',
  'dw_audit_log',
] as const;

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: ExpressRequest, res: ExpressResponse) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/config', (_req: ExpressRequest, res: ExpressResponse) => {
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
    const supabasePublishableKey =
      process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';
    const jwksConfigured = Boolean(process.env.SUPABASE_JWKS_URL || supabaseUrl);
    const hasSecretKey = Boolean(process.env.SUPABASE_SECRET_KEY);

    res.json({
      supabaseUrl,
      supabasePublishableKey,
      jwksConfigured,
      hasSecretKey,
      envConfigured: Boolean(supabaseUrl && supabasePublishableKey),
    });
  });

  app.get('/api/schema', (_req: ExpressRequest, res: ExpressResponse) => {
    res.json({ sql: DRAGON_WORKDESK_SQL });
  });

  app.post('/api/verify-session', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const env = resolveSupabaseRuntimeEnv(req);
      if (!env.url || !env.publishableKeys?.default) {
        return res.status(400).json({ error: 'Supabase configuration is incomplete.' });
      }
      const webReq = toWebRequest(req);
      const { data: auth, error } = await verifyAuth(webReq, {
        auth: 'user',
        env,
      });
      if (error || !auth) {
        return res.status(error?.status || 401).json({
          error: error?.message || 'Unauthorized',
          code: error?.code || 'UNAUTHORIZED',
        });
      }
      return res.json({
        verified: true,
        user: auth.userClaims,
        authMode: auth.authMode,
        hasSecretKey: Boolean(process.env.SUPABASE_SECRET_KEY),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Session verification failed';
      return res.status(500).json({ error: message });
    }
  });

  app.get('/api/backup', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const env = resolveSupabaseRuntimeEnv(req);
      if (!env.url || !env.publishableKeys?.default) {
        return res.status(400).json({ error: 'Supabase configuration is missing.' });
      }
      const webReq = toWebRequest(req);
      const { data: auth, error } = await verifyAuth(webReq, { auth: 'user', env });
      if (error || !auth) {
        return res.status(error?.status || 401).json({ error: error?.message || 'Unauthorized' });
      }

      const supabase = createContextClient({
        auth: { token: auth.token, keyName: auth.keyName },
        env,
      });

      const snapshot: Record<string, unknown[]> = {};
      for (const table of BACKUP_TABLES) {
        const { data, error: tableError } = await supabase.from(table).select('*');
        if (tableError) {
          return res.status(400).json({ error: `Failed reading ${table}: ${tableError.message}` });
        }
        snapshot[table] = data || [];
      }

      return res.json({
        app: 'Dragon WorkDesk',
        version: '0.4',
        exportedAt: new Date().toISOString(),
        userId: auth.userClaims?.id || null,
        tables: snapshot,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Backup failed';
      return res.status(500).json({ error: message });
    }
  });

  app.post('/api/restore', async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const env = resolveSupabaseRuntimeEnv(req);
      if (!env.url || !env.publishableKeys?.default) {
        return res.status(400).json({ error: 'Supabase configuration is missing.' });
      }
      const webReq = toWebRequest(req);
      const { data: auth, error } = await verifyAuth(webReq, { auth: 'user', env });
      if (error || !auth || !auth.userClaims?.id) {
        return res.status(error?.status || 401).json({ error: error?.message || 'Unauthorized' });
      }

      const payload = req.body as { tables?: Record<string, unknown[]> };
      if (!payload || typeof payload !== 'object' || !payload.tables || typeof payload.tables !== 'object') {
        return res.status(400).json({ error: 'Invalid backup payload format.' });
      }

      const supabase = createContextClient({
        auth: { token: auth.token, keyName: auth.keyName },
        env,
      });
      const userId = auth.userClaims.id;
      const restoredCounts: Record<string, number> = {};

      for (const table of BACKUP_TABLES) {
        const rows = payload.tables[table];
        if (!Array.isArray(rows) || rows.length === 0) {
          restoredCounts[table] = 0;
          continue;
        }
        const sanitized = rows
          .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
          .map((row) => ({ ...row, user_id: userId }));

        if (sanitized.length === 0) {
          restoredCounts[table] = 0;
          continue;
        }
        const { error: upsertErr } = await supabase
          .from(table)
          .upsert(sanitized, { onConflict: 'id' });
        if (upsertErr) {
          return res.status(400).json({ error: `Failed restoring ${table}: ${upsertErr.message}` });
        }
        restoredCounts[table] = sanitized.length;
      }

      await supabase.from('dw_audit_log').insert({
        user_id: userId,
        entity_type: 'database',
        entity_id: 'backup_restore',
        action: 'restore',
        summary: 'Restored workspace database snapshot',
        metadata: { restoredCounts },
      });

      return res.json({ ok: true, restoredCounts });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Restore failed';
      return res.status(500).json({ error: message });
    }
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
    console.log(`Dragon WorkDesk server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
