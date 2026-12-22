import { uuidPattern } from '../../domain/identity';
import { isMeasurementDate } from '../../domain/measurements';
import { calendarTime, monthKey, sameClientIds, type CalendarCommand, type CalendarEvent, type Month } from '../../domain/trainer-workspace';
import type { ServerAuthorization } from '../session';
import { ConnectionError } from '../trainer-client';
import type { TrainerWorkspaceSource } from '../trainer-workspace';
import { jsonBody } from './http';
import type { components, paths } from './schema';
import type { CardCommand, ClientCard } from '../../domain/trainer-client';
import { TrainerClientApi } from './trainer-client-api';
import { clientProgramTree } from './programs-api';
import type { Program, ProgramList } from './types';

type MonthRead = paths['/api/v1/calendar/month']['get'];
type CalendarMonth = MonthRead['responses'][200]['content']['application/json'];
type EventRow = CalendarMonth['events'][number];
type EventCreate = paths['/api/v1/calendar/events']['post']['requestBody']['content']['application/json'];
type EventUpdate = paths['/api/v1/calendar/events/{event_id}']['put']['requestBody']['content']['application/json'];
type SeriesRead = paths['/api/v1/analytics/workouts/series']['get'];
type Series = SeriesRead['responses'][200]['content']['application/json'];
type S = components['schemas'];
const fail = (kind: ConnectionError['kind'] = 'unavailable'): never => { throw new ConnectionError(kind); };

function event(row: EventRow | undefined): CalendarEvent {
  if (!row || !uuidPattern.test(row.id) || !isMeasurementDate(row.date) || !calendarTime.test(row.time) || !row.updated_at || !Number.isFinite(Date.parse(row.updated_at))
      || (row.workout_session_id != null && !uuidPattern.test(row.workout_session_id))
      || (row.program_id !== null && !uuidPattern.test(row.program_id))
      || (row.program_name !== null && typeof row.program_name !== 'string')
      || !['planned', 'completed', 'cancelled'].includes(row.status) || !Array.isArray(row.clients ?? [])) return fail();
  const clientIds = (row.clients ?? []).map((c) => c && uuidPattern.test(c.client_id) ? c.client_id : fail());
  if (new Set(clientIds).size !== clientIds.length || (row.type !== 'with_clients' && (row.type !== 'personal' || clientIds.length))) return fail();
  // Names shown in Expo come only from the freshly checked roster, not the month snapshot.
  return { id: row.id, date: row.date, time: row.time, type: row.type, status: row.status,
    programId: row.program_id, programName: row.program_name, clientIds, updatedAt: row.updated_at, sessionId: row.workout_session_id ?? null };
}

export class TrainerWorkspaceApi extends TrainerClientApi implements TrainerWorkspaceSource {
  constructor(private readonly authorization: ServerAuthorization) { super(authorization); }

  async roster() {
    const { items } = await this.get<S['ClientsListOut']>('/api/v1/clients');
    if (!Array.isArray(items)) return fail();
    return items.map((row) => {
      if (!row || !uuidPattern.test(row.id) || !['active', 'archived', 'unlinked'].includes(row.status)
          || !(row.client_user_id === null || uuidPattern.test(row.client_user_id)) || typeof row.display_name !== 'string') return fail();
      return { id: row.id, status: row.status, accountId: row.status === 'unlinked' ? null : row.client_user_id,
        name: row.status === 'unlinked' || (row.status === 'archived' && row.client_user_id) ? undefined : row.display_name,
        workoutCount: Number.isSafeInteger(row.workout_count) && row.workout_count >= 0 ? row.workout_count : 0,
        lastActivity: row.status === 'active' && row.last_activity_at && Number.isFinite(Date.parse(row.last_activity_at)) ? row.last_activity_at : undefined,
        hasInjuries: row.status === 'active' && row.has_injuries === true };
    });
  }

  async clientPrograms() {
    const rows = await this.get<ProgramList>('/api/v1/programs?standard=false');
    if (!Array.isArray(rows)) return fail();
    return rows.flatMap((row) => {
      if (row.is_received !== false || row.is_standard !== false || !row.for_client_id) return [];
      if (!uuidPattern.test(row.id) || !uuidPattern.test(row.for_client_id) || typeof row.name !== 'string'
        || !Number.isSafeInteger(row.day_count) || row.day_count < 0 || !Number.isSafeInteger(row.exercise_count) || row.exercise_count < 0) return fail();
      return [{ id: row.id, name: row.name, dayCount: row.day_count, exerciseCount: row.exercise_count,
        kind: row.kind, clientId: row.for_client_id }];
    });
  }

  async clientProgram(id: string, clientId: string) {
    const row = await this.get<Program>(`/api/v1/programs/${id}`);
    return clientProgramTree(row, id, clientId) ?? fail('revoked');
  }

  async card(id: string): Promise<ClientCard> {
    const row = await this.get<S['ClientDetailOut']>(`/api/v1/clients/${id}`);
    if (row.id !== id || !['active', 'archived'].includes(row.status)) return fail('revoked');
    if (!(row.client_user_id === null || uuidPattern.test(row.client_user_id)) || typeof row.display_name !== 'string'
        || !isMeasurementDate(row.start_date) || (row.end_date !== null && !isMeasurementDate(row.end_date))
        || ![row.phone, row.injuries, row.note].every((value) => value === null || typeof value === 'string')) return fail();
    const hide = row.status !== 'active' && row.client_user_id !== null;
    return { id, status: row.status, accountId: row.client_user_id, name: hide ? undefined : row.display_name,
      start: row.start_date, end: row.end_date, phone: hide ? null : row.phone, injuries: hide ? null : row.injuries, note: row.note };
  }

