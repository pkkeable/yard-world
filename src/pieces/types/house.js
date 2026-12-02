// The back of the house: lap-siding walls with windows, sliding and hinged doors, a concrete foundation
// strip, a shingled hip roof with boxed eaves, and a gabled bump-out that ties into the main roof.
//
// Local frame: x = 0 is the centre of the back wall, z = 0 is the MAIN back wall plane, the body
// runs toward -z for `depth`, the bump-out projects toward +z. `bumpOut.x` and `openings[].x` are
// ABSOLUTE yard x coordinates (the piece's own x is subtracted here).
//
// Heights: `wallHeight` is the eave height = the underside of the soffit above the ground. The
// floor (door threshold) sits on the foundation strip, FOUND ft above the ground.
//
// Opening kinds: "window" (the default), "sliding_door" and "door" (a hinged exterior door). Both
// doors stand on the floor line unless the opening gives its own `sill`.
//
// Five meshes: siding, white trim, shingles, glass, foundation; plus door handles when there is a hinged door.
import * as THREE from 'three';
import { TriBuf } from '../../engine/geo.js';

const FOUND = 0.6;        // foundation strip height = floor level above grade
const EXPOSURE = 0.55;    // lap siding course height (about 6.5 in)
const LAP = 0.055;        // how far the bottom edge of a course stands proud of the wall plane
const LAP_IN = 0.008;     // ... and the top edge (tucked under the next course)
const CORNER_W = 0.3;     // corner board width (1x4)
const CORNER_P = 0.078;   // trim stands this far proud of the wall plane (just more than the siding)
const CASING_W = 0.29;    // window / door casing width (3.5 in)
const CASING_P = 0.092;
const FASCIA_H = 0.55;    // fascia board height (soffit to the top of the roof edge)
const EDGE = 0.05;        // thickness of the shingle + drip edge seen at the roof edge
const INSET = 0.07;       // shingles overhang the fascia by this much
const FASCIA_T = 0.08;
// Average colours of the texture sets, so a colour field means "the colour you end up seeing".
const TEX_MEAN = { siding: '#dad8d5', shingles: '#777775' };

// ------------------------------------------------------------------ small geometry toolkit

/** A wall frame: s runs along the wall from A to B, y is up, o points out of the wall. */
function makeFrame(ax, az, bx, bz, outx, outz) {
  const L = Math.hypot(bx - ax, bz - az) || 1;
  const tx = (bx - ax) / L, tz = (bz - az) / L;
  return {
    L, ax, az, bx, bz, tx, tz, outx, outz,
    pt: (s, y, o) => [ax + tx * s + outx * o, y, az + tz * s + outz * o],
    dir: (ds, dy, dout) => [tx * ds + outx * dout, dy, tz * ds + outz * dout],
    sOf: (x, z) => (x - ax) * tx + (z - az) * tz,
  };
}

/** Box in a wall frame. `skip` lists faces to leave out: f(ront, o1) b(ack, o0) l(s0) r(s1) t(op) d(own). */
function fbox(buf, F, s0, s1, y0, y1, o0, o1, skip = 'b') {
  const P = F.pt, D = F.dir;
  if (!skip.includes('f')) buf.quad(P(s0, y0, o1), P(s1, y0, o1), P(s1, y1, o1), P(s0, y1, o1), D(0, 0, 1), [s0, y0], [s1, y0], [s1, y1], [s0, y1]);
  if (!skip.includes('b')) buf.quad(P(s0, y0, o0), P(s1, y0, o0), P(s1, y1, o0), P(s0, y1, o0), D(0, 0, -1), [s0, y0], [s1, y0], [s1, y1], [s0, y1]);
  if (!skip.includes('l')) buf.quad(P(s0, y0, o0), P(s0, y0, o1), P(s0, y1, o1), P(s0, y1, o0), D(-1, 0, 0), [o0, y0], [o1, y0], [o1, y1], [o0, y1]);
  if (!skip.includes('r')) buf.quad(P(s1, y0, o0), P(s1, y0, o1), P(s1, y1, o1), P(s1, y1, o0), D(1, 0, 0), [o0, y0], [o1, y0], [o1, y1], [o0, y1]);
  if (!skip.includes('t')) buf.quad(P(s0, y1, o0), P(s1, y1, o0), P(s1, y1, o1), P(s0, y1, o1), D(0, 1, 0), [s0, o0], [s1, o0], [s1, o1], [s0, o1]);
  if (!skip.includes('d')) buf.quad(P(s0, y0, o0), P(s1, y0, o0), P(s1, y0, o1), P(s0, y0, o1), D(0, -1, 0), [s0, o0], [s1, o0], [s1, o1], [s0, o1]);
}

/** Axis-aligned box in local coordinates. */
function wbox(buf, x0, x1, y0, y1, z0, z1, skip = '') {
  fbox(buf, makeFrame(x0, z0, x1, z0, 0, 1), 0, x1 - x0, y0, y1, 0, z1 - z0, skip);
}

