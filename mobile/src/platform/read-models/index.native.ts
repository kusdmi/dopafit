import { secureRefreshVault } from '../session-storage.native';
import { createProgramStorage } from './program-store';
import { openSqliteReadDatabase } from './sqlite';
import type { ReadEvent } from './database';

// Native diagnostic routes run in one JS runtime. SQLite still serializes
// independent workout connections; this gate only orders the two DBs' actions.
let tail = Promise.resolve();
function coordinate<T>(work: () => Promise<T>) {
  const next = tail.then(work);
  tail = next.then(() => undefined, () => undefined);
  return next;
}
const network = new Map<string, Promise<void>>();
function coordinateNetwork<T>(id: string, work: () => Promise<T>) {
  const result = (network.get(id) ?? Promise.resolve()).then(work);
  const settled = result.then(() => undefined, () => undefined);
  network.set(id, settled);
  void settled.then(() => { if (network.get(id) === settled) network.delete(id); });
  return result;
}
const listeners = new Set<(event: ReadEvent) => void>();

export async function openProgramStorage() {
  let receive: ((event: ReadEvent) => void) | undefined;
  return createProgramStorage(await openSqliteReadDatabase(), {
    send(event) { for (const listener of listeners) if (listener !== receive) listener(event); },
    subscribe(listener) {
      receive = listener;
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    close() {},
  }, secureRefreshVault('dopafit.program-read.refresh.v1'), undefined, coordinate, coordinateNetwork);
}
