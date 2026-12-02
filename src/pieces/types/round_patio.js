// Round patio: natural flagstones fitted like crazy paving, in a bed of pea gravel, held by a thin steel edging ring.
//   mesh 1  pea gravel disc (it also shows in the joints between the stones)
//   mesh 2  the flagstones (one merged mesh; every stone has its own outline, height, texture patch and tint)
//   mesh 3  dark steel edging ring
import * as THREE from 'three';
import { rng as makeRng } from '../../engine/geo.js';
import { StoneBuilder, stoneMaterial, stoneTint } from './stepping_stone.js';

const GRAVEL_Y = 0.035;     // gravel surface above the lawn soil
const STONE_UP = 0.085;     // stones stand about 1 in above the gravel
const JOINT = 0.11;         // gap between stones (about 1.3 in)
const EDGE_T = 0.03;        // edging thickness
const EDGE_H = 0.13;        // edging height above the lawn soil

// keep the part of a convex polygon where nx*x + nz*z <= d
function clip(poly, nx, nz, d) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = nx * a[0] + nz * a[1] - d, db = nx * b[0] + nz * b[1] - d;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function areaCentroid(poly) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cz += (p[1] + q[1]) * f;
  }
  a /= 2;
  return Math.abs(a) < 1e-9 ? { area: 0, x: 0, z: 0 } : { area: Math.abs(a), x: cx / (6 * a), z: cz / (6 * a) };
}

function voronoi(sites, boundary) {
  return sites.map((s, i) => {
    let cell = boundary;
    for (let j = 0; j < sites.length && cell.length >= 3; j++) {
      if (j === i) continue;
      const o = sites[j];
      const nx = o[0] - s[0], nz = o[1] - s[1];
      if (nx * nx + nz * nz > 64) continue; // too far to matter
      cell = clip(cell, nx, nz, nx * (s[0] + o[0]) / 2 + nz * (s[1] + o[1]) / 2);
    }
    return cell;
  });
}

/** Shrink a convex polygon by `t` on every side. */
function inset(poly, t) {
  let { area } = areaCentroid(poly);
  if (area === 0) return [];
  let signed = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; signed += p[0] * q[1] - q[0] * p[1]; }
  const ccw = signed > 0;
  let out = poly;
  for (let i = 0; i < poly.length && out.length >= 3; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    let nx = b[1] - a[1], nz = -(b[0] - a[0]);
    const l = Math.hypot(nx, nz);
    if (l < 1e-6) continue;
    nx /= l; nz /= l;
    if (!ccw) { nx = -nx; nz = -nz; }
    out = clip(out, nx, nz, nx * a[0] + nz * a[1] - t);
  }
  return out;
}

/** Merge corners that sit closer together than `min` (short edges make slivers and odd bevels). */
function dropShortEdges(poly, min) {
  let pts = poly.slice();
  for (let guard = 0; guard < 40 && pts.length > 4; guard++) {
    let best = -1, bestLen = min;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < bestLen) { bestLen = l; best = i; }
    }
    if (best < 0) break;
    const a = pts[best], j = (best + 1) % pts.length, b = pts[j];
    pts[best] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    pts.splice(j, 1);
  }
  return pts;
}

/** Natural edge: long sides get a slightly hollow / wavy break, corners are rounded off. Never grows the stone. */
function naturalise(poly, r) {
  const { x: cx, z: cz } = areaCentroid(poly);
  // 1. break long edges with a point pulled slightly inward
  const broken = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    broken.push({ p: a, corner: true });
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const extra = len > 1.7 ? 2 : len > 0.85 ? 1 : 0;
    for (let k = 1; k <= extra; k++) {
      const t = (k + (r() - 0.5) * 0.3) / (extra + 1);
      const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      const dx = cx - x, dz = cz - z, dl = Math.hypot(dx, dz) || 1;
      const pull = r() * 0.05;
      broken.push({ p: [x + (dx / dl) * pull, z + (dz / dl) * pull], corner: false });
    }
  }
  // 2. round the real corners with a short three-point arc
  const out = [];
  const n = broken.length;
  for (let i = 0; i < n; i++) {
    const cur = broken[i];
    if (!cur.corner) { out.push(cur.p); continue; }
    const prev = broken[(i - 1 + n) % n].p, next = broken[(i + 1) % n].p, p = cur.p;
    const l0 = Math.hypot(prev[0] - p[0], prev[1] - p[1]), l1 = Math.hypot(next[0] - p[0], next[1] - p[1]);
    const rad = Math.min(0.1 + r() * 0.14, l0 * 0.42, l1 * 0.42);
    const a = [p[0] + ((prev[0] - p[0]) / l0) * rad, p[1] + ((prev[1] - p[1]) / l0) * rad];
    const b = [p[0] + ((next[0] - p[0]) / l1) * rad, p[1] + ((next[1] - p[1]) / l1) * rad];
    const m = [(a[0] + b[0]) * 0.25 + p[0] * 0.5, (a[1] + b[1]) * 0.25 + p[1] * 0.5];
    out.push(a, m, b);
  }
  return out;
}

