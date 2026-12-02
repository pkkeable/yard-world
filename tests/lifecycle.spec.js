// What the app holds on the graphics card must not grow while you use it: every round of edits,
// rebuilds and quality switches has to hand back what it took.
//
// Counted two ways:
//   three.js's own books  renderer.info.memory (geometries, textures), the number of shader programs,
//                         and how many materials are still holding on to a program
//   the WebGL context     every buffer, texture, framebuffer, renderbuffer, vertex array and program
//                         created minus every one deleted (this also sees instance buffers and render
//                         targets, which three.js does not count)
import { test, expect, freshLayout, openYard } from './helpers.js';

const ROUNDS = 2; // rounds compared with each other, after one round that fills the caches

/** Start counting what is created and deleted on the WebGL context (from zero, from now on). */
const countGL = (page) => page.evaluate(() => {
  const gl = window.__app.renderer.three.getContext();
  const live = (window.__gl = {});
  for (const kind of ['Buffer', 'Texture', 'Framebuffer', 'Renderbuffer', 'VertexArray', 'Program']) {
    live[kind] = 0;
    const create = gl[`create${kind}`].bind(gl), remove = gl[`delete${kind}`].bind(gl);
    gl[`create${kind}`] = (...args) => { live[kind]++; return create(...args); };
    gl[`delete${kind}`] = (obj) => { if (obj) live[kind]--; return remove(obj); };
  }
});

/** Let the world apply every pending change, finish loading, and draw a few frames. */
async function settle(page) {
  await page.waitForFunction(() => {
    const d = window.__app.world.dirty;
    return !d.all && !d.pieces.size && !d.moved.size && !d.plants && !d.beds && !d.ground;
  });
  await page.evaluate(() => window.__app.settled(8));
}

const counts = (page) => page.evaluate(() => {
  const info = window.__app.renderer.three.info;
  return {
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    programs: info.programs.length,
    materialsInUse: info.programs.reduce((n, p) => n + p.usedTimes, 0),
    ...Object.fromEntries(Object.entries(window.__gl).map(([k, v]) => [`gl${k}s`, v])),
  };
});

const update = (page, id, patch) => page.evaluate(([i, p]) => window.__app.store.update(i, p), [id, patch]);
const add = (page, list, item) => page.evaluate(([l, i]) => window.__app.store.add(l, i), [list, item]);
const remove = (page, id) => page.evaluate((i) => window.__app.store.remove(i), id);
const item = (page, id) => page.evaluate((i) => JSON.parse(JSON.stringify(window.__app.store.get(i))), id);
const quality = async (page, choice) => { await page.evaluate((c) => window.__app.setQuality(c), choice); await settle(page); };

/** Change fields of some things, let the scene catch up, then put every one back as it was. */
async function changeAndRestore(page, patches) {
  const before = {};
  for (const [id, patch] of Object.entries(patches)) {
    const now = await item(page, id);
    before[id] = Object.fromEntries(Object.keys(patch).map((k) => [k, now[k]]));
    await update(page, id, patch);
  }
  await settle(page);
  for (const [id, patch] of Object.entries(before)) await update(page, id, patch);
  await settle(page);
}

