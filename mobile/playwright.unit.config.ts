import { defineConfig } from '@playwright/test';

// Pure application/domain contracts: no HTTP server, browser, API or Docker.
export default defineConfig({
  testDir: './tests/web',
  testMatch: ['session-contract.spec.ts', 'trainer-client-contract.spec.ts', 'measurements-domain.spec.ts',
    'release-runtime-contract.spec.ts'],
  timeout: 15_000,
});
