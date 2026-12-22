import {
  initialDelivery,
  OUTBOX_SCHEMA_VERSION,
  workoutVersion, validWorkoutVersion,
  type DiagnosticRecord,
  type LocalWorkout,
  type LocalWrite,
  type OutboxOperation,
  type OutboxUpdate,
  type PilotWrite,
  type PilotResult,
  type RevisionSnapshot,
  type StorageOwner,
} from '../../data/local-storage';
import { sameStorageOwner, uuidPattern } from '../../domain/identity';
import { sameBooking, sameWorkoutSubject, validTrainerSubject, validWorkoutBooking } from '../../domain/personal-workout';
import { admissionProblem, beginDraft, draftFinish, editDraft, type OfflineDraft } from '../../domain/offline-workout';

export function storageName(name: string): string {
  // Only a file/database name; never let callers select a SQLite path or :memory:.
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(name)) throw new Error('Invalid local database name');
  return name;
}

export function storageKey(value: string): string {
  if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('Invalid storage key');
  // Reject unpaired surrogates rather than allowing a lossy conversion in SQLite's UTF-8 keys.
  encodeURIComponent(value);
  return value;
}

export function copyOwner(owner: StorageOwner): StorageOwner {
  return Object.freeze({ apiEnvironment: storageKey(owner.apiEnvironment), userId: storageKey(owner.userId) });
}

type WithoutSequence<T> = T extends OutboxOperation ? Omit<T, 'sequence'> : never;
type PreparedWrite = Extract<LocalWrite, { kind: 'start-workout' }>
  | { kind: 'finish-workout'; workout: Extract<LocalWorkout, { state: 'finished' }> }
  | { kind: 'put-record'; record: DiagnosticRecord }
  | { kind: 'append-outbox'; operation: WithoutSequence<OutboxOperation> };

type StoredOperation = Omit<OutboxOperation, 'schemaVersion'> & { schemaVersion: number; base?: RevisionSnapshot };

export function checkOperationVersion(op: StoredOperation): OutboxOperation {
  if (op.kind === undefined && op.schemaVersion === OUTBOX_SCHEMA_VERSION) return op as OutboxOperation;
  if (op.kind !== 'workout-finish' || !validWorkoutVersion(op.payload, op.schemaVersion)) {
    throw new Error('Unsupported outbox payload version');
  }
  // Step 5.4 stored 200 and 201 as the same ACK. Without status evidence, only
  // the existence of the server session is known. Retain the summary and never resend.
  if (op.delivery.state === 'acked' && op.delivery.evidence !== 'workout_created') {
    const { attempts, receipt } = op.delivery;
    if (!('session_id' in receipt)) throw new Error('Invalid workout receipt');
    return { ...op, delivery: { state: 'workout_exists', attempts, summary: receipt } } as OutboxOperation;
  }
  return op as OutboxOperation;
}

function snapshotDraft<T extends LocalWorkout['draft']>(draft: T): T {
  if (!validWorkoutVersion(draft, workoutVersion(draft)))
    throw new Error('Invalid workout subject');
  return { ...draft, ...(draft.subject && { subject: { ...draft.subject } }),
    ...(draft.calendar_event && { calendar_event: { ...draft.calendar_event } }),
    exercises: draft.exercises.map((row) => ({ ...row })), sets: draft.sets.map((row) => ({ ...row })) };
}

function timestamp(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid timestamp');
  return value;
}

function label(value: string): string {
  if (typeof value !== 'string') throw new Error('Invalid diagnostic label');
  return value;
}

