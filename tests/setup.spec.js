// Things about the project itself rather than the app on screen: it only listens on this Mac,
// the Node version is stated consistently, the one-command start is in place, and the built site
// carries the licence notices of the code bundled into it.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveConfig } from 'vite';
import { test, expect, ROOT, OUT, BUILT_URL } from './helpers.js';
import { collectNotices, thirdPartyNotices, NOTICES_FILE } from '../scripts/third-party.mjs';

test.skip(({ browserName }) => browserName !== 'chromium', 'no browser involved: once is enough');

test('the app is served on 127.0.0.1 only', async () => {
  const config = await resolveConfig({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js') }, 'serve');
  expect(config.server.host).toBe('127.0.0.1');
  expect(config.server.strictPort).toBe(true);
  expect(config.preview.host).toBe('127.0.0.1');
  // and the running test server really is unreachable through this Mac's network address
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  test.skip(!lan, 'this Mac has no network address to try');
  const reachable = await new Promise((resolve) => {
    const s = net.connect({ host: lan, port: 5199, timeout: 1500 });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
  expect(reachable, 'nothing answers on this Mac\'s network address').toBe(false);
});

// .nvmrc is the one version everything is tested on. package.json "engines" is the range that is expected
// to work: its floor is what Vite itself asks for, and start.command refuses only below that floor.
const nodeFacts = () => {
  const nvmrc = fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8').trim();
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const floor = /^>=(\d+)\.(\d+)$/.exec(pkg.engines.node);
  return { nvmrc, pkg, floor: floor && [Number(floor[1]), Number(floor[2])] };
};

test('the Node range is stated the same way everywhere', () => {
  const { nvmrc, pkg, floor } = nodeFacts();
  expect(floor, 'package.json engines.node is a plain floor, ">=major.minor", with no upper limit').not.toBeNull();
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  expect(lock.packages[''].engines.node, 'package-lock.json repeats it').toBe(pkg.engines.node);
  // the floor is not lower than what Vite supports (its range is "^20.19.0 || >=22.12.0": a floor of
  // 22.12 or more, or one inside 20.19+, is inside it; 21 and anything under 20.19 are not)
  const vite = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/vite/package.json'), 'utf8')).engines.node;
  const viteFloor = /(?:^|\|\|\s*)>=(\d+)\.(\d+)\.\d+\s*$/.exec(vite);
  expect(viteFloor, `Vite's engines range ("${vite}") ends in an open ">=x.y.z"`).not.toBeNull();
  expect(floor[0] > Number(viteFloor[1]) || (floor[0] === Number(viteFloor[1]) && floor[1] >= Number(viteFloor[2])), `the floor ${floor.join('.')} is inside Vite's range "${vite}"`).toBe(true);
  // the tested version is inside the range, and the tests themselves run on a supported Node
  expect(Number(nvmrc), '.nvmrc is a major version inside the range').toBeGreaterThanOrEqual(floor[0] + (floor[1] > 0 ? 1 : 0));
  const [major, minor] = process.versions.node.split('.').map(Number);
  expect(major > floor[0] || (major === floor[0] && minor >= floor[1]), `the tests run on a supported Node (this is ${process.versions.node})`).toBe(true);
  if (String(major) !== nvmrc) test.info().annotations.push({ type: 'note', description: `ran on Node ${process.versions.node}; the tested version is ${nvmrc}` });
  // start.command and the README say the same
  const start = fs.readFileSync(path.join(ROOT, 'start.command'), 'utf8');
  expect(start).toContain(`MIN_MAJOR=${floor[0]}; MIN_MINOR=${floor[1]}`);
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  expect(readme).toContain(`Tested on Node ${nvmrc}`);
  expect(readme).toContain(`${floor.join('.')} or newer`);
  expect(readme, 'and says that the other versions are untested').toMatch(/untested/);
  expect(pkg.os, 'no os / cpu limit: it installs on any machine').toBeUndefined();
  expect(pkg.cpu).toBeUndefined();
});

test('start.command lets a supported Node through with a warning and refuses only an older one', () => {
  const { nvmrc, floor } = nodeFacts();
  // a stand-in "node" that only reports a version, first on the PATH (no other Node is installed here)
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'yard-node-'));
  try {
    fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\ncase "$1" in -v|--version) echo "v$FAKE_NODE_VERSION";; -p) echo "$FAKE_NODE_VERSION";; *) exit 1;; esac\n', { mode: 0o755 });
    // the folders start.command would otherwise put in front of the PATH come after the stand-in
    const PATH = [bin, `/opt/homebrew/opt/node@${nvmrc}/bin`, '/opt/homebrew/bin', '/usr/bin', '/bin'].join(':');
    const check = (version) => {
      try {
        const out = execFileSync(path.join(ROOT, 'start.command'), ['--check'], { env: { ...process.env, PATH, FAKE_NODE_VERSION: version }, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 20_000 });
        return { code: 0, out };
      } catch (err) { return { code: err.status, out: `${err.stdout || ''}${err.stderr || ''}` }; }
    };
    const tested = check(`${nvmrc}.0.0`);
    expect(tested, 'the tested version: no remark').toMatchObject({ code: 0 });
    expect(tested.out).not.toContain('tested with Node');
    for (const version of [`${floor[0]}.${floor[1]}.0`, `${Number(nvmrc) - 2}.3.1`, `${Number(nvmrc) + 1}.0.0`]) {
      const other = check(version);
      expect(other.code, `Node ${version} is let through: ${other.out}`).toBe(0);
      expect(other.out, `Node ${version} gets a warning`).toContain(`tested with Node ${nvmrc} only; this Mac has Node ${version}`);
    }
    for (const version of [`${floor[0]}.${floor[1] - 1}.9`, `${floor[0] - 2}.19.0`, '8.17.0']) {
      const old = check(version);
      expect(old.code, `Node ${version} is refused: ${old.out}`).toBe(1);
      expect(old.out).toContain(`needs Node ${floor.join('.')} or newer`);
    }
    expect(check('nonsense').code, 'a version that cannot be read is refused').toBe(1);
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
});