/** [lo, hi] minus the s-ranges of the holes -> list of free [a, b] spans. */
function freeSpans(lo, hi, holes) {
  let spans = [[lo, hi]];
  for (const h of holes) {
    const next = [];
    for (const [a, b] of spans) {
      if (h.s1 <= a || h.s0 >= b) { next.push([a, b]); continue; }
      if (h.s0 > a) next.push([a, h.s0]);
      if (h.s1 < b) next.push([h.s1, b]);
    }
    spans = next;
  }
  return spans.filter(([a, b]) => b - a > 1e-3);
}

/** Keep the part of a convex plan polygon where a*x + b*z + c >= 0. */
function clipPoly(poly, a, b, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length];
    const dp = a * P[0] + b * P[1] + c, dq = a * Q[0] + b * Q[1] + c;
    if (dp >= 0) out.push(P);
    if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}
function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return a / 2;
}
function cleanPoly(poly) {
  const out = [];
  for (const pt of poly) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 1e-5) out.push(pt);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-5) out.pop();
  return out.length >= 3 && Math.abs(polyArea(out)) > 1e-4 ? out : null;
}

/** Edges of a plan polygon as wall frames with outward normals, plus which corners are convex. */
function outlineFrames(points) {
  const sign = polyArea(points) > 0 ? 1 : -1;
  const n = points.length;
  const convex = points.map((cur, i) => {
    const prev = points[(i - 1 + n) % n], next = points[(i + 1) % n];
    return ((cur[0] - prev[0]) * (next[1] - cur[1]) - (cur[1] - prev[1]) * (next[0] - cur[0])) * sign > 0;
  });
  return points.map((A, i) => {
    const B = points[(i + 1) % n];
    const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
    const tx = (B[0] - A[0]) / L, tz = (B[1] - A[1]) / L;
    const F = makeFrame(A[0], A[1], B[0], B[1], tz * sign, -tx * sign);
    F.convexA = convex[i];
    F.convexB = convex[(i + 1) % n];
    return F;
  });
}

// ------------------------------------------------------------------ dimensions shared by build and footprint

function dims(p) {
  const W = Math.max(8, p.width ?? 40), D = Math.max(8, p.depth ?? 30);
  const e = Math.max(0.25, p.eave ?? 1.5);
  const pitch = Math.max(0.1, p.roofPitch ?? 0.5);
  const ys = Math.max(6, p.wallHeight ?? 9);   // soffit level = top of the walls
  let bump = null;
  const b = p.bumpOut;
  if (b && b.width > 1 && b.projection > 0.2) {
    const cx = (b.x ?? p.x ?? 0) - (p.x ?? 0);
    const bl = Math.max(-W / 2, cx - b.width / 2), br = Math.min(W / 2, cx + b.width / 2);
    if (br - bl > 1) bump = { bl, br, proj: b.projection };
  }
  return { W, D, e, pitch, ys, bump };
}

/** Wall outline in local coordinates (the L shape including the bump-out). */
function wallOutline(d) {
  const { W, D, bump } = d;
  const pts = [[-W / 2, -D], [W / 2, -D]];
  if (!bump) { pts.push([W / 2, 0], [-W / 2, 0]); return pts; }
  if (bump.br < W / 2 - 0.01) pts.push([W / 2, 0], [bump.br, 0]);
  pts.push([bump.br, bump.proj], [bump.bl, bump.proj]);
  if (bump.bl > -W / 2 + 0.01) pts.push([bump.bl, 0], [-W / 2, 0]);
  return pts;
}

// ------------------------------------------------------------------ walls

/**
 * Lap siding on one wall: every course is its own slightly tilted strip (bottom edge proud of the
 * wall, top edge tucked in) with a small underside, so courses throw real shadow lines.
 * holes: [{ s0, s1, y0, y1 }]; gable: { y0, sA, sB, pitch, apex } for a wall that ends in a gable.
 */
