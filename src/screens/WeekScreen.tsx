import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

interface DayScene {
  id: string;
  type: string;
  data: {
    date: string;
    label: string;
    tasks: Array<{ id: string; title: string; est_cal_min: number | null; priority: number }>;
    events: Array<{ title: string; time: string }>;
  };
}

interface WeeklyBrief {
  id: string;
  date: string;
  content: {
    headline: string;
    scenes: DayScene[];
  };
}

export default function WeekScreen() {
  const [brief, setBrief] = useState<WeeklyBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadWeek() {
    setLoading(true);
    setError(null);
    const res = await apiFetch<WeeklyBrief[]>('/api/briefs?type=weekly&limit=1');
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setBrief(res.data[0] ?? null);
  }

  useEffect(() => {
    void loadWeek();
  }, []);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch<{ brief: WeeklyBrief }>('/api/briefs/generate?type=weekly&force=1', {
      method: 'POST',
    });
    setGenerating(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setBrief(res.data.brief);
    setNotice('Weekly plan updated.');
  }

  async function handleReschedule(taskId: string, newDate: string) {
    setError(null);
    const res = await apiFetch(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify({ due_at: `${newDate}T18:00:00Z` }),
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(`Moved task to ${newDate}.`);
    await handleGenerate();
  }

  if (loading) {
    return (
      <p className="py-12 text-sm text-[var(--color-ink-muted)]" role="status">
        Loading week plan…
      </p>
    );
  }

  const days = brief?.content.scenes ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-3xl leading-tight text-[var(--color-ink)] tracking-tight"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Week
          </h1>
          <p className="mt-1 max-w-[60ch] text-sm text-[var(--color-ink-muted)]">
            {brief?.content.headline ?? 'Sunday evening cron writes your 7-day horizon here.'}
          </p>
        </div>

        <button
          type="button"
          disabled={generating}
          onClick={() => void handleGenerate()}
          className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-xs font-medium text-[var(--color-accent-ink)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
        >
          {generating ? 'Planning…' : brief ? 'Regenerate week' : 'Generate weekly plan'}
        </button>
      </div>

      {notice && (
        <p role="status" className="text-xs text-[var(--color-accent)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {error}
        </p>
      )}

      {days.length === 0 ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
          <p className="text-sm text-[var(--color-ink-muted)]">
            No weekly plan generated yet. Click above to build a 7-day view.
          </p>
        </section>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {days.map((day) => (
            <section
              key={day.id}
              className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-4"
            >
              <h2 className="tabular-nums text-xs uppercase tracking-widest text-[var(--color-accent)]">
                {day.data.label}
              </h2>

              {day.data.events.length > 0 && (
                <ul className="mt-3 space-y-1 border-b border-[var(--color-border)] pb-2 text-xs text-[var(--color-ink-muted)]">
                  {day.data.events.map((ev, i) => (
                    <li key={i} className="tabular-nums">
                      {ev.time} · {ev.title}
                    </li>
                  ))}
                </ul>
              )}

              {day.data.tasks.length === 0 ? (
                <p className="mt-3 text-xs text-[var(--color-ink-muted)]">Open day.</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {day.data.tasks.map((task) => (
                    <li
                      key={task.id}
                      className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-2 text-xs"
                    >
                      <p className="text-[var(--color-ink)]">{task.title}</p>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <span className="tabular-nums text-[var(--color-ink-muted)]">
                          ~{task.est_cal_min ?? '—'}m
                        </span>
                        <select
                          aria-label={`Move "${task.title}" to another day`}
                          value={day.data.date}
                          onChange={(e) => void handleReschedule(task.id, e.target.value)}
                          className="min-h-[32px] rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-1 text-[11px] text-[var(--color-ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                        >
                          {days.map((opt) => (
                            <option key={opt.data.date} value={opt.data.date}>
                              {opt.data.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
