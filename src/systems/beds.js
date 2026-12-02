// Mulch beds. Each bed in a layout is a closed outline of control points:
//   { "id": "bed-back", "material": "mulch_black", "edging": true, "points": [[x, z], [x, z, "corner"], ...] }
// Plain points are joined by a smooth curve; "corner" points stay sharp, and the stretch between two
// corner points is a straight line (used along fences and the house, where no edging is drawn).
// All beds are drawn with two meshes in total: the mulch and the edging.
import * as THREE from 'three';
import { smoothOutline, outlineSegments, pointInPolygon } from '../layout/shapes.js';

const MULCH_Y = 0.09;      // feet above the lawn
const EDGE_H = 0.2;        // edging height
const EDGE_W = 0.3;        // edging width

export class Beds {
  constructor(ctx) {
    this.ctx = ctx;
    this.object = new THREE.Group();
    this.object.name = 'beds';
  }

  rebuild(beds) {
    const { geo, mat } = this.ctx;
    for (const child of [...this.object.children]) { this.object.remove(child); geo.disposeObject(child); }
    const valid = (beds || []).filter((b) => Array.isArray(b.points) && b.points.length >= 3);
    if (!valid.length) return;
    const outlines = valid.map((b) => smoothOutline(b.points, 0.35));
    const byMaterial = new Map();
    const edging = [];
    valid.forEach((bed, i) => {
      // tiny height steps keep overlapping beds from flickering
      const g = geo.flatPolygon(outlines[i], MULCH_Y + i * 0.004);
      const name = bed.material || 'mulch_black';
      if (!byMaterial.has(name)) byMaterial.set(name, []);
      byMaterial.get(name).push(g);
      if (bed.edging === false) return;
      // edging on curved stretches only, and not where the edge runs inside another bed
      let run = [];
      const flush = () => { if (run.length >= 2) edging.push(curb(run, geo)); run = []; };
      for (const seg of outlineSegments(bed.points, 0.35)) {
        if (seg.straight) { flush(); continue; }
        for (const p of seg.points) {
          const hidden = outlines.some((o, j) => j !== i && pointInPolygon(p[0], p[1], o));
          if (hidden) flush();
          else if (!run.length || run[run.length - 1][0] !== p[0] || run[run.length - 1][1] !== p[1]) run.push(p);
        }
      }
      flush();
    });
    for (const [name, list] of byMaterial) {
      const m = geo.mesh(list, mat(name), { cast: false, receive: true, name: `mulch:${name}` });
      this.object.add(m);
    }
    if (edging.length) {
      this.object.add(geo.mesh(edging, mat('concrete_precast', { color: '#77756f' }), { cast: true, receive: true, name: 'bed-edging' }));
    }
  }
}

/** A low kerb following a polyline: [[x, z], ...] -> geometry with top and two sides. */
function curb(line, geo) {
  const pos = [], idx = [];
  const n = line.length;
  for (let i = 0; i < n; i++) {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len; tz /= len;
    const nx = -tz * (EDGE_W / 2), nz = tx * (EDGE_W / 2);
    const [x, z] = line[i];
    // four corners of the cross-section: outer-bottom, outer-top, inner-top, inner-bottom
    pos.push(x + nx, 0, z + nz, x + nx * 0.8, EDGE_H, z + nz * 0.8, x - nx * 0.8, EDGE_H, z - nz * 0.8, x - nx, 0, z - nz);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = i * 4, b = (i + 1) * 4;
    for (let k = 0; k < 3; k++) idx.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g = g.toNonIndexed();
  g.computeVertexNormals();
  // triangles were wound for one side; make sure the top faces up
  const nrm = g.attributes.normal;
  let up = 0;
  for (let i = 0; i < nrm.count; i++) up += nrm.getY(i);
  if (up < 0) {
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
    g.computeVertexNormals();
  }
  return geo.projectUV(g);
}
