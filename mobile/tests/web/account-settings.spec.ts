import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';

const origin = 'http://localhost:4193';
const api = 'http://127.0.0.1:8114/api/v1';
const password = process.env.WORKOUT_TEST_PASSWORD ?? '';
const replacement = 'TemporaryPass28'; // disposable isolated account only
const enabled = process.env.WORKOUT_API_INTEGRATION === '1' && process.env.WORKOUT_TEST_REQUIRE_CAPTCHA !== '1';
const tag = Date.now().toString(36);
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const menuLink = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
type Pair = { access_token: string; refresh_token: string };

async function json<T>(r: APIResponse, expected = 200): Promise<T> {
  expect(r.status(), `${r.url()} (no response body in test output)`).toBe(expected);
  return r.json() as Promise<T>;
}
async function fixture(request: APIRequestContext, label: string, role: 'client' | 'trainer' = 'client') {
  const email = `settings-${label}-${tag}@dopafit.dev`;
  const { registration_token } = await json<{ registration_token: string }>(await request.post(`${api}/auth/register`, {
    data: { email, full_name: `Expo ${label}`, personal_data_consent: true, role },
  }), 201);
  await json(await request.post(`${api}/auth/set-password`, { data: { registration_token, password } }));
  const { tokens } = await json<{ tokens: Pair }>(await request.post(`${api}/auth/register/verify`, { data: { email, code: '000000' } }));
  const headers = auth(tokens.access_token);
  await json(await request.post(`${api}/users/me/onboarding`, {
    headers, data: { gender: 'female', birth_date: '1990-01-31', height: 175, weight: 75, ...(role === 'trainer' && { clients_per_month: 17 }) },
  }));
  return { email, headers, tokens };
}
async function signIn(page: Page, email: string, secret = password) {
  await page.getByTestId('mvp-contact').fill(email);
  await page.getByTestId('mvp-password').fill(secret);
  await button(page, 'Войти').click();
}
async function enter(page: Page) {
  await page.getByRole('link', { name: 'Настройки', exact: true }).click();
  await expect(heading(page, 'Настройки')).toBeVisible();
}
function watch(page: Page, endpoint: string, method: string) {
  return page.waitForResponse((response) => response.url() === `${api}/${endpoint}` && response.request().method() === method);
}

async function refreshStatus(request: APIRequestContext, pair: Pair) {
  return (await request.post(`${api}/auth/refresh`, { data: { refresh_token: pair.refresh_token } })).status();
}

