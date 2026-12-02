// Geometry helpers shared by every piece module.
//
// THE ONE RULE: texture coordinates (UVs) are in FEET. A material knows how many feet one
// texture tile covers, so any geometry whose UVs are in feet gets correctly scaled wood grain,
// gravel, concrete and so on. Use the helpers here (they all produce feet UVs) or call
// projectUV(geometry) on anything you build by hand.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const AXIS = { x: 0, y: 1, z: 2 };

/** Small fast seeded random generator. rng(seed)() -> 0..1 */
export function rng(seed = 1) {
  let a = (typeof seed === 'string' ? hash(seed) : Math.floor(seed * 2654435761)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable 32-bit hash of a string (for per-item variation that survives reloads). */
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Give a geometry box-projected UVs measured in feet.
 *   grain: 'x' | 'y' | 'z' — the axis the texture's U direction (wood grain) should follow where possible.
 *   offset: [u, v] feet — shift so neighbouring boards do not show the identical patch of texture.
 */
export function projectUV(geometry, { grain = null, offset = [0, 0] } = {}) {
  const pos = geometry.attributes.position;
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const nor = geometry.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  const g = grain == null ? -1 : AXIS[grain];
  const p = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    p[0] = pos.getX(i); p[1] = pos.getY(i); p[2] = pos.getZ(i);
    let a, b; // a -> U, b -> V
    if (ny >= nx && ny >= nz) { a = 0; b = 2; }      // top / bottom faces: U along x, V along z
    else if (nx >= nz) { a = 2; b = 1; }             // faces looking along x: U along z, V up
    else { a = 0; b = 1; }                           // faces looking along z: U along x, V up
    if (g === b) { const t = a; a = b; b = t; }      // make U follow the grain axis when it lies in this face
    uv[i * 2] = p[a] + offset[0];
    uv[i * 2 + 1] = p[b] + offset[1];
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** Box centred on the origin (or shifted by at:[x,y,z]) with feet UVs. */
export function box(width, height, depth, { grain = null, at = null, offset } = {}) {
  const g = new THREE.BoxGeometry(width, height, depth);
  if (at) g.translate(at[0], at[1], at[2]);
  return projectUV(g, { grain, offset });
}

/**
 * A board: a box whose long side runs along `axis`, wood grain along its length.
 *   board(8, 0.46, 0.46, { axis: 'y', at: [x, 4, z] })  ->  an 8 ft post standing up
 * `a` and `b` are the cross-section sizes on the other two axes, in x,y,z order.
 */
export function board(length, a, b, { axis = 'x', at = null, seed = 0 } = {}) {
  const dims = axis === 'x' ? [length, a, b] : axis === 'y' ? [a, length, b] : [a, b, length];
  const off = seed ? [(seed * 7.31) % 9, (seed * 3.17) % 5] : [0, 0];
  return box(dims[0], dims[1], dims[2], { grain: axis, at, offset: off });
}

/** Move / rotate a geometry in place and return it. Rotation in radians, applied x then y then z, before the move. */
export function place(geometry, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 } = {}) {
  if (rx) geometry.rotateX(rx);
  if (ry) geometry.rotateY(ry);
  if (rz) geometry.rotateZ(rz);
  if (x || y || z) geometry.translate(x, y, z);
  return geometry;
}

/** Merge several geometries into one draw call. Keeps only position / normal / uv. */
export function merge(geometries) {
  const list = geometries.filter(Boolean).map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    if (!out.attributes.normal) out.computeVertexNormals();
    if (!out.attributes.uv) projectUV(out);
    for (const name of Object.keys(out.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') out.deleteAttribute(name);
    }
    return out;
  });
  if (list.length === 0) return new THREE.BufferGeometry();
  return list.length === 1 ? list[0] : mergeGeometries(list, false);
}

/** Mesh with shadows on by default. Accepts one geometry or a list (merged). */
export function mesh(geometry, material, { cast = true, receive = true, name = '' } = {}) {
  const m = new THREE.Mesh(Array.isArray(geometry) ? merge(geometry) : geometry, material);
  m.castShadow = cast;
  m.receiveShadow = receive;
  m.name = name;
  return m;
}

/**
 * Flat-topped prism from a ground outline: points are [x, z] pairs (feet), top at y = height, bottom at y = base.
 * Used for slabs, stones, beds. UVs in feet (top face uses x,z).
 */
export function prism(points, height, { base = 0, bevel = 0 } = {}) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: height - base - bevel,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: bevel > 0 ? 2 : 0,
    curveSegments: 4,
  });
  g.rotateX(-Math.PI / 2); // shape XY -> ground XZ, extrusion goes up
  g.translate(0, base, 0);
  return projectUV(g);
}