/** One round of everything a person (or their assistant) does to the yard. It ends where it began. */
async function round(page) {
  // move things: one with an object of its own, three drawn in batches, and a plant
  const plant = await page.evaluate(() => window.__app.store.layout.plants.find((p) => !p.parent).id);
  const at = async (id, dx) => ({ x: (await item(page, id)).x + dx });
  await changeAndRestore(page, { 'umbrella-1': await at('umbrella-1', 0.5), 'boulder-1': await at('boulder-1', 0.5), 'lounger-1': await at('lounger-1', 0.25), 'path-light-1': await at('path-light-1', 0.5), [plant]: await at(plant, 0.5) });
  // change fields that rebuild a piece, a batch, and (the house) the whole lot
  await changeAndRestore(page, { 'sun-deck': { height: 0.8 }, 'boulder-2': { size: 3.1, variant: 'c' }, 'lounger-2': { color: '#3b6ea5' }, 'pool': { width: (await item(page, 'pool')).width + 1 } });
  await changeAndRestore(page, { house: { wallHeight: (await item(page, 'house')).wallHeight + 0.5 } });
  await changeAndRestore(page, { 'fence-back': { height: (await item(page, 'fence-back')).height + 0.5 } });
  // add and remove pieces (own object, batches, one of an unknown type) and plants
  const added = [
    await add(page, 'pieces', { type: 'slab', label: 'Pad', x: 12, z: 30, width: 4, depth: 4, height: 0.3, material: 'concrete' }),
    await add(page, 'pieces', { type: 'adirondack_chair', label: 'Chair', x: 14, z: 33 }),
    await add(page, 'pieces', { type: 'boulder', label: 'Rock', x: 9, z: 33, size: 2.4, variant: 'b' }),
    await add(page, 'pieces', { type: 'fire_bowl', label: 'Fire bowl', x: 17, z: 33 }),
    await add(page, 'pieces', { type: 'no_such_thing', label: 'Mystery', x: 20, z: 33, width: 2, depth: 2, height: 2 }),
    await add(page, 'plants', { species: 'hosta', x: 12, z: 34 }),
    await add(page, 'plants', { species: 'serviceberry', x: 22, z: 33 }),
  ];
  const trellis = await add(page, 'pieces', { type: 'trellis', label: 'Trellis', x: 26, z: 34, width: 6, height: 6.5 });
  await add(page, 'plants', { species: 'clematis', parent: trellis, x: 0, z: 0.1 });
  await settle(page);
  await update(page, added[4], { height: 3 });      // the grey stand-in block is rebuilt too
  await settle(page);
  for (const id of [...added, trellis]) await remove(page, id);
  await settle(page);
  // a bed
  const bed = await add(page, 'beds', { label: 'Bed', points: [[10, 28], [16, 28], [16, 32], [10, 32]] });
  await settle(page);
  await remove(page, bed);
  await settle(page);
  // rebuild everything, and (a different yard size) what is beyond the fences
  await page.evaluate(() => { window.__app.world.dirty.all = true; });
  await settle(page);
  const yard = await page.evaluate(() => ({ width: window.__app.store.layout.yard.width }));
  await page.evaluate((w) => window.__app.store.setYard({ width: w + 2 }), yard.width);
  await settle(page);
  await page.evaluate((w) => window.__app.store.setYard({ width: w }), yard.width);
  await settle(page);
  // Best -> Faster -> Best, with an edit on each side
  for (let i = 0; i < 2; i++) {
    await quality(page, 'low');
    await changeAndRestore(page, { 'boulder-3': { size: 2.9 }, 'sun-deck': { height: 0.5 } });
    await quality(page, 'high');
  }
}

test('edits, rebuilds and quality switches give back what they take from the graphics card', async ({ page }, testInfo) => {
  test.setTimeout(480_000);
  await openYard(page, { layout: freshLayout(testInfo), query: 'q=high' });
  await settle(page);
  await countGL(page);
  await round(page);                       // fills the caches: materials, plant species, shared shapes
  const seen = [await counts(page)];
  for (let i = 0; i < ROUNDS; i++) { await round(page); seen.push(await counts(page)); }
  console.log(`[lifecycle ${testInfo.project.name}]\n${seen.map((c, i) => `  after round ${i}: ${JSON.stringify(c)}`).join('\n')}`);
  for (let i = 1; i < seen.length; i++) expect(seen[i], `round ${i} left as much on the graphics card as the round before it`).toEqual(seen[0]);
});

test('switching quality back and forth leaves nothing behind', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo), query: 'q=high' });
  await settle(page);
  await countGL(page);
  const seen = { high: [], low: [] };
  for (let i = 0; i < 5; i++) {
    await quality(page, 'low');
    seen.low.push(await counts(page));
    await quality(page, 'high');
    seen.high.push(await counts(page));
  }
  console.log(`[quality ${testInfo.project.name}]\n${['low', 'high'].map((q) => seen[q].map((c, i) => `  ${q} ${i}: ${JSON.stringify(c)}`).join('\n')).join('\n')}`);
  // the first switch each way may fill a cache; from then on every visit to a setting looks the same
  for (const q of ['low', 'high']) for (let i = 2; i < seen[q].length; i++) expect(seen[q][i], `${q}, visit ${i}`).toEqual(seen[q][1]);
});

