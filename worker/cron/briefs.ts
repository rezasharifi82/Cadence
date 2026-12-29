import type { Env } from '../types';
import { callGemini, getDailyBudgetStatus } from '../gemini/client';
import { listCalendarEvents, type GoogleCalendarEvent } from '../google/apis';
import { loadMappingsWithStatus } from '../google/executor';
import { GLOBAL_SCOPE, type EstimationStatRow } from '../lib/estimator';
import { getLocalTimeParts, type BriefType } from './scheduler';

export interface BriefScene {
  id: string;
  type: 'hero' | 'timeline' | 'task' | 'risk' | 'stat' | 'share' | 'week_day';
  data: Record<string, unknown>;
}

export interface BriefContent {
  headline: string;
  scenes: BriefScene[];
  first_move_task_id: string | null;
  generated_model: string | null;
  skipped: boolean;
  skip_reason?: string;
  stats?: Record<string, unknown>;
}

export interface StoredBriefRecord {
  id: string;
  date: string;
  type: BriefType;
  content: BriefContent;
  generated_at: string | null;
  pushed_at: string | null;
  read_at: string | null;
}

interface TaskSnapshot {
  id: string;
  title: string;
  category: string | null;
  complexity: number | null;
  status: string;
  priority: number | null;
  est_raw_min: number | null;
  est_cal_min: number | null;
  due_at: string | null;
  completed_at: string | null;
}

function parseBriefRow(row: Record<string, unknown>): StoredBriefRecord {
  let content: BriefContent;
  try {
    content = JSON.parse(String(row.content)) as BriefContent;
  } catch {
    content = {
      headline: 'Brief unavailable.',
      scenes: [],
      first_move_task_id: null,
      generated_model: null,
      skipped: true,
    };
  }
  return {
    id: String(row.id),
    date: String(row.date),
    type: String(row.type) as BriefType,
    content,
    generated_at: row.generated_at ? String(row.generated_at) : null,
    pushed_at: row.pushed_at ? String(row.pushed_at) : null,
    read_at: row.read_at ? String(row.read_at) : null,
  };
}

async function loadSettings(db: D1Database) {
  const rows = await db
    .prepare(
      "SELECT key, value FROM settings WHERE key IN ('model_primary', 'model_lite', 'budget_rpd', 'tz')",
    )
    .all<{ key: string; value: string }>();
  const map = new Map<string, string>();
  for (const r of rows.results ?? []) map.set(r.key, r.value);
  return {
    modelPrimary: map.get('model_primary')?.trim() || 'gemini-flash-latest',
    modelLite: map.get('model_lite')?.trim() || 'gemini-flash-lite-latest',
    budgetRpd: Number.parseInt(map.get('budget_rpd') ?? '', 10) || 60,
    tz: map.get('tz')?.trim() || 'UTC',
  };
}

async function gatherCalendarEvents(env: Env, daysAhead: number): Promise<GoogleCalendarEvent[]> {
  try {
    const mappings = await loadMappingsWithStatus(env.DB);
    const calMappings = mappings.filter((m) => m.kind === 'calendar' && m.conn_status === 'active');
    if (calMappings.length === 0) return [];
    const now = new Date();
    const start = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
    const end = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000).toISOString();

    const allEvents: GoogleCalendarEvent[] = [];
    for (const cal of calMappings.slice(0, 3)) {
      try {
        const events = await listCalendarEvents(env, cal.connection_id, cal.external_id, start, end, 25);
        allEvents.push(...events);
      } catch {
        // Non-fatal per-calendar failure.
      }
    }
    return allEvents.sort((a, b) => a.start.localeCompare(b.start));
  } catch {
    return [];
  }
}

async function gatherGmailSubjects(env: Env): Promise<string[]> {
  try {
    const conns = await env.DB.prepare("SELECT id FROM connections WHERE kind = 'gmail_imap'").all<{
      id: string;
    }>();
    const subjects: string[] = [];
    for (const conn of conns.results ?? []) {
      const cached = await env.KV.get(`gmail_cache:${conn.id}`);
      if (!cached) continue;
      const msgs = JSON.parse(cached) as Array<{ from?: string; subject?: string }>;
      for (const m of msgs.slice(0, 5)) {
        if (m.subject) subjects.push(`${m.from ?? 'Unknown'}: ${m.subject}`);
      }
    }
    return subjects.slice(0, 10);
  } catch {
    return [];
  }
}

