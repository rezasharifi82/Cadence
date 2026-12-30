import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { clearSessionCookie, createSessionCookie } from '../lib/session';
import { timingSafeEqual, verifyPassword } from '../lib/crypto';
import { err, ok } from '../lib/response';
import { requireAuth } from '../middleware/auth';

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const LOGIN_RATE_LIMIT_MAX = 5;
const LOGIN_RATE_LIMIT_WINDOW_SEC = 900; // 15 minutes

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

function getClientIp(req: Request): string {
  const cfIp = req.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  const xff = req.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'local';
}

authRoutes.post('/api/auth/login', async (c) => {
  const ipKey = `login_fail:${getClientIp(c.req.raw)}`;
  let failCount = 0;
  try {
    const raw = await c.env.KV.get(ipKey);
    failCount = raw ? Number.parseInt(raw, 10) || 0 : 0;
  } catch {
    failCount = 0;
  }

  if (failCount >= LOGIN_RATE_LIMIT_MAX) {
    c.header('Retry-After', String(LOGIN_RATE_LIMIT_WINDOW_SEC));
    return err(c, 'Too many failed login attempts. Try again in 15 minutes.', 429);
  }

  let body: { username?: unknown; password?: unknown; pin?: unknown };
  try {
    body = (await c.req.json()) as { username?: unknown; password?: unknown; pin?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  let matched = false;
  const hasPasswordAuth = Boolean(c.env.AUTH_USERNAME && c.env.AUTH_PASSWORD_HASH);

  if (hasPasswordAuth) {
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return err(c, 'Username and password are required', 400);
    }
    const userOk = timingSafeEqual(username, c.env.AUTH_USERNAME!.trim());
    const passOk = await verifyPassword(password, c.env.AUTH_PASSWORD_HASH!.trim());
    matched = userOk && passOk;
  } else {
    const suppliedPin =
      typeof body.pin === 'string'
        ? body.pin.trim()
        : typeof body.password === 'string'
          ? body.password.trim()
          : '';
    if (!suppliedPin) {
      return err(c, 'Credentials are required', 400);
    }
    const pinHashRow = await c.env.DB.prepare('SELECT value FROM settings WHERE key = ?')
      .bind('pin_hash')
      .first<{ value: string }>();

    if (pinHashRow?.value) {
      const suppliedHash = await sha256Hex(suppliedPin);
      matched = timingSafeEqual(suppliedHash, pinHashRow.value);
    } else if (c.env.APP_PIN) {
      matched = timingSafeEqual(suppliedPin, c.env.APP_PIN);
    } else {
      return err(c, 'Server credentials are not configured', 503);
    }
  }

  if (!matched) {
    const nextCount = failCount + 1;
    try {
      await c.env.KV.put(ipKey, String(nextCount), { expirationTtl: LOGIN_RATE_LIMIT_WINDOW_SEC });
    } catch {
      // Non-fatal if KV write fails temporarily
    }
    return err(c, 'Invalid credentials', 401);
  }

  if (failCount > 0) {
    try {
      await c.env.KV.delete(ipKey);
    } catch {
      // Non-fatal
    }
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
  // Never expose personal email address over /api/me.
  return ok(c, {
    authenticated: true,
    user: {
      id: session.sub,
      email: null,
    },
    expiresAt: new Date(session.exp * 1000).toISOString(),
  });
});
