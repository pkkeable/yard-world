import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkLayout } from './src/layout/validate.js'; // plain JS, nothing from the browser: the same check the app runs
import { thirdPartyNotices } from './scripts/third-party.mjs';

// `npm run dev` serves the app on this Mac only (127.0.0.1) and gives it the layouts on disk.
// `npm run build` writes a static site to dist/ with a read-only copy of every layout and the licence
// notices of the bundled packages (THIRD-PARTY-NOTICES.txt).
// base './' keeps every path relative, so the built site also works from a sub-folder.
// `npm run build:demo` (vite build --mode demo) writes the hosted demo: the sample yard only, no way to
// save anywhere but a download, and none of the code that talks to the layouts endpoint (see src/demo.js).

const LAYOUT_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/; // file name without ".json"
const DEFAULT_LAYOUT = 'sample-yard';
const MAX_BYTES = 5e6; // the largest layout the endpoint takes

/** A file's revision: a fingerprint of its bytes, so any change to the content changes it and nothing else does. */
const revisionOf = (bytes) => `"${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"`;
const readOrNull = (file) => { try { return fs.readFileSync(file); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } };

/**
 * The layouts live in layouts/*.json. While the dev server runs, the app reads and writes them
 * through this small endpoint, which is why saving works the same in Safari and Chrome:
 *
 *   GET  /__yard/layouts              -> { default, layouts: [{ name, modified }] }
 *   GET  /__yard/layouts/<name>.json  -> the file (ETag: its revision, a fingerprint of the content)
 *   PUT  /__yard/layouts/<name>.json  -> write it, and answer with the new ETag. Every PUT must say which:
 *                                        "If-Match: <revision>" writes only if the file still has that revision (else 412);
 *                                        "If-None-Match: *" only creates: an existing file is never replaced (409).
 *                                        With neither, nothing is written (428).
 *
 * It can only touch *.json files directly inside the layouts folder (a path with ".." or "\" in it is
 * refused, 400), only writes what the app's own check accepts as a layout (400 otherwise; fields and
 * piece types the app does not know are fine), takes at most 5 MB (413), and refuses requests that
 * come from another site's page.
 * YARD_LAYOUTS_DIR points it at another folder; the tests use that to work on a throwaway copy.
 */
