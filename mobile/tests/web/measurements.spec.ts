import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import type { paths } from '../../src/data/api/schema';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const route = `${origin}/workout/measurements`;
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const run = Date.now().toString(36);
const contact = (role: string, tag: string) => `${role}-${tag}@dopafit.dev`;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const row = (page: Page, id: string) => page.getByTestId(`measurement-row-${id}`);
const notice = (page: Page) => page.getByTestId('measurement-notice');
const photo = { name: 'synthetic.png', mimeType: 'image/png', buffer: readFileSync('public/icons/icon-192.png') };
const seed = (tag: string) => execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
type Headers = { Authorization: string };
type Create = paths['/api/v1/measurements']['post'];
type Draft = Create['requestBody']['content']['application/json'];
type Item = Create['responses'][201]['content']['application/json'];

async function signIn(page: Page, role: string, tag: string) {
  await page.getByLabel('Email', { exact: true }).fill(contact(role, tag));
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button(page, 'Войти').click();
  await expect(link(page, 'Замеры')).toBeVisible();
}
async function signOut(page: Page) {
  await link(page, 'Настройки').click();
  await button(page, 'Выйти').click();
  await page.getByTestId('settings-confirm-logout').click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
}
async function bearer(request: APIRequestContext, role: string, tag: string): Promise<Headers> {
  const result = await request.post(`${api}/auth/login`, { data: { contact: contact(role, tag), password } });
  expect(result.status()).toBe(200);
  return { Authorization: `Bearer ${(await result.json()).tokens.access_token}` };
}
async function create(request: APIRequestContext, headers: Headers, data: Omit<Draft, 'custom_values'>): Promise<Item> {
  const result = await request.post(`${api}/measurements`, { headers, data: { custom_values: [], ...data } satisfies Draft });
  expect(result.status()).toBe(201);
  return result.json();
}
async function setDate(page: Page, date: string) {
  const chooser = page.getByRole('button', { name: /^Дата, / });
  const input = page.getByTestId('measurement-date-input');
  if (!await input.isVisible()) await chooser.click();
  await input.fill(date);
  await button(page, 'Выбрать дату').click();
}
async function add(page: Page, date: string, weight: string) {
  await setDate(page, date);
  await page.getByTestId('measurement-weight').fill(weight);
}
async function chooseFile(page: Page, angle: string, file = photo) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, `Добавить фото: ${angle}`).click();
  await (await chooser).setFiles(file);
}

const ok = (response: { ok(): boolean }) => expect(response.ok()).toBe(true);

