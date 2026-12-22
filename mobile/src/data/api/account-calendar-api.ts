import { uuidPattern } from '../../domain/identity';
import { isMeasurementDate } from '../../domain/measurements';
import { calendarTime, inCalendar, monthKey, type Month } from '../../domain/trainer-workspace';
import type { AccountCalendarSource, AccountEvent } from '../account-calendar';
import type { ServerAuthorization } from '../session';
import type { paths } from './schema';
import { TrainerClientApi } from './trainer-client-api';
import { WorkoutReads } from './workout-reads';

type MonthRead = paths['/api/v1/calendar/month']['get'];
type CalendarMonth = MonthRead['responses'][200]['content']['application/json'];
const uuid = (v: unknown): v is string => typeof v === 'string' && uuidPattern.test(v);
const invalid = (): never => { throw new Error('calendar-read-unavailable'); };

export class AccountCalendarApi implements AccountCalendarSource {
  constructor(private readonly auth: ServerAuthorization) {}
  role = () => new TrainerClientApi(this.auth).role();
  activeCard = async () => (await new TrainerClientApi(this.auth).trainer())?.id;
  summary = (id: string) => uuid(id) ? new WorkoutReads(this.auth).summary(id) : invalid();

  async month(period: Month) {
    const { year, month } = period satisfies MonthRead['parameters']['query'];
    if (!Number.isInteger(year) || !inCalendar(period) || !Number.isInteger(month) || month < 1 || month > 12) return invalid();
    const { status, data } = await this.auth.request<CalendarMonth>(
      `/api/v1/calendar/month?year=${year}&month=${month}`);
    if (status !== 200 || !data || data.year !== year || data.month !== month || !Array.isArray(data.events)) return invalid();
    const days = `${monthKey(period)}-`;
    const seen = new Set<string>();
    return data.events.map((row): AccountEvent & { attendeeIds: string[] } => {
      if (!row || !uuid(row.id) || seen.has(row.id) || typeof row.date !== 'string' || !isMeasurementDate(row.date)
          || !row.date.startsWith(days) || typeof row.time !== 'string' || !calendarTime.test(row.time)
          || (row.type !== 'personal' && row.type !== 'with_clients')
          || (row.status !== 'planned' && row.status !== 'completed' && row.status !== 'cancelled')
          || typeof row.owner_name !== 'string' || (row.program_name !== null && typeof row.program_name !== 'string')
          || (row.workout_session_id != null && !uuid(row.workout_session_id))
          || (row.received_program_id !== undefined && !uuid(row.received_program_id))
          || (row.updated_at !== undefined && !Number.isFinite(Date.parse(row.updated_at)))) return invalid();
      seen.add(row.id);
      const clients = row.clients ?? [];
      if (!Array.isArray(clients)) return invalid();
      const attendeeIds = clients.map((client) => uuid(client?.client_id) ? client.client_id : invalid());
      return { id: row.id, date: row.date, time: row.time, type: row.type, status: row.status, ownerName: row.owner_name,
        programName: row.program_name, sessionId: row.workout_session_id ?? null, attendeeIds, updatedAt: row.updated_at,
        receivedProgramId: row.received_program_id, canCompleteReceived: row.can_complete_received_workout === true };
    });
  }
}
