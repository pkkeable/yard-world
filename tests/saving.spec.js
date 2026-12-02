// Saving: the layouts folder (every browser), the rules that protect a person's file, the optional
// File System Access path (Chromium), and the built site.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect, ROOT, LAYOUTS, BACKUPS, BUILT_URL, freshLayout, openYard, waitSaved, enterEdit, get, layoutPath, diskItem } from './helpers.js';

/**
 * A request sent exactly as written: no client-side tidying of ".." in the path.
 * Resolves to the status code. `body` may be a string, or a list of pieces to send without a Content-Length.
 */
const raw = (method, rawPath, body = null, headers = {}) => new Promise((resolve, reject) => {
  const pieces = Array.isArray(body) ? body : null;
  const type = body ? { 'Content-Type': 'application/json' } : {};
  const length = body && !pieces ? { 'Content-Length': Buffer.byteLength(body) } : {};
  const req = http.request({ host: '127.0.0.1', port: 5199, method, path: rawPath, headers: { ...type, ...length, ...headers } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject);
  if (pieces) { for (const piece of pieces) req.write(piece); req.end(); } else req.end(body ?? undefined);
});

/** A PUT whose headers go out now and whose body goes out when `finish()` is called. `finish()` resolves to the status code. */
const slowPut = (rawPath, body, headers = {}) => {
  const req = http.request({ host: '127.0.0.1', port: 5199, method: 'PUT', path: rawPath, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } });
  const status = new Promise((resolve, reject) => { req.on('error', reject); req.on('response', (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); });
  req.flushHeaders();
  return { finish: () => { req.end(body); return status; } };
};

/** The layout's text with one item's x changed, as another program editing that one line would leave it. */
const withX = (text, id, x) => text.split('\n').map((l) => (l.includes(`"id": "${id}"`) ? l.replace(/"x": [0-9.]+/, `"x": ${x}`) : l)).join('\n');

const realHashes = () => Object.fromEntries(fs.readdirSync(path.join(ROOT, 'layouts')).map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'layouts', f))).digest('hex')]));

