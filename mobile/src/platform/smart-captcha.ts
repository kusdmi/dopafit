import { requestNativeCaptcha } from './captcha-bridge';

export async function smartCaptcha(siteKey: string, signal: AbortSignal): Promise<string | undefined> {
  // Enable only for a signed build/environment whose CAPTCHA allows the vendor's WebView host.
  if (process.env.EXPO_PUBLIC_NATIVE_SMARTCAPTCHA !== '1') return;
  return requestNativeCaptcha(siteKey, signal);
}
