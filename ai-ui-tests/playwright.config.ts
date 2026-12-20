import { defineConfig } from '@playwright/test';

export default defineConfig({
  timeout: 30_000,
  // CI chargée : assertions plus patientes (évite les flaky toContainText à 5 s)
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  projects: [
    {
      name: 'demo',
      testDir: './tests/e2e',
      testIgnore: /(zero-knowledge|user-story-edition|us-.+)\.spec\.ts$/,
      use: {
        baseURL: 'http://localhost:5173/demo',
        headless: true,
        screenshot: 'only-on-failure',
        trace: 'on-first-retry',
      },
      webServer: {
        // Sert la racine ai-ui-tests/ : la démo importe ../src/auth.js (hors demo/)
        command: 'npx http-server . -p 5173 -s',
        url: 'http://localhost:5173/demo/',
        reuseExistingServer: !process.env.CI,
      },
    },
    {
      name: 'flask',
      testDir: './tests/e2e',
      testMatch: /(zero-knowledge|user-story-edition|us-.+)\.spec\.ts$/,
      workers: 1,
      timeout: 60_000,
      use: {
        baseURL: 'http://127.0.0.1:5001',
        headless: true,
        screenshot: 'only-on-failure',
        trace: 'on-first-retry',
      },
      webServer: {
        command: 'python ../scripts/serve-e2e.py',
        url: 'http://127.0.0.1:5001/login',
        reuseExistingServer: false,
        timeout: 30_000,
      },
    },
  ],
});
