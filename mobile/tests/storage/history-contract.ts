import type { OutboxDelivery, PersonalFinish, StorageOwner } from '../../src/data/local-storage';
import { Session } from '../../src/data/session';
import { WorkoutHistoryQuery } from '../../src/data/workout-history';
import { assert, rejects, runChecks, type Check, type CheckContext, type StorageTestDriver } from './contract';

const uuid = (n: number) => `90000000-0000-4000-a000-${String(n).padStart(12, '0')}`;
const owner = { apiEnvironment: 'http://127.0.0.1:8114', userId: uuid(10) };
const other = { ...owner, userId: uuid(20) };
const draft = (id: string): PersonalFinish => ({
  id, program_id: uuid(101), day_id: uuid(102), started_at: '2026-01-02T01:00:00.000Z',
  finished_at: '2026-01-02T01:01:52.200Z', local_date: '2026-01-01',
  exercises: [{ slot_id: uuid(103), chosen_variant_id: uuid(104), is_completed: true }],
  sets: [{ id: uuid(105), slot_id: uuid(103), variant_id: uuid(104), reps: 5, weight: 20, performed_at: '2026-01-02T01:01:00.000Z' }],
});
const receipt = (id: string) => ({ session_id: id, seq_number: 205, finished_at: '2026-01-02T02:01:52.200+01:00',
  duration_seconds: 112, avg_rest_seconds: null, exercises: [{ name: 'Squat',
    min: { value: 20, delta: -2 }, avg: { value: 25, delta: null }, max: { value: 30, delta: 2 } }] });
const ack = (id: string): OutboxDelivery => ({ state: 'acked', attempts: 1, evidence: 'workout_created', receipt: receipt(id) });

async function sessionWithLocal(selected = owner, origin = selected.apiEnvironment) {
  let selection: StorageOwner | undefined = selected;
  const forbidden = async (): Promise<never> => { throw new Error('Query attempted network I/O'); };
  const session = new Session({ origin, login: forbidden, requestCode: forbidden, verifyCode: forbidden,
    me: forbidden, refresh: forbidden, logout: forbidden, accessExpiry: () => 0, request: forbidden }, {
    readSelection: async () => selection, writeSelection: async (owner) => { selection = owner; },
  });
  await session.bootstrap(false);
  session.openLocal();
  return { session, select: (owner: StorageOwner) => { selection = owner; } };
}

async function setup({ open, name, driver }: CheckContext) {
  const id = uuid(1);
  assert(await driver.openExisting(name, owner) === undefined, 'A history open initialized an absent database');
  const writer = await open(owner);
  const active = draft(uuid(2));
  await writer.transact([
    { kind: 'start-workout', workout: { state: 'active', draft: active } },
    { kind: 'start-workout', workout: { state: 'active', draft: draft(id) } },
    { kind: 'finish-workout', payload: draft(id), queuedAt: 100 },
  ]);
  const { session, select } = await sessionWithLocal();
  const savedAccess = session.snapshot().local;
  assert(savedAccess && !session.authorization(owner), 'Expected offline local access only');
  const set = (delivery: OutboxDelivery) => writer.updateOutbox(() => ({ result: undefined,
    delivery: [{ operationId: id, updatedAt: 101, value: delivery }] }));
  return { id, writer, session, select, savedAccess, set };
}

