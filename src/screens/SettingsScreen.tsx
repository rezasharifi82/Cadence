import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api';

interface SettingsMap {
  model_primary: string;
  model_lite: string;
  budget_rpd: string;
  tz: string;
  brief_time: string;
  wrap_time: string;
  weekly_day: string;
  ntfy_topic: string;
  owner_email: string;
}

export function SettingsScreen() {
  const [settings, setSettings] = useState<SettingsMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState<'primary' | 'lite' | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    const res = await apiFetch<SettingsMap>('/api/settings');
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSettings(res.data);
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    const res = await apiFetch<SettingsMap>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSettings(res.data);
    setStatus('Settings saved.');
  }

  async function handleTest(slot: 'primary' | 'lite') {
    if (!settings) return;
    const model = slot === 'primary' ? settings.model_primary : settings.model_lite;
    setTesting(slot);
    setTestResult(null);
    setError(null);
    const res = await apiFetch<{ model: string; latencyMs: number; reply: string }>(
      '/api/settings/test-model',
      {
        method: 'POST',
        body: JSON.stringify({ model }),
      },
    );
    setTesting(null);
    if (!res.ok) {
      setError(`Model test failed: ${res.error}`);
      return;
    }
    setTestResult(`${res.data.model} responded "${res.data.reply}" in ${res.data.latencyMs} ms.`);
  }

  if (loading) {
    return (
      <p className="text-sm text-[var(--color-ink-muted)]" role="status">
        Loading settings…
      </p>
    );
  }

  if (!settings) {
    return (
      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
        <p className="text-sm text-[var(--color-danger)]">{error ?? 'Could not load settings.'}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="tap-target mt-4 cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)]"
        >
          Retry
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-8">
      <div>
        <h1
          className="text-3xl leading-tight text-[var(--color-ink)]"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Settings
        </h1>
        <p className="mt-2 max-w-[60ch] text-sm text-[var(--color-ink-muted)]">
          Model routing, daily Gemini request budget, and local brief schedule. Keys stay strictly
          server-side in Worker secrets.
        </p>
      </div>

      <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <h2 className="text-xs uppercase tracking-[0.12em] text-[var(--color-ink-muted)]">
          Gemini models & budget
        </h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="model-primary"
              className="block text-xs text-[var(--color-ink-muted)]"
            >
              Primary model (chat, briefs, wraps)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="model-primary"
                type="text"
                value={settings.model_primary}
                onChange={(e) => setSettings({ ...settings, model_primary: e.target.value })}
                className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
              <button
                type="button"
                disabled={testing !== null}
                onClick={() => void handleTest('primary')}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] disabled:opacity-50"
              >
                {testing === 'primary' ? 'Testing…' : 'Test'}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="model-lite" className="block text-xs text-[var(--color-ink-muted)]">
              Lite model (fallback & background jobs)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="model-lite"
                type="text"
                value={settings.model_lite}
                onChange={(e) => setSettings({ ...settings, model_lite: e.target.value })}
                className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
              <button
                type="button"
                disabled={testing !== null}
                onClick={() => void handleTest('lite')}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] disabled:opacity-50"
              >
                {testing === 'lite' ? 'Testing…' : 'Test'}
              </button>
            </div>
          </div>
        </div>

        <div className="max-w-[200px]">
          <label htmlFor="budget-rpd" className="block text-xs text-[var(--color-ink-muted)]">
            Daily AI budget (RPD)
          </label>
          <input
            id="budget-rpd"
            type="number"
            min={1}
            max={5000}
            value={settings.budget_rpd}
            onChange={(e) => setSettings({ ...settings, budget_rpd: e.target.value })}
            className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
          />
        </div>

        {testResult && (
          <p className="text-xs text-[var(--color-accent)]" role="status">
            {testResult}
          </p>
        )}
      </section>

      <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <h2 className="text-xs uppercase tracking-[0.12em] text-[var(--color-ink-muted)]">
          Schedule
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="text-xs text-[var(--color-ink-muted)]">
            Timezone
            <input
              type="text"
              value={settings.tz}
              onChange={(e) => setSettings({ ...settings, tz: e.target.value })}
              className="tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
            />
          </label>
          <label className="text-xs text-[var(--color-ink-muted)]">
            Morning brief time
            <input
              type="time"
              value={settings.brief_time}
              onChange={(e) => setSettings({ ...settings, brief_time: e.target.value })}
              className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
            />
          </label>
          <label className="text-xs text-[var(--color-ink-muted)]">
            Evening wrap time
            <input
              type="time"
              value={settings.wrap_time}
              onChange={(e) => setSettings({ ...settings, wrap_time: e.target.value })}
              className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
            />
          </label>
        </div>
      </section>

      {error && (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-sm text-[var(--color-accent)]">
          {status}
        </p>
      )}

      <button
        type="submit"
        disabled={saving}
        className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-5 text-sm font-medium text-[var(--color-accent-ink)] transition-opacity duration-[var(--dur-micro)] hover:opacity-90 disabled:opacity-60"
      >
        {saving ? 'Saving…' : 'Save settings'}
      </button>
    </form>
  );
}
