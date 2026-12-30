import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api';

interface LiveEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  calendarName: string;
  calendarId: string;
  connectionId: string;
  htmlLink?: string;
}

interface TaskItem {
  id: string;
  title: string;
  est_cal_min: number | null;
  est_raw_min: number | null;
  due_at: string | null;
  status: string;
}

interface DayBucket {
  date: string;
  label: string;
  events: LiveEvent[];
  tasks: TaskItem[];
}

function formatEventTime(iso: string): string {
  if (!iso.includes('T')) return 'All day';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16);
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(d);
}

function buildNextDays(count: number): Array<{ date: string; label: string }> {
  const out: Array<{ date: string; label: string }> = [];
  const base = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(base.getTime() + i * 24 * 60 * 60 * 1000);
    const date = d.toISOString().slice(0, 10);
    const label = new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(d);
    out.push({ date, label });
  }
  return out;
}

export default function WeekScreen() {
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add calendar block form
  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newStart, setNewStart] = useState('10:00');
  const [newEnd, setNewEnd] = useState('11:00');

  async function loadWeek(fresh = false) {
    setLoading(true);
    setError(null);
    const [calRes, taskRes] = await Promise.all([
      apiFetch<{ events: LiveEvent[]; googleConnected: boolean; errors: string[] }>(
        `/api/calendar/events?days=7${fresh ? '&fresh=1' : ''}`,
      ),
      apiFetch<TaskItem[]>('/api/tasks?status=open'),
    ]);
    setLoading(false);
    if (calRes.ok) {
      setEvents(calRes.data.events);
      setGoogleConnected(calRes.data.googleConnected);
      if (calRes.data.errors.length > 0) {
        setError(calRes.data.errors.join(' · '));
      }
    } else {
      setError(calRes.error);
    }
    if (taskRes.ok) {
      setTasks(taskRes.data);
    } else if (!calRes.ok) {
      setError(taskRes.error);
    }
  }

  useEffect(() => {
    void loadWeek();
  }, []);

  async function handleSync() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch<{ imported: number; skipped: number; errors: string[] }>(
      '/api/connections/sync',
      { method: 'POST' },
    );
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(
      `Synced Google Tasks: ${res.data.imported} imported, ${res.data.skipped} unchanged` +
        (res.data.errors.length > 0 ? ` (${res.data.errors.join('; ')})` : '.'),
    );
    await loadWeek(true);
  }

  async function handleAddEvent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const startIso = new Date(`${newDate}T${newStart}:00`).toISOString();
    const endIso = new Date(`${newDate}T${newEnd}:00`).toISOString();
    const res = await apiFetch('/api/calendar/events', {
      method: 'POST',
      body: JSON.stringify({ title: newTitle.trim(), start: startIso, end: endIso }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNewTitle('');
    setNotice(`Added "${newTitle.trim()}" to Google Calendar.`);
    await loadWeek(true);
  }

  async function handleDeleteEvent(ev: LiveEvent) {
    setBusy(true);
    setError(null);
    const qs = new URLSearchParams({
      connection_id: ev.connectionId,
      calendar_id: ev.calendarId,
    });
    const res = await apiFetch(`/api/calendar/events/${encodeURIComponent(ev.id)}?${qs.toString()}`, {
      method: 'DELETE',
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEvents((prev) => prev.filter((item) => item.id !== ev.id));
    setNotice(`Removed "${ev.summary}".`);
  }

  async function handleReschedule(taskId: string, targetDate: string) {
    setError(null);
    const res = await apiFetch(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify({ due_at: `${targetDate}T18:00:00Z` }),
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, due_at: `${targetDate}T18:00:00Z` } : t)),
    );
    setNotice(`Moved task to ${targetDate}.`);
  }

  if (loading) {
    return (
      <p className="py-12 text-sm text-[var(--color-ink-muted)]" role="status">
        Loading week plan…
      </p>
    );
  }

  const dayMeta = buildNextDays(7);
  const buckets: DayBucket[] = dayMeta.map((d) => ({
    ...d,
    events: events.filter((ev) => ev.start.slice(0, 10) === d.date),
    tasks: tasks.filter((t) => t.due_at && t.due_at.slice(0, 10) === d.date),
  }));
  const unscheduled = tasks.filter(
    (t) => !t.due_at || !dayMeta.some((d) => d.date === t.due_at!.slice(0, 10)),
  );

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
            Live 7-day Google Calendar and task schedule.{' '}
            {googleConnected ? `${events.length} events synced.` : 'Connect Google in Settings to load live events.'}
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSync()}
          className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-xs font-medium text-[var(--color-accent-ink)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
        >
          {busy ? 'Syncing…' : 'Sync Google'}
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

      {googleConnected && (
        <form
          onSubmit={handleAddEvent}
          className="grid gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-4 sm:grid-cols-5"
        >
          <input
            type="text"
            aria-label="New calendar event title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Add calendar block…"
            className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)] sm:col-span-2"
          />
          <input
            type="date"
            aria-label="Event date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="tabular-nums tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-2 text-xs text-[var(--color-ink)]"
          />
          <div className="flex gap-1">
            <input
              type="time"
              aria-label="Event start time"
              value={newStart}
              onChange={(e) => setNewStart(e.target.value)}
              className="tabular-nums tap-target w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-1 text-xs text-[var(--color-ink)]"
            />
            <input
              type="time"
              aria-label="Event end time"
              value={newEnd}
              onChange={(e) => setNewEnd(e.target.value)}
              className="tabular-nums tap-target w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-1 text-xs text-[var(--color-ink)]"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !newTitle.trim()}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-accent)] px-3 text-xs text-[var(--color-accent)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
          >
            Add event
          </button>
        </form>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {buckets.map((day) => (
          <section
            key={day.date}
            className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-4"
          >
            <h2 className="tabular-nums text-xs uppercase tracking-widest text-[var(--color-accent)]">
              {day.label}
            </h2>

            {day.events.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-b border-[var(--color-border)] pb-2 text-xs">
                {day.events.map((ev) => (
                  <li key={ev.id} className="flex items-start justify-between gap-2 text-[var(--color-ink)]">
                    <span className="tabular-nums min-w-0">
                      <span className="text-[var(--color-accent)]">{formatEventTime(ev.start)}</span>{' '}
                      {ev.summary}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Delete event ${ev.summary}`}
                      onClick={() => void handleDeleteEvent(ev)}
                      className="shrink-0 cursor-pointer text-[11px] text-[var(--color-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {day.tasks.length === 0 && day.events.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--color-ink-muted)]">Open day.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {day.tasks.map((task) => (
                  <li
                    key={task.id}
                    className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-2 text-xs"
                  >
                    <p className="text-[var(--color-ink)]">{task.title}</p>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="tabular-nums text-[var(--color-ink-muted)]">
                        ~{task.est_cal_min ?? task.est_raw_min ?? '—'}m
                      </span>
                      <select
                        aria-label={`Move "${task.title}" to another day`}
                        value={day.date}
                        onChange={(e) => void handleReschedule(task.id, e.target.value)}
                        className="min-h-[32px] rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-1 text-[11px] text-[var(--color-ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                      >
                        {dayMeta.map((opt) => (
                          <option key={opt.date} value={opt.date}>
                            {opt.label}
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

      {unscheduled.length > 0 && (
        <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-4">
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Backlog / later ({unscheduled.length})
          </h2>
          <ul className="space-y-2">
            {unscheduled.slice(0, 12).map((task) => (
              <li
                key={task.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 py-2 text-xs"
              >
                <span className="text-[var(--color-ink)]">{task.title}</span>
                <select
                  aria-label={`Schedule "${task.title}" on a day`}
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) void handleReschedule(task.id, e.target.value);
                  }}
                  className="min-h-[32px] rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-[11px] text-[var(--color-ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  <option value="">Assign day…</option>
                  {dayMeta.map((opt) => (
                    <option key={opt.date} value={opt.date}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
