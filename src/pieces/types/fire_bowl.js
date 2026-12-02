// Fire bowl: a wide, shallow bowl of thick weathered steel on a low rolled-steel ring.
//   mesh 1  the steel: outside of the bowl, the rim (real plate thickness) and the ring stand   (steel_rust)
//   mesh 2  the inside: sooty bowl wall, a bed of ash and a few charred logs                    (matte, per-vertex colour)
import * as THREE from 'three';

const SEG = 40;          // segments round the bowl
const WALL = 0.05;       // plate thickness, ft (a bit over 1/2 in: reads as heavy steel)
const RUST_TILE = 2.5;   // feet per tile of the steel_rust texture

/**
 * Surface of revolution from a profile of [radius, y] points.
 * The surface faces the right-hand side of the direction of travel along the profile
 * (travel upward -> faces outward; travel inward along a flat top -> faces up).
 * UVs in feet: U round the circumference (a whole number of texture tiles, so there is no seam), V along the profile.
 * colour(radius, y, i) -> [r, g, b] is optional.
 */
function lathe(profile, { segments = SEG, uTiles = 1, tile = RUST_TILE, v0 = 0, colour = null, wobble = null, planar = false } = {}) {
  const n = profile.length;
  const pos = [], nor = [], uv = [], col = [], idx = [];
  const len = [0];
  for (let j = 1; j < n; j++) len.push(len[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]));
  const pn = profile.map((_, j) => {
    const a = profile[Math.max(0, j - 1)], b = profile[Math.min(n - 1, j + 1)];
    const dr = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l];
  });
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    for (let j = 0; j < n; j++) {
      const rad = profile[j][0];
      const y = profile[j][1] + (wobble ? wobble(rad, i % segments, j) : 0);
      pos.push(c * rad, y, s * rad);
      nor.push(c * pn[j][0], pn[j][1], s * pn[j][0]);
      if (planar) uv.push(c * rad, s * rad);
      else uv.push((i / segments) * uTiles * tile, v0 + len[j]);
      if (colour) col.push(...colour(rad, profile[j][1], i % segments, j));
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (colour) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** A charred log: an uneven cylinder from point a to point b. */
function log(a, b, radius, r, sides = 8) {
  const axis = new THREE.Vector3().subVectors(b, a);
  const length = axis.length();
  axis.normalize();
  const side = new THREE.Vector3(0, 1, 0).cross(axis);
  if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
  side.normalize();
  const up = new THREE.Vector3().crossVectors(axis, side).normalize();
  const rings = 5;
  const pos = [], nor = [], col = [], uvs = [], idx = [];
  const bark = [0.075, 0.048, 0.032], char = [0.012, 0.011, 0.01], ashy = [0.2, 0.19, 0.18], heart = [0.3, 0.2, 0.11];
  const burnt = r();                       // where along the log the charring is heaviest
  const p = new THREE.Vector3(), nrm = new THREE.Vector3();
  const lump = Array.from({ length: sides }, () => 0.86 + r() * 0.26);
  for (let k = 0; k <= rings; k++) {
    const t = k / rings;
    const rr = radius * (0.94 + r() * 0.12) * (1 - 0.1 * t);
    const charAmt = Math.max(0, 1 - Math.abs(t - burnt) * 1.6);
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2, cs = Math.cos(ang), sn = Math.sin(ang);
      const rad = rr * lump[s % sides];
      nrm.copy(side).multiplyScalar(cs).addScaledVector(up, sn);
      p.copy(a).addScaledVector(axis, t * length).addScaledVector(nrm, rad);
      pos.push(p.x, p.y, p.z); nor.push(nrm.x, nrm.y, nrm.z); uvs.push(t * length, (s / sides) * radius * 6.28);
      const m = Math.min(1, charAmt * (0.6 + r() * 0.6));
      const dust = nrm.y > 0.3 && r() < 0.3 ? 0.3 : 0;   // ash settles on top
      col.push(
        (bark[0] * (1 - m) + char[0] * m) * (1 - dust) + ashy[0] * dust,
        (bark[1] * (1 - m) + char[1] * m) * (1 - dust) + ashy[1] * dust,
        (bark[2] * (1 - m) + char[2] * m) * (1 - dust) + ashy[2] * dust,
      );
    }
  }
  const w = sides + 1;
  for (let k = 0; k < rings; k++) for (let s = 0; s < sides; s++) {
    const i0 = k * w + s, i1 = i0 + 1, i2 = i0 + w, i3 = i2 + 1;
    idx.push(i0, i1, i2, i1, i3, i2);
  }
  // end caps (cut wood: paler heart on one end, charred on the other)
  for (const end of [0, 1]) {
    const centre = pos.length / 3;
    const c = end ? b : a, dir = end ? 1 : -1;
    const tone = end ? (burnt > 0.5 ? char : heart) : (burnt <= 0.5 ? char : heart);
    pos.push(c.x, c.y, c.z); nor.push(axis.x * dir, axis.y * dir, axis.z * dir); col.push(tone[0], tone[1], tone[2]); uvs.push(0.5, 0.5);
    const base = end * rings * w;
    for (let s = 0; s <= sides; s++) {
      pos.push(pos[(base + s) * 3], pos[(base + s) * 3 + 1], pos[(base + s) * 3 + 2]);
      nor.push(axis.x * dir, axis.y * dir, axis.z * dir);
      col.push(tone[0] * 0.8, tone[1] * 0.8, tone[2] * 0.8);
      uvs.push(0.5 + Math.cos(s) * radius, 0.5 + Math.sin(s) * radius);
    }
    for (let s = 0; s < sides; s++) {
      if (end) idx.push(centre, centre + 1 + s, centre + 2 + s);
      else idx.push(centre, centre + 2 + s, centre + 1 + s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/** A small speckle texture (ash flakes and charcoal bits) painted in code; it multiplies the per-vertex colours. */
function sootTexture(ctx) {
  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d');
    const r = ctx.rng(4242);
    g.fillStyle = '#b9b7b3';
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < 5200; i++) {
      const pale = r() < 0.5;
      const v = Math.floor(pale ? 205 + r() * 50 : 70 + r() * 90);
      const d = i < 90 ? 5 + r() * 6 : 1 + r() * 3.4;       // a few larger charcoal lumps, mostly fine flakes
      g.fillStyle = `rgb(${i < 90 ? 46 : v},${i < 90 ? 44 : v},${i < 90 ? 42 : Math.floor(v * 0.96)})`;
      const x = r() * size, y = r() * size;
      for (const ox of [0, -size]) for (const oy of [0, -size]) g.fillRect(x + ox, y + oy, d, d * (0.6 + r() * 0.8));
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / 1.4, 1 / 1.4);     // one tile covers 1.4 ft
    t.anisotropy = 4;
    t.userData.owned = true;
    return t;
  } catch { return null; }
}

/** Merge indexed geometries that all carry the same attributes. */
function mergeIndexed(list) {
  const names = Object.keys(list[0].attributes);
  const out = new THREE.BufferGeometry();
  const idx = [];
  let base = 0;
  for (const g of list) {
    for (const i of g.index.array) idx.push(i + base);
    base += g.attributes.position.count;
  }
  for (const name of names) {
    const size = list[0].attributes[name].itemSize;
    const arr = new Float32Array(base * size);
    let o = 0;
    for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  out.setIndex(idx);
  for (const g of list) g.dispose();
  return out;
}

export default {
  type: 'fire_bowl',
  label: 'Steel fire bowl',
  category: 'furniture',
  defaults: { diameter: 3, height: 1.4 },
  fields: [
    { key: 'diameter', label: 'Width across', unit: 'ft', min: 1.5, max: 5, step: 0.25 },
    { key: 'height', label: 'Height to the rim', unit: 'ft', min: 0.8, max: 2.5, step: 0.1 },
  ],
  coversGround: false,
  solid: true,
  footprint(p) { return { kind: 'circle', radius: p.diameter / 2 }; },

  build(p, ctx) {
    const { geo, mat } = ctx;
    const a = Math.max(0.5, p.diameter / 2);         // rim radius
    const H = Math.max(0.5, p.height);
    const lipT = 0.03;                               // squared-off edge of the plate at the rim
    const depth = Math.min(0.55 * a, 0.62 * H);      // how deep the bowl is, outside
    const Rs = (a * a + depth * depth) / (2 * depth);  // the bowl is a slice of a sphere of this radius
    const yBottom = H - lipT - depth;                // lowest point of the bowl, outside
    const yc = yBottom + Rs;                         // centre of that sphere
    const Ri = Rs - WALL;
    const outerAt = (rad) => yc - Math.sqrt(Math.max(0, Rs * Rs - rad * rad));
    const innerAt = (rad) => yc - Math.sqrt(Math.max(0, Ri * Ri - rad * rad));
    const innerRadAt = (y) => Math.sqrt(Math.max(0, Ri * Ri - (y - yc) * (y - yc)));
    const uT = Math.max(1, Math.round((2 * Math.PI * a) / RUST_TILE));

    // ------------------------------------------------ steel
    const steel = [];
    const outer = [];
    const rings = 8;
    const tMax = Math.asin(Math.min(1, a / Rs));
    for (let j = 0; j <= rings; j++) {
      const t = (j / rings) * tMax;
      outer.push([Math.max(0.0005, Math.sin(t) * Rs), yc - Math.cos(t) * Rs]);
    }
    steel.push(lathe(outer, { uTiles: uT }));
    const rimIn = innerRadAt(H);
    steel.push(lathe([[a, H - lipT], [a, H]], { uTiles: uT, v0: 3 }));                 // plate edge
    steel.push(lathe([[a, H], [rimIn, H]], { uTiles: uT, v0: 3.1 }));                  // top of the rim
    // ring stand: a rolled band, slightly wider at the ground, tucked up into the bowl.
    // It carries on a little below its own base so it never hovers over a joint between paving stones.
    const rb = a * 0.46, rbFoot = rb + Math.min(0.07, H * 0.05);
    const yContact = outerAt(rb) + 0.03;
    const uB = Math.max(1, Math.round((2 * Math.PI * rb) / RUST_TILE));
    if (yContact > 0.08) {
      steel.push(lathe([[rbFoot, -0.12], [rbFoot, 0], [rb, yContact]], { uTiles: uB, v0: 1.3 }));                           // outside
      steel.push(lathe([[rb - 0.035, yContact], [rbFoot - 0.035, -0.12]], { uTiles: uB, v0: 0.4 }));           // inside
    }
    const steelMesh = geo.mesh(mergeIndexed(steel), mat('steel_rust', { color: '#c9b3a6' }), { name: 'fire-bowl-steel' });

    // ------------------------------------------------ inside: soot, ash, logs
    const r = ctx.rng(a * 91.7 + H * 13.3);
    const inside = [];
    const yInnerBottom = innerAt(0);
    const yAsh = yInnerBottom + (H - yInnerBottom) * 0.27;
    const ashR = innerRadAt(yAsh);
    const wallProfile = [];
    const wr = 6;
    for (let j = 0; j <= wr; j++) {
      const y = H + (yAsh - 0.03 - H) * (j / wr);
      wallProfile.push([innerRadAt(y), y]);
    }
    inside.push(lathe(wallProfile, {
      uTiles: uT,
      colour: (rad, y) => {
        const k = (y - yAsh) / (H - yAsh);            // 0 at the ash, 1 at the rim
        const rim = Math.max(0, (k - 0.82) / 0.18);   // a little rusty steel shows right at the rim
        return [0.022 + 0.05 * k * k + 0.1 * rim, 0.02 + 0.035 * k * k + 0.045 * rim, 0.019 + 0.028 * k * k + 0.02 * rim];
      },
    }));
    // ash bed: slightly heaped, uneven, paler in the middle
    const ashProfile = [[ashR + 0.02, yAsh - 0.02], [ashR * 0.82, yAsh + 0.01], [ashR * 0.55, yAsh + 0.035], [ashR * 0.28, yAsh + 0.05], [0.0005, yAsh + 0.055]];
    const bumps = Array.from({ length: SEG * ashProfile.length }, () => (r() - 0.5) * 0.02);
    inside.push(lathe(ashProfile, {
      planar: true,
      wobble: (rad, i, j) => (j === 0 ? 0 : j === ashProfile.length - 1 ? bumps[j] : bumps[i * ashProfile.length + j]),
      colour: (rad) => {
        const k = 1 - rad / ashR;                      // 0 at the wall, 1 in the middle
        const v = 0.07 + 0.2 * Math.min(1, k * 1.5);
        return [v * 1.03, v, v * 0.95];
      },
    }));
    // logs: a loose stack, each resting on the ash at its outer end and on its neighbour toward the middle
    const logCount = 4;
    const reach = Math.min(ashR * 0.86, 1.1);
    const turn0 = r() * Math.PI;
    for (let i = 0; i < logCount; i++) {
      const rad = (0.085 + r() * 0.03) * Math.min(1.3, a / 1.5);
      const dir = turn0 + (i / logCount) * Math.PI * 2 + (r() - 0.5) * 0.5;
      const off = dir + Math.PI / 2;
      const side = (0.1 + r() * 0.12) * reach;
      const ox = Math.cos(off) * side, oz = Math.sin(off) * side;
      const lenOut = reach * (0.8 + r() * 0.2), lenIn = reach * (0.45 + r() * 0.25);
      const lower = new THREE.Vector3(ox + Math.cos(dir) * lenOut, yAsh + rad * 0.55, oz + Math.sin(dir) * lenOut);
      const upper = new THREE.Vector3(ox - Math.cos(dir) * lenIn, yAsh + rad * 1.25 + (i * 0.09 + 0.1) * Math.min(1, a / 1.5), oz - Math.sin(dir) * lenIn);
      inside.push(log(lower, upper, rad, r));
    }
    const sootGeo = mergeIndexed(inside.map((g) => { if (!g.attributes.color) throw new Error('fire_bowl: missing colour'); return g; }));
    const soot = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.96, metalness: 0, map: sootTexture(ctx) });
    soot.name = 'charcoal (fire bowl)';
    soot.userData.owned = true;
    const sootMesh = geo.mesh(sootGeo, soot, { name: 'fire-bowl-inside' });

    const group = new THREE.Group();
    group.add(steelMesh, sootMesh);
    return group;
  },
};
