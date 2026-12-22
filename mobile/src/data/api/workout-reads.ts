import { uuidPattern } from '../../domain/identity';
import { isWorkoutReceipt } from '../../domain/workout-history';
import type { ExerciseHistoryTarget, WorkoutReadSource } from '../offline-workout';
import type { ServerAuthorization } from '../session';
import type { SubscriptionStatus } from './types';
import type { components, paths } from './schema';
import { isMeasurementDate } from '../../domain/measurements';
import { sameWorkoutSubject, type TrainerSubject, type WorkoutBooking } from '../../domain/personal-workout';
import { TrainerClientApi } from './trainer-client-api';
import { ConnectionError } from '../trainer-client';
import { jsonBody } from './http';
import type { AnalyticsRange, HistoricalEdit, JournalFilter, JournalEntry, JournalDetail, TrainingAnalytics, TrainingFilter, TrainingSeries } from '../../domain/workout-journal';

type WorkoutReadPath = '/api/v1/workouts/sessions/{session_id}/summary'
  | '/api/v1/workouts/history/by-exercise/{exercise_id}' | '/api/v1/workouts/history/by-variant/{variant_id}';
type ReadResponse<P extends WorkoutReadPath> = paths[P]['get']['responses'][200]['content']['application/json'];
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

type Schemas = components['schemas'];
const unavailable = (): never => { throw new Error('server-read-unavailable'); };
const uuid = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value);
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const cursorPattern = /^\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}$/i;

function journalEntry(row: Schemas['SessionJournalRow']): JournalEntry {
  if (!row || !uuid(row.id) || !uuid(row.program_id) || !uuid(row.day_id) || !isMeasurementDate(row.local_date)
      || typeof row.day_name !== 'string' || typeof row.program_name !== 'string'
      || !instant(row.started_at) || !instant(row.finished_at) || Date.parse(row.finished_at) < Date.parse(row.started_at)
      || !Number.isSafeInteger(row.seq_number) || row.seq_number < 1) return unavailable();
  return { id: row.id, programId: row.program_id, programName: row.program_name, dayId: row.day_id,
    dayName: row.day_name, date: row.local_date, startedAt: row.started_at, finishedAt: row.finished_at, sequence: row.seq_number };
}

function trainingSeries({ points: rows, stats }: Pick<Schemas['WorkoutSeriesOut'], 'points' | 'stats'>): TrainingSeries {
  if (!Array.isArray(rows) || rows.some((p) => !p || !isMeasurementDate(p.date) ||
      [p.weight, p.reps, p.sets].some((v) => v !== null && !Number.isFinite(v))) ||
      !stats || !Number.isSafeInteger(stats.total_workouts) || stats.total_workouts < 0 ||
      [stats.avg_weight, stats.avg_reps].some((v) => v !== null && !Number.isFinite(v))) return unavailable();
  return { points: rows.map(({ date, weight, reps, sets }) => ({ date, weight, reps, sets }))
    .sort((a, b) => a.date.localeCompare(b.date)), total: stats.total_workouts, weight: stats.avg_weight, reps: stats.avg_reps };
}

export function analyticsRange(range: Schemas['AnalyticsRange'] | undefined, from: string, to: string): AnalyticsRange {
  if (!range || !isMeasurementDate(range.date_from) || range.date_from < from || range.date_to !== to ||
      typeof range.limited !== 'boolean' || range.limited !== (range.date_from > from)) return unavailable();
  return { from: range.date_from, to: range.date_to, limited: range.limited };
}

/** Online journal and exercise reads. No writes, cache or ACK side effects. */
export class WorkoutReads implements WorkoutReadSource {
  constructor(private readonly auth: ServerAuthorization) {}

  async trainerSubject(cardId: string, forStart = false): Promise<TrainerSubject> {
    const client = new TrainerClientApi(this.auth);
    if (await client.role() !== 'trainer') throw new ConnectionError('forbidden');
    if (forStart) {
      const { status, data } = await this.auth.request<SubscriptionStatus>('/api/v1/subscriptions/status', { cache: 'no-store' });
      const e = data?.entitlements;
      if (status !== 200 || !e || typeof e.is_active !== 'boolean' || !Array.isArray(e.selection?.client_ids)
          || !Array.isArray(e.clients) || typeof e.selection.required !== 'boolean' || !Number.isSafeInteger(e.limits?.clients))
        return unavailable();
      if (!e.is_active && (!e.selection.client_ids.includes(cardId) || (e.selection.required && e.clients.length > e.limits.clients)))
        throw new Error('server-denied');
    }
    const { accountId } = await client.activeClient(cardId, true);
    return { kind: 'trainer-client', cardId, accountId };
  }

