export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number; offline?: boolean };

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      error: 'You are offline. Reconnect to reach Cadence.',
      offline: true,
    };
  }

  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const res = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
    });

    const json = (await res.json().catch(() => null)) as
      | { ok: true; data: T }
      | { ok: false; error: string }
      | null;

    if (!json) {
      return {
        ok: false,
        error: `Unexpected server response (${res.status}).`,
        status: res.status,
      };
    }

    if (!res.ok || !json.ok) {
      return {
        ok: false,
        error: !json.ok ? json.error : `Request failed (${res.status}).`,
        status: res.status,
      };
    }

    return { ok: true, data: json.data };
  } catch {
    return {
      ok: false,
      error: 'Network error. Check your connection and try again.',
      offline: true,
    };
  }
}
