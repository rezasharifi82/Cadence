import { describe, expect, it, vi } from 'vitest';
vi.mock('cloudflare:sockets', () => ({ connect: vi.fn() }));
import { htmlToReadableText, isSafePublicUrl } from '../worker/lib/webfetch';
import { escapeImapString, formatImapSinceDate, parseSearchIds } from '../worker/imap/client';

describe('webfetch safety and HTML extraction', () => {
  it('allows public http/https URLs and blocks private/local targets', () => {
    expect(isSafePublicUrl('https://example.com')).toBe(true);
    expect(isSafePublicUrl('http://docs.google.com/page')).toBe(true);
    expect(isSafePublicUrl('http://localhost:8787')).toBe(false);
    expect(isSafePublicUrl('http://127.0.0.1/admin')).toBe(false);
    expect(isSafePublicUrl('http://192.168.1.10/')).toBe(false);
    expect(isSafePublicUrl('http://10.0.0.1/')).toBe(false);
    expect(isSafePublicUrl('file:///etc/passwd')).toBe(false);
  });

  it('extracts title, strips scripts/styles, decodes entities, and truncates', () => {
    const html = `
      <html>
        <head>
          <title>Databases &amp; SQL</title>
          <style>body { color: red; }</style>
        </head>
        <body>
          <script>alert('x')</script>
          <h1>Chapter 4</h1>
          <p>BCNF &lt; 3NF normalization notes.</p>
        </body>
      </html>
    `;
    const parsed = htmlToReadableText(html, 200);
    expect(parsed.title).toBe('Databases & SQL');
    expect(parsed.text).toContain('Chapter 4');
    expect(parsed.text).toContain('BCNF < 3NF normalization notes.');
    expect(parsed.text).not.toContain('alert');
    expect(parsed.text).not.toContain('color: red');
    expect(parsed.truncated).toBe(false);

    const short = htmlToReadableText(html, 12);
    expect(short.truncated).toBe(true);
    expect(short.text.length).toBe(12);
  });
});

describe('IMAP helper utilities', () => {
  it('escapes IMAP quoted strings and strips CRLF', () => {
    expect(escapeImapString('p@ss"word\\1\r\n')).toBe('p@ss\\"word\\\\1  ');
  });

  it('parses numeric message IDs from SEARCH response', () => {
    expect(parseSearchIds('* SEARCH 12 45 99\r\nA003 OK SEARCH completed\r\n')).toEqual([
      '12',
      '45',
      '99',
    ]);
    expect(parseSearchIds('* SEARCH\r\nA003 OK\r\n')).toEqual([]);
  });

  it('formats IMAP SINCE dates in D-Mon-YYYY form', () => {
    expect(formatImapSinceDate(new Date('2026-12-16T08:00:00Z'))).toBe('16-Dec-2026');
  });
});
