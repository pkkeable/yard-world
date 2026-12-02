// Sun lounger: a low slatted wooden frame with a raised back and a cushion. Feet toward +z at rot 0.
// All loungers are drawn with two instanced meshes (frames, cushions) per cushion colour.
import * as THREE from 'three';

const WIDTH = 2.3, LENGTH = 6.6;
const SEAT = 1.0;            // top of the slats
const HINGE = -0.9;          // z where the back starts to rise
const BACK = 2.35, LEAN = 0.62; // length of the back and its angle from flat (radians)

function frameGeometry(geo) {
  const parts = [];
  let seed = 3;
  const T = 0.09;
  const z0 = -LENGTH / 2, z1 = LENGTH / 2;
  // side rails and legs
  for (const x of [-WIDTH / 2 + 0.07, WIDTH / 2 - 0.07]) {
    parts.push(geo.board(LENGTH - 0.1, T, 0.3, { axis: 'z', at: [x, SEAT - 0.21, 0], seed: ++seed }));
    for (const z of [z0 + 0.5, z1 - 0.6]) parts.push(geo.board(SEAT - 0.3, 0.2, 0.2, { axis: 'y', at: [x, (SEAT - 0.3) / 2, z], seed: ++seed }));
  }
  for (const z of [z0 + 0.5, z1 - 0.6]) parts.push(geo.board(WIDTH - 0.3, 0.16, T, { axis: 'x', at: [0, SEAT - 0.36, z], seed: ++seed }));
  // flat slats from the hinge to the foot
  const n = 11;
  for (let i = 0; i < n; i++) {
    const z = HINGE + 0.17 + ((z1 - 0.12 - HINGE - 0.17) * i) / (n - 1);
    parts.push(geo.board(WIDTH - 0.04, 0.06, 0.28, { axis: 'x', at: [0, SEAT - 0.03, z], seed: ++seed }));
  }
  // the raised back: slats on two short rails, and a prop behind
  const cos = Math.cos(LEAN), sin = Math.sin(LEAN);
  const onBack = (g, d, lift = 0) => { g.rotateX(LEAN); g.translate(0, SEAT - 0.03 + sin * d + cos * lift, HINGE - cos * d + sin * lift); parts.push(g); };
  for (let i = 0; i < 7; i++) onBack(geo.board(WIDTH - 0.04, 0.06, 0.28, { axis: 'x', seed: ++seed }), 0.16 + (BACK - 0.3) * (i / 6));
  for (const x of [-WIDTH / 2 + 0.3, WIDTH / 2 - 0.3]) {
    const g = geo.board(BACK, 0.1, 0.12, { axis: 'z', seed: ++seed });
    g.translate(x, 0, 0);
    onBack(g, BACK / 2, -0.09);
  }
  const prop = geo.board(1.25, 0.1, 0.1, { axis: 'y', seed: ++seed });
  prop.rotateX(-0.35);
  prop.translate(0, SEAT - 0.3 + 0.55, HINGE - cos * BACK * 0.72 + 0.1);
  parts.push(prop);
  return geo.merge(parts);
}

function cushionGeometry(geo) {
  const cos = Math.cos(LEAN), sin = Math.sin(LEAN), TH = 0.3, w = WIDTH - 0.22;
  const flat = geo.box(w, TH, LENGTH / 2 - HINGE - 0.2, { at: [0, SEAT + TH / 2, (HINGE + LENGTH / 2 - 0.2) / 2 + 0.06] });
  const back = geo.box(w, TH, BACK - 0.1);
  back.rotateX(LEAN);
  back.translate(0, SEAT + sin * (BACK / 2) + cos * (TH / 2), HINGE - cos * (BACK / 2) + sin * (TH / 2));
  return geo.merge([flat, back]);
}

let shared = null;

export default {
  type: 'sun_lounger',
  label: 'Sun lounger',
  category: 'furniture',
  directional: true,
  defaults: { color: '#ece8df' },
  fields: [{ key: 'color', label: 'Cushion colour', type: 'color' }],
  coversGround: false,
  footprint() { return { kind: 'rect', width: WIDTH, depth: LENGTH }; },
  colliders() { return [{ kind: 'circle', x: 0, z: -1.4, radius: 1.1 }, { kind: 'circle', x: 0, z: 1.4, radius: 1.1 }]; },
  buildBatch(pieces, ctx) {
    const { geo, mat } = ctx;
    if (!shared) shared = { frame: frameGeometry(geo), cushion: cushionGeometry(geo) };
    const group = new THREE.Group();
    const byColor = new Map();
    for (const p of pieces) { const key = p.color || '#ece8df'; if (!byColor.has(key)) byColor.set(key, []); byColor.get(key).push(p); }
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
    for (const [color, list] of byColor) {
      // each batch owns its geometry copies (the world disposes them on rebuild)
      const frames = new THREE.InstancedMesh(shared.frame.clone(), mat('wood_cedar'), list.length);
      const cushions = new THREE.InstancedMesh(shared.cushion.clone(), mat('painted_wall', { color }), list.length);
      list.forEach((p, i) => {
        q.setFromAxisAngle(up, (p.world.rot * Math.PI) / 180);
        pos.set(p.world.x, p.baseHeight ?? 0, p.world.z);
        const m = new THREE.Matrix4().compose(pos, q, one);
        frames.setMatrixAt(i, m); cushions.setMatrixAt(i, m);
      });
      for (const mesh of [frames, cushions]) { mesh.castShadow = true; mesh.receiveShadow = true; mesh.computeBoundingSphere(); group.add(mesh); }
      frames.name = 'sun-lounger-frames'; cushions.name = 'sun-lounger-cushions';
    }
    return group;
  },
};
