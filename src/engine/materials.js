// The material library. Pieces ask for a material by name: ctx.mat('wood_cedar').
//
// Each name maps to a CC0 texture set in public/assets/textures/<set>/ (colour, normal and a packed
// AO/roughness/metalness map, at 2k and/or 1k) plus the real-world size of one tile in feet.
// UVs are in feet everywhere (see geo.js), so textures always come out at true scale.
// When a texture set is missing the material falls back to a plain colour, so the app still runs.
//
// To add a material: add a line to DEFS. To add a texture set: put it in public/assets/textures
// (see scripts/assets) and run `npm run assets:index`.
import * as THREE from 'three';
import { texture, loadJSON } from './assets.js';

/** name -> definition. tile = feet covered by one texture tile. color multiplies the texture. */
export const DEFS = {
  // ---- ground
  lawn:             { set: 'lawn', tile: 5, fallback: '#4f7a2e', roughness: 1 },
  concrete:         { set: 'concrete', tile: 6.5, fallback: '#b3aca0' },
  flagstone:        { set: 'flagstone', tile: 6.5, fallback: '#bca27c' },
  pea_gravel:       { set: 'pea_gravel', tile: 1.5, fallback: '#b7a88c' },
  mulch_black:      { set: 'mulch_black', tile: 5.25, fallback: '#2b2825' },
  soil:             { set: 'soil', tile: 4.5, fallback: '#3b302a' },
  // ---- wood (grain runs along U; tile is [along the grain, across it])
  wood_cedar:       { set: 'wood_cedar', tile: 4, tileV: 2.6, fallback: '#b07340', roughness: 1.25 },
  wood_weathered:   { set: 'wood_weathered', tile: 2.6, tileV: 2, fallback: '#786961' },
  composite_gray:   { set: 'composite_gray', tile: 3.5, tileV: 2.6, fallback: '#8f8e8d' },
  // ---- building
  siding:           { set: 'siding', tile: 4, tileV: 3, fallback: '#dad8d5' },
  shingles:         { set: 'shingles', tile: 8, fallback: '#777775' },
  concrete_precast: { set: 'concrete_precast', tile: 6.5, fallback: '#b8b8b7' },
  painted_wall:     { set: 'painted_wall', tile: 9.8, fallback: '#e6e4e1' },
  trim_white:       { fallback: '#f3f3ee', roughness: 0.55 },
  vinyl_white:      { fallback: '#f4f4f0', roughness: 0.4 },
  metal_dark:       { set: 'metal_dark', tile: 3, fallback: '#464649', roughness: 0.75, metalness: 0.35 },
  steel_rust:       { set: 'steel_rust', tile: 2.5, fallback: '#8a4c24', roughness: 1, metalness: 0.25 },
  steel_black:      { fallback: '#1c1c1d', roughness: 0.55, metalness: 0.6 },
  glass:            { fallback: '#3d4b57', roughness: 0.04, metalness: 0.0, envMapIntensity: 1.8 },
  rock:             { set: 'flagstone', tile: 4, fallback: '#a89a84' },
  charcoal:         { fallback: '#151312', roughness: 0.95 },
};

export class Materials {
  /**
   * @param {object} preset quality preset (see quality.js)
   * @param {object|null} index contents of public/assets/textures/index.json ({ sets: { name: { sizes, maps } } })
   */
  constructor(preset, index) {
    this.preset = preset;
    this.index = (index && index.sets) || {};
    this.cache = new Map();
    this.texCache = new Map();
  }

  static async create(preset) {
    const index = await loadJSON('assets/textures/index.json');
    return new Materials(preset, index);
  }

  /** Which size of a set to load for the current quality, or null when the set is not installed. */
  sizeFor(set) {
    const info = this.index[set];
    if (!info) return null;
    const want = this.preset.textures;
    if (info.sizes.includes(want)) return want;
    return info.sizes.includes('1k') ? '1k' : info.sizes[0];
  }

  _tex(set, map, size, tile, srgb, tileV = null) {
    const key = `${set}/${map}_${size}@${tile}x${tileV ?? tile}`;
    if (!this.texCache.has(key)) {
      this.texCache.set(key, texture(`assets/textures/${set}/${map}_${size}.webp`, { srgb, tile, tileV, anisotropy: this.preset.anisotropy }));
    }
    return this.texCache.get(key);
  }

  /**
   * Get a (shared, cached) material by name. Do NOT change properties on the returned material:
   * pass options instead, and you get a cached variant.
   *   color: '#rrggbb' tint multiplied over the texture
   *   tile: override feet-per-tile
   *   roughness (multiplies the roughness texture), metalness, side (THREE.DoubleSide), flat (no normal map), alphaTest
   */
  get(name, opts = {}) {
    const key = name + JSON.stringify(opts);
    if (this.cache.has(key)) return this.cache.get(key);
    const def = DEFS[name] || { fallback: '#ff00ff' };
    if (!DEFS[name]) console.warn(`Unknown material "${name}"`);
    const tile = opts.tile ?? def.tile ?? 4;
    const tileV = opts.tileV ?? (opts.tile ? null : def.tileV ?? null);
    const size = def.set ? this.sizeFor(def.set) : null;
    const info = def.set ? this.index[def.set] : null;
    const m = new THREE.MeshStandardMaterial({
      roughness: opts.roughness ?? def.roughness ?? 1,
      metalness: opts.metalness ?? def.metalness ?? 0,
      side: opts.side ?? THREE.FrontSide,
    });
    m.name = name;
    if (size && info) {
      m.map = this._tex(def.set, 'color', size, tile, true, tileV);
      if (info.maps.normal && !opts.flat) {
        m.normalMap = this._tex(def.set, 'normal', size, tile, false, tileV);
        const ns = opts.normalScale ?? def.normalScale ?? 1;
        m.normalScale.set(ns, ns);
      }
      if (info.maps.arm) {
        const arm = this._tex(def.set, 'arm', size, tile, false, tileV);
        m.roughnessMap = arm;
        m.aoMap = arm;
      }
      m.color.set(opts.color ?? def.color ?? '#ffffff');
    } else {
      m.color.set(opts.color ?? def.fallback ?? '#888888');
    }
    if (def.envMapIntensity != null) m.envMapIntensity = def.envMapIntensity;
    if (opts.alphaTest) m.alphaTest = opts.alphaTest;
    this.cache.set(key, m);
    return m;
  }
}