test.use({ serviceWorkers: 'block', viewport: { width: 410, height: 880 } });
test.describe('Account settings / real isolated API', () => {
  test.skip(!enabled, 'Requires isolated API without CAPTCHA');

  for (const role of ['client', 'trainer'] as const) {
    test(`${role}: server profile, validation, PATCH, independent reread after uncertain outcome`, async ({ page, request }) => {
      const { email, headers } = await fixture(request, role, role);
      // The API accepts an explicit empty string for injuries. Editing other fields must not normalize it implicitly.
      await json(await request.patch(`${api}/users/me`, { headers, data: { injuries: '' } }));
      await page.goto(`${origin}/workout/account`);
      await expect(heading(page, 'Настройки')).toHaveCount(0);
      await signIn(page, email);
      await expect(menuLink(page, role === 'client' ? 'Мой тренер' : 'Мои клиенты')).toBeVisible();
      await menuLink(page, 'Личные данные').click();
      await expect(heading(page, 'Профиль')).toBeVisible();
      if (role === 'trainer') await expect(page.getByText('Клиентов в месяц: 17')).toBeVisible();
      await page.getByTestId('profile-first_name').fill('   ');
      await expect(button(page, 'Сохранить профиль')).toBeDisabled();
      await page.getByTestId('profile-first_name').fill('Обновление');
      await page.getByTestId('profile-birth_date').fill('1990-02-31');
      await expect(button(page, 'Сохранить профиль')).toBeDisabled();
      await expect(page.getByText(/действительную дату/)).toBeVisible();
      await page.getByTestId('profile-birth_date').fill('1990-01-31');
      await page.getByTestId('profile-city').fill('Казань');
      if (role === 'client') await page.getByTestId('profile-injuries').fill('Без ограничений');
      let patches = 0;
      await page.route(`${api}/users/me`, async (route) => {
        if (route.request().method() !== 'PATCH') return route.continue();
        patches++;
        expect(route.request().postDataJSON()).toEqual({ first_name: 'Обновление', city: 'Казань',
          ...(role === 'client' && { injuries: 'Без ограничений' }) });
        const saved = await route.fetch();
        expect(saved.status()).toBe(200);
        return role === 'trainer' ? route.abort() : route.fulfill({ response: saved });
      });
      const reread = watch(page, 'users/me', 'GET');
      await button(page, 'Сохранить профиль').click();
      expect((await reread).status()).toBe(200);
      await expect(page.getByTestId('profile-city')).toHaveValue('Казань');
      if (role === 'trainer') {
        await expect(page.getByRole('alert')).toContainText('не подтвердил действие');
        await expect(page.getByText('Личные данные сохранены')).toHaveCount(0);
      } else await expect(page.getByText('Личные данные сохранены')).toBeVisible();
      expect(patches).toBe(1);
      expect(await json(await request.get(`${api}/users/me`, { headers }))).toMatchObject({
        user: { role }, onboarding_completed: true,
        profile: { first_name: 'Обновление', injuries: role === 'client' ? 'Без ограничений' : '', city: 'Казань' },
      });
    });
  }

  test('verifies a contact change and fences a deleted account across a hard reload', async ({ page, request }) => {
    const original = await fixture(request, 'contact-deletion');
    const nextEmail = 'updated-' + original.email;
    await page.goto(origin + '/workout/account');
    await signIn(page, original.email);
    await menuLink(page, 'Личные данные').click();
    await button(page, 'Изменить email').click();
    await page.getByLabel('Новый email', { exact: true }).fill(nextEmail);
    await button(page, 'Запросить код для нового Email').click();
    await page.getByLabel('Код для Email').fill('000000');
    await button(page, 'Подтвердить Email').click();
    await expect(page.getByText('Почта изменена. Войдите с новым адресом.')).toBeVisible();
    expect(await refreshStatus(request, original.tokens)).toBe(401);
    await signIn(page, nextEmail);
    await page.getByTestId('nav-account').click();
    await menuLink(page, 'Удаление аккаунта').click();
    let deletionRequests = 0;
    page.on('request', (r) => { if (r.url().endsWith('/delete-request')) deletionRequests++; });
    await button(page, 'Удалить аккаунт').click();
    await button(page, 'Отмена').click();
    expect(deletionRequests).toBe(0);
    await button(page, 'Удалить аккаунт').click();
    await button(page, 'Начать удаление').click();
    await page.getByLabel('Пароль для удаления', { exact: true }).fill(password);
    await button(page, 'Подтвердить удаление аккаунта').click();
    await expect(page.getByTestId('account-deleted')).toBeVisible();
    await page.reload();
    await expect(heading(page, 'Вход по паролю')).toBeVisible();
    await expect(button(page, 'Открыть сохранённые данные')).toHaveCount(0);
    const replacementOwner = await fixture(request, 'post-deletion-owner');
    await signIn(page, replacementOwner.email);
    await page.getByTestId('nav-account').click();
    await menuLink(page, 'Личные данные').click();
    await expect(page.getByText(replacementOwner.email, { exact: true })).toBeVisible();
  });

  test('2FA enrollment, current password, refresh revocation and device logout boundary', async ({ page, request }) => {
    const { email, tokens } = await fixture(request, 'security');
    await page.clock.install();
    await page.goto(`${origin}/workout/programs`);
    await signIn(page, email);
    await enter(page);
    await menuLink(page, 'Личные данные').click();
    await expect(page.getByTestId('security-method')).toHaveText('Сейчас: Только пароль');
    await button(page, 'Код + пароль').click();
    await button(page, 'Получить код для смены способа входа').click();
    await page.getByTestId('security-code').fill('999999');
    await button(page, 'Подтвердить способ входа').click();
    await expect(page.getByRole('alert')).toHaveText('Неверный код.');
    await page.clock.fastForward(61_000); // client cooldown passes, server time does not change
    const limited = watch(page, 'users/me/login-method/request-code', 'POST');
    await button(page, 'Запросить новый код').click();
    const response = await limited;
    expect(response.status()).toBe(429);
    expect(Number(await response.headerValue('Retry-After'))).toBeGreaterThan(0);
    await expect(button(page, /Новый код через/)).toBeDisabled();
    // A rate-limited resend leaves the preceding server code usable.
    await page.getByTestId('security-code').fill('000000');
    await button(page, 'Подтвердить способ входа').click();
    await expect(page.getByTestId('security-method')).toHaveText('Сейчас: Пароль и код из email (2FA)');
    // Changing method is not a logout-all API. A pre-existing refresh can still rotate before password change.
    const rotated = await json<Pair>(await request.post(`${api}/auth/refresh`, { data: { refresh_token: tokens.refresh_token } }));
    expect(await refreshStatus(request, tokens)).toBe(401);
    await button(page, 'Изменить пароль').click();
    await page.getByTestId('security-current').fill('WrongPass1');
    await page.getByTestId('security-new').fill(replacement);
    await page.getByTestId('security-repeat').fill('WrongRepeat1');
    await expect(button(page, 'Сохранить новый пароль')).toBeDisabled();
    await page.getByTestId('security-repeat').fill(replacement);
    await button(page, 'Сохранить новый пароль').click();
    await expect(page.getByRole('alert')).toHaveText('Текущий пароль неверен.');
    await expect(page.getByTestId('security-new')).toHaveValue('');
    await page.getByTestId('security-current').fill(password);
    await page.getByTestId('security-new').fill(replacement);
    await page.getByTestId('security-repeat').fill(replacement);
    await button(page, 'Сохранить новый пароль').click();
    await expect(page.getByText('Пароль изменён. Войдите снова выбранным способом.')).toBeVisible();
    await expect(heading(page, 'Вход по паролю')).toBeVisible();
    expect(await refreshStatus(request, rotated)).toBe(401);
    expect((await request.get(`${api}/users/me`, { headers: auth(rotated.access_token) })).status()).toBe(401);
    expect((await request.post(`${api}/auth/login`, { data: { contact: email, password } })).status()).toBe(401);
    await signIn(page, email, replacement);
    const verified = watch(page, 'auth/login/verify-code', 'POST');
    await page.getByTestId('mvp-code').fill('000000');
    const { auth: signedIn } = await (await verified).json() as { auth: { tokens: Pair } };
    await page.getByTestId('nav-account').click();
    await expect(heading(page, 'Настройки')).toBeVisible();
    const loggedOut = watch(page, 'auth/logout', 'POST');
    await button(page, 'Выйти').click();
    await expect(heading(page, 'Выйти из аккаунта?')).toBeVisible();
    await button(page, 'Выйти').last().click();
    expect((await loggedOut).status()).toBe(200);
    expect(await refreshStatus(request, signedIn.tokens)).toBe(401);
    await expect(heading(page, 'Вход по паролю')).toBeVisible();
  });

  test('lost password change response signs out locally without replaying the write', async ({ page, request }) => {
    const { email, tokens } = await fixture(request, 'ambiguous-password');
    await page.goto(`${origin}/workout/account`);
    await signIn(page, email);
    await menuLink(page, 'Личные данные').click();
    await button(page, 'Изменить пароль').click();
    await page.getByTestId('security-current').fill(password);
    await page.getByTestId('security-new').fill(replacement);
    await page.getByTestId('security-repeat').fill(replacement);
    let posts = 0;
    await page.route(`${api}/users/me/change-password`, async (route) => {
      posts++;
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    });
    await button(page, 'Сохранить новый пароль').click();
    await expect(page.getByText(/Не удалось подтвердить смену пароля. Выход выполнен/)).toBeVisible();
    await expect(page.getByTestId('security-new')).toHaveCount(0);
    expect(await refreshStatus(request, tokens)).toBe(401);
    await signIn(page, email, replacement);
    await expect(heading(page, 'Профиль')).toBeVisible();
    expect(posts).toBe(1);
  });

  test('single logout preserves access JWT until password reset revokes all sessions', async ({ request }) => {
    const { email, tokens } = await fixture(request, 'reset');
    const login = async () => (await json<{ tokens: Pair }>(await request.post(`${api}/auth/login`, { data: { contact: email, password } }))).tokens;
    const other = await login();
    const closed = await login();
    await json(await request.post(`${api}/auth/logout`, { data: { refresh_token: closed.refresh_token } }));
    expect(await refreshStatus(request, closed)).toBe(401);
    expect((await request.get(`${api}/users/me`, { headers: auth(closed.access_token) })).status()).toBe(200);
    const rotated = await json<Pair>(await request.post(`${api}/auth/refresh`, { data: { refresh_token: other.refresh_token } }));
    await json(await request.post(`${api}/auth/password-reset/request`, { data: { contact: email } }));
    const { verification_token } = await json<{ verification_token: string }>(await request.post(`${api}/auth/verify-code`, {
      data: { contact: email, code: '000000', purpose: 'password_reset' },
    }));
    await json(await request.post(`${api}/auth/password-reset/confirm`, { data: { verification_token, new_password: replacement } }));
    for (const pair of [tokens, rotated, closed]) {
      expect(await refreshStatus(request, pair)).toBe(401);
      expect((await request.get(`${api}/users/me`, { headers: auth(pair.access_token) })).status()).toBe(401);
    }
    expect((await request.post(`${api}/auth/login`, { data: { contact: email, password: replacement } })).status()).toBe(200);
  });

  test('active Premium shows the remaining days and disables unsupported gifting', async ({ page, request }) => {
    const { email, headers } = await fixture(request, 'premium-expiry');
    await json(await request.post(api + '/subscriptions/activate', { headers }));
    await json(await request.post(api + '/subscriptions/test-expiry', { headers, data: { seconds: 3600 } }));
    await page.goto(origin + '/workout/account');
    await signIn(page, email);
    await menuLink(page, 'Премиум').click();
    await expect(page.getByText('Premium активен', { exact: true })).toBeVisible();
    await expect(page.getByText('1 день', { exact: true })).toBeVisible();
    await button(page, 'Подарить Premium').click();
    await expect(page.getByText('Подарки Premium пока недоступны.')).toBeVisible();
    await expect(button(page, 'Купить Premium')).toHaveCount(0);
  });

  test('expired Premium can be activated again from settings', async ({ page, context, request }) => {
    const { email, headers } = await fixture(request, 'premium-reactivate');
    await json(await request.post(api + '/subscriptions/activate', { headers }));
    await json(await request.post(api + '/subscriptions/test-expiry', { headers, data: { seconds: -60 } }));
    await page.goto(origin + '/workout/account');
    await signIn(page, email);
    await menuLink(page, 'Премиум').click();
    const activate = button(page, 'Активировать Premium бесплатно');
    await expect(activate).toBeEnabled();
    await context.setOffline(true);
    await expect(activate).toHaveCount(0);
    await context.setOffline(false);
    await activate.click();
    await expect(page.getByText('Premium активен', { exact: true })).toBeVisible();
    await expect(activate).toHaveCount(0);
    expect(await json(await request.get(api + '/subscriptions/status', { headers })))
      .toMatchObject({ is_active: true, ends_at: null });
  });

  for (const premium of [false, true]) {
    test(`workout shows the ${premium ? 'Premium timer' : 'locked timer'} and a return banner`, async ({ page, request }) => {
      const { email, headers } = await fixture(request, premium ? 'timer-premium' : 'timer-free');
      if (premium) await json(await request.post(`${api}/subscriptions/activate`, { headers }));
      const program = await json<{ id: string }>(await request.post(`${api}/programs`, { headers, data: {
        name: 'Личная программа', kind: 'custom', days: [{ name: 'Первый день', position: 0, slots: [
          { kind: 'exercise', position: 0, exercises: [{ custom_name: 'Приседания', sets: 2, reps: 8, variant_order: 0 }] },
        ] }],
      } }), 201);
      await page.goto(`${origin}/workout/home`);
      await page.emulateMedia({ colorScheme: premium ? 'light' : 'dark' });
      await signIn(page, email);
      const startFromHome = page.getByRole('link', { name: 'Начать тренировку', exact: true });
      await expect(startFromHome).toBeVisible();
      await startFromHome.click();
      await expect(page).toHaveURL(`${origin}/workout/programs`);
      await page.getByTestId(`mvp-download-${program.id}`).click();
      await page.getByTestId(`mvp-program-${program.id}`).getByRole('link', { name: 'Открыть программу' }).click();
      await button(page, 'Первый день · 1 упр.').click();
      await button(page, 'Начать тренировку').click();
      if (premium) {
        await expect(page.getByTestId('mvp-rest-time')).toHaveText('1:00');
        await button(page, 'Начать отдых').click();
        await expect(page.getByTestId('mvp-rest-state')).toHaveText('Идёт отсчёт');
      } else {
        await expect(page.getByTestId('mvp-rest-locked')).toHaveText('Доступно в Premium');
        await expect(button(page, 'Начать отдых')).toHaveCount(0);
      }
      await page.getByTestId('nav-home').click();
      const resume = page.getByRole('link', { name: 'Продолжить', exact: true });
      await expect(resume).toBeVisible();
      await expect(startFromHome).toHaveCount(0);
      const nav = await page.getByTestId('nav-programs').boundingBox();
      const banner = await resume.boundingBox();
      expect(banner!.y + banner!.height).toBeLessThan(nav!.y);
      await resume.click();
      await expect(heading(page, 'Первый день')).toBeVisible();
      if (premium) await expect(page.getByTestId('mvp-rest-state')).toHaveText('Идёт отсчёт');
    });
  }

  test('Android web install entry follows the browser prompt and hides in installed mode', async ({ browser, request }) => {
    const client = await fixture(request, 'install');
    const context = await browser.newContext({
      viewport: { width: 360, height: 800 },
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
      serviceWorkers: 'block',
    });
    try {
      const page = await context.newPage();
      await page.goto(origin + '/workout/account');
      await signIn(page, client.email);
      await menuLink(page, 'Установить DopaFit').click();
      await expect(heading(page, 'Откройте DopaFit в Chrome')).toBeVisible();
      await button(page, 'Далее').click();
      await expect(heading(page, 'Откройте меню браузера')).toBeVisible();
      await button(page, 'iPhone / iPad').click();
      await expect(heading(page, 'Откройте DopaFit в Safari')).toBeVisible();
      await button(page, 'Android').click();
      const prompt = () => window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }),
      }));
      await page.evaluate(prompt);
      await button(page, 'Установить сейчас').click();
      await expect(page.getByText('Установка отменена.', { exact: false })).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
      await expect(heading(page, 'DopaFit уже установлен')).toBeVisible();
      await button(page, 'Назад').click();
      await expect(menuLink(page, 'Установить DopaFit')).toHaveCount(0);
    } finally { await context.close(); }
  });

  test('preferences, Premium, owned support/referrals and late profile after account switch', async ({ page, context, request }, info) => {
    const client = await fixture(request, 'commerce');
    const trainer = await fixture(request, 'switch', 'trainer');
    await page.goto(`${origin}/workout/programs`);
    await signIn(page, client.email);
    await enter(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(heading(page, 'Настройки')).toHaveCSS('color', 'rgb(33, 26, 21)');
    await expect(menuLink(page, 'Мой тренер')).toBeVisible();
    await page.screenshot({ path: info.outputPath('settings-light.png') });
    await menuLink(page, 'Оформление').click();
    await button(page, 'Тёмная').click();
    await expect(heading(page, 'Оформление')).toHaveCSS('color', 'rgb(246, 246, 247)');
    expect(await json(await request.get(`${api}/users/me/settings`, { headers: client.headers }))).toMatchObject({ theme: 'dark' });
    await button(page, 'Системная').click();
    await expect(heading(page, 'Оформление')).toHaveCSS('color', 'rgb(33, 26, 21)');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(heading(page, 'Оформление')).toHaveCSS('color', 'rgb(246, 246, 247)');
    await context.setOffline(true);
    await expect(page.getByText(/Выбор действует на этом устройстве/)).toBeVisible();
    await button(page, 'Светлая').click();
    await expect(heading(page, 'Оформление')).toHaveCSS('color', 'rgb(33, 26, 21)');
    await context.setOffline(false);
    await expect(heading(page, 'Оформление')).toHaveCSS('color', 'rgb(246, 246, 247)');
    expect(await json(await request.get(`${api}/users/me/settings`, { headers: client.headers }))).toMatchObject({ theme: 'system' });
    await button(page, 'Назад').click();
    await expect(heading(page, 'Настройки')).toBeVisible();
    await page.screenshot({ path: info.outputPath('settings-dark.png') });
    await menuLink(page, 'Пуш-уведомления').click();
    await page.getByTestId('notification-workout_reminders').click();
    await expect(page.getByRole('switch', { name: 'Напоминания о тренировках' })).toHaveAttribute('aria-checked', 'false');
    expect(await json(await request.get(`${api}/notifications/settings`, { headers: client.headers }))).toMatchObject({ workout_reminders: false, push_enabled: true });
    await page.getByTestId('notification-push_enabled').click();
    await expect(page.getByTestId('notification-push_enabled')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('notification-workout_reminders')).toBeDisabled();
    await button(page, 'Назад').click();
    await menuLink(page, 'Премиум').click();
    await expect(page.getByText('Удобнее тренироваться')).toBeVisible();
    await expect(button(page, 'Активировать Premium бесплатно')).toBeEnabled();
    await expect(button(page, 'Купить Premium')).toHaveCount(0);
    await expect(button(page, 'Подарить Premium')).toBeDisabled();
    await page.screenshot({ path: info.outputPath('premium-offer.png') });
    await button(page, 'Назад').click();
    await menuLink(page, 'Реферальная программа').click();
    const { code } = await json<{ code: string }>(await request.get(`${api}/referrals/me`, { headers: client.headers }));
    await expect(page.getByTestId('referral-code')).toHaveText(code);
    await expect(page.getByRole('img', { name: 'QR-код реферальной ссылки' })).toBeVisible();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await button(page, 'Скопировать код').click();
    await expect(page.getByText('Код скопирован')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
    await button(page, 'Назад').click();
    await menuLink(page, 'Техподдержка').click();
    await expect(button(page, 'Отправить обращение')).toBeDisabled();
    await page.getByTestId('support-subject').fill('Expo Test Ticket');
    await page.getByTestId('support-message').fill('Сообщение тестового клиента');
    await context.setOffline(true);
    await expect(button(page, 'Отправить обращение')).toBeDisabled();
    await expect(page.getByTestId('support-message')).toHaveValue('Сообщение тестового клиента');
    await context.setOffline(false);
    await expect(button(page, 'Отправить обращение')).toBeEnabled();
    let posts = 0;
    await page.route(`${api}/support/tickets`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts++;
      expect((await route.fetch()).status()).toBe(201);
      await route.abort();
    });
    await button(page, 'Отправить обращение').click();
    await expect(page.getByRole('alert')).toContainText('не подтвердил действие');
    await expect(button(page, 'Отправить обращение')).toBeDisabled();
    await button(page, 'Мои обращения').click();
    await page.unroute(`${api}/support/tickets`);
    await button(page, 'Expo Test Ticket').click();
    await expect(page.getByText('Сообщение тестового клиента')).toBeVisible();
    expect(posts).toBe(1);
    await page.getByTestId('support-reply').fill('Второе сообщение');
    await button(page, 'Отправить ответ').click();
    await expect(page.getByTestId('support-reply')).toHaveValue('');
    await expect(page.getByText('Второе сообщение', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('support-thread.png') });
    const [ticket] = await json<{ id: string }[]>(await request.get(`${api}/support/tickets`, { headers: client.headers }));
    expect((await request.get(`${api}/support/tickets/${ticket.id}`, { headers: trainer.headers })).status()).toBe(403);

    await context.setOffline(true);
    await expect(page.getByText(/Без сети настройки аккаунта недоступны/)).toBeVisible();
    await expect(page.getByText('Второе сообщение', { exact: true })).toHaveCount(0);
    await context.setOffline(false);
    await expect(page.getByText('Второе сообщение', { exact: true })).toBeVisible();

    let release!: () => void;
    let reached!: () => void;
    let finished!: () => void;
    const late = new Promise<void>((resolve) => { release = resolve; });
    const intercepted = new Promise<void>((resolve) => { reached = resolve; });
    const settled = new Promise<void>((resolve) => { finished = resolve; });
    await page.route(`${api}/users/me`, async (route) => {
      const response = await route.fetch();
      reached();
      await late;
      await route.fulfill({ response }).catch(() => undefined); // Session may already have aborted the old request
      finished();
    }, { times: 1 });
    try {
      await page.getByTestId('nav-account').click();
      await intercepted;
      await button(page, 'Выйти').click();
      await button(page, 'Выйти').last().click();
      await signIn(page, trainer.email);
      await enter(page);
      await expect(menuLink(page, 'Мои клиенты')).toBeVisible();
      await menuLink(page, 'Личные данные').click();
      await expect(page.getByText(trainer.email, { exact: true })).toBeVisible();
    } finally { release(); }
    await settled;
    await expect(page.getByText(client.email, { exact: false })).toHaveCount(0);
    await page.getByTestId('nav-account').click();
    await menuLink(page, 'Техподдержка').click();
    await button(page, 'Мои обращения').click();
    await expect(heading(page, 'Обращений пока нет')).toBeVisible();
    await button(page, 'Новое обращение').click();
    await page.getByTestId('support-subject').fill('Expo Ticket Confirmation');
    await page.getByTestId('support-message').fill('Проверка подтверждённого обращения');
    await button(page, 'Отправить обращение').click();
    await expect(heading(page, 'Спасибо за обращение')).toBeVisible();
    await page.getByTestId('nav-account').click();
    await menuLink(page, 'Реферальная программа').click();
    await expect(page.getByTestId('referral-code')).not.toHaveText(code);
  });
});
