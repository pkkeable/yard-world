// The hosted demo (`npm run build:demo`): a static copy of the app with the sample yard, served here
// under /yard-world/ exactly as GitHub Pages serves it. A stranger opens one link and can walk, change
// things and download the result; nothing is saved anywhere, and nothing is ever sent to a server.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, SHOTS, DEMO_URL, DEMO_DIST, openYard, enterEdit, get, drag, selection } from './helpers.js';
import { checkLayout } from '../src/layout/validate.js';

const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('the demo: opens with no options, walks, moves a piece, downloads a usable layout, saves nowhere', async ({ page }, testInfo) => {
  const requests = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url())) requests.push({ method: r.method(), url: r.url() }); });

  // ---- 1. one link, nothing else: the sample yard, on Automatic picture quality
  await openYard(page, { base: DEMO_URL, query: '' });
  const state = await page.evaluate(() => ({ layout: window.__app.layouts.current, onDisk: window.__app.layouts.onDisk, names: window.__app.layouts.layouts.map((l) => l.name), pieces: window.__app.store.layout.pieces.length, quality: window.__app.choice, pickers: window.__app.file.supported, handle: window.__app.file.handle }));
  expect(state).toEqual({ layout: 'sample-yard', onDisk: false, names: ['sample-yard'], pieces: 45, quality: 'auto', pickers: false, handle: null });
  // a line on screen (not a dialog) says what this copy cannot do and where the full one is
  const note = page.locator('#ui .demo-note');
  await expect(note).toBeVisible();
  await expect(note).toContainText('changes are not saved');
  await expect(note.getByRole('link', { name: 'get the full version' })).toHaveAttribute('href', 'https://github.com/pkkeable/yard-world');
  expect(await page.evaluate(() => document.querySelector('dialog[open]')), 'no dialog').toBeNull();

  // ---- 2. walk
  await page.getByRole('button', { name: 'Walk around' }).click();
  await expect(note, 'the note stays while walking').toBeVisible();
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${testInfo.project.name}-demo-walk.png`) });
  const start = await page.evaluate(() => window.__app.modes.walk.pos.z);
  await page.keyboard.down('w');
  await page.waitForTimeout(1500);
  await page.keyboard.up('w');
  expect(await page.evaluate(() => window.__app.modes.walk.pos.z), 'W walks toward the house').toBeLessThan(start - 2);

  // ---- 3. move a piece on the plan
  await enterEdit(page);
  const before = await get(page, 'sun-deck');
  const grab = [before.x - before.width / 2 + 0.9, before.z + 1];
  await drag(page, grab, [grab[0] - 3, grab[1]]);
  expect((await get(page, 'sun-deck')).x).toBe(before.x - 3);
  expect(await selection(page)).toBe('sun-deck');
  await expect(page.locator('#ui .status')).toHaveText('Demo: changes are not saved. Download the layout to keep it.');
  await page.screenshot({ path: path.join(SHOTS, `${testInfo.project.name}-demo-plan.png`) });
  await expect(page.getByRole('button', { name: 'Save as…' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Save layout' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open file…' })).toHaveCount(0);
  await expect(page.getByLabel('Layout', { exact: true }), 'one layout: no menu to choose from').toBeHidden();

  // ---- 4. "Download layout" gives a JSON file the app's own check accepts, with the change in it
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download layout' }).click()]);
  expect(download.suggestedFilename()).toBe('sample-yard.json');
  const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  const checked = checkLayout(saved);
  expect(checked.errors).toEqual([]);
  expect(checked.layout.pieces.length).toBe(45);
  expect(saved.pieces.find((p) => p.id === 'sun-deck').x).toBe(before.x - 3);
  await expect(page.locator('#ui .status')).toContainText('Downloaded sample-yard.json');
  // ⌘S does the same
  const [again] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Meta+s')]);
  expect(JSON.parse(fs.readFileSync(await again.path(), 'utf8'))).toEqual(saved);

  // ---- 5. "Open layout" takes a file back in (by upload: the file on disk is never touched)
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open layout' }).click();
  saved.pieces.find((p) => p.id === 'boulder-1').x = 10;
  await (await chooser).setFiles({ name: 'my-yard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
  await page.waitForFunction(() => window.__app.store.get('boulder-1').x === 10);
  await expect(page.locator('#ui .status')).toContainText('Demo: changes are not saved');

  // ---- 6. nothing was kept in the browser: a reload is the sample yard again
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'yard.quality')), 'nothing in the browser\'s storage').toEqual([]);
  await page.waitForTimeout(1000); // longer than the autosave delay: nothing is waiting to go out
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
  expect((await get(page, 'sun-deck')).x, 'the change is gone after a reload').toBe(before.x);

  // ---- 7. every request was a plain GET for a file of the demo itself; none went to a save endpoint
  expect(requests.length).toBeGreaterThan(20);
  expect(requests.filter((r) => r.method !== 'GET'), 'only GET requests').toEqual([]);
  expect(requests.filter((r) => !r.url.startsWith(`${DEMO_URL}/`)).map((r) => r.url), 'every file comes from under /yard-world/').toEqual([]);
  expect(requests.filter((r) => /__yard|\/api\//.test(r.url)), 'no request to the layouts endpoint').toEqual([]);
});

test('the demo build: sample yard only, licence notices included, no save client in the code', async () => {
  expect(fs.existsSync(path.join(DEMO_DIST, 'layouts/sample-yard.json'))).toBe(true);
  expect(fs.readdirSync(path.join(DEMO_DIST, 'layouts')).filter((f) => !/^(index|sample-yard)\b/.test(f)), 'no other layout is in the demo').toEqual([]);
  expect(JSON.parse(fs.readFileSync(path.join(DEMO_DIST, 'layouts/index.json'), 'utf8'))).toEqual({ default: 'sample-yard', layouts: [{ name: 'sample-yard' }] });
  const notices = fs.readFileSync(path.join(DEMO_DIST, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  expect(notices).toMatch(/three/);
  expect(notices).toMatch(/n8ao/i);
  const scripts = filesUnder(DEMO_DIST).filter((f) => f.endsWith('.js'));
  expect(scripts.length).toBeGreaterThan(0);
  for (const f of scripts) {
    const code = fs.readFileSync(f, 'utf8');
    expect(code.includes('__yard/layouts'), `${path.basename(f)} has no address of the layouts endpoint in it`).toBe(false);
    expect(/method:\s*["'`]PUT/.test(code), `${path.basename(f)} sends no PUT`).toBe(false);
  }
  // every address in the page is relative, so it works under /yard-world/ (or any other path)
  const html = fs.readFileSync(path.join(DEMO_DIST, 'index.html'), 'utf8');
  expect(html.match(/(?:src|href)="\/[^"]*"/g) || [], 'no address starting at the root of the site').toEqual([]);
});
