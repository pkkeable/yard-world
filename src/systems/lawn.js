// The lawn: a textured ground plus real grass blades.
//
// - Ground: one big plane with the lawn texture (it also covers the land beyond the fences), with a
//   hole cut wherever a piece sits below ground level (an in-ground pool).
// - Blades: one instanced mesh (a single draw call) of small curved blades over every bit of the
//   yard that is not covered by a bed, slab, patio, stone or the house. Blades thin out and widen
//   with distance, so up close you see grass and far away you see the texture.
// The "ground cover" polygons come from the world: change a bed and the grass follows.
import * as THREE from 'three';

const PX_PER_FT = 6;          // resolution of the no-grass mask
const BLADES_PER_SQFT = 78;   // at high quality, before thinning
const BLADE_H = 0.21;         // feet (about 3 inches)
const BLADE_W = 0.038;

export class Lawn {
  constructor(ctx) {
    this.ctx = ctx;
    this.object = new THREE.Group();
    this.object.name = 'lawn';
    this.yard = { width: 60, depth: 40 };
    this.cover = [];
    this.holes = [];
    this.pastHouse = 12;
    this.ground = null;
    this.blades = null;
    this.time = { value: 0 };
    this.fade = { value: new THREE.Vector2(38, 78) }; // blades thin from .x and are gone by .y feet
    this._candidates = null;
    this._candidateKey = '';
  }

  setPreset() { this._candidates = null; this._buildBlades(); }

  rebuild(yard, cover, holes = []) {
    this.yard = yard;
    this.cover = cover || [];
    this.holes = holes || [];
    // the lawn runs beside the house as far as the longer of the side fences does (a back fence has no such run)
    const past = (this.ctx.layout.pieces || [])
      .filter((p) => p.type === 'fence' && (p.side === 'left' || p.side === 'right') && p.pastHouse > 0)
      .map((p) => p.pastHouse);
    this.pastHouse = past.length ? Math.max(...past) : 12;
    this._buildGround();
    this._buildBlades();
  }

  setGroundCover(cover, holes = []) {
    this.cover = cover || [];
    if (JSON.stringify(holes) !== JSON.stringify(this.holes)) { this.holes = holes || []; this._buildGround(); }
    this._buildBlades();
  }

