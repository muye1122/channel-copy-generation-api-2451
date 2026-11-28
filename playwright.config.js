import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT || 4173);

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: 'chromium',
    channel: 'msedge',
    headless: true,
    viewport: { width: 1360, height: 940 },
    trace: 'off',
    screenshot: 'off',
    video: 'off'
  },
  webServer: {
    command: 'npm run build && node server.js',
    url: `http://127.0.0.1:${port}/api/health`,
    env: {
      PORT: String(port),
      MOCK_LATENCY_MS: '120',
      DAILY_CHANNEL_CAP: '200'
    },
    reuseExistingServer: false,
    timeout: 120_000
  }
});
