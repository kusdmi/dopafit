import { defineConfig } from '@playwright/test';

const port = 4191;
const origin = `http://localhost:${port}`;
const previewPort = 4194;
const production = process.env.WORKOUT_VERIFY_PRODUCTION === '1';
const integration = process.env.WORKOUT_API_INTEGRATION === '1';

export default defineConfig({
  testDir: './tests/web',
  timeout: 45_000,
  use: { browserName: 'chromium', baseURL: origin },
  webServer: [{
    command: `pnpm exec expo start --web --localhost --port ${port}`,
    env: { CI: '1', EXPO_NO_DOTENV: '1', DOPAFIT_TEST_HARNESS: '1' },
    url: origin,
    reuseExistingServer: false,
    timeout: 120_000,
  }, ...(production ? [{
    command: `mkdir -p .expo && out=$(mktemp -d .expo/workout-prod-XXXXXX) || exit 1; `
      + `trap 'rm -rf "$out"' EXIT; pnpm exec expo export --platform web --output-dir "$out" `
      + `&& node scripts/prepare-pwa.mjs "$out" && node scripts/check-release-artifacts.mjs "$out" && node scripts/serve-export.mjs "$out" ${previewPort}`,
    env: { CI: '1', EXPO_NO_DOTENV: '1', DOPAFIT_TEST_HARNESS: '0' },
    url: `http://localhost:${previewPort}`,
    reuseExistingServer: false,
    timeout: 120_000,
  }] : []), ...(integration ? [{
    command: `mkdir -p .expo && out=$(mktemp -d .expo/auth-preview-XXXXXX) || exit 1; `
      + `trap 'rm -rf "$out"' EXIT; pnpm exec expo export --dev --platform web --output-dir "$out" `
      + `&& node scripts/prepare-auth-offline-preview.mjs "$out" && pnpm exec expo serve "$out" --port 4193`,
    // Static dev preview has no Metro HMR server. Split dev chunks can ask HMR
    // to register a bundle after disconnect and trigger an unrelated reload.
    env: { CI: '1', EXPO_NO_DOTENV: '1', DOPAFIT_TEST_HARNESS: '1', EXPO_NO_BUNDLE_SPLITTING: '1' },
    url: 'http://localhost:4193',
    reuseExistingServer: false,
    timeout: 120_000,
  }] : [])],
});
