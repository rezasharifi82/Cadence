import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api';
import { enqueueOfflineAction, flushOfflineQueue, getOfflineQueue } from '../lib/offlineQueue';

interface TaskItem {
  id: string;
  title: string;
  notes: string | null;
  category: string | null;
  complexity: number | null;
  status: 'open' | 'in_progress' | 'done' | 'dropped';
  priority: number | null;
  est_raw_min: number | null;
  est_cal_min: number | null;
  due_at: string | null;
  scheduled_at: string | null;
  created_via: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  logged_minutes: number;
  active_timer: { id: string; started_at: string } | null;
}

interface QuickAddDraft {
  title: string;
  category: string;
  complexity: number;
  priority: number;
  est_raw_min: number;
  est_cal_min: number;
  low_min: number;
  high_min: number;
  factor: number;
  scope: string;
  cold_start: boolean;
  suggest_calendar_block: boolean;
  due_guess: string | null;
  fallback: boolean;
  fallback_reason: string | null;
}

function formatElapsed(startedAtIso: string, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - Date.parse(startedAtIso)) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isDueTodayOrOverdue(dueAt: string | null): boolean {
  if (!dueAt) return false;
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return false;
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return due.getTime() <= endOfToday.getTime();
}

export function TasksScreen() {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [queuedCount, setQueuedCount] = useState(() => getOfflineQueue().length);

  // Quick-add state
  const [quickText, setQuickText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [draft, setDraft] = useState<QuickAddDraft | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  // Completion actuals dialog state
  const [actualDialogTask, setActualDialogTask] = useState<TaskItem | null>(null);
  const [customMinutes, setCustomMinutes] = useState('30');
  const actualDialogRef = useRef<HTMLDialogElement | null>(null);

  // Detail editor dialog state
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const detailDialogRef = useRef<HTMLDialogElement | null>(null);

  async function loadTasks() {
    setLoading(true);
    setError(null);
    const res = await apiFetch<TaskItem[]>('/api/tasks');
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTasks(res.data);
  }

  useEffect(() => {
    void loadTasks();
    const onOnline = () => {
      void flushOfflineQueue().then((res) => {
        setQueuedCount(res.remaining);
        if (res.synced > 0) {
          setNotice(`Synced ${res.synced} queued offline change(s).`);
          void loadTasks();
        }
      });
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  const hasActiveTimer = tasks.some((t) => t.active_timer !== null);
  useEffect(() => {
    if (!hasActiveTimer) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActiveTimer]);

  useEffect(() => {
    const dialog = actualDialogRef.current;
    if (!dialog) return;
    if (actualDialogTask && !dialog.open) dialog.showModal();
    if (!actualDialogTask && dialog.open) dialog.close();
  }, [actualDialogTask]);

  useEffect(() => {
    const dialog = detailDialogRef.current;
    if (!dialog) return;
    if (editingTask && !dialog.open) dialog.showModal();
    if (!editingTask && dialog.open) dialog.close();
  }, [editingTask]);

  async function handleQuickParse(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = quickText.trim();
    if (!text) return;
    setParsing(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch<QuickAddDraft>('/api/tasks/quick-add/parse', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    setParsing(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDraft(res.data);
  }

  async function handleConfirmDraft() {
    if (!draft) return;
    setSavingDraft(true);
    setError(null);
    const res = await apiFetch<TaskItem>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: draft.title,
        category: draft.category,
        complexity: draft.complexity,
        priority: draft.priority,
        est_raw_min: draft.est_raw_min,
        due_at: draft.due_guess,
        created_via: 'quickadd',
      }),
    });
    setSavingDraft(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTasks((prev) => [res.data, ...prev]);
    setDraft(null);
    setQuickText('');
    setNotice(`Added "${res.data.title}" (${res.data.est_cal_min ?? res.data.est_raw_min ?? '—'} min calibrated).`);
  }

  async function handleStartTimer(task: TaskItem) {
    setError(null);
    const res = await apiFetch<{ entry: { id: string; started_at: string } }>(
      `/api/tasks/${task.id}/timer/start`,
      { method: 'POST' },
    );
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNowMs(Date.now());
    setTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? {
              ...t,
              status: t.status === 'open' ? 'in_progress' : t.status,
              active_timer: { id: res.data.entry.id, started_at: res.data.entry.started_at },
            }
          : t,
      ),
    );
  }

  async function handleStopTimer(task: TaskItem) {
    setError(null);
    const res = await apiFetch<{ entry: { minutes: number }; totalMinutes: number }>(
      `/api/tasks/${task.id}/timer/stop`,
      { method: 'POST', body: JSON.stringify({}) },
    );
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? { ...t, active_timer: null, logged_minutes: res.data.totalMinutes }
          : t,
      ),
    );
    setNotice(`Logged ${res.data.entry.minutes} min on "${task.title}".`);
  }

  async function completeTask(task: TaskItem, actualMinutes?: number) {
    setError(null);
    const body: Record<string, unknown> = { status: 'done' };
    if (typeof actualMinutes === 'number' && actualMinutes > 0) {
      body.actual_minutes = actualMinutes;
    }
    const res = await apiFetch<
      TaskItem & {
        calibration_update?: { scope: string; factorAfter: number; n: number } | null;
      }
    >(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      if (res.offline) {
        const nextQueue = enqueueOfflineAction({
          kind: 'complete_task',
          taskId: task.id,
          actualMinutes,
        });
        setQueuedCount(nextQueue.length);
        setActualDialogTask(null);
        setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: 'done' } : t)));
        setNotice('Offline: completion queued and will sync when you reconnect.');
        return;
      }
      setError(res.error);
      return;
    }
    setActualDialogTask(null);
    setTasks((prev) => prev.map((t) => (t.id === task.id ? res.data : t)));
    if (res.data.calibration_update) {
      const cu = res.data.calibration_update;
      setNotice(
        `Completed "${task.title}". Updated ${cu.scope.replace(/^category:/, '')} to ×${cu.factorAfter.toFixed(2)} (n=${cu.n}).`,
      );
    } else {
      setNotice(`Completed "${task.title}".`);
    }
  }

  function handleToggleComplete(task: TaskItem) {
    if (task.status === 'done') {
      void (async () => {
        const res = await apiFetch<TaskItem>(`/api/tasks/${task.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'open' }),
        });
        if (res.ok) {
          setTasks((prev) => prev.map((t) => (t.id === task.id ? res.data : t)));
        } else {
          setError(res.error);
        }
      })();
      return;
    }

    // If no timer was used and no minutes logged yet, ask for actual minutes to teach the estimator.
    if (task.logged_minutes === 0 && task.active_timer === null) {
      setCustomMinutes(String(task.est_cal_min ?? task.est_raw_min ?? 30));
      setActualDialogTask(task);
      return;
    }

    void completeTask(task);
  }

  async function handleSaveDetails(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingTask) return;
    setError(null);
    const res = await apiFetch<TaskItem>(`/api/tasks/${editingTask.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: editingTask.title,
        notes: editingTask.notes,
        category: editingTask.category,
        complexity: editingTask.complexity,
        priority: editingTask.priority,
        est_raw_min: editingTask.est_raw_min,
        due_at: editingTask.due_at,
      }),
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTasks((prev) => prev.map((t) => (t.id === editingTask.id ? res.data : t)));
    setEditingTask(null);
    setNotice(`Saved "${res.data.title}".`);
  }

  async function handleDeleteTask(taskId: string) {
    const res = await apiFetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    setEditingTask(null);
  }

  const todayTasks = tasks.filter(
    (t) => t.status === 'in_progress' || (t.status === 'open' && isDueTodayOrOverdue(t.due_at)),
  );
  const nextTasks = tasks.filter((t) => t.status === 'open' && !isDueTodayOrOverdue(t.due_at));
  const doneTasks = tasks.filter((t) => t.status === 'done');

  function renderTaskRow(task: TaskItem) {
    const est = task.est_cal_min ?? task.est_raw_min;
    const isDone = task.status === 'done';
    return (
      <li
        key={task.id}
        className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-4"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <button
            type="button"
            aria-label={isDone ? `Mark "${task.title}" open` : `Complete "${task.title}"`}
            aria-pressed={isDone}
            onClick={() => handleToggleComplete(task)}
            className={`tap-target shrink-0 cursor-pointer rounded-[var(--radius-md)] border text-xs font-medium transition-colors duration-[var(--dur-micro)] ${
              isDone
                ? 'border-[var(--color-accent)] bg-[var(--color-surface-2)] text-[var(--color-accent)]'
                : 'border-[var(--color-border-strong)] bg-[var(--color-canvas)] text-[var(--color-ink-muted)] hover:border-[var(--color-accent)] hover:text-[var(--color-ink)]'
            }`}
          >
            {isDone ? 'Done' : 'Check'}
          </button>

          <div className="min-w-0 flex-1">
            <p
              className={`text-sm font-medium ${
                isDone ? 'text-[var(--color-ink-muted)] line-through' : 'text-[var(--color-ink)]'
              }`}
            >
              {task.title}
            </p>
            <div className="tabular-nums mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--color-ink-muted)]">
              <span>{task.category ?? 'general'} · z{task.complexity ?? 3}</span>
              {est !== null && (
                <span>
                  ~{est} min
                  {task.est_raw_min !== null && task.est_cal_min !== task.est_raw_min
                    ? ` (raw ${task.est_raw_min})`
                    : ''}
                </span>
              )}
              {task.logged_minutes > 0 && <span>{task.logged_minutes} min actual</span>}
              {task.due_at && <span>Due {task.due_at.slice(0, 10)}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isDone &&
            (task.active_timer ? (
              <button
                type="button"
                onClick={() => void handleStopTimer(task)}
                className="tabular-nums tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-3 text-xs font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
              >
                Stop · {formatElapsed(task.active_timer.started_at, nowMs)}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartTimer(task)}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
              >
                Start
              </button>
            ))}

          <button
            type="button"
            onClick={() => setEditingTask({ ...task })}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink-muted)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-ink)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
          >
            Details
          </button>
        </div>
      </li>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1
            className="text-3xl leading-tight text-[var(--color-ink)] tracking-tight"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Tasks
          </h1>
          <p className="mt-2 max-w-[60ch] text-sm text-[var(--color-ink-muted)]">
            Quick-add calibrates estimates automatically. Finishing tasks with a timer or actual
            minutes updates the estimator.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setError(null);
            void apiFetch<{ imported: number; skipped: number; errors: string[] }>(
              '/api/connections/sync',
              { method: 'POST' },
            ).then((res) => {
              if (!res.ok) {
                setError(res.error);
                return;
              }
              setNotice(
                `Google Tasks synced: ${res.data.imported} imported, ${res.data.skipped} unchanged` +
                  (res.data.errors.length > 0 ? ` (${res.data.errors.join('; ')})` : '.'),
              );
              void loadTasks();
            });
          }}
          className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-accent)] px-4 text-xs text-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
        >
          Sync Google Tasks
        </button>
      </div>

      <form onSubmit={handleQuickParse} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="quick-add-input" className="sr-only">
          Quick-add task
        </label>
        <input aria-label="e.g. Rewrite databases chapter 4 notes"
          id="quick-add-input"
          type="text"
          value={quickText}
          disabled={parsing}
          onChange={(e) => setQuickText(e.target.value)}
          placeholder="e.g. Rewrite databases chapter 4 notes"
          className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] px-4 text-sm text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] focus:border-[var(--color-accent)] motion-reduce:transition-none"
        />
        <button
          type="submit"
          disabled={parsing || quickText.trim().length === 0}
          className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-5 text-sm font-medium text-[var(--color-accent-ink)] transition-opacity duration-[var(--dur-micro)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80"
        >
          {parsing ? 'Estimating…' : 'Estimate'}
        </button>
      </form>

      {draft && (
        <section
          aria-label="Confirm quick-add task"
          className="rounded-[var(--radius-lg)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] p-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">
              Calibrated preview{draft.fallback ? ' · local estimate' : ''}
            </p>
            <p className="tabular-nums text-xs text-[var(--color-ink-muted)]">
              ~{draft.est_cal_min} min (band {draft.low_min}–{draft.high_min} min · ×
              {draft.factor.toFixed(2)})
            </p>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-[var(--color-ink-muted)] sm:col-span-2">
              Title
              <input aria-label="Field value"
                type="text"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <label className="text-xs text-[var(--color-ink-muted)]">
              Category
              <input aria-label="Field value"
                type="text"
                value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                className="tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-[var(--color-ink-muted)]">
                Raw min
                <input aria-label="Field value"
                  type="number"
                  min={1}
                  max={1440}
                  value={draft.est_raw_min}
                  onChange={(e) =>
                    setDraft({ ...draft, est_raw_min: Number.parseInt(e.target.value, 10) || 15 })
                  }
                  className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-2 text-sm text-[var(--color-ink)]"
                />
              </label>
              <label className="text-xs text-[var(--color-ink-muted)]">
                Complexity
                <select aria-label="Field value"
                  value={draft.complexity}
                  onChange={(e) =>
                    setDraft({ ...draft, complexity: Number.parseInt(e.target.value, 10) || 3 })
                  }
                  className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-2 text-sm text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {draft.cold_start && (
            <p className="mt-3 text-xs text-[var(--color-ink-muted)]">
              Cold start for {draft.scope}: wide band shown until 3 completions are logged.
            </p>
          )}
          {draft.suggest_calendar_block && (
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              Duration is 30+ min — consider blocking calendar time once Google Calendar connects in
              P5.
            </p>
          )}
          {draft.fallback_reason && (
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">{draft.fallback_reason}</p>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-4 text-sm text-[var(--color-ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingDraft}
              onClick={() => void handleConfirmDraft()}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
            >
              {savingDraft ? 'Adding…' : 'Add task'}
            </button>
          </div>
        </section>
      )}

      {queuedCount > 0 && (
        <p role="status" className="rounded-[var(--radius-md)] border border-[var(--color-accent)] bg-[var(--color-surface-1)] px-3 py-2 text-xs text-[var(--color-accent)]">
          {queuedCount} offline change{queuedCount === 1 ? '' : 's'} queued — will sync automatically on reconnect.
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-[var(--color-accent)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-[var(--color-ink-muted)]" role="status">
          Loading tasks…
        </p>
      ) : tasks.length === 0 ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
          <p className="text-sm text-[var(--color-ink-muted)]">
            No tasks yet. Use quick-add above to create your first calibrated task.
          </p>
        </section>
      ) : (
        <div className="space-y-6">
          <section aria-label="Today tasks">
            <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
              Today · <span className="tabular-nums">{todayTasks.length}</span>
            </h2>
            {todayTasks.length === 0 ? (
              <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
                Nothing active or due today.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">{todayTasks.map(renderTaskRow)}</ul>
            )}
          </section>

          <section aria-label="Next tasks">
            <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
              Next · <span className="tabular-nums">{nextTasks.length}</span>
            </h2>
            {nextTasks.length === 0 ? (
              <p className="mt-2 text-xs text-[var(--color-ink-muted)]">No upcoming tasks.</p>
            ) : (
              <ul className="mt-3 space-y-2">{nextTasks.map(renderTaskRow)}</ul>
            )}
          </section>

          {doneTasks.length > 0 && (
            <section aria-label="Done tasks">
              <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
                Done · <span className="tabular-nums">{doneTasks.length}</span>
              </h2>
              <ul className="mt-3 space-y-2">{doneTasks.map(renderTaskRow)}</ul>
            </section>
          )}
        </div>
      )}

      {/* Completion actuals prompt */}
      <dialog
        ref={actualDialogRef}
        onCancel={() => setActualDialogTask(null)}
        className="m-auto w-[min(92vw,420px)] rounded-[var(--radius-xl)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] p-6 text-[var(--color-ink)] backdrop:bg-black/70"
      >
        {actualDialogTask && (
          <div>
            <h2
              className="text-2xl leading-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              How long did it actually take?
            </h2>
            <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
              {actualDialogTask.title}
              {actualDialogTask.est_raw_min ? ` (raw estimate ${actualDialogTask.est_raw_min} min)` : ''}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {[15, 30, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => void completeTask(actualDialogTask, mins)}
                  className="tabular-nums tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-4 text-sm text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] hover:text-[var(--color-accent)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
                >
                  {mins}m
                </button>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <label htmlFor="actual-custom-min" className="sr-only">
                Custom minutes
              </label>
              <input aria-label="actual custom min"
                id="actual-custom-min"
                type="number"
                min={1}
                max={1440}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                className="tabular-nums tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
              <button
                type="button"
                onClick={() =>
                  void completeTask(
                    actualDialogTask,
                    Math.max(1, Number.parseInt(customMinutes, 10) || 30),
                  )
                }
                className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
              >
                Complete
              </button>
            </div>
            <div className="mt-4 flex justify-between">
              <button
                type="button"
                onClick={() => void completeTask(actualDialogTask)}
                className="tap-target cursor-pointer text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
              >
                Skip actuals
              </button>
              <button
                type="button"
                onClick={() => setActualDialogTask(null)}
                className="tap-target cursor-pointer text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Task details editor dialog */}
      <dialog
        ref={detailDialogRef}
        onCancel={() => setEditingTask(null)}
        className="m-auto w-[min(92vw,480px)] rounded-[var(--radius-xl)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] p-6 text-[var(--color-ink)] backdrop:bg-black/70"
      >
        {editingTask && (
          <form onSubmit={handleSaveDetails} className="space-y-4">
            <h2
              className="text-2xl leading-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Task details
            </h2>
            <label className="block text-xs text-[var(--color-ink-muted)]">
              Title
              <input aria-label="Field value"
                type="text"
                value={editingTask.title}
                onChange={(e) => setEditingTask({ ...editingTask, title: e.target.value })}
                className="tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <label className="block text-xs text-[var(--color-ink-muted)]">
              Notes
              <textarea
                rows={3}
                value={editingTask.notes ?? ''}
                onChange={(e) => setEditingTask({ ...editingTask, notes: e.target.value })}
                className="mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] p-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="text-xs text-[var(--color-ink-muted)]">
                Category
                <input aria-label="Field value"
                  type="text"
                  value={editingTask.category ?? 'general'}
                  onChange={(e) => setEditingTask({ ...editingTask, category: e.target.value })}
                  className="tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-2 text-sm text-[var(--color-ink)]"
                />
              </label>
              <label className="text-xs text-[var(--color-ink-muted)]">
                Complexity
                <select aria-label="Field value"
                  value={editingTask.complexity ?? 3}
                  onChange={(e) =>
                    setEditingTask({
                      ...editingTask,
                      complexity: Number.parseInt(e.target.value, 10) || 3,
                    })
                  }
                  className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-2 text-sm text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-[var(--color-ink-muted)]">
                Priority
                <select aria-label="Field value"
                  value={editingTask.priority ?? 3}
                  onChange={(e) =>
                    setEditingTask({
                      ...editingTask,
                      priority: Number.parseInt(e.target.value, 10) || 3,
                    })
                  }
                  className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-2 text-sm text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-[var(--color-ink-muted)]">
                Raw min
                <input aria-label="Field value"
                  type="number"
                  min={1}
                  max={1440}
                  value={editingTask.est_raw_min ?? ''}
                  onChange={(e) =>
                    setEditingTask({
                      ...editingTask,
                      est_raw_min: e.target.value ? Number.parseInt(e.target.value, 10) : null,
                    })
                  }
                  className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-2 text-sm text-[var(--color-ink)]"
                />
              </label>
            </div>
            <label className="block text-xs text-[var(--color-ink-muted)]">
              Due (ISO or YYYY-MM-DD)
              <input aria-label="Field value"
                type="text"
                value={editingTask.due_at ?? ''}
                onChange={(e) =>
                  setEditingTask({ ...editingTask, due_at: e.target.value || null })
                }
                className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => void handleDeleteTask(editingTask.id)}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-danger)] px-3 text-xs text-[var(--color-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
              >
                Delete
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-4 text-sm text-[var(--color-ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  Save
                </button>
              </div>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
