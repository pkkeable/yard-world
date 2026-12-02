// Stepping stone: one irregular natural flagstone lying in the lawn.
// All stepping stones in the yard are drawn as ONE mesh (buildBatch).
//
// This file also exports the small "natural stone" toolkit that the round patio reuses:
//   stoneOutline()  -> a seeded rounded irregular outline
//   StoneBuilder    -> collects any number of stones into one geometry (eased top edge, own UV patch and tint each)
//   stoneMaterial() -> the flagstone material with per-stone tint switched on
import * as THREE from 'three';
import { rng as makeRng } from '../../engine/geo.js';

const TOP = 0.125;      // 1.5 in proud of the lawn
const BEVEL = 0.03;     // eased edge
const DEG = Math.PI / 180;

// ---------------------------------------------------------------- outline

const outlineCache = new Map();

/**
 * Seeded irregular stone outline, about `width` x `depth` feet, centred on the origin.
 * A rough four- or five-sided slab whose sides are slightly bowed or broken (8-11 corners in all),
 * with the corners rounded off the way a split flagstone wears.
 * Returns [[x, z], ...] (counter-clockwise in the x,z plane). The same call always gives the same stone.
 */
export function stoneOutline(width = 2.2, depth = 2, seed = 1) {
  const key = `${width}|${depth}|${seed}`;
  const hit = outlineCache.get(key);
  if (hit) return hit;
  const r = makeRng((Number(seed) || 0) * 7.13 + 3.7);
  // main corners on a squarish oval
  const main = r() < 0.5 ? 4 : 5;
  const start = (main === 4 ? Math.PI / 4 : r() * Math.PI * 2) + (r() - 0.5) * 0.8;
  const e = 2.4 + r() * 1.6;
  const corners = [];
  for (let i = 0; i < main; i++) {
    const a = start + ((i + (r() - 0.5) * 0.56) / main) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const rad = 1 / Math.pow(Math.pow(Math.abs(c), e) + Math.pow(Math.abs(s), e), 1 / e);
    const k = 0.72 + r() * 0.33;
    corners.push([c * rad * k, s * rad * k]);
  }
  // one break in every side (bowed out a little, now and then in), and a second one in one side for some stones
  const rough = [];
  const second = r() < 0.5 ? Math.floor(r() * main) : -1;
  for (let i = 0; i < main; i++) {
    const a = corners[i], b = corners[(i + 1) % main];
    rough.push({ p: a, main: true });
    const ts = i === second ? [0.3 + r() * 0.1, 0.62 + r() * 0.1] : [0.36 + r() * 0.28];
    for (const t of ts) {
      const mx = a[0] + (b[0] - a[0]) * t, mz = a[1] + (b[1] - a[1]) * t, ml = Math.hypot(mx, mz) || 1;
      const bow = r() < 0.2 ? -0.02 - r() * 0.03 : 0.03 + r() * 0.08;
      rough.push({ p: [mx * (1 + bow / ml), mz * (1 + bow / ml)], main: false });
    }
  }
  // round the corners: the sharper the corner, the bigger the round
  let pts = [];
  const n = rough.length;
  for (let i = 0; i < n; i++) {
    const p = rough[i].p, prev = rough[(i - 1 + n) % n].p, next = rough[(i + 1) % n].p;
    const ax = prev[0] - p[0], az = prev[1] - p[1], bx = next[0] - p[0], bz = next[1] - p[1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb))));
    if (turn < 0.3) { pts.push(p); continue; }
    const cut = Math.min(la * 0.45, lb * 0.45, (0.2 + r() * 0.14) * (turn / 1.4));
    const A = [p[0] + (ax / la) * cut, p[1] + (az / la) * cut], B = [p[0] + (bx / lb) * cut, p[1] + (bz / lb) * cut];
    for (const t of [0, 0.3, 0.5, 0.7, 1]) {
      const u = 1 - t;
      pts.push([u * u * A[0] + 2 * u * t * p[0] + t * t * B[0], u * u * A[1] + 2 * u * t * p[1] + t * t * B[1]]);
    }
  }
  // fit exactly to width x depth
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const sx = width / (maxX - minX), sz = depth / (maxZ - minZ), cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  pts = pts.map(([x, z]) => [+((x - cx) * sx).toFixed(4), +((z - cz) * sz).toFixed(4)]);
  if (outlineCache.size > 500) outlineCache.clear();
  outlineCache.set(key, pts);
  return pts;
}