test('the plant pictures do not keep their drawing buffers', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo), query: 'q=high' });
  await settle(page);
  const found = await page.evaluate(() => {
    const world = window.__app.world, out = { species: 0, pictures: 0, targets: 0, multisampled: 0 };
    const look = (parts) => {
      for (const part of parts || []) {
        out.pictures++;
        for (const m of [part.material, part.depthMaterial]) {
          const t = m && m.userData && m.userData.target;
          if (t) { out.targets++; if (t.samples > 0) out.multisampled++; }
          if (m && m.map && m.map.isRenderTargetTexture) out.targets++;
        }
      }
    };
    for (const kind of world.plants.kinds.values()) { if (kind.cards) { out.species++; look(kind.cards); } }
    return out;
  });
  expect(found.species, 'the sample yard has plants with baked pictures').toBeGreaterThan(5);
  expect(found.targets, 'no picture still hangs on to the render target it was drawn in').toBe(0);
  expect(found.multisampled).toBe(0);
});

test('a build that finishes after a newer one has started is thrown away properly', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo), query: 'q=low' });
  await settle(page);
  const out = await page.evaluate(async () => {
    const app = window.__app, THREE = app.world.ctx.THREE;
    const { pieceTypes } = await import('/src/pieces/index.js');
    const made = [];
    let release = null;
    // a piece type whose first build waits until it is told to finish
    pieceTypes.set('slow_thing', {
      type: 'slow_thing', label: 'Slow thing', defaults: {}, fields: [],
      footprint() { return { kind: 'rect', width: 1, depth: 1 }; },
      async build() {
        const geometry = new THREE.BoxGeometry(1, 1, 1), material = new THREE.MeshBasicMaterial();
        material.userData.owned = true;
        const rec = { geometry: false, material: false };
        geometry.addEventListener('dispose', () => { rec.geometry = true; });
        material.addEventListener('dispose', () => { rec.material = true; });
        made.push(rec);
        if (made.length === 1) await new Promise((resolve) => { release = resolve; });
        return new THREE.Mesh(geometry, material);
      },
    });
    const frames = (n) => new Promise((resolve) => { const end = app.frame + n; const wait = () => (app.frame >= end ? resolve() : requestAnimationFrame(wait)); wait(); });
    const until = async (done) => { for (let i = 0; i < 600 && !done(); i++) await frames(1); return done(); };
    const id = app.store.add('pieces', { type: 'slow_thing', label: 'Slow', x: 12, z: 30 });
    const state = () => ({ builds: made.length, inLayout: !!app.store.get(id), inScene: app.world.objects.has(id) });
    if (!(await until(() => release))) return { failed: 'the first build never started', ...state() };
    app.store.update(id, { label: 'Slow again' }); // a second build replaces the first, which is still waiting
    if (!(await until(() => made.length === 2))) return { failed: 'the second build never started', ...state() };
    await frames(2);
    release();
    await frames(3);
    const shown = app.world.objects.get(id).children.length;
    app.store.remove(id);
    await frames(3);
    pieceTypes.delete('slow_thing');
    return { builds: made.length, shown, stale: made[0], current: made[1] };
  });
  expect(out.failed, JSON.stringify(out)).toBeUndefined();
  expect(out.builds).toBe(2);
  expect(out.shown, 'only the newer build is in the scene').toBe(1);
  expect(out.stale, 'the late result was disposed').toEqual({ geometry: true, material: true });
  expect(out.current, 'and so was the newer one, when the piece was removed').toEqual({ geometry: true, material: true });
});

