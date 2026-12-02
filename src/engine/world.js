// Builds the 3D scene from the layout and keeps it in step with every change.
//
//   layout (store)  ->  pieces  (src/pieces/types/*.js, one module per type)
//                   ->  beds    (src/systems/beds.js)
//                   ->  plants  (src/systems/plants.js + src/plants/species/*.js)
//                   ->  lawn    (src/systems/lawn.js)
//
// It also answers ground-plan questions for the other parts of the app:
// outlines (for the editor), colliders (for walking) and which ground is not lawn.
import * as THREE from 'three';
import * as geo from './geo.js';
import { loadModel, texture } from './assets.js';
import { pieceTypes, withDefaults, pieceFootprint, baseHeightOf } from '../pieces/index.js';
import { plantFootprint, plantWithDefaults } from '../plants/index.js';
import { resolveWorld, footprintPolygon, smoothOutline } from '../layout/shapes.js';
import { Lawn } from '../systems/lawn.js';
import { Beds } from '../systems/beds.js';
import { Plants } from '../systems/plants.js';
import { Surroundings } from '../systems/surroundings.js';

const DEG = Math.PI / 180;
const MOVE_FIELDS = new Set(['x', 'z', 'rot']);
// Redoing the grass means reading back the no-grass mask and sorting through every blade (tens of
// milliseconds on a modest PC). While something is being dragged that is done at most once per this many
// milliseconds, so the drag stays smooth; the frame after the drag ends the lawn is brought fully up to date.
const GROUND_DRAG_MS = 250;

export class World {
  constructor({ scene, store, materials, preset, environment, renderer = null }) {
    this.renderer = renderer;
    this.scene = scene;
    this.store = store;
    this.materials = materials;
    this.preset = preset;
    this.environment = environment;
    this.root = new THREE.Group();
    this.root.name = 'yard';
    scene.add(this.root);
    this.piecesGroup = new THREE.Group();
    this.piecesGroup.name = 'pieces';
    this.root.add(this.piecesGroup);
    this.objects = new Map();   // piece id -> Object3D (per-piece types)
    this.batches = new Map();   // type -> Object3D (batch types)
    this.dirty = { all: true, pieces: new Set(), moved: new Set(), batches: new Set(), beds: false, plants: false, ground: false };
    this._token = 0;
    this.groundDragMs = GROUND_DRAG_MS;
    this._groundAt = -Infinity;   // when the grass was last redone
    this.ctx = this._makeCtx();
    this.lawn = new Lawn(this.ctx);
    this.beds = new Beds(this.ctx);
    this.plants = new Plants(this.ctx);
    this.surroundings = new Surroundings(this.ctx);
    this.root.add(this.lawn.object, this.beds.object, this.plants.object, this.surroundings.object);
    store.on((evt) => this.onChange(evt));
  }

  /** The toolbox handed to every piece / plant / system module. */
  _makeCtx() {
    const world = this;
    return {
      THREE,
      geo,
      /** Shared material by name, e.g. ctx.mat('wood_cedar') or ctx.mat('siding', { color: '#8f9498' }). */
      mat: (name, opts) => world.materials.get(name, opts),
      /** Load public/assets/models/<name>.glb. Resolves to a shared scene (clone before changing) or null. */
      loadModel: (name) => loadModel(`assets/models/${name}.glb`),
      /** Texture from public/, e.g. ctx.texture('assets/textures/x/color_1k.webp', { srgb: true, tile: 4 }). */
      texture: (path, opts) => texture(path, { anisotropy: world.preset.anisotropy, ...opts }),
      rng: geo.rng,
      hash: geo.hash,
      get preset() { return world.preset; },
      get quality() { return world.preset.name; },
      get layout() { return world.store.layout; },
      get yard() { return world.store.layout.yard; },
      get sun() { return world.environment.sun; },
      /** The WebGL renderer (for baking pictures, e.g. plant cards). */
      get renderer() { return world.renderer; },
      /** Texture sets installed under public/assets/textures (name -> { sizes, maps }). */
      get textureIndex() { return world.materials.index; },
    };
  }

