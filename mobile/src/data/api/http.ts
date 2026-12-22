import { apiFetch } from '../../platform/api-fetch';
import type { ResponseReader } from '../session-api';

export function requireApiOrigin(origin: string): string {
  // Require an exact origin, not a URL that silently drops its credentials, path or query.
  const url = new URL(origin);
  const localPreview = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && typeof window !== 'undefined' && window.location.origin === origin;
  if (url.origin !== origin || (url.protocol !== 'https:' && !localPreview)) {
    throw new Error('Invalid API origin');
  }
  return origin;
}

export function requireNativeApiOrigin(origin: unknown): string {
  if (typeof origin !== 'string') throw new Error('HTTPS API origin must be configured');
  const checked = requireApiOrigin(origin);
  const url = new URL(checked);
  if (url.protocol !== 'https:' || /^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1\]|10\.0\.2\.2)$/i.test(url.hostname)) {
    throw new Error('Native API origin must use public HTTPS');
  }
  return checked;
}

export async function jsonRequest<T, E = never>(origin: string, path: string, options: RequestInit = {},
  readError?: (body: unknown) => E, read?: ResponseReader<T>) {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  const signal = options.signal;
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 12_000);
  const url = origin + path;
  try {
    if (abort.signal.aborted) throw new Error('Request retired');
    const response = await apiFetch(url, {
      ...options, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: abort.signal,
    });
    if (response.redirected || (response.url && response.url !== url)) throw new Error('Unexpected API response URL');
    const data = response.ok && response.status !== 204 ? (read ? await read(response) : await response.json() as T) : undefined;
    let error: E | undefined;
    if (!response.ok && readError) {
      const body: unknown = await response.json().catch(() => undefined);
      error = readError(body);
    }
    return { status: response.status, headers: response.headers, data, error };
  } finally {
    signal?.removeEventListener('abort', cancel);
    clearTimeout(timer);
  }
}

export function jsonBody(body: object): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export function bearer(token: string, options?: RequestInit): RequestInit {
  const headers = new Headers(options?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return { ...options, headers };
}