  async sendCard(command: CardCommand) {
    const base = '/api/v1/clients';
    const path = command.kind === 'create' ? base : `${base}/${command.card.id}` as const;
    const form = command.kind === 'create' || command.kind === 'edit' ? {
      display_name: command.form.name, phone: command.form.phone, injuries: command.form.injuries,
      ...(command.form.start ? { start_date: command.form.start } : {}),
    } satisfies S['ClientUpdateRequest'] : undefined;
    const [url, options] = command.kind === 'create' ? [path, jsonBody({ ...form!, note: command.note } satisfies S['ClientCreateRequest'])] as const
      : command.kind === 'edit' ? [path, { ...jsonBody(form!), method: 'PUT' }] as const
        : command.kind === 'note' ? [`${path}/trainer-fields`, { ...jsonBody({ note: command.note } satisfies S['ClientTrainerFieldsUpdateRequest']), method: 'PATCH' }] as const
          : [`${path}/${command.kind}`, { method: 'POST' }] as const;
    const { status, data, clientLimit } = await this.authorization.request<S['ClientOut'] & { ok?: boolean; note?: string }>(url, options);
    if (status === 403 && clientLimit) return fail('client-limit');
    if (status !== (command.kind === 'create' ? 201 : 200)) return fail(status === 401 || status === 403 ? 'forbidden'
      : status === 404 ? 'revoked' : status === 409 ? 'conflict' : status === 422 ? 'rejected' : 'ambiguous');
    if (form && (!data || !uuidPattern.test(data.id) || data.client_user_id !== null || data.display_name !== form.display_name
        || data.phone !== form.phone || (command.kind === 'edit' && data.id !== command.card.id))) return fail('ambiguous');
    if (command.kind === 'note' && (data?.id !== command.card.id || data.note !== command.note)) return fail('ambiguous');
    if (!form && command.kind !== 'note' && data?.ok !== true) return fail('ambiguous');
    return command.kind === 'create' ? data?.id : undefined;
  }

  async workouts(cardId: string, from: string, to: string) {
    const query = { client_id: cardId, date_from: from, date_to: to } satisfies NonNullable<SeriesRead['parameters']['query']>;
    const { points, range } = await this.get<Series>(`/api/v1/analytics/workouts/series?${new URLSearchParams(query)}`);
    if (!Array.isArray(points) || (range && (!isMeasurementDate(range.date_from) || !isMeasurementDate(range.date_to)
        || typeof range.limited !== 'boolean'))) return fail();
    const days = points.map((p: Series['points'][number]) => {
      if (!p || !isMeasurementDate(p.date) || typeof p.session_count !== 'number' || !Number.isSafeInteger(p.session_count) || p.session_count < 0
          || ![p.weight, p.reps, p.sets].every((x) => x === null || Number.isFinite(x))) return fail();
      return { date: p.date, sessions: p.session_count, sets: p.sets, reps: p.reps, weight: p.weight };
    });
    return { days, from: range?.date_from ?? from, to: range?.date_to ?? to, limited: range?.limited ?? false };
  }

  async month(period: Month) {
    const query = { year: period.year, month: period.month } satisfies MonthRead['parameters']['query'];
    const data = await this.get<CalendarMonth>(`/api/v1/calendar/month?year=${query.year}&month=${query.month}`);
    if (data.year !== query.year || data.month !== query.month || !Array.isArray(data.events)) return fail();
    const rows = data.events.map(event);
    if (new Set(rows.map((row) => row.id)).size !== rows.length || rows.some((row) => !row.date.startsWith(`${monthKey(period)}-`))) return fail();
    return rows;
  }

  async sendEvent(command: CalendarCommand) {
    const path = '/api/v1/calendar/events';
    const endpoint = command.kind === 'create' ? path : `${path}/${command.event.id}` as const;
    const replacedAttendees = command.kind === 'create' || (command.kind === 'edit' && !sameClientIds(command.event.clientIds, command.draft.clientIds));
    const options = command.kind === 'cancel' ? { method: 'DELETE' }
      : command.kind === 'create' ? jsonBody({ date: command.draft.date, time: command.draft.time,
        client_ids: command.draft.clientIds, program_id: command.draft.programId } satisfies EventCreate)
        : { ...jsonBody({ date: command.draft.date, time: command.draft.time,
          // Preserve other attendees on a date/time-only edit; the server revalidates retained links.
          ...(replacedAttendees ? { client_ids: command.draft.clientIds } : {}),
          ...(command.event.programId !== command.draft.programId ? { program_id: command.draft.programId } : {}),
        } satisfies EventUpdate), method: 'PUT' };
    const version = command.kind === 'create' ? endpoint : `${endpoint}?${new URLSearchParams({ expected_updated_at: command.event.updatedAt })}` as const;
    const { status, data } = await this.authorization.request<EventRow>(version, options);
    const expected = command.kind === 'create' ? 201 : command.kind === 'edit' ? 200 : 204;
    if (status !== expected) return fail(status === 401 || status === 403 ? 'forbidden' : status === 404 ? 'revoked'
      : status === 409 ? 'conflict' : status === 422 ? 'rejected' : 'ambiguous');
    if (command.kind === 'cancel') return;
    let saved: CalendarEvent;
    try { saved = event(data); } catch { return fail('ambiguous'); }
    const { draft } = command;
    const seconds = (time: string) => time.length === 5 ? `${time}:00` : time.slice(0, 8);
    if ((command.kind === 'edit' && saved.id !== command.event.id) || saved.status !== 'planned'
        || saved.date !== draft.date || seconds(saved.time) !== seconds(draft.time)
        || saved.programId !== draft.programId || (replacedAttendees && !sameClientIds(saved.clientIds, draft.clientIds))) return fail('ambiguous');
  }
}
