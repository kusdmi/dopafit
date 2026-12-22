import { readDbName, revokedSelectionPrefix, type ReadEvent, type ReadEvents, type SelectionFence } from './database';
import { openIndexedReadDatabase } from './indexed-db';
import { createProgramStorage } from './program-store';

export async function openProgramStorage() {
  // Contains only a revoked generation, never the owner or credentials. Unlike
  // an IDB request this can finish before a click is followed by a hard reload.
  const storage = window.localStorage;
  const prefix = revokedSelectionPrefix;
  const fence: SelectionFence = {
    isRevoked: (generation) => storage.getItem(prefix + generation) === '1',
    revoke: (generation) => storage.setItem(prefix + generation, '1'),
    release: (generation) => storage.removeItem(prefix + generation),
    subscribe(notify) {
      const onStorage = (event: StorageEvent) => {
        if (event.storageArea !== storage || event.newValue !== '1' || !event.key?.startsWith(prefix)) return;
        const generation = Number(event.key.slice(prefix.length));
        if (Number.isSafeInteger(generation) && generation > 0) notify(generation);
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    },
  };
  const channel = new BroadcastChannel(`${readDbName}:v1`);
  const events: ReadEvents = {
    send(event) { channel.postMessage(event); },
    subscribe(listener) {
      const onMessage = ({ data }: MessageEvent<ReadEvent>) => {
        if (data && typeof data === 'object' && (('selection' in data && Number.isSafeInteger(data.selection)) || ('changed' in data && data.changed))) {
          listener(data);
        }
      };
      channel.addEventListener('message', onMessage);
      return () => channel.removeEventListener('message', onMessage);
    },
    close() { channel.close(); },
  };
  // Shared by all same-origin pilot and existing program handles. Never hold
  // this lock over a network call. Without Web Locks the read pilot still works,
  // but an offline workout cannot take an unfenced snapshot.
  const locks = navigator.locks;
  try { return createProgramStorage(await openIndexedReadDatabase(), events, undefined, fence,
    locks ? (work) => locks.request(`${readDbName}:pilot-writer`, { mode: 'exclusive' }, work) : undefined,
    // Separate from selection/workout writes: serialize just editor and downloader for this program.
    locks ? (id, work) => locks.request(`${readDbName}:program-network:${id}`, { mode: 'exclusive' }, work) : undefined); }
  catch (error) { events.close(); throw error; }
}
