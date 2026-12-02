// Boulders: natural rocks set into the mulch beds. All boulders are drawn with one instanced mesh per variant.
// The shapes are CC0 photo-scanned rocks (public/assets/models/boulder_a|b|c.glb: Y up, origin at the base centre,
// largest horizontal dimension 1.0). If a model is missing, a seeded procedural rock stands in.
import * as THREE from 'three';

const VARIANTS = ['a', 'b', 'c'];
const DEG = Math.PI / 180;
const NOMINAL = 2.2; // feet: the size the stand-in rock's texture scale is worked out for
// Per-variant adjustments to the scanned rocks (as a fraction of the boulder's size / a colour multiplier):
//   sink: set the rock this much deeper, so an undercut edge does not look as if it hovers
//   tint: warm a grey scan toward the buff sandstone of the other two, so all boulders read as the same stone
const SCAN = {
  a: { sink: 0.045, tint: null },
  b: { sink: 0, tint: null },
  c: { sink: 0.01, tint: '#ffe8c6' },
};

/** Stand-in rock: a ball cut by a few random flat planes, lumpy, flattened, with its base a little underground. */
function proceduralRock(variant, ctx) {
  const r = ctx.rng(17.3 + VARIANTS.indexOf(variant) * 101.9);
  const g = new THREE.IcosahedronGeometry(0.5, 4);
  const pos = g.attributes.position;
  const cuts = [];
  for (let i = 0; i < 9; i++) {
    const v = new THREE.Vector3(r() * 2 - 1, (r() * 2 - 1) * 0.8 + 0.25, r() * 2 - 1).normalize();
    cuts.push({ n: v, d: 0.3 + r() * 0.16 });
  }
  cuts.push({ n: new THREE.Vector3(0, -1, 0), d: 0.2 }); // a broad flat base to sit on
  const f = [1.7 + r() * 1.5, 2.3 + r() * 1.5, 2.9 + r() * 1.5], ph = [r() * 6, r() * 6, r() * 6];
  const squash = 0.55 + r() * 0.2, stretch = 0.72 + r() * 0.2;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    for (const c of cuts) { const over = v.dot(c.n) - c.d; if (over > 0) v.addScaledVector(c.n, -over * 0.92); }
    const lump = 1 + 0.07 * Math.sin(v.x * f[0] * 4 + ph[0]) * Math.sin(v.y * f[1] * 4 + ph[1]) + 0.05 * Math.sin(v.z * f[2] * 5 + ph[2] + v.x * 3);
    v.multiplyScalar(lump);
    v.y *= squash; v.z *= stretch;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // sit it on the ground: lowest tenth of its height buried, and normalise the largest horizontal size to 1
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
  g.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y - sy * 0.07, -(bb.min.z + bb.max.z) / 2);
  g.scale(1 / Math.max(sx, sz), 1 / Math.max(sx, sz), 1 / Math.max(sx, sz));
  // smooth shading: the icosphere has separate corners per face, so give every corner the direction-averaged normal
  g.computeVertexNormals();
  const key = (i) => `${Math.round(pos.getX(i) * 2000)},${Math.round(pos.getY(i) * 2000)},${Math.round(pos.getZ(i) * 2000)}`;
  const sums = new Map();
  const nor = g.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const k = key(i), s = sums.get(k) || [0, 0, 0];
    s[0] += nor.getX(i); s[1] += nor.getY(i); s[2] += nor.getZ(i);
    sums.set(k, s);
  }
  for (let i = 0; i < pos.count; i++) {
    const s = sums.get(key(i)), l = Math.hypot(s[0], s[1], s[2]) || 1;
    nor.setXYZ(i, s[0] / l, s[1] / l, s[2] / l);
  }
  // texture: feet UVs worked out at a typical boulder size; each face is projected whole along its own main axis
  const uv = new Float32Array(pos.count * 2);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    A.fromBufferAttribute(pos, i); B.fromBufferAttribute(pos, i + 1); C.fromBufferAttribute(pos, i + 2);
    N.subVectors(B, A).cross(C.clone().sub(A));
    const ax = Math.abs(N.x), ay = Math.abs(N.y), az = Math.abs(N.z);
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i + k) * NOMINAL, y = pos.getY(i + k) * NOMINAL, z = pos.getZ(i + k) * NOMINAL;
      if (ay >= ax && ay >= az) { uv[(i + k) * 2] = x; uv[(i + k) * 2 + 1] = z; }
      else if (ax >= az) { uv[(i + k) * 2] = z + 1.7; uv[(i + k) * 2 + 1] = y; }
      else { uv[(i + k) * 2] = x + 3.1; uv[(i + k) * 2 + 1] = y; }
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

const variantOf = (p) => (VARIANTS.includes(p.variant) ? p.variant : 'a');

export default {
  type: 'boulder',
  label: 'Boulder',
  category: 'garden',
  defaults: { size: 2, variant: 'a' },
  fields: [
    { key: 'size', label: 'Size across', unit: 'ft', min: 0.5, max: 6, step: 0.1 },
    {
      key: 'variant', label: 'Shape', type: 'select', options: [
        { value: 'a', label: 'Low and wide' },
        { value: 'b', label: 'Rounded' },
        { value: 'c', label: 'Tall and chunky' },
      ],
    },
  ],
  coversGround: false,
  solid: false, // the collider below is used instead of the whole footprint
  footprint(p) { return { kind: 'circle', radius: p.size * 0.45 }; },
  colliders(p) { return [{ kind: 'circle', x: 0, z: 0, radius: 0.4 * p.size }]; },

  async buildBatch(pieces, ctx) {
    const group = new THREE.Group();
    group.name = 'boulders';
    const used = VARIANTS.filter((v) => pieces.some((p) => variantOf(p) === v));
    const models = await Promise.all(used.map((v) => ctx.loadModel(`boulder_${v}`).catch(() => null)));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);
    used.forEach((variant, vi) => {
      const list = pieces.filter((p) => variantOf(p) === variant);
      let geometry = null, material = null, sink = 0;
      const base = new THREE.Matrix4();
      const scene = models[vi];
      if (scene) {
        scene.updateMatrixWorld(true);
        let src = null;
        scene.traverse((o) => { if (!src && o.isMesh && o.geometry) src = o; });
        if (src) {
          geometry = src.geometry.clone();     // the model is shared and cached: each batch owns a copy (the world disposes it on rebuild)
          material = src.material;
          base.copy(src.matrixWorld);
          sink = SCAN[variant].sink;
          if (SCAN[variant].tint && material && material.color) {
            material = material.clone();              // shares the scan's textures; only the colour differs
            material.color.multiply(new THREE.Color(SCAN[variant].tint));
            material.userData = { owned: true };
          }
        }
      }
      if (!geometry) {
        geometry = proceduralRock(variant, ctx);
        material = ctx.mat('rock');
      }
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      mesh.name = `boulders-${variant}`;
      list.forEach((p, i) => {
        const w = p.world || { x: p.x ?? 0, z: p.z ?? 0, rot: p.rot ?? 0 };
        const size = Math.max(0.1, Number(p.size) || 2);
        q.setFromAxisAngle(yAxis, (w.rot || 0) * DEG);
        m.compose(t.set(w.x, (p.baseHeight ?? 0) - sink * size, w.z), q, s.set(size, size, size)).multiply(base);
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    });
    return group;
  },
};
