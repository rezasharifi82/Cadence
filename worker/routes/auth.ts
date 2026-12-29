import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { clearSessionCookie, createSessionCookie } from '../lib/session';
import { timingSafeEqual } from '../lib/crypto';
import { err, ok } from '../lib/response';
import { requireAuth } from '../middleware/auth';

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function isHttpsRequest(urlStr: string): boolean {
  try {
    return new URL(urlStr).protocol === 'https:';
  } catch {
    return false;
  }
}

authRoutes.post('/api/auth/login', async (c) => {
  let body: { pin?: unknown };
  try {
    body = (await c.req.json()) as { pin?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  if (typeof body.pin !== 'string' || body.pin.trim().length === 0) {
    return err(c, 'PIN is required', 400);
  }

  const suppliedPin = body.pin.trim();
  const pinHashRow = await c.env.DB.prepare(
    'SELECT value FROM settings WHERE key = ?',
  )
    .bind('pin_hash')
    .first<{ value: string }>();

  let matched = false;
  if (pinHashRow?.value) {
    const suppliedHash = await sha256Hex(suppliedPin);
    matched = timingSafeEqual(suppliedHash, pinHashRow.value);
  } else if (c.env.APP_PIN) {
    matched = timingSafeEqual(suppliedPin, c.env.APP_PIN);
  } else {
    return err(c, 'Server PIN is not configured', 503);
  }

  if (!matched) {
    return err(c, 'Incorrect PIN', 401);
  }

  const cookie = await createSessionCookie(c.env.SESSION_SECRET, isHttpsRequest(c.req.url));
  c.header('Set-Cookie', cookie);
  return ok(c, { authenticated: true, role: 'owner' });
});

authRoutes.post('/api/auth/logout', (c) => {
  c.header('Set-Cookie', clearSessionCookie(isHttpsRequest(c.req.url)));
  return ok(c, { authenticated: false });
});

authRoutes.get('/api/me', requireAuth, async (c) => {
  const session = c.get('session');
  const emailRow = await c.env.DB.prepare(
    'SELECT value FROM settings WHERE key = ?',
  )
    .bind('owner_email')
    .first<{ value: string }>();

  return ok(c, {
    authenticated: true,
    user: {
      id: session.sub,
      email: emailRow?.value ?? null,
    },
    expiresAt: new Date(session.exp * 1000).toISOString(),
  });
});
