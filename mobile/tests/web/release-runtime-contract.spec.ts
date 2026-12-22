import { expect, test } from '@playwright/test';
import { requireNativeApiOrigin } from '../../src/data/api/http';
import { apiOrigin } from '../../src/platform/api-origin';
import { nativeCaptchaMessage } from '../../src/platform/captcha-bridge';
import { WorkoutApi } from '../../src/data/api/workout-api';
import { HomeDashboard, type HomeSource } from '../../src/data/home-dashboard';
import type { ServerAuthorization } from '../../src/data/session';
import type { WorkoutOperation } from '../../src/data/local-storage';
import type { FinishedWorkoutSnapshotRow, LocalStorage } from '../../src/data/local-storage';
import type { PilotProgramStore } from '../../src/data/programs/models';
import type { SessionApi } from '../../src/data/session-api';
import { Session } from '../../src/data/session';
import { OfflineWorkoutFlow } from '../../src/data/offline-workout';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const owner = { apiEnvironment: 'https://api.example.test', userId: id(1) };
const payload = { id: id(2), program_id: id(3), day_id: id(4), exercises: [], sets: [],
  started_at: '2026-01-01T10:00:00.000Z', finished_at: '2026-01-01T10:01:00.000Z' };
const receipt = { session_id: payload.id, seq_number: 1, duration_seconds: 60, avg_rest_seconds: null,
  finished_at: payload.finished_at, exercises: [] };
const operation: WorkoutOperation = { kind: 'workout-finish', schemaVersion: 2, sequence: 1, owner,
  operationId: payload.id, entityId: payload.id, payload, replay: 'safe', dependencies: [], createdAt: 1, updatedAt: 1,
  delivery: { state: 'pending', attempts: 0 } };

test('test harness is a separate router root and cannot enter a production export', () => {
  const configure = createRequire(resolve('package.json'))('./app.config.js');
  const environment: Record<string, string | undefined> = process.env;
  const harness = environment.DOPAFIT_TEST_HARNESS;
  const nodeEnv = environment.NODE_ENV;
  const config = { plugins: ['expo-router', 'expo-font'], web: { output: 'static' } };
  try {
    environment.DOPAFIT_TEST_HARNESS = '0';
    expect(configure({ config })).toBe(config);
    environment.DOPAFIT_TEST_HARNESS = '1';
    environment.NODE_ENV = 'development';
    expect(configure({ config }).plugins[0]).toEqual(['expo-router', { root: './tests/harness/app' }]);
    environment.NODE_ENV = 'production';
    expect(() => configure({ config })).toThrow('Test harness cannot be exported for production');
  } finally {
    if (harness === undefined) delete environment.DOPAFIT_TEST_HARNESS;
    else environment.DOPAFIT_TEST_HARNESS = harness;
    if (nodeEnv === undefined) delete environment.NODE_ENV;
    else environment.NODE_ENV = nodeEnv;
  }
});

test('native requires explicit HTTPS configuration; Web origin is not evaluated on import', () => {
  expect(requireNativeApiOrigin(owner.apiEnvironment)).toBe(owner.apiEnvironment);
  for (const value of [undefined, '', 'http://api.example.test', 'https://localhost', 'https://127.1', 'https://[::1]',
    'https://10.0.2.2', 'https://one.localhost', 'https://api.example.test/', 'https://user:pass@api.example.test',
    'https://api.example.test?query=1', 'https://api.example.test#fragment']) {
    expect(() => requireNativeApiOrigin(value)).toThrow();
  }
  expect(() => apiOrigin()).toThrow('Browser API origin unavailable');
});

test('native CAPTCHA accepts the platform source formats only for the current challenge', () => {
  const origin = owner.apiEnvironment;
  const page = `${origin}/native-captcha.html`;
  const nonce = id(27);
  const message = (token: unknown, current = nonce) => JSON.stringify({ nonce: current, token });
  for (const source of [origin, page, `${page}#nonce=${nonce}`]) {
    expect(nativeCaptchaMessage(source, message('fixture-token'), page, nonce)).toEqual({ token: 'fixture-token' });
    expect(nativeCaptchaMessage(source, message(null), page, nonce)).toEqual({ token: undefined });
  }
  for (const source of ['https://smartcaptcha.cloud.yandex.ru', `${origin}.example`, `${origin}/other.html`]) {
    expect(nativeCaptchaMessage(source, message('fixture-token'), page, nonce)).toBeUndefined();
  }
  expect(nativeCaptchaMessage(origin, message('fixture-token', id(28)), page, nonce)).toBeUndefined();
  expect(nativeCaptchaMessage(origin, message('x'.repeat(17000)), page, nonce)).toBeUndefined();
  expect(nativeCaptchaMessage(origin, 'invalid-json', page, nonce)).toBeUndefined();
});

for (const [status, data, kind] of [
  [201, receipt, 'workout_created'], [200, receipt, 'workout_exists'],
  [201, { ...receipt, duration_seconds: 5 }, 'unknown'], [201, { ...receipt, session_id: id(9) }, 'unknown'],
  [200, { ...receipt, session_id: id(9) }, 'unknown'], [401, undefined, 'auth_required'],
  [403, undefined, 'access_denied'], [500, undefined, 'unknown'], [429, undefined, 'temporary'],
] as const) {
  test(`product transport maps ${status}/${kind}/${data?.duration_seconds}/${data?.session_id} without weakening ACK evidence`, async () => {
    const calls: { path: string; body: unknown }[] = [];
    const auth: ServerAuthorization = { owner, isCurrent: () => true, canSend: () => true,
      async request<T>(path: `/api/v1/${string}`, options?: RequestInit) {
        calls.push({ path, body: JSON.parse(String(options?.body)) });
        return { status, data: data as T, headers: new Headers() };
      } };
    const api = new WorkoutApi(auth);
    expect((await api.sendWorkout(operation)).kind).toBe(kind);
    expect(calls).toEqual([{ path: '/api/v1/workouts/sessions/sync', body: payload }]);
    expect((await api.sendWorkout({ ...operation, owner: { ...owner, userId: id(8) } })).kind).toBe('rejected');
    expect(calls).toHaveLength(1);
  });
}