function sidingWall(buf, F, { base, top, holes = [], gable = null, rnd }) {
  const L = F.L;
  const nRect = Math.max(1, Math.round((top - base) / EXPOSURE));
  const E = (top - base) / nRect;
  const apex = gable ? gable.apex : top;
  const nAll = gable ? Math.ceil((apex - base) / E - 1e-6) : nRect;
  const sL = (y) => (gable && y > top ? Math.max(0, gable.sA + (y - gable.y0) / gable.pitch) : 0);
  const sR = (y) => (gable && y > top ? Math.min(L, gable.sB - (y - gable.y0) / gable.pitch) : L);
  const out = F.dir(0, 0, 1), down = F.dir(0, -1, 0);
  for (let k = 0; k < nAll; k++) {
    const yb = base + k * E, yt = Math.min(yb + E, apex);
    const oAt = (y) => LAP - ((y - yb) / E) * (LAP - LAP_IN);
    const uo = rnd() * 40, vo = rnd() * 30;
    const cuts = [yb, yt];
    for (const h of holes) for (const y of [h.y0, h.y1]) if (y > yb + 1e-3 && y < yt - 1e-3) cuts.push(y);
    cuts.sort((a, b) => a - b);
    const back = k === 0 ? -0.04 : LAP_IN;
    for (let c = 0; c < cuts.length - 1; c++) {
      const ya = cuts[c], yc = cuts[c + 1];
      if (yc - ya < 1e-4) continue;
      const spans = gable && ya >= top - 1e-4
        ? [[sL(ya), sR(ya), sL(yc), sR(yc)]]
        : freeSpans(0, L, holes.filter((h) => h.y0 < yc - 1e-3 && h.y1 > ya + 1e-3)).map(([a, b]) => [a, b, a, b]);
      for (const [a0, b0, a1, b1] of spans) {
        if (b0 - a0 < 1e-3) continue;
        const oa = oAt(ya), oc = oAt(yc);
        if (b1 - a1 < 1e-3) {
          const m = (a1 + b1) / 2;
          buf.tri(F.pt(a0, ya, oa), F.pt(b0, ya, oa), F.pt(m, yc, oc), out, [a0 + uo, ya + vo], [b0 + uo, ya + vo], [m + uo, yc + vo]);
        } else {
          buf.quad(F.pt(a0, ya, oa), F.pt(b0, ya, oa), F.pt(b1, yc, oc), F.pt(a1, yc, oc), out,
            [a0 + uo, ya + vo], [b0 + uo, ya + vo], [b1 + uo, yc + vo], [a1 + uo, yc + vo]);
        }
        if (c === 0) { // the underside of the course: the shadow line
          buf.quad(F.pt(a0, yb, LAP), F.pt(b0, yb, LAP), F.pt(b0, yb, back), F.pt(a0, yb, back), down,
            [a0 + uo, vo], [b0 + uo, vo], [b0 + uo, vo + 0.05], [a0 + uo, vo + 0.05]);
        }
      }
    }
  }
}

/** One sash (or door panel): a frame of rails and stiles with the glass set into it. */
function sash(trim, glass, F, s0, s1, y0, y1, front, { stile = 0.15, top = 0.15, bottom = 0.2, depth = 0.1, skipLeft = false, skipRight = false } = {}) {
  const back = front - depth;
  fbox(trim, F, s0, s0 + stile, y0, y1, back, front, skipLeft ? 'bl' : 'b');
  fbox(trim, F, s1 - stile, s1, y0, y1, back, front, skipRight ? 'br' : 'b');
  fbox(trim, F, s0 + stile, s1 - stile, y1 - top, y1, back, front, 'blr');
  fbox(trim, F, s0 + stile, s1 - stile, y0, y0 + bottom, back, front, 'blr');
  const g = front - 0.045;
  const a = s0 + stile, b = s1 - stile, c = y0 + bottom, d = y1 - top;
  glass.quad(F.pt(a, c, g), F.pt(b, c, g), F.pt(b, d, g), F.pt(a, d, g), F.dir(0, 0, 1), [a, c], [b, c], [b, d], [a, d]);
}

/**
 * One leaf of a hinged door: a half-light door (glass in the upper part, two recessed panels and a
 * kick rail below) with a lever handle on the latch side. `latch` is +1 when the handle is at the s1 edge.
 */
function doorLeaf(trim, glass, hardware, F, s0, s1, y0, y1, front, latch = 1) {
  const T = 0.15;                                  // leaf thickness (1 3/4 in)
  const st = Math.min(0.42, (s1 - s0) * 0.17);     // stiles and top rail (about 5 in)
  const ym = y0 + (y1 - y0) * 0.52;                // middle of the lock rail
  const lock = st / 2, kick = Math.min(0.8, (ym - y0) * 0.3);
  const back = front - T, P = F.pt;
  sash(trim, glass, F, s0, s1, ym, y1, front, { stile: st, top: st, bottom: lock, depth: T });
  fbox(trim, F, s0, s0 + st, y0, ym, back, front, 'bt');
  fbox(trim, F, s1 - st, s1, y0, ym, back, front, 'bt');
  fbox(trim, F, s0 + st, s1 - st, ym - lock, ym, back, front, 'blrt');
  fbox(trim, F, s0 + st, s1 - st, y0, y0 + kick, back, front, 'blr');
  const mid = (s0 + s1) / 2, ms = st * 0.8, pf = front - 0.05, pa = y0 + kick, pb = ym - lock;
  fbox(trim, F, mid - ms / 2, mid + ms / 2, pa, pb, back, front, 'btd');
  for (const [a, b] of [[s0 + st, mid - ms / 2], [mid + ms / 2, s1 - st]]) {
    trim.quad(P(a, pa, pf), P(b, pa, pf), P(b, pb, pf), P(a, pb, pf), F.dir(0, 0, 1), [a, pa], [b, pa], [b, pb], [a, pb]);
  }
  // lever handle 3 ft above the floor: a back plate, a short spindle and the lever pointing at the hinges
  const hs = latch > 0 ? s1 - st / 2 : s0 + st / 2, hy = y0 + 2.93;
  const reach = Math.min(0.36, (s1 - s0) * 0.14);
  fbox(hardware, F, hs - 0.06, hs + 0.06, hy - 0.2, hy + 0.2, front, front + 0.02, 'b');
  fbox(hardware, F, hs - 0.03, hs + 0.03, hy - 0.03, hy + 0.03, front + 0.02, front + 0.15, 'b');
  fbox(hardware, F, Math.min(hs, hs - latch * reach) - 0.03, Math.max(hs, hs - latch * reach) + 0.03, hy - 0.03, hy + 0.03, front + 0.13, front + 0.18, '');
}

