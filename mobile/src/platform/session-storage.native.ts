import * as SecureStore from 'expo-secure-store';
import SQLiteStorage from 'expo-sqlite/kv-store';
import type { SessionStorage } from '../data/session-storage';

const selectionKey = 'dopafit.session-selection.v1';
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  requireAuthentication: false,
};

export function secureRefreshVault(key: string): NonNullable<SessionStorage['vault']> {
  return {
    async read() {
      const value = await SecureStore.getItemAsync(key, options);
      return value ? JSON.parse(value) : undefined;
    },
    async write(record) {
      if (record) await SecureStore.setItemAsync(key, JSON.stringify(record), options);
      else await SecureStore.deleteItemAsync(key, options);
    },
  };
}

export const sessionStorage: SessionStorage = {
  // This sandbox marker must exist and match before using a Keychain item that
  // may survive reinstall. Only the API origin and the server userId go in SQLite.
  async readSelection() {
    const value = await SQLiteStorage.getItem(selectionKey);
    return value ? JSON.parse(value) : undefined;
  },
  async writeSelection(owner) {
    if (owner) await SQLiteStorage.setItem(selectionKey, JSON.stringify(owner));
    else await SQLiteStorage.removeItem(selectionKey);
  },
  vault: secureRefreshVault('dopafit.refresh.v1'),
};
