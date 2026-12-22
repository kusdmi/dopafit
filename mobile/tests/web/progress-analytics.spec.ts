import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import type { components } from '../../src/data/api/schema';
import { dateLabel } from '../../src/domain/measurements';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const stamp = Date.now().toString(36);
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const email = (role: string, tag: string) => role + '-' + tag + '@dopafit.dev';
const photo = { name: 'synthetic.png', mimeType: 'image/png', buffer: readFileSync('public/icons/icon-192.png') };
const humanDate = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
// Keep fixture calendar days in the browser's explicitly configured UTC zone.
const daysAgo = (days: number) => { const date = new Date(); date.setUTCDate(date.getUTCDate() - days); return date.toISOString().slice(0, 10); };

async function json<T>(pending: Promise<APIResponse>, status: number) {
  const response = await pending;
  expect(response.status()).toBe(status);
  return response.json() as Promise<T>;
}
async function auth(request: APIRequestContext, role: string, tag: string) {
  const result = await json<{ tokens: { access_token: string } }>(request.post(api + '/auth/login',
    { data: { contact: email(role, tag), password } }), 200);
  return { Authorization: 'Bearer ' + result.tokens.access_token };
}
async function signIn(page: Page, role: string, tag: string, route: string) {
  await page.goto(origin + '/workout/' + route);
  await page.getByLabel('Email', { exact: true }).fill(email(role, tag));
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button(page, 'Войти').click();
  await expect(page.getByRole('heading', { name: 'Аналитика прогресса' })).toBeVisible();
}
async function pickDate(page: Page, label: string, date: string) {
  await button(page, new RegExp('^' + label + ',')).click();
  await page.getByLabel('Дата (ГГГГ-ММ-ДД)', { exact: true }).fill(date);
  await button(page, 'Выбрать дату').click();
}