function yardLayouts({ demo = false } = {}) {
  const dir = path.resolve(process.env.YARD_LAYOUTS_DIR || 'layouts');
  // Safety net: when a layout is overwritten, the version that was replaced is kept as a dated copy in
  // backups/ (at most one every ten minutes per layout, newest 60 kept). With YARD_LAYOUTS_DIR set
  // there are none unless YARD_BACKUPS_DIR says where (the tests do, inside their throwaway folder).
  const backupDir = process.env.YARD_BACKUPS_DIR ? path.resolve(process.env.YARD_BACKUPS_DIR) : process.env.YARD_LAYOUTS_DIR ? null : path.resolve('backups');
  const lastBackup = new Map();
  /** `replaced`: the bytes of the version that has just been replaced (already in memory from the check). */
  const backup = (replaced, name) => {
    if (!backupDir || !replaced || Date.now() - (lastBackup.get(name) || 0) < 10 * 60 * 1000) return;
    try {
      fs.mkdirSync(backupDir, { recursive: true });
      const d = new Date(), two = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
      fs.writeFileSync(path.join(backupDir, `${name}_${stamp}.json`), replaced);
      lastBackup.set(name, Date.now());
      const age = (f) => fs.statSync(path.join(backupDir, f)).mtimeMs;
      const old = fs.readdirSync(backupDir).filter((f) => f.endsWith('.json')).sort((a, b) => age(b) - age(a)).slice(60);
      for (const f of old) fs.unlinkSync(path.join(backupDir, f));
    } catch { /* a failed backup must never stop a save */ }
  };

  const names = () => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter((f) => f.endsWith('.json') && LAYOUT_NAME.test(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort();
  const index = () => {
    const all = names();
    return {
      default: all.includes(DEFAULT_LAYOUT) ? DEFAULT_LAYOUT : all[0] ?? null,
      layouts: all.map((name) => ({ name, modified: Math.round(fs.statSync(path.join(dir, `${name}.json`)).mtimeMs) })),
    };
  };
  const json = { 'Content-Type': 'application/json; charset=utf-8' };

  return {
    name: 'yard-layouts',
    configureServer(server) {
      server.middlewares.use('/__yard/layouts', (req, res) => {
        const send = (code, body = '', headers = {}) => { res.writeHead(code, { 'Cache-Control': 'no-store', ...headers }); res.end(body); };
        try {
          // a page from some other site must not be able to read or change the layouts
          const origin = req.headers.origin;
          if (origin) {
            let host = '';
            try { host = new URL(origin).host; } catch { /* not a URL */ }
            if (host !== req.headers.host) return send(403, 'This endpoint only answers the yard app itself.');
          }
          // The path is taken as it was sent. Nothing with ".." or "\" in it is ever tidied into a name.
          const sent = req.url.split(/[?#]/)[0];
          let rest;
          try { rest = decodeURIComponent(sent); } catch { return send(400, 'That address is not properly encoded.'); }
          if (/\.\.|\\/.test(sent) || /\.\.|\\/.test(rest)) return send(400, 'A layout address cannot contain ".." or "\\".');
          rest = rest.replace(/^\/+/, '');
          if (rest === '') return req.method === 'GET' ? send(200, JSON.stringify(index()), json) : send(405, 'GET only');
          const name = rest.endsWith('.json') ? rest.slice(0, -5) : '';
          if (!LAYOUT_NAME.test(name)) return send(404, 'No such layout. Names use lower-case letters, digits, "-" and "_".');
          const file = path.join(dir, `${name}.json`);
          if (req.method === 'GET' || req.method === 'HEAD') {
            const bytes = readOrNull(file);
            if (!bytes) return send(404, `There is no layouts/${name}.json`);
            const headers = { ...json, ETag: revisionOf(bytes), 'X-Modified': String(Math.round(fs.statSync(file).mtimeMs)) };
            return send(200, req.method === 'HEAD' ? '' : bytes, headers);
          }
          if (req.method === 'PUT') {
            // Too large: nothing of it is kept, and once the upload has finished arriving the answer is 413.
            // (Answering sooner and closing would cut the connection under the sender, who then never sees the answer.)
            const chunks = [];
            let size = 0, tooLarge = Number(req.headers['content-length']) > MAX_BYTES;
            req.on('data', (chunk) => {
              if (tooLarge) return;
              size += chunk.length;
              if (size > MAX_BYTES) { tooLarge = true; chunks.length = 0; } else chunks.push(chunk);
            });
            req.on('end', () => {
              if (tooLarge) return send(413, 'That is too large to be a layout (5 MB at most).');
              let tmp = null;
              try {
                const bytes = Buffer.concat(chunks);
                // never write something the app could not use as a layout (the check works on a copy: the
                // bytes that were sent are what gets written, unknown fields and all)
                let parsed;
                try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)); } catch (err) { return send(400, `That is not valid JSON: ${err.message}`); }
                const { errors, layout } = checkLayout(parsed);
                if (errors.length || !layout) return send(400, errors[0] || 'That is not a yard layout.');
                // Everything from here to the answer happens in one go (no awaiting), so two requests to
                // this server cannot get between each other's check and write.
                fs.mkdirSync(dir, { recursive: true });
                tmp = path.join(dir, `.${name}.${crypto.randomUUID()}.json.tmp`); // a scratch file of this write's own
                fs.writeFileSync(tmp, bytes, { flag: 'wx' });
                if (req.headers['if-none-match'] === '*') {
                  // create only: a hard link fails if the name exists, however many requests arrive together
                  try { fs.linkSync(tmp, file); } catch (err) {
                    if (err.code === 'EEXIST') return send(409, `layouts/${name}.json already exists.`);
                    try { fs.copyFileSync(tmp, file, fs.constants.COPYFILE_EXCL); } catch (err2) { // a disk without hard links
                      if (err2.code === 'EEXIST') return send(409, `layouts/${name}.json already exists.`);
                      throw err2;
                    }
                  }
                } else {
                  const expected = req.headers['if-match'];
                  if (expected === undefined) return send(428, 'Say which version this replaces (If-Match) or that it is a new file (If-None-Match: *); nothing was written.');
                  // The check and the swap sit next to each other, with nothing in between but the
                  // comparison: another program has the least possible time to change the file unseen.
                  const current = readOrNull(file);
                  if (!current || revisionOf(current) !== expected) return send(412, 'The file has changed since it was last read; nothing was written.');
                  fs.renameSync(tmp, file); // swap it in whole: a reader never sees half a file
                  tmp = null;
                  backup(current, name); // afterwards, from the bytes read for the check
                }
                return send(200, '', { ETag: revisionOf(bytes), 'X-Modified': String(Math.round(fs.statSync(file).mtimeMs)) });
              } catch (err) { return res.headersSent ? undefined : send(500, String(err.message || err)); }
              finally { if (tmp) fs.rmSync(tmp, { force: true }); }
            });
            return undefined;
          }
          return send(405, 'GET or PUT only');
        } catch (err) { return send(500, String(err.message || err)); }
      });
    },
    // the built site carries a read-only copy of the layouts (it saves through the browser instead)
    generateBundle() {
      const all = index();
      // the hosted demo carries the sample yard and nothing else
      const list = demo ? { default: DEFAULT_LAYOUT, layouts: all.layouts.filter((l) => l.name === DEFAULT_LAYOUT) } : all;
      if (!list.layouts.length) this.error(`The demo needs layouts/${DEFAULT_LAYOUT}.json.`);
      this.emitFile({ type: 'asset', fileName: 'layouts/index.json', source: JSON.stringify({ default: list.default, layouts: list.layouts.map(({ name }) => ({ name })) }) });
      for (const { name } of list.layouts) this.emitFile({ type: 'asset', fileName: `layouts/${name}.json`, source: fs.readFileSync(path.join(dir, `${name}.json`)) });
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [yardLayouts({ demo: mode === 'demo' }), thirdPartyNotices()],
  build: {
    target: 'es2022', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0,
    // three.js and N8AO go into a file of their own ("vendor"): it only changes when a package is updated,
    // so a browser that has it keeps it across changes to the app's own code
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/]/ }] } } },
  },
  // Everything the app imports from node_modules, named up front. Left to itself the dev server finds
  // some of these only when a part of the app is first used (the post-processing passes on Best), then
  // re-bundles and reloads the page in the middle of whatever the person was doing, once per fresh install.
  optimizeDeps: {
    include: ['three', 'n8ao',
      ...['controls/OrbitControls.js', 'libs/meshopt_decoder.module.js', 'loaders/GLTFLoader.js', 'loaders/HDRLoader.js', 'objects/Sky.js',
        'postprocessing/EffectComposer.js', 'postprocessing/OutputPass.js', 'postprocessing/SMAAPass.js', 'utils/BufferGeometryUtils.js'].map((f) => `three/examples/jsm/${f}`)],
  },
  server: {
    // This Mac only: never reachable from the network.
    host: '127.0.0.1',
    // Always this address. If something else already has it, stop with a clear message instead of
    // quietly moving to 5174: two copies of the app must never write the same layout files.
    port: 5173,
    strictPort: true,
    // the app notices changes to a layout file by itself; a full page reload would throw away Undo
    watch: { ignored: ['**/layouts/**', '**/backups/**', '**/test-results/**', '**/playwright-report/**', '**/dist/**', '**/.cache/**'] },
  },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
}));