test.describe('layouts on disk (npm run dev)', () => {
  test('an edit is saved; an edit made by another program shows up', async ({ page }, testInfo) => {
    const real = realHashes();
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    await waitSaved(page);
    expect(await page.evaluate(() => window.__app.file.status().text)).toBe(`Saved to layouts/${layout}.json`);
    await page.evaluate(() => window.__app.store.update('boulder-1', { x: 7.7 }));
    await expect.poll(() => diskItem(layout, 'boulder-1').x, { timeout: 8000 }).toBe(7.7);
    // someone else (a text editor, a coding agent) moves the sun deck 3 ft left in the file
    const x = (await get(page, 'sun-deck')).x;
    const text = fs.readFileSync(layoutPath(layout), 'utf8');
    fs.writeFileSync(layoutPath(layout), text.split('\n').map((l) => (l.includes('"id": "sun-deck"') ? l.replace(/"x": [0-9.]+/, `"x": ${x - 3}`) : l)).join('\n'));
    await page.waitForFunction((want) => window.__app.store.get('sun-deck').x === want, x - 3, { timeout: 10_000 });
    await page.evaluate(() => window.__app.store.undo());
    expect((await get(page, 'sun-deck')).x, 'Undo brings the app\'s own version back').toBe(x);
    // a file left broken by another program is not saved over
    await waitSaved(page);
    const broken = fs.readFileSync(layoutPath(layout), 'utf8').replace('"version": 1,', '"version": 1,,');
    fs.writeFileSync(layoutPath(layout), broken);
    await page.waitForFunction(() => window.__app.file.status().state === 'error', null, { timeout: 10_000 });
    await page.evaluate(() => window.__app.store.update('boulder-2', { x: 12 }));
    await page.waitForTimeout(1500);
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'the broken file is left alone').toBe(broken);
    // …until the person saves on purpose (⌘S)
    await enterEdit(page);
    await page.keyboard.press('Meta+s');
    await expect.poll(() => { try { return diskItem(layout, 'boulder-2').x; } catch { return null; } }, { timeout: 8000 }).toBe(12);
    expect(realHashes(), 'the real layouts folder was not touched').toEqual(real);
  });

  test('a save that is waiting never goes out over a file that was broken or changed from outside', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    await waitSaved(page);
    const good = fs.readFileSync(layoutPath(layout), 'utf8');
    const broken = good.replace('"version": 1,', '"version": 1,,');
    await page.exposeFunction('__outside', (text) => fs.writeFileSync(layoutPath(layout), text));
    // An edit arms the autosave (it goes out 700 ms later). Inside that time another program leaves the
    // file broken, and the app notices (as it does every second and a half, or when its window gets the focus).
    const took = await page.evaluate(async (text) => {
      const app = window.__app, t0 = performance.now();
      app.store.update('boulder-1', { x: 6.6 });
      await window.__outside(text);
      await app.file._checkDisk();
      while (app.file.status().state !== 'error') await new Promise((r) => setTimeout(r, 10));
      return performance.now() - t0;
    }, broken);
    expect(took, 'all of that happened before the waiting save was due').toBeLessThan(600);
    await page.waitForTimeout(1500);
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'the waiting save did not go out over the broken file').toBe(broken);
    expect(await page.evaluate(() => window.__app.file.status().state)).toBe('error');
    // nor does leaving the page send it
    await page.evaluate(() => { window.__app.store.update('boulder-1', { x: 6.7 }); window.__app.file._flush(); });
    await page.waitForTimeout(500);
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'leaving the page did not send it either').toBe(broken);

    // The same with a usable change from outside: it is loaded, and the waiting save is dropped, so the
    // file keeps the other program's bytes exactly (here: its own spacing at the end).
    fs.writeFileSync(layoutPath(layout), good);
    await page.waitForFunction(() => window.__app.file.status().state === 'saved', null, { timeout: 10_000 });
    const outside = `${withX(good, 'sun-deck', 41)}\n\n`;
    await page.evaluate(async (text) => {
      const app = window.__app;
      app.store.update('boulder-1', { x: 6.8 });
      await window.__outside(text);
      await app.file._checkDisk();
      while (app.store.get('sun-deck').x !== 41) await new Promise((r) => setTimeout(r, 10));
    }, outside);
    await page.waitForTimeout(1500);
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'the outside change is on disk byte for byte').toBe(outside);
    expect((await get(page, 'sun-deck')).x).toBe(41);
  });

  test('an edit made just before leaving the page is still saved', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    await waitSaved(page);
    // autosave waits 0.7 s after an edit; reload before that has passed
    await page.evaluate(() => window.__app.store.update('boulder-1', { x: 8.4 }));
    await page.reload({ waitUntil: 'load' });
    await expect.poll(() => diskItem(layout, 'boulder-1').x, { timeout: 8000 }).toBe(8.4);
    await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
    expect((await get(page, 'boulder-1')).x).toBe(8.4);
    // …but never over a change another program made in the meantime
    await waitSaved(page);
    await page.evaluate(() => { window.__app.file._startPolling = () => {}; clearInterval(window.__app.file._poll); }); // stop the 1.5 s look at the file
    const text = fs.readFileSync(layoutPath(layout), 'utf8');
    await page.waitForTimeout(30); // a later modification time than the app's own save
    fs.writeFileSync(layoutPath(layout), text.replace('"x": 8.4', '"x": 20'));
    await page.evaluate(() => window.__app.store.update('boulder-2', { x: 14 }));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
    expect(diskItem(layout, 'boulder-1').x, 'the other program\'s change is still in the file').toBe(20);
    expect((await get(page, 'boulder-1')).x).toBe(20);
  });

  test('an outside edit that lands between the app reading the file and writing it is not lost', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    await waitSaved(page);
    await page.evaluate(() => { window.__app.file._startPolling = () => {}; clearInterval(window.__app.file._poll); }); // only the save itself looks at the file
    // another program saves the file at the worst moment: after the app last looked, before its own write lands
    const outside = withX(fs.readFileSync(layoutPath(layout), 'utf8'), 'boulder-1', 20);
    let puts = 0;
    await page.route(`**/__yard/layouts/${layout}.json`, async (route) => {
      if (route.request().method() === 'PUT' && ++puts === 1) fs.writeFileSync(layoutPath(layout), outside);
      await route.continue();
    });
    await page.evaluate(() => window.__app.store.update('boulder-2', { x: 14 }));
    await expect.poll(() => puts, { timeout: 8000 }).toBeGreaterThan(0);
    await page.waitForFunction(() => window.__app.file.status().state === 'saved', null, { timeout: 10_000 });
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'the other program\'s save is still in the file, byte for byte').toBe(outside);
    // the app shows what is in the file (so "saved" is true), says why, and Undo has the edit made here
    expect((await get(page, 'boulder-1')).x).toBe(20);
    await expect(page.locator('.toast')).toContainText('changed outside the app');
    expect(await page.evaluate(async () => (await import('/src/layout/serialize.js')).serializeLayout(window.__app.store.layout, window.__app.store.skipped)), 'what the app calls saved is what the file holds').toBe(outside);
    await page.unroute(`**/__yard/layouts/${layout}.json`);
    await page.evaluate(() => window.__app.store.undo());
    expect((await get(page, 'boulder-2')).x, 'Undo brings back the edit made here').toBe(14);
    await expect.poll(() => diskItem(layout, 'boulder-2').x, { timeout: 8000 }).toBe(14);
  });

  test('an outside edit is noticed even when the modification time of the file does not move', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    await waitSaved(page);
    // some tools (and coarse clocks) leave a changed file with the time it had before
    const { atime, mtime } = fs.statSync(layoutPath(layout));
    fs.writeFileSync(layoutPath(layout), withX(fs.readFileSync(layoutPath(layout), 'utf8'), 'boulder-1', 21));
    fs.utimesSync(layoutPath(layout), atime, mtime);
    await page.waitForFunction(() => window.__app.store.get('boulder-1').x === 21, null, { timeout: 10_000 });
    await page.evaluate(() => window.__app.store.update('boulder-2', { x: 15 }));
    await expect.poll(() => diskItem(layout, 'boulder-2').x, { timeout: 8000 }).toBe(15);
    expect(diskItem(layout, 'boulder-1').x, 'the outside edit is still there after the app saved').toBe(21);
  });

  test('"Save as" writes a new file and the layout menu switches between them', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    const copy = `${layout.slice(0, 50)}-copy`;
    await openYard(page, { layout });
    await enterEdit(page);
    await page.evaluate(() => window.__app.store.update('boulder-1', { x: 9 }));
    page.once('dialog', (d) => d.accept(`  ${copy.toUpperCase()}.json `)); // typed sloppily on purpose
    await page.getByRole('button', { name: 'Save as…' }).click();
    await page.waitForURL(new RegExp(`layout=${copy}`));
    await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
    expect(fs.existsSync(layoutPath(copy)), 'the new file exists in the layouts folder').toBe(true);
    expect((await get(page, 'boulder-1')).x).toBe(9);
    await waitSaved(page);
    const menu = page.getByLabel('Layout', { exact: true });
    await expect(menu).toHaveValue(copy);
    // the same name again is refused instead of overwriting
    await enterEdit(page);
    page.once('dialog', (d) => d.accept(copy));
    await page.getByRole('button', { name: 'Save as…' }).click();
    await expect(page.locator('.toast')).toContainText('already a layout called');
    // back to the first one through the menu
    await menu.selectOption(layout);
    await page.waitForURL(new RegExp(`layout=${layout}(&|$)`));
    await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
    expect(await page.evaluate(() => window.__app.layouts.current)).toBe(layout);
    // an address that names a layout that is not there falls back, and says so
    await openYard(page, { layout: 'no-such-layout' });
    await expect(page.locator('.toast')).toContainText('no layout called');
  });

  test('the endpoint only serves layouts, and only to the app itself', async ({ request }, testInfo) => {
    const layout = freshLayout(testInfo);
    const list = await (await request.get('/__yard/layouts')).json();
    expect(list.default).toBe('sample-yard');
    expect(list.layouts.map((l) => l.name)).toContain(layout);
    expect((await request.get(`/__yard/layouts/${layout}.json`)).status()).toBe(200);
    for (const bad of ['Sample.json', 'x.txt', '.hidden.json', 'a/b.json']) {
      expect((await request.get(`/__yard/layouts/${bad}`)).status(), `GET ${bad}`).toBe(404);
    }
    // ".." or "\" anywhere in the path (written out or percent-encoded), sent untidied, and broken
    // percent-encoding are refused outright
    for (const bad of ['../../package.json', '%2e%2e/%2e%2e/package.json', '..%2F..%2Fpackage.json', '%2E%2E%5Cpackage.json', 'a\\b.json', 'a%5Cb.json', `../layouts/${layout}.json`, '%zz.json', '%E0%A4%A.json', `${layout}%.json`]) {
      expect(await raw('GET', `/__yard/layouts/${bad}`), `GET ${bad}`).toBe(400);
    }
    const good = fs.readFileSync(layoutPath(layout), 'utf8');
    const put = (name, data, headers = {}) => request.put(`/__yard/layouts/${name}`, { data, headers: { 'Content-Type': 'application/json', ...headers } });
    expect((await put(`${layout}.json`, good, { Origin: 'http://evil.example' })).status(), 'a page from another site').toBe(403);
    expect((await put(`${layout}.json`, '{"name":"not a layout"}')).status(), 'JSON that is not a layout').toBe(400);
    expect((await put(`${layout}.json`, '{ nope')).status(), 'not JSON at all').toBe(400);
    for (const bad of ['../outside.json', '..%2Foutside.json', '%2e%2e/outside.json', '..\\outside.json', 'x/../outside.json', '%zz.json']) {
      expect(await raw('PUT', `/__yard/layouts/${bad}`, good), `PUT ${bad}`).toBe(400);
    }
    expect(fs.existsSync(path.join(LAYOUTS, 'outside.json')) || fs.existsSync(path.join(LAYOUTS, '..', 'outside.json')), 'no "outside.json" anywhere').toBe(false);
    // too large: answered with 413 (not a dropped connection), with or without a Content-Length
    expect(await raw('PUT', `/__yard/layouts/${layout}.json`, ' '.repeat(5e6 + 1)), 'an oversize body').toBe(413);
    expect(await raw('PUT', `/__yard/layouts/${layout}.json`, Array.from({ length: 6 }, () => ' '.repeat(1e6))), 'an oversize body sent in pieces').toBe(413);
    expect((await put(`${layout}.json`, good, { 'If-None-Match': '*' })).status(), 'refuse-to-overwrite').toBe(409);
    expect((await put(`${layout}.json`, good, { 'If-Match': '"0123456789abcdef"' })).status(), 'write-only-if-unchanged, with a stale revision').toBe(412);
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'none of that changed the file').toBe(good);
    // write-only-if-unchanged with the revision the file has now; the answer carries the new revision
    const revision = (await request.get(`/__yard/layouts/${layout}.json`)).headers().etag;
    const changed = good.replace('"version": 1,', '"version": 1, "note": "changed",');
    const written = await put(`${layout}.json`, changed, { 'If-Match': revision });
    expect(written.status()).toBe(200);
    expect(written.headers().etag).toBe((await request.get(`/__yard/layouts/${layout}.json`)).headers().etag);
    expect(written.headers().etag).not.toBe(revision);
    expect((await put(`${layout}.json`, good, { 'If-Match': revision })).status(), 'the old revision no longer works').toBe(412);
    expect(fs.readFileSync(layoutPath(layout), 'utf8')).toBe(changed);
    // a PUT that says neither "only if unchanged" nor "only if new" is refused: nothing is ever written blind
    expect((await put(`${layout}.json`, good)).status(), 'a PUT with no precondition').toBe(428);
    expect((await put(`${layout}.json`, good, { 'If-Match': '*' })).status(), '"If-Match: *" is not a revision').toBe(412);
    expect(fs.readFileSync(layoutPath(layout), 'utf8')).toBe(changed);
    // the version a save replaces is kept as a dated copy, exactly the bytes that were replaced
    const copies = fs.readdirSync(BACKUPS).filter((f) => f.startsWith(`${layout}_`));
    expect(copies.length, 'one backup of this layout').toBe(1);
    expect(fs.readFileSync(path.join(BACKUPS, copies[0]), 'utf8')).toBe(good);
  });

  test('the endpoint only writes a usable layout, and leaves the file alone otherwise', async ({ request }, testInfo) => {
    const layout = freshLayout(testInfo);
    const good = fs.readFileSync(layoutPath(layout), 'utf8');
    const revision = async () => (await request.get(`/__yard/layouts/${layout}.json`)).headers().etag;
    const put = async (data, headers = {}) => request.put(`/__yard/layouts/${layout}.json`, { data, headers: { 'Content-Type': 'application/json', 'If-Match': await revision(), ...headers } });
    // a file some other program left next to the layout is not this endpoint's scratch space
    const bystander = `${layoutPath(layout)}.tmp`;
    fs.writeFileSync(bystander, 'not ours');
    const notLayouts = ['{"yard":true}', '{"yard":{"width":65,"depth":37}}', '{"yard":{"width":"wide","depth":37},"pieces":[]}', '{"yard":{"width":65,"depth":37},"pieces":{}}', '[]', 'null', '7'];
    for (const body of notLayouts) {
      expect((await put(body)).status(), `PUT ${body}`).toBe(400);
      expect(fs.readFileSync(layoutPath(layout), 'utf8'), `${body} left the file byte for byte as it was`).toBe(good);
    }
    // things the app does not know are kept, exactly as sent: unknown fields, unknown types, entries it would skip
    const odd = '{ "version": 1, "futureThing": { "a": [1, 2] },\n  "yard": { "width": 40, "depth": 30, "soil": "clay" },\n  "pieces": [{ "id": "ufo", "type": "flying_saucer", "x": 5, "z": 5, "beam": true }, { "id": "no-type" }],\n  "beds": [{ "id": "bad-bed", "points": [[1, 2]] }],\n  "plants": [{ "id": "p1", "species": "triffid", "x": 1, "z": 1 }] }\n';
    expect((await put(odd)).status(), 'unknown fields and types').toBe(200);
    expect(fs.readFileSync(layoutPath(layout), 'utf8')).toBe(odd);
    expect(fs.readFileSync(bystander, 'utf8'), 'the other program\'s file is untouched').toBe('not ours');
    fs.rmSync(bystander);
    expect(fs.readdirSync(LAYOUTS).filter((f) => f.includes('.tmp')), 'no scratch files are left behind').toEqual([]);
  });

  test('two "Save as" requests for the same new name: exactly one wins', async ({ request }, testInfo) => {
    const layout = freshLayout(testInfo);
    const name = `${layout.slice(0, 50)}-twice`;
    fs.rmSync(layoutPath(name), { force: true });
    const good = fs.readFileSync(layoutPath(layout), 'utf8');
    const bodies = [good.replace('"version": 1,', '"version": 1, "from": "first",'), good.replace('"version": 1,', '"version": 1, "from": "second",')];
    // both requests are under way (headers received) before either sends its layout
    const puts = bodies.map((body) => slowPut(`/__yard/layouts/${name}.json`, body, { 'If-None-Match': '*' }));
    await new Promise((r) => setTimeout(r, 300));
    const statuses = [await puts[0].finish(), await puts[1].finish()];
    expect(statuses, 'one is written, the other is told the name is taken').toEqual([200, 409]);
    expect(fs.readFileSync(layoutPath(name), 'utf8'), 'the file is the winner\'s').toBe(bodies[0]);
    // and four at once
    for (let round = 0; round < 5; round++) {
      fs.rmSync(layoutPath(name));
      const all = await Promise.all([...bodies, ...bodies].map((body) => raw('PUT', `/__yard/layouts/${name}.json`, body, { 'If-None-Match': '*' })));
      expect(all.slice().sort(), `statuses ${all}`).toEqual([200, 409, 409, 409]);
    }
    fs.rmSync(layoutPath(name));
    expect((await request.get('/__yard/layouts')).ok()).toBe(true);
  });
});

