// The whole trip a person takes, in one go: open the sample yard, walk, move something with the
// mouse, see it saved to disk, reload, find it still moved, and switch the picture quality.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect, ROOT, SHOTS, freshLayout, openYard, waitSaved, enterEdit, get, drag, diskItem, layoutPath, selection } from './helpers.js';

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('open the sample yard, walk, drag, save, reload, switch quality', async ({ page }, testInfo) => {
  const realBefore = sha(path.join(ROOT, 'layouts/sample-yard.json'));
  const layout = freshLayout(testInfo);
  fs.mkdirSync(SHOTS, { recursive: true });
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${testInfo.project.name}-journey-${name}.png`) });

  // ---- 1. the sample yard loads, straight from its file on disk
  await openYard(page, { layout, query: 'q=high' });
  const loaded = await page.evaluate(() => { const l = window.__app.store.layout; return { width: l.yard.width, depth: l.yard.depth, pieces: l.pieces.length, beds: l.beds.length, plants: l.plants.length, pool: !!window.__app.store.get('pool') }; });
  expect(loaded).toEqual({ width: 80, depth: 45, pieces: 45, beds: 5, plants: 91, pool: true });
  await waitSaved(page);
  await expect(page.locator('#ui .status')).toHaveText(`Saved to layouts/${layout}.json`);
  await shot('1-loaded');

  // ---- 2. walk with the keyboard: forward from the back wall until the pool's water stops you
  await page.getByRole('button', { name: 'Walk around' }).click();
  const start = await page.evaluate(() => ({ x: window.__app.modes.walk.pos.x, z: window.__app.modes.walk.pos.z }));
  await page.keyboard.down('w');
  await page.waitForTimeout(3500);
  await page.keyboard.up('w');
  const afterW = await page.evaluate(() => ({ x: window.__app.modes.walk.pos.x, z: window.__app.modes.walk.pos.z }));
  const pool = await get(page, 'pool');
  const waterEdge = pool.z + pool.depth / 2; // the back edge of the water
  expect(afterW.z, 'W walks toward the house').toBeLessThan(start.z - 4);
  expect(afterW.z, 'the water stops you (the deck does not)').toBeGreaterThan(waterEdge);
  expect(afterW.z).toBeLessThan(waterEdge + 1.5);
  await page.keyboard.down('d');
  await page.waitForTimeout(700);
  await page.keyboard.up('d');
  const afterD = await page.evaluate(() => ({ x: window.__app.modes.walk.pos.x, z: window.__app.modes.walk.pos.z }));
  expect(afterD.x, 'D steps to the right').toBeGreaterThan(afterW.x + 1.5);
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(400);
  await page.keyboard.up('ArrowLeft');
  expect(await page.evaluate(() => window.__app.modes.walk.yaw), 'the left arrow turns you').toBeGreaterThan(0.3);
  await shot('2-walking');

  // ---- 3. drag the sun deck 3 ft to the left on the plan
  await enterEdit(page);
  const before = await get(page, 'sun-deck');
  const grab = [before.x - before.width / 2 + 0.9, before.z + 1]; // near its left edge, clear of the loungers
  await drag(page, grab, [grab[0] - 3, grab[1]]);
  const after = await get(page, 'sun-deck');
  expect(after.x, 'moved 3 ft left, on the 1 ft grid').toBe(before.x - 3);
  expect(after.z).toBe(before.z);
  expect(await selection(page)).toBe('sun-deck');
  expect((await get(page, 'lounger-1')).parent, 'the loungers sit on the deck and came along').toBe('sun-deck');
  await shot('3-dragged');

  // ---- 4. it is saved to the file without pressing anything
  await waitSaved(page);
  expect(diskItem(layout, 'sun-deck').x, 'the file on disk has the new position').toBe(before.x - 3);
  const line = fs.readFileSync(layoutPath(layout), 'utf8').split('\n').find((l) => l.includes('"id": "sun-deck"'));
  expect(line, 'one item per line in the file').toMatch(new RegExp(`"x": ${before.x - 3},`));

  // ---- 5. reload: the change is still there
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
  expect((await get(page, 'sun-deck')).x, 'after a reload').toBe(before.x - 3);
  await waitSaved(page);
  expect(await page.evaluate(() => window.__app.store.canUndo), 'a clean reload has nothing to undo').toBe(false);

  // ---- 6. picture quality: Best -> Faster -> Best, with the control a person uses
  const picture = page.getByLabel('Picture quality');
  const high = await page.evaluate(() => window.__yard.measure(30));
  expect(high.quality).toBe('high');
  await picture.selectOption('low');
  await page.waitForFunction(() => window.__app.preset.name === 'low');
  const low = await page.evaluate(() => window.__yard.measure(30));
  expect(low.quality).toBe('low');
  expect(low.triangles, 'Faster draws far fewer triangles').toBeLessThan(high.triangles * 0.6);
  expect(await page.evaluate(() => !!window.__app.renderer.composer), 'no post-processing chain on Faster').toBe(false);
  await page.evaluate(() => window.__yard.view('overview'));
  await shot('4-quality-low');
  await picture.selectOption('high');
  await page.waitForFunction(() => window.__app.preset.name === 'high');
  await page.evaluate(() => window.__yard.view('overview'));
  expect(await page.evaluate(() => !!window.__app.renderer.composer), 'ambient occlusion is back on Best').toBe(true);
  await shot('5-quality-high');

  expect(sha(path.join(ROOT, 'layouts/sample-yard.json')), 'the real layouts/sample-yard.json was not touched').toBe(realBefore);
});

test('the tiny example layout loads too', async ({ page }, testInfo) => {
  const layout = freshLayout(testInfo, 'tiny');
  await openYard(page, { layout });
  const l = await page.evaluate(() => { const s = window.__app.store.layout; return [s.yard.width, s.yard.depth, s.pieces.length, s.beds.length, s.plants.length]; });
  expect(l).toEqual([30, 20, 8, 1, 4]);
  await waitSaved(page);
});

test('the plan view, as a picture for the README', async ({ page }, testInfo) => {
  // The picture shows the layout under the name people will see, "sample-yard". That is the throwaway
  // copy in test-results/layouts (see tests/serve.mjs), never the real file; and nothing here changes
  // even the copy: the pool is only selected.
  const real = path.join(ROOT, 'layouts/sample-yard.json'), copy = layoutPath('sample-yard');
  expect(path.resolve(copy), 'the copy is a different file').not.toBe(path.resolve(real));
  const realBefore = sha(real);
  fs.copyFileSync(real, copy); // as shipped, whatever an earlier test left there
  fs.mkdirSync(SHOTS, { recursive: true });
  await openYard(page, { layout: 'sample-yard', query: 'q=high' });
  await enterEdit(page);
  const pool = await get(page, 'pool');
  await page.mouse.click(...(await page.evaluate(([x, z]) => window.__app.modes.edit.toScreen(x, z), [pool.x + 4, pool.z])));
  expect(await selection(page)).toBe('pool');
  await waitSaved(page);
  await expect(page.locator('#ui .status')).toHaveText('Saved to layouts/sample-yard.json');
  await expect(page.getByLabel('Layout', { exact: true })).toHaveValue('sample-yard');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(SHOTS, `${testInfo.project.name}-plan.png`) });
  await page.waitForTimeout(1200); // longer than the autosave delay: anything that wanted saving would be on disk by now
  expect(sha(copy), 'looking at the plan and selecting the pool changed nothing in the copy').toBe(realBefore);
  expect(sha(real), 'the real layouts/sample-yard.json was not touched').toBe(realBefore);
});