test.describe('Progress analytics against the disposable API', () => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires isolated API and dev PWA preview');
  test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });

  test('training program, day and catalog filters, metric comparison, point and linked-client scope', async ({ page, context, request }) => {
    test.setTimeout(75_000);
    const tag = stamp + '-charts';
    execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
    const [coach, athlete] = await Promise.all([auth(request, 'coach', tag), auth(request, 'athlete', tag)]);
    const catalog = await json<{ items: { id: string; name: string }[] }>(request.get(api + '/exercises?limit=1', { headers: coach }), 200);
    const exercise = catalog.items[0]!;
    const program = await json<components['schemas']['ProgramOut']>(request.post(api + '/programs', { headers: coach, data: {
      name: 'Силовая аналитика', kind: 'custom', days: ['День A', 'День Б'].map((name, position) => ({ name, position,
        slots: [{ position: 0, exercises: [{ exercise_id: exercise.id, variant_order: 0, sets: 2, reps: 8 }] }] })),
    } }), 201);
    const pending = await json<{ id: string }>(request.post(api + '/link-requests', { headers: coach, data: { query: email('athlete', tag) } }), 201);
    await json(request.post(api + '/link-requests/' + pending.id + '/accept', { headers: athlete }), 200);
    const card = (await json<{ trainer: { card_id: string } }>(request.get(api + '/clients/my-trainer', { headers: athlete }), 200)).trainer.card_id;
    async function perform(which: number, when: string, weight: number, clientId?: string) {
      const day = program.days[which]!;
      const slot = day.slots[0]!;
      const variant = slot.exercises[0]!;
      const now = clientId ? new Date().toISOString() : new Date(when + 'T00:00:00Z').toISOString();
      await json(request.post(api + '/workouts/sessions/sync', { headers: coach, data: {
        id: randomUUID(), ...(clientId && { client_id: clientId }),
        program_id: program.id, day_id: day.id, started_at: now, finished_at: now, local_date: when,
        exercises: [{ slot_id: slot.id, chosen_variant_id: variant.id, is_completed: true }],
        sets: [{ id: randomUUID(), slot_id: slot.id, variant_id: variant.id, weight, reps: 8, performed_at: now }],
      } }), 201);
    }
    await perform(0, daysAgo(2), 50);
    await perform(1, daysAgo(1), 70);
    await perform(0, daysAgo(0), 25, card);
    await signIn(page, 'coach', tag, 'analytics');

    const chart = page.getByTestId('training-chart-weight');
    await expect(button(page, 'Средний вес, кг. Точек: 2')).toBeVisible();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.getByRole('heading', { name: 'Аналитика прогресса' })).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.screenshot({ path: test.info().outputPath('training-dark.png') });
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.getByRole('heading', { name: 'Аналитика прогресса' })).toHaveCSS('color', 'rgb(33, 26, 21)');
    await page.screenshot({ path: test.info().outputPath('training-light.png') });
    await button(page, 'Программа, Все программы').click();
    await button(page, 'Силовая аналитика').click();
    await button(page, 'День, Все дни').click();
    await button(page, 'День A').click();
    await expect(button(page, 'Средний вес, кг. Точек: 1')).toBeVisible();
    await button(page, 'Средний вес, кг. Точек: 1').click();
    await expect(chart.getByTestId('training-chart-weight-point')).toContainText('50 кг');
    await button(page, 'Повторения').click();
    await button(page, 'Подходы').click();
    await expect(page.getByTestId('training-chart-reps')).toBeVisible();
    await expect(page.getByTestId('training-chart-sets')).toBeVisible();

    await button(page, 'По упражнению').click();
    await button(page, 'Упражнение, Все упражнения').click();
    const search = page.getByLabel('Поиск упражнения', { exact: true });
    await search.fill('gh-несуществующее-упражнение');
    await expect(page.getByText('Упражнения не найдены.')).toBeVisible();
    await search.fill(exercise.name);
    await button(page, exercise.name).click();
    await expect(button(page, 'Средний вес, кг. Точек: 2')).toBeVisible();
    await pickDate(page, 'С', '2020-01-01');
    await expect(page.getByText('Доступны последние 30 дней')).toBeVisible();
    await expect(button(page, 'Средний вес, кг. Точек: 2')).toBeVisible();

    await button(page, 'Клиенты').click();
    await button(page, 'Выбрать клиента').click();
    await button(page, 'Expo Athlete ' + tag).click();
    await expect(button(page, 'Средний вес, кг. Точек: 1')).toBeVisible();
    await button(page, 'Средний вес, кг. Точек: 1').click();
    await expect(chart.getByTestId('training-chart-weight-point')).toContainText('25 кг');
    await expect(link(page, 'История тренировок')).toHaveAttribute('href', new RegExp('clientId=' + card));
    await json(request.post(api + '/clients/' + card + '/unlink', { headers: athlete }), 200);
    expect((await request.get(api + '/analytics/workouts/series?client_id=' + card
      + '&date_from=' + daysAgo(2) + '&date_to=' + daysAgo(0), { headers: coach })).status()).toBe(404);
    await button(page, 'По упражнению').click();
    await button(page, 'Упражнение, Все упражнения').click();
    await button(page, exercise.name).click();
    await expect(page.getByText('Данные клиента недоступны', { exact: true })).toBeVisible();
    await expect(chart).toHaveCount(0);

    await button(page, 'Я').click();
    await context.setOffline(true);
    await expect(page.getByText('Графики тренировок доступны онлайн.')).toBeVisible();
    await link(page, 'История тренировок').click();
    await expect(page.getByText('Без сети доступна только история устройства.')).toBeVisible();
  });

  test('anthropometry charts and private before/after photos observe the server free window', async ({ page, context, request }) => {
    test.setTimeout(65_000);
    const tag = stamp + '-pics';
    execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
    const owner = await auth(request, 'athlete', tag);
    const old = '2025-03-01';
    const a = daysAgo(7);
    const b = daysAgo(2);
    for (const [date, weight] of [[old, 100], [a, 75], [b, 72]] as const) {
      const record = await json<{ id: string }>(request.post(api + '/measurements', { headers: owner, data: { date, weight, waist: weight + 3 } }), 201);
      await json(request.post(api + '/measurements/' + record.id + '/photos',
        { headers: owner, multipart: { kind: 'front', file: photo } }), 201);
    }
    const compare = api + '/analytics/photos/compare';
    expect((await request.get(compare + '?kind=front&first_date=' + old + '&second_date=' + b, { headers: owner })).status()).toBe(403);
    await signIn(page, 'athlete', tag, 'progress');
    await expect(page.getByText('Доступны последние 30 дней')).toBeVisible();
    await expect(button(page, 'График Вес. Точек: 2')).toBeVisible();
    await button(page, 'Талия').click();
    await expect(button(page, 'График Талия. Точек: 2')).toBeVisible();
    await button(page, 'Было, Выберите дату').click();
    await expect(button(page, humanDate(old))).toHaveCount(0);
    await button(page, humanDate(a)).click();
    await button(page, 'Стало, Выберите дату').click();
    const comparison = page.waitForResponse((response) => response.url().startsWith(compare) && response.ok());
    await button(page, humanDate(b)).click();
    await comparison;
    await expect(page.getByTestId('comparison-photo-first')).toBeVisible();
    await expect(page.getByTestId('comparison-photo-second')).toBeVisible();
    await expect(page.getByText(dateLabel(a) + ' — ' + dateLabel(b))).toBeVisible();
    await page.getByTestId('comparison-photo-first').scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('photo-comparison.png') });
    await button(page, 'Слева').click();
    await expect(page.getByText('Нет фото для этого ракурса')).toBeVisible();
    await expect(page.getByTestId('comparison-photo-first')).toHaveCount(0);
    await context.setOffline(true);
    await expect(page.getByText(/Без сети история, замеры и фотографии/)).toBeVisible();
    await expect(page.getByTestId('measurement-chart')).toHaveCount(0);
  });
});
