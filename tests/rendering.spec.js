// Where things end up in the 3D scene: checked on the scene itself (positions, bounding boxes,
// instance matrices), not on pixels.
import { test, expect, freshLayout, openYard } from './helpers.js';

const FLOOR = 0.6; // the house floor (door threshold) above the lawn: FOUND in src/pieces/types/house.js

/** Let the world apply pending layout changes (it does so once per frame). */
const settle = (page) => page.waitForFunction(() => {
  const d = window.__app.world.dirty;
  return !d.all && !d.pieces.size && !d.moved.size && !d.plants;
}).then(() => page.waitForTimeout(100));

/** Height above the lawn of a piece's origin: its own object, or its instance in a batch. */
const heightOf = (page, id) => page.evaluate((target) => {
  const THREE = window.__app.world.ctx.THREE, world = window.__app.world, piece = window.__app.store.get(target);
  const own = world.objects.get(target);
  if (own) { own.updateWorldMatrix(true, false); return new THREE.Vector3().setFromMatrixPosition(own.matrixWorld).y; }
  // a batch type: the instance standing at this piece's place on the plan
  const w = world.worldOf(piece), batch = world.batches.get(piece.type), m = new THREE.Matrix4(), p = new THREE.Vector3();
  let found = null;
  batch.updateWorldMatrix(true, true);
  batch.traverse((o) => {
    if (!o.isInstancedMesh) return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m); p.setFromMatrixPosition(m.premultiply(o.matrixWorld));
      if (Math.hypot(p.x - w.x, p.z - w.z) < 0.01) found = p.y;
    }
  });
  return found;
}, id);

/** Lowest and highest point of everything drawn for one (non-batch) piece. */
const boxOf = (page, id) => page.evaluate((target) => {
  const THREE = window.__app.world.ctx.THREE;
  const b = new THREE.Box3().setFromObject(window.__app.world.objects.get(target));
  return { minY: b.min.y, maxY: b.max.y };
}, id);

/** Where a plant is drawn: height above the lawn and its turn in degrees (0 to 360). */
const plantPose = (page, id) => page.evaluate((target) => {
  const plants = window.__app.world.plants, plant = window.__app.store.get(target);
  const group = plants.groups.get(plant.species);
  const e = group.matrices[group.plants.findIndex((p) => p.id === target)].elements;
  return { y: e[13], turn: ((Math.atan2(e[8], e[10]) * 180) / Math.PI + 360) % 360 };
}, id);

