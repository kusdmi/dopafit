import { sameStorageOwner, type StorageOwner } from './identity';
import type { TrainerSubject, WorkoutBooking, WorkoutFinishSnapshot } from './personal-workout';
import type { ProgramDay, ProgramSlot } from './program';
import { nextRestTimer, type RestTimer, type RestTimerAction } from './rest-timer';

export const offlineStartTTL = 15 * 60_000;

export const personalAdmissionSource = 'owner-programs-detail-entitlements/v1';
export const receivedAdmissionSource = 'received-program-workout-admission/v1';

export interface OfflineAdmission {
  readonly version: 1;
  readonly source: typeof personalAdmissionSource | typeof receivedAdmissionSource;
  readonly owner: StorageOwner;
  readonly programId: string;
  readonly snapshotId: string;
  readonly programUpdatedAt: string;
  readonly serverTime: string;
  readonly rule: 'active_subscription' | 'free_selection' | 'free_compatible';
  readonly checkedAt: number;
  readonly observedAt: number;
  readonly expiresAt: number;
}

export function admissionProblem(proof: OfflineAdmission | undefined, owner: StorageOwner, programId: string,
  snapshotId: string | undefined, now: number) {
  if (!proof || proof.version !== 1 || (proof.source !== personalAdmissionSource && proof.source !== receivedAdmissionSource)
      || !proof.owner || !sameStorageOwner(proof.owner, owner) || proof.programId !== programId || !snapshotId || proof.snapshotId !== snapshotId
      || (proof.rule !== 'active_subscription' && proof.rule !== (proof.source === receivedAdmissionSource ? 'free_compatible' : 'free_selection'))
      || !Number.isFinite(Date.parse(proof.programUpdatedAt)) || !Number.isFinite(Date.parse(proof.serverTime))
      || ![proof.checkedAt, proof.observedAt, proof.expiresAt].every(Number.isSafeInteger)
      || proof.observedAt < proof.checkedAt || proof.expiresAt <= proof.checkedAt
      || proof.expiresAt - proof.checkedAt > offlineStartTTL) return 'no-admission';
  if (!Number.isSafeInteger(now) || now < proof.observedAt) return 'clock-rollback';
  if (now >= proof.expiresAt) return 'expired';
}

export interface PerformedSet {
  readonly id: string;
  readonly slotId: string;
  readonly variantId: string;
  readonly weight: number;
  readonly reps: number;
  readonly performedAt: string;
}
type RecordedSet = PerformedSet & { readonly dropRoundId?: string };
export interface SlotProgress {
  readonly slotId: string;
  readonly chosenVariantId: string;
  readonly completed: boolean;
  readonly sets: readonly RecordedSet[];
}
export interface OfflineDraft {
  readonly version: 1;
  readonly owner: StorageOwner;
  readonly id: string;
  readonly programId: string;
  readonly dayId: string;
  readonly startedAt: string;
  readonly localDate: string;
  readonly day: ProgramDay;
  readonly admission: OfflineAdmission;
  readonly slots: readonly SlotProgress[];
  readonly restTimer?: RestTimer;
  readonly subject?: TrainerSubject;
  readonly booking?: WorkoutBooking;
  readonly revision: number;
}

export type DraftEdit =
  | { readonly kind: 'choose'; readonly slotId: string; readonly variantId: string }
  | { readonly kind: 'record'; readonly set: PerformedSet }
  | { readonly kind: 'update-set'; readonly slotId: string; readonly setId: string; readonly reps: number; readonly weight: number }
  | { readonly kind: 'delete-set'; readonly slotId: string; readonly setId: string }
  | { readonly kind: 'rest-timer'; readonly action: RestTimerAction };

export function beginDraft(owner: StorageOwner, id: string, day: ProgramDay, proof: OfflineAdmission, now: number, subject?: TrainerSubject, booking?: WorkoutBooking): OfflineDraft {
  const started = new Date(now);
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    version: 1, owner, id, programId: proof.programId, dayId: day.id,
    localDate: `${started.getFullYear()}-${pad(started.getMonth() + 1)}-${pad(started.getDate())}`,
    startedAt: started.toISOString(), day, admission: proof, revision: 1,
    ...(subject && { subject }),
    ...(booking && { booking }),
    slots: day.slots.map((slot) => ({ slotId: slot.id, chosenVariantId: slot.variants[0]!.id, completed: false, sets: [] })),
  };
}

function dropRoundIds(sets: readonly RecordedSet[]) {
  // Unedited v1 rows were written in alternating pairs (possibly ending in
  // part 1). Assign IDs before a deletion so the neighbors never get re-paired.
  return sets.map((set, i) => set.dropRoundId ?? sets[i - i % 2]!.id);
}

export function dropRounds(sets: readonly RecordedSet[]) {
  const groups = new Map<string, RecordedSet[]>();
  dropRoundIds(sets).forEach((id, i) => {
    const group = groups.get(id);
    if (group) group.push(sets[i]!);
    else groups.set(id, [sets[i]!]);
  });
  return [...groups].map(([id, parts]) => ({ id, parts }));
}

