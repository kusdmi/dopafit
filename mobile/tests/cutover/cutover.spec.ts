import { execFile as execWithCallback } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { connect } from 'node:tls';
import { chromium, webkit, expect, test, type BrowserContext, type Page } from '@playwright/test';

const execFile = promisify(execWithCallback);
const { CUTOVER_ORIGIN: origin, CUTOVER_PROJECT: project, CUTOVER_ENV_FILE: envFile, CUTOVER_CONTEXT: dockerContext,
  CUTOVER_EXPO_IMAGE: expo, CUTOVER_LEGACY_IMAGE: legacy, CUTOVER_TEST_PASSWORD: password } = process.env;

function launchProfile(profile: string, pin: string) {
  return chromium.launchPersistentContext(profile, { args: [`--ignore-certificate-errors-spki-list=${pin}`] }).then((browser) => {
    browser.setDefaultTimeout(12_000);
    browser.setDefaultNavigationTimeout(15_000);
    return browser;
  });
}

function peerFingerprint(port: number) {
  // Node has the temporary Caddy CA; Chromium trusts only this validated leaf key.
  return new Promise<string>((resolvePin, reject) => {
    const socket = connect({ host: '127.0.0.1', port, servername: 'localhost' }, () => {
      try {
        const cert = new X509Certificate(socket.getPeerCertificate().raw);
        resolvePin(createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64'));
      } catch (error) { reject(error); }
      finally { socket.destroy(); }
    });
    socket.setTimeout(5_000, () => socket.destroy(new Error('Local TLS handshake timed out')));
    socket.once('error', reject);
  });
}

async function switchImage(image: string) {
  const compose = ['--context', dockerContext!, 'compose', '--project-name', project!, '--env-file', envFile!,
    '-f', resolve('../deploy/docker-compose.expo-smoke.yml')];
  const options = { env: { ...process.env, CUTOVER_IMAGE: image } };
  if (image === expo && legacy) {
    await execFile('docker', [...compose, 'stop', 'app'], options);
    await execFile('docker', [...compose, 'run', '--rm', '--no-deps', 'app', 'node', 'backend/dist/platform/db/migrate.js'], options);
  }
  await execFile('docker', [...compose, 'up', '-d', '--no-deps', '--force-recreate', 'app'], options);
  await expect.poll(async () => (await fetch(`${origin}/health/ready`).catch(() => undefined))?.status, { timeout: 45_000 }).toBe(200);
}

const isControlled = (page: Page) => page.evaluate(() => !!navigator.serviceWorker.controller);
const status = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state);
const cacheKeys = (page: Page) => page.evaluate(() => caches.keys());
const legacyEntry = (page: Page) => page.locator('script[src^="/assets/"]').first();
const expoEntry = (page: Page) => page.locator('script[src^="/_expo/static/"]').first();
const marker = 'dopafit-cutover-smoke';
const modern = /^dopafit-expo-shell-/;

async function workerWaiting(page: Page) {
  await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state)).toBe('installed');
}

async function expectControlledShell(context: BrowserContext, path: string, entry: (page: Page) => ReturnType<typeof expoEntry>) {
  // Closing all controlled pages is the activation barrier. In case navigation
  // races it, close that tab too, so it cannot keep the outgoing worker alive.
  let result!: Page;
  await expect.poll(async () => {
    result = await context.newPage();
    await result.goto(`${origin}${path}`);
    if (await entry(result).count() && await isControlled(result)) return true;
    await result.close();
    return false;
  }).toBe(true);
  return result;
}

