import { readDbName, readDbVersion, type ReadDatabase } from './database';

const storeName = 'entries';

export function openIndexedReadDatabase(name?: string): Promise<ReadDatabase>;
export function openIndexedReadDatabase(name: string, existingOnly: true): Promise<ReadDatabase | undefined>;
export async function openIndexedReadDatabase(name = readDbName, existingOnly = false): Promise<ReadDatabase | undefined> {
  if (existingOnly && typeof indexedDB.databases === 'function'
      && !(await indexedDB.databases()).some((db) => db.name === name)) return;
  const db = await new Promise<IDBDatabase | undefined>((resolve, reject) => {
    const request = existingOnly ? indexedDB.open(name) : indexedDB.open(name, readDbVersion);
    let blocked = false;
    let absent = false;
    request.onblocked = () => { blocked = true; reject(new Error('Read database upgrade blocked')); };
    request.onupgradeneeded = (event) => {
      if (existingOnly) absent = event.oldVersion === 0;
      if (existingOnly || blocked || event.oldVersion !== 0) request.transaction?.abort();
      else request.result.createObjectStore(storeName);
    };
    request.onerror = () => {
      if (absent && request.error?.name === 'AbortError') resolve(undefined);
      else reject(request.error);
    };
    request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result); };
  });
  if (!db) return;
  if (db.version !== readDbVersion) { db.close(); throw new Error('Incompatible read database'); }
  db.onversionchange = () => db.close();
  return {
    run(keys, mode, plan, beforeCommit) {
      if (existingOnly && mode !== 'readonly') return Promise.reject(new Error('Read-only database handle'));
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
        const store = tx.objectStore(storeName);
        const rows: unknown[] = new Array(keys.length);
        let remaining = keys.length;
        let result: ReturnType<typeof plan>['result'];
        let failure: unknown;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure ?? tx.error ?? new Error('Read database transaction aborted'));
        const abort = (error: unknown) => {
          failure = error;
          try { tx.abort(); } catch { /* A failed request may already have aborted this transaction. */ }
        };
        const apply = () => {
          try {
            const prepared = plan(rows);
            result = prepared.result;
            for (const [key, value] of prepared.changes ?? []) {
              if (value === undefined) store.delete(key);
              else store.put(value, key);
            }
            if (beforeCommit && prepared.changes?.length) {
              // Check the local lease again after writes and before implicit commit.
              store.get(keys[0]!).onsuccess = () => {
                try { beforeCommit(); } catch (error) { abort(error); }
              };
            }
          } catch (error) { abort(error); }
        };
        for (const [i, key] of keys.entries()) {
          const request = store.get(key);
          request.onsuccess = () => {
            rows[i] = request.result;
            // Stay in the last request callback (WebKit can close across awaits).
            if (--remaining === 0) apply();
          };
        }
        if (!remaining) apply();
      });
    },
    async close() { db.close(); },
  };
}
