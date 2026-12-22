import { openDatabaseAsync } from 'expo-sqlite';
import { readDbName, readDbVersion, type ReadDatabase } from './database';

export async function openSqliteReadDatabase(name = readDbName, existingOnly = false): Promise<ReadDatabase> {
  const db = await openDatabaseAsync(`${name}.sqlite`, { useNewConnection: true });
  let broken = false;
  async function atomic<T>(write: boolean, task: () => Promise<T>, beforeCommit?: () => void): Promise<T> {
    if (broken) throw new Error('Read database must be reopened');
    await db.execAsync(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = await task();
      beforeCommit?.();
      await db.execAsync('COMMIT');
      return result;
    } catch (error) {
      try { if (await db.isInTransactionAsync()) await db.execAsync('ROLLBACK'); }
      catch { broken = true; }
      throw error;
    }
  }

  try {
    const readVersion = async () => (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version;
    if (existingOnly) {
      await db.execAsync('PRAGMA busy_timeout = 5000; PRAGMA query_only = ON;');
      if (await readVersion() !== readDbVersion) throw new Error('Incompatible read database');
    } else await db.execAsync('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;');
    if (!existingOnly) await atomic(true, async () => {
      const current = await readVersion();
      if (current === readDbVersion) return;
      if (current !== 0 || await db.getFirstAsync("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1")) {
        throw new Error('Incompatible read database');
      }
      await db.execAsync(`CREATE TABLE entries (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
        PRAGMA user_version = ${readDbVersion};`);
    });
  } catch (error) { await db.closeAsync().catch(() => undefined); throw error; }

  let tail: Promise<unknown> = Promise.resolve();
  let closing: Promise<void> | undefined;
  return {
    run(keys, mode, plan, beforeCommit) {
      if (closing) return Promise.reject(new Error('Read database closed'));
      if (existingOnly && mode !== 'readonly') return Promise.reject(new Error('Read-only database handle'));
      const work = tail.then(() => atomic(mode === 'readwrite', async () => {
        const rows = [];
        for (const key of keys) {
          const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM entries WHERE key = ?', key);
          rows.push(row ? JSON.parse(row.value) as unknown : undefined);
        }
        const { result, changes } = plan(rows);
        if (mode === 'readonly' && changes?.length) throw new Error('Read-only transaction');
        for (const [key, value] of changes ?? []) {
          if (value === undefined) await db.runAsync('DELETE FROM entries WHERE key = ?', key);
          else await db.runAsync('INSERT INTO entries (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
            key, JSON.stringify(value));
        }
        return result;
      }, beforeCommit));
      tail = work.catch(() => undefined);
      return work;
    },
    close: () => closing ??= tail.then(() => db.closeAsync()),
  };
}
