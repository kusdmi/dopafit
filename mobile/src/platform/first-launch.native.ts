import SQLiteStorage from 'expo-sqlite/kv-store';

const key = 'dopafit.first-launch.v1';

export const firstLaunch = {
  async seen() { return (await SQLiteStorage.getItem(key)) === '1'; },
  async finish() { await SQLiteStorage.setItem(key, '1'); },
};