const checks: Check[] = [
  ['History delivery, local totals and no mutations', async (context) => {
    const { id, writer, session, savedAccess, set } = await setup(context);
    const reader = await context.driver.openExisting(context.name, owner);
    assert(reader, 'Cannot reopen durable snapshot');
    const query = new WorkoutHistoryQuery(session, savedAccess, reader, async () => new Set());
    const remote = { revision: 1, label: 'fixture' };
    const states: OutboxDelivery[] = [
      { state: 'pending', attempts: 0 }, { state: 'in_flight', attempts: 1, leaseUntil: 110 },
      { state: 'retry_wait', attempts: 1, retryAt: 120 }, { state: 'needs_auth', attempts: 1 },
      { state: 'conflict', attempts: 1, remote }, { state: 'unknown_outcome', attempts: 1, reason: 'transport' },
      { state: 'blocked', attempts: 1, reason: 'reference_or_access' }, ack(id),
      { state: 'workout_exists', attempts: 1, summary: { ...receipt(id), duration_seconds: 999 } },
      { state: 'cancelled', attempts: 1, remote },
    ];
    try {
      for (const delivery of states) {
        if (delivery.state !== 'pending') await set(delivery);
        const before = JSON.stringify([await writer.getOperation(id), await writer.listWorkouts()]);
        const rows = await query.list();
        assert(rows?.length === 1, 'Active workout leaked or finished workout omitted');
        const [row] = rows;
        assert(row.sessionId === id && row.delivery === delivery.state && row.integrity === 'ok', `Wrong view for ${delivery.state}`);
        assert(row.localDate === '2026-01-01' && row.finishedAt === draft(id).finished_at && row.programId === draft(id).program_id
          && row.dayId === draft(id).day_id && row.totals?.reps === 5 && row.totals.sets === 1
          && row.totals.completedExercises === 1 && row.totals.durationSeconds === 112, 'Local data was lost or replaced by receipt');
        assert(row.programInLocalCatalog === 'unknown', 'Core history must not depend on a catalog');
        const hint = (await query.withCatalog(rows))?.[0];
        assert(hint?.programInLocalCatalog === 'missing' && hint.delivery === row.delivery, 'Catalog hint changed delivery');
        if (delivery.state === 'acked') {
          const expected = receipt(id);
          assert(row.server?.seqNumber === expected.seq_number && row.server.finishedAt === expected.finished_at
            && row.server.durationSeconds === expected.duration_seconds && row.server.avgRestSeconds === null
            && JSON.stringify(row.server.exercises) === JSON.stringify(expected.exercises), 'Incomplete confirmed summary');
        } else assert(row.server === undefined, 'Unconfirmed workout exposed server statistics');
        assert(JSON.stringify([await writer.getOperation(id), await writer.listWorkouts()]) === before, 'Query changed durable state');
      }
      await rejects(reader.updateOutbox(() => ({ result: undefined })));
    } finally { await reader.close(); session.dispose(); }
  }],
  ['History missing command and inconsistent receipt', async (context) => {
    const { name, driver, open } = context;
    const { id, writer, session, savedAccess, set } = await setup(context);
    const query = new WorkoutHistoryQuery(session, savedAccess, writer);
    try {
      for (const invalid of [
        { ...receipt(id), session_id: uuid(3) }, { ...receipt(id), seq_number: 0 },
        { ...receipt(id), duration_seconds: 111 }, { ...receipt(id), finished_at: draft(id).started_at },
        { ...receipt(id), finished_at: '2026/01/02 01:01:52.200 GMT' },
        { ...receipt(id), avg_rest_seconds: -1 }, { ...receipt(id), exercises: Array(1) },
        { ...receipt(id), exercises: [{ ...receipt(id).exercises[0], avg: { value: NaN, delta: 0 } }] },
        { ...receipt(id), exercises: [{ ...receipt(id).exercises[0], avg: { value: 31, delta: null } }] },
        { ...receipt(id), exercises: [{ ...receipt(id).exercises[0], min: { value: -1, delta: -2 } }] },
        { ...receipt(id), exercises: [{ ...receipt(id).exercises[0], max: { value: 2001, delta: 2 } }] },
      ]) {
        await set({ state: 'acked', attempts: 1, evidence: 'workout_created', receipt: invalid });
        const row = (await query.list())?.[0];
        assert(row?.integrity === 'invalid_receipt' && row.delivery === null && !row.server, 'Inconsistent receipt shown as ACK');
        assert(row.localDate === draft(id).local_date && row.totals?.reps === 5, 'Invalid receipt replaced local results');
      }
      await set({ state: 'workout_exists', attempts: 1, summary: receipt(uuid(3)) });
      assert((await query.list())?.[0].integrity === 'invalid_receipt', 'Wrong UUID on 200 accepted');
      await set({ state: 'acked', attempts: 1, receipt: receipt(id) });
      const legacy = (await query.list())?.[0];
      assert(legacy?.delivery === 'workout_exists' && !legacy.server, 'Legacy ACK promoted to 201');
      await set(ack(id));
      const mismatched = new WorkoutHistoryQuery(session, savedAccess, {
        owner: writer.owner,
        readFinishedWorkoutSnapshot: async () => (await writer.readFinishedWorkoutSnapshot()).map((row) => ({
          ...row, operation: { ...row.operation!, payload: { ...draft(id), sets: [{ ...draft(id).sets[0], reps: 6 }] } },
        })),
      });
      const mismatch = (await mismatched.list())?.[0];
      assert(mismatch?.integrity === 'invalid_operation' && mismatch.delivery === null && !mismatch.server,
        'ACK retained after a mismatch in nested command payload');
      const unrelated = await open(other);
      await unrelated.transact([{ kind: 'start-workout', workout: { state: 'active', draft: draft(id) } },
        { kind: 'finish-workout', payload: draft(id), queuedAt: 100 }]);
      await driver.removeOperation(name, owner, id);
      const missing = (await query.list())?.[0];
      assert(missing?.integrity === 'missing_operation' && missing.delivery === null, 'Missing command not detected or linked to other owner');
    } finally { session.dispose(); }
  }],
  ['History snapshot during concurrent ACK', async (context) => {
    const { id, session, savedAccess, writer } = await setup(context);
    const reader = await context.driver.openExisting(context.name, owner);
    assert(reader, 'Expected history connection');
    const query = new WorkoutHistoryQuery(session, savedAccess, reader);
    try {
      await context.driver.raceAck(context.name, owner, id, ack(id), async () => {
        assert((await query.list())?.[0].delivery === 'pending', 'Read an ACK outside its committed snapshot');
      });
      const after = await query.list();
      assert(after?.length === 1 && after[0].sessionId === id && after[0].delivery === 'acked'
        && after[0].server.seqNumber === 205, 'ACK duplicated or replaced the wrong workout');
      // Same program, day, finish instant and receipt number; only the UUID differs.
      const second = draft(uuid(3));
      await writer.transact([{ kind: 'start-workout', workout: { state: 'active', draft: second } },
        { kind: 'finish-workout', payload: second, queuedAt: 100 }]);
      await writer.updateOutbox(() => ({ result: undefined, delivery: [{ operationId: second.id,
        updatedAt: 102, value: ack(second.id) }] }));
      const both = await query.list();
      assert(both?.length === 2 && both[0].sessionId === id && both[1].sessionId === second.id,
        'Different UUIDs merged or UUID tie-break lost');
    } finally { await reader.close(); session.dispose(); }
  }],
  ['History owner, origin and retired session results', async (context) => {
    const { writer, session, savedAccess, select } = await setup(context);
    const stale = new WorkoutHistoryQuery(session, savedAccess, writer);
    const { session: wrongOrigin } = await sessionWithLocal(owner, 'http://127.0.0.1:9999');
    assert(!wrongOrigin.snapshot().local, 'Different API environment restored the old selection');
    wrongOrigin.dispose();
    try {
      const late = new WorkoutHistoryQuery(session, savedAccess, {
        owner: writer.owner,
        readFinishedWorkoutSnapshot: async () => {
          const rows = await writer.readFinishedWorkoutSnapshot();
          await session.logout();
          select(other);
          await session.bootstrap(false);
          assert(session.openLocal(), 'Second owner must have local access');
          return rows;
        },
      });
      assert(await late.list() === undefined && await stale.list() === undefined, 'Retired result published following account switch');
      const access = session.snapshot().local;
      assert(access, 'Missing new generation');
      const empty = new WorkoutHistoryQuery(session, access, await context.open(other));
      assert((await empty.list())?.length === 0, 'Previous owner visible');
      assert(await new WorkoutHistoryQuery(session, access, writer).list() === undefined, 'Cross-owner storage handle accepted');
      await session.bootstrap(false);
      assert(session.openLocal() && await empty.list() === undefined, 'Previous generation accepted with identical owner');
    } finally { session.dispose(); }
  }],
];

export const runHistoryContract = (driver: StorageTestDriver) => runChecks(driver, checks);
