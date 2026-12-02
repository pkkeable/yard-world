// Helpers for scripts/assets/plants-woody.mjs (fetching Poly Haven glTF models, mesh surgery
// for foliage, and a headless three.js preview renderer). Only used by the plants-woody group.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { download, polyhavenFiles, ROOT, CACHE } from './lib.mjs';

/**
 * Download a Poly Haven model as glTF (the .gltf plus every file in its "include" map, laid out
 * exactly as the .gltf expects) into .cache/assets/polyhaven/models/<id>/<res>/. Returns the .gltf path.
 */
export async function fetchPolyhavenGltf(id, res = '1k', { skip = () => false } = {}) {
  const files = await polyhavenFiles(id);
  const entry = files?.gltf?.[res]?.gltf;
  if (!entry) throw new Error(`Poly Haven model ${id} has no ${res} glTF`);
  const rel = `polyhaven/models/${id}/${res}`;
  const gltfPath = await download(entry.url, `${rel}/${id}_${res}.gltf`);
  const jobs = Object.entries(entry.include ?? {}).filter(([p]) => !skip(p));
  // a few at a time: the .bin files can be large
  for (let i = 0; i < jobs.length; i += 4) {
    await Promise.all(jobs.slice(i, i + 4).map(([p, f]) => download(f.url, `${rel}/${p}`)));
  }
  return gltfPath;
}

/** Deterministic PRNG (mulberry32) so the output GLBs are reproducible run to run. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Headless preview renderer: serves the project root on a random localhost port and renders GLBs
// with three.js (GLTFLoader + MeshoptDecoder) in headless Chrome via Playwright.
// ---------------------------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm',
};

function serveRoot() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__plants_woody_preview.html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(PAGE);
      return;
    }
    const file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#9fb4c8}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
</head><body><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
const W = 1024, H = 1024;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H); renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9c0d6);
// soft daylight: gradient-sky environment (PMREM) + a warm sun
{
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
  const g = cv.getContext('2d'); const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#5f8fd6'); grad.addColorStop(0.42, '#a9c8ee'); grad.addColorStop(0.5, '#e6eef6');
  grad.addColorStop(0.52, '#6f7a5a'); grad.addColorStop(1, '#3d4a30');
  g.fillStyle = grad; g.fillRect(0, 0, 512, 256);
  const tex = new THREE.CanvasTexture(cv); tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromEquirectangular(tex).texture; scene.environmentIntensity = 1.0;
}
const sun = new THREE.DirectionalLight(0xfff2dc, 3.0);
scene.add(sun); scene.add(sun.target);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x4f6b3a, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const camera = new THREE.PerspectiveCamera(32, W / H, 0.01, 2000);
const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
let current = null;
window.loadModel = async (url, opts = {}) => {
  if (current) scene.remove(current);
  const gltf = await loader.loadAsync(url);
  current = gltf.scene;
  if (opts.scale) current.scale.setScalar(opts.scale);
  let tris = 0, meshes = 0; const mats = new Set();
  current.traverse((o) => {
    if (!o.isMesh) return;
    meshes++; o.castShadow = true; o.receiveShadow = true;
    tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    mats.add(o.material);
    if (opts.tint && o.material.alphaTest > 0) o.material.color.multiply(new THREE.Color(...opts.tint));
  });
  scene.add(current);
  current.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(current);
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  window.__box = { min: box.min.toArray(), max: box.max.toArray(), size: size.toArray() };
  const r = Math.max(size.x, size.y, size.z);
  sun.position.set(c.x + r * 0.8, box.max.y + r * 1.2, c.z + r * 0.6); sun.target.position.copy(c);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -r * 1.2; sc.right = sc.top = r * 1.2; sc.near = 0.01; sc.far = r * 6; sc.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = r * 0.002;
  return { tris, meshes, materials: mats.size, box: window.__box,
    mats: [...mats].map((m) => ({ name: m.name, alphaTest: m.alphaTest, transparent: m.transparent, side: m.side, map: !!m.map, normalMap: !!m.normalMap })) };
};
// view: { az (deg), el (deg), dist (multiple of the model radius), fov, target ('center' | 'base'), eye: metres }
window.setView = (v = {}) => {
  const b = window.__box; const size = new THREE.Vector3(...b.size);
  const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
  const r = 0.5 * Math.max(size.y, Math.hypot(size.x, size.z));
  camera.fov = v.fov ?? 32; camera.updateProjectionMatrix();
  const d = (v.dist ?? 1) * r / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.12;
  const az = THREE.MathUtils.degToRad(v.az ?? 30), el = THREE.MathUtils.degToRad(v.el ?? 12);
  const t = c.clone(); if (v.zoom) { t.y = b.min[1] + size.y * (v.zoomY ?? 0.6); }
  camera.position.set(t.x + d * Math.cos(el) * Math.sin(az), t.y + d * Math.sin(el), t.z + d * Math.cos(el) * Math.cos(az));
  camera.near = d / 200; camera.far = d * 20; camera.updateProjectionMatrix();
  camera.lookAt(t);
  renderer.render(scene, camera);
};
window.__ready = true;
</script></body></html>`;

/**
 * Render GLB/glTF files to PNGs. jobs: [{ file (absolute or project-relative), out (png path), views: [{az, el, dist, zoom}], scale, tint }]
 * Each job writes one PNG per view (out with _0, _1 ... suffix when there are several). Returns per-job stats from three.js.
 */
