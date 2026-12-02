// The panels shown in "Change things" mode:
//   left  — Add something (the catalog) and the tape measure
//   right — the selected thing: its name, size, position and its own settings, plus Turn / Copy / Remove
//   top   — Undo / Redo, which layout, Save / Save as / Open, and the save status
import { el } from './dom.js';
import { catalogEntries, sizeText, labelFor } from '../catalog.js';
import { pieceTypes, withDefaults } from '../pieces/index.js';
import { speciesTypes } from '../plants/index.js';
import { Store } from '../layout/store.js';
import { feetInches } from '../layout/shapes.js';
import { fetchLayout, createLayout, tidyLayoutName } from '../layout/localfile.js';
import { serializeLayout } from '../layout/serialize.js';

const DEMO = import.meta.env.MODE === 'demo'; // the hosted demo: see ../demo.js

const MATERIAL_CHOICES = [
  ['concrete', 'Concrete'], ['flagstone', 'Flagstone'], ['pea_gravel', 'Pea gravel'], ['mulch_black', 'Black mulch'],
  ['composite_gray', 'Grey composite boards'], ['wood_cedar', 'Cedar boards'], ['concrete_precast', 'Smooth concrete'],
];

export function buildEditPanels(app, ui, file) {
  const edit = app.modes.edit;
  const store = app.store;

  // ---------------------------------------------------------------- top: undo + file
  const layouts = app.layouts || { layouts: [], current: null, onDisk: false };
  const undoBtn = el('button.btn', { text: '↶ Undo', title: 'Undo (⌘Z)', onclick: () => store.undo() });
  const redoBtn = el('button.btn', { text: '↷ Redo', title: 'Redo (⇧⌘Z)', onclick: () => store.redo() });
  // which layout: every file in layouts/ (or every layout shipped with a built copy of the site)
  const goTo = (name) => {
    layouts.remember?.(name);
    const url = new URL(location.href);
    url.searchParams.set('layout', name);
    location.assign(url);
  };
  const picker = el('select', { 'aria-label': 'Layout', title: 'Which layout to show', onchange: () => goTo(picker.value) },
    ...layouts.layouts.map(({ name }) => el('option', { value: name, text: name, selected: name === layouts.current })));
  const saveAsBtn = el('button.btn', { text: 'Save as…', title: 'Save what you see as a new layout file in the layouts folder', onclick: DEMO ? null : () => run(async () => {
    const typed = window.prompt('Name for the new layout (it becomes a file in the layouts folder):', `${layouts.current || 'yard'}-copy`);
    if (typed == null) return;
    const name = tidyLayoutName(typed);
    if (!name) throw new Error('that name has no letters or digits in it');
    try { await createLayout(name, serializeLayout(store.layout, store.skipped)); } catch (err) { ui.toast(err.message, 6000); return; }
    goTo(name);
  }) });
  const openBtn = el('button.btn', { text: layouts.onDisk ? 'Open file…' : 'Open layout', title: DEMO ? 'Show a layout file from this computer. The file itself is not changed.' : 'Choose a layout file anywhere on this computer. Edits are then saved to it automatically.', onclick: () => run(() => file.open()) });
  const saveBtn = el('button.btn', { text: DEMO ? 'Download layout' : 'Save layout', title: DEMO ? 'Download the layout as a JSON file (⌘S)' : 'Save the layout now (⌘S)', onclick: () => run(() => file.save()) });
  const reconnectBtn = el('button.btn.on', { text: 'Reconnect', onclick: () => run(() => file.reconnect()) });
  const status = el('div.status');
  const fileGroup = el('div.group.file', {}, undoBtn, redoBtn, el('span.sep'), el('span.label', { text: 'Layout' }), picker, saveAsBtn, openBtn, saveBtn, reconnectBtn, status);
  ui.top.append(el('div.spacer'), fileGroup);
  if (layouts.layouts.length < 2 && !layouts.onDisk) picker.style.display = picker.previousSibling.style.display = 'none';

  async function run(fn) {
    try { await fn(); } catch (err) { console.error(err); ui.toast(`Sorry, that did not work: ${err.message}`, 6000); }
  }
  const refreshFile = (s = file.status()) => {
    // "Save as" writes into layouts/, so it needs the dev server. "Open file" from the layouts folder is
    // the optional File System Access path (Chrome); on a built copy of the site it is how a file is opened.
    saveAsBtn.style.display = layouts.onDisk ? '' : 'none';
    openBtn.style.display = layouts.onDisk && !file.supported ? 'none' : '';
    // a layouts/ file saves itself; the button is only needed to replace a file that has a mistake in it (⌘S always works)
    saveBtn.style.display = file.local && s.state !== 'error' ? 'none' : '';
    status.title = s.text;
    status.textContent = s.text;
    status.className = 'status' + (!DEMO && (s.state === 'error' || s.state === 'needs-permission' || (s.state === 'unsaved' && !file.handle)) ? ' warn' : '');
    reconnectBtn.style.display = s.state === 'needs-permission' ? '' : 'none';
    reconnectBtn.textContent = `Reconnect ${s.name}`;
  };
  file.hooks.onStatus = refreshFile;
  refreshFile();
  const refreshUndo = () => { undoBtn.disabled = !store.canUndo; redoBtn.disabled = !store.canRedo; };
  store.on(refreshUndo);
  refreshUndo();

  window.addEventListener('keydown', (e) => {
    if (e.target.matches?.('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); store.undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); store.redo(); }
    else if (k === 's') { e.preventDefault(); run(() => file.save()); }
  });

  // ---------------------------------------------------------------- left: add + tools
  const tapeBtn = el('button.btn.wide', { text: '📏 Measure', title: 'Click two points to measure between them (M)', onclick: () => edit.setTool(edit.tool === 'tape' ? 'select' : 'tape') });
  const tapeOut = el('div.note');
  const fitBtn = el('button.btn.small', { text: 'Show whole yard', onclick: () => edit.fit() });
  const roofBox = el('input', { type: 'checkbox', checked: edit.clipRoofs, onchange: () => edit.setOption('clipRoofs', roofBox.checked) });
  const nameBox = el('input', { type: 'checkbox', checked: edit.showNames, onchange: () => edit.setOption('showNames', nameBox.checked) });
  const startOver = el('button.btn.small', { text: 'Start again from the original', title: 'Throw away the changes and go back to the layout as it was shipped', onclick: async () => {
    if (!window.confirm('Go back to the original layout?\n\nEverything you changed will be replaced. (Undo brings your version back.)')) return;
    await run(async () => {
      const { layout, errors } = file.hooks.check(await fetchLayout(layouts.current));
      if (!layout) throw new Error(errors[0] || 'the original layout could not be read');
      edit.select(null);
      store.load(layout, { undoable: true, source: 'reset' });
      ui.toast('Back to the original layout. Undo brings your version back.');
    });
  } });
  const addList = el('div.catalog');
  for (const group of catalogEntries()) {
    const box = el('div.cat-group' + (group.advanced ? '.advanced' : ''), {}, el('div.cat-title', { text: group.title }));
    for (const entry of group.entries) {
      if (!entry.available) continue;
      const b = el('button.btn.small.cat', { text: entry.label, onclick: () => edit.setTool(edit.placing === entry ? 'select' : 'place', entry) });
      b._entry = entry;
      box.append(b);
    }
    if (box.children.length > 1) addList.append(box);
  }
  const left = el('div.panel.left', {},
    el('div.panel-title', { text: 'Tools' }), tapeBtn, tapeOut,
    el('div.row', {}, fitBtn),
    el('label.check', {}, roofBox, ' Hide roofs and tree tops'),
    el('label.check', {}, nameBox, ' Show names'),
    el('div.panel-title', { text: 'Add something' }),
    el('div.note', { text: 'Pick one, then click on the plan to put it there.' }),
    addList,
    // on disk the file IS the layout, so there is no separate original to go back to (git has it)
    ...(layouts.onDisk ? [] : [el('div.panel-title', { text: 'Starting over' }), el('div.row', {}, startOver)]));
  ui.root.append(left);

  app.on((name, data) => {
    if (name === 'edit-tool') {
      tapeBtn.classList.toggle('on', data.tool === 'tape');
      for (const b of addList.querySelectorAll('.cat')) b.classList.toggle('on', data.tool === 'place' && b._entry === data.entry);
      tapeOut.textContent = data.tool === 'tape' ? 'Click where to start, then click where to end.' : '';
    }
    if (name === 'tape' && data) {
      const d = Math.hypot(data.b[0] - data.a[0], data.b[1] - data.a[1]);
      tapeOut.textContent = data.fixed ? `Distance: ${feetInches(d)} (${d.toFixed(1)} ft). Click again to measure something else.` : 'Now click where to end.';
    }
  });

  // ---------------------------------------------------------------- right: the selected thing
  const right = el('div.panel.right');
  ui.root.append(right);

  const numberField = (label, value, { unit = 'ft', step = 0.5, min, max, disabled = false, title } = {}, onset) => {
    const input = el('input', { type: 'number', value: Math.round(value * 100) / 100, step, min, max, disabled, title });
    const commit = () => { const v = Number(input.value); if (Number.isFinite(v)) onset(v); };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); }); // blur fires "change", which commits once
    return el('label.field', {}, el('span', { text: label }), el('span.inp', {}, input, unit ? el('span.unit', { text: unit }) : null));
  };

  const renderRight = () => {
    right.textContent = '';
    const id = edit.selection;
    const item = id ? store.get(id) : null;
    if (!item) {
      right.append(el('div.panel-title', { text: 'Nothing picked' }),
        el('div.note', { html: 'Click something on the plan to pick it.<br><br><b>Drag</b> it to move it (1 ft steps; hold Alt for small steps).<br><b>Drag</b> an empty spot to slide the plan, <b>scroll</b> to zoom.<br><br>Every change is saved. <b>Undo</b> takes it back.' }));
      const yard = store.layout.yard;
      right.append(el('div.sub', { text: 'Yard size' }),
        numberField(`Fence to fence${Store.isEstimate(yard, 'width') ? ' (estimate)' : ''}`, yard.width, { step: 0.5, min: 20, max: 300 }, (v) => { if (v >= 20 && v <= 300) store.resizeYard({ width: v }); }),
        numberField(`House to back wall${Store.isEstimate(yard, 'depth') ? ' (estimate)' : ''}`, yard.depth, { step: 0.5, min: 10, max: 300 }, (v) => { if (v >= 10 && v <= 300) store.resizeYard({ depth: v }); }),
        el('div.note', { text: 'Things along the right fence and the back wall move with them.' }));
      right.classList.add('quiet');
      return;
    }
    right.classList.remove('quiet');
    const list = store.listOf(id);
    const mod = list === 'pieces' ? pieceTypes.get(item.type) : list === 'plants' ? speciesTypes.get(item.species) : null;
    const kind = list === 'plants' ? labelFor('plant', item.species) : list === 'beds' ? 'Mulch bed' : labelFor('piece', item.type);
    const set = (patch) => store.update(id, patch);
    // a locked thing stays where it is: its position boxes are greyed out, and a change to them is ignored
    const fixed = !!item.locked;
    const move = (patch) => { if (!store.get(id)?.locked) set(patch); };
    const where = { disabled: fixed, title: fixed ? 'Unlock it first to move it' : undefined };
    right.append(el('div.panel-title', { text: item.label || kind }));
    const size = sizeText(item, list);
    right.append(el('div.note', { text: `${kind}${size ? ' — ' + size : ''}` }));
    const guess = el('input', { type: 'checkbox', checked: Store.isEstimate(item), onchange: () => set({ est: guess.checked ? true : undefined }) });
    right.append(el('label.check.est', { title: 'Tick while the numbers are a guess. Untick once you have measured it.' }, guess, ' These numbers are a guess (not measured yet)'));
    if (mod && mod.botanical) right.append(el('div.note', { html: `<i>${mod.botanical}</i>` }));

    if (list !== 'beds') {
      right.append(el('label.field', {}, el('span', { text: 'Name' }), el('input', { type: 'text', value: item.label || '', placeholder: kind, onchange: (e) => set({ label: e.target.value || undefined }) })));
    }
    if (item.locked) {
      right.append(el('div.note', { text: 'This is fixed in place so it is not moved by accident.' }),
        el('button.btn.small', { text: 'Unlock it', onclick: () => set({ locked: undefined }) }));
    }

    if (list !== 'beds' && item.x !== undefined) {
      const rel = item.parent ? ` (from the ${store.get(item.parent)?.label?.toLowerCase() || item.parent}'s centre)` : '';
      right.append(el('div.sub', { text: `Where it is${rel}` }));
      right.append(numberField(item.parent ? 'Across' : 'From the left fence', item.x, where, (v) => move({ x: v })));
      right.append(numberField(item.parent ? 'Forward / back' : 'From the house', item.z, where, (v) => move({ z: v })));
      if (!item.locked) right.append(numberField('Turned', item.rot ?? 0, { unit: '°', step: 15 }, (v) => set({ rot: ((v % 360) + 360) % 360 })));
    }

    if (list === 'plants') {
      const h = item.height ?? mod?.defaults?.height ?? 2;
      right.append(el('div.sub', { text: 'Size' }), numberField('Height', h, { step: 0.5, min: 0.3, max: 40 }, (v) => set({ height: Math.max(0.3, v) })));
      if (item.width !== undefined) right.append(numberField('Width', item.width, { step: 0.5, min: 0.3, max: 40 }, (v) => set({ width: Math.max(0.3, v) })));
    }
    if (list === 'pieces' && mod && mod.fields && mod.fields.length) {
      right.append(el('div.sub', { text: 'Settings' }));
      const p = withDefaults(item);
      for (const f of mod.fields) {
        const v = p[f.key];
        if (f.type === 'select' || f.options) {
          const plain = (o) => String(o).replace(/_/g, ' ');
          const opts = f.key === 'material' && !f.options ? [...MATERIAL_CHOICES] : f.options.map((o) => (Array.isArray(o) ? o : typeof o === 'object' ? [o.value, o.label] : [o, plain(o)]));
          // a value the list does not offer (typed into the file) is shown as itself, never as the first choice
          if (v != null && !opts.some(([val]) => val === v)) opts.push([v, (f.key === 'material' && MATERIAL_CHOICES.find(([val]) => val === v)?.[1]) || plain(v)]);
          const sel = el('select', { onchange: () => set({ [f.key]: sel.value }) }, ...opts.map(([val, lab]) => el('option', { value: val, text: lab, selected: val === v })));
          right.append(el('label.field', {}, el('span', { text: f.label }), sel));
        } else if (f.type === 'color') {
          right.append(el('label.field', {}, el('span', { text: f.label }), el('input', { type: 'color', value: v || '#888888', onchange: (e) => set({ [f.key]: e.target.value }) })));
        } else if (f.type === 'bool' || f.type === 'boolean') {
          right.append(el('label.check', {}, el('input', { type: 'checkbox', checked: !!v, onchange: (e) => set({ [f.key]: e.target.checked }) }), ' ' + f.label));
        } else if (f.type === 'text') {
          right.append(el('label.field', {}, el('span', { text: f.label }), el('input', { type: 'text', value: v ?? '', onchange: (e) => set({ [f.key]: e.target.value }) })));
        } else {
          right.append(numberField(f.label, Number(v ?? 0), { unit: f.unit ?? (f.key === 'seed' || f.type === 'integer' ? '' : 'ft'), step: f.step ?? 0.5, min: f.min, max: f.max }, (n) => {
            const c = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n));
            set({ [f.key]: c });
          }));
        }
      }
    }
    if (list === 'beds') {
      if (!fixed) right.append(el('div.note', { html: 'Drag the <b>dots</b> to change the shape. Click a <b>+</b> to add a dot. Pick a dot and press <b>Remove</b> to take it away.' }));
      if (edit.pointIndex != null) {
        const pt = item.points[edit.pointIndex];
        right.append(el('div.sub', { text: `Dot ${edit.pointIndex + 1} of ${item.points.length}` }),
          numberField('From the left fence', pt[0], where, (v) => { const pts = item.points.map((q) => [...q]); pts[edit.pointIndex][0] = v; move({ points: pts }); }),
          numberField('From the house', pt[1], where, (v) => { const pts = item.points.map((q) => [...q]); pts[edit.pointIndex][1] = v; move({ points: pts }); }),
          el('label.check', {}, el('input', { type: 'checkbox', checked: !!pt[2], disabled: fixed, onchange: () => edit.toggleCorner() }), ' Sharp corner (straight edges)'));
      }
      right.append(el('label.check', {}, el('input', { type: 'checkbox', checked: item.edging !== false, onchange: (e) => set({ edging: e.target.checked }) }), ' Edging along the lawn'));
    }

    const actions = el('div.actions');
    if (!item.locked && list !== 'beds') actions.append(el('button.btn', { text: '⟳ Turn', title: 'Turn 15° (R)', onclick: () => edit.rotateSelected(15) }));
    actions.append(el('button.btn', { text: '⧉ Copy', title: 'Make a copy next to it (⌘D)', onclick: () => edit.duplicateSelected() }));
    const removeLabel = list === 'beds' && edit.pointIndex != null && item.points.length > 3 ? 'Remove dot' : 'Remove';
    actions.append(el('button.btn.danger', { text: '✕ ' + removeLabel, title: fixed ? 'Unlock it first to remove it' : 'Remove (Delete key)', disabled: fixed, onclick: () => edit.removeSelected() }));
    right.append(actions);
    const kids = store.childrenOf(id);
    if (kids.length) right.append(el('div.note', { text: `${kids.length} thing${kids.length > 1 ? 's' : ''} sit${kids.length > 1 ? '' : 's'} on this and move with it.` }));
  };

  let pending = false;
  const later = () => { if (pending) return; pending = true; requestAnimationFrame(() => {
    pending = false;
    // do not rebuild the panel under someone who is typing in it; a clicked button or checkbox is fine
    const a = document.activeElement;
    const typing = a && right.contains(a) && (a.tagName === 'SELECT' || (a.tagName === 'INPUT' && ['text', 'number'].includes(a.type)));
    if (!typing) renderRight();
  }); };
  app.on((name) => { if (name === 'selection') renderRight(); });
  store.on((evt) => { if (!evt.transient || evt.ids?.includes(edit.selection)) later(); });
  renderRight();

  const show = (on) => { left.style.display = right.style.display = on ? '' : 'none'; };
  app.on((name, data) => { if (name === 'mode') show(data === 'edit'); });
  show(app.mode?.name === 'edit');
  return { refreshFile };
}
