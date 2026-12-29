import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { testGeminiModel } from '../gemini/client';

export const settingsRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const DEFAULT_SETTINGS: Record<string, string> = {
  model_primary: 'gemini-flash-latest',
  model_lite: 'gemini-flash-lite-latest',
  budget_rpd: '60',
  brief_time: '07:30',
  wrap_time: '21:30',
  weekly_day: 'sun',
  tz: 'UTC',
  ntfy_topic: '',
  owner_email: '',
};

const ALLOWED_KEYS = new Set([
  ...Object.keys(DEFAULT_SETTINGS),
  'agent_memory',
]);

settingsRoutes.get('/api/settings', requireAuth, async (c) => {
  const rows = await c.env.DB.prepare('SELECT key, value FROM settings').all<{
    key: string;
    value: string;
  }>();

  const merged: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of rows.results ?? []) {
    if (ALLOWED_KEYS.has(row.key)) {
      merged[row.key] = row.value;
    }
  }
  return ok(c, merged);
});

settingsRoutes.put('/api/settings', requireAuth, async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return err(c, 'Expected a JSON object of settings', 400);
  }

  const now = new Date().toISOString();
  const entries = Object.entries(body as Record<string, unknown>);
  const statements: D1PreparedStatement[] = [];

  for (const [key, value] of entries) {
    if (!ALLOWED_KEYS.has(key)) continue;
    if (typeof value !== 'string' && typeof value !== 'number') {
      return err(c, `Invalid value for setting "${key}"`, 400);
    }
    statements.push(
      c.env.DB.prepare(
        'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      ).bind(key, String(value), now),
    );
  }

  if (statements.length > 0) {
    await c.env.DB.batch(statements);
  }

  const rows = await c.env.DB.prepare('SELECT key, value FROM settings').all<{
    key: string;
    value: string;
  }>();
  const merged: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of rows.results ?? []) {
    if (ALLOWED_KEYS.has(row.key)) {
      merged[row.key] = row.value;
    }
  }
  return ok(c, merged);
});

settingsRoutes.post('/api/settings/test-model', requireAuth, async (c) => {
  let body: { model?: unknown };
  try {
    body = (await c.req.json()) as { model?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!model || !/^[a-zA-Z0-9._-]+$/.test(model)) {
    return err(c, 'Valid model ID is required', 400);
  }

  const budgetRow = await c.env.DB.prepare('SELECT value FROM settings WHERE key = ?')
    .bind('budget_rpd')
    .first<{ value: string }>();
  const budgetRpd = Number.parseInt(budgetRow?.value ?? '', 10);

  const result = await testGeminiModel(
    c.env,
    model,
    Number.isFinite(budgetRpd) && budgetRpd > 0 ? budgetRpd : 60,
  );
  if (!result.ok) {
    return err(c, result.error, result.code === 'RATE_LIMITED' ? 429 : 502);
  }
  return ok(c, {
    model: result.model,
    latencyMs: result.latencyMs,
    reply: result.text,
    budget: result.budget,
  });
});
