import type { AccountTheme, LoginMethod, NotificationPreference, ProfileFields } from '../domain/account-settings';
import { sameStorageOwner, uuidPattern } from '../domain/identity';
import type { LocalAccess, Session } from './session';
import type { AuthorizedResult, SettingsIssue } from './session-api';

export type AccountProfile = { user: { id: string; role: 'client' | 'trainer'; email: string | null; phone: string | null;
  email_verified: boolean; phone_verified: boolean; has_password: boolean; login_method: LoginMethod; verification_deadline_at?: string | null };
  profile: ProfileFields & { full_name: string; clients_per_month: number | null }; onboarding_completed: boolean };
export type Preferences = { theme: string };
export type NotificationPreferences = Record<NotificationPreference, boolean>;
export type Subscription = { is_active: boolean; ends_at: string | null; auto_renew: boolean; tier: string | null;
  benefits: string[]; manage_url: string; entitlements?: { selection: { required: boolean };
    limits?: { own_programs: number }; usage?: { own_programs: number };
    features?: { rest_timer: boolean; average_rest: boolean; share_results: boolean } } };
export type Referrals = { code: string; link: string; invited_count: number; active_count: number; earned_days: number };
export type Ticket = { id: string; subject: string; message: string; status: 'open' | 'answered' | 'closed'; created_at: string };
export type TicketDetail = Ticket & { replies: { id: string; body: string; author: 'user' | 'admin'; created_at: string }[] };

export type InstallPlatform = 'ios' | 'android' | 'browser' | 'native' | 'unknown';
export type InstallResult = 'accepted' | 'dismissed' | 'unavailable';
export type InstallState = { platform: InstallPlatform; installed: boolean; canPrompt: boolean };
export type PushPermission = 'unsupported' | 'install_required' | 'unconfigured' | 'prompt' | 'denied' | 'granted';
export type SettingsDevice = {
  subscribeInstall(listener: () => void): () => void;
  installSnapshot(): InstallState;
  initialInstallSnapshot(): InstallState;
  promptInstall(): Promise<InstallResult>;
  readPushPermission(): Promise<PushPermission>;
  copy(value: string): Promise<boolean>;
  referralQr(value: string): { path: string; count: number } | undefined;
};

export type ContactType = 'email' | 'phone';
export type AccountCommand = { kind: 'profile'; patch: Partial<ProfileFields> }
  | { kind: 'password'; current?: string; next: string }
  | { kind: 'requestCode'; signal: AbortSignal }
  | { kind: 'method'; method: LoginMethod; code: string }
  | { kind: 'contactPatch'; type: ContactType; value: string | null }
  | { kind: 'contactRequest'; type: ContactType; value?: string; signal: AbortSignal }
  | { kind: 'contactConfirm'; type: ContactType; target: string; change: boolean; code: string }
  | { kind: 'deleteRequest'; signal: AbortSignal }
  | { kind: 'deleteConfirm'; confirmation: 'code' | 'password'; value: string }
  | { kind: 'registerDevice' }
  | { kind: 'theme'; theme: AccountTheme }
  | { kind: 'notification'; key: NotificationPreference; value: boolean }
  | { kind: 'activate' }
  | { kind: 'autoRenew'; enabled: boolean }
  | { kind: 'createTicket'; subject: string; message: string }
  | { kind: 'reply'; ticketId: string; body: string; previousReplyIds: readonly string[] };

type Delivery = { contact: string; expires_in_seconds: number };
export type SettingsReadModels = { profile: AccountProfile; preferences: Preferences; notifications: NotificationPreferences;
  subscription: Subscription; referrals: Referrals; tickets: Ticket[]; ticket: TicketDetail };
type ReadKey = keyof SettingsReadModels;
export type SettingsReadback = { current(): boolean; get<K extends ReadKey>(key: K, id: string): SettingsReadModels[K] | undefined };
export type SettingsOutcome = { kind: 'saved'; readback: SettingsReadback } | { kind: 'codeSent'; delivery: Delivery }
  | { kind: 'deletionChallenge'; confirmation: 'code' | 'password'; expiresIn?: number }
  | { kind: 'deviceRegistered' }
  | { kind: 'uncertain' | 'offline' | 'retired' | 'unavailable' }
  | { kind: 'rejected'; status: number; reason?: SettingsIssue; retryAfter: number };