  async checkBooking(booking: WorkoutBooking, date: string, programId: string, received: boolean, subject?: TrainerSubject) {
    const query = new URLSearchParams({ year: date.slice(0, 4), month: String(Number(date.slice(5, 7))) });
    const { status, data } = await this.auth.request<Schemas['CalendarMonthOut']>(`/api/v1/calendar/month?${query}`, { cache: 'no-store' });
    const event = status === 200 && data?.events?.find((row) => row?.id === booking.id);
    if (!event || event.status !== 'planned' || event.date !== date || event.updated_at !== booking.expected_updated_at
        || event.workout_session_id != null) throw new Error('calendar-changed');
    if (received) {
      const client = await new TrainerClientApi(this.auth).trainer();
      if (!client || !event.clients?.some((row) => row.client_id === client.id) || event.type !== 'with_clients'
          || event.can_complete_received_workout !== true || event.received_program_id !== programId) throw new Error('calendar-changed');
    } else if ((event.program_id !== null && event.program_id !== programId) ||
        (subject ? event.type !== 'with_clients' || !event.clients?.some((row) => row.client_id === subject.cardId) : event.type !== 'personal'))
      throw new Error('calendar-changed');
  }

  private async checkSubject(subject?: TrainerSubject) {
    if (subject && !sameWorkoutSubject(subject, await this.trainerSubject(subject.cardId))) throw new ConnectionError('revoked');
  }

  async journal({ from, to }: JournalFilter, cursor?: string, subject?: TrainerSubject) {
    await this.checkSubject(subject);
    const query = new URLSearchParams();
    if (subject) query.set('client_id', subject.cardId);
    if (from) query.set('date_from', from);
    if (to) query.set('date_to', to);
    if (cursor) query.set('cursor', cursor);
    const { status, data } = await this.auth.request<Schemas['SessionJournalPage']>(
      `/api/v1/workouts/sessions?${query}`, { cache: 'no-store' });
    if (status !== 200 || !data || !Array.isArray(data.items) || data.items.length > 25
        || (data.next_cursor !== null && (typeof data.next_cursor !== 'string' || !cursorPattern.test(data.next_cursor)))) return unavailable();
    const items = data.items.map(journalEntry);
    const last = items.at(-1);
    if (new Set(items.map((row) => row.id)).size !== items.length || (data.next_cursor !== null
        && (!last || data.next_cursor !== `${last.date}_${last.id}` || data.next_cursor === cursor))) return unavailable();
    await this.checkSubject(subject);
    return { items, next: data.next_cursor };
  }

  async detail(id: string, subject?: TrainerSubject): Promise<JournalDetail> {
    if (!uuid(id)) return unavailable();
    await this.checkSubject(subject);
    const query = subject ? `?client_id=${subject.cardId}` : '';
    const { status, data } = await this.auth.request<Schemas['SessionJournalDetail']>(
      `/api/v1/workouts/sessions/${id}${query}`, { cache: 'no-store' });
    if (status !== 200 || !data || data.id !== id || !Array.isArray(data.sets)) return unavailable();
    const sets = data.sets.map((s) => {
      if (!s || !uuid(s.id) || !uuid(s.slot_id) || !uuid(s.variant_id) || !(s.exercise_id === null || uuid(s.exercise_id))
          || typeof s.name !== 'string' || !instant(s.performed_at) || !instant(s.updated_at) || typeof s.can_edit !== 'boolean'
          || !Number.isFinite(s.weight) || !Number.isSafeInteger(s.reps)) return unavailable();
      return { id: s.id, slotId: s.slot_id, variantId: s.variant_id, exerciseId: s.exercise_id, name: s.name,
        performedAt: s.performed_at, weight: s.weight, reps: s.reps, updatedAt: s.updated_at, canEdit: s.can_edit };
    });
    await this.checkSubject(subject);
    return { ...journalEntry(data), sets };
  }

