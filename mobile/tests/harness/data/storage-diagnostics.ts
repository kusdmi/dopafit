import { commitLocalChange, type LocalStorage, type OpenLocalStorage } from '../../../src/data/local-storage';

export function localDiagnostics(open: OpenLocalStorage) {
  async function withStorage<T>(work: (storage: LocalStorage) => Promise<T>): Promise<T> {
    const storage = await open('dopafit-dev-diagnostics', { apiEnvironment: 'diagnostics', userId: 'synthetic-user' });
    try { return await work(storage); } finally { await storage.close(); }
  }
  return {
    write: () => withStorage(async (storage) => {
      const time = Date.now();
      const id = `${time}-${Math.random().toString(36).slice(2)}`;
      const label = `Fixture ${id}`;
      await commitLocalChange(storage, { entityId: id, label, updatedAt: time }, {
        operationId: id, entityId: id, payload: { label }, dependencies: [], createdAt: time, updatedAt: time,
      });
    }),
    read: () => withStorage(async (storage) => ({
      records: await storage.listRecords(), pending: (await storage.listPending()).length,
    })),
  };
}
