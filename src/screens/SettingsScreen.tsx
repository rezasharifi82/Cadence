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

interface ConnectionRow {
  id: string;
  kind: 'google_oauth' | 'gmail_imap' | 'ntfy';
  label: string;
  account_email: string | null;
  status: 'active' | 'needs_reauth' | 'error';
  has_credentials: boolean;
}

interface MappingRow {
  id: string;
  connection_id: string;
  kind: 'sheet' | 'tasklist' | 'calendar' | 'docs';
  external_id: string;
  display_name: string;
  purpose: string;
  column_map: Record<string, string> | null;
  is_default: boolean;
}

interface DiscoveredResources {
  taskLists: Array<{ id: string; title: string }>;
  calendars: Array<{ id: string; summary: string; primary?: boolean }>;
  sheets?: Array<{ id: string; name: string; modifiedTime?: string }>;
}

interface SheetPreview {
  spreadsheetId: string;
  title: string;
  tabs: string[];
  activeTab: string;
  rows: string[][];
}

interface StoredFile {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
  hasText: boolean;
}

interface GmailSyncAccount {
  connectionId: string;
  label: string;
  messages: Array<{ id: string; from: string; subject: string; date: string; snippet: string }>;
  degraded: boolean;
  error: string | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsScreen() {
  const [settings, setSettings] = useState<SettingsMap | null>(null);
  const [connections, setConnections] = useState<ConnectionRow[]>([]);
  const [mappings, setMappings] = useState<MappingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState<'primary' | 'lite' | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);

  // Add Google account form
  const [newGoogleLabel, setNewGoogleLabel] = useState('');
  const [connBusy, setConnBusy] = useState(false);

  // Add Gmail IMAP form
  const [gmailLabel, setGmailLabel] = useState('');
  const [gmailUser, setGmailUser] = useState('');
  const [gmailPass, setGmailPass] = useState('');
  const [gmailSyncResult, setGmailSyncResult] = useState<GmailSyncAccount | null>(null);
  const [syncingGmailId, setSyncingGmailId] = useState<string | null>(null);

  // Compose & send SMTP draft
  const [draftConnId, setDraftConnId] = useState('');
  const [draftTo, setDraftTo] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [sendingMail, setSendingMail] = useState(false);
  const [copyFallbackDraft, setCopyFallbackDraft] = useState<{
    to: string;
    subject: string;
    body: string;
    error: string;
  } | null>(null);

  // R2 Files state
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [quotaBytes, setQuotaBytes] = useState(10 * 1024 * 1024 * 1024);
  const [uploadingFile, setUploadingFile] = useState(false);

  // Push notifications state
  const [pushBusy, setPushBusy] = useState(false);
  const [pushInfo, setPushInfo] = useState<string | null>(null);

  // Mappings wizard state
  const [mapConnId, setMapConnId] = useState('');
  const [discovered, setDiscovered] = useState<DiscoveredResources | null>(null);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [selectedKind, setSelectedKind] = useState<'tasklist' | 'calendar'>('tasklist');
  const [selectedExtId, setSelectedExtId] = useState('');
  const [selectedPurpose, setSelectedPurpose] = useState('tasks');
  const [selectedDefault, setSelectedDefault] = useState(true);

  // Sheet preview wizard state
  const [sheetUrl, setSheetUrl] = useState('');
  const [sheetTab, setSheetTab] = useState('');
  const [sheetPurpose, setSheetPurpose] = useState('log');
  const [sheetPreview, setSheetPreview] = useState<SheetPreview | null>(null);
  const [sheetCols, setSheetCols] = useState({
    title: 'A',
    due: 'B',
    status: 'C',
    category: 'D',
    notes: 'E',
  });

  async function loadAll() {
    setLoading(true);
    setError(null);
    const [sRes, cRes, mRes, fRes] = await Promise.all([
      apiFetch<SettingsMap>('/api/settings'),
      apiFetch<ConnectionRow[]>('/api/connections'),
      apiFetch<MappingRow[]>('/api/mappings'),
      apiFetch<{ files: StoredFile[]; totalBytes: number; quotaBytes: number }>('/api/files'),
    ]);
    setLoading(false);
    if (!sRes.ok) {
      setError(sRes.error);
      return;
    }
    setSettings(sRes.data);
    if (cRes.ok) {
      setConnections(cRes.data);
      const firstActiveGoogle = cRes.data.find(
        (c) => c.kind === 'google_oauth' && c.status === 'active',
      );
      if (firstActiveGoogle && !mapConnId) setMapConnId(firstActiveGoogle.id);
      const firstGmail = cRes.data.find((c) => c.kind === 'gmail_imap');
      if (firstGmail && !draftConnId) setDraftConnId(firstGmail.id);
    }
    if (mRes.ok) setMappings(mRes.data);
    if (fRes.ok) {
      setFiles(fRes.data.files);
      setTotalBytes(fRes.data.totalBytes);
      setQuotaBytes(fRes.data.quotaBytes);
    }
  }

