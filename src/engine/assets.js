// Loads and caches files under public/assets, and keeps count of what is still loading
// so the app can show "Loading…" and the screenshot script can wait until everything is in.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const BASE = import.meta.env.BASE_URL || './';
/** Turn "assets/textures/x.webp" into a URL that works wherever the site is hosted. */
export const url = (path) => (/^(https?:|data:|blob:)/.test(path) ? path : BASE + path.replace(/^\.?\//, ''));

let pending = 0;
let total = 0;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn({ pending, total }));

function track(promise) {
  pending++; total++; notify();
  const done = () => { pending--; notify(); };
  promise.then(done, done);
  return promise;
}

/** Subscribe to loading progress: fn({ pending, total }). Returns an unsubscribe function. */
export function onProgress(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const pendingCount = () => pending;

/** Resolves when nothing has been loading for a moment. */
export function whenIdle(quietMs = 250) {
  return new Promise((resolve) => {
    let timer = null;
    const check = () => {
      clearTimeout(timer);
      if (pending === 0) timer = setTimeout(() => { if (pending === 0) { listeners.delete(check); resolve(); } }, quietMs);
    };
    listeners.add(check);
    check();
  });
}

const jsonCache = new Map();
/** Fetch JSON once. Resolves to null when the file is missing. */
export function loadJSON(path) {
  if (!jsonCache.has(path)) {
    jsonCache.set(path, track(fetch(url(path)).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
  }
  return jsonCache.get(path);
}

// ---------------------------------------------------------------- textures
const bitmapCache = new Map(); // url -> Promise<ImageBitmap|HTMLImageElement>
function loadBitmap(path) {
  if (!bitmapCache.has(path)) {
    const p = fetch(url(path))
      .then((r) => { if (!r.ok) throw new Error(`Missing texture ${path}`); return r.blob(); })
      .then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
    bitmapCache.set(path, track(p));
  }
  return bitmapCache.get(path);
}

/**
 * Texture that fills in when its image arrives. Safe to use straight away.
 *   srgb: true for colour maps, false for normal / roughness data
 *   tile: feet covered by one copy of the texture (UVs are in feet everywhere in this project)
 */
export function texture(path, { srgb = false, tile = 1, tileV = null, anisotropy = 8, repeat = true } = {}) {
  const tex = new THREE.Texture();
  tex.flipY = false; // the bitmap is already flipped while decoding
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; }
  tex.repeat.set(1 / tile, 1 / (tileV ?? tile));
  tex.anisotropy = anisotropy;
  tex.userData.path = path;
  loadBitmap(path).then((bitmap) => { tex.image = bitmap; tex.needsUpdate = true; }, (err) => console.warn(String(err.message || err)));
  return tex;
}

// ---------------------------------------------------------------- HDR and models
const hdrCache = new Map();
export function loadHDR(path) {
  if (!hdrCache.has(path)) hdrCache.set(path, track(new HDRLoader().loadAsync(url(path))));
  return hdrCache.get(path);
}

const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const modelCache = new Map();
/** Load a .glb once. Resolves to the glTF scene (shared: clone it, or read geometry + material from it). Null when missing. */
export function loadModel(path) {
  if (!modelCache.has(path)) {
    modelCache.set(path, track(gltfLoader.loadAsync(url(path)).then((g) => g.scene).catch((err) => {
      console.warn(`Model ${path} could not be loaded: ${err.message || err}`);
      return null;
    })));
  }
  return modelCache.get(path);
}
