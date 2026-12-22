import { expect, test } from '@playwright/test';
import { mock } from 'node:test';
import { accessExpiry, type Tokens } from '../../src/data/api/auth-api';
import type { SessionApi } from '../../src/data/session-api';
import type { OnboardingInput } from '../../src/data/account';
import { requireApiOrigin } from '../../src/data/api/http';
import type { LoginResult } from '../../src/data/api/types';
import { Session } from '../../src/data/session';
import type { SessionStorage, StoredRefresh, StoredSelection } from '../../src/data/session-storage';

const origin = 'https://api.example.test';
const owner = { apiEnvironment: origin, userId: '00000000-0000-4000-8000-000000000001' } as const;
const other = { ...owner, userId: '00000000-0000-4000-8000-000000000002' } as const;
const input = { contact: 'fixture', password: 'fixture' };
const tokens = (refresh_token: string): Tokens => ({ refresh_token, token_type: 'bearer',
  // Deliberately wrong sub: only /me identifies the owner. Nothing is signed or sent.
  access_token: `fixture.${Buffer.from(JSON.stringify({ sub: other.userId, exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url')}.fixture`,
});
const first = tokens('mock-A');
const rotated = tokens('mock-rotated');
const login = (id: string, pair = first) => reply<LoginResult>(200, { user: { id }, tokens: pair } as LoginResult);
const profile = (id: string) => reply(200, { user: { id }, onboarding_completed: true });
const reply = <T>(status: number, data?: T) => ({ status, data, headers: new Headers() });

function deferred<T>() {
  let resolve!: (result: T) => void;
  const wait = new Promise<T>((done) => { resolve = done; });
  return { resolve, wait };
}

function fixture(native: boolean, selection?: StoredSelection, refresh?: StoredRefresh) {
  const actions: string[] = [];
  const store: SessionStorage = {
    async readSelection() { return selection; },
    async writeSelection(next) { selection = next; },
    ...(native && { vault: {
      async read() { actions.push('vault-read'); return refresh; },
      async write(next?: StoredRefresh) { refresh = next; },
    } }),
  };
  const sessions: Session[] = [];
  return { actions, selection: () => selection, refresh: () => refresh, dispose: () => sessions.forEach((s) => s.dispose()),
    create(overrides: Partial<SessionApi> = {}) {
      const api: SessionApi = {
        origin,
        accessExpiry,
        async request() { throw new Error('Unexpected authorized request'); },
        async login() { actions.push('login'); return login(owner.userId); },
        async requestCode() { throw new Error('Unexpected code request'); },
        async verifyCode() { throw new Error('Unexpected code verification'); },
        async me() { actions.push('me'); return profile(owner.userId); },
        async refresh() { actions.push('refresh'); return reply(200, rotated); },
        async logout() { actions.push('logout'); return reply(200); },
        ...overrides,
      };
      const session = new Session(api, store);
      sessions.push(session);
      return session;
    },
  };
}

let f: ReturnType<typeof fixture>;
test.afterEach(() => f?.dispose());

test('login grants access only after /me, and stores only the native refresh in the vault', async () => {
  f = fixture(true);
  const entered = deferred<void>();
  const me = deferred<ReturnType<typeof profile>>();
  const session = f.create({ me: () => { entered.resolve(); return me.wait; } });
  await session.bootstrap(true);
  const pending = session.login(input);
  await entered.wait;
  expect(session.snapshot().local).toBeUndefined();
  expect(session.authorization(owner)).toBeUndefined();
  expect(f.selection()).toBeUndefined();
  me.resolve(profile(owner.userId));
  await pending;
  expect(session.snapshot().identity).toEqual(owner);
  expect(session.snapshot().local?.owner).toEqual(owner);
  expect(session.authorization(owner)?.canSend()).toBe(true);
  expect(session.authorization(other)).toBeUndefined();
  expect(f.selection()).toEqual(owner);
  expect(f.refresh()).toEqual({ owner, refresh: first.refresh_token });
});

