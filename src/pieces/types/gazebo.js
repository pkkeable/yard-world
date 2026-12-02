// Gazebo: four 6x6 cedar posts, doubled perimeter beams, arched knee braces, exposed rafters under a
// board ceiling, and a dark bronze standing-seam metal hip roof (a pyramid when square, a short ridge
// when not). Three meshes: wood, roof metal, bolt heads.
//
// `width` x `depth` is the post rectangle (outer faces of the posts). `postHeight` is the clear height
// under the beams. `roofOverhang` is how far the roof reaches past the posts, `roofRise` eave to peak.

import { soup, easedBoard } from '../../engine/geo.js';

const POST = 0.46;        // 6x6 post, 5.5 in actual
const BEAM_H = 0.77;      // 2x10 beam plies, 9.25 in
const PLY = 0.15;         // thickness of one beam ply
const RAF_D = 0.33;       // rafter depth
const RAF_W = 0.125;      // rafter width
const HIP_D = 0.46;       // hip rafter depth
const HIP_W = 0.19;       // hip rafter width
const DECK = 0.12;        // roof boards + metal, measured vertically
const BRACE_D = 0.42;     // knee brace, depth in its own plane
const BRACE_T = 0.29;     // knee brace thickness
const SEAM_PITCH = 16 / 12;
const ROOF_TINT = '#b3a79b'; // over the dark metal texture this lands near bronze #4b4742 in daylight

// ---- small local helpers ------------------------------------------------------------------------

/**
 * Arched knee brace in its own frame: x = distance from the post face, y = height, thickness along z.
 * It springs from the post `reach` below the beam and lands on the beam `reach` out from the post.
 * Returns { wood, bolts } geometries.
 */
function archBrace(ctx, reach, H, seed) {
  const { THREE, geo } = ctx;
  const k = 0.35 * reach, cx = reach + k, cy = H - reach - k;
  const rIn = Math.hypot(cx, k), rOut = rIn + BRACE_D;
  const bury = 0.015; // the cut ends sit a hair inside the post and the beam
  const aPost = (r) => Math.acos(Math.max(-1, -(cx + bury) / r));
  const aBeam = (r) => Math.PI - Math.asin(Math.min(1, (H + bury - cy) / r));
  const N = 10, hz = BRACE_T / 2;
  const pos = [], nor = [], uv = [];
  const off = [(seed * 5.3) % 7, (seed * 2.9) % 3];
  const pt = (r, t) => { const a = aPost(r) + (aBeam(r) - aPost(r)) * t; return [cx + r * Math.cos(a), cy + r * Math.sin(a), a]; };
  const put = (p, z, n, u, v) => { pos.push(p[0], p[1], z); nor.push(n[0], n[1], n[2]); uv.push(u + off[0], v + off[1]); };
  const S = Math.SQRT1_2;
  for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N;
    const i0 = pt(rIn, t0), i1 = pt(rIn, t1), o0 = pt(rOut, t0), o1 = pt(rOut, t1);
    // the two flat faces: grain runs straight along the chord, as on a brace sawn from one plank
    for (const sz of [1, -1]) {
      const quad = sz > 0 ? [i0, o0, o1, i0, o1, i1] : [i0, o1, o0, i0, i1, o1];
      for (const p of quad) put(p, sz * hz, [0, 0, sz], (p[0] + p[1]) * S, (p[1] - p[0]) * S + sz);
    }
    // underside (inner curve) and back (outer curve), smooth across the arc
    const rad = (p, sgn) => [sgn * Math.cos(p[2]), sgn * Math.sin(p[2]), 0];
    const band = (a, b, r, sgn) => {
      const order = sgn < 0 ? [[a, hz], [b, hz], [b, -hz], [a, hz], [b, -hz], [a, -hz]] : [[a, hz], [b, -hz], [b, hz], [a, hz], [a, -hz], [b, -hz]];
      for (const [p, z] of order) put(p, z, rad(p, sgn), r * p[2], z + 0.4);
    };
    band(i0, i1, rIn, -1);
    band(o0, o1, rOut, 1);
  }
  const wood = new THREE.BufferGeometry();
  wood.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wood.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  wood.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));

  // carriage-bolt heads through both ends, on both faces
  const bolts = [];
  const rMid = rIn + BRACE_D * 0.5;
  for (const t of [0.07, 0.17, 0.9]) {
    const p = pt(rMid, t);
    for (const sz of [1, -1]) {
      const head = geo.cylinder(0.042, 0.048, 0.03, { segments: 6 });
      head.rotateX(sz * Math.PI / 2);
      head.translate(p[0], p[1], sz * hz);
      bolts.push(head);
    }
  }
  return { wood, bolts: geo.merge(bolts) };
}

