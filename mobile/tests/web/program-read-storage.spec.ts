import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import ts from 'typescript';
import type * as dbModule from '../../src/platform/read-models/indexed-db';
import type * as storeModule from '../../src/platform/read-models/program-store';

const prefix = '/_read-test/';
const modules = ['domain/identity', 'domain/offline-workout', 'domain/rest-timer', 'data/programs/models', 'platform/read-models/database',
  'platform/read-models/indexed-db', 'platform/read-models/program-store'];

test('real IndexedDB fences concurrent tickets, detached generations and the same UUID in another API origin', async ({ page }) => {
  await page.route(`**${prefix}**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(prefix.length);
    if (!modules.includes(path)) return route.abort();
    const source = await readFile(resolve('src', `${path}.ts`), 'utf8');
    await route.fulfill({ contentType: 'text/javascript', body: ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText });
  });
  await page.goto('/');
  const result = await page.evaluate(async (prefix) => {
    const { openIndexedReadDatabase }: typeof dbModule = await import(`${prefix}platform/read-models/indexed-db`);
    const { createProgramStorage }: typeof storeModule = await import(`${prefix}platform/read-models/program-store`);
    // No notifications: exercise only the durable guards, as if an old tab were suspended.
    const events = { send() {}, subscribe: () => () => {}, close() {} };
    const a = { apiEnvironment: 'https://one.example', userId: 'aaaaaaaa-0000-4000-8000-000000000000' };
    const b = { ...a, userId: 'bbbbbbbb-0000-4000-8000-000000000000' };
    const anotherOrigin = { ...a, apiEnvironment: 'https://two.example' };
    const id = 'cccccccc-0000-4000-8000-000000000000';
    const current = () => true;
    const snapshot = (name: string) => ({ kind: 'catalog', snapshot: { checkedAt: 1, scope: 'personal:standard=false',
      entries: [{ id, name, kind: 'custom', dayCount: 1, exerciseCount: 1 }] } } as const);
    const tree = (name: string) => ({ kind: 'download', value: { id, name, kind: 'custom', days: [], downloadedAt: 1, checkedAt: 1 } } as const);
    const first = createProgramStorage(await openIndexedReadDatabase('read-fence-contract'), events);
    const second = createProgramStorage(await openIndexedReadDatabase('read-fence-contract'), events);
    try {
      await first.sessionStorage.writeSelection(a);
      const left = first.bind({ owner: a, isCurrent: current });
      await second.sessionStorage.readSelection();
      const right = second.bind({ owner: a, isCurrent: current });
      const old = (await left.begin('catalog', current))!;
      const newer = (await right.begin('catalog', current))!;
      const newerAccepted = await right.commit(newer, snapshot('new catalog'), current);
      const oldAccepted = await left.commit(old, snapshot('old catalog'), current);
      const newestName = (await left.list())?.entries[0]?.name;
      const download = (await left.begin(`program:${id}`, current))!;
      await left.commit(download, tree('saved A'), current);
      const removeRace = (await left.begin(`program:${id}`, current))!;
      await right.removeDownload(id);
      const resurrected = await left.commit(removeRace, tree('removed'), current);
      const seed = (await left.begin(`program:${id}`, current))!;
      await left.commit(seed, tree('saved A'), current);
      const oldGeneration = (await left.begin(`program:${id}`, current))!;

      await second.sessionStorage.writeSelection(undefined);
      await second.sessionStorage.writeSelection(b);
      const bList = await second.bind({ owner: b, isCurrent: current }).list();
      await second.sessionStorage.writeSelection(undefined);
      await second.sessionStorage.writeSelection(anotherOrigin);
      const otherStore = second.bind({ owner: anotherOrigin, isCurrent: current });
      const otherList = await otherStore.list();
      const otherDownload = await otherStore.getDownload(id);
      await second.sessionStorage.writeSelection(undefined);
      await second.sessionStorage.writeSelection(a);
      const lateAccepted = await left.commit(oldGeneration, tree('stale A'), current);
      const detachedRead = await left.getDownload(id).then(() => 'returned', () => 'closed');
      const saved = await second.bind({ owner: a, isCurrent: current }).getDownload(id);
      return { newerAccepted, oldAccepted, newestName, resurrected, bList, otherList, otherDownload,
        lateAccepted, detachedRead, saved: saved?.name };
    } finally { await first.close(); await second.close(); }
  }, prefix);
  expect(result).toEqual({ newerAccepted: true, oldAccepted: false, newestName: 'new catalog', resurrected: false,
    bList: undefined, otherList: undefined, otherDownload: undefined, lateAccepted: false, detachedRead: 'closed', saved: 'saved A' });
});