test('an expiring access token refreshes automatically and waits for /me before restoring sends', async () => {
  f = fixture(false);
  const verifying = deferred<void>();
  const checked = deferred<ReturnType<typeof profile>>();
  const startedAt = Date.now();
  const expiresAt = startedAt + 100;
  let calls = 0;
  const session = f.create({
    accessExpiry: () => calls > 1 ? startedAt + 60_000 : expiresAt,
    me: async () => {
      if (++calls === 1) return profile(owner.userId);
      verifying.resolve();
      return checked.wait;
    },
  });
  // Advance the timer independently of the wall clock to exercise an early wake-up.
  let now = startedAt;
  const wallClock = mock.method(Date, 'now', () => now);
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await session.bootstrap(true);
    await session.login(input);
    const old = session.authorization(owner);
    expect(old?.canSend()).toBe(true);
    now = expiresAt - 1;
    mock.timers.tick(100);
    expect(f.actions).toEqual(['login']);
    expect(old?.canSend()).toBe(true);
    now = expiresAt;
    mock.timers.tick(1);
    await verifying.wait;
    expect(f.actions).toEqual(['login', 'refresh']);
    expect(old?.canSend()).toBe(false);
    expect(session.snapshot().server).toBe('unconfirmed');
    expect(session.authorization(owner)).toBeUndefined();
  } finally {
    mock.timers.reset();
    wallClock.mock.restore();
  }
  checked.resolve(profile(owner.userId));
  await expect.poll(() => session.authorization(owner)?.canSend()).toBe(true);
  expect(f.selection()).toEqual(owner);
  expect(f.refresh()).toBeUndefined();
});

test('retiring an account flow cancels the preflight and ignores late delivery', async () => {
  f = fixture(false);
  const entered = deferred<AbortSignal>();
  const delivered = deferred<{ status: number }>();
  const session = f.create({ account: (_input, signal) => { entered.resolve(signal); return delivered.wait; } });
  await session.bootstrap(true);
  const input = { kind: 'requestReset', contact: 'fixture@example.test' } as const;
  const request = session.accountRequest(input, new AbortController().signal);
  const signal = await entered.wait;
  expect((await session.accountRequest(input, new AbortController().signal)).issue).toBe('retired');
  await session.logout();
  expect(signal.aborted).toBe(true);
  delivered.resolve({ status: 200 });
  expect((await request).issue).toBe('retired');
  expect(f.selection()).toBeUndefined();
});

test('registration rejects an unverified or mismatched /me and revokes its unused token pair', async () => {
  f = fixture(true);
  const email = 'fixture@example.test';
  let verified = false;
  const session = f.create({
    async me() { return reply(200, { user: { id: owner.userId, role: 'client', email: verified ? `other-${email}` : email, email_verified: verified },
      onboarding_completed: false, profile: { gender: null, birth_date: null, clients_per_month: null } }); },
    async account() { return { status: 200, auth: { user: { id: owner.userId }, tokens: first } }; },
  });
  await session.bootstrap(true);
  const input = { kind: 'verifyRegistration', email, code: '123456' } as const;
  expect((await session.accountRequest(input, new AbortController().signal)).issue).toBe('verification_failed');
  verified = true;
  expect((await session.accountRequest(input, new AbortController().signal)).issue).toBe('verification_failed');
  expect(f.selection()).toBeUndefined();
  expect(f.refresh()).toBeUndefined();
  expect(session.openLocal()).toBe(false);
  expect(f.actions.filter((call) => call === 'logout')).toHaveLength(2);
});