  useEffect(() => {
    void loadAll();
    const params = new URLSearchParams(window.location.search);
    const oauth = params.get('oauth');
    if (oauth === 'connected') {
      const email = params.get('email');
      setStatus(`Google account connected${email ? `: ${email}` : ''}.`);
    } else if (oauth === 'error') {
      setError(`Google OAuth error: ${params.get('reason') ?? 'unknown'}`);
    }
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

  async function handleTestModel(slot: 'primary' | 'lite') {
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

  async function startGoogleOAuth(connectionId: string) {
    setConnBusy(true);
    setError(null);
    const res = await apiFetch<{ authUrl: string }>(
      `/api/connections/${connectionId}/oauth/start`,
    );
    setConnBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    window.location.href = res.data.authUrl;
  }

  async function handleAddGoogle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const label = newGoogleLabel.trim() || 'Google Account';
    setConnBusy(true);
    setError(null);
    const created = await apiFetch<ConnectionRow>('/api/connections', {
      method: 'POST',
      body: JSON.stringify({ kind: 'google_oauth', label }),
    });
    if (!created.ok) {
      setConnBusy(false);
      setError(created.error);
      return;
    }
    setNewGoogleLabel('');
    setConnections((prev) => [...prev, created.data]);
    await startGoogleOAuth(created.data.id);
  }

  async function handleTestConnection(conn: ConnectionRow) {
    setError(null);
    setStatus(null);
    const res = await apiFetch<{ status: string; taskListCount?: number; calendarCount?: number }>(
      `/api/connections/${conn.id}/test`,
      { method: 'POST' },
    );
    if (!res.ok) {
      setError(`${conn.label}: ${res.error}`);
      void loadAll();
      return;
    }
    setStatus(
      `${conn.label} is active (${res.data.taskListCount ?? 0} task lists, ${res.data.calendarCount ?? 0} calendars).`,
    );
  }

  async function handleDeleteConnection(id: string) {
    const res = await apiFetch(`/api/connections/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setConnections((prev) => prev.filter((c) => c.id !== id));
    setMappings((prev) => prev.filter((m) => m.connection_id !== id));
  }

  async function handleAddGmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!gmailUser.trim() || !gmailPass.trim()) {
      setError('Gmail address and 16-character App Password are required.');
      return;
    }
    setConnBusy(true);
    setError(null);
    setStatus(null);
    const created = await apiFetch<ConnectionRow>('/api/connections', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'gmail_imap',
        label: gmailLabel.trim() || `Gmail (${gmailUser.trim()})`,
        user: gmailUser.trim(),
        app_password: gmailPass.trim(),
        host: 'imap.gmail.com',
        port: 993,
      }),
    });
    setConnBusy(false);
    if (!created.ok) {
      setError(created.error);
      return;
    }
    setGmailLabel('');
    setGmailUser('');
    setGmailPass('');
    setConnections((prev) => [...prev, created.data]);
    if (!draftConnId) setDraftConnId(created.data.id);
    setStatus(`Gmail connection "${created.data.label}" saved (encrypted).`);
  }

  async function handleSyncGmail(connectionId: string) {
    setSyncingGmailId(connectionId);
    setError(null);
    setGmailSyncResult(null);
    const res = await apiFetch<{ accounts: GmailSyncAccount[] }>('/api/gmail/sync', {
      method: 'POST',
      body: JSON.stringify({ connection_id: connectionId, limit: 10, unseen_only: true }),
    });
    setSyncingGmailId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const acct = res.data.accounts[0];
    if (acct) {
      setGmailSyncResult(acct);
      if (acct.error) setError(acct.error);
    }
  }

  async function handleSendEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!draftConnId || !draftTo.trim() || !draftSubject.trim() || !draftBody.trim()) return;
    setSendingMail(true);
    setError(null);
    setStatus(null);
    setCopyFallbackDraft(null);
    const res = await apiFetch<{
      sent: boolean;
      message?: string;
      fallback?: 'copy_draft';
      error?: string;
      draft?: { to: string; subject: string; body: string };
    }>('/api/gmail/send', {
      method: 'POST',
      body: JSON.stringify({
        connection_id: draftConnId,
        to: draftTo.trim(),
        subject: draftSubject.trim(),
        body: draftBody,
        confirmed: true,
      }),
    });
    setSendingMail(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.data.sent) {
      setStatus(res.data.message ?? 'Email sent.');
      setDraftTo('');
      setDraftSubject('');
      setDraftBody('');
    } else {
      setCopyFallbackDraft({
        to: res.data.draft?.to ?? draftTo,
        subject: res.data.draft?.subject ?? draftSubject,
        body: res.data.draft?.body ?? draftBody,
        error: res.data.error ?? 'SMTP unavailable on Workers.',
      });
    }
  }

  async function handleUploadFile(file: File | undefined) {
    if (!file) return;
    setUploadingFile(true);
    setError(null);
    setStatus(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/files', {
        method: 'POST',
        credentials: 'same-origin',
        body: form,
      });
      const json = (await res.json()) as { ok: true; data: StoredFile } | { ok: false; error: string };
      if (!res.ok || !json.ok) {
        setError(!json.ok ? json.error : `Upload failed (${res.status}).`);
      } else {
        setStatus(`Uploaded "${json.data.name}" to R2.`);
        const fRes = await apiFetch<{ files: StoredFile[]; totalBytes: number; quotaBytes: number }>(
          '/api/files',
        );
        if (fRes.ok) {
          setFiles(fRes.data.files);
          setTotalBytes(fRes.data.totalBytes);
          setQuotaBytes(fRes.data.quotaBytes);
        }
      }
    } catch {
      setError('Upload failed.');
    } finally {
      setUploadingFile(false);
    }
  }

  async function handleDeleteFile(id: string) {
    const res = await apiFetch(`/api/files/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const fRes = await apiFetch<{ files: StoredFile[]; totalBytes: number; quotaBytes: number }>(
      '/api/files',
    );
    if (fRes.ok) {
      setFiles(fRes.data.files);
      setTotalBytes(fRes.data.totalBytes);
      setQuotaBytes(fRes.data.quotaBytes);
    }
  }

  function urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = window.atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function handleEnablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setError('Push notifications are not supported in this browser.');
      return;
    }
    setPushBusy(true);
    setError(null);
    setPushInfo(null);
    try {
      const keyRes = await apiFetch<{ configured: boolean; publicKey: string | null }>(
        '/api/push/public-key',
      );
      if (!keyRes.ok || !keyRes.data.configured || !keyRes.data.publicKey) {
        setError('VAPID push keys are not configured on the Worker.');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setError('Notification permission denied.');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.data.publicKey) as BufferSource,
      });
      const subJson = sub.toJSON();
      const saveRes = await apiFetch('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify(subJson),
      });
      if (!saveRes.ok) {
        setError(saveRes.error);
        return;
      }
      setPushInfo('Push notifications enabled on this device.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to enable push.');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPush() {
    setPushBusy(true);
    setError(null);
    setPushInfo(null);
    const res = await apiFetch<{ sent: number; removed: number; failed: number; ntfySent: boolean }>(
      '/api/push/test',
      { method: 'POST' },
    );
    setPushBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPushInfo(
      `Test sent: ${res.data.sent} Web Push, ${res.data.ntfySent ? 'ntfy delivered' : 'ntfy skipped'}` +
        (res.data.removed ? `, ${res.data.removed} stale removed` : '') +
        (res.data.failed ? `, ${res.data.failed} failed` : '') +
        '.',
    );
  }