export default {
  type: 'gazebo',
  label: 'Gazebo',
  category: 'structure',
  defaults: { width: 12, depth: 12, roofOverhang: 1, postHeight: 7.5, roofRise: 3 },
  fields: [
    { key: 'width', label: 'Width (post to post)', unit: 'ft', min: 6, max: 24, step: 0.5 },
    { key: 'depth', label: 'Depth (post to post)', unit: 'ft', min: 6, max: 24, step: 0.5 },
    { key: 'postHeight', label: 'Headroom under the beams', unit: 'ft', min: 6, max: 12, step: 0.25 },
    { key: 'roofOverhang', label: 'Roof overhang past the posts', unit: 'ft', min: 0, max: 3, step: 0.25 },
    { key: 'roofRise', label: 'Roof height, eave to peak', unit: 'ft', min: 1, max: 8, step: 0.25 },
  ],
  coversGround: false,
  solid: false,
  footprint(p) { return { kind: 'rect', width: p.width, depth: p.depth }; },
  // only the posts block walking
  colliders(p) {
    const px = p.width / 2 - POST / 2, pz = p.depth / 2 - POST / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => ({ kind: 'circle', x: sx * px, z: sz * pz, radius: 0.36 }));
  },

  build(p, ctx) {
    const { geo, mat, THREE } = ctx;
    const W = Math.max(4, p.width), D = Math.max(4, p.depth), H = Math.max(4, p.postHeight);
    const oh = Math.max(0, p.roofOverhang), rise = Math.max(0.5, p.roofRise);
    const wood = [], metal = [], steel = [];
    const px = W / 2 - POST / 2, pz = D / 2 - POST / 2;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    let seed = 1;

    // ---- posts with a base trim
    for (const [sx, sz] of corners) {
      const x = sx * px, z = sz * pz;
      wood.push(easedBoard(H, POST, POST, { axis: 'y', at: [x, H / 2, z], seed: seed++, c: 0.03 }));
      wood.push(easedBoard(0.52, POST + 0.16, POST + 0.16, { axis: 'y', at: [x, 0.26, z], seed: seed++, c: 0.02 }));
      wood.push(geo.box(POST + 0.25, 0.055, POST + 0.25, { at: [x, 0.5475, z], grain: 'x', offset: [seed++, 0.3] }));
      wood.push(geo.box(POST + 0.12, 0.045, POST + 0.12, { at: [x, 0.5975, z], grain: 'x', offset: [seed++, 1.1] }));
      // the post carries on between the two beam plies
      wood.push(geo.box(POST - 0.05, BEAM_H - 0.05, POST - 0.05, { at: [x, H + (BEAM_H - 0.05) / 2, z], grain: 'y', offset: [seed++, 0] }));
    }

    // ---- doubled perimeter beams, lapped at the corners with short tails
    const beamTop = H + BEAM_H;
    const tail = Math.max(0, Math.min(0.5, oh - 0.4));
    const plyOff = POST / 2 + 0.015 - PLY / 2; // plies stand a hair proud of the post faces
    for (const sz of [-1, 1]) for (const side of [-1, 1]) {
      wood.push(easedBoard(W + 2 * tail, BEAM_H, PLY, { axis: 'x', at: [0, H + BEAM_H / 2, sz * pz + side * plyOff], seed: seed++, c: 0.018 }));
    }
    for (const sx of [-1, 1]) for (const side of [-1, 1]) {
      // a hair shorter top and bottom so the lapped corners never share a face with the other pair
      wood.push(easedBoard(D + 2 * tail, PLY, BEAM_H - 0.014, { axis: 'z', at: [sx * px + side * plyOff, H + BEAM_H / 2 - 0.001, 0], seed: seed++, c: 0.018 }));
    }

    // ---- arched knee braces, two per post
    const clear = Math.min(W, D) - 2 * POST;
    const reach = Math.max(0.8, Math.min(2.4, clear / 2 - 0.4, H - 3.6));
    for (const [sx, sz] of corners) {
      // along the x beam (toward the middle of the front / back side)
      const a = archBrace(ctx, reach, H, seed++);
      const ryA = sx > 0 ? Math.PI : 0;
      for (const g of [a.wood, a.bolts]) { g.rotateY(ryA); g.translate(sx * (W / 2 - POST), 0, sz * pz); }
      wood.push(a.wood); steel.push(a.bolts);
      // along the z beam
      const b = archBrace(ctx, reach, H, seed++);
      const ryB = sz > 0 ? Math.PI / 2 : -Math.PI / 2;
      for (const g of [b.wood, b.bolts]) { g.rotateY(ryB); g.translate(sx * px, 0, sz * (D / 2 - POST)); }
      wood.push(b.wood); steel.push(b.bolts);
    }

    // ---- roof geometry: equal pitch on all four sides
    const ex = W / 2 + oh, ez = D / 2 + oh;      // eave lines
    const m = Math.min(ex, ez);                  // run from eave to peak
    const s = rise / m, th = Math.atan(s), cos = Math.cos(th), sin = Math.sin(th);
    const rafV = RAF_D / cos;                    // rafter depth measured vertically
    // heights at `d` feet in from the eave line: underside of the rafters, underside of the roof boards, metal surface
    const dBear = oh + POST / 2;                 // rafters bear on the middle of the beam
    const yRaf = (d) => beamTop + s * (d - dBear);
    const yDeck = (d) => yRaf(d) + rafV;
    const yTop = (d) => yDeck(d) + DECK;
    const lip = 0.03;                            // metal reaches this far past the eave line
    // plane k: 0 faces +z, 1 faces +x, 2 faces -z, 3 faces -x. Template coordinates: eave along x at z = eR.
    const turn = (k, [x, y, z]) => (k === 0 ? [x, y, z] : k === 1 ? [z, y, -x] : k === 2 ? [-x, y, -z] : [-z, y, x]);
    const isPyramid = Math.abs(ex - ez) < 0.02;

    const deck = soup();
    const roofSkin = soup();
    const nStrips = Math.max(2, Math.round((m / cos) / 0.46));
    for (let k = 0; k < 4; k++) {
      const eA = k % 2 === 0 ? ex : ez, eR = k % 2 === 0 ? ez : ex;
      const ry = k * Math.PI / 2;

      // rafters: commons and jacks every ~2 ft, running up the slope
      const nBays = Math.max(1, Math.round((2 * eA) / 2));
      const sp = (2 * eA) / nBays;
      for (let i = 0; i <= nBays; i++) {
        const x = -eA + i * sp;
        const toHip = eA - Math.abs(x);
        let dEnd;
        if (toHip >= m - 0.01) dEnd = m - (isPyramid ? 0.2 : HIP_W / 2); // reaches the peak block or the ridge board
        else dEnd = toHip - 0.12;                                        // jack: stops on the hip rafter
        const d0 = 0.09;
        if (dEnd - d0 < 0.9) continue;
        const dMid = (d0 + dEnd) / 2;
        const g = geo.board((dEnd - d0) / cos, RAF_W, RAF_D, { axis: 'z', seed: seed++ });
        geo.place(g, { rx: th, x, y: yRaf(dMid) + rafV / 2, z: eR - dMid });
        g.rotateY(ry);
        wood.push(g);
      }

      // roof boards seen from below: strips parallel to the eave (their grain is set after the loop)
      for (let j = 0; j < nStrips; j++) {
        const d0 = (m * j) / nStrips, d1 = (m * (j + 1)) / nStrips;
        const a0 = eA - d0, a1 = Math.max(0, eA - d1);
        const quad = [[-a0, yDeck(d0), eR - d0], [a0, yDeck(d0), eR - d0], [a1, yDeck(d1), eR - d1], [-a1, yDeck(d1), eR - d1]];
        deck.face((a1 < 1e-4 ? quad.slice(0, 3) : quad).map((q) => turn(k, q)), [0, -1, 0], true);
      }

      // metal skin
      const e0 = [[-(eA + lip), yTop(-lip), eR + lip], [eA + lip, yTop(-lip), eR + lip]];
      const top = eA - m > 0.01 ? [[eA - m, yTop(m), eR - m], [-(eA - m), yTop(m), eR - m]] : [[0, yTop(m), eR - m]];
      roofSkin.face([...e0, ...top].map((q) => turn(k, q)), [0, 1, 0], true);

      // standing seams every 16 in, running down the slope
      const nSeam = Math.floor((eA - 0.3) / SEAM_PITCH);
      for (let i = -nSeam; i <= nSeam; i++) {
        const x = i * SEAM_PITCH;
        const dEnd = Math.min(eA - Math.abs(x), m) - 0.14;
        const d0 = -lip;
        if (dEnd - d0 < 0.5) continue;
        const dMid = (d0 + dEnd) / 2, hSeam = 0.085;
        const g = geo.box(0.05, hSeam, (dEnd - d0) / cos, { offset: [i * 0.37, k * 1.3] });
        geo.place(g, { rx: th, x, y: yTop(dMid) + (hSeam / cos) / 2 - 0.004, z: eR - dMid });
        g.rotateY(ry);
        metal.push(g);
      }
    }
    // roof-board grain: along the eave, and every strip gets its own patch of the texture so it reads as boards
    {
      const g = deck.geometry();
      const pos = g.attributes.position, nrm = g.attributes.normal, uv = new Float32Array(pos.count * 2);
      for (let t = 0; t < pos.count; t += 3) {
        const alongX = Math.abs(nrm.getZ(t)) > Math.abs(nrm.getX(t)); // planes facing +-z have their eave along x
        const eR = alongX ? ez : ex;
        const dOf = (i) => eR - Math.abs(alongX ? pos.getZ(i) : pos.getX(i));
        const dc = (dOf(t) + dOf(t + 1) + dOf(t + 2)) / 3;
        const side = alongX ? (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2) > 0 ? 0 : 2) : (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2) > 0 ? 1 : 3);
        const h = ctx.hash(`deck-${side}-${Math.floor(dc / (m / nStrips))}`);
        const u0 = (h % 900) / 100, v0 = ((h >>> 10) % 500) / 100;
        for (let i = t; i < t + 3; i++) {
          uv[i * 2] = (alongX ? pos.getX(i) : pos.getZ(i)) + u0;
          uv[i * 2 + 1] = dOf(i) / cos + v0;
        }
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      wood.push(g);
    }
    metal.push(geo.projectUV(roofSkin.geometry()));

    // ---- hip rafters, peak block or ridge board
    const thHip = Math.atan(s / Math.SQRT2), hipV = HIP_D / Math.cos(thHip);
    for (const [sx, sz] of corners) {
      const d0 = 0.14, dMid = (d0 + m) / 2;
      const g = geo.board(((m - d0) * Math.SQRT2) / Math.cos(thHip), HIP_W, HIP_D, { axis: 'z', seed: seed++ });
      geo.place(g, { rx: thHip });
      g.rotateY(Math.atan2(sx, sz));
      g.translate(sx * (ex - dMid), yDeck(dMid) - 0.03 - hipV / 2, sz * (ez - dMid));
      wood.push(g);
    }
    if (isPyramid) {
      wood.push(easedBoard(0.95, 0.5, 0.5, { axis: 'y', at: [0, yDeck(m) - 0.02 - 0.475, 0], seed: seed++, c: 0.04 }));
      wood.push(geo.box(0.3, 0.1, 0.3, { at: [0, yDeck(m) - 0.97 - 0.05, 0], grain: 'x' }));
    } else {
      const alongX = ex > ez, len = 2 * Math.abs(ex - ez) + 0.3;
      wood.push(geo.board(len, alongX ? 0.62 : HIP_W, alongX ? HIP_W : 0.62, { axis: alongX ? 'x' : 'z', at: [0, yDeck(m) - 0.02 - 0.31, 0], seed: seed++ }));
    }

    // ---- fascia boards behind a metal eave trim
    const fTop = yTop(0) - 0.015, fBot = yRaf(0) - 0.035, fH = fTop - fBot, fT = 0.09;
    for (const sgn of [-1, 1]) {
      wood.push(geo.board(2 * ex, fH, fT, { axis: 'x', at: [0, (fTop + fBot) / 2, sgn * (ez - fT / 2)], seed: seed++ }));
      wood.push(geo.board(2 * ez - 2 * fT, fT, fH, { axis: 'z', at: [sgn * (ex - fT / 2), (fTop + fBot) / 2, 0], seed: seed++ }));
      const tH = 0.2, tY = yTop(0) + 0.004 - tH / 2;
      metal.push(geo.box(2 * (ex + lip), tH, lip, { at: [0, tY, sgn * (ez + lip / 2)] }));
      metal.push(geo.box(lip, tH, 2 * ez, { at: [sgn * (ex + lip / 2), tY, 0] }));
    }

    // ---- hip caps, ridge cap, peak cap
    const caps = soup();
    const nrmOf = (k) => turn(k, [0, cos, sin]);
    const add = (a, b, f = 1) => [a[0] + b[0] * f, a[1] + b[1] * f, a[2] + b[2] * f];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
    const capW = 0.27, capH = 0.105;
    /** Folded cap strip from P0 to P1 lying over the meeting line of two roof planes. pointed: P0 is an eave corner. */
    const capAlong = (P0, P1, nA, nB, pointed) => {
      const dir = unit(add(P1, P0, -1));
      const lift = add(nA, nB, 1).map((v) => (v * capH) / (1 + dot(nA, nB)));
      const wing = (n, other) => { let w = unit(cross(dir, n)); if (dot(w, other) > 0) w = w.map((v) => -v); return w; };
      const wA = wing(nA, nB), wB = wing(nB, nA);
      const start = pointed ? add(P0, dir, capW * 1.08) : P0;
      const ridge0 = add(start, lift), ridge1 = add(P1, lift);
      for (const [n, w] of [[nA, wA], [nB, wB]]) {
        const t0 = add(add(start, w, capW), n, capH), t1 = add(add(P1, w, capW), n, capH);
        const b0 = add(add(start, w, capW), n, -0.02), b1 = add(add(P1, w, capW), n, -0.02);
        caps.face([ridge0, ridge1, t1, t0], n, true);
        caps.face([t0, t1, b1, b0], w, true);
        if (pointed) {
          const tip = add(P0, lift), tipLow = add(P0, [0, -0.03, 0]);
          caps.tri(ridge0, t0, tip, n, true);
          caps.face([t0, b0, tipLow, tip], w, true);
        }
      }
    };
    for (const [sx, sz] of corners) {
      const kx = sx > 0 ? 1 : 3, kz = sz > 0 ? 0 : 2;
      const P0 = [sx * (ex + lip), yTop(-lip), sz * (ez + lip)];
      const P1 = [sx * (ex - m), yTop(m), sz * (ez - m)];
      capAlong(P0, P1, nrmOf(kx), nrmOf(kz), true);
    }
    if (isPyramid) {
      const q = 0.42, lift = 0.15;
      const apex = [0, yTop(m) + lift, 0], yB = yTop(m - q);
      const ring = corners.map(([sx, sz]) => [sx * q, yB + lift, sz * q]);
      const low = corners.map(([sx, sz]) => [sx * q, yB - 0.03, sz * q]);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        caps.tri(ring[i], ring[j], apex, [0, yB, 0]);
        caps.face([ring[i], ring[j], low[j], low[i]], [0, yB, 0]);
      }
    } else if (ex > ez) {
      const r = ex - ez + 0.25;
      capAlong([-r, yTop(m), 0], [r, yTop(m), 0], nrmOf(0), nrmOf(2), false);
    } else {
      const r = ez - ex + 0.25;
      capAlong([0, yTop(m), -r], [0, yTop(m), r], nrmOf(1), nrmOf(3), false);
    }
    metal.push(geo.projectUV(caps.geometry()));

    const group = new THREE.Group();
    group.add(geo.mesh(wood, mat('wood_cedar'), { name: 'gazebo-wood' }));
    group.add(geo.mesh(metal, mat('metal_dark', { color: ROOF_TINT }), { name: 'gazebo-roof' }));
    group.add(geo.mesh(steel, mat('steel_black'), { name: 'gazebo-bolts' }));
    return group;
  },
};
