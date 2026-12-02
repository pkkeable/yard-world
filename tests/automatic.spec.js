// "Automatic" picture quality: when frames stay slow the app first trims the resolution, then switches
// to Faster. Nothing here slows the graphics card down. The frame watch (FrameWatch in
// src/engine/quality.js) is fed frame times directly, or the app's clock is replaced by one that
// reports slow frames, so the outcome is the same on any machine.
import { test, expect, freshLayout, openYard } from './helpers.js';

const SIZE = { width: 1280, height: 720 };

/** A page on a Retina (2x) screen, where trimming the resolution is something you can measure. */
async function retinaPage(browser, testInfo) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2, baseURL: testInfo.project.use.baseURL });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
  return { context, page, errors };
}

/** What the app is drawing with right now. */
const state = (page) => page.evaluate(() => {
  const app = window.__app, r = app.renderer;
  return { choice: app.choice, preset: app.preset.name, step: app.watch.step, pixelRatio: r.pixelRatio, bufferWidth: r.three.domElement.width, composer: !!r.composer, select: document.querySelector('[aria-label="Picture quality"]').value };
});

/** Stop the app's own frames and hand the frame watch `seconds` of frames at `fps`. Returns the drops it asked for. */
const feed = (page, seconds, fps) => page.evaluate(([s, f]) => {
  const app = window.__app;
  app.paused = true;
  window.__drops ??= (() => { const list = []; const real = app.watch.onDrop; app.watch.onDrop = (step) => { list.push(step); real(step); }; return list; })();
  const before = window.__drops.length;
  for (let i = 0, n = Math.round(s * f); i < n; i++) app.watch.tick(1 / f);
  return window.__drops.slice(before);
}, [seconds, fps]);

test('the frame watch itself: resolution first, then low, and only after three slow seconds', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo, 'tiny'), query: 'q=low&readonly=1' });
  const out = await page.evaluate(async () => {
    const { FrameWatch } = await import('/src/engine/quality.js');
    const make = (opts = {}) => { const drops = []; const w = new FrameWatch({ onDrop: (s) => drops.push(s), ...opts }); return { w, drops }; };
    const run = (w, seconds, fps) => { for (let i = 0, n = Math.round(seconds * fps); i < n; i++) w.tick(1 / fps); };
    const res = {};
    { // the start is ignored (things are still loading), then three slow seconds are needed
      const { w, drops } = make();
      run(w, 4, 20); res.duringWarmup = [...drops];
      run(w, 2.4, 20); res.before3s = [...drops];
      run(w, 1.6, 20); res.after3s = [...drops];
      res.fpsShown = Math.round(w.fps);
      // another quiet spell after a drop, then the next step: under 40 this time, so 45 is good enough
      run(w, 2.9, 20); res.rightAfterDrop = [...drops];
      run(w, 0.6, 20);
      run(w, 20, 45); res.at45 = [...drops];
      run(w, 3.6, 30); res.at30 = [...drops];
      run(w, 30, 5); res.neverMoreThanTwo = [...drops];
      res.step = w.step;
    }
    { // 45 frames a second is too slow for the first step (the limit is 48), 50 is fine
      const a = make(); run(a.w, 4, 60); run(a.w, 10, 50); res.at50 = a.drops;
      const b = make(); run(b.w, 4, 60); run(b.w, 4, 45); res.firstStepAt45 = b.drops;
    }
    { // a short hitch is forgiven: slow time is worked off again by fast frames
      const { w, drops } = make();
      run(w, 4, 60);
      for (let i = 0; i < 6; i++) { run(w, 2, 20); run(w, 2.5, 60); }
      res.hitches = drops;
    }
    { // settle() (called after loading, resizing, a mode change) starts the count again
      const { w, drops } = make();
      run(w, 4, 60); run(w, 2.5, 20); w.settle(2); run(w, 2, 20); run(w, 2.5, 20);
      res.settled = [...drops];
      run(w, 1, 20); res.settledThenSlow = [...drops];
    }
    { // switched off (Best or Faster was chosen), or a frame that took over a second (the tab was hidden)
      const off = make({ enabled: false }); run(off.w, 30, 10); res.off = off.drops; res.offStillCounts = Math.round(off.w.fps);
      const hidden = make(); run(hidden.w, 4, 60); for (let i = 0; i < 50; i++) { hidden.w.tick(1.5); hidden.w.tick(0); hidden.w.tick(-1); } res.hiddenTab = hidden.drops;
    }
    return res;
  });
  expect(out).toEqual({
    duringWarmup: [], before3s: [], after3s: ['resolution'], fpsShown: 20,
    rightAfterDrop: ['resolution'], at45: ['resolution'], at30: ['resolution', 'low'], neverMoreThanTwo: ['resolution', 'low'], step: 2,
    at50: [], firstStepAt45: ['resolution'], hitches: [], settled: [], settledThenSlow: ['resolution'],
    off: [], offStillCounts: 10, hiddenTab: [],
  });
});

