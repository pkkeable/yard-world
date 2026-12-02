// Slab: a rectangular slab or low platform.
//   material "concrete" (or any stone-like name)   -> a poured patio slab: eased edges and tooled control joints
//                                                     that divide it into panels of roughly 8 ft
//   material "composite_gray" / "wood_*"           -> a small deck or step: boards about 5.5 in wide with small gaps,
//                                                     running along the longer side, with a fascia board all round
// One mesh either way. Walkable; no grass grows under it.
import { QuadBuf } from '../../engine/geo.js';

const DECK = new Set(['composite_gray', 'wood_cedar', 'wood_weathered']);

// ---- concrete
const PANEL = 8;        // target panel size, ft
const EASE = 0.025;     // eased / tooled edge
const GROOVE_W = 0.04;  // control joint width (about 1/2 in)
const GROOVE_D = 0.055; // control joint depth

// ---- deck
const BOARD = 0.458;    // 5.5 in
const GAP = 0.02;       // about 1/4 in
const BOARD_T = 0.085;  // 1 in decking
const EDGE = 0.012;     // eased board edge
const FASCIA_T = 0.06;  // 3/4 in fascia
const OVERHANG = 0.045; // decking past the fascia

/** One concrete panel: flat top, eased edge all round, then a wall down to the ground (outer sides) or to the joint floor. */
function panel(x0, x1, z0, z1, h, outer, floorY) {
  // outer = { l, r, f, b }: true where this side is the edge of the whole slab
  const q = new QuadBuf();
  const g = GROOVE_W / 2;
  const ax = x0 + (outer.l ? 0 : g), bx = x1 - (outer.r ? 0 : g);
  const az = z0 + (outer.f ? 0 : g), bz = z1 - (outer.b ? 0 : g);
  const e = Math.min(EASE, h * 0.4, (bx - ax) * 0.2, (bz - az) * 0.2);
  const tx0 = ax + e, tx1 = bx - e, tz0 = az + e, tz1 = bz - e;
  const y1 = h - e;
  q.quad([tx0, h, tz0], [tx0, h, tz1], [tx1, h, tz1], [tx1, h, tz0], [0, 1, 0]);
  // eased edge (mitred corners)
  q.quad([tx0, h, tz0], [tx1, h, tz0], [bx, y1, az], [ax, y1, az], [0, 1, -1]);
  q.quad([tx1, h, tz1], [tx0, h, tz1], [ax, y1, bz], [bx, y1, bz], [0, 1, 1]);
  q.quad([tx0, h, tz1], [tx0, h, tz0], [ax, y1, az], [ax, y1, bz], [-1, 1, 0]);
  q.quad([tx1, h, tz0], [tx1, h, tz1], [bx, y1, bz], [bx, y1, az], [1, 1, 0]);
  // walls
  const low = (isOuter) => (isOuter ? -0.05 : floorY - 0.004);
  q.quad([ax, y1, az], [bx, y1, az], [bx, low(outer.f), az], [ax, low(outer.f), az], [0, 0, -1]);
  q.quad([bx, y1, bz], [ax, y1, bz], [ax, low(outer.b), bz], [bx, low(outer.b), bz], [0, 0, 1]);
  q.quad([ax, y1, bz], [ax, y1, az], [ax, low(outer.l), az], [ax, low(outer.l), bz], [-1, 0, 0]);
  q.quad([bx, y1, az], [bx, y1, bz], [bx, low(outer.r), bz], [bx, low(outer.r), az], [1, 0, 0]);
  return q.geometry();
}

/**
 * The height of the top that is drawn. A slab is never thinner than 0.04 ft, a deck never thinner than
 * its boards, whatever the layout says: what stands on it (surfaceHeight) uses the same number.
 */
const topOf = (p) => Math.max(DECK.has(p.material) ? BOARD_T + 0.02 : 0.04, p.height);

function concreteSlab(p, ctx) {
  const { geo, mat } = ctx;
  const w = p.width, d = p.depth, h = topOf(p);
  const nx = Math.max(1, Math.round(w / PANEL)), nz = Math.max(1, Math.round(d / PANEL));
  const grooveD = Math.min(GROOVE_D, h * 0.45);
  const floorY = h - grooveD;
  const parts = [];
  const r = ctx.rng(w * 13.7 + d * 3.1 + 1);
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      const g = panel(-w / 2 + (w * i) / nx, -w / 2 + (w * (i + 1)) / nx, -d / 2 + (d * k) / nz, -d / 2 + (d * (k + 1)) / nz, h,
        { l: i === 0, r: i === nx - 1, f: k === 0, b: k === nz - 1 }, floorY);
      // every panel takes its own patch of the texture: panels are finished one at a time and never match exactly
      parts.push(geo.projectUV(g, { offset: nx * nz > 1 ? [Math.floor(r() * 5) * 1.3, r() * 6.5] : [0, 0] }));
    }
  }
  if (nx * nz > 1) {
    // the bottom of the joints: one sheet just under the panel tops
    const q = new QuadBuf();
    const a = w / 2 - 0.01, b = d / 2 - 0.01;
    q.quad([-a, floorY, -b], [-a, floorY, b], [a, floorY, b], [a, floorY, -b], [0, 1, 0]);
    parts.push(geo.projectUV(q.geometry()));
  }
  return geo.mesh(parts, mat(p.material || 'concrete'), { name: 'slab' });
}

