import { File } from 'expo-file-system';
import { defaultDatabaseDirectory, openDatabaseAsync } from 'expo-sqlite';
import {
  initialDelivery,
  STORAGE_SCHEMA_VERSION,
  UnsupportedStorageSchemaError,
  type DiagnosticRecord,
  type FinishedWorkoutSnapshotRow,
  type LocalStorage,
  type LocalWorkout,
  type OpenLocalStorage,
  type OutboxOperation,
  type OutboxUpdate,
  type StorageOwner,
} from '../../data/local-storage';
import { uuidPattern } from '../../domain/identity';
import type { OfflineDraft } from '../../domain/offline-workout';
import { activeClientPrefix, activeDrafts, activePilotKey, pilotKey, pilotScope, checkOperationVersion, copyOwner, copyPilotWrite, decodePilot, planPilot, planUpdate,
  prepareWrites, requireCurrent, storageKey, storageName } from './values';

const recordsSchema = `
  CREATE TABLE records (
    apiEnvironment TEXT NOT NULL,
    userId TEXT NOT NULL,
    entityId TEXT NOT NULL,
    labelJson TEXT NOT NULL,
    updatedAt INTEGER NOT NULL,
    PRIMARY KEY (apiEnvironment, userId, entityId)
  );
`;

const outboxSchema = `
  CREATE TABLE outbox (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    apiEnvironment TEXT NOT NULL,
    userId TEXT NOT NULL,
    operationId TEXT NOT NULL,
    entityId TEXT NOT NULL,
    payloadJson TEXT NOT NULL,
    dependenciesJson TEXT NOT NULL,
    requestJson TEXT NOT NULL,
    deliveryJson TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL,
    schemaVersion INTEGER NOT NULL,
    UNIQUE (apiEnvironment, userId, operationId)
  );
  CREATE INDEX outbox_owner_order ON outbox (apiEnvironment, userId, sequence);
`;

const workoutsSchema = `
  CREATE TABLE workouts (
    apiEnvironment TEXT NOT NULL,
    userId TEXT NOT NULL,
    id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('active', 'finished')),
    draftJson TEXT NOT NULL,
    PRIMARY KEY (apiEnvironment, userId, id)
  );
`;

const pilotSchema = `
  CREATE TABLE pilot_drafts (
    apiEnvironment TEXT NOT NULL,
    userId TEXT NOT NULL,
    draftKey TEXT NOT NULL,
    draftJson TEXT NOT NULL,
    PRIMARY KEY (apiEnvironment, userId, draftKey)
  );
`;

type WorkoutRow = { state: LocalWorkout['state']; draftJson: string };
const toWorkout = ({ state, draftJson }: WorkoutRow): LocalWorkout => ({ state, draft: JSON.parse(draftJson) });

const operationColumns = `sequence, operationId, entityId, payloadJson, dependenciesJson,
  requestJson, deliveryJson, createdAt, updatedAt, schemaVersion`;

// v1's CHECK constraint allowed only pending. Replace that table inside the
// migration transaction; retain both row IDs and the AUTOINCREMENT watermark.
const migrateV1 = `
  ALTER TABLE outbox RENAME TO outbox_v1;
  ${outboxSchema}
  INSERT INTO outbox (apiEnvironment, userId, ${operationColumns})
    SELECT apiEnvironment, userId, sequence, operationId, entityId, payloadJson, dependenciesJson,
      '{"replay":"never"}', '${JSON.stringify(initialDelivery)}', createdAt, updatedAt, schemaVersion
    FROM outbox_v1;
  UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'outbox_v1'), 0))
    WHERE name = 'outbox';
  INSERT INTO sqlite_sequence (name, seq) SELECT 'outbox', seq FROM sqlite_sequence
    WHERE name = 'outbox_v1' AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'outbox');
  DROP TABLE outbox_v1;
`;

const ownerFilter = 'apiEnvironment = ? AND userId = ?';
type RecordRow = Omit<DiagnosticRecord, 'label'> & { labelJson: string };
type OperationRow = Pick<OutboxOperation, 'sequence' | 'operationId' | 'entityId' | 'createdAt' | 'updatedAt'> & {
  payloadJson: string;
  dependenciesJson: string;
  requestJson: string;
  deliveryJson: string;
  schemaVersion: number;
};

type FinishedRow = { id: string; draftJson: string } & (
  | Pick<OperationRow, 'operationId' | 'entityId' | 'payloadJson' | 'requestJson' | 'deliveryJson' | 'schemaVersion'>
  | { operationId: null }
);

