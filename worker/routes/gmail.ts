import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { decryptJson } from '../lib/crypto';
import { fetchGmailSummaries, type ImapCredentials } from '../imap/client';
import { sendGmailViaSmtp } from '../imap/smtp';

export const gmailRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

gmailRoutes.post('/api/gmail/sync', requireAuth, async (c) => {
  let body: { connection_id?: string; limit?: number; unseen_only?: boolean } = {};
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    // Empty body syncs all gmail_imap connections.
  }

  const sql = body.connection_id
    ? "SELECT id, label, account_email, encrypted_blob FROM connections WHERE kind = 'gmail_imap' AND id = ?"
    : "SELECT id, label, account_email, encrypted_blob FROM connections WHERE kind = 'gmail_imap'";
  const stmt = c.env.DB.prepare(sql);
  const res = body.connection_id
    ? await stmt.bind(body.connection_id).all<{
        id: string;
        label: string;
        account_email: string | null;
        encrypted_blob: string | null;
      }>()
    : await stmt.all<{
        id: string;
        label: string;
        account_email: string | null;
        encrypted_blob: string | null;
      }>();

  const conns = res.results ?? [];
  if (conns.length === 0) {
    return ok(c, { accounts: [], totalMessages: 0 });
  }

  const accounts = [];
  let totalMessages = 0;

  for (const conn of conns) {
    if (!conn.encrypted_blob) {
      accounts.push({
        connectionId: conn.id,
        label: conn.label,
        email: conn.account_email,
        messages: [],
        degraded: true,
        error: 'No credentials stored for this Gmail connection.',
      });
      continue;
    }

    let creds: ImapCredentials;
    try {
      creds = await decryptJson<ImapCredentials>(conn.encrypted_blob, c.env.TOKEN_ENC_KEY);
    } catch {
      accounts.push({
        connectionId: conn.id,
        label: conn.label,
        email: conn.account_email,
        messages: [],
        degraded: true,
        error: 'Could not decrypt Gmail credentials.',
      });
      continue;
    }

    const synced = await fetchGmailSummaries(creds, {
      limit: body.limit ?? 15,
      unseenOnly: body.unseen_only ?? true,
      sinceDays: 14,
    });
    totalMessages += synced.messages.length;

    await c.env.KV.put(`gmail_cache:${conn.id}`, JSON.stringify(synced.messages), {
      expirationTtl: 600,
    });

    await c.env.DB.prepare('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?')
      .bind(synced.error ? 'error' : 'active', new Date().toISOString(), conn.id)
      .run();

    accounts.push({
      connectionId: conn.id,
      label: conn.label,
      email: conn.account_email,
      messages: synced.messages,
      degraded: synced.degraded,
      error: synced.error ?? null,
    });
  }

  return ok(c, { accounts, totalMessages });
});

gmailRoutes.post('/api/gmail/send', requireAuth, async (c) => {
  let body: {
    connection_id?: unknown;
    to?: unknown;
    subject?: unknown;
    body?: unknown;
    confirmed?: unknown;
  };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  if (body.confirmed !== true) {
    return err(c, 'Explicit confirmation (confirmed: true) is required before sending email.', 400);
  }

  const connectionId = typeof body.connection_id === 'string' ? body.connection_id.trim() : '';
  const to = typeof body.to === 'string' ? body.to.trim() : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const textBody = typeof body.body === 'string' ? body.body : '';

  if (!connectionId || !to || !subject || !textBody.trim()) {
    return err(c, 'connection_id, to, subject, and body are required', 400);
  }

  const conn = await c.env.DB.prepare(
    "SELECT id, encrypted_blob FROM connections WHERE id = ? AND kind = 'gmail_imap'",
  )
    .bind(connectionId)
    .first<{ id: string; encrypted_blob: string | null }>();

  if (!conn || !conn.encrypted_blob) {
    return err(c, 'Gmail connection not found', 404);
  }

  let creds: ImapCredentials;
  try {
    creds = await decryptJson<ImapCredentials>(conn.encrypted_blob, c.env.TOKEN_ENC_KEY);
  } catch {
    return err(c, 'Failed to decrypt Gmail credentials', 500);
  }

  const result = await sendGmailViaSmtp(creds, { to, subject, body: textBody });
  return ok(c, result);
});
