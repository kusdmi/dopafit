import { execFileSync } from 'node:child_process';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { Program, ProgramCreate, ProgramUpdate } from '../../src/data/api/types';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const suffix = process.env.EDITOR_FIXTURE ?? Date.now().toString(36);
const contact = (name: string) => `editor-${name}-${suffix}@dopafit.dev`;
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const button = (loc: Page | Locator, name: string) => loc.getByRole('button', { name, exact: true });
const link = (loc: Page | Locator, name: string) => loc.getByRole('link', { name, exact: true });
const editUrl = (id: string) => `${origin}/workout/editor?programId=${id}`;
const saved = (page: Page) => page.getByTestId('editor-saved');
const save = (page: Page) => button(page, 'Сохранить программу');
const day = (page: Page, i = 0) => page.getByTestId('editor-day').nth(i);
const slot = (day: Locator, i = 0) => day.getByTestId('editor-slot').nth(i);
const input = (page: Page) => page.getByTestId('editor-name');
const programName = 'Expo · личная программа';

async function login(page: Page, name: string) {
  await page.getByLabel('Email', { exact: true }).fill(contact(name));
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button(page, 'Войти').click();
  await expect(page.getByTestId('mvp-password')).toHaveCount(0);
}
async function pick(page: Page, action: Locator, name: string) {
  await action.click();
  const picker = page.getByRole('dialog');
  await expect(picker.getByRole('heading', { name: 'Все упражнения' })).toBeVisible();
  await picker.getByTestId('editor-exercise-search').fill(name);
  await button(picker, name).click();
  await expect(picker).toHaveCount(0);
}
async function apiHeaders(request: APIRequestContext, name: string) {
  const result = await request.post(`${api}/auth/login`, { data: { contact: contact(name), password } });
  expect(result.status()).toBe(200);
  const { tokens } = await result.json();
  return { Authorization: `Bearer ${tokens.access_token}` };
}
async function fixture(request: APIRequestContext, headers: Awaited<ReturnType<typeof apiHeaders>>) {
  const body: ProgramCreate = { name: 'Existing editor fixture', kind: 'custom', days: [{ name: 'Existing day', position: 0,
    slots: [{ position: 0, exercises: [{ custom_name: 'Legacy exercise', sets: 3, reps: 10, variant_order: 0 }] }] }] };
  const response = await request.post(`${api}/programs`, { headers, data: body });
  expect(response.status()).toBe(201);
  return await response.json() as Program;
}