/**
 * A window, sliding door or hinged door in a wall frame. Returns the hole to leave in the siding.
 * The casing stands proud of the siding; the glass sits back in the wall.
 */
function opening(trim, glass, hardware, F, o) {
  const hinged = o.kind === 'door';
  const door = hinged || o.kind === 'sliding_door';
  const w = Math.max(1, o.width ?? 3), h = Math.max(1, o.height ?? 4);
  const y0 = door ? (o.sill ?? FOUND) : (o.sill ?? 2.5);
  const y1 = y0 + h;
  const s0 = o.s - w / 2, s1 = o.s + w / 2;
  const cw = CASING_W, cp = CASING_P;
  const headH = door ? 0.4 : 0.36;
  const reveal = door ? 0.3 : 0.24;

  // casing: two sides, a slightly wider and prouder head, and a sill (window) or threshold (door)
  fbox(trim, F, s0 - cw, s0, y0, y1, 0, cp, 'b');
  fbox(trim, F, s1, s1 + cw, y0, y1, 0, cp, 'b');
  fbox(trim, F, s0 - cw - 0.05, s1 + cw + 0.05, y1, y1 + headH, 0, cp + 0.018, 'b');
  fbox(trim, F, s0 - cw - 0.07, s1 + cw + 0.07, y1 + headH, y1 + headH + 0.05, 0, cp + 0.06, 'b'); // drip cap
  const sillT = door ? 0.12 : 0.14;
  fbox(trim, F, s0 - cw - 0.07, s1 + cw + 0.07, y0 - sillT, y0, -0.04, door ? 0.3 : 0.2, 'b');

  // reveal (the jamb you see between the casing and the sash)
  const P = F.pt, D = F.dir, r = -reveal;
  trim.quad(P(s0, y0, 0), P(s0, y1, 0), P(s0, y1, r), P(s0, y0, r), D(1, 0, 0), [0, y0], [0, y1], [reveal, y1], [reveal, y0]);
  trim.quad(P(s1, y0, 0), P(s1, y1, 0), P(s1, y1, r), P(s1, y0, r), D(-1, 0, 0), [0, y0], [0, y1], [reveal, y1], [reveal, y0]);
  trim.quad(P(s0, y1, 0), P(s1, y1, 0), P(s1, y1, r), P(s0, y1, r), D(0, -1, 0), [s0, 0], [s1, 0], [s1, reveal], [s0, reveal]);
  trim.quad(P(s0, y0, 0), P(s1, y0, 0), P(s1, y0, r), P(s0, y0, r), D(0, 1, 0), [s0, 0], [s1, 0], [s1, reveal], [s0, reveal]);

  if (door) {
    // door frame
    const fr = 0.09, f0 = -0.02;
    fbox(trim, F, s0, s0 + fr, y0, y1, r, f0, 'bl');
    fbox(trim, F, s1 - fr, s1, y0, y1, r, f0, 'br');
    fbox(trim, F, s0 + fr, s1 - fr, y1 - fr, y1, r, f0, 'blrt');
    fbox(trim, F, s0 + fr, s1 - fr, y0, y0 + 0.07, r, f0 + 0.02, 'blrd');
  }
  if (hinged) {
    // one leaf, or a pair meeting in the middle when the opening is wide (French doors)
    const a = s0 + 0.09, b = s1 - 0.09, yb = y0 + 0.07, yt = y1 - 0.09, front = -0.08;
    if (w > 4.4) {
      const mid = (a + b) / 2;
      doorLeaf(trim, glass, hardware, F, a, mid - 0.01, yb, yt, front, 1);
      doorLeaf(trim, glass, hardware, F, mid + 0.01, b, yb, yt, front, -1);
    } else doorLeaf(trim, glass, hardware, F, a, b, yb, yt, front, 1);
  } else if (door) {
    // a fixed panel in front and the sliding panel one track behind it
    const fr = 0.09;
    const mid = (s0 + s1) / 2, ov = 0.13;
    const opt = { stile: 0.24, top: 0.24, bottom: 0.38, depth: 0.1 };
    sash(trim, glass, F, s0 + fr, mid + ov, y0 + 0.07, y1 - fr, -0.06, opt);
    sash(trim, glass, F, mid - ov, s1 - fr, y0 + 0.07, y1 - fr, -0.17, opt);
  } else if (w > h * 1.05) {
    // wide window: a slider with a vertical meeting stile
    const mid = (s0 + s1) / 2, ov = 0.07;
    sash(trim, glass, F, s0, mid + ov, y0, y1, -0.04, { bottom: 0.17 });
    sash(trim, glass, F, mid - ov, s1, y0, y1, -0.13, { bottom: 0.17 });
  } else {
    // tall window: double-hung, the upper sash in front and a horizontal meeting rail
    const ym = (y0 + y1) / 2, ov = 0.07;
    sash(trim, glass, F, s0, s1, ym - ov, y1, -0.04, { bottom: 0.14 });
    sash(trim, glass, F, s0, s1, y0, ym + ov, -0.13, { top: 0.14, bottom: 0.22 });
  }
  return { s0: s0 - cw + 0.02, s1: s1 + cw - 0.02, y0: y0 - sillT + 0.02, y1: y1 + headH - 0.02 };
}