test.describe('rules that protect the file (browser-only mode, as on a hosted copy)', () => {
  test('working copy, autosave, outside edits and broken files', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    await openYard(page, { layout, query: 'q=low&local=0' });
    expect(await page.evaluate((n) => !localStorage.getItem(`yard.working.v1:${n}`) && window.__app.file.status().state === 'none', layout),
      'just opening the app does not create a working copy or claim unsaved changes').toBe(true);
    const io = await page.evaluate(async () => {
      const app = window.__app, file = app.file, store = app.store;
      const { serializeLayout } = await import('/src/layout/serialize.js');
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      // a stand-in for a file handle: what the app sees of a connected file
      const disk = { text: serializeLayout(store.layout), modified: 1 };
      const outside = (text) => { disk.text = text; disk.modified++; };
      file.handle = {
        name: 'yard.json',
        queryPermission: async () => 'granted', requestPermission: async () => 'granted',
        getFile: async () => ({ lastModified: disk.modified, text: async () => disk.text }),
        createWritable: async () => { let buf = ''; return { write: async (t) => { buf += t; }, close: async () => { disk.text = buf; disk.modified++; } }; },
      };
      file.fileName = 'yard.json';
      const out = {};
      out.synced = await file._sync();
      // a) an edit autosaves
      store.update('boulder-1', { x: 6.6 });
      await wait(1300);
      out.autosaved = disk.text.split('\n').some((l) => l.includes('"boulder-1"') && l.includes('"x": 6.6'));
      // b) another program edits the file: move the sun deck 3 ft left
      const fp = store.get('sun-deck').x;
      const moved = (t, x) => t.split('\n').map((l) => (l.includes('"id": "sun-deck"') ? l.replace(/"x": [0-9.]+/, `"x": ${x}`) : l)).join('\n');
      outside(moved(disk.text, fp - 3));
      await file._checkDisk();
      out.outsideEditShown = store.get('sun-deck').x === fp - 3;
      // c) the outside edit lands just before an autosave: it must win, not be overwritten
      store.update('boulder-2', { x: 9 });
      outside(moved(disk.text, fp - 5));
      await wait(1300);
      out.raceFileKept = disk.text.includes(`"x": ${fp - 5}`) && store.get('sun-deck').x === fp - 5;
      store.undo(); out.raceUndoKeepsMyEdit = store.get('boulder-2').x === 9; store.redo();
      await wait(1300);
      // d) the file is left broken by something else: the app must not save over it
      const broken = disk.text.replace('"version": 1,', '"version": 1,,');
      outside(broken);
      await file._checkDisk();
      store.update('boulder-3', { x: 50 });
      await wait(1300);
      out.brokenUntouched = disk.text === broken && file.status().state === 'error';
      await file.save(); // …until the person presses Save layout
      out.saveReplacesBroken = disk.text !== broken && disk.text.includes('"boulder-3"');
      // e) an entry the app cannot use stays in the file
      outside(disk.text.replace('"beds": [', '"beds": [\n    { "id": "bed-typo", "points": [["0", 37], [1, 2], [3, 4]] },'));
      await file._checkDisk();
      out.badBedHidden = !store.get('bed-typo');
      store.update('boulder-4', { x: 58 });
      await wait(1300);
      out.badBedKept = disk.text.includes('"bed-typo"');
      // f) a JSON file that is not a layout is refused
      out.wrongFileRefused = file.hooks.check({ name: 'something-else', version: '0.1.0', scripts: {} }).errors.length > 0;
      // g) numbers the app did not change are written exactly as they were
      outside(disk.text.replace(/"latitude": [0-9.]+/, '"latitude": 12.34567'));
      await file._checkDisk();
      store.update('boulder-5', { x: 61 });
      await wait(1300);
      out.exactNumbers = disk.text.includes('"latitude": 12.34567');
      return out;
    });
    expect(io).toEqual({ synced: true, autosaved: true, outsideEditShown: true, raceFileKept: true, raceUndoKeepsMyEdit: true, brokenUntouched: true, saveReplacesBroken: true, badBedHidden: true, badBedKept: true, wrongFileRefused: true, exactNumbers: true });
    expect(await page.evaluate((n) => !!localStorage.getItem(`yard.working.v1:${n}`), layout), 'a working copy is kept in the browser').toBe(true);
  });

  test('a failed "Save layout" keeps a broken file protected; an outside edit with an unchanged file time is not overwritten', async ({ page }, testInfo) => {
    const layout = freshLayout(testInfo);
    await openYard(page, { layout, query: 'q=low&local=0' });
    const out = await page.evaluate(async () => {
      const app = window.__app, file = app.file, store = app.store;
      const { serializeLayout } = await import('/src/layout/serialize.js');
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      // a stand-in for a picked file whose modification time only moves when the test says so
      const disk = { text: serializeLayout(store.layout), modified: 1, failWrites: 0, writes: 0 };
      file.handle = {
        name: 'yard.json',
        queryPermission: async () => 'granted', requestPermission: async () => 'granted',
        getFile: async () => ({ lastModified: disk.modified, text: async () => disk.text }),
        createWritable: async () => {
          if (disk.failWrites > 0) { disk.failWrites--; throw new Error('the disk is full'); }
          let buf = '';
          return { write: async (t) => { buf += t; }, close: async () => { disk.text = buf; disk.modified++; disk.writes++; } };
        },
      };
      file.fileName = 'yard.json';
      const res = {};
      res.synced = await file._sync();
      // a) another program changes the file and the file time does not move (coarse clocks, restored files)
      const fp = store.get('sun-deck').x;
      const moved = (t, x) => t.split('\n').map((l) => (l.includes('"id": "sun-deck"') ? l.replace(/"x": [0-9.]+/, `"x": ${x}`) : l)).join('\n');
      disk.text = moved(disk.text, fp - 4);
      store.update('boulder-1', { x: 6.6 });
      await wait(1300);
      res.sameTimeEditKept = disk.text.includes(`"x": ${fp - 4}`) && store.get('sun-deck').x === fp - 4;
      // …and it is noticed without an edit, too
      disk.text = moved(disk.text, fp - 6);
      await file._checkDisk();
      res.sameTimeEditSeen = store.get('sun-deck').x === fp - 6;
      // b) the file is left broken; "Save layout" is pressed but the write fails
      const broken = disk.text.replace('"version": 1,', '"version": 1,,');
      disk.text = broken; disk.modified++;
      await file._checkDisk();
      disk.failWrites = 1;
      res.saveFailed = (await file.save()) === false;
      store.update('boulder-2', { x: 9 });
      await wait(1300);
      res.stillProtected = disk.text === broken && file.status().state === 'error';
      // the next "Save layout" works and autosave is back
      res.saved = (await file.save()) === true && disk.text.includes('"boulder-2"') && disk.text !== broken;
      store.update('boulder-3', { x: 50 });
      await wait(1300);
      res.autosaveBack = disk.text.split('\n').some((l) => l.includes('"boulder-3"') && l.includes('"x": 50'));
      return res;
    });
    expect(out).toEqual({ synced: true, sameTimeEditKept: true, sameTimeEditSeen: true, saveFailed: true, stillProtected: true, saved: true, autosaveBack: true });
  });

  test('opening another file while a save is waiting: the edit goes to the old file and the new one is not rewritten', async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== 'chromium', 'needs the File System Access file pickers');
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    await waitSaved(page);
    await enterEdit(page);
    await page.evaluate(async () => {
      const { serializeLayout } = await import('/src/layout/serialize.js');
      const dir = await navigator.storage.getDirectory();
      const handle = await dir.getFileHandle('other-yard.json', { create: true });
      const w = await handle.createWritable();
      const other = JSON.parse(JSON.stringify(window.__app.store.layout));
      other.pieces.find((p) => p.id === 'boulder-2').x = 21;
      window.__otherText = `${serializeLayout(other)}\n\n`; // spacing of its own, so a rewrite would show
      await w.write(window.__otherText); await w.close();
      window.__writes = 0;
      const real = handle.createWritable.bind(handle);
      handle.createWritable = (...a) => { window.__writes++; return real(...a); };
      window.__other = handle;
      window.showOpenFilePicker = async () => [handle];
    });
    // an edit (its save is due in 700 ms), then straight to "Open file…"
    await page.evaluate(() => window.__app.store.update('boulder-1', { x: 13.5 }));
    await page.getByRole('button', { name: 'Open file…' }).click();
    await page.waitForFunction(() => window.__app.store.get('boulder-2').x === 21);
    await page.waitForTimeout(1500);
    expect(diskItem(layout, 'boulder-1').x, 'the edit made just before reached the file it was made in').toBe(13.5);
    expect(await page.evaluate(async () => (await (await window.__other.getFile()).text()) === window.__otherText), 'the opened file is byte for byte as it was').toBe(true);
    expect(await page.evaluate(() => window.__writes), 'nothing was written to the opened file').toBe(0);
    await expect(page.locator('#ui .status')).toHaveText('Saved to other-yard.json');
  });

  test('the File System Access path works on a real file handle', async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== 'chromium', 'Safari has no File System Access file pickers; it uses the layouts folder (above) or upload/download (below)');
    const layout = freshLayout(testInfo);
    await openYard(page, { layout });
    await enterEdit(page);
    expect(await page.evaluate(() => window.__app.file.supported)).toBe(true);
    // a real FileSystemFileHandle (in the browser's private file system) handed over in place of the
    // picker dialog, which a test cannot click through
    await page.evaluate(async () => {
      const { serializeLayout } = await import('/src/layout/serialize.js');
      const dir = await navigator.storage.getDirectory();
      const handle = await dir.getFileHandle('picked-yard.json', { create: true });
      const w = await handle.createWritable();
      const layout = JSON.parse(JSON.stringify(window.__app.store.layout));
      layout.pieces.find((p) => p.id === 'boulder-1').x = 11; // so we can tell it was really read
      await w.write(serializeLayout(layout)); await w.close();
      window.__picked = handle;
      window.showOpenFilePicker = async () => [handle];
    });
    await page.getByRole('button', { name: 'Open file…' }).click();
    await page.waitForFunction(() => window.__app.store.get('boulder-1').x === 11);
    await expect(page.locator('#ui .status')).toHaveText('Saved to picked-yard.json');
    const before = fs.readFileSync(layoutPath(layout), 'utf8');
    await page.evaluate(() => window.__app.store.update('boulder-1', { x: 13 }));
    await expect.poll(() => page.evaluate(async () => JSON.parse(await (await window.__picked.getFile()).text()).pieces.find((p) => p.id === 'boulder-1').x), { timeout: 8000 }).toBe(13);
    expect(fs.readFileSync(layoutPath(layout), 'utf8'), 'the layouts/ file is no longer written once another file is open').toBe(before);
  });
});