test('server status gates a verified owner across restart and reconciles a lost onboarding response', async () => {
  f = fixture(true);
  const email = 'fixture@example.test';
  let writes = 0;
  let completed = false;
  const info: OnboardingInput = { gender: 'female', birth_date: '1990-01-31', height: 175, weight: 75 };
  const me = async () => reply(200, {
    user: { id: owner.userId, role: 'client', email, email_verified: true },
    onboarding_completed: completed,
    // An ordinary PATCH can already populate all of these before onboarding.
    profile: { gender: info.gender, birth_date: info.birth_date, clients_per_month: null },
  });
  const start = f.create({
    me,
    async account(command) {
      return command.kind === 'register' ? { status: 201, expiresInSeconds: 600 }
        : { status: 200, auth: { user: { id: owner.userId }, tokens: first } };
    },
  });
  const flow = new AbortController();
  const unsubscribe = start.subscribe(() => {
    // Simulate the registration form unmounting on verified authorization.
    if (start.snapshot().server === 'authorized') flow.abort();
  });
  await start.bootstrap(true);
  await start.accountRequest({ kind: 'register', email, full_name: 'Fixture', role: 'client', personal_data_consent: true }, flow.signal);
  expect(f.selection()).toBeUndefined();
  expect(start.openLocal()).toBe(false);
  await start.accountRequest({ kind: 'verifyRegistration', email, code: '123456' }, flow.signal);
  expect(start.snapshot().server).toBe('authorized');
  expect(f.selection()).toMatchObject({ ...owner, onboardingPending: true });
  expect(start.authorization(owner)).toBeUndefined();
  expect(start.openLocal()).toBe(false);
  unsubscribe();
  start.dispose();

  const reopened = f.create({ me, async finishOnboarding() { writes++; completed = true; throw new Error('Lost response'); } });
  await reopened.bootstrap(false);
  expect(reopened.snapshot().onboardingPending).toBe(true);
  expect(reopened.openLocal()).toBe(false);
  reopened.setOnline(true);
  await reopened.revalidate();
  expect(reopened.snapshot().onboarding?.role).toBe('client');
  expect(reopened.authorization(owner)).toBeUndefined();
  expect(await reopened.finishOnboarding(info)).toBe('saved');
  expect(writes).toBe(1);
  expect(reopened.authorization(owner)?.canSend()).toBe(true);
  expect(f.selection()?.onboardingPending).toBeUndefined();
});

test('an unavailable read after loss keeps the owner closed until a later server check', async () => {
  f = fixture(true);
  const email = 'fixture@example.test';
  const info: OnboardingInput = { gender: 'female', birth_date: '1990-01-31', height: 175, weight: 75 };
  let posts = 0;
  let reachable = true;
  const me = async () => reachable ? reply(200, { user: { id: owner.userId, email, email_verified: true, role: 'client' },
    onboarding_completed: false, profile: { gender: info.gender, birth_date: info.birth_date, clients_per_month: null } }) : reply<never>(503);
  const overrides: Partial<SessionApi> = {
    me,
    async account() { return { status: 200, auth: { user: { id: owner.userId }, tokens: first } }; },
    async finishOnboarding() { posts++; reachable = false; throw new Error('Lost response'); },
  };
  const session = f.create(overrides);
  await session.bootstrap(true);
  await session.accountRequest({ kind: 'verifyRegistration', email, code: '123456' }, new AbortController().signal);
  expect(await session.finishOnboarding(info)).toBe('uncertain');
  expect(session.snapshot().onboardingUncertain).toBe(true);
  expect(await session.finishOnboarding(info)).toBe('unavailable');
  expect(session.authorization(owner)).toBeUndefined();
  expect(session.openLocal()).toBe(false);
  session.dispose();

  const reopened = f.create(overrides);
  await reopened.bootstrap(false);
  expect(reopened.openLocal()).toBe(false);
  reachable = true;
  reopened.setOnline(true);
  await reopened.revalidate();
  expect(reopened.snapshot().onboardingPending).toBe(true);
  expect(reopened.authorization(owner)).toBeUndefined();
  expect(posts).toBe(1);
});

test('native cold start uses a single rotated refresh and checks /me before giving a permit', async () => {
  f = fixture(true, owner, { owner, refresh: first.refresh_token });
  const entered = deferred<void>();
  const rotatedMe = deferred<ReturnType<typeof profile>>();
  const session = f.create({ me: () => { entered.resolve(); return rotatedMe.wait; } });
  const restore = session.bootstrap(true);
  await entered.wait;
  expect(f.actions).toEqual(['vault-read', 'refresh']);
  expect(session.authorization(owner)).toBeUndefined();
  expect(session.snapshot().local).toBeUndefined();
  expect(f.refresh()?.refresh).toBe(first.refresh_token);
  const parallel = session.revalidate();
  rotatedMe.resolve(profile(owner.userId));
  await Promise.all([restore, parallel]);
  expect(f.actions.filter((call) => call === 'refresh')).toHaveLength(1);
  expect(session.authorization(owner)?.canSend()).toBe(true);
  expect(f.refresh()?.refresh).toBe(rotated.refresh_token);
});

