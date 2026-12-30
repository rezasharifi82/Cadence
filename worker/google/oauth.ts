import type { Env } from '../types';
import { encryptJson, decryptJson, toBase64Url } from '../lib/crypto';
import { autoDiscoverAndMapConnection, syncGoogleTasks } from './sync';

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/drive.file',
] as const;

export interface StoredGoogleTokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number; // epoch ms
  token_type?: string;
  scope?: string;
}

interface OAuthKvState {
  connectionId: string;
  codeVerifier: string;
  redirectUri: string;
}

export class GoogleReauthError extends Error {
  connectionId: string;
  constructor(connectionId: string, message = 'Google token expired or revoked — reconnect in Settings.') {
    super(message);
    this.name = 'GoogleReauthError';
    this.connectionId = connectionId;
  }
}

export async function generatePkcePair(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const codeVerifier = toBase64Url(bytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge };
}

function getRedirectUri(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/api/connections/oauth/callback`;
}

export async function buildGoogleAuthUrl(
  env: Env,
  connectionId: string,
  origin: string,
): Promise<{ authUrl: string; state: string; redirectUri: string }> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured.');
  }

  const state = toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const redirectUri = getRedirectUri(origin);

  const kvState: OAuthKvState = {
    connectionId,
    codeVerifier,
    redirectUri,
  };
  await env.KV.put(`oauth_state:${state}`, JSON.stringify(kvState), { expirationTtl: 600 });

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID.trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_OAUTH_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
    redirectUri,
  };
}

async function markNeedsReauth(db: D1Database, connectionId: string): Promise<void> {
  await db
    .prepare("UPDATE connections SET status = 'needs_reauth', updated_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), connectionId)
    .run();
}

export async function completeGoogleOAuth(
  env: Env,
  code: string,
  state: string,
): Promise<{ connectionId: string; email: string | null }> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error('Google OAuth client secrets are missing.');
  }

  const rawState = await env.KV.get(`oauth_state:${state}`);
  if (!rawState) {
    throw new Error('Invalid or expired OAuth state.');
  }
  await env.KV.delete(`oauth_state:${state}`);

  const kvState = JSON.parse(rawState) as OAuthKvState;
  const conn = await env.DB.prepare('SELECT id, encrypted_blob FROM connections WHERE id = ?')
    .bind(kvState.connectionId)
    .first<{ id: string; encrypted_blob: string | null }>();

  if (!conn) {
    throw new Error('Connection no longer exists.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID.trim(),
      client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
      redirect_uri: kvState.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: kvState.codeVerifier,
    }).toString(),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.error_description ?? tokenJson.error ?? 'Token exchange failed.');
  }

  // Preserve previous refresh_token on reconnect if Google omits it.
  let previousRefresh: string | undefined;
  if (conn.encrypted_blob) {
    try {
      const prev = await decryptJson<StoredGoogleTokens>(conn.encrypted_blob, env.TOKEN_ENC_KEY);
      previousRefresh = prev.refresh_token;
    } catch {
      previousRefresh = undefined;
    }
  }

  const tokens: StoredGoogleTokens = {
    access_token: tokenJson.access_token,
    refresh_token: tokenJson.refresh_token ?? previousRefresh,
    expires_at: Date.now() + (tokenJson.expires_in ?? 3600) * 1000,
    token_type: tokenJson.token_type,
    scope: tokenJson.scope,
  };

  let email: string | null = null;
  try {
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string };
      email = typeof info.email === 'string' ? info.email : null;
    }
  } catch {
    email = null;
  }

  const encryptedBlob = await encryptJson(tokens, env.TOKEN_ENC_KEY);
  const scopesList = tokenJson.scope ? tokenJson.scope.split(/\s+/).filter(Boolean) : [...GOOGLE_OAUTH_SCOPES];
  const now = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE connections
     SET account_email = COALESCE(?, account_email),
         scopes = ?,
         status = 'active',
         encrypted_blob = ?,
         updated_at = ?
     WHERE id = ?`,
  )
    .bind(email, JSON.stringify(scopesList), encryptedBlob, now, conn.id)
    .run();

  // Non-fatal auto-map + initial Google Tasks import right after connecting.
  try {
    await autoDiscoverAndMapConnection(env, conn.id);
    await syncGoogleTasks(env, conn.id);
  } catch {
    // User can retry via Settings → Sync Google.
  }

  return { connectionId: conn.id, email };
}

export async function getValidAccessToken(
  env: Env,
  connectionId: string,
  forceRefresh = false,
): Promise<string> {
  const conn = await env.DB.prepare('SELECT id, kind, status, encrypted_blob FROM connections WHERE id = ?')
    .bind(connectionId)
    .first<{ id: string; kind: string; status: string; encrypted_blob: string | null }>();

  if (!conn || conn.kind !== 'google_oauth' || !conn.encrypted_blob) {
    throw new GoogleReauthError(connectionId, 'Google account is not connected yet.');
  }

  let tokens: StoredGoogleTokens;
  try {
    tokens = await decryptJson<StoredGoogleTokens>(conn.encrypted_blob, env.TOKEN_ENC_KEY);
  } catch {
    await markNeedsReauth(env.DB, connectionId);
    throw new GoogleReauthError(connectionId, 'Stored Google token could not be decrypted — reconnect.');
  }

  if (!forceRefresh && tokens.access_token && tokens.expires_at > Date.now() + 60_000) {
    return tokens.access_token;
  }

  if (!tokens.refresh_token) {
    await markNeedsReauth(env.DB, connectionId);
    throw new GoogleReauthError(connectionId, 'Missing refresh token — reconnect in Settings.');
  }

  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured.');
  }

  const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID.trim(),
      client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token',
    }).toString(),
  });

  const refreshJson = (await refreshRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!refreshRes.ok || !refreshJson.access_token) {
    if (refreshJson.error === 'invalid_grant' || refreshRes.status === 400 || refreshRes.status === 401) {
      await markNeedsReauth(env.DB, connectionId);
      throw new GoogleReauthError(
        connectionId,
        refreshJson.error_description ?? 'Google access was revoked or expired — reconnect in Settings.',
      );
    }
    throw new Error(refreshJson.error_description ?? refreshJson.error ?? `Google token refresh failed (${refreshRes.status}).`);
  }

  const updated: StoredGoogleTokens = {
    ...tokens,
    access_token: refreshJson.access_token,
    expires_at: Date.now() + (refreshJson.expires_in ?? 3600) * 1000,
  };
  const encryptedBlob = await encryptJson(updated, env.TOKEN_ENC_KEY);
  await env.DB.prepare(
    "UPDATE connections SET encrypted_blob = ?, status = 'active', updated_at = ? WHERE id = ?",
  )
    .bind(encryptedBlob, new Date().toISOString(), connectionId)
    .run();

  return updated.access_token;
}

export async function googleFetch(
  env: Env,
  connectionId: string,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const token = await getValidAccessToken(env, connectionId, false);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    const freshToken = await getValidAccessToken(env, connectionId, true);
    headers.set('Authorization', `Bearer ${freshToken}`);
    res = await fetch(url, { ...init, headers });
    if (res.status === 401) {
      await markNeedsReauth(env.DB, connectionId);
      throw new GoogleReauthError(connectionId);
    }
  }
  return res;
}