test.describe('the built site (npm run build)', () => {
  test('shows the layouts, keeps changes in the browser and saves to a file', async ({ page, browserName }) => {
    await openYard(page, { base: BUILT_URL, query: 'q=low' });
    const state = await page.evaluate(() => ({ layout: window.__app.layouts.current, onDisk: window.__app.layouts.onDisk, names: window.__app.layouts.layouts.map((l) => l.name), pieces: window.__app.store.layout.pieces.length, status: window.__app.file.status().state }));
    expect(state).toEqual({ layout: 'sample-yard', onDisk: false, names: ['sample-yard', 'tiny'], pieces: 45, status: 'none' });
    await enterEdit(page);
    await expect(page.getByRole('button', { name: 'Save as…' })).toBeHidden();
    await page.evaluate(() => window.__app.store.update('boulder-1', { x: 8 }));
    expect(await page.evaluate(() => window.__app.file.status().state)).toBe('unsaved');
    // a reload brings the working copy back
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
    expect((await get(page, 'boulder-1')).x, 'the change survived a reload (kept in the browser)').toBe(8);
    await enterEdit(page);
    if (browserName === 'webkit') {
      // Safari: "Save layout" downloads the file
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save layout' }).click()]);
      const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
      expect(saved.pieces.find((p) => p.id === 'boulder-1').x).toBe(8);
      // …and "Open layout" takes a file back in
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Open layout' }).click();
      saved.pieces.find((p) => p.id === 'boulder-1').x = 10;
      await (await chooser).setFiles({ name: 'my-yard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
      await page.waitForFunction(() => window.__app.store.get('boulder-1').x === 10);
    } else {
      expect(await page.evaluate(() => window.__app.file.supported), 'Chromium offers the file pickers here').toBe(true);
    }
    // the tiny layout through the menu
    await page.getByLabel('Layout', { exact: true }).selectOption('tiny');
    await page.waitForURL(/layout=tiny/);
    await page.waitForFunction(() => window.__yard && !document.getElementById('loading'), null, { timeout: 120_000 });
    expect(await page.evaluate(() => window.__app.store.layout.yard.width)).toBe(30);
  });
});
