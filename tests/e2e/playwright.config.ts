import { defineConfig } from '@playwright/test';

// Runs against a running stack:
//   docker compose --profile test up -d --build
//   cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test
export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1, // the lab is one shared environment; reset between files
  fullyParallel: false,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.LAB_URL ?? 'https://localhost:8443',
    ignoreHTTPSErrors: true, // Caddy's local CA is usually not trusted in CI
    trace: 'retain-on-failure',
  },
});
