import { defineConfig } from '@playwright/test';
const executablePath = process.env.CHROMIUM_PATH;
export default defineConfig({
  testDir: 'tests', workers: 1, fullyParallel: false,
  use: { baseURL: 'http://localhost:8799', viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Taipei', launchOptions: executablePath ? { executablePath } : {} },
  webServer: { command: 'node tests/start.mjs', url: 'http://localhost:8799/api/config', timeout: 60000, reuseExistingServer: false },
});