test.describe('Expo measurements with disposable API', () => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev PWA preview');
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('history, date and unit validation, CRUD, chart, stale edits, system theme and offline', async ({ page, context, request }) => {
    test.setTimeout(60_000);
    const tag = `${run}-measure`;
    seed(tag);
    const owner = await bearer(request, 'athlete', tag);
    ok(await request.post(`${api}/subscriptions/activate`, { headers: owner }));
    ok(await request.put(`${api}/measurements/custom-fields/1`, { headers: owner, data: { name: 'Обхват', unit: 'см' } }));
    await page.setViewportSize({ width: 320, height: 740 });
    // Freeze Date only (not timers) at a recently elapsed UTC day boundary:
    // 01:00Z is still the previous calendar day in Los Angeles.
    const utcDay = new Date();
    utcDay.setUTCHours(1, 0, 0, 0);
    if (+utcDay > Date.now()) utcDay.setUTCDate(utcDay.getUTCDate() - 1);
    await page.clock.setFixedTime(utcDay);
    const futureLocalDate = utcDay.toISOString().slice(0, 10);
    await page.goto(route);
    await signIn(page, 'athlete', tag);
    const title = page.getByRole('heading', { name: 'Замеры', exact: true });
    await expect(page.getByText('Пока нет замеров.')).toBeVisible();
    await link(page, 'Открыть динамику').click();
    await expect(page.getByText('Пока нет данных для графика.')).toBeVisible();
    await link(page, 'К замерам').click();
    await expect(page.getByTestId('measurement-weight')).toBeVisible();
    await page.mouse.move(1, 1);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(title).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.screenshot({ path: test.info().outputPath('measurements-dark.png') });
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(title).toHaveCSS('color', 'rgb(33, 26, 21)');
    await page.screenshot({ path: test.info().outputPath('measurements-light.png') });

    await page.setViewportSize({ width: 320, height: 480 });
    await page.getByRole('button', { name: /^Дата, / }).click();
    const expectedLocalDate = new Date(+utcDay - 86_400_000).toISOString().slice(0, 10);
    const dateInput = page.getByTestId('measurement-date-input');
    await expect(dateInput).toHaveValue(expectedLocalDate);
    await dateInput.focus();
    // A focus/layout scroll on Web must not dismiss the focused input between keystrokes.
    await dateInput.evaluate(async (input) => {
      let viewport = input.parentElement;
      while (viewport && (viewport.scrollHeight <= viewport.clientHeight || !/^(auto|scroll)$/.test(getComputedStyle(viewport).overflowY))) {
        viewport = viewport.parentElement;
      }
      if (!viewport) throw new Error('Measurement form must overflow the mobile viewport');
      const target = viewport;
      await new Promise<void>((done) => {
        target.addEventListener('scroll', () => requestAnimationFrame(() => done()), { once: true });
        target.scrollTop = target.scrollTop > 0 ? 0 : 30;
      });
    });
    // A direct check avoids masking a blur with a later refocus.
    expect(await dateInput.evaluate((input) => input === document.activeElement)).toBe(true);
    await setDate(page, '2025-02-30');
    await expect(page.getByText(/Укажите существующую дату/)).toBeVisible();
    await setDate(page, futureLocalDate);
    await expect(page.getByText(/Дата замера не может быть в будущем/)).toBeVisible();
    await setDate(page, '2025-03-01');
    await page.setViewportSize({ width: 320, height: 740 });
    await button(page, 'Сохранить замер').click();
    await expect(notice(page)).toContainText('хотя бы один');
    await page.getByTestId('measurement-weight').fill('10000');
    await button(page, 'Сохранить замер').click();
    await expect(notice(page)).toContainText('от 0 до 9999,9');
    await page.getByTestId('measurement-weight').fill('81,5');
    await button(page, 'Дополнительные измерения').click();
    await page.getByLabel('Обхват, см').fill('85,3');
    await page.getByTestId('measurement-forearm').fill('27');
    await button(page, 'Сохранить замер').click();
    await expect(page.getByLabel('Вес: 81,5 кг', { exact: true })).toBeVisible();
    const first = (await (await request.get(`${api}/measurements`, { headers: owner })).json()).items[0] as Item;
    expect(first.date).toBe('2025-03-01');

    await add(page, '2025-03-01', '80');
    await button(page, 'Сохранить замер').click();
    await expect(button(page, 'Открыть для правки')).toBeVisible();
    await button(page, 'Продолжить текущий замер').click();
    await expect(notice(page)).toContainText('уже есть замер');
    await setDate(page, '2025-03-10');
    await button(page, 'Фотографии').click();
    await chooseFile(page, 'Сзади');
    await expect(button(page, 'Заменить фото: Сзади')).toBeVisible();
    await button(page, 'Сохранить замер').click();
    await expect(button(page, 'Открыть фото: Сзади')).toBeVisible();
    await expect(page.getByLabel('Вес: 80 кг', { exact: true })).toBeVisible();
    await link(page, 'Открыть динамику').click();
    await expect(button(page, 'График Вес. Точек: 2')).toBeVisible();
    await expect(page.getByTestId('measurement-delta')).toHaveText('-1,5 кг');
    await page.mouse.move(1, 1);
    await page.screenshot({ path: test.info().outputPath('progress-light.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.getByRole('heading', { name: 'Аналитика прогресса' })).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.screenshot({ path: test.info().outputPath('progress-dark.png') });
    await button(page, 'Значения по датам').click();
    await expect(page.getByTestId('measurement-series-values').getByText('10.03.2025', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Начало,/ }).click();
    await page.getByLabel('Дата (ГГГГ-ММ-ДД)', { exact: true }).fill('2025-03-10');
    await button(page, 'Выбрать дату').click();
    await expect(button(page, 'График Вес. Точек: 1')).toBeVisible();
    await expect(page.getByTestId('measurement-delta')).toHaveCount(0);
    await button(page, 'Сбросить период').click();
    await button(page, 'Обхват').click();
    await expect(button(page, 'График Вес. Точек: 2')).toBeVisible();
    await button(page, 'Вес').click();
    await expect(button(page, 'График Обхват. Точек: 1')).toBeVisible();
    await expect(page.getByTestId('measurement-delta')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await link(page, 'К замерам').click();

    await row(page, first.id).getByRole('button', { name: 'Открыть замер' }).click();
    await button(page, 'Изменить замер').click();
    await page.getByTestId('measurement-weight').fill('82');
    await button(page, 'Сохранить замер').click();
    await expect(row(page, first.id).getByLabel('Вес: 82 кг', { exact: true })).toBeVisible();
    await row(page, first.id).getByRole('button', { name: 'Открыть замер' }).click();
    await expect(row(page, first.id)).toContainText('Предплечье: 27 см');
    await expect(row(page, first.id)).toContainText('Обхват: 85,3 см');
    await button(page, 'Изменить замер').click();
    await page.getByTestId('measurement-weight').fill('83');
    ok(await request.put(`${api}/measurements/${first.id}`, { headers: owner, data: { date: first.date, weight: 84 } }));
    await button(page, 'Сохранить замер').click();
    await expect(notice(page)).toContainText('Запись изменилась');
    await expect(row(page, first.id).getByLabel('Вес: 84 кг', { exact: true })).toBeVisible();

    const recordPath = `${api}/measurements/${first.id}`;
    const stale = await (await request.get(recordPath, { headers: owner })).json() as Item;
    let writes = 0;
    const returnStalePut = async (intercepted: Route) => {
      if (intercepted.request().method() !== 'PUT') return intercepted.fallback();
      writes++;
      await intercepted.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': origin }, json: stale });
    };
    await page.route(recordPath, returnStalePut);
    await row(page, first.id).getByRole('button', { name: 'Открыть замер' }).click();
    await button(page, 'Изменить замер').click();
    await page.getByTestId('measurement-weight').fill('85');
    await button(page, 'Сохранить замер').click();
    await expect(notice(page)).toContainText('Результат не подтверждён');
    await expect(row(page, first.id).getByLabel('Вес: 84 кг', { exact: true })).toBeVisible();
    expect(writes).toBe(1);
    await page.unroute(recordPath, returnStalePut);

    await row(page, first.id).getByRole('button', { name: 'Открыть замер' }).click();
    await button(page, 'Удалить замер').click();
    await button(page, 'Подтвердить удаление').click();
    await expect(notice(page)).toHaveText('Замер удалён.');
    await expect(row(page, first.id)).toHaveCount(0);

    await context.setOffline(true);
    await expect(page.getByText(/Без сети история, замеры/)).toBeVisible();
    await expect(button(page, 'Сохранить замер')).toHaveCount(0);
    await expect(page.getByLabel('Вес: 80 кг', { exact: true })).toHaveCount(0);
    await context.setOffline(false);
    await expect(page.getByLabel('Вес: 80 кг', { exact: true })).toBeVisible();
  });

  test('photo rejection, committed-but-lost response, slot quarantine, private preview and delete', async ({ page, request }) => {
    const tag = `${run}-photo`;
    seed(tag);
    const headers = await bearer(request, 'athlete', tag);
    const record = await create(request, headers, { date: '2025-04-01', weight: 70 });
    const upload = `${api}/measurements/${record.id}/photos`;
    const content = (angle: string) => `${upload}/${angle}/content`;
    const list = () => request.get(`${api}/measurements/${record.id}`, { headers });
    await page.goto(route);
    await signIn(page, 'athlete', tag);
    await row(page, record.id).getByRole('button', { name: 'Открыть замер' }).click();

    await chooseFile(page, 'Спереди', { name: 'synthetic.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
    await expect(notice(page)).toContainText('формате JPEG, PNG или WebP');
    await chooseFile(page, 'Спереди', { ...photo, buffer: Buffer.from('corrupt PNG') });
    await expect(notice(page)).toContainText('Сервер отклонил данные');
    await page.route(upload, (r) => r.fulfill({ status: 413, headers: { 'Access-Control-Allow-Origin': origin } }));
    await chooseFile(page, 'Спереди');
    await expect(notice(page)).toContainText('лимит сервера');
    await page.unroute(upload);
    expect((await (await list()).json()).photos).toHaveLength(0);

    let allowLostReply!: () => void;
    const held = new Promise<void>((resolve) => { allowLostReply = resolve; });
    let committed = 0;
    await page.route(upload, async (r) => { committed = (await r.fetch()).status(); await held; await r.abort(); });
    await chooseFile(page, 'Спереди');
    try {
      await expect(page.getByText('Загружаем фото…')).toBeVisible();
      await expect(button(page, 'Добавить фото: Спереди')).toBeDisabled();
      await expect.poll(() => committed).toBe(201);
    } finally { allowLostReply(); }
    await expect(notice(page)).toContainText('Результат не подтверждён');
    await expect(button(page, 'Открыть фото: Спереди')).toBeVisible();
    expect((await (await list()).json()).photos).toHaveLength(1);
    await page.unroute(upload);

    let dropped = 0;
    await page.route(upload, async (r) => { dropped++; await r.abort(); });
    await chooseFile(page, 'Слева');
    await expect(notice(page)).toContainText('Результат не подтверждён');
    await button(page, 'Добавить фото: Слева').click();
    await expect(notice(page)).toContainText('Этот ракурс уже отправлялся');
    expect(dropped).toBe(1);
    await page.unroute(upload);

    const bytes = page.waitForResponse(content('front'));
    await button(page, 'Открыть фото: Спереди').click();
    await expect(page.getByTestId('measurement-photo-opened')).toBeVisible();
    expect((await bytes).headers()['cache-control']).toBe('private, no-store');
    expect(await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (key) =>
      (await (await caches.open(key)).keys()).some((r) => r.url.includes('/api/v1/measurements'))))).some(Boolean))).toBe(false);
    await button(page, 'Удалить фото: Спереди').click();
    await button(page, 'Подтвердить удаление').click();
    await expect(notice(page)).toHaveText('Фото удалено.');
    await expect(button(page, 'Добавить фото: Спереди')).toBeVisible();
    expect((await request.get(content('front'), { headers })).status()).toBe(404);
    await expect(row(page, record.id).getByLabel('Вес: 70 кг', { exact: true })).toBeVisible();

    await chooseFile(page, 'Сзади');
    await expect(notice(page)).toHaveText('Фото загружено.');
    await button(page, 'Открыть фото: Сзади').click();
    await expect(page.getByTestId('measurement-photo-opened')).toBeVisible();
    // Observe the lifetime of the in-memory URL without exporting it from the page.
    await page.evaluate(() => {
      const preview = document.querySelector('[data-testid="measurement-private-photo"]');
      const img = preview instanceof HTMLImageElement ? preview : preview?.querySelector('img');
      if (!img?.src.startsWith('blob:')) throw new Error('Expected an in-memory photo preview');
      const src = img.src;
      Reflect.set(window, 'previewBlobAvailable', () => fetch(src).then((reply) => reply.ok, () => false));
    });
    const blobAvailable = () => page.evaluate(() => Reflect.get(window, 'previewBlobAvailable')());
    expect(await blobAvailable()).toBe(true);
    await button(page, 'Удалить замер').click();
    await button(page, 'Подтвердить удаление').click();
    await expect(row(page, record.id)).toHaveCount(0);
    await expect(page.getByTestId('measurement-private-photo')).toHaveCount(0);
    await expect.poll(blobAvailable).toBe(false);
    expect((await request.get(content('back'), { headers })).status()).toBe(404);
  });

  test('trainer switches scopes, records and edits linked and managed clients, and loses access on unlink', async ({ page, request }) => {
    const tag = `${run}-trainer`;
    seed(tag);
    const athlete = await bearer(request, 'athlete', tag);
    const coach = await bearer(request, 'coach', tag);
    ok(await request.post(`${api}/subscriptions/activate`, { headers: coach }));
    const other = await bearer(request, 'other', tag);
    const unrelated = `${run}-unrelated`;
    seed(unrelated);
    const unrelatedCoach = await bearer(request, 'coach', unrelated);
    const record = await create(request, athlete, { date: '2025-08-07', weight: 66 });
    const upload = `${api}/measurements/${record.id}/photos`;
    const photoContent = `${upload}/right/content`;
    ok(await request.post(upload, { headers: athlete, multipart: { kind: 'right', file: { ...photo } } }));
    const invite = await request.post(`${api}/link-requests`, { headers: coach, data: { query: contact('athlete', tag) } });
    expect(invite.status()).toBe(201);
    ok(await request.post(`${api}/link-requests/${(await invite.json()).id}/accept`, { headers: athlete }));
    const { trainer } = await (await request.get(`${api}/clients/my-trainer`, { headers: athlete })).json();
    const card = trainer.card_id;
    const trainerRead = `${api}/measurements?client_id=${card}`;
    const managedReply = await request.post(`${api}/clients`, { headers: coach, data: { display_name: 'Управляемый клиент' } });
    expect(managedReply.status()).toBe(201);
    const managed = (await managedReply.json()).id;
    for (const [headers, status] of [[other, 403], [unrelatedCoach, 404], [coach, 200]] as const) {
      expect((await request.get(trainerRead, { headers })).status()).toBe(status);
      expect((await request.get(photoContent, { headers })).status()).toBe(404);
    }
    expect((await (await request.get(trainerRead, { headers: coach })).json()).items[0].photos).toEqual([]);

    await page.goto(route);
    await signIn(page, 'athlete', tag);
    await row(page, record.id).getByRole('button', { name: 'Открыть замер' }).click();
    await button(page, 'Открыть фото: Справа').click();
    await expect(page.getByTestId('measurement-photo-opened')).toBeVisible();
    await signOut(page);
    await expect(page.getByTestId('measurement-photo-opened')).toHaveCount(0);
    await signIn(page, 'other', tag);
    await link(page, 'Замеры').click();
    await expect(page.getByText('Пока нет замеров.')).toBeVisible();
    await expect(row(page, record.id)).toHaveCount(0);
    await signOut(page);
    await signIn(page, 'coach', tag);
    await page.setViewportSize({ width: 390, height: 844 });
    await link(page, 'Замеры').click();
    await page.getByTestId('measurement-weight').fill('71');
    await button(page, 'Клиенты').click();
    await expect(button(page, 'Продолжить редактирование')).toBeVisible();
    await button(page, 'Продолжить редактирование').click();
    await expect(page.getByTestId('measurement-weight')).toHaveValue('71');
    await button(page, 'Клиенты').click();
    await button(page, 'Сменить без сохранения').click();
    await button(page, 'Выбрать клиента').click();
    await page.getByLabel('Поиск', { exact: true }).fill('управляемый');
    await button(page, 'Управляемый клиент').click();
    await expect(button(page, 'Фотографии')).toHaveCount(0);
    await add(page, '2025-08-08', '69');
    await button(page, 'Сохранить замер').click();
    await expect(notice(page)).toHaveText('Замер сохранён.');
    const managedRows = await (await request.get(`${api}/measurements?client_id=${managed}`, { headers: coach })).json();
    expect(managedRows.items[0].weight).toBe(69);
    await page.getByRole('button', { name: /^Сменить клиента,/ }).click();
    await button(page, `Expo Athlete ${tag}`).click();
    await expect(row(page, record.id).getByLabel('Вес: 66 кг', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('trainer-measurements.png') });
    await expect(row(page, managedRows.items[0].id)).toHaveCount(0);
    await row(page, record.id).getByRole('button', { name: 'Открыть замер' }).click();
    await expect(button(page, 'Открыть фото: Справа')).toHaveCount(0);
    await expect(button(page, 'Удалить замер')).toHaveCount(0);
    await button(page, 'Изменить замер').click();
    await page.getByTestId('measurement-weight').fill('67');
    await button(page, 'Сохранить замер').click();
    await expect(row(page, record.id).getByLabel('Вес: 67 кг', { exact: true })).toBeVisible();
    expect((await (await request.get(`${api}/measurements/${record.id}`, { headers: athlete })).json()).weight).toBe(67);
    expect((await (await request.get(`${api}/measurements`, { headers: coach })).json()).total).toBe(0);
    await link(page, 'Открыть динамику').click();
    await expect(page.getByTestId('measurement-latest')).toContainText('67 кг');
    await expect(page.getByTestId('measurement-photo-opened')).toHaveCount(0);
    let releaseReply!: () => void;
    const held = new Promise<void>((resolve) => { releaseReply = resolve; });
    let oldStatus: number | undefined;
    const trainerPage = `${api}/measurements?limit=20&offset=0&client_id=${card}`;
    await page.route(trainerPage, async (r) => {
      const response = await r.fetch();
      oldStatus = response.status();
      await held;
      await r.fulfill({ response });
    });
    await button(page, 'Обновить замеры').click();
    try {
      await expect.poll(() => oldStatus).toBe(200);
      ok(await request.post(`${api}/clients/${card}/unlink`, { headers: athlete }));
      expect((await request.get(trainerRead, { headers: coach })).status()).toBe(404);
    } finally { releaseReply(); }
    expect((await request.put(`${api}/measurements/${record.id}?client_id=${card}`, { headers: coach,
      data: { date: record.date, weight: 99 } })).status()).toBe(404);
    await expect(page.getByText('Данные недоступны. Проверьте доступ и активность связи.')).toBeVisible();
    await page.unroute(trainerPage);
    await expect(page.getByTestId('measurement-chart')).toHaveCount(0);
    await link(page, 'К замерам').click();
    await expect(page.getByText('Данные недоступны. Проверьте доступ и активность связи.')).toBeVisible();
    await link(page, 'Замеры').click();
    await expect(page.getByText('Пока нет замеров.')).toBeVisible();
    await page.goto(`${route}?clientId=personal`);
    await signIn(page, 'coach', tag);
    await expect(page.getByText('Данные недоступны. Проверьте доступ и активность связи.')).toBeVisible();
    await expect(page.getByText('Пока нет замеров.')).toHaveCount(0);
  });
});
