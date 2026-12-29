import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { callGemini } from '../gemini/client';
import {
  computeEwmaUpdate,
  GLOBAL_SCOPE,
  makeScopeKey,
  normalizeCategory,
  predictCalibrated,
  type EstimationStatRow,
} from '../lib/estimator';

export const taskRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const VALID_STATUSES = new Set(['open', 'in_progress', 'done', 'dropped']);

interface TaskRow {
  id: string;
  title: string;
  notes: string | null;
  category: string | null;
  complexity: number | null;
  status: string;
  priority: number | null;
  est_raw_min: number | null;
  est_cal_min: number | null;
  due_at: string | null;
  scheduled_at: string | null;
  external_refs: string | null;
  created_via: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface TimeEntryRow {
  id: string;
  task_id: string;
  started_at: string;
  ended_at: string | null;
  minutes: number | null;
}

const QUICK_ADD_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    category: { type: 'STRING' },
    complexity: { type: 'INTEGER' },
    priority: { type: 'INTEGER' },
    est_raw_min: { type: 'INTEGER' },
    due_guess: { type: 'STRING' },
  },
  required: ['title', 'category', 'complexity', 'priority', 'est_raw_min'],
};

async function loadStatsForScope(db: D1Database, scope: string) {
  const rows = await db
    .prepare('SELECT scope, n, mu_log_ratio, var_log_ratio, updated_at FROM estimation_stats WHERE scope IN (?, ?)')
    .bind(scope, GLOBAL_SCOPE)
    .all<EstimationStatRow>();
  let scopeStat: EstimationStatRow | null = null;
  let globalStat: EstimationStatRow | null = null;
  for (const row of rows.results ?? []) {
    if (row.scope === scope) scopeStat = row;
    if (row.scope === GLOBAL_SCOPE) globalStat = row;
  }
  return { scopeStat, globalStat };
}

async function upsertStat(db: D1Database, row: EstimationStatRow) {
  await db
    .prepare(
      `INSERT INTO estimation_stats (scope, n, mu_log_ratio, var_log_ratio, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope) DO UPDATE SET
         n = excluded.n,
         mu_log_ratio = excluded.mu_log_ratio,
         var_log_ratio = excluded.var_log_ratio,
         updated_at = excluded.updated_at`,
    )
    .bind(row.scope, row.n, row.mu_log_ratio, row.var_log_ratio, row.updated_at ?? new Date().toISOString())
    .run();
}

async function applyCalibrationUpdate(
  db: D1Database,
  category: string | null,
  complexity: number | null,
  actualMin: number,
  estRawMin: number,
) {
  if (!(actualMin > 0) || !(estRawMin > 0)) return null;
  const scope = makeScopeKey(category, complexity);
  const { scopeStat, globalStat } = await loadStatsForScope(db, scope);
  const nowIso = new Date().toISOString();

  const scopeUpdate = computeEwmaUpdate(scopeStat, scope, actualMin, estRawMin, 0.35, nowIso);
  const globalUpdate = computeEwmaUpdate(globalStat, GLOBAL_SCOPE, actualMin, estRawMin, 0.35, nowIso);

  await upsertStat(db, scopeUpdate.next);
  await upsertStat(db, globalUpdate.next);

  return {
    scope,
    actualMin,
    estRawMin,
    factorAfter: Number(Math.exp(scopeUpdate.next.mu_log_ratio).toFixed(3)),
    n: scopeUpdate.next.n,
    reward: Number(scopeUpdate.reward.toFixed(3)),
  };
}

