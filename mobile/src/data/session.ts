import { sameStorageOwner, uuidPattern, type StorageOwner } from '../domain/identity';
import type { AccountCommand, AccountReply, OnboardingInput, OnboardingProfile, OnboardingResult } from './account';
import type { Authenticated, AuthorizedResult, Credentials, Me, ResponseReader, SessionApi, SignInReply } from './session-api';
import type { SessionStorage, StoredRefresh, StoredSelection } from './session-storage';

type ServerState = 'unconfirmed' | 'authorized' | 'needs_auth';
type Phase = 'loading' | 'idle' | 'login' | 'checking';
type Notice = 'storage_failed' | 'revoke_unconfirmed';
type RegistrationIdentity = { email: string; requireVerified: boolean };
export type AccountExit = 'deleted' | 'deletion_uncertain' | 'email_changed' | 'email_change_uncertain';
type SignInError = 'credentials' | 'password_or_challenge' | 'invalid_code' | 'expired' | 'attempts_exceeded'
  | 'rate_limited' | 'captcha_unavailable' | 'captcha_failed' | 'unavailable' | 'verification_failed';
type SignInStep = { kind: 'password_after_code' }
  | { kind: 'code' | 'code_after_password'; expiresAt: number; resendAt: number; expired?: boolean };
type SignInState = { step?: SignInStep; error?: SignInError; verifyAt?: number };
type SignInMethod = 'password' | 'code';
type Attempt = {
  contact: string; abort: AbortController; step?: SignInStep; challenge?: string; verifyAt?: number;
  selectionBefore?: StoredSelection;
};

const resendDelayMs = 60_000; // UI minimum; the server can return a longer Retry-After.
function deadline(seconds: number): number | undefined {
  const value = Date.now() + seconds * 1_000;
  if (Number.isSafeInteger(seconds) && seconds > 0 && Number.isSafeInteger(value)) return value;
}

export interface LocalAccess {
  readonly owner: StorageOwner;
  isCurrent(): boolean;
}

export interface ServerAuthorization extends LocalAccess {
  canSend(): boolean;
  request<T>(path: `/api/v1/${string}`, options?: RequestInit, read?: ResponseReader<T>): Promise<AuthorizedResult<T>>;
}

interface Snapshot {
  readonly online: boolean;
  readonly phase: Phase;
  readonly identity?: StorageOwner;
  readonly local?: LocalAccess;
  readonly server: ServerState;
  readonly notice?: Notice;
  readonly passwordChange?: 'changed' | 'uncertain';
  readonly accountExit?: AccountExit;
  readonly signIn?: SignInState;
  readonly retryAt?: number;
  readonly onboardingPending?: boolean;
  readonly onboardingUncertain?: boolean;
  readonly onboarding?: OnboardingProfile;
}

interface Scope {
  identity?: StorageOwner;
  onboardingPending?: boolean;
  onboardingJob?: boolean;
  signIn?: Attempt;
  account?: AbortController;
  refresh?: string;
  access?: string;
  job?: Promise<void>;
  rejectAccess?: boolean;
  rotated?: Credentials;
}

// A retired network response cannot enqueue a write. If retirement happens while
// a write is already in progress, the next bootstrap/clear runs *after* that write.
let storageTail = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const next = storageTail.then(task);
  storageTail = next.then(() => undefined, () => undefined);
  return next;
}

function ownerFrom(value: unknown, origin: string): StorageOwner | undefined {
  if (!value || typeof value !== 'object') return;
  const { apiEnvironment, userId } = value as Partial<StorageOwner>;
  if (apiEnvironment === origin && typeof userId === 'string' && uuidPattern.test(userId)) {
    return Object.freeze({ apiEnvironment, userId });
  }
}

function selectionFrom(value: unknown, origin: string): StoredSelection | undefined {
  const owner = ownerFrom(value, origin);
  if (!owner) return;
  // Accept an old dev build's denial conservatively, never as a grant.
  const pending = (value as StoredSelection).onboardingPending === true || 'onboardingFence' in (value as object);
  return { ...owner, ...(pending && { onboardingPending: true }) };
}

