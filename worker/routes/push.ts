import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { notifyBriefReady } from '../push/vapid';

export const pushRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

pushRoutes.get('/api/push/public-key', requireAuth, (c) => {
  const configured = Boolean(c.env.VAPID_PUBLIC_KEY && c.env.VAPID_PRIVATE_JWK);
  return ok(c, {
    configured,
    publicKey: configured ? c.env.VAPID_PUBLIC_KEY!.trim() : null,
  });
});

pushRoutes.post('/api/push/subscribe', requireAuth, async (c) => {
  let body: {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
  const auth = typeof body.keys?.auth === 'string' ? body.keys.auth.trim() : '';

  if (!endpoint || !p256dh || !auth) {
    return err(c, 'Valid PushSubscription (endpoint, keys.p256dh, keys.auth) required', 400);
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO push_subs (id, endpoint, p256dh, auth, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       p256dh = excluded.p256dh,
       auth = excluded.auth`,
  )
    .bind(crypto.randomUUID(), endpoint, p256dh, auth, now)
    .run();

  return ok(c, { subscribed: true, endpoint }, 201);
});

pushRoutes.delete('/api/push/subscribe', requireAuth, async (c) => {
  let body: { endpoint?: unknown };
  try {
    body = (await c.req.json()) as { endpoint?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  if (!endpoint) return err(c, 'endpoint is required', 400);
  await c.env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();
  return ok(c, { removed: true });
});

pushRoutes.post('/api/push/test', requireAuth, async (c) => {
  const origin = new URL(c.req.url).origin;
  const result = await notifyBriefReady(c.env, {
    type: 'test',
    date: new Date().toISOString().slice(0, 10),
    headline: 'Cadence push channel is connected.',
    clickUrl: `${origin}/?screen=today`,
  });
  return ok(c, result);
});
