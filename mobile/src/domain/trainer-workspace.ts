import { isMeasurementDate, localDate } from './measurements';

export type ClientOverview = { cardId: string; name: string; since: string; workoutCount: number };
export type WorkoutDay = { date: string; sessions: number; sets: number | null; reps: number | null; weight: number | null };
export type WorkoutResults = { days: WorkoutDay[]; from: string; to: string; limited: boolean };
export type Month = { year: number; month: number };
export type EventDraft = { date: string; time: string; clientIds: string[]; programId: string | null };
export type CalendarEvent = EventDraft & {
  id: string; programName: string | null; updatedAt: string; sessionId: string | null; type: 'personal' | 'with_clients'; status: 'planned' | 'completed' | 'cancelled';
};
export type CalendarCommand = { kind: 'create'; draft: EventDraft }
  | { kind: 'edit'; event: CalendarEvent; draft: EventDraft } | { kind: 'cancel'; event: CalendarEvent };

export const monthOf = (date: string): Month => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });
export const monthKey = ({ year, month }: Month) => `${year}-${String(month).padStart(2, '0')}`;
export const shiftMonth = ({ year, month }: Month, step: -1 | 1) => monthOf(localDate(new Date(year, month - 1 + step, 1)));
export const inCalendar = ({ year }: Month) => year >= 2020 && year <= 2100;
export const calendarTime = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/;
export const serverDay = () => new Date().toISOString().slice(0, 10);
export const validEventDate = (date: string) => isMeasurementDate(date) && inCalendar(monthOf(date)) && date >= serverDay();
export const sameClientIds = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
export const sameEvent = (a: CalendarEvent, b: CalendarEvent) => a.id === b.id && a.date === b.date && a.time === b.time
  && a.updatedAt === b.updatedAt && a.type === b.type && a.status === b.status && a.programId === b.programId && sameClientIds(a.clientIds, b.clientIds);

// Keep the owner's event, but only hydrate attendees from a fresh confirmed roster.
export const scopeEvent = (event: CalendarEvent, active: ReadonlySet<string>): CalendarEvent =>
  ({ ...event, clientIds: event.clientIds.filter((id) => active.has(id)) });