const add = (page, list, item) => page.evaluate(([l, i]) => window.__app.store.add(l, i), [list, item]);
const turnsMatch = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test.describe('the back door', () => {
  /** Vertices of one of the house's meshes near an opening at yard x, in yard coordinates. */
  const near = (page, mesh, x, half) => page.evaluate(([name, cx, hw]) => {
    const THREE = window.__app.world.ctx.THREE, house = window.__app.world.objects.get('house');
    const m = house.getObjectByName(name);
    if (!m) return null;
    m.updateWorldMatrix(true, false);
    const pos = m.geometry.attributes.position, v = new THREE.Vector3();
    let minY = Infinity, maxY = -Infinity, n = 0;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (Math.abs(v.x - cx) > hw || Math.abs(v.z) > 0.6) continue; // on the back wall, at this opening
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); n++;
    }
    return n ? { minY, maxY, n } : null;
  }, [mesh, x, half]);

  for (const [layout, doorX] of [['sample-yard', 49], ['tiny', 15]]) {
    test(`a "door" opening is a door at the floor line, not a window (${layout})`, async ({ page }, testInfo) => {
      await openYard(page, { layout: freshLayout(testInfo, layout) });
      const door = await page.evaluate((x) => window.__app.store.get('house').openings.find((o) => o.kind === 'door' && o.x === x), doorX);
      expect(door, 'the layout has a hinged door here').toBeTruthy();
      expect(door.sill, 'and leaves its sill to the app').toBeUndefined();
      const half = door.width / 2 + 0.2;
      // glass: all of it between the floor and the head of the door (a window on a 2.5 ft sill ends 2.5 ft higher)
      const glass = await near(page, 'house-glass', doorX, half);
      expect(glass, 'the door has a glazed light').not.toBeNull();
      expect(glass.maxY, 'the glass ends below the head of the door').toBeLessThan(FLOOR + door.height);
      expect(glass.minY, 'the glass is a light in the upper half, above the handle').toBeGreaterThan(FLOOR + 3);
      // the door leaf and its threshold reach down to the floor line
      const trim = await near(page, 'house-trim', doorX, half);
      const low = await page.evaluate(([cx, hw]) => {
        const THREE = window.__app.world.ctx.THREE, m = window.__app.world.objects.get('house').getObjectByName('house-trim');
        const pos = m.geometry.attributes.position, v = new THREE.Vector3();
        let minY = Infinity;
        m.updateWorldMatrix(true, false);
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
          if (Math.abs(v.x - cx) < hw && Math.abs(v.z) < 0.6 && v.y < 5) minY = Math.min(minY, v.y);
        }
        return minY;
      }, [doorX, half]);
      expect(trim).not.toBeNull();
      expect(low, 'the threshold is at the floor line').toBeGreaterThan(FLOOR - 0.2);
      expect(low, 'the threshold is at the floor line').toBeLessThan(FLOOR + 0.05);
      // a handle at hand height (about 3 ft above the floor), on the door
      const handle = await near(page, 'house-hardware', doorX, half);
      expect(handle, 'the door has a handle').not.toBeNull();
      expect((handle.minY + handle.maxY) / 2 - FLOOR).toBeGreaterThan(2.7);
      expect((handle.minY + handle.maxY) / 2 - FLOOR).toBeLessThan(3.4);
    });
  }

  test('windows and the sliding door are where they were', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    const win = await near(page, 'house-glass', 36, 1.9);       // window: 5 ft tall on a 2.2 ft sill
    expect(win.minY).toBeGreaterThan(2.2);
    expect(win.maxY).toBeLessThan(7.2);
    const slider = await page.evaluate(() => {
      const THREE = window.__app.world.ctx.THREE, m = window.__app.world.objects.get('house').getObjectByName('house-glass');
      const pos = m.geometry.attributes.position, v = new THREE.Vector3();
      let minY = Infinity;
      m.updateWorldMatrix(true, false);
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); if (Math.abs(v.x - 22) < 4.5) minY = Math.min(minY, v.y); }
      return minY;
    });
    expect(slider, 'sliding door glass starts just above the floor').toBeLessThan(FLOOR + 0.6);
  });
});

