/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { paths } from '../../src/data/api/schema';
import type { LoginResult, Program, ProgramList, WorkoutFinish, WorkoutSummary } from '../../src/data/api/types';
import type { LocalWorkout, OutboxOperation } from '../../src/data/local-storage';

const api = 'http://127.0.0.1:8114';
const programs = `${api}/api/v1/programs`;
const sync = `${api}/api/v1/workouts/sessions/sync`;
const contactA = 'client@dopafit.dev';
const contactB = 'trainer@dopafit.dev';
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const workoutRows = (page: Page) => page.locator('[data-testid^="workout-"]').filter({ has: page.locator('text=/^[a-f0-9-]{36}$/') });
type ProgramCreate = paths['/api/v1/programs']['post']['requestBody']['content']['application/json'];
type ProgramUpdate = paths['/api/v1/programs/{program_id}']['put']['requestBody']['content']['application/json'];
type History = paths['/api/v1/workouts/history/by-variant/{variant_id}']['get']['responses'][200]['content']['application/json'];
const programDraft: ProgramCreate = {
  name: 'Workout finish integration', kind: 'custom', days: [{ name: 'Day', position: 0, slots: [{
    kind: 'exercise', position: 0, exercises: [{ custom_name: 'Test squat', sets: 1, reps: 5, variant_order: 0 }],
  }] }],
};

async function login(request: APIRequestContext, contact: string) {
  const res = await request.post(`${api}/api/v1/auth/login`, { data: { contact, password }, maxRedirects: 0 });
  expect(res.status()).toBe(200);
  const data: LoginResult = await res.json();
  if (!('tokens' in data)) throw new Error('Expected the seeded password-only test accounts');
  return data;
}
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

const historyMode = (page: Page) => page.getByRole('button', { name: 'Local workout history (dev)' }).click();
const finishMode = (page: Page) => page.getByRole('button', { name: 'Workout finish controls' }).click();
const historyRow = (page: Page, id: string) => page.getByTestId(`history-${id}`);

