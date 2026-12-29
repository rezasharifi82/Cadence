import { connect } from 'cloudflare:sockets';
import type { ImapCredentials } from './client';

export interface EmailDraft {
  to: string;
  subject: string;
  body: string;
}

export type SmtpSendResult =
  | { sent: true; message: string }
  | { sent: false; fallback: 'copy_draft'; error: string; draft: EmailDraft };

function toBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function sanitizeHeader(val: string): string {
  return val.replace(/[\r\n]+/g, ' ').trim();
}

function dotStuff(body: string): string {
  return body.replace(/\r?\n/g, '\r\n').replace(/(^|\r\n)\./g, '$1..');
}

class SmtpReader {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private decoder = new TextDecoder();
  private buffer = '';

  constructor(readable: ReadableStream<Uint8Array>) {
    this.reader = readable.getReader();
  }

  async readReply(): Promise<{ code: number; text: string }> {
    while (true) {
      const lines = this.buffer.split(/\r?\n/);
      // Keep the trailing incomplete fragment in buffer.
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i];
        // Final SMTP reply line has space after 3-digit code (e.g. "250 OK", not "250-...")
        const m = line.match(/^(\d{3}) (.*)$/);
        if (m) {
          const text = lines.slice(0, i + 1).join('\n');
          this.buffer = lines.slice(i + 1).join('\n');
          return { code: Number.parseInt(m[1], 10), text };
        }
      }
      const { value, done } = await this.reader.read();
      if (done) {
        const fallback = this.buffer;
        this.buffer = '';
        const codeMatch = fallback.match(/^(\d{3})/m);
        return { code: codeMatch ? Number.parseInt(codeMatch[1], 10) : 0, text: fallback };
      }
      this.buffer += this.decoder.decode(value, { stream: true });
    }
  }

  async close(): Promise<void> {
    try {
      await this.reader.cancel();
    } catch {
      // Ignore.
    }
  }
}

export async function sendGmailViaSmtp(
  creds: ImapCredentials,
  draft: EmailDraft,
): Promise<SmtpSendResult> {
  const cleanTo = sanitizeHeader(draft.to);
  const cleanSubject = sanitizeHeader(draft.subject);
  const cleanFrom = sanitizeHeader(creds.user);

  const socket = connect(
    { hostname: 'smtp.gmail.com', port: 465 },
    { secureTransport: 'on', allowHalfOpen: false },
  );
  const writer = socket.writable.getWriter();
  const reader = new SmtpReader(socket.readable);
  const encoder = new TextEncoder();

  async function sendCmd(cmd: string, expectedCodes: number[]) {
    await writer.write(encoder.encode(`${cmd}\r\n`));
    const reply = await reader.readReply();
    if (!expectedCodes.includes(reply.code)) {
      throw new Error(`SMTP ${reply.code}: ${reply.text.slice(0, 140)}`);
    }
    return reply;
  }

  try {
    const greeting = await reader.readReply();
    if (greeting.code !== 220) {
      throw new Error(`SMTP greeting failed (${greeting.code})`);
    }

    await sendCmd('EHLO cadence.local', [250]);
    await sendCmd('AUTH LOGIN', [334]);
    await sendCmd(toBase64(cleanFrom), [334]);
    await sendCmd(toBase64(creds.app_password), [235]);
    await sendCmd(`MAIL FROM:<${cleanFrom}>`, [250]);
    await sendCmd(`RCPT TO:<${cleanTo}>`, [250, 251]);
    await sendCmd('DATA', [354]);

    const payload = [
      `From: <${cleanFrom}>`,
      `To: <${cleanTo}>`,
      `Subject: ${cleanSubject}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      '',
      dotStuff(draft.body),
      '.',
      '',
    ].join('\r\n');

    await writer.write(encoder.encode(payload));
    const dataReply = await reader.readReply();
    if (dataReply.code !== 250) {
      throw new Error(`SMTP send rejected (${dataReply.code}): ${dataReply.text.slice(0, 140)}`);
    }

    try {
      await writer.write(encoder.encode('QUIT\r\n'));
    } catch {
      // Ignore quit errors after 250.
    }

    return { sent: true, message: `Email sent to ${cleanTo}.` };
  } catch (e) {
    return {
      sent: false,
      fallback: 'copy_draft',
      error: e instanceof Error ? e.message : 'SMTP delivery unavailable on Workers.',
      draft: { to: cleanTo, subject: cleanSubject, body: draft.body },
    };
  } finally {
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
