// Starts a headless browser with the graphics card switched on: Playwright's own Chromium or WebKit
// build (WebKit is Safari's engine). Install them once with `npx playwright install webkit chromium`.
import { chromium, webkit } from '@playwright/test';

/** Chromium needs to be told to use the Mac's GPU (Metal) when it has no window. */
export const CHROMIUM_ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];

/** name: 'chromium' (default) or 'webkit'. */
export async function launchBrowser(name = 'chromium') {
  try {
    if (name === 'webkit') return await webkit.launch({ headless: true });
    return await chromium.launch({ channel: 'chromium', headless: true, args: CHROMIUM_ARGS });
  } catch (err) {
    throw new Error(`The ${name} browser could not be started. Run "npx playwright install webkit chromium" once. ${err.message || ''}`);
  }
}
