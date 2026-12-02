// Adirondack chair: slanted slatted seat, tall fan-shaped back with a rounded top, wide flat arms.
// All chairs are drawn with one instanced mesh per colour (normally one draw call for every chair).
// Faces +z at rot 0. The origin is the middle of the chair's footprint on the ground.
import * as THREE from 'three';

const WIDTH = 2.5, DEPTH = 3.0, SHIFT = 0.32; // geometry is shifted forward so the footprint is centred

function chairGeometry(geo) {
  const parts = [];
  let seed = 11;
  const put = (g, { rx = 0, rz = 0, at = [0, 0, 0] } = {}) => { if (rz) g.rotateZ(rz); if (rx) g.rotateX(rx); g.translate(at[0], at[1], at[2] + SHIFT); parts.push(g); };
  const T = 0.075;                      // board thickness (7/8 in)
  // side stringers: from under the front of the seat down to the ground at the back
  const front = [0.95, 1.12], back = [-1.55, 0.2];        // [z, y] of the stringer's top edge
  const sLen = Math.hypot(front[0] - back[0], front[1] - back[1]);
  const sAng = Math.atan2(front[1] - back[1], front[0] - back[0]);
  for (const x of [-0.8, 0.8]) {
    const g = geo.board(sLen, T, 0.42, { axis: 'z', seed: ++seed });
    g.rotateX(-sAng);
    g.translate(x, (front[1] + back[1]) / 2 - 0.2, (front[0] + back[0]) / 2 + SHIFT);
    parts.push(g);
  }
  // seat slats across the stringers, following the slope, with a rolled front
  const slats = 6;
  for (let i = 0; i < slats; i++) {
    const t = i / (slats - 1);
    const z = 0.92 - t * 1.42, y = 1.14 - t * 0.5;
    put(geo.board(1.76, T, 0.25, { axis: 'x', seed: ++seed }), { rx: -sAng * 0.95, at: [0, y, z] });
  }
  put(geo.board(1.76, 0.22, T, { axis: 'x', seed: ++seed }), { at: [0, 1.04, 1.05] }); // front apron
  // front legs up to the arms
  for (const x of [-0.93, 0.93]) put(geo.board(1.74, 0.3, T, { axis: 'y', seed: ++seed }), { at: [x, 0.87, 0.9] });
  // arms: wide flat boards, with a small bracket under each
  for (const x of [-1.02, 1.02]) {
    put(geo.board(2.35, 0.46, T, { axis: 'z', seed: ++seed }), { at: [x, 1.78, -0.1] });
    put(geo.board(0.5, T, 0.2, { axis: 'z', seed: ++seed }), { rx: 0.7, at: [x * 0.93, 1.56, 0.62] });
  }
  // back: seven slats fanned out and leaning back, taller in the middle for the rounded top
  const recline = -0.42;                 // radians from vertical
  const baseY = 0.62, baseZ = -0.52;
  for (let i = -3; i <= 3; i++) {
    const len = 2.72 - 0.075 * i * i;
    const g = geo.board(len, 0.25, 0.065, { axis: 'y', seed: ++seed });
    g.translate(0, len / 2, 0);
    g.rotateZ(-i * 0.035);
    g.translate(i * 0.262, 0, 0);
    g.rotateX(recline);
    g.translate(0, baseY, baseZ + SHIFT);
    parts.push(g);
  }
  // rails behind the back: one low, one at arm height tying the arms together
  const railAt = (h) => [0, baseY + Math.cos(recline) * h, baseZ + Math.sin(recline) * h - 0.07];
  put(geo.board(1.72, 0.22, T, { axis: 'x', seed: ++seed }), { rx: recline, at: railAt(0.25) });
  put(geo.board(2.36, 0.24, T, { axis: 'x', seed: ++seed }), { rx: recline, at: railAt(1.22) });
  put(geo.board(1.3, 0.2, T, { axis: 'x', seed: ++seed }), { rx: recline, at: railAt(2.1) });
  // back legs under the arm rail
  for (const x of [-1.02, 1.02]) put(geo.board(1.72, 0.26, T, { axis: 'y', seed: ++seed }), { rx: -0.12, at: [x, 0.86, -1.12] });
  return geo.merge(parts);
}

let shared = null;

export default {
  type: 'adirondack_chair',
  label: 'Adirondack chair',
  category: 'furniture',
  directional: true,
  defaults: {},
  fields: [{ key: 'color', label: 'Paint colour (leave grey for bare wood)', type: 'color' }],
  coversGround: false,
  footprint() { return { kind: 'rect', width: WIDTH, depth: DEPTH }; },
  colliders() { return [{ kind: 'circle', x: 0, z: 0, radius: 1.05 }]; },
  buildBatch(pieces, ctx) {
    const { geo, mat } = ctx;
    const group = new THREE.Group();
    const byColor = new Map();
    for (const p of pieces) { const key = p.color || ''; if (!byColor.has(key)) byColor.set(key, []); byColor.get(key).push(p); }
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
    for (const [color, list] of byColor) {
      // each batch owns its geometry copy (the world disposes it on rebuild)
      const geometry = (shared || (shared = chairGeometry(geo))).clone();
      const material = color ? mat('siding', { color }) : mat('wood_weathered');
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((p, i) => {
        q.setFromAxisAngle(up, (p.world.rot * Math.PI) / 180);
        pos.set(p.world.x, p.baseHeight ?? 0, p.world.z);
        mesh.setMatrixAt(i, new THREE.Matrix4().compose(pos, q, one));
      });
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.name = 'adirondack-chairs';
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    return group;
  },
};