export async function renderModels(jobs) {
  const { launchBrowser } = await import('../browser.mjs');
  const server = await serveRoot();
  const port = server.address().port;
  const browser = await launchBrowser();   // Playwright's own Chromium, as the tests and screenshots use
  const results = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
    page.on('console', (m) => { if (m.type() === 'error') console.error('[page]', m.text()); });
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${port}/__plants_woody_preview.html`);
    await page.waitForFunction('window.__ready === true', null, { timeout: 30000 });
    for (const job of jobs) {
      const abs = path.isAbsolute(job.file) ? job.file : path.join(ROOT, job.file);
      const url = '/' + path.relative(ROOT, abs).split(path.sep).map(encodeURIComponent).join('/');
      const stats = await page.evaluate(([u, o]) => window.loadModel(u, o), [url, { scale: job.scale, tint: job.tint }]);
      const views = job.views ?? [{ az: 30, el: 10 }];
      const outs = [];
      for (let i = 0; i < views.length; i++) {
        await page.evaluate((v) => window.setView(v), views[i]);
        await page.waitForTimeout(150);
        await page.evaluate((v) => window.setView(v), views[i]);
        const out = views.length === 1 ? job.out : job.out.replace(/\.png$/, `_${i}.png`);
        await fsp.mkdir(path.dirname(out), { recursive: true });
        await page.locator('canvas').screenshot({ path: out });
        outs.push(out);
      }
      results.push({ file: job.file, outs, ...stats });
    }
  } finally {
    await browser.close();
    server.close();
  }
  return results;
}

export { ROOT, CACHE };

// ---------------------------------------------------------------------------------------------
// Geometry helpers. Models are pulled apart into plain typed arrays per material
// ({ pos, nrm, uv, idx }), edited, then written back out as one GLB.
// ---------------------------------------------------------------------------------------------
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, prune, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

export async function readDoc(file) {
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file);
}

function floatArray(acc) {
  const a = acc.getArray();
  if (a instanceof Float32Array && !acc.getNormalized()) return a;
  const n = acc.getCount(), k = acc.getElementSize(), out = new Float32Array(n * k), el = [];
  for (let i = 0; i < n; i++) { acc.getElement(i, el); for (let j = 0; j < k; j++) out[i * k + j] = el[j]; }
  return out;
}

/** Every mesh node as Map(nodeName -> Map(materialName -> { pos, nrm, uv, idx })), world transform applied. */
export function extractNodes(doc) {
  const out = new Map();
  for (const scene of doc.getRoot().listScenes()) scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const m = node.getWorldMatrix();
    const byMat = new Map();
    for (const prim of mesh.listPrimitives()) {
      // base colour may use another UV set and a KHR_texture_transform (Poly Haven tiles bark this way): bake both in
      const info = prim.getMaterial().getBaseColorTextureInfo();
      const set = info?.getTexCoord() ?? 0, tf = info?.getExtension('KHR_texture_transform');
      const P = floatArray(prim.getAttribute('POSITION'));
      let U = floatArray(prim.getAttribute(`TEXCOORD_${set}`) ?? prim.getAttribute('TEXCOORD_0'));
      if (tf) {
        const [ox, oy] = tf.getOffset(), [sx, sy] = tf.getScale();
        if (tf.getRotation()) throw new Error('rotated texture transform not handled');
        U = Float32Array.from(U, (x, i) => (i % 2 ? x * sy + oy : x * sx + ox));
      }
      const N = prim.getAttribute('NORMAL') ? floatArray(prim.getAttribute('NORMAL')) : null;
      const nv = P.length / 3;
      const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        pos[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
        pos[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        pos[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (N) {
          const a = N[i * 3], b = N[i * 3 + 1], c = N[i * 3 + 2];
          const nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c;
          const l = Math.hypot(nx, ny, nz) || 1;
          nrm[i * 3] = nx / l; nrm[i * 3 + 1] = ny / l; nrm[i * 3 + 2] = nz / l;
        }
      }
      const idx = prim.getIndices() ? Uint32Array.from(prim.getIndices().getArray()) : Uint32Array.from({ length: nv }, (_, i) => i);
      const g = { pos, nrm, uv: Float32Array.from(U), idx };
      const name = prim.getMaterial().getName();
      byMat.set(name, byMat.has(name) ? mergeGeoms([byMat.get(name), g]) : g);
    }
    out.set(node.getName(), byMat);
  });
  return out;
}

export function mergeGeoms(list) {
  const nv = list.reduce((s, g) => s + g.pos.length / 3, 0), ni = list.reduce((s, g) => s + g.idx.length, 0);
  const out = { pos: new Float32Array(nv * 3), nrm: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), idx: new Uint32Array(ni) };
  let vo = 0, io = 0;
  for (const g of list) {
    out.pos.set(g.pos, vo * 3); out.nrm.set(g.nrm, vo * 3); out.uv.set(g.uv, vo * 2);
    for (let i = 0; i < g.idx.length; i++) out.idx[io + i] = g.idx[i] + vo;
    if (g.col) { out.col ??= new Float32Array(nv * 3).fill(1); out.col.set(g.col, vo * 3); }
    vo += g.pos.length / 3; io += g.idx.length;
  }
  return out;
}

/** Drop unreferenced vertices. */
export function compact(g) {
  const nv = g.pos.length / 3, map = new Int32Array(nv).fill(-1);
  let n = 0;
  for (let i = 0; i < g.idx.length; i++) if (map[g.idx[i]] < 0) map[g.idx[i]] = n++;
  const out = { pos: new Float32Array(n * 3), nrm: new Float32Array(n * 3), uv: new Float32Array(n * 2), idx: new Uint32Array(g.idx.length) };
  for (let v = 0; v < nv; v++) {
    const t = map[v];
    if (t < 0) continue;
    out.pos.set(g.pos.subarray(v * 3, v * 3 + 3), t * 3); out.nrm.set(g.nrm.subarray(v * 3, v * 3 + 3), t * 3); out.uv.set(g.uv.subarray(v * 2, v * 2 + 2), t * 2);
  }
  for (let i = 0; i < g.idx.length; i++) out.idx[i] = map[g.idx[i]];
  return out;
}

/**
 * Connected components (by shared indices) of a geometry: one leaf / sprig / twig each in plant models.
 * Returns [{ verts: Uint32Array, tris: Uint32Array (triangle numbers), uvRect: [u0,v0,u1,v1], min, max, centroid, diag }].
 */
export function components(g) {
  const nv = g.pos.length / 3, nt = g.idx.length / 3;
  const parent = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let i = 0; i < g.idx.length; i += 3) {
    const a = find(g.idx[i]), b = find(g.idx[i + 1]);
    if (b !== a) parent[b] = a;
    const c = find(g.idx[i + 2]);
    if (c !== a) parent[c] = a;
  }
  const id = new Int32Array(nv).fill(-1), vcount = [], tcount = [];
  const used = new Uint8Array(nv);
  for (let i = 0; i < g.idx.length; i++) used[g.idx[i]] = 1;
  for (let v = 0; v < nv; v++) { if (!used[v]) continue; const r = find(v); if (id[r] < 0) { id[r] = vcount.length; vcount.push(0); tcount.push(0); } vcount[id[r]]++; }
  for (let t = 0; t < nt; t++) tcount[id[find(g.idx[t * 3])]]++;
  const comps = vcount.map((n, i) => ({ verts: new Uint32Array(n), tris: new Uint32Array(tcount[i]), _v: 0, _t: 0 }));
  for (let v = 0; v < nv; v++) { if (!used[v]) continue; const c = comps[id[find(v)]]; c.verts[c._v++] = v; }
  for (let t = 0; t < nt; t++) { const c = comps[id[find(g.idx[t * 3])]]; c.tris[c._t++] = t; }
  for (const c of comps) {
    const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9], cen = [0, 0, 0], r = [1e9, 1e9, -1e9, -1e9];
    for (const v of c.verts) {
      for (let k = 0; k < 3; k++) { const x = g.pos[v * 3 + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; cen[k] += x; }
      const u = g.uv[v * 2], w = g.uv[v * 2 + 1];
      if (u < r[0]) r[0] = u; if (w < r[1]) r[1] = w; if (u > r[2]) r[2] = u; if (w > r[3]) r[3] = w;
    }
    c.min = min; c.max = max; c.centroid = cen.map((x) => x / c.verts.length); c.uvRect = r;
    c.diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    delete c._v; delete c._t;
  }
  return comps;
}

/** Geometry made of the listed components only (optionally each scaled about its own centroid). */
export function keepComponents(g, comps, scale = 1) {
  let ni = 0;
  for (const c of comps) ni += c.tris.length * 3;
  const pos = scale === 1 ? g.pos : Float32Array.from(g.pos);
  const idx = new Uint32Array(ni);
  let o = 0;
  for (const c of comps) {
    for (const t of c.tris) { idx[o++] = g.idx[t * 3]; idx[o++] = g.idx[t * 3 + 1]; idx[o++] = g.idx[t * 3 + 2]; }
    if (scale !== 1) for (const v of c.verts) for (let k = 0; k < 3; k++) pos[v * 3 + k] = c.centroid[k] + (g.pos[v * 3 + k] - c.centroid[k]) * scale;
  }
  return compact({ pos, nrm: g.nrm, uv: g.uv, idx });
}

/** Meshopt edge-collapse simplification to about targetTris (error is relative to the mesh extent). */
export function simplifyGeom(g, targetTris, error = 0.02, flags = []) {
  if (g.idx.length / 3 <= targetTris) return g;
  const [idx] = MeshoptSimplifier.simplify(g.idx, g.pos, 3, Math.floor(targetTris) * 3, error, flags);
  return compact({ ...g, idx });
}
export const meshoptReady = () => Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);
export const triCount = (g) => g.idx.length / 3;

// ---------------------------------------------------------------------------------------------
// Foliage cards: a leaf / sprig modelled as a small cut-out mesh becomes one textured quad.
// ---------------------------------------------------------------------------------------------

/** Least-squares affine map uv -> position over a component's vertices. Returns { o, a, b } with P(u,v) = o + a*u + b*v, or null. */
export function affineFit(g, c) {
  const S = [0, 0, 0, 0, 0, 0, 0, 0, 0], R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const v of c.verts) {
    const q = [g.uv[v * 2], g.uv[v * 2 + 1], 1];
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) S[i * 3 + j] += q[i] * q[j]; for (let k = 0; k < 3; k++) R[k][i] += q[i] * g.pos[v * 3 + k]; }
  }
  const det = S[0] * (S[4] * S[8] - S[5] * S[7]) - S[1] * (S[3] * S[8] - S[5] * S[6]) + S[2] * (S[3] * S[7] - S[4] * S[6]);
  if (Math.abs(det) < 1e-20) return null;
  const inv = [S[4] * S[8] - S[5] * S[7], S[2] * S[7] - S[1] * S[8], S[1] * S[5] - S[2] * S[4], S[5] * S[6] - S[3] * S[8], S[0] * S[8] - S[2] * S[6], S[2] * S[3] - S[0] * S[5], S[3] * S[7] - S[4] * S[6], S[1] * S[6] - S[0] * S[7], S[0] * S[4] - S[1] * S[3]].map((x) => x / det);
  const coef = R.map((r) => [inv[0] * r[0] + inv[1] * r[1] + inv[2] * r[2], inv[3] * r[0] + inv[4] * r[1] + inv[5] * r[2], inv[6] * r[0] + inv[7] * r[1] + inv[8] * r[2]]);
  return { a: coef.map((x) => x[0]), b: coef.map((x) => x[1]), o: coef.map((x) => x[2]) };
}

const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const len = (p) => Math.hypot(p[0], p[1], p[2]);
const norm = (p) => { const l = len(p) || 1; return [p[0] / l, p[1] / l, p[2] / l]; };

/**
 * Turn components into quads. items: [{ comp, srcRect:[u0,v0,u1,v1] (source atlas, covers the quad),
 * dstRect:[u0,v0,u1,v1] (output atlas), scale, minWidth (metres; for stems, whose unwrapped tube would
 * otherwise collapse to a line) }]. centre: crown centre, used to turn card normals partly outwards
 * (puff 0..1) so the canopy shades as a volume instead of as noisy facets.
 */
export function quadsFromComponents(g, items, { centre = [0, 0, 0], puff = 0.5 } = {}) {
  const n = items.length;
  const out = { pos: new Float32Array(n * 12), nrm: new Float32Array(n * 12), uv: new Float32Array(n * 8), idx: new Uint32Array(n * 6) };
  let q = 0;
  for (const it of items) {
    const f = affineFit(g, it.comp);
    if (!f) continue;
    const [u0, v0, u1, v1] = it.srcRect, s = it.scale ?? 1;
    let ea = f.a.map((x) => x * (u1 - u0)), eb = f.b.map((x) => x * (v1 - v0)); // quad edge vectors
    const mid = [0, 1, 2].map((k) => f.o[k] + f.a[k] * (u0 + u1) / 2 + f.b[k] * (v0 + v1) / 2);
    if (it.minWidth) {
      // keep the long edge, rebuild the short one perpendicular to it and as flat (facing up) as possible
      const longIsA = len(ea) >= len(eb), L = longIsA ? ea : eb;
      let side = cross(L, [0, 1, 0]);
      if (len(side) < 1e-4 * len(L)) side = cross(L, sub(mid, centre));
      const w = norm(side).map((x) => x * Math.max(it.minWidth, len(longIsA ? eb : ea)));
      if (longIsA) eb = w; else ea = w;
    }
    // the side facing away from the crown centre is the front face, so the blended normal agrees with the winding
    let fn = norm(cross(ea, eb));
    const outward = norm(sub(mid, centre));
    const flip = dot(fn, outward) < 0;
    if (flip) fn = fn.map((x) => -x);
    const nn = norm([0, 1, 2].map((k) => fn[k] * (1 - puff) + outward[k] * puff));
    const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    const [d0, e0, d1, e1] = it.dstRect;
    for (let i = 0; i < 4; i++) {
      const [x, y] = corners[i], vi = q * 4 + i;
      for (let k = 0; k < 3; k++) { out.pos[vi * 3 + k] = mid[k] + (ea[k] * x + eb[k] * y) * s; out.nrm[vi * 3 + k] = nn[k]; }
      out.uv[vi * 2] = x < 0 ? d0 : d1; out.uv[vi * 2 + 1] = y < 0 ? e0 : e1;
    }
    const tri = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    for (let i = 0; i < 6; i++) out.idx[q * 6 + i] = q * 4 + tri[i];
    q++;
  }
  return q === n ? out : { pos: out.pos.slice(0, q * 12), nrm: out.nrm.slice(0, q * 12), uv: out.uv.slice(0, q * 8), idx: out.idx.slice(0, q * 6) };
}

// ---------------------------------------------------------------------------------------------
// Texture helpers (raw RGBA buffers through sharp)
// ---------------------------------------------------------------------------------------------

export async function loadRaw(file, size, channels = 3) {
  let img = sharp(file);
  if (size) img = img.resize(size, size, { fit: 'fill' });
  img = channels === 1 ? img.greyscale() : channels === 3 ? img.removeAlpha() : img.ensureAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, c: info.channels };
}

/** Coverage mask (Uint8Array w*h, 255 inside) of a component's UV triangles, grown by `grow` pixels. */
export function uvMask(g, comp, w, h, grow = 2) {
  const m = new Uint8Array(w * h);
  for (const t of comp.tris) {
    const p = [0, 1, 2].map((k) => { const v = g.idx[t * 3 + k]; return [g.uv[v * 2] * w, g.uv[v * 2 + 1] * h]; });
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]) - 1)), x1 = Math.min(w - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0]) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]) - 1)), y1 = Math.min(h - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1]) + 1));
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    const sgn = area > 0 ? 1 : -1;
    const edge = (a, b, x, y) => ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) * sgn;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5, cy = y + 0.5, tol = -0.6; // pixels of slack outside each edge
      if (edge(p[0], p[1], cx, cy) >= tol * len2(p[0], p[1]) && edge(p[1], p[2], cx, cy) >= tol * len2(p[1], p[2]) && edge(p[2], p[0], cx, cy) >= tol * len2(p[2], p[0])) m[y * w + x] = 255;
    }
  }
  let cur = m;
  for (let i = 0; i < grow; i++) {
    const nx = Uint8Array.from(cur);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (cur[y * w + x]) continue;
      if ((x > 0 && cur[y * w + x - 1]) || (x < w - 1 && cur[y * w + x + 1]) || (y > 0 && cur[(y - 1) * w + x]) || (y < h - 1 && cur[(y + 1) * w + x])) nx[y * w + x] = 255;
    }
    cur = nx;
  }
  return cur;
}
const len2 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/**
 * Fill the RGB of every pixel whose alpha is below `solid` with colour pulled from the nearest solid
 * pixels (push-pull pyramid), so alpha-tested edges and mip levels never pick up the black background.
 * rgba: Buffer (w*h*4), modified in place.
 */
export function bleedColour(rgba, w, h, solid = 160) {
  const levels = [];
  let cw = w, ch = h, col = new Float32Array(w * h * 3), wt = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3] >= solid) { wt[i] = 1; col[i * 3] = rgba[i * 4]; col[i * 3 + 1] = rgba[i * 4 + 1]; col[i * 3 + 2] = rgba[i * 4 + 2]; }
  levels.push({ w: cw, h: ch, col, wt });
  while (cw > 1 || ch > 1) {
    const nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1), nc = new Float32Array(nw * nh * 3), nt = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let s = 0, r = 0, gg = 0, b = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const sx = Math.min(cw - 1, x * 2 + dx), sy = Math.min(ch - 1, y * 2 + dy), i = sy * cw + sx;
        if (wt[i] > 0) { s += wt[i]; r += col[i * 3] * wt[i]; gg += col[i * 3 + 1] * wt[i]; b += col[i * 3 + 2] * wt[i]; }
      }
      const o = y * nw + x;
      if (s > 0) { nt[o] = 1; nc[o * 3] = r / s; nc[o * 3 + 1] = gg / s; nc[o * 3 + 2] = b / s; }
    }
    cw = nw; ch = nh; col = nc; wt = nt;
    levels.push({ w: cw, h: ch, col, wt });
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const a = levels[l], b = levels[l + 1];
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
      const i = y * a.w + x;
      if (a.wt[i] > 0) continue;
      const j = Math.min(b.h - 1, y >> 1) * b.w + Math.min(b.w - 1, x >> 1);
      a.col[i * 3] = b.col[j * 3]; a.col[i * 3 + 1] = b.col[j * 3 + 1]; a.col[i * 3 + 2] = b.col[j * 3 + 2]; a.wt[i] = b.wt[j] > 0 ? 0.5 : 0;
    }
  }
  const f = levels[0];
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3] < solid) { rgba[i * 4] = Math.round(f.col[i * 3]); rgba[i * 4 + 1] = Math.round(f.col[i * 3 + 1]); rgba[i * 4 + 2] = Math.round(f.col[i * 3 + 2]); }
  return rgba;
}

/** Skyline-pack rectangles [{ w, h }] (pixels) into the smallest square; sets x, y on each. Returns the side length. */
export function packCells(cells, pad = 8) {
  const order = [...cells].sort((p, q) => q.h - p.h || q.w - p.w);
  const area = cells.reduce((s, c) => s + (c.w + pad) * (c.h + pad), 0);
  for (let side = Math.ceil(Math.sqrt(area) / 16) * 16; ; side += 16) {
    const sky = new Int32Array(side).fill(pad);
    let ok = true;
    for (const c of order) {
      let best = -1, bestY = 1e9;
      for (let x = pad; x + c.w + pad <= side; x += 2) {
        let y = 0;
        for (let i = x; i < x + c.w + pad; i++) if (sky[i] > y) y = sky[i];
        if (y < bestY) { bestY = y; best = x; }
      }
      if (best < 0 || bestY + c.h + pad > side) { ok = false; break; }
      c.x = best; c.y = bestY;
      for (let i = best - pad; i < best + c.w + pad; i++) if (i >= 0 && i < side) sky[i] = bestY + c.h + pad;
    }
    if (ok) return side;
  }
}

/**
 * Opaque blobs of an alpha map (Uint8 w*h): bounding boxes [{ x0, y0, x1, y1 (exclusive), area }] in pixels.
 * Labelled on a 4x reduced mask so that the loose bits of one sprite stay together.
 */
export function alphaBlobs(a, w, h, { thr = 128, minArea = 2000 } = {}) {
  const k = 4, mw = Math.ceil(w / k), mh = Math.ceil(h / k), m = new Uint8Array(mw * mh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a[y * w + x] >= thr) m[(y >> 2) * mw + (x >> 2)] = 1;
  const blobs = [], stack = [];
  for (let s = 0; s < mw * mh; s++) {
    if (m[s] !== 1) continue;
    const b = { x0: 1e9, y0: 1e9, x1: -1, y1: -1, area: 0 };
    stack.push(s); m[s] = 2;
    while (stack.length) {
      const i = stack.pop(), x = i % mw, y = (i / mw) | 0;
      b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); b.area++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= mw || ny >= mh) continue;
        const j = ny * mw + nx;
        if (m[j] === 1) { m[j] = 2; stack.push(j); }
      }
    }
    const blob = { x0: b.x0 * k, y0: b.y0 * k, x1: Math.min(w, (b.x1 + 1) * k), y1: Math.min(h, (b.y1 + 1) * k), area: b.area * k * k };
    if (blob.area >= minArea) blobs.push(blob);
  }
  return blobs.sort((p, q) => q.area - p.area);
}

export const webp = (data, w, h, c, size, opts) => sharp(data, { raw: { width: w, height: h, channels: c } }).resize(size, size, { fit: 'fill' }).webp(opts).toBuffer();

// ---------------------------------------------------------------------------------------------
// GLB writer
// ---------------------------------------------------------------------------------------------

/**
 * parts: [{ name, geom, material: { name, color, normal, arm (WebP buffers), alphaMode, alphaCutoff, doubleSided, roughness, colorFactor } }]
 * Writes one GLB: single node + mesh, one primitive per part, WebP textures, meshopt compression.
 */
export async function writeGlb(file, name, parts) {
  await MeshoptEncoder.ready;
  const doc = new Document();
  doc.getRoot().getAsset().generator = 'yard-world scripts/assets/plants-woody.mjs (glTF-Transform)';
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh(name);
  const texCache = new Map(), matCache = new Map();
  const tex = (buf, label) => {
    if (!buf) return null;
    if (!texCache.has(buf)) texCache.set(buf, doc.createTexture(label).setImage(buf).setMimeType('image/webp'));
    return texCache.get(buf);
  };
  for (const part of parts) {
    const m = part.material;
    let mat = matCache.get(m);
    if (!mat) {
      mat = doc.createMaterial(m.name).setMetallicFactor(0)
        .setRoughnessFactor(m.arm ? 1 : m.roughness ?? 0.8).setDoubleSided(!!m.doubleSided).setAlphaMode(m.alphaMode ?? 'OPAQUE');
      if (m.alphaMode === 'MASK') mat.setAlphaCutoff(m.alphaCutoff ?? 0.5);
      if (m.color) mat.setBaseColorTexture(tex(m.color, m.name + '_color'));
      if (m.colorFactor) mat.setBaseColorFactor(m.colorFactor);
      if (m.normal) mat.setNormalTexture(tex(m.normal, m.name + '_normal'));
      if (m.arm) { const t = tex(m.arm, m.name + '_arm'); mat.setOcclusionTexture(t).setMetallicRoughnessTexture(t); }
      matCache.set(m, mat);
    }
    const g = part.geom, nv = g.pos.length / 3;
    const prim = doc.createPrimitive().setMaterial(mat)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(g.pos).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(g.nrm).setBuffer(buffer))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(g.uv).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(nv > 65535 ? g.idx : Uint16Array.from(g.idx)).setBuffer(buffer));
    if (g.col) prim.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(g.col).setBuffer(buffer));
    mesh.addPrimitive(prim);
  }
  doc.createScene(name).addChild(doc.createNode(name).setMesh(mesh));
  doc.createExtension(EXTTextureWebP).setRequired(true);
  await doc.transform(dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(file, doc);
  return fs.statSync(file).size;
}

/** Translate so (cx, cz) sits on the Y axis and `ground` is y = 0; optional per-axis scale applied first. */
export function place(g, { cx = 0, cz = 0, ground = 0, scale = [1, 1, 1] } = {}) {
  const pos = new Float32Array(g.pos.length), nrm = new Float32Array(g.nrm.length);
  for (let i = 0; i < g.pos.length; i += 3) {
    pos[i] = (g.pos[i] - cx) * scale[0]; pos[i + 1] = (g.pos[i + 1] - ground) * scale[1]; pos[i + 2] = (g.pos[i + 2] - cz) * scale[2];
    const n = norm([g.nrm[i] / scale[0], g.nrm[i + 1] / scale[1], g.nrm[i + 2] / scale[2]]);
    nrm[i] = n[0]; nrm[i + 1] = n[1]; nrm[i + 2] = n[2];
  }
  return { ...g, pos, nrm };
}

export function bounds(geoms) {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (const g of geoms) for (let i = 0; i < g.pos.length; i++) { const k = i % 3; if (g.pos[i] < min[k]) min[k] = g.pos[i]; if (g.pos[i] > max[k]) max[k] = g.pos[i]; }
  const r = (x) => +x.toFixed(3);
  return { min: min.map(r), max: max.map(r), size: max.map((x, k) => r(x - min[k])) };
}
