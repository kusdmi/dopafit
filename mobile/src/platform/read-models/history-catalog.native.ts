import { File } from 'expo-file-system';
import { defaultDatabaseDirectory } from 'expo-sqlite';
import type { ReadLocalProgramIds } from '../../data/workout-history';
import { readDbName } from './database';
import { readSelectedCatalogIds } from './program-store';
import { openSqliteReadDatabase } from './sqlite';

export const readLocalProgramIds: ReadLocalProgramIds = async (access) => {
  // Opening a missing SQLite path creates a database. History must not do so.
  if (!access.isCurrent() || !new File(defaultDatabaseDirectory, `${readDbName}.sqlite`).exists) return new Set();
  const db = await openSqliteReadDatabase(readDbName, true);
  try { return await readSelectedCatalogIds(db, access); }
  finally { await db.close(); }
};