async function checkIngress() {
  const get = (path: string, accept = '*/*') => fetch(`${origin}${path}`, { headers: { accept }, redirect: 'manual' });
  const worker = await get('/sw.js');
  expect(worker.status).toBe(200);
  expect(worker.headers.get('cache-control')).toBe('no-cache');
  const match = /^const SHELL = (.*);$/m.exec(await worker.text());
  expect(match).not.toBeNull();
  const shell = JSON.parse(match![1]) as { entry: string; integrity: Record<string, string> };
  expect(shell.entry).toBe('/index.html');
  const app = await get(shell.entry);
  expect(app.headers.get('cache-control')).toBe('no-cache');
  const html = await app.text();
  expect(html).toContain('href="/manifest.webmanifest"');
  for (const [path, expected] of Object.entries(shell.integrity)) {
    const response = await get(path);
    expect(response.status, path).toBe(200);
    expect(`sha256-${createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('base64')}`, path).toBe(expected);
  }
  for (const path of ['/', '/workout/active?draftId=00000000-0000-4000-8000-000000000001', '/workout/programs/', '/invite/Case_Sensitive-7']) {
    const response = await get(path, 'text/html');
    expect(response.status, path).toBe(200);
    expect(response.headers.get('cache-control'), path).toBe('no-cache');
    expect(await response.text(), path).toBe(html);
  }
  for (const path of ['/_expo/static/js/web/missing.js', '/assets/missing', '/icons/missing', '/mockServiceWorker.js']) {
    const response = await get(path, 'text/html');
    expect(response.status, path).toBe(404);
    expect(await response.text(), path).not.toBe(html);
  }
  const api = await get('/api/v1/cutover-not-found', 'text/html');
  expect(api.status).toBe(404);
  expect(api.headers.get('content-type')).toContain('application/json');
  expect((await get('/health/ready')).status).toBe(200);
  expect((await get('/health/live')).status).toBe(200);
  const manifest = await get('/manifest.webmanifest');
  expect(manifest.headers.get('cache-control')).toBe('no-cache');
  expect(await manifest.json()).toMatchObject({ name: 'DopaFit', id: '/', start_url: '/', scope: '/', display: 'standalone' });
  const legal = await get('/legal/personal-data.html', 'text/html');
  expect(legal.status).toBe(200);
  expect(await legal.text()).toContain('персональных данных');
}

function requireSmokeEnvironment() {
  if (!origin || !/^https:\/\/localhost:[0-9]+$/.test(origin) || !project || !/^dopafit-cutover-[a-f0-9]{10}$/.test(project)
      || !envFile || !dockerContext || !expo || !password || !process.env.NODE_EXTRA_CA_CERTS) {
    throw new Error('Run this smoke only via deploy/expo-cutover-smoke.sh');
  }
  return { origin, expo, password };
}

