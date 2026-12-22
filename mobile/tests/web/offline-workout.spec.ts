import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { LoginResult, Program, WorkoutFinish } from '../../src/data/api/types';

const api = 'http://127.0.0.1:8114/api/v1';
const preview = 'http://localhost:4193';
const url = `${preview}/offline-workout-test`;
const sync = `${api}/workouts/sessions/sync`;
const title = 'Офлайн-тренировка (dev)';
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const run = process.env.PILOT_FIXTURE ?? randomUUID().slice(0, 12);
const a = `pilot-a-${run}@dopafit.dev`;
const b = `pilot-b-${run}@dopafit.dev`;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, p: Program) => page.getByTestId(`program-${p.id}`);
const admission = (page: Page) => page.getByTestId('pilot-admission');
const pilotLock = 'dopafit-read-models:pilot-writer';
const pendingPilotLocks = (page: Page) => page.evaluate(async (name) =>
  (await navigator.locks.query()).pending?.filter((row) => row.name === name).length ?? 0, pilotLock);
async function holdPilotLock(page: Page) {
  await page.evaluate((name) => new Promise<void>((resolve) => {
    void navigator.locks.request(name, () => new Promise<void>((release) => {
      (window as typeof window & { releasePilotLock?: () => void }).releasePilotLock = release;
      resolve();
    }));
  }), pilotLock);
  return () => page.evaluate(() => (window as typeof window & { releasePilotLock?: () => void }).releasePilotLock?.());
}

async function login(page: Page, contact = a) {
  await page.getByLabel('Тестовый аккаунт').fill(contact);
  await page.getByLabel('Пароль').fill(password);
  await button(page, 'Войти').click();
  await expect(page.getByTestId('programs-network')).toHaveText('В сети');
  await expect(page.getByTestId('programs-catalog-status')).toBeVisible();
  await expect(button(page, 'Обновить каталог')).toBeEnabled();
}
async function headers(request: APIRequestContext) {
  const result = await request.post(`${api}/auth/login`, { data: { contact: a, password } });
  expect(result.status()).toBe(200);
  const data: LoginResult = await result.json();
  if (!('tokens' in data)) throw new Error('Expected test password account');
  return { Authorization: `Bearer ${data.tokens.access_token}` };
}
async function download(page: Page, program: Program, title = 'Скачать') {
  await row(page, program).getByRole('button', { name: title, exact: true }).click();
  await expect(admission(page)).toHaveText('Локальный допуск есть');
}
async function open(page: Page, program: Program) {
  await row(page, program).getByRole('button', { name: 'Открыть программу', exact: true }).click();
  await expect(admission(page)).toHaveText('Локальный допуск есть');
}
async function record(page: Page, slotId: string, reps: number, weight: number) {
  const slot = page.getByTestId(`pilot-slot-${slotId}`);
  await slot.getByLabel('Повторения').fill(String(reps));
  await slot.getByLabel('Вес').fill(String(weight));
  await slot.getByRole('button', { name: 'Записать подход' }).click();
}

test('pilot storage contract in Chromium', async ({ page }) => {
  await page.goto('/storage-diagnostics?action=pilot');
  await expect(page.getByText('Pilot contract: 9/9 PASS')).toBeVisible({ timeout: 15_000 });
});

