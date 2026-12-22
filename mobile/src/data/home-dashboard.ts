import type { LocalAccess } from './session';

export type HomeMetric = 'weight' | 'waist' | 'chest' | 'hips' | 'biceps' | 'thigh';
export type HomeSelection = { metric: HomeMetric; recordId?: string; strengthId?: string };
export type HomePoint = { date: string; value: number };
export type HomeSummary = {
  month_workout_count: number;
  personal_record: { exercise_id: string; exercise_name: string; weight: number } | null;
  measurement_chart: { points: HomePoint[] };
  strength_chart: { points: HomePoint[] };
  defaultStrengthName?: string;
  week: { date: string; has_personal_workout: boolean; has_client_workout: boolean }[];
};
export type HomeExercise = { exercise_id: string; exercise_name: string };
export type HomeNotice = {
  id: string; title: string; body: string; is_read: boolean; created_at: string;
  type: 'workout_reminder' | 'subscription' | 'referral' | 'support' | 'system' | 'link_request' | 'account';
  requestId?: string;
};
export type HomeFeed = { items: HomeNotice[]; unread: number; total: number };
export interface NotificationReadQueue {
  notificationMarks(): Promise<string[]>;
  changeNotificationMarks(ids: string[], pending: boolean): Promise<string[]>;
}

export interface HomeSource {
  summary(selection: HomeSelection): Promise<HomeSummary>;
  exercises(): Promise<HomeExercise[]>;
  notifications(offset: number): Promise<HomeFeed>;
  markRead(id?: string): Promise<void>;
}

type Permit = { current(): boolean; source: HomeSource };

export class HomeDashboard {
  private feed?: HomeFeed & { nextOffset: number };
  private readonly pending = new Set<string>();
  private flushing?: Promise<void>;
  private revision = 0;
  constructor(readonly access: LocalAccess, private readonly authorize: () => Permit | undefined,
    private readonly checkSelection: () => Promise<void>, private readonly queue: NotificationReadQueue) {}

  private async request<T>(perform: (source: HomeSource) => Promise<T>) {
    const permit = this.authorize();
    const check = async () => {
      await this.checkSelection();
      if (!permit?.current() || !this.access.isCurrent()) throw new Error('home-unavailable');
    };
    if (!permit) throw new Error('home-unavailable');
    await check();
    const result = await perform(permit.source);
    await check();
    return result;
  }

  summary = (selection: HomeSelection) => this.request((source) => source.summary(selection));
  exercises = () => this.request((source) => source.exercises());
  cachedFeed() {
    if (!this.access.isCurrent() || !this.feed) return undefined;
    const items = this.feed.items.map((item) => this.pending.has(item.id) ? { ...item, is_read: true } : item);
    const queued = this.feed.items.filter((item) => !item.is_read && this.pending.has(item.id)).length;
    return { ...this.feed, items, unread: Math.max(0, this.feed.unread - queued), pending: this.pending.size };
  }

  async notifications(offset = 0) {
    const revision = ++this.revision;
    try { await this.flushReads(); }
    catch {
      // A failed receipt sync can coexist with a readable feed. Retain pending IDs for the next refresh.
    }
    const result = await this.request((source) => source.notifications(offset));
    if (revision !== this.revision) return this.cachedFeed();
    const items = offset ? [...(this.feed?.items ?? []), ...result.items] : result.items;
    this.feed = { ...result, nextOffset: offset + result.items.length, items: [...new Map(items.map((item) => [item.id, item])).values()] };
    return this.cachedFeed();
  }

  async markRead(id: string | undefined, online: boolean) {
    if (!this.access.isCurrent()) return;
    if (!online) {
      const ids = this.feed?.items.filter((item) => !item.is_read && (!id || item.id === id)).map((item) => item.id) ?? [];
      this.replacePending(await this.queue.changeNotificationMarks(ids, true));
      return;
    }
    await this.flushReads();
    await this.request((source) => source.markRead(id));
    this.revision++;
    this.applyRead(id);
  }

  private flushReads() {
    if (!this.flushing) this.flushing = (async () => {
      const ids = await this.queue.notificationMarks();
      this.replacePending(ids);
      for (const id of ids) {
        await this.request((source) => source.markRead(id));
        this.applyRead(id);
        this.replacePending(await this.queue.changeNotificationMarks([id], false));
      }
    })().finally(() => { this.flushing = undefined; });
    return this.flushing;
  }

  /** Lives with the owner scope, independently of the notification screen. */
  startReadDrain(available: () => boolean) {
    let stopped = false;
    const wake = async () => {
      if (stopped || !available() || !this.access.isCurrent()) return;
      try { await this.flushReads(); }
      catch { /* Durable marks remain queued until the next authorized wake. */ }
    };
    const timer = setInterval(() => void wake(), 15_000);
    void wake();
    return { wake, stop() { stopped = true; clearInterval(timer); } };
  }

  private replacePending(ids: string[]) {
    this.pending.clear();
    for (const id of ids) this.pending.add(id);
  }

  private applyRead(id?: string) {
    if (!this.feed) return;
    const unread = id ? Math.max(0, this.feed.unread - Number(this.feed.items.some((item) => item.id === id && !item.is_read))) : 0;
    this.feed = { ...this.feed, unread, items: this.feed.items.map((item) => !id || item.id === id ? { ...item, is_read: true } : item) };
  }
}
