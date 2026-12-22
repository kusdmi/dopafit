import { expect, test } from '@playwright/test';

const preview = 'http://localhost:4194';
test.skip(process.env.WORKOUT_VERIFY_PRODUCTION !== '1', 'Requires the ordinary production export');

for (const path of ['home', 'account', 'trainer', 'trainer-client?clientId=00000000-0000-4000-8000-000000000001', 'trainer-calendar']) {
  test(`production opens ${path} behind the real session boundary`, async ({ page }) => {
    const calls: string[] = [];
    await page.route('**/api/**', (route) => { calls.push(route.request().url()); return route.abort(); });
    await page.goto(`${preview}/workout/${path}`);
    await expect(page.getByRole('heading', { name: 'Вход по паролю' })).toBeVisible();
    await expect(page).toHaveURL(`${preview}/workout/${path}`);
    await expect(page.getByRole('navigation', { name: 'Основные разделы' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /diagnostics|\(dev\)/i })).toHaveCount(0);
    expect(calls).toEqual([]);
  });
}

for (const path of ['storage-diagnostics', 'workout-finish-test', 'programs-read-test', 'offline-workout-test']) {
  test(`production has no diagnostic route ${path}`, async ({ page }) => {
    await page.goto(`${preview}/${path}`);
    await expect(page.getByText('Unmatched Route', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Local storage diagnostics|Offline workout finish/ })).toHaveCount(0);
    await expect(page.getByLabel('Test account')).toHaveCount(0);
    expect(await page.evaluate(() => 'dopafitSyncTab' in globalThis)).toBe(false);
  });
}

test('production invitation preserves the code through registration, reload and system theme changes', async ({ page }, info) => {
  await page.goto(`${preview}/invite/Case_Sensitive-7`);
  await expect(page).toHaveURL(`${preview}/workout/programs?invite=Case_Sensitive-7`);
  const field = page.getByLabel('Код приглашения', { exact: true });
  await expect(field).toHaveValue('Case_Sensitive-7');
  await page.reload();
  await expect(field).toHaveValue('Case_Sensitive-7');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.getByRole('heading', { name: 'Создайте аккаунт' })).toHaveCSS('color',
      colorScheme === 'light' ? 'rgb(33, 26, 21)' : 'rgb(246, 246, 247)');
    await page.screenshot({ path: info.outputPath(`release-invitation-${colorScheme}.png`) });
  }
});

test('production sign-in uses same-origin HTTP and never grants access after a rejected login', async ({ page }) => {
  const calls: string[] = [];
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    calls.push(url);
    expect(new URL(url).origin).toBe(preview);
    if (url.endsWith('/auth/captcha-config')) return route.fulfill({ json: { site_key: null } });
    return route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
  });
  await page.goto(`${preview}/workout/programs`);
  await page.getByTestId('mvp-contact').fill('fixture@example.test');
  await page.getByTestId('mvp-password').fill('fixture-invalid-password');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByText('Неверный email или пароль.')).toBeVisible();
  expect(calls).toEqual([`${preview}/api/v1/auth/captcha-config`, `${preview}/api/v1/auth/login`]);
  await expect(page.getByRole('navigation', { name: 'Основные разделы' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Подключить аккаунт|Проверить сессию/ })).toHaveCount(0);
});

for (const provider of ['success', 'load-error', 'no-bridge'] as const) {
  test(`native CAPTCHA page: ${provider}`, async ({ page }) => {
    const nonce = '4988570e-dad1-4efb-9503-7d05d6a44070';
    const messages: unknown[] = [];
    await page.exposeFunction('recordCaptcha', (message: string) => messages.push(JSON.parse(message)));
    if (provider !== 'no-bridge') await page.addInitScript(() => {
      const host = window as unknown as { recordCaptcha(value: string): void; ReactNativeWebView: { postMessage(value: string): void } };
      host.ReactNativeWebView = { postMessage: (value) => host.recordCaptcha(value) };
    });
    let requests = 0;
    await page.route('https://smartcaptcha.cloud.yandex.ru/captcha.js?**', (route) => {
      requests++;
      if (provider === 'load-error') return route.abort();
      return route.fulfill({ contentType: 'application/javascript', body: `
        window.smartCaptcha = {
          render(container, options) {
            if (location.origin !== ${JSON.stringify(preview)} || container.id !== 'captcha' ||
                options.sitekey !== 'site-fixture' || options.webview !== true) throw new Error('Bad widget configuration');
            setTimeout(() => { options.callback('fixture-token'); options.callback('second-token'); }, 0);
            return 0;
          }, subscribe() {}
        };
        window.dopafitRenderCaptcha();
      ` });
    });
    await page.goto(`${preview}/native-captcha.html#sitekey=site-fixture&nonce=${nonce}`);
    if (provider === 'no-bridge') {
      await expect(page.getByText('Откройте проверку безопасности в приложении DopaFit.')).toBeVisible();
      expect(requests).toBe(0);
      expect(messages).toEqual([]);
    } else {
      await expect.poll(() => messages).toEqual([{ nonce, token: provider === 'success' ? 'fixture-token' : null }]);
      expect(requests).toBe(1);
    }
  });
}

test('diagnostics query cannot replace the product root', async ({ page }) => {
  await page.goto(`${preview}/?diagnostics=1`);
  await expect(page).toHaveURL(`${preview}/workout/home?entry=1`);
  await expect(page.getByRole('link', { name: /diagnostics|\(dev\)/i })).toHaveCount(0);
  expect(await page.evaluate(() => 'dopafitSyncTab' in globalThis)).toBe(false);
});