async function uiLogin(page: Page, contact = contactA, history = false) {
  await page.getByLabel('Test account').fill(contact);
  await page.getByLabel('Test password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('server-auth')).toHaveText('Онлайн: серверная сессия подтверждена');
  if (!history) await expect(page.getByTestId('pending-outbox')).toBeVisible();
}

async function start(page: Page, program: Program) {
  await page.getByLabel('Personal program UUID').fill(program.id);
  await page.getByRole('button', { name: 'Start test workout' }).click();
  const button = page.getByRole('button', { name: 'Finish locally' });
  await expect(button).toBeVisible();
  const row = workoutRows(page).filter({ has: button });
  const id = (await row.getAttribute('data-testid'))!.slice('workout-'.length);
  return { id, row: page.getByTestId(`workout-${id}`), finish: () => button.click() };
}

function durableWorkout(page: Page, userId: string, id: string) {
  return page.evaluate(({ origin, userId, id }) => new Promise<{
    workout: LocalWorkout | undefined; operation: OutboxOperation | undefined;
  }>((resolve, reject) => {
    const open = indexedDB.open('dopafit-workout-finish-test');
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['workouts', 'outbox']);
      const key = [origin, userId, id];
      const workout = tx.objectStore('workouts').get(key);
      const operation = tx.objectStore('outbox').index('byOperation').get(key);
      tx.oncomplete = () => { db.close(); resolve({ workout: workout.result?.workout, operation: operation.result }); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), { origin: api, userId, id });
}

async function serverHistory(request: APIRequestContext, headers: ReturnType<typeof bearer>, variantId: string) {
  const reply = await request.get(`${api}/api/v1/workouts/history/by-variant/${variantId}`, { headers });
  expect(reply.status()).toBe(200);
  const result: History = await reply.json();
  return result.days.flatMap((day) => day.entries);
}

function selection(userId: string, programId?: string) {
  // Only in the specifically named disposable fixture DB. Simulate a tariff selection
  // becoming read-only while a previously permitted draft is waiting to send.
  if (![userId, ...(programId ? [programId] : [])].every((id) => /^[a-f0-9-]{36}$/.test(id))) throw new Error('Invalid fixture ID');
  execFileSync('docker', ['exec', 'dopafit-mobile-finish-db', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'dopafit',
    '-d', 'dopafit_mobile_e2e', '-c', `UPDATE free_selections SET program_ids='${JSON.stringify(programId ? [programId] : [])}'::jsonb WHERE user_id='${userId}' AND confirmed`], { stdio: 'pipe' });
}

test.describe('Expo workout finish against isolated local API', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires the disposable workout integration stack');
  let program: Program;
  let account: Awaited<ReturnType<typeof login>>;

  test.beforeAll(async ({ request }) => {
    if (!password) throw new Error('Set WORKOUT_TEST_PASSWORD to the seeded demo password');
    // Refuse writes until the named disposable Docker fixture is present.
    const port = execFileSync('docker', ['port', 'dopafit-mobile-finish-api', '8000/tcp'], { encoding: 'utf8' }).trim();
    if (port !== '127.0.0.1:8114') throw new Error('Not the isolated fixture API');
    account = await login(request, contactA);
    const headers = bearer(account.tokens.access_token);
    const list = await request.get(`${programs}?standard=false`, { headers });
    expect(list.status()).toBe(200);
    const existing = (await list.json() as ProgramList).find((p) => p.name === programDraft.name);
    const reply = existing ? await request.get(`${programs}/${existing.id}`, { headers })
      : await request.post(programs, { headers, data: programDraft, maxRedirects: 0 });
    expect(reply.status()).toBe(existing ? 200 : 201);
    program = await reply.json() as Program;
  });

  test.beforeEach(async ({ page }) => {
    await page.goto('/workout-finish-test');
    await uiLogin(page);
  });

  test('online finish persists the receipt across reload and follows the system theme', async ({ page }) => {
    const title = page.getByRole('heading', { name: 'Offline workout finish (dev)' });
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(title).toHaveCSS('color', 'rgb(33, 26, 21)');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(title).toHaveCSS('color', 'rgb(246, 246, 247)');
    const workout = await start(page, program);
    const response = page.waitForResponse((r) => r.url() === sync && r.request().method() === 'POST');
    await workout.finish();
    const created = await response;
    expect(created.status()).toBe(201);
    const summary: WorkoutSummary = await created.json();
    await expect(workout.row).toContainText(/acked #\d+/);
    await page.reload();
    await uiLogin(page);
    await expect(workout.row).toContainText(/acked #\d+/);
    const requests: string[] = [];
    page.on('request', (req) => { if (req.url().startsWith(`${api}/api/`)) requests.push(req.method()); });
    const before = await durableWorkout(page, account.user.id, workout.id);
    await historyMode(page);
    const history = historyRow(page, workout.id);
    await expect(history).toContainText(`acked #${summary.seq_number}`);
    await expect(history).toContainText(`На момент подтверждения: ${summary.finished_at} · ${summary.duration_seconds} с`);
    await expect(history).toContainText(`${summary.exercises[0].name}: мин. ${summary.exercises[0].min.value} кг`);
    await expect(history).toContainText('Средний отдых: нет данных');
    await expect(history).toContainText(/1 подх\. · 5 повт\./);
    await expect(history).toContainText('Нет в доступном локальном каталоге');
    const heading = page.getByRole('heading', { name: 'Локально завершённые тренировки' });
    await expect(heading).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(heading).toHaveCSS('color', 'rgb(33, 26, 21)');

    await test.step('Corrupt or blocked Program Read DB does not hide workout totals or ACK', async () => {
      const refresh = page.getByRole('button', { name: 'Refresh local history' });
      const assertHistory = async () => {
        await expect(history).toContainText(/acked #\d+/);
        await expect(history).toContainText(/1 подх\. · 5 повт\./);
        await expect(history).toContainText('Локальный каталог недоступен');
      };
      await page.evaluate(() => new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('dopafit-read-models', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('entries').put({ generation: 'invalid' }, 'selection');
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      }));
      await refresh.click();
      await assertHistory();

      // A real blocked upgrade queues the history catalog open behind it.
      // Release it explicitly only after the workout row has been rendered.
      const upgrade = await page.evaluateHandle(() => new Promise<() => Promise<void>>((resolve, reject) => {
        const request = indexedDB.open('dopafit-read-models', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const connection = request.result;
          const next = indexedDB.open(connection.name, 2);
          next.onerror = () => { connection.close(); reject(next.error); };
          next.onblocked = () => resolve(() => new Promise<void>((done) => {
            next.onsuccess = () => { next.result.close(); done(); };
            connection.close();
          }));
        };
      }));
      try {
        await refresh.click();
        await assertHistory();
      } finally {
        await upgrade.evaluate((release) => release());
        await upgrade.dispose();
      }
      // Version 2 is incompatible; the history must still work and not migrate it.
      await refresh.click();
      await assertHistory();
      expect(await page.evaluate(async () => (await indexedDB.databases()).find((db) => db.name === 'dopafit-read-models')?.version)).toBe(2);
    });
    await test.step('Failed history refresh preserves the confirmed snapshot', async () => {
      await page.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (name, version) => {
          if (name === 'dopafit-workout-finish-test') throw new Error('Injected history open failure');
          return open(name, version);
        };
      });
      await page.getByRole('button', { name: 'Refresh local history' }).click();
      await expect(page.getByTestId('workout-history-status')).toContainText('Показан предыдущий снимок');
      await expect(history).toContainText(`acked #${summary.seq_number}`);
      await expect(history).toContainText('1 подх. · 5 повт.');
      await page.evaluate(() => Reflect.deleteProperty(indexedDB, 'open'));
      expect(await durableWorkout(page, account.user.id, workout.id)).toEqual(before);
      expect(requests).toEqual([]);
    });
  });

  test('offline finish stays pending, reconnect sends automatically', async ({ page, context }) => {
    const workout = await start(page, program);
    await context.setOffline(true);
    await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
    await workout.finish();
    await expect(workout.row).toContainText('pending');
    await expect(workout.row).not.toContainText('acked');
    await context.setOffline(false);
    await expect(workout.row).toContainText(/acked #\d+/);
  });

  test('restart before sending, without persisted credentials', async ({ page, context }) => {
    const workout = await start(page, program);
    await context.setOffline(true);
    await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
    await workout.finish();
    await expect(workout.row).toContainText('pending');
    await page.goto('about:blank');
    await context.setOffline(false);
    await page.goto('/workout-finish-test');
    await expect(workout.row).toHaveCount(0);
    await uiLogin(page);
    await expect(workout.row).toContainText(/acked #\d+/);
  });

  test('Chromium cold start offline opens only saved local access; reconnect still needs Web login', async () => {
    const url = 'http://localhost:4193/workout-finish-test';
    const profile = await mkdtemp(join(tmpdir(), 'dopafit-chromium-'));
    let browser = await chromium.launchPersistentContext(profile);
    try {
      let cold = browser.pages()[0];
      await cold.goto(url);
      await expect.poll(() => cold.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)
        .catch(() => undefined)).toBe('activated');
      await cold.goto(url);
      await cold.waitForFunction(() => !!navigator.serviceWorker.controller);
      await uiLogin(cold);
      const workout = await start(cold, program);
      await browser.setOffline(true);
      await expect(cold.getByTestId('workout-network')).toHaveText('Network: offline');
      await workout.finish();
      await expect(cold.getByTestId('pending-outbox')).toHaveText('Pending outbox: 1');
      await browser.close();

      browser = await chromium.launchPersistentContext(profile, { offline: true });
      const requests: string[] = [];
      browser.on('request', (req) => { if (req.url().startsWith(api)) requests.push(req.method()); });
      cold = browser.pages()[0];
      expect((await cold.goto(url))?.fromServiceWorker()).toBe(true);
      await expect(cold.getByTestId('server-auth')).toHaveText('Офлайн: серверная сессия не подтверждена');
      await expect(cold.getByTestId('pending-outbox')).toHaveCount(0);
      await historyMode(cold);
      await expect(historyRow(cold, workout.id)).toHaveCount(0);
      await cold.getByRole('button', { name: 'Open saved local data' }).click();
      await expect(historyRow(cold, workout.id)).toContainText('pending');
      await expect(historyRow(cold, workout.id)).toContainText('Нет в доступном локальном каталоге');
      expect((await durableWorkout(cold, account.user.id, workout.id)).operation?.delivery).toEqual({ state: 'pending', attempts: 0 });
      expect(requests).toEqual([]);
      const persisted = await cold.evaluate(async () => ({
        keys: Object.keys(localStorage), session: Object.keys(sessionStorage),
        selection: JSON.parse(localStorage.getItem('dopafit.session-selection.v1') ?? 'null'),
        databases: (await indexedDB.databases()).map(({ name }) => name),
        caches: (await Promise.all((await caches.keys()).map(async (key) => (await (await caches.open(key)).keys()).map(({ url }) => url)))).flat(),
      }));
      expect(persisted.keys).toEqual(['dopafit.session-selection.v1']);
      expect(persisted.session).toEqual([]);
      expect(persisted.selection).toEqual({ apiEnvironment: api, userId: account.user.id });
      expect(persisted.databases).toEqual(['dopafit-workout-finish-test']);
      expect(persisted.caches.every((cached) => cached.startsWith('http://localhost:4193/') && !cached.includes('/api/'))).toBe(true);
      expect(await browser.cookies([url, api])).toEqual([]);

      await browser.setOffline(false);
      await expect(cold.getByTestId('server-auth')).toHaveText('Ожидание авторизации');
      expect(requests).toEqual([]);
      await finishMode(cold);
      await uiLogin(cold, contactB);
      await expect(cold.getByTestId(`workout-${workout.id}`)).toHaveCount(0);
      await expect(cold.getByTestId('pending-outbox')).toHaveText('Pending outbox: 0');
      expect((await durableWorkout(cold, account.user.id, workout.id)).operation?.delivery).toEqual({ state: 'pending', attempts: 0 });
      await cold.getByRole('button', { name: 'Sign out' }).click();
      await uiLogin(cold);
      await expect(cold.getByTestId(`workout-${workout.id}`)).toContainText(/acked #\d+/);
      const confirmed = await durableWorkout(cold, account.user.id, workout.id);
      await browser.close();
      browser = await chromium.launchPersistentContext(profile, { offline: true });
      const offlineRequests: string[] = [];
      browser.on('request', (req) => { if (req.url().startsWith(api)) offlineRequests.push(req.method()); });
      cold = browser.pages()[0];
      expect((await cold.goto(url))?.fromServiceWorker()).toBe(true);
      await historyMode(cold);
      await cold.getByRole('button', { name: 'Open saved local data' }).click();
      const confirmedRow = historyRow(cold, workout.id);
      await expect(confirmedRow).toHaveCount(1);
      await expect(confirmedRow).toContainText(/acked #\d+/);
      await expect(confirmedRow).toContainText('Test squat: мин. 0 кг');
      expect(await durableWorkout(cold, account.user.id, workout.id)).toEqual(confirmed);
      expect(offlineRequests).toEqual([]);
      await cold.getByRole('button', { name: 'Sign out' }).click();
      await expect(confirmedRow).toHaveCount(0);
      await expect(cold.getByTestId('workout-history-status')).toHaveText('Локальная история закрыта.');
      await cold.reload();
      await expect(cold.getByRole('button', { name: 'Open saved local data' })).toHaveCount(0);
      expect((await durableWorkout(cold, account.user.id, workout.id)).workout?.state).toBe('finished');
    } finally {
      await browser.close();
      await rm(profile, { recursive: true, force: true });
    }
  });

  test('lost response after a real commit; restart retries identical bytes and produces no second workout', async ({ page, request }) => {
    const workout = await start(page, program);
    let original = '';
    let originalStatus = 0;
    let replayStatus = 0;
    let sameBody = false;
    let release!: () => void;
    const allowReplay = new Promise<void>((resolve) => { release = resolve; });
    await page.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postData() ?? '';
      if (!original) {
        original = body;
        const response = await route.fetch({ maxRedirects: 0 });
        originalStatus = response.status();
        return route.abort();
      }
      await allowReplay;
      sameBody = body === original;
      const response = await route.fetch({ maxRedirects: 0 });
      replayStatus = response.status();
      await route.fulfill({ response });
    });
    await workout.finish();
    try {
      await expect(workout.row).toContainText('retry_wait: not confirmed');
      expect(originalStatus).toBe(201);
      await expect(workout.row).not.toContainText('acked');
      await page.goto('about:blank');
      await page.clock.setSystemTime(Date.now() + 5_000);
      await page.goto('/workout-finish-test');
      await expect(workout.row).toHaveCount(0);
      await uiLogin(page);
    } finally { release(); }
    await expect(workout.row).toContainText(/workout_exists #\d+/);
    await expect(workout.row).not.toContainText('acked');
    expect(replayStatus).toBe(200);
    expect(sameBody).toBe(true);

    const body: WorkoutFinish = JSON.parse(original);
    expect(body.id === workout.id).toBe(true);
    const headers = bearer(account.tokens.access_token);
    const variant = body.sets[0];
    const history = await serverHistory(request, headers, variant.variant_id);
    const matches = history.filter((set) => Date.parse(set.performed_at) === Date.parse(variant.performed_at));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.set_id === variant.id).toBe(true);
    const other = await login(request, contactB);
    const denied = await request.post(sync, { headers: bearer(other.tokens.access_token), data: body, maxRedirects: 0 });
    expect(denied.status()).toBe(404);
  });

  test('a first send with UUID already on the server cannot ACK a different payload, even with identical summaries', async ({ page, context, request }) => {
    const workout = await start(page, program);
    const stored = await durableWorkout(page, account.user.id, workout.id);
    if (stored.workout?.state !== 'active') throw new Error('Expected an active draft');
    expect(stored.operation).toBeUndefined();
    const draft = stored.workout.draft;
    const finishTime = Date.parse(draft.started_at) + 60_000;
    const set = draft.sets[0];
    const expectedLocal: WorkoutFinish = { ...draft, exercises: [...draft.exercises], sets: [...draft.sets],
      finished_at: new Date(finishTime).toISOString() };
    // The summary does not contain set IDs or reps. All summary fields agree,
    // despite A being a different request with the same session UUID as B.
    const serverSet = { ...set, id: randomUUID(), reps: set.reps + 1 };
    const headers = bearer(account.tokens.access_token);
    const created = await request.post(sync, { headers, data: { ...expectedLocal, sets: [serverSet] }, maxRedirects: 0 });
    expect(created.status()).toBe(201);
    const summary: WorkoutSummary = await created.json();

    await page.clock.setFixedTime(finishTime);
    await context.setOffline(true);
    await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
    await workout.finish();
    await expect(workout.row).toContainText('pending');
    expect((await durableWorkout(page, account.user.id, workout.id)).operation?.delivery.attempts).toBe(0);
    const response = page.waitForResponse((r) => r.url() === sync && r.request().method() === 'POST');
    await context.setOffline(false);
    const reply = await response;
    expect(reply.status()).toBe(200);
    expect(reply.request().postDataJSON()).toEqual(expectedLocal);
    expect(await reply.json()).toEqual(summary);
    await expect(workout.row).toContainText(`workout_exists #${summary.seq_number}`);
    await expect(workout.row).toContainText('совпадение данных не подтверждено');
    await expect(workout.row).not.toContainText('acked');
    const durable = await durableWorkout(page, account.user.id, workout.id);
    expect(durable.operation?.delivery).toEqual({ state: 'workout_exists', attempts: 1, summary });
    expect(durable.operation?.payload).toEqual(expectedLocal);

    const entries = await serverHistory(request, headers, set.variant_id);
    const match = entries.filter((item) => item.set_id === serverSet.id || item.set_id === set.id);
    expect(match).toHaveLength(1);
    expect(match[0].set_id).toBe(serverSet.id);
    expect(match[0].reps).toBe(serverSet.reps);
    await page.reload();
    await uiLogin(page);
    await expect(workout.row).toContainText(`workout_exists #${summary.seq_number}`);
    expect((await durableWorkout(page, account.user.id, workout.id)).operation?.delivery.attempts).toBe(1);
    await historyMode(page);
    const history = historyRow(page, workout.id);
    await expect(history).toContainText('workout_exists: UUID найден, приём данных не подтверждён');
    await expect(history).not.toContainText(/acked|#\d+|На момент подтверждения|мин\./);
    expect(await durableWorkout(page, account.user.id, workout.id)).toEqual(durable);
  });

  test('restart with an expired sender lease; invalid success is not an ACK', async ({ page }) => {
    const workout = await start(page, program);
    let original: string | null = null;
    let attempts = 0;
    let sameBody = true;
    let committed!: (status: number) => void;
    let disconnected!: () => void;
    let permitAck!: () => void;
    const firstCommit = new Promise<number>((resolve) => { committed = resolve; });
    const holdFirst = new Promise<void>((resolve) => { disconnected = resolve; });
    const holdAck = new Promise<void>((resolve) => { permitAck = resolve; });
    await page.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postData();
      if (++attempts === 1) {
        original = body;
        const response = await route.fetch({ maxRedirects: 0 });
        committed(response.status());
        await holdFirst;
        await route.abort().catch(() => undefined);
      } else {
        sameBody &&= body === original;
        if (attempts === 2) {
          const response = await route.fetch({ maxRedirects: 0 });
          const json: WorkoutSummary = await response.json();
          await route.fulfill({ response, json: { ...json, session_id: 'invalid' } });
        } else {
          await holdAck;
          await route.continue();
        }
      }
    });
    try {
      await workout.finish();
      expect(await firstCommit).toBe(201);
      await page.goto('about:blank');
      disconnected();
      await page.clock.setSystemTime(Date.now() + 40_000); // expire the original durable lease
      await page.goto('/workout-finish-test');
      await uiLogin(page);
      await expect(workout.row).toContainText('retry_wait: not confirmed');
      await expect(workout.row).not.toContainText('acked');
    } finally { disconnected(); permitAck(); }
    await expect(workout.row).toContainText(/workout_exists #\d+/);
    await expect(workout.row).not.toContainText('acked');
    expect(attempts).toBe(3);
    expect(sameBody).toBe(true);
  });

  test('server refuses a program made read-only before delivery', async ({ page, context }) => {
    const workout = await start(page, program);
    await context.setOffline(true);
    await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
    await workout.finish();
    await expect(workout.row).toContainText('pending');
    try {
      selection(account.user.id);
      const response = page.waitForResponse((r) => r.url() === sync && r.request().method() === 'POST');
      await context.setOffline(false);
      expect((await response).status()).toBe(403);
      await expect(workout.row).toContainText('blocked: access_denied');
    } finally { selection(account.user.id, program.id); }
  });

  test('401 waits; real refresh and /me resume delivery under a new permit', async ({ page }) => {
    const workout = await start(page, program);
    let denied = 0;
    await page.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const headers = { ...route.request().headers() };
      delete headers.authorization;
      const response = await route.fetch({ headers, maxRedirects: 0 });
      denied = response.status();
      await route.fulfill({ response });
    });
    await workout.finish();
    await expect(workout.row).toContainText('needs_auth');
    expect(denied).toBe(401);
    await expect(page.getByTestId('server-auth')).toHaveText('Ожидание авторизации');
    await page.unroute(sync);
    const refresh = page.waitForResponse((r) => r.url() === `${api}/api/v1/auth/refresh`);
    const me = page.waitForResponse((r) => r.url() === `${api}/api/v1/users/me`);
    await page.getByRole('button', { name: 'Revalidate online' }).click();
    expect((await refresh).status()).toBe(200);
    expect((await me).status()).toBe(200);
    await expect(workout.row).toContainText(/acked #\d+/);
  });

  test('switching accounts neither exposes nor drains the previous pending operation', async ({ page, context }) => {
    const workout = await start(page, program);
    await context.setOffline(true);
    await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
    await workout.finish();
    await expect(workout.row).toContainText('pending');
    await historyMode(page);
    await expect(historyRow(page, workout.id)).toContainText('pending');
    const saved = await durableWorkout(page, account.user.id, workout.id);
    const sent: boolean[] = [];
    page.on('request', (req) => { if (req.url() === sync && req.method() === 'POST') sent.push(true); });
    await context.setOffline(false);
    await expect(page.getByTestId('server-auth')).toHaveText('Онлайн: серверная сессия подтверждена');
    await page.getByRole('button', { name: 'Refresh local history' }).click();
    await expect(historyRow(page, workout.id)).toContainText('pending');
    expect(await durableWorkout(page, account.user.id, workout.id)).toEqual(saved);
    await context.setOffline(true);
    await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(historyRow(page, workout.id)).toHaveCount(0);
    await expect(page.getByText(/отзыв на сервере не подтверждён/)).toBeVisible();
    await context.setOffline(false);
    await uiLogin(page, contactB, true);
    await expect(page.getByTestId('workout-history-status')).toHaveText('Нет локально завершённых тренировок.');
    await expect(historyRow(page, workout.id)).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(historyRow(page, workout.id)).toHaveCount(0);
    expect(sent.length).toBe(0);
    await finishMode(page);
    await uiLogin(page);
    await expect(workout.row).toContainText(/acked #\d+/);
    expect(sent.length).toBe(1);
  });

  test('authoritative profile mismatch prevents opening the queue or sending a workout', async ({ page, request }) => {
    const workout = await start(page, program);
    await page.route(sync, (route) => route.abort());
    await workout.finish();
    await expect(workout.row).toContainText('retry_wait: not confirmed');
    await page.getByRole('button', { name: 'Sign out' }).click();
    const other = await login(request, contactB);
    await page.route(`${api}/api/v1/users/me`, async (route) => {
      const response = await route.fetch({ headers: { ...route.request().headers(), ...bearer(other.tokens.access_token) }, maxRedirects: 0 });
      await route.fulfill({ response });
    });
    let sent = 0;
    page.on('request', (req) => { if (req.url() === sync && req.method() === 'POST') sent++; });
    await page.getByLabel('Test account').fill(contactA);
    await page.getByLabel('Test password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Не удалось войти в тестовый контур.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await expect(workout.row).toHaveCount(0);
    expect(sent).toBe(0);
  });

  test('logout cancels a sent request without treating the server commit as ACK', async ({ page, request }) => {
    const workout = await start(page, program);
    const other = await login(request, contactB);
    let commit!: (status: number) => void;
    let release!: () => void;
    const committed = new Promise<number>((resolve) => { commit = resolve; });
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let attempts = 0;
    const cancelled = page.waitForEvent('requestfailed', { predicate: (req) => req.url() === sync && req.method() === 'POST' });
    await page.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch({ maxRedirects: 0 });
      if (++attempts === 1) { commit(response.status()); await hold; }
      await route.fulfill({ response }).catch(() => undefined);
    });
    try {
      await workout.finish();
      expect(await committed).toBe(201);
      await page.getByRole('button', { name: 'Sign out' }).click();
      await cancelled; // Fetch aborts immediately even though the server already committed.
      await uiLogin(page, contactB);
      release();
      await expect(workout.row).toHaveCount(0);
      const old = await durableWorkout(page, account.user.id, workout.id);
      expect(old.operation?.delivery).toMatchObject({ state: 'in_flight', attempts: 1 });
      expect((await durableWorkout(page, other.user.id, workout.id)).operation).toBeUndefined();
      expect(attempts).toBe(1);
    } finally { release(); }

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.clock.setSystemTime(Date.now() + 40_000);
    await uiLogin(page);
    await expect(workout.row).toContainText(/workout_exists #\d+/);
    expect(attempts).toBe(2);
  });

  test('real program edit removes an unpinned day, leaving the queued workout blocked', async ({ page, context, request }) => {
    const headers = bearer(account.tokens.access_token);
    const replace = async () => {
      const data: ProgramUpdate = { ...programDraft, expected_updated_at: program.updated_at };
      const reply = await request.put(`${programs}/${program.id}`, { headers, data });
      expect(reply.status()).toBe(200);
      program = await reply.json() as Program;
    };
    await replace(); // freshly created tree, without previous workouts pinning its IDs
    const workout = await start(page, program);
    await context.setOffline(true);
    await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
    await workout.finish();
    await expect(workout.row).toContainText('pending');
    await replace();
    const response = page.waitForResponse((r) => r.url() === sync && r.request().method() === 'POST');
    await context.setOffline(false);
    expect((await response).status()).toBe(404);
    await expect(workout.row).toContainText('blocked: reference_or_access');
  });
});
