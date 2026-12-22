import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';
import type { ExerciseList, Program, WorkoutFinish } from '../../src/data/api/types';
import type { OfflineDraft } from '../../src/domain/offline-workout';
import type { OutboxDelivery } from '../../src/data/local-storage';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const sync = `${api}/workouts/sessions/sync`;
const suffix = process.env.MVP_FIXTURE ?? Date.now().toString(36);
const contact = `mvp-a-${suffix}@dopafit.dev`;
const other = `mvp-b-${suffix}@dopafit.dev`;
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const link = (p: Page, name: string) => p.getByRole('link', { name, exact: true });

async function login(p: Page, account = contact) {
  await p.getByLabel('Email', { exact: true }).fill(account);
  await p.getByLabel('Пароль', { exact: true }).fill(password);
  await button(p, 'Войти').click();
  await expect(p.getByTestId('mvp-password')).toHaveCount(0);
}

let program: Program;
let catalogExercise: ExerciseList['items'][number];
const selectDay = (p: Page) => button(p, 'MVP day · 2 упр.').click();
const card = (p: Page) => p.getByTestId(`mvp-program-${program.id}`);
const ordinary = (p: Page) => p.getByTestId(`mvp-slot-${program.days[0]!.slots[0]!.id}`);
const drop = (p: Page) => p.getByTestId(`mvp-slot-${program.days[0]!.slots[1]!.id}`);
const details = () => `${origin}/workout/program?programId=${program.id}`;
async function download(p: Page) {
  await expect(card(p)).toBeVisible();
  const action = card(p).getByRole('button', { name: 'Скачать', exact: true });
  if (await card(p).getByRole('link', { name: 'Открыть программу' }).count() === 0) await action.click();
  await card(p).getByRole('link', { name: 'Открыть программу' }).click();
  await expect(p).toHaveURL(details());
  await expect(p.getByTestId('mvp-admission')).toHaveText('Локальный допуск действует');
}
async function fill(p: ReturnType<typeof ordinary>, reps: string, weight: string) {
  await p.getByLabel('Повторы').fill(reps);
  await p.getByLabel('Вес, кг').fill(weight);
  return p.getByRole('button', { name: 'Записать подход' });
}

async function activeSnapshot(page: Page): Promise<OfflineDraft> {
  return page.evaluate(() => new Promise<OfflineDraft>((resolve, reject) => {
    const request = indexedDB.open('dopafit-workout-finish-test');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('pilotDrafts').objectStore('pilotDrafts').getAll();
      read.onerror = () => { db.close(); reject(read.error); };
      read.onsuccess = () => {
        db.close();
        const draft = read.result.find((row) => row.key === 'active')?.draft;
        if (draft) resolve(draft); else reject(new Error('Expected active workout'));
      };
    };
  }));
}

function persistedDelivery(page: Page, id: string): Promise<OutboxDelivery | undefined> {
  return page.evaluate((id) => new Promise<OutboxDelivery | undefined>((resolve, reject) => {
    const open = indexedDB.open('dopafit-workout-finish-test');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('outbox').objectStore('outbox').getAll();
      read.onerror = () => { db.close(); reject(read.error); };
      read.onsuccess = () => { db.close(); resolve(read.result.find((op) => op.operationId === id)?.delivery); };
    };
  }), id);
}

async function holdLock(p: Page) {
  await p.evaluate(() => new Promise<void>((ready) => {
    void navigator.locks.request('dopafit-read-models:pilot-writer', () => new Promise<void>((release) => {
      Object.assign(window, { releaseMvpLock: release }); ready();
    }));
  }));
  return () => p.evaluate(() => (window as typeof window & { releaseMvpLock?: () => void }).releaseMvpLock?.());
}

