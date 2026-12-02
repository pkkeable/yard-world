// Frame rate on this Mac's GPU, on Best (high) and Faster (low), in each browser.
// Writes test-results/fps-<browser>.json and test-results/performance.md, and the full-size pictures in
// test-results/screenshots/ (the README's pictures are copies of those).
//
// How it is measured: window.__yard.measure() draws 120 frames back to back and waits for the GPU to
// finish them, so the number is the cost of one frame, not capped by the screen's refresh rate.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, expect, OUT, SHOTS, openYard } from './helpers.js';

const VIEWS = ['eye', 'overview', 'pool', 'terrace', 'top'];
const SIZE = { width: 1920, height: 1080 };
const fpsFile = (project) => path.join(OUT, `fps-${project}.json`);

function record(project, patch) {
  const file = fpsFile(project);
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ ...data, ...patch }, null, 1) + '\n');
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(({ browser }, testInfo) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.rmSync(fpsFile(testInfo.project.name), { force: true });
  let macos = '';
  try { macos = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(); } catch { /* not a Mac */ }
  record(testInfo.project.name, { machine: { chip: os.cpus()[0]?.model || 'unknown', cores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30), macos, arch: os.arch() }, browser: `${browser.browserType().name()} ${browser.version()}`, rows: [] });
});

for (const quality of ['high', 'low']) {
  test(`frame rate on ${quality}, 1920 × 1080`, async ({ page }, testInfo) => {
    const project = testInfo.project.name;
    await page.setViewportSize(SIZE);
    await openYard(page, { layout: 'sample-yard', query: `readonly=1&ui=0&q=${quality}` });
    const rows = [];
    for (const view of VIEWS) {
      await page.evaluate((v) => window.__yard.view(v), view);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(SHOTS, `${project}-${view}-${quality}.png`) });
      const m = await page.evaluate(() => window.__yard.measure(120));
      // what the app's own counter shows while running normally (tied to the screen's refresh rate)
      await page.waitForTimeout(1600);
      const paced = await page.evaluate(() => Math.round(window.__app.watch.fps));
      rows.push({ view, quality, display: '1x', ...m, paced });
      expect(m.quality, 'no automatic fallback happened while measuring').toBe(quality);
      expect(m.gpu, 'drawn by the GPU, not in software').not.toMatch(/swiftshader|llvmpipe|software/i);
      expect(m.calls, 'draw calls stay inside the budget of 250').toBeLessThan(250);
      expect(m.fps, `${view} on ${quality}: at least 60 frames a second on this Mac`).toBeGreaterThanOrEqual(60);
    }
    const data = JSON.parse(fs.readFileSync(fpsFile(project), 'utf8'));
    record(project, { rows: [...data.rows, ...rows] });
  });
}

test('frame rate on a Retina screen (2x), high and low', async ({ browser }, testInfo) => {
  const project = testInfo.project.name;
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2, baseURL: testInfo.project.use.baseURL });
  const rows = [];
  for (const quality of ['high', 'low']) {
    const page = await context.newPage();
    await openYard(page, { layout: 'sample-yard', query: `readonly=1&ui=0&q=${quality}` });
    await page.evaluate(() => window.__yard.view('eye'));
    const m = await page.evaluate(() => window.__yard.measure(120));
    rows.push({ view: 'eye', quality, display: '2x', ...m });
    // the app caps the resolution it draws at: 1.5x on Best, 1x on Faster
    expect(m.pixelRatio).toBe(quality === 'high' ? 1.5 : 1);
    expect(m.fps).toBeGreaterThanOrEqual(60);
    await page.close();
  }
  await context.close();
  const data = JSON.parse(fs.readFileSync(fpsFile(project), 'utf8'));
  record(project, { rows: [...data.rows, ...rows] });
});

test.afterAll(() => {
  // one table for both browsers, from whatever has been measured so far
  const files = fs.readdirSync(OUT).filter((f) => /^fps-.*\.json$/.test(f)).sort();
  if (!files.length) return;
  const all = files.map((f) => JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')));
  const m = all[0].machine;
  const lines = [`Measured on: ${m.chip} (${m.cores} CPU cores, ${m.memoryGB} GB), macOS ${m.macos}, headless, GPU-drawn.`, '',
    '| Browser | View | Screen | Best (high) | Faster (low) | Draw calls (high / low) |', '|---|---|---|---|---|---|'];
  for (const d of all) {
    const key = (r) => `${r.view}|${r.display}`;
    for (const k of [...new Set(d.rows.map(key))]) {
      const hi = d.rows.find((r) => key(r) === k && r.quality === 'high'), lo = d.rows.find((r) => key(r) === k && r.quality === 'low');
      const cell = (r) => (r ? `${r.msPerFrame} ms (${r.fps} fps)` : '—');
      const [view, display] = k.split('|');
      lines.push(`| ${d.browser} | ${view} | 1920 × 1080${display === '2x' ? ' @2x' : ''} | ${cell(hi)} | ${cell(lo)} | ${hi?.calls ?? '—'} / ${lo?.calls ?? '—'} |`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'performance.md'), lines.join('\n') + '\n');
});