// ---------------------------------------------------------------- geometry

/** A warm / cool, lighter / darker tint so neighbouring stones are not the same colour. Returns [r, g, b]. */
export function stoneTint(r) {
  const b = 0.76 + r() * 0.34;
  const w = (r() - 0.42) * 0.26;          // + warmer (more orange), - greyer
  return [b * (1 + w), b * (1 + w * 0.15), b * (1 - w * 1.5)];
}

/** Collects stones (flat-topped prisms with an eased edge) into one geometry. */
export class StoneBuilder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.count = 0; }

  /**
   * points: [[x, z], ...] outline (any winding), in the coordinates of the finished mesh.
   * top / bottom: heights of the top face and of the buried bottom edge.
   * r: a seeded random function (for the UV patch); tint: [r, g, b]; tilt: [dy per ft in x, dy per ft in z].
   */
  add(points, { top = TOP, bottom = -0.04, bevel = BEVEL, r = Math.random, tint = [1, 1, 1], tilt = [0, 0], tile = 6.5 } = {}) {
    let pts = points;
    const n = pts.length;
    if (n < 3) return;
    let area = 0, cx = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      area += a[0] * b[1] - b[0] * a[1];
      cx += a[0]; cz += a[1];
    }
    cx /= n; cz /= n;
    if (area < 0) pts = pts.slice().reverse();   // make it counter-clockwise in (x, z): outward of edge (dx, dz) is (dz, -dx)

    // outward direction at every corner (average of the two edge normals) and the inset top outline
    const out = [], inner = [];
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
      let ax = p1[1] - p0[1], az = -(p1[0] - p0[0]);
      let bx = p2[1] - p1[1], bz = -(p2[0] - p1[0]);
      const al = Math.hypot(ax, az) || 1, bl = Math.hypot(bx, bz) || 1;
      ax /= al; az /= al; bx /= bl; bz /= bl;
      let nx = ax + bx, nz = az + bz;
      const nl = Math.hypot(nx, nz) || 1;
      nx /= nl; nz /= nl;
      out.push([nx, nz]);
      const cos = Math.max(0.5, nx * ax + nz * az);       // keep the inset the same width around corners
      inner.push([p1[0] - (nx * bevel) / cos, p1[1] - (nz * bevel) / cos]);
    }

    const yAt = (x, z) => top + tilt[0] * (x - cx) + tilt[1] * (z - cz);
    const rot = r() * Math.PI * 2, ca = Math.cos(rot), sa = Math.sin(rot);
    const ou = r() * tile, ov = r() * tile;
    const topUV = (x, z) => [ca * (x - cx) - sa * (z - cz) + ou, sa * (x - cx) + ca * (z - cz) + ov];
    const push = (x, y, z, nx, ny, nz, u, v) => {
      this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, v); this.col.push(tint[0], tint[1], tint[2]);
    };

    // top face
    const upLen = Math.hypot(tilt[0], 1, tilt[1]);
    const up = [-tilt[0] / upLen, 1 / upLen, -tilt[1] / upLen];
    const contour = inner.map(([x, z]) => new THREE.Vector2(x, z));
    for (const tri of THREE.ShapeUtils.triangulateShape(contour, [])) {
      let [a, b, c] = tri.map((i) => inner[i]);
      // face up: (b - a) x (c - a) must point to +y
      if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) { const t = b; b = c; c = t; }
      for (const p of [a, b, c]) { const [u, v] = topUV(p[0], p[1]); push(p[0], yAt(p[0], p[1]), p[1], up[0], up[1], up[2], u, v); }
    }

    // eased edge and the side down into the ground
    let run = r() * tile;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const o0 = pts[i], o1 = pts[j], i0 = inner[i], i1 = inner[j], n0 = out[i], n1 = out[j];
      const len = Math.hypot(o1[0] - o0[0], o1[1] - o0[1]);
      const yi0 = yAt(i0[0], i0[1]), yi1 = yAt(i1[0], i1[1]);
      const yo0 = yAt(o0[0], o0[1]) - bevel, yo1 = yAt(o1[0], o1[1]) - bevel;
      const k = Math.SQRT1_2;
      // bevel strip: inner (top) -> outer (lower). Soft normal half way between up and out.
      const uvI0 = topUV(i0[0], i0[1]), uvI1 = topUV(i1[0], i1[1]), uvO0 = topUV(o0[0], o0[1]), uvO1 = topUV(o1[0], o1[1]);
      push(i0[0], yi0, i0[1], n0[0] * 0.45, 0.89, n0[1] * 0.45, uvI0[0], uvI0[1]);
      push(i1[0], yi1, i1[1], n1[0] * 0.45, 0.89, n1[1] * 0.45, uvI1[0], uvI1[1]);
      push(o1[0], yo1, o1[1], n1[0] * k, k, n1[1] * k, uvO1[0], uvO1[1]);
      push(i0[0], yi0, i0[1], n0[0] * 0.45, 0.89, n0[1] * 0.45, uvI0[0], uvI0[1]);
      push(o1[0], yo1, o1[1], n1[0] * k, k, n1[1] * k, uvO1[0], uvO1[1]);
      push(o0[0], yo0, o0[1], n0[0] * k, k, n0[1] * k, uvO0[0], uvO0[1]);
      // side
      const u0 = run, u1 = run + len;
      push(o0[0], yo0, o0[1], n0[0] * 0.96, 0.28, n0[1] * 0.96, u0, yo0 + ov);
      push(o1[0], yo1, o1[1], n1[0] * 0.96, 0.28, n1[1] * 0.96, u1, yo1 + ov);
      push(o1[0], bottom, o1[1], n1[0], 0, n1[1], u1, bottom + ov);
      push(o0[0], yo0, o0[1], n0[0] * 0.96, 0.28, n0[1] * 0.96, u0, yo0 + ov);
      push(o1[0], bottom, o1[1], n1[0], 0, n1[1], u1, bottom + ov);
      push(o0[0], bottom, o0[1], n0[0], 0, n0[1], u0, bottom + ov);
      run = u1;
    }
    this.count++;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }

  get triangles() { return this.pos.length / 9; }
}

