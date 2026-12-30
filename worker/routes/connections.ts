import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { encryptJson } from '../lib/crypto';
import {
  buildGoogleAuthUrl,
  completeGoogleOAuth,
  GoogleReauthError,
} from '../google/oauth';
import { listCalendars, listRecentSpreadsheets, listTaskLists } from '../google/apis';
import { invalidateCalendarCache, syncGoogleTasks } from '../google/sync';

export const connectionRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const VALID_KINDS = new Set(['google_oauth', 'gmail_imap', 'ntfy']);
const VALID_STATUSES = new Set(['active', 'needs_reauth', 'error']);

function publicConn(row: Record<string, unknown>) {
  let scopes: string[] = [];
  if (typeof row.scopes === 'string') {
    try {
      scopes = JSON.parse(row.scopes) as string[];
    } catch {
      scopes = [];
    }
  }
  let meta: Record<string, unknown> = {};
  if (typeof row.meta === 'string') {
    try {
      meta = JSON.parse(row.meta) as Record<string, unknown>;
    } catch {
      meta = {};
    }
  }
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    account_email: row.account_email ?? null,
    scopes,
    status: row.status,
    has_credentials: Boolean(row.has_blob),
    meta,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

connectionRoutes.get('/api/connections', requireAuth, async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, kind, label, account_email, scopes, status,
            CASE WHEN encrypted_blob IS NOT NULL AND length(encrypted_blob) > 0 THEN 1 ELSE 0 END AS has_blob,
            meta, created_at, updated_at
     FROM connections
     ORDER BY created_at ASC`,
  ).all<Record<string, unknown>>();

  return ok(c, (res.results ?? []).map(publicConn));
});

connectionRoutes.post('/api/connections', requireAuth, async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  if (!VALID_KINDS.has(kind)) return err(c, 'Invalid connection kind', 400);
  if (!label) return err(c, 'Connection label is required', 400);

  let encryptedBlob: string | null = null;
  let accountEmail: string | null =
    typeof body.account_email === 'string' && body.account_email.trim()
      ? body.account_email.trim()
      : null;
  let status = 'active';

  if (kind === 'google_oauth') {
    // OAuth tokens arrive in the callback step.
    status = 'needs_reauth';
  } else if (kind === 'gmail_imap') {
    const user = typeof body.user === 'string' ? body.user.trim() : '';
    const appPassword =
      typeof body.app_password === 'string' ? body.app_password.replace(/\s+/g, '') : '';
    if (!user || !appPassword) {
      return err(c, 'Gmail address and App Password are required', 400);
    }
    const host = typeof body.host === 'string' && body.host.trim() ? body.host.trim() : 'imap.gmail.com';
    const port = typeof body.port === 'number' ? body.port : 993;
    encryptedBlob = await encryptJson({ host, port, user, app_password: appPassword }, c.env.TOKEN_ENC_KEY);
    accountEmail = user;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const meta =
    body.meta && typeof body.meta === 'object' ? JSON.stringify(body.meta) : null;

  await c.env.DB.prepare(
    `INSERT INTO connections (id, kind, label, account_email, scopes, status, encrypted_blob, meta, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, kind, label.slice(0, 80), accountEmail, null, status, encryptedBlob, meta, now, now)
    .run();

  const row = await c.env.DB.prepare(
    `SELECT id, kind, label, account_email, scopes, status,
            CASE WHEN encrypted_blob IS NOT NULL AND length(encrypted_blob) > 0 THEN 1 ELSE 0 END AS has_blob,
            meta, created_at, updated_at
     FROM connections WHERE id = ?`,
  )
    .bind(id)
    .first<Record<string, unknown>>();

  return ok(c, publicConn(row!), 201);
});

