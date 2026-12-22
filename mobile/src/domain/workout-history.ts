import { uuidPattern } from './identity';
import { validTrainerSubject, validWorkoutBooking, type PersonalFinish, type WorkoutFinishSnapshot, type WorkoutReceipt } from './personal-workout';

export function objectFields(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

const uuid = (value: unknown) => typeof value === 'string' && uuidPattern.test(value);
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const seconds = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function allRows(value: unknown, valid: (row: unknown) => boolean): boolean {
  if (!Array.isArray(value)) return false;
  // IndexedDB can store sparse arrays; holes aren't valid rows.
  for (const row of value) if (!valid(row)) return false;
  return true;
}

export function isWorkoutFinish(value: unknown, sessionId: string): value is WorkoutFinishSnapshot {
  const w = objectFields(value);
  return !!w && w.id === sessionId && uuid(sessionId) && uuid(w.program_id) && uuid(w.day_id) && !('client_id' in w) && !('expected_client_user_id' in w) && (!('calendar_event' in w) || validWorkoutBooking(w.calendar_event))
    && (!('subject' in w) || validTrainerSubject(w.subject))
    && instant(w.started_at) && instant(w.finished_at) && Date.parse(w.finished_at) >= Date.parse(w.started_at)
    && (w.local_date == null || (typeof w.local_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(w.local_date)))
    && allRows(w.exercises, (value) => {
      const e = objectFields(value);
      return !!e && uuid(e.slot_id) && uuid(e.chosen_variant_id) && typeof e.is_completed === 'boolean';
    }) && allRows(w.sets, (value) => {
      const s = objectFields(value);
      return !!s && uuid(s.id) && uuid(s.slot_id) && uuid(s.variant_id)
        && Number.isFinite(s.weight) && Number.isSafeInteger(s.reps) && instant(s.performed_at);
    });
}

export function finishDuration(w: PersonalFinish): number {
  return Math.trunc((Date.parse(w.finished_at) - Date.parse(w.started_at)) / 1000);
}

export function isWorkoutReceipt(value: unknown, sessionId: string): value is WorkoutReceipt {
  const r = objectFields(value);
  return !!r && r.session_id === sessionId && instant(r.finished_at)
    && typeof r.seq_number === 'number' && Number.isSafeInteger(r.seq_number) && r.seq_number > 0
    && seconds(r.duration_seconds) && (r.avg_rest_seconds === null || seconds(r.avg_rest_seconds))
    && allRows(r.exercises, (value) => {
      const e = objectFields(value);
      return !!e && typeof e.name === 'string' && [e.min, e.avg, e.max].every((value) => {
        const s = objectFields(value);
        return !!s && Number.isFinite(s.value) && (s.delta == null || Number.isFinite(s.delta));
      });
    });
}

/** A creation receipt must agree with the immutable finish, both at delivery
 * and when the persisted receipt is read later. A 200 is never creation proof. */
export function isCreationReceipt(value: unknown, finish: PersonalFinish): value is WorkoutReceipt {
  if (!isWorkoutReceipt(value, finish.id) || value.duration_seconds !== finishDuration(finish)) return false;
  // Date.parse also accepts non-contract strings and normalizes dates such as Feb 30.
  const day = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value.finished_at)?.[1];
  if (!day || Date.parse(value.finished_at) !== Date.parse(finish.finished_at)) return false;
  const midnight = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(midnight) && new Date(midnight).toISOString().slice(0, 10) === day
    && value.exercises.every(({ min, avg, max }) => 0 <= min.value && min.value <= avg.value && avg.value <= max.value && max.value <= 2000);
}

/** v3 persists a JSON-shaped personal snapshot. Compare by value, not by
 * serialization order; bound recursion so corrupt structured clones fail closed. */
export function sameFinishSnapshot(a: unknown, b: unknown, depth = 4): boolean {
  if (a === b) return true;
  if (!depth) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length
    && Array.from(a).every((item, i) => sameFinishSnapshot(item, b[i], depth - 1));
  const left = objectFields(a);
  const right = objectFields(b);
  if (!left || !right) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every((key) => Object.hasOwn(right, key) && sameFinishSnapshot(left[key], right[key], depth - 1));
}
