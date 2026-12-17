import { defineConfig, devices } from '@playwright/test';
import { VIEWPORTS } from './src/helpers';

export default defineConfig({
  testDir: './tests',
  globalSetup: './src/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], viewport: VIEWPORTS.mobile, isMobile: true, hasTouch: true },
    },
    { name: 'tablet', use: { ...devices['Desktop Chrome'], viewport: VIEWPORTS.tablet } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: VIEWPORTS.desktop } },
  ],
});
