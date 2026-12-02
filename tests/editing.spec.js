// "Change things": real mouse and keyboard on the plan view.
import { test, expect, freshLayout, openYard, enterEdit, get, drag, click, selection, clickableSpot, toScreen } from './helpers.js';

test.describe('editing on the plan', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    await enterEdit(page);
  });

  test('drag, undo and redo', async ({ page }) => {
    const before = await get(page, 'sun-deck');
    const grab = [before.x - before.width / 2 + 0.9, before.z + 1];
    await drag(page, grab, [grab[0] - 3, grab[1]]);
    expect((await get(page, 'sun-deck')).x).toBe(before.x - 3);
    await page.keyboard.press('Meta+z');
    expect((await get(page, 'sun-deck')).x, '⌘Z puts it back').toBe(before.x);
    await page.keyboard.press('Meta+Shift+z');
    expect((await get(page, 'sun-deck')).x, '⇧⌘Z does it again').toBe(before.x - 3);
    // holding Alt moves in small steps instead of whole feet
    const spot = await clickableSpot(page, 'boulder-1');
    const b0 = await get(page, 'boulder-1');
    await drag(page, spot, [spot[0] + 0.5, spot[1]], { alt: true });
    // Alt snaps to tenths of a foot; the pointer lands within a pixel of the half-foot mark
    expect(Math.abs((await get(page, 'boulder-1')).x - b0.x - 0.5), 'about half a foot with Alt held, not a whole one').toBeLessThan(0.11);
  });

  test('turn, copy and remove a paver', async ({ page }) => {
    const stone = await get(page, 'paver-3');
    await click(page, stone.x, stone.z);
    expect(await selection(page)).toBe('paver-3');
    await page.keyboard.press('r');
    expect((await get(page, 'paver-3')).rot, 'R turns it 15°').toBe(((stone.rot ?? 0) + 15) % 360);
    const count = () => page.evaluate(() => window.__app.store.layout.pieces.length);
    const n = await count();
    await page.keyboard.press('Meta+d');
    const copy = await selection(page);
    expect(copy, '⌘D makes a copy and selects it').not.toBe('paver-3');
    expect(await count()).toBe(n + 1);
    await page.keyboard.press('Delete');
    expect(await count(), 'Delete removes it').toBe(n);
    expect(await get(page, copy)).toBeNull();
  });

  test('reshape a bed by dragging one of its dots', async ({ page }) => {
    const spot = await clickableSpot(page, 'bed-right');
    expect(spot, 'somewhere on the bed can be clicked').not.toBeNull();
    await click(page, ...spot);
    expect(await selection(page), 'clicking a bed selects it').toBe('bed-right');
    const bed = await get(page, 'bed-right');
    const i = bed.points.findIndex((p) => p.length === 2); // a smooth point, not a fence corner
    const [x, z] = bed.points[i];
    await drag(page, [x, z], [x - 2, z]);
    const moved = await get(page, 'bed-right');
    expect(moved.points[i][0], 'the dot moved 2 ft, snapped to the grid').toBe(Math.round(x - 2));
    expect(moved.points[i + 1], 'its neighbour did not move').toEqual(bed.points[i + 1]);
  });

  test('tape measure', async ({ page }) => {
    await page.keyboard.press('m');
    await click(page, 30, 10);
    await click(page, 40, 10);
    const tape = await page.evaluate(() => window.__app.modes.edit.tape);
    expect(tape.fixed).toBe(true);
    expect(Math.hypot(tape.b[0] - tape.a[0], tape.b[1] - tape.a[1])).toBeCloseTo(10, 2);
    await expect(page.locator('.edit-overlay .tape-lbl').first()).toContainText("10'");
    await page.keyboard.press('Escape');
  });

  test('add a plant and a pool from the catalog', async ({ page }) => {
    const plants = () => page.evaluate(() => window.__app.store.layout.plants);
    const n = (await plants()).length;
    await page.getByRole('button', { name: 'Hosta', exact: true }).click();
    await click(page, 14, 12);
    const list = await plants();
    expect(list.length).toBe(n + 1);
    expect(list.at(-1)).toMatchObject({ species: 'hosta', x: 14, z: 12 });
    // a second pool: the lawn gets a second hole, and the new pool can be picked
    await page.getByRole('button', { name: 'Swimming pool', exact: true }).click();
    await click(page, 66, 12);
    const added = await selection(page);
    expect((await get(page, added)).type).toBe('pool');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__app.world.lawn.holes.length), 'one hole in the ground per pool').toBe(2);
  });

  test('type numbers in the side panel', async ({ page }) => {
    await page.evaluate(() => window.__app.modes.edit.select('terrace'));
    const field = (label) => page.locator('.panel.right label.field', { hasText: label }).locator('input');
    await field('From the left fence').fill('38');
    await field('From the left fence').press('Enter');
    expect((await get(page, 'terrace')).x).toBe(38);
    const depth = await page.evaluate(() => window.__app.store.undoStack.length);
    await field('From the house').fill('12');
    await field('From the house').press('Enter');
    expect(await page.evaluate(() => window.__app.store.undoStack.length), 'Enter makes exactly one undo step').toBe(depth + 1);
    // the pool's own settings
    await page.evaluate(() => window.__app.modes.edit.select('pool'));
    await field('Length of the water').fill('24');
    await field('Length of the water').press('Enter');
    expect((await get(page, 'pool')).width).toBe(24);
  });

  test('details that have gone wrong before', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const app = window.__app, e = app.modes.edit, store = app.store, r = {};
      // undoing an added bed dot must not leave a dot that no longer exists selected
      e.select('bed-left');
      const n = store.get('bed-left').points.length;
      const pts = store.get('bed-left').points.map((p) => [...p]); pts.push([1, 17]);
      store.update('bed-left', { points: pts }); e.select('bed-left', n);
      store.undo();
      try { e.nudge(1, 0); e._draw(); r.staleDot = e.pointIndex === null; } catch (err) { r.staleDot = String(err); }
      store.undo();
      // a fence added from the catalog is a free run where it was put
      const { newItem } = await import('/src/catalog.js');
      const { list, item } = newItem({ kind: 'piece', id: 'fence', label: 'Fence' }, 30, 20);
      const id = store.add(list, item);
      r.fenceAt = app.world.outlineOf(store.get(id)).every(([x, z]) => x > 24 && x < 36 && Math.abs(z - 20) < 1.5);
      store.remove(id);
      // a small plant under a tree's canopy can still be picked
      const small = store.get('coral-bells-4'), w = app.world.worldOf(small);
      r.underTree = e._hit(w.x, w.z)?.id;
      // choosing a quality setting undoes the automatic resolution trim
      app.renderer.capPixelRatio(0.5); app.setQuality('high'); r.cap = app.renderer.pixelRatioCap; app.setQuality('low');
      // the file text keeps one item per line
      const { serializeLayout } = await import('/src/layout/serialize.js');
      const line = serializeLayout(store.layout).split('\n').find((l) => l.includes('"id": "sun-deck"'));
      r.oneLine = !!line && line.includes('"x": ') && line.trim().endsWith(',');
      return r;
    });
    expect(out).toEqual({ staleDot: true, fenceAt: true, underTree: 'coral-bells-4', cap: 1.5, oneLine: true });
  });

  test('locked things cannot be removed or moved, but can be unlocked and changed', async ({ page }) => {
    const edit = (fn) => page.evaluate(fn);
    const house = await get(page, 'house');
    expect(house.locked, 'the sample house is locked').toBe(true);
    await edit(() => window.__app.modes.edit.select('house'));
    // Delete key, and the action behind the Remove button
    await page.keyboard.press('Delete');
    expect(await get(page, 'house'), 'Delete leaves a locked thing alone').not.toBeNull();
    await edit(() => window.__app.modes.edit.removeSelected());
    expect(await get(page, 'house'), 'Remove leaves a locked thing alone').not.toBeNull();
    await expect(page.locator('.panel.right button', { hasText: 'Remove' })).toBeDisabled();
    // the position boxes: a typed number must not move it
    const field = (label) => page.locator('.panel.right label.field', { hasText: label }).locator('input');
    for (const label of ['From the left fence', 'From the house']) {
      await field(label).evaluate((input) => { input.value = '5'; input.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    expect(await get(page, 'house'), 'typing a position does not move a locked thing').toMatchObject({ x: house.x, z: house.z });
    await expect(field('From the left fence')).toBeDisabled();
    await expect(field('From the house')).toBeDisabled();
    // a locked fence: Delete does nothing either
    await edit(() => window.__app.modes.edit.select('fence-back'));
    await page.keyboard.press('Delete');
    expect(await get(page, 'fence-back')).not.toBeNull();
    // a locked bed: neither its dots nor a picked dot's Remove change its shape
    await edit(() => { const a = window.__app; a.store.update('bed-left', { locked: true }); a.modes.edit.select('bed-left'); });
    const bed = await get(page, 'bed-left');
    const i = bed.points.findIndex((p) => p.length === 2);
    await drag(page, bed.points[i], [bed.points[i][0] + 2, bed.points[i][1]]);
    expect((await get(page, 'bed-left')).points, 'a locked bed keeps its shape when a dot is dragged').toEqual(bed.points);
    await edit(() => { const e = window.__app.modes.edit; e.select('bed-left', 4); e.removeSelected(); e.nudge(1, 0); });
    expect((await get(page, 'bed-left')).points, 'a locked bed keeps its dots').toEqual(bed.points);
    // other settings still work while it is locked, and it can be unlocked
    await edit(() => window.__app.modes.edit.select('fence-back'));
    await field('Height').fill('7');
    await field('Height').press('Enter');
    expect((await get(page, 'fence-back')).height, 'a locked fence can still be made taller').toBe(7);
    expect((await get(page, 'fence-back')).locked).toBe(true);
    await edit(() => window.__app.modes.edit.select('house'));
    await page.locator('.panel.right button', { hasText: 'Unlock it' }).click();
    expect((await get(page, 'house')).locked, 'Unlock it removes the lock').toBeUndefined();
    await expect(field('From the left fence')).toBeEnabled();
    await field('From the left fence').fill('30');
    await field('From the left fence').press('Enter');
    expect((await get(page, 'house')).x, 'once unlocked it can be moved').toBe(30);
    await edit(() => window.__app.modes.edit.select('house'));
    await page.keyboard.press('Delete');
    expect(await get(page, 'house'), 'once unlocked it can be removed').toBeNull();
  });

  test('the fence ghost is drawn where the fence will be put', async ({ page }) => {
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.panel.left .cat')].find((n) => n._entry.id === 'fence');
      window.__app.modes.edit.setTool('place', b._entry);
    });
    const [sx, sy] = await toScreen(page, 30, 20);
    await page.mouse.move(sx - 5, sy - 5);
    await page.mouse.move(sx, sy);
    await page.waitForTimeout(200);
    const d = await page.locator('.edit-overlay path.ghost').getAttribute('d');
    const nums = d.match(/-?\d+(\.\d+)?/g).map(Number);
    const xs = nums.filter((_, k) => k % 2 === 0), ys = nums.filter((_, k) => k % 2 === 1);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    expect(Math.abs(cx - sx), 'ghost is centred on the pointer, left to right').toBeLessThan(3);
    expect(Math.abs(cy - sy), 'ghost is centred on the pointer, up and down').toBeLessThan(3);
    // and the fence lands where the ghost was
    await page.mouse.click(sx, sy);
    const fence = await get(page, await selection(page));
    expect(fence).toMatchObject({ type: 'fence', x1: 26, z1: 20, x2: 34, z2: 20 });
  });

  test('copying a fence with its own run puts the copy beside it', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const app = window.__app, store = app.store;
      const { newItem } = await import('/src/catalog.js');
      const { list, item } = newItem({ kind: 'piece', id: 'fence', label: 'Fence' }, 30, 20);
      const id = store.add(list, item);
      const copyId = store.duplicate(id, 2, 2);
      const side = store.duplicate('fence-back', 2, 2);
      return { src: store.get(id), copy: store.get(copyId), side: store.get(side) };
    });
    expect(out.src).toMatchObject({ x1: 26, z1: 20, x2: 34, z2: 20 });
    expect(out.copy, 'the copy is shifted by 2 ft each way').toMatchObject({ x1: 28, z1: 22, x2: 36, z2: 22 });
    expect(out.copy.x, 'no stray centre on a fence run').toBeUndefined();
    expect(out.copy.z).toBeUndefined();
    expect(out.side.x, 'a copy of a fence along a side gets no stray centre either').toBeUndefined();
  });

  test('a slab shows the material it is really made of', async ({ page }) => {
    await page.evaluate(() => window.__app.modes.edit.select('terrace'));
    const select = page.locator('.panel.right label.field', { hasText: 'Made of' }).locator('select');
    expect((await get(page, 'terrace')).material).toBe('flagstone');
    await expect(select, 'the stone terrace is shown as flagstone').toHaveValue('flagstone');
    expect(await select.evaluate((s) => s.selectedOptions[0].textContent)).toMatch(/flagstone/i);
    // a material the list does not offer is shown as itself, not as the first choice
    await page.evaluate(() => window.__app.store.update('terrace', { material: 'pea_gravel' }));
    await expect(select).toHaveValue('pea_gravel');
    expect(await select.evaluate((s) => s.selectedOptions[0].textContent)).toMatch(/pea gravel/i);
    // choosing from the list still works
    await select.selectOption('concrete');
    expect((await get(page, 'terrace')).material).toBe('concrete');
  });
});

