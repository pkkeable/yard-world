// Square wooden planter box: corner posts, frame-and-panel sides of narrow vertical boards, a mitred cap
// rim, dark soil just below the rim and a full mound of small flowering plants.
// Three meshes: wood, soil, plants (leaf and blossom cards cut from one small painted texture).

import { soup, easedBoard } from '../../engine/geo.js';

const POST = 0.18;
const CAP_T = 0.07, CAP_W = 0.26, CAP_OUT = 0.045;

const FLOWERS = {
  yellow: { petal: '#f4c81c', tip: '#ffe66a', eye: '#b8650f' },
  red: { petal: '#c81e1e', tip: '#ee5140', eye: '#f2c230' },
  purple: { petal: '#6f3fb0', tip: '#a57fe0', eye: '#f2d23a' },
  white: { petal: '#ecebe2', tip: '#ffffff', eye: '#e8c22c' },
  pink: { petal: '#e0569a', tip: '#f7a3c9', eye: '#f4d84a' },
};

/** Flat-topped prism from a convex plan outline [[x, z], ...] between y0 and y1. */
function slab(ctx, outline, y0, y1, grain, seed) {
  const s = soup();
  let cx = 0, cz = 0;
  for (const [x, z] of outline) { cx += x / outline.length; cz += z / outline.length; }
  const inside = [cx, (y0 + y1) / 2, cz];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    s.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], inside);
  }
  s.face(outline.map(([x, z]) => [x, y0, z]), inside);
  s.face(outline.map(([x, z]) => [x, y1, z]), inside);
  return ctx.geo.projectUV(s.geometry(), { grain, offset: [(seed * 7.31) % 9, (seed * 3.17) % 5] });
}

/**
 * Paint the little picture the plants are cut from: a rosette of leaves, two blossoms and a patch of
 * dense foliage. Returns a texture, or null where no canvas is available (the caller falls back to plain colours).
 *   u 0..0.5: leaf rosette | u 0.5..0.75: blossom A (v 0..0.5), blossom B (v 0.5..1) | u 0.75..1: dense foliage
 */
function paintPlants(ctx, colours, seed) {
  const { THREE } = ctx;
  if (typeof document === 'undefined') return null;
  const W = 512, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true });
  if (!c) return null;
  const rnd = ctx.rng(seed);
  const greens = ['#2f5a1f', '#3d6e27', '#4a7f2d', '#35631f', '#568a34', '#2a511c'];
  const leaf = (x, y, len, wid, ang, col) => {
    c.save(); c.translate(x, y); c.rotate(ang);
    const g = c.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, '#24481a'); g.addColorStop(0.5, col); g.addColorStop(1, '#6c9a40');
    c.fillStyle = g;
    c.beginPath(); c.moveTo(0, 0);
    c.quadraticCurveTo(len * 0.45, -wid, len, 0);
    c.quadraticCurveTo(len * 0.45, wid, 0, 0);
    c.fill();
    c.strokeStyle = 'rgba(150,190,110,0.55)'; c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(len * 0.06, 0); c.lineTo(len * 0.9, 0); c.stroke();
    c.restore();
  };
  // leaf rosette
  for (let ring = 0; ring < 2; ring++) {
    const n = ring ? 7 : 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.5 + ring * 0.4;
      const len = (ring ? 78 : 118) * (0.8 + rnd() * 0.25);
      leaf(128 + Math.cos(a) * 6, 128 + Math.sin(a) * 6, len, len * (0.2 + rnd() * 0.07), a, greens[Math.floor(rnd() * greens.length)]);
    }
  }
  // two blossoms
  const blossom = (cx, cy, r, petals, rot) => {
    for (let layer = 0; layer < 2; layer++) {
      const n = petals + layer, rr = r * (layer ? 0.66 : 1);
      for (let i = 0; i < n; i++) {
        const a = rot + (i / n) * Math.PI * 2 + layer * 0.5;
        c.save(); c.translate(cx, cy); c.rotate(a);
        const g = c.createLinearGradient(0, 0, rr, 0);
        g.addColorStop(0, colours.petal); g.addColorStop(1, layer ? colours.petal : colours.tip);
        c.fillStyle = g;
        c.beginPath(); c.moveTo(0, 0);
        c.bezierCurveTo(rr * 0.35, -rr * 0.62, rr * 1.02, -rr * 0.5, rr, 0);
        c.bezierCurveTo(rr * 1.02, rr * 0.5, rr * 0.35, rr * 0.62, 0, 0);
        c.fill();
        c.restore();
      }
    }
    c.fillStyle = colours.eye;
    c.beginPath(); c.arc(cx, cy, r * 0.2, 0, Math.PI * 2); c.fill();
  };
  blossom(320, 64, 58, 5, 0.3);
  blossom(320, 192, 58, 7, 0.9);
  // dense foliage patch (opaque)
  c.fillStyle = '#28491b'; c.fillRect(384, 0, 128, 256);
  c.save(); c.beginPath(); c.rect(384, 0, 128, 256); c.clip();
  for (let i = 0; i < 90; i++) leaf(384 + rnd() * 128, rnd() * 256, 26 + rnd() * 22, 7 + rnd() * 5, rnd() * Math.PI * 2, greens[Math.floor(rnd() * greens.length)]);
  c.restore();

  // give the see-through pixels the colour of what is next to them, so no dark fringe appears when the
  // picture is shrunk; the canvas itself cannot store colour in fully transparent pixels, so use raw pixels
  let img;
  try { img = c.getImageData(0, 0, W, H); } catch { return null; }
  const px = img.data;
  const fill = (hex, x0, x1) => {
    const n = parseInt(hex.slice(1), 16), tmp = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4, a = px[i + 3] / 255;
      px[i] = px[i] * a + tmp[0] * (1 - a); px[i + 1] = px[i + 1] * a + tmp[1] * (1 - a); px[i + 2] = px[i + 2] * a + tmp[2] * (1 - a);
    }
  };
  fill('#3d6e27', 0, 256);
  fill(colours.petal, 256, 384);
  const tex = new THREE.DataTexture(new Uint8Array(px.buffer.slice(0)), W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(4, ctx.preset?.anisotropy ?? 4);
  tex.userData.owned = true;
  tex.needsUpdate = true;
  return tex;
}

