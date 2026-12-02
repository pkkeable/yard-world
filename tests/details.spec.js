// Small things that have been wrong before: the clock label, what the status line promises,
// a cancelled "Open layout", how far the lawn runs beside the house, and the names on the plan.
import fs from 'node:fs';
import { test, expect, freshLayout, openYard, waitSaved, enterEdit, layoutPath } from './helpers.js';

test('the clock label never shows 60 minutes', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo, 'tiny') });
  const labels = await page.evaluate(async () => {
    const { clockLabel } = await import('/src/ui/dom.js');
    return [0, 0.999, 9.25, 11.999, 12, 12.5, 14.5, 17.9999, 23.75, 23.999, 24].map((h) => clockLabel(h));
  });
  expect(labels).toEqual(['12:00 am', '1:00 am', '9:15 am', '12:00 pm', '12:00 pm', '12:30 pm', '2:30 pm', '6:00 pm', '11:45 pm', '12:00 am', '12:00 am']);
});

test.describe('the status line only promises what is really kept', () => {
  test('read-only: changes are not said to be kept in the browser', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo, 'tiny');
    await openYard(page, { layout, query: 'q=low&readonly=1' });
    const before = await page.evaluate(() => window.__app.file.status());
    expect(before.text, 'before any change').not.toMatch(/kept in this browser/i);
    const after = await page.evaluate(() => { window.__app.store.update('paver-1', { x: 12 }); return window.__app.file.status(); });
    expect(after.state).toBe('unsaved');
    expect(after.text, 'after a change').not.toMatch(/kept in this browser/i);
    expect(after.text).toMatch(/not saved/i);
    expect(await page.evaluate((n) => localStorage.getItem(`yard.working.v1:${n}`), layout), 'and indeed nothing is kept').toBeNull();
  });

  test('a layout on disk with a mistake in it: changes are not said to be kept in the browser', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo, 'tiny');
    await openYard(page, { layout });
    await waitSaved(page);
    const broken = fs.readFileSync(layoutPath(layout), 'utf8').replace('"version": 1,', '"version": 1,,');
    fs.writeFileSync(layoutPath(layout), broken);
    await page.evaluate(() => window.__app.file._checkDisk());
    await page.waitForFunction(() => window.__app.file.status().state === 'error');
    const status = await page.evaluate(() => { window.__app.store.update('paver-1', { x: 12 }); return window.__app.file.status(); });
    expect(status.state).toBe('error');
    expect(status.text).not.toMatch(/kept in this browser/i);
    expect(status.text).toMatch(/not being saved/i);
    await page.waitForTimeout(1200);
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'the broken file is left alone').toBe(broken);
    expect(await page.evaluate((n) => localStorage.getItem(`yard.working.v1:${n}`), layout), 'and nothing is kept in the browser').toBeNull();
  });

  test('browser-only mode still says changes are kept in the browser, because they are', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo, 'tiny');
    await openYard(page, { layout, query: 'q=low&local=0' });
    const status = await page.evaluate(() => { window.__app.store.update('paver-1', { x: 12 }); return window.__app.file.status(); });
    expect(status.text).toMatch(/kept in this browser/i);
    expect(await page.evaluate((n) => !!localStorage.getItem(`yard.working.v1:${n}`), layout)).toBe(true);
  });
});

test('"Open layout" by upload: closing the file dialog without choosing gives an answer', async ({ page }, testInfo) => {
  const layout = freshLayout(testInfo, 'tiny');
  await openYard(page, { layout, query: 'q=low&local=0' });
  const result = await page.evaluate(async () => {
    const file = window.__app.file;
    file.supported = false;                       // as in Safari: no file picker API, so "Open" uploads
    // catch the hidden <input type=file> the app makes, and keep the real dialog from opening
    const inputs = [], make = document.createElement.bind(document);
    document.createElement = (tag, ...rest) => { const node = make(tag, ...rest); if (String(tag).toLowerCase() === 'input') { inputs.push(node); node.click = () => {}; } return node; };
    const timeout = (ms) => new Promise((r) => setTimeout(() => r('never answered'), ms));
    try {
      const first = file.open();
      const second = file.open();                 // asked again while the first dialog is still "open"
      const firstAnswer = await Promise.race([first, timeout(1500)]);
      inputs[inputs.length - 1].dispatchEvent(new Event('cancel'));   // what the browser sends when the dialog is closed
      const secondAnswer = await Promise.race([second, timeout(1500)]);
      return { inputs: inputs.length, firstAnswer, secondAnswer };
    } finally { document.createElement = make; }
  });
  expect(result).toEqual({ inputs: 2, firstAnswer: false, secondAnswer: false });
});

