// End-to-end tests: the real app in Safari's engine (WebKit) and in Chromium, on this Mac's GPU.
//   npm test                 everything, both browsers
//   npx playwright test --project webkit tests/journey.spec.js
// The tests run against a throwaway copy of layouts/ (test-results/layouts); the real files are never written.
import { defineConfig } from '@playwright/test';
import { CHROMIUM_ARGS } from './scripts/browser.mjs';

export const DEV_PORT = 5199;      // the app as `npm run dev` serves it
export const BUILT_PORT = 5198;    // the built site (dist) as `npm run preview` serves it
export const DEMO_PORT = 5197;     // the hosted demo (`npm run build:demo`), under /yard-world/ as on GitHub Pages

export default defineConfig({
  testDir: 'tests',
  outputDir: 'test-results/artifacts',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  // one at a time: there is one GPU, and the frame-rate measurements must not share it
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${DEV_PORT}`,
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  },
  projects: [
    // channel "chromium" is the full browser in its new headless mode, which can use the GPU (Metal)
    { name: 'chromium', use: { browserName: 'chromium', channel: 'chromium', launchOptions: { args: CHROMIUM_ARGS } } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'node tests/serve.mjs',
    url: `http://127.0.0.1:${DEV_PORT}/__yard/ready`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'pipe',
    env: { YARD_DEV_PORT: String(DEV_PORT), YARD_BUILT_PORT: String(BUILT_PORT), YARD_DEMO_PORT: String(DEMO_PORT) },
  },
});
