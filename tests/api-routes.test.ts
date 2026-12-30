import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:sockets', () => ({ connect: vi.fn() }));

import worker from '../worker/index';
import { hashPassword } from '../worker/lib/crypto';
import type { Env } from '../worker/types';

const TEST_USER = 'cadence_owner_test';
const TEST_PASS = 'Str0ng!Rand0mPassw0rd#2026';
const TEST_SHA256 =
  '8A:55:67:7F:80:DC:22:63:5D:88:53:2C:1F:B0:88:73:E0:27:9D:BB:10:1C:37:A4:31:D4:F3:D8:13:CB:6D:09';

async function createMockEnv() {
  const kvStore = new Map<string, string>();
  const settings = new Map<string, string>([['owner_email', 'hidden-owner@example.com']]);
  const connections = new Map<string, { id: string; kind: string; status: string }>([
    ['conn-google-1', { id: 'conn-google-1', kind: 'google_oauth', status: 'needs_reauth' }],
  ]);

  const db = {
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      const makeStatement = (params: unknown[]) => ({
        async first<T>() {
          if (normalized.startsWith('SELECT 1 AS alive')) {
            return { alive: 1 } as T;
          }
          if (normalized.startsWith('SELECT value FROM settings WHERE key = ?')) {
            const val = settings.get(String(params[0]));
            return (val === undefined ? null : { value: val }) as T | null;
          }
          if (normalized.startsWith('SELECT id, kind FROM connections WHERE id = ?')) {
            const row = connections.get(String(params[0]));
            return (row ? { id: row.id, kind: row.kind } : null) as T | null;
          }
          return null;
        },
        async all<T>() {
          return { results: [] as T[] };
        },
        async run() {
          return { success: true };
        },
      });
      return {
        bind(...params: unknown[]) {
          return makeStatement(params);
        },
        ...makeStatement([]),
      };
    },
  };

  const passwordHash = await hashPassword(TEST_PASS, 20_000);

  const env = {
    DB: db as unknown as D1Database,
    KV: {
      async get(key: string) {
        return kvStore.get(key) ?? null;
      },
      async put(key: string, value: string) {
        kvStore.set(key, value);
      },
      async delete(key: string) {
        kvStore.delete(key);
      },
    } as unknown as KVNamespace,
    FILES: {} as unknown as R2Bucket,
    ASSETS: {
      async fetch() {
        return new Response('<html></html>', { status: 200 });
      },
    } as unknown as Fetcher,
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    TOKEN_ENC_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    AUTH_USERNAME: TEST_USER,
    AUTH_PASSWORD_HASH: passwordHash,
    GOOGLE_CLIENT_ID: '123456-test.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
    VAPID_PUBLIC_KEY: 'test-vapid-public-key',
    VAPID_PRIVATE_JWK: '{"kty":"EC","crv":"P-256","x":"a","y":"b","d":"c"}',
    ASSETLINKS_SHA256: TEST_SHA256,
  } as Env;

  return { env, kvStore };
}

function extractCookie(setCookie: string | null): string {
  if (!setCookie) throw new Error('Expected Set-Cookie header');
  return setCookie.split(';')[0] ?? '';
}

