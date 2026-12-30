import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE_URL = (process.env.CADENCE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const WITH_AI = process.argv.includes('--with-ai');

function readEnvMap() {
  const map = new Map();
  const devVarsPath = resolve(process.cwd(), '.dev.vars');
  if (existsSync(devVarsPath)) {
    for (const line of readFileSync(devVarsPath, 'utf8').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0 && !line.trimStart().startsWith('#')) {
        map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
      }
    }
  }
  return map;
}

function readCredentials() {
  const vars = readEnvMap();
  const username = (process.env.AUTH_USERNAME || vars.get('AUTH_USERNAME') || '').trim();
  const password = process.env.AUTH_PASSWORD || vars.get('AUTH_PASSWORD') || '';
  if (username && password) {
    return { username, password };
  }
  const pin = (process.env.APP_PIN || vars.get('APP_PIN') || '').trim();
  if (pin) return { pin };
  throw new Error('AUTH_USERNAME/AUTH_PASSWORD (or APP_PIN) not found in env or .dev.vars.');
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

let cookie = '';

async function req(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (cookie) headers.set('Cookie', cookie);
  return fetch(`${BASE_URL}${path}`, { ...opts, headers });
}

async function jsonReq(path, opts = {}) {
  const res = await req(path, opts);
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { res, body };
}

const results = [];

async function step(num, label, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    results.push({ num, label, status: 'PASS', ms, detail: detail || '' });
    console.log(`[PASS] ${num}. ${label} (${ms} ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    const ms = Date.now() - t0;
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ num, label, status: 'FAIL', ms, detail: msg });
    console.error(`[FAIL] ${num}. ${label} (${ms} ms) — ${msg}`);
  }
}

function skip(num, label, reason) {
  results.push({ num, label, status: 'SKIP', ms: 0, detail: reason });
  console.log(`[SKIP] ${num}. ${label} — ${reason}`);
}

async function main() {
  console.log(`Cadence E2E -> ${BASE_URL}\n`);
  const creds = readCredentials();

  await step(1, 'Health, privacy & PWA assets', async () => {
    const [home, manifest, sw, privacy, health] = await Promise.all([
      req('/'),
      req('/manifest.webmanifest'),
      req('/sw.js'),
      req('/privacy'),
      jsonReq('/api/health'),
    ]);
    assert(home.status === 200, `/ returned ${home.status}`);
    assert(manifest.status === 200, `/manifest.webmanifest returned ${manifest.status}`);
    assert(sw.status === 200, `/sw.js returned ${sw.status}`);
    assert(privacy.status === 200, `/privacy returned ${privacy.status}`);
    const privHtml = await privacy.text();
    assert(!privHtml.includes('sharifi.spam2002@gmail.com'), '/privacy leaks personal email!');
    assert(health.res.status === 200 && health.body?.ok && health.body?.data?.d1 === true, 'health check failed');
    return 'HTML, manifest, SW, privacy (email-free), D1 ok';
  });

  await step(2, 'Auth gate (401 -> login -> 200, email hidden)', async () => {
    const anon = await req('/api/me');
    assert(anon.status === 401, `expected anonymous /api/me 401, got ${anon.status}`);

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds),
    });
    assert(loginRes.status === 200, `login returned ${loginRes.status}`);
    const setCookie = loginRes.headers.get('set-cookie');
    assert(setCookie && setCookie.includes('cadence_session='), 'missing cadence_session cookie');
    assert(setCookie.includes('Max-Age=604800'), 'expected 7-day session cookie TTL');
    cookie = setCookie.split(';')[0];

    const me = await jsonReq('/api/me');
    assert(me.res.status === 200 && me.body?.ok && me.body?.data?.authenticated === true, '/api/me failed after login');
    assert(me.body?.data?.user?.email === null, 'expected /api/me user.email to be null');
    return '7-day session cookie active, email hidden';
  });

  await step(3, 'Settings, Push key, Calendar & Sync endpoints', async () => {
    const [settings, push, cal, sync] = await Promise.all([
      jsonReq('/api/settings'),
      jsonReq('/api/push/public-key'),
      jsonReq('/api/calendar/events?days=7'),
      jsonReq('/api/connections/sync', { method: 'POST' }),
    ]);
    assert(settings.res.status === 200 && settings.body?.ok, '/api/settings failed');
    assert(push.res.status === 200 && push.body?.ok, '/api/push/public-key failed');
    assert(cal.res.status === 200 && cal.body?.ok, '/api/calendar/events failed');
    assert(sync.res.status === 200 && sync.body?.ok, '/api/connections/sync failed');
    return `push=${Boolean(push.body?.data?.configured)}, calEvents=${cal.body?.data?.events?.length ?? 0}`;
  });

  await step(4, 'Tasks lifecycle (create -> timer -> patch -> accuracy -> delete)', async () => {
    const created = await jsonReq('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '[E2E] Smoke test task',
        category: 'study',
        complexity: 3,
        est_raw_min: 20,
      }),
    });
    assert(created.res.status === 201 && created.body?.ok, `POST /api/tasks failed (${created.res.status})`);
    const taskId = created.body.data.id;
    try {
      const start = await jsonReq(`/api/tasks/${taskId}/timer/start`, { method: 'POST' });
      assert(start.res.status === 200 && start.body?.ok, 'timer/start failed');

      const stop = await jsonReq(`/api/tasks/${taskId}/timer/stop`, { method: 'POST' });
      assert(stop.res.status === 200 && stop.body?.ok, 'timer/stop failed');

      const patch = await jsonReq(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '[E2E] Smoke test task (patched)' }),
      });
      assert(patch.res.status === 200 && patch.body?.data?.title === '[E2E] Smoke test task (patched)', 'PATCH task failed');

      const acc = await jsonReq('/api/accuracy');
      assert(acc.res.status === 200 && acc.body?.ok, '/api/accuracy failed');
      return `task ${taskId.slice(0, 8)} ok`;
    } finally {
      await req(`/api/tasks/${taskId}`, { method: 'DELETE' });
    }
  });

  await step(5, 'Google OAuth preflight (redirect_uri, PKCE S256, non-restricted scopes)', async () => {
    const created = await jsonReq('/api/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'google_oauth', label: '[E2E] Temp Google' }),
    });
    assert(created.res.status === 201 && created.body?.ok, `POST /api/connections failed (${created.res.status})`);
    const connId = created.body.data.id;
    try {
      const start = await jsonReq(`/api/connections/${connId}/oauth/start`);
      assert(start.res.status === 200 && start.body?.ok, `oauth/start failed (${start.res.status})`);
      const expectedRedirect = `${BASE_URL}/api/connections/oauth/callback`;
      assert(start.body.data.redirectUri === expectedRedirect, `redirectUri mismatch: ${start.body.data.redirectUri}`);
      const authUrl = new URL(start.body.data.authUrl);
      assert(authUrl.searchParams.get('code_challenge_method') === 'S256', 'missing PKCE S256');
      const scope = authUrl.searchParams.get('scope') || '';
      assert(!scope.includes('gmail'), 'unexpected gmail scope requested');
      assert(!scope.includes('drive.metadata.readonly'), 'restricted drive scope requested');
      return `redirect_uri=${expectedRedirect}`;
    } finally {
      await req(`/api/connections/${connId}`, { method: 'DELETE' });
    }
  });

  await step(6, 'Webfetch (https://example.com)', async () => {
    const wf = await jsonReq('/api/tools/webfetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com' }),
    });
    assert(wf.res.status === 200 && wf.body?.ok, `webfetch failed (${wf.res.status})`);
    assert((wf.body.data.text || '').toLowerCase().includes('example domain'), 'unexpected webfetch content');
    return `title="${wf.body.data.title}", ${wf.body.data.text.length} chars`;
  });

  await step(7, 'R2 Files (upload -> list -> read -> delete)', async () => {
    const form = new FormData();
    form.append('file', new Blob(['# E2E\nCadence R2 ok.'], { type: 'text/markdown' }), 'e2e-smoke.md');
    const up = await jsonReq('/api/files', { method: 'POST', body: form });
    assert(up.res.status === 201 && up.body?.ok, `file upload failed (${up.res.status})`);
    const fileId = up.body.data.id;
    try {
      const list = await jsonReq('/api/files');
      assert(list.res.status === 200 && (list.body.data.files || []).some((f) => f.id === fileId), 'uploaded file missing');
      const read = await jsonReq(`/api/files/${fileId}`);
      assert(read.res.status === 200 && (read.body.data.text || '').includes('Cadence R2 ok'), 'text mismatch');
      return `file ${fileId.slice(0, 8)} ok`;
    } finally {
      await req(`/api/files/${fileId}`, { method: 'DELETE' });
    }
  });

  await step(8, 'Today & Briefs endpoints', async () => {
    const [today, briefs] = await Promise.all([jsonReq('/api/today'), jsonReq('/api/briefs')]);
    assert(today.res.status === 200 && today.body?.ok, '/api/today failed');
    assert(Array.isArray(today.body?.data?.calendarEvents), 'calendarEvents missing from /api/today');
    assert(briefs.res.status === 200 && briefs.body?.ok, '/api/briefs failed');
    return `calendarEvents=${today.body.data.calendarEvents.length}`;
  });

  if (WITH_AI) {
    await step(9, 'Chat SSE turn (--with-ai)', async () => {
      const res = await req('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thread_id: `e2e-${Date.now()}`, message: 'Reply briefly: E2E ping check.' }),
      });
      assert(res.status === 200, `/api/chat returned ${res.status}`);
      const text = await res.text();
      assert(text.includes('event: message') || text.includes('event: done'), 'SSE stream incomplete');
      return 'SSE stream completed';
    });
  } else {
    skip(9, 'Chat SSE turn', 'pass --with-ai to spend 1 Gemini RPD request');
  }

  await step(10, 'Logout clears session', async () => {
    const out = await jsonReq('/api/auth/logout', { method: 'POST' });
    assert(out.res.status === 200 && out.body?.ok, 'logout failed');
    cookie = '';
    const me = await req('/api/me');
    assert(me.status === 401, `expected /api/me 401 after logout, got ${me.status}`);
    return 'cookie cleared, /api/me returns 401';
  });

  const failed = results.filter((r) => r.status === 'FAIL').length;
  const passed = results.filter((r) => r.status === 'PASS').length;
  const skipped = results.filter((r) => r.status === 'SKIP').length;
  console.log(`\nSummary: ${passed} passed, ${skipped} skipped, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal E2E error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
