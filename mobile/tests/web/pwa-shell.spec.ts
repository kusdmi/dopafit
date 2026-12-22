import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request as upstreamRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';
import ts from 'typescript';
import type { openIndexedDbStorage as openAdapter } from '../../src/platform/local-storage/indexed-db';

const prefix = 'dopafit-expo-shell-';
const tokenCanary = 'pwa-test-synthetic-access-token';
const privateCanary = 'pwa-test-private-response';
const contentType: Record<string, string> = { '.html': 'text/html', '.js': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon', '.png': 'image/png', '.ttf': 'font/ttf', '.webp': 'image/webp' };

let output: string;
let changedAsset: string;
const releases = ['A', 'B'] as const;
type Release = typeof releases[number];
const expected = {} as Record<Release, { key: string; paths: string[] }>;
const testModules = new Map<string, string>();

test.skip(process.env.WORKOUT_VERIFY_PRODUCTION !== '1', 'Requires production shell artifacts');

test.beforeAll(async () => {
  output = await mkdtemp(join(tmpdir(), 'dopafit-pwa-builds-'));
  // Mount the actual IndexedDB adapter on the production origin via an
  // uncached, test-server-only module entry. It is not part of either export.
  for (const module of ['domain/identity', 'domain/offline-workout', 'domain/personal-workout', 'domain/rest-timer', 'data/local-storage', 'platform/local-storage/values',
    'platform/local-storage/indexed-db']) {
    const source = await readFile(`src/${module}.ts`, 'utf8');
    testModules.set(`/_test/${module}`, ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText);
  }
  const a = join(output, 'A');
  const b = join(output, 'B');
  execFileSync('pnpm', ['exec', 'expo', 'export', '--platform', 'web', '--output-dir', a], { stdio: 'inherit' });
  await cp(a, b, { recursive: true });
  const runtime = '_expo/static/js/web';
  const offlineBundle = (await readdir(join(a, runtime))).find((file) => /^offline-.*\.js$/.test(file));
  if (!offlineBundle) throw new Error('No offline route chunk in production export');
  changedAsset = `/${runtime}/${offlineBundle}`;
  // Simulate distinct exported bytes and a rolling host returning A at one B URL.
  // The fixture intentionally reuses this one URL to exercise integrity/pinning.
  await writeFile(join(b, changedAsset), (await readFile(join(b, changedAsset), 'utf8')) + '\n/* fixture release B */\n');
  for (const release of releases) {
    const root = join(output, release);
    const path = join(root, 'index.html');
    await writeFile(path, (await readFile(path, 'utf8')).replace('</head>',
      `<meta name="fixture-release" content="${release}" /></head>`));
    execFileSync('node', ['scripts/prepare-pwa.mjs', root]);
    const match = /^const SHELL = (.*);$/m.exec(await readFile(join(root, 'sw.js'), 'utf8'));
    if (!match) throw new Error('Worker lacks a shell catalog');
    const { version, integrity } = JSON.parse(match[1]);
    expected[release] = { key: prefix + version, paths: Object.keys(integrity).sort() };
  }
});

test.afterAll(async () => { if (output) await rm(output, { recursive: true, force: true }); });

async function host(realApi = false) {
  let release: Release = 'A';
  let fault = false;
  const server = createServer(async (req, res) => {
    // No browser HTTP cache can masquerade as an offline shell.
    res.setHeader('Cache-Control', 'no-store');
    const { pathname: path, search } = new URL(req.url ?? '/', 'http://localhost');
    if (realApi && path.startsWith('/api/v1/')) {
      // Fixed, disposable upstream. No ambient cookies or arbitrary host forwarding.
      const headers = Object.fromEntries(['authorization', 'content-type', 'content-length']
        .flatMap((key) => req.headers[key] ? [[key, req.headers[key]]] : []));
      const upstream = upstreamRequest({ hostname: '127.0.0.1', port: 8114, path: path + search, method: req.method, headers }, (reply) => {
        res.writeHead(reply.statusCode ?? 502, { 'Content-Type': reply.headers['content-type'] ?? 'application/json' });
        reply.pipe(res);
      });
      upstream.setTimeout(13_000, () => upstream.destroy());
      upstream.once('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      req.pipe(upstream);
      return;
    }
    if (path.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(path.includes('/auth/') ? { access_token: tokenCanary } : { private: privateCanary }));
      return;
    }
    if (req.method !== 'GET' || req.headers.authorization) { res.writeHead(405).end('not static'); return; }
    const testModule = testModules.get(path);
    if (testModule) { res.setHeader('Content-Type', 'application/javascript'); res.end(testModule); return; }
    const wantsPage = req.headers.accept?.includes('text/html') && !path.split('/').at(-1)?.includes('.');
    const file = path === '/' || wantsPage ? '/index.html' : path;
    if (file.includes('..')) { res.writeHead(400).end(); return; }
    try {
      const body = await readFile(join(output, fault && path === changedAsset ? 'A' : release, file));
      res.setHeader('Content-Type', contentType[extname(file)] ?? 'application/octet-stream');
      res.end(body);
    } catch { res.writeHead(404).end('not found'); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    publish(next: Release, incomplete = false) { release = next; fault = incomplete; },
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

async function install(page: Page, url: string) {
  expect((await page.goto(url))?.fromServiceWorker()).toBe(false);
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)).toBe('activated');
}

const cached = (page: Page) => page.evaluate(async (prefix) => Promise.all((await caches.keys())
  .filter((key) => key.startsWith(prefix)).sort().map(async (key) => ({ key, paths: (await (await caches.open(key)).keys())
    .map(({ url }) => new URL(url).pathname).sort() }))), prefix);

async function update(page: Page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const state = new Promise<string>((resolve) => {
      registration.addEventListener('updatefound', () => {
        const candidate = registration.installing!;
        candidate.addEventListener('statechange', () => {
          if (candidate.state === 'installed' || candidate.state === 'redundant') resolve(candidate.state);
        });
      }, { once: true });
    });
    await registration.update();
    return state;
  });
}

const outboxSnapshot = (page: Page, seed = false) => page.evaluate(async ({ moduleUrl, seed }) => {
  const { openIndexedDbStorage }: { openIndexedDbStorage: typeof openAdapter } = await import(moduleUrl);
  const id = '00000000-0000-4000-8000-000000000001';
  const apiEnvironment = 'update-fixture';
  return Promise.all(['A', 'B', 'not-the-owner'].map(async (userId) => {
    const db = await openIndexedDbStorage('pwa-shell-update-fixture', { apiEnvironment, userId });
    try {
      if (seed && userId !== 'not-the-owner') {
        const at = '2026-01-01T10:00:00.000Z';
        const draft = { id, program_id: id, day_id: id, started_at: at, local_date: at.slice(0, 10),
          exercises: [], sets: [{ id, slot_id: id, variant_id: id, weight: 0, reps: userId === 'A' ? 1 : 2, performed_at: at }] };
        await db.transact([{ kind: 'start-workout', workout: { state: 'active', draft } }]);
        await db.transact([{ kind: 'finish-workout', payload: { ...draft, finished_at: at }, queuedAt: Date.parse(at) }]);
      }
      return { workouts: await db.listWorkouts(), pending: await db.listPending() };
    } finally { await db.close(); }
  }));
}, { moduleUrl: new URL('/_test/platform/local-storage/indexed-db', page.url()).href, seed });

test('production shell cold starts after browser exit, on an offline deep link without the host', async () => {
  const site = await host();
  const profile = await mkdtemp(join(tmpdir(), 'dopafit-pwa-profile-'));
  let browser = await chromium.launchPersistentContext(profile);
  try {
    const online = browser.pages()[0];
    await install(online, site.origin);
    expect(await cached(online)).toEqual([expected.A]);
    await browser.close();
    await site.close();

    browser = await chromium.launchPersistentContext(profile, { offline: true });
    const cold = browser.pages()[0];
    const navigation = await cold.goto(`${site.origin}/offline`);
    expect(navigation?.fromServiceWorker()).toBe(true);
    const heading = cold.getByRole('heading', { name: 'Работа без сети' });
    await cold.emulateMedia({ colorScheme: 'light' });
    await expect(heading).toHaveCSS('color', 'rgb(33, 26, 21)');
    await cold.emulateMedia({ colorScheme: 'dark' });
    await expect(heading).toHaveCSS('color', 'rgb(246, 246, 247)');
    await cold.getByRole('link', { name: 'На главную' }).click();
    await expect(cold).toHaveURL(`${site.origin}/workout/home?entry=1`);
    await expect(cold.getByRole('heading', { name: 'Твоё тело — твоя крепость.' })).toBeVisible();
    expect((await cold.reload())?.fromServiceWorker()).toBe(true);
    const id = '00000000-0000-4000-8000-000000000001';
    const deepLink = `${site.origin}/workout/workout-summary?sessionId=${id}&clientId=${id}`;
    expect((await cold.goto(deepLink))?.fromServiceWorker()).toBe(true);
    await expect(cold).toHaveURL(deepLink);
    await expect(cold.getByText('Нет интернета. Подключитесь к сети, чтобы войти.')).toBeVisible();
    expect(await cached(cold)).toEqual([expected.A]);
    for (const path of ['/api/v1/users/me', '/workout-finish-test', '/unknown', '/missing.png']) {
      const notAllowed = await browser.newPage();
      await expect(notAllowed.goto(site.origin + path)).rejects.toThrow();
      await notAllowed.close();
    }
  } finally {
    await browser.close();
    await site.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('release Web signs in both roles through the same origin against the isolated API', async ({ context }) => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires the isolated API');
  const password = process.env.WORKOUT_TEST_PASSWORD;
  if (!password) throw new Error('Set the isolated API fixture password');
  const tag = 'release-' + Date.now().toString(36);
  execFileSync('bash', ['scripts/seed-trainer-client-test.sh', tag]);
  const site = await host(true);
  try {
    for (const [role, destination, title] of [['athlete', 'programs', 'Программы'], ['coach', 'trainer', 'Клиенты']]) {
      const page = await context.newPage();
      await page.goto(`${site.origin}/workout/${destination}`);
      await expect(page.getByRole('heading', { name: 'Вход по паролю' })).toBeVisible();
      await page.getByLabel('Email', { exact: true }).fill(`${role}-${tag}@dopafit.dev`);
      await page.getByLabel('Пароль', { exact: true }).fill(password);
      const profile = page.waitForResponse((response) => response.url() === `${site.origin}/api/v1/users/me` && response.ok());
      await page.getByRole('button', { name: 'Войти', exact: true }).click();
      expect((await profile).fromServiceWorker()).toBe(false);
      await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
      await page.close();
    }
  } finally { await site.close(); }
});

test('production worker neither intercepts API nor stores credentials or private bodies', async ({ page }) => {
  const site = await host();
  try {
    await install(page, site.origin);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const calls = [
      ['GET', '/api/v1/users/me'], ['POST', '/api/v1/auth/login'], ['PUT', '/api/v1/measurements/example'],
      ['PATCH', '/api/v1/workouts/sets/example'], ['DELETE', '/api/v1/auth/fixture'],
      ['GET', '/manifest.json'], ['POST', '/offline'],
    ] as const;
    for (const [method, path] of calls) {
      const observed = page.waitForResponse((response) => response.url() === site.origin + path && response.request().method() === method);
      const result = await page.evaluate(async ({ path, method, auth }) => {
        const r = await fetch(path, { method, headers: method === 'GET' ? { Authorization: `Bearer ${auth}` } : {} });
        return { status: r.status, data: await r.text() };
      }, { path, method, auth: tokenCanary });
      expect((await observed).fromServiceWorker()).toBe(false);
      expect(result.status).toBe(path.startsWith('/api/') ? 200 : 405);
      if (path.startsWith('/api/')) expect(result.data).toContain(path.includes('/auth/') ? tokenCanary : privateCanary);
    }
    expect(await cached(page)).toEqual([expected.A]);
    expect(await page.evaluate(async (canaries) => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          const response = (await cache.match(request))!;
          if (request.headers.has('authorization') || canaries.some((key) => request.url.includes(key))) return false;
          const body = await response.text();
          if (canaries.some((key) => body.includes(key))) return false;
        }
      }
      return true;
    }, [tokenCanary, privateCanary])).toBe(true);
  } finally { await site.close(); }
});