  // ------------------------------------------------------------------ reacting to layout changes
  onChange(evt) {
    const d = this.dirty;
    if (evt.kind === 'load' || evt.kind === 'yard') { d.all = true; return; }
    if (evt.kind === 'site' || evt.kind === 'commit') return;
    // fences close back to the house, and the lawn and walk area follow the fences: rebuild the lot
    if (evt.ids.some((id) => { const t = this.store.get(id)?.type; return t === 'house' || t === 'fence'; }) || (evt.kind === 'remove' && evt.ids.some((id) => this.objects.get(id)?.userData.dependents))) { d.all = true; return; }
    const onlyMoved = evt.kind === 'update' && evt.fields && evt.fields.every((f) => MOVE_FIELDS.has(f));
    for (const id of evt.ids) {
      const list = evt.kind === 'remove' ? this._listGuess(id) : this.store.listOf(id);
      const family = evt.kind === 'remove' ? [id] : this.store.family(id);
      for (const fid of family) {
        const flist = this.store.listOf(fid) ?? list;
        if (flist === 'plants') d.plants = true;
        else if (flist === 'beds') { d.beds = true; d.ground = true; }
        else if (fid === id && !onlyMoved) d.pieces.add(fid);
        else d.moved.add(fid);
      }
      if (evt.kind === 'remove') { d.pieces.add(id); d.plants = true; d.beds = true; d.ground = true; }
      // the grass only needs redoing when something that covers the ground changed
      const item = this.store.get(id);
      if (item && this.store.listOf(id) === 'pieces') {
        const covers = (it) => pieceTypes.get(it.type)?.coversGround;
        if (covers(item) || this.store.family(id).some((fid) => { const f = this.store.get(fid); return f && f.type && covers(f); })) d.ground = true;
      }
    }
  }
  _listGuess(id) { return this.objects.has(id) ? 'pieces' : null; }

  /** Call once per frame. Applies pending changes, then animates lawn and plants. */
  update(dt, camera) {
    const d = this.dirty;
    if (d.all) {
      this.rebuildAll();
    } else {
      if (d.pieces.size || d.moved.size) this._syncPieces();
      if (d.beds) { this.beds.rebuild(this.store.layout.beds); d.beds = false; }
      if (d.plants) { this.plants.rebuild(this._plantList()); d.plants = false; }
      if (d.ground) {
        const now = performance.now();
        // mid-drag: not more often than groundDragMs. d.ground stays set, so the first frame after the drag redoes it.
        if (!this.store.inStep || now - this._groundAt >= this.groundDragMs) {
          this.lawn.setGroundCover(this.groundCover(), this.groundHoles());
          d.ground = false; this._groundAt = now;
        }
      }
    }
    this.lawn.update(dt, camera);
    this.plants.update(dt, camera);
  }

  setPreset(preset) {
    this.preset = preset;
    this.lawn.setPreset?.(preset);
    this.plants.setPreset?.(preset);
  }

  // ------------------------------------------------------------------ building
  rebuildAll() {
    const d = this.dirty;
    d.all = false; d.pieces.clear(); d.moved.clear(); d.batches.clear(); d.beds = false; d.plants = false; d.ground = false;
    this._token++;
    for (const obj of this.objects.values()) { this.piecesGroup.remove(obj); geo.disposeObject(obj); }
    for (const obj of this.batches.values()) { this.piecesGroup.remove(obj); geo.disposeObject(obj); }
    this.objects.clear(); this.batches.clear();
    const layout = this.store.layout;
    const batchTypes = new Set();
    for (const piece of layout.pieces) {
      const mod = pieceTypes.get(piece.type);
      if (mod && mod.buildBatch) batchTypes.add(piece.type);
      else this._buildPiece(piece);
    }
    for (const type of batchTypes) this._buildBatch(type);
    this.lawn.rebuild(layout.yard, this.groundCover(), this.groundHoles());
    if (this._surroundKey !== `${layout.yard.width}x${layout.yard.depth}`) { this._surroundKey = `${layout.yard.width}x${layout.yard.depth}`; this.surroundings.rebuild(layout.yard); }
    this.beds.rebuild(layout.beds);
    this.plants.rebuild(this._plantList());
  }

