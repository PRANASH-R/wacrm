import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/foundation',
  testMatch: '**/*.pw.ts',
  fullyParallel: false,
  workers: 1,
  use: {
    browserName: 'chromium',
    baseURL: process.env.FOUNDATION_STAGING_URL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
})
