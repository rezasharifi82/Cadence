import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from './lib/api';
import { ChatScreen } from './screens/ChatScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { TasksScreen } from './screens/TasksScreen';
import { AccuracyScreen } from './screens/AccuracyScreen';

type ScreenId = 'today' | 'chat' | 'tasks' | 'week' | 'wrapped' | 'accuracy' | 'settings';

interface MeResponse {
  authenticated: boolean;
  user: { id: string; email: string | null };
  expiresAt: string;
}

interface ConnectionSummary {
  id: string;
  kind: string;
  label: string;
  account_email: string | null;
  status: string;
}

function getInitialScreen(): ScreenId {
  if (typeof window === 'undefined') return 'today';
  const param = new URLSearchParams(window.location.search).get('screen');
  if (
    param === 'today' ||
    param === 'chat' ||
    param === 'tasks' ||
    param === 'week' ||
    param === 'wrapped' ||
    param === 'accuracy' ||
    param === 'settings'
  ) {
    return param;
  }
  return 'today';
}

const SCREENS: Array<{ id: ScreenId; label: string; headline: string; note: string }> = [
  {
    id: 'today',
    label: 'Today',
    headline: 'Morning brief not generated yet.',
    note: 'Scroll-driven daily scenes arrive in P7 once Gemini and Google Calendar are wired.',
  },
  {
    id: 'chat',
    label: 'Chat',
    headline: 'Planner chat unlocks in P3.',
    note: 'Ping-pong intake with Gemini will propose editable task, calendar, and sheet plans here.',
  },
  {
    id: 'tasks',
    label: 'Tasks',
    headline: 'Task engine arrives in P4.',
    note: 'Quick-add, timers, and completion actuals will feed the time-estimation calibration loop.',
  },
  {
    id: 'week',
    label: 'Week',
    headline: 'Weekly plan unlocks in P7.',
    note: 'Sunday evening cron will generate the 7-day plan stored in D1.',
  },
  {
    id: 'wrapped',
    label: 'Wrapped',
    headline: 'Nightly recap arrives in P7.',
    note: 'Scroll-scrubbed recap scenes and a shareable card render from D1 brief data.',
  },
  {
    id: 'accuracy',
    label: 'Accuracy',
    headline: 'No completed estimates recorded.',
    note: 'The EWMA calibration table and error trend chart arrive in P4.',
  },
  {
    id: 'settings',
    label: 'Settings',
    headline: 'Connections and model settings.',
    note: 'Google OAuth, Gmail IMAP, sheet mappings, and Gemini budget controls plug in across P3–P6.',
  },
];

type AuthState =
  | { status: 'loading' }
  | { status: 'unauthenticated'; message?: string }
  | { status: 'error'; message: string; offline?: boolean }
  | { status: 'authenticated'; user: MeResponse['user']; expiresAt: string };