/** The stone outlines for a patio whose paved circle has radius `radius` (local coordinates). */
export function layoutStones(radius, seed) {
  const r = makeRng((Number(seed) || 0) * 1.618 + 0.37);
  if (radius < 0.6) return { stones: [], r };
  // the paved area: a circle with a slightly uneven rim, so the outer stones do not end on a perfect arc
  const boundary = [];
  const bn = Math.max(14, Math.round((radius * 2 * Math.PI) / 1.25));
  const phase = r() * 6.28;
  for (let i = 0; i < bn; i++) {
    const a = (i / bn) * Math.PI * 2;
    const k = 1 - 0.012 * (1 + Math.sin(a * 5 + phase)) - r() * 0.018;
    boundary.push([Math.cos(a) * radius * k, Math.sin(a) * radius * k]);
  }
  // sites: a jittered triangular grid, with a few left out so some stones come out larger
  const s = 1.78;
  let sites = [];
  const ox = (r() - 0.5) * s, oz = (r() - 0.5) * s, turn = r() * Math.PI;
  const ct = Math.cos(turn), st = Math.sin(turn);
  const rows = Math.ceil(radius / (s * 0.866)) + 2;
  for (let row = -rows; row <= rows; row++) {
    for (let col = -rows; col <= rows; col++) {
      const gx = (col + (row & 1) * 0.5) * s + ox + (r() - 0.5) * s * 0.7;
      const gz = row * s * 0.866 + oz + (r() - 0.5) * s * 0.7;
      const skip = r() < 0.13;
      const x = gx * ct - gz * st, z = gx * st + gz * ct;
      if (skip || Math.hypot(x, z) > radius - 0.5) continue;
      sites.push([x, z]);
    }
  }
  if (!sites.length) sites.push([0, 0]);
  // one gentle relaxation step (keeps it irregular but removes the worst slivers), then drop tiny cells
  let cells = voronoi(sites, boundary);
  sites = sites.map((p, i) => { const c = areaCentroid(cells[i]); return c.area ? [p[0] * 0.45 + c.x * 0.55, p[1] * 0.45 + c.z * 0.55] : p; });
  for (let pass = 0; pass < 3; pass++) {
    cells = voronoi(sites, boundary);
    const keep = sites.filter((_, i) => areaCentroid(cells[i]).area > 1.25);
    if (keep.length === sites.length || keep.length === 0) break;
    sites = keep;
  }
  cells = voronoi(sites, boundary);
  const stones = [];
  for (const cell of cells) {
    if (cell.length < 3) continue;
    const shrunk = inset(dropShortEdges(cell, 0.4), JOINT / 2);
    if (shrunk.length < 3 || areaCentroid(shrunk).area < 0.6) continue;
    stones.push(naturalise(dropShortEdges(shrunk, 0.22), r));
  }
  return { stones, r };
}

export default {
  type: 'round_patio',
  label: 'Round flagstone patio',
  category: 'ground',
  defaults: { diameter: 14, gravelBorder: 1.2, seed: 7 },
  fields: [
    { key: 'diameter', label: 'Width across', unit: 'ft', min: 6, max: 24, step: 0.5 },
    { key: 'gravelBorder', label: 'Gravel border width', unit: 'ft', min: 0, max: 4, step: 0.1 },
    { key: 'seed', label: 'Stone pattern (any number gives a different pattern)', min: 1, max: 999, step: 1 },
  ],
  coversGround: true,
  solid: false,
  /** Height of the paving you stand on (things placed on the patio can be lifted by this). */
  surfaceHeight() { return GRAVEL_Y + STONE_UP + 0.01; },
  footprint(p) { return { kind: 'circle', radius: p.diameter / 2 }; },

  build(p, ctx) {
    const { geo, mat } = ctx;
    const R = Math.max(1, p.diameter / 2);
    const border = Math.max(0, Math.min(p.gravelBorder, R - 0.8));
    const group = new THREE.Group();
    const seg = Math.max(32, Math.min(96, Math.round(R * 9)));

    // gravel
    const disc = new THREE.CircleGeometry(R - EDGE_T * 0.5, seg);
    disc.rotateX(-Math.PI / 2);
    disc.translate(0, GRAVEL_Y, 0);
    geo.projectUV(disc);
    group.add(geo.mesh(disc, mat('pea_gravel', { color: '#e9dcc6' }), { cast: false, receive: true, name: 'gravel' }));

    // steel edging: outer wall, top, inner wall
    const ro = R, ri = R - EDGE_T;
    const pos = [], nor = [], uv = [], idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), u = a * R;
      pos.push(c * ro, -0.05, s * ro, c * ro, EDGE_H, s * ro); nor.push(c, 0, s, c, 0, s); uv.push(u, 0, u, EDGE_H);
      pos.push(c * ro, EDGE_H, s * ro, c * ri, EDGE_H, s * ri); nor.push(0, 1, 0, 0, 1, 0); uv.push(u, 0, u, EDGE_T);
      pos.push(c * ri, EDGE_H, s * ri, c * ri, GRAVEL_Y - 0.02, s * ri); nor.push(-c, 0, -s, -c, 0, -s); uv.push(u, EDGE_H, u, 0);
    }
    for (let i = 0; i < seg; i++) {
      for (let k = 0; k < 3; k++) {
        const a = i * 6 + k * 2, b = a + 1, c = a + 6, d = a + 7;
        idx.push(a, b, c, b, d, c);
      }
    }
    const ring = new THREE.BufferGeometry();
    ring.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    ring.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    ring.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    ring.setIndex(idx);
    group.add(geo.mesh(ring, mat('metal_dark', { color: '#6b6661' }), { name: 'edging' }));

    // flagstones
    const { stones, r } = layoutStones(R - border - EDGE_T, p.seed);
    if (stones.length) {
      const b = new StoneBuilder();
      for (const pts of stones) {
        b.add(pts, {
          top: GRAVEL_Y + STONE_UP + (r() - 0.5) * 0.03,
          bottom: GRAVEL_Y - 0.02,
          bevel: 0.028,
          r,
          tint: stoneTint(r),
          tilt: [(r() - 0.5) * 0.01, (r() - 0.5) * 0.01],
        });
      }
      const mesh = new THREE.Mesh(b.geometry(), stoneMaterial(ctx));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'flagstones';
      group.add(mesh);
    }
    return group;
  },
};