// Profile answers prefill the form only. The server boolean decides admission.
function onboardingProfile(me: Me): OnboardingProfile | undefined {
  const { role } = me.user;
  const p = me.profile;
  if ((role !== 'client' && role !== 'trainer') || !p ||
      (p.gender !== null && p.gender !== 'male' && p.gender !== 'female') ||
      (p.birth_date !== null && (typeof p.birth_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.birth_date)))) return;
  return { role, gender: p.gender, birth_date: p.birth_date, clients_per_month: p.clients_per_month };
}
function isToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]+$/.test(value) && value.length <= 2048;
}

function tokenPair(value?: Credentials): value is Credentials {
  return !!value && isToken(value.access_token) && isToken(value.refresh_token)
    && (value.token_type === undefined || (typeof value.token_type === 'string' && value.token_type.toLowerCase() === 'bearer'));
}

/** In-memory session coordinator. Local identity, local access and a revocable
 * server permit are intentionally distinct. No raw credentials in snapshots. */
export class Session {
  #scope: Scope = {};
  #permit?: { auth: ServerAuthorization; abort: AbortController; expiresAt: number; timer: ReturnType<typeof setTimeout> };
  #snapshot: Snapshot = { phase: 'loading', online: false, server: 'unconfirmed' };
  #listeners = new Set<() => void>();
  #codeCooldowns = new Map<string, { until: number; passwordChallenge: boolean }>();
  #unsubscribe?: () => void;

  constructor(private readonly api: SessionApi, private readonly store: SessionStorage) {}

  get origin() { return this.api.origin; }

  snapshot = () => this.#snapshot;
  subscribe = (notify: () => void) => {
    this.#listeners.add(notify);
    return () => { this.#listeners.delete(notify); };
  };

  #publish(patch: Partial<Snapshot>) {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const notify of this.#listeners) notify();
  }