test('start.command is ready to double-click', () => {
  const file = path.join(ROOT, 'start.command');
  expect(fs.statSync(file).mode & 0o111, 'it is executable').not.toBe(0);
  execFileSync('zsh', ['-n', file]); // throws on a syntax error
  const text = fs.readFileSync(file, 'utf8');
  expect(text).toContain('127.0.0.1:5173');
  expect(text).toContain('npm run dev');
  expect(text, 'other machines get a warning, not a refusal').toContain('tested on macOS on Apple silicon');
});

// ---- licence notices of the bundled packages

test('the built site carries the licence notices of the code bundled into it', async ({ request }) => {
  const file = path.join(OUT, 'dist', NOTICES_FILE);
  expect(fs.existsSync(file), `${NOTICES_FILE} is in the built output`).toBe(true);
  const text = fs.readFileSync(file, 'utf8');
  const shipped = (pkg, name) => fs.readFileSync(path.join(ROOT, 'node_modules', pkg, name), 'utf8').replace(/\r\n/g, '\n').trim();
  // three.js: its MIT licence, word for word, with the copyright line
  const three = shipped('three', 'LICENSE');
  expect(three).toMatch(/The MIT License\s+Copyright © 2010-\d{4} three\.js authors/);
  expect(three).toContain('The above copyright notice and this permission notice shall be included in');
  expect(text, 'the three.js MIT notice, unchanged').toContain(three);
  // N8AO: the licence file the package ships, and what its package.json says beside it
  expect(text, 'the N8AO licence file, unchanged').toContain(shipped('n8ao', 'LICENSE'));
  const n8ao = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/n8ao/package.json'), 'utf8'));
  expect(text).toContain(`n8ao ${n8ao.version}\npackage.json "license": "${n8ao.license}"`);
  // the meshoptimizer decoder that three.js carries has a notice of its own
  expect(text).toMatch(/This file is part of meshoptimizer library and is distributed under the terms of MIT License\.\nCopyright \(C\) 2016-\d{4}, by \S/);
  // exactly the packages that are in the bundle have an entry (postprocessing is installed, but none of it is bundled)
  const entries = [...text.matchAll(/^={20,}\n(\S+) \d/gm)].map((m) => m[1]);
  expect(entries).toEqual(['n8ao', 'three']);
  const js = fs.readdirSync(path.join(OUT, 'dist/assets')).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(OUT, 'dist/assets', f), 'utf8')).join('\n');
  expect(js, 'the bundle really has no postprocessing code in it').not.toMatch(/EffectPass|EffectComposer.{0,40}postprocessing|pmndrs/);
  // and the built site serves it
  const res = await request.get(`${BUILT_URL}/${NOTICES_FILE}`);
  expect(res.status()).toBe(200);
  expect(await res.text()).toBe(text);
});

