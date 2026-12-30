import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE_URL = (process.env.CADENCE_URL || 'https://cadence.sharifi-mohammadreza2002.workers.dev').replace(/\/+$/, '');
const WITH_AI = process.argv.includes('--with-ai');

function readPin() {
  if (process.env.APP_PIN?.trim()) return process.env.APP_PIN.trim();
  const devVarsPath = resolve(process.cwd(), '.dev.vars');
  if (!existsSync(devVarsPath)) {
    throw new Error('APP_PIN not set in env and .dev.vars not found.');
  }
  const line = readFileSync(devVarsPath, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('APP_PIN='));
  const val = line ? line.slice('APP_PIN='.length).trim() : '';
  if (!val) throw new Error('APP_PIN missing from .dev.vars.');
  return val;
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
  console.log(`Cadence live HTTP E2E -> ${BASE_URL}\n`);
  const pin = readPin();

  // 1. Health & PWA assets
  await step(1, 'Health & PWA assets', async () => {
    const [home, manifest, sw, assetlinks, health] = await Promise.all([
      req('/'),
      req('/manifest.webmanifest'),
      req('/sw.js'),
      req('/.well-known/assetlinks.json'),
      jsonReq('/api/health'),
    ]);
    assert(home.status === 200, `/ returned ${home.status}`);
    assert(manifest.status === 200, `/manifest.webmanifest returned ${manifest.status}`);
    assert(sw.status === 200, `/sw.js returned ${sw.status}`);
    assert(assetlinks.status === 200, `/.well-known/assetlinks.json returned ${assetlinks.status}`);
    const alBody = await assetlinks.json();
    assert(
      Array.isArray(alBody) && alBody.some((e) => e?.target?.package_name === 'com.maresha.cadence'),
      'assetlinks.json missing com.maresha.cadence',
    );
    assert(health.res.status === 200 && health.body?.ok && health.body?.data?.d1 === true, 'health check failed');
    return 'HTML, manifest, SW, assetlinks (com.maresha.cadence), D1 ok';
  });

  // 2. Auth gate
  await step(2, 'Auth gate (401 -> login -> 200)', async () => {
    const anon = await req('/api/me');
    assert(anon.status === 401, `expected anonymous /api/me 401, got ${anon.status}`);

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    assert(loginRes.status === 200, `login returned ${loginRes.status}`);
    const setCookie = loginRes.headers.get('set-cookie');
    assert(setCookie && setCookie.includes('cadence_session='), 'missing cadence_session cookie');
    cookie = setCookie.split(';')[0];

    const me = await jsonReq('/api/me');
    assert(me.res.status === 200 && me.body?.ok && me.body?.data?.authenticated === true, '/api/me failed after login');
    return 'session cookie active';
  });

  // 3. Settings & Push key
  await step(3, 'Settings & Push public key', async () => {
    const [settings, push] = await Promise.all([
      jsonReq('/api/settings'),
      jsonReq('/api/push/public-key'),
    ]);
    assert(settings.res.status === 200 && settings.body?.ok, '/api/settings failed');
    assert(push.res.status === 200 && push.body?.ok, '/api/push/public-key failed');
    return `push configured=${Boolean(push.body?.data?.configured)}`;
  });

  // 4. Tasks lifecycle (does NOT mark done so production estimation_stats is untouched)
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
      return `task ${taskId.slice(0, 8)} created, timed, patched, deleted`;
    } finally {
      await req(`/api/tasks/${taskId}`, { method: 'DELETE' });
    }
  });

  // 5. Google OAuth preflight
  await step(5, 'Google OAuth preflight (redirect_uri, PKCE S256, no Gmail scopes)', async () => {
    const created = await jsonReq('/api/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'google_oauth', label: '[E2E] Temp Google' }),
    });
    assert(created.res.status === 201 && created.body?.ok, `POST /api/connections failed (${created.res.status})`);
    const connId = created.body.data.id;
    try {
      const start = await jsonReq(`/api/connections/${connId}/oauth/start`);
      assert(start.res.status === 200 && start.body?.ok, `oauth/start failed (${start.res.status}: ${start.body?.error || ''})`);
      const expectedRedirect = `${BASE_URL}/api/connections/oauth/callback`;
      assert(
        start.body.data.redirectUri === expectedRedirect,
        `redirectUri mismatch: expected ${expectedRedirect}, got ${start.body.data.redirectUri}`,
      );
      const authUrl = new URL(start.body.data.authUrl);
      assert(authUrl.searchParams.get('redirect_uri') === expectedRedirect, 'authUrl redirect_uri mismatch');
      assert(authUrl.searchParams.get('code_challenge_method') === 'S256', 'missing PKCE S256');
      assert(!(authUrl.searchParams.get('scope') || '').includes('gmail'), 'unexpected gmail scope requested');
      return `redirect_uri=${expectedRedirect}`;
    } finally {
      await req(`/api/connections/${connId}`, { method: 'DELETE' });
    }
  });

  // 6. Webfetch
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

  // 7. R2 Files
  await step(7, 'R2 Files (upload -> list -> read -> delete)', async () => {
    const form = new FormData();
    const content = '# E2E Test\nCadence R2 round-trip ok.';
    form.append('file', new Blob([content], { type: 'text/markdown' }), 'e2e-smoke.md');

    const up = await jsonReq('/api/files', { method: 'POST', body: form });
    assert(up.res.status === 201 && up.body?.ok, `file upload failed (${up.res.status})`);
    const fileId = up.body.data.id;
    try {
      const list = await jsonReq('/api/files');
      assert(list.res.status === 200 && list.body?.ok, 'GET /api/files failed');
      const found = (list.body.data.files || []).some((f) => f.id === fileId);
      assert(found, 'uploaded file missing from list');

      const read = await jsonReq(`/api/files/${fileId}`);
      assert(read.res.status === 200 && read.body?.ok, 'GET /api/files/:id failed');
      assert((read.body.data.text || '').includes('Cadence R2 round-trip ok'), 'extracted text mismatch');
      return `file ${fileId.slice(0, 8)} round-tripped & deleted`;
    } finally {
      await req(`/api/files/${fileId}`, { method: 'DELETE' });
    }
  });

  // 8. Today & Briefs
  await step(8, 'Today & Briefs endpoints', async () => {
    const [today, briefs] = await Promise.all([
      jsonReq('/api/today'),
      jsonReq('/api/briefs'),
    ]);
    assert(today.res.status === 200 && today.body?.ok, '/api/today failed');
    assert(briefs.res.status === 200 && briefs.body?.ok, '/api/briefs failed');
    return `briefs=${Array.isArray(briefs.body?.data) ? briefs.body.data.length : 'ok'}`;
  });

  // 9. Chat SSE (opt-in to preserve Gemini RPD)
  if (WITH_AI) {
    await step(9, 'Chat SSE turn (--with-ai)', async () => {
      const res = await req('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          thread_id: `e2e-${Date.now()}`,
          message: 'Reply briefly: E2E ping check.',
        }),
      });
      assert(res.status === 200, `/api/chat returned ${res.status}`);
      const text = await res.text();
      assert(text.includes('event: message') || text.includes('event: done'), 'SSE stream missing expected events');
      return 'SSE stream completed';
    });
  } else {
    skip(9, 'Chat SSE turn', 'pass --with-ai to spend 1 Gemini RPD request');
  }

  // 10. Logout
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
