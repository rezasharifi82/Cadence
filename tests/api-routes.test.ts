import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:sockets', () => ({ connect: vi.fn() }));

import worker from '../worker/index';
import type { Env } from '../worker/types';

const TEST_PIN = '654321';
const TEST_SHA256 =
  '8A:55:67:7F:80:DC:22:63:5D:88:53:2C:1F:B0:88:73:E0:27:9D:BB:10:1C:37:A4:31:D4:F3:D8:13:CB:6D:09';

function createMockEnv() {
  const kvStore = new Map<string, string>();
  const settings = new Map<string, string>();
  const connections = new Map<string, { id: string; kind: string }>([
    ['conn-google-1', { id: 'conn-google-1', kind: 'google_oauth' }],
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
            return (connections.get(String(params[0])) ?? null) as T | null;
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
    APP_PIN: TEST_PIN,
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

describe('Worker API integration tests', () => {
  it('returns healthy status from /api/health', async () => {
    const { env } = createMockEnv();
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
    const { env } = createMockEnv();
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

  it('serves public /privacy HTML page for OAuth production branding', async () => {
    const { env } = createMockEnv();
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
  });

  it('enforces auth gate, login cookie, OAuth start params, push key, and logout', async () => {
    const { env, kvStore } = createMockEnv();
    const prodOrigin = 'https://cadence.sharifi-mohammadreza2002.workers.dev';

    // Unauthenticated /api/me -> 401
    const meAnon = await worker.fetch(new Request(`${prodOrigin}/api/me`), env, dummyCtx);
    expect(meAnon.status).toBe(401);

    // Wrong PIN -> 401
    const badLogin = await worker.fetch(
      new Request(`${prodOrigin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '000000' }),
      }),
      env,
      dummyCtx,
    );
    expect(badLogin.status).toBe(401);

    // Valid PIN -> 200 + HttpOnly cookie
    const goodLogin = await worker.fetch(
      new Request(`${prodOrigin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: TEST_PIN }),
      }),
      env,
      dummyCtx,
    );
    expect(goodLogin.status).toBe(200);
    const setCookie = goodLogin.headers.get('Set-Cookie');
    expect(setCookie).toContain('cadence_session=');
    const cookie = extractCookie(setCookie);

    // Authenticated /api/me -> 200
    const meAuth = await worker.fetch(
      new Request(`${prodOrigin}/api/me`, { headers: { Cookie: cookie } }),
      env,
      dummyCtx,
    );
    expect(meAuth.status).toBe(200);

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
    expect(prodUrl.searchParams.get('redirect_uri')).toBe(`${prodOrigin}/api/connections/oauth/callback`);
    expect(prodUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(prodUrl.searchParams.get('access_type')).toBe('offline');
    expect(prodUrl.searchParams.get('prompt')).toBe('consent');
    expect(prodUrl.searchParams.get('scope') ?? '').not.toContain('gmail');
    expect(kvStore.size).toBe(1);

    // OAuth start on local origin
    const localOrigin = 'http://127.0.0.1:8787';
    const oauthLocalRes = await worker.fetch(
      new Request(`${localOrigin}/api/connections/conn-google-1/oauth/start`, {
        headers: { Cookie: cookie },
      }),
      env,
      dummyCtx,
    );
    expect(oauthLocalRes.status).toBe(200);
    const oauthLocalBody = (await oauthLocalRes.json()) as {
      ok: boolean;
      data: { authUrl: string; redirectUri: string };
    };
    expect(oauthLocalBody.data.redirectUri).toBe(`${localOrigin}/api/connections/oauth/callback`);
    const localUrl = new URL(oauthLocalBody.data.authUrl);
    expect(localUrl.searchParams.get('redirect_uri')).toBe(`${localOrigin}/api/connections/oauth/callback`);
    expect(localUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(localUrl.searchParams.get('scope') ?? '').not.toContain('gmail');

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