test('cold start offline has only the selected identity; user opt-in grants no server permit', async () => {
  f = fixture(true, owner, { owner, refresh: first.refresh_token });
  const session = f.create();
  await session.bootstrap(false);
  expect(session.snapshot().identity).toEqual(owner);
  expect(session.snapshot().local).toBeUndefined();
  expect(session.openLocal()).toBe(true);
  expect(session.snapshot().local?.owner).toEqual(owner);
  expect(session.authorization(owner)).toBeUndefined();
  expect(f.actions).toEqual(['vault-read']);
  session.setOnline(true);
  await session.revalidate();
  expect(f.actions).toEqual(['vault-read', 'refresh', 'me']);
  expect(session.authorization(owner)?.canSend()).toBe(true);
});

test('revoked refresh does not unlock the queue or repeat and does not erase local identity', async () => {
  f = fixture(true, owner, { owner, refresh: first.refresh_token });
  let calls = 0;
  const session = f.create({ async refresh() { calls++; return reply(401); } });
  await session.bootstrap(true);
  await session.revalidate();
  expect(calls).toBe(1);
  expect(session.snapshot().server).toBe('needs_auth');
  expect(session.snapshot().local).toBeUndefined();
  expect(session.openLocal()).toBe(true);
  expect(session.authorization(owner)).toBeUndefined();
  expect(f.refresh()).toBeUndefined();
  expect(f.selection()).toEqual(owner);
});

test('temporary /me failure after rotation stays locked; revalidation reuses the new pair', async () => {
  f = fixture(true, owner, { owner, refresh: first.refresh_token });
  let unavailable = true;
  const session = f.create({ async me() { return unavailable ? reply(503) : profile(owner.userId); } });
  await session.bootstrap(true);
  expect(session.authorization(owner)).toBeUndefined();
  expect(f.refresh()?.refresh).toBe(first.refresh_token);
  unavailable = false;
  await session.revalidate();
  expect(f.actions.filter((call) => call === 'refresh')).toHaveLength(1);
  expect(session.authorization(owner)?.canSend()).toBe(true);
  expect(f.refresh()?.refresh).toBe(rotated.refresh_token);
});

test('logout invalidates both local and server leases before revoking remotely', async () => {
  f = fixture(true);
  const revoke = deferred<ReturnType<typeof reply>>();
  const session = f.create({ logout: () => revoke.wait });
  await session.bootstrap(true);
  await session.login(input);
  const server = session.authorization(owner);
  const local = session.snapshot().local;
  const loggedOut = session.logout();
  expect(server?.isCurrent()).toBe(false);
  expect(server?.canSend()).toBe(false);
  expect(local?.isCurrent()).toBe(false);
  expect(session.openLocal()).toBe(false);
  revoke.resolve(reply(200));
  await loggedOut;
  expect(f.selection()).toBeUndefined();
  expect(f.refresh()).toBeUndefined();
  await f.create().bootstrap(true);
  expect(f.actions).toEqual(['login', 'me']);
});

test('late login response cannot replace the active account or write its token', async () => {
  f = fixture(true);
  const entered = deferred<void>();
  const late = deferred<ReturnType<typeof login>>();
  let firstCall = true;
  const session = f.create({
    login: () => {
      if (!firstCall) return Promise.resolve(login(other.userId, rotated));
      firstCall = false;
      entered.resolve();
      return late.wait;
    },
    async me() { return profile(other.userId); },
  });
  await session.bootstrap(true);
  const pending = session.login(input);
  await entered.wait;
  await session.login(input);
  late.resolve(login(owner.userId));
  await pending;
  expect(session.snapshot().local?.owner).toEqual(other);
  expect(session.authorization(owner)).toBeUndefined();
  expect(f.selection()).toEqual(other);
  expect(f.refresh()).toEqual({ owner: other, refresh: rotated.refresh_token });
});