  _buildGround() {
    const { geo, mat } = this.ctx;
    if (this.ground) { this.object.remove(this.ground); this.ground.geometry.dispose(); }
    const w = this.yard.width, d = this.yard.depth;
    let g;
    if (this.holes.length) {
      // shape coordinates are (x, -z): turning the flat shape down onto the ground gives (x, 0, z)
      const cx = w / 2, cz = d / 2, s = 300;
      const shape = new THREE.Shape([[cx - s, cz - s], [cx + s, cz - s], [cx + s, cz + s], [cx - s, cz + s]].map(([x, z]) => new THREE.Vector2(x, -z)));
      for (const hole of this.holes) if (hole.length >= 3) shape.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))));
      g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
    } else {
      g = new THREE.PlaneGeometry(600, 600, 1, 1);
      g.rotateX(-Math.PI / 2);
      g.translate(w / 2, 0, d / 2);
    }
    geo.projectUV(g);
    this.ground = geo.mesh(g, mat('lawn', { color: '#a9b49a' }), { cast: false, receive: true, name: 'lawn-ground' });
    this.object.add(this.ground);
  }

  /** Paint the places where grass may grow: white = lawn, black = covered. Returns ImageData. */
  _mask(x0, z0, w, d) {
    const cw = Math.ceil(w * PX_PER_FT), ch = Math.ceil(d * PX_PER_FT);
    const canvas = this._canvas || (this._canvas = document.createElement('canvas'));
    canvas.width = cw; canvas.height = ch;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#fff';
    c.fillRect(0, 0, cw, ch);
    c.fillStyle = '#000';
    for (const poly of this.cover) {
      if (poly.length < 3) continue;
      c.beginPath();
      poly.forEach(([x, z], i) => { const px = (x - x0) * PX_PER_FT, pz = (z - z0) * PX_PER_FT; if (i) c.lineTo(px, pz); else c.moveTo(px, pz); });
      c.closePath();
      c.fill();
      c.lineWidth = 0.5; c.strokeStyle = '#000'; c.stroke();
    }
    return c.getImageData(0, 0, cw, ch);
  }

  _buildBlades() {
    if (this.blades) { this.object.remove(this.blades); this.blades.geometry.dispose(); this.blades = null; }
    const x0 = 0, z0 = -this.pastHouse, w = this.yard.width, d = this.yard.depth + this.pastHouse;
    // never more than 450,000 candidate blades, however big the yard is made
    const density = Math.min(BLADES_PER_SQFT * (this.ctx.preset.grassDensity ?? 1), 450000 / Math.max(1, w * d));
    if (density <= 0) return;
    const key = `${w}x${d}@${density}`;
    if (!this._candidates || this._candidateKey !== key) {
      // fixed pseudo-random candidate positions, so editing a bed never makes the rest of the lawn jump
      const count = Math.floor(w * d * density);
      const rand = this.ctx.rng(20240518);
      const c = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) { c[i * 4] = x0 + rand() * w; c[i * 4 + 1] = z0 + rand() * d; c[i * 4 + 2] = rand(); c[i * 4 + 3] = rand(); }
      this._candidates = c; this._candidateKey = key;
    }
    const mask = this._mask(x0, z0, w, d);
    const cand = this._candidates, total = cand.length / 4;
    const offset = new Float32Array(total * 4);
    let n = 0;
    for (let i = 0; i < total; i++) {
      const x = cand[i * 4], z = cand[i * 4 + 1];
      const px = Math.min(mask.width - 1, Math.floor((x - x0) * PX_PER_FT)), pz = Math.min(mask.height - 1, Math.floor((z - z0) * PX_PER_FT));
      if (mask.data[(pz * mask.width + px) * 4] < 128) continue;
      offset[n * 4] = x; offset[n * 4 + 1] = z; offset[n * 4 + 2] = cand[i * 4 + 2]; offset[n * 4 + 3] = cand[i * 4 + 3];
      n++;
    }
    if (!n) return;
    const g = new THREE.InstancedBufferGeometry();
    const base = bladeGeometry();
    g.setAttribute('position', base.attributes.position);
    g.setAttribute('normal', base.attributes.normal);
    g.setAttribute('uv', base.attributes.uv);
    g.setIndex(base.index);
    g.setAttribute('aBlade', new THREE.InstancedBufferAttribute(offset.subarray(0, n * 4), 4));
    g.instanceCount = n;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x0 + w / 2, 0, z0 + d / 2), Math.hypot(w, d) / 2 + 2);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x0 + w, 1, z0 + d));
    const mesh = new THREE.Mesh(g, this._material());
    mesh.name = 'lawn-blades';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    this.blades = mesh;
    this.bladeCount = n;
    this.object.add(mesh);
  }

  _material() {
    if (this._mat) return this._mat;
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
    const time = this.time, fade = this.fade;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = time;
      shader.uniforms.uFade = fade;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aBlade; // x, z, random a, random b
          uniform float uTime;
          uniform vec2 uFade;
          varying vec3 vBladeColor;`)
        .replace('#include <beginnormal_vertex>', `
          // light blades mostly like the ground they stand on, so the lawn shades evenly
          float bAng = aBlade.z * 6.2831853;
          vec3 objectNormal = normalize(vec3(sin(bAng) * 0.35, 1.0, cos(bAng) * 0.35));`)
        .replace('#include <begin_vertex>', `
          float ca = cos(bAng), sa = sin(bAng);
          float distToCam = distance(cameraPosition.xz, aBlade.xy);
          float keep = 1.0 - smoothstep(uFade.x, uFade.y, distToCam);
          float alive = step(aBlade.w, keep * keep + 0.02 * step(distToCam, uFade.x));
          float widen = 1.0 + 1.6 * smoothstep(12.0, uFade.y, distToCam);
          float h = (0.7 + 0.6 * aBlade.w) * alive;
          float lean = (aBlade.z - 0.5) * 0.5;
          float t = uv.y; // 0 at the root, 1 at the tip
          float wind = sin(uTime * 1.3 + aBlade.x * 0.35 + aBlade.y * 0.27) * 0.025 + sin(uTime * 2.9 + aBlade.x * 1.7) * 0.008;
          vec3 local = vec3(position.x * widen, position.y * h, (lean + wind * 6.0) * t * t * ${BLADE_H.toFixed(3)} * h);
          vec3 transformed = vec3(local.x * ca + local.z * sa + aBlade.x, local.y, -local.x * sa + local.z * ca + aBlade.y);
          float shade = 0.85 + 0.3 * fract(aBlade.z * 13.7);
          vec3 root = vec3(0.06, 0.11, 0.025), tip = vec3(0.2, 0.3, 0.07);
          vec3 tint = mix(vec3(1.0), vec3(1.18, 1.1, 0.72), step(0.86, fract(aBlade.w * 7.3)) * 0.6);
          vBladeColor = mix(root, tip * tint, t * t * 0.55 + t * 0.45) * shade;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBladeColor;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vBladeColor;')
        // both sides of a blade are lit the same (three.js would flip the normal on the back and turn it black)
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);');
    };
    m.customProgramCacheKey = () => 'lawn-blades-v2';
    this._mat = m;
    return m;
  }

  update(dt) { this.time.value += dt; }
}

/** One blade: a tapered strip standing on the origin, 3 segments, uv.y = height fraction. */
function bladeGeometry() {
  const rows = [[0, 1], [0.5, 0.78], [1, 0.05]]; // [height fraction, width fraction]
  const pos = [], uv = [], nor = [], idx = [];
  rows.forEach(([t, wf], i) => {
    const hw = (BLADE_W * wf) / 2;
    pos.push(-hw, t * BLADE_H, 0, hw, t * BLADE_H, 0);
    uv.push(0, t, 1, t);
    nor.push(0, 0, 1, 0, 0, 1);
    if (i < rows.length - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