  _syncPieces() {
    const d = this.dirty;
    const batchTypes = new Set();
    const handle = (id, rebuild) => {
      const piece = this.store.get(id);
      const old = this.objects.get(id);
      if (!piece || this.store.listOf(id) !== 'pieces') {
        if (old) { this.piecesGroup.remove(old); geo.disposeObject(old); this.objects.delete(id); }
        // a removed batch piece: rebuild every batch (cheap) since we no longer know its type
        if (!piece) for (const t of this.batches.keys()) batchTypes.add(t);
        return;
      }
      const mod = pieceTypes.get(piece.type);
      if (mod && mod.buildBatch) { batchTypes.add(piece.type); return; }
      if (rebuild || !old) this._buildPiece(piece);
      else this._place(old, piece);
    };
    for (const id of d.pieces) handle(id, true);
    for (const id of d.moved) if (!d.pieces.has(id)) handle(id, false);
    d.pieces.clear(); d.moved.clear();
    for (const type of batchTypes) this._buildBatch(type);
  }

  _place(obj, piece) {
    const w = resolveWorld(piece, this.store.byId);
    // a piece on a deck, slab or patio (its "parent") stands on that surface, not on the lawn under it
    obj.position.set(w.x, this.baseHeightOf(piece), w.z);
    obj.rotation.y = w.rot * DEG;
  }

  _buildPiece(piece) {
    const old = this.objects.get(piece.id);
    if (old) { this.piecesGroup.remove(old); geo.disposeObject(old); }
    const holder = new THREE.Group();
    holder.name = piece.id;
    holder.userData.pieceId = piece.id;
    holder.userData.dependents = piece.type === 'house' || piece.type === 'fence';
    this._place(holder, piece);
    this.objects.set(piece.id, holder);
    this.piecesGroup.add(holder);
    const mod = pieceTypes.get(piece.type);
    const p = withDefaults(piece);
    const token = this._token;
    const fill = (content) => {
      if (!content) return;
      if (this.objects.get(piece.id) === holder && token === this._token) holder.add(content);
      else geo.disposeObject(content); // a newer build has taken this one's place: nothing else will free it
    };
    try {
      const result = mod ? mod.build(p, this.ctx) : this._placeholder(piece);
      if (result && typeof result.then === 'function') result.then(fill, (err) => { console.error(`build(${piece.id})`, err); fill(this._placeholder(piece)); });
      else fill(result);
    } catch (err) {
      console.error(`build(${piece.id})`, err);
      fill(this._placeholder(piece));
    }
  }

  _buildBatch(type) {
    const old = this.batches.get(type);
    if (old) { this.piecesGroup.remove(old); geo.disposeObject(old); this.batches.delete(type); }
    const mod = pieceTypes.get(type);
    const list = this.store.layout.pieces.filter((p) => p.type === type).map((p) => ({ ...withDefaults(p), world: resolveWorld(p, this.store.byId), baseHeight: this.baseHeightOf(p) }));
    if (!mod || !list.length) return;
    const holder = new THREE.Group();
    holder.name = `batch:${type}`;
    this.batches.set(type, holder);
    this.piecesGroup.add(holder);
    const fill = (content) => {
      if (!content) return;
      if (this.batches.get(type) === holder) holder.add(content);
      else geo.disposeObject(content); // a newer build has taken this one's place: nothing else will free it
    };
    try {
      const result = mod.buildBatch(list, this.ctx);
      if (result && typeof result.then === 'function') result.then(fill, (err) => console.error(`buildBatch(${type})`, err));
      else fill(result);
    } catch (err) { console.error(`buildBatch(${type})`, err); }
  }