function parseJson(value: string): unknown {
  try { return JSON.parse(value); }
  catch { return undefined; }
}

function toFinishedRow(row: FinishedRow): FinishedWorkoutSnapshotRow {
  const { id: sessionId, draftJson, operationId } = row;
  const draft = parseJson(draftJson);
  if (operationId === null) return { sessionId, draft };
  const { entityId, requestJson, schemaVersion, payloadJson, deliveryJson } = row;
  const request = parseJson(requestJson) as { kind?: unknown } | undefined;
  return { sessionId, draft, operation: request ? {
    operationId, entityId, kind: request.kind, schemaVersion,
    payload: parseJson(payloadJson), delivery: parseJson(deliveryJson),
  } : null };
}

function toRecord({ entityId, labelJson, updatedAt }: RecordRow): DiagnosticRecord {
  return { entityId, label: JSON.parse(labelJson), updatedAt };
}

export const openSqliteStorage: OpenLocalStorage = async (name, owner) => connect(storageName(name), owner, false);
export async function openExistingLocalStorage(name: string, owner: StorageOwner): Promise<LocalStorage | undefined> {
  const safeName = storageName(name);
  if (!new File(defaultDatabaseDirectory, `${safeName}.sqlite`).exists) return;
  return connect(safeName, owner, true);
}

