import { connect } from 'cloudflare:sockets';
import PostalMime from 'postal-mime';

export interface ImapCredentials {
  host: string;
  port: number;
  user: string;
  app_password: string;
}

export interface GmailSummary {
  id: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  text?: string;
}

export interface GmailSyncResult {
  messages: GmailSummary[];
  degraded: boolean;
  error?: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function escapeImapString(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ');
}

export function formatImapSinceDate(date: Date): string {
  const day = date.getUTCDate();
  const mon = MONTHS[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  return `${day}-${mon}-${year}`;
}

export function parseSearchIds(response: string): string[] {
  const match = response.match(/^\*\s+SEARCH\s+([^\r\n]*)/im);
  if (!match) return [];
  return match[1]
    .trim()
    .split(/\s+/)
    .filter((token) => /^\d+$/.test(token));
}

function extractLiteralOrBody(raw: string): string {
  // IMAP FETCH response format: * N FETCH (... BODY[]<0> {length}\r\n<raw RFC822>\r\n)\r\n
  const litMatch = raw.match(/\{(\d+)\}\r?\n/);
  if (litMatch && litMatch.index !== undefined) {
    const start = litMatch.index + litMatch[0].length;
    const len = Number.parseInt(litMatch[1], 10);
    if (Number.isFinite(len) && len > 0) {
      return raw.slice(start, start + len);
    }
  }
  return raw;
}

class LineSocketReader {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private decoder = new TextDecoder();
  private buffer = '';

  constructor(readable: ReadableStream<Uint8Array>) {
    this.reader = readable.getReader();
  }

  async readUntilTag(tag: string, maxBytes = 64_000): Promise<string> {
    const tagLineRe = new RegExp(`(?:^|\\r?\\n)${tag}\\s+(OK|NO|BAD)\\b[^\\r\\n]*\\r?\\n`, 'i');
    while (this.buffer.length < maxBytes) {
      const m = this.buffer.match(tagLineRe);
      if (m && m.index !== undefined) {
        const endIdx = m.index + m[0].length;
        const out = this.buffer.slice(0, endIdx);
        this.buffer = this.buffer.slice(endIdx);
        return out;
      }
      const { value, done } = await this.reader.read();
      if (done) {
        const out = this.buffer;
        this.buffer = '';
        return out;
      }
      this.buffer += this.decoder.decode(value, { stream: true });
    }
    const out = this.buffer;
    this.buffer = '';
    return out;
  }

  async readGreeting(): Promise<string> {
    while (!this.buffer.includes('\n')) {
      const { value, done } = await this.reader.read();
      if (done) break;
      this.buffer += this.decoder.decode(value, { stream: true });
    }
    const nl = this.buffer.indexOf('\n');
    if (nl === -1) {
      const out = this.buffer;
      this.buffer = '';
      return out;
    }
    const line = this.buffer.slice(0, nl + 1);
    this.buffer = this.buffer.slice(nl + 1);
    return line;
  }

  async close(): Promise<void> {
    try {
      await this.reader.cancel();
    } catch {
      // Ignore close error.
    }
  }
}

async function runImapSyncOnce(
  creds: ImapCredentials,
  options: { limit: number; unseenOnly: boolean; sinceDays: number },
): Promise<GmailSyncResult> {
  const socket = connect(
    { hostname: creds.host || 'imap.gmail.com', port: creds.port || 993 },
    { secureTransport: 'on', allowHalfOpen: false },
  );
  const writer = socket.writable.getWriter();
  const reader = new LineSocketReader(socket.readable);
  const encoder = new TextEncoder();
  let tagSeq = 0;

  async function cmd(command: string, maxBytes = 64_000): Promise<string> {
    tagSeq += 1;
    const tag = `A${String(tagSeq).padStart(3, '0')}`;
    await writer.write(encoder.encode(`${tag} ${command}\r\n`));
    const res = await reader.readUntilTag(tag, maxBytes);
    const statusLine = res.match(new RegExp(`${tag}\\s+(OK|NO|BAD)\\b([^\\r\\n]*)`, 'i'));
    if (!statusLine || statusLine[1].toUpperCase() !== 'OK') {
      throw new Error(`IMAP command failed (${command.split(' ')[0]}): ${statusLine?.[2]?.trim() ?? 'unexpected response'}`);
    }
    return res;
  }

  try {
    const greeting = await reader.readGreeting();
    if (!greeting.toUpperCase().includes('OK')) {
      throw new Error(`Unexpected IMAP greeting: ${greeting.trim().slice(0, 120)}`);
    }

    await cmd(`LOGIN "${escapeImapString(creds.user)}" "${escapeImapString(creds.app_password)}"`);
    await cmd('EXAMINE INBOX');

    const since = new Date(Date.now() - options.sinceDays * 24 * 60 * 60 * 1000);
    const criteria = options.unseenOnly
      ? `UNSEEN SINCE ${formatImapSinceDate(since)}`
      : `SINCE ${formatImapSinceDate(since)}`;
    const searchRes = await cmd(`SEARCH ${criteria}`);
    const ids = parseSearchIds(searchRes).slice(-options.limit).reverse();

    if (ids.length === 0) {
      return { messages: [], degraded: false };
    }

    const messages: GmailSummary[] = [];
    let degraded = false;

    for (const id of ids) {
      try {
        const fetchRes = await cmd(`FETCH ${id} (BODY.PEEK[]<0.12288>)`, 48_000);
        const rawEmail = extractLiteralOrBody(fetchRes);
        const parser = new PostalMime();
        const parsed = await parser.parse(rawEmail);
        const fromText = parsed.from
          ? parsed.from.name
            ? `${parsed.from.name} <${parsed.from.address ?? ''}>`
            : parsed.from.address ?? ''
          : 'Unknown sender';
        const plain = (parsed.text ?? '').replace(/\s+/g, ' ').trim();
        messages.push({
          id,
          from: fromText.slice(0, 160),
          subject: (parsed.subject ?? '(no subject)').slice(0, 200),
          date: parsed.date ?? new Date().toISOString(),
          snippet: plain.slice(0, 220),
          text: plain.length <= 8192 ? plain : plain.slice(0, 8192),
        });
      } catch {
        // Degrade gracefully to header-only for this message.
        degraded = true;
        try {
          const hdrRes = await cmd(`FETCH ${id} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])`, 16_000);
          const rawHdr = extractLiteralOrBody(hdrRes);
          const from = rawHdr.match(/^From:\s*(.+)$/im)?.[1]?.trim() ?? 'Unknown sender';
          const subject = rawHdr.match(/^Subject:\s*(.+)$/im)?.[1]?.trim() ?? '(no subject)';
          const date = rawHdr.match(/^Date:\s*(.+)$/im)?.[1]?.trim() ?? '';
          messages.push({ id, from, subject, date, snippet: '' });
        } catch {
          // Skip unreadable message without failing the batch.
        }
      }
    }

    return { messages, degraded };
  } finally {
    try {
      tagSeq += 1;
      await writer.write(encoder.encode(`A${String(tagSeq).padStart(3, '0')} LOGOUT\r\n`));
    } catch {
      // Ignore logout failure.
    }
    try {
      writer.releaseLock();
    } catch {
      // Ignore.
    }
    await reader.close();
    try {
      await socket.close();
    } catch {
      // Ignore.
    }
  }
}

export async function fetchGmailSummaries(
  creds: ImapCredentials,
  options: { limit?: number; unseenOnly?: boolean; sinceDays?: number } = {},
): Promise<GmailSyncResult> {
  const normalized = {
    limit: Math.max(1, Math.min(30, options.limit ?? 15)),
    unseenOnly: options.unseenOnly ?? true,
    sinceDays: Math.max(1, Math.min(90, options.sinceDays ?? 14)),
  };

  try {
    return await runImapSyncOnce(creds, normalized);
  } catch (firstErr) {
    // One retry for transient Workers TCP socket hiccups.
    try {
      return await runImapSyncOnce(creds, normalized);
    } catch (secondErr) {
      const msg = secondErr instanceof Error ? secondErr.message : String(firstErr);
      return {
        messages: [],
        degraded: true,
        error: `Gmail IMAP sync failed: ${msg}`,
      };
    }
  }
}
