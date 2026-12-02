// Pool: an in-ground swimming pool.
//   - a shell sunk below the lawn (plaster walls and floor, a band of blue tile at the waterline,
//     entry steps at one end), so you look down through the water at a real floor
//   - a stone coping round the edge and, optionally, a paved deck round that
//   - the water: one transparent sheet with small moving ripples that mirror the sky
// The lawn's ground has a hole cut where the water is (see groundHole below and systems/lawn.js).
// Four draw calls: coping, deck, shell, water. You can walk on the deck and coping, not into the water.
import * as THREE from 'three';
import { QuadBuf } from '../../engine/geo.js';

const COPING_H = 0.2;    // top of the coping above the lawn
const COPING_T = 0.17;   // thickness of the coping stones
const DECK_H = 0.15;     // top of the deck above the lawn
const WATER_Y = -0.3;    // water surface, below the lawn
const BAND = 0.55;       // height of the tile band at the waterline
// plaster: pale at the waterline, bluer with depth (the water above it does the rest)
const SHALLOW = [0.74, 0.93, 0.95], DEEP = [0.36, 0.71, 0.84];
const TILE = [0.09, 0.32, 0.54];

/** Outline of a rectangle with rounded corners, centred on the origin: [[x, z], ...]. */
function roundedRect(w, d, r, seg = 6) {
  r = Math.max(0, Math.min(r, w / 2 - 0.05, d / 2 - 0.05));
  if (r < 0.02) return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  const cx = w / 2 - r, cz = d / 2 - r, pts = [];
  for (const [x, z, a0] of [[cx, cz, 0], [-cx, cz, 90], [-cx, -cz, 180], [cx, -cz, 270]]) {
    for (let i = 0; i <= seg; i++) { const a = ((a0 + (i / seg) * 90) * Math.PI) / 180; pts.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); }
  }
  return pts;
}

// ---- the water's ripples: a small tileable normal map made once, drifting slowly
let ripple = null;
function rippleMap() {
  if (ripple) return ripple;
  const N = 256, h = new Float32Array(N * N);
  // whole numbers of waves across the tile, so the edges match up
  const waves = [[3, 1, 0.5, 0.0], [-2, 4, 0.34, 1.3], [5, -3, 0.2, 2.1], [1, 7, 0.14, 0.7], [-7, -2, 0.1, 4.0], [9, 5, 0.06, 5.2]];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0;
    for (const [kx, ky, amp, ph] of waves) v += amp * Math.sin(((kx * x + ky * y) / N) * Math.PI * 2 + ph);
    h[y * N + x] = v;
  }
  const data = new Uint8Array(N * N * 4), at = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * 1.6, dy = (at(x, y + 1) - at(x, y - 1)) * 1.6;
    const l = Math.hypot(dx, dy, 1), i = (y * N + x) * 4;
    data[i] = (-dx / l * 0.5 + 0.5) * 255; data[i + 1] = (-dy / l * 0.5 + 0.5) * 255; data[i + 2] = (1 / l * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  tex.repeat.set(1 / 7, 1 / 7); // UVs are in feet: one tile of ripples covers 7 ft
  tex.needsUpdate = true;
  ripple = tex;
  return tex;
}

let waterMaterial = null, shellMaterial = null;
function materials() {
  if (!waterMaterial) {
    waterMaterial = new THREE.MeshStandardMaterial({
      color: '#1c8fb9', transparent: true, opacity: 0.58, roughness: 0.05, metalness: 0, depthWrite: false,
      normalMap: rippleMap(), normalScale: new THREE.Vector2(0.3, 0.3), envMapIntensity: 1.25,
    });
    waterMaterial.name = 'pool-water';
    shellMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 });
    shellMaterial.name = 'pool-shell';
  }
  return { water: waterMaterial, shell: shellMaterial };
}

/** The sizes every part of the module agrees on. */
function plan(p) {
  const w = Math.max(4, p.width), d = Math.max(4, p.depth);
  const coping = Math.max(0.3, p.coping), deck = Math.max(0, p.deck);
  const r = Math.max(0, Math.min(p.corner, w / 2 - 0.5, d / 2 - 0.5));
  return {
    w, d, coping, deck, r,
    inner: roundedRect(w, d, r),
    copingOut: roundedRect(w + 2 * coping, d + 2 * coping, r > 0.02 ? r + coping : 0),
    outer: { width: w + 2 * (coping + deck), depth: d + 2 * (coping + deck) },
    floorY: WATER_Y - Math.max(1.5, p.waterDepth),
  };
}

