import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import type { components } from '../../src/data/api/schema';
import type { Program, ProgramList, WorkoutFinish } from '../../src/data/api/types';
import type { WorkoutOperation } from '../../src/data/local-storage';
import { localDate } from '../../src/domain/measurements';

const origin = 'http://localhost:4193/workout';
const api = 'http://127.0.0.1:8114/api/v1';
const sync = api + '/workouts/sessions/sync';
const monthUrl = api + '/calendar/month?*';
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
// Keep trainer fixture tags within the seeder's 24-character limit.
const stamp = Date.now().toString(36).slice(-7);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const contact = (tag: string, role = 'athlete') => role + '-' + tag + '@dopafit.dev';
const card = (page: Page, id: string) => page.getByTestId('mvp-program-' + id);
const session = (page: Page, id: string) => page.getByTestId('mvp-history-' + id);
const assignments = (page: Page, id: string) => page.getByTestId('client-event-' + id);
const endpoint = (id: string) => api + '/programs/' + id;
const savedOperation = (page: Page, id: string) => page.evaluate((id) => new Promise<WorkoutOperation>((resolve, reject) => {
  const open = indexedDB.open('dopafit-workout-finish-test');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const query = db.transaction('outbox').objectStore('outbox').getAll();
    query.onerror = () => { db.close(); reject(query.error); };
    query.onsuccess = () => {
      db.close();
      const row = query.result.find((op) => op.operationId === id);
      if (row) resolve(row); else reject(new Error('Missing queued workout'));
    };
  };
}), id);
const localProgramState = (page: Page, id: string) => page.evaluate((id) => new Promise<{ tree: boolean; admission?: string }>((resolve, reject) => {
  const open = indexedDB.open('dopafit-read-models');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const store = db.transaction('entries').objectStore('entries');
    store.transaction.onabort = () => { db.close(); reject(store.transaction.error); };
    const selection = store.get('selection');
    selection.onsuccess = () => {
      const { apiEnvironment, userId } = selection.result.owner;
      const key = (kind: string) => JSON.stringify([kind, apiEnvironment, userId, 'personal:standard=false', id]);
      const tree = store.get(key('tree'));
      const admission = store.get(key('admission'));
      store.transaction.oncomplete = () => { db.close(); resolve({ tree: !!tree.result, admission: admission.result?.problem }); };
    };
  };
}), id);

async function body<T>(promise: Promise<APIResponse>, status = 200): Promise<T> {
  const response = await promise;
  expect(response.status()).toBe(status);
  return response.json();
}
async function seed(req: APIRequestContext, suffix: string) {
  const tag = 'parity-' + stamp + '-' + suffix;
  execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
  const auth = async (role: string) => {
    const { tokens } = await body<{ tokens: { access_token: string } }>(req.post(api + '/auth/login', { data: { contact: contact(tag, role), password } }));
    return { Authorization: 'Bearer ' + tokens.access_token };
  };
  return { tag, athlete: await auth('athlete'), coach: await auth('coach'), other: await auth('other') };
}
async function login(page: Page, tag: string, role?: string) {
  await page.getByLabel('Email', { exact: true }).fill(contact(tag, role));
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button(page, 'Войти').click();
  if (page.url().endsWith('/client-calendar')) await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
  else if (page.url().endsWith('/trainer')) await expect(page.getByRole('heading', { name: 'Клиенты', exact: true }).first()).toBeVisible();
  else await expect(page.getByRole('navigation', { name: 'Основные разделы' })).toBeVisible();
}
async function program(req: APIRequestContext, headers: Record<string, string>) {
  return body<Program>(req.post(api + '/programs', { headers, data: { name: 'Parity plan', days: [{ name: 'Parity day', position: 0,
    slots: [{ position: 0, exercises: [{ custom_name: 'Parity press', variant_order: 0, sets: 1, reps: 8 }] }] }] } }), 201);
}
function payload(plan: Program): WorkoutFinish {
  const day = plan.days[0]!, slot = day.slots[0]!, variant = slot.exercises[0]!;
  const now = new Date().toISOString();
  return { id: randomUUID(), program_id: plan.id, day_id: day.id, started_at: now, finished_at: now, local_date: localDate(),
    exercises: [{ slot_id: slot.id, chosen_variant_id: variant.id, is_completed: true }],
    sets: [{ id: randomUUID(), slot_id: slot.id, variant_id: variant.id, performed_at: now, weight: 54, reps: 8 }] };
}
async function start(page: Page, plan: Program) {
  await link(page, 'Тренировка').click();
  const row = card(page, plan.id);
  const download = row.getByRole('button', { name: 'Скачать', exact: true });
  await expect(row).toBeVisible();
  if (await download.count()) await download.click();
  await row.getByRole('link', { name: 'Открыть программу' }).click();
  await button(page, 'Parity day · 1 упр.').click();
  await button(page, 'Начать тренировку').click();
  await page.getByLabel('Повторы', { exact: true }).fill('8');
  await page.getByLabel('Вес, кг', { exact: true }).fill('31');
  await button(page, 'Записать подход').click();
  await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
}
async function finish(page: Page) {
  await button(page, 'Завершить тренировку').click();
  await link(page, 'Открыть журнал').click();
  await expect(page).toHaveURL(origin + '/history');
}

