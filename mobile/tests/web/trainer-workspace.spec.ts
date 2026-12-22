import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import type { components } from '../../src/data/api/schema';
import type { Program, ProgramCreate, ProgramList } from '../../src/data/api/types';
import { localDate } from '../../src/domain/measurements';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const stamp = Date.now().toString(36);
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const email = (role: string, tag: string) => `${role}-${tag}@dopafit.dev`;
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const link = (p: Page, name: string) => p.getByRole('link', { name, exact: true });
const month = `${api}/calendar/month?*`;
const series = `${api}/analytics/workouts/series?*`;
const workspace = `${origin}/workout/trainer`;
const name = (tag: string) => `Expo Athlete ${tag}`;
const overview = (p: Page) => p.getByTestId('trainer-client-overview');
const events = (p: Page) => p.getByTestId(/^trainer-event-[0-9a-f-]{36}$/);
const date = (months: number) => { const now = new Date(); return localDate(new Date(now.getFullYear(), now.getMonth() + months, 5)); };
const plan: ProgramCreate = { name: 'План кабинета', kind: 'custom', days: [{ name: 'День 1', position: 0,
  slots: [{ position: 0, exercises: [{ custom_name: 'Жим', variant_order: 0, reps: 8, sets: 2 }] }] }] };

type Headers = { Authorization: string };
async function body<T>(promise: Promise<APIResponse>, status = 200): Promise<T> {
  const response = await promise;
  expect(response.status()).toBe(status);
  return response.json();
}
async function seed(req: APIRequestContext, suffix: string, linkMode: 'outgoing' | 'incoming' | 'confirmed' = 'confirmed') {
  const tag = `ws-${stamp}-${suffix}`;
  execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
  async function auth(role: string): Promise<Headers> {
    const { tokens } = await body<{ tokens: { access_token: string } }>(req.post(`${api}/auth/login`, { data: { contact: email(role, tag), password } }));
    return { Authorization: `Bearer ${tokens.access_token}` };
  }
  const [coach, athlete, other] = await Promise.all([auth('coach'), auth('athlete'), auth('other')]);
  const { id: pending } = await body<{ id: string }>(req.post(`${api}/link-requests`, { headers: linkMode === 'incoming' ? athlete : coach,
    data: { query: email(linkMode === 'incoming' ? 'coach' : 'athlete', tag) } }), 201);
  if (linkMode === 'confirmed') await body(req.post(`${api}/link-requests/${pending}/accept`, { headers: athlete }));
  return { tag, coach, athlete, other, pending, cardId: linkMode === 'confirmed' ? await card(req, athlete) : '' };
}
async function card(req: APIRequestContext, headers: Headers) {
  const { trainer } = await body<{ trainer: components['schemas']['MyTrainerOut'] | null }>(req.get(`${api}/clients/my-trainer`, { headers }));
  return trainer!.card_id;
}
async function login(page: Page, role: string, tag: string) {
  await page.getByLabel('Email', { exact: true }).fill(email(role, tag));
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button(page, 'Войти').click();
  if (page.url().endsWith('/trainer-calendar')) await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible();
  else await expect(page.getByLabel('Пароль', { exact: true })).toHaveCount(0);
}
async function holdRead(page: Page, url: string) {
  let release!: () => void;
  let status: number | undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(url, async (route) => {
    const response = await route.fetch();
    status = response.status();
    await held;
    await route.fulfill({ response }).catch(() => undefined); // permit can abort on logout/foreground
  }, { times: 1 });
  return { wait: () => expect.poll(() => status).toBe(200), release };
}
async function resume(page: Page) {
  await page.evaluate(() => {
    for (const value of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
}

test.describe('Trainer workspace against the disposable API', () => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev PWA preview');

  test('creates, edits, archives and restores a managed client in both themes', async ({ page, context, request }, info) => {
    const { tag, coach } = await seed(request, 'managed');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(workspace);
    await login(page, 'coach', tag);
    const roster = page.getByTestId('clients-summary');
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(roster).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Клиенты', exact: true }).first()).toHaveCSS('color',
        colorScheme === 'dark' ? 'rgb(246, 246, 247)' : 'rgb(33, 26, 21)');
      await expect(page.getByTestId('nav-account').locator('..')).toHaveCSS('background-color',
        colorScheme === 'dark' ? 'rgb(25, 27, 31)' : 'rgb(255, 255, 255)');
      await page.screenshot({ path: info.outputPath(`roster-${colorScheme}.png`) });
    }
    await link(page, 'Добавить клиента').click();
    await expect(button(page, 'Создать профиль')).toBeDisabled();
    await page.getByLabel('Имя клиента').fill('Локальный клиент');
    await page.getByLabel('Телефон клиента (+код)').fill('123');
    await page.getByLabel('Ограничения по здоровью').fill('Без прыжков');
    await expect(page.getByText('Введите телефон с кодом страны.')).toBeVisible();
    await page.getByLabel('Телефон клиента (+код)').fill('+7 900 000-14-23');
    await page.getByLabel('Заметка тренера').fill('Проверить технику');
    await button(page, 'Создать профиль').click();
    await expect(page.getByText('Профиль клиента создан')).toBeVisible();
    await link(page, 'Открыть карточку').click();
    await expect(overview(page)).toContainText('Локальный клиент');
    await expect(page.getByText('Без прыжков')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Замеры клиента' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('managed-card.png') });
    await button(page, 'Редактировать карточку').click();
    await page.getByLabel('Имя клиента').fill('Клиент без аккаунта');
    await button(page, 'Сохранить карточку').click();
    await expect(overview(page)).toContainText('Клиент без аккаунта');
    await button(page, 'Архивировать карточку').click();
    await button(page, 'Отмена').click();
    await expect(overview(page)).toContainText('Активен');
    await button(page, 'Архивировать карточку').click();
    await button(page, 'Подтвердить архивацию').click();
    await expect(overview(page)).toContainText('В архиве');
    await expect(link(page, 'Замеры клиента')).toHaveCount(0);
    await button(page, 'Восстановить из архива').click();
    await button(page, 'Подтвердить восстановление').click();
    await expect(overview(page)).toContainText('Активен');
    await context.setOffline(true);
    await expect(overview(page)).toHaveCount(0);
    await expect(page.getByText('Вы без сети')).toBeVisible();
    await context.setOffline(false);
    await expect(overview(page)).toContainText('Клиент без аккаунта');
    const list = await body<components['schemas']['ClientsListOut']>(request.get(`${api}/clients`, { headers: coach }));
    expect(list.items).toContainEqual(expect.objectContaining({ display_name: 'Клиент без аккаунта', client_user_id: null, status: 'active' }));
  });

  test('opens the actual invitation from a notification and handles cancellation', async ({ page, request }) => {
    const { tag, coach, pending } = await seed(request, 'notice', 'outgoing');
    await page.goto(`${origin}/workout/notifications`);
    await login(page, 'athlete', tag);
    await button(page, 'Посмотреть приглашение').click();
    await expect(page).toHaveURL(new RegExp(`requestId=${pending}`));
    const row = page.getByTestId(`link-request-${pending}`);
    await expect(row).toContainText('Из уведомления');
    await expect(row).toContainText(`Expo Coach ${tag}`);
    expect((await request.delete(`${api}/link-requests/${pending}`, { headers: coach })).status()).toBe(204);
    await resume(page);
    await expect(page.getByText('Заявка недоступна')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Принять' })).toHaveCount(0);
    await expect(page.getByText(`Expo Coach ${tag}`)).toHaveCount(0);
  });

  test('shows the server quota for managed clients without losing the form', async ({ page, request }) => {
    const { tag, coach } = await seed(request, 'quota');
    const subscription = await body<components['schemas']['SubscriptionStatusOut']>(request.get(`${api}/subscriptions/status`, { headers: coach }));
    const { limits, usage } = subscription.entitlements!;
    const remaining = Math.min(limits.managed_clients - usage.managed_clients, limits.clients - usage.clients);
    expect(remaining).toBeGreaterThan(0);
    for (let i = 0; i < remaining; i++) {
      await body(request.post(`${api}/clients`, { headers: coach, data: { display_name: `Quota fixture ${i + 1}` } }), 201);
    }
    await page.goto(`${workspace}-client?clientId=new`);
    await login(page, 'coach', tag);
    await page.getByLabel('Имя клиента').fill('Новый клиент');
    await button(page, 'Создать профиль').click();
    await expect(page.getByText('Достигнут лимит клиентов', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Имя клиента')).toHaveValue('Новый клиент');
    await expect(link(page, 'Посмотреть Premium')).toHaveAttribute('href', '/workout/account?section=Premium');
  });

  test('confirms pending links; displays server workout results and measurements; assigns but cannot list client copies', async ({ page, request }) => {
    const pair = await seed(request, 'client', 'incoming');
    const { tag, coach, athlete, pending } = pair;
    const source = await body<Program>(request.post(`${api}/programs`, { headers: coach, data: plan }), 201);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/workout/connections`);
    await login(page, 'coach', tag);
    const title = page.getByRole('heading', { name: 'Клиенты', exact: true }).first();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(title).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(title).toHaveCSS('color', 'rgb(33, 26, 21)');
    await expect(page.getByText('Пока нет клиентов')).toBeVisible();
    await link(page, 'Запросы').click();
    const row = page.getByTestId(`link-request-${pending}`);
    await expect(row).toContainText(name(tag));
    await expect(link(page, 'Назначить программу')).toHaveCount(0);
    await row.getByRole('button', { name: 'Принять' }).click();
    await expect(row).toContainText('Принят');
    await expect(row).not.toContainText(name(tag));
    await link(page, 'Мои клиенты').click();
    const cardId = await card(request, athlete);
    const confirmed = page.getByTestId(`trainer-client-${cardId}`);
    await expect(confirmed).toContainText(name(tag));
    const day = source.days[0]!, slot = day.slots[0]!, variant = slot.exercises[0]!;
    const now = new Date().toISOString();
    const today = localDate();
    const sessionId = randomUUID();
    await body(request.post(`${api}/workouts/sessions/sync`, { headers: coach, data: { id: sessionId, client_id: cardId,
      program_id: source.id, day_id: day.id, started_at: now, finished_at: now, local_date: today,
      exercises: [{ slot_id: slot.id, chosen_variant_id: variant.id, is_completed: true }],
      sets: [{ id: randomUUID(), slot_id: slot.id, variant_id: variant.id, weight: 61, reps: 8, performed_at: now }],
    } }), 201);
    const measurement = await body<{ id: string }>(request.post(`${api}/measurements`, { headers: athlete, data: { date: today, weight: 76 } }), 201);
    const prior = new Date(); prior.setDate(prior.getDate() - 1);
    await body(request.post(`${api}/measurements`, { headers: athlete, data: { date: localDate(prior), weight: 78 } }), 201);
    await confirmed.click();
    await expect(overview(page)).toContainText(name(tag));
    await expect(page.getByTestId(`trainer-workout-day-${today}`)).toContainText('Средний вес: 61 кг');
    await link(page, 'Назначить программу').click();
    await button(page, plan.name).click();
    await button(page, 'Назначить копию').click();
    await expect(page.getByTestId('connections-result')).toContainText('Программа назначена');
    const copies = await body<ProgramList>(request.get(`${api}/programs?standard=false`, { headers: athlete }));
    const copy = copies.find((p) => p.name === plan.name && p.is_received)!;
    expect(copy?.id).toBeTruthy();
    expect((await request.get(`${api}/programs/${copy.id}`, { headers: coach })).status()).toBe(404);
    expect((await body<ProgramList>(request.get(`${api}/programs?standard=false`, { headers: coach })))
      .map((p) => p.id)).not.toContain(copy.id);
    await link(page, 'К карточке клиента').click();
    await link(page, 'Замеры клиента').click();
    const measurementRow = page.getByTestId(`measurement-row-${measurement.id}`);
    await expect(measurementRow.getByLabel('Вес: 76 кг', { exact: true })).toBeVisible();
    await measurementRow.getByRole('button', { name: 'Открыть замер' }).click();
    await expect(measurementRow.getByRole('button', { name: 'Изменить замер' })).toBeVisible();
    await expect(measurementRow.getByRole('button', { name: 'Удалить замер' })).toHaveCount(0);
    await link(page, 'Открыть динамику').click();
    await expect(page.getByTestId('measurement-delta')).toContainText('-2 кг');
    await expect(page.getByTestId('measurement-chart')).toBeVisible();
  });

  test('reads and mutates server calendar; rereads after a lost create response without replay', async ({ page, request }) => {
    const { tag, coach, cardId, other } = await seed(request, 'calendar');
    const source = await body<Program>(request.post(`${api}/programs`, { headers: coach, data: plan }), 201);
    await page.goto(`${workspace}-calendar`);
    await login(page, 'coach', tag);
    await expect(page.getByText('Запланировано ещё 0')).toBeVisible();
    await button(page, 'Следующий месяц').click();
    await button(page, 'Записать клиента').click();
    await page.getByTestId('trainer-event-date').fill(date(1));
    await page.getByTestId('trainer-event-time').fill('19:15');
    await page.getByTestId(`trainer-event-client-${cardId}`).click();
    await button(page, 'Выбрать программу').click();
    await button(page, source.name).click();
    let posts = 0;
    await page.route(`${api}/calendar/events`, async (route) => {
      posts++;
      expect((await route.fetch()).status()).toBe(201);
      await route.abort('failed');
    });
    await button(page, 'Записать').click();
    await expect(page.getByTestId('trainer-calendar-notice')).toContainText('Результат не подтверждён');
    await expect(events(page)).toHaveCount(1);
    expect(posts).toBe(1);
    const eventId = (await events(page).getAttribute('data-testid'))!.slice('trainer-event-'.length);
    await events(page).click();
    const details = page.getByTestId('trainer-calendar-detail');
    await expect(details).toContainText(name(tag));
    await expect(details).toContainText(source.name);
    expect((await request.delete(`${api}/calendar/events/${eventId}`, { headers: other })).status()).toBe(404);
    await button(page, 'Перенести').click();
    await page.getByTestId('trainer-event-date').fill(date(2));
    await page.getByTestId('trainer-event-time').fill('20:30');
    await button(page, 'Сохранить изменения').click();
    await expect(page.getByText('20:30', { exact: true })).toBeVisible();
    await events(page).click();
    await expect(details).toContainText(name(tag));
    await button(page, 'Отменить').click();
    await button(page, 'Подтвердить отмену').click();
    await expect(page.getByText('Отменено', { exact: true })).toBeVisible();
    await button(page, 'Закрыть').click();
    await button(page, 'Предыдущий месяц').click();
    await expect(page.getByText('Запланировано ещё 0')).toBeVisible();
    const period = date(2);
    const persisted = await body<components['schemas']['CalendarMonthOut']>(request.get(`${api}/calendar/month?year=${period.slice(0, 4)}&month=${Number(period.slice(5, 7))}`, { headers: coach }));
    expect(persisted.events).toMatchObject([{ id: eventId, date: period, status: 'cancelled', clients: [{ client_id: cardId }] }]);
  });

  test('drops revoked attendee data from delayed reads while preserving the owner’s calendar history', async ({ page, browser, request }) => {
    const { tag, coach, athlete, other, cardId } = await seed(request, 'revoke');
    const source = await body<Program>(request.post(`${api}/programs`, { headers: coach, data: plan }), 201);
    const today = new Date().toISOString().slice(0, 10);
    const event = await body<components['schemas']['EventOut']>(request.post(`${api}/calendar/events`, { headers: coach,
      data: { date: today, time: '19:00', client_ids: [cardId] } }), 201);
    const filter = `client_id=${cardId}&date_from=${today}&date_to=${today}`;
    const url = `${api}/analytics/workouts/series?${filter}`;
    expect((await request.get(url, { headers: other })).status()).toBe(404);
    await page.goto(`${workspace}-client?clientId=${cardId}`);
    await login(page, 'coach', tag);
    await expect(overview(page)).toContainText(name(tag));
    const calendarPage = await browser.newPage();
    await calendarPage.goto(`${workspace}-calendar`);
    await login(calendarPage, 'coach', tag);
    await calendarPage.getByTestId('calendar-day-' + today).click();
    await expect(events(calendarPage)).toHaveCount(1);
    await button(calendarPage, 'Закрыть').click();
    const calendarRead = await holdRead(calendarPage, month);
    await calendarPage.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const read = await holdRead(page, series);
    await resume(page);
    try {
      await Promise.all([read.wait(), calendarRead.wait()]);
      await body(request.post(`${api}/clients/${cardId}/unlink`, { headers: athlete }));
      expect((await request.get(url, { headers: coach })).status()).toBe(404);
      expect((await request.get(`${api}/measurements?client_id=${cardId}`, { headers: coach })).status()).toBe(404);
      expect((await request.post(`${api}/programs/${source.id}/share`, { headers: coach, data: { client_id: cardId } })).status()).toBe(404);
      expect((await request.get(`${api}/clients/${cardId}`, { headers: coach })).status()).toBe(404);
      expect((await request.put(`${api}/calendar/events/${event.id}`, { headers: coach, data: { time: '20:00' } })).status()).toBe(404);
    } finally { read.release(); calendarRead.release(); }
    await calendarPage.getByTestId('calendar-day-' + today).click();
    await expect(calendarPage.getByText('19:00', { exact: true })).toBeVisible();
    await events(calendarPage).click();
    await expect(calendarPage.getByTestId('trainer-calendar-detail')).toContainText('Данные участников недоступны.');
    await expect(calendarPage.getByText(name(tag), { exact: false })).toHaveCount(0);
    await expect(button(calendarPage, 'Перенести')).toHaveCount(0);
    await calendarPage.close();
    await expect(page.getByText('Связь завершена')).toBeVisible();
    await expect(overview(page)).toHaveCount(0);
    await expect(link(page, 'Назначить программу')).toHaveCount(0);
    await button(page, 'Назад').click();
    await expect(page.getByText('Бывшие клиенты')).toBeVisible();
    const monthPath = `${api}/calendar/month?year=${today.slice(0, 4)}&month=${Number(today.slice(5, 7))}`;
    const raw = await body<components['schemas']['CalendarMonthOut']>(request.get(monthPath, { headers: coach }));
    expect(raw.events).toMatchObject([{ id: event.id, date: today, status: 'planned', type: 'with_clients', clients: [] }]);
    expect((await body<components['schemas']['CalendarMonthOut']>(request.get(monthPath, { headers: athlete }))).events).toEqual([]);
    await link(page, 'Календарь тренера').click();
    await page.getByTestId('calendar-day-' + today).click();
    await events(page).click();
    await button(page, 'Отменить').click();
    await button(page, 'Подтвердить отмену').click();
    await expect(page.getByText('Отменено', { exact: true })).toBeVisible();
  });

  test('refresh and foreground revoke, and account switch/offline never restore old data', async ({ page, context, request }) => {
    const { tag, athlete, cardId } = await seed(request, 'owner');
    const second = await seed(request, 'foreign', 'outgoing');
    await page.goto(`${workspace}-client?clientId=${cardId}`);
    await login(page, 'coach', tag);
    await expect(overview(page)).toContainText(name(tag));
    await context.setOffline(true);
    await expect(overview(page)).toHaveCount(0);
    await expect(page.getByText('Без сети данные кабинета недоступны.', { exact: false })).toBeVisible();
    await context.setOffline(false);
    await expect(overview(page)).toContainText(name(tag));
    await body(request.post(`${api}/clients/${cardId}/unlink`, { headers: athlete }));
    await resume(page);
    await expect(page.getByText('Связь завершена')).toBeVisible();
    await expect(overview(page)).toHaveCount(0);
    await page.getByTestId('nav-account').click();
    await link(page, 'Мои клиенты').click();
    await expect(page.getByText('Бывшие клиенты')).toBeVisible();
    const oldList = await holdRead(page, `${api}/clients`);
    await resume(page);
    try {
      await oldList.wait();
      await page.getByTestId('nav-account').click();
      await button(page, 'Выйти').click();
      await page.getByTestId('settings-confirm-logout').click();
      await page.goto(workspace);
      await login(page, 'coach', second.tag);
      await expect(page.getByText('Пока нет клиентов')).toBeVisible();
      await link(page, 'Запросы').click();
      await expect(page.getByTestId(`link-request-${second.pending}`)).toContainText('Исходящий запрос');
      await link(page, 'Мои клиенты').click();
    } finally { oldList.release(); }
    await expect(page.getByText(name(tag))).toHaveCount(0);
    await expect(overview(page)).toHaveCount(0);
    const failMonth = (route: import('@playwright/test').Route) => route.abort('failed');
    // Initial mount and a foreground refresh can both request the current month.
    // Hold the outage until an explicit retry rather than racing the two reads.
    await page.route(month, failMonth);
    await link(page, 'Календарь тренера').click();
    await expect(page.getByText('Не удалось получить данные с сервера. Обновите экран.')).toBeVisible();
    await expect(button(page, 'Записать клиента')).toHaveCount(0);
    await page.unroute(month, failMonth);
    await button(page, 'Повторить').click();
    await expect(page.getByText('Запланировано ещё 0')).toBeVisible();
  });
});
