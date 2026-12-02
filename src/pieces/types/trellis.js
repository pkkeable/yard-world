// Wooden lattice trellis for climbers: two posts, a frame, and diagonal diamond lattice.
// One mesh. It stands along local x with its face toward +z; the origin is the middle of its base.

const POST = 0.29;         // 4x4 posts
const RAIL_H = 0.29, RAIL_T = 0.125;
const SLAT_W = 0.125, SLAT_T = 0.03;
const GAP = 0.42;          // spacing between slat centres (about 5 in openings)

export default {
  type: 'trellis',
  label: 'Trellis',
  category: 'garden',
  defaults: { width: 6, height: 6.5 },
  fields: [
    { key: 'width', label: 'Width', unit: 'ft', min: 2, max: 12, step: 0.5 },
    { key: 'height', label: 'Height', unit: 'ft', min: 3, max: 9, step: 0.5 },
  ],
  coversGround: false,
  // no surfaceHeight: a climber with this trellis as its "parent" is rooted in the ground at its foot
  footprint(p) { return { kind: 'rect', width: p.width, depth: 0.5 }; },
  colliders(p) { return [{ kind: 'rect', x: 0, z: 0, width: p.width, depth: 0.3 }]; },
  build(p, ctx) {
    const { geo, mat } = ctx;
    const w = p.width, h = p.height, hw = w / 2;
    const parts = [];
    let seed = 3;
    // posts with small pyramid-ish caps
    for (const x of [-hw + POST / 2, hw - POST / 2]) {
      parts.push(geo.board(h, POST, POST, { axis: 'y', at: [x, h / 2, 0], seed: ++seed }));
      parts.push(geo.box(POST + 0.08, 0.05, POST + 0.08, { at: [x, h + 0.025, 0] }));
    }
    // frame rails
    const x0 = -hw + POST, x1 = hw - POST, y0 = 0.55, y1 = h - 0.12;
    parts.push(geo.board(x1 - x0, RAIL_H, RAIL_T, { axis: 'x', at: [0, y1 - RAIL_H / 2, 0], seed: ++seed }));
    parts.push(geo.board(x1 - x0, RAIL_H, RAIL_T, { axis: 'x', at: [0, y0 + RAIL_H / 2, 0], seed: ++seed }));
    // diagonal lattice: two layers, one leaning each way, clipped to the frame opening
    const ly0 = y0 + RAIL_H * 0.5, ly1 = y1 - RAIL_H * 0.5;
    const step = GAP * Math.SQRT2;
    for (const dir of [1, -1]) {
      const z = dir * SLAT_T / 2;
      // lines y = dir * x + c
      const cMin = ly0 - (dir > 0 ? x1 : -x0), cMax = ly1 - (dir > 0 ? x0 : -x1);
      for (let c = cMin + step / 2; c < cMax; c += step) {
        // clip to the rectangle [x0, x1] x [ly0, ly1]
        let xa = dir > 0 ? Math.max(x0, ly0 - c) : Math.max(x0, c - ly1);
        let xb = dir > 0 ? Math.min(x1, ly1 - c) : Math.min(x1, c - ly0);
        if (xb - xa < 0.15) continue;
        const ya = dir * xa + c, yb = dir * xb + c;
        const len = Math.hypot(xb - xa, yb - ya);
        const g = geo.board(len, SLAT_W, SLAT_T, { axis: 'x', seed: ++seed });
        g.rotateZ(Math.atan2(yb - ya, xb - xa));
        g.translate((xa + xb) / 2, (ya + yb) / 2, z);
        parts.push(g);
      }
    }
    return geo.mesh(parts, mat('wood_cedar'), { name: 'trellis' });
  },
};
