// Started by Playwright before the tests (see playwright.config.js). It
//   1. makes a throwaway copy of layouts/ in test-results/layouts and points the app at it,
//   2. builds the static site into test-results/dist (in a process of its own, as `npm run build` would),
//   3. builds the hosted demo into test-results/dist-demo (`vite build --mode demo`),
//   4. serves the app three times on 127.0.0.1: as `npm run dev` does, the built site as plain static
//      files, and the demo as plain static files under /yard-world/ (the path GitHub Pages gives it).
// Playwright waits for /__yard/ready, which only answers once all of that is up.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'test-results');
const layouts = path.join(OUT, 'layouts'), dist = path.join(OUT, 'dist'), distDemo = path.join(OUT, 'dist-demo');
const devPort = Number(process.env.YARD_DEV_PORT || 5199), builtPort = Number(process.env.YARD_BUILT_PORT || 5198), demoPort = Number(process.env.YARD_DEMO_PORT || 5197);
const DEMO_PATH = '/yard-world/';

fs.rmSync(layouts, { recursive: true, force: true });
fs.mkdirSync(layouts, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'layouts'))) if (f.endsWith('.json')) fs.copyFileSync(path.join(ROOT, 'layouts', f), path.join(layouts, f));
process.env.YARD_LAYOUTS_DIR = layouts;
process.env.YARD_BACKUPS_DIR = path.join(OUT, 'backups'); // the copies the server keeps of replaced layouts go here, not into the project
fs.rmSync(process.env.YARD_BACKUPS_DIR, { recursive: true, force: true });
process.chdir(ROOT);
await import('../scripts/build-asset-index.mjs');

// ---- the built site: a real production build, served as nothing but files
const viteBuild = (outDir, ...more) => execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', ...more, '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } });
viteBuild(dist);
viteBuild(distDemo, '--mode', 'demo');
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json', webp: 'image/webp', svg: 'image/svg+xml', png: 'image/png', glb: 'model/gltf-binary', hdr: 'application/octet-stream', wasm: 'application/wasm', txt: 'text/plain; charset=utf-8' };
/** Nothing but files: `folder` served at `prefix`. Anything else, and any method but GET / HEAD, is refused. */
const staticSite = (folder, prefix = '/') => http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://yard').pathname);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('this is a static site'); return; }
  if (!url.startsWith(prefix)) { res.writeHead(404); res.end('not found'); return; }
  const file = path.join(folder, url.slice(prefix.length) || 'index.html');
  if (!file.startsWith(folder + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
const listen = (server, port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
const built = staticSite(dist), demo = staticSite(distDemo, DEMO_PATH);
await listen(built, builtPort);
await listen(demo, demoPort);

// ---- the app as `npm run dev` serves it
let ready = false;
const dev = await createServer({
  root: ROOT, logLevel: 'warn',
  server: { host: '127.0.0.1', port: devPort, strictPort: true },
  plugins: [{ name: 'yard-test-ready', configureServer(server) { server.middlewares.use('/__yard/ready', (req, res) => { res.writeHead(ready ? 200 : 503); res.end(ready ? 'ready' : 'starting'); }); } }],
});
await dev.listen();
// load the app's modules once, so the first test does not pay for (or get reloaded by) dependency bundling
try { await dev.warmupRequest('/src/main.js'); await dev.waitForRequestsIdle?.(); } catch { /* the first page load does it instead */ }
ready = true;
console.log(`yard test servers: dev http://127.0.0.1:${devPort}/  built http://127.0.0.1:${builtPort}/  demo http://127.0.0.1:${demoPort}${DEMO_PATH}  layouts ${path.relative(ROOT, layouts)}`);

const stop = async () => { await Promise.allSettled([dev.close(), new Promise((r) => built.close(r)), new Promise((r) => demo.close(r))]); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
