// Classic slatted wooden garden bench: four legs, a gently dished slatted seat, a leaning back of
// vertical slats under an arched top rail, and flat arms. Faces +z. One mesh.
// The origin is the middle of the bench's footprint on the ground.

import { soup, easedBoard } from '../../engine/geo.js';

const LEG = 0.2;          // 2.5 in square legs
const DEPTH = 2.08;       // overall front to back
const SEAT_Y = 1.45;      // top of the seat at its front edge
const TOP_Y = 2.9;        // top of the back
const KNEE_Y = 1.3;       // where the back legs start to lean
const LEAN = 0.18;        // radians the back leans (about 10 degrees)

/** Prism from a convex flat outline [[u, v], ...], w0..w1 along the third axis; map(u, v, w) -> [x, y, z] (an axis swap). */
function prism(ctx, outline, w0, w1, map, { grain = 'x', seed = 0 } = {}) {
  const s = soup();
  let cu = 0, cv = 0;
  for (const [u, v] of outline) { cu += u / outline.length; cv += v / outline.length; }
  const inside = map(cu, cv, (w0 + w1) / 2);
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    s.face([map(a[0], a[1], w0), map(b[0], b[1], w0), map(b[0], b[1], w1), map(a[0], a[1], w1)], inside);
  }
  s.face(outline.map(([u, v]) => map(u, v, w0)), inside);
  s.face(outline.map(([u, v]) => map(u, v, w1)), inside);
  return ctx.geo.projectUV(s.geometry(), { grain, offset: seed ? [(seed * 7.31) % 9, (seed * 3.17) % 5] : [0, 0] });
}