test.describe('Critical parity against the disposable API', () => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev preview');

  test('combines remote rows with the local outbox without turning a matching UUID into an ACK', async ({ page, context, request }) => {
    const { tag, athlete, other } = await seed(request, 'history');
    const plan = await program(request, athlete);
    const remote = payload(plan);
    await body(request.post(sync, { headers: athlete, data: remote }), 201);
    expect((await request.get(api + '/workouts/sessions/' + remote.id + '/summary', { headers: other })).status()).toBe(404);
    await page.goto(origin + '/history');
    await login(page, tag);
    await expect(page.getByText(/с календарными событиями и без них/)).toBeVisible();
    await expect(session(page, remote.id)).toContainText('Серверная запись');
    await session(page, remote.id).getByRole('button', { name: 'Загрузить сводку сервера' }).click();
    await expect(session(page, remote.id)).toContainText('54 кг');
    await session(page, remote.id).getByRole('button', { name: 'Показать подходы' }).click();
    await expect(session(page, remote.id)).toContainText('Parity press · 8 повт. × 54 кг');
    await link(page, 'Графики тренировок').click();
    await expect(page.getByText('Тренировок за период', { exact: true }).first()).toBeVisible();
    await link(page, 'История тренировок').click();
    await start(page, plan);
    await context.setOffline(true);
    await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
    await finish(page);
    await expect(page.getByTestId('mvp-delivery')).toHaveText('Ожидает отправки');
    await expect(session(page, remote.id)).toHaveCount(0);
    const confirmed = page.waitForResponse((r) => r.url() === sync && r.status() === 201);
    await context.setOffline(false);
    const receipt = await confirmed;
    const ackedId = receipt.request().postDataJSON().id as string;
    await expect(session(page, ackedId).getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
    await button(page, 'Обновить историю сервера').click();
    await expect(session(page, remote.id)).toHaveCount(1);
    await expect(session(page, ackedId)).toHaveCount(1);
    await page.route(api + '/workouts/sessions?*', (route) => route.abort(), { times: 1 });
    await button(page, 'Обновить историю сервера').click();
    await expect(page.getByText('Не удалось получить данные с сервера. Обновите экран.')).toBeVisible();
    await expect(session(page, remote.id)).toHaveCount(0);
    await expect(session(page, ackedId).getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
    await start(page, plan);
    let collision: string | undefined;
    await page.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch();
      expect([200, 201]).toContain(response.status());
      collision = route.request().postDataJSON().id;
      await route.abort();
    });
    await finish(page);
    await expect.poll(() => collision).toBeTruthy();
    await button(page, 'Обновить историю сервера').click();
    const sameId = session(page, collision!);
    await expect(sameId.getByTestId('mvp-server-id-match')).toBeVisible();
    await expect(sameId).toHaveCount(1);
    await expect(sameId.getByTestId('mvp-server-results')).toHaveCount(0);
    await expect(sameId.getByTestId('mvp-delivery')).not.toContainText('Подтверждено сервером');
    await button(page, 'Выйти').click();
    await login(page, tag, 'other');
    await link(page, 'Аналитика').click();
    await link(page, 'История тренировок').click();
    await expect(page.getByText('Нет завершённых тренировок')).toBeVisible();
    await expect(session(page, remote.id)).toHaveCount(0);
    await expect(sameId).toHaveCount(0);
  });

  test('creates, edits, archives and restores a managed client', async ({ page, request }) => {
    const { tag, coach, other } = await seed(request, 'managed');
    await page.goto(origin + '/trainer');
    await login(page, tag, 'coach');
    await link(page, 'Добавить клиента').click();
    await page.getByLabel('Имя клиента').fill('Managed parity');
    await page.getByLabel('Телефон клиента (+код)').fill('+15550000123');
    await button(page, 'Создать профиль').click();
    const saved = link(page, 'Открыть карточку');
    const href = await saved.getAttribute('href');
    const id = new URL(href!, origin).searchParams.get('clientId');
    await saved.click();
    const url = api + '/clients/' + id;
    expect((await request.get(url, { headers: other })).status()).toBe(403);
    await button(page, 'Редактировать карточку').click();
    await page.getByLabel('Имя клиента').fill('Edited parity');
    await page.getByLabel('Телефон клиента (+код)').fill('');
    await button(page, 'Сохранить карточку').click();
    await expect(page.getByTestId('trainer-client-overview')).toContainText('Edited parity');
    expect(await body(request.get(url, { headers: coach }))).toMatchObject({ phone: null, client_user_id: null });
    await button(page, 'Архивировать карточку').click();
    await button(page, 'Подтвердить архивацию').click();
    await expect(page.getByTestId('trainer-client-overview')).toContainText('В архиве');
    expect((await request.get(api + '/workouts/sessions?client_id=' + id, { headers: coach })).status()).toBe(404);
    await expect(link(page, 'Журнал тренировок клиента')).toHaveCount(0);
    await button(page, 'Восстановить из архива').click();
    await button(page, 'Подтвердить восстановление').click();
    await expect(link(page, 'Журнал тренировок клиента')).toBeVisible();
  });

  test('a trainer finishes against the selected card after offline reload, not against the trainer history', async ({ page, context, request }) => {
    const { tag, coach, athlete } = await seed(request, 'performed');
    const pending = await body<components['schemas']['LinkRequestOut']>(request.post(api + '/link-requests', { headers: coach, data: { query: contact(tag) } }), 201);
    await body(request.post(api + '/link-requests/' + pending.id + '/accept', { headers: athlete }));
    const list = await body<components['schemas']['ClientsListOut']>(request.get(api + '/clients', { headers: coach }));
    const client = list.items.find((item) => item.status === 'active' && item.client_user_id)!;
    const plan = await program(request, coach);
    await page.goto(origin + '/programs');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const clientCardUrl = origin + '/trainer-client?clientId=' + client.id;
    await page.goto(clientCardUrl);
    await login(page, tag, 'coach');
    await link(page, 'Провести тренировку за клиента').click();
    const clientProgramsUrl = origin + '/programs?clientId=' + client.id;
    await expect(page).toHaveURL(clientProgramsUrl);
    const row = card(page, plan.id);
    await row.getByRole('button', { name: 'Скачать', exact: true }).click();
    const open = row.getByRole('link', { name: 'Открыть программу' });
    await open.click();
    await expect(page).toHaveURL((url) => url.pathname === '/workout/program'
      && url.searchParams.get('programId') === plan.id && url.searchParams.get('clientId') === client.id);
    const clientProgramUrl = page.url();
    await page.goBack();
    await expect(page).toHaveURL(clientProgramsUrl);
    await page.goBack();
    await expect(page).toHaveURL(clientCardUrl);
    await expect(page.getByTestId('trainer-client-overview')).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(clientProgramsUrl);
    await page.goForward();
    await expect(page).toHaveURL(clientProgramUrl);
    await button(page, 'Parity day · 1 упр.').click();
    await button(page, 'Начать тренировку за клиента').click();
    await expect(page.getByTestId('client-workout-scope')).toBeVisible();
    const reps = page.getByLabel('Повторы', { exact: true });
    const weight = page.getByLabel('Вес, кг', { exact: true });
    await reps.fill('8');
    await reps.press('Enter');
    await expect(weight).toBeFocused();
    await weight.fill('32');
    await weight.press('Enter');
    await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
    const clientDraftUrl = page.url();
    await start(page, plan);
    await expect(page.getByTestId('mvp-performed-set')).toContainText('31 кг');
    await link(page, 'За клиента · Parity day').click();
    await expect(page).toHaveURL(clientDraftUrl);
    await expect(page.getByTestId('mvp-performed-set')).toContainText('32 кг');
    await context.setOffline(true);
    await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button(page, 'Открыть сохранённые данные').click();
    await expect(page.getByTestId('client-workout-scope')).toBeVisible();
    await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
    await button(page, 'Завершить тренировку').click();
    await expect(page).toHaveURL((url) => url.pathname === '/workout/workout-summary' && url.searchParams.get('clientId') === client.id);
    const saved = page.getByTestId('client-finish-confirmation');
    await expect(saved).toContainText('Сохранено на устройстве');
    await expect(saved.getByTestId('mvp-delivery')).toHaveText('Ожидает отправки');
    await expect(page.getByTestId('mvp-local-totals')).toHaveCount(0);
    await page.reload();
    await button(page, 'Открыть сохранённые данные').click();
    await expect(saved.getByTestId('mvp-delivery')).toHaveText('Ожидает отправки');
    const syncReceipt = page.waitForResponse((r) => r.url() === sync + '/scoped' && r.status() === 201);
    await context.setOffline(false);
    await button(page, 'Войти снова').click();
    await login(page, tag, 'coach');
    const receipt = await syncReceipt;
    const payload = receipt.request().postDataJSON() as WorkoutFinish;
    expect(payload.client_id).toBe(client.id);
    await link(page, 'Открыть журнал').click();
    await expect(page).toHaveURL(origin + '/history?clientId=' + client.id);
    await expect(session(page, payload.id).getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
    expect((await body<components['schemas']['SessionJournalPage']>(request.get(api + '/workouts/sessions', { headers: coach }))).items).toEqual([]);
    expect((await body<components['schemas']['SessionJournalPage']>(request.get(api + '/workouts/sessions?client_id=' + client.id, { headers: coach }))).items).toMatchObject([{ id: payload.id }]);
    await body(request.post(sync + '/scoped', { headers: coach, data: payload }), 200);
    await body(request.post(api + '/clients/' + client.id + '/unlink', { headers: athlete }));
    expect((await request.post(sync + '/scoped', { headers: coach, data: payload })).status()).toBe(404);
    await button(page, 'Обновить историю сервера').click();
    await expect(session(page, payload.id)).toHaveCount(0);
    await link(page, 'Продолжить').click();
    await expect(page.getByTestId('client-workout-scope')).toHaveCount(0);
    await expect(page.getByTestId('mvp-performed-set')).toContainText('31 кг');
  });

  test('opens the exact copy for a booking and preserves its version across offline restart', async ({ page, context, request }) => {
    const { tag, coach, athlete, other } = await seed(request, 'booking');
    await body(request.post(api + '/subscriptions/activate', { headers: coach }));
    const pending = await body<components['schemas']['LinkRequestOut']>(request.post(api + '/link-requests', { headers: coach, data: { query: contact(tag) } }), 201);
    await body(request.post(api + '/link-requests/' + pending.id + '/accept', { headers: athlete }));
    const list = await body<components['schemas']['ClientsListOut']>(request.get(api + '/clients', { headers: coach }));
    const clientId = list.items.find((item) => item.status === 'active' && item.client_user_id)!.id;
    const source = await program(request, coach);
    const date = localDate();
    const create = (time: string) => body<components['schemas']['EventOut']>(request.post(api + '/calendar/events', {
      headers: coach, data: { date, time, client_ids: [clientId], program_id: source.id },
    }), 201);
    const a = await create('15:00'), b = await create('16:00');
    const bind = (event: typeof a) => body<components['schemas']['ProgramListItem']>(request.post(endpoint(source.id) + '/share-booking', {
      headers: coach, data: { client_id: clientId, calendar_event: { id: event.id, expected_updated_at: event.updated_at } },
    }));
    const one = await bind(a), two = await bind(b);
    expect(one.id).not.toBe(two.id);
    expect((await request.get(endpoint(two.id), { headers: other })).status()).toBe(404);
    await page.goto(origin + '/programs');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await login(page, tag);
    await link(page, 'Назначения').click();
    await page.getByTestId('calendar-day-' + date).click();
    const copyLink = (id: string) => assignments(page, id).getByRole('link', { name: 'Открыть назначенную копию' });
    await expect(copyLink(a.id)).toHaveAttribute('href', new RegExp('programId=' + one.id));
    await expect(copyLink(b.id)).toHaveAttribute('href', new RegExp('programId=' + two.id));
    await copyLink(b.id).click();
    await button(page, 'Скачать копию').click();
    await button(page, 'Начать тренировку').click();
    await page.getByLabel('Повторы', { exact: true }).fill('8');
    await page.getByLabel('Вес, кг', { exact: true }).fill('12');
    await button(page, 'Записать подход').click();
    await expect(page.getByTestId('mvp-performed-set')).toContainText('12 кг');
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Открыть сохранённые данные').click();
    await expect(page.getByTestId('mvp-performed-set')).toContainText('12 кг');
    await finish(page);
    await body(request.put(api + '/calendar/events/' + b.id, { headers: coach, data: { time: '17:00' } }));
    const conflict = page.waitForResponse((r) => r.url() === sync + '/scoped' && r.status() === 409);
    await context.setOffline(false);
    await button(page, 'Войти снова').click();
    await login(page, tag);
    const attempted = (await conflict).request().postDataJSON() as WorkoutFinish;
    expect(attempted.calendar_event?.id).toBe(b.id);
    await expect(session(page, attempted.id).getByTestId('mvp-delivery')).toContainText('Конфликт');
    expect((await savedOperation(page, attempted.id)).schemaVersion).toBe(4);
    expect((await request.get(api + '/workouts/sessions/' + attempted.id, { headers: athlete })).status()).toBe(404);
  });

  test('reconciles a lost DELETE, revokes offline start and preserves the active workout and queued payload', async ({ page, context, request }) => {
    const { tag, athlete, other } = await seed(request, 'delete');
    const plan = await program(request, athlete);
    const url = endpoint(plan.id);
    expect((await request.delete(url, { headers: other })).status()).toBe(404);
    await page.goto(origin + '/programs');
    await login(page, tag);
    let queued: WorkoutFinish | undefined;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route(sync, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      queued ??= route.request().postDataJSON() as WorkoutFinish;
      await gate;
      expect(route.request().postDataJSON()).toEqual(queued);
      await route.continue();
    }, { times: 1 });
    await start(page, plan);
    await finish(page);
    await expect.poll(() => queued?.id).toBeTruthy();
    const queuedPayload = (await savedOperation(page, queued!.id)).payload;
    await start(page, plan);
    await link(page, 'Тренировка').click();
    await card(page, plan.id).getByRole('link', { name: 'Открыть программу' }).click();
    await link(page, 'Редактировать').click();
    let deletes = 0;
    await page.route(url, async (route) => {
      if (route.request().method() !== 'DELETE') return route.continue();
      deletes++;
      expect((await route.fetch()).status()).toBe(204);
      await route.abort();
    });
    await button(page, 'Удалить программу').click();
    await button(page, 'Отмена').click();
    expect(deletes).toBe(0);
    await button(page, 'Удалить программу').click();
    await button(page, 'Подтвердить удаление').click();
    await expect(page.getByTestId('editor-delete-status')).toContainText('Удаление не подтверждено');
    expect(await localProgramState(page, plan.id)).toEqual({ tree: true, admission: 'program-changed' });
    expect((await request.get(url, { headers: athlete })).status()).toBe(404);
    const reread = page.waitForResponse((r) => r.url() === url && r.request().method() === 'GET');
    await button(page, 'Проверить удаление').click();
    expect((await reread).status()).toBe(404);
    await expect(page).toHaveURL(origin + '/programs');
    expect((await savedOperation(page, queued!.id)).payload).toEqual(queuedPayload);
    expect(await localProgramState(page, plan.id)).toEqual({ tree: false, admission: 'server-denied' });
    await expect(card(page, plan.id)).toHaveCount(0);
    expect(deletes).toBe(1);
    const synced = page.waitForResponse((r) => r.url() === sync && r.status() === 201 && r.request().postDataJSON().id === queued?.id);
    release();
    await synced;
    await expect.poll(async () => (await savedOperation(page, queued!.id)).delivery.state).toBe('acked');
    await context.setOffline(true);
    await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
    await expect(card(page, plan.id)).toHaveCount(0);
    await link(page, 'Продолжить').click();
    await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
    await finish(page);
    await expect(page.getByTestId('mvp-delivery').filter({ hasText: 'Ожидает отправки' })).toHaveCount(1);
    await expect(session(page, queued!.id).getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
    await context.setOffline(false);
    await expect(page.getByTestId('mvp-delivery').filter({ hasText: 'Подтверждено сервером' })).toHaveCount(2);
    await link(page, 'Тренировка').click();
    await expect(card(page, plan.id)).toHaveCount(0);
    expect(deletes).toBe(1);
  });

  test('retires a downloaded program already deleted on another device without sending a DELETE', async ({ page, request }) => {
    const { tag, athlete } = await seed(request, 'gone');
    const plan = await program(request, athlete);
    await page.goto(origin + '/programs');
    await login(page, tag);
    const row = card(page, plan.id);
    await row.getByRole('button', { name: 'Скачать', exact: true }).click();
    await expect(row.getByRole('link', { name: 'Открыть программу' })).toBeVisible();
    await row.getByRole('link', { name: 'Открыть программу' }).click();
    await link(page, 'Редактировать').click();
    await button(page, 'Удалить программу').click();
    expect((await request.delete(endpoint(plan.id), { headers: athlete })).status()).toBe(204);
    let deletes = 0;
    page.on('request', (req) => { if (req.url() === endpoint(plan.id) && req.method() === 'DELETE') deletes++; });
    await button(page, 'Подтвердить удаление').click();
    await expect(page).toHaveURL(origin + '/programs');
    await expect(row).toHaveCount(0);
    expect(await localProgramState(page, plan.id)).toEqual({ tree: false, admission: 'server-denied' });
    expect(deletes).toBe(0);
  });

  test('a held personal-program preflight cannot issue DELETE after an account switch', async ({ page, request }) => {
    const { tag, athlete } = await seed(request, 'owner');
    const plan = await program(request, athlete);
    const url = endpoint(plan.id);
    await page.goto(origin + '/editor?programId=' + plan.id);
    await login(page, tag);
    await button(page, 'Удалить программу').click();
    let release!: () => void;
    let fetched = false;
    let delivered = false;
    let deletes = 0;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    page.on('request', (req) => { if (req.url() === url && req.method() === 'DELETE') deletes++; });
    await page.route(url, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      fetched = true;
      await gate;
      await route.fulfill({ response }).catch(() => undefined);
      delivered = true;
    }, { times: 1 });
    try {
      await button(page, 'Подтвердить удаление').click();
      await expect.poll(() => fetched).toBe(true);
      await button(page, 'Выйти').click();
      await login(page, tag, 'other');
    } finally { release(); }
    await expect.poll(() => delivered).toBe(true);
    await expect(card(page, plan.id)).toHaveCount(0);
    expect(deletes).toBe(0);
    expect((await request.get(url, { headers: athlete })).status()).toBe(200);
  });

  test('shows only server-authorized assignments, keeps wall-clock dates, and drops obsolete responses', async ({ page, context, request }) => {
    const { tag, athlete, coach, other } = await seed(request, 'calendar');
    const { id: invite } = await body<{ id: string }>(request.post(api + '/link-requests', { headers: coach, data: { query: contact(tag) } }), 201);
    await body(request.post(api + '/link-requests/' + invite + '/accept', { headers: athlete }));
    const { trainer } = await body<{ trainer: { card_id: string } }>(request.get(api + '/clients/my-trainer', { headers: athlete }));
    const timeZone = 'Pacific/Honolulu';
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: timeZone });
    const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: 'numeric' }).formatToParts(new Date());
    const year = Number(parts.find((part) => part.type === 'year')?.value);
    const month = Number(parts.find((part) => part.type === 'month')?.value);
    const next = new Date(year, month, 1);
    const date = localDate(next);
    const query = '?year=' + next.getFullYear() + '&month=' + (next.getMonth() + 1);
    const events = api + '/calendar/events';
    const add = (headers: Record<string, string>, time: string, client_ids?: string[]) => body<components['schemas']['EventOut']>(
      request.post(events, { headers, data: { date, time, client_ids } }), 201);
    const planned = await add(coach, '00:05', [trainer.card_id]);
    const cancelled = await add(coach, '23:55', [trainer.card_id]);
    const privateEvent = await add(coach, '18:00');
    expect((await request.delete(events + '/' + cancelled.id, { headers: coach })).status()).toBe(204);
    expect((await request.delete(events + '/' + planned.id, { headers: athlete })).status()).toBe(404);
    const readOther = await body<components['schemas']['CalendarMonthOut']>(request.get(api + '/calendar/month' + query, { headers: other }));
    expect(readOther.events).toEqual([]);
    await page.goto(origin + '/client-calendar');
    await login(page, tag);
    await expect(page.getByText('Запланировано ещё 0')).toBeVisible();
    let allow!: () => void;
    let fetched = false;
    const held = new Promise<void>((resolve) => { allow = resolve; });
    await page.route(monthUrl, async (route) => {
      const response = await route.fetch();
      fetched = true;
      await held;
      await route.fulfill({ response }).catch(() => undefined);
    }, { times: 1 });
    await button(page, 'Следующий месяц').click();
    await expect.poll(() => fetched).toBe(true);
    await button(page, 'Предыдущий месяц').click();
    await expect(page.getByText('Запланировано ещё 0')).toBeVisible();
    allow();
    await expect(assignments(page, planned.id)).toHaveCount(0);
    await button(page, 'Следующий месяц').click();
    await page.getByTestId('calendar-day-' + date).click();
    await expect(assignments(page, planned.id)).toContainText('00:05');
    await expect(assignments(page, planned.id)).toContainText('Expo Coach ' + tag);
    await expect(assignments(page, cancelled.id)).toContainText('Отменено');
    await expect(assignments(page, privateEvent.id)).toHaveCount(0);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(33, 26, 21)');
    await button(page, 'Закрыть').click();
    const rejectMonth = (route: import('@playwright/test').Route) => route.abort();
    await page.route(monthUrl, rejectMonth);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByText('Не удалось получить данные с сервера. Обновите экран.')).toBeVisible();
    await expect(assignments(page, planned.id)).toHaveCount(0);
    await page.unroute(monthUrl, rejectMonth);
    await button(page, 'Повторить').click();
    await page.getByTestId('calendar-day-' + date).click();
    await expect(assignments(page, planned.id)).toBeVisible();
    await context.setOffline(true);
    await expect(assignments(page, planned.id)).toHaveCount(0);
    await button(page, 'Закрыть').click();
    await expect(page.getByText(/доступны загруженные личные тренировки/)).toBeVisible();
    let releaseUnlink!: () => void;
    let captured = 0;
    const oldMonth = new Promise<void>((resolve) => { releaseUnlink = resolve; });
    await page.route(monthUrl, async (route) => {
      const response = await route.fetch();
      expect((await response.json()).events.some((event: { id: string }) => event.id === planned.id)).toBe(true);
      captured++;
      await oldMonth;
      await route.fulfill({ response });
    }, { times: 2 });
    await context.setOffline(false);
    await expect.poll(() => captured).toBe(2);
    const unlink = await request.post(api + '/clients/' + trainer.card_id + '/unlink', { headers: athlete });
    expect(unlink.status()).toBe(200);
    releaseUnlink();
    await page.getByTestId('calendar-day-' + date).click();
    await expect(page.getByText('Нет тренировок в этот день.')).toBeVisible();
    await expect(assignments(page, planned.id)).toHaveCount(0);
    await expect(assignments(page, cancelled.id)).toHaveCount(0);
  });

  test('copies a standard template with new identifiers and edits only the personal copy', async ({ page, request }) => {
    const { tag, athlete, other } = await seed(request, 'template');
    const [template] = await body<ProgramList>(request.get(api + '/programs?standard=true', { headers: athlete }));
    const id = template!.id;
    const original = await body<Program>(request.get(endpoint(id), { headers: athlete }));
    expect((await request.delete(endpoint(id), { headers: athlete })).status()).toBe(404);
    await page.goto(origin + '/programs');
    await login(page, tag);
    await link(page, 'Стандартные программы').click();
    await page.getByTestId('template-' + id).getByRole('link', { name: 'Посмотреть шаблон' }).click();
    await link(page, 'Создать свою копию').click();
    await expect(page.getByTestId('editor-name')).toHaveValue(original.name + ' (копия)');
    await expect(button(page, 'Удалить программу')).toHaveCount(0);
    const posts: Program[] = [];
    await page.route(api + '/programs', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      posts.push(await response.json() as Program);
      await route.abort();
    });
    await button(page, 'Сохранить личную копию').click();
    await expect(page.getByTestId('editor-error')).toContainText('Результат записи неизвестен');
    expect(posts).toHaveLength(1);
    const copy = posts[0]!;
    const reread = page.waitForResponse((r) => r.url() === endpoint(copy.id) && r.request().method() === 'GET');
    await button(page, 'Проверить на сервере').click();
    expect((await reread).status()).toBe(200);
    const ids = (p: Program) => [p.id, ...p.days.flatMap((d) => [d.id, ...d.slots.flatMap((s) => [s.id, ...s.exercises.map((e) => e.id)])])];
    expect(ids(copy).some((node) => ids(original).includes(node))).toBe(false);
    await expect(page.getByTestId('editor-saved')).toBeVisible();
    await page.getByTestId('editor-name').fill('Изменённая личная копия');
    await button(page, 'Сохранить программу').click();
    await expect(page.getByTestId('editor-saved')).toBeVisible();
    expect((await body<Program>(request.get(endpoint(copy.id), { headers: athlete }))).name).toBe('Изменённая личная копия');
    expect((await request.get(endpoint(copy.id), { headers: other })).status()).toBe(404);
    expect(await body<Program>(request.get(endpoint(id), { headers: athlete }))).toEqual(original);
    expect(posts).toHaveLength(1);
  });

  test('uses the exercise catalog, alternatives, drop-sets and workout summary in both themes', async ({ page, request }, info) => {
    const { tag, athlete } = await seed(request, 'lift');
    const categories = await body<components['schemas']['CategoryOut'][]>(request.get(api + '/exercises/categories', { headers: athlete }));
    const category = categories[0]!;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/exercises');
    await page.getByTestId('mvp-contact').fill(contact(tag));
    await page.getByTestId('mvp-password').fill(password);
    await button(page, 'Войти').click();
    await expect(page.getByRole('heading', { name: 'Все упражнения' })).toBeVisible();
    await button(page, 'Создать упражнение').click();
    await page.getByLabel('Название', { exact: true }).fill('Упражнение для проверки');
    await button(page, category.name).click();
    await page.getByLabel('Описание', { exact: true }).fill('Следите за техникой.');
    const created = page.waitForResponse((reply) => reply.url() === api + '/exercises' && reply.request().method() === 'POST');
    await button(page, 'Сохранить упражнение').click();
    const reply = await created;
    expect(reply.status()).toBe(201);
    const item = await reply.json() as components['schemas']['ExerciseOut'];
    await expect(page.getByRole('heading', { name: item.name })).toBeVisible();
    await button(page, 'В избранное').click();
    await expect(button(page, 'Убрать из избранного')).toBeVisible();
    await button(page, 'Добавить GIF или видео').click();
    await page.getByLabel('Ссылка на видео').fill('https://www.youtube.com/watch?v=example');
    await button(page, 'Добавить видео').click();
    await expect(button(page, 'Смотреть видео')).toBeVisible();
    await button(page, 'Добавить в тренировку').click();
    await link(page, 'Создать программу').click();
    await expect(page.getByText(/Выберите день для упражнения/)).toBeVisible();
    await button(page, 'Добавить день').click();
    await button(page, `Добавить «${item.name}» в этот день`).click();
    await expect(page.getByTestId('editor-slot')).toContainText(item.name);

    const result = await body<Program>(request.post(api + '/programs', { headers: athlete, data: {
      name: 'Программа для проверки', kind: 'custom', days: [{ name: 'День движения', position: 0, slots: [
        { kind: 'exercise', position: 0, exercises: [{ custom_name: 'Основное движение', variant_order: 0, sets: 1, reps: 6 },
          { custom_name: 'Другой вариант', variant_order: 1, sets: 1, reps: 8 }] },
        { kind: 'drop_set', position: 1, exercises: [{ custom_name: 'Первая часть', variant_order: 0, sets: 1, reps: 6 },
          { custom_name: 'Вторая часть', variant_order: 1, sets: 1, reps: 8 }] },
      ] }],
    } }), 201);
    await page.getByTestId('nav-programs').click();
    await expect(page.getByRole('heading', { name: 'Программы' })).toBeVisible();
    await page.getByTestId(`mvp-download-${result.id}`).click();
    await page.getByTestId(`mvp-open-${result.id}`).click();
    await button(page, 'День движения · 2 упр.').click();
    await expect(button(page, 'Другой вариант')).toBeVisible();
    await button(page, 'Начать тренировку').click();
    await button(page, 'Другой вариант').click();
    await expect(page.getByTestId('mvp-rest-locked')).toHaveText('Доступно в Premium');
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.getByRole('heading', { name: 'День движения', level: 1 })).toHaveCSS('color',
        colorScheme === 'light' ? 'rgb(33, 26, 21)' : 'rgb(246, 246, 247)');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await page.screenshot({ path: info.outputPath(`active-${colorScheme}.png`) });
    }
    const record = async () => {
      await page.getByLabel('Вес, кг', { exact: true }).fill('12');
      await page.getByLabel('Повторы', { exact: true }).fill('8');
      await button(page, 'Записать подход').click();
    };
    await record();
    await button(page, 'Следующее').click();
    await expect(page.getByTestId('mvp-drop-part')).toContainText('часть 1 из 2');
    await record();
    await expect(page.getByTestId('mvp-drop-part')).toContainText('часть 2 из 2');
    await record();
    await button(page, 'Завершить тренировку').click();
    await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible();
    await expect(page.getByTestId('mvp-local-totals')).toContainText('3 подх.');
    await expect(page.getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
    await expect(page.getByRole('heading', { name: 'Статистика упражнений' })).toBeVisible();
    await expect(button(page, 'Поделиться')).toBeDisabled();
  });
});
