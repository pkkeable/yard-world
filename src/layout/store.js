// The layout store: the single in-memory copy of the layout file, with undo / redo.
// Everything that changes the yard goes through here, then listeners (the 3D world, the file
// saver, the edit panel) are told what changed.
//
//   store.update('fire-patio', { x: 46 })       one change = one undo step
//   store.begin(); store.update(...many, transient)...; store.commit('Move bench')   a drag = one undo step
import { round2 } from './serialize.js';

const LISTS = ['pieces', 'beds', 'plants'];
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function tidy(v) {
  if (typeof v === 'number') return round2(v);
  if (Array.isArray(v)) return v.map(tidy);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = tidy(v[k]); return o; }
  return v;
}

export class Store {
  constructor() {
    this.layout = { version: 1, units: 'feet', yard: { width: 60, depth: 40 }, site: {}, pieces: [], beds: [], plants: [] };
    this.listeners = new Set();
    this.undoStack = [];
    this.redoStack = [];
    this._pending = null;   // snapshot taken at begin()
    this._index = new Map();
    this.revision = 0;      // bumps on every committed change (used by the saver)
    this.skipped = null;    // entries from the file that could not be used; written back untouched on save
  }

  // ------------------------------------------------------------ reading
  /** Map of id -> item across pieces, beds and plants. */
  get byId() { return this._index; }
  get(id) { return this._index.get(id) || null; }
  /** 'pieces' | 'beds' | 'plants' for an id, or null. */
  listOf(id) {
    for (const name of LISTS) if (this.layout[name].some((it) => it.id === id)) return name;
    return null;
  }
  childrenOf(id) {
    const out = [];
    for (const name of LISTS) for (const it of this.layout[name]) if (it.parent === id) out.push(it);
    return out;
  }
  /** id plus every descendant id. */
  family(id) {
    const out = [id];
    for (const c of this.childrenOf(id)) out.push(...this.family(c.id));
    return out;
  }
  _reindex() {
    this._index = new Map();
    for (const name of LISTS) {
      if (!Array.isArray(this.layout[name])) this.layout[name] = [];
      for (const it of this.layout[name]) if (it && it.id) this._index.set(it.id, it);
    }
  }

  // ------------------------------------------------------------ events
  /** fn({ kind, ids, transient, source }) — kind: 'load' | 'update' | 'add' | 'remove' | 'yard' | 'site' */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(evt) { for (const fn of [...this.listeners]) fn(evt); }

  // ------------------------------------------------------------ loading
  /** Replace the whole layout (file opened, or reloaded from disk). undoable: keep the old one on the undo stack. */
  load(layout, { undoable = false, source = 'load', skipped = null } = {}) {
    this._pending = null; // a drag in progress belongs to the layout being replaced
    this.skipped = skipped;
    if (undoable) this._push(clone(this.layout));
    else { this.undoStack = []; this.redoStack = []; }
    this.layout = layout;
    for (const name of LISTS) if (!Array.isArray(this.layout[name])) this.layout[name] = [];
    if (!this.layout.yard) this.layout.yard = { width: 60, depth: 40 };
    if (!this.layout.site) this.layout.site = {};
    this._reindex();
    this.revision++;
    this._emit({ kind: 'load', ids: [], transient: false, source });
  }

