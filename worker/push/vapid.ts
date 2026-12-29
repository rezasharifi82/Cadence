import type { Env } from '../types';
import { toBase64Url } from '../lib/crypto';
import type { BriefType } from '../cron/scheduler';

export interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const textEncoder = new TextEncoder();

export async function signVapidJwt(
  audience: string,
  subject: string,
  privateJwkJson: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const jwk = JSON.parse(privateJwkJson) as JsonWebKey;
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const headerB64 = toBase64Url(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = toBase64Url(
    textEncoder.encode(
      JSON.stringify({
        aud: audience,
        exp: nowSec + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  // WebCrypto ECDSA P-256 returns raw IEEE P1363 (r||s, 64 bytes), which is exact ES256 JWT format.
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    textEncoder.encode(signingInput) as BufferSource,
  );
  return `${signingInput}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function sendPushTick(
  env: Env,
  sub: PushSubscriptionRow,
  subject = 'mailto:cadence@localhost',
): Promise<{ ok: boolean; status?: number; removed?: boolean; error?: string }> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) {
    return { ok: false, error: 'VAPID keys are not configured.' };
  }

  let audience: string;
  try {
    audience = new URL(sub.endpoint).origin;
  } catch {
    return { ok: false, error: 'Invalid push endpoint URL.' };
  }

  try {
    const jwt = await signVapidJwt(audience, subject, env.VAPID_PRIVATE_JWK);
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        TTL: '86400',
        'Content-Length': '0',
        Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY.trim()}`,
      },
    });

    if (res.status === 404 || res.status === 410) {
      await env.DB.prepare('DELETE FROM push_subs WHERE id = ?').bind(sub.id).run();
      return { ok: false, status: res.status, removed: true, error: 'Subscription expired and removed.' };
    }
    if (!res.ok && res.status !== 201 && res.status !== 202) {
      return { ok: false, status: res.status, error: `Push service returned HTTP ${res.status}.` };
    }
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Push fetch failed.' };
  }
}

export async function sendNtfyNotification(
  topic: string,
  title: string,
  body: string,
  clickUrl?: string,
): Promise<boolean> {
  const cleanTopic = topic.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanTopic) return false;
  try {
    const headers: Record<string, string> = { Title: title };
    if (clickUrl) headers.Click = clickUrl;
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, {
      method: 'POST',
      headers,
      body,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function notifyBriefReady(
  env: Env,
  params: { type: BriefType | 'test'; date: string; headline: string; clickUrl?: string },
): Promise<{ sent: number; removed: number; failed: number; ntfySent: boolean }> {
  const subsRes = await env.DB.prepare(
    'SELECT id, endpoint, p256dh, auth FROM push_subs',
  ).all<PushSubscriptionRow>();
  const subs = subsRes.results ?? [];

  let sent = 0;
  let removed = 0;
  let failed = 0;
  for (const sub of subs) {
    const r = await sendPushTick(env, sub);
    if (r.ok) sent += 1;
    else if (r.removed) removed += 1;
    else failed += 1;
  }

  const ntfyRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'ntfy_topic'").first<{
    value: string;
  }>();
  let ntfySent = false;
  if (ntfyRow?.value?.trim()) {
    const label =
      params.type === 'morning'
        ? 'Cadence — Morning brief'
        : params.type === 'evening'
          ? 'Cadence — Nightly Wrapped'
          : params.type === 'weekly'
            ? 'Cadence — Weekly plan'
            : 'Cadence — Test notification';
    ntfySent = await sendNtfyNotification(
      ntfyRow.value,
      label,
      params.headline,
      params.clickUrl,
    );
  }

  if (params.type !== 'test' && (sent > 0 || ntfySent)) {
    await env.DB.prepare('UPDATE briefs SET pushed_at = ? WHERE date = ? AND type = ?')
      .bind(new Date().toISOString(), params.date, params.type)
      .run();
  }

  return { sent, removed, failed, ntfySent };
}