  #dropPermit() {
    const permit = this.#permit;
    this.#permit = undefined;
    if (permit) {
      clearTimeout(permit.timer);
      permit.abort.abort();
    }
  }

  #retire(phase: Phase, identity?: StorageOwner) {
    this.#dropPermit();
    const previous = this.#scope;
    const onboardingPending = identity && previous.onboardingPending;
    this.#scope = { identity, onboardingPending };
    previous.signIn?.abort.abort();
    previous.account?.abort();
    this.#publish({ phase, local: undefined, identity, server: identity ? 'needs_auth' : 'unconfirmed', notice: undefined, signIn: undefined,
      onboardingPending, onboardingUncertain: undefined, onboarding: undefined, passwordChange: undefined });
    return previous;
  }

  #matches(owner: StorageOwner) { return this.store.matches?.(owner) ?? true; }

  async bootstrap(online: boolean) {
    this.#retire('loading');
    const scope = this.#scope;
    this.#publish({ online });
    this.#unsubscribe?.();
    this.#unsubscribe = this.store.subscribe?.(() => { this.#retire('idle'); });
    try {
      await serialized(async () => {
        if (scope !== this.#scope) return;
        const selected = selectionFrom(await this.store.readSelection(), this.origin);
        if (!selected || scope !== this.#scope) return;
        const identity = ownerFrom(selected, this.origin)!;
        scope.identity = identity;
        scope.onboardingPending = selected.onboardingPending;
        try {
          const record = await this.store.vault?.read() as Partial<StoredRefresh> | undefined;
          if (ownerFrom(record?.owner, this.origin)?.userId === identity.userId && isToken(record?.refresh)) {
            scope.refresh = record.refresh;
          }
        } catch { /* Locked/unavailable Keychain is not authorization. The local marker remains usable. */ }
      });
      if (scope !== this.#scope) return;
      this.#publish({ phase: 'idle', identity: scope.identity, onboardingPending: scope.onboardingPending,
        server: scope.identity && !scope.refresh ? 'needs_auth' : 'unconfirmed' });
      await this.revalidate();
    } catch {
      if (scope === this.#scope) this.#publish({ phase: 'idle', notice: 'storage_failed' });
    }
  }

  dispose() {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#retire('idle');
  }

  setOnline(online: boolean) {
    if (online === this.#snapshot.online) return;
    if (!online) this.#dropPermit();
    this.#publish({ online, ...(!online && { server: 'unconfirmed' as const }) });
    if (online) void this.revalidate();
    else {
      this.#scope.account?.abort();
      if (this.#scope.signIn) this.cancelSignIn();
    }
  }

  openLocal(): boolean {
    const scope = this.#scope;
    const owner = this.#snapshot.identity;
    if (this.#snapshot.phase === 'login' || scope.signIn || scope.onboardingPending || !owner || scope.identity !== owner || !this.#matches(owner)) return false;
    if (!this.#snapshot.local) this.#publish({ local: this.#local(scope, owner) });
    return true;
  }

  #local(scope: Scope, owner: StorageOwner): LocalAccess {
    return Object.freeze({ owner, isCurrent: () => scope === this.#scope && !scope.onboardingPending && this.#matches(owner) });
  }

  authorization(owner: StorageOwner): ServerAuthorization | undefined {
    if (this.#scope.onboardingPending) return;
    const permit = this.#permit;
    if (permit) this.#expire(permit.auth, permit.expiresAt);
    return permit && sameStorageOwner(permit.auth.owner, owner) && permit.auth.canSend() ? permit.auth : undefined;
  }

  #expire(auth: ServerAuthorization, expiresAt: number) {
    if (this.#permit?.auth !== auth || Date.now() < expiresAt || this.#snapshot.server !== 'authorized') return;
    const scope = this.#scope;
    scope.rejectAccess = true;
    this.#dropPermit();
    this.#publish({ server: scope.refresh ? 'unconfirmed' : 'needs_auth' });
    if (scope.refresh) queueMicrotask(() => { if (scope === this.#scope) void this.revalidate(); });
  }

  #scheduleExpiry(auth: ServerAuthorization, expiresAt: number): ReturnType<typeof setTimeout> {
    const delay = Math.min(2_147_483_647, Math.max(1, expiresAt - Date.now()));
    return setTimeout(() => {
      const permit = this.#permit;
      if (permit?.auth !== auth) return;
      // A timer can wake before the wall-clock deadline, especially after a clock adjustment.
      if (Date.now() < expiresAt) permit.timer = this.#scheduleExpiry(auth, expiresAt);
      else this.#expire(auth, expiresAt);
    }, delay);
  }

  #allow(scope: Scope, owner: StorageOwner, access: string) {
    if (scope !== this.#scope || !this.#matches(owner)) return;
    this.#dropPermit();
    const abort = new AbortController();
    const expiresAt = this.api.accessExpiry(access);
    const local = scope.onboardingPending ? undefined : this.#snapshot.local ?? this.#local(scope, owner);
    const isCurrent = () => scope === this.#scope && this.#matches(owner) && this.#permit?.auth === auth;
    const canSend = () => isCurrent() && this.#snapshot.online && this.#snapshot.server === 'authorized' && Date.now() < expiresAt;
    const auth: ServerAuthorization = Object.freeze({
      owner, isCurrent, canSend,
      request: async <T>(path: `/api/v1/${string}`, options?: RequestInit, read?: ResponseReader<T>) => {
        if (!canSend()) return { status: 401, headers: new Headers(), data: undefined };
        const result = await this.api.request<T>(access, path, { ...options, signal: abort.signal }, read);
        if (!isCurrent()) throw new Error('Server permit retired');
        if (result.status === 401 && result.reason !== 'invalid_password') {
          scope.rejectAccess = true;
          this.#publish({ server: 'needs_auth' });
        }
        return result;
      },
    });
    if (expiresAt <= Date.now()) { this.#publish({ server: 'needs_auth' }); return; }
    const timer = this.#scheduleExpiry(auth, expiresAt);
    this.#permit = { auth, abort, expiresAt, timer };
    this.#publish({ local, server: 'authorized' });
  }

  async #revoke(refresh?: string): Promise<boolean> {
    if (!refresh) return true;
    if (!this.#snapshot.online) return false;
    try { return (await this.api.logout(refresh)).status === 200; }
    catch { return false; }
  }

  #clear() {
    // If the platform can fence the marker synchronously, a hard reload cannot
    // revive it while durable cleanup is still queued. Always attempt cleanup.
    try { this.store.fenceSelectionClear?.(); } catch { /* Async clear remains authoritative. */ }
    return serialized(async () => {
      // Try both even if one write fails. A deleted marker prevents bootstrap
      // from using credentials left behind by a failed vault deletion.
      const [selection, vault] = await Promise.allSettled([this.store.writeSelection(), this.store.vault?.write()]);
      return selection.status === 'fulfilled' && vault.status === 'fulfilled';
    });
  }

  async logoutAfterPasswordChange(access: LocalAccess, outcome: 'changed' | 'uncertain') {
    if (this.#snapshot.local !== access || !access.isCurrent()) return;
    await this.#logout(outcome);
  }

  async logoutAfterAccountChange(access: LocalAccess, accountExit: AccountExit) {
    if (this.#snapshot.local !== access || !access.isCurrent()) return;
    await this.#logout(undefined, accountExit);
  }

  logout() { return this.#logout(); }

  async #logout(passwordChange?: Snapshot['passwordChange'], accountExit?: AccountExit) {
    const previous = this.#retire('loading'); // synchronous barrier before disk or network I/O
    const scope = this.#scope;
    if (passwordChange || accountExit) this.#publish({ passwordChange, accountExit });
    const [cleared, revoked] = await Promise.all([this.#clear().then((ok) => {
      if (scope === this.#scope) this.#publish({ phase: 'idle', notice: ok ? undefined : 'storage_failed' });
      return ok;
    }), this.#revoke(previous.refresh)]);
    if (scope === this.#scope && cleared && !revoked) this.#publish({ notice: 'revoke_unconfirmed' });
  }

  cancelSignIn() {
    if (this.#scope.signIn) this.#retire('idle', this.#scope.identity);
    else if (this.#snapshot.signIn) this.#publish({ signIn: undefined });
  }

  async accountRequest(input: AccountCommand, signal: AbortSignal): Promise<AccountReply> {
    const offline = { status: 0, issue: 'offline' } as const;
    const retired = { status: 0, issue: 'retired' } as const;
    const unavailable = { status: 0, issue: 'unavailable' } as const;
    if (!this.#snapshot.online) return offline;
    const scope = this.#scope;
    if (signal.aborted || scope.account || this.#snapshot.phase !== 'idle' || this.#snapshot.server === 'authorized') return retired;
    if (!this.api.account) return unavailable;
    if (input.kind !== 'verifyRegistration' && input.kind !== 'completeRegistration') {
      const abort = new AbortController();
      const cancel = () => abort.abort();
      scope.account = abort;
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const { auth: _auth, ...reply } = await this.api.account(input, abort.signal);
        if (signal.aborted || scope !== this.#scope) return retired;
        return abort.signal.aborted && reply.issue === 'captcha_unavailable' ? offline : reply;
      } catch { // config could not be read; no POST dispatched
        return signal.aborted || scope !== this.#scope ? retired : abort.signal.aborted ? offline : unavailable;
      } finally {
        scope.account = undefined;
        signal.removeEventListener('abort', cancel);
      }
    }

    let response: AccountReply = unavailable;
    // Registration verification enters the exact same selection, /me and
    // vault pipeline as login. A late token pair is revoked, never installed.
    await this.#startSignIn(input.email, async (scope, attempt) => {
      if (signal.aborted) { if (scope === this.#scope) this.cancelSignIn(); return; }
      const cancel = () => { if (scope === this.#scope && this.#scope.signIn === attempt) this.cancelSignIn(); };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const { auth, ...reply } = await this.api.account!(input, attempt.abort.signal);
        if (reply.status === 200 && auth) {
          const expected = { email: input.email, requireVerified: input.kind === 'verifyRegistration' };
          const error = await this.#confirmSignIn(scope, attempt, auth, expected).catch(() => 'verification_failed' as const);
          response = error ? { status: 0, issue: 'verification_failed' } : reply;
        } else response = reply.status === 200 ? { status: 0, issue: 'verification_failed' } : reply;
        if (scope !== this.#scope) response = retired;
      } finally { signal.removeEventListener('abort', cancel); }
    }, true);
    return signal.aborted ? retired : response;
  }

  async finishOnboarding(input: OnboardingInput): Promise<OnboardingResult> {
    const scope = this.#scope;
    const permit = this.#permit;
    const { identity, access } = scope;
    if (!scope.onboardingPending || this.#snapshot.onboardingUncertain || !this.#snapshot.onboarding || !identity || !access || !permit?.auth.canSend()
        || scope.onboardingJob || !this.api.finishOnboarding) return 'unavailable';
    const current = () => scope === this.#scope && this.#matches(identity);
    const uncertain = () => {
      if (!current()) return 'retired' as const;
      this.#publish({ onboardingUncertain: true });
      return 'uncertain' as const;
    };
    scope.onboardingJob = true;
    try {
      const result = await this.api.finishOnboarding(access, input, permit.abort.signal).catch(() => ({ status: 0 }));
      if (!current()) return 'retired';
      if (result.status === 422) return 'invalid';
      if (result.status === 401) {
        scope.rejectAccess = true;
        this.#publish({ server: 'needs_auth' });
        return 'unavailable';
      }
      // Only read back, never replay a possibly committed write. The status
      // is scoped to the same owner and generation even after a lost reply.
      if (!this.#snapshot.online) return uncertain();
      const me = await this.#me(access, identity);
      if (!current()) return 'retired';
      if (me.status === 'invalid') { await this.#forget(scope, true); return 'retired'; }
      if (me.status === 'unauthorized') {
        scope.rejectAccess = true;
        this.#publish({ server: 'needs_auth' });
        return uncertain();
      }
      if (me.status !== 'valid') return uncertain();
      if (!await this.#recordOnboarding(scope, identity, me.onboarding)) return 'retired';
      if (me.onboarding) return 'pending';
      if (this.#snapshot.online) this.#allow(scope, identity, access);
      return 'saved';
    } catch { return uncertain(); }
    finally { scope.onboardingJob = false; }
  }

  codeRequestAt(contact: string, method: SignInMethod): number | undefined {
    const entry = this.#codeCooldowns.get(contact.trim().toLowerCase());
    return entry && (method === 'code' || entry.passwordChallenge) ? entry.until : undefined;
  }

  login({ contact, password }: { contact: string; password: string }) {
    if (Date.now() < (this.codeRequestAt(contact, 'password') ?? 0)) return;
    return this.#startSignIn(contact, (scope, attempt) => this.#password(scope, attempt, password));
  }

  requestCode(contact: string) {
    if (Date.now() < (this.codeRequestAt(contact, 'code') ?? 0)) return;
    return this.#startSignIn(contact, (scope, attempt) => this.#sendCode(scope, attempt));
  }

  resendCode() {
    const scope = this.#scope;
    const attempt = scope.signIn;
    if (this.#snapshot.phase !== 'idle' || attempt?.step?.kind !== 'code' || !this.#canSendCode()
        || Date.now() < attempt.step.resendAt) return;
    return this.#perform(scope, attempt, () => this.#sendCode(scope, attempt));
  }

  completePassword(password: string) {
    const scope = this.#scope;
    const attempt = scope.signIn;
    if (this.#snapshot.phase !== 'idle' || attempt?.step?.kind !== 'password_after_code' || !this.#canSendCode()) return;
    return this.#perform(scope, attempt, () => this.#password(scope, attempt, password));
  }

  verifyCode(code: string) {
    const scope = this.#scope;
    const attempt = scope.signIn;
    const step = attempt?.step;
    if (this.#snapshot.phase !== 'idle' || !this.#snapshot.online || !attempt || !step || step.kind === 'password_after_code'
        || Date.now() < (attempt.verifyAt ?? 0)) return;
    if (step.expired || Date.now() >= step.expiresAt) {
      this.#publish({ signIn: { step, error: 'expired' } });
      return;
    }
    return this.#perform(scope, attempt, async () => {
      const reply = await this.api.verifyCode({ contact: attempt.contact, code, challenge_token: attempt.challenge });
      const data = reply.data;
      if (reply.status === 200 && data?.auth && !data.two_factor_required && !data.challenge_token) {
        return this.#confirmSignIn(scope, attempt, data.auth);
      }
      if (scope !== this.#scope) return;
      if (reply.status === 200 && data?.two_factor_required === true && !data.auth && isToken(data.challenge_token)
          && step.kind === 'code') {
        attempt.challenge = data.challenge_token;
        attempt.step = { kind: 'password_after_code' };
        attempt.verifyAt = undefined;
        return;
      }
      if (reply.issue === 'verification_attempts_exceeded' || reply.issue === 'verification_code_expired'
          || reply.status === 404 || (reply.status === 401 && step.kind === 'code_after_password')) {
        attempt.step = { ...step, expired: true };
        return reply.issue === 'verification_attempts_exceeded' ? 'attempts_exceeded' : 'expired';
      }
      return this.#failure(reply, reply.status === 422 ? 'invalid_code' : 'unavailable', attempt);
    });
  }

  #canSendCode() { return this.#snapshot.online && Date.now() >= (this.#snapshot.retryAt ?? 0); }

  async #startSignIn(contact: string, send: (scope: Scope, attempt: Attempt) => Promise<SignInError | void>, registration = false) {
    if ((!registration && !this.#canSendCode()) || !this.#snapshot.online || this.#snapshot.phase === 'loading') return;
    // Keep only the prior confirmed marker for explicit offline access after
    // a failed/cancelled attempt. Retire its local lease and server permit now.
    const previous = this.#retire('login', this.#scope.identity);
    const scope = this.#scope;
    const attempt: Attempt = { contact, abort: new AbortController() };
    scope.signIn = attempt;
    void this.#revoke(previous.refresh);
    return this.#perform(scope, attempt, async () => {
      try {
        await serialized(async () => {
          if (scope !== this.#scope) return;
          // Refresh the storage CAS baseline (e.g. after another tab logged
          // out), without adopting or granting local access to that selection.
          attempt.selectionBefore = selectionFrom(await this.store.readSelection(), this.origin);
          if (scope === this.#scope) await this.store.vault?.write();
        });
      } catch {
        if (scope === this.#scope) this.#publish({ notice: 'storage_failed' });
        return;
      }
      if (scope !== this.#scope) return;
      return send(scope, attempt);
    });
  }

  async #perform(scope: Scope, attempt: Attempt, send: () => Promise<SignInError | void>) {
    this.#publish({ phase: 'login', signIn: { step: attempt.step } });
    let error: SignInError | void;
    try { error = await send(); }
    catch { error = 'unavailable'; }
    if (scope !== this.#scope) return;
    const { step, verifyAt } = attempt;
    if (!step) scope.signIn = undefined;
    this.#publish({ phase: 'idle', signIn: step || error ? { step, error: error || undefined, verifyAt } : undefined });
  }

  #failure(reply: SignInReply<unknown>, fallback: SignInError, verify?: Attempt): SignInError {
    if (reply.status === 429) {
      const retryAt = deadline(reply.retryAfterSeconds ?? 0) ?? Date.now() + resendDelayMs;
      if (verify) verify.verifyAt = retryAt;
      else this.#publish({ retryAt });
      return 'rate_limited';
    }
    if (reply.issue === 'captcha_unavailable' || reply.issue === 'captcha_failed') return reply.issue;
    return fallback;
  }

  #codeStep(contact: string, kind: 'code' | 'code_after_password', seconds: number): SignInStep | undefined {
    const expiresAt = deadline(seconds);
    if (!expiresAt) return;
    const now = Date.now();
    const resendAt = now + resendDelayMs;
    for (const [key, limit] of this.#codeCooldowns) if (limit.until <= now) this.#codeCooldowns.delete(key);
    this.#codeCooldowns.set(contact.trim().toLowerCase(), { until: resendAt, passwordChallenge: kind === 'code_after_password' });
    return { kind, expiresAt, resendAt };
  }

  async #sendCode(scope: Scope, attempt: Attempt): Promise<SignInError | void> {
    const reply = await this.api.requestCode(attempt.contact, attempt.abort.signal);
    if (scope !== this.#scope) return;
    const step = reply.status === 200 && reply.data && this.#codeStep(attempt.contact, 'code', reply.data.expires_in_seconds);
    if (!step) return this.#failure(reply, 'unavailable');
    attempt.step = step;
    attempt.verifyAt = undefined;
  }

  async #password(scope: Scope, attempt: Attempt, password: string): Promise<SignInError | void> {
    const reply = await this.api.login({ contact: attempt.contact, password, challenge_token: attempt.challenge }, attempt.abort.signal);
    const data = reply.data;
    if (reply.status === 200 && data && typeof data === 'object' && 'tokens' in data) {
      return this.#confirmSignIn(scope, attempt, data);
    }
    if (scope !== this.#scope) return;
    if (reply.status === 200 && data && 'two_factor_required' in data && data.two_factor_required === true
        && !attempt.challenge && isToken(data.challenge_token)) {
      const step = this.#codeStep(attempt.contact, 'code_after_password', data.expires_in_seconds);
      if (step) { attempt.challenge = data.challenge_token; attempt.step = step; return; }
    }
    return this.#failure(reply, reply.status !== 401 ? 'unavailable' : attempt.challenge ? 'password_or_challenge' : 'credentials');
  }

  async #confirmSignIn(scope: Scope, attempt: Attempt, auth: Authenticated, expected?: RegistrationIdentity): Promise<SignInError | void> {
    if (!tokenPair(auth.tokens)) return 'verification_failed';
    let saved = false;
    try {
      if (scope !== this.#scope) return;
      attempt.step = undefined;
      attempt.challenge = undefined;
      const owner = ownerFrom({ userId: auth.user?.id, apiEnvironment: this.origin }, this.origin);
      if (!owner) return 'verification_failed';
      const checked = await this.#me(auth.tokens.access_token, owner, expected);
      if (scope !== this.#scope) return;
      if (checked.status !== 'valid') return checked.status === 'unavailable' ? 'unavailable' : 'verification_failed';
      try { saved = await this.#save(scope, owner, auth.tokens, true, checked.onboarding); }
      catch { if (scope === this.#scope) this.#publish({ notice: 'storage_failed' }); }
      if (!saved && expected) return 'verification_failed';
    } finally {
      if (!saved) void this.#revoke(auth.tokens.refresh_token);
    }
  }

  async #me(access: string, owner: StorageOwner, expected?: RegistrationIdentity): Promise<
    { status: 'valid'; onboarding?: OnboardingProfile } | { status: 'unauthorized' | 'invalid' | 'unavailable' }
  > {
    const { status, data } = await this.api.me(access);
    if (status === 401) return { status: 'unauthorized' };
    if (status === 200) {
      if (data?.user?.id !== owner.userId || (expected &&
          (data.user.email !== expected.email || (expected.requireVerified && data.user.email_verified !== true)))) {
        return { status: 'invalid' };
      }
      if (this.api.accessExpiry(access) <= Date.now()) return { status: 'unauthorized' };
      if (data.onboarding_completed === true) return { status: 'valid' };
      const onboarding = data.onboarding_completed === false ? onboardingProfile(data) : undefined;
      return onboarding ? { status: 'valid', onboarding } : { status: 'unavailable' };
    }
    return { status: status === 403 || status === 404 ? 'invalid' : 'unavailable' };
  }

  #publishOnboarding(scope: Scope, onboarding?: OnboardingProfile) {
    scope.onboardingPending = !!onboarding;
    this.#publish({ onboardingPending: !!onboarding, onboardingUncertain: undefined, onboarding, ...(onboarding && { local: undefined }) });
  }

  async #recordOnboarding(scope: Scope, owner: StorageOwner, onboarding?: OnboardingProfile) {
    const current = () => scope === this.#scope && this.#matches(owner);
    if (!current()) return false;
    if (!!onboarding !== !!scope.onboardingPending) {
      // Denial takes effect immediately; admission waits for the marker write.
      if (onboarding) this.#publishOnboarding(scope, onboarding);
      await serialized(async () => {
        if (current()) await this.store.writeSelection(onboarding ? { ...owner, onboardingPending: true } : owner, current);
      });
    }
    if (!current()) return false;
    this.#publishOnboarding(scope, onboarding);
    return true;
  }

  async #save(scope: Scope, owner: StorageOwner, tokens: Credentials, select: boolean, onboarding?: OnboardingProfile) {
    if (!select && !await this.#recordOnboarding(scope, owner, onboarding)) return false;
    const current = () => scope === this.#scope;
    const saved = await serialized(async () => {
      if (!current()) return false;
      let keep = false;
      try {
        await this.store.vault?.write({ owner, refresh: tokens.refresh_token });
        if (!current()) return false;
        if (select) {
          await this.store.writeSelection(onboarding ? { ...owner, onboardingPending: true } : owner, current);
          if (!current() && this.#matches(owner)) {
            // The commit can be in flight at retirement. Restore the previous
            // marker in this storage turn, before another attempt can select.
            await this.store.writeSelection(scope.signIn?.selectionBefore);
          }
        }
        keep = current() && this.#matches(owner);
        return keep;
      } finally {
        if (select && !keep) await this.store.vault?.write();
      }
    });
    if (!saved || !current() || !this.#matches(owner)) return false;
    scope.identity = owner;
    scope.access = tokens.access_token;
    scope.refresh = tokens.refresh_token;
    scope.rejectAccess = false;
    scope.rotated = undefined;
    // Selection is committed. A guest form unmounting on authorization must
    // not be able to cancel this already-admitted attempt.
    if (select) scope.signIn = undefined;
    this.#publishOnboarding(scope, onboarding);
    this.#publish({ identity: owner });
    if (this.#snapshot.online) this.#allow(scope, owner, tokens.access_token);
    return true;
  }

  revalidate(): Promise<void> {
    const scope = this.#scope;
    if (scope.job) return scope.job;
    const { identity, refresh } = scope;
    if (this.#snapshot.phase !== 'idle' || scope.signIn || scope.account || scope.onboardingJob || !this.#snapshot.online || !identity || !this.#matches(identity)) return Promise.resolve();
    if (!refresh) { this.#publish({ server: 'needs_auth' }); return Promise.resolve(); }
    // A single flight per account. Every resumed sender gets a new permit;
    // responses from the previous permit cannot finalize under the new one.
    scope.job = Promise.resolve().then(() => this.#verify(scope, identity, refresh)).finally(() => { scope.job = undefined; });
    return scope.job;
  }

  async #verify(scope: Scope, owner: StorageOwner, refresh: string) {
    if (scope !== this.#scope || !this.#snapshot.online || !this.#matches(owner)) return;
    this.#dropPermit();
    this.#publish({ phase: 'checking', server: 'unconfirmed', notice: undefined });
    try {
      if (scope.access && !scope.rejectAccess && this.api.accessExpiry(scope.access) > Date.now()) {
        const me = await this.#me(scope.access, owner);
        if (scope !== this.#scope) return;
        if (me.status === 'valid') {
          if (scope.rotated) await this.#save(scope, owner, scope.rotated, false, me.onboarding);
          else if (await this.#recordOnboarding(scope, owner, me.onboarding) && this.#snapshot.online) this.#allow(scope, owner, scope.access);
          return;
        }
        if (me.status === 'invalid') { await this.#forget(scope, true); return; }
        if (me.status === 'unavailable') return;
      }
      if (!this.#snapshot.online || !this.#matches(owner)) return;
      const { status, data } = await this.api.refresh(refresh);
      if (scope !== this.#scope) {
        if (status === 200 && tokenPair(data)) void this.#revoke(data.refresh_token);
        return;
      }
      if (status === 401 || status === 403 || status === 404) { await this.#forget(scope, false); return; }
      if (status !== 200 || !tokenPair(data)) return;
      // Retain a known rotation across an interrupted /me, but don't grant a
      // permit or persist the new pair until the server confirms the same owner.
      scope.refresh = data.refresh_token;
      scope.access = data.access_token;
      scope.rotated = data;
      scope.rejectAccess = false;
      if (!this.#snapshot.online) return;
      const me = await this.#me(data.access_token, owner);
      if (scope !== this.#scope) return;
      if (me.status === 'valid') await this.#save(scope, owner, data, false, me.onboarding);
      else if (me.status === 'invalid' || me.status === 'unauthorized') await this.#forget(scope, me.status === 'invalid');
    } catch { /* No permit on timeout, invalid response, or persistence failure. */ }
    finally {
      if (scope === this.#scope) this.#publish({ phase: 'idle' });
    }
  }

  async #forget(scope: Scope, mismatch: boolean) {
    if (scope !== this.#scope) return;
    const refresh = scope.refresh;
    scope.refresh = undefined;
    scope.access = undefined;
    scope.rotated = undefined;
    if (mismatch) {
      this.#retire('idle');
      this.#publish({ server: 'needs_auth' });
      void this.#revoke(refresh);
      await this.#clear();
      return;
    }
    this.#publish({ server: 'needs_auth' });
    await serialized(async () => { if (scope === this.#scope) await this.store.vault?.write(); });
  }
}
