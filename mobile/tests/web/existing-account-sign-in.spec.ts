import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const tag = `web510-${Date.now().toString(36)}`;
const contact = (method: string) => `${method}-${tag}@dopafit.dev`;
const enabled = process.env.WORKOUT_API_INTEGRATION === '1';
const captchaRequired = process.env.WORKOUT_TEST_REQUIRE_CAPTCHA === '1';
const button = (p: Page, name: string | RegExp) => p.getByRole('button', { name, exact: true });
const title = (p: Page, name: string) => p.getByRole('heading', { name, exact: true });
const waitApi = (p: Page, path: string) => p.waitForResponse((r) => r.request().method() === 'POST' && r.url() === `${api}/${path}`);
const authorized = (p: Page) => expect(p.getByTestId('mvp-network')).toHaveText('В сети');
const submitPassword = async (p: Page, value: string, email?: string) => {
  if (email) await p.getByLabel('Email', { exact: true }).fill(email);
  await p.getByLabel('Пароль', { exact: true }).fill(value);
  await button(p, 'Войти').click();
};
const requestCode = async (p: Page, email: string) => {
  await button(p, 'Войти по коду').click();
  await p.getByLabel('Email', { exact: true }).fill(email);
  await button(p, 'Получить код').click();
};
const verify = async (p: Page, code = '000000') => {
  await p.getByLabel('Код', { exact: true }).fill(code);
};
const open = (p: Page, path = '/workout/programs') => p.goto(`${origin}${path}`);
const seed = () => execFileSync('bash', ['scripts/seed-sign-in-test.sh', tag]);
const selectedOwner = (p: Page) => p.evaluate(() => new Promise<string | undefined>((resolve, reject) => {
  const open = indexedDB.open('dopafit-read-models');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const read = db.transaction('entries').objectStore('entries').get('selection');
    read.onsuccess = () => { db.close(); resolve(read.result?.owner?.userId); };
    read.onerror = () => { db.close(); reject(read.error); };
  };
}));

