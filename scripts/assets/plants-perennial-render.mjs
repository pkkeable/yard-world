// Render one or more .glb / .gltf files to a PNG contact sheet with three.js + Playwright,
// so a plant model can be looked at without starting the app.
//
//   node scripts/assets/plants-perennial-render.mjs <out.png> <file.glb> [more.glb ...] [--views=front,top] [--cell=640]
//
// Each model gets one row; each view one column. Paths are relative to the project root.
// The page loads three.js r187 from node_modules through a throwaway local HTTP server and
// gives GLTFLoader the MeshoptDecoder (the GLBs use EXT_meshopt_compression + EXT_texture_webp).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm' };

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#8f9aa3;overflow:hidden}canvas{display:block}
.label{position:absolute;color:#fff;font:14px/1.3 Helvetica,Arial,sans-serif;background:rgba(0,0,0,.55);padding:3px 7px;white-space:pre}</style>
<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
</head><body><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
const q = new URLSearchParams(location.search);
const files = JSON.parse(q.get('files')); const views = q.get('views').split(','); const cell = +q.get('cell');
const W = cell * views.length, H = cell * files.length;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setSize(W, H);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.25;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
const info = [];
renderer.setScissorTest(true);
for (let r = 0; r < files.length; r++) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x9fb4c7);
  scene.add(new THREE.HemisphereLight(0xdfeaff, 0x6b6052, 2.4));
  const sun = new THREE.DirectionalLight(0xfff1dd, 4.2); sun.position.set(2.5, 4.5, 3); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.01; scene.add(sun);
  const gltf = await loader.loadAsync('/' + files[r]);
  const obj = gltf.scene; scene.add(obj);
  let tris = 0, meshes = 0; const mats = new Set();
  obj.traverse((o) => { if (o.isMesh) { meshes++; o.castShadow = true; o.receiveShadow = true; mats.add(o.material);
    const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  const box = new THREE.Box3().setFromObject(obj); const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
  const rad = Math.max(size.x, size.y, size.z) * 0.5;
  const s = Math.max(rad * 3, 0.6);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(s * 6, s * 6), new THREE.MeshStandardMaterial({ color: 0x3d3630, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = Math.min(0, box.min.y) - 0.001; ground.receiveShadow = true; scene.add(ground);
  // 1 m reference pole with 0.25 m bands, 0.15 m to the right of the model
  for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.25, 0.02), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffffff : 0xd03030 }));
    m.position.set(box.max.x + 0.15, 0.125 + i * 0.25, c.z); scene.add(m); }
  const d = sun.shadow.camera; d.left = -s; d.right = s; d.top = s; d.bottom = -s; d.near = 0.1; d.far = 30; d.updateProjectionMatrix();
  sun.target.position.copy(c); scene.add(sun.target); sun.position.copy(c).add(new THREE.Vector3(2.5, 4.5, 3));
  for (let v = 0; v < views.length; v++) {
    const cam = new THREE.PerspectiveCamera(35, 1, 0.01, 200);
    const fit = Math.max(rad, 0.1) / Math.tan(THREE.MathUtils.degToRad(17.5)) * 1.3;
    const view = views[v];
    if (view === 'front') cam.position.set(c.x, Math.max(c.y, 0.2) + fit * 0.12, c.z + fit);
    else if (view === 'side') cam.position.set(c.x + fit, Math.max(c.y, 0.2) + fit * 0.12, c.z);
    else if (view === 'top') cam.position.set(c.x, c.y + fit, c.z + 0.001);
    else if (view === 'walk') { cam.position.set(c.x + 1.2, 1.65, c.z + 3.05); }  // standing 10 ft away, eye height
    else if (view === 'aerial') cam.position.set(c.x + fit * 0.5, c.y + fit * 0.75, c.z + fit * 0.6);
    else cam.position.set(c.x + fit * 0.62, c.y + fit * 0.45, c.z + fit * 0.72); // 'iso'
    cam.lookAt(c.x, view === 'walk' ? Math.min(c.y, 0.9) : c.y, c.z);
    const x = v * cell, y = (files.length - 1 - r) * cell;
    renderer.setViewport(x, y, cell, cell); renderer.setScissor(x, y, cell, cell); renderer.render(scene, cam);
  }
  const alpha = [...mats].map((m) => (m.alphaTest > 0 ? 'MASK@' + m.alphaTest : m.transparent ? 'BLEND' : 'OPAQUE')).join('/');
  const txt = files[r].split('/').pop() + '   ' + Math.round(tris) + ' tris, ' + meshes + ' mesh, ' + mats.size + ' mat (' + alpha + ')\\n' +
    'size x ' + size.x.toFixed(2) + '  y ' + size.y.toFixed(2) + '  z ' + size.z.toFixed(2) + ' m   min.y ' + box.min.y.toFixed(3) + '   pole = 1 m';
  const el = document.createElement('div'); el.className = 'label'; el.textContent = txt; el.style.left = '6px'; el.style.top = (r * cell + 6) + 'px'; document.body.appendChild(el);
  info.push({ file: files[r], tris: Math.round(tris), meshes, materials: mats.size, alpha, size: size.toArray(), min: box.min.toArray(), max: box.max.toArray() });
}
window.__info = info; window.__done = true;
</script></body></html>`;

export async function renderModels(outPng, files, { views = ['iso', 'front', 'top'], cell = 560 } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (url.pathname === '/__render.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); return; }
    const file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const browser = await launchBrowser();   // Playwright's own Chromium, as the tests and screenshots use
  try {
    const page = await browser.newPage({ viewport: { width: cell * views.length, height: cell * files.length } });
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    const rel = files.map((f) => path.relative(ROOT, path.resolve(ROOT, f)).split(path.sep).join('/'));
    await page.goto(`http://127.0.0.1:${port}/__render.html?cell=${cell}&views=${views.join(',')}&files=${encodeURIComponent(JSON.stringify(rel))}`);
    try { await page.waitForFunction('window.__done === true', null, { timeout: 120000 }); }
    catch (e) { throw new Error('render failed: ' + errors.join(' | ')); }
    await page.waitForTimeout(150);
    fs.mkdirSync(path.dirname(path.resolve(ROOT, outPng)), { recursive: true });
    await page.screenshot({ path: path.resolve(ROOT, outPng) });
    const info = await page.evaluate('window.__info');
    if (errors.length) console.warn('page errors:', errors.join(' | '));
    return info;
  } finally { await browser.close(); server.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
  const rest = args.filter((a) => !a.startsWith('--'));
  const [out, ...files] = rest;
  if (!out || !files.length) { console.error('usage: node scripts/assets/plants-perennial-render.mjs out.png a.glb [b.glb] [--views=iso,front,top] [--cell=560]'); process.exit(1); }
  const info = await renderModels(out, files, { views: opt.views ? opt.views.split(',') : undefined, cell: opt.cell ? +opt.cell : undefined });
  for (const i of info) console.log(JSON.stringify(i));
}