connectionRoutes.patch('/api/connections/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id, kind FROM connections WHERE id = ?')
    .bind(id)
    .first<{ id: string; kind: string }>();
  if (!existing) return err(c, 'Connection not found', 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const updates: string[] = [];
  const binds: unknown[] = [];

  if (typeof body.label === 'string' && body.label.trim()) {
    updates.push('label = ?');
    binds.push(body.label.trim().slice(0, 80));
  }
  if (typeof body.status === 'string' && VALID_STATUSES.has(body.status)) {
    updates.push('status = ?');
    binds.push(body.status);
  }
  if (body.app_password && existing.kind === 'gmail_imap') {
    const user = typeof body.user === 'string' ? body.user.trim() : '';
    const appPassword = String(body.app_password).replace(/\s+/g, '');
    if (user && appPassword) {
      const host = typeof body.host === 'string' && body.host.trim() ? body.host.trim() : 'imap.gmail.com';
      const port = typeof body.port === 'number' ? body.port : 993;
      const encryptedBlob = await encryptJson({ host, port, user, app_password: appPassword }, c.env.TOKEN_ENC_KEY);
      updates.push('encrypted_blob = ?', 'account_email = ?', "status = 'active'");
      binds.push(encryptedBlob, user);
    }
  }

  updates.push('updated_at = ?');
  binds.push(new Date().toISOString(), id);

  await c.env.DB.prepare(`UPDATE connections SET ${updates.join(', ')} WHERE id = ?`)
    .bind(...binds)
    .run();

  const row = await c.env.DB.prepare(
    `SELECT id, kind, label, account_email, scopes, status,
            CASE WHEN encrypted_blob IS NOT NULL AND length(encrypted_blob) > 0 THEN 1 ELSE 0 END AS has_blob,
            meta, created_at, updated_at
     FROM connections WHERE id = ?`,
  )
    .bind(id)
    .first<Record<string, unknown>>();

  return ok(c, publicConn(row!));
});

connectionRoutes.delete('/api/connections/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id FROM connections WHERE id = ?').bind(id).first();
  if (!existing) return err(c, 'Connection not found', 404);

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM mappings WHERE connection_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM connections WHERE id = ?').bind(id),
  ]);
  return ok(c, { deleted: true, id });
});

connectionRoutes.get('/api/connections/:id/oauth/start', requireAuth, async (c) => {
  const id = c.req.param('id');
  const conn = await c.env.DB.prepare('SELECT id, kind FROM connections WHERE id = ?')
    .bind(id)
    .first<{ id: string; kind: string }>();
  if (!conn || conn.kind !== 'google_oauth') {
    return err(c, 'Google OAuth connection not found', 404);
  }

  try {
    const origin = new URL(c.req.url).origin;
    const { authUrl, redirectUri } = await buildGoogleAuthUrl(c.env, conn.id, origin);
    if (c.req.query('redirect') === '1') {
      return c.redirect(authUrl, 302);
    }
    return ok(c, { authUrl, redirectUri });
  } catch (e) {
    return err(c, e instanceof Error ? e.message : 'Failed to start OAuth flow', 400);
  }
});

connectionRoutes.get('/api/connections/oauth/callback', async (c) => {
  const oauthError = c.req.query('error');
  if (oauthError) {
    return c.redirect(`/?screen=settings&oauth=error&reason=${encodeURIComponent(oauthError)}`, 302);
  }
  const code = c.req.query('code');
  const state = c.req.query('state');
  if (!code || !state) {
    return c.redirect('/?screen=settings&oauth=error&reason=missing_code_or_state', 302);
  }

  try {
    const { email } = await completeGoogleOAuth(c.env, code, state);
    const qs = new URLSearchParams({ screen: 'settings', oauth: 'connected' });
    if (email) qs.set('email', email);
    return c.redirect(`/?${qs.toString()}`, 302);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'oauth_failed';
    return c.redirect(`/?screen=settings&oauth=error&reason=${encodeURIComponent(msg)}`, 302);
  }
});

connectionRoutes.post('/api/connections/sync', requireAuth, async (c) => {
  try {
    const syncRes = await syncGoogleTasks(c.env);
    await invalidateCalendarCache(c.env);
    return ok(c, syncRes);
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Google sync failed', 502);
  }
});

connectionRoutes.post('/api/connections/:id/discover', requireAuth, async (c) => {
  const id = c.req.param('id');
  try {
    const [taskLists, calendars, sheets] = await Promise.all([
      listTaskLists(c.env, id),
      listCalendars(c.env, id),
      listRecentSpreadsheets(c.env, id, 20),
    ]);
    return ok(c, { taskLists, calendars, sheets });
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Discovery failed', 502);
  }
});

connectionRoutes.post('/api/connections/:id/test', requireAuth, async (c) => {
  const id = c.req.param('id');
  const conn = await c.env.DB.prepare('SELECT id, kind FROM connections WHERE id = ?')
    .bind(id)
    .first<{ id: string; kind: string }>();
  if (!conn) return err(c, 'Connection not found', 404);

  if (conn.kind !== 'google_oauth') {
    return ok(c, { status: 'configured', message: 'Use sync in P6 to test IMAP connections.' });
  }

  try {
    const [lists, cals] = await Promise.all([
      listTaskLists(c.env, id),
      listCalendars(c.env, id),
    ]);
    return ok(c, {
      status: 'active',
      taskListCount: lists.length,
      calendarCount: cals.length,
    });
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Connection test failed', 502);
  }
});
