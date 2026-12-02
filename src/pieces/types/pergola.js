// Pergola: square posts, doubled beams along the two long sides, rafters across them with shaped
// tails, and a layer of thin shade slats on top. Open to the sky: the sun draws stripes underneath.
// One mesh. `width` x `depth` is the post rectangle; `height` is the headroom under the beams.

const POST = 0.46;        // 6x6 post
const BEAM_H = 0.6;       // 2x8 beam plies
const PLY = 0.13;
const RAF_H = 0.46;       // 2x6 rafters
const RAF_T = 0.13;
const SLAT = 0.13;        // 2x2 shade slats

export default {
  type: 'pergola',
  label: 'Pergola',
  category: 'structure',
  defaults: { width: 14, depth: 10, height: 8, overhang: 1.25 },
  fields: [
    { key: 'width', label: 'Width (post to post)', unit: 'ft', min: 6, max: 30, step: 0.5 },
    { key: 'depth', label: 'Depth (post to post)', unit: 'ft', min: 6, max: 20, step: 0.5 },
    { key: 'height', label: 'Headroom under the beams', unit: 'ft', min: 6.5, max: 12, step: 0.25 },
    { key: 'overhang', label: 'Rafter overhang past the posts', unit: 'ft', min: 0, max: 3, step: 0.25 },
    { key: 'color', label: 'Paint or stain (leave grey for bare cedar)', type: 'color' },
  ],
  coversGround: false,
  solid: false,
  footprint(p) { return { kind: 'rect', width: p.width, depth: p.depth }; },
  // only the posts block walking
  colliders(p) { return posts(p).map(([x, z]) => ({ kind: 'circle', x, z, radius: 0.36 })); },

  build(p, ctx) {
    const { geo, mat } = ctx;
    const W = Math.max(4, p.width), D = Math.max(4, p.depth), H = Math.max(5, p.height), oh = Math.max(0, p.overhang);
    const parts = [];
    let seed = 1;
    for (const [x, z] of posts(p)) {
      parts.push(geo.board(H + BEAM_H, POST, POST, { axis: 'y', at: [x, (H + BEAM_H) / 2, z], seed: seed++ }));
      parts.push(geo.board(0.5, POST + 0.14, POST + 0.14, { axis: 'y', at: [x, 0.25, z], seed: seed++ }));
    }
    // doubled beams along x, clasping the posts
    const pz = D / 2 - POST / 2;
    for (const sz of [-1, 1]) for (const side of [-1, 1]) {
      parts.push(geo.board(W + 2 * oh, BEAM_H, PLY, { axis: 'x', at: [0, H + BEAM_H / 2, sz * pz + side * (POST / 2 + PLY / 2)], seed: seed++ }));
    }
    // rafters across the beams, notched down a little, every 16 to 20 in
    const span = W + 2 * oh - 0.5;
    const n = Math.max(2, Math.round(span / 1.5));
    const yRaf = H + BEAM_H - 0.12 + RAF_H / 2;
    for (let i = 0; i <= n; i++) {
      const x = -span / 2 + (span * i) / n;
      parts.push(geo.board(D + 2 * oh, RAF_T, RAF_H, { axis: 'z', at: [x, yRaf, 0], seed: seed++ }));
    }
    // shade slats on top, along x
    const run = D + 2 * oh - 0.6;
    const m = Math.max(2, Math.round(run / 0.75));
    for (let j = 0; j <= m; j++) {
      const z = -run / 2 + (run * j) / m;
      parts.push(geo.board(W + 2 * oh, SLAT, SLAT, { axis: 'x', at: [0, yRaf + RAF_H / 2 + SLAT / 2, z], seed: seed++ }));
    }
    return geo.mesh(parts, p.color ? mat('siding', { color: p.color }) : mat('wood_cedar'), { name: 'pergola' });
  },
};

/** Post centres: the four corners, plus one in the middle of each long side when it is wide. */
function posts(p) {
  const px = Math.max(4, p.width) / 2 - POST / 2, pz = Math.max(4, p.depth) / 2 - POST / 2;
  const xs = p.width > 17 ? [-px, 0, px] : [-px, px];
  return xs.flatMap((x) => [[x, -pz], [x, pz]]);
}
