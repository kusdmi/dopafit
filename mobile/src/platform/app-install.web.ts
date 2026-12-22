import type { InstallPlatform, InstallResult, InstallState } from '../data/account-settings';

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
const initial: InstallState = { platform: 'unknown', installed: false, canPrompt: false };
let state = initial;
let pending: InstallEvent | undefined;
let installedHere = false;
let media: MediaQueryList | undefined;
const listeners = new Set<() => void>();
function update() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const platform: InstallPlatform = ios ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'browser';
  const installed = installedHere || !!media?.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const canPrompt = !!pending && !installed;
  if (state.platform === platform && state.installed === installed && state.canPrompt === canPrompt) return;
  state = { platform, installed, canPrompt };
  listeners.forEach((notify) => notify());
}
function beforeInstall(event: Event) {
  if (state.installed || !('prompt' in event)) return;
  event.preventDefault();
  pending = event as InstallEvent;
  update();
}
function didInstall() { pending = undefined; installedHere = true; update(); }
export function subscribeInstall(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    media = window.matchMedia('(display-mode: standalone)');
    media.addEventListener('change', update);
    window.addEventListener('beforeinstallprompt', beforeInstall);
    window.addEventListener('appinstalled', didInstall);
    update();
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    media?.removeEventListener('change', update);
    window.removeEventListener('beforeinstallprompt', beforeInstall);
    window.removeEventListener('appinstalled', didInstall);
  };
}
export const installSnapshot = () => state;
export const initialInstallSnapshot = () => initial;

export async function promptAppInstall(): Promise<InstallResult> {
  const event = pending;
  if (!event || state.installed) return 'unavailable';
  pending = undefined;
  update();
  try {
    await event.prompt();
    return (await event.userChoice).outcome;
  } catch { return 'unavailable'; }
}
