import { expect, test } from '@playwright/test';

const heading = 'Local storage diagnostics';

test('runs the storage contract on real IndexedDB', async ({ page }) => {
  await page.goto('/storage-diagnostics');
  await expect(page.getByRole('heading', { name: heading })).toBeVisible({ timeout: 35_000 });
  await page.getByRole('button', { name: 'Run contract checks' }).click();
  await expect(page.getByText(/^Contract:/)).toBeVisible();
  await expect(page.getByText(/^(PASS|FAIL) — /)).toHaveText([
    'PASS — Atomic commit',
    'PASS — Rollback after earlier writes',
    'PASS — Database reopen',
    'PASS — Owner and environment isolation',
    'PASS — Duplicate operation rejected',
    'PASS — Stable pending order',
    'PASS — Upgrade v1 without losing data',
    'PASS — Unknown schema preserved',
    'PASS — No false acknowledgment on failed write',
    'PASS — Workout finish is atomic, immutable and owner-scoped',
    'PASS — Failed finish commit keeps the draft active',
  ]);
});

test('diagnostics survives online page reload and follows system theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?diagnostics=1');
  await page.getByRole('link', { name: `${heading} (dev)` }).click({ timeout: 35_000 });
  const title = page.getByRole('heading', { name: heading });
  await expect(title).toHaveCSS('color', 'rgb(33, 26, 21)');
  await expect(page.getByText('Local records: 0')).toBeVisible();
  await expect(page.getByText('Pending operations: 0')).toBeVisible();
  await page.getByRole('button', { name: 'Save synthetic record' }).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await expect(page.getByText('Local records: 1')).toBeVisible();
  await expect(page.getByText('Pending operations: 1')).toBeVisible();
  const label = await page.getByText(/^Fixture /).innerText();
  await page.reload();
  await expect(page.getByText('Read from local storage')).toBeVisible();
  await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByText('Local records: 1')).toBeVisible();
  await expect(page.getByText('Pending operations: 1')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(title).toHaveCSS('color', 'rgb(246, 246, 247)');
});
