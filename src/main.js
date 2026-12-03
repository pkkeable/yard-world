// Start-up: pick the layout, load it, start the app, build the buttons.
//
// Address options (all optional):
//   ?layout=<name>   which layout to show (a file name in layouts/ without ".json")
//   ?local=0         do not connect to the file on disk; behave like a hosted copy of the site
//   ?readonly=1      just look: nothing is saved anywhere (used for screenshots and measurements)
//   ?q=high|low|auto picture quality     ?time=15.5  clock time     ?ui=0  hide the controls
import { App } from './app.js';
import { onProgress } from './engine/assets.js';
import { installDebug } from './debug.js';
import { LayoutFile } from './layout/io.js';
import { checkLayout } from './layout/validate.js';
import { listLayouts, fetchLayout, diskLayoutFile } from './layout/localfile.js';
import { pieceTypes, loadPieceTypes } from './pieces/index.js';
import { speciesTypes, loadSpecies } from './plants/index.js';

const DEMO = import.meta.env.MODE === 'demo'; // the hosted demo: see demo.js
const REMEMBER = 'yard.layout'; // the layout picked last time
const canvas = document.getElementById('view');
const loading = document.getElementById('loading');
// Loading progress. The app finds what it needs as it goes (the layout first, then the textures, sky and models
// it uses), so the total grows while files arrive, and a bare done / total runs backwards (67% down to 13% on a
// slow phone connection). The bar counts against at least FLOOR files (the sample yard loads about 50) and never
// moves back.
const FLOOR = 40;
const bar = loading.querySelector('.bar');
let shown = 0;
const showProgress = (pct) => {
  if (pct <= shown) return;
  shown = pct;
  bar.firstElementChild.style.width = `${pct}%`;
  bar.setAttribute('aria-valuenow', String(pct));
  loading.querySelector('.pct').textContent = `${pct}%`;
};
const stopProgress = onProgress(({ pending, total }) => showProgress(Math.floor(((total - pending) / Math.max(total, FLOOR)) * 100)));

async function start() {
  const app = new App(canvas);
  window.__app = app;
  const [index] = await Promise.all([listLayouts(), loadPieceTypes(), loadSpecies()]);
  const check = (l) => checkLayout(l, { pieceTypes, species: speciesTypes });
  const messages = [];
  const params = new URLSearchParams(location.search);

  // which layout: the address, else the one picked last time, else the default
  const names = index.layouts.map((l) => l.name);
  if (!names.length) throw new Error('There are no layouts to show. Put a layout file in the layouts folder.');
  let remembered = null;
  if (!DEMO) try { remembered = localStorage.getItem(REMEMBER); } catch { /* storage blocked */ }
  const asked = params.get('layout');
  const name = [asked, remembered, index.default].find((n) => n && names.includes(n)) || names[0];
  if (asked && asked !== name) messages.push(`There is no layout called “${asked}”, so this is “${name}”.`);

  const readonly = params.get('readonly') === '1';
  const onDisk = !DEMO && index.writable && !readonly && params.get('local') !== '0';
  const file = new LayoutFile(app.store, { check, layoutName: name, demo: DEMO, persist: !DEMO && !readonly && !onDisk, onMessage: (text, kind) => (app.ui ? app.ui.toast(text, kind === 'error' ? 12000 : 8000) : messages.push(text)) });
  app.file = file;
  app.layouts = { ...index, current: name, onDisk, readonly, remember: (n) => { try { localStorage.setItem(REMEMBER, n); } catch { /* storage blocked */ } } };

  // the working copy kept in this browser wins over the shipped file (never when the layout is on disk)
  const shipped = async () => {
    const parsed = await fetchLayout(name);
    if (!parsed) throw new Error(`The layout “${name}” could not be read.`);
    return check(parsed);
  };
  const first = file.workingCopy() || await shipped();
  if (!first.layout) throw new Error(first.errors[0] || 'the layout could not be read');
  await app.init(first.layout);
  app.store.skipped = first.skipped;
  const { buildUI } = await import('./ui/ui.js');
  app.ui = await buildUI(app);
  const { buildEditPanels } = await import('./ui/editpanel.js');
  buildEditPanels(app, app.ui, file);
  if (DEMO) { /* nothing to connect to: changes stay in the tab */ }
  else if (onDisk) await file.useLocal(diskLayoutFile(name));
  else if (!readonly) {
    const restored = await file.restore();
    if (restored === 'needs-permission') app.ui.toast(`Click “Reconnect ${file.fileName}” (in Change things) to keep saving to your file.`, 8000);
  }
  for (const m of messages) app.ui.toast(m, 7000);
  installDebug(app);
  await app.settled(3);
  stopProgress();
  showProgress(100);
  loading.classList.add('done');
  setTimeout(() => loading.remove(), 600);
}

start().catch((err) => {
  console.error(err);
  loading.querySelector('.title').textContent = 'Sorry — the yard could not be loaded.';
  const detail = document.createElement('div');
  detail.className = 'detail';
  detail.textContent = String(err && err.message ? err.message : err);
  loading.querySelector('.box').append(detail);
});