test('password-first challenge never grants local access; expiry and cancellation do not rebind the owner', async () => {
  f = fixture(true, owner);
  const challenge = 'fixture.challenge.token';
  const session = f.create({
    async login() { return reply(200, { two_factor_required: true as const, challenge_token: challenge, expires_in_seconds: 600 }); },
    async verifyCode(body) {
      expect(body).toEqual({ contact: input.contact, code: '000000', challenge_token: challenge });
      return reply(401); // the challenge may expire before the email code does
    },
  });
  await session.bootstrap(true);
  expect(session.openLocal()).toBe(true);
  const previous = session.snapshot().local;
  await session.login(input);
  expect(previous?.isCurrent()).toBe(false);
  expect(session.snapshot().signIn?.step?.kind).toBe('code_after_password');
  expect(JSON.stringify(session.snapshot())).not.toContain(challenge);
  expect(session.openLocal()).toBe(false);
  expect(session.authorization(owner)).toBeUndefined();
  expect(f.refresh()).toBeUndefined();
  await session.verifyCode('000000');
  expect(session.snapshot().signIn?.error).toBe('expired');
  expect(f.actions).not.toContain('me');
  expect(session.openLocal()).toBe(false);
  session.cancelSignIn();
  expect(session.openLocal()).toBe(true);
  expect(session.snapshot().local?.owner).toEqual(owner);
  expect(session.authorization(owner)).toBeUndefined();
});

test('late OTP verification after logout is revoked without /me, storage or permits', async () => {
  f = fixture(true);
  const entered = deferred<void>();
  const late = deferred<{ status: number; data: { auth: { user: { id: string }; tokens: Tokens } } }>();
  const session = f.create({
    async requestCode() { return reply(200, { expires_in_seconds: 600 }); },
    verifyCode: () => { entered.resolve(); return late.wait; },
  });
  await session.bootstrap(true);
  await session.requestCode(input.contact);
  const checking = session.verifyCode('000000');
  await entered.wait;
  await session.logout();
  late.resolve({ status: 200, data: { auth: { user: { id: owner.userId }, tokens: first } } });
  await checking;
  expect(session.snapshot().signIn).toBeUndefined();
  expect(session.authorization(owner)).toBeUndefined();
  expect(f.selection()).toBeUndefined();
  expect(f.refresh()).toBeUndefined();
  expect(f.actions).toEqual(['logout']);
});

test('late refresh and late /me never revive a retired generation', async () => {
  f = fixture(true, owner, { owner, refresh: first.refresh_token });
  const entered = deferred<void>();
  const late = deferred<ReturnType<typeof reply<Tokens>>>();
  const session = f.create({ refresh: () => { entered.resolve(); return late.wait; } });
  const boot = session.bootstrap(true);
  await entered.wait;
  await session.logout();
  late.resolve(reply(200, rotated));
  await boot;
  expect(session.snapshot().local).toBeUndefined();
  expect(f.selection()).toBeUndefined();
  expect(f.refresh()).toBeUndefined();
  expect(f.actions).not.toContain('me');

  const me = deferred<ReturnType<typeof profile>>();
  const checking = deferred<void>();
  const next = f.create({ me: () => { checking.resolve(); return me.wait; } });
  await next.bootstrap(true);
  const signingIn = next.login(input);
  await checking.wait;
  await next.logout();
  me.resolve(profile(owner.userId));
  await signingIn;
  expect(next.authorization(owner)).toBeUndefined();
  expect(f.selection()).toBeUndefined();
  expect(f.refresh()).toBeUndefined();
});

test('a different /me user cannot open either queue or persist a selection', async () => {
  f = fixture(false);
  const session = f.create({ async me() { return profile(other.userId); } });
  await session.bootstrap(true);
  await session.login(input);
  expect(session.snapshot().signIn?.error).toBe('verification_failed');
  expect(session.openLocal()).toBe(false);
  expect(session.authorization(other)).toBeUndefined();
  expect(f.selection()).toBeUndefined();
});

test('an API origin change never reads the matching old vault item or opens its queue', async () => {
  f = fixture(true, owner, { owner, refresh: first.refresh_token });
  const different = f.create({ origin: 'https://other.example.test' });
  await different.bootstrap(true);
  expect(f.actions).toEqual([]);
  expect(different.snapshot().identity).toBeUndefined();
  expect(different.openLocal()).toBe(false);
  expect(different.authorization(owner)).toBeUndefined();
  expect(() => requireApiOrigin(`${origin}/api`)).toThrow();
  expect(() => requireApiOrigin('http://api.example.test')).toThrow();
});

test('an orphaned Keychain item is never restored after reinstall without its marker', async () => {
  f = fixture(true, undefined, { owner, refresh: first.refresh_token });
  const session = f.create();
  await session.bootstrap(true);
  expect(f.actions).toEqual([]);
  expect(session.openLocal()).toBe(false);
  expect(session.authorization(owner)).toBeUndefined();
});
