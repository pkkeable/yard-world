// Draws every plant in the layout with instancing: one draw call per material per species,
// however many of that plant there are.
//
// A species module (src/plants/species/<id>.js) supplies `create(ctx)` which resolves to
//   { parts: [{ geometry, material }], height, width }   — one plant at its natural size in feet,
//   standing on the origin, y up. The system scales and turns it for each placement.
// Optional: `cards` — a lighter set of parts used far from the camera and at low quality.
// Until a species has loaded (or if it fails) a simple green stand-in is drawn instead.
import * as THREE from 'three';
import { speciesTypes } from '../plants/index.js';
import { windTime, sunXZ } from '../plants/util.js';

const DEG = Math.PI / 180;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

export class Plants {
  constructor(ctx) {
    this.ctx = ctx;
    this.object = new THREE.Group();
    this.object.name = 'plants';
    this.kinds = new Map();   // species id -> { status, full, cards, native }
    this.groups = new Map();  // species id -> { plants, fullMeshes, cardMeshes, near: Uint8Array }
    this.list = [];
    this._lodTimer = 0;
    this._standIn = null;
  }

  setPreset() { this._assign(null, true); }

  /** plants: layout plants with defaults applied and `world` { x, z, rot } and `baseHeight` attached. */
  rebuild(plants) {
    this.list = plants || [];
    for (const child of [...this.object.children]) { this.object.remove(child); child.dispose?.(); }
    this.groups.clear();
    const bySpecies = new Map();
    for (const p of this.list) {
      if (!bySpecies.has(p.species)) bySpecies.set(p.species, []);
      bySpecies.get(p.species).push(p);
    }
    for (const [species, list] of bySpecies) {
      const kind = this._kind(species);
      const native = kind.native || { height: list[0].height || 2, width: list[0].width || 2 };
      const make = (parts) => parts.map((part) => {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
        mesh.castShadow = part.castShadow !== false;
        if (part.depthMaterial) mesh.customDepthMaterial = part.depthMaterial;
        mesh.receiveShadow = true;
        mesh.name = `plants:${species}`;
        mesh.count = 0;
        this.object.add(mesh);
        return mesh;
      });
      const group = { species, plants: list, native, fullMeshes: make(kind.full), cardMeshes: kind.cards ? make(kind.cards) : [], near: null, matrices: [] };
      for (const p of list) group.matrices.push(this._matrix(p, native, kind.status === 'ready'));
      this.groups.set(species, group);
    }
    this._assign(null, true);
  }

  _matrix(p, native, real) {
    const h = p.height ?? native.height;
    const sy = h / native.height;
    const sx = p.width ? p.width / native.width : sy;
    // `world.rot` already holds the plant's own "rot" (and its parent's turn): it is applied once.
    // A plant with no "rot" that stands on its own gets a turn of its own (stable across reloads);
    // one on a parent keeps the parent's direction (a vine stays flat on its trellis).
    const free = !p.parent && p.rot == null;
    const spin = free ? this.ctx.hash(p.id) % 360 : 0;
    const jitter = real && !p.parent ? 0.92 + ((this.ctx.hash(p.id + 's') % 100) / 100) * 0.16 : 1;
    _q.setFromAxisAngle(_up, ((p.world.rot ?? 0) + spin) * DEG);
    // `baseHeight`: the top of what the plant stands on (the soil of a raised planter, a deck), 0 on the ground
    _p.set(p.world.x, p.baseHeight ?? 0, p.world.z);
    _s.set(sx * jitter, sy, sx * jitter);
    return new THREE.Matrix4().compose(_p, _q, _s);
  }

  /** Look up (and start loading) a species. Returns its current parts: real ones or the stand-in. */
  _kind(species) {
    let kind = this.kinds.get(species);
    if (kind) return kind;
    const mod = speciesTypes.get(species);
    kind = { status: 'loading', full: this._standInParts(), cards: null, native: null };
    if (mod && mod.defaults) kind.native = { height: mod.defaults.height, width: mod.defaults.width };
    this.kinds.set(species, kind);
    if (!mod) { kind.status = 'missing'; return kind; }
    Promise.resolve()
      .then(() => mod.create(this.ctx))
      .then((made) => {
        if (!made || !made.parts || !made.parts.length) throw new Error('create() returned no parts');
        kind.full = made.parts;
        kind.cards = made.cards || null;
        kind.native = { height: made.height, width: made.width };
        kind.status = 'ready';
        if (this.groups.has(species)) this.rebuild(this.list);
      })
      .catch((err) => { kind.status = 'failed'; console.error(`Plant species "${species}" could not be built:`, err); });
    return kind;
  }

  _standInParts() {
    if (!this._standIn) {
      const g = new THREE.ConeGeometry(0.5, 1, 9);
      g.translate(0, 0.5, 0);
      this._standIn = [{ geometry: g, material: new THREE.MeshStandardMaterial({ color: 0x3f6b33, roughness: 0.9 }) }];
    }
    return this._standIn;
  }

  /** Decide which plants draw in full and which as cards, then fill the instance buffers. */
  _assign(camera, force) {
    const preset = this.ctx.preset;
    // cards are upright pictures: fine from the ground, wrong from above, so never use them from a high camera
    const high = camera && (camera.isOrthographicCamera || camera.position.y > 14);
    const far = high ? Infinity : preset.plantCardDistance ?? 45;
    const lookingDown = high;
    for (const group of this.groups.values()) {
      const n = group.plants.length;
      const hasCards = group.cardMeshes.length > 0;
      const near = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (!hasCards) { near[i] = 1; continue; }
        if (preset.plantCardsOnly) { near[i] = 0; continue; }
        if (lookingDown || !camera) { near[i] = 1; continue; }
        if ((group.plants[i].height ?? 0) >= 10) { near[i] = 1; continue; }
        const w = group.plants[i].world;
        const dist = Math.hypot(camera.position.x - w.x, camera.position.z - w.z);
        const was = group.near ? group.near[i] : 1;
        near[i] = dist < (was ? far + 4 : far - 4) ? 1 : 0; // a little slack so plants do not flip back and forth
      }
      let changed = force || !group.near;
      if (!changed) for (let i = 0; i < n; i++) if (near[i] !== group.near[i]) { changed = true; break; }
      group.near = near;
      if (!changed) continue;
      const fill = (meshes, flag) => {
        for (const mesh of meshes) {
          let k = 0;
          for (let i = 0; i < n; i++) if (near[i] === flag) mesh.setMatrixAt(k++, group.matrices[i]);
          mesh.count = k;
          mesh.instanceMatrix.needsUpdate = true;
          mesh.computeBoundingSphere();
          mesh.visible = k > 0;
        }
      };
      fill(group.fullMeshes, 1);
      fill(group.cardMeshes, 0);
      this.changed = true; // tells the app the shadows need redrawing
    }
  }

  update(dt, camera) {
    windTime.value += dt;
    const sun = this.ctx.sun && this.ctx.sun.direction;
    if (sun) sunXZ.value.set(sun.x, sun.z);
    this._lodTimer -= dt;
    if (this._lodTimer <= 0 && camera) { this._lodTimer = 0.25; this._assign(camera, false); }
  }
}
