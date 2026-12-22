import type { LocalStorage, PilotResult, PilotWrite, StorageOwner } from '../../src/data/local-storage';
import { editDraft, nextDropPart, offlineStartTTL, type DraftEdit, type OfflineAdmission, type OfflineDraft } from '../../src/domain/offline-workout';
import type { ProgramDay } from '../../src/domain/program';
import { restDurationMs, restRemaining } from '../../src/domain/rest-timer';
import { assert, type StorageTestDriver } from './contract';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const owner = { apiEnvironment: 'http://127.0.0.1:8114', userId: uid(1) };
const noon = new Date(2026, 0, 10, 23, 59, 0).getTime();
const variant = (n: number, order: number) => ({ id: uid(n), exerciseId: null, name: `Custom ${n}`, sets: 1, reps: 8, order });
const day: ProgramDay = { id: uid(3), name: 'Day', position: 0, slots: [
  { id: uid(4), position: 0, kind: 'exercise', variants: [variant(5, 0), variant(6, 1)] },
  { id: uid(7), position: 1, kind: 'drop_set', variants: [variant(8, 0), variant(9, 1)] },
] };
const proof: OfflineAdmission = { version: 1, source: 'owner-programs-detail-entitlements/v1', owner,
  programId: uid(2), snapshotId: uid(10), programUpdatedAt: new Date(noon).toISOString(), serverTime: new Date(noon).toISOString(),
  checkedAt: noon, observedAt: noon + 10, expiresAt: noon + offlineStartTTL, rule: 'free_selection' };
const start = (n: number): Extract<PilotWrite, { kind: 'start' }> => ({
  kind: 'start', expectedRevision: 0, id: uid(n), programId: proof.programId, dayId: day.id, day, proof, snapshotId: proof.snapshotId,
});
const always = () => true;
const clock = () => noon + 50;
function draft(result: PilotResult) { assert(result.state === 'active', 'Expected active draft'); return result.draft; }
const edit = (row: OfflineDraft, slot: number, variantId: number, setId: number): PilotWrite => ({
  kind: 'edit', id: row.id, expectedRevision: row.revision, edit: { kind: 'record', set: { id: uid(setId),
    slotId: uid(slot), variantId: uid(variantId), performedAt: new Date(noon + 65_000).toISOString(), weight: 12.5, reps: 4 } },
});
const change = (row: OfflineDraft, edit: DraftEdit): PilotWrite => ({ kind: 'edit', id: row.id, expectedRevision: row.revision, edit });
const finish = (row: OfflineDraft): PilotWrite => ({ kind: 'finish', id: row.id, expectedRevision: row.revision });
async function rejects(work: Promise<unknown>, reason: string) {
  try { await work; }
  catch (error) { assert(String(error).includes(reason), `Expected ${reason}, got ${String(error)}`); return; }
  throw new Error(`Expected ${reason}`);
}

