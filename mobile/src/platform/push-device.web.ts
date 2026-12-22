import type { PushPermission } from '../data/account-settings';
import type { DeviceRegistration } from './push-device';

const base64Url = (key: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(key)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function readPushPermission(): Promise<PushPermission> {
  if (typeof window === 'undefined') return 'unsupported';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && !(navigator as Navigator & { standalone?: boolean }).standalone && !window.matchMedia('(display-mode: standalone)').matches) {
    return 'install_required';
  }
  if (!window.isSecureContext || !('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (!/^[A-Za-z0-9_-]{87}$/.test(process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY ?? '')) return 'unconfigured';
  return Notification.permission === 'granted' ? 'granted' : 'prompt';
}

export async function registerPushDevice(): Promise<DeviceRegistration | undefined> {
  const key = process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY;
  if (typeof window === 'undefined' || !window.isSecureContext || !('PushManager' in window) || !('Notification' in window)
      || !('serviceWorker' in navigator) || !key || !/^[A-Za-z0-9_-]{87}$/.test(key)) return;
  const serverKey = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='), (char) => char.charCodeAt(0));
  if (serverKey[0] !== 4) return;
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') return;
  const worker = await navigator.serviceWorker.getRegistration();
  if (!worker?.active) return;
  const script = new URL(worker.active.scriptURL);
  if (script.origin !== location.origin || (script.pathname !== '/sw.js' && !(__DEV__ && script.pathname === '/auth-preview-worker.js'))) return;
  const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  const p256dh = subscription.getKey('p256dh'), auth = subscription.getKey('auth');
  if (!subscription.endpoint.startsWith('https://') || subscription.endpoint.length > 1024 || !p256dh || !auth) return;
  return { platform: 'web', token: subscription.endpoint, keys: { p256dh: base64Url(p256dh), auth: base64Url(auth) } };
}
