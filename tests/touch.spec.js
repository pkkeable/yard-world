// Phones and tablets: the hosted demo as someone opens it from a link on a phone. Playwright's device
// emulation gives a touch screen with no mouse and no keyboard (`isMobile`, `hasTouch`). The view from
// above works by finger; walking needs a keyboard and changing things needs a bigger screen, and the app
// says so instead of leaving a dead end.
//
// Finger drags and pinches are real touch input in Chromium (the DevTools protocol's dispatchTouchEvent).
// WebKit has no such hook in Playwright, only taps, so those steps run in Chromium only.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, DEMO_URL, SHOTS, openYard } from './helpers.js';

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const PHONE_SIDEWAYS = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const TABLET_SIDEWAYS = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/** Real touch input (Chromium): frames is a list of finger positions per step, e.g. [[[x, y]], [[x, y]], ...]. */
async function fingers(page, frames) {
  const cdp = await page.context().newCDPSession(page);
  const points = (f) => f.map(([x, y], id) => ({ x, y, id }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(frames[0]) });
  for (const f of frames.slice(1)) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(f) }); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(600);
}
const line = (x0, y0, x1, y1, n = 16) => Array.from({ length: n + 1 }, (_, i) => [[x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]]);
const pinch = (cx, cy, d0, d1, n = 16) => Array.from({ length: n + 1 }, (_, i) => { const d = d0 + ((d1 - d0) * i) / n; return [[cx - d / 2, cy], [cx + d / 2, cy]]; });

/** Controls that are not fully on screen, and on-screen boxes that cover one another. */
const layoutProblems = (page) => page.evaluate(() => {
  const vw = innerWidth, vh = innerHeight;
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' ? r : null; };
  const name = (e) => (e.textContent || e.getAttribute('aria-label') || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  const offscreen = [...document.querySelectorAll('#ui button, #ui select, #ui input, #ui a')]
    .filter((e) => { const r = shown(e); return r && (r.left < 0 || r.top < 0 || r.right > vw + 0.5 || r.bottom > vh + 0.5); }).map(name);
  const boxes = [...document.querySelectorAll('#ui .bar-top > .group, #ui .bar-bottom > *, #ui .hint:not(.hidden), #ui .demo-note')]
    .map((e) => ({ e, r: shown(e) })).filter((b) => b.r);
  const covered = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i].r, b = boxes[j].r;
    if (boxes[i].e.contains(boxes[j].e) || boxes[j].e.contains(boxes[i].e)) continue;
    if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) covered.push(`${name(boxes[i].e)} / ${name(boxes[j].e)}`);
  }
  return { offscreen, covered, pageZoom: visualViewport.scale };
});

const appState = (page) => page.evaluate(() => ({ mode: window.__app.mode.name, choice: window.__app.choice, preset: window.__app.preset.name, textures: window.__app.loadedTextures }));

test.describe('on a phone', () => {
  test.use(PHONE);

  test('starts in the view from above, on Faster, with finger words and a note that walking needs a keyboard', async ({ page }, testInfo) => {
    await openYard(page, { base: DEMO_URL, query: '' });
    expect(await appState(page)).toEqual({ mode: 'overview', choice: 'auto', preset: 'low', textures: '1k' });
    const hint = page.locator('#ui .hint');
    await expect(hint).toContainText('pinch');
    await expect(hint).toContainText('Walking around needs a keyboard');
    await expect(hint).not.toContainText('scroll');
    // the whole yard is in the picture: its four corners, at ground level, are on screen
    const corners = await page.evaluate(() => {
      const { camera } = window.__app.modes.overview, { width, depth } = window.__app.store.layout.yard;
      return [[0, 0], [width, 0], [0, depth], [width, depth]].map(([x, z]) => { const v = camera.position.clone().set(x, 0, z).project(camera); return [+v.x.toFixed(2), +v.y.toFixed(2)]; });
    });
    for (const [x, y] of corners) expect(Math.max(Math.abs(x), Math.abs(y)), `yard corner on screen (${x}, ${y})`).toBeLessThanOrEqual(1);
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `${testInfo.project.name}-phone-start.png`) });
  });

  test('every control is on screen and nothing covers anything, upright and sideways', async ({ page }, testInfo) => {
    await openYard(page, { base: DEMO_URL, query: '' });
    expect(await layoutProblems(page), 'upright').toEqual({ offscreen: [], covered: [], pageZoom: 1 });
    await page.setViewportSize(PHONE_SIDEWAYS.viewport);
    await page.waitForTimeout(400);
    expect(await layoutProblems(page), 'sideways').toEqual({ offscreen: [], covered: [], pageZoom: 1 });
    await page.screenshot({ path: path.join(SHOTS, `${testInfo.project.name}-phone-sideways.png`) });
  });

  test('"Change things" says it needs a bigger screen and stays in the view that works', async ({ page }) => {
    await openYard(page, { base: DEMO_URL, query: '' });
    await page.getByRole('button', { name: 'Change things' }).tap();
    await expect(page.locator('#ui .toast')).toContainText('bigger screen');
    expect((await appState(page)).mode).toBe('overview');
    expect(await layoutProblems(page)).toEqual({ offscreen: [], covered: [], pageZoom: 1 });
  });

  test('"Walk around": a finger looks around, and the hint says walking needs a keyboard', async ({ page, browserName }) => {
    await openYard(page, { base: DEMO_URL, query: '' });
    await page.getByRole('button', { name: 'Walk around' }).tap();
    const hint = page.locator('#ui .hint');
    await expect(hint).toContainText('look around');
    await expect(hint).toContainText('Walking around needs a keyboard');
    await expect(hint).not.toContainText('mouse');
    if (browserName !== 'chromium') return; // finger drags: Chromium only (see the top of this file)
    const before = await page.evaluate(() => window.__app.modes.walk.yaw);
    await fingers(page, line(120, 420, 270, 420));
    expect(await page.evaluate(() => window.__app.modes.walk.yaw)).not.toBe(before);
  });

  test('from above: one finger turns the yard, a pinch zooms the yard and not the page', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'finger drags: Chromium only (see the top of this file)');
    await openYard(page, { base: DEMO_URL, query: '' });
    const cam = () => page.evaluate(() => { const m = window.__app.modes.overview; return { x: m.camera.position.x, dist: m.camera.position.distanceTo(m.controls.target) }; });
    const a = await cam();
    await fingers(page, line(120, 420, 270, 420));
    const b = await cam();
    expect(Math.abs(b.x - a.x), 'one finger turns').toBeGreaterThan(5);
    await fingers(page, pinch(195, 420, 60, 240));
    const c = await cam();
    expect(c.dist, 'a pinch zooms in').toBeLessThan(b.dist - 5);
    expect(await page.evaluate(() => visualViewport.scale), 'the page itself is not zoomed').toBe(1);
  });
});

