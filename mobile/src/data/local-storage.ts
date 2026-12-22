import { sameStorageOwner, type StorageOwner } from '../domain/identity';
import { validTrainerSubject, validWorkoutBooking, type LocalWorkout, type TrainerSubject, type WorkoutBooking, type WorkoutFinishSnapshot, type WorkoutReceipt } from '../domain/personal-workout';
import type { DraftEdit, OfflineAdmission, OfflineDraft } from '../domain/offline-workout';
import type { ProgramDay } from '../domain/program';

export { sameStorageOwner } from '../domain/identity';
export type { StorageOwner } from '../domain/identity';
export type { LocalWorkout, PersonalFinish } from '../domain/personal-workout';

export const STORAGE_SCHEMA_VERSION = 4;
export const OUTBOX_SCHEMA_VERSION = 1;
export const WORKOUT_OUTBOX_SCHEMA_VERSION = 2;
export const TRAINER_WORKOUT_OUTBOX_SCHEMA_VERSION = 3;
export const BOOKED_WORKOUT_OUTBOX_SCHEMA_VERSION = 4;
export function workoutVersion(payload: Pick<WorkoutFinishSnapshot, 'subject' | 'calendar_event'>) {
  return payload.calendar_event ? BOOKED_WORKOUT_OUTBOX_SCHEMA_VERSION
    : payload.subject ? TRAINER_WORKOUT_OUTBOX_SCHEMA_VERSION : WORKOUT_OUTBOX_SCHEMA_VERSION;
}

export function validWorkoutVersion(payload: unknown, version: number) {
  if (!payload || typeof payload !== 'object' || 'client_id' in payload || 'expected_client_user_id' in payload) return false;
  if ('subject' in payload && !validTrainerSubject(payload.subject)) return false;
  if ('calendar_event' in payload) return version === BOOKED_WORKOUT_OUTBOX_SCHEMA_VERSION && validWorkoutBooking(payload.calendar_event);
  return version === ('subject' in payload ? TRAINER_WORKOUT_OUTBOX_SCHEMA_VERSION : WORKOUT_OUTBOX_SCHEMA_VERSION);
}

/** Synthetic fixture, not a workout, measurement or API DTO. */
export interface DiagnosticRecord {
  readonly entityId: string;
  readonly label: string;
  readonly updatedAt: number;
}

export interface RevisionSnapshot {
  readonly revision: number;
  readonly label: string;
}

