// Helper for scripts/assets/rocks.mjs: renders .glb / .gltf files to PNG with a tiny three.js
// page driven by Playwright (installed Chrome, headless), so the result can be eyeballed.
// Each PNG shows four views side by side: three 3/4 views around the model and one top-down.
//
// CLI:  node scripts/assets/rocks-render.mjs [--fit] <model> [<model> ...]
//       writes .cache/previews/rocks_<basename>.png for each model.
//   --fit   rescale / re-centre the model in the page (for looking at raw source models);
//           without it the model is shown exactly as stored, on a ground plane at y = 0
//           with a 1 x 1 unit outline, which is how the finished boulders are checked.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './lib.mjs';

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.wasm': 'application/wasm',
};

const PAGE = /* html */ `<!doctype html>
<html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#888}canvas{display:block}</style>
<script type="importmap">{"imports":{
  "three":"/node_modules/three/build/three.module.js",
  "three/addons/":"/node_modules/three/examples/jsm/"}}</script>
</head><body><canvas id="c"></canvas>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

window.renderModel = async (url, fit, size) => {
  const W = size * 4, H = size;
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, true);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xb9c9d8);
  // Daylight: sky fill + warm sun, roughly what the yard scene uses.
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x4a4036, 1.6));
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.4);
  sun.position.set(1.6, 2.4, 1.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: 0.1, far: 8 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.01;
  scene.add(sun);
  // Black mulch stand-in.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0x1d1a17, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const gltf = await loader.loadAsync(url);
  const model = gltf.scene;
  let tris = 0, meshes = 0;
  const textures = {};
  model.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    o.castShadow = true; o.receiveShadow = true;
    tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
      const t = o.material[slot];
      if (t && t.image) textures[slot] = t.image.width + 'x' + t.image.height;
    }
  });
  const holder = new THREE.Group();
  holder.add(model);
  scene.add(holder);
  holder.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(holder);
  const raw = { min: box.min.toArray(), max: box.max.toArray() };
  if (fit) {
    const s = box.getSize(new THREE.Vector3());
    const k = 1 / Math.max(s.x, s.z);
    const c = box.getCenter(new THREE.Vector3());
    holder.scale.setScalar(k);
    holder.position.set(-c.x * k, -box.min.y * k, -c.z * k);
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(holder);
  } else {
    // 1 x 1 unit outline on the ground, to check the normalisation.
    const pts = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([x, z]) => new THREE.Vector3(x, 0.002, z));
    scene.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffd040 })));
  }
  const h = box.max.y;
  const target = new THREE.Vector3(0, Math.max(h, 0.2) * 0.42, 0);
  const cam = new THREE.PerspectiveCamera(26, 1, 0.05, 50);
  const views = [[35, 20], [155, 20], [275, 20], [0, 89.9]];
  renderer.setScissorTest(true);
  views.forEach(([az, el], i) => {
    const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
    const d = 3.1;
    cam.position.set(target.x + d * Math.cos(e) * Math.sin(a), target.y + d * Math.sin(e), target.z + d * Math.cos(e) * Math.cos(a));
    cam.up.set(0, 1, 0);
    if (el > 85) cam.up.set(0, 0, -1);
    cam.lookAt(target);
    renderer.setViewport(i * size, 0, size, size);
    renderer.setScissor(i * size, 0, size, size);
    renderer.render(scene, cam);
  });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return { tris, meshes, textures, raw, shown: { min: box.min.toArray(), max: box.max.toArray() }, gl: renderer.getContext().getParameter(renderer.getContext().VERSION) };
};
window.ready = true;
</script></body></html>`;

function serve() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/__rocks_render.html') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(PAGE);
      }
      const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
      if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
      const data = await fsp.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404); res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/**
 * Render models to PNG. items: [{ file, out, fit }] — file is a path inside the project
 * (absolute or relative to the project root), out is the PNG path to write.
 * Returns [{ file, out, tris, meshes, textures, raw, shown }].
 */
export async function renderModels(items, { size = 440 } = {}) {
  const { launchBrowser } = await import('../browser.mjs');
  const server = await serve();
  const port = server.address().port;
  const browser = await launchBrowser();   // Playwright's own Chromium, as the tests and screenshots use
  const results = [];
  try {
    const page = await browser.newPage({ viewport: { width: size * 4, height: size }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${port}/__rocks_render.html`);
    await page.waitForFunction('window.ready === true', null, { timeout: 30000 }).catch((e) => {
      throw new Error(`render page did not start: ${errors.join(' | ') || e.message}`);
    });
    for (const item of items) {
      const abs = path.isAbsolute(item.file) ? item.file : path.join(ROOT, item.file);
      const rel = '/' + path.relative(ROOT, abs).split(path.sep).map(encodeURIComponent).join('/');
      const info = await page.evaluate(([u, f, s]) => window.renderModel(u, f, s), [rel, !!item.fit, size]);
      await fsp.mkdir(path.dirname(item.out), { recursive: true });
      await page.locator('#c').screenshot({ path: item.out });
      results.push({ file: abs, out: item.out, ...info });
    }
    if (errors.length) console.warn('render page messages:', errors.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const fit = args.includes('--fit');
  const files = args.filter((a) => !a.startsWith('--'));
  if (!files.length) {
    console.error('usage: node scripts/assets/rocks-render.mjs [--fit] <model.glb|model.gltf> ...');
    process.exit(1);
  }
  const items = files.map((f) => {
    const abs = path.resolve(f);
    if (!fs.existsSync(abs)) throw new Error(`no such file: ${f}`);
    return { file: abs, fit, out: path.join(ROOT, '.cache', 'previews', `rocks_${path.basename(f).replace(/\.[^.]+$/, '')}.png`) };
  });
  for (const r of await renderModels(items)) {
    console.log(path.relative(ROOT, r.out), '|', r.tris, 'tris |', JSON.stringify(r.textures), '| bbox', JSON.stringify(r.shown));
  }
}