/** A deck board lying along x (centre at the origin of its length), top at y = top, with eased long edges. */
function deckBoard(len, bw, top, zc) {
  const q = new QuadBuf();
  const x0 = -len / 2, x1 = len / 2, z0 = zc - bw / 2, z1 = zc + bw / 2, yb = top - BOARD_T, e = EDGE;
  q.quad([x0, top, z0 + e], [x0, top, z1 - e], [x1, top, z1 - e], [x1, top, z0 + e], [0, 1, 0]);
  q.quad([x0, top, z0 + e], [x1, top, z0 + e], [x1, top - e, z0], [x0, top - e, z0], [0, 1, -1]);
  q.quad([x1, top, z1 - e], [x0, top, z1 - e], [x0, top - e, z1], [x1, top - e, z1], [0, 1, 1]);
  q.quad([x0, top - e, z0], [x1, top - e, z0], [x1, yb, z0], [x0, yb, z0], [0, 0, -1]);
  q.quad([x1, top - e, z1], [x0, top - e, z1], [x0, yb, z1], [x1, yb, z1], [0, 0, 1]);
  for (const [x, s] of [[x0, -1], [x1, 1]]) {
    q.quad([x, top - e, z0], [x, top - e, z1], [x, yb, z1], [x, yb, z0], [s, 0, 0]);
    q.quad([x, top, z0 + e], [x, top, z1 - e], [x, top - e, z1], [x, top - e, z0], [s, 0, 0]);
  }
  q.quad([x0, yb, z0], [x1, yb, z0], [x1, yb, z1], [x0, yb, z1], [0, -1, 0]);
  return q.geometry();
}

function deck(p, ctx) {
  const { geo, mat } = ctx;
  const h = topOf(p);
  const alongX = p.width >= p.depth;
  const len = alongX ? p.width : p.depth, across = alongX ? p.depth : p.width;
  const n = Math.max(1, Math.round((across + GAP) / (BOARD + GAP)));
  const bw = (across - (n - 1) * GAP) / n;
  const r = ctx.rng(p.width * 7.7 + p.depth * 1.9 + 2);
  const parts = [];
  // decking (built along x, turned afterwards when the long side is z)
  for (let i = 0; i < n; i++) {
    const zc = -across / 2 + bw / 2 + i * (bw + GAP);
    // boards longer than 16 ft are two pieces with a staggered butt joint
    const cuts = len > 16.5 ? [-len / 2, (i % 2 ? 0.18 : -0.18) * len, len / 2] : [-len / 2, len / 2];
    for (let c = 0; c < cuts.length - 1; c++) {
      const a = cuts[c] + (c > 0 ? 0.006 : 0), b = cuts[c + 1] - (c < cuts.length - 2 ? 0.006 : 0);
      const g = deckBoard(b - a, bw, h, zc);
      g.translate((a + b) / 2, 0, 0);
      parts.push(geo.projectUV(g, { grain: 'x', offset: [r() * 9, r() * 5] }));
    }
  }
  // fascia boards under the decking, and a sheet just below the boards so the gaps read dark
  const fl = len - 2 * OVERHANG, fa = across - 2 * OVERHANG, fh = h - BOARD_T, fy = (fh - 0.03) / 2;
  if (fh > 0.06) {
    const B = (lx, lz, x, z, axis, seed) => geo.board(axis === 'x' ? lx : lz, axis === 'x' ? fh + 0.03 : FASCIA_T, axis === 'x' ? FASCIA_T : fh + 0.03, { axis, at: [x, fy, z], seed });
    parts.push(B(fl, 0, 0, -fa / 2 + FASCIA_T / 2, 'x', 3), B(fl, 0, 0, fa / 2 - FASCIA_T / 2, 'x', 5));
    parts.push(B(0, fa - 2 * FASCIA_T, -fl / 2 + FASCIA_T / 2, 0, 'z', 7), B(0, fa - 2 * FASCIA_T, fl / 2 - FASCIA_T / 2, 0, 'z', 9));
  }
  const q = new QuadBuf();
  const sx = fl / 2 - 0.01, sz = fa / 2 - 0.01, sy = h - BOARD_T - 0.006;
  q.quad([-sx, sy, -sz], [-sx, sy, sz], [sx, sy, sz], [sx, sy, -sz], [0, 1, 0]);
  parts.push(geo.projectUV(q.geometry(), { grain: 'z' }));
  const merged = geo.merge(parts);
  if (!alongX) {
    // turn the whole thing so the boards run along z; UVs (grain) turn with it
    merged.rotateY(Math.PI / 2);
  }
  return geo.mesh(merged, mat(p.material), { name: 'deck' });
}

export default {
  type: 'slab',
  label: 'Slab / low platform',
  category: 'ground',
  defaults: { width: 10, depth: 10, height: 0.17, material: 'concrete' },
  fields: [
    { key: 'width', label: 'Width (left to right)', unit: 'ft', min: 1, max: 60, step: 0.5 },
    { key: 'depth', label: 'Depth (front to back)', unit: 'ft', min: 1, max: 60, step: 0.5 },
    { key: 'height', label: 'Height above the lawn', unit: 'ft', min: 0.05, max: 3, step: 0.01 },
    {
      key: 'material', label: 'Made of', type: 'select', options: [
        { value: 'concrete', label: 'Concrete (poured slab)' },
        { value: 'flagstone', label: 'Flagstone' },
        { value: 'composite_gray', label: 'Grey composite decking' },
        { value: 'wood_cedar', label: 'Cedar decking' },
        { value: 'wood_weathered', label: 'Weathered wood decking' },
      ],
    },
  ],
  coversGround: true,
  solid: false,
  /** Height you stand on (things placed on the slab can be lifted by this). */
  surfaceHeight(p) { return topOf(p); },
  footprint(p) { return { kind: 'rect', width: p.width, depth: p.depth }; },
  build(p, ctx) {
    return DECK.has(p.material) ? deck(p, ctx) : concreteSlab(p, ctx);
  },
};