test('a guest cannot open a workout even though the route is enabled', async ({ page }) => {
  await page.goto('/workout/active');
  await expect(page).toHaveURL(/\/workout\/active$/);
  await expect(page.getByRole('heading', { name: 'Вход по паролю' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Тренировки (dev)', exact: true })).toHaveCount(0);
});

test('production workout links preserve their URL and require an account', async ({ page }) => {
  test.skip(process.env.WORKOUT_VERIFY_PRODUCTION !== '1', 'Requires production preview');
  const requests: string[] = [];
  page.on('request', (req) => { if (req.url().startsWith(api)) requests.push(req.url()); });
  for (const path of ['/workout/programs', '/workout/program?programId=41a1e906-1123-4634-ab68-f31235c07728',
    '/workout/editor', '/workout/active', '/workout/history', '/workout/analytics', '/workout/exercise-history', '/workout/exercises',
    '/workout/exercise', '/workout/workout-summary',
    '/workout/client-calendar', '/workout/templates', '/workout/connections', '/workout/measurements', '/workout/progress', '/workout/received', '/workout/received-program?programId=41a1e906-1123-4634-ab68-f31235c07728']) {
    await page.goto(`http://localhost:4194${path}`);
    await expect(page).toHaveURL(`http://localhost:4194${path}`);
    await expect(page.getByRole('heading', { name: 'Вход по паролю' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Тренировки (dev)', exact: true })).toHaveCount(0);
  }
  expect(requests).toEqual([]);
});

test.describe('Workout MVP against the disposable API', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev PWA preview');
  test.beforeAll(async ({ request }) => {
    if (!password || !/^[a-z0-9-]{1,20}$/.test(suffix)) throw new Error('Set a valid MVP_FIXTURE and the demo password');
    expect(execFileSync('docker', ['port', 'dopafit-mobile-finish-api', '8000/tcp'], { encoding: 'utf8' }).trim()).toBe('127.0.0.1:8114');
    execFileSync('docker', ['exec', 'dopafit-mobile-finish-db', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'dopafit',
      '-d', 'dopafit_mobile_e2e', '-c', `INSERT INTO users (email,password_hash,role,referral_code,login_method,email_verified,onboarding_completed)
        SELECT v.email,password_hash,'trainer',substring(md5(v.email),1,16),'password',true,true
        FROM users CROSS JOIN (VALUES ('${contact}'), ('${other}')) AS v(email) WHERE users.email='client@dopafit.dev' ON CONFLICT DO NOTHING`]);
    const auth = await request.post(`${api}/auth/login`, { data: { contact, password } });
    expect(auth.status()).toBe(200);
    const { tokens } = await auth.json();
    const headers = { Authorization: `Bearer ${tokens.access_token}` };
    expect((await request.post(`${api}/subscriptions/activate`, { headers })).status()).toBe(200);
    const catalog = await request.get(`${api}/exercises?limit=1`, { headers });
    expect(catalog.status()).toBe(200);
    const items: ExerciseList = await catalog.json();
    catalogExercise = items.items[0]!;
    expect(catalogExercise?.id).toBeTruthy();
    const result = await request.post(`${api}/programs`, { headers, data: {
      name: 'MVP: силовая', kind: 'custom', days: [{ name: 'MVP day', position: 0, slots: [
        { kind: 'exercise', position: 0, exercises: [{ custom_name: 'Primary', sets: 1, reps: 5, variant_order: 0 },
          { custom_name: 'Alternative', sets: 1, reps: 7, variant_order: 1 }] },
        { kind: 'drop_set', position: 1, exercises: [{ exercise_id: catalogExercise.id, sets: 1, reps: 3, variant_order: 0 },
          { custom_name: 'Light', sets: 1, reps: 4, variant_order: 1 }] },
      ] }],
    } });
    expect(result.status()).toBe(201);
    program = await result.json();
  });

  test('download, cold offline detail, revision-safe writes, relaunch, finish, history, logout', async () => {
    test.setTimeout(120_000);
    const profile = await mkdtemp(join(tmpdir(), 'dopafit-mvp-'));
    let context = await chromium.launchPersistentContext(profile, { timezoneId: 'Pacific/Kiritimati', viewport: { width: 390, height: 844 } });
    try {
      let page = context.pages()[0]!;
      context.setDefaultTimeout(12_000);
      await page.goto(origin + '/workout/programs');
      await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)).toBe('activated');
      const preferences = page.waitForResponse((response) => response.url() === `${api}/users/me/settings` && response.ok());
      await login(page);
      expect((await (await preferences).json()).theme).toBe('system');
      await download(page);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(246, 246, 247)');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(33, 26, 21)');

      async function restart(url: string, timezoneId: string) {
        await context.close();
        context = await chromium.launchPersistentContext(profile, { offline: true, timezoneId, viewport: { width: 390, height: 844 } });
        context.setDefaultTimeout(12_000);
        page = context.pages()[0]!;
        expect((await page.goto(url))?.fromServiceWorker()).toBe(true);
        await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
        await button(page, 'Открыть сохранённые данные').click();
      }
      await restart(details(), 'Pacific/Kiritimati');
      await button(page, 'Действия с программой').click();
      await expect(button(page, 'Обновить скачивание')).toBeDisabled();
      await button(page, 'Закрыть').click();
      await expect(button(page, 'Начать тренировку')).toBeDisabled();
      await selectDay(page);
      await expect(button(page, 'Alternative')).toBeVisible();
      const start = button(page, 'Начать тренировку');
      const unlockStart = await holdLock(page);
      try { await start.dblclick(); await expect(button(page, 'Сохраняем тренировку…')).toBeDisabled(); }
      finally { await unlockStart(); }
      await expect(page).toHaveURL(`${origin}/workout/active`);
      const date = await page.getByTestId('mvp-draft-date').innerText();
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      await ordinary(page).getByRole('button', { name: 'Alternative', exact: true }).click();
      await expect(ordinary(page).getByRole('heading', { name: 'Alternative', exact: true })).toBeVisible();

      // Abort after queuing an actual IndexedDB write. No optimistic set, no cleared input.
      await page.evaluate(() => {
        const original = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
          const request = original.call(this, value, key);
          if (this.name === 'pilotDrafts') {
            IDBObjectStore.prototype.put = original;
            throw new DOMException('Test: fail workout write', 'QuotaExceededError');
          }
          return request;
        };
      });
      const record = await fill(ordinary(page), '7', '12,5');
      await record.click();
      await expect(page.getByTestId('mvp-write-error')).toContainText('Не удалось записать');
      await expect(page.getByTestId('mvp-performed-set')).toHaveCount(0);
      await expect(ordinary(page).getByLabel('Вес, кг')).toHaveValue('12,5');
      const unlockWrite = await holdLock(page);
      try {
        await record.dblclick();
        await expect(record).toBeDisabled();
        await expect(page.getByTestId('mvp-performed-set')).toHaveCount(0);
      } finally { await unlockWrite(); }
      await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
      await expect(ordinary(page).getByLabel('Повторы')).toHaveValue('');
      await button(page, 'Следующее').click();
      await (await fill(drop(page), '3', '20')).click();
      await expect(page.getByTestId('mvp-drop-part')).toHaveText('Раунд 1 · часть 2 из 2');
      await (await fill(drop(page), '4', '10')).click();
      await expect(drop(page).getByText('Упражнение выполнено')).toBeVisible();
      await (await fill(drop(page), '3', '19')).click(); // second round left unfinished
      await expect(page.getByTestId('mvp-performed-set')).toHaveCount(3);
      const original = await activeSnapshot(page);
      const alternative = original.slots[0]!.sets[0]!;
      const [removed, light, partial] = original.slots[1]!.sets;
      const row = (id: string) => page.getByTestId(`mvp-set-${id}`);
      await button(page, 'Предыдущее').click();
      await row(alternative.id).getByRole('button', { name: 'Изменить подход' }).click();
      await page.getByTestId('mvp-edit-reps').fill('8');
      await page.getByTestId('mvp-edit-weight').fill('13,5');
      await button(page, 'Сохранить подход').click();
      await expect(row(alternative.id)).toContainText('8 повт. × 13.5 кг');
      await button(page, 'Следующее').click();
      await row(partial!.id).getByRole('button', { name: 'Изменить подход' }).click();
      await page.getByTestId('mvp-edit-weight').fill('19,5');
      await button(page, 'Сохранить подход').click();
      await expect(row(partial!.id)).toContainText('3 повт. × 19.5 кг');
      await row(removed!.id).getByRole('button', { name: 'Удалить подход' }).click();
      await button(page, 'Отмена').click();
      await expect(row(removed!.id)).toBeVisible();
      await row(removed!.id).getByRole('button', { name: 'Удалить подход' }).click();
      await button(page, 'Подтвердить удаление подхода').click();
      await expect(row(removed!.id)).toHaveCount(0);
      await expect(row(light!.id)).toContainText('Раунд 1 · часть 2');
      await expect(row(partial!.id)).toContainText('Раунд 2 · часть 1');
      await expect(page.getByTestId('mvp-drop-part')).toHaveText('Раунд 2 · часть 2 из 2');
      await expect(page.getByTestId('mvp-active-totals')).toContainText('3 подх. · 15 повт. · 206.5');

      await button(page, 'Начать отдых').click();
      await expect(page.getByTestId('mvp-rest-state')).toHaveText('Идёт отсчёт');
      const running = (await activeSnapshot(page)).restTimer;
      expect(running?.kind).toBe('running');
      await button(page, 'Предыдущее').click();
      await link(page, 'История: Alternative').click();
      await expect(page.getByText('Серверная история упражнений доступна только с сетью.')).toBeVisible();
      const exerciseUrl = page.url();
      await link(page, 'К тренировке').click();
      await expect(page.getByTestId('mvp-rest-state')).toHaveText('Идёт отсчёт');
      expect((await activeSnapshot(page)).restTimer).toEqual(running);

      await restart(exerciseUrl, 'Pacific/Pago_Pago');
      await expect(page.getByText('Серверная история упражнений доступна только с сетью.')).toBeVisible();
      await link(page, 'К тренировке').click();
      await expect(page.getByTestId('mvp-draft-date')).toHaveText(date);
      await expect(page.getByTestId('mvp-active-totals')).toContainText('3 подх.');
      expect((await activeSnapshot(page)).restTimer).toEqual(running);
      await button(page, 'Пауза таймера').click();
      await expect(page.getByTestId('mvp-rest-state')).toHaveText('Пауза');
      const paused = await page.getByTestId('mvp-rest-time').innerText();
      await link(page, 'Тренировка').click();
      await link(page, 'Продолжить').click();
      await expect(page.getByTestId('mvp-rest-time')).toHaveText(paused);
      await button(page, 'Продолжить отдых').click();
      await expect(page.getByTestId('mvp-rest-state')).toHaveText('Идёт отсчёт');
      const resumed = (await activeSnapshot(page)).restTimer;
      expect(resumed?.kind).toBe('running');
      if (resumed?.kind !== 'running') throw new Error('Missing deadline');
      // Simulate skipped JS ticks while hidden. setSystemTime doesn't run timers.
      const realTime = Date.now();
      await page.clock.install({ time: realTime });
      await page.clock.pauseAt(realTime + 1_000);
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.clock.setSystemTime(resumed.deadline + 100);
      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'visibilityState');
        Reflect.deleteProperty(document, 'hidden');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect(page.getByTestId('mvp-rest-time')).toHaveText('0:00');
      await expect(page.getByTestId('mvp-rest-state')).toHaveText('Отдых завершён');
      await page.clock.setSystemTime(Date.now());
      await page.clock.resume();
      await button(page, 'Сбросить таймер').click();
      await expect(page.getByTestId('mvp-rest-state')).toHaveText('Готов к старту');
      await expect(page.getByTestId('mvp-rest-time')).toHaveText('1:00');
      await button(page, 'Начать отдых').click();
      await expect(page.getByTestId('mvp-rest-state')).toHaveText('Идёт отсчёт');
      await button(page, 'Удалить черновик').click();
      await expect(button(page, 'Подтвердить удаление')).toBeVisible();
      await button(page, 'Продолжить запись').click();
      await button(page, 'Завершить тренировку').click();
      await expect(page).toHaveURL(`${origin}/workout/active`);
      await expect(page.getByText(/Не весь план выполнен/)).toBeVisible();
      await button(page, 'Завершить с записанными подходами').click();
      await expect(page).toHaveURL(new RegExp('/workout/workout-summary\\?sessionId='));
      await expect(page.getByTestId('mvp-delivery')).toHaveText('Ожидает отправки');
      await expect(page.getByTestId('mvp-local-totals')).toHaveText('3 подх. · 15 повт. · 206.5 кг × повт.');
      await expect(page.getByTestId('mvp-server-results')).toHaveCount(0);
      const summaryUrl = page.url();
      await restart(summaryUrl, 'America/Los_Angeles');
      await expect(page.getByTestId('mvp-delivery')).toHaveText('Ожидает отправки');
      await expect(page.getByTestId('mvp-local-totals')).toHaveText('3 подх. · 15 повт. · 206.5 кг × повт.');
      await link(page, 'Настройки').click();
      const posts: string[] = [];
      page.on('request', (r) => { if (r.url() === sync && r.method() === 'POST') posts.push(r.postDataJSON().id); });
      await context.setOffline(false);
      await expect(page.getByText('Данные доступны после подтверждения сессии.')).toBeVisible();
      expect(posts).toEqual([]); // LocalAccess alone must not dispatch.
      const reply = page.waitForResponse((r) => r.url() === sync && r.request().method() === 'POST');
      await button(page, 'Войти снова').click();
      await login(page);
      const response = await reply;
      await expect(page).toHaveURL(`${origin}/workout/account`);
      await link(page, 'Аналитика').click();
      await link(page, 'История тренировок').click();
      await expect(page.getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
      expect(response.status()).toBe(201);
      const payload: WorkoutFinish = response.request().postDataJSON();
      expect(payload.sets.map((s) => s.id)).toEqual([alternative.id, light!.id, partial!.id]);
      expect(payload.sets[0]).toEqual({ id: alternative.id, variant_id: alternative.variantId, slot_id: alternative.slotId,
        performed_at: alternative.performedAt, weight: 13.5, reps: 8 });
      expect(payload.sets[2]?.performed_at).toBe(partial!.performedAt);
      expect(payload.exercises[1]?.is_completed).toBe(false);
      expect(payload.local_date).toBe(date);
      expect(payload).not.toHaveProperty('restTimer');
      await expect(page.getByTestId('mvp-server-results')).toHaveText('Данные при подтверждении');
      await expect(page.getByText(/Alternative · мин\. 13\.5 кг/)).toBeVisible();
      await button(page, 'Обновить сводку сервера').click();
      await expect(page.getByTestId('mvp-server-results')).toHaveText('Текущая сводка сервера');
      await link(page, 'Тренировка').click();
      await download(page);
      await selectDay(page);
      await button(page, 'Alternative').click();
      await link(page, 'История: Alternative').click();
      await expect(page.getByTestId('mvp-exercise-history-set')).toHaveText('8 повт. × 13.5 кг');
      const variantUrl = page.url();
      await link(page, 'К программе').click();
      await selectDay(page);
      await button(page, `1. ${catalogExercise.name}`).click();
      await link(page, `История: ${catalogExercise.name}`).click();
      await expect(page.getByTestId('mvp-exercise-history-set')).toHaveText('3 повт. × 19.5 кг');
      await link(page, 'Настройки').click();
      await button(page, 'Выйти').click();
      await page.getByTestId('settings-confirm-logout').click();
      await expect(page).toHaveURL(`${origin}/workout/programs`);
      await expect(page.getByTestId('mvp-delivery')).toHaveCount(0);
      await login(page, other);
      await link(page, 'Аналитика').click();
      await link(page, 'История тренировок').click();
      await expect(page.getByText('Нет завершённых тренировок', { exact: true })).toBeVisible();
      await page.goto(variantUrl);
      await login(page, other);
      await expect(page.getByText('Не удалось загрузить историю упражнения.')).toBeVisible();
      await expect(page.getByTestId('mvp-exercise-history-set')).toHaveCount(0);
      expect(posts).toEqual([payload.id]);
    } finally { await context.close(); await rm(profile, { recursive: true, force: true }); }
  });

  test('expired admission blocks start; CAS reload preserves input and discard commits', async ({ page, context }) => {
    test.setTimeout(60_000);
    await page.goto(`${origin}/workout/programs`);
    await login(page);
    await download(page);
    await selectDay(page);
    // Move the offline admission clock without accidentally expiring an online JWT.
    await context.setOffline(true);
    await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
    await page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 16 * 60_000;
      Object.assign(window, { resetMvpClock: () => { Date.now = now; } });
    });
    await expect(page.getByTestId('mvp-admission')).toContainText('Допуск истёк');
    await expect(button(page, 'Начать тренировку')).toBeDisabled();
    await page.evaluate(() => (window as typeof window & { resetMvpClock?: () => void }).resetMvpClock?.());
    await context.setOffline(false);
    // The locally simulated clock can leave the previously observed session invalid;
    // only a fresh server verification may re-enable downloads.
    await expect(page.getByTestId('mvp-network')).toHaveText('В сети');
    await button(page, 'Действия с программой').click();
    await button(page, 'Обновить скачивание').click();
    await expect(page.getByTestId('mvp-admission')).toHaveText('Локальный допуск действует');
    await button(page, 'Начать тренировку').click();
    await expect(page).toHaveURL(`${origin}/workout/active`);
    const second = await context.newPage();
    await second.goto(`${origin}/workout/active`);
    await button(second, 'Открыть сохранённые данные').click();
    const stale = await fill(ordinary(second), '2', '9');
    await (await fill(ordinary(page), '5', '10')).click();
    await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
    await stale.click();
    await expect(second.getByTestId('mvp-write-error')).toContainText('изменилась в другой вкладке');
    await expect(second.getByTestId('mvp-performed-set')).toContainText('5 повт. × 10 кг');
    await expect(ordinary(second).getByLabel('Повторы')).toHaveValue('2');
    await button(second, 'Изменить подход').click();
    await second.getByTestId('mvp-edit-reps').fill('88');
    await button(page, 'Изменить подход').click();
    await page.getByTestId('mvp-edit-reps').fill('6');
    await button(page, 'Сохранить подход').click();
    await expect(page.getByTestId('mvp-performed-set')).toContainText('6 повт.');
    const written = await activeSnapshot(page);
    await button(second, 'Сохранить подход').click();
    await expect(second.getByTestId('mvp-write-error')).toContainText('изменилась в другой вкладке');
    await expect(second.getByTestId('mvp-performed-set')).toContainText('6 повт.');
    await expect(second.getByTestId('mvp-edit-reps')).toHaveValue('88');
    expect((await activeSnapshot(second)).revision).toEqual(written.revision);
    await button(second, 'Отмена').click();
    await button(second, 'Удалить подход').click();
    await button(page, 'Изменить подход').click();
    await page.getByTestId('mvp-edit-reps').fill('7');
    await button(page, 'Сохранить подход').click();
    await expect(page.getByTestId('mvp-performed-set')).toContainText('7 повт.');
    await button(second, 'Подтвердить удаление подхода').click();
    await expect(second.getByTestId('mvp-write-error')).toContainText('изменилась в другой вкладке');
    await expect(second.getByTestId('mvp-performed-set')).toContainText('7 повт.');
    await button(second, 'Удалить подход').click();
    await button(second, 'Подтвердить удаление подхода').click();
    await expect(second.getByTestId('mvp-performed-set')).toHaveCount(0);
    await expect(button(second, 'Alternative')).toBeEnabled();
    await expect(button(second, 'Завершить тренировку')).toBeDisabled();
    await button(second, 'Удалить черновик').click();
    await button(second, 'Подтвердить удаление').click();
    await expect(second).toHaveURL(`${origin}/workout/programs`);
    await page.reload();
    await button(page, 'Открыть сохранённые данные').click();
    await expect(page.getByRole('heading', { name: 'Нет активной тренировки' })).toBeVisible();
  });

  test('live reconnect drains off History and keeps a queued workout private across logout', async ({ page, context }) => {
    await page.goto(origin + '/workout/programs');
    await login(page);
    await download(page);
    const recordOffline = async (reps: string) => {
      await context.setOffline(true);
      await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
      await selectDay(page);
      await button(page, 'Начать тренировку').click();
      await (await fill(ordinary(page), reps, '10')).click();
      await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
      const draft = await activeSnapshot(page);
      await button(page, 'Завершить тренировку').click();
      await button(page, 'Завершить с записанными подходами').click();
      await expect(page.getByTestId('mvp-history-' + draft.id).getByTestId('mvp-delivery')).toHaveText('Ожидает отправки');
      await link(page, 'Тренировка').click();
      return draft.id;
    };
    const posts: string[] = [];
    page.on('request', (r) => { if (r.url() === sync && r.method() === 'POST') posts.push(r.postDataJSON().id); });
    const first = await recordOffline('4');
    const receiptFor = (id: string) => page.waitForResponse((r) => r.url() === sync && r.request().method() === 'POST'
      && r.request().postDataJSON().id === id);
    const visibility = (state?: 'hidden') => page.evaluate((state) => {
      if (state) Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      else Reflect.deleteProperty(document, 'visibilityState');
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
    await visibility('hidden');
    await context.setOffline(false);
    await expect(page.getByTestId('mvp-network')).toHaveText('В сети');
    // Both the authorization event and at least one timer wake happen in the background.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 2_100)));
    expect(await persistedDelivery(page, first)).toMatchObject({ state: 'pending', attempts: 0 });
    expect(posts).toEqual([]);
    const reconnect = receiptFor(first);
    await visibility();
    expect((await reconnect).status()).toBe(201); // in-memory session revalidates, without sign-in
    await expect(page).toHaveURL(origin + '/workout/programs');
    await download(page);
    const second = await recordOffline('5');
    await button(page, 'Выйти').click();
    await context.setOffline(false);
    await login(page, other);
    await link(page, 'Аналитика').click();
    await link(page, 'История тренировок').click();
    await expect(page.getByText('Нет завершённых тренировок', { exact: true })).toBeVisible();
    await expect(page.getByTestId('mvp-history-' + second)).toHaveCount(0);
    expect(posts).toEqual([first]);
    await button(page, 'Выйти').click();
    const restored = receiptFor(second);
    await login(page);
    expect((await restored).status()).toBe(201);
    await expect(page).toHaveURL(origin + '/workout/programs');
    await link(page, 'Аналитика').click();
    await link(page, 'История тренировок').click();
    for (const id of [first, second]) await expect(page.getByTestId('mvp-history-' + id).getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
    expect(posts).toEqual([first, second]);
  });

  test('cross-tab account switch retires a live POST; online remount recovers its expired lease', async ({ page, context }) => {
    test.setTimeout(60_000);
    await page.goto(origin + '/workout/programs');
    await login(page);
    await download(page);
    await selectDay(page);
    await button(page, 'Начать тренировку').click();
    await (await fill(ordinary(page), '3', '19')).click();
    await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
    const { id } = await activeSnapshot(page);
    const sent: (string | null)[] = [];
    let onCommit!: (status: number) => void;
    const committed = new Promise<number>((resolve) => { onCommit = resolve; });
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let onDelivered!: () => void;
    const delivered = new Promise<void>((resolve) => { onDelivered = resolve; });
    await context.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent.push(route.request().postData());
      if (sent.length !== 1) return route.continue();
      const response = await route.fetch({ maxRedirects: 0 });
      onCommit(response.status());
      await hold;
      // Revocation can already have aborted the client-side wait. The server
      // commit above still happened and must not become a late local ACK.
      try { await route.fulfill({ response }); } catch { /* retired request */ }
      finally { onDelivered(); }
    });
    try {
      await button(page, 'Завершить тренировку').click();
      await button(page, 'Завершить с записанными подходами').click();
      expect(await committed).toBe(201);
      await link(page, 'Тренировка').click();
      const otherTab = await context.newPage();
      await otherTab.goto(origin + '/workout/programs');
      await button(otherTab, 'Открыть сохранённые данные').click();
      await button(otherTab, 'Выйти').click();
      await login(otherTab, other);
      await expect(page.getByRole('heading', { name: 'Вход по паролю' })).toBeVisible();
      release();
      await delivered;
      await link(otherTab, 'Аналитика').click();
      await link(otherTab, 'История тренировок').click();
      await expect(otherTab.getByText('Нет завершённых тренировок')).toBeVisible();
      const lease = await persistedDelivery(otherTab, id);
      expect(lease).toMatchObject({ state: 'in_flight', attempts: 1 });
      expect(sent).toHaveLength(1);
      if (lease?.state !== 'in_flight') throw new Error('Missing retired lease');
      await button(otherTab, 'Выйти').click();
      // Simulate passage of the old lease window without fabricating any DB
      // records. Start the new document online, on a route other than History.
      await otherTab.clock.setSystemTime(lease.leaseUntil + 1);
      await otherTab.goto(origin + '/workout/programs');
      const reply = otherTab.waitForResponse((r) => r.url() === sync && r.request().method() === 'POST');
      await login(otherTab);
      expect((await reply).status()).toBe(200);
      await expect(otherTab).toHaveURL(origin + '/workout/programs');
      await expect.poll(async () => (await persistedDelivery(otherTab, id))?.state).toBe('workout_exists');
      await otherTab.reload();
      await login(otherTab);
      await link(otherTab, 'Аналитика').click();
      await link(otherTab, 'История тренировок').click();
      await expect(otherTab.getByTestId('mvp-history-' + id).getByTestId('mvp-delivery')).toContainText('эта отправка не подтверждена');
      expect(sent).toEqual([sent[0], sent[0]]);
      expect(JSON.parse(sent[0]!).id).toBe(id);
    } finally { release(); }
  });

  for (const receipt of ['lost', 'malformed'] as const) test(`real 201 ${receipt}; byte-identical 200 replay never exposes confirmed stats`, async ({ page }) => {
    await page.goto(`${origin}/workout/programs`);
    await login(page);
    await download(page);
    await selectDay(page);
    await button(page, 'Начать тренировку').click();
    await (await fill(ordinary(page), '2', '14')).click();
    await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
    const responses: { status: number; body: string | null }[] = [];
    let release!: () => void;
    const allowReplay = new Promise<void>((resolve) => { release = resolve; });
    await page.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const first = responses.length === 0;
      if (!first) await allowReplay;
      const response = await route.fetch({ maxRedirects: 0 });
      responses.push({ status: response.status(), body: route.request().postData() });
      if (first && receipt === 'lost') await route.abort();
      else if (first) {
        // Same valid ID and timestamps, but not a valid creation receipt.
        await route.fulfill({ response, json: { ...await response.json(), avg_rest_seconds: -1 } });
      } else await route.fulfill({ response });
    });
    await button(page, 'Завершить тренировку').click();
    await button(page, 'Завершить с записанными подходами').click();
    try {
      // The foreground sender may reclaim the operation before History's next
      // poll. The second HTTP call is held below, so neither state can be ACK.
      await expect.poll(() => responses.map((r) => r.status)).toEqual([201]);
      await expect(page.getByTestId('mvp-delivery')).toHaveText(/^(Ожидает повторной отправки|Отправляется)$/);
      await expect(page.getByTestId('mvp-local-totals')).toHaveText('1 подх. · 2 повт. · 28 кг × повт.');
      await expect(page.getByTestId('mvp-server-results')).toHaveCount(0);
      expect(responses.map((r) => r.status)).toEqual([201]);
    } finally { release(); }
    await expect(page.getByTestId('mvp-delivery')).toContainText('эта отправка не подтверждена');
    await expect(page.getByTestId('mvp-server-results')).toHaveCount(0);
    await expect(button(page, 'Обновить сводку сервера')).toHaveCount(0);
    expect(responses.map((r) => r.status)).toEqual([201, 200]);
    expect(responses[0]?.body).toBe(responses[1]?.body);
  });
});