test.describe('offline workout pilot with disposable API', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev PWA preview');
  let program: Program;
  test.beforeAll(async ({ request }) => {
    if (!password || !/^[a-z0-9-]{1,20}$/.test(run)) throw new Error('Set the fixture ID and demo password');
    expect(execFileSync('docker', ['port', 'dopafit-mobile-finish-api', '8000/tcp'], { encoding: 'utf8' }).trim()).toBe('127.0.0.1:8114');
    execFileSync('docker', ['exec', 'dopafit-mobile-finish-db', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'dopafit',
      '-d', 'dopafit_mobile_e2e', '-c', `INSERT INTO users (email,password_hash,role,referral_code,login_method,email_verified,onboarding_completed)
        SELECT v.email,password_hash,'trainer',substring(md5(v.email),1,16),'password',true,true
        FROM users CROSS JOIN (VALUES ('${a}'), ('${b}')) AS v(email) WHERE users.email='client@dopafit.dev' ON CONFLICT DO NOTHING`]);
    // The starter free selection is sufficient; no mocked write access is used.
    const auth = await headers(request);
    const result = await request.post(`${api}/programs`, { headers: auth, data: { name: 'Workout pilot: tree', kind: 'custom', days: [
      { name: 'Pilot day', position: 0, slots: [
        { kind: 'exercise', position: 0, exercises: [{ custom_name: 'Primary', sets: 1, reps: 5, variant_order: 0 },
          { custom_name: 'Alternative', sets: 1, reps: 6, variant_order: 1 }] },
        { kind: 'drop_set', position: 1, exercises: [{ custom_name: 'Heavy', sets: 1, reps: 3, variant_order: 0 },
          { custom_name: 'Light', sets: 1, reps: 4, variant_order: 1 }] },
      ] },
    ] } });
    expect(result.status()).toBe(201);
    program = await result.json();
  });

  test('download online → cold offline start → restart/resume → pending → 201 confirmed', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'dopafit-workout-pilot-'));
    let context = await chromium.launchPersistentContext(profile);
    try {
      let page = context.pages()[0]!;
      await page.goto(url);
      await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)).toBe('activated');
      await login(page);
      await download(page, program);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.getByRole('heading', { name: title })).toHaveCSS('color', 'rgb(246, 246, 247)');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.getByRole('heading', { name: title })).toHaveCSS('color', 'rgb(33, 26, 21)');
      const day = program.days[0]!;
      const [ordinary, drop] = day.slots;
      const chosen = ordinary!.exercises.find((v) => v.variant_order === 1)!;
      const post: WorkoutFinish[] = [];
      async function restart() {
        await context.close();
        context = await chromium.launchPersistentContext(profile, { offline: true });
        context.on('request', (r) => { if (r.url() === sync && r.method() === 'POST') post.push(r.postDataJSON()); });
        page = context.pages()[0]!;
        expect((await page.goto(url))?.fromServiceWorker()).toBe(true);
        await expect(page.getByTestId('programs-network')).toHaveText('Без сети');
        await button(page, 'Открыть сохранённые данные').click();
      }
      await restart();
      await open(page, program);
      await button(page, 'Начать локально').click();
      await expect(page.getByTestId('pilot-revision')).toContainText('rev 1');
      await expect(page.getByTestId('pilot-performed-set')).toHaveCount(0);
      await page.getByTestId(`pilot-variant-${chosen.id}`).click();
      await expect(page.getByTestId('pilot-revision')).toContainText('rev 2');
      await record(page, ordinary!.id, 7, 12.5);
      await expect(page.getByTestId('pilot-performed-set')).toHaveCount(1);
      await record(page, drop!.id, 3, 20);
      await expect(page.getByTestId(`pilot-slot-${drop!.id}`)).toContainText('раунд 1 · часть 2');
      await row(page, program).getByRole('button', { name: 'Удалить скачивание' }).click();
      await expect(row(page, program)).toContainText('Не скачано');
      await restart();
      await expect(page.getByTestId('pilot-active')).toContainText('Pilot day');
      await expect(page.getByTestId('pilot-performed-set')).toHaveCount(2);
      await expect(page.getByTestId('pilot-revision')).toContainText('rev 4');
      expect(post).toEqual([]);
      await button(page, 'Завершить локально').click();
      await expect(page.getByTestId('pilot-history')).toContainText('2 подходов · pending');
      await context.setOffline(false);
      await login(page); // Web deliberately does not persist the refresh token.
      await download(page, program);
      await button(page, 'Начать локально').click();
      await expect(page.getByTestId('pilot-revision')).toContainText('rev 1');
      expect(post).toEqual([]); // A previously queued workout must not drain on a new start.
      const created = page.waitForResponse((r) => r.url() === sync && r.status() === 201);
      await button(page, 'Локальная история').click();
      await created;
      await expect(page.getByTestId('pilot-history')).toContainText('acked · подтверждено сервером');
      expect(post).toHaveLength(1);
      expect(post[0]?.sets).toEqual([
        expect.objectContaining({ variant_id: chosen.id, reps: 7, weight: 12.5 }),
        expect.objectContaining({ slot_id: drop!.id, reps: 3, weight: 20 }),
      ]);
      expect(post[0]?.exercises.find((e) => e.slot_id === drop!.id)?.is_completed).toBe(false);
      expect(post[0]).not.toHaveProperty('client_id');
      expect(post[0]).not.toHaveProperty('admission');
      expect(new Set(post[0]!.sets.map((s) => s.id)).size).toBe(2);
    } finally { await context.close(); await rm(profile, { recursive: true, force: true }); }
  });

  test('old read-only download, expiration, persistent rollback denial and negative server evidence', async ({ page, context }) => {
    await page.goto(`${preview}/programs-read-test`);
    await login(page);
    await row(page, program).getByRole('button', { name: 'Скачать', exact: true }).click();
    await expect(page.getByTestId('program-detail')).toBeVisible();
    await page.goto(url);
    await login(page);
    await row(page, program).getByRole('button', { name: 'Открыть программу' }).click();
    await expect(admission(page)).toContainText('нет подтверждённого допуска');
    await expect(button(page, 'Начать локально')).toBeDisabled();
    await download(page, program, 'Обновить снимок');
    await context.setOffline(true);
    const offset = (ms: number) => page.evaluate((value) => {
      const w = window as typeof window & { pilotClock?: () => number };
      w.pilotClock ??= Date.now.bind(Date);
      Date.now = () => w.pilotClock!() + value;
    }, ms);
    await offset(15 * 60_000 + 10_000);
    await expect(admission(page)).toContainText('Допуск истёк', { timeout: 8_000 });
    await offset(0);
    await expect(button(page, 'Начать локально')).toBeDisabled();
    await context.setOffline(false);
    await expect(page.getByTestId('programs-network')).toHaveText('В сети');
    await expect(button(page, 'Обновить каталог')).toBeEnabled();
    await download(page, program, 'Обновить снимок');
    await offset(-60_000);
    await expect(admission(page)).toContainText('Часы переведены назад', { timeout: 8_000 });
    await offset(0);
    await expect(button(page, 'Начать локально')).toBeDisabled();
    await download(page, program, 'Обновить снимок');
    const second = await context.newPage();
    await second.goto(url);
    await button(second, 'Открыть сохранённые данные').click();
    await open(second, program);
    let ready!: () => void;
    const received = new Promise<void>((resolve) => { ready = resolve; });
    let send!: () => void;
    const mayRespond = new Promise<void>((resolve) => { send = resolve; });
    await page.route(`${api}/subscriptions/status`, async (route) => {
      const response = await route.fetch();
      const value = await response.json();
      value.entitlements.programs = value.entitlements.programs.map((p: { id: string }) => ({ ...p, compatible: false }));
      ready();
      await mayRespond;
      await route.fulfill({ response, json: value });
    }, { times: 1 });
    await button(page, 'Обновить каталог').click();
    await received;
    const release = await holdPilotLock(page);
    try {
      const pending = await pendingPilotLocks(page);
      send();
      await expect.poll(() => pendingPilotLocks(page)).toBeGreaterThan(pending);
      // The second tab still shows its prior grant while the denial is queued.
      await button(second, 'Начать локально').click();
    } finally { await release(); }
    await expect(second.getByTestId('pilot-error')).toContainText('Есть отказ сервера');
    await expect(second.getByTestId('pilot-active')).toHaveCount(0);
    await expect(admission(page)).toContainText('Есть отказ сервера');
    await expect(button(page, 'Начать локально')).toBeDisabled();
  });

  test('removal queued before offline start cannot admit a stale download', async ({ page, context }) => {
    await page.goto(url);
    await login(page);
    await download(page, program);
    const second = await context.newPage();
    await second.goto(url);
    await button(second, 'Открыть сохранённые данные').click();
    await open(second, program);
    // Pause both tabs immediately before their storage work, then put deletion first.
    const release = await holdPilotLock(page);
    try {
      const before = await pendingPilotLocks(page);
      await row(page, program).getByRole('button', { name: 'Удалить скачивание' }).click();
      await expect.poll(() => pendingPilotLocks(page)).toBeGreaterThan(before);
      await button(second, 'Начать локально').click();
    } finally { await release(); }
    await expect(row(second, program)).toContainText('Не скачано');
    await expect(second.getByTestId('pilot-error')).toHaveText('Скачивание недоступно.');
    await expect(second.getByTestId('pilot-active')).toHaveCount(0);
  });

  test('two-tab start and stale edit; lost 201 retries as 200; account change isolates history', async ({ page, context }) => {
    await page.goto(url);
    await login(page);
    await download(page, program);
    const sent: WorkoutFinish[] = [];
    let firstStatus = 0;
    await context.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent.push(route.request().postDataJSON());
      const response = await route.fetch();
      if (sent.length === 1) { firstStatus = response.status(); return route.abort('failed'); }
      await route.fulfill({ response });
    });
    const second = await context.newPage();
    await second.goto(url);
    await button(second, 'Открыть сохранённые данные').click();
    await open(second, program);
    await Promise.all([button(page, 'Начать локально').click(), button(second, 'Начать локально').click()]);
    await expect(page.getByTestId('pilot-revision')).toContainText('rev 1');
    await expect(second.getByTestId('pilot-revision')).toContainText('rev 1');
    const slots = program.days[0]!.slots;
    await record(page, slots[0]!.id, 5, 9);
    await expect(page.getByTestId('pilot-revision')).toContainText('rev 2');
    await record(second, slots[0]!.id, 3, 2);
    await expect(second.getByTestId('pilot-error')).toContainText('изменился в другой вкладке');
    await expect(second.getByTestId('pilot-performed-set')).toHaveCount(1);
    // Start/resume has no sender even while the first tab has a server permit.
    expect(sent).toHaveLength(0);
    await record(page, slots[1]!.id, 4, 20);
    await expect(page.getByTestId('pilot-revision')).toContainText('rev 3');
    await record(page, slots[1]!.id, 7, 10);
    await expect(page.getByTestId('pilot-revision')).toContainText('rev 4');
    await button(page, 'Завершить локально').click();
    await expect(page.getByTestId('pilot-history')).toContainText('workout_exists', { timeout: 15_000 });
    expect(firstStatus).toBe(201);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual(sent[1]);
    expect(new Set(sent[0]?.sets.map((s) => s.id)).size).toBe(3);
    await expect(page.getByTestId('pilot-history')).not.toContainText('подтверждено сервером');
    await button(page, 'Выйти').click();
    await expect(second.getByTestId('programs-access')).toHaveText('Локальные данные закрыты');
    await login(second, b);
    await button(second, 'Локальная история').click();
    await expect(second.getByTestId('pilot-history')).toContainText('Нет завершённых тренировок.');
    await expect(row(second, program)).toHaveCount(0);
    await expect(page.getByTestId('pilot-history')).toHaveCount(0);
  });
});

test('production export omits the diagnostic workout route and does not contact the test API', async ({ page }) => {
  test.skip(process.env.WORKOUT_VERIFY_PRODUCTION !== '1', 'Requires production export');
  const requests: string[] = [];
  page.on('request', (r) => { if (r.url().startsWith(api)) requests.push(r.url()); });
  await page.goto('http://localhost:4194/offline-workout-test');
  await expect(page.getByText('Unmatched Route', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: title })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  expect(requests).toEqual([]);
});
