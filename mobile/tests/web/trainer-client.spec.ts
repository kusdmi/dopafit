import { execFileSync } from 'node:child_process';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { paths } from '../../src/data/api/schema';
import type { ProgramDownload } from '../../src/data/programs/models';
import type { Program, ProgramCreate, ProgramList, ProgramUpdate, WorkoutFinish } from '../../src/data/api/types';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const baseTag = Date.now().toString(36);
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const address = (role: string, tag: string) => `${role}-${tag}@dopafit.dev`;
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const link = (p: Page, name: string) => p.getByRole('link', { name, exact: true });
const result = (p: Page) => p.getByTestId('connections-result');
const start = (p: Page) => p.getByTestId(/^received-start-/).first();
const admission = (p: Page) => p.getByTestId('received-admission');
const sql = (query: string) => execFileSync('docker', ['exec', 'dopafit-mobile-finish-db', 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
  '-U', 'dopafit', '-d', 'dopafit_mobile_e2e', '-c', query]);
const details = (id: string) => `${origin}/workout/received-program?programId=${id}`;
const create: ProgramCreate = { name: 'Expo · план тренера', kind: 'custom', days: [{ name: 'День от тренера', position: 0,
  slots: [{ position: 0, exercises: [{ custom_name: 'Trainer exercise', reps: 10, sets: 2, variant_order: 0 }] }] }] };

function storedReceivedTree(page: Page, id: string): Promise<ProgramDownload | undefined> {
  return page.evaluate(({ id, environment }) => new Promise<ProgramDownload | undefined>((resolve, reject) => {
    const open = indexedDB.open('dopafit-read-models');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const entries = db.transaction('entries').objectStore('entries');
      const selection = entries.get('selection');
      selection.onerror = () => { db.close(); reject(selection.error); };
      selection.onsuccess = () => {
        const read = entries.get(JSON.stringify(['tree', environment, selection.result?.owner?.userId, 'received:standard=false', id]));
        read.onerror = () => { db.close(); reject(read.error); };
        read.onsuccess = () => { db.close(); resolve(read.result); };
      };
    };
  }), { id, environment: new URL(api).origin });
}

type LinkList = paths['/api/v1/link-requests']['get']['responses'][200]['content']['application/json'];

async function fixture(request: APIRequestContext, tag: string, program = create) {
  execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
  async function headers(role: string) {
    const login = await request.post(`${api}/auth/login`, { data: { contact: address(role, tag), password } });
    expect(login.status()).toBe(200);
    return { Authorization: `Bearer ${(await login.json()).tokens.access_token}` };
  }
  const coach = await headers('coach');
  const athlete = await headers('athlete');
  const response = await request.post(`${api}/programs`, { headers: coach, data: program });
  expect(response.status()).toBe(201);
  return { coach, athlete, source: await response.json() as Program };
}
async function login(page: Page, role: string, tag: string) {
  await page.getByLabel('Email', { exact: true }).fill(address(role, tag));
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button(page, 'Войти').click();
  await expect(page.getByLabel('Пароль', { exact: true })).toHaveCount(0);
}
async function invite(page: Page, target: string) {
  await page.getByLabel('Email или телефон').fill(target);
  await button(page, 'Отправить запрос').click();
}
async function choose(page: Page, program = create.name) {
  await button(page, program).click();
}
async function logout(page: Page) {
  await page.getByTestId('nav-account').click();
  await button(page, 'Выйти').click();
  await page.getByTestId('settings-confirm-logout').click();
}
async function received(request: APIRequestContext, headers: { Authorization: string }) {
  const response = await request.get(`${api}/programs?standard=false`, { headers });
  expect(response.status()).toBe(200);
  return (await response.json() as ProgramList).filter((p) => p.is_received);
}