export async function runPilotContract(driver: StorageTestDriver) {
  const outcomes: { name: string; error?: string }[] = [];
  async function check(name: string, test: (write: LocalStorage, open: (scope?: StorageOwner) => Promise<LocalStorage>, db: string) => Promise<void>) {
    const db = `pilot-contract-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const handles: LocalStorage[] = [];
    const open = async (scope = owner) => {
      const handle = await driver.open(db, scope);
      handles.push(handle);
      return handle;
    };
    try { await test(await open(), open, db); outcomes.push({ name }); }
    catch (error) { outcomes.push({ name, error: String(error) }); }
    finally { await Promise.all(handles.map((h) => h.close())); await driver.removeFixture(db); }
  }
  await check('Admission, scope, rollback and TTL bounds', async (writer) => {
    await rejects(writer.writePilot({ ...start(100), proof: undefined }, always, clock), 'no-admission');
    await rejects(writer.writePilot({ ...start(100), snapshotId: uid(900) }, always, clock), 'no-admission');
    await rejects(writer.writePilot(start(100), always, () => noon + 9), 'clock-rollback');
    await rejects(writer.writePilot(start(100), always, () => noon + offlineStartTTL), 'expired');
    await rejects(writer.writePilot(start(100), () => false, clock), 'local-access-closed');
    let scopeChecks = 0;
    await rejects(writer.writePilot(start(100), () => ++scopeChecks < 3, clock), 'local-access-closed');
    assert(!await writer.readPilotDraft(), 'Denied/retired start wrote a draft');
  });
  await check('Two connections, revision CAS, owner and origin isolation', async (writer, open) => {
    const other = await open();
    const [a, b] = (await Promise.all([writer.writePilot(start(100), always, clock), other.writePilot(start(101), always, clock)])).map(draft);
    assert(a!.id === b!.id && a!.revision === 1, 'Parallel starts diverged');
    await rejects(other.writePilot({ ...start(103), dayId: uid(89) }, always, clock), 'different-active-workout');
    assert(!await (await open({ ...owner, userId: uid(99) })).readPilotDraft(), 'Cross-user draft');
    assert(!await (await open({ ...owner, apiEnvironment: 'http://127.0.0.1:8115' })).readPilotDraft(), 'Cross-origin draft');
    const changed = draft(await writer.writePilot({ kind: 'edit', id: a!.id, expectedRevision: a!.revision,
      edit: { kind: 'choose', slotId: uid(4), variantId: uid(6) } }, always, clock));
    const edited = draft(await other.writePilot(edit(changed, 4, 6, 200), always, clock));
    await rejects(writer.writePilot(edit(changed, 4, 6, 201), always, clock), 'stale-revision');
    assert((await writer.readPilotDraft())?.revision === edited.revision && (await writer.listPending()).length === 0, 'Stale update or start appended outbox');
  });
  await check('Switching variants never relabels recorded sets', async (writer, open) => {
    const row = draft(await writer.writePilot(start(100), always, clock));
    const first = draft(await writer.writePilot(edit(row, 4, 5, 200), always, clock));
    await writer.writePilot(change(first, { kind: 'choose', slotId: uid(4), variantId: uid(6) }), always, clock);
    await writer.close();
    const reopened = await open();
    const switched = (await reopened.readPilotDraft())!;
    const second = draft(await reopened.writePilot(edit(switched, 4, 6, 201), always, clock));
    await reopened.writePilot(finish(second), always, clock);
    const [result] = await reopened.listPending();
    assert(result?.kind === 'workout-finish' && result.payload.sets.map((set) => set.variant_id).join() === [5, 6].map(uid).join()
      && result.payload.exercises[0]?.chosen_variant_id === uid(6), 'Variant change relabelled past sets');
  });
  await check('Independent actor/subject drafts, CAS and immutable delivery', async (writer, open) => {
    const a = { kind: 'trainer-client', cardId: uid(41), accountId: uid(51) } as const;
    const b = { kind: 'trainer-client', cardId: uid(42), accountId: null } as const;
    const self = draft(await writer.writePilot(start(100), always, clock));
    const rival = await open();
    const others = await Promise.all([writer.writePilot({ ...start(101), subject: a }, always, clock),
      rival.writePilot({ ...start(102), subject: b }, always, clock)]);
    const [one, two] = others.map(draft);
    assert(one && two && one.id !== two.id, 'Distinct subjects reused a draft');
    await rejects(writer.writePilot({ ...edit(one, 4, 5, 201), subject: b } as PilotWrite, always, clock), 'stale-revision');
    const [oneRecorded, twoRecorded, selfRecorded] = (await Promise.all([
      writer.writePilot({ ...edit(one, 4, 5, 201), subject: a } as PilotWrite, always, clock),
      rival.writePilot({ ...edit(two, 4, 5, 202), subject: b } as PilotWrite, always, clock),
      writer.writePilot(edit(self, 4, 5, 200), always, clock),
    ])).map(draft);
    await writer.close();
    const reopened = await open();
    const entries = await reopened.listPilotDrafts();
    assert(entries.map((d) => d.id).join() === [self.id, one.id, two.id].join(), 'Relaunch lost a draft');
    assert((await (await open({ ...owner, userId: uid(99) })).listPilotDrafts()).length === 0, 'Draft crossed owners');
    await rejects(reopened.writePilot({ ...finish(one), subject: a } as PilotWrite, always, clock), 'stale-revision');
    const finishOne = { ...finish(oneRecorded!), subject: a } as PilotWrite;
    await reopened.writePilot(finishOne, always, clock);
    await reopened.writePilot(finishOne, always, clock);
    assert((await reopened.listPilotDrafts()).length === 2, 'Finish retired another draft');
    await reopened.writePilot(finish(selfRecorded!), always, clock);
    const next = await reopened.listPilotDrafts();
    assert(next.length === 1 && next[0]?.id === twoRecorded?.id && next[0]?.slots[0]?.sets[0]?.id === uid(202), 'Another participant lost its sets');
    const pending = await reopened.listPending();
    assert(pending.length === 2 && pending[0]?.kind === 'workout-finish' && pending[0].schemaVersion === 3
      && pending[0].payload.subject?.cardId === a.cardId && pending[0].payload.sets[0]?.id === uid(201)
      && pending[1]?.kind === 'workout-finish' && pending[1].schemaVersion === 2 && !pending[1].payload.subject,
      'Outbox combined participants or duplicated finish');
  });
  await check('Reopen, actual sets, partial drop set and midnight finish', async (writer, open) => {
    const row = draft(await writer.writePilot(start(100), always, clock));
    const first = draft(await writer.writePilot(edit(row, 4, 5, 200), always, clock));
    const drop = draft(await writer.writePilot(edit(first, 7, 8, 201), always, clock));
    assert(!drop.slots[1]?.completed, 'Half a round counted as complete');
    await writer.close();
    const reopened = await open();
    const saved = await reopened.readPilotDraft();
    assert(saved?.slots[1]?.sets[0]?.id === uid(201) && saved.day.slots[1]?.variants[0]?.exerciseId === null, 'Snapshot or performed set lost');
    await rejects(reopened.writePilot(edit(saved, 7, 8, 202), always, clock), 'invalid-set');
    const complete = draft(await reopened.writePilot(edit(saved, 7, 9, 202), always, clock));
    assert(complete.slots[1]?.completed, 'Full round did not complete');
    const at = () => noon + 2 * offlineStartTTL;
    await reopened.writePilot(finish(complete), always, at);
    await reopened.writePilot(finish(complete), always, at);
    const [op] = await reopened.listPending();
    assert(op?.kind === 'workout-finish' && op.payload.sets.map((s) => s.id).join() === [200, 201, 202].map(uid).join(), 'Set identity or order lost');
    assert(Object.keys(op.payload).sort().join() === 'day_id,exercises,finished_at,id,local_date,program_id,sets,started_at', 'Unexpected DTO fields');
    assert(op.payload.local_date === '2026-01-10' && op.payload.started_at === row.startedAt, 'Finish changed start date/time');
    assert(!(await reopened.readPilotDraft()) && (await reopened.listPending()).length === 1, 'Finish not atomic/idempotent');
  });
  await check('Set edits, partial rounds, durable deadline and frozen finish', async (writer, open) => {
    const row = draft(await writer.writePilot(start(100), always, clock));
    const first = draft(await writer.writePilot(edit(row, 7, 8, 201), always, clock));
    const pair = draft(await writer.writePilot(edit(first, 7, 9, 202), always, clock));
    const update = { kind: 'update-set', slotId: uid(7), setId: uid(202), reps: 9, weight: 8 } as const;
    const remove = { kind: 'delete-set', slotId: uid(7), setId: uid(201) } as const;
    // Pre-5.12 v1 pairs had no round IDs. Removing part 1 must leave part 2 as a partial round.
    const legacy = { ...pair, slots: pair.slots.map((slot) => ({ ...slot,
      sets: slot.sets.map(({ dropRoundId: _legacy, ...set }) => set) })) };
    const legacyPartial = editDraft(legacy, remove, clock());
    assert(legacyPartial.slots[1]?.sets[0]?.id === uid(202) && !legacyPartial.slots[1]?.completed
      && nextDropPart(day.slots[1]!, legacyPartial.slots[1]!.sets).variant?.id === uid(8), 'Legacy drop pair was shifted');

    const edited = draft(await writer.writePilot(change(pair, update), always, clock));
    await rejects(writer.writePilot(change(pair, remove), always, clock), 'stale-revision');
    const remaining = draft(await writer.writePilot(change(edited, remove), always, clock));
    const set = remaining.slots[1]?.sets[0];
    assert(set?.id === uid(202) && set.performedAt === pair.slots[1]?.sets[1]?.performedAt
      && set.variantId === uid(9) && set.reps === 9 && set.weight === 8 && !remaining.slots[1]?.completed, 'Deletion or edit changed identity/completion');

    const running = draft(await writer.writePilot(change(remaining, { kind: 'rest-timer', action: 'start' }), always, clock));
    await writer.close();
    const reader = await open();
    const resumed = await reader.readPilotDraft();
    assert(resumed?.restTimer?.kind === 'running' && resumed.restTimer.deadline === clock() + restDurationMs, 'Deadline lost on reopen');
    assert(restRemaining(resumed.restTimer, clock() + restDurationMs + 1) === 0, 'Deadline requires ticks');
    const paused = draft(await reader.writePilot(change(running, { kind: 'rest-timer', action: 'pause' }), always, () => clock() + 5_000));
    assert(paused.restTimer?.kind === 'paused' && restRemaining(paused.restTimer, clock() + restDurationMs) === restDurationMs - 5_000, 'Pause is not durable state');
    const restartAt = clock() + 10_000;
    const restarted = draft(await reader.writePilot(change(paused, { kind: 'rest-timer', action: 'start' }), always, () => restartAt));
    assert(restRemaining(restarted.restTimer, restartAt) === restDurationMs - 5_000, 'Resume reset the remaining time');
    const rolledBack = restartAt - 1_000;
    assert(restRemaining(restarted.restTimer, rolledBack) === 0, 'Clock rollback before resume extended the timer');
    const expired = draft(await reader.writePilot(change(restarted, { kind: 'rest-timer', action: 'pause' }), always, () => rolledBack));
    assert(expired.restTimer?.kind === 'paused' && expired.restTimer.remainingMs === 0, 'Pause persisted untrusted time after rollback');
    assert(!await (await open({ ...owner, userId: uid(99) })).readPilotDraft(), 'Timer leaked to another owner');
    await reader.writePilot(finish(expired), always, () => clock() + restDurationMs);
    const before = await reader.getOperation(expired.id);
    await rejects(reader.writePilot(change(expired, update), always, clock), 'stale-revision');
    await rejects(reader.writePilot(change(expired, remove), always, clock), 'stale-revision');
    await rejects(reader.writePilot(change(expired, { kind: 'rest-timer', action: 'reset' }), always, clock), 'stale-revision');
    assert(before?.kind === 'workout-finish' && before.payload.sets.length === 1 && before.payload.sets[0]?.id === uid(202)
      && Object.keys(before.payload.sets[0]).sort().join() === 'id,performed_at,reps,slot_id,variant_id,weight'
      && !Object.hasOwn(before.payload, 'restTimer') && JSON.stringify(before) === JSON.stringify(await reader.getOperation(paused.id)), 'Finish payload mutated');
  });
  await check('Update vs finish and discard vs finish', async (writer, open) => {
    const other = await open();
    for (const type of ['edit', 'discard'] as const) {
      const row = draft(await writer.writePilot(start(type === 'edit' ? 100 : 101), always, clock));
      const saved = draft(await writer.writePilot(edit(row, 4, 5, 200), always, clock));
      const contender: PilotWrite = type === 'edit' ? edit(saved, 7, 8, 201)
        : { kind: 'discard', id: saved.id, expectedRevision: saved.revision };
      // Exercise both orderings; the writer transaction determines the winner.
      const finishing = () => writer.writePilot(finish(saved), always, clock);
      const changing = () => other.writePilot(contender, always, clock);
      const [first, second] = type === 'edit' ? await Promise.allSettled([finishing(), changing()])
        : (await Promise.allSettled([changing(), finishing()])).reverse();
      assert((first.status === 'fulfilled') !== (second.status === 'fulfilled'), 'CAS race did not have exactly one winner');
      const rejected = first.status === 'rejected' ? first : second.status === 'rejected' ? second : undefined;
      assert(String(rejected?.reason).includes('stale-revision'), `Unexpected race error: ${String(rejected?.reason)}`);
      if (first.status === 'fulfilled') assert(await writer.getOperation(saved.id), 'Winning finish lost outbox');
      else assert(!await writer.getOperation(saved.id), 'Losing finish leaked outbox');
      const active = await writer.readPilotDraft();
      if (active) await writer.writePilot({ kind: 'discard', id: active.id, expectedRevision: active.revision }, always, clock);
    }
  });
  await check('Legacy writer compatibility, commit rollback and finish retry', async (writer, open, name) => {
    const diagnostic = { id: uid(301), program_id: proof.programId, day_id: day.id, started_at: new Date(noon).toISOString(), exercises: [], sets: [] };
    const legacy: Parameters<LocalStorage['transact']>[0] = [{ kind: 'start-workout', workout: { state: 'active', draft: diagnostic } }];
    await writer.transact(legacy);
    await rejects(writer.writePilot(start(100), always, clock), 'legacy-active-workout');
    await writer.transact([{ kind: 'finish-workout', payload: { ...diagnostic, finished_at: diagnostic.started_at }, queuedAt: noon }]);
    const row = draft(await writer.writePilot(start(100), always, clock));
    let legacyBlocked = false;
    try { await writer.transact([{ kind: 'start-workout', workout: { state: 'active', draft: { ...diagnostic, id: uid(302) } } }]); }
    catch { legacyBlocked = true; }
    assert(legacyBlocked && !await writer.getWorkout(uid(302)), 'Legacy writer bypassed pilot');
    const saved = draft(await writer.writePilot(edit(row, 7, 8, 201), always, clock));
    await driver.withCommitFailure(name, async () => { await writer.writePilot(finish(saved), always, clock); });
    const reader = await open();
    const kept = await reader.readPilotDraft();
    assert(kept?.revision === saved.revision && kept.slots[1]?.sets[0]?.id === uid(201) && !(await reader.getOperation(saved.id))
      && !(await reader.getWorkout(saved.id)) && (await reader.getWorkout(diagnostic.id))?.state === 'finished', 'Commit failure leaked changes');
    await reader.writePilot(finish(saved), always, clock);
    await writer.writePilot(finish(saved), always, () => clock() + 100);
    const matches = (await reader.listPending()).filter((op) => op.operationId === saved.id);
    const op = matches[0];
    assert(matches.length === 1 && op?.kind === 'workout-finish' && op.createdAt === clock()
      && op.payload.sets[0]?.id === uid(201) && !await reader.readPilotDraft(), 'Retry lost or duplicated the finish');
  });
  await check('V3 migration preserves diagnostics, finished payload and receipt', async (writer, open, name) => {
    const first = { id: uid(301), program_id: proof.programId, day_id: day.id, started_at: new Date(noon).toISOString(), exercises: [], sets: [] };
    const next = { ...first, id: uid(302) };
    await writer.transact([{ kind: 'start-workout', workout: { state: 'active', draft: first } },
      { kind: 'start-workout', workout: { state: 'active', draft: next } }]);
    await writer.transact([{ kind: 'finish-workout', payload: { ...first, finished_at: first.started_at }, queuedAt: noon }]);
    await writer.updateOutbox(() => ({ result: undefined, delivery: [{ operationId: first.id, updatedAt: noon + 1, value: {
      state: 'acked', attempts: 1, evidence: 'workout_created', receipt: { session_id: first.id, seq_number: 3,
        finished_at: first.started_at, duration_seconds: 0, avg_rest_seconds: null, exercises: [] },
    } }] }));
    const before = await writer.readFinishedWorkoutSnapshot();
    await writer.close();
    await driver.asV3(name);
    const reader = await driver.openExisting(name, owner);
    assert(reader?.schemaVersion === 3, 'V3 history unavailable without writer');
    try { assert(JSON.stringify(before) === JSON.stringify(await reader.readFinishedWorkoutSnapshot()), 'V3 read changed'); }
    finally { await reader.close(); }
    const migrated = await open();
    assert(JSON.stringify(before) === JSON.stringify(await migrated.readFinishedWorkoutSnapshot()), 'V4 history changed');
    assert((await migrated.getWorkout(next.id))?.state === 'active' && !await migrated.readPilotDraft(), 'Legacy draft converted');
    await rejects(migrated.writePilot(start(100), always, clock), 'legacy-active-workout');
    await migrated.transact([{ kind: 'finish-workout', payload: { ...next, finished_at: next.started_at }, queuedAt: noon }]);
    await migrated.close();
    const reopened = await open();
    const legacyFinish = await reopened.getOperation(next.id);
    assert(await reopened.getWorkout(next.id).then((row) => row?.state) === 'finished'
      && legacyFinish?.kind === 'workout-finish' && legacyFinish.delivery.state === 'pending'
      && !await reopened.readPilotDraft(), 'Migrated legacy draft could not finish as a diagnostic');
    assert(draft(await reopened.writePilot(start(100), always, clock)).revision === 1, 'Legacy finish left pilot locked');
  });
  return outcomes;
}