  async changeSet({ set, values }: HistoricalEdit, subject?: TrainerSubject) {
    if (!uuid(set.id) || !instant(set.updatedAt) || !set.canEdit) throw new ConnectionError('forbidden');
    await this.checkSubject(subject);
    const query = new URLSearchParams({ expected_updated_at: set.updatedAt });
    if (subject) query.set('client_id', subject.cardId);
    const options = values ? { ...jsonBody(values satisfies Schemas['WorkoutSetUpdate']), method: 'PATCH' } : { method: 'DELETE' };
    const { status, data } = await this.auth.request<{ ok: boolean }>(`/api/v1/workouts/sets/${set.id}?${query}`, options);
    if (status !== 200 || data?.ok !== true) throw new ConnectionError(status === 409 ? 'conflict' : status === 404 ? 'revoked'
      : status === 401 || status === 403 ? 'forbidden' : status === 422 ? 'rejected' : 'ambiguous');
  }

  async trainingAnalytics({ from, to, programId, dayId, exerciseId }: TrainingFilter, subject?: TrainerSubject): Promise<TrainingAnalytics> {
    await this.checkSubject(subject);
    const filter = { date_from: from, date_to: to, ...(subject && { client_id: subject.cardId }),
      ...(programId && { program_id: programId }), ...(dayId && { day_id: dayId }), ...(exerciseId && { exercise_id: exerciseId })
    } satisfies NonNullable<paths['/api/v1/analytics/workouts/series-by-exercise']['get']['parameters']['query']>;
    const query = new URLSearchParams(filter);
    const [overview, groups] = await Promise.all([
      this.auth.request<Schemas['WorkoutSeriesOut']>(`/api/v1/analytics/workouts/series?${query}`, { cache: 'no-store' }),
      this.auth.request<Schemas['WorkoutSeriesByExerciseOut']>(`/api/v1/analytics/workouts/series-by-exercise?${query}`, { cache: 'no-store' }),
    ]);
    if (overview.status !== 200 || !overview.data || groups.status !== 200 || !groups.data || !Array.isArray(groups.data.exercises)
        || !Number.isSafeInteger(overview.data.stats?.total_workouts)) return unavailable();
    const range = analyticsRange(overview.data.range, from, to);
    const groupedRange = analyticsRange(groups.data.range, from, to);
    if (groupedRange.from !== range.from) return unavailable();
    await this.checkSubject(subject);
    return { ...trainingSeries(overview.data), range,
      exercises: groups.data.exercises.map((group) => {
        if (!group || !uuid(group.exercise_id) || typeof group.name !== 'string') return unavailable();
        return { id: group.exercise_id, name: group.name, ...trainingSeries(group) };
      }) };
  }

  async summary(id: string) {
    const { status, data } = await this.auth.request<ReadResponse<'/api/v1/workouts/sessions/{session_id}/summary'>>(
      `/api/v1/workouts/sessions/${id}/summary`, { cache: 'no-store' });
    if (status !== 200 || !isWorkoutReceipt(data, id)) throw new Error('server-read-unavailable');
    return data;
  }

  async exerciseHistory({ kind, id }: ExerciseHistoryTarget, subject?: TrainerSubject) {
    await this.checkSubject(subject);
    const scope = subject ? `?client_id=${subject.cardId}` : '';
    const { status, data } = kind === 'exercise'
      ? await this.auth.request<ReadResponse<'/api/v1/workouts/history/by-exercise/{exercise_id}'>>(
        `/api/v1/workouts/history/by-exercise/${id}${scope}`, { cache: 'no-store' })
      : await this.auth.request<ReadResponse<'/api/v1/workouts/history/by-variant/{variant_id}'>>(
        `/api/v1/workouts/history/by-variant/${id}${scope}`, { cache: 'no-store' });
    if (status !== 200 || !data || (kind === 'exercise' && data.exercise_id !== id) || typeof data.name !== 'string'
        || !Array.isArray(data.days) || !data.days.every((day) => day && dayPattern.test(day.date) && Array.isArray(day.entries)
          && day.entries.every((set) => set && uuidPattern.test(set.set_id) && Number.isFinite(set.weight)
            && Number.isSafeInteger(set.reps) && Number.isFinite(Date.parse(set.performed_at))))) {
      throw new Error('server-read-unavailable');
    }
    await this.checkSubject(subject);
    return data;
  }
}