test('the lawn beside the house runs as far as the longer side fence', async ({ page }, testInfo) => {
  const layout = freshLayout(testInfo, 'tiny');
  const text = fs.readFileSync(layoutPath(layout), 'utf8');
  // tiny.json: both side fences run 6 ft past the house. Make the right one (the second in the file) 14 ft.
  const changed = text.split('\n').map((l) => (l.includes('"id": "fence-right"') ? l.replace('"pastHouse": 6', '"pastHouse": 14') : l)).join('\n');
  expect(changed).not.toBe(text);
  fs.writeFileSync(layoutPath(layout), changed);
  await openYard(page, { layout });
  expect(await page.evaluate(() => window.__app.world.lawn.pastHouse)).toBe(14);
  // a back fence has no "past the house": its number is not used
  await page.evaluate(() => { window.__app.store.update('fence-back', { pastHouse: 30 }); return window.__app.settled(4); });
  expect(await page.evaluate(() => window.__app.world.lawn.pastHouse)).toBe(14);
});

test('names on the plan: only where there is room for one, and never under the bars', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo) });
  await enterEdit(page);
  const names = () => page.evaluate(() => [...document.querySelectorAll('.edit-overlay text.name')].map((t) => ({ text: t.textContent, x: Number(t.getAttribute('x')), y: Number(t.getAttribute('y')) })));
  const show = async (zoom, cx, cz) => {
    await page.evaluate(([z, x, y]) => { const e = window.__app.modes.edit; Object.assign(e.view, { zoom: z, cx: x, cz: y }); e._applyCamera(); e._dirty = true; }, [zoom, cx, cz]);
    await page.evaluate(() => window.__app.settled(3));
    return names();
  };
  const bars = await page.evaluate(() => {
    const bottomOf = (sel) => Math.max(...[...document.querySelectorAll(sel)].map((n) => n.getBoundingClientRect().bottom));
    const topOf = (sel) => Math.min(...[...document.querySelectorAll(sel)].map((n) => n.getBoundingClientRect().top));
    return { top: bottomOf('.bar-top > *'), bottom: topOf('.bar-bottom > *'), zoom: window.__app.modes.edit.view.zoom };
  });
  const overlaps = (list) => list.filter((a, i) => list.some((b, j) => j > i && Math.abs(a.y - b.y) < 14 && Math.abs(a.x - b.x) < (a.text.length + b.text.length) * 3.6));

  // the whole yard on screen: the nine 2 ft pavers and the door step are far smaller than their names
  const whole = await names();
  expect(bars.zoom, 'the whole 80 ft yard fits').toBeLessThan(14);
  const texts = whole.map((n) => n.text);
  expect(texts.filter((t) => t === 'Paver')).toEqual([]);
  expect(texts).not.toContain('Step at the back door');
  for (const big of ['House (back wall)', 'Stone terrace', 'Sun deck', 'Swimming pool']) expect(texts, big).toContain(big);
  expect(overlaps(whole), 'no name printed over another').toEqual([]);
  // the house runs off the top of the plan: its name sits on the part you can see, clear of the top bar
  const house = whole.find((n) => n.text === 'House (back wall)');
  expect(house.y - 12, 'the house name is below the top bar').toBeGreaterThan(bars.top);
  const wallY = await page.evaluate(() => window.__app.modes.edit.toScreen(34, 0)[1]);
  expect(house.y, 'and on the house').toBeLessThan(wallY);

  // zoomed in on the walkway: now the pavers and the step have room for their names
  const close = await show(30, 44, 8);
  expect(close.filter((n) => n.text === 'Paver').length).toBeGreaterThanOrEqual(5);
  expect(close.map((n) => n.text)).toContain('Step at the back door');
  expect(overlaps(close)).toEqual([]);
  // every name that is drawn is between the bars
  for (const n of close) { expect(n.y - 12, n.text).toBeGreaterThan(bars.top); expect(n.y, n.text).toBeLessThan(bars.bottom); }

  // zoomed in on one corner of the pool, with its middle far off screen: still named, on the part in view
  const pool = await page.evaluate(() => { const p = window.__app.store.get('pool'); return { x: p.x - p.width / 2, z: p.z - p.depth / 2 }; });
  const corner = await show(40, pool.x - 4, pool.z + 2);
  const poolName = corner.find((n) => n.text === 'Swimming pool');
  expect(poolName, 'the pool is named although its middle is off screen').toBeTruthy();
  const size = page.viewportSize();
  expect(poolName.x).toBeGreaterThan(0); expect(poolName.x).toBeLessThan(size.width);
  expect(poolName.y - 12).toBeGreaterThan(bars.top); expect(poolName.y).toBeLessThan(bars.bottom);
});