export default {
  type: 'bench',
  label: 'Garden bench',
  category: 'furniture',
  defaults: { width: 5 },
  fields: [
    { key: 'width', label: 'Length', unit: 'ft', min: 3, max: 8, step: 0.25 },
  ],
  coversGround: false,
  solid: true,
  footprint(p) { return { kind: 'rect', width: p.width, depth: DEPTH }; },

  build(p, ctx) {
    const { geo, mat } = ctx;
    const w = Math.max(2.5, p.width);
    const parts = [];
    let seed = 11;
    const legX = w / 2 - 0.16;
    const zf = 0.76, zb = -0.7;             // front and back leg lines
    const armTop = 2.1, armT = 0.085;

    // ---- legs
    for (const sx of [-1, 1]) {
      parts.push(easedBoard(armTop - armT, LEG, LEG, { axis: 'y', at: [sx * legX, (armTop - armT) / 2, zf], seed: seed++, c: 0.02 }));
      parts.push(easedBoard(KNEE_Y + 0.012, LEG, LEG, { axis: 'y', at: [sx * legX, (KNEE_Y + 0.012) / 2, zb], seed: seed++, c: 0.02 }));
    }

    // ---- seat frame
    const railH = 0.24, railT = 0.09, railY = SEAT_Y - 0.11 - railH / 2;
    const inner = 2 * legX - LEG;           // clear distance between the legs
    parts.push(easedBoard(inner + 0.02, railH, railT, { axis: 'x', at: [0, railY, zf - 0.02], seed: seed++ }));
    parts.push(easedBoard(inner + 0.02, railH, railT, { axis: 'x', at: [0, railY, zb], seed: seed++ }));
    for (const sx of [-1, 0, 1]) {
      parts.push(geo.board(zf - zb - (sx ? LEG : railT) + 0.02, railT, railH - (sx ? 0 : 0.06), { axis: 'z', at: [sx * legX, railY + (sx ? 0 : 0.03), (zf + zb) / 2 - (sx ? 0 : 0.01)], seed: seed++ }));
    }
    // low stretchers tie the end frames together
    for (const sx of [-1, 1]) parts.push(geo.board(zf - zb - LEG + 0.02, 0.07, 0.14, { axis: 'z', at: [sx * legX, 0.45, (zf + zb) / 2], seed: seed++ }));

    // ---- seat slats, on a shallow dish that drops toward the back
    const s0 = zb + LEG / 2 + 0.03, s1 = zf + LEG / 2 + 0.03;
    const nSlat = 6, gap = 0.035, slatW = (s1 - s0 - gap * (nSlat - 1)) / nSlat, slatT = 0.075;
    const dish = (t) => SEAT_Y - 0.05 * (1 - t) - 0.035 * Math.sin(Math.PI * t); // t: 0 back .. 1 front
    for (let i = 0; i < nSlat; i++) {
      const z = s0 + slatW / 2 + i * (slatW + gap);
      const t = (z - s0) / (s1 - s0), dt = 0.02;
      const tilt = Math.atan2(dish(t + dt) - dish(t - dt), 2 * dt * (s1 - s0));
      const g = easedBoard(inner - 0.02, slatT, slatW, { axis: 'x', seed: seed++, c: 0.018 });
      geo.place(g, { rx: tilt, y: dish(t) - slatT / 2, z });
      parts.push(g);
    }

    // ---- the leaning back, built upright with the knee at its origin, then leaned as one
    const back = [];
    const backLen = (TOP_Y - KNEE_Y) / Math.cos(LEAN);        // along the lean, knee to the very top
    const crestH = 0.3, crestArch = 0.1, crestT = 0.11;
    const crestBot = backLen - crestH - crestArch;
    for (const sx of [-1, 1]) back.push(easedBoard(crestBot, LEG, LEG, { axis: 'y', at: [sx * legX, crestBot / 2, 0], seed: seed++, c: 0.02 }));
    // arched top rail across the full width
    const cl = w / 2 - 0.035, crest = [[-cl, crestBot], [cl, crestBot]];
    for (let i = 0; i <= 12; i++) {
      const x = cl - (2 * cl * i) / 12, f = x / cl;
      crest.push([x, crestBot + crestH * 0.72 + (crestH * 0.28 + crestArch) * Math.cos((f * Math.PI) / 2)]);
    }
    back.push(prism(ctx, crest, -crestT / 2, crestT / 2, (u, v, q) => [u, v, q], { grain: 'x', seed: seed++ }));
    // lower back rail and the slats between it and the top rail
    const lowY = (SEAT_Y + 0.2 - KNEE_Y) / Math.cos(LEAN), lowH = 0.18;
    back.push(easedBoard(inner + 0.02, lowH, 0.09, { axis: 'x', at: [0, lowY + lowH / 2, 0], seed: seed++ }));
    const nBack = Math.max(3, Math.round(inner / 0.31));
    const pitch = inner / nBack, bw = Math.min(0.19, pitch * 0.62);
    const y0 = lowY + lowH - 0.02, y1 = crestBot + 0.03;
    for (let i = 0; i < nBack; i++) {
      const x = -inner / 2 + pitch * (i + 0.5);
      back.push(geo.board(y1 - y0, bw, 0.055, { axis: 'y', at: [x, (y0 + y1) / 2, 0], seed: seed++ }));
    }
    for (const g of back) { geo.place(g, { rx: -LEAN, y: KNEE_Y, z: zb }); parts.push(g); }

    // ---- arms: flat boards with clipped front corners, from the back legs out over the front legs
    const backFaceAtArm = zb - Math.tan(LEAN) * (armTop - KNEE_Y) + LEG / 2 / Math.cos(LEAN);
    const a0 = backFaceAtArm - 0.03, a1 = zf + LEG / 2 + 0.13, aw = 0.31, ch = 0.07;
    for (const sx of [-1, 1]) {
      const cx = sx * (legX - 0.015);
      const outline = [[cx - aw / 2, a0], [cx + aw / 2, a0], [cx + aw / 2, a1 - ch], [cx + aw / 2 - ch, a1], [cx - aw / 2 + ch, a1], [cx - aw / 2, a1 - ch]];
      parts.push(prism(ctx, outline, armTop - armT, armTop, (u, v, q) => [u, q, v], { grain: 'z', seed: seed++ }));
    }

    // centre the footprint on the origin
    const zMin = zb - Math.tan(LEAN) * (TOP_Y - KNEE_Y) - LEG / 2, zMax = a1;
    const shift = -(zMin + zMax) / 2;
    const mesh = geo.mesh(parts, mat('wood_cedar'), { name: 'bench' });
    mesh.geometry.translate(0, 0, shift);
    return mesh;
  },
};