/** The mound of plants: a dense green core, leaf rosettes all over it and blossoms standing just proud. */
function plantMound(ctx, rx, rz, hgt, y0, seed) {
  const { THREE } = ctx;
  const rnd = ctx.rng(seed);
  const pos = [], nor = [], uv = [];
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const onMound = (az, el, f) => [rx * f * Math.cos(el) * Math.cos(az), y0 + hgt * f * Math.sin(el), rz * f * Math.cos(el) * Math.sin(az)];
  const outward = (az, el) => norm([Math.cos(el) * Math.cos(az) / rx, Math.sin(el) / hgt, Math.cos(el) * Math.sin(az) / rz]);
  const push = (p, n, u, v) => { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); uv.push(u, v); };

  // core: a low dome carrying the dense-foliage patch
  const SEG = 10, RINGS = 3, f0 = 0.74;
  for (let r = 0; r < RINGS; r++) for (let s = 0; s < SEG; s++) {
    const e0 = (r / RINGS) * Math.PI / 2, e1 = ((r + 1) / RINGS) * Math.PI / 2;
    const a0 = (s / SEG) * Math.PI * 2, a1 = ((s + 1) / SEG) * Math.PI * 2;
    const q = [[a0, e0, 0.76, 0.02], [a1, e0, 0.99, 0.02], [a1, e1, 0.99, 0.98], [a0, e1, 0.76, 0.98]];
    for (const i of [0, 2, 1, 0, 3, 2]) { const [a, e, u, v] = q[i]; push(onMound(a, e, f0), outward(a, e), u, v); }
  }
  const card = (centre, face, half, u0, v0, u1, v1, shade) => {
    let t1 = cross(face, Math.abs(face[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    t1 = norm(t1);
    let t2 = cross(face, t1);
    const spin = rnd() * Math.PI * 2, cs = Math.cos(spin), sn = Math.sin(spin);
    const a = [t1[0] * cs + t2[0] * sn, t1[1] * cs + t2[1] * sn, t1[2] * cs + t2[2] * sn];
    const b = cross(face, a);
    const at = (i, j) => [centre[0] + (a[0] * i + b[0] * j) * half, centre[1] + (a[1] * i + b[1] * j) * half, centre[2] + (a[2] * i + b[2] * j) * half];
    const q = [[at(-1, -1), u0, v0], [at(1, -1), u1, v0], [at(1, 1), u1, v1], [at(-1, 1), u0, v1]];
    // front face looks along `face`
    const n = cross([q[1][0][0] - q[0][0][0], q[1][0][1] - q[0][0][1], q[1][0][2] - q[0][0][2]], [q[2][0][0] - q[0][0][0], q[2][0][1] - q[0][0][1], q[2][0][2] - q[0][0][2]]);
    const order = n[0] * face[0] + n[1] * face[1] + n[2] * face[2] > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const i of order) push(q[i][0], shade, q[i][1], q[i][2]);
  };
  const jitter = (n, amount, up) => norm([n[0] + (rnd() - 0.5) * amount, n[1] + (rnd() - 0.5) * amount + up, n[2] + (rnd() - 0.5) * amount]);

  // leaf rosettes
  const nLeaf = Math.round(Math.min(200, 95 * Math.max(0.6, (rx * rz) / 0.64)));
  for (let i = 0; i < nLeaf; i++) {
    const az = rnd() * Math.PI * 2, el = Math.asin(Math.pow(rnd(), 0.85)) * 0.98 - 0.08;
    const f = 0.84 + rnd() * 0.24;
    const n = outward(az, Math.max(0, el));
    const face = jitter(n, 1.1, 0.15);
    if (face[0] * n[0] + face[1] * n[1] + face[2] * n[2] < 0.2) { face[0] = n[0]; face[1] = n[1]; face[2] = n[2]; }
    const flip = rnd() < 0.5;
    card(onMound(az, el, f), face, 0.15 + rnd() * 0.08, flip ? 0.5 : 0, 0, flip ? 0 : 0.5, 1, norm([n[0] * 0.75 + face[0] * 0.25, n[1] * 0.75 + face[1] * 0.25 + 0.25, n[2] * 0.75 + face[2] * 0.25]));
  }
  // blossoms
  const nBloom = Math.round(Math.min(110, 46 * Math.max(0.6, (rx * rz) / 0.64)));
  for (let i = 0; i < nBloom; i++) {
    const az = rnd() * Math.PI * 2, el = Math.asin(Math.pow(rnd(), 0.7)) * 0.97;
    const f = 1.07 + rnd() * 0.1;
    const n = outward(az, el);
    const face = jitter(n, 0.55, 0.25);
    const v0 = rnd() < 0.5 ? 0 : 0.5;
    card(onMound(az, el, f), face, 0.058 + rnd() * 0.028, 0.5, v0, 0.75, v0 + 0.5, norm([face[0], face[1] + 0.5, face[2]]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

export default {
  type: 'planter_box',
  label: 'Planter box with flowers',
  category: 'garden',
  defaults: { width: 1.6, depth: 1.6, height: 1.6, flowers: 'yellow' },
  fields: [
    { key: 'width', label: 'Width', unit: 'ft', min: 1, max: 4, step: 0.1 },
    { key: 'depth', label: 'Depth', unit: 'ft', min: 1, max: 4, step: 0.1 },
    { key: 'height', label: 'Height', unit: 'ft', min: 0.8, max: 3, step: 0.1 },
    {
      key: 'flowers', label: 'Flower colour', type: 'select', options: [
        { value: 'yellow', label: 'Yellow' }, { value: 'red', label: 'Red' }, { value: 'purple', label: 'Purple' },
        { value: 'white', label: 'White' }, { value: 'pink', label: 'Pink' },
      ],
    },
  ],
  coversGround: false,
  solid: true,
  footprint(p) { return { kind: 'rect', width: p.width, depth: p.depth }; },

  build(p, ctx) {
    const { geo, mat, THREE } = ctx;
    const w = Math.max(0.8, p.width), d = Math.max(0.8, p.depth), h = Math.max(0.6, p.height);
    const wood = [];
    let seed = 3;
    const bodyTop = h - CAP_T;

    // corner posts down to the ground (the panels stop short, leaving a shadow gap)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      wood.push(easedBoard(bodyTop, POST, POST, { axis: 'y', at: [sx * (w / 2 - POST / 2), bodyTop / 2, sz * (d / 2 - POST / 2)], seed: seed++, c: 0.018 }));
    }
    // four framed panels
    const railH = Math.min(0.2, h * 0.14), lift = Math.min(0.1, h * 0.07);
    const side = (len, turn) => {
      const clear = len - 2 * POST;
      const out = [];
      const face = 0;   // local z of the post faces
      out.push(geo.board(clear + 0.02, railH, 0.085, { axis: 'x', at: [0, bodyTop - railH / 2, face - 0.02 - 0.0425], seed: seed++ }));
      out.push(geo.board(clear + 0.02, railH, 0.085, { axis: 'x', at: [0, lift + railH / 2, face - 0.02 - 0.0425], seed: seed++ }));
      const n = Math.max(2, Math.round(clear / 0.2)), bw = clear / n;
      const y0 = lift + railH - 0.01, y1 = bodyTop - railH + 0.01;
      for (let i = 0; i < n; i++) {
        out.push(easedBoard(y1 - y0, bw, 0.06, { axis: 'y', at: [-clear / 2 + bw * (i + 0.5), (y0 + y1) / 2, face - 0.045 - 0.03], seed: seed++, c: 0.014 }));
      }
      return out.map(turn);
    };
    wood.push(...side(w, (g) => g.translate(0, 0, d / 2)));
    wood.push(...side(w, (g) => g.rotateY(Math.PI).translate(0, 0, -d / 2)));
    wood.push(...side(d, (g) => g.rotateY(Math.PI / 2).translate(w / 2, 0, 0)));
    wood.push(...side(d, (g) => g.rotateY(-Math.PI / 2).translate(-w / 2, 0, 0)));
    // mitred cap rim
    const ox = w / 2 + CAP_OUT, oz = d / 2 + CAP_OUT, ix = ox - CAP_W, iz = oz - CAP_W, m = 0.004;
    wood.push(slab(ctx, [[-ox + m, oz], [ox - m, oz], [ix - m, iz], [-ix + m, iz]], bodyTop, h, 'x', seed++));
    wood.push(slab(ctx, [[-ox + m, -oz], [ox - m, -oz], [ix - m, -iz], [-ix + m, -iz]], bodyTop, h, 'x', seed++));
    wood.push(slab(ctx, [[ox, -oz + m], [ox, oz - m], [ix, iz - m], [ix, -iz + m]], bodyTop, h, 'z', seed++));
    wood.push(slab(ctx, [[-ox, -oz + m], [-ox, oz - m], [-ix, iz - m], [-ix, -iz + m]], bodyTop, h, 'z', seed++));

    const group = new THREE.Group();
    group.add(geo.mesh(wood, mat('wood_cedar'), { name: 'planter-wood' }));

    // soil just below the rim
    const soilY = h - 0.13;
    group.add(geo.mesh(geo.flatPolygon([[-ix - 0.02, -iz - 0.02], [ix + 0.02, -iz - 0.02], [ix + 0.02, iz + 0.02], [-ix - 0.02, iz + 0.02]], soilY), mat('soil'), { cast: false, name: 'planter-soil' }));

    // plants
    const colours = FLOWERS[p.flowers] || FLOWERS.yellow;
    const hgt = Math.max(0.4, Math.min(1.1, 0.46 * Math.min(w, d)));
    const mound = plantMound(ctx, w / 2 * 0.98, d / 2 * 0.98, hgt, soilY, `planter-${p.id ?? ''}-${w}-${d}`);
    let tex = null;
    try { tex = paintPlants(ctx, colours, `flowers-${p.flowers}`); } catch (err) { console.warn('planter_box: could not paint the flowers', err); }
    const plantMat = new THREE.MeshStandardMaterial({
      map: tex, color: tex ? '#ffffff' : '#3f6f2a', roughness: 0.82, metalness: 0,
      alphaTest: tex ? 0.4 : 0, side: THREE.DoubleSide,
    });
    plantMat.shadowSide = THREE.DoubleSide;
    plantMat.userData.owned = true;
    group.add(geo.mesh(mound, plantMat, { name: 'planter-plants' }));
    return group;
  },
};