test('real HTTPS ingress serves the Expo release, deep links and offline cold start', async () => {
  const { origin, expo, password } = requireSmokeEnvironment();
  if (legacy) await switchImage(expo);
  await checkIngress();
  const pin = await peerFingerprint(Number(new URL(origin).port));
  const profile = await mkdtemp(join(tmpdir(), 'dopafit-cutover-profile-'));
  const start = () => launchProfile(profile, pin);
  let context: BrowserContext | undefined;
  try {
    context = await start();
    const page = context.pages()[0]!;
    await page.goto(`${origin}/invite/Case_Sensitive-7`);
    await expect.poll(() => status(page)).toBe('activated');
    await page.goto(`${origin}/invite/Case_Sensitive-7`);
    await expect.poll(() => isControlled(page)).toBe(true);
    await expect(page).toHaveURL(`${origin}/workout/programs?invite=Case_Sensitive-7`);
    await expect(page.getByLabel('Код приглашения', { exact: true })).toHaveValue('Case_Sensitive-7');
    const cdp = await context.newCDPSession(page);
    expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([]);
    await cdp.detach();
    const policy = page.getByRole('link', { name: 'Политика обработки персональных данных' });
    await expect(policy).toHaveAttribute('href', '/legal/personal-data.html');
    await expect(policy).toHaveAttribute('target', '_blank');
    const popupOpened = page.waitForEvent('popup');
    await policy.click();
    const popup = await popupOpened;
    await expect(popup).toHaveURL(`${origin}/legal/personal-data.html`);
    await popup.close();
    await page.evaluate((name) => localStorage.setItem(name, 'preserved'), marker);

    // Relaunch the same profile cold, without any network.
    await context.close();
    context = await start();
    await context.setOffline(true);
    const offline = context.pages()[0]!;
    expect((await offline.goto(origin))?.fromServiceWorker()).toBe(true);
    await expect(offline).toHaveURL(`${origin}/workout/home?entry=1`);
    expect((await offline.goto(`${origin}/workout/active?draftId=00000000-0000-4000-8000-000000000001`))?.fromServiceWorker()).toBe(true);
    await expect(offline.getByText('Нет интернета. Подключитесь к сети, чтобы войти.')).toBeVisible();
    expect(await offline.evaluate((name) => localStorage.getItem(name), marker)).toBe('preserved');
    await context.setOffline(false);
    await offline.getByLabel('Email', { exact: true }).fill('client@dopafit.dev');
    await offline.getByLabel('Пароль', { exact: true }).fill(password);
    const profileRead = offline.waitForResponse((response) => response.url() === `${origin}/api/v1/users/me` && response.ok());
    await offline.getByRole('button', { name: 'Войти', exact: true }).click();
    expect((await profileRead).fromServiceWorker()).toBe(false);
    await expect(offline.getByRole('navigation', { name: 'Основные разделы' })).toBeVisible();
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('WebKit opens the Expo deep link and reloads its shell offline', async () => {
  const { origin } = requireSmokeEnvironment();
  test.skip(process.env.CUTOVER_WEBKIT !== '1', 'Install Playwright WebKit and set CUTOVER_WEBKIT=1');
  // The smoke script already validated this isolated origin with the temporary Caddy CA.
  const browser = await webkit.launch();
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.goto(`${origin}/invite/Case_Sensitive-7`);
    await expect(page.getByLabel('Код приглашения', { exact: true })).toHaveValue('Case_Sensitive-7');
    await expect.poll(() => status(page)).toBe('activated');
    await page.goto(`${origin}/workout/programs`);
    await expect.poll(() => isControlled(page)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Нет интернета. Подключитесь к сети, чтобы войти.')).toBeVisible();
  } finally { await browser.close(); }
});

test('legacy → Expo → legacy worker handoff preserves the installed browser profile', async () => {
  const { origin, expo, password } = requireSmokeEnvironment();
  test.skip(!legacy, 'Set CUTOVER_LEGACY_IMAGE to a previously deployed image to rehearse the handoff');
  await switchImage(legacy!);
  const pin = await peerFingerprint(Number(new URL(origin).port));
  const profile = await mkdtemp(join(tmpdir(), 'dopafit-cutover-profile-'));
  const start = () => launchProfile(profile, pin);
  let context: BrowserContext | undefined;
  try {
    context = await start();
    const old = context.pages()[0]!;
    await old.goto(origin);
    await expect.poll(() => status(old)).toBe('activated');
    await old.reload();
    await expect.poll(() => isControlled(old)).toBe(true);
    await expect(legacyEntry(old)).toHaveCount(1);
    const oldCaches = (await cacheKeys(old)).filter((key) => key.startsWith('dopafit-') && !modern.test(key));
    expect(oldCaches.length).toBeGreaterThan(0);
    await old.evaluate((name) => localStorage.setItem(name, 'preserved'), marker);

    await switchImage(expo);
    await checkIngress();
    await workerWaiting(old);
    await old.reload();
    await expect(legacyEntry(old)).toHaveCount(1); // No hot swap of the open legacy tab.
    await old.close();
    const installed = await expectControlledShell(context, '/invite/Case_Sensitive-7', expoEntry);
    await expect(installed).toHaveURL(`${origin}/workout/programs?invite=Case_Sensitive-7`);
    expect(await installed.evaluate((name) => localStorage.getItem(name), marker)).toBe('preserved');
    for (const key of oldCaches) expect(await cacheKeys(installed)).toContain(key);

    await switchImage(legacy!);
    await workerWaiting(installed);
    await installed.reload();
    await expect(expoEntry(installed)).toHaveCount(1); // Expo tab remains pinned until it closes.
    await installed.close();
    const restored = await expectControlledShell(context, '/', legacyEntry);
    expect(await restored.evaluate((name) => localStorage.getItem(name), marker)).toBe('preserved');
    const login = await fetch(`${origin}/api/v1/auth/login`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contact: 'client@dopafit.dev', password }) });
    expect(login.status).toBe(200);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