function deterministicQuickParse(text: string) {
  const lower = text.toLowerCase();
  let category = 'general';
  if (/(exam|study|chapter|lecture|notes|quiz|homework|lab|paper|read)/.test(lower)) {
    category = 'study';
  } else if (/(gym|run|workout|walk|yoga|swim)/.test(lower)) {
    category = 'workout';
  } else if (/(email|form|pay|bill|register|appointment|admin|submit)/.test(lower)) {
    category = 'admin';
  } else if (/(buy|clean|cook|laundry|call|errand)/.test(lower)) {
    category = 'personal';
  }

  let estRaw = 30;
  const minMatch = lower.match(/(\d+)\s*(?:m|min|mins|minutes)\b/);
  const hrMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  if (minMatch) {
    estRaw = Math.max(5, Math.min(600, Number.parseInt(minMatch[1], 10)));
  } else if (hrMatch) {
    estRaw = Math.max(15, Math.min(600, Math.round(Number.parseFloat(hrMatch[1]) * 60)));
  } else if (category === 'study') {
    estRaw = 45;
  } else if (category === 'admin') {
    estRaw = 15;
  }

  const complexity = estRaw >= 90 ? 4 : estRaw >= 40 ? 3 : 2;
  const priority = /(urgent|exam|deadline|today|asap|due)/.test(lower) ? 4 : 3;

  return {
    title: text.trim().slice(0, 140),
    category,
    complexity,
    priority,
    est_raw_min: estRaw,
    due_guess: null as string | null,
  };
}