/** Snapshot inputs before either adapter performs asynchronous work. */
export function prepareWrites(owner: StorageOwner, writes: readonly LocalWrite[]): PreparedWrite[] {
  return writes.flatMap<PreparedWrite>((write) => {
    if (write.kind === 'put-record') {
      const { entityId, label: value, updatedAt } = write.record;
      return { kind: write.kind, record: { entityId: storageKey(entityId), label: label(value), updatedAt: timestamp(updatedAt) } };
    }
    if (write.kind === 'start-workout') {
      storageKey(write.workout.draft.id);
      return { kind: write.kind, workout: { state: 'active', draft: snapshotDraft(write.workout.draft) } };
    }
    if (write.kind === 'finish-workout') {
      const payload = snapshotDraft(write.payload);
      const id = storageKey(payload.id);
      const at = timestamp(write.queuedAt);
      return [
        { kind: write.kind, workout: { state: 'finished', draft: payload } },
        { kind: 'append-outbox', operation: { owner, operationId: id, entityId: id, kind: 'workout-finish', payload,
          dependencies: [], createdAt: at, updatedAt: at, delivery: initialDelivery, replay: 'safe',
          schemaVersion: workoutVersion(payload) } },
      ];
    }
    if (write.kind !== 'append-outbox') throw new Error('Unknown local write');
    const { operationId, entityId, dependencies, createdAt, updatedAt, payload, base, replay = 'never' } = write.operation;
    if (replay !== 'safe' && replay !== 'never') throw new Error('Invalid replay policy');
    return { kind: write.kind, operation: { owner, operationId: storageKey(operationId), entityId: storageKey(entityId),
      dependencies: Array.from(dependencies, storageKey), createdAt: timestamp(createdAt), updatedAt: timestamp(updatedAt),
      delivery: initialDelivery, payload: { label: label(payload.label) },
      ...(base && { base: { revision: timestamp(base.revision), label: label(base.label) } }),
      replay, schemaVersion: OUTBOX_SCHEMA_VERSION } };
  });
}

export const activePilotKey = 'active'; // Existing v4 singleton; retained as the personal key.
export const activeClientPrefix = 'active:client:';
export const pilotKey = (subject?: OfflineDraft['subject']) => subject ? activeClientPrefix + subject.cardId : activePilotKey;

// An earlier v4 preview could store one client draft at 'active'. Leave it
// in place until the next CAS write, or move it atomically if self starts first.
export function pilotScope(legacy: OfflineDraft | undefined, scoped: OfflineDraft | undefined, subject?: OfflineDraft['subject']) {
  const key = pilotKey(subject);
  if (!subject) return legacy?.subject
    ? { key, active: undefined, move: legacy }
    : { key, active: legacy, move: undefined };
  const fallback = legacy?.subject?.cardId === subject.cardId ? legacy : undefined;
  if ((scoped && pilotKey(scoped.subject) !== key) || (scoped && fallback)) throw new Error('invalid-draft');
  return { key: fallback ? activePilotKey : key, active: scoped ?? fallback, move: undefined };
}

export function activeDrafts(rows: readonly { key: string; draft: OfflineDraft }[], owner: StorageOwner): OfflineDraft[] {
  const keys = new Set<string>();
  return rows.map(({ key, draft }) => {
    const value = decodePilot(draft, owner)!;
    const scope = pilotKey(value.subject);
    if ((key !== activePilotKey && key !== scope) || keys.has(scope)) throw new Error('invalid-draft');
    keys.add(scope);
    return value;
  });
}

export function requireCurrent(current: () => boolean) {
  if (!current()) throw new Error('local-access-closed');
}

export function copyPilotWrite(command: PilotWrite): PilotWrite {
  const edit = command.kind === 'edit' ? command.edit : undefined;
  if (!uuidPattern.test(command.id) || !Number.isSafeInteger(command.expectedRevision) || command.expectedRevision < 0
      || ('subject' in command && !validTrainerSubject(command.subject))
      || (command.kind === 'start' && 'booking' in command && !validWorkoutBooking(command.booking))
      || (edit?.kind === 'record' && !uuidPattern.test(edit.set.id))
      || ((edit?.kind === 'update-set' || edit?.kind === 'delete-set') && !uuidPattern.test(edit.setId))) {
    throw new Error('invalid-command');
  }
  return JSON.parse(JSON.stringify(command)) as PilotWrite;
}

export function decodePilot(draft: OfflineDraft | undefined, owner: StorageOwner): OfflineDraft | undefined {
  if (draft && (draft.version !== 1 || !sameStorageOwner(draft.owner, owner) || ('subject' in draft && !validTrainerSubject(draft.subject))
      || ('booking' in draft && !validWorkoutBooking(draft.booking)))) throw new Error('invalid-draft');
  return draft;
}