const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe('Worker API integration & security tests', () => {
  it('returns healthy status from /api/health', async () => {
    const { env } = await createMockEnv();
    const res = await worker.fetch(
      new Request('https://cadence.sharifi-mohammadreza2002.workers.dev/api/health'),
      env,
      dummyCtx,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: { status: string; d1: boolean } };
    expect(body.ok).toBe(true);
    expect(body.data.status).toBe('ok');
    expect(body.data.d1).toBe(true);
  });

  it('serves /.well-known/assetlinks.json with package id and fingerprint', async () => {
    const { env } = await createMockEnv();
    const res = await worker.fetch(
      new Request('https://cadence.sharifi-mohammadreza2002.workers.dev/.well-known/assetlinks.json'),
      env,
      dummyCtx,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{
      target: { package_name: string; sha256_cert_fingerprints: string[] };
    }>;
    expect(body[0]?.target.package_name).toBe('com.maresha.cadence');
    expect(body[0]?.target.sha256_cert_fingerprints).toContain(TEST_SHA256);
  });

  it('serves public /privacy HTML page without exposing personal email', async () => {
    const { env } = await createMockEnv();
    const res = await worker.fetch(
      new Request('https://cadence.sharifi-mohammadreza2002.workers.dev/privacy'),
      env,
      dummyCtx,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type') ?? '').toContain('text/html');
    const html = await res.text();
    expect(html).toContain('Cadence');
    expect(html).toContain('Privacy Policy');
    expect(html).not.toContain('sharifi.spam2002@gmail.com');
    expect(html).not.toContain('@gmail.com');
  });

  it('enforces brute-force rate limit (429 after 5 failed attempts)', async () => {
    const { env } = await createMockEnv();
    const origin = 'https://cadence.sharifi-mohammadreza2002.workers.dev';
    for (let i = 0; i < 5; i++) {
      const failRes = await worker.fetch(
        new Request(`${origin}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
          body: JSON.stringify({ username: TEST_USER, password: 'wrong-password' }),
        }),
        env,
        dummyCtx,
      );
      expect(failRes.status).toBe(401);
    }

    const lockedRes = await worker.fetch(
      new Request(`${origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
        body: JSON.stringify({ username: TEST_USER, password: TEST_PASS }),
      }),
      env,
      dummyCtx,
    );
    expect(lockedRes.status).toBe(429);
    expect(lockedRes.headers.get('Retry-After')).toBe('900');
  });

  it('enforces username+password login (7d cookie), hides email, OAuth start, calendar, sync, push key, logout', async () => {
    const { env, kvStore } = await createMockEnv();
    const prodOrigin = 'https://cadence.sharifi-mohammadreza2002.workers.dev';

    const meAnon = await worker.fetch(new Request(`${prodOrigin}/api/me`), env, dummyCtx);
    expect(meAnon.status).toBe(401);

    const goodLogin = await worker.fetch(
      new Request(`${prodOrigin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: TEST_USER, password: TEST_PASS }),
      }),
      env,
      dummyCtx,
    );
    expect(goodLogin.status).toBe(200);
    const setCookie = goodLogin.headers.get('Set-Cookie');
    expect(setCookie).toContain('cadence_session=');
    expect(setCookie).toContain('Max-Age=604800'); // 7 days
    const cookie = extractCookie(setCookie);

    const meAuth = await worker.fetch(
      new Request(`${prodOrigin}/api/me`, { headers: { Cookie: cookie } }),
      env,
      dummyCtx,
    );
    expect(meAuth.status).toBe(200);
    const meBody = (await meAuth.json()) as { data: { user: { email: string | null } } };
    expect(meBody.data.user.email).toBeNull();

    // OAuth start on production origin
    const oauthProdRes = await worker.fetch(
      new Request(`${prodOrigin}/api/connections/conn-google-1/oauth/start`, {
        headers: { Cookie: cookie },
      }),
      env,
      dummyCtx,
    );
    expect(oauthProdRes.status).toBe(200);
    const oauthProdBody = (await oauthProdRes.json()) as {
      ok: boolean;
      data: { authUrl: string; redirectUri: string };
    };
    expect(oauthProdBody.data.redirectUri).toBe(`${prodOrigin}/api/connections/oauth/callback`);
    const prodUrl = new URL(oauthProdBody.data.authUrl);
    expect(prodUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(prodUrl.searchParams.get('scope') ?? '').not.toContain('gmail');
    expect(prodUrl.searchParams.get('scope') ?? '').not.toContain('drive.metadata.readonly');
    expect(kvStore.size).toBe(1);

    // Calendar & sync endpoints cleanly report disconnected when no active Google row
    const calRes = await worker.fetch(
      new Request(`${prodOrigin}/api/calendar/events?days=7`, { headers: { Cookie: cookie } }),
      env,
      dummyCtx,
    );
    expect(calRes.status).toBe(200);
    const calBody = (await calRes.json()) as { data: { events: unknown[]; googleConnected: boolean } };
    expect(calBody.data.events).toEqual([]);
    expect(calBody.data.googleConnected).toBe(false);

    const syncRes = await worker.fetch(
      new Request(`${prodOrigin}/api/connections/sync`, { method: 'POST', headers: { Cookie: cookie } }),
      env,
      dummyCtx,
    );
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { data: { imported: number; skipped: number } };
    expect(syncBody.data.imported).toBe(0);

    // Push public key -> configured: true
    const pushRes = await worker.fetch(
      new Request(`${prodOrigin}/api/push/public-key`, { headers: { Cookie: cookie } }),
      env,
      dummyCtx,
    );
    expect(pushRes.status).toBe(200);
    const pushBody = (await pushRes.json()) as { ok: boolean; data: { configured: boolean } };
    expect(pushBody.data.configured).toBe(true);

    // Logout -> clears cookie
    const logoutRes = await worker.fetch(
      new Request(`${prodOrigin}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } }),
      env,
      dummyCtx,
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });
});