interface CommandFields {
  readonly operationId: string;
  readonly entityId: string;
  /** Operation IDs in the same owner scope. Each requires a durable ACK. */
  readonly dependencies: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface NewOutboxOperation extends CommandFields {
  readonly kind?: undefined;
  readonly payload: { readonly label: string };
  /** Omitted only for a synthetic create (expected revision 0). */
  readonly base?: RevisionSnapshot;
  /** 'safe' requires deduplication of the same request, including after an ambiguous outcome. */
  readonly replay?: 'safe' | 'never';
}

export interface NewWorkoutOperation extends CommandFields {
  readonly kind: 'workout-finish';
  readonly payload: WorkoutFinishSnapshot;
  readonly replay: 'safe';
}

export type OutboxDelivery = { readonly attempts: number } & (
  | { readonly state: 'pending' | 'needs_auth' }
  | { readonly state: 'in_flight'; readonly leaseUntil: number }
  | { readonly state: 'retry_wait'; readonly retryAt: number }
  | { readonly state: 'conflict'; readonly remote: RevisionSnapshot }
  | { readonly state: 'unknown_outcome'; readonly reason: 'transport' | 'lease_expired' }
  | { readonly state: 'blocked'; readonly reason: 'dependency' | 'business' | 'rejected' | 'retry_not_allowed' | 'access_denied' | 'reference_or_access' | 'subject_conflict' | 'calendar_conflict' }
  | { readonly state: 'acked'; readonly receipt: RevisionSnapshot | WorkoutReceipt; readonly evidence?: 'workout_created' }
  /** An authorized 200 found this UUID, but did not attest to the submitted payload. */
  | { readonly state: 'workout_exists'; readonly summary: WorkoutReceipt }
  | { readonly state: 'cancelled'; readonly remote: RevisionSnapshot; readonly replacementId?: string }
);

export type OutboxOperation = {
  readonly owner: StorageOwner;
  readonly sequence: number;
  readonly replay: NonNullable<NewOutboxOperation['replay']>;
  readonly delivery: OutboxDelivery;
} & (
  | (NewOutboxOperation & { readonly schemaVersion: typeof OUTBOX_SCHEMA_VERSION })
  | (NewWorkoutOperation & { readonly schemaVersion: typeof WORKOUT_OUTBOX_SCHEMA_VERSION | typeof TRAINER_WORKOUT_OUTBOX_SCHEMA_VERSION | typeof BOOKED_WORKOUT_OUTBOX_SCHEMA_VERSION })
);

export type WorkoutOperation = Extract<OutboxOperation, { kind: 'workout-finish' }>;

/** The finish flow generates random v4 IDs. Their format is a scope check, not
 * proof the UUID was unused. Replaying the frozen personal command cannot insert a duplicate. */
export function canReplayWorkout(op: WorkoutOperation, owner: StorageOwner): boolean {
  const { payload } = op;
  return op.kind === 'workout-finish' && sameStorageOwner(op.owner, owner) && op.replay === 'safe'
    && validWorkoutVersion(payload, op.schemaVersion) && typeof payload?.id === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(payload.id)
    && op.operationId === payload.id && op.entityId === payload.id
    && Array.isArray(payload.exercises) && Array.isArray(payload.sets);
}

export const initialDelivery: OutboxDelivery = Object.freeze({ state: 'pending', attempts: 0 });

export type LocalWrite =
  | { readonly kind: 'put-record'; readonly record: DiagnosticRecord }
  | { readonly kind: 'append-outbox'; readonly operation: NewOutboxOperation }
  | { readonly kind: 'start-workout'; readonly workout: Extract<LocalWorkout, { state: 'active' }> }
  /** Persists the finished record and appends its one immutable command together. */
  | { readonly kind: 'finish-workout'; readonly payload: WorkoutFinishSnapshot; readonly queuedAt: number };

export type PilotWrite =
  | { kind: 'start'; id: string; programId: string; dayId: string; expectedRevision: 0;
      day?: ProgramDay; snapshotId?: string; proof?: OfflineAdmission; problem?: string; subject?: TrainerSubject; booking?: WorkoutBooking }
  | ({ id: string; expectedRevision: number; subject?: TrainerSubject } & (
    | { kind: 'edit'; edit: DraftEdit }
    | { kind: 'discard' | 'finish' }
  ));

export type PilotResult = { state: 'active'; draft: OfflineDraft } | { state: 'discarded' | 'finished'; subject?: TrainerSubject };

/** Decoded v3-compatible fields, before delivery compatibility/validation. Receipts are
 * stored inside delivery, not in a separate store. Null means an unreadable
 * command; undefined means the owner/UUID join found none. */
export interface FinishedWorkoutSnapshotRow {
  readonly sessionId: string;
  readonly draft: unknown;
  readonly operation?: {
    readonly operationId: string;
    readonly entityId: string;
    readonly kind: unknown;
    readonly schemaVersion: number;
    readonly payload: unknown;
    readonly delivery: unknown;
  } | null;
}

export interface OutboxUpdate<T> {
  readonly result: T;
  readonly delivery?: readonly {
    readonly operationId: string;
    readonly updatedAt: number;
    readonly value: OutboxDelivery;
  }[];
  readonly writes?: readonly LocalWrite[];
}

/** One closing/opening lifecycle and one owner per handle. No per-call owner overrides. */
export interface LocalStorage {
  readonly owner: StorageOwner;
  /** A read-only history handle may still be attached to an unmigrated v3 DB. */
  readonly schemaVersion: typeof STORAGE_SCHEMA_VERSION | 3;
  close(): Promise<void>;
  getRecord(entityId: string): Promise<DiagnosticRecord | undefined>;
  listRecords(): Promise<readonly DiagnosticRecord[]>;
  getWorkout(id: string): Promise<LocalWorkout | undefined>;
  listWorkouts(): Promise<readonly LocalWorkout[]>;
  readPilotDraft(): Promise<OfflineDraft | undefined>;
  listPilotDrafts(): Promise<readonly OfflineDraft[]>;
  readFinishedPilotDraft(id: string): Promise<OfflineDraft | undefined>;
  writePilot(command: PilotWrite, current: () => boolean, now: () => number): Promise<PilotResult>;
  /** One read-only snapshot of finished workouts and their owner/UUID-linked command and receipt. */
  readFinishedWorkoutSnapshot(): Promise<readonly FinishedWorkoutSnapshotRow[]>;
  getOperation(operationId: string): Promise<OutboxOperation | undefined>;
  /** Ascending durable insertion order, independent of the device clock. */
  listPending(): Promise<readonly OutboxOperation[]>;
  /** All writes commit together. Duplicate operation IDs reject the entire batch. */
  transact(writes: readonly LocalWrite[]): Promise<void>;
  /** Internal sync port: read-plan-write under a single writer transaction. The planner is
   * synchronous, with no I/O; only delivery metadata of existing commands can be updated.
   * Resolves only after commit. The input queue is in durable insertion order.
   */
  updateOutbox<T>(plan: (queue: readonly OutboxOperation[]) => OutboxUpdate<T>): Promise<T>;
}

export type OpenLocalStorage = (name: string, owner: StorageOwner) => Promise<LocalStorage>;

export class UnsupportedStorageSchemaError extends Error {
  constructor() {
    super(`Local database is incompatible with storage schema v${STORAGE_SCHEMA_VERSION}`);
    this.name = 'UnsupportedStorageSchemaError';
  }
}

export async function commitLocalChange(
  storage: LocalStorage,
  record: DiagnosticRecord,
  operation: NewOutboxOperation,
): Promise<void> {
  if (record.entityId !== operation.entityId) throw new Error('Entity IDs must match');
  await storage.transact([
    { kind: 'put-record', record },
    { kind: 'append-outbox', operation },
  ]);
}
