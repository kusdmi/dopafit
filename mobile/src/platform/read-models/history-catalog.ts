import type { ReadLocalProgramIds } from '../../data/workout-history';
import { readDbName, revokedSelectionPrefix } from './database';
import { openIndexedReadDatabase } from './indexed-db';
import { readSelectedCatalogIds } from './program-store';

export const readLocalProgramIds: ReadLocalProgramIds = async (access) => {
  if (!access.isCurrent()) return new Set();
  const db = await openIndexedReadDatabase(readDbName, true);
  if (!db) return new Set();
  try {
    return await readSelectedCatalogIds(db, access, (generation) => localStorage.getItem(revokedSelectionPrefix + generation) === '1');
  } finally { await db.close(); }
};
