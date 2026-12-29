import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api';

type IntakeTarget = 'tasks' | 'calendar' | 'sheet';

interface IntakeQuestion {
  topic: string;
  hint: string;
  chips?: string[];
}

interface IntakeSubtask {
  title: string;
  est_raw_min: number;
  category: string;
  complexity: number;
  due?: string;
  targets: IntakeTarget[];
}

interface IntakeCalendarBlock {
  title: string;
  start: string;
  end: string;
}

interface IntakeProposal {
  title: string;
  subtasks: IntakeSubtask[];
  calendar_blocks: IntakeCalendarBlock[];
  sheet_writes: Array<{ mapping_id: string; row: Record<string, string> }>;
  assumptions?: string[];
  questions_remaining: number;
}

interface IntakeTurn {
  kind: 'question' | 'proposal' | 'ack' | 'smalltalk';
  text: string;
  question?: IntakeQuestion;
  proposal?: IntakeProposal;
}

interface BudgetStatus {
  used: number;
  limit: number;
  remaining: number;
}

interface ThreadSummary {
  threadId: string;
  messageCount: number;
  lastMessageAt: string;
  preview: string;
}

type ChatMessageItem =
  | {
      id: string;
      role: 'user';
      text: string;
      createdAt: string;
    }
  | {
      id: string;
      role: 'agent';
      turn: IntakeTurn;
      model?: string;
      downgraded?: boolean;
      createdAt: string;
    };

const ALL_TARGETS: IntakeTarget[] = ['tasks', 'calendar', 'sheet'];

interface ProposalCardProps {
  threadId: string;
  initial: IntakeProposal;
  onConfirmed: (ackId: string, text: string) => void;
}