export type MutationReply = AuthorizedResult<unknown> | 'captcha_unavailable' | 'device_unavailable';
type SettingsReads = { [K in ReadKey]: (ticketId: string) => Promise<AuthorizedResult<SettingsReadModels[K]>> };
export type SettingsSource = SettingsReads & { write(command: AccountCommand): Promise<MutationReply> };
type Permit = { owner: LocalAccess['owner']; canSend(): boolean; source: SettingsSource };

const validTTL = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 86400;
const isOk = (value: unknown) => !!value && typeof value === 'object' && 'ok' in value && value.ok === true;

/** Server-first and owner-bound. Nothing here (including credential form data) is persisted or queued. */
export class AccountSettings {
  #writing = false;
  constructor(readonly access: LocalAccess, private readonly session: Session, private readonly authorize: () => Permit | undefined,
    private readonly checkSelection: () => Promise<void>) {}

  #permit() {
    if (!this.access.isCurrent() || !this.session.snapshot().online) return;
    const permit = this.authorize();
    if (permit && sameStorageOwner(permit.owner, this.access.owner) && permit.canSend()) return permit;
  }

  async read<K extends ReadKey>(key: K, ticketId = ''): Promise<SettingsReadModels[K] | undefined> {
    const permit = this.#permit();
    if (permit) return this.#read(permit, key, ticketId);
  }

  async #read<K extends ReadKey>(permit: Permit, key: K, ticketId: string): Promise<SettingsReadModels[K] | undefined> {
    if (!this.access.isCurrent() || !permit.canSend() || (key === 'ticket' && !uuidPattern.test(ticketId))) return;
    const source: SettingsReads = permit.source;
    const reply = await source[key](ticketId).catch(() => undefined);
    try { await this.checkSelection(); } catch { return; }
    if (!this.access.isCurrent() || !permit.canSend() || reply?.status !== 200) return;
    if (key === 'profile') {
      const me = reply.data as AccountProfile | undefined;
      if (me?.user?.id !== this.access.owner.userId || me.onboarding_completed !== true || !me.profile
          || (me.user.role !== 'client' && me.user.role !== 'trainer')) return;
    }
    if (key === 'ticket' && (reply.data as TicketDetail | undefined)?.id !== ticketId) return;
    return reply.data;
  }

  async write(command: AccountCommand): Promise<SettingsOutcome> {
    if (!this.access.isCurrent()) return { kind: 'retired' };
    if (!this.session.snapshot().online) return { kind: 'offline' };
    const permit = this.#permit();
    if (!permit || this.#writing || (command.kind === 'reply' && !uuidPattern.test(command.ticketId))) return { kind: 'unavailable' };
    this.#writing = true;
    try {
      try { await this.checkSelection(); } catch { return { kind: 'retired' }; }
      if (!permit.canSend() || !this.access.isCurrent()) return { kind: 'retired' };
      const reply = await permit.source.write(command).catch(() => undefined);
      try { await this.checkSelection(); } catch { return { kind: 'retired' }; }
      if (!this.access.isCurrent()) return { kind: 'retired' };
      if (reply === 'captcha_unavailable' || reply === 'device_unavailable') return { kind: 'unavailable' };
      const expected = command.kind === 'createTicket' ? 201 : 200;
      const ok = reply?.status === expected;
      const rejected = reply && [400, 401, 403, 404, 409, 422, 429].includes(reply.status);
      if (command.kind === 'password' && (ok || !rejected)) {
        // The server revokes refresh credentials on commit. Do not keep using the old
        // access JWT, even if the response was lost. Never sign a successor account out.
        await this.session.logoutAfterPasswordChange(this.access, ok ? 'changed' : 'uncertain');
        return { kind: 'retired' };
      }
      if (command.kind === 'deleteConfirm' && (ok || !rejected)) {
        const confirmed = ok && isOk(reply.data);
        await this.session.logoutAfterAccountChange(this.access, confirmed ? 'deleted' : 'deletion_uncertain');
        return { kind: 'retired' };
      }
      if (command.kind === 'contactConfirm' && command.change && command.type === 'email' && (ok || !rejected)) {
        const user = reply?.data as AccountProfile['user'] | undefined;
        const confirmed = ok && user?.id === this.access.owner.userId && user.email === command.target && user.email_verified;
        await this.session.logoutAfterAccountChange(this.access, confirmed ? 'email_changed' : 'email_change_uncertain');
        return { kind: 'retired' };
      }
      if (rejected) {
        const delay = reply.headers.get('Retry-After') ?? '';
        const retryAfter = /^\d+$/.test(delay) && Number.isSafeInteger(Number(delay)) ? Number(delay) : 0;
        return { kind: 'rejected', status: reply.status, reason: reply.reason, retryAfter };
      }
      if (!ok || !permit.canSend()) return { kind: 'uncertain' };
      if (command.kind === 'deleteRequest') {
        const data = reply.data as { confirmation?: unknown; expires_in_seconds?: unknown } | undefined;
        if (data?.confirmation === 'password' && data.expires_in_seconds == null) return { kind: 'deletionChallenge', confirmation: 'password' };
        if (data?.confirmation === 'code' && validTTL(data.expires_in_seconds)) return { kind: 'deletionChallenge', confirmation: 'code', expiresIn: data.expires_in_seconds };
        return { kind: 'uncertain' };
      }
      if (command.kind === 'registerDevice') return isOk(reply.data) ? { kind: 'deviceRegistered' } : { kind: 'uncertain' };
      if (command.kind === 'requestCode' || command.kind === 'contactRequest') {
        const delivery = reply.data as Delivery | undefined;
        if (!delivery || typeof delivery.contact !== 'string' || !validTTL(delivery.expires_in_seconds)
            || (command.kind === 'contactRequest' && command.value && command.value !== delivery.contact)) return { kind: 'uncertain' };
        return { kind: 'codeSent', delivery };
      }
      if (command.kind === 'password' || command.kind === 'deleteConfirm') return { kind: 'uncertain' };
      const readback = await this.#confirm(permit, command, reply.data).catch(() => undefined);
      if (!this.access.isCurrent()) return { kind: 'retired' };
      return readback?.current() ? { kind: 'saved', readback } : { kind: 'uncertain' };
    } finally { this.#writing = false; }
  }

  async #confirm(permit: Permit, command: Exclude<AccountCommand, { kind: 'requestCode' | 'password' | 'contactRequest' | 'deleteRequest' | 'deleteConfirm' | 'registerDevice' }>, reply: unknown) {
    // A write response is not the current server view. Reuse the verified GET result
    // in the same permit, without installing a second profile store or repeating the write.
    const current = () => this.access.isCurrent() && permit.canSend();
    const check = async <K extends ReadKey>(key: K, matches: (data: SettingsReadModels[K]) => boolean, id = ''): Promise<SettingsReadback | undefined> => {
      const data = await this.#read(permit, key, id);
      if (data == null || !matches(data)) return;
      const result: Partial<SettingsReadModels> = {};
      result[key] = data;
      return { current, get: (name, ticketId) => current() && ticketId === id ? result[name] : undefined };
    };
    switch (command.kind) {
      case 'profile': return check('profile', ({ profile }) => (Object.keys(command.patch) as (keyof ProfileFields)[])
        .every((key) => profile[key] === command.patch[key]));
      case 'method': return check('profile', ({ user }) => user.login_method === command.method);
      case 'contactPatch': return check('profile', ({ user }) => user[command.type] === command.value && !user[`${command.type}_verified`]);
      case 'contactConfirm': return check('profile', ({ user }) => user[command.type] === command.target && user[`${command.type}_verified`]);
      case 'theme': return check('preferences', (prefs) => prefs.theme === command.theme);
      case 'notification': return check('notifications', (prefs) => prefs[command.key] === command.value);
      case 'activate': return check('subscription', (status) => status.is_active && status.ends_at === null);
      case 'autoRenew': return check('subscription', (status) => status.is_active && status.auto_renew === command.enabled);
      case 'createTicket': {
        const id = reply && typeof reply === 'object' && 'id' in reply ? reply.id : undefined;
        if (typeof id !== 'string' || !uuidPattern.test(id)) return;
        return check('tickets', (tickets) => Array.isArray(tickets) && tickets.some((ticket) => ticket.id === id));
      }
      case 'reply': return check('ticket', (ticket) => Array.isArray(ticket.replies) && ticket.replies.some(
        (reply) => reply.author === 'user' && reply.body === command.body && !command.previousReplyIds.includes(reply.id)), command.ticketId);
    }
  }
}
