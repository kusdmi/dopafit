import type { OfflineDraft } from '../domain/offline-workout';
import type { ProgramSlot } from '../domain/program';
import type { ExerciseHistorySet } from '../domain/workout-journal';
import { sameStorageOwner, type StorageOwner } from '../domain/identity';
import { performedTotals, sameWorkoutSubject, type TrainerSubject, type WorkoutFinishSnapshot, type WorkoutReceipt } from '../domain/personal-workout';
import { finishDuration, isCreationReceipt, isWorkoutFinish, isWorkoutReceipt, objectFields, sameFinishSnapshot } from '../domain/workout-history';
import { validWorkoutVersion, type FinishedWorkoutSnapshotRow, type LocalStorage,
  type OutboxDelivery } from './local-storage';
import type { LocalAccess, Session } from './session';

type DeliveryState = OutboxDelivery['state'];
export type WorkoutSummaryExport = (content: { title: string; caption: string; lines: string[] }, current: () => boolean) =>
  Promise<'shared' | 'saved' | 'cancelled'>;
type IntegrityError = 'invalid_workout' | 'missing_operation' | 'invalid_operation' | 'invalid_delivery' | 'invalid_receipt';
type HistoryDelivery =
  | { readonly integrity: 'ok'; readonly delivery: 'acked'; readonly server: { readonly seqNumber: number;
      readonly finishedAt: string; readonly durationSeconds: number; readonly avgRestSeconds: number | null;
      readonly exercises: WorkoutReceipt['exercises'] } }
  | { readonly integrity: 'ok'; readonly delivery: Exclude<DeliveryState, 'acked'>; readonly server?: never }
  | { readonly integrity: IntegrityError; readonly delivery: null; readonly server?: never };

export type WorkoutHistoryView = HistoryDelivery & {
  readonly sessionId: string;
  readonly localDate: string | null;
  readonly finishedAt: string | null;
  readonly programId: string | null;
  readonly dayId: string | null;
  readonly totals: (Readonly<ReturnType<typeof performedTotals>> & {
    readonly durationSeconds: number; readonly completedExercises: number;
  }) | null;
  /** Advisory only: no relation to delivery, integrity, or server access. */
  readonly programInLocalCatalog: 'present' | 'missing' | 'unknown';
};

export type FinishedWorkoutReader = Pick<LocalStorage, 'owner' | 'readFinishedWorkoutSnapshot'>;
export type ReadLocalProgramIds = (access: LocalAccess) => Promise<ReadonlySet<string>>;
export type LoadWorkoutHistory = (access: LocalAccess) => Promise<{
  readonly rows: readonly WorkoutHistoryView[];
  readonly withCatalog?: Promise<readonly WorkoutHistoryView[] | undefined>;
} | undefined>;

function integrityError(integrity: IntegrityError): HistoryDelivery { return { integrity, delivery: null }; }

function mapDelivery(row: FinishedWorkoutSnapshotRow, workout: WorkoutFinishSnapshot): HistoryDelivery {
  const op = row.operation;
  if (op === undefined) return integrityError('missing_operation');
  if (!op || op.operationId !== row.sessionId || op.entityId !== row.sessionId || op.kind !== 'workout-finish'
      || !validWorkoutVersion(op.payload, op.schemaVersion) || !sameFinishSnapshot(workout, op.payload)) {
    return integrityError('invalid_operation');
  }
  const delivery = objectFields(op.delivery);
  if (!delivery || typeof delivery.attempts !== 'number' || !Number.isSafeInteger(delivery.attempts) || delivery.attempts < 0) {
    return integrityError('invalid_delivery');
  }
  switch (delivery.state) {
    case 'blocked':
      return { integrity: 'ok', delivery: (delivery.reason === 'subject_conflict' || delivery.reason === 'calendar_conflict') ? 'conflict' : 'blocked' };
    case 'pending': case 'in_flight': case 'retry_wait': case 'needs_auth': case 'conflict':
    case 'unknown_outcome': case 'cancelled':
      return { integrity: 'ok', delivery: delivery.state };
    case 'workout_exists':
      return delivery.attempts > 0 && isWorkoutReceipt(delivery.summary, row.sessionId)
        ? { integrity: 'ok', delivery: 'workout_exists' } : integrityError('invalid_receipt');
    case 'acked': {
      const { evidence, receipt } = delivery;
      if (delivery.attempts < 1 || !isWorkoutReceipt(receipt, row.sessionId)) return integrityError('invalid_receipt');
      // v3 data from step 5.4 did not distinguish 200 and 201. As in the
      // writer adapter, absence of status evidence proves at most existence.
      if (evidence === undefined) return { integrity: 'ok', delivery: 'workout_exists' };
      if (evidence !== 'workout_created' || !isCreationReceipt(receipt, workout)) return integrityError('invalid_receipt');
      return { integrity: 'ok', delivery: 'acked', server: { seqNumber: receipt.seq_number,
        finishedAt: receipt.finished_at, durationSeconds: receipt.duration_seconds, avgRestSeconds: receipt.avg_rest_seconds,
        exercises: receipt.exercises } };
    }
    default: return integrityError('invalid_delivery');
  }
}

