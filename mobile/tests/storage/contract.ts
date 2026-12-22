import {
  commitLocalChange,
  STORAGE_SCHEMA_VERSION,
  UnsupportedStorageSchemaError,
  type DiagnosticRecord,
  type LocalStorage,
  type NewOutboxOperation,
  type OpenLocalStorage,
  type OutboxDelivery,
  type OutboxOperation,
  type PersonalFinish,
  type StorageOwner,
} from '../../src/data/local-storage';

export interface StorageTestDriver {
  open: OpenLocalStorage;
  setFutureSchema(name: string): Promise<void>;
  assertFutureSchemaPreserved(name: string, owner: StorageOwner): Promise<void>;
  seedV1(name: string, owner: StorageOwner): Promise<void>;
  /** Test-only: recreate a fixture's legacy schema without any pilot rows. */
  asV3(name: string): Promise<void>;
  /** Force a real database failure after the writes themselves have succeeded. */
  withCommitFailure(name: string, write: () => Promise<void>, phase?: 'append' | 'ack'): Promise<void>;
  openExisting(name: string, owner: StorageOwner): Promise<LocalStorage | undefined>;
  removeOperation(name: string, owner: StorageOwner, id: string): Promise<void>;
  raceAck(name: string, owner: StorageOwner, id: string, ack: OutboxDelivery, read: () => Promise<void>): Promise<void>;
  removeFixture(name: string): Promise<void>;
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export async function rejects(task: Promise<unknown>): Promise<unknown> {
  try { await task; } catch (error) { return error; }
  throw new Error('Expected rejection, received success');
}

const syntheticLabel = (op: OutboxOperation | undefined) => op && !op.kind ? op.payload.label : undefined;

export const fixtureOwner = { apiEnvironment: 'test:a', userId: 'sample' };
const initial: DiagnosticRecord = { entityId: 'record', label: 'original', updatedAt: 100 };

// Local adapter fixture only; these IDs never go to the real API.
const workoutFixture = () => ({
  id: '90000000-0000-4000-a000-000000000000', program_id: '90000000-0000-4000-a000-000000000001',
  day_id: '90000000-0000-4000-a000-000000000002', started_at: '2026-01-01T01:00:00.000Z',
  exercises: [{ slot_id: '90000000-0000-4000-a000-000000000003',
    chosen_variant_id: '90000000-0000-4000-a000-000000000004', is_completed: true }],
  sets: [{ id: '90000000-0000-4000-a000-000000000005', slot_id: '90000000-0000-4000-a000-000000000003',
    variant_id: '90000000-0000-4000-a000-000000000004', reps: 5, weight: 0, performed_at: '2026-01-01T01:00:00.000Z' }],
}) satisfies Omit<PersonalFinish, 'finished_at'>;

function operation(operationId: string, record = initial, dependencies: string[] = []): NewOutboxOperation {
  return {
    operationId,
    entityId: record.entityId,
    payload: { label: record.label },
    dependencies,
    createdAt: record.updatedAt,
    updatedAt: record.updatedAt,
  };
}

export type CheckContext = {
  open(owner?: StorageOwner): Promise<LocalStorage>;
  name: string;
  driver: StorageTestDriver;
};
export type Check = [string, (context: CheckContext) => Promise<void>];
const checks: Check[] = [
  ['Atomic commit', async ({ open }) => {
    const writer = await open();
    assert(writer.schemaVersion === STORAGE_SCHEMA_VERSION, 'Wrong schema version');
    await commitLocalChange(writer, initial, operation('op'));
    const reader = await open();
    assert((await reader.getRecord('record'))?.label === 'original', 'Record not visible after commit');
    const op = await reader.getOperation('op');
    assert(op?.entityId === 'record' && !op.kind && op.payload.label === 'original' && op.delivery.state === 'pending'
      && op.owner.userId === fixtureOwner.userId && op.owner.apiEnvironment === fixtureOwner.apiEnvironment
      && op.schemaVersion === 1 && op.createdAt === 100 && op.updatedAt === 100, 'Wrong persisted operation');
  }],
  ['Rollback after earlier writes', async ({ open }) => {
    const storage = await open();
    const op = operation('duplicate');
    await rejects(storage.transact([
      { kind: 'put-record', record: initial },
      { kind: 'append-outbox', operation: op },
      { kind: 'append-outbox', operation: op },
    ]));
    await storage.close();
    const reopened = await open();
    assert((await reopened.listRecords()).length === 0, 'Partial record survived rollback');
    assert((await reopened.listPending()).length === 0, 'Partial outbox survived rollback');
  }],
  ['Database reopen', async ({ open }) => {
    const storage = await open();
    await commitLocalChange(storage, initial, operation('op'));
    await storage.close();
    const reopened = await open();
    assert((await reopened.getRecord('record'))?.updatedAt === 100, 'Record lost on reopen');
    assert((await reopened.listPending())[0]?.operationId === 'op', 'Outbox lost on reopen');
  }],
  ['Owner and environment isolation', async ({ open }) => {
    const writer = await open();
    await commitLocalChange(writer, initial, operation('op'));
    for (const owner of [
      { ...fixtureOwner, userId: 'other' },
      { ...fixtureOwner, apiEnvironment: 'test:b' },
    ]) {
      const other = await open(owner);
      assert(await other.getRecord('record') === undefined && (await other.listRecords()).length === 0,
        'Cross-owner record read');
      assert(await other.getOperation('op') === undefined && (await other.listPending()).length === 0,
        'Cross-owner outbox read');
      const ownRecord = { ...initial, label: JSON.stringify(owner) };
      await commitLocalChange(other, ownRecord, operation('op', ownRecord));
      const pending = await other.listPending();
      assert(pending.length === 1 && syntheticLabel(pending[0]) === ownRecord.label, 'Wrong owner scope');
    }
    assert((await writer.listPending()).length === 1 && (await writer.getRecord('record'))?.label === 'original',
      'Other scope overwrote original');
  }],
  ['Duplicate operation rejected', async ({ open }) => {
    const storage = await open();
    await commitLocalChange(storage, initial, operation('op'));
    const changed = { ...initial, label: 'must roll back' };
    await rejects(commitLocalChange(storage, changed, operation('op', changed)));
    const pending = await storage.listPending();
    assert(pending.length === 1 && syntheticLabel(pending[0]) === 'original', 'Duplicate replaced operation');
    assert((await storage.getRecord('record'))?.label === 'original', 'Duplicate replaced record');
  }],
  ['Stable pending order', async ({ open }) => {
    const storage = await open();
    for (const [id, updatedAt] of [['z', 100], ['b', 100], ['a', 50]] as const) {
      const record = { ...initial, updatedAt };
      await commitLocalChange(storage, record, operation(id, record, id === 'z' ? [] : ['z']));
    }
    await storage.close();
    const pending = await (await open()).listPending();
    assert(pending.map((op) => op.operationId).join(',') === 'z,b,a'
      && pending[0].sequence < pending[1].sequence && pending[1].sequence < pending[2].sequence,
      'Unstable queue order');
    assert(pending[2].dependencies.join(',') === 'z', 'Dependencies not persisted');
  }],
  ['Upgrade v1 without losing data', async ({ open, driver, name }) => {
    await driver.seedV1(name, fixtureOwner);
    const storage = await open();
    assert((await storage.getRecord('record'))?.label === 'original', 'Record lost during migration');
    const rows = await storage.listPending();
    assert(rows.length === 2 && rows[0].operationId === 'parent' && rows[0].sequence === 3
      && rows[1].operationId === 'child' && rows[1].sequence === 8 && rows[1].dependencies[0] === 'parent'
      && syntheticLabel(rows[1]) === 'original' && rows[1].createdAt === 100 && rows[1].schemaVersion === 1
      && rows.every((op) => op.replay === 'never' && op.delivery.attempts === 0 && !op.base), 'Queue lost during migration');
    const other = await open({ ...fixtureOwner, userId: 'other' });
    assert(syntheticLabel(await other.getOperation('parent')) === 'other', 'Other owner lost during migration');
    await commitLocalChange(storage, initial, operation('new'));
    await storage.close();
    assert(((await (await open()).getOperation('new'))?.sequence ?? 0) > 10, 'Sequence watermark was lost');
  }],
  ['Unknown schema preserved', async ({ open, name, driver }) => {
    const storage = await open();
    await commitLocalChange(storage, initial, operation('op'));
    await storage.close();
    await driver.setFutureSchema(name);
    assert(await rejects(open()) instanceof UnsupportedStorageSchemaError, 'Expected incompatible schema error');
    assert(await rejects(driver.openExisting(name, fixtureOwner)) instanceof UnsupportedStorageSchemaError,
      'History must report an incompatible database, not an empty snapshot');
    await driver.assertFutureSchemaPreserved(name, fixtureOwner);
  }],
  ['No false acknowledgment on failed write', async ({ open, driver, name }) => {
    const storage = await open();
    const reader = await open();
    await commitLocalChange(storage, initial, operation('op'));
    const changed = { ...initial, label: 'uncommitted' };
    let acknowledged = false;
    await driver.withCommitFailure(name, () => (
      commitLocalChange(storage, changed, operation('new', changed)).then(() => { acknowledged = true; })
    ));
    assert(!acknowledged, 'Failed commit reached the success path');
    assert(await reader.getOperation('new') === undefined, 'Failed commit wrote an operation');
    assert((await reader.getRecord('record'))?.label === 'original', 'Failed commit changed durable record');
    await storage.close();
    await rejects(commitLocalChange(storage, changed, operation('closed', changed)));
    assert(await reader.getOperation('closed') === undefined, 'Closed handle wrote an operation');
  }],
  ['Workout finish is atomic, immutable and owner-scoped', async ({ open }) => {
    const storage = await open();
    const peer = await open();
    const draft = workoutFixture();
    const { id } = draft;
    await storage.transact([{ kind: 'start-workout', workout: { state: 'active', draft } }]);
    const finish = { kind: 'finish-workout', payload: { ...draft, finished_at: '2026-01-01T01:01:00.000Z' }, queuedAt: 100 } as const;
    const expected = JSON.stringify(finish.payload);
    const first = storage.transact([finish]);
    const other = peer.transact([{ ...finish, payload: { ...finish.payload, finished_at: '2026-01-01T01:02:00.000Z' } }]);
    draft.sets[0].weight = 20;
    const outcomes = await Promise.allSettled([first, other]);
    assert(outcomes.filter((x) => x.status === 'fulfilled').length === 1, 'Concurrent finish did not commit exactly once');
    await storage.close();
    const reopened = await open();
    const row = await reopened.getWorkout(id);
    const operation = await reopened.getOperation(id);
    assert(row?.state === 'finished' && operation?.kind === 'workout-finish' && operation.delivery.state === 'pending', 'Finish was not durable');
    const winning = outcomes[0].status === 'fulfilled' ? expected : expected.replace('01:01:00', '01:02:00');
    assert(JSON.stringify(row.draft) === winning && JSON.stringify(operation.payload) === winning, 'Finish changed its immutable payload');
    const foreign = await open({ ...fixtureOwner, userId: 'another-owner' });
    assert(!await foreign.getWorkout(id) && !await foreign.getOperation(id), 'Workout was visible to another owner');
  }],
  ['Failed finish commit keeps the draft active', async ({ open, driver, name }) => {
    const storage = await open();
    const draft = workoutFixture();
    await storage.transact([{ kind: 'start-workout', workout: { state: 'active', draft } }]);
    await driver.withCommitFailure(name, () => storage.transact([{ kind: 'finish-workout',
      payload: { ...draft, finished_at: '2026-01-01T01:01:00.000Z' }, queuedAt: 100 }]));
    await storage.close();
    const reader = await open();
    assert((await reader.getWorkout(draft.id))?.state === 'active', 'Failed finish lost the draft');
    assert(!await reader.getOperation(draft.id), 'Failed finish leaked an operation');
  }],
];

export interface CheckResult { name: string; error?: string }

export function runStorageContract(driver: StorageTestDriver): Promise<CheckResult[]> {
  return runChecks(driver, checks);
}

export async function runChecks(driver: StorageTestDriver, checks: readonly Check[]): Promise<CheckResult[]> {
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const results: CheckResult[] = [];
  for (const [index, [title, check]] of checks.entries()) {
    const name = `dopafit-contract-${runId}-${index}`;
    const handles = new Set<LocalStorage>();
    const result: CheckResult = { name: title };
    try {
      await check({ name, driver, open: async (owner = fixtureOwner) => {
        const handle = await driver.open(name, owner);
        handles.add(handle);
        return handle;
      } });
    } catch (error) {
      result.error = String(error);
    } finally {
      try {
        await Promise.all([...handles].map((handle) => handle.close()));
        await driver.removeFixture(name);
      } catch (error) {
        result.error = [result.error, `Fixture cleanup: ${String(error)}`].filter(Boolean).join('; ');
      }
    }
    results.push(result);
  }
  return results;
}
