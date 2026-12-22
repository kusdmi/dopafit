import { expect, test } from '@playwright/test';

test('runs the local history contract on real IndexedDB', async ({ page }) => {
  await page.goto('/storage-diagnostics?action=history');
  await expect(page.getByText('History contract: 4/4 PASS')).toBeVisible({ timeout: 35_000 });
  await expect(page.getByText(/^PASS — History /)).toHaveCount(4);
});

test('history distinguishes empty storage from a read failure without initializing or migrating it', async ({ page }) => {
  test.skip(process.env.WORKOUT_API_INTEGRATION !== '1', 'Requires the flagged diagnostic route');
  await page.addInitScript(() => localStorage.setItem('dopafit.session-selection.v1', JSON.stringify({
    apiEnvironment: 'http://127.0.0.1:8114', userId: '90000000-0000-4000-a000-000000000010',
  })));
  await page.goto('/workout-finish-test');
  await page.getByRole('button', { name: 'Local workout history (dev)' }).click();
  const status = page.getByTestId('workout-history-status');
  await expect(status).toHaveText('Локальная история закрыта.');
  await page.getByRole('button', { name: 'Open saved local data' }).click();
  await expect(status).toHaveText('Нет локально завершённых тренировок.');
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);

  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('dopafit-workout-finish-test', 4);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { request.result.close(); resolve(); };
  }));
  await page.getByRole('button', { name: 'Refresh local history' }).click();
  await expect(status).toHaveText('Не удалось прочитать локальную историю.');
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([{ name: 'dopafit-workout-finish-test', version: 4 }]);
});