async function enrichTasks(db: D1Database, tasks: TaskRow[]) {
  if (tasks.length === 0) return [];
  const entriesRes = await db
    .prepare('SELECT id, task_id, started_at, ended_at, minutes FROM time_entries ORDER BY started_at DESC')
    .all<TimeEntryRow>();

  const loggedMap = new Map<string, number>();
  const activeMap = new Map<string, { id: string; started_at: string }>();

  for (const entry of entriesRes.results ?? []) {
    if (entry.ended_at === null) {
      if (!activeMap.has(entry.task_id)) {
        activeMap.set(entry.task_id, { id: entry.id, started_at: entry.started_at });
      }
    } else if (typeof entry.minutes === 'number') {
      loggedMap.set(entry.task_id, (loggedMap.get(entry.task_id) ?? 0) + entry.minutes);
    }
  }

  return tasks.map((t) => ({
    ...t,
    logged_minutes: loggedMap.get(t.id) ?? 0,
    active_timer: activeMap.get(t.id) ?? null,
  }));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? Math.round(value) : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

taskRoutes.get('/api/tasks', requireAuth, async (c) => {
  const status = c.req.query('status')?.trim();
  const from = c.req.query('from')?.trim();
  const to = c.req.query('to')?.trim();

  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (status && VALID_STATUSES.has(status)) {
    clauses.push('status = ?');
    binds.push(status);
  }
  if (from) {
    clauses.push('due_at >= ?');
    binds.push(from);
  }
  if (to) {
    clauses.push('due_at <= ?');
    binds.push(to);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `
    SELECT * FROM tasks
    ${whereSql}
    ORDER BY
      CASE status
        WHEN 'in_progress' THEN 0
        WHEN 'open' THEN 1
        WHEN 'done' THEN 2
        ELSE 3
      END ASC,
      COALESCE(priority, 0) DESC,
      CASE WHEN due_at IS NULL THEN 1 ELSE 0 END ASC,
      due_at ASC,
      created_at DESC
  `;

  const stmt = c.env.DB.prepare(sql);
  const res = binds.length > 0 ? await stmt.bind(...binds).all<TaskRow>() : await stmt.all<TaskRow>();
  const enriched = await enrichTasks(c.env.DB, res.results ?? []);
  return ok(c, enriched);
});

taskRoutes.post('/api/tasks/quick-add/parse', requireAuth, async (c) => {
  let body: { text?: unknown };
  try {
    body = (await c.req.json()) as { text?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return err(c, 'Task text is required', 400);

  const settingsRows = await c.env.DB.prepare(
    "SELECT key, value FROM settings WHERE key IN ('model_lite', 'budget_rpd', 'tz')",
  ).all<{ key: string; value: string }>();
  const cfg = new Map<string, string>();
  for (const r of settingsRows.results ?? []) cfg.set(r.key, r.value);

  const modelLite = cfg.get('model_lite')?.trim() || 'gemini-flash-lite-latest';
  const budgetRpd = Number.parseInt(cfg.get('budget_rpd') ?? '', 10) || 60;
  const tz = cfg.get('tz')?.trim() || 'UTC';

  let parsed = deterministicQuickParse(text);
  let fallback = true;
  let fallbackReason: string | null = null;

  const ai = await callGemini({
    db: c.env.DB,
    apiKey: c.env.GEMINI_API_KEY,
    purpose: 'estimate',
    modelPrimary: modelLite,
    modelLite,
    budgetRpd,
    systemInstruction: `Estimate a single student task for quick-add. Current time: ${new Date().toISOString()} (${tz}).
Return concise title, lowercase category (study|admin|personal|workout|general), complexity (1-5), priority (1-5), raw minutes estimate est_raw_min (5-300), and optional ISO due_guess if a date/time is implied.`,
    contents: [{ role: 'user', parts: [{ text }] }],
    responseMimeType: 'application/json',
    responseSchema: QUICK_ADD_SCHEMA,
    temperature: 0.2,
    maxOutputTokens: 180,
  });

  if (ai.ok) {
    try {
      const json = JSON.parse(ai.text) as Record<string, unknown>;
      parsed = {
        title:
          typeof json.title === 'string' && json.title.trim()
            ? json.title.trim().slice(0, 140)
            : parsed.title,
        category: normalizeCategory(typeof json.category === 'string' ? json.category : parsed.category),
        complexity: clampInt(json.complexity, 1, 5, parsed.complexity),
        priority: clampInt(json.priority, 1, 5, parsed.priority),
        est_raw_min: clampInt(json.est_raw_min, 5, 600, parsed.est_raw_min),
        due_guess:
          typeof json.due_guess === 'string' && json.due_guess.trim()
            ? json.due_guess.trim()
            : null,
      };
      fallback = false;
    } catch {
      fallbackReason = 'Model returned non-JSON; used local estimate.';
    }
  } else {
    fallbackReason = ai.error;
  }

  const scope = makeScopeKey(parsed.category, parsed.complexity);
  const { scopeStat, globalStat } = await loadStatsForScope(c.env.DB, scope);
  const prediction = predictCalibrated(
    parsed.est_raw_min,
    scopeStat,
    globalStat,
    parsed.category,
    parsed.complexity,
  );

  return ok(c, {
    ...parsed,
    est_cal_min: prediction.estCalMin,
    low_min: prediction.lowMin,
    high_min: prediction.highMin,
    factor: prediction.factor,
    scope: prediction.scope,
    cold_start: prediction.coldStart,
    source: prediction.source,
    sample_count: prediction.n,
    suggest_calendar_block: parsed.est_raw_min >= 30,
    fallback,
    fallback_reason: fallbackReason,
  });
});

taskRoutes.post('/api/tasks', requireAuth, async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) return err(c, 'Task title is required', 400);

  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;
  const category = normalizeCategory(typeof body.category === 'string' ? body.category : 'general');
  const complexity = clampInt(body.complexity, 1, 5, 3);
  const priority = clampInt(body.priority, 1, 5, 3);
  const status =
    typeof body.status === 'string' && VALID_STATUSES.has(body.status) ? body.status : 'open';
  const estRawMin =
    body.est_raw_min !== undefined && body.est_raw_min !== null && body.est_raw_min !== ''
      ? clampInt(body.est_raw_min, 1, 1440, 30)
      : null;

  let estCalMin: number | null = null;
  if (estRawMin !== null) {
    const scope = makeScopeKey(category, complexity);
    const { scopeStat, globalStat } = await loadStatsForScope(c.env.DB, scope);
    estCalMin = predictCalibrated(estRawMin, scopeStat, globalStat, category, complexity).estCalMin;
  }

  const dueAt = typeof body.due_at === 'string' && body.due_at.trim() ? body.due_at.trim() : null;
  const scheduledAt =
    typeof body.scheduled_at === 'string' && body.scheduled_at.trim()
      ? body.scheduled_at.trim()
      : null;
  const createdVia =
    typeof body.created_via === 'string' && body.created_via.trim()
      ? body.created_via.trim()
      : 'quickadd';

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const completedAt = status === 'done' ? now : null;

  await c.env.DB.prepare(
    `INSERT INTO tasks (
      id, title, notes, category, complexity, status, priority,
      est_raw_min, est_cal_min, due_at, scheduled_at, external_refs,
      created_via, created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      title.slice(0, 200),
      notes,
      category,
      complexity,
      status,
      priority,
      estRawMin,
      estCalMin,
      dueAt,
      scheduledAt,
      null,
      createdVia,
      now,
      now,
      completedAt,
    )
    .run();

  const row = await c.env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<TaskRow>();
  if (!row) return err(c, 'Failed to read created task', 500);
  const [enriched] = await enrichTasks(c.env.DB, [row]);
  return ok(c, enriched, 201);
});

taskRoutes.patch('/api/tasks/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT * FROM tasks WHERE id = ?')
    .bind(id)
    .first<TaskRow>();
  if (!existing) return err(c, 'Task not found', 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const title =
    typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 200) : existing.title;
  const notes =
    body.notes !== undefined
      ? typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim()
        : null
      : existing.notes;
  const category =
    body.category !== undefined
      ? normalizeCategory(typeof body.category === 'string' ? body.category : existing.category)
      : existing.category ?? 'general';
  const complexity =
    body.complexity !== undefined ? clampInt(body.complexity, 1, 5, existing.complexity ?? 3) : existing.complexity ?? 3;
  const priority =
    body.priority !== undefined ? clampInt(body.priority, 1, 5, existing.priority ?? 3) : existing.priority ?? 3;
  const status =
    typeof body.status === 'string' && VALID_STATUSES.has(body.status) ? body.status : existing.status;
  const estRawMin =
    body.est_raw_min !== undefined
      ? body.est_raw_min === null || body.est_raw_min === ''
        ? null
        : clampInt(body.est_raw_min, 1, 1440, existing.est_raw_min ?? 30)
      : existing.est_raw_min;
  const dueAt =
    body.due_at !== undefined
      ? typeof body.due_at === 'string' && body.due_at.trim()
        ? body.due_at.trim()
        : null
      : existing.due_at;
  const scheduledAt =
    body.scheduled_at !== undefined
      ? typeof body.scheduled_at === 'string' && body.scheduled_at.trim()
        ? body.scheduled_at.trim()
        : null
      : existing.scheduled_at;

  const shouldRecalc =
    status !== 'done' &&
    estRawMin !== null &&
    (body.est_raw_min !== undefined || body.category !== undefined || body.complexity !== undefined);

  let estCalMin = existing.est_cal_min;
  if (estRawMin === null) {
    estCalMin = null;
  } else if (shouldRecalc || estCalMin === null) {
    const scope = makeScopeKey(category, complexity);
    const { scopeStat, globalStat } = await loadStatsForScope(c.env.DB, scope);
    estCalMin = predictCalibrated(estRawMin, scopeStat, globalStat, category, complexity).estCalMin;
  }

  const now = new Date().toISOString();
  const transitioningToDone = existing.status !== 'done' && status === 'done';
  const completedAt =
    status === 'done' ? existing.completed_at ?? now : existing.status === 'done' ? null : existing.completed_at;

  let calibrationUpdate = null;

  if (transitioningToDone) {
    // Close any running timer first.
    const activeTimer = await c.env.DB.prepare(
      'SELECT id, started_at FROM time_entries WHERE task_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1',
    )
      .bind(id)
      .first<{ id: string; started_at: string }>();

    if (activeTimer) {
      const elapsedMin = Math.max(
        1,
        Math.round((Date.now() - Date.parse(activeTimer.started_at)) / 60000),
      );
      await c.env.DB.prepare('UPDATE time_entries SET ended_at = ?, minutes = ? WHERE id = ?')
        .bind(now, elapsedMin, activeTimer.id)
        .run();
    }

    const suppliedActual =
      typeof body.actual_minutes === 'number' && Number.isFinite(body.actual_minutes) && body.actual_minutes > 0
        ? Math.max(1, Math.round(body.actual_minutes))
        : null;

    if (suppliedActual !== null) {
      await c.env.DB.prepare(
        'INSERT INTO time_entries (id, task_id, started_at, ended_at, minutes) VALUES (?, ?, ?, ?, ?)',
      )
        .bind(crypto.randomUUID(), id, now, now, suppliedActual)
        .run();
    }

    const sumRow = await c.env.DB.prepare(
      'SELECT COALESCE(SUM(minutes), 0) AS total FROM time_entries WHERE task_id = ? AND ended_at IS NOT NULL',
    )
      .bind(id)
      .first<{ total: number }>();

    const totalActual = Number(sumRow?.total ?? 0);
    if (estRawMin && estRawMin > 0 && totalActual > 0) {
      calibrationUpdate = await applyCalibrationUpdate(c.env.DB, category, complexity, totalActual, estRawMin);
    }
  }

  await c.env.DB.prepare(
    `UPDATE tasks
     SET title = ?, notes = ?, category = ?, complexity = ?, status = ?, priority = ?,
         est_raw_min = ?, est_cal_min = ?, due_at = ?, scheduled_at = ?,
         updated_at = ?, completed_at = ?
     WHERE id = ?`,
  )
    .bind(
      title,
      notes,
      category,
      complexity,
      status,
      priority,
      estRawMin,
      estCalMin,
      dueAt,
      scheduledAt,
      now,
      completedAt,
      id,
    )
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<TaskRow>();
  if (!updated) return err(c, 'Task not found after update', 404);
  const [enriched] = await enrichTasks(c.env.DB, [updated]);
  return ok(c, { ...enriched, calibration_update: calibrationUpdate });
});

taskRoutes.delete('/api/tasks/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id FROM tasks WHERE id = ?').bind(id).first();
  if (!existing) return err(c, 'Task not found', 404);

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM time_entries WHERE task_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(id),
  ]);
  return ok(c, { deleted: true, id });
});

taskRoutes.post('/api/tasks/:id/timer/start', requireAuth, async (c) => {
  const id = c.req.param('id');
  const task = await c.env.DB.prepare('SELECT id, status FROM tasks WHERE id = ?')
    .bind(id)
    .first<{ id: string; status: string }>();
  if (!task) return err(c, 'Task not found', 404);

  const existing = await c.env.DB.prepare(
    'SELECT id, task_id, started_at, ended_at, minutes FROM time_entries WHERE task_id = ? AND ended_at IS NULL LIMIT 1',
  )
    .bind(id)
    .first<TimeEntryRow>();

  if (existing) {
    return ok(c, { entry: existing, alreadyRunning: true });
  }

  const now = new Date().toISOString();
  const entryId = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO time_entries (id, task_id, started_at, ended_at, minutes) VALUES (?, ?, ?, NULL, NULL)',
  )
    .bind(entryId, id, now)
    .run();

  if (task.status === 'open') {
    await c.env.DB.prepare("UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ?")
      .bind(now, id)
      .run();
  }

  return ok(c, {
    entry: { id: entryId, task_id: id, started_at: now, ended_at: null, minutes: null },
    alreadyRunning: false,
  });
});

taskRoutes.post('/api/tasks/:id/timer/stop', requireAuth, async (c) => {
  const id = c.req.param('id');
  const active = await c.env.DB.prepare(
    'SELECT id, task_id, started_at FROM time_entries WHERE task_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1',
  )
    .bind(id)
    .first<{ id: string; task_id: string; started_at: string }>();

  if (!active) return err(c, 'No active timer for this task', 404);

  let overrideMinutes: number | null = null;
  try {
    const body = (await c.req.json()) as { override_minutes?: unknown };
    if (
      typeof body?.override_minutes === 'number' &&
      Number.isFinite(body.override_minutes) &&
      body.override_minutes > 0
    ) {
      overrideMinutes = Math.max(1, Math.round(body.override_minutes));
    }
  } catch {
    // Empty body is valid.
  }

  const now = new Date().toISOString();
  const minutes =
    overrideMinutes ?? Math.max(1, Math.round((Date.now() - Date.parse(active.started_at)) / 60000));

  await c.env.DB.prepare('UPDATE time_entries SET ended_at = ?, minutes = ? WHERE id = ?')
    .bind(now, minutes, active.id)
    .run();

  const sumRow = await c.env.DB.prepare(
    'SELECT COALESCE(SUM(minutes), 0) AS total FROM time_entries WHERE task_id = ? AND ended_at IS NOT NULL',
  )
    .bind(id)
    .first<{ total: number }>();

  return ok(c, {
    entry: { id: active.id, task_id: id, started_at: active.started_at, ended_at: now, minutes },
    totalMinutes: Number(sumRow?.total ?? minutes),
  });
});