test('failed B is inert; two tabs stay on A until both close, then B keeps pending IndexedDB data', async ({ context, page }) => {
  const site = await host();
  try {
    await install(page, `${site.origin}/offline`);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const second = await context.newPage();
    expect((await second.goto(`${site.origin}/offline`))?.fromServiceWorker()).toBe(true);
    const marker = (tab: Page) => tab.locator('meta[name="fixture-release"]');
    await expect(marker(page)).toHaveAttribute('content', 'A');
    await expect(marker(second)).toHaveAttribute('content', 'A');
    await second.evaluate(() => { document.body.dataset.liveTab = 'unchanged'; });
    const before = await outboxSnapshot(page, true);
    for (const [i, userId] of ['A', 'B'].entries()) {
      expect(before[i].workouts).toHaveLength(1);
      expect(before[i].workouts[0].draft.sets[0].reps).toBe(i + 1);
      expect(before[i].pending).toEqual([expect.objectContaining({ owner: { apiEnvironment: 'update-fixture', userId },
        kind: 'workout-finish', delivery: { state: 'pending', attempts: 0 } })]);
    }
    expect(before[2]).toEqual({ workouts: [], pending: [] });
    await page.evaluate(() => caches.open('unrelated-cache'));

    site.publish('B', true);
    expect(await update(page)).toBe('redundant');
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting)).toBe(false);
    expect((await cached(second)).filter(({ paths }) => paths.length)).toEqual([expected.A]);
    expect(await outboxSnapshot(second)).toEqual(before);

    site.publish('B');
    const candidateEvent = context.waitForEvent('serviceworker');
    expect(await update(page)).toBe('installed');
    const candidate = await candidateEvent;
    await expect.poll(() => cached(second)).toEqual([expected.A, expected.B].sort((a, b) => a.key.localeCompare(b.key)));
    await expect(marker(page)).toHaveAttribute('content', 'A');
    await expect(marker(second)).toHaveAttribute('content', 'A');
    expect(await second.evaluate((asset) => fetch(asset).then((r) => r.text()).then((js) => js.includes('fixture release B')), changedAsset)).toBe(false);
    await page.close();
    expect(await second.evaluate(async () => ({ waiting: !!(await navigator.serviceWorker.ready).waiting,
      live: document.body.dataset.liveTab }))).toEqual({ waiting: true, live: 'unchanged' });
    expect(await outboxSnapshot(second)).toEqual(before);

    const next = await context.newPage();
    await second.close();
    await expect.poll(() => candidate.evaluate(async (prefix) => (await caches.keys()).filter((key) => key.startsWith(prefix)), prefix))
      .toEqual([expected.B.key]);
    await context.setOffline(true);
    expect((await next.goto(`${site.origin}/offline`))?.fromServiceWorker()).toBe(true);
    await expect(marker(next)).toHaveAttribute('content', 'B');
    await expect(next.getByRole('heading', { name: 'Работа без сети' })).toBeVisible();
    expect(await next.evaluate((asset) => fetch(asset).then((r) => r.text()).then((js) => js.includes('fixture release B')), changedAsset)).toBe(true);
    expect(await cached(next)).toEqual([expected.B]);
    expect(await next.evaluate(() => caches.has('unrelated-cache'))).toBe(true);
    await context.setOffline(false);
    expect(await outboxSnapshot(next)).toEqual(before);
  } finally { await site.close(); }
});
