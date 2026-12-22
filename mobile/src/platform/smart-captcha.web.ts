import { validCaptchaToken } from './captcha-bridge';

type Captcha = {
  render(element: HTMLElement, options: {
    sitekey: string; invisible: true; hl: 'ru'; callback(token: string): void;
  }): number;
  execute(id: number): void;
  destroy(id: number): void;
  subscribe(id: number, event: 'challenge-hidden' | 'network-error' | 'javascript-error' | 'token-expired', listener: () => void): () => void;
};

let sequence = 0;
export async function smartCaptcha(siteKey: string, signal: AbortSignal): Promise<string | undefined> {
  if (signal.aborted || typeof window === 'undefined') return;
  return new Promise((resolve) => {
    const host = window as Window & { smartCaptcha?: Captcha };
    const container = document.createElement('div');
    const callbackName = `__dopafitSmartCaptcha${++sequence}`;
    let script: HTMLScriptElement | undefined;
    let widget: number | undefined;
    let captcha: Captcha | undefined;
    let finished = false;
    let hidden: ReturnType<typeof setTimeout> | undefined;
    let loading: ReturnType<typeof setTimeout> | undefined;
    const subscriptions: (() => void)[] = [];
    const finish = (token?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(hidden);
      clearTimeout(loading);
      signal.removeEventListener('abort', fail);
      Reflect.deleteProperty(window, callbackName);
      script?.remove();
      try {
        for (const unsubscribe of subscriptions) unsubscribe();
        if (widget !== undefined) captcha?.destroy(widget);
      } catch { /* Vendor cleanup must not keep the promise pending. */ }
      container.remove();
      resolve(!signal.aborted && validCaptchaToken(token) ? token : undefined);
    };
    const fail = () => finish();
    const timer = setTimeout(fail, 120_000);
    signal.addEventListener('abort', fail, { once: true });
    const render = () => {
      if (finished || widget !== undefined) return;
      clearTimeout(loading);
      captcha = host.smartCaptcha;
      if (!captcha) { fail(); return; }
      try {
        document.body.appendChild(container);
        widget = captcha.render(container, { sitekey: siteKey, invisible: true, hl: 'ru', callback: finish });
        subscriptions.push(captcha.subscribe(widget, 'challenge-hidden', () => { hidden = setTimeout(fail, 0); }));
        for (const event of ['network-error', 'javascript-error', 'token-expired'] as const) {
          subscriptions.push(captcha.subscribe(widget, event, fail));
        }
        captcha.execute(widget);
      } catch { fail(); }
    };
    if (host.smartCaptcha) render();
    else {
      try {
        loading = setTimeout(fail, 15_000);
        Object.assign(window, { [callbackName]: render });
        script = document.createElement('script');
        script.src = `https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload&onload=${callbackName}`;
        script.async = true;
        script.onerror = fail;
        document.head.appendChild(script);
      } catch { fail(); }
    }
  });
}
