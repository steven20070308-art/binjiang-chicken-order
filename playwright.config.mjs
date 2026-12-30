import { defineConfig } from '@playwright/test';
const executablePath = process.env.CHROMIUM_PATH;
export default defineConfig({
  testDir: 'tests',
  use: { viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Taipei', launchOptions: executablePath ? { executablePath } : {} },
});