/** Flat polygon lying on the ground at height y (single-sided, facing up). points: [x, z] pairs. */
export function flatPolygon(points, y = 0) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(shape, 4);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return projectUV(g);
}

/** Cylinder standing on y=0 (or at:[x,y,z] for its base centre) with feet UVs. */
export function cylinder(radiusTop, radiusBottom, height, { segments = 16, at = null, open = false } = {}) {
  const g = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, open);
  g.translate(0, height / 2, 0);
  if (at) g.translate(at[0], at[1], at[2]);
  // wrap UVs in feet: U around the circumference, V up
  const uv = g.attributes.uv, pos = g.attributes.position, nor = g.attributes.normal;
  const circ = Math.PI * (radiusTop + radiusBottom);
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(nor.getY(i)) > 0.9) uv.setXY(i, pos.getX(i), pos.getZ(i));
    else uv.setXY(i, uv.getX(i) * circ, pos.getY(i));
  }
  return g;
}

// ------------------------------------------------------------------ hand-built geometry
// Three small collectors for pieces that are built face by face. All of them fix the winding of each
// face for you, so the corners can be given in either direction.

/**
 * Triangle soup with flat shading (normals are computed, no UVs: call projectUV on the result).
 * Every face is turned to look away from `ref` (a point inside the solid) or, with dir = true,
 * to look along `ref` (a direction).
 */
export function soup() {
  const pos = [];
  const tri = (a, b, c, ref, dir = false) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const rx = dir ? ref[0] : (a[0] + b[0] + c[0]) / 3 - ref[0];
    const ry = dir ? ref[1] : (a[1] + b[1] + c[1]) / 3 - ref[1];
    const rz = dir ? ref[2] : (a[2] + b[2] + c[2]) / 3 - ref[2];
    if (nx * rx + ny * ry + nz * rz < 0) pos.push(...a, ...c, ...b); else pos.push(...a, ...b, ...c);
  };
  const face = (pts, ref, dir = false) => { for (let i = 1; i < pts.length - 1; i++) tri(pts[0], pts[i], pts[i + 1], ref, dir); };
  return {
    tri, face,
    get empty() { return pos.length === 0; },
    geometry() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return g;
    },
  };
}

/**
 * A board with its four long edges eased (chamfered by `c` feet) so they catch the light and
 * neighbouring boards show a V-groove. Same arguments as board(), centred on `at`.
 */
export function easedBoard(length, a, b, { axis = 'x', at = [0, 0, 0], seed = 0, c = 0.015 } = {}) {
  const ha = a / 2, hb = b / 2, hl = length / 2;
  c = Math.min(c, ha * 0.45, hb * 0.45);
  const ring = [[-ha + c, -hb], [ha - c, -hb], [ha, -hb + c], [ha, hb - c], [ha - c, hb], [-ha + c, hb], [-ha, hb - c], [-ha, -hb + c]];
  const map = axis === 'x' ? (l, p, q) => [l, p, q] : axis === 'y' ? (l, p, q) => [p, l, q] : (l, p, q) => [p, q, l];
  const s = soup();
  const lo = ring.map(([p, q]) => map(-hl, p, q)), hi = ring.map(([p, q]) => map(hl, p, q));
  const mid = [0, 0, 0];
  for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; s.face([lo[i], lo[j], hi[j], hi[i]], mid); }
  s.face(lo, mid); s.face(hi, mid);
  const g = s.geometry();
  projectUV(g, { grain: axis, offset: seed ? [(seed * 7.31) % 9, (seed * 3.17) % 5] : [0, 0] });
  g.translate(at[0], at[1], at[2]);
  return g;
}

