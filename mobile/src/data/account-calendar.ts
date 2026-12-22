import type { Month } from '../domain/trainer-workspace';
import type { WorkoutReceipt } from '../domain/personal-workout';
import type { LocalAccess } from './session';

export type AccountEvent = {
  id: string; date: string; time: string; type: 'personal' | 'with_clients';
  status: 'planned' | 'completed' | 'cancelled'; ownerName: string;
  programName: string | null; sessionId: string | null;
  receivedProgramId?: string; updatedAt?: string; canCompleteReceived: boolean;
};
export interface AccountCalendarSource {
  month(period: Month): Promise<(AccountEvent & { attendeeIds: readonly string[] })[]>;
  role(): Promise<'client' | 'trainer'>;
  activeCard(): Promise<string | undefined>;
  summary(id: string): Promise<WorkoutReceipt>;
}
type Permit = { current(): boolean; source: AccountCalendarSource };

/** Online read model, not persisted. A calendar reference is not a sync receipt. */
export class AccountCalendar {
  constructor(readonly access: LocalAccess, private readonly authorize: () => Permit | undefined,
    private readonly checkSelection: () => Promise<void>) {}

  private async check(permit: Permit) {
    await this.checkSelection();
    if (!this.access.isCurrent() || !permit.current()) throw new Error('calendar-read-unavailable');
  }

  private async read<T>(load: (source: AccountCalendarSource, check: () => Promise<void>) => Promise<T>) {
    const permit = this.authorize();
    if (!permit) throw new Error('calendar-read-unavailable');
    const check = () => this.check(permit);
    await check();
    try { return await load(permit.source, check); }
    finally { await check(); }
  }

  assignments = (period: Month) => this.read(async (source, check) => {
    if (await source.role() !== 'client') return undefined;
    await check();
    const events = (await source.month(period)).filter((event) => event.type === 'with_clients');
    if (!events.length) return [];
    // The server authorizes the month. A second read of the active card prevents
    // publishing a month response captured before unlink (or a switch of trainer).
    await check();
    const cardId = await source.activeCard();
    return cardId ? events.flatMap(({ attendeeIds, ...event }) => attendeeIds.includes(cardId) ? [event] : []) : [];
  });

  summary = (id: string) => this.read((source) => source.summary(id));
}
