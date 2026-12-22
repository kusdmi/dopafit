import { expect, test } from '@playwright/test';
import { SYNC_CHECK_COUNT } from '../sync/contract';

test('runs the sync contract on real IndexedDB', async ({ page }) => {
  await page.goto('/storage-diagnostics');
  await expect(page.getByRole('heading', { name: 'Local storage diagnostics' })).toBeVisible({ timeout: 35_000 });
  await page.getByRole('button', { name: 'Run sync checks' }).click();
  await expect(page.getByText(/^Sync contract:/)).toBeVisible();
  await expect(page.getByText(/^PASS — /)).toHaveCount(SYNC_CHECK_COUNT);
  await expect(page.getByText(/^FAIL — /)).toHaveCount(0);
});

test('two Chromium tabs share one durable sender lease', async ({ context, page }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto('/storage-diagnostics?action=tab-fixture');
    await tab.waitForFunction(() => !!globalThis.dopafitSyncTab, undefined, { timeout: 35_000 });
  }
  const name = 'dopafit-test-tabs'; // new Playwright context, transient IndexedDB
  await page.evaluate((db) => globalThis.dopafitSyncTab!.hold(db), name);
  try {
    expect(await other.evaluate((db) => globalThis.dopafitSyncTab!.compete(db), name)).toEqual({
      acked: 0, sent: 0, state: 'in_flight',
    });
  } finally {
    expect(await page.evaluate(() => globalThis.dopafitSyncTab!.finish())).toBe(1);
  }
  expect(await other.evaluate((db) => globalThis.dopafitSyncTab!.compete(db), name)).toEqual({
    acked: 0, sent: 0, state: 'acked',
  });
});
