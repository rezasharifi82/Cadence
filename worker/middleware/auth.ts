import { createMiddleware } from 'hono/factory';
import { getCookie } from 'hono/cookie';
import type { AppVariables, Env } from '../types';
import { SESSION_COOKIE_NAME, verifySessionToken } from '../lib/session';
import { err } from '../lib/response';

export const requireAuth = createMiddleware<{ Bindings: Env; Variables: AppVariables }>(
  async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (!token) {
      return err(c, 'Unauthorized', 401);
    }
    const session = await verifySessionToken(token, c.env.SESSION_SECRET);
    if (!session) {
      return err(c, 'Session expired or invalid', 401);
    }
    c.set('session', session);
    await next();
  },
);