test('Automatic: slow frames trim the resolution, then switch to Faster', async ({ browser }, testInfo) => {
  const { context, page, errors } = await retinaPage(browser, testInfo);
  await openYard(page, { layout: freshLayout(testInfo, 'tiny'), query: 'q=auto&readonly=1' });
  await page.evaluate(() => window.__app.settled(6));
  const toasts = () => page.evaluate(() => [...document.querySelectorAll('#ui .toast')].map((t) => t.textContent));
  const start = await state(page);
  expect(start).toEqual({ choice: 'auto', preset: 'high', step: 0, pixelRatio: 1.5, bufferWidth: SIZE.width * 1.5, composer: true, select: 'auto' });

  // fast frames, and a hitch shorter than three seconds: nothing changes
  expect(await feed(page, 6, 60)).toEqual([]);
  expect(await feed(page, 2.4, 25)).toEqual([]);
  expect(await feed(page, 6, 60)).toEqual([]);
  expect(await state(page)).toEqual(start);

  // slow for more than three seconds: the resolution comes down first, and the picture stays on Best
  expect(await feed(page, 3.6, 25)).toEqual(['resolution']);
  const trimmed = await state(page);
  expect(trimmed).toEqual({ ...start, step: 1, pixelRatio: 1, bufferWidth: SIZE.width });
  expect((await toasts()).join(' '), 'trimming the resolution is not announced').not.toMatch(/faster|simpler/i);

  // it gets a few seconds to show whether that was enough, and if frames are fine now it stays like this
  expect(await feed(page, 2.9, 25)).toEqual([]);
  expect(await feed(page, 0.6, 25)).toEqual([]);
  expect(await feed(page, 15, 45)).toEqual([]);
  expect(await state(page)).toEqual(trimmed);

  // still slow: Faster, and the person is told
  expect(await feed(page, 3.6, 25)).toEqual(['low']);
  const low = await state(page);
  expect(low).toEqual({ choice: 'auto', preset: 'low', step: 2, pixelRatio: 1, bufferWidth: SIZE.width, composer: false, select: 'auto' });
  expect((await toasts()).join(' ')).toMatch(/Switched to faster, simpler graphics/);
  expect(await feed(page, 30, 10), 'there is nothing below Faster').toEqual([]);

  // the app draws on Faster from the next frame on: no post-processing, a third of the grass
  await page.evaluate(() => { window.__app.paused = false; return window.__app.settled(4); });
  const m = await page.evaluate(() => window.__yard.measure(10));
  expect(m.quality).toBe('low');
  expect(m.pixelRatio).toBe(1);
  expect(await page.evaluate(() => !!window.__app.renderer.composer)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('yard.quality')), 'the choice is still Automatic: the next visit tries Best again').toBeNull();

  // choosing Automatic again starts over from Best at full resolution, with a clean slate
  await page.getByLabel('Picture quality').selectOption('high');
  await page.getByLabel('Picture quality').selectOption('auto');
  await page.evaluate(() => window.__app.settled(4));
  expect(await state(page)).toEqual({ ...start, composer: true });
  expect(await page.evaluate(() => window.__app.watch.enabled)).toBe(true);
  await context.close();
  expect(errors, 'script errors during the test').toEqual([]);
});