function ProposalCard({ threadId, initial, onConfirmed }: ProposalCardProps) {
  const [draft, setDraft] = useState<IntakeProposal>(() => ({
    ...initial,
    subtasks: initial.subtasks.map((s) => ({ ...s, targets: [...s.targets] })),
    calendar_blocks: initial.calendar_blocks.map((b) => ({ ...b })),
    sheet_writes: initial.sheet_writes.map((w) => ({ ...w, row: { ...w.row } })),
  }));
  const [status, setStatus] = useState<'editing' | 'confirming' | 'confirmed' | 'cancelled'>(
    'editing',
  );
  const [error, setError] = useState<string | null>(null);

  function updateSubtask(index: number, patch: Partial<IntakeSubtask>) {
    setDraft((prev) => ({
      ...prev,
      subtasks: prev.subtasks.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    }));
  }

  function toggleTarget(index: number, target: IntakeTarget) {
    setDraft((prev) => ({
      ...prev,
      subtasks: prev.subtasks.map((s, i) => {
        if (i !== index) return s;
        const has = s.targets.includes(target);
        const next = has ? s.targets.filter((t) => t !== target) : [...s.targets, target];
        return { ...s, targets: next.length > 0 ? next : ['tasks'] };
      }),
    }));
  }

  function addSubtask() {
    setDraft((prev) => ({
      ...prev,
      subtasks: [
        ...prev.subtasks,
        { title: 'New subtask', est_raw_min: 30, category: 'study', complexity: 3, targets: ['tasks'] },
      ],
    }));
  }

  function removeSubtask(index: number) {
    setDraft((prev) => ({
      ...prev,
      subtasks: prev.subtasks.filter((_, i) => i !== index),
    }));
  }

  async function handleConfirm() {
    setStatus('confirming');
    setError(null);
    const res = await apiFetch<{ confirmed: boolean; ackId: string; message: string }>(
      '/api/chat/proposal/confirm',
      {
        method: 'POST',
        body: JSON.stringify({ thread_id: threadId, proposal: draft }),
      },
    );
    if (!res.ok) {
      setError(res.error);
      setStatus('editing');
      return;
    }
    setStatus('confirmed');
    onConfirmed(res.data.ackId, res.data.message);
  }

  if (status === 'cancelled') {
    return (
      <div className="mt-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-4">
        <p className="text-sm text-[var(--color-ink-muted)]">Proposal dismissed.</p>
      </div>
    );
  }

  const totalMin = draft.subtasks.reduce((sum, s) => sum + Math.max(0, s.est_raw_min || 0), 0);

  return (
    <section
      aria-label="Editable plan proposal"
      className="mt-3 rounded-[var(--radius-lg)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">
          Draft plan · editable
        </p>
        <p className="tabular-nums text-xs text-[var(--color-ink-muted)]">
          {draft.subtasks.length} subtask{draft.subtasks.length === 1 ? '' : 's'} · {totalMin} min raw
        </p>
      </div>

      <div className="mt-3">
        <label htmlFor={`proposal-title-${threadId}`} className="sr-only">
          Plan title
        </label>
        <input aria-label="Input field"
          id={`proposal-title-${threadId}`}
          type="text"
          value={draft.title}
          disabled={status === 'confirmed'}
          onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
          className="tap-target w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-lg text-[var(--color-ink)]"
          style={{ fontFamily: 'var(--font-display)' }}
        />
      </div>

      {draft.assumptions && draft.assumptions.length > 0 && (
        <div className="mt-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 py-2">
          <p className="text-xs uppercase tracking-wider text-[var(--color-ink-muted)]">
            Assumptions
          </p>
          <ul className="mt-1 space-y-1 text-xs text-[var(--color-ink-muted)]">
            {draft.assumptions.map((a, idx) => (
              <li key={idx}>• {a}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 space-y-3">
        {draft.subtasks.map((sub, idx) => (
          <div
            key={idx}
            className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3"
          >
            <div className="flex items-start gap-2">
              <label className="sr-only" htmlFor={`subtask-title-${idx}`}>
                Subtask {idx + 1} title
              </label>
              <input aria-label="Input field"
                id={`subtask-title-${idx}`}
                type="text"
                value={sub.title}
                disabled={status === 'confirmed'}
                onChange={(e) => updateSubtask(idx, { title: e.target.value })}
                className="min-h-[44px] flex-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-3 text-sm text-[var(--color-ink)]"
              />
              {status === 'editing' && draft.subtasks.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeSubtask(idx)}
                  aria-label={`Remove subtask ${idx + 1}`}
                  className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink-muted)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-ink)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
                >
                  Remove
                </button>
              )}
            </div>

            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="text-xs text-[var(--color-ink-muted)]">
                Minutes
                <input aria-label="Field value"
                  type="number"
                  min={5}
                  max={600}
                  value={sub.est_raw_min}
                  disabled={status === 'confirmed'}
                  onChange={(e) =>
                    updateSubtask(idx, { est_raw_min: Number.parseInt(e.target.value, 10) || 15 })
                  }
                  className="tabular-nums mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-sm text-[var(--color-ink)]"
                />
              </label>
              <label className="text-xs text-[var(--color-ink-muted)]">
                Category
                <input aria-label="Field value"
                  type="text"
                  value={sub.category}
                  disabled={status === 'confirmed'}
                  onChange={(e) => updateSubtask(idx, { category: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-sm text-[var(--color-ink)]"
                />
              </label>
              <label className="text-xs text-[var(--color-ink-muted)]">
                Complexity (1–5)
                <select aria-label="Field value"
                  value={sub.complexity}
                  disabled={status === 'confirmed'}
                  onChange={(e) =>
                    updateSubtask(idx, { complexity: Number.parseInt(e.target.value, 10) || 3 })
                  }
                  className="tabular-nums mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-sm text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-[var(--color-ink-muted)]">
                Due
                <input
                  type="text"
                  aria-label="Optional ISO" placeholder="Optional ISO"
                  value={sub.due ?? ''}
                  disabled={status === 'confirmed'}
                  onChange={(e) => updateSubtask(idx, { due: e.target.value || undefined })}
                  className="tabular-nums mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-sm text-[var(--color-ink)]"
                />
              </label>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[var(--color-ink-muted)]">Targets:</span>
              {ALL_TARGETS.map((target) => {
                const active = sub.targets.includes(target);
                return (
                  <button
                    key={target}
                    type="button"
                    disabled={status === 'confirmed'}
                    aria-pressed={active}
                    onClick={() => toggleTarget(idx, target)}
                    className={`min-h-[36px] cursor-pointer rounded-[var(--radius-full)] border px-3 text-xs capitalize transition-colors duration-[var(--dur-micro)] ${
                      active
                        ? 'border-[var(--color-accent)] bg-[var(--color-surface-2)] text-[var(--color-accent)]'
                        : 'border-[var(--color-border)] text-[var(--color-ink-muted)] hover:border-[var(--color-border-strong)]'
                    }`}
                  >
                    {target}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {draft.calendar_blocks.length > 0 && (
        <div className="mt-4">
          <p className="text-xs uppercase tracking-wider text-[var(--color-ink-muted)]">
            Proposed calendar blocks
          </p>
          <ul className="mt-2 space-y-1">
            {draft.calendar_blocks.map((block, i) => (
              <li
                key={i}
                className="tabular-nums flex flex-wrap justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 py-2 text-xs text-[var(--color-ink)]"
              >
                <span>{block.title}</span>
                <span className="text-[var(--color-ink-muted)]">
                  {block.start} → {block.end}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-[var(--color-danger)]">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        {status === 'editing' ? (
          <>
            <button
              type="button"
              onClick={addSubtask}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink-muted)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-ink)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
            >
              Add subtask
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStatus('cancelled')}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-4 text-sm text-[var(--color-ink-muted)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-ink)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirm()}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] transition-opacity duration-[var(--dur-micro)] hover:opacity-90 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
              >
                Confirm plan
              </button>
            </div>
          </>
        ) : (
          <p className="text-xs text-[var(--color-ink-muted)]">
            {status === 'confirming'
              ? 'Saving confirmation…'
              : 'Confirmed. External Google writes activate in P5.'}
          </p>
        )}
      </div>
    </section>
  );
}

export function ChatScreen() {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [budget, setBudget] = useState<BudgetStatus | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [queuedText, setQueuedText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  async function loadThreads() {
    const res = await apiFetch<ThreadSummary[]>('/api/chat/threads');
    if (res.ok) setThreads(res.data);
  }

  async function loadMessages(targetThreadId: string | null) {
    setLoading(true);
    setError(null);
    const query = targetThreadId ? `?thread_id=${encodeURIComponent(targetThreadId)}` : '';
    const res = await apiFetch<{
      threadId: string | null;
      messages: ChatMessageItem[];
      budget: BudgetStatus;
    }>(`/api/chat/messages${query}`);
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setThreadId(res.data.threadId);
    setMessages(res.data.messages);
    setBudget(res.data.budget);
  }

  useEffect(() => {
    void loadThreads();
    void loadMessages(null);
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamStatus]);

  const questionsAsked = messages.reduce(
    (sum, m) => sum + (m.role === 'agent' && m.turn.kind === 'question' ? 1 : 0),
    0,
  );

  async function sendMessage(rawText: string) {
    const text = rawText.trim();
    if (!text || streamStatus) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setQueuedText(text);
      setError('Offline. Message queued until you reconnect.');
      return;
    }

    setError(null);
    setQueuedText(null);
    setInput('');
    setStreamStatus('Thinking…');

    const tempUserId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: tempUserId, role: 'user', text, createdAt: new Date().toISOString() },
    ]);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ thread_id: threadId ?? undefined, message: text }),
      });

      if (!res.ok || !res.body) {
        const fallback = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(fallback?.error ?? `Chat request failed (${res.status}).`);
        setQueuedText(text);
        setStreamStatus(null);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) continue;
          const payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;

          if (eventName === 'status') {
            if (typeof payload.threadId === 'string') setThreadId(payload.threadId);
            if (payload.phase === 'downgraded') {
              setStreamStatus(`Switched to ${String(payload.model ?? 'lite model')}…`);
            }
          } else if (eventName === 'message') {
            if (typeof payload.threadId === 'string') setThreadId(payload.threadId);
            if (payload.budget) setBudget(payload.budget as BudgetStatus);
            setMessages((prev) => [
              ...prev,
              {
                id: String(payload.id),
                role: 'agent',
                turn: payload.turn as IntakeTurn,
                model: typeof payload.model === 'string' ? payload.model : undefined,
                downgraded: Boolean(payload.downgraded),
                createdAt: String(payload.createdAt ?? new Date().toISOString()),
              },
            ]);
            void loadThreads();
          } else if (eventName === 'error') {
            if (typeof payload.threadId === 'string') setThreadId(payload.threadId);
            if (payload.budget) setBudget(payload.budget as BudgetStatus);
            setError(String(payload.error ?? 'Agent error.'));
            if (payload.queued) setQueuedText(text);
          }
        }
      }
    } catch {
      setError('Connection dropped. Message queued.');
      setQueuedText(text);
    } finally {
      setStreamStatus(null);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void sendMessage(input);
  }

  function handleNewThread() {
    setThreadId(null);
    setMessages([]);
    setError(null);
    setQueuedText(null);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleNewThread}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] px-3 text-sm text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
          >
            New thread
          </button>
          {threads.length > 0 && (
            <label className="sr-only" htmlFor="thread-select">
              Switch thread
            </label>
          )}
          {threads.length > 0 && (
            <select aria-label="thread select"
              id="thread-select"
              value={threadId ?? ''}
              onChange={(e) => void loadMessages(e.target.value || null)}
              className="tap-target max-w-[220px] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-3 text-sm text-[var(--color-ink-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
            >
              <option value="">Current draft</option>
              {threads.map((t) => (
                <option key={t.threadId} value={t.threadId}>
                  {t.preview}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-[var(--color-ink-muted)]">
          <span className="tabular-nums">
            Questions: {Math.min(questionsAsked, 5)}/5
          </span>
          {budget && (
            <span className="tabular-nums rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 py-1">
              {budget.used} / {budget.limit} AI calls today
            </span>
          )}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-[var(--color-ink-muted)]" role="status">
          Loading conversation…
        </p>
      ) : messages.length === 0 ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
          <h1
            className="text-3xl leading-tight text-[var(--color-ink)] tracking-tight"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            What are we planning?
          </h1>
          <p className="mt-2 max-w-[60ch] text-sm text-[var(--color-ink-muted)]">
            Describe a goal in plain words. Cadence asks up to five short questions, one per turn,
            then drafts an editable plan card.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {[
              'I need to prep for my databases exam',
              "What's unread in my Gmail?",
              'Plan my readings for this week',
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => void sendMessage(prompt)}
                className="min-h-[40px] cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="space-y-4">
          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-[var(--radius-lg)] bg-[var(--color-surface-2)] px-4 py-3 text-sm text-[var(--color-ink)]">
                    {msg.text}
                  </div>
                </div>
              );
            }

            const { turn } = msg;
            return (
              <div key={msg.id} className="space-y-2">
                <div className="max-w-[92%] rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-ink-muted)]">
                    <span className="uppercase tracking-wider">
                      Cadence · {turn.kind}
                      {turn.kind === 'question' && turn.question ? ` · ${turn.question.topic}` : ''}
                    </span>
                    {msg.model && (
                      <span>
                        {msg.model}
                        {msg.downgraded ? ' (fallback)' : ''}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 max-w-[65ch] text-sm leading-relaxed text-[var(--color-ink)]">
                    {turn.text}
                  </p>
                  {turn.kind === 'question' && turn.question && (
                    <div className="mt-3 space-y-2">
                      <p className="text-xs text-[var(--color-ink-muted)]">{turn.question.hint}</p>
                      {turn.question.chips && turn.question.chips.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {turn.question.chips.map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              disabled={Boolean(streamStatus)}
                              onClick={() => void sendMessage(chip)}
                              className="min-h-[38px] cursor-pointer rounded-[var(--radius-full)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] hover:text-[var(--color-accent)] disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80"
                            >
                              {chip}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {turn.kind === 'proposal' && turn.proposal && threadId && (
                  <ProposalCard
                    threadId={threadId}
                    initial={turn.proposal}
                    onConfirmed={(ackId, ackText) => {
                      setMessages((prev) => [
                        ...prev,
                        {
                          id: ackId,
                          role: 'agent',
                          turn: { kind: 'ack', text: ackText },
                          createdAt: new Date().toISOString(),
                        },
                      ]);
                    }}
                  />
                )}
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      )}

      {streamStatus && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-4 py-2 text-xs text-[var(--color-ink-muted)]"
        >
          <span className="inline-block h-2 w-2 rounded-[var(--radius-full)] bg-[var(--color-accent)]" />
          <span>{streamStatus}</span>
        </div>
      )}

      {(error || queuedText) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-danger)] bg-[var(--color-surface-1)] px-4 py-3 text-sm"
        >
          <span className="text-[var(--color-danger)]">{error ?? 'Message queued.'}</span>
          {queuedText && (
            <button
              type="button"
              onClick={() => void sendMessage(queuedText)}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-3 text-xs text-[var(--color-ink)] hover:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 disabled:opacity-50"
            >
              Retry queued
            </button>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="chat-input" className="sr-only">
          Message Cadence
        </label>
        <input aria-label="Reply or describe what you need to plan…"
          id="chat-input"
          type="text"
          value={input}
          disabled={Boolean(streamStatus)}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Reply or describe what you need to plan…"
          className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] px-4 text-sm text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] focus:border-[var(--color-accent)] disabled:opacity-60 motion-reduce:transition-none"
        />
        <button
          type="submit"
          disabled={Boolean(streamStatus) || input.trim().length === 0}
          className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-5 text-sm font-medium text-[var(--color-accent-ink)] transition-opacity duration-[var(--dur-micro)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80"
        >
          Send
        </button>
      </form>
    </div>
  );
}
