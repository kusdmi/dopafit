import { execFileSync } from 'node:child_process';
import { expect, test, type Locator } from '@playwright/test';

const origin = 'http://localhost:4193';
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const navigation = { name: 'Основные разделы' };

function disposableContact(scenario: string) {
  const tag = scenario + '-' + Date.now().toString(36);
  execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
  return `athlete-${tag}@dopafit.dev`;
}

function luminance(color: string) {
  const [r, g, b] = (color.match(/\d+/g) ?? []).slice(0, 3).map((channel) => {
    const c = Number(channel) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

async function actionContrast(action: Locator) {
  return action.evaluate((el) => {
    const label = el.querySelector('[dir=auto]');
    return [label ? getComputedStyle(label).color : '', getComputedStyle(el).backgroundColor];
  })
    .then(([fg, bg]) => {
      const a = luminance(fg!);
      const b = luminance(bg!);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
}

test.describe('Expo design system', () => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires disposable API and dev PWA preview');

  test('auth: no horizontal overflow, natural tab order, visible focus and theme switching', async ({ page }, info) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(`${origin}/workout/programs`);
    await expect(page.getByRole('heading', { name: 'Вход по паролю' })).toBeVisible();
    const email = page.getByRole('textbox', { name: 'Email', exact: true });
    await email.focus();
    await expect(email).toBeFocused();
    await expect(email).toHaveCSS('border-top-color', 'rgb(114, 45, 0)');
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('mvp-password')).toBeFocused();
    await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeDisabled();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      const title = page.getByRole('heading', { name: 'Вход по паролю' });
      await expect(title).toHaveCSS('color', colorScheme === 'light' ? 'rgb(33, 26, 21)' : 'rgb(246, 246, 247)');
      await expect(title).toHaveCSS('font-family', /Manrope700/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
      await page.screenshot({ path: info.outputPath(`auth-${colorScheme}.png`) });
    }
  });

  test('security check can retry loading and cancel without sending a sign-in', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let configReads = 0;
    let submitted = 0;
    await page.route('**/api/v1/auth/captcha-config', (route) => {
      configReads++;
      return route.fulfill({ json: { site_key: 'disposable-test-only' } });
    });
    await page.route('https://smartcaptcha.cloud.yandex.ru/captcha.js?*', (route) => route.abort());
    page.on('request', (request) => { if (request.url().endsWith('/auth/login')) submitted++; });
    await page.goto(`${origin}/workout/programs`);
    await page.getByTestId('mvp-contact').fill('client@dopafit.dev');
    await page.getByTestId('mvp-password').fill(password);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    const sheet = page.getByRole('heading', { name: 'Проверка безопасности' });
    await expect(sheet).toBeVisible();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: info.outputPath('security-dark.png') });
    await page.getByRole('button', { name: 'Повторить проверку' }).click();
    await expect.poll(() => configReads).toBe(2);
    await expect(sheet).toBeVisible();
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId('mvp-contact')).toHaveValue('client@dopafit.dev');
    await expect(page.getByTestId('mvp-password')).toHaveValue(password);
    expect(submitted).toBe(0);
  });

  test('rail/dock reflow, linked-action contrast and browser Back keep the same workspace', async ({ page }, info) => {
    const contact = disposableContact('rail');
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto(`${origin}/workout/home`);
    await page.getByTestId('mvp-contact').fill(contact);
    await page.getByTestId('mvp-password').fill(password);
    const summary = page.waitForResponse((response) => response.url().includes('/api/v1/analytics/dashboard?') && response.ok());
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await summary;
    const nav = page.getByRole('navigation', navigation);
    await expect(nav.getByRole('link', { name: 'Главная' })).toHaveAttribute('aria-current', 'page');
    const home = page.getByRole('heading', { level: 1, name: /^Добр/ });
    await expect(home).toBeVisible();
    await page.screenshot({ path: info.outputPath('home-desktop.png') });
    const programs = nav.getByRole('link', { name: 'Тренировка', exact: true });
    await programs.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/workout\/programs$/);
    const create = page.getByRole('link', { name: 'Создать программу' });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(create).toHaveCSS('background-color', 'rgb(255, 112, 3)');
      await expect.poll(() => actionContrast(create)).toBeGreaterThanOrEqual(4.5);
      const box = await create.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(48);
      await page.screenshot({ path: info.outputPath(`programs-desktop-${colorScheme}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 430 });
    const received = nav.getByRole('link', { name: 'Полученные', exact: true });
    await expect(received).not.toBeInViewport();
    await nav.hover();
    await page.mouse.wheel(0, 700);
    await expect(received).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('rail-short-dark.png') });
    for (const width of [800, 360]) {
      await page.setViewportSize({ width, height: 780 });
      await expect(programs).toHaveAttribute('aria-current', 'page');
      const dockWidth = Math.min(width - 32, 420);
      await expect.poll(async () => Math.round((await nav.boundingBox())?.x ?? 0)).toBe((width - dockWidth) / 2);
      await expect.poll(async () => Math.round((await nav.boundingBox())?.width ?? 0)).toBe(dockWidth);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const targets = nav.getByRole('link');
      await expect(targets).toHaveCount(5);
      for (const [index, name] of ['Главная', 'Замеры', 'Тренировка', 'Аналитика', 'Настройки'].entries()) {
        const target = targets.nth(index);
        await expect(target).toHaveAccessibleName(name);
        await expect(target.locator('svg')).toHaveCount(1);
        const box = await target.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(48);
        expect(box?.width).toBeGreaterThanOrEqual(48);
      }
      await page.screenshot({ path: info.outputPath(`programs-${width}-dark.png`) });
    }
    await page.goBack();
    await expect(home).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Главная' })).toHaveAttribute('aria-current', 'page');
  });

  test('home summary matches the phone layout and its controls open the account data', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const bench = '25ecbc5c-7db1-4539-a92f-edbaed77bb93';
    const press = 'ed85f596-6be2-4732-aeb5-0c931c0c38dc';
    const notice = { id: 'ae29e5f6-081d-4640-b054-897fe256363f', title: 'Тренировка запланирована',
      body: 'Программа доступна в календаре.', created_at: '2026-11-26T12:00:00Z', is_read: false, type: 'workout_reminder' };
    const exercises = [{ exercise_id: bench, exercise_name: 'Жим лёжа' }, { exercise_id: press, exercise_name: 'Жим гантелей' }];
    const points = (values: number[]) => values.map((value, index) => ({ date: `2026-11-${String(index * 4 + 1).padStart(2, '0')}`, value }));
    let empty = false;
    await page.route('**/api/v1/analytics/dashboard?**', (route) => {
      const query = new URL(route.request().url()).searchParams;
      const exercise = query.get('record_exercise_id') === press ? exercises[1] : exercises[0];
      return route.fulfill({ json: {
        full_name: 'Анна', month_workout_count: empty ? 0 : 8,
        personal_record: empty ? null : { ...exercise, weight: query.get('record_exercise_id') === press ? 32 : 85 },
        measurement_chart: { points: empty ? [] : points(query.get('measurement_parameter') === 'waist' ? [82, 80] : [72.6, 71.4]) },
        strength_chart: { points: empty ? [] : points([65, 67, 66, 74, 73, 80, 85]) },
        week: [{ date: '2026-11-26', has_personal_workout: true, has_client_workout: true }],
      } });
    });
    await page.route('**/api/v1/analytics/strength-exercises', (route) => route.fulfill({ json: { items: exercises } }));
    await page.route('**/api/v1/notifications?**', (route) => route.fulfill({
      json: { items: [notice], total: 1, unread: notice.is_read ? 0 : 1 },
    }));
    await page.route('**/api/v1/notifications/read-all', (route) => {
      notice.is_read = true;
      return route.fulfill({ json: { ok: true } });
    });
    const contact = disposableContact('home');
    await page.clock.setFixedTime(new Date('2026-11-26T13:00:00'));
    await page.goto(`${origin}/workout/home`);
    await page.getByTestId('mvp-contact').fill(contact);
    await page.getByTestId('mvp-password').fill(password);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    const chart = page.getByRole('img', { name: /Рабочий вес/ });
    await expect(chart).toBeVisible();
    await expect(page.getByText('71,4 кг', { exact: true })).toBeVisible();
    await expect(page.getByText('−1,2 кг за месяц', { exact: true })).toBeVisible();
    const today = page.getByRole('button', { name: /26 ноября.*сегодня.*личная тренировка.*с клиентами/ });
    await expect(today).toBeVisible();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.getByRole('heading', { level: 1, name: /^Добрый день/ })).toHaveCSS('color',
        colorScheme === 'light' ? 'rgb(33, 26, 21)' : 'rgb(246, 246, 247)');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await page.screenshot({ path: info.outputPath(`home-summary-${colorScheme}.png`) });
    }
    await page.getByRole('button', { name: 'Выбрать параметр замеров, Вес' }).click();
    await page.getByRole('button', { name: 'Талия', exact: true }).click();
    await expect(page.getByText('80 см', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Выбрать упражнение для личного рекорда' }).click();
    await page.getByRole('button', { name: 'Жим гантелей', exact: true }).click();
    await expect(page.getByText('32', { exact: true })).toBeVisible();
    await expect(page.getByText('Жим лёжа · рабочий вес за месяц')).toBeVisible();
    await page.getByRole('button', { name: 'Выбрать упражнение для силового прогресса' }).click();
    const strengthRequest = page.waitForRequest((request) => request.url().includes(`strength_exercise_id=${bench}`));
    await page.getByRole('button', { name: 'Жим лёжа', exact: true }).click();
    await strengthRequest;
    await expect(page.getByText('Жим лёжа · рабочий вес за месяц')).toBeVisible();
    await expect(page.getByText('32', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Уведомления, непрочитанных/ }).click();
    await expect(page.getByText(notice.title, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/workout\/notifications$/);
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.getByRole('heading', { level: 1, name: 'Уведомления' })).toHaveCSS('color',
        colorScheme === 'light' ? 'rgb(33, 26, 21)' : 'rgb(246, 246, 247)');
      await page.screenshot({ path: info.outputPath(`notifications-${colorScheme}.png`) });
    }
    await page.getByRole('button', { name: 'Отметить все прочитанными' }).click();
    await expect(page.getByRole('button', { name: 'Отметить все прочитанными' })).toHaveCount(0);
    notice.is_read = false;
    await page.getByRole('button', { name: 'Назад' }).click();
    await page.getByRole('button', { name: /^Уведомления/ }).click();
    await expect(page.getByRole('button', { name: 'Отметить прочитанным' })).toBeVisible();
    let queuedReads = 0;
    await page.route('**/api/v1/notifications/read', (route) => {
      expect(route.request().postDataJSON()).toEqual({ notification_ids: [notice.id] });
      queuedReads++;
      notice.is_read = true;
      return route.fulfill({ json: { ok: true } });
    });
    await page.context().setOffline(true);
    await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
    await page.getByRole('button', { name: 'Отметить прочитанным' }).click();
    await expect(page.getByText('Ожидает синхронизации')).toBeVisible();
    expect(queuedReads).toBe(0);
    await page.getByRole('button', { name: 'Назад' }).click();
    await expect(page).toHaveURL(/workout\/home$/);
    await page.context().setOffline(false);
    await expect.poll(() => queuedReads).toBe(1);
    await expect(page.getByRole('button', { name: 'Уведомления', exact: true })).toBeVisible();
    await today.click();
    await expect(page).toHaveURL(/client-calendar\?date=2026-11-26/);
    await expect(page.getByRole('heading', { name: 'Тренировки на 26 ноября' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('calendar-day-light.png') });
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.getByRole('heading', { level: 1, name: 'Календарь' })).toHaveCSS('color',
        colorScheme === 'light' ? 'rgb(33, 26, 21)' : 'rgb(246, 246, 247)');
      await page.screenshot({ path: info.outputPath(`calendar-${colorScheme}.png`) });
    }
    empty = true;
    await page.goBack();
    await expect(page.getByText('Данных для графика пока нет')).toBeVisible();
    await expect(page.getByText('0', { exact: true })).toBeVisible();
    await page.context().setOffline(true);
    await expect(page.getByTestId('mvp-network')).toHaveText('Без сети');
    await expect(page.getByText('0', { exact: true })).toBeVisible();
  });
});
