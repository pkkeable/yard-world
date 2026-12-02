// 2D ground-plan maths (feet): where things are, their outlines, and hit tests.
// Everything here is pure data in / data out: no three.js, no DOM. Node scripts can use it.
//
// Ground plan axes: x to the right, z toward the back fence. Angles are degrees,
// counter-clockwise seen from above (same as three.js rotation.y).

const DEG = Math.PI / 180;

/** Rotate a local [x, z] offset by `rot` degrees (three.js rotation.y convention). */
export function rotate([x, z], rot) {
  if (!rot) return [x, z];
  const c = Math.cos(rot * DEG), s = Math.sin(rot * DEG);
  return [x * c + z * s, -x * s + z * c];
}

/**
 * World position of a layout item, following its "parent" chain.
 * Returns { x, z, rot } in yard coordinates. `byId` is a Map of every item by id.
 */
export function resolveWorld(item, byId, depth = 0) {
  const local = { x: item.x ?? 0, z: item.z ?? 0, rot: item.rot ?? 0 };
  if (!item.parent || depth > 8) return local;
  const parent = byId.get(item.parent);
  if (!parent || parent === item) return local;
  const pw = resolveWorld(parent, byId, depth + 1);
  const [dx, dz] = rotate([local.x, local.z], pw.rot);
  return { x: pw.x + dx, z: pw.z + dz, rot: pw.rot + local.rot };
}

/**
 * A footprint is the outline of a thing on the ground, in its own local frame (centred on its x,z):
 *   { kind: 'rect', width, depth }            width along local x, depth along local z
 *   { kind: 'circle', radius }
 *   { kind: 'polygon', points: [[x, z], ...] }
 * Optional cx, cz shift the shape from the item's origin.
 */
export function footprintPolygon(fp, world = { x: 0, z: 0, rot: 0 }, segments = 28) {
  let pts;
  const cx = fp.cx ?? 0, cz = fp.cz ?? 0;
  if (fp.kind === 'circle') {
    pts = [];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * fp.radius, cz + Math.sin(a) * fp.radius]);
    }
  } else if (fp.kind === 'polygon') {
    pts = fp.points.map(([x, z]) => [x + cx, z + cz]);
  } else {
    const hw = (fp.width ?? 1) / 2, hd = (fp.depth ?? 1) / 2;
    pts = [[cx - hw, cz - hd], [cx + hw, cz - hd], [cx + hw, cz + hd], [cx - hw, cz + hd]];
  }
  return pts.map((p) => {
    const [x, z] = rotate(p, world.rot);
    return [x + world.x, z + world.z];
  });
}

/** Is world point (x, z) inside the polygon? points: [[x, z], ...] */
export function pointInPolygon(x, z, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i], [xj, zj] = points[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Signed area (positive or negative by winding) and absolute area in square feet. */
export function polygonArea(points) {
  let a = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) a += points[j][0] * points[i][1] - points[i][0] * points[j][1];
  return a / 2;
}

/** Bounding box of a polygon: { minX, maxX, minZ, maxZ }. */
export function polygonBounds(points) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

/** Closest point on segment a-b to p. Returns { x, z, t, dist }. */
export function closestOnSegment(p, a, b) {
  const abx = b[0] - a[0], abz = b[1] - a[1];
  const len2 = abx * abx + abz * abz;
  let t = len2 > 0 ? ((p[0] - a[0]) * abx + (p[1] - a[1]) * abz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = a[0] + abx * t, z = a[1] + abz * t;
  return { x, z, t, dist: Math.hypot(p[0] - x, p[1] - z) };
}

// ------------------------------------------------------------------ bed outlines

const isCorner = (pt) => pt[2] === 'corner' || pt[2] === true;

function catmull(p0, p1, p2, p3, t) {
  // centripetal Catmull-Rom (Barry-Goldman), returns the point between p1 and p2
  const d = (a, b) => Math.max(1e-4, Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5));
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const lerp = (a, b, ta, tb) => {
    const w = (tt - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
  };
  const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/**
 * Smooth closed outline through a bed's control points.
 *   points: [[x, z], [x, z, "corner"], ...]  (closed loop; the last point joins the first)
 * Plain points are joined by a smooth curve. A "corner" point keeps a sharp corner, and the
 * stretch between two neighbouring corner points is a straight line (use these along fences and walls).
 * Returns a polyline [[x, z], ...] sampled roughly every `step` feet (no repeated end point).
 */
export function smoothOutline(points, step = 0.4) {
  const n = points.length;
  if (n < 3) return points.map(([x, z]) => [x, z]);
  const out = [];
  for (let i = 0; i < n; i++) {
    const p1 = points[i], p2 = points[(i + 1) % n];
    out.push([p1[0], p1[1]]);
    if (isCorner(p1) && isCorner(p2)) continue; // straight edge
    const prev = points[(i - 1 + n) % n], next = points[(i + 2) % n];
    const p0 = isCorner(p1) ? [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]] : prev;
    const p3 = isCorner(p2) ? [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]] : next;
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const count = Math.max(2, Math.min(40, Math.ceil(len / step)));
    for (let k = 1; k < count; k++) out.push(catmull(p0, p1, p2, p3, k / count));
  }
  return out;
}

/** Distance from point to a closed polyline, with the index of the nearest segment. */
export function nearestOnOutline(p, points) {
  let best = { dist: Infinity, index: -1, x: 0, z: 0 };
  for (let i = 0; i < points.length; i++) {
    const c = closestOnSegment(p, points[i], points[(i + 1) % points.length]);
    if (c.dist < best.dist) best = { dist: c.dist, index: i, x: c.x, z: c.z };
  }
  return best;
}

/** Feet as a friendly string: 12.5 -> 12' 6" */
export function feetInches(ft) {
  const sign = ft < 0 ? '-' : '';
  const total = Math.round(Math.abs(ft) * 12);
  const f = Math.floor(total / 12), i = total % 12;
  return i === 0 ? `${sign}${f}'` : `${sign}${f}' ${i}"`;
}

/**
 * Like smoothOutline, but split per control-point stretch:
 *   [{ points: [[x, z], ...] (start to end inclusive), straight: true when it joins two "corner" points }]
 * Beds use this to put edging only on the curved (lawn-facing) stretches.
 */
export function outlineSegments(points, step = 0.4) {
  const n = points.length;
  const out = [];
  if (n < 3) return out;
  for (let i = 0; i < n; i++) {
    const p1 = points[i], p2 = points[(i + 1) % n];
    const straight = isCorner(p1) && isCorner(p2);
    const pts = [[p1[0], p1[1]]];
    if (!straight) {
      const prev = points[(i - 1 + n) % n], next = points[(i + 2) % n];
      const p0 = isCorner(p1) ? [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]] : prev;
      const p3 = isCorner(p2) ? [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]] : next;
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const count = Math.max(2, Math.min(40, Math.ceil(len / step)));
      for (let k = 1; k < count; k++) pts.push(catmull(p0, p1, p2, p3, k / count));
    }
    pts.push([p2[0], p2[1]]);
    out.push({ points: pts, straight, index: i });
  }
  return out;
}