export function App() {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeScreen, setActiveScreen] = useState<ScreenId>(() => getInitialScreen());
  const [reauthConnections, setReauthConnections] = useState<ConnectionSummary[]>([]);

  async function refreshReauthBanner() {
    const res = await apiFetch<ConnectionSummary[]>('/api/connections');
    if (res.ok) {
      setReauthConnections(
        res.data.filter((c) => c.kind === 'google_oauth' && c.status === 'needs_reauth'),
      );
    }
  }

  async function checkSession() {
    setAuth({ status: 'loading' });
    const res = await apiFetch<MeResponse>('/api/me');
    if (res.ok) {
      setAuth({
        status: 'authenticated',
        user: res.data.user,
        expiresAt: res.data.expiresAt,
      });
      void refreshReauthBanner();
      return;
    }
    if (res.status === 401) {
      setAuth({ status: 'unauthenticated' });
      return;
    }
    setAuth({ status: 'error', message: res.error, offline: res.offline });
  }

  useEffect(() => {
    void checkSession();
  }, []);

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = pin.trim();
    if (trimmed.length === 0) {
      setPinError('Enter your PIN to continue.');
      return;
    }
    setSubmitting(true);
    setPinError(null);
    const res = await apiFetch<{ authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ pin: trimmed }),
    });
    setSubmitting(false);
    if (!res.ok) {
      setPinError(res.error);
      return;
    }
    setPin('');
    await checkSession();
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setAuth({ status: 'unauthenticated' });
  }

  if (auth.status === 'loading') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--color-canvas)] px-6">
        <p className="text-sm text-[var(--color-ink-muted)]" role="status" aria-live="polite">
          Checking session.
        </p>
      </main>
    );
  }

  if (auth.status === 'error') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--color-canvas)] px-6">
        <section className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
          <h1
            className="text-2xl text-[var(--color-ink)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {auth.offline ? 'Offline' : 'Connection error'}
          </h1>
          <p className="mt-2 text-sm text-[var(--color-ink-muted)]">{auth.message}</p>
          <button
            type="button"
            onClick={() => void checkSession()}
            className="tap-target mt-6 cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] transition-opacity duration-[var(--dur-micro)] hover:opacity-90"
          >
            Retry
          </button>
        </section>
      </main>
    );
  }

  if (auth.status === 'unauthenticated') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--color-canvas)] px-6">
        <section className="w-full max-w-sm rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-8">
          <p className="text-xs uppercase tracking-[0.14em] text-[var(--color-ink-muted)]">
            Cadence
          </p>
          <h1
            className="mt-2 text-3xl leading-tight text-[var(--color-ink)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Enter your PIN
          </h1>
          <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
            Single-user workspace. Session stays signed on this device for 30 days.
          </p>
          <form onSubmit={handleLogin} className="mt-6 space-y-4" noValidate>
            <div>
              <label
                htmlFor="pin-input"
                className="block text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-ink-muted)]"
              >
                PIN
              </label>
              <input
                id="pin-input"
                name="pin"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  if (pinError) setPinError(null);
                }}
                aria-invalid={pinError ? 'true' : 'false'}
                aria-describedby={pinError ? 'pin-error' : undefined}
                className="tap-target tabular-nums mt-2 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-base text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] focus:border-[var(--color-accent)]"
              />
              {pinError && (
                <p id="pin-error" role="alert" className="mt-2 text-sm text-[var(--color-danger)]">
                  {pinError}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="tap-target w-full cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] transition-opacity duration-[var(--dur-micro)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Unlocking…' : 'Unlock'}
            </button>
          </form>
        </section>
      </main>
    );
  }

  const current = SCREENS.find((s) => s.id === activeScreen) ?? SCREENS[0];

  return (
    <div className="min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <header className="sticky top-0 z-10 border-b border-[var(--color-border)] bg-[var(--color-canvas)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center gap-3">
            <img
              src="/icons/icon.svg"
              alt=""
              width="28"
              height="28"
              className="h-7 w-7 rounded-[var(--radius-sm)]"
            />
            <span
              className="text-xl tracking-tight text-[var(--color-ink)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Cadence
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-3 text-sm text-[var(--color-ink-muted)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-ink)]"
          >
            Sign out
          </button>
        </div>
        <nav
          aria-label="Primary"
          className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-5 pb-2"
        >
          {SCREENS.map((screen) => {
            const active = screen.id === activeScreen;
            return (
              <button
                key={screen.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveScreen(screen.id)}
                className={`tap-target shrink-0 cursor-pointer rounded-[var(--radius-md)] px-3 text-sm transition-colors duration-[var(--dur-micro)] ${
                  active
                    ? 'bg-[var(--color-surface-2)] text-[var(--color-accent)]'
                    : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-1)] hover:text-[var(--color-ink)]'
                }`}
              >
                {screen.label}
              </button>
            );
          })}
        </nav>
      </header>

      {reauthConnections.length > 0 && (
        <div
          role="alert"
          className="border-b border-[var(--color-danger)] bg-[var(--color-surface-1)]"
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-2 text-xs">
            <span className="text-[var(--color-danger)]">
              Reconnect required for: {reauthConnections.map((c) => c.label).join(', ')}
            </span>
            <button
              type="button"
              onClick={() => setActiveScreen('settings')}
              className="min-h-[36px] cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-danger)] px-3 text-xs text-[var(--color-ink)] hover:border-[var(--color-accent)]"
            >
              Reconnect in Settings
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-3xl px-5 py-10">
        {activeScreen === 'chat' ? (
          <ChatScreen />
        ) : activeScreen === 'tasks' ? (
          <TasksScreen />
        ) : activeScreen === 'accuracy' ? (
          <AccuracyScreen />
        ) : activeScreen === 'settings' ? (
          <SettingsScreen />
        ) : (
          <>
            <p className="text-xs uppercase tracking-[0.14em] text-[var(--color-ink-muted)]">
              {current.label} · P3 shell
            </p>
            <h1
              className="mt-3 text-4xl leading-[1.08] tracking-tight text-[var(--color-ink)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {current.headline}
            </h1>
            <p className="mt-4 max-w-[65ch] text-base leading-relaxed text-[var(--color-ink-muted)]">
              {current.note}
            </p>

            <section
              aria-label="Runtime status"
              className="mt-10 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5"
            >
              <dl className="grid gap-4 sm:grid-cols-3">
                <div>
                  <dt className="text-xs uppercase tracking-[0.08em] text-[var(--color-ink-muted)]">
                    Session
                  </dt>
                  <dd className="tabular-nums mt-1 text-sm text-[var(--color-ink)]">
                    {auth.user.id} · active
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.08em] text-[var(--color-ink-muted)]">
                    Storage
                  </dt>
                  <dd className="mt-1 text-sm text-[var(--color-ink)]">D1 · KV · R2 bound</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.08em] text-[var(--color-ink-muted)]">
                    Expires
                  </dt>
                  <dd className="tabular-nums mt-1 text-sm text-[var(--color-ink)]">
                    {auth.expiresAt.slice(0, 10)}
                  </dd>
                </div>
              </dl>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