async function assign(request: APIRequestContext, pair: Awaited<ReturnType<typeof fixture>>, tag: string) {
  const { coach, athlete, source } = pair;
  const invite = await request.post(`${api}/link-requests`, { headers: coach, data: { query: address('athlete', tag) } });
  expect(invite.status()).toBe(201);
  const { id } = await invite.json();
  expect((await request.post(`${api}/link-requests/${id}/accept`, { headers: athlete })).status()).toBe(200);
  const { trainer } = await (await request.get(`${api}/clients/my-trainer`, { headers: athlete })).json();
  const share = await request.post(`${api}/programs/${source.id}/share`, { headers: coach, data: { client_id: trainer.card_id } });
  expect(share.status()).toBe(200);
  return await share.json() as ProgramList[number];
}

test.describe('Trainer / client against the disposable API', () => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev PWA preview');

  test('relationship, refusal, copy, owner-scoped download, unlink and own history', async ({ page, context, request }) => {
    test.setTimeout(90_000);
    const tag = `${baseTag}flow`;
    const { coach, athlete, source } = await fixture(request, tag);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${origin}/workout/connections`);
    await login(page, 'coach', tag);
    await expect(page).toHaveURL(`${origin}/workout/trainer`);
    await expect(page.getByText('Пока нет клиентов')).toBeVisible();
    const title = page.getByRole('heading', { name: 'Клиенты', exact: true }).first();
    await expect(title).toBeVisible();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(title).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(title).toHaveCSS('color', 'rgb(33, 26, 21)');
    await link(page, 'Добавить клиента').click();
    await invite(page, address('missing', tag));
    await expect(result(page)).toContainText('Проверьте email или телефон');
    await invite(page, address('athlete', tag));
    await expect(result(page)).toContainText('Запрос отправлен');
    await link(page, 'Запросы').click();
    await expect(page.getByText('Ожидает ответа')).toBeVisible();
    await expect(page.getByText(`Expo Athlete ${tag}`, { exact: true })).toHaveCount(0);
    await expect(button(page, 'Выбрать клиента')).toHaveCount(0);
    await link(page, 'Добавить').click();
    await invite(page, address('athlete', tag));
    await expect(result(page)).toContainText('Состояние изменилось');

    const client = await context.newPage();
    // Use account switches in the same browser storage, not two isolated tabs.
    await logout(page);
    await client.goto(`${origin}/workout/connections`);
    await login(client, 'athlete', tag);
    await expect(client.getByRole('heading', { name: 'Мой тренер' })).toBeVisible();
    await expect(client.getByText(`Expo Coach ${tag}`)).toBeVisible();
    await button(client, 'Принять').click();
    await expect(client.getByText('Ваш тренер')).toBeVisible();
    await expect(button(client, 'Назначить копию')).toHaveCount(0);
    const links = await request.get(`${api}/link-requests`, { headers: athlete });
    expect((await links.json() as LinkList).filter((r) => r.status === 'accepted')).toHaveLength(1);
    await logout(client);

    await page.goto(`${origin}/workout/connections`);
    await login(page, 'coach', tag);
    const card = page.getByTestId(/^trainer-client-/);
    await expect(card).toContainText(`Expo Athlete ${tag}`);
    const cardId = (await card.getAttribute('data-testid'))!.slice('trainer-client-'.length);
    await card.click();
    await link(page, 'Назначить программу').click();
    await choose(page);
    await button(page, 'Назначить копию').click();
    await expect(result(page)).toContainText('Программа назначена');
    const copies = await received(request, athlete);
    expect(copies).toHaveLength(1);
    const copy = copies[0]!;
    expect(copy.id).not.toBe(source.id);
    expect((await request.get(`${api}/programs/${copy.id}`, { headers: coach })).status()).toBe(404);
    await choose(page);
    await button(page, 'Назначить копию').click();
    await expect(result(page)).toContainText('Недостаточно прав'); // free-tier per-client program limit
    expect(await received(request, athlete)).toHaveLength(1);
    await logout(page);
    await client.goto(`${origin}/workout/received`);
    await login(client, 'athlete', tag);
    await link(client, 'Открыть полученную программу').click();
    await expect(client.getByText(`Автор исходной программы: Expo Coach ${tag}`)).toBeVisible();
    await expect(client.getByText('Trainer exercise', { exact: true })).toBeVisible();
    await expect(client.getByText('2 × 10', { exact: true })).toBeVisible();
    await expect(client.getByTestId('received-downloaded')).toHaveCount(0);
    await button(client, 'Скачать копию').click();
    await expect(client.getByTestId('received-downloaded')).toBeVisible();
    await expect(admission(client)).toHaveText('Локальный допуск действует');
    await expect(start(client)).toBeEnabled();
    await expect(client.getByText('Редактировать', { exact: true })).toHaveCount(0);
    await client.getByTestId('nav-programs').click();
    await expect(client.getByText(create.name, { exact: true })).toHaveCount(0);
    await client.goto(`${origin}/workout/editor?programId=${copy.id}`);
    // Web intentionally has no durable refresh token. Re-enter after a hard navigation.
    await login(client, 'athlete', tag);
    await expect(client.getByText('Сервер не разрешил действие.', { exact: false })).toBeVisible();
    await client.goto(`${origin}/workout/program?programId=${copy.id}`);
    await login(client, 'athlete', tag);
    await expect(client.getByRole('heading', { name: 'Программа недоступна' })).toBeVisible();
    await link(client, 'Полученные').click();
    await link(client, 'Открыть полученную программу').click();
    await expect(client.getByTestId('received-downloaded')).toBeVisible();
    await context.setOffline(true);
    await expect(client.getByTestId('mvp-network')).toHaveText('Без сети');
    await expect(client.getByText('Trainer exercise', { exact: true })).toBeVisible();
    await expect(button(client, 'Обновить скачивание')).toBeDisabled();
    await link(client, 'Связи').click();
    await expect(client.getByText('Связи и назначения доступны только онлайн.')).toBeVisible();
    await expect(client.getByText(`Expo Coach ${tag}`)).toHaveCount(0);
    await context.setOffline(false);
    await expect(client.getByText('Ваш тренер')).toBeVisible();
    await button(client, 'Отвязаться от тренера').click();
    await button(client, 'Подтвердить разрыв').click();
    await expect(client.getByText('Нет активной связи с тренером.')).toBeVisible();
    expect((await request.post(`${api}/programs/${source.id}/share`, { headers: coach, data: { client_id: cardId } })).status()).toBe(404);
    // Confirm actual copy semantics: membership remains after relationship unlink.
    expect((await received(request, athlete)).map((p) => p.id)).toEqual([copy.id]);
    await link(client, 'Полученные').click();
    await link(client, 'Открыть полученную программу').click();
    await expect(admission(client)).toHaveText('Локальный допуск действует');
    await client.waitForFunction(() => navigator.serviceWorker.controller !== null);
    // Start after unlink with the proof issued before unlink and no network.
    await context.setOffline(true);
    await client.goto(details(copy.id));
    await button(client, 'Открыть сохранённые данные').click();
    await expect(client.getByTestId('mvp-network')).toHaveText('Без сети');
    await expect(client.getByTestId('received-downloaded')).toBeVisible();
    await expect(admission(client)).toHaveText('Локальный допуск действует');
    await start(client).click();
    await expect(client).toHaveURL(`${origin}/workout/active`);
    await client.getByLabel('Повторы').fill('8');
    await client.getByLabel('Вес, кг').fill('12');
    await button(client, 'Записать подход').click();
    await expect(client.getByTestId('mvp-performed-set')).toContainText('8 повт. × 12 кг');
    await client.reload();
    await button(client, 'Открыть сохранённые данные').click();
    await expect(client.getByTestId('mvp-performed-set')).toContainText('8 повт. × 12 кг');
    await button(client, 'Завершить тренировку').click();
    await button(client, 'Завершить с записанными подходами').click();
    await expect(client.getByTestId('mvp-delivery')).toHaveText('Ожидает отправки');
    await link(client, 'Полученные').click();
    await context.setOffline(false);
    await button(client, 'Войти снова').click();
    const ack = client.waitForResponse((res) => res.url() === `${api}/workouts/sessions/sync` && res.request().method() === 'POST');
    await login(client, 'athlete', tag);
    const response = await ack;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON() as WorkoutFinish).toMatchObject({ program_id: copy.id, sets: [{ reps: 8, weight: 12 }] });
    await expect(client).toHaveURL(origin + '/workout/received');
    await client.getByTestId('nav-history').click();
    await link(client, 'История тренировок').click();
    await expect(client.getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
    await expect(client.getByTestId('mvp-server-results')).toHaveText('Данные при подтверждении');
    await button(client, 'Выйти').click();
    await client.goto(`${origin}/workout/received-program?programId=${copy.id}`);
    await login(client, 'other', tag);
    await expect(client.getByRole('heading', { name: 'Программа недоступна' })).toBeVisible();
    await expect(client.getByTestId('received-downloaded')).toHaveCount(0);
    await expect(client.getByText(`Expo Coach ${tag}`)).toHaveCount(0);
    await client.getByTestId('nav-history').click();
    await link(client, 'История тренировок').click();
    await expect(client.getByText('Нет завершённых тренировок')).toBeVisible();
    await button(client, 'Выйти').click();
    await page.goto(`${origin}/workout/connections`);
    await login(page, 'coach', tag);
    await expect(page.getByText('Бывшие клиенты')).toBeVisible();
    await expect(page.getByText(`Expo Athlete ${tag}`, { exact: true })).toHaveCount(0);
    await expect(button(page, 'Выбрать клиента')).toHaveCount(0);
  });

  test('a server deletion between preview and download removes the stale preview', async ({ page, request }) => {
    const tag = `${baseTag}gone`;
    const pair = await fixture(request, tag);
    const { athlete } = pair;
    const copy = await assign(request, pair, tag);
    await page.goto(`${origin}/workout/received-program?programId=${copy.id}`);
    await login(page, 'athlete', tag);
    await expect(page.getByText('Trainer exercise', { exact: true })).toBeVisible();
    expect((await request.delete(`${api}/programs/${copy.id}`, { headers: athlete })).status()).toBe(204);
    await button(page, 'Скачать копию').click();
    await expect(page.getByRole('heading', { name: 'Программа недоступна' })).toBeVisible();
    await expect(page.getByText('Trainer exercise', { exact: true })).toHaveCount(0);
    await expect(button(page, 'Скачать копию')).toHaveCount(0);
    await expect(page.getByTestId('received-downloaded')).toHaveCount(0);
  });

  test('online start rejects a changed version and a deleted downloaded copy', async ({ page, context, request }) => {
    const tag = `${baseTag}version`;
    const pair = await fixture(request, tag);
    const copy = await assign(request, pair, tag);
    await page.goto(details(copy.id));
    await login(page, 'athlete', tag);
    await button(page, 'Скачать копию').click();
    await expect(start(page)).toBeEnabled();
    // The recipient cannot edit a received copy via public API. Simulate a
    // server-side version change while the old tree is still on screen.
    sql(`UPDATE programs SET name='Updated copy', updated_at=updated_at+interval '1 second' WHERE id='${copy.id}'`);
    await start(page).click();
    await expect(page.getByTestId('mvp-write-error')).toContainText('Программа могла измениться');
    await expect(page).toHaveURL(details(copy.id));
    await expect(page.getByRole('heading', { name: 'Updated copy' })).toBeVisible();
    await button(page, 'Обновить скачивание').click();
    await expect(start(page)).toBeEnabled();
    const tree = await storedReceivedTree(page, copy.id);
    expect(tree?.id).toBe(copy.id);
    expect((await request.delete(`${api}/programs/${copy.id}`, { headers: pair.athlete })).status()).toBe(204);
    await start(page).click();
    await expect(page.getByTestId('mvp-write-error')).toContainText('Сервер не разрешил старт');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await context.setOffline(true);
    expect((await page.reload())?.fromServiceWorker()).toBe(true);
    await button(page, 'Открыть сохранённые данные').click();
    await expect(page.getByText('Скачанной копии нет. Для просмотра подключитесь к серверу.')).toBeVisible();
    await expect(start(page)).toHaveCount(0);
    expect(await storedReceivedTree(page, copy.id)).toEqual(tree);
  });

  test('an uncertain received admission refresh keeps the old offline grant, but cannot start online', async ({ page, context, request }) => {
    test.setTimeout(60_000);
    const tag = `${baseTag}uncertain`;
    const pair = await fixture(request, tag);
    const copy = await assign(request, pair, tag);
    await page.goto(details(copy.id));
    await login(page, 'athlete', tag);
    await button(page, 'Скачать копию').click();
    await expect(start(page)).toBeEnabled();
    const tree = await storedReceivedTree(page, copy.id);
    expect(tree?.snapshotId).toBeTruthy();
    const endpoint = `${api}/programs/${copy.id}?workout_admission=true`;
    await page.route(endpoint, (route) => route.fulfill({ status: 503 }), { times: 1 });
    await start(page).click();
    await expect(page.getByTestId('mvp-write-error')).toContainText('Не удалось подтвердить допуск');
    await expect(start(page)).toBeEnabled();
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    await page.route(endpoint, async (route) => {
      await hold;
      await route.abort().catch(() => undefined);
    }, { times: 1 });
    try {
      await start(page).click();
      // Wait for the app's real HTTP timeout, not a synthetic 404.
      await expect(page.getByTestId('mvp-write-error')).toContainText('Не удалось подтвердить допуск', { timeout: 16_000 });
    } finally { release(); }
    await page.route(endpoint, (route) => route.fulfill({ status: 401 }), { times: 1 });
    await start(page).click();
    await expect(page.getByTestId('mvp-network')).toHaveText('Войдите для отправки сохранённых данных');
    await expect(start(page)).toBeDisabled();
    await expect(page).toHaveURL(details(copy.id));
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await context.setOffline(true);
    expect((await page.reload())?.fromServiceWorker()).toBe(true);
    await button(page, 'Открыть сохранённые данные').click();
    await expect(admission(page)).toHaveText('Локальный допуск действует');
    expect(await storedReceivedTree(page, copy.id)).toEqual(tree);
    await start(page).click();
    await expect(page).toHaveURL(origin + '/workout/active');
  });

  test('recipient plan, known revocation, rollback and TTL gate received starts', async ({ page, context, request }) => {
    const tag = `${baseTag}plan`;
    const enable = (role: string) => sql(`INSERT INTO subscriptions (user_id, starts_at, ends_at)
      SELECT id,now()-interval '1 day',now()+interval '1 hour' FROM users WHERE email='${address(role, tag)}'`);
    execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
    enable('coach');
    const pair = await fixture(request, tag, { ...create, days: Array.from({ length: 4 }, (_, position) => ({ ...create.days[0]!, position })) });
    const copy = await assign(request, pair, tag);
    await page.goto(details(copy.id));
    await login(page, 'athlete', tag);
    await button(page, 'Скачать копию').click();
    await expect(admission(page)).toContainText('Сервер не разрешил старт');
    await expect(start(page)).toBeDisabled();
    enable('athlete');
    await button(page, 'Обновить скачивание').click();
    await expect(start(page)).toBeEnabled();
    sql(`UPDATE subscriptions SET status='cancelled' WHERE user_id=(SELECT id FROM users WHERE email='${address('athlete', tag)}')`);
    await start(page).click();
    await expect(admission(page)).toContainText('Сервер не разрешил старт');
    await expect(page).toHaveURL(details(copy.id));
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await context.setOffline(true);
    expect((await page.reload())?.fromServiceWorker()).toBe(true);
    await button(page, 'Открыть сохранённые данные').click();
    await expect(admission(page)).toContainText('Сервер не разрешил старт');
    await expect(start(page)).toBeDisabled();
    await context.setOffline(false);
    await button(page, 'Войти снова').click();
    await login(page, 'athlete', tag);
    enable('athlete');
    await button(page, 'Обновить скачивание').click();
    await expect(start(page)).toBeEnabled();
    const shift = (offset: number) => page.evaluate((ms) => {
      const clock = window as Window & { realNow?: () => number };
      clock.realNow ??= Date.now;
      Date.now = ms ? () => clock.realNow!() + ms : clock.realNow;
    }, offset);
    await context.setOffline(true);
    await shift(-60_000);
    await expect(admission(page)).toContainText('Часы устройства переведены назад');
    await shift(0);
    await expect(start(page)).toBeDisabled();
    await context.setOffline(false);
    await expect(page.getByTestId('mvp-network')).toHaveText('В сети');
    await button(page, 'Обновить скачивание').click();
    await expect(start(page)).toBeEnabled();
    await context.setOffline(true);
    await shift(16 * 60_000);
    await expect(admission(page)).toContainText('Допуск истёк');
    await expect(start(page)).toBeDisabled();
    await shift(0);
    await expect(start(page)).toBeDisabled();
  });

  test('stale source is not silently shared; committed but lost assignment is not replayed', async ({ page, request }) => {
    test.setTimeout(60_000);
    const tag = `${baseTag}race`;
    const { coach, athlete, source } = await fixture(request, tag);
    const invite = await request.post(`${api}/link-requests`, { headers: athlete, data: { query: address('coach', tag) } });
    expect(invite.status()).toBe(201);
    const { id } = await invite.json();
    await page.goto(`${origin}/workout/connections?tab=requests`);
    await login(page, 'coach', tag);
    await expect(button(page, 'Принять')).toBeVisible();
    // Another device settles the request while this view still has the button.
    expect((await request.post(`${api}/link-requests/${id}/accept`, { headers: coach })).status()).toBe(200);
    await button(page, 'Принять').click();
    await expect(result(page)).toContainText('больше недоступны');
    await link(page, 'Мои клиенты').click();
    await page.getByTestId(/^trainer-client-/).click();
    await link(page, 'Назначить программу').click();
    await choose(page);
    const remote = `${create.name} · обновлён`;
    const updated = await request.put(`${api}/programs/${source.id}`, { headers: coach, data: {
      ...create, name: remote, expected_updated_at: source.updated_at,
      days: create.days.map((day, i) => ({ ...day, id: source.days[i]!.id, slots: day.slots.map((slot, j) => ({
        ...slot, id: source.days[i]!.slots[j]!.id,
        exercises: slot.exercises.map((exercise, k) => ({ ...exercise, id: source.days[i]!.slots[j]!.exercises[k]!.id })),
      })) })),
    } satisfies ProgramUpdate });
    expect(updated.status()).toBe(200);
    let posts = 0;
    const share = `${api}/programs/${source.id}/share`;
    await page.route(share, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts++;
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.status()).toBe(200);
      await route.abort('failed');
    });
    await button(page, 'Назначить копию').click();
    await expect(result(page)).toContainText('Состояние изменилось');
    expect(posts).toBe(0);
    await choose(page, remote);
    await button(page, 'Назначить копию').click();
    await expect(result(page)).toContainText('Результат не подтверждён');
    expect((await received(request, athlete)).map((p) => p.name)).toEqual([remote]);
    await choose(page, remote);
    await button(page, 'Назначить копию').click();
    await expect(result(page)).toContainText('Результат не подтверждён');
    expect(posts).toBe(1);
    expect(await received(request, athlete)).toHaveLength(1);
  });
});