test.describe('things standing on a deck, slab or patio', () => {
  test('furniture on the sample yard stands on its deck or terrace, not on the lawn under it', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    const deck = (await page.evaluate(() => window.__app.store.get('sun-deck'))).height;
    const terrace = (await page.evaluate(() => window.__app.store.get('terrace'))).height;
    expect(await heightOf(page, 'umbrella-1'), 'umbrella base on the deck boards').toBeCloseTo(deck, 5);
    for (const id of ['lounger-1', 'lounger-2', 'lounger-3', 'lounger-4']) expect(await heightOf(page, id), `${id} on the deck boards`).toBeCloseTo(deck, 5);
    expect(await heightOf(page, 'dining-set'), 'dining set on the terrace').toBeCloseTo(terrace, 5);
    expect(await heightOf(page, 'pergola'), 'pergola posts on the terrace').toBeCloseTo(terrace, 5);
    // nothing of the umbrella is below the boards it stands on
    expect((await boxOf(page, 'umbrella-1')).minY).toBeGreaterThan(deck - 0.01);
    // things that stand on the lawn stay there
    expect(await heightOf(page, 'sun-deck')).toBe(0);
    expect(await heightOf(page, 'boulder-1')).toBeLessThanOrEqual(0);
  });

  test('raising, moving and removing the deck takes what stands on it along', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    await page.evaluate(() => window.__app.store.update('sun-deck', { height: 1.5 }));
    await settle(page);
    expect(await heightOf(page, 'umbrella-1')).toBeCloseTo(1.5, 5);
    expect(await heightOf(page, 'lounger-2')).toBeCloseTo(1.5, 5);
    await page.evaluate(() => window.__app.store.update('sun-deck', { x: 58 }));
    await settle(page);
    expect(await heightOf(page, 'umbrella-1'), 'still on the deck after a move').toBeCloseTo(1.5, 5);
    expect(await heightOf(page, 'lounger-2'), 'still on the deck after a move').toBeCloseTo(1.5, 5);
    // a deck on a deck: heights add up
    const upper = await add(page, 'pieces', { type: 'slab', label: 'Upper deck', parent: 'sun-deck', x: 0, z: 0, width: 4, depth: 4, height: 0.5, material: 'wood_cedar' });
    const chair = await add(page, 'pieces', { type: 'adirondack_chair', label: 'Chair', parent: upper, x: 0, z: 0 });
    await settle(page);
    expect(await heightOf(page, upper)).toBeCloseTo(1.5, 5);
    expect(await heightOf(page, chair)).toBeCloseTo(2, 5);
    // off the deck again: back on the lawn
    await page.evaluate(() => window.__app.store.update('umbrella-1', { parent: undefined, x: 30, z: 30 }));
    await settle(page);
    expect(await heightOf(page, 'umbrella-1')).toBe(0);
  });

  test('a very thin deck or slab: what stands on it stands on the top that is drawn', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    // thinner than a deck board / a slab can be drawn: the drawn top is higher than the number in the file
    await page.evaluate(() => { window.__app.store.update('sun-deck', { height: 0.02 }); window.__app.store.update('terrace', { height: 0.01 }); });
    await settle(page);
    const deckTop = (await boxOf(page, 'sun-deck')).maxY, terraceTop = (await boxOf(page, 'terrace')).maxY;
    expect(deckTop, 'the boards have their own thickness').toBeGreaterThan(0.1);
    expect(terraceTop).toBeGreaterThan(0.03);
    expect(await heightOf(page, 'lounger-1'), 'the lounger is on the boards, not sunk into them').toBeCloseTo(deckTop, 3);
    expect(await heightOf(page, 'dining-set'), 'the table is on the stone, not sunk into it').toBeCloseTo(terraceTop, 3);
  });

  test('a fire bowl on a round patio is lifted once, and other parents lift as they should', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    const patio = await add(page, 'pieces', { type: 'round_patio', label: 'Patio', x: 12, z: 30, diameter: 10 });
    const bowl = await add(page, 'pieces', { type: 'fire_bowl', label: 'Fire bowl', parent: patio, x: 0, z: 0 });
    const onLawn = await add(page, 'pieces', { type: 'fire_bowl', label: 'Fire bowl', x: 12, z: 40 });
    const chair = await add(page, 'pieces', { type: 'adirondack_chair', label: 'Chair', parent: patio, x: 3, z: 0 });
    const lightsTop = () => page.evaluate(() => {
      const THREE = window.__app.world.ctx.THREE;
      return new THREE.Box3().setFromObject(window.__app.world.batches.get('path_light')).max.y;
    });
    await settle(page);
    const lawnLights = await lightsTop();   // the sample yard's path lights all stand on the lawn
    await add(page, 'pieces', { type: 'path_light', label: 'Light', parent: 'sun-deck', x: 9, z: 3 });
    const poolChair = await add(page, 'pieces', { type: 'adirondack_chair', label: 'Chair', parent: 'pool', x: 18, z: 0 });
    await settle(page);
    const top = await page.evaluate(async () => (await import('/src/pieces/index.js')).pieceTypes.get('round_patio').surfaceHeight({ diameter: 10 }));
    expect(top).toBeGreaterThan(0.05);
    expect(await heightOf(page, bowl)).toBeCloseTo(top, 5);
    expect(await heightOf(page, chair)).toBeCloseTo(top, 5);
    // lifted exactly once: the bowl on the patio is the bowl on the lawn, `top` higher
    const a = await boxOf(page, bowl), b = await boxOf(page, onLawn);
    expect(a.maxY - b.maxY).toBeCloseTo(top, 4);
    expect(a.minY - b.minY).toBeCloseTo(top, 4);
    // a path light on the deck (drawn as one merged mesh with every other light)
    expect((await lightsTop()) - lawnLights, 'the light on the deck stands 0.3 ft higher than the ones on the lawn').toBeCloseTo(0.3, 4);
    // a chair on the pool's paved deck
    expect(await heightOf(page, poolChair)).toBeCloseTo(0.15, 5);
  });

  test('plants: lifted by a raised planter, not by a trellis', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    const planter = await add(page, 'pieces', { type: 'raised_planter', label: 'Planter', x: 12, z: 30, width: 6, depth: 2.2, height: 2 });
    const hosta = await add(page, 'plants', { species: 'hosta', parent: planter, x: 1, z: 0 });
    const trellis = await add(page, 'pieces', { type: 'trellis', label: 'Trellis', x: 12, z: 36, width: 6, height: 6.5 });
    const vine = await add(page, 'plants', { species: 'clematis', parent: trellis, x: 0, z: 0.1 });
    const potted = await add(page, 'plants', { species: 'lavender', parent: 'sun-deck', x: 9, z: -3 });
    await settle(page);
    const soil = (await plantPose(page, hosta)).y;
    expect(soil, 'the hosta grows from the soil in the planter').toBeGreaterThan(1.6);
    expect(soil, '...which is a little below the cap rail').toBeLessThan(2);
    expect((await plantPose(page, vine)).y, 'the clematis is rooted in the ground at the foot of the trellis').toBe(0);
    expect((await plantPose(page, potted)).y, 'a plant on the deck').toBeCloseTo(0.3, 5);
    const inBed = await page.evaluate(() => window.__app.store.layout.plants.find((p) => !p.parent).id);
    expect((await plantPose(page, inBed)).y, 'a plant in a bed').toBe(0);
  });

  test('walking and picking still work for things on a deck', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    const out = await page.evaluate(() => {
      const app = window.__app, w = app.world.worldOf(app.store.get('umbrella-1')), l = app.world.worldOf(app.store.get('lounger-1'));
      const ids = new Set(app.world.colliders().map((c) => c.id));
      app.setMode('edit'); app.modes.edit.fit();
      return { umbrella: app.modes.edit._hit(w.x, w.z)?.id, lounger: app.modes.edit._hit(l.x, l.z)?.id, blocks: ids.has('lounger-1') && ids.has('umbrella-1') };
    });
    expect(out).toEqual({ umbrella: 'umbrella-1', lounger: 'lounger-1', blocks: true });
  });
});