export default {
  type: 'pool',
  label: 'Swimming pool',
  category: 'ground',
  defaults: { width: 28, depth: 14, waterDepth: 4.5, corner: 1.5, coping: 1, deck: 4, deckMaterial: 'concrete', steps: true },
  fields: [
    { key: 'width', label: 'Length of the water', unit: 'ft', min: 8, max: 60, step: 0.5 },
    { key: 'depth', label: 'Width of the water', unit: 'ft', min: 6, max: 40, step: 0.5 },
    { key: 'waterDepth', label: 'Water depth', unit: 'ft', min: 2, max: 9, step: 0.5 },
    { key: 'corner', label: 'Corner rounding', unit: 'ft', min: 0, max: 10, step: 0.5 },
    { key: 'coping', label: 'Coping (edge stones)', unit: 'ft', min: 0.5, max: 2, step: 0.25 },
    { key: 'deck', label: 'Deck around it', unit: 'ft', min: 0, max: 12, step: 0.5 },
    {
      key: 'deckMaterial', label: 'Deck made of', type: 'select', options: [
        { value: 'concrete', label: 'Concrete' },
        { value: 'flagstone', label: 'Flagstone' },
        { value: 'wood_cedar', label: 'Cedar boards' },
        { value: 'composite_gray', label: 'Grey composite boards' },
      ],
    },
    { key: 'steps', label: 'Entry steps at the left end', type: 'bool' },
  ],
  coversGround: true,
  solid: true,
  footprint(p) { return { kind: 'rect', ...plan(p).outer }; },
  /** Only the water stops you: the deck and the coping are for walking on. */
  colliders(p) { return [{ kind: 'polygon', points: plan(p).inner }]; },
  /** Where the lawn's ground is cut away so the shell can sit below it. */
  groundHole(p) { const { w, d, r } = plan(p); return { kind: 'polygon', points: roundedRect(w + 0.1, d + 0.1, r > 0.02 ? r + 0.05 : 0) }; },

  /** Things placed on the pool (its "parent") stand on the paving round it: the deck, or the coping when there is no deck. */
  surfaceHeight(p) { return p.deck > 0 ? DECK_H : COPING_H; },
  build(p, ctx) {
    const { geo, mat } = ctx;
    const { w, d, deck, inner, copingOut, outer, floorY } = plan(p);
    const group = new THREE.Group();
    const { water, shell } = materials();

    // coping: the ring of edge stones, its inner face dropping to the tile band
    const cope = new QuadBuf();
    cope.flat(copingOut, COPING_H, null, [inner]);
    cope.strip(inner, COPING_H, COPING_H - COPING_T, 'in');
    cope.strip(copingOut, COPING_H, deck > 0 ? DECK_H - 0.01 : -0.05, 'out');
    group.add(geo.mesh(geo.projectUV(cope.geometry()), mat('flagstone', { color: '#c9c7c2' }), { name: 'pool-coping' }));

    // deck: paving from the coping out to the footprint
    if (deck > 0) {
      const hw = outer.width / 2, hd = outer.depth / 2;
      const rect = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
      const dk = new QuadBuf();
      dk.flat(rect, DECK_H, null, [copingOut]);
      dk.strip(rect, DECK_H, -0.05, 'out');
      const boards = p.deckMaterial === 'wood_cedar' || p.deckMaterial === 'composite_gray';
      group.add(geo.mesh(geo.projectUV(dk.geometry(), boards ? { grain: 'x' } : {}), mat(p.deckMaterial || 'concrete'), { name: 'pool-deck' }));
    }

    // shell: tile band, plaster walls, floor and steps (colours are per vertex: one draw call)
    const sh = new QuadBuf();
    const bandY = COPING_H - COPING_T - BAND;
    sh.strip(inner, COPING_H - COPING_T, bandY, 'in', TILE);
    sh.strip(inner, bandY, floorY, 'in', SHALLOW, DEEP);
    sh.flat(inner, floorY, DEEP);
    if (p.steps) {
      const sw = Math.min(6, d - 2), run = 1.1, rise = 0.75;
      for (let i = 0; i < 3; i++) {
        const top = WATER_Y - rise * (i + 1);
        if (top <= floorY + 0.1) break;
        const x0 = -w / 2 + 0.01, x1 = -w / 2 + run * (3 - i), z0 = -sw / 2, z1 = sw / 2;
        // each tread a little bluer than the one above it, like the plaster round it at that depth
        const t = (top - floorY) / (WATER_Y - floorY), tread = DEEP.map((v, k) => v + (SHALLOW[k] - v) * t);
        const side = [tread, tread, DEEP, DEEP];
        sh.quad([x0, top, z0], [x0, top, z1], [x1, top, z1], [x1, top, z0], [0, 1, 0], tread);
        sh.quad([x1, top, z0], [x1, top, z1], [x1, floorY, z1], [x1, floorY, z0], [1, 0, 0], side);
        sh.quad([x0, top, z0], [x1, top, z0], [x1, floorY, z0], [x0, floorY, z0], [0, 0, -1], side);
        sh.quad([x0, top, z1], [x1, top, z1], [x1, floorY, z1], [x0, floorY, z1], [0, 0, 1], side);
      }
    }
    const shellMesh = new THREE.Mesh(sh.geometry(), shell);
    shellMesh.name = 'pool-shell';
    shellMesh.castShadow = false; shellMesh.receiveShadow = true;
    group.add(shellMesh);

    // water
    const wt = new QuadBuf();
    wt.flat(inner, WATER_Y);
    const waterMesh = new THREE.Mesh(geo.projectUV(wt.geometry()), water);
    waterMesh.name = 'pool-water';
    waterMesh.castShadow = false; waterMesh.receiveShadow = true;
    waterMesh.renderOrder = 2;
    waterMesh.onBeforeRender = () => { const t = performance.now() / 1000; water.normalMap.offset.set(t * 0.035, t * 0.022); };
    group.add(waterMesh);
    group.userData.triangles = (cope.pos.length + sh.pos.length + wt.pos.length) / 9;
    return group;
  },
};