async function connect(name: string, scope: StorageOwner, existingOnly: boolean): Promise<LocalStorage> {
  const owner = copyOwner(scope);
  const ownerKey = [owner.apiEnvironment, owner.userId];
  // Fresh private connection, not Expo's shared connection cache.
  const db = await openDatabaseAsync(`${name}.sqlite`, { useNewConnection: true });
  let broken = false;
  let hasPilot = true;

  async function atomic<T>(work: () => Promise<T>, current?: () => boolean) {
    if (existingOnly) throw new Error('Read-only database handle');
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await work();
      if (current) requireCurrent(current);
      await db.execAsync('COMMIT');
      return result;
    } catch (error) {
      try {
        // SQLite may have already rolled back automatically (e.g. SQLITE_FULL).
        if (await db.isInTransactionAsync()) await db.execAsync('ROLLBACK');
      } catch (rollbackError) {
        broken = true;
        throw new AggregateError([error, rollbackError], 'SQLite transaction and rollback failed');
      }
      throw error;
    }
  }

  try {
    const readVersion = async () => (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version;
    if (existingOnly) {
      await db.execAsync('PRAGMA busy_timeout = 5000; PRAGMA query_only = ON;');
      const version = await readVersion();
      if (version !== STORAGE_SCHEMA_VERSION && version !== 3) throw new UnsupportedStorageSchemaError();
      hasPilot = version === STORAGE_SCHEMA_VERSION;
    } else {
      await db.execAsync('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
    }
    if (!existingOnly) await atomic(async () => {
      const version = await readVersion();
      if (version === STORAGE_SCHEMA_VERSION) return;
      if (version === 0) {
        // Version zero is only for an empty database, not an existing unversioned schema.
        if (await db.getFirstAsync("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1")) {
          throw new UnsupportedStorageSchemaError();
        }
        await db.execAsync(recordsSchema + outboxSchema);
      } else if (version === 1) {
        await db.execAsync(migrateV1);
      } else if (version !== 2 && version !== 3) {
        throw new UnsupportedStorageSchemaError();
      }
      await db.execAsync(`${version < 3 ? workoutsSchema : ''}${pilotSchema} PRAGMA user_version = ${STORAGE_SCHEMA_VERSION};`);
    });
  } catch (error) {
    await db.closeAsync().catch(() => undefined);
    throw error;
  }

  // Serialize all access to this connection, including reads and close, so no
  // unrelated call can run inside a write transaction or observe its draft rows.
  let tail = Promise.resolve();
  let closing: Promise<void> | undefined;
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work);
    tail = result.then(() => undefined, () => undefined);
    return result;
  }
  function run<T>(work: () => Promise<T>): Promise<T> {
    if (closing) return Promise.reject(new Error('Local database is closed'));
    return enqueue(async () => {
      if (broken) throw new Error('Local database must be reopened after rollback failure');
      return work();
    });
  }

  function toOperation(row: OperationRow): OutboxOperation {
    const { payloadJson, dependenciesJson, requestJson, deliveryJson, schemaVersion, ...fields } = row;
    const { kind, base, replay } = JSON.parse(requestJson);
    return checkOperationVersion({ ...fields, owner, schemaVersion, kind, base, replay,
      delivery: JSON.parse(deliveryJson), payload: JSON.parse(payloadJson), dependencies: JSON.parse(dependenciesJson) });
  }

  async function listQueue() {
    return (await db.getAllAsync<OperationRow>(
      `SELECT ${operationColumns} FROM outbox WHERE ${ownerFilter} ORDER BY sequence`, ownerKey,
    )).map(toOperation);
  }

  async function readPilot(key: string) {
    const row = await db.getFirstAsync<{ draftJson: string }>(
      `SELECT draftJson FROM pilot_drafts WHERE ${ownerFilter} AND draftKey = ?`, [...ownerKey, key]);
    return decodePilot(row ? JSON.parse(row.draftJson) as OfflineDraft : undefined, owner);
  }

  async function putWorkout(workout: LocalWorkout) {
    await db.runAsync('INSERT INTO workouts (apiEnvironment, userId, id, state, draftJson) VALUES (?, ?, ?, ?, ?)',
      [...ownerKey, workout.draft.id, workout.state, JSON.stringify(workout.draft)]);
  }

  async function queueWrites(batch: ReturnType<typeof prepareWrites>, pilotFinish = false) {
    for (const write of batch) {
      if (write.kind === 'put-record') {
        const { entityId, label, updatedAt } = write.record;
        await db.runAsync(
          `INSERT INTO records (apiEnvironment, userId, entityId, labelJson, updatedAt) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (apiEnvironment, userId, entityId) DO UPDATE SET
             labelJson = excluded.labelJson, updatedAt = excluded.updatedAt`,
          [...ownerKey, entityId, JSON.stringify(label), updatedAt],
        );
      } else if (write.kind === 'start-workout') {
        if (await readPilot(activePilotKey)) throw new Error('Offline pilot workout is active');
        await putWorkout(write.workout);
      } else if (write.kind === 'finish-workout') {
        if (pilotFinish) { await putWorkout(write.workout); continue; }
        const result = await db.runAsync(
          `UPDATE workouts SET state = 'finished', draftJson = ? WHERE ${ownerFilter} AND id = ? AND state = 'active'`,
          [JSON.stringify(write.workout.draft), ...ownerKey, write.workout.draft.id],
        );
        if (result.changes !== 1) throw new Error('Workout is not active');
      } else {
        const op = write.operation;
        const request = op.kind ? { kind: op.kind, replay: op.replay } : { base: op.base, replay: op.replay };
        await db.runAsync(
          `INSERT INTO outbox (apiEnvironment, userId, operationId, entityId, payloadJson, dependenciesJson,
             requestJson, deliveryJson, createdAt, updatedAt, schemaVersion) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [...ownerKey, op.operationId, op.entityId, JSON.stringify(op.payload), JSON.stringify(op.dependencies),
            JSON.stringify(request), JSON.stringify(op.delivery),
            op.createdAt, op.updatedAt, op.schemaVersion],
        );
      }
    }
  }

  async function updateOutbox<T>(plan: (queue: readonly OutboxOperation[]) => OutboxUpdate<T>): Promise<T> {
    return run(() => atomic(async () => {
      const changes = planUpdate(await listQueue(), plan);
      for (const row of changes.delivery) {
        await db.runAsync(`UPDATE outbox SET updatedAt = ?, deliveryJson = ? WHERE ${ownerFilter} AND operationId = ?`,
          [row.updatedAt, JSON.stringify(row.delivery), ...ownerKey, row.operationId]);
      }
      await queueWrites(prepareWrites(owner, changes.writes ?? []));
      return changes.result;
    }));
  }

  return Object.freeze<LocalStorage>({
    owner,
    schemaVersion: hasPilot ? STORAGE_SCHEMA_VERSION : 3,
    close: () => closing ??= enqueue(() => db.closeAsync()),
    async getRecord(entityId) {
      return run(async () => {
        const row = await db.getFirstAsync<RecordRow>(
          `SELECT entityId, labelJson, updatedAt FROM records WHERE ${ownerFilter} AND entityId = ?`,
          [...ownerKey, storageKey(entityId)],
        );
        return row ? toRecord(row) : undefined;
      });
    },
    async listRecords() {
      return run(async () => (await db.getAllAsync<RecordRow>(
        `SELECT entityId, labelJson, updatedAt FROM records WHERE ${ownerFilter}`, ownerKey,
      )).map(toRecord));
    },
    async getWorkout(id) {
      return run(async () => {
        const row = await db.getFirstAsync<WorkoutRow>(
          `SELECT state, draftJson FROM workouts WHERE ${ownerFilter} AND id = ?`, [...ownerKey, storageKey(id)],
        );
        return row ? toWorkout(row) : undefined;
      });
    },
    async listWorkouts() {
      return run(async () => (await db.getAllAsync<WorkoutRow>(
        `SELECT state, draftJson FROM workouts WHERE ${ownerFilter}`, ownerKey,
      )).map(toWorkout));
    },
    readPilotDraft: () => run(async () => {
      const draft = hasPilot ? await readPilot(activePilotKey) : undefined;
      return draft?.subject ? undefined : draft;
    }),
    listPilotDrafts: () => run(async () => hasPilot ? activeDrafts((await db.getAllAsync<{ draftKey: string; draftJson: string }>(
      `SELECT draftKey, draftJson FROM pilot_drafts WHERE ${ownerFilter} AND draftKey BETWEEN ? AND ? ORDER BY draftKey`,
      [...ownerKey, activePilotKey, activeClientPrefix + '\uffff'],
    )).map((row) => ({ key: row.draftKey, draft: JSON.parse(row.draftJson) })), owner) : []),
    readFinishedPilotDraft: (id) => run(() => hasPilot && uuidPattern.test(id) ? readPilot(id) : Promise.resolve(undefined)),
    async writePilot(input, current, now) {
      const command = copyPilotWrite(input);
      requireCurrent(current);
      return run(() => atomic(async () => {
        const { key, active, move } = pilotScope(await readPilot(activePilotKey),
          command.subject ? await readPilot(pilotKey(command.subject)) : undefined, command.subject);
        const finished = command.kind === 'finish' ? await readPilot(command.id) : undefined;
        const starting = command.kind === 'start' && !active;
        const legacy = starting && !command.subject && !!(await db.getFirstAsync(
          `SELECT 1 FROM workouts WHERE ${ownerFilter} AND state = 'active' LIMIT 1`, ownerKey));
        const queue = starting ? await listQueue() : [];
        requireCurrent(current);
        const plan = planPilot(owner, command, active, finished, legacy, queue, now());
        if (plan.remove) await db.runAsync(`DELETE FROM pilot_drafts WHERE ${ownerFilter} AND draftKey = ?`, [...ownerKey, key]);
        if (plan.save && move) await db.runAsync('INSERT INTO pilot_drafts (apiEnvironment, userId, draftKey, draftJson) VALUES (?, ?, ?, ?)',
          [...ownerKey, pilotKey(move.subject), JSON.stringify(move)]);
        if (plan.save) await db.runAsync(`INSERT INTO pilot_drafts (apiEnvironment, userId, draftKey, draftJson)
          VALUES (?, ?, ?, ?) ON CONFLICT (apiEnvironment, userId, draftKey) DO UPDATE SET draftJson = excluded.draftJson`,
        [...ownerKey, key, JSON.stringify(plan.save)]);
        if (plan.finish) {
          await db.runAsync('INSERT INTO pilot_drafts (apiEnvironment, userId, draftKey, draftJson) VALUES (?, ?, ?, ?)',
            [...ownerKey, command.id, JSON.stringify(plan.finish.draft)]);
          await queueWrites(plan.finish.writes, true);
        }
        return plan.result;
      }, current));
    },
    async readFinishedWorkoutSnapshot() {
      // A single SELECT uses one implicit SQLite read transaction. The join
      // and embedded receipt are read in the same statement-level snapshot.
      // The workout PK and outbox owner/operation UNIQUE key make it one-to-one.
      return run(async () => (await db.getAllAsync<FinishedRow>(`
        SELECT w.id, w.draftJson, o.operationId, o.entityId, o.schemaVersion,
               o.requestJson, o.payloadJson, o.deliveryJson
        FROM workouts AS w LEFT JOIN outbox AS o
          ON o.apiEnvironment = w.apiEnvironment AND o.userId = w.userId AND o.operationId = w.id
        WHERE w.apiEnvironment = ? AND w.userId = ? AND w.state = 'finished'`, ownerKey)).map(toFinishedRow));
    },
    async getOperation(operationId) {
      return run(async () => {
        const row = await db.getFirstAsync<OperationRow>(
          `SELECT ${operationColumns} FROM outbox WHERE ${ownerFilter} AND operationId = ?`,
          [...ownerKey, storageKey(operationId)],
        );
        return row ? toOperation(row) : undefined;
      });
    },
    async listPending() {
      return run(async () => (await listQueue()).filter((op) => op.delivery.state === 'pending'));
    },
    updateOutbox,
    async transact(writes) {
      const batch = prepareWrites(owner, writes);
      await run(() => atomic(() => queueWrites(batch)));
    },
  });
}
