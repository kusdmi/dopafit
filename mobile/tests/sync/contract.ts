import { commitLocalChange, type LocalStorage, type NewOutboxOperation, type PersonalFinish } from '../../src/data/local-storage';
import { OutboxEngine } from '../../src/sync/engine';
import type { WorkoutTransport } from '../../src/sync/transport';
import { assert, fixtureOwner, rejects, runChecks, type Check, type StorageTestDriver } from '../storage/contract';
import { FakeTransport } from './fake-transport';

const base = { revision: 1, label: 'base' };
const remote = { revision: 2, label: 'remote' };
const LEASE_MS = 30_000;
const options = () => {
  let now = 100;
  return { now: () => now, random: () => 0.5, leaseMs: LEASE_MS, advance: (ms: number) => { now += ms; } };
};

function add(storage: LocalStorage, id: string, spec: Partial<Omit<NewOutboxOperation, 'operationId'>> = {}) {
  const op = { operationId: id, entityId: id, payload: { label: 'local' }, dependencies: [],
    createdAt: 100, updatedAt: 100, ...spec };
  return commitLocalChange(storage, { entityId: op.entityId, label: op.payload.label, updatedAt: 100 }, op);
}

async function delivery(storage: LocalStorage, id: string, expected: string) {
  const op = await storage.getOperation(id);
  assert(op && !op.kind && op.delivery.state === expected, `${id}: expected ${expected}, got ${op?.delivery.state}`);
  return op;
}

function called(transport: FakeTransport, ids: string) {
  assert(transport.calls.map((call) => call.operationId).join(',') === ids, `Expected transport calls: ${ids}`);
}

function latch() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
}

async function addWorkout(storage: LocalStorage, id = '90000000-0000-4000-a000-000000000000') {
  const { finished_at, ...draft } = {
    id, program_id: '90000000-0000-4000-a000-000000000001', day_id: '90000000-0000-4000-a000-000000000002',
    started_at: '2026-01-01T01:00:00.000Z', finished_at: '2026-01-01T01:01:00.000Z', exercises: [], sets: [],
  } satisfies PersonalFinish;
  await storage.transact([{ kind: 'start-workout', workout: { state: 'active', draft } }]);
  await storage.transact([{ kind: 'finish-workout', payload: { ...draft, finished_at }, queuedAt: 100 }]);
  return { id, summary: { session_id: id, finished_at, seq_number: 1, duration_seconds: 60, avg_rest_seconds: null, exercises: [] } };
}