test('Automatic: choosing it again after a trim forgets the slow seconds counted so far', async ({ browser }, testInfo) => {
  const { context, page, errors } = await retinaPage(browser, testInfo);
  await openYard(page, { layout: freshLayout(testInfo, 'tiny'), query: 'q=auto&readonly=1' });
  await page.evaluate(() => window.__app.settled(6));
  await feed(page, 6, 60);
  expect(await feed(page, 3.6, 25)).toEqual(['resolution']);
  await feed(page, 3.1, 60);                              // the quiet spell after the trim
  expect(await feed(page, 2.5, 25), 'two and a half slow seconds: not yet').toEqual([]);
  // the person picks Best, then Automatic again: full resolution is back
  await page.getByLabel('Picture quality').selectOption('high');
  await page.getByLabel('Picture quality').selectOption('auto');
  expect(await state(page)).toMatchObject({ choice: 'auto', preset: 'high', step: 0, pixelRatio: 1.5 });
  // From here it takes the usual three slow seconds, counted from nothing: the two and a half from
  // before belong to the old setting. (3.1 s is the quiet spell that follows any change. If the old
  // count had been kept, the trim would come during the 2.4 s.)
  expect(await feed(page, 3.1, 25), 'the quiet spell after the change').toEqual([]);
  expect(await feed(page, 2.4, 25), 'two and a half slow seconds, counted from nothing: not yet').toEqual([]);
  expect(await state(page)).toMatchObject({ preset: 'high', step: 0, pixelRatio: 1.5 });
  expect(await feed(page, 1.0, 25), 'now it has been three').toEqual(['resolution']);
  await context.close();
  expect(errors, 'script errors during the test').toEqual([]);
});

test('Best and Faster stay as chosen however slow the frames are', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo, 'tiny'), query: 'q=high&readonly=1' });
  expect(await feed(page, 30, 10)).toEqual([]);
  expect(await state(page)).toMatchObject({ choice: 'high', preset: 'high', step: 0 });
  await page.evaluate(() => { window.__app.paused = false; });
  await page.getByLabel('Picture quality').selectOption('low');
  expect(await feed(page, 30, 10)).toEqual([]);
  expect(await state(page)).toMatchObject({ choice: 'low', preset: 'low', step: 0 });
});

test('Automatic, through the app\'s own frame loop: a slow clock ends on Faster', async ({ browser }, testInfo) => {
  const { context, page, errors } = await retinaPage(browser, testInfo);
  await openYard(page, { layout: freshLayout(testInfo, 'tiny'), query: 'q=auto&readonly=1' });
  await page.evaluate(() => window.__app.settled(6));
  // every frame the app draws now claims to have taken 1/20 s, whatever it really took
  await page.evaluate(() => {
    const app = window.__app;
    window.__seen = [];
    const real = app.watch.onDrop;
    app.watch.onDrop = (step) => { real(step); window.__seen.push({ step, preset: app.preset.name, pixelRatio: app.renderer.pixelRatio, frame: app.frame }); };
    app.clock.getDelta = () => 1 / 20;
  });
  await page.waitForFunction(() => window.__app.preset.name === 'low', null, { timeout: 60_000 });
  const seen = await page.evaluate(() => window.__seen);
  expect(seen.map((s) => [s.step, s.preset, s.pixelRatio])).toEqual([['resolution', 'high', 1], ['low', 'low', 1]]);
  // at 20 "frames a second": about 3 s to the first step, then 3 s of quiet and 3 s of counting to the second
  expect(seen[1].frame - seen[0].frame).toBeGreaterThanOrEqual(110);
  expect(seen[1].frame - seen[0].frame).toBeLessThanOrEqual(150);
  await page.evaluate(() => window.__app.settled(4));
  expect(await page.evaluate(() => !!window.__app.renderer.composer)).toBe(false);
  await expect(page.locator('#ui .toast').filter({ hasText: 'Switched to faster, simpler graphics' })).toHaveCount(1);
  await context.close();
  expect(errors, 'script errors during the test').toEqual([]);
});
