export interface WebFetchResult {
  url: string;
  finalUrl: string;
  title: string;
  text: string;
  truncated: boolean;
  charCount: number;
}

export function isSafePublicUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const host = parsed.hostname.toLowerCase();
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }

  // Block private/link-local/loopback IPv4 ranges.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split('.').map(Number);
    const [a, b] = octets;
    if (a === 127 || a === 10 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 192 && b === 168) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
  }

  return true;
}

function decodeEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

export function htmlToReadableText(
  html: string,
  maxChars = 20_000,
): { title: string; text: string; truncated: boolean } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr|section|article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const normalized = decodeEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();

  const truncated = normalized.length > maxChars;
  return {
    title,
    text: truncated ? normalized.slice(0, maxChars) : normalized,
    truncated,
  };
}

export async function fetchReadableWebPage(
  rawUrl: string,
  maxChars = 20_000,
  fetchImpl: typeof fetch = fetch,
): Promise<WebFetchResult> {
  if (!isSafePublicUrl(rawUrl)) {
    throw new Error('Only public http:// and https:// URLs are allowed.');
  }

  const res = await fetchImpl(rawUrl.trim(), {
    headers: {
      'User-Agent': 'CadencePlanner/1.0 (+https://developers.cloudflare.com/workers/)',
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Website returned HTTP ${res.status}.`);
  }

  const contentType = res.headers.get('content-type') ?? '';
  const body = await res.text();

  if (contentType.includes('text/plain') || contentType.includes('text/markdown') || contentType.includes('application/json')) {
    const truncated = body.length > maxChars;
    const text = truncated ? body.slice(0, maxChars) : body;
    return {
      url: rawUrl.trim(),
      finalUrl: res.url || rawUrl.trim(),
      title: rawUrl.trim(),
      text,
      truncated,
      charCount: text.length,
    };
  }

  const extracted = htmlToReadableText(body, maxChars);
  return {
    url: rawUrl.trim(),
    finalUrl: res.url || rawUrl.trim(),
    title: extracted.title || rawUrl.trim(),
    text: extracted.text,
    truncated: extracted.truncated,
    charCount: extracted.text.length,
  };
}
