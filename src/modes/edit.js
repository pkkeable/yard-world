// Edit mode: a plan of the yard seen from straight above.
//   Click a thing to select it, drag to move it in 1-ft steps (hold Alt for fine moves).
//   Selected: turn it with the round handle or R, Delete removes it, ⌘D copies it, arrows nudge it.
//   A selected bed shows its outline points: drag them, click a "+" to add one, Delete removes the picked one.
//   "Measure" is a tape measure between two clicks. "Add something" places a new thing where you click.
// The 3D picture underneath is the real scene; the lines and labels on top are an SVG overlay.
import * as THREE from 'three';
import { pieceTypes, pieceFootprint } from '../pieces/index.js';
import { plantFootprint, speciesTypes } from '../plants/index.js';
import { footprintPolygon, pointInPolygon, polygonArea, polygonBounds, smoothOutline, rotate, feetInches, closestOnSegment } from '../layout/shapes.js';
import { newItem, sizeText, labelFor } from '../catalog.js';
import { Store } from '../layout/store.js';

const CAM_Y = 300;
const CLIP_Y = 7.2;       // in plan view, hide everything above this height (roofs, tree tops)
const speciesHeight = (p) => speciesTypes.get(p.species)?.defaults?.height ?? 2;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class EditMode {
  constructor(app) {
    this.app = app;
    this.name = 'edit';
    this.store = app.store;
    this.camera = new THREE.OrthographicCamera(-50, 50, 30, -30, 1, CAM_Y + 60);
    this.camera.up.set(0, 0, -1);
    this.view = { cx: 30, cz: 20, zoom: 14 };   // zoom = pixels per foot
    this.size = { w: 1280, h: 720 };
    this.margins = { left: 300, right: 340, top: 84, bottom: 84 };
    this.selection = null;      // id of the selected thing
    this.pointIndex = null;     // picked outline point of the selected bed
    this.hover = null;
    this.tool = 'select';       // 'select' | 'tape' | 'place'
    this.placing = null;        // catalog entry being placed
    this.tape = null;           // { a: [x, z], b: [x, z], fixed }
    this.showNames = true;
    this.clipRoofs = true;
    this.cursor = null;         // world position under the mouse
    this.drag = null;
    this._dirty = true;
    this._cache = null;
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'edit-overlay');
    this._bind();
    this._fitted = false;
  }

  // ------------------------------------------------------------------ view
  onResize(w, h) { this.size = { w, h }; this._applyCamera(); this._dirty = true; }

  /** Show the whole yard in the space between the panels. */
  fit() {
    const { width, depth } = this.store.layout.yard;
    const m = this.active && !document.documentElement.classList.contains('no-ui') ? this.margins : { left: 20, right: 20, top: 20, bottom: 20 };
    const availW = Math.max(200, this.size.w - m.left - m.right), availH = Math.max(200, this.size.h - m.top - m.bottom);
    const x0 = -2.5, x1 = width + 2.5, z0 = -6, z1 = depth + 2.5;
    const zoom = Math.min(availW / (x1 - x0), availH / (z1 - z0));
    this.view.zoom = zoom;
    // put the yard's middle in the middle of the free area
    this.view.cx = (x0 + x1) / 2 - ((m.left + availW / 2) - this.size.w / 2) / zoom;
    this.view.cz = (z0 + z1) / 2 - ((m.top + availH / 2) - this.size.h / 2) / zoom;
    this._applyCamera();
    this._dirty = true;
  }

  _applyCamera() {
    const { w, h } = this.size, { cx, cz, zoom } = this.view, c = this.camera;
    c.left = -w / (2 * zoom); c.right = w / (2 * zoom); c.top = h / (2 * zoom); c.bottom = -h / (2 * zoom);
    c.near = this.clipRoofs ? CAM_Y - CLIP_Y : 1;
    c.far = CAM_Y + 60;
    c.position.set(cx, CAM_Y, cz);
    c.lookAt(cx, 0, cz);
    c.updateProjectionMatrix();
  }
  toScreen(x, z) { return [this.size.w / 2 + (x - this.view.cx) * this.view.zoom, this.size.h / 2 + (z - this.view.cz) * this.view.zoom]; }
  toWorld(sx, sy) { return [this.view.cx + (sx - this.size.w / 2) / this.view.zoom, this.view.cz + (sy - this.size.h / 2) / this.view.zoom]; }

  enter() {
    this.active = true;
    document.getElementById('ui').prepend(this.svg);
    if (!this._fitted) { this.fit(); this._fitted = true; }
    this._applyCamera();
    this._dirty = true;
    this.app.emit('selection', this.selection);
  }
  exit() {
    this.active = false;
    this._endDrag(true);
    this.setTool('select');
    this.svg.remove();
  }
  invalidate(evt) {
    this._cache = null; this._dirty = true;
    if (evt && evt.kind === 'load') this.drag = null; // the layout was replaced under a drag: drop it
    const sel = this.selection ? this.store.get(this.selection) : null;
    if (this.selection && !sel) this.select(null);
    else if (sel && this.pointIndex != null && !(Array.isArray(sel.points) && this.pointIndex < sel.points.length)) {
      this.pointIndex = null; // the picked dot no longer exists (undo, or the file changed)
      this.app.emit('selection', this.selection);
    }
  }
  update() {
    if (this.active && !this.svg.isConnected) { document.getElementById('ui').prepend(this.svg); this._dirty = true; }
    if (this._dirty) { this._dirty = false; this._draw(); }
  }

  // ------------------------------------------------------------------ selection and tools
  select(id, pointIndex = null) {
    if (id === this.selection && pointIndex === this.pointIndex) return;
    this.selection = id; this.pointIndex = pointIndex;
    this._dirty = true;
    this.app.emit('selection', id);
  }
  setTool(tool, entry = null) {
    this.tool = tool; this.placing = tool === 'place' ? entry : null;
    if (tool !== 'tape') this.tape = null;
    this.svg.style.cursor = tool === 'select' ? '' : 'crosshair';
    this._dirty = true;
    this.app.emit('edit-tool', { tool, entry });
  }
  setOption(name, value) { this[name] = value; this._applyCamera(); this._dirty = true; }

  // ------------------------------------------------------------------ what is where
  _items() {
    if (this._cache) return this._cache;
    const { pieces, beds, plants, yard } = this.store.layout;
    const world = this.app.world, out = [];
    const ps = [];
    for (const p of plants) {
      const w = world.worldOf(p), fp = plantFootprint(p);
      // a tall plant is picked by its trunk, so its canopy does not swallow clicks meant for things under it
      const tall = (p.height ?? speciesHeight(p)) >= 7;
      const radius = tall ? Math.min(fp.radius ?? 1, 1.1) : (fp.radius ?? 1);
      ps.push({ id: p.id, list: 'plants', item: p, world: w, radius, outline: footprintPolygon(fp, w, 16), area: Math.PI * radius * radius });
    }
    for (const p of pieces) {
      const w = world.worldOf(p);
      const outline = footprintPolygon(pieceFootprint(p, yard), w, 24);
      ps.push({ id: p.id, list: 'pieces', item: p, world: w, outline, area: Math.abs(polygonArea(outline)) });
    }
    ps.sort((a, b) => a.area - b.area);
    out.push(...ps);
    for (const b of beds) {
      const outline = smoothOutline(b.points, 0.5);
      out.push({ id: b.id, list: 'beds', item: b, world: { x: 0, z: 0, rot: 0 }, outline, area: Math.abs(polygonArea(outline)) });
    }
    this._cache = out;
    return out;
  }
  _find(id) { return this._items().find((e) => e.id === id) || null; }
  _hit(x, z) {
    const slack = 7 / this.view.zoom;
    for (const e of this._items()) {
      if (e.list === 'plants') { if (Math.hypot(x - e.world.x, z - e.world.z) <= Math.max(e.radius, slack * 1.3)) return e; }
      else if (pointInPolygon(x, z, e.outline)) return e;
      else if (e.list === 'pieces' && e.area < 6) { // thin things (fences, trellis, lights): allow a near miss
        for (let i = 0; i < e.outline.length; i++) if (closestOnSegment([x, z], e.outline[i], e.outline[(i + 1) % e.outline.length]).dist < slack) return e;
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ input
  _bind() {
    const svg = this.svg;
    const pos = (e) => { const r = this.app.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    svg.addEventListener('contextmenu', (e) => e.preventDefault());
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [sx, sy] = pos(e), before = this.toWorld(sx, sy);
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      this.view.zoom = Math.max(4, Math.min(140, this.view.zoom * factor));
      const after = this.toWorld(sx, sy);
      this.view.cx += before[0] - after[0]; this.view.cz += before[1] - after[1];
      this._applyCamera(); this._dirty = true;
    }, { passive: false });

    svg.addEventListener('pointerdown', (e) => {
      const [sx, sy] = pos(e), [x, z] = this.toWorld(sx, sy);
      svg.setPointerCapture(e.pointerId);
      const pan = () => { this.drag = { kind: 'pan', sx, sy, cx: this.view.cx, cz: this.view.cz, moved: false }; };
      if (e.button !== 0 || this._space) return pan();
      if (this.tool === 'tape') {
        const p = this._snapPoint(x, z, e.altKey, 0.5);
        if (!this.tape || this.tape.fixed) this.tape = { a: p, b: p, fixed: false };
        else { this.tape.b = p; this.tape.fixed = true; }
        this._dirty = true; this.app.emit('tape', this.tape);
        return;
      }
      if (this.tool === 'place' && this.placing) {
        const p = this._snapPoint(x, z, e.altKey, 1);
        const { list, item } = newItem(this.placing, p[0], p[1]);
        const id = this.store.add(list, item);
        if (!e.shiftKey) this.setTool('select');
        this.select(id);
        return;
      }
      // handles of the current selection come first
      const sel = this.selection ? this._find(this.selection) : null;
      if (sel) {
        const h = this._handleAt(sel, sx, sy);
        if (h) {
          if (h.kind === 'insert') {
            const pts = sel.item.points.map((p) => [...p]);
            pts.splice(h.index + 1, 0, [Math.round(h.x * 2) / 2, Math.round(h.z * 2) / 2]);
            this.store.update(sel.id, { points: pts });
            this.select(sel.id, h.index + 1);
            return;
          }
          if (h.kind === 'point') { this.select(sel.id, h.index); this.drag = { kind: 'point', id: sel.id, index: h.index, start: [x, z], orig: sel.item.points.map((p) => [...p]), moved: false, sx, sy }; return; }
          if (h.kind === 'rotate') { this.drag = { kind: 'rotate', id: sel.id, moved: false, sx, sy, startRot: sel.item.rot ?? 0, startAngle: Math.atan2(x - sel.world.x, z - sel.world.z) }; return; }
        }
      }
      const hit = this._hit(x, z);
      if (!hit) { this.drag = { kind: 'pan', sx, sy, cx: this.view.cx, cz: this.view.cz, moved: false, deselect: true }; return; }
      this.select(hit.id);
      if (hit.item.locked) { this.drag = { kind: 'pan', sx, sy, cx: this.view.cx, cz: this.view.cz, moved: false }; return; }
      this.drag = {
        kind: 'move', id: hit.id, list: hit.list, sx, sy, start: [x, z], moved: false,
        orig: hit.list === 'beds' ? hit.item.points.map((p) => [...p]) : { x: hit.item.x ?? 0, z: hit.item.z ?? 0 },
        parentWorld: hit.item.parent && this.store.get(hit.item.parent) ? this.app.world.worldOf(this.store.get(hit.item.parent)) : null,
        fence: hit.item.x1 !== undefined ? { x1: hit.item.x1, z1: hit.item.z1, x2: hit.item.x2, z2: hit.item.z2 } : null,
      };
    });

    svg.addEventListener('pointermove', (e) => {
      const [sx, sy] = pos(e), [x, z] = this.toWorld(sx, sy);
      this.cursor = [x, z];
      const d = this.drag;
      if (!d) {
        if (this.tool === 'tape' && this.tape && !this.tape.fixed) { this.tape.b = this._snapPoint(x, z, e.altKey, 0.5); this._dirty = true; }
        else if (this.tool === 'place') this._dirty = true;
        else {
          const hit = this._hit(x, z);
          const id = hit ? hit.id : null;
          if (id !== this.hover) { this.hover = id; this._dirty = true; }
          const sel = this.selection ? this._find(this.selection) : null;
          const h = sel ? this._handleAt(sel, sx, sy) : null;
          this.svg.style.cursor = h ? (h.kind === 'rotate' ? 'grab' : 'pointer') : hit ? (hit.item.locked ? 'default' : 'move') : '';
        }
        return;
      }
      if (!d.moved && Math.hypot(sx - d.sx, sy - d.sy) < 4) return;
      if (!d.moved) { d.moved = true; if (d.kind !== 'pan') this.store.begin(); }
      const step = e.altKey ? 0.1 : 1;
      const snap = (v) => Math.round(v / step) * step;
      if (d.kind === 'pan') {
        this.view.cx = d.cx - (sx - d.sx) / this.view.zoom; this.view.cz = d.cz - (sy - d.sy) / this.view.zoom;
        this._applyCamera(); this._dirty = true;
      } else if (d.kind === 'move') {
        const dx = snap(x - d.start[0]), dz = snap(z - d.start[1]);
        if (d.list === 'beds') this.store.update(d.id, { points: d.orig.map(([px, pz, ...rest]) => [px + dx, pz + dz, ...rest]) });
        else if (d.fence) this.store.update(d.id, { x1: d.fence.x1 + dx, z1: d.fence.z1 + dz, x2: d.fence.x2 + dx, z2: d.fence.z2 + dz });
        else {
          // a thing that sits on a parent moves in the parent's own directions
          const [lx, lz] = d.parentWorld ? rotate([dx, dz], -d.parentWorld.rot) : [dx, dz];
          this.store.update(d.id, { x: d.orig.x + lx, z: d.orig.z + lz });
        }
      } else if (d.kind === 'point') {
        const pts = d.orig.map((p) => [...p]);
        pts[d.index][0] = snap(d.orig[d.index][0] + (x - d.start[0]));
        pts[d.index][1] = snap(d.orig[d.index][1] + (z - d.start[1]));
        this.store.update(d.id, { points: pts });
      } else if (d.kind === 'rotate') {
        const e2 = this._find(d.id);
        if (!e2) return;
        const angle = Math.atan2(x - e2.world.x, z - e2.world.z);
        const turn = ((angle - d.startAngle) * 180) / Math.PI;
        const inc = e.altKey ? 1 : 15;
        this.store.update(d.id, { rot: ((Math.round((d.startRot + turn) / inc) * inc) % 360 + 360) % 360 });
      }
    });

    const up = (e) => {
      const d = this.drag;
      if (!d) return;
      if (d.kind === 'pan' && !d.moved && d.deselect && e.type === 'pointerup') this.select(null);
      this._endDrag(e.type === 'pointercancel');
    };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    svg.addEventListener('pointerleave', () => { if (this.hover) { this.hover = null; this._dirty = true; } });
    svg.addEventListener('dblclick', (e) => {
      const [sx, sy] = pos(e), [x, z] = this.toWorld(sx, sy);
      const sel = this.selection ? this._find(this.selection) : null;
      if (!sel || sel.list !== 'beds' || sel.item.locked) return;
      if (this._handleAt(sel, sx, sy)) return; // the clicks were on a dot or a "+": those already did their job
      if (sel.item.points.some((p) => { const [px, py] = this.toScreen(p[0], p[1]); return Math.hypot(px - sx, py - sy) < 16; })) return;
      // double-click on a bed's edge adds an outline point there
      const pts = sel.item.points;
      let best = null;
      for (let i = 0; i < pts.length; i++) { const c = closestOnSegment([x, z], pts[i], pts[(i + 1) % pts.length]); if (!best || c.dist < best.dist) best = { ...c, index: i }; }
      if (best && best.dist < 14 / this.view.zoom) {
        const next = pts.map((p) => [...p]);
        next.splice(best.index + 1, 0, [Math.round(x * 2) / 2, Math.round(z * 2) / 2]);
        this.store.update(sel.id, { points: next });
        this.select(sel.id, best.index + 1);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (!this.active || e.target.matches?.('input, textarea, select')) return;
      if (e.code === 'Space') { this._space = true; return; }
      const sel = this.selection ? this.store.get(this.selection) : null;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        if (this.drag && this.drag.kind !== 'pan') this._endDrag(true);
        else if (this.tool !== 'select') this.setTool('select');
        else this.select(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); this.removeSelected(); }
      else if (mod && e.key.toLowerCase() === 'd' && sel) { e.preventDefault(); this.duplicateSelected(); }
      else if (!mod && e.key.toLowerCase() === 'r' && sel) this.rotateSelected(e.shiftKey ? -15 : 15);
      else if (!mod && e.key.toLowerCase() === 'm') this.setTool(this.tool === 'tape' ? 'select' : 'tape');
      else if (e.key.startsWith('Arrow') && sel && !sel.locked) {
        e.preventDefault();
        const s = e.altKey ? 0.1 : 1;
        this.nudge(e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0);
      }
    });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this._space = false; });
  }

  _endDrag(cancel) {
    const d = this.drag;
    this.drag = null;
    if (!d || d.kind === 'pan' || !d.moved) return;
    if (cancel) this.store.cancel(); else this.store.commit();
  }

  _snapPoint(x, z, fine, step) { const s = fine ? 0.05 : step; return [Math.round(x / s) * s, Math.round(z / s) * s]; }

  /** Which handle of the selected thing is under the pointer? */
  _handleAt(sel, sx, sy) {
    const near = (x, z, r = 11) => { const [px, pz] = this.toScreen(x, z); return Math.hypot(px - sx, pz - sy) <= r; };
    if (sel.item.locked) return null; // a locked thing has no handles: it is not moved, turned or reshaped
    if (sel.list === 'beds') {
      const pts = sel.item.points;
      for (let i = 0; i < pts.length; i++) if (near(pts[i][0], pts[i][1])) return { kind: 'point', index: i };
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) * this.view.zoom < 46) continue;
        const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
        if (near(mx, mz, 9)) return { kind: 'insert', index: i, x: mx, z: mz };
      }
      return null;
    }
    const h = this._rotateHandle(sel);
    if (h && near(h[0], h[1], 12)) return { kind: 'rotate' };
    return null;
  }
  _rotateHandle(sel) {
    if (sel.list !== 'pieces' || sel.item.locked || sel.item.x === undefined) return null;
    const mod = pieceTypes.get(sel.item.type);
    const fp = pieceFootprint(sel.item, this.store.layout.yard);
    if (fp.kind === 'circle' && !(mod && mod.directional)) { if (!['adirondack_chair', 'bench'].includes(sel.item.type)) return null; }
    const b = polygonBounds(footprintPolygon(fp, { x: 0, z: 0, rot: 0 }));
    const reach = Math.max(-b.minZ, b.maxZ) + 22 / this.view.zoom;
    const [dx, dz] = rotate([0, reach], sel.world.rot);
    return [sel.world.x + dx, sel.world.z + dz];
  }

  // ------------------------------------------------------------------ actions (also used by the side panel)
  // A locked thing ("locked": true) is not removed, moved, turned or reshaped by any of these; it has to be
  // unlocked first. Its other settings can still be changed.
  removeSelected() {
    const sel = this.selection ? this.store.get(this.selection) : null;
    if (!sel || sel.locked) return;
    if (this.store.listOf(sel.id) === 'beds' && this.pointIndex != null && sel.points.length > 3) {
      const pts = sel.points.map((p) => [...p]);
      pts.splice(this.pointIndex, 1);
      this.store.update(sel.id, { points: pts });
      this.select(sel.id, null);
      return;
    }
    this.store.remove(sel.id);
    this.select(null);
  }
  duplicateSelected() {
    if (!this.selection) return;
    const id = this.store.duplicate(this.selection, 2, 2);
    if (id) this.select(id);
  }
  rotateSelected(deg) {
    const sel = this.selection ? this.store.get(this.selection) : null;
    if (!sel || sel.locked || this.store.listOf(sel.id) === 'beds') return;
    this.store.update(sel.id, { rot: (((sel.rot ?? 0) + deg) % 360 + 360) % 360 });
  }
  nudge(dx, dz) {
    const sel = this.selection ? this.store.get(this.selection) : null;
    if (!sel || sel.locked) return;
    if (Array.isArray(sel.points)) {
      const pts = sel.points.map((p) => [...p]);
      if (this.pointIndex != null) { pts[this.pointIndex][0] += dx; pts[this.pointIndex][1] += dz; }
      else for (const p of pts) { p[0] += dx; p[1] += dz; }
      this.store.update(sel.id, { points: pts });
    } else if (sel.x1 !== undefined) this.store.update(sel.id, { x1: sel.x1 + dx, z1: sel.z1 + dz, x2: sel.x2 + dx, z2: sel.z2 + dz });
    else {
      const parent = sel.parent ? this.store.get(sel.parent) : null;
      const [lx, lz] = parent ? rotate([dx, dz], -this.app.world.worldOf(parent).rot) : [dx, dz];
      this.store.update(sel.id, { x: (sel.x ?? 0) + lx, z: (sel.z ?? 0) + lz });
    }
  }
  toggleCorner() {
    const sel = this.selection ? this.store.get(this.selection) : null;
    if (!sel || sel.locked || !Array.isArray(sel.points) || this.pointIndex == null) return;
    const pts = sel.points.map((p) => [...p]);
    const p = pts[this.pointIndex];
    pts[this.pointIndex] = p[2] ? [p[0], p[1]] : [p[0], p[1], 'corner'];
    this.store.update(sel.id, { points: pts });
  }

  // ------------------------------------------------------------------ drawing the overlay
  _draw() {
    const { w, h } = this.size, zoom = this.view.zoom;
    const yard = this.store.layout.yard;
    const S = (x, z) => this.toScreen(x, z);
    const path = (pts, close = true) => pts.map(([x, z], i) => { const [sx, sy] = S(x, z); return `${i ? 'L' : 'M'}${sx.toFixed(1)} ${sy.toFixed(1)}`; }).join('') + (close ? 'Z' : '');
    const label = (sx, sy, text, cls = '') => `<text class="lbl ${cls}" x="${sx.toFixed(1)}" y="${sy.toFixed(1)}">${esc(text)}</text>`;
    const out = [];
    const [x0, y0] = S(0, 0), [x1, y1] = S(yard.width, yard.depth);

    // grid: 1 ft lines when zoomed in enough, 5 ft lines always
    const [gx, gy] = S(0, 0);
    out.push(`<defs>
      <pattern id="g1" width="${zoom}" height="${zoom}" patternUnits="userSpaceOnUse" x="${gx}" y="${gy}"><path d="M${zoom} 0H0V${zoom}" class="grid1"/></pattern>
      <pattern id="g5" width="${zoom * 5}" height="${zoom * 5}" patternUnits="userSpaceOnUse" x="${gx}" y="${gy}"><path d="M${zoom * 5} 0H0V${zoom * 5}" class="grid5"/></pattern>
    </defs>`);
    if (zoom >= 9) out.push(`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="url(#g1)"/>`);
    out.push(`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="url(#g5)"/>`);
    out.push(`<rect class="yard" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}"/>`);
    out.push(label((x0 + x1) / 2, y1 + 26, `${yard.width} ft wide${Store.isEstimate(yard, 'width') ? ' (estimate)' : ''}`, 'dim'));
    out.push(`<text class="lbl dim" transform="translate(${x1 + 26} ${(y0 + y1) / 2}) rotate(90)">${yard.depth} ft deep${Store.isEstimate(yard, 'depth') ? ' (estimate)' : ''}</text>`);

    const items = this._items();
    // with roofs hidden, show the house as a plain shape so the plan reads clearly
    if (this.clipRoofs) for (const e of items) if (e.item.type === 'house') out.push(`<path class="house" d="${path(e.outline)}"/>`);

    if (this.showNames && zoom >= 7) {
      const placed = []; // names already drawn, so two things on the same spot do not print over each other
      // the part of the plan that is not under the bars and side panels: names go there or nowhere
      const bare = document.documentElement.classList.contains('no-ui');
      const free = bare ? { x0: 0, x1: w, y0: 0, y1: h } : { x0: this.margins.left - 30, x1: w - this.margins.right + 30, y0: 64, y1: h - 64 };
      for (const e of items) {
        if (e.list !== 'pieces' || e.id === this.selection) continue;
        if (['stepping_stone', 'path_light', 'boulder', 'fence', 'trellis', 'planter_box'].includes(e.item.type) && zoom < 30) continue;
        if (e.item.type === 'fence') continue;
        if (e.item.parent && zoom < 34) continue; // things sitting on something else: named only when zoomed in
        const b = polygonBounds(e.outline);
        const text = e.item.label || labelFor('piece', e.item.type), half = text.length * 3.6;
        // a thing much smaller on screen than its own name gets none until you zoom in (a row of 2 ft
        // pavers would otherwise be a heap of "Paver" printed over each other)
        if (Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * zoom * 1.25 < half * 2) continue;
        // name the part of it that is in view: a house that runs off the top is still named, clear of the top bar
        const [ax, ay] = S(b.minX, b.minZ), [bx, by] = S(b.maxX, b.maxZ);
        const vx0 = Math.max(ax, free.x0), vx1 = Math.min(bx, free.x1), vy0 = Math.max(ay, free.y0), vy1 = Math.min(by, free.y1);
        if (vx1 - vx0 < 24 || vy1 - vy0 < 18) continue;
        const sx = (vx0 + vx1) / 2, sy = (vy0 + vy1) / 2;
        let y = sy + 5;
        while (placed.some((q) => Math.abs(q.y - y) < 15 && Math.abs(q.x - sx) < q.half + half)) y += 16;
        placed.push({ x: sx, y, half });
        out.push(label(sx, y, text, 'name'));
      }
    }

    const hov = this.hover && this.hover !== this.selection ? this._find(this.hover) : null;
    if (hov && !this.drag && this.tool === 'select') out.push(`<path class="hover" d="${path(hov.outline)}"/>`);

    const sel = this.selection ? this._find(this.selection) : null;
    if (sel) {
      out.push(`<path class="sel" d="${path(sel.outline)}"/>`);
      const b = polygonBounds(sel.outline);
      const [cx] = S((b.minX + b.maxX) / 2, 0), [, top] = S(0, b.minZ);
      const name = sel.item.label || (sel.list === 'plants' ? labelFor('plant', sel.item.species) : sel.list === 'beds' ? 'Mulch bed' : labelFor('piece', sel.item.type));
      const size = sel.list === 'beds' ? `about ${Math.round(sel.area)} sq ft` : sizeText(sel.item, sel.list);
      const text = `${name}${size ? ' — ' + size : ''}${Store.isEstimate(sel.item) ? ' (estimate)' : ''}`;
      out.push(label(cx, Math.max(100, top - 14), text, 'tag'));
      if (sel.list === 'beds' && !sel.item.locked) {
        const pts = sel.item.points;
        pts.forEach((p, i) => {
          const a = p, bpt = pts[(i + 1) % pts.length];
          if (Math.hypot(bpt[0] - a[0], bpt[1] - a[1]) * zoom >= 46) { const [mx, my] = S((a[0] + bpt[0]) / 2, (a[1] + bpt[1]) / 2); out.push(`<g class="plus"><circle cx="${mx}" cy="${my}" r="8"/><path d="M${mx - 4} ${my}h8M${mx} ${my - 4}v8"/></g>`); }
        });
        pts.forEach((p, i) => {
          const [sx, sy] = S(p[0], p[1]);
          const cls = `pt${i === this.pointIndex ? ' on' : ''}`;
          out.push(p[2] ? `<rect class="${cls}" x="${sx - 7}" y="${sy - 7}" width="14" height="14"/>` : `<circle class="${cls}" cx="${sx}" cy="${sy}" r="7.5"/>`);
        });
      } else if (sel.list !== 'beds') {
        const hnd = this._rotateHandle(sel);
        if (hnd) {
          const [hx, hy] = S(hnd[0], hnd[1]), [ox, oy] = S(sel.world.x, sel.world.z);
          out.push(`<path class="stem" d="M${ox} ${oy}L${hx} ${hy}"/><circle class="rot" cx="${hx}" cy="${hy}" r="9"/><path class="rot-arrow" d="M${hx - 4} ${hy + 1}a4 4 0 1 1 4 4"/>`);
        }
      }
    }

    if (this.tool === 'place' && this.placing && this.cursor) {
      const p = this._snapPoint(this.cursor[0], this.cursor[1], false, 1);
      const { list, item } = newItem(this.placing, p[0], p[1]);
      // a thing with no centre of its own (a fence run: x1, z1 -> x2, z2) already has its outline in yard feet
      const at = item.x === undefined ? { x: 0, z: 0, rot: 0 } : { x: p[0], z: p[1], rot: 0 };
      const ghost = list === 'beds' ? smoothOutline(item.points) : footprintPolygon(list === 'plants' ? plantFootprint(item) : pieceFootprint(item, yard), at);
      out.push(`<path class="ghost" d="${path(ghost)}"/>`);
      const [sx, sy] = S(p[0], p[1]);
      out.push(label(sx, sy - 16 - (polygonBounds(ghost).maxZ - p[1]) * zoom, `Click to put the ${this.placing.label.toLowerCase()} here`, 'tag'));
    }

    if (this.tape) {
      const { a, b } = this.tape, [ax, ay] = S(a[0], a[1]), [bx, by] = S(b[0], b[1]);
      const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
      out.push(`<path class="tape" d="M${ax} ${ay}L${bx} ${by}"/><circle class="tape-end" cx="${ax}" cy="${ay}" r="5"/><circle class="tape-end" cx="${bx}" cy="${by}" r="5"/>`);
      if (dist > 0.01) out.push(label((ax + bx) / 2, (ay + by) / 2 - 12, `${feetInches(dist)}  (${dist.toFixed(1)} ft)`, 'tag tape-lbl'));
    }
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.svg.innerHTML = out.join('');
  }
}
