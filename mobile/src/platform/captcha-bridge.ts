type Challenge = { id: number; siteKey: string; finish(token?: string): void };
let challenge: Challenge | undefined;
let sequence = 0;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
export const currentCaptcha = () => challenge;
export function subscribeCaptcha(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const validCaptchaToken = (token: unknown): token is string => typeof token === 'string' && /^[!-~]{1,16384}$/.test(token);

// Android's modern WebView bridge reports only the source origin. WKWebView and
// Android's fallback report a document URL. In both cases bind to the challenge nonce.
export function nativeCaptchaMessage(source: string, data: string, page: string, nonce: string): { token?: string } | undefined {
  if ((source !== new URL(page).origin && source.split('#', 1)[0] !== page) || data.length > 17_000) return;
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== 'object' || !('nonce' in value) || value.nonce !== nonce || !('token' in value)) return;
    return { token: validCaptchaToken(value.token) ? value.token : undefined };
  } catch { return; }
}

export async function requestNativeCaptcha(siteKey: string, signal: AbortSignal): Promise<string | undefined> {
  if (signal.aborted || challenge || !listeners.size || !/^[A-Za-z0-9_.-]{1,256}$/.test(siteKey)) return;
  return new Promise((resolve) => {
    const id = ++sequence;
    const fail = () => finish();
    const finish = (token?: string) => {
      if (challenge?.id !== id) return;
      clearTimeout(timer);
      signal.removeEventListener('abort', fail);
      challenge = undefined;
      resolve(!signal.aborted && validCaptchaToken(token) ? token : undefined);
      notify();
    };
    const timer = setTimeout(fail, 120_000);
    challenge = { id, siteKey, finish };
    signal.addEventListener('abort', fail, { once: true });
    notify();
  });
}