/**
 * Collects flat-shaded triangles with UVs given per corner (in feet). Every face takes a "hint"
 * normal; the winding is fixed to agree with it. `withUv1` adds a second UV set (uv1).
 */
export class TriBuf {
  constructor(withUv1 = false) { this.p = []; this.n = []; this.u = []; this.u1 = withUv1 ? [] : null; }
  tri(a, b, c, hint, ua = [0, 0], ub = [0, 0], uc = [0, 0], va, vb, vc) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-10) return;
    nx /= len; ny /= len; nz /= len;
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      nx = -nx; ny = -ny; nz = -nz;
      let t = b; b = c; c = t;
      t = ub; ub = uc; uc = t;
      t = vb; vb = vc; vc = t;
    }
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.u.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    if (this.u1) this.u1.push(va[0], va[1], vb[0], vb[1], vc[0], vc[1]);
  }
  quad(a, b, c, d, hint, ua, ub, uc, ud, va, vb, vc, vd) {
    this.tri(a, b, c, hint, ua, ub, uc, va, vb, vc);
    this.tri(a, c, d, hint, ua, uc, ud, va, vc, vd);
  }
  /** Convex polygon as a fan. */
  poly(pts, hint, uvs) {
    for (let i = 1; i < pts.length - 1; i++) this.tri(pts[0], pts[i], pts[i + 1], hint, uvs[0], uvs[i], uvs[i + 1]);
  }
  get triangles() { return this.p.length / 9; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    if (this.u1) g.setAttribute('uv1', new THREE.Float32BufferAttribute(this.u1, 2));
    return g;
  }
}

/** Collects flat quads (position, normal and an optional colour per quad; no UVs) into one geometry. */
export class QuadBuf {
  constructor() { this.pos = []; this.nor = []; this.col = []; }
  /** a,b,c,d go round the quad; `hint` is any vector on the visible side (it sets the winding). */
  quad(a, b, c, d, hint, color = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    let order = [0, 1, 2, 0, 2, 3];
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { nx = -nx; ny = -ny; nz = -nz; order = [0, 2, 1, 0, 3, 2]; }
    const corners = [a, b, c, d], perCorner = color && Array.isArray(color[0]);
    for (const i of order) {
      const p = corners[i];
      this.pos.push(p[0], p[1], p[2]); this.nor.push(nx, ny, nz);
      if (color) { const k = perCorner ? color[i] : color; this.col.push(k[0], k[1], k[2]); }
    }
  }
  /** A vertical strip along a closed outline, from y1 down to y0, facing in (toward the centre) or out. `low`: colour at the bottom edge. */
  strip(points, y1, y0, facing, color = null, low = null) {
    for (let i = 0; i < points.length; i++) {
      const [ax, az] = points[i], [bx, bz] = points[(i + 1) % points.length];
      if (Math.hypot(bx - ax, bz - az) < 1e-4) continue;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, s = facing === 'in' ? -1 : 1;
      this.quad([ax, y1, az], [bx, y1, bz], [bx, y0, bz], [ax, y0, az], [mx * s, 0, mz * s], low ? [color, color, low, low] : color);
    }
  }
  /** A flat polygon at height y, facing up (triangulated; the outline may be any simple polygon). */
  flat(points, y, color = null, holes = []) {
    const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const h of holes) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
    const g = new THREE.ShapeGeometry(shape).toNonIndexed();
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { this.pos.push(p.getX(i), y, -p.getY(i)); this.nor.push(0, 1, 0); if (color) this.col.push(color[0], color[1], color[2]); }
    g.dispose();
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    if (this.col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

/** Degrees -> radians. */
export const rad = (deg) => (deg * Math.PI) / 180;

/**
 * Dispose everything an object owns: every geometry under it, the instance buffers of instanced meshes,
 * and the materials (with their textures) that are marked `userData.owned`. Shared materials are left alone.
 */
export function disposeObject(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    // an instanced (or batched / skinned) mesh has buffers of its own beside its geometry
    if (typeof o.dispose === 'function') o.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.userData && m.userData.owned) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap', 'alphaMap', 'emissiveMap']) {
          if (m[key] && m[key].userData && m[key].userData.owned) m[key].dispose();
        }
        m.dispose();
      }
    }
  });
}
