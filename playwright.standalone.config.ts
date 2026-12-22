import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/standalone-browser',
  outputDir: 'test-results/m4-browser',
  workers: 1,
  fullyParallel: false,
  timeout: 45000,
  use: {
    baseURL: 'http://localhost:4273',
    trace: 'retain-on-failure',
    locale: 'de-DE',
    launchOptions: { args: ['--lang=de-DE'] },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile',
      use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' },
    },
  ],
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report/m4', open: 'never' }],
  ],
});
