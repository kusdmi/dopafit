import type { PushPermission } from '../data/account-settings';

export type DeviceRegistration = { token: string; platform: 'web' | 'ios' | 'android'; keys?: { p256dh: string; auth: string } };
export async function readPushPermission(): Promise<PushPermission> { return 'unsupported'; }
export async function registerPushDevice(): Promise<DeviceRegistration | undefined> { return undefined; }
