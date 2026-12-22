import {
  initialDelivery,
  STORAGE_SCHEMA_VERSION,
  UnsupportedStorageSchemaError,
  type DiagnosticRecord,
  type FinishedWorkoutSnapshotRow,
  type LocalStorage,
  type LocalWorkout,
  type LocalWrite,
  type OpenLocalStorage,
  type OutboxOperation,
  type OutboxUpdate,
  type StorageOwner,
} from '../../data/local-storage';
import { uuidPattern } from '../../domain/identity';
import type { OfflineDraft } from '../../domain/offline-workout';
import { activeClientPrefix, activeDrafts, activePilotKey, pilotKey, pilotScope, checkOperationVersion as toOperation, copyOwner, copyPilotWrite, decodePilot, planPilot,
  planUpdate, prepareWrites, requireCurrent, storageKey, storageName } from './values';

const ownerPath = ['owner.apiEnvironment', 'owner.userId'];
const stores = ['records', 'outbox', 'workouts', 'pilotDrafts'];
type PilotRow = { owner: StorageOwner; key: string; draft: OfflineDraft };
type StoredRecord = DiagnosticRecord & { owner: StorageOwner };
type StoredWorkout = { workout: LocalWorkout; owner: StorageOwner };

function openDatabase(name: string, existingOnly: boolean): Promise<IDBDatabase | undefined> {
  return new Promise((resolve, reject) => {
    const request = existingOnly ? indexedDB.open(name) : indexedDB.open(name, STORAGE_SCHEMA_VERSION);
    let absent = false;
    let blocked = false;
    let upgradeError: unknown;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Local database upgrade is blocked by another connection'));
    };
    request.onupgradeneeded = (event) => {
      if (existingOnly) { absent = true; request.transaction?.abort(); return; }
      try {
        if (blocked) throw new UnsupportedStorageSchemaError();
        const db = request.result;
        if (event.oldVersion === 0) {
          const records = db.createObjectStore('records', { keyPath: [...ownerPath, 'entityId'] });
          records.createIndex('byOwner', ownerPath);
          const outbox = db.createObjectStore('outbox', { keyPath: 'sequence', autoIncrement: true });
          outbox.createIndex('byOperation', [...ownerPath, 'operationId'], { unique: true });
          outbox.createIndex('byOwner', ownerPath);
        } else if (event.oldVersion === 1 && request.transaction) {
          const tx = request.transaction;
          const outbox = tx.objectStore('outbox');
          outbox.deleteIndex('byPendingOrder');
          outbox.createIndex('byOwner', ownerPath);
          const scan = outbox.openCursor();
          scan.onsuccess = () => {
            const cursor = scan.result;
            if (!cursor) return;
            try {
              const { state, ...command } = cursor.value;
              if (state !== 'pending') throw new Error('Invalid v1 outbox state');
              cursor.update({ ...command, delivery: initialDelivery, replay: 'never' });
              cursor.continue();
            } catch (error) {
              upgradeError = error;
              tx.abort();
            }
          };
        } else if (event.oldVersion !== 2 && event.oldVersion !== 3) {
          throw new UnsupportedStorageSchemaError();
        }
        if (event.oldVersion < 3) {
          const workouts = db.createObjectStore('workouts', { keyPath: [...ownerPath, 'workout.draft.id'] });
          workouts.createIndex('byOwner', ownerPath);
        }
        db.createObjectStore('pilotDrafts', { keyPath: [...ownerPath, 'key'] });
      } catch (error) {
        upgradeError = error;
        request.transaction?.abort();
      }
    };
    request.onerror = () => {
      if (absent && request.error?.name === 'AbortError') resolve(undefined);
      else reject(upgradeError ?? (request.error?.name === 'VersionError' ? new UnsupportedStorageSchemaError() : request.error));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else if (db.version !== STORAGE_SCHEMA_VERSION && !(existingOnly && db.version === 3)) { db.close(); reject(new UnsupportedStorageSchemaError()); }
      else resolve(db);
    };
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function readRequest<R>(request: IDBRequest<R>): Promise<R> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function toRecord({ entityId, label, updatedAt }: StoredRecord): DiagnosticRecord {
  return { entityId, label, updatedAt };
}

export const openIndexedDbStorage: OpenLocalStorage = async (name, scope) => {
  const storage = await connect(name, scope, false);
  if (!storage) throw new Error('Local database did not open');
  return storage;
};
export const openExistingLocalStorage = (name: string, owner: StorageOwner) => connect(name, owner, true);

async function connect(name: string, scope: StorageOwner, existingOnly: boolean): Promise<LocalStorage | undefined> {
  const owner = copyOwner(scope);
  const ownerKey = [owner.apiEnvironment, owner.userId];
  const safeName = storageName(name);
  if (existingOnly && typeof indexedDB.databases === 'function'
      && !(await indexedDB.databases()).some((db) => db.name === safeName)) return;
  const opened = await openDatabase(safeName, existingOnly);
  if (!opened) return;
  const db = opened;
  function assertWritable() { if (existingOnly) throw new Error('Read-only database handle'); }
  db.onversionchange = () => db.close();
  const active = new Set<Promise<void>>();

  function track(tx: IDBTransaction) {
    const done = committed(tx);
    active.add(done);
    const remove = () => { active.delete(done); };
    void done.then(remove, remove);
    return done;
  }

  async function read<R>(store: string, run: (store: IDBObjectStore) => IDBRequest<R>): Promise<R> {
    const tx = db.transaction(store, 'readonly');
    const request = run(tx.objectStore(store));
    const [value] = await Promise.all([readRequest(request), track(tx)]);
    return value;
  }

  function queueWrites(tx: IDBTransaction, batch: ReturnType<typeof prepareWrites>) {
    for (const write of batch) {
      if (write.kind === 'put-record') tx.objectStore('records').put({ ...write.record, owner });
      else if (write.kind === 'append-outbox') tx.objectStore('outbox').add(write.operation);
      else {
        const store = tx.objectStore('workouts');
        const row = { workout: write.workout, owner };
        if (write.kind === 'start-workout') {
          const pilot = tx.objectStore('pilotDrafts').get([...ownerKey, activePilotKey]);
          pilot.onsuccess = () => { if (pilot.result) tx.abort(); };
          store.add(row);
        } else {
          const current = store.get([...ownerKey, write.workout.draft.id]);
          current.onsuccess = () => {
            if (current.result?.workout.state !== 'active') tx.abort();
            else store.put(row);
          };
        }
      }
    }
  }

  async function updateOutbox<T>(plan: (queue: readonly OutboxOperation[]) => OutboxUpdate<T>): Promise<T> {
    assertWritable();
    const tx = db.transaction(stores, 'readwrite', { durability: 'strict' });
    const done = track(tx);
    const outbox = tx.objectStore('outbox');
    const request = outbox.index('byOwner').getAll(ownerKey);
    const planned = new Promise<T>((resolve, reject) => {
      request.onsuccess = () => {
        // Stay in the request callback: Safari can auto-close IDB transactions across awaits.
        try {
          const changes = planUpdate(request.result.map(toOperation), plan);
          for (const row of changes.delivery) outbox.put(row);
          queueWrites(tx, prepareWrites(owner, changes.writes ?? []));
          resolve(changes.result);
        } catch (error) {
          reject(error);
          tx.abort();
        }
      };
      request.onerror = () => reject(request.error);
    });
    const [result] = await Promise.all([planned, done]);
    return result;
  }

  return Object.freeze<LocalStorage>({
    owner,
    schemaVersion: db.version === 3 ? 3 : STORAGE_SCHEMA_VERSION,
    async close() {
      db.close();
      await Promise.allSettled(active);
    },
    async getRecord(entityId) {
      const row: StoredRecord | undefined = await read('records', (store) => (
        store.get([...ownerKey, storageKey(entityId)])
      ));
      return row && toRecord(row);
    },
    async listRecords() {
      const rows: StoredRecord[] = await read('records', (store) => store.index('byOwner').getAll(ownerKey));
      return rows.map(toRecord);
    },
    async getWorkout(id) {
      const row: StoredWorkout | undefined = await read('workouts', (store) => store.get([...ownerKey, storageKey(id)]));
      return row?.workout;
    },
    async listWorkouts() {
      const rows: StoredWorkout[] = await read('workouts', (store) => store.index('byOwner').getAll(ownerKey));
      return rows.map((row) => row.workout);
    },
    async readPilotDraft() {
      if (db.version < 4) return;
      const row: PilotRow | undefined = await read('pilotDrafts', (store) => store.get([...ownerKey, activePilotKey]));
      const draft = decodePilot(row?.draft, owner);
      return draft?.subject ? undefined : draft;
    },
    async listPilotDrafts() {
      if (db.version < 4) return [];
      const rows = await read<PilotRow[]>('pilotDrafts', (store) => store.getAll(
        IDBKeyRange.bound([...ownerKey, activePilotKey], [...ownerKey, activeClientPrefix + '\uffff'])));
      return activeDrafts(rows, owner);
    },
    async readFinishedPilotDraft(id) {
      if (db.version < 4 || !uuidPattern.test(id)) return;
      const row: PilotRow | undefined = await read('pilotDrafts', (store) => store.get([...ownerKey, id]));
      return decodePilot(row?.draft, owner);
    },
    async writePilot(input, current, now) {
      assertWritable();
      const command = copyPilotWrite(input);
      requireCurrent(current);
      const tx = db.transaction(['pilotDrafts', 'workouts', 'outbox'], 'readwrite', { durability: 'strict' });
      const done = track(tx);
      const pilot = tx.objectStore('pilotDrafts');
      const workouts = tx.objectStore('workouts');
      const outbox = tx.objectStore('outbox');
      const singleton = [...ownerKey, activePilotKey];
      const legacyPilot = pilot.get(singleton);
      const scoped = command.subject ? pilot.get([...ownerKey, pilotKey(command.subject)]) : undefined;
      const finished = command.kind === 'finish' ? pilot.get([...ownerKey, command.id]) : undefined;
      const legacy = command.kind === 'start' ? workouts.index('byOwner').getAll(ownerKey) : undefined;
      const queue = command.kind === 'start' ? outbox.index('byOwner').getAll(ownerKey) : undefined;
      const last = queue ?? finished ?? scoped ?? legacyPilot;
      const planned = new Promise<ReturnType<typeof planPilot>['result']>((resolve, reject) => {
        const apply = (work: () => void) => {
          try { requireCurrent(current); work(); }
          catch (error) { reject(error); tx.abort(); }
        };
        tx.addEventListener('abort', () => reject(tx.error ?? new Error('Pilot write aborted')), { once: true });
        last.onsuccess = () => apply(() => {
          const { key, active, move } = pilotScope(decodePilot(legacyPilot.result?.draft, owner),
            decodePilot(scoped?.result?.draft, owner), command.subject);
          const activeKey = [...ownerKey, key];
          const plan = planPilot(owner, command, active,
            decodePilot(finished?.result?.draft, owner), !command.subject && (legacy?.result.some((row: StoredWorkout) => row.workout.state === 'active') ?? false),
            queue?.result.map(toOperation) ?? [], now());
          if (plan.remove) pilot.delete(activeKey);
          if (plan.save) {
            if (move) pilot.add({ owner, key: pilotKey(move.subject), draft: move });
            pilot.put({ owner, key, draft: plan.save });
          }
          if (plan.finish) {
            pilot.add({ owner, key: command.id, draft: plan.finish.draft });
            for (const write of plan.finish.writes) {
              if (write.kind === 'finish-workout') workouts.add({ owner, workout: write.workout });
              if (write.kind === 'append-outbox') outbox.add(write.operation);
            }
          }
          // Recheck the scope at the last request before IDB's implicit commit.
          pilot.get(activeKey).onsuccess = () => apply(() => resolve(plan.result));
        });
      });
      const [result] = await Promise.all([planned, done]);
      return result;
    },
    async readFinishedWorkoutSnapshot() {
      const tx = db.transaction(['workouts', 'outbox'], 'readonly');
      const done = track(tx);
      const outbox = tx.objectStore('outbox').index('byOperation');
      const workouts = tx.objectStore('workouts').index('byOwner').getAll(ownerKey);
      const read = new Promise<FinishedWorkoutSnapshotRow[]>((resolve, reject) => {
        workouts.onerror = () => reject(workouts.error);
        workouts.onsuccess = () => {
          // Queue UUID lookups inside the request callback, while this same
          // snapshot is active (including on WebKit).
          try {
            const rows = (workouts.result as StoredWorkout[]).map((x) => x.workout)
              .filter((w) => w.state === 'finished');
            resolve(Promise.all(rows.map(({ draft }) =>
              readRequest<FinishedWorkoutSnapshotRow['operation']>(outbox.get([...ownerKey, draft.id]))
                .then((op) => ({ sessionId: draft.id, draft, operation: op && {
                  operationId: op.operationId, entityId: op.entityId, kind: op.kind, schemaVersion: op.schemaVersion,
                  payload: op.payload, delivery: op.delivery,
                } })))));
          } catch (error) { reject(error); }
        };
      });
      const [rows] = await Promise.all([read, done]);
      return rows;
    },
    async getOperation(operationId): Promise<OutboxOperation | undefined> {
      const row: OutboxOperation | undefined = await read('outbox', (store) => (
        store.index('byOperation').get([...ownerKey, storageKey(operationId)])
      ));
      return row && toOperation(row);
    },
    async listPending() {
      const rows: OutboxOperation[] = await read('outbox', (store) => store.index('byOwner').getAll(ownerKey));
      return rows.map(toOperation).filter((row) => row.delivery.state === 'pending');
    },
    updateOutbox,
    async transact(writes: readonly LocalWrite[]) {
      assertWritable();
      const batch = prepareWrites(owner, writes);
      const tx = db.transaction(stores, 'readwrite', { durability: 'strict' });
      const done = track(tx);
      try {
        queueWrites(tx, batch);
      } catch (error) {
        tx.abort();
        await done.catch(() => undefined);
        throw error;
      }
      await done;
    },
  });
}