function toView(row: FinishedWorkoutSnapshotRow): WorkoutHistoryView {
  const { draft, sessionId } = row;
  if (!isWorkoutFinish(draft, sessionId)) return { ...integrityError('invalid_workout'), sessionId,
    localDate: null, finishedAt: null, programId: null, dayId: null, totals: null, programInLocalCatalog: 'unknown' };
  return { ...mapDelivery(row, draft), sessionId, localDate: draft.local_date ?? null,
    finishedAt: draft.finished_at, programId: draft.program_id, dayId: draft.day_id,
    totals: { ...performedTotals(draft.sets),
      completedExercises: draft.exercises.filter((exercise) => exercise.is_completed).length,
      durationSeconds: finishDuration(draft) },
    programInLocalCatalog: 'unknown',
  };
}

/** No mutation port, network permit or engine dependency. Undefined means
 * the local session generation retired, not an empty list. */
export class WorkoutHistoryQuery {
  constructor(private readonly session: Pick<Session, 'snapshot' | 'origin'>, readonly access: LocalAccess,
    private readonly reader: FinishedWorkoutReader, private readonly readProgramIds?: ReadLocalProgramIds) {}

  static isCurrent(session: Pick<Session, 'snapshot' | 'origin'>, access: LocalAccess, owner: StorageOwner = access.owner) {
    return session.origin === access.owner.apiEnvironment && session.snapshot().local === access
      && access.isCurrent() && sameStorageOwner(owner, access.owner);
  }

  isCurrent = () => WorkoutHistoryQuery.isCurrent(this.session, this.access, this.reader.owner);

  async list(subject?: TrainerSubject): Promise<readonly WorkoutHistoryView[] | undefined> {
    if (!this.isCurrent()) return;
    try {
      const rows = await this.reader.readFinishedWorkoutSnapshot();
      if (!this.isCurrent()) return;
      return rows.filter(({ draft, sessionId }) => {
        const value = objectFields(draft);
        return subject ? isWorkoutFinish(draft, sessionId) && sameWorkoutSubject(draft.subject, subject)
          : !value || !('subject' in value);
      }).map(toView).sort((a, b) =>
        (b.localDate ?? '').localeCompare(a.localDate ?? '')
        || (b.finishedAt ? Date.parse(b.finishedAt) : 0) - (a.finishedAt ? Date.parse(a.finishedAt) : 0)
        || a.sessionId.localeCompare(b.sessionId));
    } catch (error) {
      if (this.isCurrent()) throw error;
    }
  }

  /** Only the actor's delivery state: no client payload, totals or receipt. */
  async clientDelivery(sessionId: string, cardId: string) {
    if (!this.isCurrent()) return;
    const row = (await this.reader.readFinishedWorkoutSnapshot()).find((item) => item.sessionId === sessionId);
    if (!this.isCurrent() || !row || !isWorkoutFinish(row.draft, sessionId) || row.draft.subject?.cardId !== cardId) return;
    const result = mapDelivery(row, row.draft);
    return result.integrity === 'ok' ? result.delivery : undefined;
  }

  async exercise(target: { id: string; kind: 'exercise' | 'variant' }, pilot: (id: string) => Promise<OfflineDraft | undefined>): Promise<ExerciseHistorySet[]> {
    if (!this.isCurrent()) return [];
    const rows = await this.reader.readFinishedWorkoutSnapshot();
    const entries: ExerciseHistorySet[] = [];
    for (const row of rows) {
      if (!this.isCurrent()) return [];
      if (!isWorkoutFinish(row.draft, row.sessionId) || row.draft.subject) continue;
      const { draft } = row;
      const delivery = mapDelivery(row, draft);
      if (delivery.integrity !== 'ok') continue;
      let variants = new Set<string>(target.kind === 'variant' ? [target.id] : []);
      if (target.kind === 'exercise') {
        const original = await pilot(row.sessionId).catch(() => undefined);
        if (original?.id !== row.sessionId || original.dayId !== draft.day_id || original.programId !== draft.program_id
            || !Array.isArray(original.day?.slots)) continue;
        variants = new Set(original.day.slots.flatMap((slot: ProgramSlot) => {
          const entries: ProgramSlot['variants'] = slot?.variants;
          return Array.isArray(entries)
            ? (entries as ProgramSlot['variants']).filter((variant) => variant?.exerciseId === target.id).map((variant) => variant.id) : [];
        }));
      }
      for (const set of draft.sets) if (variants.has(set.variant_id)) {
        entries.push({ id: set.id, date: draft.local_date ?? draft.started_at.slice(0, 10),
          weight: set.weight, reps: set.reps, acknowledged: delivery.delivery === 'acked' });
      }
    }
    return this.isCurrent() ? entries.sort((a, b) => b.date.localeCompare(a.date)) : [];
  }

  /** Separate from list(): even an indefinitely blocked catalog must not block history. */
  async withCatalog(rows: readonly WorkoutHistoryView[]): Promise<readonly WorkoutHistoryView[] | undefined> {
    if (!this.readProgramIds || !rows.some((row) => row.programId) || !this.isCurrent()) return;
    try {
      const ids = await this.readProgramIds(this.access);
      if (!this.isCurrent()) return;
      return rows.map((row) => row.programId
        ? { ...row, programInLocalCatalog: ids.has(row.programId) ? 'present' : 'missing' } : row);
    } catch { /* Advisory only: keep the already published history. */ }
  }
}