test('dragging a slab or a bed does not redo the grass on every move', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo), query: 'q=high' });
  await enterEdit(page);
  // count the expensive parts: the grass rebuild and the read-back of its mask
  await page.evaluate(() => {
    const lawn = window.__app.world.lawn, n = (window.__grass = { builds: 0, readbacks: 0, ms: 0 });
    const build = lawn._buildBlades.bind(lawn), mask = lawn._mask.bind(lawn);
    lawn._buildBlades = () => { n.builds++; const t = performance.now(); build(); n.ms += performance.now() - t; };
    lawn._mask = (...a) => { n.readbacks++; return mask(...a); };
  });
  const counts = () => page.evaluate(() => ({ ...window.__grass }));
  const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  /** Blades standing inside the outline of `id` as it is now, and whether the lawn's no-grass shapes are up to date. */
  const lawnState = (id) => page.evaluate((target) => {
    const app = window.__app, lawn = app.world.lawn;
    const pts = app.world.outlineOf(app.store.get(target));
    const inside = (x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
    const a = lawn.blades.geometry.getAttribute('aBlade');
    let on = 0;
    for (let i = 0; i < a.count; i++) if (inside(a.getX(i), a.getY(i))) on++;
    return { bladesOnIt: on, coverCurrent: JSON.stringify(lawn.cover) === JSON.stringify(app.world.groundCover()), blades: a.count };
  }, id);
  const MOVES = 20;
  // while a drag is going on the grass is redone at most once per this many milliseconds (see World.update)
  const every = await page.evaluate(() => window.__app.world.groundDragMs);
  expect(every, 'the world says how often it redoes the grass during a drag').toBeGreaterThanOrEqual(100);
  const slowDrag = async (from, to) => {
    const [ax, ay] = await toScreen(page, ...from), [bx, by] = await toScreen(page, ...to);
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    const before = await counts(), t0 = Date.now();
    for (let i = 1; i <= MOVES; i++) { await page.mouse.move(ax + ((bx - ax) * i) / MOVES, ay + ((by - ay) * i) / MOVES); await frame(); }
    const during = await counts(), elapsed = Date.now() - t0;
    await page.mouse.up();
    await frame(); await frame();
    const after = await counts();
    return { during: during.builds - before.builds, readbacks: during.readbacks - before.readbacks, atEnd: after.builds - during.builds, ms: Math.round(during.ms - before.ms), elapsed, allowed: 1 + Math.floor(elapsed / every) };
  };

  // a slab
  const deck = await get(page, 'sun-deck');
  const grab = [deck.x - deck.width / 2 + 0.9, deck.z + 1];
  expect((await lawnState('sun-deck')).bladesOnIt, 'no grass under the deck to begin with').toBe(0);
  const slab = await slowDrag(grab, [grab[0] - 20, grab[1]]);
  console.log(`grass rebuilds while dragging a slab over ${MOVES} moves in ${slab.elapsed} ms: ${slab.during} (mask read-backs ${slab.readbacks}, ${slab.ms} ms in all), at the end: ${slab.atEnd}`);
  expect((await get(page, 'sun-deck')).x, 'the deck moved').toBe(deck.x - 20);
  expect(slab.during, 'grass rebuilds during the drag').toBeLessThanOrEqual(slab.allowed);
  expect(slab.readbacks, 'mask read-backs during the drag').toBeLessThanOrEqual(slab.allowed);
  expect(slab.during + slab.atEnd, 'the grass is redone at least once for the drag').toBeGreaterThanOrEqual(1);
  let state = await lawnState('sun-deck');
  expect(state.coverCurrent, 'the lawn knows where the deck is now').toBe(true);
  expect(state.bladesOnIt, 'no grass under the deck where it was dropped').toBe(0);
  const moved = state.blades;
  // undo and redo still update the lawn
  await page.keyboard.press('Meta+z');
  await frame();
  expect((await get(page, 'sun-deck')).x).toBe(deck.x);
  state = await lawnState('sun-deck');
  expect(state, 'after Undo the grass is cut out where the deck is again').toMatchObject({ coverCurrent: true, bladesOnIt: 0 });
  await page.keyboard.press('Meta+Shift+z');
  await frame();
  state = await lawnState('sun-deck');
  expect(state, 'after Redo too').toMatchObject({ coverCurrent: true, bladesOnIt: 0 });
  expect(state.blades).toBe(moved);

  // a bed, dragged as a whole
  const spot = await clickableSpot(page, 'bed-right');
  const bedBefore = await get(page, 'bed-right');
  const bed = await slowDrag(spot, [spot[0] - 6, spot[1]]);
  console.log(`grass rebuilds while dragging a bed over ${MOVES} moves in ${bed.elapsed} ms: ${bed.during} (mask read-backs ${bed.readbacks}, ${bed.ms} ms in all), at the end: ${bed.atEnd}`);
  expect((await get(page, 'bed-right')).points[0][0], 'the bed moved').toBe(bedBefore.points[0][0] - 6);
  expect(bed.during, 'grass rebuilds during the drag').toBeLessThanOrEqual(bed.allowed);
  expect(bed.readbacks, 'mask read-backs during the drag').toBeLessThanOrEqual(bed.allowed);
  state = await lawnState('bed-right');
  expect(state.coverCurrent, 'the lawn knows where the bed is now').toBe(true);
  // the no-grass mask is a picture at 6 dots per foot, so a few blades stand right on a curved edge; an uncut bed would hold thousands
  expect(state.bladesOnIt, 'no grass in the bed where it was dropped').toBeLessThan(100);

  // a drag that is given up (Escape) leaves the lawn as it was
  const [gx, gz] = [grab[0] - 20, grab[1]];
  const [ax, ay] = await toScreen(page, gx, gz), [bx, by] = await toScreen(page, gx + 6, gz);
  await page.mouse.move(ax, ay); await page.mouse.down();
  for (let i = 1; i <= 5; i++) { await page.mouse.move(ax + ((bx - ax) * i) / 5, ay); await frame(); }
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await frame();
  expect((await get(page, 'sun-deck')).x).toBe(deck.x - 20);
  expect(await lawnState('sun-deck'), 'the lawn is right after a cancelled drag').toMatchObject({ coverCurrent: true, bladesOnIt: 0 });
});

