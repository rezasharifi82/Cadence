import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { fetchReadableWebPage } from '../lib/webfetch';

export const toolRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

toolRoutes.post('/api/tools/webfetch', requireAuth, async (c) => {
  let body: { url?: unknown };
  try {
    body = (await c.req.json()) as { url?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!url) return err(c, 'URL is required', 400);

  try {
    const page = await fetchReadableWebPage(url, 20_000);
    return ok(c, page);
  } catch (e) {
    return err(c, e instanceof Error ? e.message : 'Web fetch failed', 400);
  }
});
