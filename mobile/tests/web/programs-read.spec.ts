import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import type { paths } from '../../src/data/api/schema';
import type { LoginResult, Program } from '../../src/data/api/types';

const api = 'http://127.0.0.1:8114/api/v1';
const url = 'http://localhost:4193/programs-read-test';
const list = `${api}/programs?standard=false`;
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const run = process.env.PROGRAMS_FIXTURE ?? randomUUID().slice(0, 12);
const a = `read-a-${run}@dopafit.dev`;
const b = `read-b-${run}@dopafit.dev`;
const title = 'Офлайн-программы (dev)';
const loginButton = (page: Page) => page.getByRole('button', { name: 'Войти', exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, id: string) => page.getByTestId(`program-${id}`);
const detail = (page: Page) => page.getByTestId('program-detail');
const draft = {
  name: 'Read pilot: tree', kind: 'custom', days: [
    { name: 'Day two', position: 1, slots: [{ kind: 'exercise', position: 0,
      exercises: [{ custom_name: 'Final', sets: 1, reps: 8, variant_order: 0 }] }] },
    { name: 'Day one', position: 0, slots: [
      { kind: 'drop_set', position: 1, exercises: [
        { custom_name: 'Drop lighter', sets: 3, reps: 9, variant_order: 1 },
        { custom_name: 'Drop heavier', sets: 3, reps: 5, variant_order: 0 },
      ] },
      { kind: 'exercise', position: 0, exercises: [
        { custom_name: 'Alternative', sets: 3, reps: 10, variant_order: 2 },
        { custom_name: 'Primary', sets: 2, reps: 7, variant_order: 0 },
      ] },
    ] },
  ],
} satisfies paths['/api/v1/programs']['post']['requestBody']['content']['application/json'];

async function login(page: Page, account = a) {
  await page.getByLabel('Тестовый аккаунт').fill(account);
  await page.getByLabel('Пароль').fill(password);
  await loginButton(page).click();
  await expect(page.getByTestId('programs-network')).toHaveText('В сети');
  await expect(page.getByTestId('programs-catalog-status')).toBeVisible();
  await expect(button(page, 'Обновить каталог')).toBeEnabled();
}

async function apiLogin(request: APIRequestContext, contact: string) {
  const response = await request.post(`${api}/auth/login`, { data: { contact, password } });
  expect(response.status()).toBe(200);
  const data: LoginResult = await response.json();
  if (!('tokens' in data)) throw new Error('Expected test password account');
  return { Authorization: `Bearer ${data.tokens.access_token}` };
}

function sql(command: string) {
  return execFileSync('docker', ['exec', 'dopafit-mobile-finish-db', 'psql', '-X', '-tA', '-v', 'ON_ERROR_STOP=1',
    '-U', 'dopafit', '-d', 'dopafit_mobile_e2e', '-c', command], { encoding: 'utf8' }).trim();
}

async function dump(page: Page, name: string, stores: string[]) {
  return page.evaluate(({ name, stores }) => new Promise<{ version: number; rows: unknown[][] }>((resolve, reject) => {
    const open = indexedDB.open(name);
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(stores);
      const requests = stores.flatMap((store) => [tx.objectStore(store).getAllKeys(), tx.objectStore(store).getAll()]);
      tx.oncomplete = () => { db.close(); resolve({ version: db.version, rows: requests.map((r) => r.result) }); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), { name, stores });
}

function hold(page: Page, target: string) {
  let release!: () => void;
  let captured!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const waiting = new Promise<void>((resolve) => { captured = resolve; });
  const handler = async (route: Route) => {
    const response = await route.fetch();
    captured();
    await gate;
    await route.fulfill({ response }).catch(() => undefined);
  };
  return { arm: () => page.route(target, handler, { times: 1 }), waiting, release };
}

async function download(page: Page, programId: string) {
  await row(page, programId).getByRole('button', { name: 'Скачать', exact: true }).click();
  await expect(detail(page)).toBeVisible();
}

test.describe('program read pilot: isolated local API', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires disposable API and dev PWA preview');
  let program: Program;
  let other: Program;
  let excluded: string[];
  let headers: Awaited<ReturnType<typeof apiLogin>>;

  test.beforeAll(async ({ request }) => {
    if (!password || !/^[a-z0-9-]{1,20}$/.test(run)) throw new Error('Set the demo password and a valid fixture ID');
    const port = execFileSync('docker', ['port', 'dopafit-mobile-finish-api', '8000/tcp'], { encoding: 'utf8' }).trim();
    if (port !== '127.0.0.1:8114') throw new Error('Not the disposable API');
    sql(`INSERT INTO users (email,password_hash,role,referral_code,login_method,email_verified,onboarding_completed)
      SELECT v.email,password_hash,'trainer',substring(md5(v.email),1,16),'password',true,true
      FROM users CROSS JOIN (VALUES ('${a}'), ('${b}')) AS v(email)
      WHERE users.email='client@dopafit.dev' ON CONFLICT DO NOTHING`);
    sql(`INSERT INTO subscriptions(user_id,starts_at) SELECT id,now()-interval '1 day' FROM users
      WHERE email IN ('${a}','${b}') ON CONFLICT DO NOTHING`);
    headers = await apiLogin(request, a);
    const bHeaders = await apiLogin(request, b);
    const create = async (name: string, h = headers) => {
      const res = await request.post(`${api}/programs`, { headers: h, data: { ...draft, name } });
      expect(res.status()).toBe(201);
      return await res.json() as Program;
    };
    program = await create(draft.name);
    other = await create('Read pilot: not downloaded');
    const foreign = await create('Read pilot: foreign', bHeaders);
    const received = await create('Read pilot: received');
    const client = await request.post(`${api}/clients`, { headers, data: { display_name: 'Not persisted' } });
    expect(client.status()).toBe(201);
    const copy = await request.post(`${api}/programs/${program.id}/share`, { headers, data: { client_id: (await client.json()).id } });
    expect(copy.status()).toBe(200);
    sql(`UPDATE programs SET assigned_by=(SELECT id FROM users WHERE email='${b}') WHERE id='${received.id}'`);
    excluded = [foreign.id, received.id, (await copy.json()).id];
  });

  test('explicit download, ordered tree, browser cold start, themes and untouched outbox', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'dopafit-read-profile-'));
    let browser = await chromium.launchPersistentContext(profile);
    try {
      let page = browser.pages()[0];
      // Produce a real pending v3 row on this exact Web origin before running read-only actions.
      await page.goto('http://localhost:4193/workout-finish-test');
      await page.getByLabel('Test account').fill(a);
      await page.getByLabel('Test password').fill(password);
      await button(page, 'Sign in').click();
      await expect(page.getByTestId('server-auth')).toContainText('подтверждена');
      await page.getByLabel('Personal program UUID').fill(program.id);
      await button(page, 'Start test workout').click();
      await expect(button(page, 'Finish locally')).toBeVisible();
      await browser.setOffline(true);
      await expect(page.getByTestId('workout-network')).toHaveText('Network: offline');
      await button(page, 'Finish locally').click();
      await expect(page.getByTestId('pending-outbox')).toHaveText('Pending outbox: 1');
      const before = await dump(page, 'dopafit-workout-finish-test', ['workouts', 'outbox']);
      expect(before.version).toBe(4);
      await page.goto('about:blank');
      await browser.setOffline(false);
      const sync: string[] = [];
      browser.on('request', (req) => { if (req.url().endsWith('/workouts/sessions/sync')) sync.push(req.method()); });
      await page.goto(url);
      await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)
        .catch(() => undefined)).toBe('activated');
      await page.goto(url);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await expect(button(page, 'Открыть сохранённые данные')).toHaveCount(0); // pilot does not adopt workout frame
      await login(page);
      for (const id of excluded) await expect(row(page, id)).toHaveCount(0);
      await expect(row(page, other.id)).toContainText('Не скачано');
      await download(page, program.id);
      const names = ['Day one', 'Primary', 'Alternative', 'Дроп-сет', 'Drop heavier', 'Drop lighter', 'Day two', 'Final'];
      const assertOrder = async () => {
        const text = await detail(page).innerText();
        let offset = 0;
        for (const name of names) {
          const found = text.indexOf(name, offset);
          expect(found).toBeGreaterThanOrEqual(offset);
          offset = found + name.length;
        }
        await expect(detail(page)).toContainText('Основной: Primary · 2 × 7');
        await expect(detail(page)).toContainText('Часть 2: Drop lighter · 3 × 9');
      };
      await assertOrder();
      expect(await dump(page, 'dopafit-workout-finish-test', ['workouts', 'outbox'])).toEqual(before);
      const stored = await dump(page, 'dopafit-read-models', ['entries']);
      expect(stored.version).toBe(1);
      expect(JSON.stringify(stored)).not.toMatch(/for_client|source_author|contraindications|refresh_token|access_token|Not persisted/);
      for (const id of excluded) expect(JSON.stringify(stored)).not.toContain(id);
      expect(sync).toEqual([]);
      await browser.close();
      browser = await chromium.launchPersistentContext(profile, { offline: true });
      const requests: string[] = [];
      browser.on('request', (req) => { if (req.url().startsWith(api)) requests.push(req.method()); });
      page = browser.pages()[0];
      expect((await page.goto(url))?.fromServiceWorker()).toBe(true);
      await expect(page.getByTestId('programs-network')).toHaveText('Без сети');
      await expect(row(page, program.id)).toHaveCount(0);
      await button(page, 'Открыть сохранённые данные').click();
      await row(page, program.id).getByRole('button', { name: 'Открыть программу' }).click();
      await assertOrder();
      await expect(row(page, other.id).getByRole('button', { name: 'Скачать' })).toBeDisabled();
      await expect(row(page, other.id).getByRole('button', { name: 'Открыть программу' })).toHaveCount(0);
      await expect(page.getByTestId('programs-catalog-status')).toContainText('устаревшими');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.getByRole('heading', { name: title })).toHaveCSS('color', 'rgb(33, 26, 21)');
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.getByRole('heading', { name: title })).toHaveCSS('color', 'rgb(246, 246, 247)');
      expect(await dump(page, 'dopafit-workout-finish-test', ['workouts', 'outbox'])).toEqual(before);
      expect(requests).toEqual([]);
      expect(await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (key) =>
        (await (await caches.open(key)).keys()).map(({ url }) => url)))).flat().some((url) => url.includes('/api/')))).toBe(false);
    } finally { await browser.close(); await rm(profile, { recursive: true, force: true }); }
  });

  test('HTTP and malformed data keep snapshots; append with same token; failed commit and removal are atomic', async ({ page, request }) => {
    await page.goto(url);
    await login(page);
    await download(page, program.id);
    for (const response of [{ status: 503 }, { status: 200, json: [{ id: program.id }] }]) {
      await page.route(list, (route) => route.fulfill(response), { times: 1 });
      await button(page, 'Обновить каталог').click();
      await expect(page.getByText('Не удалось обновить программы.', { exact: false })).toBeVisible();
      await expect(row(page, program.id)).toContainText('Скачано');
      await expect(detail(page)).toContainText('Primary');
    }
    const exercises = await request.get(`${api}/exercises?limit=1`, { headers });
    expect(exercises.ok()).toBe(true);
    const exercise = (await exercises.json()).items[0];
    const current = await request.get(`${api}/programs/${program.id}`, { headers });
    const base: Program = await current.json();
    const append = await request.post(`${api}/programs/${program.id}/exercises`, { headers,
      data: { exercise_id: exercise.id, day_id: base.days[0].id, sets: 4, reps: 6 } });
    expect(append.ok()).toBe(true);
    expect((await append.json()).updated_at).toBe(base.updated_at);
    // Abort only the next whole-tree publication after its index write was queued.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === 'entries' && typeof key === 'string' && key.startsWith('["tree",')) {
          IDBObjectStore.prototype.put = put;
          this.transaction.abort();
          return {} as IDBRequest;
        }
        return put.call(this, value, key);
      };
    });
    await row(page, program.id).getByRole('button', { name: 'Обновить снимок' }).click();
    await expect(page.getByText('Не удалось записать данные на устройство.')).toBeVisible();
    await expect(detail(page)).not.toContainText(exercise.name);
    await expect(row(page, program.id)).toContainText('Скачано');
    await row(page, program.id).getByRole('button', { name: 'Обновить снимок' }).click();
    await expect(detail(page)).toContainText(`${exercise.name} · 4 × 6`);
    const late = hold(page, `${api}/programs/${program.id}`);
    await late.arm();
    await row(page, program.id).getByRole('button', { name: 'Обновить снимок' }).click();
    await late.waiting;
    await row(page, program.id).getByRole('button', { name: 'Удалить скачивание' }).click();
    await expect(row(page, program.id)).toContainText('Не скачано');
    late.release();
    await expect(row(page, program.id).getByRole('button', { name: 'Скачать' })).toBeEnabled();
    await expect(detail(page)).toHaveCount(0);
    expect(JSON.stringify(await dump(page, 'dopafit-read-models', ['entries']))).not.toContain('Primary');
    await page.route(list, (route) => route.fulfill({ json: [] }), { times: 1 });
    await button(page, 'Обновить каталог').click();
    await expect(page.getByText('Нет подтверждённых личных программ.')).toBeVisible();
  });

  test('two tabs retire on owner switch; logout retains downloads until repeat confirmed login', async ({ page, context }) => {
    await page.goto(url);
    await login(page);
    await download(page, program.id);
    const late = hold(page, `${api}/programs/${program.id}`);
    await late.arm();
    await row(page, program.id).getByRole('button', { name: 'Обновить снимок' }).click();
    await late.waiting;
    const second = await context.newPage();
    await second.goto(url);
    await login(second, b);
    await expect(page.getByTestId('programs-access')).toHaveText('Локальные данные закрыты');
    await expect(row(second, program.id)).toHaveCount(0);
    await button(second, 'Выйти').click();
    await expect(second.getByTestId('programs-access')).toHaveText('Локальные данные закрыты');
    await login(second);
    await expect(row(second, program.id)).toContainText('Скачано');
    const before = await dump(second, 'dopafit-read-models', ['entries']);
    late.release();
    await expect(page.getByRole('heading', { name: 'Собственные личные программы' })).toHaveCount(0);
    expect(await dump(second, 'dopafit-read-models', ['entries'])).toEqual(before);
    await button(second, 'Выйти').click();
    await expect(row(second, program.id)).toHaveCount(0);
    await second.reload();
    await expect(second.getByLabel('Тестовый аккаунт')).toBeEditable();
    await expect(button(second, 'Открыть сохранённые данные')).toHaveCount(0);
    await login(second);
    await expect(row(second, program.id)).toContainText('Скачано');

    // Reproduce a reload that interrupts cleanup: leave the old selection on disk.
    await second.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.transaction.db.name === 'dopafit-read-models' && key === 'selection' && !value.owner) {
          IDBObjectStore.prototype.put = put;
          this.transaction.abort();
          return {} as IDBRequest;
        }
        return put.call(this, value, key);
      };
    });
    const beforeClear = await dump(second, 'dopafit-read-models', ['entries']);
    const selection = beforeClear.rows[1][beforeClear.rows[0].indexOf('selection')];
    expect(selection).toHaveProperty('owner');
    await button(second, 'Выйти').click();
    await expect(second.getByText('Хранилище программ недоступно.')).toBeVisible();
    expect((await dump(second, 'dopafit-read-models', ['entries'])).rows[1][beforeClear.rows[0].indexOf('selection')]).toEqual(selection);
    await second.reload();
    await expect(second.getByLabel('Тестовый аккаунт')).toBeEditable();
    await expect(button(second, 'Открыть сохранённые данные')).toHaveCount(0);
    await login(second);
    await expect(row(second, program.id)).toContainText('Скачано');
  });
});

test('production export omits the diagnostic program route', async ({ page }) => {
  test.skip(process.env.WORKOUT_VERIFY_PRODUCTION !== '1', 'Requires production export');
  const requests: string[] = [];
  page.on('request', (request) => { if (request.url().startsWith(api)) requests.push(request.url()); });
  await page.goto('http://localhost:4194/programs-read-test');
  await expect(page.getByText('Unmatched Route', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  await expect(page.getByRole('link', { name: title })).toHaveCount(0);
  expect(requests).toEqual([]);
});