test('a bundled package without a licence file stops the build', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yard-notices-'));
  try {
    const make = (name, files) => { for (const [f, body] of Object.entries(files)) { const to = path.join(dir, 'node_modules', name, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, body); } return path.join(dir, 'node_modules', name, 'index.js'); };
    const good = make('with-licence', { 'package.json': '{"name":"with-licence","version":"1.2.3","license":"MIT"}', 'LICENSE.md': 'Permission is hereby granted (test text)', 'index.js': 'export default 1;' });
    const scoped = make('@scope/inner', { 'package.json': '{"name":"@scope/inner","version":"0.1.0"}', 'COPYING': 'Copying terms (test text)', 'index.js': '/* Copyright (c) someone, vendored */\nexport default 2;' });
    const bad = make('no-licence', { 'package.json': '{"name":"no-licence","version":"3.0.0","license":"MIT"}', 'index.js': 'export default 3;' });
    const own = path.join(dir, 'src/main.js');

    const fine = collectNotices([good, scoped, own, `${good}?v=1`]);
    expect(fine.missing).toEqual([]);
    expect(fine.packages.map((p) => p.name)).toEqual(['@scope/inner', 'with-licence']);
    expect(fine.text).toContain('with-licence 1.2.3\npackage.json "license": "MIT"');
    expect(fine.text).toContain('Permission is hereby granted (test text)');
    expect(fine.text).toContain('@scope/inner 0.1.0\npackage.json "license": (none)');
    expect(fine.text).toContain('Copying terms (test text)');
    expect(fine.text, 'a notice at the top of a bundled file is kept').toContain('Copyright (c) someone, vendored');
    expect(collectNotices([good, bad]).missing).toEqual(['no-licence']);

    // the plugin itself: emits the file, or reports an error naming the package
    const run = (ids) => {
      const got = { emitted: null, error: null };
      const bundle = { 'a.js': { type: 'chunk', modules: Object.fromEntries(ids.map((id) => [id, { renderedLength: 10 }])) }, 'a.css': { type: 'asset' } };
      try { thirdPartyNotices().generateBundle.call({ emitFile: (f) => { got.emitted = f; }, error: (m) => { throw new Error(m); } }, {}, bundle); } catch (err) { got.error = err.message; }
      return got;
    };
    expect(run([good, own])).toMatchObject({ error: null, emitted: { type: 'asset', fileName: NOTICES_FILE } });
    const stopped = run([good, bad]);
    expect(stopped.emitted).toBeNull();
    expect(stopped.error).toContain('no-licence');
    expect(run([own]).error, 'a bundle with no package in it at all is a mistake too').toContain('No third-party package');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CREDITS.md records what N8AO says about its licence, as the installed package says it', () => {
  const credits = fs.readFileSync(path.join(ROOT, 'CREDITS.md'), 'utf8');
  const n8ao = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/n8ao/package.json'), 'utf8'));
  const head = fs.readFileSync(path.join(ROOT, 'node_modules/n8ao/LICENSE'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2);
  expect(credits).toContain(`N8AO](https://github.com/N8python/n8ao) ${n8ao.version}`);
  expect(credits).toContain(`\`"license": "${n8ao.license}"\``);
  expect(credits).toContain(`"${head[0]}" / "${head[1]}"`);
  expect(credits, 'no bare one-word licence claim for N8AO').not.toMatch(/N8AO\]\([^)]*\) \((ISC|CC0)[^)]*\)/);
  expect(credits).toContain(NOTICES_FILE);
});

test('every package file the app imports is pre-bundled by the dev server (no reload when a part is first used)', async () => {
  const src = path.join(ROOT, 'src');
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
  const imported = new Set();
  for (const f of files(src)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/from '([^'.\/][^']*)'/g)) imported.add(m[1]);
  const config = await (await import('../vite.config.js')).default({ mode: 'development', command: 'serve' });
  expect([...imported].sort()).toEqual([...config.optimizeDeps.include].sort());
});