test('walking: fences, walls and the pool stop you', async ({ page }, testInfo) => {
  await openYard(page, { layout: freshLayout(testInfo) });
  const { width, depth } = await page.evaluate(() => window.__app.store.layout.yard);
  const walkFrom = async (x, z, look, key = 'w', ms = 1600) => {
    await page.evaluate(([a, b, c]) => { window.__app.setMode('walk'); window.__app.modes.walk.place(a, b, c); }, [x, z, look]);
    await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key);
    return page.evaluate(() => ({ x: window.__app.modes.walk.pos.x, z: window.__app.modes.walk.pos.z }));
  };
  const atWall = await walkFrom(width / 2, depth - 3, [width / 2, 5.5, depth + 20]);
  expect(atWall.z, 'stops at the back wall').toBeLessThan(depth - 0.8);
  expect(atWall.z).toBeGreaterThan(depth - 3);
  const atFence = await walkFrom(3, 30.5, [-20, 5.5, 30.5]);
  expect(atFence.x, 'stops at the left fence').toBeGreaterThan(0.8);
  expect(atFence.x).toBeLessThan(3);
  const pool = await page.evaluate(() => window.__app.store.get('pool'));
  // from the deck at the right-hand end, walking toward the water
  const atPool = await walkFrom(pool.x + pool.width / 2 + 3, pool.z, [pool.x, 5.5, pool.z], 'w', 2000);
  expect(atPool.x, 'you can cross the deck…').toBeLessThan(pool.x + pool.width / 2 + 2.5);
  expect(atPool.x, '…but not walk into the water').toBeGreaterThan(pool.x + pool.width / 2);
});
