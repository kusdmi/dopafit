import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import type { PushPermission } from '../data/account-settings';
import type { DeviceRegistration } from './push-device';

export async function readPushPermission(): Promise<PushPermission> {
  if (isRunningInExpoGo()) return 'unconfigured';
  const push = await import('expo-notifications');
  const permission = await push.getPermissionsAsync();
  if (permission.granted || permission.ios?.status === push.IosAuthorizationStatus.PROVISIONAL) return 'granted';
  return permission.canAskAgain ? 'prompt' : 'denied';
}

export async function registerPushDevice(): Promise<DeviceRegistration | undefined> {
  // Expo Go is not this app's signed APNs/FCM application.
  if (isRunningInExpoGo()) return;
  const push = await import('expo-notifications');
  if (Constants.platform?.android) await push.setNotificationChannelAsync('default', { name: 'DopaFit', importance: push.AndroidImportance.DEFAULT });
  const permission = await push.getPermissionsAsync();
  if (!permission.granted && permission.ios?.status !== push.IosAuthorizationStatus.PROVISIONAL
    && (!permission.canAskAgain || (await push.requestPermissionsAsync()).granted !== true)) return;
  const token = await push.getDevicePushTokenAsync();
  if ((token.type !== 'ios' && token.type !== 'android') || typeof token.data !== 'string'
      || !token.data.trim() || token.data.length > 1024) return;
  return { platform: token.type, token: token.data };
}
