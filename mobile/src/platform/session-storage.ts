import { sameStorageOwner, type StorageOwner } from '../data/local-storage';
import type { SessionStorage } from '../data/session-storage';

const key = 'dopafit.session-selection.v1';

function read(): StorageOwner | undefined {
  const raw = localStorage.getItem(key);
  return raw ? JSON.parse(raw) : undefined;
}

// Deliberately NO vault on Web (including installed PWA).
export const sessionStorage: SessionStorage = {
  async readSelection() { return read(); },
  async writeSelection(owner) {
    if (owner) localStorage.setItem(key, JSON.stringify(owner));
    else localStorage.removeItem(key);
  },
  matches(owner) {
    try {
      const selected = read();
      return !!selected && sameStorageOwner(owner, selected);
    } catch { return false; }
  },
  subscribe(retire) {
    const changed = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === key || event.key === null)) retire();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  },
};
