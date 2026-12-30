import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { generateBrief } from '../cron/briefs';
import { getLocalTimeParts, type BriefType } from '../cron/scheduler';
import { fetchLiveCalendarEvents } from '../google/sync';

export const briefRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const VALID_TYPES = new Set<BriefType>(['morning', 'evening', 'weekly']);

function formatRow(row: Record<string, unknown>) {
  let content: unknown = null;
  try {
    content = JSON.parse(String(row.content));
  } catch {
    content = { headline: 'Brief unavailable.', scenes: [], skipped: true };
  }
  return {
    id: row.id,
    date: row.date,
    type: row.type,
    content,
    generated_at: row.generated_at,
    pushed_at: row.pushed_at,
    read_at: row.read_at,
  };
}

briefRoutes.get('/api/today', requireAuth, async (c) => {
  const tzRow = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'tz'").first<{
    value: string;
  }>();
  const tz = tzRow?.value || 'UTC';
  const todayDate = getLocalTimeParts(new Date(), tz).date;

  const [morningRow, eveningRow, weeklyRow, tasksRes, calRes] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM briefs WHERE date = ? AND type = 'morning'")
      .bind(todayDate)
      .first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT id FROM briefs WHERE date = ? AND type = 'evening'")
      .bind(todayDate)
      .first(),
    c.env.DB.prepare("SELECT * FROM briefs WHERE type = 'weekly' ORDER BY date DESC LIMIT 1")
      .first<Record<string, unknown>>(),
    c.env.DB.prepare(
      `SELECT t.*,
         COALESCE((SELECT SUM(te.minutes) FROM time_entries te WHERE te.task_id = t.id AND te.ended_at IS NOT NULL), 0) AS logged_minutes,
         (SELECT te.started_at FROM time_entries te WHERE te.task_id = t.id AND te.ended_at IS NULL LIMIT 1) AS active_started_at
       FROM tasks t
       WHERE t.status IN ('open', 'in_progress')
       ORDER BY
         CASE t.status WHEN 'in_progress' THEN 0 ELSE 1 END ASC,
         COALESCE(t.priority, 0) DESC,
         CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END ASC,
         t.due_at ASC
       LIMIT 20`,
    ).all<Record<string, unknown>>(),
    fetchLiveCalendarEvents(c.env, 7),
  ]);

  const nowMs = Date.now();
  const next24hMs = nowMs + 24 * 60 * 60 * 1000;
  const calendarEvents = calRes.events.filter((e) => {
    const t = Date.parse(e.start);
    return !Number.isNaN(t) && t <= next24hMs;
  });

  return ok(c, {
    date: todayDate,
    tz,
    brief: morningRow ? formatRow(morningRow) : null,
    hasEveningWrap: Boolean(eveningRow),
    weeklyBrief: weeklyRow ? formatRow(weeklyRow) : null,
    tasks: tasksRes.results ?? [],
    calendarEvents,
    upcomingEvents: calRes.events,
    googleConnected: calRes.googleConnected,
    calendarErrors: calRes.errors,
  });
});

briefRoutes.get('/api/briefs', requireAuth, async (c) => {
  const type = c.req.query('type')?.trim() as BriefType | undefined;
  const limit = Math.max(1, Math.min(30, Number.parseInt(c.req.query('limit') ?? '14', 10) || 14));

  const stmt =
    type && VALID_TYPES.has(type)
      ? c.env.DB.prepare('SELECT * FROM briefs WHERE type = ? ORDER BY date DESC LIMIT ?').bind(type, limit)
      : c.env.DB.prepare('SELECT * FROM briefs ORDER BY date DESC, type ASC LIMIT ?').bind(limit);
  const res = await stmt.all<Record<string, unknown>>();
  return ok(c, (res.results ?? []).map(formatRow));
});

briefRoutes.get('/api/briefs/:date', requireAuth, async (c) => {
  const date = c.req.param('date');
  const type = c.req.query('type')?.trim() as BriefType | undefined;

  if (type && VALID_TYPES.has(type)) {
    const row = await c.env.DB.prepare('SELECT * FROM briefs WHERE date = ? AND type = ?')
      .bind(date, type)
      .first<Record<string, unknown>>();
    if (!row) return err(c, 'Brief not found', 404);
    await c.env.DB.prepare('UPDATE briefs SET read_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), String(row.id))
      .run();
    return ok(c, formatRow(row));
  }

  const res = await c.env.DB.prepare('SELECT * FROM briefs WHERE date = ? ORDER BY type ASC')
    .bind(date)
    .all<Record<string, unknown>>();
  return ok(c, (res.results ?? []).map(formatRow));
});

briefRoutes.post('/api/briefs/generate', requireAuth, async (c) => {
  const typeRaw = c.req.query('type')?.trim() as BriefType | undefined;
  const type: BriefType = typeRaw && VALID_TYPES.has(typeRaw) ? typeRaw : 'morning';
  const date = c.req.query('date')?.trim() || undefined;
  const forceParam = c.req.query('force')?.trim();
  const force = forceParam === '1' || forceParam === 'true';

  const result = await generateBrief(c.env, { type, date, force });
  return ok(c, result);
});