  /** Grey block shown for a piece whose type is unknown or failed to build. */
  _placeholder(piece) {
    const fp = pieceFootprint(piece, this.store.layout.yard);
    const h = piece.height ?? 1;
    const g = fp.kind === 'circle' ? geo.cylinder(fp.radius, fp.radius, h, { segments: 20 })
      : fp.kind === 'polygon' ? geo.prism(fp.points, h)
      : geo.box(fp.width, h, fp.depth, { at: [0, h / 2, 0] });
    const material = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.9 });
    material.userData.owned = true; // made for this block alone: disposed with it (see geo.disposeObject)
    return geo.mesh(g, material);
  }

  _plantList() {
    return this.store.layout.plants.map((p) => ({ ...plantWithDefaults(p), world: resolveWorld(p, this.store.byId), baseHeight: this.baseHeightOf(p) }));
  }

  // ------------------------------------------------------------------ ground-plan answers
  /** World transform { x, z, rot } of any item. */
  worldOf(item) { return resolveWorld(item, this.store.byId); }

  /** Height above the lawn of whatever an item stands on (0, or the top of its parent). See pieces/index.js. */
  baseHeightOf(item) { return baseHeightOf(item, this.store.byId); }

  /** World outline polygon [[x, z], ...] of any item (piece, bed or plant). */
  outlineOf(item) {
    const list = this.store.listOf(item.id);
    if (list === 'beds' || Array.isArray(item.points)) return smoothOutline(item.points ?? []);
    const world = this.worldOf(item);
    const fp = list === 'plants' ? plantFootprint(item) : pieceFootprint(item, this.store.layout.yard);
    return footprintPolygon(fp, world);
  }

  /** Polygons where grass must not grow: beds, slabs, patios, stones, the house. */
  groundCover() {
    const out = [];
    const { pieces, beds, yard } = this.store.layout;
    for (const piece of pieces) {
      const mod = pieceTypes.get(piece.type);
      if (!mod || !mod.coversGround) continue;
      out.push(footprintPolygon(pieceFootprint(piece, yard), this.worldOf(piece)));
    }
    for (const bed of beds) if (bed.points && bed.points.length >= 3) out.push(smoothOutline(bed.points));
    return out;
  }

  /** Polygons where the ground itself is cut away: pieces that sit below the lawn (an in-ground pool). */
  groundHoles() {
    const out = [];
    const { pieces, yard } = this.store.layout;
    for (const piece of pieces) {
      const mod = pieceTypes.get(piece.type);
      if (!mod || !mod.groundHole) continue;
      try {
        const fp = mod.groundHole(withDefaults(piece), yard);
        if (fp) out.push(footprintPolygon(fp, this.worldOf(piece)));
      } catch (err) { console.warn(`groundHole(${piece.id})`, err); }
    }
    return out;
  }

  /**
   * Things you cannot walk through, in world coordinates:
   *   { kind: 'polygon', points } | { kind: 'circle', x, z, radius }
   */
  colliders() {
    const out = [];
    const { pieces, plants, yard } = this.store.layout;
    for (const piece of pieces) {
      const mod = pieceTypes.get(piece.type);
      if (!mod) continue;
      const p = withDefaults(piece);
      const world = this.worldOf(piece);
      let shapes = null;
      if (mod.colliders) { try { shapes = mod.colliders(p, yard); } catch { shapes = null; } }
      else if (mod.solid) shapes = [pieceFootprint(piece, yard)];
      for (const s of shapes || []) {
        const pts = footprintPolygon({ ...s, cx: s.x ?? s.cx ?? 0, cz: s.z ?? s.cz ?? 0 }, world, 12);
        if (s.kind === 'circle') {
          let cx = 0, cz = 0;
          for (const [x, z] of pts) { cx += x; cz += z; }
          out.push({ kind: 'circle', x: cx / pts.length, z: cz / pts.length, radius: s.radius, id: piece.id });
        } else out.push({ kind: 'polygon', points: pts, id: piece.id });
      }
    }
    for (const plant of plants) {
      const p = plantWithDefaults(plant);
      if ((p.height ?? 0) < 4) continue; // step over or brush past small plants
      const w = this.worldOf(plant);
      const fp = plantFootprint(plant);
      out.push({ kind: 'circle', x: w.x, z: w.z, radius: Math.min(1.2, (fp.radius ?? 1) * 0.5), id: plant.id });
    }
    return out;
  }
}