// These tests use the live disposable API. Interception below delays actual API
// replies or simulates transport failure; it does not supply a successful login.
test.use({ serviceWorkers: 'block' });
test.describe('Existing account on disposable API', () => {
  test.skip(!enabled || captchaRequired, 'Requires the disposable API with CAPTCHA disabled by its normal config');
  test.beforeAll(async () => {
    if (!password) throw new Error('Set WORKOUT_TEST_PASSWORD for the disposable fixtures');
    seed();
  });

  test('OTP request is generic; wrong/expired code stays locked; valid code opens Workout', async ({ page, context }) => {
    const unknown = await context.newPage();
    await open(unknown);
    const unknownReply = waitApi(unknown, 'auth/login/request-code');
    await requestCode(unknown, contact('unknown'));
    const unknownResponse = await unknownReply;
    expect(unknownResponse.status()).toBe(200);
    await expect(title(unknown, 'Введите код')).toBeVisible();

    await open(page);
    const knownReply = waitApi(page, 'auth/login/request-code');
    await requestCode(page, contact('otp'));
    const knownResponse = await knownReply;
    expect(knownResponse.status()).toBe(200);
    expect(await knownResponse.json()).toEqual(await unknownResponse.json());
    const hint = 'Если для этого адреса доступен вход по коду, письмо придёт на';
    await expect(unknown.getByText(hint)).toBeVisible();
    await expect(page.getByText(hint)).toBeVisible();
    const expired = waitApi(unknown, 'auth/login/verify-code');
    await verify(unknown);
    expect((await expired).status()).toBe(404);
    await expect(unknown.getByRole('alert')).toContainText('истекли');
    await expect(title(unknown, 'Программы')).toHaveCount(0);
    await button(unknown, 'Изменить email').click();
    await unknown.getByLabel('Email', { exact: true }).fill(contact('unknown').toUpperCase());
    await expect(button(unknown, 'Получить код')).toBeDisabled();
    await expect(unknown.getByText(/Повторите через \d+ с/)).toBeVisible();
    await unknown.close();

    const invalid = waitApi(page, 'auth/login/verify-code');
    await verify(page, '999999');
    expect((await invalid).status()).toBe(422);
    await expect(page.getByRole('alert')).toHaveText('Неверный код.');
    await expect(title(page, 'Программы')).toHaveCount(0);
    await verify(page);
    await authorized(page);
    await expect(title(page, 'Программы')).toBeVisible();
  });

  test('resend is gated locally, respects backend Retry-After, then sends a real new code', async ({ page }) => {
    test.setTimeout(100_000);
    await page.clock.install();
    await open(page);
    const initial = waitApi(page, 'auth/login/request-code');
    await requestCode(page, contact('resend'));
    expect((await initial).status()).toBe(200);
    const sentAt = Date.now();
    await expect(page.getByText(/Повторная отправка через/)).toBeVisible();
    await page.clock.fastForward(61_000); // advance UI only; backend's clock is unchanged
    const limited = waitApi(page, 'auth/login/request-code');
    await button(page, 'Отправить код снова').click();
    const limit = await limited;
    expect(limit.status()).toBe(429);
    expect(Number(await limit.headerValue('Retry-After'))).toBeGreaterThan(0);
    await expect(page.getByRole('alert')).toContainText('Слишком много запросов');
    await expect(page.getByText(/Повторная отправка через/)).toBeVisible();
    await expect.poll(() => Date.now() - sentAt, { timeout: 70_000, intervals: [1000] }).toBeGreaterThanOrEqual(61_000);
    await page.clock.fastForward(61_000);
    const resend = waitApi(page, 'auth/login/request-code');
    await button(page, 'Отправить код снова').click();
    expect((await resend).status()).toBe(200);
    await verify(page);
    await authorized(page);
  });

  test('password failure, /me barrier, deep link, logout and another owner', async ({ page }) => {
    const path = '/workout/history';
    await open(page, path);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(title(page, 'Вход по паролю')).toHaveCSS('color', 'rgb(246, 246, 247)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(title(page, 'Вход по паролю')).toHaveCSS('color', 'rgb(33, 26, 21)');
    const denied = waitApi(page, 'auth/login');
    await submitPassword(page, 'invalid-fixture-password', contact('password'));
    expect((await denied).status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('Неверный email или пароль.');

    let release!: () => void;
    let verified!: (status: number) => void;
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const reachedMe = new Promise<number>((resolve) => { verified = resolve; });
    await page.route(`${api}/users/me`, async (route) => {
      const response = await route.fetch();
      verified(response.status());
      await barrier;
      await route.fulfill({ response });
    });
    await submitPassword(page, password);
    try {
      expect(await reachedMe).toBe(200);
      await expect(page).toHaveURL(`${origin}${path}`);
      await expect(title(page, 'История тренировок')).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: 'Основные разделы' })).toHaveCount(0);
      expect(await selectedOwner(page)).toBeUndefined();
    } finally { release(); }
    await authorized(page);
    await page.unroute(`${api}/users/me`);
    await expect(title(page, 'История тренировок')).toBeVisible();
    await expect(page).toHaveURL(`${origin}${path}`);
    const ownerBefore = await selectedOwner(page);
    expect(ownerBefore).toBeTruthy();
    const revoked = waitApi(page, 'auth/logout');
    await button(page, 'Выйти').click();
    expect((await revoked).status()).toBe(200);
    await expect(title(page, 'Вход по паролю')).toBeVisible();
    await expect(title(page, 'История тренировок')).toHaveCount(0);
    // Another account (never sent a code to this fixture): use the other seeded demo password account.
    await submitPassword(page, password, 'trainer@dopafit.dev');
    await authorized(page);
    const ownerAfter = await selectedOwner(page);
    expect(ownerAfter).toBeTruthy();
    expect(ownerAfter).not.toBe(ownerBefore);
  });

  for (const order of ['password', 'otp'] as const) {
    test(`2FA ${order} first cannot mount private data before both factors`, async ({ page }) => {
      const path = '/workout/program?programId=41a1e906-1123-4634-ab68-f31235c07728';
      await open(page, path);
      const privateRequests: string[] = [];
      page.on('request', (req) => { if (req.url().startsWith(api) && !req.url().startsWith(`${api}/auth/`)) privateRequests.push(req.url()); });
      if (order === 'password') {
        await submitPassword(page, password, contact('password2fa'));
        await expect(title(page, 'Подтвердите вход кодом')).toBeVisible();
      } else {
        await requestCode(page, contact('otp2fa'));
        await verify(page);
        await expect(title(page, 'Введите пароль')).toBeVisible();
      }
      await expect(page.getByRole('navigation', { name: 'Основные разделы' })).toHaveCount(0);
      await expect(button(page, 'Открыть сохранённые данные')).toHaveCount(0);
      expect(privateRequests).toEqual([]);
      if (order === 'password') await verify(page);
      else await submitPassword(page, password);
      await authorized(page);
      await expect(page.getByRole('navigation', { name: 'Основные разделы' })).toBeVisible();
      await expect(page).toHaveURL(`${origin}${path}`);
    });
  }

  test('late successful login from a cancelled attempt is discarded and revoked', async ({ page }) => {
    await open(page);
    let release!: () => void;
    let replied!: (status: number) => void;
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const repliedOnServer = new Promise<number>((resolve) => { replied = resolve; });
    await page.route(`${api}/auth/login`, async (route) => {
      const response = await route.fetch();
      replied(response.status());
      await barrier;
      await route.fulfill({ response });
    }, { times: 1 });
    await submitPassword(page, password, contact('password'));
    let owner: string | undefined;
    try {
      expect(await repliedOnServer).toBe(200);
      await button(page, 'Назад').click();
      await submitPassword(page, password, 'trainer@dopafit.dev');
      await authorized(page);
      owner = await selectedOwner(page);
      expect(owner).toBeTruthy();
    } finally {
      const discarded = waitApi(page, 'auth/logout');
      release();
      expect((await discarded).status()).toBe(200);
    }
    expect(await selectedOwner(page)).toBe(owner);
    await authorized(page);
  });

  test('unavailable API cannot bootstrap new owners; an earlier owner can explicitly open local data', async ({ page }) => {
    await open(page);
    await submitPassword(page, password, contact('password'));
    await authorized(page);
    await page.reload(); // Web credentials are memory only
    await expect(title(page, 'Вход по паролю')).toBeVisible();
    await page.route(`${api}/auth/captcha-config`, (route) => route.abort());
    await submitPassword(page, password, 'trainer@dopafit.dev');
    await expect(page.getByRole('alert')).toContainText('Не удалось связаться');
    await expect(title(page, 'Программы')).toHaveCount(0);
    await button(page, 'Открыть сохранённые данные').click();
    await expect(title(page, 'Программы')).toBeVisible();
    await expect(button(page, 'Создать программу')).toBeDisabled();
    await expect(button(page, 'Войти снова')).toBeVisible();
    await button(page, 'Выйти').click();
    await expect(title(page, 'Вход по паролю')).toBeVisible();
    await submitPassword(page, password, 'trainer@dopafit.dev');
    await expect(page.getByRole('alert')).toContainText('Не удалось связаться');
    await expect(button(page, 'Открыть сохранённые данные')).toHaveCount(0);
  });
});

test('required SmartCaptcha with unavailable provider fails closed for OTP and password', async ({ page, request }) => {
  test.skip(!enabled || !captchaRequired, 'Requires disposable API started with WORKOUT_TEST_REQUIRE_CAPTCHA=1');
  const config = await request.get(`${api}/auth/captcha-config`);
  expect(config.status()).toBe(200);
  expect((await config.json()).site_key).toBeTruthy();
  const sent: string[] = [];
  page.on('request', (req) => { if (req.method() === 'POST' && req.url().startsWith(`${api}/auth/`)) sent.push(req.url()); });
  await page.route('https://smartcaptcha.cloud.yandex.ru/captcha.js?*', (route) => route.abort());
  await open(page);
  await submitPassword(page, 'disposable-test-only', contact('password'));
  await expect(page.getByRole('alert')).toContainText('обязательна и недоступна');
  await button(page, 'Отмена').click();
  await requestCode(page, contact('otp'));
  await expect(page.getByRole('alert')).toContainText('обязательна и недоступна');
  expect(sent).toEqual([]);
  await expect(page.getByRole('navigation', { name: 'Основные разделы' })).toHaveCount(0);
});
