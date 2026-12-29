import { describe, expect, it, vi } from 'vitest';
import {
  evaluateCronTriggers,
  getLocalTimeParts,
  isInWindow,
  parseHHMM,
  runScheduledCron,
} from '../worker/cron/scheduler';
import type { Env } from '../worker/types';

describe('cron timezone window logic', () => {
  it('parses HH:MM and checks 15-minute trigger windows', () => {
    expect(parseHHMM('07:30', 0)).toBe(450);
    expect(parseHHMM('21:30', 0)).toBe(1290);
    expect(isInWindow(450, 450, 15)).toBe(true);
    expect(isInWindow(464, 450, 15)).toBe(true);
    expect(isInWindow(465, 450, 15)).toBe(false);
  });

  it('triggers morning brief, evening wrap, and Sunday weekly plan in user timezone', () => {
    const cfg = { tz: 'UTC', briefTime: '07:30', wrapTime: '21:30', weeklyDay: 'sun' };

    expect(evaluateCronTriggers(new Date('2026-12-28T07:35:00Z'), cfg)).toEqual(['morning']);
    // Monday evening: evening only
    expect(evaluateCronTriggers(new Date('2026-12-28T21:32:00Z'), cfg)).toEqual(['evening']);
    // Sunday evening (2026-12-27 is Sunday): evening + weekly
    expect(evaluateCronTriggers(new Date('2026-12-27T21:40:00Z'), cfg)).toEqual([
      'evening',
      'weekly',
    ]);
    // Outside window
    expect(evaluateCronTriggers(new Date('2026-12-27T12:00:00Z'), cfg)).toEqual([]);
  });

  it('converts UTC time cleanly into non-UTC timezone (Asia/Tehran)', () => {
    // 2026-12-30 04:05 UTC = 07:35 Asia/Tehran (+03:30)
    const parts = getLocalTimeParts(new Date('2026-12-30T04:05:00Z'), 'Asia/Tehran');
    expect(parts.date).toBe('2026-12-30');
    expect(parts.minutesOfDay).toBe(7 * 60 + 35);
  });
});

describe('cron dedupe', () => {
  it('generates at most once per (date, type) within the same window', async () => {
    const stored = new Set<string>();
    const env = {
      DB: {
        prepare(sql: string) {
          return {
            async all() {
              if (sql.includes('FROM settings')) {
                return {
                  results: [
                    { key: 'tz', value: 'UTC' },
                    { key: 'brief_time', value: '07:30' },
                    { key: 'wrap_time', value: '21:30' },
                    { key: 'weekly_day', value: 'sun' },
                  ],
                };
              }
              return { results: [] };
            },
            bind(date: string, type: string) {
              return {
                async first() {
                  return stored.has(`${date}:${type}`) ? { id: 'existing' } : null;
                },
              };
            },
          };
        },
      },
    } as unknown as Env;

    const generator = vi.fn(async (_e: Env, p: { type: string; date: string }) => {
      stored.add(`${p.date}:${p.type}`);
      return { created: true, deduplicated: false };
    });

    const tick = new Date('2026-12-30T07:32:00Z');
    const first = await runScheduledCron(env, tick, generator);
    const second = await runScheduledCron(env, tick, generator);

    expect(first.generated).toEqual(['morning']);
    expect(second.generated).toEqual([]);
    expect(second.skippedExisting).toEqual(['morning']);
    expect(generator).toHaveBeenCalledTimes(1);
  });
});