// ------------------------------------------------------------------ roof

/**
 * The roof as plan polygons, each lying on one sloped plane.
 * Main roof = lower envelope of four planes rising from the eave rectangle (a hip roof).
 * Bump-out gable = lower envelope of two planes, valid from its rake back to where its ridge
 * dies into the main roof. The roof is the higher of the two; coplanar ties go to the gable.
 */
function roofPieces(R) {
  const { xl0, xr0, zf0, ze, gable } = R;
  const main = [
    { a: 1, b: 0, c: -xl0 }, { a: -1, b: 0, c: xr0 }, { a: 0, b: -1, c: ze }, { a: 0, b: 1, c: -zf0 },
  ];
  const pieces = [];
  const add = (poly, plane) => { const c = cleanPoly(poly); if (c) pieces.push({ poly: c, plane }); };
  const cell = (poly, j) => {
    for (let m = 0; m < main.length && poly.length; m++) {
      if (m !== j) poly = clipPoly(poly, main[m].a - main[j].a, main[m].b - main[j].b, main[m].c - main[j].c);
    }
    return poly;
  };
  for (let i = 0; i < main.length; i++) {
    const P = main[i];
    const whole = cell([[xl0, zf0], [xr0, zf0], [xr0, ze], [xl0, ze]], i);
    if (!gable) { add(whole, P); continue; }
    const { g1, g2, xc, z1 } = gable;
    const behind = clipPoly(whole, 0, -1, z1);
    const front = clipPoly(whole, 0, 1, -z1);
    const left = clipPoly(clipPoly(front, -1, 0, xc), P.a - g1.a, P.b - g1.b, P.c - g1.c - 1e-4);
    const right = clipPoly(clipPoly(front, 1, 0, -xc), P.a - g2.a, P.b - g2.b, P.c - g2.c - 1e-4);
    const parts = [behind, left, right].map(cleanPoly).filter(Boolean);
    const kept = parts.reduce((s, q) => s + Math.abs(polyArea(q)), 0);
    if (Math.abs(kept - Math.abs(polyArea(whole))) < 1e-3) add(whole, P); // the gable does not touch this plane
    else for (const q of parts) pieces.push({ poly: q, plane: P });
  }
  if (gable) {
    const { g1, g2, gl, gr, xc, z1, zR } = gable;
    for (const [G, x0, x1] of [[g1, gl, xc], [g2, xc, gr]]) {
      for (let j = 0; j < main.length; j++) {
        let poly = cell([[x0, z1], [x1, z1], [x1, zR], [x0, zR]], j);
        poly = clipPoly(poly, G.a - main[j].a, G.b - main[j].b, G.c - main[j].c + 1e-4);
        add(poly, G);
      }
    }
  }
  return pieces;
}

