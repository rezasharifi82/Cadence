import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export function ok<T>(c: Context, data: T, status: ContentfulStatusCode = 200) {
  return c.json({ ok: true as const, data }, status);
}

export function err(c: Context, error: string, status: ContentfulStatusCode = 400) {
  return c.json({ ok: false as const, error }, status);
}