const checks: Check[] = [
  ['Pending, in-flight, durable ACK', async ({ open }) => {
    const storage = await open();
    const reader = await open();
    const transport = new FakeTransport(fixtureOwner);
    await add(storage, 'op');
    await delivery(reader, 'op', 'pending');
    transport.script('op', async (commit) => {
      const row = await delivery(reader, 'op', 'in_flight');
      assert(row.delivery.attempts === 1, 'Attempt must commit before transport');
      return commit();
    });
    assert(await new OutboxEngine(storage, transport, options()).drain() === 1, 'ACK not counted');
    await storage.close();
    const op = await delivery(await open(), 'op', 'acked');
    assert(op.delivery.state === 'acked' && 'label' in op.delivery.receipt && op.delivery.receipt.label === 'local', 'Receipt missing after reopen');
  }],
  ['Retry-After, backoff, same ID and immutable request after reopen', async ({ open }) => {
    const storage = await open();
    const time = options();
    const transport = new FakeTransport(fixtureOwner);
    transport.seed('op', base);
    const payload = { label: 'local' };
    const writing = add(storage, 'op', { base, replay: 'safe', payload });
    payload.label = 'mutated after enqueue';
    await writing;
    transport.script('op', () => ({ kind: 'temporary', retryAfterMs: 2_000 }), () => ({ kind: 'temporary' }));
    assert(await new OutboxEngine(storage, transport, time).drain() === 0, 'Temporary failure acknowledged');
    await storage.close();
    const reopened = await open();
    const next = new OutboxEngine(reopened, transport, time);
    let op = await delivery(reopened, 'op', 'retry_wait');
    assert(op.delivery.state === 'retry_wait' && op.delivery.attempts === 1 && op.delivery.retryAt === 2_100,
      'Retry-After or persisted first attempt is wrong');
    time.advance(1_999);
    await next.drain();
    called(transport, 'op');
    time.advance(1);
    await next.drain();
    op = await delivery(reopened, 'op', 'retry_wait');
    assert(op.delivery.state === 'retry_wait' && op.delivery.attempts === 2 && op.delivery.retryAt === 3_600,
      'Expected exponential backoff with jitter');
    time.advance(1_500);
    assert(await next.drain() === 1, 'Retry never acknowledged');
    called(transport, 'op,op,op');
    assert(transport.calls.every((call) => call.payload.label === 'local' && call.base?.revision === 1
      && call.base.label === 'base'), 'Retry changed payload or precondition');
  }],
  ['Bounded exponential backoff', async ({ open }) => {
    const storage = await open();
    const time = options();
    const transport = new FakeTransport(fixtureOwner);
    const engine = new OutboxEngine(storage, transport, time);
    await add(storage, 'op', { replay: 'safe' });
    const delay = [750, 1_500, 3_000, 6_000, 12_000, 24_000, 45_000, 45_000];
    transport.script('op', ...delay.map(() => () => ({ kind: 'temporary' } as const)));
    for (const expected of delay) {
      await engine.drain();
      const op = await delivery(storage, 'op', 'retry_wait');
      assert(op.delivery.state === 'retry_wait' && op.delivery.retryAt - time.now() === expected, 'Wrong capped delay');
      time.advance(expected);
    }
  }],
  ['Lost response after commit: safe replay returns the old receipt', async ({ open }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const time = options();
    await add(storage, 'op', { replay: 'safe', base });
    transport.seed('op', base);
    transport.script('op', (commit) => { commit(); return { kind: 'unknown' }; });
    await new OutboxEngine(storage, transport, time).drain();
    await delivery(storage, 'op', 'retry_wait');
    await storage.close();
    transport.seed('op', { revision: 3, label: 'new remote' });
    time.advance(750);
    const reopened = await open();
    assert(await new OutboxEngine(reopened, transport, time).drain() === 1, 'Receipt did not confirm original commit');
    called(transport, 'op,op');
    const op = await delivery(reopened, 'op', 'acked');
    assert(op.delivery.state === 'acked' && 'revision' in op.delivery.receipt && op.delivery.receipt.revision === 2 && transport.effects === 1
      && transport.read('op')?.revision === 3, 'Duplicate effect or stale overwrite');
  }],
  ['Unknown unsafe outcome is not retried and blocks only dependents', async ({ open }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const time = options();
    await add(storage, 'unsafe');
    await add(storage, 'child', { dependencies: ['unsafe'] });
    await add(storage, 'other');
    transport.script('unsafe', (commit) => { commit(); throw new Error('Timeout after commit'); });
    await new OutboxEngine(storage, transport, time).drain();
    await storage.close();
    const reopened = await open();
    time.advance(100_000);
    assert(await new OutboxEngine(reopened, transport, time).drain() === 0, 'Ambiguous write acknowledged');
    await delivery(reopened, 'unsafe', 'unknown_outcome');
    await delivery(reopened, 'child', 'blocked');
    await delivery(reopened, 'other', 'acked');
    called(transport, 'unsafe,other');
  }],
  ['Auth, business error, rejection and unsafe temporary error are distinct', async ({ open }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const engine = new OutboxEngine(storage, transport, options());
    for (const id of ['auth', 'business', 'reject', 'temporary']) await add(storage, id, { replay: id === 'auth' ? 'safe' : 'never' });
    transport.script('auth', () => ({ kind: 'auth_required' }));
    transport.script('business', () => ({ kind: 'business_error' }));
    transport.script('reject', () => ({ kind: 'rejected' }));
    transport.script('temporary', () => ({ kind: 'temporary' }));
    await engine.drain();
    await delivery(storage, 'auth', 'needs_auth');
    for (const [id, reason] of [['business', 'business'], ['reject', 'rejected'], ['temporary', 'retry_not_allowed']]) {
      const op = await delivery(storage, id, 'blocked');
      assert(op.delivery.state === 'blocked' && op.delivery.reason === reason, 'Wrong reject reason');
    }
    assert(await engine.drain() === 0, 'Errors retried implicitly');
    called(transport, 'auth,business,reject,temporary');
    assert(await engine.resumeAuth('auth') && await engine.drain() === 1, 'Explicit auth signal did not resume safe operation');
    called(transport, 'auth,business,reject,temporary,auth');
  }],
  ['Parent durable ACK and FIFO precede children', async ({ open }) => {
    const storage = await open();
    const reader = await open();
    const transport = new FakeTransport(fixtureOwner);
    await add(storage, 'child', { dependencies: ['parent'] }); // Forward edge across aggregates is valid.
    await add(storage, 'parent');
    await add(storage, 'later', { entityId: 'parent', base: { revision: 1, label: 'local' } });
    for (const id of ['child', 'later']) transport.script(id, async (commit) => {
      await delivery(reader, 'parent', 'acked');
      return commit();
    });
    assert(await new OutboxEngine(storage, transport, options()).drain() === 3, 'Dependency did not unblock');
    called(transport, 'parent,child,later');
  }],
  ['Conflict persists base/local/remote; accept remote without false ACK', async ({ open }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const time = options();
    transport.seed('parent', base);
    await add(storage, 'parent', { base });
    const peer = await transport.send({ operationId: 'peer', entityId: 'parent', base, replay: 'safe', payload: { label: 'remote' } });
    assert(peer.kind === 'confirmed' && peer.receipt.revision === remote.revision, 'Peer did not win CAS');
    await add(storage, 'child', { dependencies: ['parent'] });
    await add(storage, 'independent');
    await new OutboxEngine(storage, transport, time).drain();
    await storage.close();
    const reopened = await open();
    const conflict = await delivery(reopened, 'parent', 'conflict');
    assert(conflict.base?.revision === 1 && conflict.base.label === 'base' && conflict.payload.label === 'local'
      && conflict.delivery.state === 'conflict' && conflict.delivery.remote.label === 'remote'
      && conflict.delivery.remote.revision === 2 && (await reopened.getRecord('parent'))?.label === 'local', 'Lost conflict data');
    await delivery(reopened, 'child', 'blocked');
    await delivery(reopened, 'independent', 'acked');
    const resumed = new OutboxEngine(reopened, transport, time);
    await rejects(resumed.resolveConflict('parent', { kind: 'accept_remote', reviewedRevision: 1 }));
    assert(await resumed.drain() === 0, 'Conflict retried automatically');
    await resumed.resolveConflict('parent', { kind: 'accept_remote', reviewedRevision: 2 });
    assert(await resumed.drain() === 0, 'Cancelled parent unblocked a strict ACK edge');
    const cancelled = await delivery(reopened, 'parent', 'cancelled');
    assert(cancelled.payload.label === 'local' && cancelled.base?.revision === 1
      && (await reopened.getRecord('parent'))?.label === 'remote', 'Wrong projection or original command modified');
    await delivery(reopened, 'child', 'blocked');
    called(transport, 'peer,parent,independent');
  }],
  ['Reapply local keeps the FIFO slot and rechecks dependency after ACK', async ({ open }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const time = options();
    const engine = new OutboxEngine(storage, transport, time);
    transport.seed('parent', remote);
    await add(storage, 'parent', { base, replay: 'safe' });
    await add(storage, 'child', { dependencies: ['parent'] });
    await add(storage, 'later', { entityId: 'parent', base: { revision: 3, label: 'local' }, payload: { label: 'later edit' } });
    await engine.drain();
    await delivery(storage, 'child', 'blocked');
    await delivery(storage, 'later', 'blocked');
    await rejects(engine.resolveConflict('parent', { kind: 'reapply_local', operationId: 'child', reviewedRevision: 2 }));
    await delivery(storage, 'parent', 'conflict');
    await engine.resolveConflict('parent', { kind: 'reapply_local', operationId: 'reapply', reviewedRevision: 2 });
    assert((await storage.getRecord('parent'))?.label === 'later edit', 'Resolution overwrote newer local edit');
    assert((await delivery(storage, 'parent', 'cancelled')).base?.revision === 1, 'Changed old precondition');
    const reapply = await delivery(storage, 'reapply', 'pending');
    assert(reapply.base?.revision === 2 && reapply.payload.label === 'local', 'Replacement not based on reviewed revision');
    await storage.close();
    const reopened = await open();
    transport.script('reapply', async (commit) => { await delivery(reopened, 'child', 'blocked'); return commit(); });
    assert(await new OutboxEngine(reopened, transport, time).drain() === 3, 'Replacement failed to unblock dependencies');
    called(transport, 'parent,reapply,child,later');
  }],
  ['Manual merge conflicts again if the reviewed revision changed', async ({ open }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const engine = new OutboxEngine(storage, transport, options());
    transport.seed('op', remote);
    await add(storage, 'op', { base });
    await engine.drain();
    await engine.resolveConflict('op', { kind: 'merge', reviewedRevision: 2, operationId: 'merge', label: 'merged' });
    transport.seed('op', { revision: 3, label: 'remote changed again' });
    assert(await engine.drain() === 0, 'Stale merge was accepted');
    const merge = await delivery(storage, 'merge', 'conflict');
    assert(merge.payload.label === 'merged' && merge.base?.revision === 2
      && merge.delivery.state === 'conflict' && merge.delivery.remote.revision === 3
      && (await storage.getRecord('op'))?.label === 'merged', 'Merge lost after conflict');
    await engine.resolveConflict('merge', { kind: 'merge', reviewedRevision: 3, operationId: 'merge-again', label: 'final merge' });
    assert(await engine.drain() === 1 && transport.read('op')?.label === 'final merge', 'Reviewed merge not applied');
    called(transport, 'op,merge,merge-again');
  }],
  ['Missing or cyclic dependencies never send', async ({ open }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const engine = new OutboxEngine(storage, transport, options());
    await add(storage, 'a', { dependencies: ['b'] });
    await add(storage, 'b', { dependencies: ['a'] });
    await add(storage, 'c', { dependencies: ['missing'] });
    await engine.drain();
    for (const id of ['a', 'b', 'c']) await delivery(storage, id, 'blocked');
    called(transport, '');
  }],
  ['Second sender and concurrent drain cannot send under an active lease', async ({ open }) => {
    const a = await open();
    const b = await open();
    const transport = new FakeTransport(fixtureOwner);
    const time = options();
    const first = new OutboxEngine(a, transport, time);
    const second = new OutboxEngine(b, transport, time);
    await add(a, 'op', { replay: 'safe' });
    const inTransport = latch();
    const finish = latch();
    transport.script('op', async (commit) => { inTransport.release(); await finish.wait; return commit(); });
    const runs = [first.drain(), second.drain()];
    const completed = Promise.all(runs);
    try {
      await Promise.race([inTransport.wait, completed.then(() => { throw new Error('No transport attempt'); })]);
      assert(await Promise.race(runs) === 0 && await first.drain() === 0, 'Concurrent drain obtained an active lease');
      called(transport, 'op');
    } finally {
      finish.release();
      await completed;
    }
    assert((await completed).sort().join(',') === '0,1', 'Expected one durable ACK across both senders');
  }],
  ['Restart with an in-flight attempt still on disk', async ({ open }) => {
    const storage = await open();
    const time = options();
    const transport = new FakeTransport(fixtureOwner);
    const first = new OutboxEngine(storage, transport, time);
    await add(storage, 'op', { replay: 'safe' });
    const entered = latch();
    const finish = latch();
    transport.script('op', async () => { entered.release(); await finish.wait; return { kind: 'unknown' }; });
    const abandoned = first.drain();
    try {
      await Promise.race([entered.wait, abandoned.then(() => { throw new Error('No transport attempt'); })]);
      first.stop(); // No cleanup writes; emulate losing the sender and its DB handle.
      await storage.close();
      const reopened = await open();
      const restarted = new OutboxEngine(reopened, transport, time);
      await delivery(reopened, 'op', 'in_flight');
      assert(await restarted.drain() === 0, 'Sent before the old lease expired');
      time.advance(LEASE_MS);
      assert(await restarted.drain() === 0, 'Restart retried an abandoned send');
      await delivery(reopened, 'op', 'unknown_outcome');
      called(transport, 'op');
    } finally {
      finish.release();
      await abandoned;
    }
  }],
  ['Expired lease fences late ACK without overlapping replay', async ({ open }) => {
    const a = await open();
    const time = options();
    const transport = new FakeTransport(fixtureOwner);
    await add(a, 'original', { replay: 'safe' });
    await add(a, 'child', { dependencies: ['original'] });
    await add(a, 'independent');
    const first = new OutboxEngine(a, transport, time);
    const inTransport = latch();
    const finish = latch();
    transport.script('original', async (commit) => {
      const receipt = commit();
      inTransport.release();
      await finish.wait;
      return receipt;
    });
    const oldRun = first.drain();
    try {
      await Promise.race([inTransport.wait, oldRun.then(() => { throw new Error('No transport attempt'); })]);
      const reopened = await open();
      const restarted = new OutboxEngine(reopened, transport, time);
      assert((await delivery(reopened, 'original', 'in_flight')).delivery.attempts === 1, 'Lease lost on reopen');
      assert(await restarted.drain() === 0, 'Resent before lease expiration');
      time.advance(LEASE_MS);
      assert(await restarted.drain() === 1, 'Expiry prevented independent work');
      const recovered = await delivery(reopened, 'original', 'unknown_outcome');
      assert(recovered.delivery.state === 'unknown_outcome' && recovered.delivery.reason === 'lease_expired'
        && recovered.delivery.attempts === 1, 'Old in-flight attempt was not quarantined');
      await delivery(reopened, 'child', 'blocked');
      finish.release();
      assert(await oldRun === 0, 'Late ACK was counted');
      await delivery(reopened, 'original', 'unknown_outcome');
      called(transport, 'original,independent');
    } finally {
      finish.release();
      await oldRun;
    }
  }],
  ['Expired workout lease retries the same command and fences a late 201', async ({ open }) => {
    const a = await open();
    const b = await open();
    const { id, summary } = await addWorkout(a);
    const time = options();
    const oldResponse = latch();
    const oldSent = latch();
    const retryResponse = latch();
    const retrySent = latch();
    const payloads: string[] = [];
    const transport: WorkoutTransport = { owner: fixtureOwner, canSend: () => true, isCurrent: () => true, async sendWorkout(op) {
      payloads.push(JSON.stringify(op.payload));
      if (op.delivery.attempts === 1) {
        oldSent.release();
        await oldResponse.wait;
        return { kind: 'workout_created', receipt: summary };
      }
      retrySent.release();
      await retryResponse.wait;
      return { kind: 'workout_exists', summary };
    } };
    const first = new OutboxEngine(a, transport, time).drain();
    let second: Promise<number> | undefined;
    try {
      await Promise.race([oldSent.wait, first.then(() => { throw new Error('Missing send'); })]);
      const replacement = new OutboxEngine(b, transport, time);
      assert(await replacement.drain() === 0 && payloads.length === 1, 'Retried before expiry');
      time.advance(LEASE_MS);
      second = replacement.drain();
      await Promise.race([retrySent.wait, second.then(() => { throw new Error('Missing retry'); })]);
      assert(payloads[0] === payloads[1], 'Replay changed original body');
      oldResponse.release();
      assert(await first === 0, 'Old response acknowledged the new generation');
      const inFlight = (await b.getOperation(id))?.delivery;
      assert(inFlight?.state === 'in_flight' && inFlight.attempts === 2, 'Late 201 changed the replacement lease');
      retryResponse.release();
      assert(await second === 0, 'The existing UUID was incorrectly counted as an ACK');
      assert((await b.getOperation(id))?.delivery.state === 'workout_exists', 'Did not retain the existing session');
    } finally {
      oldResponse.release();
      retryResponse.release();
      await Promise.allSettled([first, second]);
    }
  }],
  ['Workout without a replay-eligible UUID cannot resend after lease expiry', async ({ open }) => {
    const storage = await open();
    const { id } = await addWorkout(storage, 'not-a-session-uuid');
    const time = options();
    const engine = new OutboxEngine(storage, { owner: fixtureOwner, canSend: () => true, isCurrent: () => true, async sendWorkout() {
      throw new Error('An ineligible command must never reach the transport');
    } }, time);
    assert(await engine.drain() === 0, 'Ineligible command was ACKed');
    const initially = (await storage.getOperation(id))?.delivery;
    assert(initially?.state === 'blocked' && initially.reason === 'retry_not_allowed', 'Sent an ineligible command');
    await storage.updateOutbox(() => ({ result: undefined, delivery: [{ operationId: id, updatedAt: 100,
      value: { state: 'in_flight', attempts: 1, leaseUntil: 100 } }] }));
    assert(await engine.drain() === 0, 'Ineligible expired command was ACKed');
    const recovered = (await storage.getOperation(id))?.delivery;
    assert(recovered?.state === 'unknown_outcome' && recovered.reason === 'lease_expired', 'Ineligible attempt was not quarantined');
  }],
  ['Existing workout and pre-audit receipts do not satisfy an ACK dependency', async ({ open }) => {
    const storage = await open();
    const { id, summary } = await addWorkout(storage);
    await add(storage, 'child', { dependencies: [id] });
    await storage.updateOutbox(() => ({ result: undefined, delivery: [{ operationId: id, updatedAt: 100,
      value: { state: 'acked', attempts: 1, receipt: summary } }] })); // legacy 200 or 201, no stored evidence
    const deduplicated = (await storage.getOperation(id))?.delivery;
    assert(deduplicated?.state === 'workout_exists' && deduplicated.summary.session_id === id, 'Legacy receipt was misclassified');
    const synthetic = new FakeTransport(fixtureOwner);
    assert(await new OutboxEngine(storage, synthetic, options()).drain() === 0, 'Released a strict ACK dependency');
    await delivery(storage, 'child', 'blocked');
    called(synthetic, '');
  }],
  ['Owner change stops old drain and never sends another scope', async ({ open }) => {
    const a = await open();
    const otherOwner = { ...fixtureOwner, userId: 'other' };
    const b = await open(otherOwner);
    const otherEnv = await open({ ...fixtureOwner, apiEnvironment: 'test:b' });
    const transportA = new FakeTransport(fixtureOwner);
    const transportB = new FakeTransport(otherOwner);
    const time = options();
    const first = new OutboxEngine(a, transportA, time);
    await add(a, 'same', { payload: { label: 'old owner' } });
    await add(a, 'private');
    await add(b, 'same', { payload: { label: 'new owner' } });
    await add(otherEnv, 'environment');
    await rejects(Promise.resolve().then(() => new OutboxEngine(b, transportA, time)));
    const entered = latch();
    const finish = latch();
    transportA.script('same', async (commit) => { entered.release(); await finish.wait; return commit(); });
    const run = first.drain();
    try {
      await Promise.race([entered.wait, run.then(() => { throw new Error('No transport attempt'); })]);
      first.stop();
      assert(await new OutboxEngine(b, transportB, time).drain() === 1, 'New owner did not drain independently');
      assert(transportB.calls[0]?.payload.label === 'new owner', 'New owner sent the old payload');
    } finally {
      finish.release();
      await run;
    }
    assert(await run === 0, 'Retired sender committed an ACK');
    await delivery(a, 'private', 'pending');
    await delivery(b, 'same', 'acked');
    await delivery(otherEnv, 'environment', 'pending');
    called(transportA, 'same');
    called(transportB, 'same');
  }],
  ['Failed ACK commit cannot acknowledge or release child', async ({ open, driver, name }) => {
    const storage = await open();
    const transport = new FakeTransport(fixtureOwner);
    const time = options();
    await add(storage, 'parent', { replay: 'safe' });
    await add(storage, 'child', { dependencies: ['parent'] });
    let returned = false;
    await driver.withCommitFailure(name, () => new OutboxEngine(storage, transport, time).drain().then(() => {
      returned = true;
    }), 'ack');
    assert(!returned && transport.effects === 1, 'Remote success leaked through failed ACK commit');
    await storage.close();
    const reopened = await open();
    await delivery(reopened, 'parent', 'in_flight');
    await delivery(reopened, 'child', 'pending');
    time.advance(LEASE_MS);
    await new OutboxEngine(reopened, transport, time).drain();
    await delivery(reopened, 'parent', 'unknown_outcome');
    await delivery(reopened, 'child', 'blocked');
    called(transport, 'parent');
  }],
];

export const SYNC_CHECK_COUNT = checks.length;
export const runSyncContract = (driver: StorageTestDriver) => runChecks(driver, checks);