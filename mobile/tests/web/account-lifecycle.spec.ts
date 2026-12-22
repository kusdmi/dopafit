import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const requiresCaptcha = process.env.WORKOUT_TEST_REQUIRE_CAPTCHA === '1';
const enabled = process.env.WORKOUT_API_INTEGRATION === '1';
const tag = `web516-${Date.now().toString(36)}`;
const email = (label: string) => `${label}-${tag}@dopafit.dev`;
const path = '/workout/programs';
const open = (p: Page) => p.goto(origin + path);
const button = (p: Page, name: string | RegExp) => p.getByRole('button', { name, exact: true });
const heading = (p: Page, name: string) => p.getByRole('heading', { name, exact: true });
const nav = (p: Page) => p.getByRole('navigation', { name: 'Основные разделы' });
const response = (p: Page, endpoint: string) => p.waitForResponse((r) => r.url() === `${api}/${endpoint}` && r.request().method() === 'POST');

async function registration(p: Page, contact: string, role = 'client') {
  if (!await button(p, 'Регистрация').isVisible()) await button(p, 'Назад').click();
  await button(p, 'Регистрация').click();
  if (role === 'trainer') await p.getByRole('radio', { name: 'Тренер' }).click();
  await p.getByTestId('account-name').fill('Expo New Account');
  await p.getByTestId('account-email').fill(contact);
}
async function verify(p: Page, code = '000000', id = 'account-code') {
  await p.getByTestId(id).fill(code);
}
async function recovery(p: Page, contact: string) {
  if (await button(p, 'Регистрация').isVisible()) await button(p, 'Войти').click();
  const passwordMode = button(p, 'Войти по паролю');
  if (await passwordMode.isVisible()) await passwordMode.click();
  await button(p, 'Забыли пароль?').click();
  await p.getByTestId('account-email').fill(contact);
}
async function fillOnboarding(p: Page) {
  await p.getByRole('radio', { name: 'Женский' }).click();
  await p.getByTestId('onboarding-birth').fill('1990-01-31');
  await p.getByTestId('onboarding-height').fill('175');
  await p.getByTestId('onboarding-weight').fill('75,5');
}
async function signIn(p: Page, contact: string, secret = password) {
  await p.getByTestId('mvp-contact').fill(contact);
  await p.getByTestId('mvp-password').fill(secret);
  await button(p, 'Войти').click();
}
function fixtureSql(text: string) {
  expect(execFileSync('docker', ['port', 'dopafit-mobile-finish-api', '8000/tcp'], { encoding: 'utf8' }).trim()).toBe('127.0.0.1:8114');
  execFileSync('docker', ['exec', 'dopafit-mobile-finish-db', 'psql', '-qX', '-v', 'ON_ERROR_STOP=1', '-U', 'dopafit',
    '-d', 'dopafit_mobile_e2e', '-c', text]);
}
function selection(page: Page) {
  return page.evaluate(() => new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
    const open = indexedDB.open('dopafit-read-models');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('entries').objectStore('entries').get('selection');
      read.onsuccess = () => { db.close(); resolve(read.result?.owner); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  }));
}

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
test.describe('Account lifecycle / real isolated API', () => {
  test.skip(!enabled || requiresCaptcha, 'Requires isolated API without CAPTCHA');

  test('invitation link survives the guest handoff and is applied only to registration', async ({ page, request }) => {
    const referrer = email('referrer');
    const created = await request.post(api + '/auth/register', { data: { email: referrer, full_name: 'Expo Referrer', role: 'client', personal_data_consent: true } });
    expect(created.status()).toBe(201);
    const verified = await request.post(api + '/auth/register/verify', { data: { email: referrer, code: '000000' } });
    expect(verified.status()).toBe(200);
    const { tokens } = await verified.json();
    const headers = { Authorization: 'Bearer ' + tokens.access_token };
    const invitation = await (await request.get(api + '/referrals/me', { headers })).json();
    // The real invitation path from the API, opened on the harness origin.
    await page.goto('http://localhost:4191' + new URL(invitation.link).pathname);
    const field = page.getByLabel('Код приглашения', { exact: true });
    await expect(field).toHaveValue(invitation.code);
    await button(page, 'Назад').click();
    await expect(heading(page, 'Вход по паролю')).toBeVisible();
    await button(page, 'Назад').click();
    await button(page, 'Регистрация').click();
    await expect(field).toHaveValue(invitation.code);
    await page.reload();
    await expect(field).toHaveValue(invitation.code);
    await page.getByTestId('account-name').fill('Expo Invited');
    await page.getByTestId('account-email').fill(email('invited'));
    const registration = response(page, 'auth/register');
    await button(page, 'Далее').click();
    expect((await registration).status()).toBe(201);
    expect((await registration).request().postDataJSON()).toMatchObject({ email: email('invited'), invite_code: invitation.code });
    await verify(page);
    await expect(heading(page, 'Расскажите о себе')).toBeVisible();
    await expect(page).not.toHaveURL(/invite=/);
    expect(await (await request.get(api + '/referrals/me', { headers })).json()).toMatchObject({ invited_count: invitation.invited_count + 1 });
  });

  for (const role of ['client', 'trainer'] as const) {
    test(`register ${role}, verify /me barrier, onboard and restore`, async ({ page, request }) => {
      test.setTimeout(70_000);
      await open(page);
      await registration(page, email(role), role);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(heading(page, 'Создайте аккаунт')).toHaveCSS('color', 'rgb(246, 246, 247)');
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(heading(page, 'Создайте аккаунт')).toHaveCSS('color', 'rgb(33, 26, 21)');
      await page.getByTestId('account-email').fill('not-an-email');
      await expect(button(page, 'Далее')).toBeDisabled();
      await page.getByTestId('account-email').fill(email(role));
      const created = response(page, 'auth/register');
      await button(page, 'Далее').dblclick();
      expect((await created).status()).toBe(201);
      await expect(heading(page, 'Подтвердите email')).toBeVisible();
      await expect(nav(page)).toHaveCount(0);
      expect(await selection(page)).toBeUndefined();

      let allow!: () => void;
      let didVerify!: (status: number) => void;
      const verified = new Promise<number>((resolve) => { didVerify = resolve; });
      const barrier = new Promise<void>((resolve) => { allow = resolve; });
      await page.route(`${api}/users/me`, async (route) => {
        const result = await route.fetch();
        expect(await result.json()).toMatchObject({ onboarding_completed: false });
        didVerify(result.status());
        await barrier;
        await route.fulfill({ response: result });
      }, { times: 1 });
      const verifiedRegistration = response(page, 'auth/register/verify');
      await verify(page);
      try {
        expect(await verified).toBe(200);
        await expect(nav(page)).toHaveCount(0);
        expect(await selection(page)).toBeUndefined();
      } finally { allow(); }
      await expect(heading(page, 'Расскажите о себе')).toBeVisible();
      await expect(nav(page)).toHaveCount(0);
      expect(await selection(page)).toMatchObject({ onboardingPending: true });

      if (role === 'trainer') {
        // This ordinary server PATCH makes the visible profile look complete
        // without saving onboarding. The server must still gate a fresh login.
        const { tokens } = await (await verifiedRegistration).json();
        const headers = { Authorization: `Bearer ${tokens.access_token}` };
        expect((await request.patch(`${api}/users/me`, { headers, data: { birth_date: '1990-01-31', gender: 'female', onboarding_completed: true } })).status()).toBe(200);
        expect(await (await request.get(`${api}/measurements`, { headers })).json()).toMatchObject({ items: [] });
        // Web credentials must not survive even a hard reload during onboarding.
        await page.reload();
        await expect(heading(page, 'Вход по паролю')).toBeVisible();
        await expect(button(page, 'Открыть сохранённые данные')).toHaveCount(0);
        await button(page, 'Выйти').click(); // remove the local marker entirely
        await expect.poll(() => selection(page)).toBeUndefined();
        await button(page, 'Войти по коду').click();
        await page.getByTestId('mvp-contact').fill(email(role));
        await button(page, 'Получить код').click();
        await verify(page, '000000', 'mvp-code');
        await expect(heading(page, 'Расскажите о себе')).toBeVisible();
        await expect(page.getByTestId('onboarding-birth')).toHaveValue('1990-01-31');
        await expect(nav(page)).toHaveCount(0);
      }
      await page.getByRole('radio', { name: 'Женский' }).click();
      await page.getByTestId('onboarding-birth').fill('1990-02-31');
      await page.getByTestId('onboarding-height').fill('175');
      await page.getByTestId('onboarding-weight').fill('75,5');
      await expect(button(page, role === 'trainer' ? 'Продолжить' : 'Завершить')).toBeDisabled();
      await page.getByTestId('onboarding-birth').fill('1990-01-31');
      if (role === 'trainer') {
        await button(page, 'Продолжить').click();
        await expect(heading(page, 'Клиенты в месяц')).toBeVisible();
        await page.getByTestId('onboarding-clients').fill('17');
      }
      else await expect(page.getByTestId('onboarding-clients')).toHaveCount(0);
      // Drop the trainer's committed POST response. Only a follow-up /me may open Workout.
      let posts = 0;
      page.on('request', (r) => { if (r.url() === `${api}/users/me/onboarding` && r.method() === 'POST') posts++; });
      if (role === 'trainer') await page.route(`${api}/users/me/onboarding`, async (route) => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort();
      }, { times: 1 });
      const checked = page.waitForResponse((r) => r.url() === `${api}/users/me` && r.request().method() === 'GET');
      await button(page, 'Завершить').click();
      const reply = await checked;
      expect(reply.status()).toBe(200);
      expect(await reply.json()).toMatchObject({ onboarding_completed: true, user: { role, email_verified: true }, profile: {
        gender: 'female', birth_date: '1990-01-31', clients_per_month: role === 'trainer' ? 17 : null,
      } });
      await expect(nav(page)).toBeVisible();
      expect(posts).toBe(1);
      expect((await selection(page))?.onboardingPending).toBeUndefined();
      // Exercise the server-written baseline through the existing measurements API.
      const measurement = await request.get(`${api}/measurements`, { headers: { Authorization: (await reply.request().allHeaders()).authorization } });
      expect(measurement.status()).toBe(200);
      expect(await measurement.json()).toMatchObject({ items: [{ height: 175, weight: 75.5 }] });
      if (role === 'client') {
        const link = (name: string) => page.getByRole('link', { name, exact: true });
        await link('Создать программу').click();
        await page.getByTestId('editor-name').fill('Первая программа');
        await button(page, 'Добавить день').click();
        await page.getByTestId('editor-day-name').fill('Первый день');
        await button(page, 'Добавить упражнение').click();
        await button(page, 'Выбрать упражнение').click();
        await page.getByTestId('editor-exercise-search').fill('Выпады');
        await button(page, 'Выпады').click();
        await button(page, 'Сохранить программу').click();
        await expect(page.getByTestId('editor-saved')).toBeVisible();
        await link('Тренировка').click();
        const program = page.getByTestId(/^mvp-program-/).filter({ hasText: 'Первая программа' });
        await program.getByRole('button', { name: 'Скачать', exact: true }).click();
        await program.getByRole('link', { name: 'Открыть программу' }).click();
        await button(page, 'Первый день · 1 упр.').click();
        await button(page, 'Начать тренировку').click();
        await page.getByLabel('Повторы').fill('8');
        await page.getByLabel('Вес, кг').fill('10');
        await button(page, 'Записать подход').click();
        await expect(page.getByTestId('mvp-performed-set')).toHaveCount(1);
        await button(page, 'Завершить тренировку').click();
        await button(page, 'Завершить с записанными подходами').click();
        await expect(page.getByTestId('mvp-delivery')).toContainText('Подтверждено сервером');
        await link('Тренировка').click();
      }
      await page.reload();
      await expect(heading(page, 'Вход по паролю')).toBeVisible();
      await expect(nav(page)).toHaveCount(0);
      await button(page, 'Открыть сохранённые данные').click();
      await expect(nav(page)).toBeVisible();
    });
  }

  test('first launch persists and password registration leads to email confirmation', async ({ page }, info) => {
    await page.goto(origin);
    const intro = heading(page, 'Твоё тело — твоя крепость.');
    await expect(intro).toBeVisible();
    await expect(nav(page)).toHaveCount(0);
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(intro).toHaveCSS('color', colorScheme === 'dark' ? 'rgb(246, 246, 247)' : 'rgb(33, 26, 21)');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await page.screenshot({ path: info.outputPath('first-launch-' + colorScheme + '.png') });
    }
    await button(page, 'Далее').click();
    await expect(page.getByRole('img', { name: 'DopaFit' })).toBeVisible();
    await page.reload();
    await expect(button(page, 'Регистрация')).toBeVisible();
    await expect(intro).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('welcome-light.png') });
    await button(page, 'Войти').click();
    await expect(heading(page, 'Вход в DopaFit')).toBeVisible();
    await expect(page.getByTestId('mvp-password')).toHaveCount(0);
    await button(page, 'Войти по паролю').click();
    await expect(heading(page, 'Вход по паролю')).toBeVisible();
    await button(page, 'Назад').click();
    await button(page, 'Регистрация').click();
    await expect(heading(page, 'Создайте аккаунт')).toBeVisible();
    for (const obsolete of ['Продолжить подтверждение', 'Вернуться ко входу', 'Согласен на обработку персональных данных']) {
      await expect(button(page, obsolete)).toHaveCount(0);
    }
    await expect(page.getByRole('link', { name: 'Политика обработки персональных данных' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('registration-light.png') });
    await page.getByTestId('account-name').fill('Тестовый Клиент');
    await page.getByTestId('account-email').fill(email('password-registration'));
    await button(page, 'Далее').click();
    await expect(heading(page, 'Подтвердите email')).toBeVisible();
    await expect(button(page, 'Подтвердить код')).toHaveCount(0);
    await expect(nav(page)).toHaveCount(0);
    await button(page, 'Пропустить').click();
    await expect(heading(page, 'Пропустить подтверждение email?')).toBeVisible();
    await page.screenshot({ path: info.outputPath('registration-skip-light.png') });
    await button(page, 'Всё равно пропустить').click();
    await expect(heading(page, 'Создайте пароль')).toBeVisible();
    await page.getByTestId('account-password').fill('Expo1Registration');
    await page.getByTestId('account-password-repeat').fill('Expo2Registration');
    await expect(button(page, 'Продолжить')).toBeDisabled();
    await expect(page.getByRole('alert')).toHaveText('Пароли не совпадают.');
    await page.getByTestId('account-password-repeat').fill('Expo1Registration');
    const setPassword = response(page, 'auth/set-password');
    await button(page, 'Продолжить').click();
    expect((await setPassword).status()).toBe(200);
    await expect(heading(page, 'Расскажите о себе')).toBeVisible();
    await expect(nav(page)).toHaveCount(0);
    await page.getByRole('radio', { name: 'Женский' }).click();
    await page.getByTestId('onboarding-birth').fill('31.01.1990');
    await page.getByTestId('onboarding-weight').fill('70');
    await page.getByTestId('onboarding-height').fill('172');
    await button(page, 'Завершить').click();
    await expect(heading(page, 'Подтвердите email')).toBeVisible();
    await button(page, 'Подтвердить сейчас').click();
    const verified = response(page, 'users/me/contact/verify-confirm');
    await page.getByRole('textbox', { name: 'Код', exact: true }).fill('000000');
    expect((await verified).status()).toBe(200);
    await expect(heading(page, 'Подтвердите email')).toHaveCount(0);
    await expect(nav(page)).toBeVisible();
  });

  test('lost onboarding with false or offline read stays gated until an explicit safe retry', async ({ page, context }) => {
    await open(page);
    await registration(page, email('onboarding-retry'));
    await button(page, 'Далее').click();
    await verify(page);
    await fillOnboarding(page);
    const finish = button(page, 'Завершить');
    const state = () => page.waitForResponse((r) => r.url() === `${api}/users/me` && r.request().method() === 'GET');
    let posts = 0;
    page.on('request', (r) => { if (r.url() === `${api}/users/me/onboarding` && r.method() === 'POST') posts++; });
    await page.route(`${api}/users/me/onboarding`, (route) => route.abort(), { times: 2 });
    const notComplete = state();
    await finish.click();
    expect(await (await notComplete).json()).toMatchObject({ onboarding_completed: false });
    await expect(page.getByRole('alert')).toContainText('Можно отправить данные повторно');
    await expect(nav(page)).toHaveCount(0);
    expect(posts).toBe(1);

    await page.route(`${api}/users/me`, async (route) => {
      await context.setOffline(true);
      await route.abort('internetdisconnected');
    }, { times: 1 });
    await finish.click();
    await expect(page.getByRole('alert')).toContainText('Не удалось проверить сохранение');
    await expect(finish).toBeDisabled();
    await expect(nav(page)).toHaveCount(0);
    expect(await selection(page)).toMatchObject({ onboardingPending: true });
    expect(posts).toBe(2);

    const afterReconnect = state();
    await context.setOffline(false);
    expect(await (await afterReconnect).json()).toMatchObject({ onboarding_completed: false });
    await expect(finish).toBeEnabled();
    expect(posts).toBe(2);
    const done = state();
    await finish.click();
    expect(await (await done).json()).toMatchObject({ onboarding_completed: true });
    await expect(nav(page)).toBeVisible();
    expect(posts).toBe(3);
  });

  test('real registration code: invalid, Retry-After, expiry, resend', async ({ page }) => {
    const contact = email('resend');
    await page.clock.install();
    await open(page);
    await registration(page, contact);
    await button(page, 'Далее').click();
    await verify(page, '999999');
    await expect(page.getByRole('alert')).toHaveText('Неверный код.');
    await expect(page.getByText(/Повторная отправка через/)).toBeVisible();
    await page.clock.fastForward(61_000); // only the UI clock changed
    const limited = response(page, 'auth/resend-code');
    await button(page, 'Отправить код снова').click();
    const limit = await limited;
    expect(limit.status()).toBe(429);
    const retry = Number(await limit.headerValue('Retry-After'));
    expect(retry).toBeGreaterThan(0);
    await expect(page.getByRole('alert')).toContainText('Слишком много запросов');
    await expect(page.getByText(/Повторная отправка через/)).toBeVisible();
    fixtureSql(`UPDATE verification_codes SET expires_at = now() - interval '1 second' WHERE contact='${contact}';
      UPDATE code_send_attempts SET created_at = now() - interval '70 seconds' WHERE contact='${contact}'`);
    await verify(page);
    await expect(page.getByRole('alert')).toContainText('Код недействителен или истёк');
    await page.clock.fastForward((retry + 1) * 1_000);
    const resent = response(page, 'auth/resend-code');
    await button(page, 'Отправить код снова').click();
    expect((await resent).status()).toBe(200);
    await verify(page);
    await expect(heading(page, 'Расскажите о себе')).toBeVisible();
  });

  test('uncertain registration does not replay; late verification cannot switch a different owner', async ({ page }) => {
    const posts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url() === `${api}/auth/register`) posts.push(r.url()); });
    await page.route(`${api}/auth/register`, async (route) => {
      expect((await route.fetch()).status()).toBe(201);
      await route.abort();
    }, { times: 1 });
    await open(page);
    await signIn(page, 'trainer@dopafit.dev');
    await expect(nav(page)).toBeVisible();
    const oldOwner = await selection(page);
    await page.reload(); // retain the marker for the previous owner, not its token
    await registration(page, email('lost'));
    await expect(button(page, 'Открыть сохранённые данные')).toHaveCount(0);
    await button(page, 'Далее').click();
    await expect(page.getByRole('alert')).toContainText('не будет повторён автоматически');
    expect(posts).toHaveLength(1);
    expect(await selection(page)).toEqual(oldOwner);

    let release!: () => void;
    let reached!: (status: number) => void;
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const upstream = new Promise<number>((resolve) => { reached = resolve; });
    await page.route(`${api}/auth/register/verify`, async (route) => {
      const result = await route.fetch();
      reached(result.status());
      await barrier;
      await route.fulfill({ response: result });
    });
    await verify(page);
    try {
      expect(await upstream).toBe(200);
      await button(page, 'Назад').click();
      if (await button(page, 'Регистрация').isVisible()) await button(page, 'Войти').click();
      if (await button(page, 'Войти по паролю').isVisible()) await button(page, 'Войти по паролю').click();
      await signIn(page, 'client@dopafit.dev');
      await expect(nav(page)).toBeVisible();
      expect((await selection(page))?.userId).not.toBe(oldOwner?.userId);
    } finally {
      const revoked = response(page, 'auth/logout');
      release();
      expect((await revoked).status()).toBe(200);
    }
    await expect(heading(page, 'Расскажите о себе')).toHaveCount(0);
    await expect(nav(page)).toBeVisible();
    expect(posts).toHaveLength(1);
  });

  test('recovery is neutral, checks OTP, changes password and revokes prior sessions', async ({ page, context, request }) => {
    const contact = email('password');
    execFileSync('bash', ['scripts/seed-sign-in-test.sh', tag]);
    const old = await Promise.all([1, 2].map(() => request.post(`${api}/auth/login`, { data: { contact, password } })));
    const sessions = await Promise.all(old.map(async (login) => {
      expect(login.status()).toBe(200);
      return (await login.json()).tokens;
    }));
    const unknown = await context.newPage();
    await open(unknown);
    await recovery(unknown, email('unknown'));
    const unknownReply = response(unknown, 'auth/password-reset/request');
    await button(unknown, 'Далее').click();
    await expect(heading(unknown, 'Введите код')).toBeVisible();
    await verify(unknown);
    await expect(unknown.getByRole('alert')).toContainText('Код недействителен или истёк');
    await page.clock.install();
    await open(page);
    await recovery(page, contact);
    const knownReply = response(page, 'auth/password-reset/request');
    await button(page, 'Далее').click();
    expect((await knownReply).status()).toBe(200);
    expect(await (await knownReply).json()).toEqual(await (await unknownReply).json());
    await verify(page, '999999');
    await expect(page.getByRole('alert')).toHaveText('Неверный код.');
    await page.clock.fastForward(61_000);
    const limited = response(page, 'auth/resend-code');
    await button(page, 'Отправить код снова').click();
    const limit = await limited;
    expect(limit.status()).toBe(429);
    const retry = Number(await limit.headerValue('Retry-After'));
    expect(retry).toBeGreaterThan(0);
    await expect(page.getByText(/Повторная отправка через/)).toBeVisible();
    fixtureSql(`UPDATE verification_codes SET expires_at = now() - interval '1 second' WHERE contact='${contact}';
      UPDATE code_send_attempts SET created_at = now() - interval '70 seconds' WHERE contact='${contact}'`);
    await verify(page);
    await expect(page.getByRole('alert')).toContainText('Код недействителен или истёк');
    await page.clock.fastForward((retry + 1) * 1_000);
    const resent = response(page, 'auth/resend-code');
    await button(page, 'Отправить код снова').click();
    expect((await resent).status()).toBe(200);
    const checked = response(page, 'auth/verify-code');
    await verify(page);
    const verified = await checked;
    expect(verified.status()).toBe(200);
    expect(verified.request().postDataJSON().purpose).toBe('password_reset');
    await expect(heading(page, 'Задайте новый пароль')).toBeVisible();
    await expect(nav(page)).toHaveCount(0);
    const newPassword = 'TemporaryFixture516z';
    await page.getByTestId('account-password').fill(newPassword);
    await page.getByTestId('account-password-repeat').fill('mismatch');
    await expect(button(page, 'Сохранить')).toBeDisabled();
    await page.getByTestId('account-password-repeat').fill(newPassword);
    await button(page, 'Сохранить').click();
    await expect(page.getByText(/Пароль обновлён/)).toBeVisible();
    expect(await selection(page)).toBeUndefined();
    for (const tokens of sessions) {
      expect((await request.post(`${api}/auth/refresh`, { data: { refresh_token: tokens.refresh_token } })).status()).toBe(401);
      expect((await request.get(`${api}/users/me`, { headers: { Authorization: `Bearer ${tokens.access_token}` } })).status()).toBe(401);
    }

    await signIn(page, contact, newPassword);
    await expect(nav(page)).toBeVisible();
  });

  test('offline registration and recovery never create an account or send a request', async ({ page, context }) => {
    await open(page);
    await expect(heading(page, 'Вход по паролю')).toBeVisible();
    const posts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().startsWith(api)) posts.push(r.url()); });
    await context.setOffline(true);
    await registration(page, email('offline'));
    await expect(button(page, 'Далее')).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Нет сети');
    await expect(heading(page, 'Подтвердите email')).toHaveCount(0);
    await button(page, 'Назад').click();
    await recovery(page, email('offline'));
    await expect(button(page, 'Далее')).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Нет сети');
    await context.setOffline(false);
    await expect(button(page, 'Далее')).toBeEnabled();
    expect(await selection(page)).toBeUndefined();
    expect(posts).toHaveLength(0);
  });
});

test('required SmartCaptcha fails closed for registration and password recovery', async ({ page, request }) => {
  test.skip(!enabled || !requiresCaptcha, 'Requires isolated API configured to require CAPTCHA');
  const config = await request.get(`${api}/auth/captcha-config`);
  expect((await config.json()).site_key).toBeTruthy();
  const posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().startsWith(api)) posts.push(r.url()); });
  await page.route('https://smartcaptcha.cloud.yandex.ru/captcha.js?*', (route) => route.abort());
  await open(page);
  await registration(page, email('captcha'));
  await button(page, 'Далее').click();
  await expect(page.getByRole('alert')).toContainText('обязательна и недоступна');
  await button(page, 'Отмена').click();
  await button(page, 'Назад').click();
  await recovery(page, email('captcha'));
  await button(page, 'Далее').click();
  await expect(page.getByRole('alert')).toContainText('обязательна и недоступна');
  expect(posts).toEqual([]);
  expect(await selection(page)).toBeUndefined();
});
