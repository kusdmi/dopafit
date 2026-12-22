import { uuidPattern } from './identity';

// Local durable snapshot, not an API request. Personal records keep their original shape.
export type TrainerSubject = { readonly kind: 'trainer-client'; readonly cardId: string; readonly accountId: string | null };
export function validTrainerSubject(value: unknown): value is TrainerSubject {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<TrainerSubject>;
  return s.kind === 'trainer-client' && typeof s.cardId === 'string' && uuidPattern.test(s.cardId)
    && (s.accountId === null || (typeof s.accountId === 'string' && uuidPattern.test(s.accountId)));
}
export function sameWorkoutSubject(a?: TrainerSubject, b?: TrainerSubject) {
  return a?.kind === b?.kind && a?.cardId === b?.cardId && a?.accountId === b?.accountId;
}
export interface PersonalFinish {
  readonly id: string;
  readonly day_id: string;
  readonly program_id: string;
  readonly started_at: string;
  readonly finished_at: string;
  readonly local_date?: string | null;
  readonly exercises: readonly Readonly<{
    slot_id: string; chosen_variant_id: string; is_completed: boolean;
  }>[];
  readonly sets: readonly Readonly<{
    id: string; slot_id: string; variant_id: string; weight: number; reps: number; performed_at: string;
  }>[];
}

export function performedTotals(sets: readonly { readonly reps: number; readonly weight: number }[]) {
  return { sets: sets.length, reps: sets.reduce((sum, set) => sum + set.reps, 0),
    volumeKg: sets.reduce((sum, set) => sum + set.reps * set.weight, 0) };
}

export type WorkoutBooking = { readonly id: string; readonly expected_updated_at: string };
export function workoutBooking(id: unknown, version: unknown): WorkoutBooking | undefined {
  if (typeof id !== 'string' || !uuidPattern.test(id) || typeof version !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(version) || !Number.isFinite(Date.parse(version))) return;
  return { id, expected_updated_at: version };
}
export function validWorkoutBooking(value: unknown): value is WorkoutBooking {
  if (!value || typeof value !== 'object') return false;
  const { id, expected_updated_at } = value as Partial<WorkoutBooking>;
  return !!workoutBooking(id, expected_updated_at);
}
export function sameBooking(a?: WorkoutBooking, b?: WorkoutBooking) {
  return a?.id === b?.id && a?.expected_updated_at === b?.expected_updated_at;
}
export type WorkoutFinishSnapshot = PersonalFinish & { readonly subject?: TrainerSubject; readonly calendar_event?: WorkoutBooking };
export type LocalWorkout =
  | { readonly state: 'active'; readonly draft: Omit<WorkoutFinishSnapshot, 'finished_at'> }
  | { readonly state: 'finished'; readonly draft: WorkoutFinishSnapshot };

type Stat = Readonly<{ value: number; delta?: number | null }>;
export interface WorkoutReceipt {
  readonly session_id: string;
  readonly seq_number: number;
  readonly finished_at: string;
  readonly duration_seconds: number;
  readonly avg_rest_seconds: number | null;
  readonly exercises: readonly Readonly<{ name: string; min: Stat; avg: Stat; max: Stat }>[];
}