export function nextDropPart(slot: ProgramSlot, sets: readonly RecordedSet[]) {
  const rounds = dropRounds(sets);
  const last = rounds.at(-1);
  // A lone part 2 stays in its original round. Never add its part 1 *after*
  // part 2, or append to an earlier round out of chronological order.
  if (last?.parts.length === 1 && last.parts[0]?.variantId === slot.variants[0]?.id) {
    return { variant: slot.variants[1], round: rounds.length, roundId: last.id };
  }
  return { variant: slot.variants[0], round: rounds.length + 1, roundId: undefined };
}

export function lastRestStart(draft: OfflineDraft): number | undefined {
  let last: RecordedSet | undefined;
  for (const slot of draft.slots) for (const set of slot.sets)
    if (!last || Date.parse(set.performedAt) >= Date.parse(last.performedAt)) last = set;
  if (!last) return;
  const slot = draft.day.slots.find((entry) => entry.id === last!.slotId);
  const progress = draft.slots.find((entry) => entry.slotId === last!.slotId);
  if (slot?.kind !== 'drop_set') return Date.parse(last.performedAt);
  if (last.variantId === slot.variants[1]?.id && progress && dropRounds(progress.sets).some(({ parts }) =>
    parts.length === 2 && parts.at(-1)?.id === last!.id)) return Date.parse(last.performedAt);
}

function validPerformance({ reps, weight }: { reps: number; weight: number }) {
  return Number.isInteger(reps) && reps >= 1 && reps <= 999 && Number.isFinite(weight) && weight >= 0 && weight <= 2000;
}

export function editDraft(draft: OfflineDraft, edit: DraftEdit, now: number): OfflineDraft {
  if (edit.kind === 'rest-timer') return { ...draft, revision: draft.revision + 1,
    restTimer: nextRestTimer(draft.restTimer, edit.action, now) };

  const slotId = edit.kind === 'record' ? edit.set.slotId : edit.slotId;
  const slot = draft.day.slots.find((row) => row.id === slotId);
  const current = draft.slots.find((row) => row.slotId === slotId);
  if (!current || !slot) throw new Error('unknown-slot');
  const drop = slot.kind === 'drop_set';
  const chosen = slot.variants.find((v) => v.id === current.chosenVariantId);
  let next: SlotProgress;
  if (edit.kind === 'choose') {
    const nextVariant = slot.variants.find((v) => v.id === edit.variantId);
    if (drop || !nextVariant) throw new Error('choice-locked');
    // Keep each performed set tied to the variant used at the time of recording.
    next = { ...current, chosenVariantId: nextVariant.id, completed: current.sets.length >= nextVariant.sets };
  } else {
    let sets: readonly RecordedSet[];
    if (edit.kind === 'record') {
      const { set } = edit;
      const part = drop ? nextDropPart(slot, current.sets) : undefined;
      const variant = drop ? part?.variant : chosen;
      if (!variant || variant.id !== set.variantId || !validPerformance(set)
          || !Number.isFinite(Date.parse(set.performedAt)) || Date.parse(set.performedAt) < Date.parse(draft.startedAt)
          || draft.slots.some((row) => row.sets.some((s) => s.id === set.id))) throw new Error('invalid-set');
      sets = [...current.sets, { id: set.id, slotId, variantId: variant.id, reps: set.reps, weight: set.weight,
        performedAt: set.performedAt, ...(drop && { dropRoundId: part?.roundId ?? set.id }) }];
    } else {
      if (!current.sets.some((set) => set.id === edit.setId)) throw new Error('missing-set');
      if (edit.kind === 'update-set') {
        if (!validPerformance(edit)) throw new Error('invalid-set');
        sets = current.sets.map((set) => set.id === edit.setId ? { ...set, reps: edit.reps, weight: edit.weight } : set);
      } else {
        const ids = drop ? dropRoundIds(current.sets) : [];
        sets = current.sets.map((set, i) => drop ? { ...set, dropRoundId: ids[i]! } : set)
          .filter((set) => set.id !== edit.setId);
      }
    }
    const rounds = drop ? dropRounds(sets) : undefined;
    const completed = rounds ? !!slot.variants[0] && rounds.length >= slot.variants[0].sets && rounds.every(({ parts }) => parts.length === 2)
      : !!chosen && sets.length >= chosen.sets;
    next = { ...current, sets, completed };
  }
  return { ...draft, revision: draft.revision + 1, slots: draft.slots.map((row) => row.slotId === slotId ? next : row) };
}

/** Freeze performed data and optional trainer subject from the committed revision. */
export function draftFinish(draft: OfflineDraft, now: number): WorkoutFinishSnapshot {
  const sets = draft.slots.flatMap((slot) => slot.sets.map((set) => ({
    id: set.id, slot_id: set.slotId, variant_id: set.variantId, weight: set.weight, reps: set.reps, performed_at: set.performedAt,
  })));
  if (!sets.length) throw new Error('no-performed-sets');
  const end = sets.reduce((at, set) => Math.max(at, Date.parse(set.performed_at)), Math.max(now, Date.parse(draft.startedAt)));
  return {
    id: draft.id, program_id: draft.programId, day_id: draft.dayId, started_at: draft.startedAt,
    finished_at: new Date(end).toISOString(), local_date: draft.localDate,
    ...(draft.subject && { subject: { ...draft.subject } }),
    ...(draft.booking && { calendar_event: { ...draft.booking } }),
    exercises: draft.slots.filter((slot) => slot.sets.length).map((slot) => ({
      slot_id: slot.slotId, chosen_variant_id: slot.chosenVariantId, is_completed: slot.completed,
    })), sets,
  };
}