test('rebuilding the boulders leaves the cached rock models alone', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo), query: 'q=low' });
  await settle(page);
  const watch = await page.evaluate(async () => {
    const { loadModel } = await import('/src/engine/assets.js');
    const seen = (window.__rocks = { models: 0, disposed: 0, shared: [] });
    for (const v of ['a', 'b', 'c']) {
      const scene = await loadModel(`assets/models/boulder_${v}.glb`);
      if (!scene) continue;
      seen.models++;
      scene.traverse((o) => { if (o.isMesh && o.geometry) { seen.shared.push(o.geometry); o.geometry.addEventListener('dispose', () => { seen.disposed++; }); } });
    }
    return seen.models;
  });
  test.skip(watch === 0, 'the scanned rock models are not installed');
  for (const size of [3.1, 2.2, 2.7]) { await update(page, 'boulder-1', { size }); await settle(page); }
  await page.evaluate(() => { window.__app.world.dirty.all = true; });
  await settle(page);
  const out = await page.evaluate(() => {
    const drawn = [];
    window.__app.world.batches.get('boulder').traverse((o) => { if (o.isInstancedMesh) drawn.push(o.geometry); });
    return { disposed: window.__rocks.disposed, meshes: drawn.length, sharing: drawn.filter((g) => window.__rocks.shared.includes(g)).length };
  });
  expect(out.meshes).toBeGreaterThan(0);
  expect(out.sharing, 'each batch draws a copy of its own').toBe(0);
  expect(out.disposed, 'the cached models were never disposed').toBe(0);
});

// Texture size is chosen when the page loads. A live switch to Faster keeps the textures that are already
// on the graphics card (nothing is fetched or uploaded again); the smaller ones come with the next load.
// The README and the message in the app say exactly this.
test('texture size follows the quality the page was loaded with, not a live switch', async ({ page }, testInfo) => {
  const layout = freshLayout(testInfo);
  const fetched = [];
  page.on('request', (r) => { const m = /assets\/textures\/[^?]+_(1k|2k)\.webp/.exec(r.url()); if (m) fetched.push(m[0]); });
  /** The size of every library texture on something drawn in the scene: { '1k': n, '2k': n }, and the widest image. */
  const inUse = () => page.evaluate(() => {
    const seen = new Map();
    window.__app.scene.traverse((o) => {
      for (const m of [o.material].flat()) for (const key of ['map', 'normalMap', 'roughnessMap']) {
        const t = m && m[key], at = t && t.userData && /assets\/textures\/.+_(1k|2k)\.webp$/.exec(t.userData.path || '');
        if (at && t.image) seen.set(t.userData.path, { size: at[1], width: t.image.width });
      }
    });
    const out = { '1k': 0, '2k': 0, widest: 0 };
    for (const { size, width } of seen.values()) { out[size]++; out.widest = Math.max(out.widest, width); }
    return out;
  });
  const sizesFetched = () => ({ '1k': fetched.filter((u) => u.includes('_1k.')).length, '2k': fetched.filter((u) => u.includes('_2k.')).length });

  // loaded on Best: the sets that have a 2K version use it
  await openYard(page, { layout, query: 'q=high' });
  await settle(page);
  const best = await inUse();
  expect(best['2k'], 'Best uses 2K textures where a set has them').toBeGreaterThan(5);
  expect(best.widest).toBe(2048);
  const before = sizesFetched();

  // switched to Faster while it runs: everything else changes now, the textures stay as they are
  await page.getByLabel('Picture quality').selectOption('low');
  await expect(page.locator('.toast')).toContainText('next time the page is loaded');
  await settle(page);
  expect(await page.evaluate(() => window.__app.preset.name)).toBe('low');
  expect(await inUse(), 'the same textures as before the switch').toEqual(best);
  expect(sizesFetched(), 'and no texture was fetched for it').toEqual(before);

  // the choice is remembered, so the next load (no ?q= in the address) starts on Faster with 1K textures only
  fetched.length = 0;
  await openYard(page, { layout, query: '' });
  await settle(page);
  expect(await page.evaluate(() => [window.__app.choice, window.__app.preset.name])).toEqual(['low', 'low']);
  const faster = await inUse();
  expect(faster['2k'], 'loaded on Faster: no 2K texture in use').toBe(0);
  expect(faster['1k']).toBeGreaterThan(5);
  expect(faster.widest).toBe(1024);
  expect(sizesFetched()['2k'], 'and none fetched').toBe(0);

  // what the README says about it
  const readme = (await import('node:fs')).readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  expect(readme).toMatch(/keeps\s+the\s+loaded\s+textures\s+until\s+the\s+next\s+page\s+load/);
});