/** The shared flagstone look, with the per-stone tint (vertex colour) switched on. Owned by the caller's mesh. */
export function stoneMaterial(ctx) {
  const m = ctx.mat('flagstone').clone();   // shares the textures; the shared material itself is left alone
  m.vertexColors = true;
  m.userData = { owned: true };
  m.name = 'flagstone (tinted)';
  return m;
}

// ---------------------------------------------------------------- the piece type

export default {
  type: 'stepping_stone',
  label: 'Stepping stone',
  category: 'ground',
  defaults: { width: 2.2, depth: 2, seed: 1 },
  fields: [
    { key: 'width', label: 'Width', unit: 'ft', min: 1, max: 5, step: 0.1 },
    { key: 'depth', label: 'Depth', unit: 'ft', min: 1, max: 5, step: 0.1 },
    { key: 'seed', label: 'Shape (any number gives a different stone)', min: 1, max: 999, step: 1 },
  ],
  coversGround: true,
  solid: false,
  /** Height you stand on. */
  surfaceHeight() { return TOP; },
  footprint(p) { return { kind: 'polygon', points: stoneOutline(p.width, p.depth, p.seed) }; },

  buildBatch(pieces, ctx) {
    const b = new StoneBuilder();
    for (const p of pieces) {
      const w = p.world || { x: p.x ?? 0, z: p.z ?? 0, rot: p.rot ?? 0 };
      const c = Math.cos(w.rot * DEG), s = Math.sin(w.rot * DEG);
      const pts = stoneOutline(p.width, p.depth, p.seed).map(([x, z]) => [w.x + x * c + z * s, w.z - x * s + z * c]);
      const r = ctx.rng((Number(p.seed) || 0) * 3.31 + 11);
      const base = p.baseHeight ?? 0;                 // a stone laid on a slab or patio (its "parent")
      b.add(pts, {
        top: base + TOP + (r() - 0.5) * 0.02,
        bottom: base - 0.04,
        r,
        tint: stoneTint(r),
        tilt: [(r() - 0.5) * 0.012, (r() - 0.5) * 0.012],
      });
    }
    const mesh = new THREE.Mesh(b.geometry(), stoneMaterial(ctx));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'stepping-stones';
    return mesh;
  },
};