test.describe('Personal Program Editor on disposable API', () => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev PWA preview');
  test.beforeAll(() => {
    if (!password || !/^[a-z0-9-]{1,20}$/.test(suffix)) throw new Error('Set a valid EDITOR_FIXTURE and the demo password');
    expect(execFileSync('docker', ['port', 'dopafit-mobile-finish-api', '8000/tcp'], { encoding: 'utf8' }).trim()).toBe('127.0.0.1:8114');
    execFileSync('docker', ['exec', 'dopafit-mobile-finish-db', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'dopafit',
      '-d', 'dopafit_mobile_e2e', '-c', `INSERT INTO users (email,password_hash,role,referral_code,login_method,email_verified,onboarding_completed)
        SELECT v.email,password_hash,'trainer',substring(md5(v.email),1,16),'password',true,true FROM users
        CROSS JOIN (VALUES ${['create', 'lost-post', 'failure', 'race', 'revoked', 'forbidden', 'owner', 'other'].map((n) => `('${contact(n)}')`).join(', ')}) AS v(email)
        WHERE users.email='client@dopafit.dev' ON CONFLICT DO NOTHING`]);
  });

  test('create, validate, order days/slots, choose alternatives and drop sets, redownload and keep active draft', async ({ page, context }) => {
    test.setTimeout(70_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/workout/programs`);
    await login(page, 'create');
    await link(page, 'Создать программу').click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(33, 26, 21)');
    let writes = 0;
    page.on('request', (req) => { if (/^(POST|PUT)$/.test(req.method()) && req.url().startsWith(`${api}/programs`)) writes++; });
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('Введите название');
    await input(page).fill(programName);
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('Добавьте от 1 до 10 дней');
    for (let i = 0; i < 3; i++) await button(page, 'Добавить день').click();
    await button(day(page, 2), 'Удалить день').click();
    await day(page, 0).getByTestId('editor-day-name').fill('Plan A');
    await day(page, 1).getByTestId('editor-day-name').fill('Plan B');
    await button(day(page, 1), '↑ день').click();
    await expect(day(page).getByTestId('editor-day-name')).toHaveValue('Plan B');
    const training = day(page, 1);
    await button(training, 'Добавить упражнение').click();
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('выберите упражнения');
    await pick(page, button(slot(training), 'Выбрать упражнение'), 'Выпады');
    await pick(page, button(slot(training), 'Добавить альтернативу'), 'Жим гантелей сидя');
    await button(training, 'Добавить дроп-сет').click();
    const drop = slot(training, 1);
    await pick(page, button(drop, 'Выбрать упражнение').first(), 'Жим штанги лёжа');
    await pick(page, button(drop, 'Выбрать упражнение'), 'Выпады');
    await drop.getByLabel('Раунды').fill('2');
    await drop.getByLabel('Повторы').nth(1).fill('0');
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('повторы: целое 1–999');
    await drop.getByLabel('Повторы').nth(1).fill('15');
    await button(drop, '↑ слот').click();
    await button(training, 'Добавить упражнение').click();
    await button(slot(training, 2), 'Удалить слот').click();
    await context.setOffline(true);
    await expect(page.getByTestId('editor-connection')).toContainText('Нет сети');
    await expect(save(page)).toBeDisabled();
    expect(writes).toBe(0);
    await context.setOffline(false);
    await expect(save(page)).toBeEnabled();
    const createdResponse = page.waitForResponse((r) => r.url() === `${api}/programs` && r.request().method() === 'POST');
    await save(page).click();
    const created = await createdResponse;
    expect(created.status()).toBe(201);
    const tree = await created.json() as Program;
    expect(tree.days.map((d) => d.name)).toEqual(['Plan B', 'Plan A']);
    expect(tree.days[1]!.slots.map((s) => s.kind)).toEqual(['drop_set', 'exercise']);
    expect(tree.days[1]!.slots[0]!.exercises.map((v) => [v.sets, v.reps, v.variant_order])).toEqual([[2, 10, 0], [2, 15, 1]]);
    expect(tree.days[1]!.slots[1]!.exercises[1]!.name).toBe('Жим гантелей сидя');
    await expect(saved(page)).toBeVisible();
    await button(page, 'Скачать актуальную версию').click();
    await link(page, 'Открыть скачанную программу').click();
    await expect(page.getByTestId('mvp-admission')).toHaveText('Локальный допуск действует');

    // Reload the editor from the server, save without downloading, and assert the existing snapshot can't start a workout.
    await link(page, 'Редактировать').click();
    await day(page, 1).getByTestId('editor-day-name').fill('New admitted day');
    await save(page).click();
    await expect(saved(page)).toBeVisible();
    await link(page, 'К моим программам').click();
    await page.getByTestId(`mvp-open-${tree.id}`).click();
    await button(page, 'Plan A · 2 упр.').click();
    await expect(page.getByTestId('mvp-admission')).toContainText('Программа могла измениться');
    await expect(button(page, 'Начать тренировку')).toBeDisabled();
    await button(page, 'Действия с программой').click();
    await button(page, 'Обновить скачивание').click();
    await expect(page.getByTestId('mvp-admission')).toHaveText('Локальный допуск действует');
    const updatedDay = button(page, 'New admitted day · 2 упр.');
    if (await updatedDay.getAttribute('aria-pressed') !== 'true') await updatedDay.click();
    await button(page, 'Начать тренировку').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New admitted day');
    await expect(page.getByTestId('mvp-drop-part')).toHaveText('Раунд 1 · часть 1 из 2');

    await link(page, 'Тренировка').click();
    await page.getByTestId(`mvp-open-${tree.id}`).click();
    await link(page, 'Редактировать').click();
    await day(page, 1).getByTestId('editor-day-name').fill('Future day');
    await save(page).click();
    await expect(saved(page)).toBeVisible();
    await button(page, 'Скачать актуальную версию').click();
    await link(page, 'Открыть скачанную программу').click();
    await expect(button(page, 'Future day · 2 упр.')).toBeVisible();
    await link(page, 'Продолжить активную тренировку').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New admitted day');
    await link(page, 'Тренировка').click();
    await page.getByTestId(`mvp-open-${tree.id}`).click();
    await link(page, 'Редактировать').click();
    await button(slot(day(page, 1), 1), 'Удалить слот').click();
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('удаляют день или упражнение активной тренировки');
    expect(writes).toBe(3);
  });

  test('lost POST keeps the same UUID for read-only recovery and an explicit retry', async ({ page, request }) => {
    const headers = await apiHeaders(request, 'lost-post');
    await page.goto(`${origin}/workout/programs`);
    await login(page, 'lost-post');
    await link(page, 'Создать программу').click();
    await input(page).fill('Create recovery');
    await button(page, 'Добавить день').click();
    await button(day(page), 'Добавить упражнение').click();
    await pick(page, button(slot(day(page)), 'Выбрать упражнение'), 'Выпады');

    const attempts: ProgramCreate[] = [];
    const programReads: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'GET' && req.url().startsWith(`${api}/programs/`)) programReads.push(req.url());
    });
    await page.route(`${api}/programs`, async (route) => {
      expect(route.request().method()).toBe('POST');
      attempts.push(route.request().postDataJSON() as ProgramCreate);
      if (attempts.length === 2) {
        // Commit on the real API; deliberately lose the response before the app sees it.
        const response = await route.fetch();
        expect(response.status()).toBe(201);
      }
      await route.abort();
    });
    const check = button(page, 'Проверить на сервере');
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('Результат записи неизвестен');
    await expect(save(page)).toBeDisabled();
    const submitted = attempts[0]!;
    expect(submitted.id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    const detail = `${api}/programs/${submitted.id}`;
    const missing = page.waitForResponse((r) => r.url() === detail && r.status() === 404);
    await check.click();
    await missing;
    await expect(save(page)).toBeEnabled();
    await expect(saved(page)).toHaveCount(0);
    expect(attempts).toHaveLength(1);

    await save(page).click();
    await expect(check).toBeEnabled();
    await expect(saved(page)).toHaveCount(0);
    expect(attempts).toEqual([submitted, submitted]);
    const confirmed = page.waitForResponse((r) => r.url() === detail && r.status() === 200);
    await check.click();
    await confirmed;
    await expect(saved(page)).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(programReads).toEqual([detail, detail]);
    const response = await request.get(`${api}/programs?standard=false`, { headers });
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual([expect.objectContaining({ id: submitted.id, name: 'Create recovery' })]);
  });

  test('failed write is not retried; confirmed PUT with failed readback requires read-only recovery', async ({ page, request }) => {
    const headers = await apiHeaders(request, 'failure');
    const tree = await fixture(request, headers);
    const url = `${api}/programs/${tree.id}`;
    await page.goto(editUrl(tree.id));
    await login(page, 'failure');
    await expect(input(page)).toHaveValue(tree.name);
    let writes = 0;
    let interruptReadback = false;
    await page.route(url, async (route) => {
      if (route.request().method() === 'PUT') {
        writes++;
        if (writes === 1) return route.fulfill({ status: 503, json: {} });
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        interruptReadback = true;
        return route.fulfill({ response });
      }
      if (interruptReadback && route.request().method() === 'GET') {
        interruptReadback = false;
        return route.fulfill({ status: 503, json: {} });
      }
      return route.continue();
    });
    await input(page).fill('Reconciled program');
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('Результат записи неизвестен');
    await expect(saved(page)).toHaveCount(0);
    await expect(save(page)).toBeDisabled();
    await button(page, 'Проверить на сервере').click();
    await expect(save(page)).toBeEnabled();
    expect(writes).toBe(1);
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('Сервер принял запись, но актуальную программу подтвердить не удалось');
    await expect(saved(page)).toHaveCount(0);
    const persisted = await request.get(url, { headers });
    expect((await persisted.json() as Program).name).toBe('Reconciled program');
    let listReads = 0;
    await page.route((url) => url.href === `${api}/programs?standard=false`, (route) => {
      if (++listReads === 2) return route.fulfill({ status: 503, json: {} });
      return route.continue();
    });
    await button(page, 'Проверить на сервере').click();
    await expect(saved(page)).toBeVisible();
    await expect(page.getByText('Программа сохранена, но список на устройстве не обновился.')).toBeVisible();
    await expect(button(page, 'Скачать актуальную версию')).toBeDisabled();
    await button(page, 'Обновить список').click();
    await expect(button(page, 'Скачать актуальную версию')).toBeEnabled();
    expect(writes).toBe(2);
  });

  test('legacy append is detected before PUT and CAS catches a revision race after preflight', async ({ page, request }) => {
    const headers = await apiHeaders(request, 'race');
    const tree = await fixture(request, headers);
    const url = `${api}/programs/${tree.id}`;
    await page.goto(editUrl(tree.id));
    await login(page, 'race');
    await expect(input(page)).toHaveValue(tree.name);
    const catalog = await request.get(`${api}/exercises?search=${encodeURIComponent('Выпады')}`, { headers });
    const { items } = await catalog.json();
    const append = await request.post(`${url}/exercises`, { headers, data: { day_id: tree.days[0]!.id, exercise_id: items[0].id } });
    expect(append.status()).toBe(200);
    expect((await append.json() as Program).updated_at).toBe(tree.updated_at);
    let puts = 0;
    page.on('request', (req) => { if (req.url() === url && req.method() === 'PUT') puts++; });
    await input(page).fill('Unsaved local version');
    await save(page).click();
    await expect(page.getByTestId('editor-server')).toContainText('Выпады');
    await expect(input(page)).toHaveValue('Unsaved local version');
    expect(puts).toBe(0);
    const resolve = button(page, 'Загрузить версию сервера вместо моих правок');
    await resolve.click();
    await expect(input(page)).toHaveValue(tree.name);
    await input(page).fill('Local competing PUT');
    await page.route(url, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      const submitted = route.request().postDataJSON() as ProgramUpdate;
      expect(submitted.expected_updated_at).toBe(tree.updated_at);
      const winner = await request.put(url, { headers, data: { ...submitted, name: 'Competing server PUT' } });
      expect(winner.status()).toBe(200);
      return route.continue();
    });
    const conflict = page.waitForResponse((r) => r.url() === url && r.status() === 409);
    await save(page).click();
    await conflict;
    await expect(page.getByTestId('editor-server')).toContainText('Competing server PUT');
    await expect(input(page)).toHaveValue('Local competing PUT');
    await expect(saved(page)).toHaveCount(0);
    expect(puts).toBe(1);
  });

  for (const status of [403, 404] as const) test(`${status} in editor retires the grant but preserves the saved tree and active draft`, async ({ page, context, request }) => {
    const owner = status === 403 ? 'forbidden' : 'revoked';
    const headers = await apiHeaders(request, owner);
    const program = await fixture(request, headers);
    const card = page.getByTestId('mvp-program-' + program.id);
    await page.goto(origin + '/workout/programs');
    await login(page, owner);
    await button(card, 'Скачать').click();
    await link(card, 'Открыть программу').click();
    await expect(page.getByTestId('mvp-admission')).toHaveText('Локальный допуск действует');
    const programUrl = page.url();
    await button(page, 'Existing day · 1 упр.').click();
    await button(page, 'Начать тренировку').click();
    await page.getByLabel('Повторы').fill('8');
    await page.getByLabel('Вес, кг').fill('11');
    await button(page, 'Записать подход').click();
    await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
    const refreshedCatalog = page.waitForResponse((r) => r.url() === `${api}/programs?standard=false` && r.status() === 200);
    await link(page, 'Тренировка').click();
    await refreshedCatalog;
    await link(card, 'Открыть программу').click();
    const endpoint = api + '/programs/' + program.id;
    await page.route(endpoint, async (route) => {
      if (status === 404) {
        // Enter the editor before deleting, so a simultaneous catalog refresh
        // cannot remove its link before the editor's real denied preflight.
        expect((await request.delete(endpoint, { headers })).status()).toBe(204);
        await route.continue();
      } else await route.fulfill({ status });
    }, { times: 1 });
    const denial = page.waitForResponse((r) => r.url() === endpoint && r.status() === status);
    await link(page, 'Редактировать').click();
    await denial;
    await expect(page.getByText(status === 404 ? 'Программа или выбранное упражнение больше недоступны на сервере.'
      : /Сервер не разрешил|Недостаточно прав/)).toBeVisible();
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await context.setOffline(true);
    expect((await page.goto(programUrl))?.fromServiceWorker()).toBe(true);
    await button(page, 'Открыть сохранённые данные').click();
    await expect(page.getByTestId('mvp-admission')).toContainText('Сервер не разрешил старт');
    await link(page, 'Продолжить активную тренировку').click();
    await expect(page.getByTestId('mvp-performed-set')).toContainText('8 повт. × 11 кг');
    await button(page, 'Удалить черновик').click();
    await button(page, 'Подтвердить удаление').click();
    await link(card, 'Открыть программу').click();
    await button(page, 'Existing day · 1 упр.').click();
    await expect(button(page, 'Начать тренировку')).toBeDisabled();
  });

  test('expired session and insufficient rights are visible; signing out retires in-flight preflight', async ({ page, request }) => {
    const headers = await apiHeaders(request, 'owner');
    const tree = await fixture(request, headers);
    const url = `${api}/programs/${tree.id}`;
    await page.goto(editUrl(tree.id));
    await login(page, 'owner');
    await expect(input(page)).toHaveValue(tree.name);
    let status = 403;
    await page.route(url, (route) => route.request().method() === 'PUT' ? route.fulfill({ status, json: {} }) : route.continue());
    await input(page).fill('Never stored');
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('Сервер не разрешил действие');
    status = 401;
    await save(page).click();
    await expect(page.getByTestId('editor-error')).toContainText('Сессия не подтверждена или истекла');
    await expect(save(page)).toBeDisabled();
    await page.unroute(url);
    await button(page, 'Войти снова').click();
    await login(page, 'owner');
    await expect(input(page)).toHaveValue(tree.name);
    await input(page).fill('Retired form');
    let release!: () => void;
    let started!: () => void;
    const delayed = new Promise<void>((done) => { release = done; });
    const inFlight = new Promise<void>((done) => { started = done; });
    let writes = 0;
    await page.route(url, async (route) => {
      if (route.request().method() === 'GET') { started(); await delayed; }
      if (route.request().method() === 'PUT') writes++;
      await route.continue().catch(() => undefined);
    });
    await save(page).click();
    await inFlight;
    await button(page, 'Выйти').click();
    release();
    await expect(page).toHaveURL(`${origin}/workout/programs`);
    await page.goto(editUrl(tree.id));
    await login(page, 'other');
    await expect(page.getByText(/Программа или выбранное упражнение больше недоступны/)).toBeVisible();
    await expect(input(page)).toHaveCount(0);
    const persisted = await request.get(url, { headers });
    expect((await persisted.json() as Program).name).toBe(tree.name);
    expect(writes).toBe(0);
  });
});
