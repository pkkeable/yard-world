// What you see over the fences: made-up neighbouring houses and a few distant trees. None of it
// is in the layout and none of it is editable. It is placed by rule from the yard's size, and kept
// simple and cheap (3 draw calls) because it is only ever seen above the fences from inside the yard.
import * as THREE from 'three';
import { modelPlant } from '../plants/util.js';

export class Surroundings {
  constructor(ctx) {
    this.ctx = ctx;
    this.object = new THREE.Group();
    this.object.name = 'surroundings';
  }

  rebuild(yard) {
    const { geo, mat } = this.ctx;
    for (const c of [...this.object.children]) { this.object.remove(c); if (c.name === 'neighbour-trees') c.dispose?.(); else geo.disposeObject(c); } // the tree picture is shared: keep it
    const W = yard.width, D = yard.depth;
    const walls = [], roofs = [];
    // neighbour houses: hip-roofed boxes set back from each side fence
    const house = (x0, x1, z0, z1, wallH = 9, pitch = 0.42) => {
      const w = x1 - x0, d = z1 - z0;
      walls.push(geo.box(w, wallH, d, { at: [(x0 + x1) / 2, wallH / 2, (z0 + z1) / 2] }));
      roofs.push(hipRoof(x0 - 1.2, x1 + 1.2, z0 - 1.2, z1 + 1.2, wallH, pitch, geo));
    };
    // one house either side, set back from the side fences, and a row of houses across the lane behind
    const r = this.ctx.rng(W * 31 + D * 7 + 5);
    const side = (sign) => {
      const gap = 10 + r() * 6, w = 34 + r() * 10, front = -34 - r() * 10, back = 2 + r() * 8;
      const near = sign < 0 ? -gap : W + gap;
      house(Math.min(near, near + sign * w), Math.max(near, near + sign * w), front, back);
    };
    side(-1); side(1);
    for (let x = -46 + r() * 12; x < W + 30; ) {
      const w = 36 + r() * 14, d = 30 + r() * 8, z0 = D + 52 + r() * 10;
      house(x, x + w, z0, z0 + d, 9, 0.4 + r() * 0.1);
      x += w + 16 + r() * 10;
    }
    this.object.add(geo.mesh(walls, mat('siding', { color: '#b9b4aa' }), { cast: false, receive: true, name: 'neighbour-walls' }));
    this.object.add(geo.mesh(roofs, mat('shingles', { color: '#8a8580' }), { cast: false, receive: true, name: 'neighbour-roofs' }));
    // trees beyond the fences: instanced copies of the small tree, seen as distant crowns
    const spots = [];
    for (let z = 16 + r() * 6; z < D; z += 12 + r() * 8) { spots.push([-14 - r() * 16, z, 15 + r() * 9]); spots.push([W + 14 + r() * 16, z, 15 + r() * 9]); }
    for (let x = -24 + r() * 10; x < W + 24; x += 20 + r() * 14) spots.push([x, D + 24 + r() * 16, 18 + r() * 10]);
    const up = new THREE.Vector3(0, 1, 0);
    const matrices = spots.map(([x, z, h]) => new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(up, r() * 6.28), new THREE.Vector3(h, h, h)));
    // far-away trees are drawn as one picture each (a sheet that turns to face the camera), baked from the tree model
    const token = (this._token = (this._token ?? 0) + 1);
    if (!this._tree) {
      // its own picture of the tree (lit differently from the ones in the yard), baked once and kept for every
      // rebuild; only ever seen from the side, so no top-down picture is made
      this._tree = modelPlant(this.ctx, 'serviceberry', { height: 1, alphaTest: 0.24, brightness: 1.5, cardLid: false }).then((made) => {
        for (const p of made.parts) { p.geometry.dispose(); p.material.dispose(); }
        for (const c of made.cards || []) c.depthMaterial?.dispose(); // these trees cast no shadow
        return made.cards || [];
      });
    }
    this._tree.then((cards) => {
      if (token !== this._token) return; // a newer rebuild has taken over
      for (const part of cards) {
        const m = new THREE.InstancedMesh(part.geometry, part.material, spots.length);
        matrices.forEach((mx, i) => m.setMatrixAt(i, mx));
        m.castShadow = false; m.receiveShadow = false;
        m.computeBoundingSphere();
        m.name = 'neighbour-trees';
        this.object.add(m);
      }
    }).catch(() => { /* no tree model: houses only */ });
  }
}

/** A simple hip roof over a rectangle, eaves at height y. */
function hipRoof(x0, x1, z0, z1, y, pitch, geo) {
  const w = x1 - x0, d = z1 - z0, run = Math.min(w, d) / 2, rise = run * pitch;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const along = w >= d; // ridge direction
  const half = (Math.max(w, d) - Math.min(w, d)) / 2;
  const r0 = along ? [cx - half, y + rise, cz] : [cx, y + rise, cz - half];
  const r1 = along ? [cx + half, y + rise, cz] : [cx, y + rise, cz + half];
  const a = [x0, y, z0], b = [x1, y, z0], c = [x1, y, z1], e = [x0, y, z1];
  const tris = along
    ? [[a, r0, r1], [a, r1, b], [b, r1, c], [c, r1, r0], [c, r0, e], [e, r0, a]]
    : [[a, r0, b], [b, r0, r1], [b, r1, c], [c, r1, e], [e, r1, r0], [e, r0, a]];
  const pos = [];
  for (const [p, q, t] of tris) pos.push(...p, ...q, ...t);
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // make every face point up
  const n = g.attributes.normal, P = g.attributes.position.array;
  for (let i = 0; i < n.count; i += 3) if (n.getY(i) < 0) { for (let k = 0; k < 3; k++) { const t = P[(i + 1) * 3 + k]; P[(i + 1) * 3 + k] = P[(i + 2) * 3 + k]; P[(i + 2) * 3 + k] = t; } }
  g.computeVertexNormals();
  return geo.projectUV(g);
}
