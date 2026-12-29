import type { Env } from '../types';

export type BriefType = 'morning' | 'evening' | 'weekly';
export type WeekdayKey = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';

export interface LocalTimeParts {
  date: string; // YYYY-MM-DD
  minutesOfDay: number; // 0..1439
  weekday: WeekdayKey;
}

export interface CronScheduleConfig {
  tz: string;
  briefTime: string;
  wrapTime: string;
  weeklyDay: string;
}

const WEEKDAY_MAP: Record<string, WeekdayKey> = {
  sun: 'sun',
  mon: 'mon',
  tue: 'tue',
  wed: 'wed',
  thu: 'thu',
  fri: 'fri',
  sat: 'sat',
};

export function getLocalTimeParts(now: Date, tz: string): LocalTimeParts {
  let effectiveTz = tz.trim() || 'UTC';
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: effectiveTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
  } catch {
    effectiveTz = 'UTC';
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: effectiveTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
  }

  const parts = formatter.formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const weekdayRaw = (parts.find((p) => p.type === 'weekday')?.value ?? 'sun').toLowerCase().slice(0, 3);

  return {
    date: `${year}-${month}-${day}`,
    minutesOfDay: hour * 60 + minute,
    weekday: WEEKDAY_MAP[weekdayRaw] ?? 'sun',
  };
}

export function parseHHMM(hhmm: string, fallbackMinutes: number): number {
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallbackMinutes;
  const h = Number.parseInt(m[1], 10);
  const min = Number.parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMinutes;
  return h * 60 + min;
}

export function isInWindow(
  minutesOfDay: number,
  targetMinutes: number,
  windowMin = 15,
): boolean {
  return minutesOfDay >= targetMinutes && minutesOfDay < targetMinutes + windowMin;
}

export function evaluateCronTriggers(now: Date, cfg: CronScheduleConfig): BriefType[] {
  const local = getLocalTimeParts(now, cfg.tz);
  const briefMin = parseHHMM(cfg.briefTime, 7 * 60 + 30);
  const wrapMin = parseHHMM(cfg.wrapTime, 21 * 60 + 30);
  const weeklyDay = WEEKDAY_MAP[cfg.weeklyDay.trim().toLowerCase().slice(0, 3)] ?? 'sun';

  const due: BriefType[] = [];
  if (isInWindow(local.minutesOfDay, briefMin, 15)) {
    due.push('morning');
  }
  if (isInWindow(local.minutesOfDay, wrapMin, 15)) {
    due.push('evening');
    if (local.weekday === weeklyDay) {
      due.push('weekly');
    }
  }
  return due;
}

export type BriefGeneratorFn = (
  env: Env,
  params: { type: BriefType; date: string; force: boolean },
) => Promise<{ created: boolean; deduplicated: boolean }>;

export async function runScheduledCron(
  env: Env,
  now = new Date(),
  generator?: BriefGeneratorFn,
): Promise<{ date: string; checked: BriefType[]; generated: BriefType[]; skippedExisting: BriefType[] }> {
  const rows = await env.DB.prepare(
    "SELECT key, value FROM settings WHERE key IN ('tz', 'brief_time', 'wrap_time', 'weekly_day')",
  ).all<{ key: string; value: string }>();

  const map = new Map<string, string>();
  for (const r of rows.results ?? []) map.set(r.key, r.value);

  const cfg: CronScheduleConfig = {
    tz: map.get('tz') || 'UTC',
    briefTime: map.get('brief_time') || '07:30',
    wrapTime: map.get('wrap_time') || '21:30',
    weeklyDay: map.get('weekly_day') || 'sun',
  };

  const local = getLocalTimeParts(now, cfg.tz);
  const dueTypes = evaluateCronTriggers(now, cfg);
  const generated: BriefType[] = [];
  const skippedExisting: BriefType[] = [];

  for (const type of dueTypes) {
    const existing = await env.DB.prepare(
      'SELECT id FROM briefs WHERE date = ? AND type = ?',
    )
      .bind(local.date, type)
      .first<{ id: string }>();

    if (existing) {
      skippedExisting.push(type);
      continue;
    }

    if (generator) {
      const res = await generator(env, { type, date: local.date, force: false });
      if (res.created) generated.push(type);
      else skippedExisting.push(type);
    } else {
      const { generateBrief } = await import('./briefs');
      const res = await generateBrief(env, { type, date: local.date, force: false });
      if (res.created) {
        generated.push(type);
        const { notifyBriefReady } = await import('../push/vapid');
        await notifyBriefReady(env, {
          type,
          date: local.date,
          headline: res.brief.content.headline,
        });
      } else {
        skippedExisting.push(type);
      }
    }
  }

  return {
    date: local.date,
    checked: dueTypes,
    generated,
    skippedExisting,
  };
}