function buildRoof(d, shingles, trim) {
  const { W, D, e, pitch, ys, bump } = d;
  const ye = ys + FASCIA_H;                       // roof surface height along the eave line
  const sl = Math.hypot(1, pitch);
  const R = { xl0: -W / 2 - e, xr0: W / 2 + e, zf0: -D - e, ze: e, gable: null };
  if (bump) {
    const gl = Math.max(R.xl0, bump.bl - e), gr = Math.min(R.xr0, bump.br + e);
    const hw = (gr - gl) / 2, xc = (gl + gr) / 2;
    const zR = Math.max(bump.proj + Math.min(e, 1), R.ze + 0.5);
    R.gable = {
      gl, gr, xc, hw, zR, z1: Math.max(R.ze - hw, (R.zf0 + R.ze) / 2),
      g1: { a: 1, b: 0, c: -gl }, g2: { a: -1, b: 0, c: gr },
    };
  }
  const dOf = (P, x, z) => P.a * x + P.b * z + P.c;
  const yOf = (P, x, z) => ye + pitch * dOf(P, x, z);
  const nOf = (P) => [-P.a * pitch / sl, 1 / sl, -P.b * pitch / sl];
  // u runs along the eave, v up the slope: shingle courses come out level on every plane
  const uvOf = (P, x, z) => [-P.b * x + P.a * z + 1.37 * (P.a + 2 * P.b + 3), dOf(P, x, z) * sl];

  const pieces = roofPieces(R);
  for (const { poly, plane } of pieces) {
    shingles.poly(poly.map(([x, z]) => [x, yOf(plane, x, z), z]), nOf(plane), poly.map(([x, z]) => uvOf(plane, x, z)));
  }

  // ---- hip and ridge caps: wherever two planes meet in a convex fold
  const CAP = 0.42;
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      const A = pieces[i], B = pieces[j];
      if (A.plane.a === B.plane.a && A.plane.b === B.plane.b) continue;
      for (let ea = 0; ea < A.poly.length; ea++) {
        const a0 = A.poly[ea], a1 = A.poly[(ea + 1) % A.poly.length];
        const len = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
        if (len < 0.05) continue;
        const tx = (a1[0] - a0[0]) / len, tz = (a1[1] - a0[1]) / len;
        for (let eb = 0; eb < B.poly.length; eb++) {
          const b0 = B.poly[eb], b1 = B.poly[(eb + 1) % B.poly.length];
          // same line?
          const off0 = (b0[0] - a0[0]) * tz - (b0[1] - a0[1]) * tx, off1 = (b1[0] - a0[0]) * tz - (b1[1] - a0[1]) * tx;
          if (Math.abs(off0) > 2e-3 || Math.abs(off1) > 2e-3) continue;
          const s0 = (b0[0] - a0[0]) * tx + (b0[1] - a0[1]) * tz, s1 = (b1[0] - a0[0]) * tx + (b1[1] - a0[1]) * tz;
          const lo = Math.max(0, Math.min(s0, s1)), hi = Math.min(len, Math.max(s0, s1));
          if (hi - lo < 0.05) continue;
          const p0 = [a0[0] + tx * lo, a0[1] + tz * lo], p1 = [a0[0] + tx * hi, a0[1] + tz * hi];
          const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2;
          if (Math.abs(yOf(A.plane, mx, mz) - yOf(B.plane, mx, mz)) > 1e-2) continue;
          for (const [S, O] of [[A, B], [B, A]]) {
            // unit plan normal of the edge pointing into S
            let cx = 0, cz = 0;
            for (const q of S.poly) { cx += q[0]; cz += q[1]; }
            cx /= S.poly.length; cz /= S.poly.length;
            const side = (cx - mx) * tz - (cz - mz) * tx > 0 ? 1 : -1;
            const wx = tz * side, wz = -tx * side;
            // a ridge or hip (not a valley) when the other plane, extended, passes above this one
            if (yOf(O.plane, mx + wx * 0.2, mz + wz * 0.2) <= yOf(S.plane, mx + wx * 0.2, mz + wz * 0.2) + 1e-4) continue;
            let quad = [p0, p1, [p1[0] + wx * CAP, p1[1] + wz * CAP], [p0[0] + wx * CAP, p0[1] + wz * CAP]];
            quad = cleanPoly(clipPoly(quad, S.plane.a, S.plane.b, S.plane.c));
            if (!quad) continue;
            const along = (x, z) => (x - a0[0]) * tx + (z - a0[1]) * tz;
            const across = (x, z) => Math.abs((x - a0[0]) * tz - (z - a0[1]) * tx);
            shingles.poly(
              quad.map(([x, z]) => [x, yOf(S.plane, x, z) + 0.05 - 0.036 * (across(x, z) / CAP), z]),
              nOf(S.plane),
              quad.map(([x, z]) => [across(x, z) * (S === A ? 1 : -1) + 0.4, along(x, z) * 1.2 + 3.1 * i]),
            );
          }
        }
      }
    }
  }

  // ---- roof edge: shingle / drip edge, fascia, soffit
  const outline = [[R.xl0, R.zf0], [R.xr0, R.zf0], [R.xr0, R.ze]];
  const G = R.gable;
  if (G) {
    if (G.gr < R.xr0 - 0.01) outline.push([G.gr, R.ze]);
    else outline.pop();
    outline.push([G.gr, G.zR], [G.gl, G.zR]);
    if (G.gl > R.xl0 + 0.01) outline.push([G.gl, R.ze], [R.xl0, R.ze]);
  } else outline.push([R.xl0, R.ze]);

  for (const F of outlineFrames(outline)) {
    const rake = G && Math.abs(F.az - G.zR) < 1e-6 && Math.abs(F.bz - G.zR) < 1e-6;
    if (rake) continue;
    const L = F.L;
    const sa = F.convexA ? INSET : -INSET, sb = L - (F.convexB ? INSET : -INSET);
    shingles.quad(F.pt(0, ye, 0), F.pt(L, ye, 0), F.pt(L, ye - EDGE, 0), F.pt(0, ye - EDGE, 0), F.dir(0, 0, 1), [0, 0], [L, 0], [L, EDGE], [0, EDGE]);
    shingles.quad(F.pt(0, ye - EDGE, 0), F.pt(L, ye - EDGE, 0), F.pt(sb, ye - EDGE, -INSET), F.pt(sa, ye - EDGE, -INSET), F.dir(0, -1, 0), [0, 0], [L, 0], [sb, INSET], [sa, INSET]);
    fbox(trim, F, sa, sb, ys - 0.05, ye - EDGE, -INSET - FASCIA_T, -INSET, 'tlr');
  }
  const down = [0, -1, 0];
  const flat = (x0, x1, z0, z1, y) => trim.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], down, [x0, z0], [x1, z0], [x1, z1], [x0, z1]);
  flat(R.xl0 + INSET, R.xr0 - INSET, R.zf0 + INSET, R.ze - INSET - (G ? 0 : 0), ys);

  let gableWall = null;
  if (G) {
    // rake: the sloped edge of the gable facing the yard
    const { gl, gr, xc, zR } = G;
    const yr = (x) => ye + pitch * Math.min(x - gl, gr - x);       // roof surface along the rake
    const yb = (x) => yr(x) - EDGE - FASCIA_H + 0.0;               // underside of the rake board / sloped soffit
    const zf = zR - INSET, zb = zf - FASCIA_T;
    const front = [0, 0, 1];
    for (const [xa, side] of [[gl, 1], [gr, -1]]) {
      const xi = xa + side * INSET;
      shingles.quad([xa, yr(xa), zR], [xc, yr(xc), zR], [xc, yr(xc) - EDGE, zR], [xa, yr(xa) - EDGE, zR], front, [xa, 0], [xc, 0], [xc, EDGE], [xa, EDGE]);
      shingles.quad([xa, yr(xa) - EDGE, zR], [xc, yr(xc) - EDGE, zR], [xc, yr(xc) - EDGE, zf], [xi, yr(xi) - EDGE, zf], down, [xa, 0], [xc, 0], [xc, INSET], [xi, INSET]);
      // rake board: front, back and underside
      trim.quad([xi, yb(xi), zf], [xc, yb(xc), zf], [xc, yr(xc) - EDGE, zf], [xi, yr(xi) - EDGE, zf], front, [xi, 0], [xc, 0], [xc, 1], [xi, 1]);
      trim.quad([xi, yb(xi), zb], [xc, yb(xc), zb], [xc, yr(xc) - EDGE, zb], [xi, yr(xi) - EDGE, zb], [0, 0, -1], [xi, 0], [xc, 0], [xc, 1], [xi, 1]);
      trim.quad([xi, yb(xi), zf], [xc, yb(xc), zf], [xc, yb(xc), zb], [xi, yb(xi), zb], down, [xi, 0], [xc, 0], [xc, 1], [xi, 1]);
      // the boxed side eave runs out to the rake board and ends in a small triangular return
      const xw = side > 0 ? bump.bl : bump.br;                     // bump-out side wall plane
      if ((xw - xa) * side > 0.15) {
        flat(Math.min(xi, xw), Math.max(xi, xw), R.ze - INSET, zb, ys);
        const x0 = xa + side * (0.05 / pitch);
        trim.tri([x0, ys, zb + 0.03], [xw, ys, zb + 0.03], [xw, yb(xw), zb + 0.03], front, [x0, ys], [xw, ys], [xw, yb(xw)]);
        trim.quad([xw, ys, bump.proj], [xw, ys, zb + 0.03], [xw, yb(xw), zb + 0.03], [xw, yb(xw), bump.proj], [side, 0, 0], [0, ys], [1, ys], [1, yb(xw)], [0, yb(xw)]);
      }
      // sloped soffit under the rake overhang, between the gable wall and the rake board
      trim.quad([xw, yb(xw), bump.proj], [xc, yb(xc), bump.proj], [xc, yb(xc), zb], [xw, yb(xw), zb], down, [xw, 0], [xc, 0], [xc, 1], [xw, 1]);
    }
    gableWall = { gl, gr, y0: yb(gl) + 0.03, top: yb(bump.bl) + 0.03, apex: yb(xc) + 0.03 };
  }
  return { ye, gableWall, R };
}