export function planPilot(owner: StorageOwner, command: PilotWrite, active: OfflineDraft | undefined,
  finished: OfflineDraft | undefined, hasLegacyActive: boolean, queue: readonly OutboxOperation[], now: number): {
  result: PilotResult; save?: OfflineDraft; remove?: boolean; finish?: { draft: OfflineDraft; writes: PreparedWrite[] };
} {
  if (command.kind === 'start') {
    if (command.expectedRevision !== 0) throw new Error('stale-revision');
    if (active) {
      if (active.programId !== command.programId || active.dayId !== command.dayId || !sameWorkoutSubject(active.subject, command.subject)
          || !sameBooking(active.booking, command.booking))
        throw new Error('different-active-workout');
      return { result: { state: 'active', draft: active } };
    }
    if (hasLegacyActive) throw new Error('legacy-active-workout');
    const { proof, programId, snapshotId, day } = command;
    const problem = command.problem ?? admissionProblem(proof, owner, programId, snapshotId, now);
    if (problem || !proof) throw new Error(problem ?? 'no-admission');
    if (!day?.slots.length || day.id !== command.dayId) throw new Error('day-unavailable');
    if (queue.some((op) => op.kind === 'workout-finish' && op.payload.program_id === programId
      && sameWorkoutSubject(op.payload.subject, command.subject) && op.updatedAt >= proof.checkedAt && op.delivery.state === 'blocked'
      && (op.delivery.reason === 'access_denied' || op.delivery.reason === 'reference_or_access' || op.delivery.reason === 'business'))) {
      throw new Error('server-denied');
    }
    const draft = beginDraft(owner, command.id, day, proof, now, command.subject, command.booking);
    return { result: { state: 'active', draft }, save: draft };
  }
  if (command.kind === 'finish' && finished?.revision === command.expectedRevision + 1 && sameWorkoutSubject(finished.subject, command.subject))
    return { result: { state: 'finished', ...(finished.subject && { subject: finished.subject }) } };
  if (!active || active.id !== command.id || active.revision !== command.expectedRevision || !sameWorkoutSubject(active.subject, command.subject)) throw new Error('stale-revision');
  if (command.kind === 'edit') {
    const draft = editDraft(active, command.edit, now);
    return { result: { state: 'active', draft }, save: draft };
  }
  if (command.kind === 'discard') return { result: { state: 'discarded', ...(active.subject && { subject: active.subject }) }, remove: true };
  return { result: { state: 'finished', ...(active.subject && { subject: active.subject }) }, remove: true, finish: {
    draft: { ...active, restTimer: undefined, revision: active.revision + 1 },
    writes: prepareWrites(owner, [{ kind: 'finish-workout', payload: draftFinish(active, now), queuedAt: now }]),
  } };
}

function freezeTree(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
}

/** Don't let a planner mutate fields that belong to the immutable request. */
export function planUpdate<T>(queue: OutboxOperation[], plan: (rows: readonly OutboxOperation[]) => OutboxUpdate<T>) {
  for (const op of queue) {
    Object.freeze(op.owner);
    freezeTree(op.payload);
    Object.freeze(op.dependencies);
    if (!op.kind && op.base) Object.freeze(op.base);
    if (op.delivery.state === 'acked') freezeTree(op.delivery.receipt);
    if (op.delivery.state === 'workout_exists') freezeTree(op.delivery.summary);
    if (op.delivery.state === 'conflict' || op.delivery.state === 'cancelled') Object.freeze(op.delivery.remote);
    Object.freeze(op.delivery);
    Object.freeze(op);
  }
  const changes = plan(Object.freeze(queue));
  const byId = new Map(queue.map((op) => [op.operationId, op]));
  const updated = new Set<string>();
  const delivery = (changes.delivery ?? []).map(({ operationId, updatedAt, value }) => {
    const op = byId.get(operationId);
    if (!op || updated.has(operationId)) throw new Error('Invalid outbox update target');
    updated.add(operationId);
    return { ...op, updatedAt: Math.max(op.updatedAt, timestamp(updatedAt)), delivery: value };
  });
  return { ...changes, delivery };
}