test('trainer local completion exposes only delivery evidence and survives an offline reopen', async () => {
  const unexpected = async (): Promise<never> => { throw new Error('No network is authorized'); };
  const api: SessionApi = { origin: owner.apiEnvironment, accessExpiry: () => 0,
    login: unexpected, requestCode: unexpected, verifyCode: unexpected, me: unexpected,
    refresh: unexpected, request: unexpected, logout: unexpected };
  const session = new Session(api, { readSelection: async () => owner, writeSelection: async () => {} });
  await session.bootstrap(false);
  expect(session.openLocal()).toBe(true);
  const access = session.snapshot().local!;
  const subject = { kind: 'trainer-client', cardId: id(7), accountId: id(8) } as const;
  const draft = { ...payload, subject };
  const row: FinishedWorkoutSnapshotRow = { sessionId: draft.id, draft,
    operation: { ...operation, schemaVersion: 3, payload: draft } };
  let rows = [row];
  let selected = true;
  // Only the read/close ports exercised by this query are supplied. No in-memory
  // storage is substituted for the IndexedDB/SQLite adapter contracts.
  const storage: LocalStorage = { owner, schemaVersion: 4, close: async () => {}, readFinishedWorkoutSnapshot: async () => rows,
    getRecord: unexpected, listRecords: unexpected, getWorkout: unexpected, listWorkouts: unexpected,
    readPilotDraft: unexpected, listPilotDrafts: unexpected, readFinishedPilotDraft: unexpected,
    writePilot: unexpected, getOperation: unexpected, listPending: unexpected, transact: unexpected, updateOutbox: unexpected };
  const programs = { checkSelection: async () => { if (!selected) throw new Error('retired'); } } as PilotProgramStore;
  const open = () => OfflineWorkoutFlow.open(session, access, () => programs, {
    now: Date.now, randomUUID: () => id(9), openStorage: async () => storage,
    transport: () => { throw new Error('No sender'); }, reads: () => { throw new Error('No reader'); },
  });
  const first = await open();
  try {
    expect(await first.localClientCompletion(draft.id, subject.cardId)).toEqual({ delivery: 'pending' });
    expect(await first.localClientCompletion(draft.id, id(6))).toBeUndefined();
    expect(await first.localClientCompletion(id(6), subject.cardId)).toBeUndefined();
  } finally { await first.close(); }
  const reopened = await open();
  try {
    expect(await reopened.localClientCompletion(draft.id, subject.cardId)).toEqual({ delivery: 'pending' });
    rows = [{ ...row, operation: null }];
    expect(await reopened.localClientCompletion(draft.id, subject.cardId)).toBeUndefined();
    rows = [row]; selected = false;
    await expect(reopened.localClientCompletion(draft.id, subject.cardId)).rejects.toThrow('retired');
    selected = true; session.dispose();
    await expect(reopened.localClientCompletion(draft.id, subject.cardId)).rejects.toThrow('local-access-closed');
  } finally { await reopened.close(); session.dispose(); }
});

function notifications() {
  let current = true;
  let authorized = false;
  let fail = false;
  let selected = true;
  let marks = [id(5), id(6)];
  const calls: string[] = [];
  const source: HomeSource = {
    async summary() { throw new Error('not used'); }, async exercises() { throw new Error('not used'); },
    async notifications() { throw new Error('must drain without opening notifications'); },
    async markRead(id) { calls.push(id!); if (fail) throw new Error('offline'); },
  };
  const dashboard = new HomeDashboard({ owner, isCurrent: () => current },
    () => authorized ? { current: () => authorized, source } : undefined,
    async () => { if (!selected) throw new Error('selection retired'); }, {
      async notificationMarks() { return [...marks]; },
      async changeNotificationMarks(ids, pending) { expect(pending).toBe(false); marks = marks.filter((id) => !ids.includes(id)); return [...marks]; },
    });
  return { dashboard, calls, marks: () => marks, allow: () => { authorized = true; },
    fail: () => { fail = true; }, recover: () => { fail = false; }, retire: () => { current = false; },
    switchSelection: () => { selected = false; } };
}

test('owner-scoped notification drain runs outside the feed and retains failed receipts', async () => {
  const f = notifications();
  let available = false;
  const drain = f.dashboard.startReadDrain(() => available);
  try {
    await drain.wake();
    expect(f.calls).toEqual([]);
    expect(f.marks()).toHaveLength(2);
    available = true; f.allow(); f.fail();
    await drain.wake();
    expect(f.marks()).toHaveLength(2);
    f.recover();
    await Promise.all([drain.wake(), drain.wake()]);
    expect(f.calls).toEqual([id(5), id(5), id(6)]);
    expect(f.marks()).toEqual([]);
  } finally { drain.stop(); }
});

for (const retirement of ['retire', 'switchSelection'] as const) {
  test(`notification drain cannot send or delete queued receipts after ${retirement}`, async () => {
    const f = notifications();
    const drain = f.dashboard.startReadDrain(() => false);
    try {
      f.allow(); f[retirement]();
      const denied = f.dashboard.startReadDrain(() => true);
      try { await denied.wake(); } finally { denied.stop(); }
      expect(f.calls).toEqual([]);
      expect(f.marks()).toHaveLength(2);
    } finally { drain.stop(); }
  });
}