// ------------------------------------------------------------------ materials

/** Material tinted so its average colour comes out as `target` (the textures are not white). */
function tinted(ctx, name, target, opts = {}) {
  const textured = !!(ctx.textureIndex && ctx.textureIndex[name]);
  if (!textured || !TEX_MEAN[name]) return ctx.mat(name, { ...opts, color: target });
  const t = new THREE.Color(target), m = new THREE.Color(TEX_MEAN[name]);
  const r = t.r / Math.max(m.r, 0.02), g = t.g / Math.max(m.g, 0.02), b = t.b / Math.max(m.b, 0.02);
  if (Math.max(r, g, b) <= 1) return ctx.mat(name, { ...opts, color: `#${new THREE.Color(r, g, b).getHexString()}` });
  // brighter than the texture: needs a multiplier above 1, which a shared (cached-by-hex) variant cannot hold
  const own = ctx.mat(name, opts).clone();
  own.color.setRGB(Math.min(r, 2.5), Math.min(g, 2.5), Math.min(b, 2.5));
  own.userData = { owned: true };
  return own;
}

// ------------------------------------------------------------------ the module

export default {
  type: 'house',
  label: 'House (back wall)',
  category: 'site',
  defaults: {
    width: 40, depth: 30, wallHeight: 9, roofPitch: 0.5, eave: 1.5,
    sidingColor: '#8f9498', trimColor: '#f4f4f0', roofColor: '#6f7276', openings: [],
  },
  fields: [
    { key: 'width', label: 'Width of the back wall', unit: 'ft', min: 16, max: 90, step: 0.5 },
    { key: 'depth', label: 'Depth (back wall to the street side)', unit: 'ft', min: 12, max: 80, step: 0.5 },
    { key: 'wallHeight', label: 'Wall height to the eaves', unit: 'ft', min: 7.5, max: 20, step: 0.25 },
    { key: 'roofPitch', label: 'Roof steepness (rise per foot of run)', min: 0.15, max: 1, step: 0.05 },
    { key: 'eave', label: 'Roof overhang', unit: 'ft', min: 0.5, max: 3, step: 0.25 },
    { key: 'sidingColor', label: 'Siding colour', type: 'color' },
    { key: 'trimColor', label: 'Trim colour', type: 'color' },
    { key: 'roofColor', label: 'Roof colour', type: 'color' },
  ],
  coversGround: true,
  solid: true,

  footprint(p) {
    return { kind: 'polygon', points: wallOutline(dims(p)) };
  },

  build(p, ctx) {
    const { geo } = ctx;
    const d = dims(p);
    const { ys, bump } = d;
    const siding = new TriBuf(), trim = new TriBuf(), shingles = new TriBuf(), glass = new TriBuf(), found = new TriBuf(), hardware = new TriBuf();
    const rnd = ctx.rng(ctx.hash(`house:${p.id ?? ''}`));

    const roof = buildRoof(d, shingles, trim);

    // ---- walls
    const frames = outlineFrames(wallOutline(d));
    const base = FOUND - 0.05;
    const walls = frames.map((F) => {
      const isGable = !!(bump && roof.gableWall && Math.abs(F.az - bump.proj) < 1e-6 && Math.abs(F.bz - bump.proj) < 1e-6);
      const yardFacing = F.outz > 0.99;
      return { F, isGable, yardFacing, top: isGable ? roof.gableWall.top : ys, holes: [] };
    });

    for (const o of p.openings || []) {
      if (!o || typeof o.x !== 'number') continue;
      const lx = o.x - (p.x ?? 0);
      const onBump = bump && lx >= bump.bl && lx <= bump.br;
      const wall = walls.find((w) => w.yardFacing && (onBump ? w.isGable : !w.isGable)
        && lx >= Math.min(w.F.ax, w.F.bx) && lx <= Math.max(w.F.ax, w.F.bx));
      if (!wall) continue;
      const half = (o.width ?? 3) / 2 + CASING_W + 0.1;
      const s = Math.min(Math.max(wall.F.sOf(lx, wall.F.az), half + CORNER_W), wall.F.L - half - CORNER_W);
      wall.holes.push(opening(trim, glass, hardware, wall.F, { ...o, s }));
    }

    for (const w of walls) {
      const F = w.F, L = F.L;
      let gable = null;
      if (w.isGable) {
        const g = roof.gableWall;
        const sA = F.sOf(g.gl, F.az), sB = F.sOf(g.gr, F.az);
        gable = { y0: g.y0, sA: Math.min(sA, sB), sB: Math.max(sA, sB), pitch: d.pitch, apex: g.apex };
      }
      sidingWall(siding, F, { base, top: w.top, holes: w.holes, gable, rnd });

      // corner boards at outside corners, a small square stop at inside corners
      const cp = CORNER_P, cw = CORNER_W;
      if (F.convexA) fbox(trim, F, -cp, cw, base - 0.02, w.top, 0, cp, 'bt');
      if (F.convexB) fbox(trim, F, L - cw, L + cp, base - 0.02, w.top, 0, cp, 'bt');
      else fbox(trim, F, L - 0.1, L, base - 0.02, w.top, 0, 0.1, 'brt');

      // foundation strip, set a little behind the siding
      const fa = F.convexA ? 0.04 : -0.04, fb = L - (F.convexB ? 0.04 : -0.04);
      found.quad(F.pt(fa, -0.5, -0.04), F.pt(fb, -0.5, -0.04), F.pt(fb, FOUND, -0.04), F.pt(fa, FOUND, -0.04), F.dir(0, 0, 1),
        [fa, -0.5], [fb, -0.5], [fb, FOUND], [fa, FOUND]);
    }

    const group = new THREE.Group();
    group.name = 'house';
    const add = (buf, material, name) => { if (buf.triangles) group.add(geo.mesh(buf.geometry(), material, { name })); };
    const trimMat = ctx.mat('trim_white', { color: p.trimColor });
    add(siding, tinted(ctx, 'siding', p.sidingColor), 'house-siding');
    add(trim, trimMat, 'house-trim');
    add(shingles, tinted(ctx, 'shingles', p.roofColor, { normalScale: 0.55 }), 'house-roof');
    add(glass, ctx.mat('glass'), 'house-glass');
    add(found, ctx.mat('concrete_precast'), 'house-foundation');
    add(hardware, ctx.mat('steel_black'), 'house-hardware');
    group.userData.triangles = siding.triangles + trim.triangles + shingles.triangles + glass.triangles + found.triangles + hardware.triangles;
    return group;
  },
};
