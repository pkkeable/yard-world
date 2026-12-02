// Shared by every spec: a `test` that fails on script errors, and small helpers to drive the app.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';

export { expect };
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = path.join(ROOT, 'test-results');
export const LAYOUTS = path.join(OUT, 'layouts');        // the throwaway copy the test server works on
export const BACKUPS = path.join(OUT, 'backups');        // where the test server keeps its copies of replaced layouts
export const SHOTS = path.join(OUT, 'screenshots');
export const BUILT_URL = 'http://127.0.0.1:5198';
export const DEMO_URL = 'http://127.0.0.1:5197/yard-world';   // the hosted demo, at the path GitHub Pages serves it from
export const DEMO_DIST = path.join(OUT, 'dist-demo');

/** `page` with a watch on script errors: any uncaught error or console error fails the test. */
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.name}: ${e.message}${e.stack ? `\n${e.stack}` : ''}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
    await use(page);
    expect(errors, 'script errors during the test').toEqual([]);
  },
});

/** A layout file of this test's own in the throwaway folder (a copy of `from`). Returns its name. */
export function freshLayout(testInfo, from = 'sample-yard', as = null) {
  const slug = testInfo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  const name = as || `t-${testInfo.project.name}-${slug}`.slice(0, 60);
  fs.copyFileSync(path.join(ROOT, 'layouts', `${from}.json`), path.join(LAYOUTS, `${name}.json`));
  return name;
}
export const layoutPath = (name) => path.join(LAYOUTS, `${name}.json`);
export const readLayout = (name) => JSON.parse(fs.readFileSync(layoutPath(name), 'utf8'));
export const diskItem = (name, id) => { const l = readLayout(name); return [...l.pieces, ...l.beds, ...l.plants].find((i) => i.id === id); };

/** Open the app and wait until the yard is on screen. `query` is extra address options, e.g. 'q=low&local=0'. */
export async function openYard(page, { layout, query = 'q=low', base = '' } = {}) {
  const q = [layout ? `layout=${layout}` : '', query].filter(Boolean).join('&');
  await page.goto(`${base}/${q ? `?${q}` : ''}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
}

/** Wait until the app says the layout is saved to its file. */
export async function waitSaved(page) {
  await page.waitForFunction(() => window.__app.file.status().state === 'saved', null, { timeout: 15_000 });
}

export async function enterEdit(page) {
  await page.getByRole('button', { name: 'Change things' }).click();
  await page.evaluate(() => window.__app.modes.edit.fit());
  await page.waitForTimeout(400);
}

export const get = (page, id) => page.evaluate((i) => { const v = window.__app.store.get(i); return v ? JSON.parse(JSON.stringify(v)) : null; }, id);
export const selection = (page) => page.evaluate(() => window.__app.modes.edit.selection);
/** Yard feet -> pixels on the plan view. */
export const toScreen = (page, x, z) => page.evaluate(([a, b]) => window.__app.modes.edit.toScreen(a, b), [x, z]);

/** A real mouse drag on the plan, from one yard position to another (feet). */
export async function drag(page, from, to, { alt = false } = {}) {
  const [ax, ay] = await toScreen(page, ...from), [bx, by] = await toScreen(page, ...to);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  if (alt) await page.keyboard.down('Alt');
  for (let i = 1; i <= 8; i++) await page.mouse.move(ax + ((bx - ax) * i) / 8, ay + ((by - ay) * i) / 8);
  await page.mouse.up();
  if (alt) await page.keyboard.up('Alt');
  await page.waitForTimeout(150);
}

export async function click(page, x, z) {
  const [sx, sy] = await toScreen(page, x, z);
  await page.mouse.click(sx, sy);
  await page.waitForTimeout(150);
}

/**
 * A spot on the plan where a click picks exactly `id` (asks the editor's own hit test, so it keeps
 * working when the sample layout changes). Returns [x, z] in feet.
 */
export function clickableSpot(page, id) {
  return page.evaluate((target) => {
    const app = window.__app, e = app.modes.edit, item = app.store.get(target);
    const pts = app.world.outlineOf(item);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    for (let z = minZ + 0.25; z < maxZ; z += 0.25) for (let x = minX + 0.25; x < maxX; x += 0.25) if (e._hit(x, z)?.id === target) return [x, z];
    return null;
  }, id);
}
