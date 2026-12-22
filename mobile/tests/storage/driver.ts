import { STORAGE_SCHEMA_VERSION } from '../../src/data/local-storage';
import { openExistingLocalStorage, openIndexedDbStorage } from '../../src/platform/local-storage/indexed-db';
import { assert, type StorageTestDriver } from './contract';

const future = STORAGE_SCHEMA_VERSION + 1;

function openRaw(name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export const driver: StorageTestDriver = {
  open: openIndexedDbStorage,
  openExisting: openExistingLocalStorage,
  async removeOperation(name, owner, id) {
    const db = await openRaw(name, STORAGE_SCHEMA_VERSION);
    try {
      const tx = db.transaction('outbox', 'readwrite');
      const request = tx.objectStore('outbox').index('byOperation').openCursor([owner.apiEnvironment, owner.userId, id]);
      request.onsuccess = () => request.result?.delete();
      await done(tx);
    } finally { db.close(); }
  },
  async raceAck(name, owner, id, ack, read) {
    const db = await openRaw(name, STORAGE_SCHEMA_VERSION);
    const original = IDBIndex.prototype.get;
    let write: Promise<void> | undefined;
    IDBIndex.prototype.get = function (this: IDBIndex, key: IDBValidKey | IDBKeyRange) {
      const tx = this.objectStore.transaction;
      if (!write && tx.db.name === name && this.name === 'byOperation') {
        assert(tx.mode === 'readonly' && tx.objectStoreNames.contains('workouts'), 'UUID join escaped the read transaction');
        const writer = db.transaction('outbox', 'readwrite');
        const outbox = writer.objectStore('outbox');
        const op = original.call(outbox.index('byOperation'), [owner.apiEnvironment, owner.userId, id]);
        op.onsuccess = () => outbox.put({ ...op.result, delivery: ack });
        write = done(writer);
        void write.catch(() => undefined);
      }
      return original.call(this, key);
    };
    try {
      await read();
      assert(write, 'Writer did not race the join');
      await write;
    } finally { IDBIndex.prototype.get = original; db.close(); }
  },
  seedV1(name, owner) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const byOwner = ['owner.apiEnvironment', 'owner.userId'];
        const records = request.result.createObjectStore('records', { keyPath: [...byOwner, 'entityId'] });
        records.createIndex('byOwner', byOwner);
        records.add({ owner, entityId: 'record', label: 'original', updatedAt: 100 });
        const outbox = request.result.createObjectStore('outbox', { keyPath: 'sequence', autoIncrement: true });
        outbox.createIndex('byOperation', [...byOwner, 'operationId'], { unique: true });
        outbox.createIndex('byPendingOrder', [...byOwner, 'state', 'sequence']);
        const common = { entityId: 'record', state: 'pending', schemaVersion: 1, createdAt: 100, updatedAt: 100 };
        outbox.add({ ...common, owner, sequence: 3, operationId: 'parent', payload: { label: 'original' }, dependencies: [] });
        outbox.add({ ...common, owner, sequence: 8, operationId: 'child', payload: { label: 'original' }, dependencies: ['parent'] });
        outbox.add({ ...common, owner: { ...owner, userId: 'other' }, sequence: 9, operationId: 'parent',
          payload: { label: 'other' }, dependencies: [] });
        outbox.add({ ...common, owner, sequence: 10, operationId: 'deleted', payload: { label: 'unused' }, dependencies: [] });
        outbox.delete(10);
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
  },
  async asV3(name) {
    const stores = ['records', 'outbox', 'workouts'];
    const db = await openRaw(name, STORAGE_SCHEMA_VERSION);
    const tx = db.transaction(stores);
    const snapshots = stores.map((store) => tx.objectStore(store).getAll());
    try { await done(tx); } finally { db.close(); }
    await driver.removeFixture(name);
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 3);
      request.onupgradeneeded = () => {
        const byOwner = ['owner.apiEnvironment', 'owner.userId'];
        const records = request.result.createObjectStore('records', { keyPath: [...byOwner, 'entityId'] });
        const outbox = request.result.createObjectStore('outbox', { keyPath: 'sequence', autoIncrement: true });
        outbox.createIndex('byOperation', [...byOwner, 'operationId'], { unique: true });
        const workouts = request.result.createObjectStore('workouts', { keyPath: [...byOwner, 'workout.draft.id'] });
        [records, outbox, workouts].forEach((store, i) => {
          store.createIndex('byOwner', byOwner);
          for (const row of snapshots[i]!.result) store.add(row);
        });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
  },
  async setFutureSchema(name) {
    (await openRaw(name, future)).close();
  },
  async assertFutureSchemaPreserved(name, owner) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onupgradeneeded = () => request.transaction?.abort(); // Must already exist.
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      assert(db.version === future, 'IDB schema version changed');
      const tx = db.transaction(['records', 'outbox']);
      const record = tx.objectStore('records').get([owner.apiEnvironment, owner.userId, 'record']);
      const op = tx.objectStore('outbox').index('byOperation').get([owner.apiEnvironment, owner.userId, 'op']);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      assert(record.result?.label === 'original' && op.result?.payload.label === 'original', 'IDB rows were not preserved');
    } finally {
      db.close();
    }
  },
  async withCommitFailure(name, write, phase = 'append') {
    const method = phase === 'ack' ? 'put' : 'add';
    const original = IDBObjectStore.prototype[method];
    let aborted = false;
    IDBObjectStore.prototype[method] = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const request = original.call(this, value, key);
      const state = (value as { delivery?: { state: string } } | null)?.delivery?.state;
      if (this.name === 'outbox' && this.transaction.db.name === name && (phase === 'append' || state === 'acked')) {
        request.addEventListener('success', () => {
          this.transaction.abort();
          aborted = true;
        });
      }
      return request;
    };
    try {
      let rejected = false;
      await write().catch(() => { rejected = true; });
      assert(aborted && rejected, 'Expected rejection after successful requests and explicit IDB abort');
    } finally {
      IDBObjectStore.prototype[method] = original;
    }
  },
  removeFixture(name) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Fixture connection still open'));
    });
  },
};