test.describe('which way plants face', () => {
  test('a plant is turned by its "rot" once', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    const a = await add(page, 'plants', { species: 'hosta', x: 14, z: 30, rot: 30 });
    const b = await add(page, 'plants', { species: 'hosta', x: 16, z: 30, rot: 0 });
    await settle(page);
    expect(turnsMatch((await plantPose(page, a)).turn, 30), 'rot 30 means 30 degrees').toBeLessThan(0.01);
    expect(turnsMatch((await plantPose(page, b)).turn, 0), 'rot 0 means facing the back wall').toBeLessThan(0.01);
    await page.evaluate((id) => window.__app.store.update(id, { rot: 135 }), a);
    await settle(page);
    expect(turnsMatch((await plantPose(page, a)).turn, 135)).toBeLessThan(0.01);
  });

  test('a plant on a parent turns with the parent plus its own "rot", once', async ({ page }, testInfo) => {
    await openYard(page, { layout: freshLayout(testInfo) });
    const trellis = await add(page, 'pieces', { type: 'trellis', label: 'Trellis', x: 12, z: 36, width: 6, height: 6.5, rot: 90 });
    const front = await add(page, 'plants', { species: 'clematis', parent: trellis, x: 0, z: 0.1 });
    const back = await add(page, 'plants', { species: 'clematis', parent: trellis, x: 0, z: -0.1, rot: 180 });
    const askew = await add(page, 'plants', { species: 'clematis', parent: trellis, x: 2, z: 0.1, rot: 20 });
    await settle(page);
    expect(turnsMatch((await plantPose(page, front)).turn, 90), 'no rot: flat on the trellis').toBeLessThan(0.01);
    expect(turnsMatch((await plantPose(page, back)).turn, 270), 'rot 180: on the other face').toBeLessThan(0.01);
    expect(turnsMatch((await plantPose(page, askew)).turn, 110)).toBeLessThan(0.01);
    await page.evaluate((id) => window.__app.store.update(id, { rot: 45 }), trellis);
    await settle(page);
    expect(turnsMatch((await plantPose(page, back)).turn, 225), 'it follows the trellis').toBeLessThan(0.01);
  });

  test('a plant with no "rot" gets a turn of its own that stays the same', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    const ids = await page.evaluate(() => window.__app.store.layout.plants.filter((p) => p.rot == null && !p.parent).map((p) => p.id));
    expect(ids.length).toBeGreaterThan(5);
    const turns = async () => { const out = []; for (const id of ids) out.push(Math.round((await plantPose(page, id)).turn)); return out; };
    const first = await turns();
    expect(new Set(first).size, 'they do not all face the same way').toBeGreaterThan(ids.length / 2);
    await openYard(page, { layout });
    expect(await turns(), 'the same after a reload').toEqual(first);
  });
});
