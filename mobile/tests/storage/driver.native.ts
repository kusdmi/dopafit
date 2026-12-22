import { deleteDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { STORAGE_SCHEMA_VERSION } from '../../src/data/local-storage';
import { openExistingLocalStorage, openSqliteStorage } from '../../src/platform/local-storage/sqlite';
import { assert, type StorageTestDriver } from './contract';

const future = STORAGE_SCHEMA_VERSION + 1;

async function withDatabase(name: string, run: (db: SQLiteDatabase) => Promise<void>) {
  const db = await openDatabaseAsync(`${name}.sqlite`, { useNewConnection: true });
  try { await run(db); } finally { await db.closeAsync(); }
}

export const driver: StorageTestDriver = {
  open: openSqliteStorage,
  openExisting: openExistingLocalStorage,
  removeOperation: (name, owner, id) => withDatabase(name, async (db) => {
    await db.runAsync('DELETE FROM outbox WHERE apiEnvironment = ? AND userId = ? AND operationId = ?',
      [owner.apiEnvironment, owner.userId, id]);
  }),
  raceAck: (name, owner, id, ack, read) => withDatabase(name, async (db) => {
    await db.execAsync('PRAGMA journal_mode = WAL; BEGIN IMMEDIATE');
    try {
      await db.runAsync('UPDATE outbox SET deliveryJson = ? WHERE apiEnvironment = ? AND userId = ? AND operationId = ?',
        [JSON.stringify(ack), owner.apiEnvironment, owner.userId, id]);
      await read(); // independent connection must see the committed pre-ACK snapshot
      await db.execAsync('COMMIT');
    } finally { if (await db.isInTransactionAsync()) await db.execAsync('ROLLBACK'); }
  }),
  seedV1: (name, owner) => withDatabase(name, async (db) => {
    await db.execAsync(`
      CREATE TABLE records (apiEnvironment TEXT NOT NULL, userId TEXT NOT NULL, entityId TEXT NOT NULL,
        labelJson TEXT NOT NULL, updatedAt INTEGER NOT NULL, PRIMARY KEY (apiEnvironment, userId, entityId));
      CREATE TABLE outbox (sequence INTEGER PRIMARY KEY AUTOINCREMENT, apiEnvironment TEXT NOT NULL,
        userId TEXT NOT NULL, operationId TEXT NOT NULL, entityId TEXT NOT NULL, payloadJson TEXT NOT NULL,
        dependenciesJson TEXT NOT NULL, state TEXT NOT NULL CHECK (state = 'pending'), createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL, schemaVersion INTEGER NOT NULL, UNIQUE (apiEnvironment, userId, operationId));
      CREATE INDEX outbox_pending_order ON outbox (apiEnvironment, userId, state, sequence);
      PRAGMA user_version = 1;
    `);
    await db.runAsync(`INSERT INTO records VALUES (?, ?, 'record', '"original"', 100)`, [owner.apiEnvironment, owner.userId]);
    for (const [seq, userId, id, label, deps] of [
      [3, owner.userId, 'parent', 'original', []], [8, owner.userId, 'child', 'original', ['parent']],
      [9, 'other', 'parent', 'other', []], [10, owner.userId, 'deleted', 'unused', []],
    ] as const) {
      await db.runAsync(`INSERT INTO outbox VALUES (?, ?, ?, ?, 'record', ?, ?, 'pending', 100, 100, 1)`,
        [seq, owner.apiEnvironment, userId, id, JSON.stringify({ label }), JSON.stringify(deps)]);
    }
    await db.runAsync('DELETE FROM outbox WHERE sequence = 10');
  }),
  asV3: (name) => withDatabase(name, (db) => db.execAsync('DROP TABLE pilot_drafts; PRAGMA user_version = 3;')),
  setFutureSchema: (name) => withDatabase(name, (db) => db.execAsync(`PRAGMA user_version = ${future}`)),
  assertFutureSchemaPreserved: (name, owner) => withDatabase(name, async (db) => {
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    assert(version?.user_version === future, 'SQLite schema version changed');
    const key = [owner.apiEnvironment, owner.userId];
    const row = await db.getFirstAsync<{ labelJson: string }>(
      "SELECT labelJson FROM records WHERE apiEnvironment = ? AND userId = ? AND entityId = 'record'", key,
    );
    const op = await db.getFirstAsync<{ payloadJson: string }>(
      "SELECT payloadJson FROM outbox WHERE apiEnvironment = ? AND userId = ? AND operationId = 'op'", key,
    );
    assert(row && JSON.parse(row.labelJson) === 'original'
      && op && JSON.parse(op.payloadJson).label === 'original', 'SQLite rows were not preserved');
  }),
  async withCommitFailure(name, write, phase = 'append') {
    // The trigger records a violation checked only at COMMIT.
    const trigger = phase === 'append' ? 'AFTER INSERT ON outbox'
      : "AFTER UPDATE OF deliveryJson ON outbox WHEN json_extract(NEW.deliveryJson, '$.state') = 'acked'";
    await withDatabase(name, (db) => db.execAsync(`
      CREATE TABLE contract_parent (id INTEGER PRIMARY KEY);
      CREATE TABLE contract_failure (
        parentId INTEGER REFERENCES contract_parent(id) DEFERRABLE INITIALLY DEFERRED
      );
      CREATE TRIGGER contract_fail_at_commit ${trigger} BEGIN
        INSERT INTO contract_failure VALUES (1);
      END;
    `));
    try {
      await write();
    } catch (error) {
      assert(String(error).includes('FOREIGN KEY constraint failed'), `Expected deferred FK error, got ${String(error)}`);
      return;
    } finally {
      await withDatabase(name, (db) => db.execAsync(`
        DROP TRIGGER contract_fail_at_commit;
        DROP TABLE contract_failure;
        DROP TABLE contract_parent;
      `));
    }
    throw new Error('Expected commit to fail on the deferred foreign key');
  },
  removeFixture: (name) => deleteDatabaseAsync(`${name}.sqlite`),
};