  // ------------------------------------------------------------ undo / redo
  _push(snapshot) {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }
  /** True between begin() and commit() / cancel(): a drag (or another many-step change) is going on. */
  get inStep() { return !!this._pending; }
  /** Start a multi-step change (a drag). Follow with transient updates, then commit() or cancel(). */
  begin() { if (!this._pending) this._pending = clone(this.layout); }
  commit() {
    if (!this._pending) return;
    const before = this._pending;
    this._pending = null;
    if (JSON.stringify(before) === JSON.stringify(this.layout)) return;
    this._push(before);
    this.revision++;
    this._emit({ kind: 'commit', ids: [], transient: false });
  }
  cancel() {
    if (!this._pending) return;
    this.layout = this._pending;
    this._pending = null;
    this._reindex();
    this._emit({ kind: 'load', ids: [], transient: false, source: 'cancel' });
  }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(clone(this.layout));
    this.layout = this.undoStack.pop();
    this._reindex(); this.revision++;
    this._emit({ kind: 'load', ids: [], transient: false, source: 'undo' });
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(clone(this.layout));
    this.layout = this.redoStack.pop();
    this._reindex(); this.revision++;
    this._emit({ kind: 'load', ids: [], transient: false, source: 'redo' });
    return true;
  }
  _step(fn, evt) {
    const own = !this._pending;
    if (own) this._push(clone(this.layout));
    fn();
    if (own) this.revision++;
    this._emit({ transient: !own, ...evt });
  }

  // ------------------------------------------------------------ changing
  /** Change fields of one item. A value of undefined removes the field. */
  update(id, patch) {
    const item = this.get(id);
    if (!item) return false;
    // nothing actually different: do not create an undo step that does nothing
    if (!Object.entries(patch).some(([k, v]) => JSON.stringify(v === undefined ? undefined : tidy(v)) !== JSON.stringify(item[k]))) return true;
    this._step(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete item[k]; else item[k] = tidy(v);
      }
    }, { kind: 'update', ids: [id], fields: Object.keys(patch) });
    return true;
  }
  /** Add an item to 'pieces' | 'beds' | 'plants'. Gives it a unique id when needed. Returns the id. */
  add(list, item) {
    const it = tidy(clone(item));
    it.id = this.uniqueId(it.id || it.type || it.species || list.slice(0, -1));
    const ordered = { id: it.id, ...it };
    this._step(() => { this.layout[list].push(ordered); this._index.set(ordered.id, ordered); }, { kind: 'add', ids: [ordered.id] });
    return ordered.id;
  }
  /** Remove an item and everything placed on it. Returns the removed ids. */
  remove(id) {
    const ids = this.family(id);
    if (!this.get(id)) return [];
    this._step(() => {
      for (const name of LISTS) this.layout[name] = this.layout[name].filter((it) => !ids.includes(it.id));
      this._reindex();
    }, { kind: 'remove', ids });
    return ids;
  }
  /** Copy an item (and everything on it), shifted by dx, dz feet. Returns the new id. */
  duplicate(id, dx = 2, dz = 2) {
    const src = this.get(id);
    if (!src) return null;
    let newId = null;
    const own = !this._pending;
    if (own) this.begin();
    const copyTree = (item, parentId, shift) => {
      const list = this.listOf(item.id);
      const c = clone(item);
      delete c.locked;
      if (parentId) c.parent = parentId;
      if (shift) {
        if (Array.isArray(c.points)) c.points = c.points.map(([x, z, ...rest]) => [x + dx, z + dz, ...rest]);
        // a fence with its own run has no centre: its two ends move
        else if ([c.x1, c.z1, c.x2, c.z2].every((v) => typeof v === 'number')) { c.x1 += dx; c.z1 += dz; c.x2 += dx; c.z2 += dz; }
        // a fence along a side of the yard is placed by that side alone: a centre would do nothing
        else if (!(c.side && c.x === undefined && c.z === undefined)) { c.x = (c.x ?? 0) + dx; c.z = (c.z ?? 0) + dz; }
      }
      c.id = this.uniqueId(item.id.replace(/-\d+$/, ''));
      const idNew = this.add(list, c);
      for (const child of this.childrenOf(item.id)) copyTree(child, idNew, false);
      return idNew;
    };
    newId = copyTree(src, src.parent, true);
    if (own) this.commit();
    return newId;
  }
  /** Change yard fields (width, depth, ...). */
  setYard(patch) { this._step(() => Object.assign(this.layout.yard, tidy(patch)), { kind: 'yard', ids: [] }); }
  /**
   * Change the yard's width and / or depth as one undo step. Things in the strip along the right fence
   * (within 8.5 ft of it) move with that fence, and things in the strip along the back wall (within
   * 7.5 ft) move with the wall, so the beds stay attached to their fences. A typed size counts as measured.
   */
  resizeYard({ width, depth }) {
    const yard = this.layout.yard;
    const dx = width != null ? width - yard.width : 0, dz = depth != null ? depth - yard.depth : 0;
    if (!dx && !dz) return;
    const xBand = yard.width - 8.5, zBand = yard.depth - 7.5;
    const own = !this._pending;
    if (own) this.begin();
    for (const name of ['pieces', 'plants']) {
      for (const it of this.layout[name]) {
        if (it.parent || it.x === undefined || it.z === undefined || it.type === 'house') continue;
        const patch = {};
        if (dx && it.x > xBand) patch.x = it.x + dx;
        if (dz && it.z > zBand) patch.z = it.z + dz;
        if (Object.keys(patch).length) this.update(it.id, patch);
      }
    }
    for (const bed of this.layout.beds) {
      const pts = bed.points.map(([x, z, ...rest]) => [dx && x > xBand ? x + dx : x, dz && z > zBand ? z + dz : z, ...rest]);
      this.update(bed.id, { points: pts });
    }
    const patch = {};
    if (dx) patch.width = width;
    if (dz) patch.depth = depth;
    if (Array.isArray(yard.est)) { const est = yard.est.filter((f) => !(f in patch)); patch.est = est.length ? est : undefined; }
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete yard[k]; else yard[k] = tidy(v); }
    this._emit({ kind: 'yard', ids: [], transient: !own });
    if (own) this.commit();
  }
  setSite(patch) { this._step(() => Object.assign(this.layout.site, tidy(patch)), { kind: 'site', ids: [] }); }

  uniqueId(base) {
    const clean = String(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
    if (!this._index.has(clean) && /\d$/.test(clean)) return clean;
    for (let i = 1; i < 10000; i++) if (!this._index.has(`${clean}-${i}`)) return `${clean}-${i}`;
    return `${clean}-${Date.now()}`;
  }

  /** Is this field (or the whole item) marked as an estimate? */
  static isEstimate(item, field = null) {
    if (!item || !item.est) return false;
    if (item.est === true) return true;
    return Array.isArray(item.est) && (field ? item.est.includes(field) : item.est.length > 0);
  }
}

export const LIST_NAMES = LISTS;
