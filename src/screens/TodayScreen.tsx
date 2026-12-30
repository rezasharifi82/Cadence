import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { sceneWindow, usePrefersReducedMotion, useScrollScrub } from '../motion/useScrollScrub';

interface BriefScene {
  id: string;
  type: string;
  data: Record<string, unknown>;
}

interface BriefRecord {
  id: string;
  date: string;
  type: string;
  content: {
    headline: string;
    scenes: BriefScene[];
    first_move_task_id: string | null;
    generated_model: string | null;
    skipped: boolean;
  };
}

interface TodayTask {
  id: string;
  title: string;
  category: string | null;
  est_cal_min: number | null;
  est_raw_min: number | null;
  due_at: string | null;
  status: string;
  logged_minutes: number;
  active_started_at: string | null;
}

interface LiveCalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  calendarName: string;
  calendarId: string;
  connectionId: string;
}

interface TodayPayload {
  date: string;
  tz: string;
  brief: BriefRecord | null;
  hasEveningWrap: boolean;
  tasks: TodayTask[];
  calendarEvents?: LiveCalendarEvent[];
  upcomingEvents?: LiveCalendarEvent[];
  googleConnected?: boolean;
}

export default function TodayScreen({ onNavigate }: { onNavigate: (screen: 'tasks' | 'chat' | 'wrapped') => void }) {
  const [data, setData] = useState<TodayPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const reduced = usePrefersReducedMotion();
  const progress = useScrollScrub(trackRef);

  async function loadToday() {
    setLoading(true);
    setError(null);
    const res = await apiFetch<TodayPayload>('/api/today');
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  }

  useEffect(() => {
    void loadToday();
  }, []);

  async function handleGenerate(force: boolean) {
    setGenerating(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch<{ brief: BriefRecord; deduplicated: boolean }>(
      `/api/briefs/generate?type=morning${force ? '&force=1' : ''}`,
      { method: 'POST' },
    );
    setGenerating(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(res.data.deduplicated ? 'Already generated for today.' : 'Morning brief updated.');
    await loadToday();
  }

  async function handleSyncGoogle() {
    setSyncing(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch<{ imported: number; skipped: number; errors: string[] }>(
      '/api/connections/sync',
      { method: 'POST' },
    );
    setSyncing(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(
      `Synced Google Tasks (${res.data.imported} imported, ${res.data.skipped} unchanged).`,
    );
    await loadToday();
  }

  async function handleStartTask(taskId: string, title: string) {
    const res = await apiFetch(`/api/tasks/${taskId}/timer/start`, { method: 'POST' });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(`Timer started for "${title}".`);
    await loadToday();
  }

  if (loading) {
    return (
      <p className="py-12 text-sm text-[var(--color-ink-muted)]" role="status">
        Loading today…
      </p>
    );
  }

  if (!data) {
    return (
      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
        <p className="text-sm text-[var(--color-danger)]">{error ?? 'Could not load today.'}</p>
        <button
          type="button"
          onClick={() => void loadToday()}
          className="tap-target mt-4 cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
        >
          Retry
        </button>
      </section>
    );
  }

  const scenes = data.brief?.content.scenes ?? [];
  const hero = scenes.find((s) => s.type === 'hero')?.data ?? {
    act: 'ACT I',
    label: data.date,
    headline: data.brief?.content.headline ?? 'Morning brief not generated yet.',
  };
  const timelineBlocks = (scenes.find((s) => s.type === 'timeline')?.data.blocks ?? []) as Array<{
    time?: string;
    title?: string;
    minutes?: number | null;
    kind?: string;
  }>;
  const firstMove = scenes.find((s) => s.type === 'task')?.data ?? (data.tasks[0]
    ? {
        task_id: data.tasks[0].id,
        title: data.tasks[0].title,
        category: data.tasks[0].category ?? 'general',
        est_cal_min: data.tasks[0].est_cal_min ?? data.tasks[0].est_raw_min ?? 30,
      }
    : null);
  const riskItems = ((scenes.find((s) => s.type === 'risk')?.data.items ?? []) as string[]);

  const s1 = reduced ? { opacity: 1, y: 0 } : sceneWindow(progress, 0, 0.28);
  const s2 = reduced ? { opacity: 1, y: 0 } : sceneWindow(progress, 0.24, 0.54);
  const s3 = reduced ? { opacity: 1, y: 0 } : sceneWindow(progress, 0.5, 0.78);
  const s4 = reduced ? { opacity: 1, y: 0 } : sceneWindow(progress, 0.74, 1.0, true);

  return (
    <div className="space-y-8">
      {/* Top action strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="tabular-nums text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
          {String(hero.label ?? data.date)} · {data.tz}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerate(Boolean(data.brief))}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80"
          >
            {generating ? 'Generating…' : data.brief ? 'Refresh brief' : 'Generate morning brief'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('wrapped')}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
          >
            {data.hasEveningWrap ? 'Open Wrapped' : 'Preview Wrapped'}
          </button>
        </div>
      </div>

      {notice && (
        <p role="status" className="text-xs text-[var(--color-accent)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-[var(--color-danger)]">
          {error}
        </p>
      )}

      {/* Cinematic scroll film */}
      {reduced ? (
        <div className="space-y-6">
          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-8">
            <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">Act I</p>
            <h1
              className="mt-3 text-4xl leading-[1.06] text-[var(--color-ink)] sm:text-5xl tracking-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {String(hero.headline)}
            </h1>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
            <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
              The day in order
            </h2>
            {timelineBlocks.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
                No scheduled blocks or tasks yet.
              </p>
            ) : (
              <ol className="mt-4 space-y-2">
                {timelineBlocks.map((b, i) => (
                  <li
                    key={i}
                    className="tabular-nums flex items-baseline justify-between gap-3 border-b border-[var(--color-border)] pb-2 text-sm last:border-b-0"
                  >
                    <span className="text-[var(--color-ink)]">{b.title}</span>
                    <span className="shrink-0 text-xs text-[var(--color-ink-muted)]">
                      {b.time}
                      {b.minutes ? ` · ~${b.minutes}m` : ''}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] p-6">
            <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">
              First move
            </p>
            <h2
              className="mt-2 text-3xl text-[var(--color-ink)] tracking-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {firstMove ? String(firstMove.title) : 'No open tasks queued.'}
            </h2>
            {firstMove && Boolean(firstMove.task_id) && (
              <button
                type="button"
                onClick={() => void handleStartTask(String(firstMove.task_id), String(firstMove.title))}
                className="tap-target mt-4 cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-5 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
              >
                Start ({String(firstMove.est_cal_min ?? 30)} min)
              </button>
            )}
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
            <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
              Watch-outs
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-[var(--color-ink)]">
              {(riskItems.length > 0 ? riskItems : ['No overdue items or conflicts flagged.']).map(
                (item, i) => (
                  <li key={i}>{item}</li>
                ),
              )}
            </ul>
          </section>
        </div>
      ) : (
        <div ref={trackRef} className="relative h-[320svh]">
          <div className="sticky top-[116px] flex h-[calc(100svh-140px)] min-h-[420px] flex-col justify-center overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6 sm:p-10">
            {/* Progress hairline */}
            <div className="absolute top-0 right-0 left-0 h-[2px] bg-[var(--color-border)]">
              <div
                className="h-full bg-[var(--color-accent)]"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </div>

            {/* Scene 1: Hero */}
            <div
              className="pointer-events-none absolute inset-0 flex flex-col justify-center p-6 sm:p-12"
              style={{
                opacity: s1.opacity,
                transform: `translate3d(0, ${s1.y}px, 0)`,
              }}
            >
              <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">
                {String(hero.act ?? 'ACT I')}
              </p>
              <h1
                className="mt-3 max-w-[20ch] text-4xl leading-[1.04] tracking-tight text-[var(--color-ink)] sm:text-6xl"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {String(hero.headline)}
              </h1>
              <p className="mt-6 text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
                Scroll to scrub today
              </p>
            </div>

            {/* Scene 2: Timeline */}
            <div
              className="pointer-events-none absolute inset-0 flex flex-col justify-center p-6 sm:p-12"
              style={{
                opacity: s2.opacity,
                transform: `translate3d(0, ${s2.y}px, 0)`,
              }}
            >
              <p className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
                Scene II · Timeline
              </p>
              <h2
                className="mt-2 text-3xl text-[var(--color-ink)] sm:text-4xl tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                The day in order
              </h2>
              {timelineBlocks.length === 0 ? (
                <p className="mt-4 text-sm text-[var(--color-ink-muted)]">
                  No blocks yet. Add a task or generate your morning brief.
                </p>
              ) : (
                <ol className="mt-5 space-y-2">
                  {timelineBlocks.slice(0, 6).map((b, i) => (
                    <li
                      key={i}
                      className="tabular-nums flex items-baseline justify-between gap-4 border-b border-[var(--color-border)] pb-2 text-sm"
                    >
                      <span className="truncate text-[var(--color-ink)]">{b.title}</span>
                      <span className="shrink-0 text-xs text-[var(--color-ink-muted)]">
                        {b.time}
                        {b.minutes ? ` · ~${b.minutes}m` : ''}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {/* Scene 3: First Move */}
            <div
              className="absolute inset-0 flex flex-col justify-center p-6 sm:p-12"
              style={{
                opacity: s3.opacity,
                transform: `translate3d(0, ${s3.y}px, 0)`,
                pointerEvents: s3.opacity > 0.4 ? 'auto' : 'none',
              }}
            >
              <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">
                Scene III · First move
              </p>
              <h2
                className="mt-2 max-w-[22ch] text-3xl leading-tight text-[var(--color-ink)] sm:text-5xl tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {firstMove ? String(firstMove.title) : 'No open tasks queued.'}
              </h2>
              {firstMove && (
                <p className="tabular-nums mt-3 text-sm text-[var(--color-ink-muted)]">
                  {String(firstMove.category ?? 'general')} · calibrated estimate ~
                  {String(firstMove.est_cal_min ?? 30)} min
                </p>
              )}
              {firstMove && Boolean(firstMove.task_id) && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() =>
                      void handleStartTask(String(firstMove.task_id), String(firstMove.title))
                    }
                    className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-6 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    Start timer
                  </button>
                </div>
              )}
            </div>

            {/* Scene 4: Watch-outs */}
            <div
              className="absolute inset-0 flex flex-col justify-center p-6 sm:p-12"
              style={{
                opacity: s4.opacity,
                transform: `translate3d(0, ${s4.y}px, 0)`,
                pointerEvents: s4.opacity > 0.4 ? 'auto' : 'none',
              }}
            >
              <p className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
                Scene IV · Watch-outs
              </p>
              <h2
                className="mt-2 text-3xl text-[var(--color-ink)] sm:text-4xl tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                What could slip
              </h2>
              <ul className="mt-4 space-y-2 text-sm text-[var(--color-ink)]">
                {(riskItems.length > 0 ? riskItems : ['No overdue items or conflicts flagged.']).map(
                  (item, i) => (
                    <li key={i} className="max-w-[60ch]">
                      — {item}
                    </li>
                  ),
                )}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Live Calendar (next 24h) */}
      <section aria-label="Live calendar" className="space-y-4 border-t border-[var(--color-border)] pt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Today&apos;s Calendar · <span className="tabular-nums">{(data.calendarEvents ?? []).length}</span>
          </h2>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncGoogle()}
            className="min-h-[36px] cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
          >
            {syncing ? 'Syncing…' : 'Sync Google'}
          </button>
        </div>

        {(data.calendarEvents ?? []).length === 0 ? (
          <p className="text-sm text-[var(--color-ink-muted)]">
            {data.googleConnected
              ? 'No calendar events in the next 24 hours.'
              : 'Connect a Google account in Settings to display your live calendar.'}
          </p>
        ) : (
          <ul className="space-y-2">
            {(data.calendarEvents ?? []).map((ev) => (
              <li
                key={ev.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-4 py-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate text-[var(--color-ink)]">{ev.summary}</p>
                  <p className="tabular-nums text-xs text-[var(--color-ink-muted)]">
                    {ev.start.includes('T') ? ev.start.slice(11, 16) : 'All day'} · {ev.calendarName}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Compact task list below the film */}
      <section aria-label="Open tasks" className="space-y-4 border-t border-[var(--color-border)] pt-8">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Up next · <span className="tabular-nums">{data.tasks.length}</span>
          </h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onNavigate('chat')}
              className="min-h-[36px] cursor-pointer text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
            >
              Plan in Chat
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="min-h-[36px] cursor-pointer text-xs text-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
            >
              All tasks
            </button>
          </div>
        </div>

        {data.tasks.length === 0 ? (
          <p className="text-sm text-[var(--color-ink-muted)]">
            No open tasks. Plan your day in Chat or add one in Tasks.
          </p>
        ) : (
          <ul className="space-y-2">
            {data.tasks.slice(0, 6).map((t) => (
              <li
                key={t.id}
                className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-4 py-3 text-sm"
              >
                <span className="truncate text-[var(--color-ink)]">{t.title}</span>
                <span className="tabular-nums shrink-0 text-xs text-[var(--color-ink-muted)]">
                  ~{t.est_cal_min ?? t.est_raw_min ?? '—'}m
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
