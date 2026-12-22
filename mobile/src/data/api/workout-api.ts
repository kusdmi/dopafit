import { canReplayWorkout, type StorageOwner, type WorkoutOperation } from '../local-storage';
import type { ServerAuthorization } from '../session';
import { isCreationReceipt, isWorkoutReceipt } from '../../domain/workout-history';
import type { WorkoutTransport, WorkoutTransportResult } from '../../sync/transport';
import type { Program, ProgramList, SubscriptionStatus, WorkoutFinish, WorkoutSummary } from './types';
import type { ProgramAccessSnapshot } from '../workout-access';
import { jsonBody } from './http';

const syncPath = '/api/v1/workouts/sessions/sync';

function retryAfter(headers: Headers): number | undefined {
  const value = headers.get('Retry-After');
  if (!value) return;
  const delay = /^\d+$/.test(value) ? Number(value) * 1_000 : Date.parse(value) - Date.now();
  return Number.isSafeInteger(delay) && delay > 0 ? delay : undefined;
}

/** Every request uses the same owner- and generation-bound server permit. */
export class WorkoutApi implements WorkoutTransport {
  constructor(private readonly auth: ServerAuthorization) {}

  get owner(): StorageOwner { return this.auth.owner; }
  isCurrent(): boolean { return this.auth.isCurrent(); }
  canSend(): boolean { return this.auth.canSend(); }

  async readProgramAccess(id: string): Promise<ProgramAccessSnapshot> {
    const [list, detail, status] = await Promise.all([
      this.auth.request<ProgramList>('/api/v1/programs?standard=false'),
      this.auth.request<Program>(`/api/v1/programs/${id}`),
      this.auth.request<SubscriptionStatus>('/api/v1/subscriptions/status'),
    ]);
    return { program: detail.data, entry: list.data?.find((p) => p.id === id), entitlements: status.data?.entitlements };
  }

  async sendWorkout(request: WorkoutOperation): Promise<WorkoutTransportResult> {
    if (!canReplayWorkout(request, this.owner)) return { kind: 'rejected' };
    const { payload } = request;
    const { subject, ...finish } = payload;
    // The bearer is the actor; the frozen subject and its account precondition are separate.
    const body: WorkoutFinish = { ...finish, exercises: [...payload.exercises], sets: [...payload.sets],
      ...(subject && { client_id: subject.cardId, expected_client_user_id: subject.accountId }) };
    const path = subject || payload.calendar_event ? '/api/v1/workouts/sessions/sync/scoped' : syncPath;
    const { status, data, headers } = await this.auth.request<WorkoutSummary>(path, jsonBody(body));
    if (status === 201) return isCreationReceipt(data, payload)
      ? { kind: 'workout_created', receipt: data } : { kind: 'unknown' };
    // The server does not compare a request fingerprint on 200. Even matching
    // timestamps and totals cannot prove that it processed these exact sets.
    if (status === 200) return isWorkoutReceipt(data, payload.id)
      ? { kind: 'workout_exists', summary: data } : { kind: 'unknown' };
    if (status === 401) return { kind: 'auth_required' };
    if (status === 403) return { kind: 'access_denied' };
    if (status === 404) return { kind: 'reference_or_access' };
    if (status === 409 && payload.calendar_event) return { kind: 'calendar_conflict' };
    if (status === 409 && subject) return { kind: 'subject_conflict' };
    if (status === 409 || status === 422) return { kind: 'business_error' };
    if (status === 429) return { kind: 'temporary', retryAfterMs: retryAfter(headers) };
    if (status >= 500 || status === 408 || (status >= 200 && status < 400)) {
      return { kind: 'unknown', retryAfterMs: retryAfter(headers) };
    }
    return { kind: 'rejected' };
  }
}