async function computeStreakDays(db: D1Database, todayDate: string): Promise<number> {
  const res = await db
    .prepare(
      "SELECT DISTINCT substr(completed_at, 1, 10) AS d FROM tasks WHERE status = 'done' AND completed_at IS NOT NULL ORDER BY d DESC LIMIT 60",
    )
    .all<{ d: string }>();
  const days = new Set((res.results ?? []).map((r) => r.d));
  let streak = 0;
  let cursor = new Date(`${todayDate}T12:00:00Z`);
  for (let i = 0; i < 60; i++) {
    const key = cursor.toISOString().slice(0, 10);
    if (days.has(key)) {
      streak += 1;
    } else if (i > 0) {
      break;
    }
    cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
  }
  return streak;
}

function addDays(dateStr: string, offset: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return new Date(d.getTime() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function formatDayLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

function buildMorningFallback(
  date: string,
  tasks: TaskSnapshot[],
  events: GoogleCalendarEvent[],
  gmailSubjects: string[],
): BriefContent {
  const overdue = tasks.filter((t) => t.due_at && t.due_at.slice(0, 10) < date);
  const dueToday = tasks.filter((t) => t.due_at && t.due_at.slice(0, 10) === date);
  const firstMove = tasks[0] ?? null;

  const deadlineCount = overdue.length + dueToday.length;
  const blockCount = events.length;
  const riskCount = overdue.length + (gmailSubjects.length > 5 ? 1 : 0);
  const headline =
    tasks.length === 0 && events.length === 0
      ? 'Clear runway today. Add one task to anchor the morning.'
      : `${deadlineCount} deadline${deadlineCount === 1 ? '' : 's'}, ${blockCount} block${blockCount === 1 ? '' : 's'}, ${riskCount} slip risk${riskCount === 1 ? '' : 's'}.`;

  const blocks = [
    ...events.slice(0, 6).map((e) => ({
      time: e.start.slice(11, 16) || 'All day',
      title: e.summary,
      kind: 'calendar',
    })),
    ...tasks.slice(0, 4).map((t) => ({
      time: t.due_at ? t.due_at.slice(0, 10) : 'Flexible',
      title: t.title,
      minutes: t.est_cal_min ?? t.est_raw_min ?? null,
      kind: 'task',
    })),
  ];

  const risks = [
    ...overdue.slice(0, 3).map((t) => `Overdue: ${t.title} (due ${t.due_at?.slice(0, 10)})`),
    ...(gmailSubjects.length > 0 ? [`${gmailSubjects.length} cached unread email(s) waiting.`] : []),
  ];

  return {
    headline,
    first_move_task_id: firstMove?.id ?? null,
    generated_model: 'deterministic-fallback',
    skipped: false,
    scenes: [
      {
        id: 's1',
        type: 'hero',
        data: { act: 'ACT I', date, label: formatDayLabel(date), headline },
      },
      {
        id: 's2',
        type: 'timeline',
        data: { title: 'The day in order', blocks },
      },
      {
        id: 's3',
        type: 'task',
        data: firstMove
          ? {
              eyebrow: 'First move',
              task_id: firstMove.id,
              title: firstMove.title,
              category: firstMove.category ?? 'general',
              est_cal_min: firstMove.est_cal_min ?? firstMove.est_raw_min ?? 30,
              due_at: firstMove.due_at,
            }
          : {
              eyebrow: 'First move',
              task_id: null,
              title: 'No open tasks queued.',
              est_cal_min: 0,
            },
      },
      {
        id: 's4',
        type: 'risk',
        data: {
          title: 'Watch-outs',
          items: risks.length > 0 ? risks : ['No overdue items or scheduling conflicts detected.'],
        },
      },
    ],
  };
}

function buildEveningContent(
  date: string,
  completedToday: TaskSnapshot[],
  focusMinutes: number,
  minutesByCategory: Record<string, number>,
  accuracyPct: number | null,
  streakDays: number,
  narrative: { headline?: string; summary?: string; model: string },
): BriefContent {
  const headline =
    narrative.headline ||
    (completedToday.length > 0
      ? `You closed ${completedToday.length} task${completedToday.length === 1 ? '' : 's'} across ${focusMinutes} focused minutes.`
      : 'Quiet day on the ledger. Tomorrow resets the slate.');

  const summary =
    narrative.summary ||
    (accuracyPct !== null
      ? `Your estimates landed within ±${accuracyPct}% today. Current streak: ${streakDays} day${streakDays === 1 ? '' : 's'}.`
      : `Log actual minutes or use the timer to unlock accuracy tracking. Streak: ${streakDays} day${streakDays === 1 ? '' : 's'}.`);

  return {
    headline,
    first_move_task_id: null,
    generated_model: narrative.model,
    skipped: false,
    stats: {
      date,
      completedCount: completedToday.length,
      focusMinutes,
      minutesByCategory,
      accuracyPct,
      streakDays,
    },
    scenes: [
      {
        id: 'a',
        type: 'hero',
        data: { act: 'ACT III · WRAPPED', date, label: formatDayLabel(date), headline },
      },
      {
        id: 'b',
        type: 'stat',
        data: {
          label: 'Completed today',
          value: completedToday.length,
          unit: completedToday.length === 1 ? 'task' : 'tasks',
          detail: completedToday.slice(0, 4).map((t) => t.title),
        },
      },
      {
        id: 'c',
        type: 'stat',
        data: {
          label: 'Focus minutes',
          value: focusMinutes,
          unit: 'min',
          bars: Object.entries(minutesByCategory)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([category, minutes]) => ({ category, minutes })),
        },
      },
      {
        id: 'd',
        type: 'stat',
        data: {
          label: 'Estimate accuracy',
          value: accuracyPct !== null ? `±${accuracyPct}%` : '—',
          unit: accuracyPct !== null ? 'typical spread' : 'needs actuals',
          detail: [summary],
        },
      },
      {
        id: 'e',
        type: 'stat',
        data: {
          label: 'Current streak',
          value: streakDays,
          unit: streakDays === 1 ? 'day' : 'days',
          detail: [streakDays > 0 ? 'Keep the chain alive tomorrow morning.' : 'Complete one task tomorrow to start a streak.'],
        },
      },
      {
        id: 'f',
        type: 'share',
        data: {
          date,
          label: formatDayLabel(date),
          headline,
          completedCount: completedToday.length,
          focusMinutes,
          accuracyPct,
          streakDays,
        },
      },
    ],
  };
}

function buildWeeklyContent(
  startDate: string,
  tasks: TaskSnapshot[],
  events: GoogleCalendarEvent[],
  headline: string,
  model: string,
): BriefContent {
  const days: BriefScene[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(startDate, i);
    const dayTasks = tasks.filter((t) => t.due_at && t.due_at.slice(0, 10) === d);
    const dayEvents = events.filter((e) => e.start.slice(0, 10) === d);
    days.push({
      id: `d${i + 1}`,
      type: 'week_day',
      data: {
        date: d,
        label: formatDayLabel(d),
        tasks: dayTasks.map((t) => ({
          id: t.id,
          title: t.title,
          est_cal_min: t.est_cal_min ?? t.est_raw_min ?? null,
          priority: t.priority ?? 3,
        })),
        events: dayEvents.slice(0, 5).map((e) => ({
          title: e.summary,
          time: e.start.slice(11, 16) || 'All day',
        })),
      },
    });
  }

  return {
    headline,
    first_move_task_id: tasks[0]?.id ?? null,
    generated_model: model,
    skipped: false,
    scenes: days,
  };
}

export async function generateBrief(
  env: Env,
  params: { type: BriefType; date?: string; force?: boolean },
): Promise<{ brief: StoredBriefRecord; created: boolean; deduplicated: boolean }> {
  const cfg = await loadSettings(env.DB);
  const date = params.date?.trim() || getLocalTimeParts(new Date(), cfg.tz).date;
  const force = Boolean(params.force);

  // Strict dedupe on (date, type) when not forcing regeneration.
  if (!force) {
    const existing = await env.DB.prepare('SELECT * FROM briefs WHERE date = ? AND type = ?')
      .bind(date, params.type)
      .first<Record<string, unknown>>();
    if (existing) {
      return { brief: parseBriefRow(existing), created: false, deduplicated: true };
    }
  }

  const budget = await getDailyBudgetStatus(env.DB, cfg.budgetRpd);
  let content: BriefContent;

  if (budget.used >= budget.limit) {
    content = {
      headline: 'Brief postponed to tomorrow — daily AI budget reached.',
      scenes: [
        {
          id: 's1',
          type: 'hero',
          data: { date, label: formatDayLabel(date), headline: 'Daily AI budget reached.' },
        },
      ],
      first_move_task_id: null,
      generated_model: null,
      skipped: true,
      skip_reason: 'budget_exhausted',
    };
  } else if (params.type === 'morning') {
    const tasksRes = await env.DB.prepare(
      `SELECT id, title, category, complexity, status, priority, est_raw_min, est_cal_min, due_at, completed_at
       FROM tasks
       WHERE status IN ('open', 'in_progress')
       ORDER BY COALESCE(priority, 0) DESC, CASE WHEN due_at IS NULL THEN 1 ELSE 0 END ASC, due_at ASC
       LIMIT 15`,
    ).all<TaskSnapshot>();
    const tasks = tasksRes.results ?? [];
    const [events, gmailSubjects] = await Promise.all([
      gatherCalendarEvents(env, 1),
      gatherGmailSubjects(env),
    ]);

    content = buildMorningFallback(date, tasks, events, gmailSubjects);

    const prompt = `Write a calm, dry, concrete one-line headline (max 14 words, no exclamation marks, no hype) for a student's morning brief on ${date}.
Open tasks (${tasks.length}): ${tasks.slice(0, 8).map((t) => `${t.title} (~${t.est_cal_min ?? t.est_raw_min ?? 30}m${t.due_at ? `, due ${t.due_at.slice(0, 10)}` : ''})`).join('; ') || 'none'}.
Calendar blocks (${events.length}): ${events.slice(0, 6).map((e) => `${e.start.slice(11, 16)} ${e.summary}`).join('; ') || 'none'}.
Unread email subjects: ${gmailSubjects.slice(0, 5).join('; ') || 'none'}.
Return JSON: {"headline": "...", "risk_note": "..."}`;

    const ai = await callGemini({
      db: env.DB,
      apiKey: env.GEMINI_API_KEY,
      purpose: 'brief',
      modelPrimary: cfg.modelPrimary,
      modelLite: cfg.modelLite,
      budgetRpd: cfg.budgetRpd,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          headline: { type: 'STRING' },
          risk_note: { type: 'STRING' },
        },
        required: ['headline'],
      },
      temperature: 0.4,
      maxOutputTokens: 120,
    });

    if (ai.ok) {
      try {
        const parsed = JSON.parse(ai.text) as { headline?: string; risk_note?: string };
        if (parsed.headline?.trim()) {
          content.headline = parsed.headline.trim();
          content.scenes[0].data.headline = content.headline;
        }
        if (parsed.risk_note?.trim()) {
          const items = Array.isArray(content.scenes[3]?.data.items)
            ? (content.scenes[3].data.items as string[])
            : [];
          content.scenes[3].data.items = [parsed.risk_note.trim(), ...items.filter((i) => !i.startsWith('No overdue'))].slice(0, 4);
        }
        content.generated_model = ai.model;
      } catch {
        // Keep deterministic fallback.
      }
    }
  } else if (params.type === 'evening') {
    const completedRes = await env.DB.prepare(
      `SELECT id, title, category, complexity, status, priority, est_raw_min, est_cal_min, due_at, completed_at
       FROM tasks
       WHERE status = 'done' AND completed_at LIKE ?
       ORDER BY completed_at ASC`,
    )
      .bind(`${date}%`)
      .all<TaskSnapshot>();
    const completedToday = completedRes.results ?? [];

    const minutesRes = await env.DB.prepare(
      `SELECT t.category AS category, SUM(te.minutes) AS mins
       FROM time_entries te
       INNER JOIN tasks t ON t.id = te.task_id
       WHERE te.ended_at LIKE ? AND te.minutes > 0
       GROUP BY t.category`,
    )
      .bind(`${date}%`)
      .all<{ category: string | null; mins: number }>();

    const minutesByCategory: Record<string, number> = {};
    let focusMinutes = 0;
    for (const r of minutesRes.results ?? []) {
      const cat = r.category || 'general';
      const mins = Number(r.mins ?? 0);
      minutesByCategory[cat] = (minutesByCategory[cat] ?? 0) + mins;
      focusMinutes += mins;
    }

    const globalStat = await env.DB.prepare(
      'SELECT scope, n, mu_log_ratio, var_log_ratio FROM estimation_stats WHERE scope = ?',
    )
      .bind(GLOBAL_SCOPE)
      .first<EstimationStatRow>();
    const accuracyPct =
      globalStat && globalStat.n > 0
        ? Math.round((Math.exp(Math.sqrt(Math.max(0.01, globalStat.var_log_ratio))) - 1) * 100)
        : null;
    const streakDays = await computeStreakDays(env.DB, date);

    let narrative = { headline: undefined as string | undefined, summary: undefined as string | undefined, model: 'deterministic-fallback' };
    const ai = await callGemini({
      db: env.DB,
      apiKey: env.GEMINI_API_KEY,
      purpose: 'wrap',
      modelPrimary: cfg.modelPrimary,
      modelLite: cfg.modelLite,
      budgetRpd: cfg.budgetRpd,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Write a calm, understated nightly recap for ${date} (no exclamation marks, no hype).
Completed tasks: ${completedToday.length} (${completedToday.map((t) => t.title).slice(0, 6).join(', ') || 'none'}).
Focus minutes: ${focusMinutes}. Categories: ${JSON.stringify(minutesByCategory)}.
Accuracy spread: ${accuracyPct !== null ? `±${accuracyPct}%` : 'not enough data'}. Streak: ${streakDays} days.
Return JSON: {"headline": "max 14 words", "summary": "1 concise sentence"}`,
            },
          ],
        },
      ],
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          headline: { type: 'STRING' },
          summary: { type: 'STRING' },
        },
        required: ['headline', 'summary'],
      },
      temperature: 0.4,
      maxOutputTokens: 120,
    });
    if (ai.ok) {
      try {
        const parsed = JSON.parse(ai.text) as { headline?: string; summary?: string };
        narrative = {
          headline: parsed.headline?.trim(),
          summary: parsed.summary?.trim(),
          model: ai.model,
        };
      } catch {
        // Keep fallback.
      }
    }

    content = buildEveningContent(
      date,
      completedToday,
      focusMinutes,
      minutesByCategory,
      accuracyPct,
      streakDays,
      narrative,
    );
  } else {
    // Weekly plan (7-day horizon)
    const tasksRes = await env.DB.prepare(
      `SELECT id, title, category, complexity, status, priority, est_raw_min, est_cal_min, due_at, completed_at
       FROM tasks
       WHERE status IN ('open', 'in_progress')
       ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END ASC, due_at ASC, COALESCE(priority,0) DESC
       LIMIT 40`,
    ).all<TaskSnapshot>();
    const tasks = tasksRes.results ?? [];
    const events = await gatherCalendarEvents(env, 7);

    let headline = `${tasks.length} open task${tasks.length === 1 ? '' : 's'} and ${events.length} calendar block${events.length === 1 ? '' : 's'} across the next 7 days.`;
    let model = 'deterministic-fallback';

    const ai = await callGemini({
      db: env.DB,
      apiKey: env.GEMINI_API_KEY,
      purpose: 'weekly',
      modelPrimary: cfg.modelPrimary,
      modelLite: cfg.modelLite,
      budgetRpd: cfg.budgetRpd,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Summarize the next 7 days starting ${date} in one calm sentence (max 16 words, no exclamation marks).
Open tasks (${tasks.length}): ${tasks.slice(0, 10).map((t) => `${t.title}${t.due_at ? ` (${t.due_at.slice(0, 10)})` : ''}`).join('; ') || 'none'}.
Events (${events.length}). Return JSON: {"headline": "..."}`,
            },
          ],
        },
      ],
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { headline: { type: 'STRING' } },
        required: ['headline'],
      },
      temperature: 0.4,
      maxOutputTokens: 80,
    });
    if (ai.ok) {
      try {
        const parsed = JSON.parse(ai.text) as { headline?: string };
        if (parsed.headline?.trim()) {
          headline = parsed.headline.trim();
          model = ai.model;
        }
      } catch {
        // Keep fallback.
      }
    }

    content = buildWeeklyContent(date, tasks, events, headline, model);
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const contentJson = JSON.stringify(content);

  if (force) {
    await env.DB.prepare(
      `INSERT INTO briefs (id, date, type, content, generated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(date, type) DO UPDATE SET
         content = excluded.content,
         generated_at = excluded.generated_at`,
    )
      .bind(id, date, params.type, contentJson, now)
      .run();
  } else {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO briefs (id, date, type, content, generated_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(id, date, params.type, contentJson, now)
      .run();
  }

  const saved = await env.DB.prepare('SELECT * FROM briefs WHERE date = ? AND type = ?')
    .bind(date, params.type)
    .first<Record<string, unknown>>();

  return {
    brief: parseBriefRow(saved!),
    created: true,
    deduplicated: false,
  };
}
