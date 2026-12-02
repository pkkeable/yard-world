// Takes screenshots headlessly and reports the measured frame cost.
//   node scripts/screenshots.mjs --tag check                      (views: eye, top, pool, overview)
//   node scripts/screenshots.mjs --tag test --views eye --q low --time 18 --browser webkit --layout tiny
//   node scripts/screenshots.mjs --dist ...                       uses the production build in dist/ (run `npm run build` first)
// Output: screenshots/<tag>-<view>.png (or --out <folder>) and a line of JSON with frame timings per view.
// Views are listed in src/debug.js. The layout is opened read-only: nothing is saved.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser.mjs';
import { createServer, preview } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : fallback; };
const tag = opt('tag', 'shot');
const views = String(opt('views', 'eye,top,pool,overview')).split(',');
const quality = opt('q', 'high');
const outDir = path.resolve(ROOT, opt('out', 'screenshots'));
const width = Number(opt('width', 1920)), height = Number(opt('height', 1080));
const extra = opt('query', '');

fs.mkdirSync(outDir, { recursive: true });
await import('./build-asset-index.mjs');
let server, base;
if (opt('dist', false)) {
  server = await preview({ root: ROOT, preview: { port: 0, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
  base = server.resolvedUrls.local[0];
} else {
  server = await createServer({ root: ROOT, server: { port: 0, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
  base = server.resolvedUrls.local[0];
}

const browser = await launchBrowser(opt('browser', 'chromium'));
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

const time = opt('time', null);
const layout = opt('layout', null);
const url = `${base}?readonly=1${layout ? `&layout=${layout}` : ''}&ui=${opt('ui', '0')}&q=${quality}${time ? `&time=${time}` : ''}${extra ? `&${extra}` : ''}`;
const load = async () => {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__yard, null, { timeout: 90000 });
};
await load();
const results = {};
for (const view of views) {
  const file = path.join(outDir, `${tag}-${view.replace(/[^a-z0-9.-]+/gi, '_')}.png`);
  for (let attempt = 1; ; attempt++) {
    try {
      await page.evaluate((v) => window.__yard.view(v), view);
      await page.waitForTimeout(400);
      await page.screenshot({ path: file });
      results[view] = opt('measure', true) === 'false' ? null : await page.evaluate(() => window.__yard.measure(90));
      break;
    } catch (err) {
      // the dev server reloads the page when source files change; start that view again
      if (attempt >= 4) throw err;
      await page.waitForTimeout(1500);
      await load();
    }
  }
  console.log(`${path.relative(ROOT, file)}  ${results[view] ? JSON.stringify(results[view]) : ''}`);
}
if (problems.length) console.log(`\nConsole problems (${problems.length}):\n` + [...new Set(problems)].slice(0, 25).join('\n'));
await browser.close();
await (server.close ? server.close() : server.httpServer.close());
process.exit(0);