  async function handleDiscover() {
    if (!mapConnId) return;
    setDiscoverBusy(true);
    setError(null);
    const res = await apiFetch<DiscoveredResources>(`/api/connections/${mapConnId}/discover`, {
      method: 'POST',
    });
    setDiscoverBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDiscovered(res.data);
    if (selectedKind === 'tasklist' && res.data.taskLists[0]) {
      setSelectedExtId(res.data.taskLists[0].id);
    } else if (selectedKind === 'calendar' && res.data.calendars[0]) {
      setSelectedExtId(res.data.calendars[0].id);
    }
  }

  async function handleSaveListOrCalMapping() {
    if (!mapConnId || !selectedExtId || !discovered) return;
    const item =
      selectedKind === 'tasklist'
        ? discovered.taskLists.find((t) => t.id === selectedExtId)
        : discovered.calendars.find((c) => c.id === selectedExtId);
    const displayName =
      item && 'title' in item ? item.title : item && 'summary' in item ? item.summary : selectedExtId;

    const res = await apiFetch<MappingRow>('/api/mappings', {
      method: 'POST',
      body: JSON.stringify({
        connection_id: mapConnId,
        kind: selectedKind,
        external_id: selectedExtId,
        display_name: displayName,
        purpose: selectedPurpose,
        is_default: selectedDefault,
      }),
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setStatus(`Mapped "${res.data.display_name}" as ${res.data.kind} (${res.data.purpose}).`);
    void loadAll();
  }

  async function handlePreviewSheet(tabOverride?: string, urlOverride?: string) {
    const targetUrl = (urlOverride ?? sheetUrl).trim();
    if (!mapConnId || !targetUrl) return;
    setError(null);
    const res = await apiFetch<SheetPreview>('/api/mappings/preview-sheet', {
      method: 'POST',
      body: JSON.stringify({
        connection_id: mapConnId,
        spreadsheet_url_or_id: targetUrl,
        tab_name: tabOverride ?? (sheetTab || undefined),
      }),
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSheetPreview(res.data);
    setSheetTab(res.data.activeTab);
  }

  async function handleSaveSheetMapping() {
    if (!mapConnId || !sheetPreview) return;
    const res = await apiFetch<MappingRow>('/api/mappings', {
      method: 'POST',
      body: JSON.stringify({
        connection_id: mapConnId,
        kind: 'sheet',
        external_id: sheetPreview.spreadsheetId,
        display_name: `${sheetPreview.title} (${sheetTab || sheetPreview.activeTab})`,
        purpose: sheetPurpose,
        column_map: {
          _tab: sheetTab || sheetPreview.activeTab,
          ...sheetCols,
        },
        is_default: true,
      }),
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setStatus(`Connected sheet "${res.data.display_name}".`);
    setSheetPreview(null);
    setSheetUrl('');
    void loadAll();
  }

  async function handleDeleteMapping(id: string) {
    const res = await apiFetch(`/api/mappings/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMappings((prev) => prev.filter((m) => m.id !== id));
  }

  async function handleImportMapping(m: MappingRow) {
    setConnBusy(true);
    setError(null);
    setStatus(null);
    const res = await apiFetch<{ kind: string; imported: number; skipped: number }>(
      `/api/mappings/${m.id}/import`,
      { method: 'POST' },
    );
    setConnBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setStatus(`Imported ${res.data.imported} task(s) from "${m.display_name}" (${res.data.skipped} skipped).`);
  }

  async function handleSyncAllGoogle() {
    setConnBusy(true);
    setError(null);
    setStatus(null);
    const res = await apiFetch<{ imported: number; skipped: number; mappedCreated: number; errors: string[] }>(
      '/api/connections/sync',
      { method: 'POST' },
    );
    setConnBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setStatus(
      `Synced Google: ${res.data.imported} imported, ${res.data.skipped} skipped, ${res.data.mappedCreated} default mapping(s) created` +
        (res.data.errors.length > 0 ? ` (${res.data.errors.join('; ')})` : '.'),
    );
    void loadAll();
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
          onClick={() => void loadAll()}
          className="tap-target mt-4 cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
        >
          Retry
        </button>
      </section>
    );
  }

  const googleConnections = connections.filter((c) => c.kind === 'google_oauth');
  const gmailConnections = connections.filter((c) => c.kind === 'gmail_imap');

  return (
    <div className="space-y-8">
      <div>
        <h1
          className="text-3xl leading-tight text-[var(--color-ink)] tracking-tight"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Settings
        </h1>
        <p className="mt-2 max-w-[60ch] text-sm text-[var(--color-ink-muted)]">
          Manage external accounts, sheet/list/calendar mappings, Gemini models, and your brief
          schedule. All secrets stay encrypted server-side.
        </p>
      </div>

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

      {/* Connections */}
      <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Connections
          </h2>
          {googleConnections.length > 0 && (
            <button
              type="button"
              disabled={connBusy}
              onClick={() => void handleSyncAllGoogle()}
              className="min-h-[36px] cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-accent)] px-3 text-xs text-[var(--color-accent)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
            >
              {connBusy ? 'Syncing…' : 'Sync Google Tasks & Auto-Map'}
            </button>
          )}
        </div>

        {connections.length === 0 ? (
          <p className="text-sm text-[var(--color-ink-muted)]">
            No external accounts connected yet. Add a Google account below.
          </p>
        ) : (
          <ul className="space-y-2">
            {connections.map((conn) => (
              <li
                key={conn.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3"
              >
                <div>
                  <p className="text-sm text-[var(--color-ink)]">
                    {conn.label}{' '}
                    <span
                      className={`ml-2 text-xs uppercase ${
                        conn.status === 'active'
                          ? 'text-[var(--color-accent)]'
                          : 'text-[var(--color-danger)]'
                      }`}
                    >
                      {conn.status}
                    </span>
                  </p>
                  <p className="text-xs text-[var(--color-ink-muted)]">
                    {conn.kind}
                    {conn.account_email ? ` · ${conn.account_email}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {conn.kind === 'google_oauth' && (
                    <button
                      type="button"
                      disabled={connBusy}
                      onClick={() => void startGoogleOAuth(conn.id)}
                      className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-accent)] px-3 text-xs text-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                    >
                      {conn.has_credentials ? 'Reconnect' : 'Connect'}
                    </button>
                  )}
                  {conn.kind === 'gmail_imap' && (
                    <button
                      type="button"
                      disabled={syncingGmailId === conn.id}
                      onClick={() => void handleSyncGmail(conn.id)}
                      className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-accent)] px-3 text-xs text-[var(--color-accent)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
                    >
                      {syncingGmailId === conn.id ? 'Syncing…' : 'Sync unread'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleTestConnection(conn)}
                    className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteConnection(conn.id)}
                    className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={handleAddGoogle} className="flex flex-col gap-2 pt-2 sm:flex-row">
          <label htmlFor="new-google-label" className="sr-only">
            Label for new Google account
          </label>
          <input aria-label="Label (e.g. University Google)"
            id="new-google-label"
            type="text"
            value={newGoogleLabel}
            onChange={(e) => setNewGoogleLabel(e.target.value)}
            placeholder="Label (e.g. University Google)"
            className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
          />
          <button
            type="submit"
            disabled={connBusy}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
          >
            Add Google account
          </button>
        </form>

        <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3">
          <p className="text-xs uppercase tracking-wider text-[var(--color-ink-muted)]">
            Authorized redirect URI (Google Cloud Console)
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="flex-1 break-all rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2.5 py-2 text-xs text-[var(--color-ink)]">
              {`${typeof window !== 'undefined' ? window.location.origin : ''}/api/connections/oauth/callback`}
            </code>
            <button
              type="button"
              aria-label="Copy Google OAuth redirect URI"
              onClick={() => {
                const uri = `${window.location.origin}/api/connections/oauth/callback`;
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(uri).then(
                    () => setStatus('Copied OAuth redirect URI.'),
                    () => setError('Copy failed — select and copy the URI manually.'),
                  );
                } else {
                  setStatus('Select and copy the URI manually.');
                }
              }}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
            >
              Copy URI
            </button>
          </div>
          <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
            Add this exact URI to Google Cloud Console → Credentials → OAuth 2.0 Client → Authorized redirect URIs.
          </p>
        </div>

        <form onSubmit={handleAddGmail} className="space-y-2 border-t border-[var(--color-border)] pt-4">
          <p className="text-xs text-[var(--color-ink-muted)]">
            Add Gmail (IMAP + App Password — never uses Gmail OAuth)
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="text"
              aria-label="Gmail label"
              value={gmailLabel}
              onChange={(e) => setGmailLabel(e.target.value)}
              placeholder="Label (e.g. Main Gmail)"
              className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
            />
            <input
              type="email"
              aria-label="Gmail address"
              value={gmailUser}
              onChange={(e) => setGmailUser(e.target.value)}
              placeholder="you@gmail.com"
              className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
            />
            <input
              type="password"
              aria-label="Gmail App Password"
              value={gmailPass}
              onChange={(e) => setGmailPass(e.target.value)}
              placeholder="16-char App Password"
              className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
            />
          </div>
          <button
            type="submit"
            disabled={connBusy}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-accent)] px-4 text-xs text-[var(--color-accent)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
          >
            Save Gmail connection
          </button>
        </form>

        {gmailSyncResult && (
          <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3 text-xs">
            <p className="text-[var(--color-ink)]">
              {gmailSyncResult.label}: {gmailSyncResult.messages.length} unread
              {gmailSyncResult.degraded ? ' (degraded)' : ''}
            </p>
            {gmailSyncResult.messages.length > 0 && (
              <ul className="mt-2 space-y-1 text-[var(--color-ink-muted)]">
                {gmailSyncResult.messages.slice(0, 5).map((m) => (
                  <li key={m.id}>
                    {m.from} — {m.subject}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {gmailConnections.length > 0 && (
        <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Compose email (confirm-only)
          </h2>
          <form onSubmit={handleSendEmail} className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label="Send from Gmail account"
                value={draftConnId}
                onChange={(e) => setDraftConnId(e.target.value)}
                className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
              >
                {gmailConnections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.account_email})
                  </option>
                ))}
              </select>
              <input
                type="email"
                aria-label="Recipient email"
                value={draftTo}
                onChange={(e) => setDraftTo(e.target.value)}
                placeholder="Recipient email"
                className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
              />
            </div>
            <input
              type="text"
              aria-label="Email subject"
              value={draftSubject}
              onChange={(e) => setDraftSubject(e.target.value)}
              placeholder="Subject"
              className="tap-target w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-xs text-[var(--color-ink)]"
            />
            <textarea
              rows={3}
              aria-label="Email body"
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              placeholder="Draft message…"
              className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3 text-xs text-[var(--color-ink)]"
            />
            <button
              type="submit"
              disabled={sendingMail}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-xs font-medium text-[var(--color-accent-ink)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
            >
              {sendingMail ? 'Sending…' : 'Confirm & Send'}
            </button>
          </form>

          {copyFallbackDraft && (
            <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-danger)] bg-[var(--color-canvas)] p-3 text-xs">
              <p className="text-[var(--color-danger)]">
                SMTP unavailable ({copyFallbackDraft.error}). Draft ready — copy into Gmail:
              </p>
              <pre className="whitespace-pre-wrap text-[var(--color-ink-muted)]">
                {`To: ${copyFallbackDraft.to}\nSubject: ${copyFallbackDraft.subject}\n\n${copyFallbackDraft.body}`}
              </pre>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(
                    `To: ${copyFallbackDraft.to}\nSubject: ${copyFallbackDraft.subject}\n\n${copyFallbackDraft.body}`,
                  );
                  setStatus('Draft copied to clipboard.');
                }}
                className="min-h-[36px] cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-3 text-xs text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
              >
                Copy draft
              </button>
            </div>
          )}
        </section>
      )}

      {/* Files (R2) */}
      <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Files (R2)
          </h2>
          <p className="tabular-nums text-xs text-[var(--color-ink-muted)]">
            {formatBytes(totalBytes)} / {(quotaBytes / (1024 * 1024 * 1024)).toFixed(0)} GB used
          </p>
        </div>

        <div>
          <label
            htmlFor="r2-file-upload"
            className="tap-target inline-flex cursor-pointer items-center rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-4 text-xs text-[var(--color-ink)] hover:border-[var(--color-accent)]"
          >
            {uploadingFile ? 'Uploading…' : 'Upload .md, .csv, .txt, or .json'}
          </label>
          <input aria-label="r2 file upload"
            id="r2-file-upload"
            type="file"
            accept=".md,.csv,.txt,.json,.tsv,.log,.html"
            disabled={uploadingFile}
            onChange={(e) => {
              void handleUploadFile(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="sr-only"
          />
        </div>

        {files.length === 0 ? (
          <p className="text-xs text-[var(--color-ink-muted)]">
            No files uploaded yet. Text files are indexed so Chat can read excerpts on demand.
          </p>
        ) : (
          <ul className="space-y-2">
            {files.map((f) => (
              <li
                key={f.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 py-2 text-xs"
              >
                <div>
                  <span className="text-[var(--color-ink)]">{f.name}</span>
                  <span className="tabular-nums ml-2 text-[var(--color-ink-muted)]">
                    {formatBytes(f.size)}
                    {f.hasText ? ' · readable' : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteFile(f.id)}
                  className="min-h-[36px] cursor-pointer px-2 text-[var(--color-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Mappings wizard */}
      <section className="space-y-5 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
          Mappings wizard
        </h2>

        {mappings.length > 0 && (
          <ul className="space-y-2">
            {mappings.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 py-2 text-xs"
              >
                <div>
                  <span className="text-[var(--color-ink)]">{m.display_name}</span>
                  <span className="ml-2 text-[var(--color-ink-muted)]">
                    {m.kind} · {m.purpose}
                    {m.is_default ? ' · default' : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {(m.kind === 'sheet' || m.kind === 'tasklist') && (
                    <button
                      type="button"
                      disabled={connBusy}
                      onClick={() => void handleImportMapping(m)}
                      className="min-h-[36px] cursor-pointer rounded-[var(--radius-sm)] border border-[var(--color-accent)] px-2 text-[var(--color-accent)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
                    >
                      Import tasks
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDeleteMapping(m.id)}
                    className="min-h-[36px] cursor-pointer px-2 text-[var(--color-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {googleConnections.length === 0 ? (
          <p className="text-xs text-[var(--color-ink-muted)]">
            Connect a Google account above to map task lists, calendars, and sheets.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <label className="sr-only" htmlFor="map-conn-select">
                Google connection
              </label>
              <select aria-label="Purpose (tasks, study)"
                id="map-conn-select"
                value={mapConnId}
                onChange={(e) => {
                  setMapConnId(e.target.value);
                  setDiscovered(null);
                  setSheetPreview(null);
                }}
                className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
              >
                <option value="">Choose account…</option>
                {googleConnections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.status})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!mapConnId || discoverBusy}
                onClick={() => void handleDiscover()}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-3 text-xs text-[var(--color-ink)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
              >
                {discoverBusy ? 'Loading…' : 'Load lists, calendars & sheets'}
              </button>
            </div>

            {discovered?.sheets && (
              <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3 text-xs">
                <p className="uppercase tracking-wider text-[var(--color-ink-muted)]">
                  Recent Google Sheets ({discovered.sheets.length})
                </p>
                {discovered.sheets.length === 0 ? (
                  <p className="text-[var(--color-ink-muted)]">
                    No spreadsheets found via non-restricted drive.file scope. Paste any Google Sheet URL or ID below to connect and import its tasks.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {discovered.sheets.map((sh) => (
                      <li key={sh.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="truncate text-[var(--color-ink)]">{sh.name}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSheetUrl(sh.id);
                            void handlePreviewSheet(undefined, sh.id);
                          }}
                          className="min-h-[32px] cursor-pointer rounded-[var(--radius-sm)] border border-[var(--color-accent)] px-2 text-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                        >
                          Preview &amp; map
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {discovered && (
              <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3">
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    aria-label="Mapping kind"
                    value={selectedKind}
                    onChange={(e) => {
                      const next = e.target.value as 'tasklist' | 'calendar';
                      setSelectedKind(next);
                      setSelectedExtId(
                        next === 'tasklist'
                          ? discovered.taskLists[0]?.id ?? ''
                          : discovered.calendars[0]?.id ?? '',
                      );
                    }}
                    className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-xs text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    <option value="tasklist">Task list</option>
                    <option value="calendar">Calendar</option>
                  </select>
                  <select
                    aria-label="External resource"
                    value={selectedExtId}
                    onChange={(e) => setSelectedExtId(e.target.value)}
                    className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-xs text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    {(selectedKind === 'tasklist'
                      ? discovered.taskLists.map((t) => ({ id: t.id, name: t.title }))
                      : discovered.calendars.map((c) => ({ id: c.id, name: c.summary }))
                    ).map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label="Purpose"
                    value={selectedPurpose}
                    onChange={(e) => setSelectedPurpose(e.target.value)}
                    placeholder="Purpose (tasks, study)"
                    className="tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-xs text-[var(--color-ink)]"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs text-[var(--color-ink-muted)]">
                    <input aria-label="Toggle default destination"
                      type="checkbox"
                      checked={selectedDefault}
                      onChange={(e) => setSelectedDefault(e.target.checked)}
                    />
                    Default destination for {selectedKind}
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleSaveListOrCalMapping()}
                    className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-xs font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    Save mapping
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] p-3">
              <p className="text-xs text-[var(--color-ink-muted)]">Connect a Google Sheet</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  aria-label="Google Sheet URL or ID"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                  placeholder="Paste Google Sheets URL or ID"
                  className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-3 text-xs text-[var(--color-ink)]"
                />
                <button
                  type="button"
                  disabled={!mapConnId || !sheetUrl.trim()}
                  onClick={() => void handlePreviewSheet()}
                  className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-3 text-xs text-[var(--color-ink)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
                >
                  Preview
                </button>
              </div>

              {sheetPreview && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-[var(--color-ink)]">{sheetPreview.title}</span>
                    <select
                      aria-label="Sheet tab"
                      value={sheetTab}
                      onChange={(e) => {
                        setSheetTab(e.target.value);
                        void handlePreviewSheet(e.target.value);
                      }}
                      className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                    >
                      {sheetPreview.tabs.map((tab) => (
                        <option key={tab} value={tab}>
                          {tab}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      aria-label="Sheet purpose"
                      value={sheetPurpose}
                      onChange={(e) => setSheetPurpose(e.target.value)}
                      placeholder="Purpose (log, tasks, grades)"
                      className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-[var(--color-ink)]"
                    />
                  </div>

                  {sheetPreview.rows.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <tbody>
                          {sheetPreview.rows.map((r, ri) => (
                            <tr key={ri} className="border-b border-[var(--color-border)]">
                              {r.map((cell, ci) => (
                                <td key={ci} className="px-2 py-1 text-[var(--color-ink-muted)]">
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {(['title', 'due', 'status', 'category', 'notes'] as const).map((field) => (
                      <label key={field} className="text-xs capitalize text-[var(--color-ink-muted)]">
                        {field}
                        <input aria-label="Field value"
                          type="text"
                          maxLength={3}
                          value={sheetCols[field]}
                          onChange={(e) =>
                            setSheetCols({ ...sheetCols, [field]: e.target.value.toUpperCase() })
                          }
                          className="tabular-nums mt-1 min-h-[36px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-2 text-xs text-[var(--color-ink)]"
                        />
                      </label>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleSaveSheetMapping()}
                    className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-xs font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                  >
                    Save sheet mapping
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Gemini & Schedule form */}
      <form onSubmit={handleSave} className="space-y-6">
        <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Gemini models & budget
          </h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="model-primary" className="block text-xs text-[var(--color-ink-muted)]">
                Primary model (chat, briefs, wraps)
              </label>
              <div className="mt-1 flex gap-2">
                <input aria-label="model primary"
                  id="model-primary"
                  type="text"
                  value={settings.model_primary}
                  onChange={(e) => setSettings({ ...settings, model_primary: e.target.value })}
                  className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
                />
                <button
                  type="button"
                  disabled={testing !== null}
                  onClick={() => void handleTestModel('primary')}
                  className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80"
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
                <input aria-label="model lite"
                  id="model-lite"
                  type="text"
                  value={settings.model_lite}
                  onChange={(e) => setSettings({ ...settings, model_lite: e.target.value })}
                  className="tap-target flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
                />
                <button
                  type="button"
                  disabled={testing !== null}
                  onClick={() => void handleTestModel('lite')}
                  className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-3 text-xs text-[var(--color-ink)] transition-colors duration-[var(--dur-micro)] hover:border-[var(--color-accent)] disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80"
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
            <input aria-label="budget rpd"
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
          <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
            Schedule & notifications
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="text-xs text-[var(--color-ink-muted)]">
              Timezone
              <input aria-label="Field value"
                type="text"
                value={settings.tz}
                onChange={(e) => setSettings({ ...settings, tz: e.target.value })}
                className="tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <label className="text-xs text-[var(--color-ink-muted)]">
              Morning brief time
              <input aria-label="Field value"
                type="time"
                value={settings.brief_time}
                onChange={(e) => setSettings({ ...settings, brief_time: e.target.value })}
                className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <label className="text-xs text-[var(--color-ink-muted)]">
              Evening wrap time
              <input aria-label="Field value"
                type="time"
                value={settings.wrap_time}
                onChange={(e) => setSettings({ ...settings, wrap_time: e.target.value })}
                className="tabular-nums tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
          </div>
          <div className="grid gap-3 border-t border-[var(--color-border)] pt-4 sm:grid-cols-2">
            <label className="text-xs text-[var(--color-ink-muted)]">
              Optional ntfy.sh topic (backup push)
              <input aria-label="Field value"
                type="text"
                value={settings.ntfy_topic}
                onChange={(e) => setSettings({ ...settings, ntfy_topic: e.target.value })}
                placeholder="e.g. cadence-your-secret-topic"
                className="tap-target mt-1 w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-canvas)] px-3 text-sm text-[var(--color-ink)]"
              />
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleEnablePush()}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-accent)] px-4 text-xs text-[var(--color-accent)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
              >
                Enable push
              </button>
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleTestPush()}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-4 text-xs text-[var(--color-ink)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90"
              >
                Send test push
              </button>
            </div>
          </div>
          {pushInfo && (
            <p role="status" className="text-xs text-[var(--color-accent)]">
              {pushInfo}
            </p>
          )}
        </section>

        <button
          type="submit"
          disabled={saving}
          className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-5 text-sm font-medium text-[var(--color-accent-ink)] transition-opacity duration-[var(--dur-micro)] hover:opacity-90 disabled:opacity-60 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80"
        >
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      </form>
    </div>
  );
}