test.describe('on a tablet held sideways', () => {
  test.use(TABLET_SIDEWAYS);

  test('"Change things" works by finger: a drag moves a piece and the page does not zoom', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'finger drags: Chromium only (see the top of this file)');
    await openYard(page, { base: DEMO_URL, query: '' });
    await page.getByRole('button', { name: 'Change things' }).tap();
    await page.evaluate(() => window.__app.modes.edit.fit());
    await page.waitForTimeout(400);
    expect((await appState(page)).mode).toBe('edit');
    // a piece of its own (not locked, not sitting on another) that the plan finds under its own middle
    const under = await page.evaluate(() => {
      const { store, modes } = window.__app;
      const p = store.layout.pieces.find((q) => !q.locked && !q.parent && modes.edit._hit(q.x, q.z)?.id === q.id);
      return { id: p.id, x: p.x, z: p.z };
    });
    const [ax, ay] = await page.evaluate(([x, z]) => window.__app.modes.edit.toScreen(x, z), [under.x, under.z]);
    const [bx, by] = await page.evaluate(([x, z]) => window.__app.modes.edit.toScreen(x, z), [under.x - 3, under.z]);
    await fingers(page, line(ax, ay, bx, by, 10));
    expect(await page.evaluate((id) => window.__app.store.get(id).x, under.id), `${under.id} moved 3 ft left`).toBe(under.x - 3);
    expect(await page.evaluate(() => window.__app.modes.edit.selection)).toBe(under.id);
    await fingers(page, pinch(590, 410, 60, 240));
    expect(await page.evaluate(() => visualViewport.scale), 'the page itself is not zoomed').toBe(1);
  });
});

test('a computer with a mouse still starts on Best, with mouse words and no keyboard note', async ({ page }) => {
  await openYard(page, { base: DEMO_URL, query: '' });
  expect(await appState(page)).toEqual({ mode: 'overview', choice: 'auto', preset: 'high', textures: '2k' });
  const hint = page.locator('#ui .hint');
  await expect(hint).toContainText('scroll');
  await expect(hint).not.toContainText('keyboard');
});

test('a narrow computer window: the demo note does not cover the controls', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await openYard(page, { base: DEMO_URL, query: '' });
  expect(await layoutProblems(page)).toEqual({ offscreen: [], covered: [], pageZoom: 1 });
});

test('the loading screen shows how far it has got, as a number and to screen readers', async ({ page }) => {
  // hold the models back so the page is caught half-way
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route('**/*.glb', async (route) => { await gate; await route.continue(); });
  await page.goto(`${DEMO_URL}/`);
  const bar = page.getByRole('progressbar', { name: 'Loading the yard' });
  await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 60_000 }).toBeGreaterThan(0);
  const now = Number(await bar.getAttribute('aria-valuenow'));
  expect(now).toBeLessThan(100);
  await expect(page.locator('#loading .pct')).toHaveText(`${now}%`);
  release();
  await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
});
