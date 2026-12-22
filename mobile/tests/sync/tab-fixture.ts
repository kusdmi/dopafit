import type { OpenLocalStorage } from '../../src/data/local-storage';
import { OutboxEngine } from '../../src/sync/engine';
import { fixtureOwner } from '../storage/contract';
import { FakeTransport } from './fake-transport';

declare global {
  var dopafitSyncTab: ReturnType<typeof createTabFixture> | undefined;
}

/** Dev-only bridge so Playwright can drive separate JS runtimes against the same database. */
export function createTabFixture(open: OpenLocalStorage) {
  let complete: (() => Promise<number>) | undefined;
  return {
    async hold(name: string) {
      const db = await open(name, fixtureOwner);
      const transport = new FakeTransport(fixtureOwner);
      let entered!: () => void;
      let release!: () => void;
      const sent = new Promise<void>((resolve) => { entered = resolve; });
      const held = new Promise<void>((resolve) => { release = resolve; });
      await db.transact([{ kind: 'append-outbox', operation: {
        operationId: 'op', entityId: 'record', payload: { label: 'fixture' }, dependencies: [], createdAt: 0, updatedAt: 0,
      } }]);
      transport.script('op', async (commit) => { entered(); await held; return commit(); });
      const drain = new OutboxEngine(db, transport).drain().finally(() => db.close());
      complete = async () => { release(); return drain; };
      await Promise.race([sent, drain.then(() => { throw new Error('No transport attempt'); })]);
    },
    async finish(): Promise<number> {
      if (!complete) throw new Error('No held request');
      return complete();
    },
    async compete(name: string) {
      const db = await open(name, fixtureOwner);
      try {
        const transport = new FakeTransport(fixtureOwner);
        const acked = await new OutboxEngine(db, transport).drain();
        return { acked, sent: transport.calls.length, state: (await db.getOperation('op'))?.delivery.state };
      } finally { await db.close(); }
    },
  };
}
