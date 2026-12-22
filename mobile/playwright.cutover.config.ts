import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/cutover',
  workers: 1,
  timeout: 120_000,
});
