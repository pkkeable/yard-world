// Helper code for scripts/assets/plants-perennial.mjs (kept apart so the main script reads as a
// list of sources and recipes). Nothing here knows about a particular plant.
//
//   fetchPolyhavenModel  download a Poly Haven glTF (+ .bin, textures, separate alpha map) into .cache
//   loadSource           read it into plain typed-array geometry per node, in world space
//   geometry helpers     place / merge / weld / connected components / simplify (MeshoptSimplifier)
//   makeTextures         colour + alpha -> one RGBA WebP (edge-padded), normal + ARM WebP, <= 1024 px
//   writePlant           build a fresh glTF document and write a meshopt-compressed .glb
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import * as THREE from 'three';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, weld, prune, quantize, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import { download, getJSON, CACHE, ROOT, PUBLIC_ASSETS } from './lib.mjs';

export const GROUP = 'plants-perennial';
export const MODELS_DIR = path.join(PUBLIC_ASSETS, 'models');

// ---------------------------------------------------------------------------------- download

/**
 * Download the glTF of a Poly Haven model at `res` ('1k' | '2k') with every file its "include"
 * map lists, plus the separate alpha map(s) (the glTF's own diffuse JPG has no alpha channel).
 * Files land in .cache/assets/plants-perennial/<id>/<res>/ exactly as the .gltf expects them.
 */
export async function fetchPolyhavenModel(id, res = '2k') {
  const dir = path.join(CACHE, GROUP, id);
  const listing = path.join(dir, 'files.json');
  let files;
  if (fs.existsSync(listing)) files = JSON.parse(fs.readFileSync(listing, 'utf8'));
  else {
    files = await getJSON(`https://api.polyhaven.com/files/${id}`);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(listing, JSON.stringify(files));
  }
  const entry = files.gltf?.[res]?.gltf;
  if (!entry) throw new Error(`${id}: no glTF at ${res}`);
  const gltf = await download(entry.url, `${GROUP}/${id}/${res}/${path.basename(entry.url)}`);
  await Promise.all(Object.entries(entry.include).map(([rel, f]) => download(f.url, `${GROUP}/${id}/${res}/${rel}`)));
  // extra maps the glTF does not reference: alpha (always wanted) and any diffuse variants (e.g. dry_diff)
  const extra = {};
  for (const key of Object.keys(files)) {
    if (!/alpha|opacity|^dry_diff$/i.test(key)) continue;   // Poly Haven calls the cut-out map "Alpha", "<part>_alpha" or "opacity"
    const f = files[key]?.[res]?.jpg ?? files[key]?.[res]?.png;
    if (f) extra[key] = await download(f.url, `${GROUP}/${id}/${res}/textures/${path.basename(f.url)}`);
  }
  return { id, res, dir: path.dirname(gltf), gltf, extra, gltfUrl: entry.url };
}

// ---------------------------------------------------------------------------------- geometry

/** Plain indexed triangle geometry: { pos: Float32Array(3n), nrm: Float32Array(3n), uv: Float32Array(2n), idx: Uint32Array(3t) } */
export const triCount = (g) => g.idx.length / 3;

/**
 * Read a source glTF. Returns
 *   nodes:     Map(nodeName -> [{ material: name, geo }])   geometry baked into world space
 *   materials: Map(materialName -> { color, normal, orm, alphaMode, doubleSided })   image paths on disk
 */
export async function loadSource(src) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src.gltf);
  const root = doc.getRoot();
  const materials = new Map();
  for (const m of root.listMaterials()) {
    const p = (t) => (t ? path.join(src.dir, t.getURI()) : null);
    materials.set(m.getName(), {
      color: p(m.getBaseColorTexture()), normal: p(m.getNormalTexture()), orm: p(m.getMetallicRoughnessTexture()),
      alphaMode: m.getAlphaMode(), doubleSided: m.getDoubleSided(),
    });
  }
  const nodes = new Map();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const world = new THREE.Matrix4().fromArray(node.getWorldMatrix());
    const parts = [];
    for (const prim of mesh.listPrimitives()) {
      const pos = new Float32Array(prim.getAttribute('POSITION').getArray());
      const n = pos.length / 3;
      const nrmAcc = prim.getAttribute('NORMAL');
      const uvAcc = prim.getAttribute('TEXCOORD_0');
      const nrm = nrmAcc ? new Float32Array(nrmAcc.getArray()) : new Float32Array(n * 3);
      const uv = uvAcc ? new Float32Array(uvAcc.getArray()) : new Float32Array(n * 2);
      const idx = prim.getIndices() ? new Uint32Array(prim.getIndices().getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
      parts.push({ material: prim.getMaterial()?.getName(), geo: applyMatrix({ pos, nrm, uv, idx }, world) });
    }
    nodes.set(node.getName(), parts);
  });
  return { nodes, materials, src };
}

/** Returns a transformed copy of a geometry. */
export function applyMatrix(g, m) {
  const pos = new Float32Array(g.pos.length), nrm = new Float32Array(g.nrm.length);
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const v = new THREE.Vector3();
  for (let i = 0; i < g.pos.length; i += 3) {
    v.set(g.pos[i], g.pos[i + 1], g.pos[i + 2]).applyMatrix4(m); pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z;
    v.set(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]).applyMatrix3(nm).normalize(); nrm[i] = v.x; nrm[i + 1] = v.y; nrm[i + 2] = v.z;
  }
  // a mirroring transform flips triangle winding
  const idx = new Uint32Array(g.idx);
  if (m.determinant() < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  return { pos, nrm, uv: new Float32Array(g.uv), idx };
}

/**
 * Place a copy: scale (number or [x,y,z]) -> rotate (Euler XYZ order 'YXZ': yaw `ry`, then tilt `rx`,`rz`, radians) -> translate.
 * `pivot` is subtracted first, so a part can be rotated about its own base.
 */
export function place(g, { t = [0, 0, 0], ry = 0, rx = 0, rz = 0, s = 1, pivot = [0, 0, 0] } = {}) {
  const sc = Array.isArray(s) ? s : [s, s, s];
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...t), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(...sc));
  m.multiply(new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2]));
  return applyMatrix(g, m);
}

export function merge(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.pos.length / 3; ni += g.idx.length; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    pos.set(g.pos, vo * 3); nrm.set(g.nrm, vo * 3); uv.set(g.uv, vo * 2);
    for (let i = 0; i < g.idx.length; i++) idx[io + i] = g.idx[i] + vo;
    vo += g.pos.length / 3; io += g.idx.length;
  }
  return { pos, nrm, uv, idx };
}

export function bounds(g) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < g.idx.length; i++) {
    const v = g.idx[i] * 3;
    for (let k = 0; k < 3; k++) { const x = g.pos[v + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  }
  return { min, max, size: max.map((x, k) => x - min[k]), center: max.map((x, k) => (x + min[k]) / 2) };
}

/** Drop unreferenced vertices and merge vertices whose position, normal and uv are identical (to ~1e-5). */
export function weldGeo(g) {
  const map = new Map(); const remap = new Uint32Array(g.pos.length / 3).fill(0xffffffff);
  const pos = [], nrm = [], uv = []; const idx = new Uint32Array(g.idx.length);
  const q = (x, s) => Math.round(x * s);
  for (let i = 0; i < g.idx.length; i++) {
    const v = g.idx[i];
    if (remap[v] === 0xffffffff) {
      const key = `${q(g.pos[v * 3], 1e5)},${q(g.pos[v * 3 + 1], 1e5)},${q(g.pos[v * 3 + 2], 1e5)},${q(g.nrm[v * 3], 1e3)},${q(g.nrm[v * 3 + 1], 1e3)},${q(g.nrm[v * 3 + 2], 1e3)},${q(g.uv[v * 2], 1e5)},${q(g.uv[v * 2 + 1], 1e5)}`;
      let n = map.get(key);
      if (n === undefined) {
        n = pos.length / 3; map.set(key, n);
        pos.push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]); nrm.push(g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]); uv.push(g.uv[v * 2], g.uv[v * 2 + 1]);
      }
      remap[v] = n;
    }
    idx[i] = remap[v];
  }
  // remove triangles that collapsed
  const keep = [];
  for (let i = 0; i < idx.length; i += 3) if (idx[i] !== idx[i + 1] && idx[i + 1] !== idx[i + 2] && idx[i] !== idx[i + 2]) keep.push(idx[i], idx[i + 1], idx[i + 2]);
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: new Uint32Array(keep) };
}

/** Keep only the triangles for which keep(triangleIndex) is true. */
export function filterTris(g, keep) {
  const out = [];
  for (let t = 0; t < g.idx.length / 3; t++) if (keep(t)) out.push(g.idx[t * 3], g.idx[t * 3 + 1], g.idx[t * 3 + 2]);
  return weldGeo({ ...g, idx: new Uint32Array(out) });
}

/**
 * Connected components (leaves, blades, stems, petals...) of a geometry, joining vertices that share a
 * position. Returns { comp: Int32Array(tri -> component id), list: [{ id, tris, area, min, max, center, uvMin, uvMax, uvCenter }] }.
 */
export function components(g) {
  const nv = g.pos.length / 3;
  const remap = MeshoptSimplifier.generatePositionRemap(g.pos, 3);
  const parent = new Uint32Array(nv); for (let i = 0; i < nv; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const nt = g.idx.length / 3;
  for (let t = 0; t < nt; t++) {
    const a = find(remap[g.idx[t * 3]]), b = find(remap[g.idx[t * 3 + 1]]), c = find(remap[g.idx[t * 3 + 2]]);
    parent[b] = a; parent[find(c)] = a;
  }
  const ids = new Map(); const comp = new Int32Array(nt); const list = [];
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (let t = 0; t < nt; t++) {
    const r = find(remap[g.idx[t * 3]]);
    let id = ids.get(r);
    if (id === undefined) { id = list.length; ids.set(r, id); list.push({ id, tris: 0, area: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], uvMin: [Infinity, Infinity], uvMax: [-Infinity, -Infinity] }); }
    comp[t] = id; const c = list[id]; c.tris++;
    const i0 = g.idx[t * 3], i1 = g.idx[t * 3 + 1], i2 = g.idx[t * 3 + 2];
    A.fromArray(g.pos, i0 * 3); B.fromArray(g.pos, i1 * 3); C.fromArray(g.pos, i2 * 3);
    c.area += B.clone().sub(A).cross(C.clone().sub(A)).length() / 2;
    for (const i of [i0, i1, i2]) {
      for (let k = 0; k < 3; k++) { const x = g.pos[i * 3 + k]; if (x < c.min[k]) c.min[k] = x; if (x > c.max[k]) c.max[k] = x; }
      for (let k = 0; k < 2; k++) { const x = g.uv[i * 2 + k]; if (x < c.uvMin[k]) c.uvMin[k] = x; if (x > c.uvMax[k]) c.uvMax[k] = x; }
    }
  }
  for (const c of list) { c.center = c.min.map((x, k) => (x + c.max[k]) / 2); c.uvCenter = c.uvMin.map((x, k) => (x + c.uvMax[k]) / 2); }
  return { comp, list };
}

/**
 * Simplify with meshoptimizer down to about `targetTris` triangles. Normals and UVs are passed as
 * attributes so the collapse avoids smearing the atlas or the shading. `error` is relative to the
 * mesh extent (0.02 = 2 %). Returns a welded copy.
 */
export function simplifyGeo(g, targetTris, { error = 0.05, lockBorder = false, uvWeight = 1.0, normalWeight = 0.4, prune: pruneFlag = false } = {}) {
  if (triCount(g) <= targetTris) return g;
  const nv = g.pos.length / 3;
  const attrs = new Float32Array(nv * 5);
  for (let i = 0; i < nv; i++) { attrs[i * 5] = g.nrm[i * 3]; attrs[i * 5 + 1] = g.nrm[i * 3 + 1]; attrs[i * 5 + 2] = g.nrm[i * 3 + 2]; attrs[i * 5 + 3] = g.uv[i * 2]; attrs[i * 5 + 4] = g.uv[i * 2 + 1]; }
  const flags = []; if (lockBorder) flags.push('LockBorder'); if (pruneFlag) flags.push('Prune');
  const [idx] = MeshoptSimplifier.simplifyWithAttributes(g.idx, g.pos, 3, attrs, 5,
    [normalWeight, normalWeight, normalWeight, uvWeight, uvWeight], null, Math.floor(targetTris) * 3, error, flags);
  return weldGeo({ ...g, idx });
}

/** Deterministic random numbers (mulberry32) so re-running the script gives byte-identical layouts. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Move a geometry so its footprint centre (x,z of the lowest 15 % of its height) sits on the origin and its lowest point is y = 0. */
export function groundAndCentre(g, { baseFraction = 0.15 } = {}) {
  const b = bounds(g);
  const yCut = b.min[1] + b.size[1] * baseFraction;
  let sx = 0, sz = 0, n = 0;
  for (let i = 0; i < g.idx.length; i++) { const v = g.idx[i] * 3; if (g.pos[v + 1] <= yCut) { sx += g.pos[v]; sz += g.pos[v + 2]; n++; } }
  const cx = n ? sx / n : b.center[0], cz = n ? sz / n : b.center[2];
  return place(g, { t: [-cx, -b.min[1], -cz] });
}

// ---------------------------------------------------------------------------------- textures

async function rawRGB(file, size) { return sharp(file).resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().toColourspace('srgb').raw().toBuffer(); }
async function rawGrey(file, size) { return sharp(file).resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).greyscale().raw().toBuffer(); }

/** Flood colour outward into transparent texels so bilinear filtering and mipmaps do not pull in a dark fringe. */
function padEdges(rgb, alpha, size, passes = 12, threshold = 24) {
  let known = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) known[i] = alpha[i] >= threshold ? 1 : 0;
  for (let p = 0; p < passes; p++) {
    const next = new Uint8Array(known); let changed = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x; if (known[i]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const j = yy * size + xx; if (!known[j]) continue;
        r += rgb[j * 3]; g += rgb[j * 3 + 1]; b += rgb[j * 3 + 2]; n++;
      }
      if (n) { rgb[i * 3] = r / n; rgb[i * 3 + 1] = g / n; rgb[i * 3 + 2] = b / n; next[i] = 1; changed++; }
    }
    known = next; if (!changed) break;
  }
  // whatever is still unknown gets the mean opaque colour (keeps WebP small and the lowest mips sane)
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < size * size; i++) if (alpha[i] >= 128) { r += rgb[i * 3]; g += rgb[i * 3 + 1]; b += rgb[i * 3 + 2]; n++; }
  if (n) { r /= n; g /= n; b /= n; for (let i = 0; i < size * size; i++) if (!known[i]) { rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b; } }
}

/**
 * Build the WebP images for one material.
 *   color, normal, orm   source image paths (orm: Poly Haven "arm" = AO/rough/metal, or a plain roughness map)
 *   alpha                greyscale alpha map path (null -> opaque)
 *   recolor(px)          optional per-texel edit: px = { r, g, b, a, u, v } with r/g/b 0..255, mutate in place
 *   size                 output edge for colour (<= 1024); normalSize / ormSize for the others
 * Returns { color: Buffer, normal: Buffer|null, orm: Buffer|null, hasAlpha }.
 */
export async function makeTextures({ color, normal, orm, alpha, recolor, size = 1024, normalSize = 1024, ormSize = 512, alphaGain = 1 }) {
  const rgb = await rawRGB(color, size);
  const a = alpha ? await rawGrey(alpha, size) : null;
  if (a && alphaGain !== 1) for (let i = 0; i < a.length; i++) a[i] = Math.min(255, a[i] * alphaGain);
  if (recolor) {
    const px = { r: 0, g: 0, b: 0, a: 255, u: 0, v: 0 };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x; px.r = rgb[i * 3]; px.g = rgb[i * 3 + 1]; px.b = rgb[i * 3 + 2]; px.a = a ? a[i] : 255; px.u = (x + 0.5) / size; px.v = (y + 0.5) / size;
      recolor(px);
      rgb[i * 3] = Math.max(0, Math.min(255, px.r)); rgb[i * 3 + 1] = Math.max(0, Math.min(255, px.g)); rgb[i * 3 + 2] = Math.max(0, Math.min(255, px.b));
      if (a) a[i] = Math.max(0, Math.min(255, px.a));
    }
  }
  let colorBuf;
  if (a) {
    padEdges(rgb, a, size);
    const rgba = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size; i++) { rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = a[i]; }
    // exact:true keeps the padded colour under fully transparent texels
    colorBuf = await sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).webp({ quality: 86, alphaQuality: 92, exact: true, effort: 6 }).toBuffer();
  } else {
    colorBuf = await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 86, effort: 6 }).toBuffer();
  }
  const normalBuf = normal ? await sharp(normal).resize(normalSize, normalSize, { fit: 'fill' }).removeAlpha().webp({ quality: 84, smartSubsample: false, effort: 6 }).toBuffer() : null;
  const ormBuf = orm ? await sharp(orm).resize(ormSize, ormSize, { fit: 'fill' }).removeAlpha().webp({ quality: 80, effort: 6 }).toBuffer() : null;
  return { color: colorBuf, normal: normalBuf, orm: ormBuf, hasAlpha: !!a };
}

/** RGB (0..255) <-> HSL (h 0..360, s/l 0..1), for the recolor callbacks. */
export function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = (g - b) / d + (g < b ? 6 : 0); else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; }
  return [h, s, l];
}
export function hsl2rgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255];
}

// ---------------------------------------------------------------------------------- write

/**
 * Write public/assets/models/<name>.glb (or `outFile`).
 *   parts: [{ geo, textures: { color, normal, orm, hasAlpha }, materialName, ormIsARM, alphaCutoff }]
 * One mesh, one node at the origin with an identity transform (positions stay float32 metres; only
 * normals and UVs are quantized), one primitive per part. EXT_meshopt_compression + EXT_texture_webp
 * + KHR_mesh_quantization, all three supported by three.js GLTFLoader once setMeshoptDecoder() is called.
 */
export async function writePlant(name, parts, { outFile } = {}) {
  await MeshoptEncoder.ready;
  const doc = new Document();
  doc.getRoot().getAsset().generator = 'yard-world scripts/assets/plants-perennial.mjs (glTF-Transform)';
  const buffer = doc.createBuffer();
  const scene = doc.createScene(name);
  const node = doc.createNode(name);
  const mesh = doc.createMesh(name);
  scene.addChild(node); node.setMesh(mesh); doc.getRoot().setDefaultScene(scene);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const texCache = new Map();
  const tex = (buf, label) => {
    if (!buf) return null;
    if (!texCache.has(buf)) texCache.set(buf, doc.createTexture(label).setImage(buf).setMimeType('image/webp'));
    return texCache.get(buf);
  };
  for (const part of parts) {
    const g = part.geo, t = part.textures, mname = part.materialName ?? name;
    const mat = doc.createMaterial(mname).setDoubleSided(true).setRoughnessFactor(1).setMetallicFactor(0)
      .setBaseColorTexture(tex(t.color, `${mname}_color`));
    if (t.normal) mat.setNormalTexture(tex(t.normal, `${mname}_normal`));
    if (t.orm) { mat.setMetallicRoughnessTexture(tex(t.orm, `${mname}_arm`)); if (part.ormIsARM !== false) mat.setOcclusionTexture(tex(t.orm, `${mname}_arm`)); }
    if (t.hasAlpha) mat.setAlphaMode('MASK').setAlphaCutoff(part.alphaCutoff ?? 0.5); else mat.setAlphaMode('OPAQUE');
    const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    mesh.addPrimitive(doc.createPrimitive().setMaterial(mat)
      .setAttribute('POSITION', acc('VEC3', g.pos)).setAttribute('NORMAL', acc('VEC3', g.nrm)).setAttribute('TEXCOORD_0', acc('VEC2', g.uv))
      .setIndices(acc('SCALAR', g.idx)));
  }
  await doc.transform(
    dedup(),
    weld(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/, quantizeNormal: 8, quantizeTexcoord: 12 }),
    prune(),
  );
  doc.createExtension(KHRMeshQuantization).setRequired(true);   // normals are int8, UVs uint16 (declared so strict loaders accept them)
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  const out = outFile ?? path.join(MODELS_DIR, `${name}.glb`);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  const glb = await io.writeBinary(doc);
  await fsp.writeFile(out, glb);
  const all = merge(parts.map((p) => p.geo)); const b = bounds(all);
  return { name, file: path.relative(ROOT, out), bytes: glb.byteLength, tris: triCount(all), bounds: b, primitives: parts.length };
}

export async function ready() { await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]); }

// ---------------------------------------------------------------------------------- composing helpers

/** All primitives of one source node merged and welded (world space, as loaded). */
export function nodeGeo(loaded, name) {
  const parts = loaded.nodes.get(name);
  if (!parts) throw new Error(`${loaded.src.id}: no node "${name}" (have ${[...loaded.nodes.keys()].join(', ')})`);
  return weldGeo(merge(parts.map((p) => p.geo)));
}

/** True when a component's UV bounding-box centre lies inside rect [u0, v0, u1, v1] (glTF UVs: v measured from the TOP of the image). */
export const uvInRect = (c, [u0, v0, u1, v1]) => c.uvCenter[0] >= u0 && c.uvCenter[0] <= u1 && c.uvCenter[1] >= v0 && c.uvCenter[1] <= v1;
export const uvInAny = (c, rects) => rects.some((r) => uvInRect(c, r));

/** Sub-geometry made of the connected components for which pred(component) is true. */
export function selectComponents(g, pred) {
  const { comp, list } = components(g);
  const keep = new Uint8Array(list.length);
  for (const c of list) if (pred(c)) keep[c.id] = 1;
  return filterTris(g, (t) => keep[comp[t]] === 1);
}

/** Each connected component for which pred is true, as its own geometry: [{ geo, info }]. */
export function splitComponents(g, pred = () => true) {
  const { comp, list } = components(g);
  return list.filter(pred).map((c) => ({ info: c, geo: filterTris(g, (t) => comp[t] === c.id) }));
}

/** Smooth vertex normals from the faces, flipped per vertex to agree with the existing normal (keeps the lit side). */
export function recomputeNormals(g) {
  const nrm = new Float32Array(g.nrm.length);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
  for (let t = 0; t < g.idx.length; t += 3) {
    const i0 = g.idx[t], i1 = g.idx[t + 1], i2 = g.idx[t + 2];
    A.fromArray(g.pos, i0 * 3); B.fromArray(g.pos, i1 * 3); C.fromArray(g.pos, i2 * 3);
    N.copy(B).sub(A).cross(C.sub(A));
    for (const i of [i0, i1, i2]) { nrm[i * 3] += N.x; nrm[i * 3 + 1] += N.y; nrm[i * 3 + 2] += N.z; }
  }
  for (let i = 0; i < nrm.length; i += 3) {
    N.set(nrm[i], nrm[i + 1], nrm[i + 2]);
    if (N.lengthSq() < 1e-20) N.set(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]); else N.normalize();
    if (N.x * g.nrm[i] + N.y * g.nrm[i + 1] + N.z * g.nrm[i + 2] < 0) N.negate();
    nrm[i] = N.x; nrm[i + 1] = N.y; nrm[i + 2] = N.z;
  }
  return { ...g, nrm };
}

/** Mean vertex normal of a geometry (unit vector). */
export function meanNormal(g) {
  const n = new THREE.Vector3();
  for (let i = 0; i < g.nrm.length; i += 3) n.add(new THREE.Vector3(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]));
  return n.normalize();
}

/** Copy of a flat-ish piece (a flower head) moved so its centroid is the origin and its mean normal points along +Y. */
export function layFlat(g) {
  const n = meanNormal(g); const b = bounds(g);
  const q = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 1, 0));
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).multiply(new THREE.Matrix4().makeTranslation(-b.center[0], -b.center[1], -b.center[2]));
  const out = applyMatrix(g, m); const b2 = bounds(out);
  return place(out, { t: [-b2.center[0], -b2.center[1], -b2.center[2]] });
}

/** Per-vertex edit: fn(p, i) gets a THREE.Vector3 it may mutate. Normals are rebuilt afterwards. */
export function warp(g, fn) {
  const pos = new Float32Array(g.pos); const v = new THREE.Vector3();
  for (let i = 0; i < pos.length; i += 3) { v.set(pos[i], pos[i + 1], pos[i + 2]); fn(v, i / 3); pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z; }
  return recomputeNormals({ ...g, pos });
}

/**
 * A thin tube along `path` ([[x,y,z], ...]) for stems. Radius tapers r0 -> r1. Every ring uses one texture
 * coordinate, sliding from uvA to uvB along the length (so the tube samples a line inside an opaque stem sprite).
 */
export function tube(path, { r0 = 0.003, r1 = r0, sides = 4, uvA = [0.5, 0.5], uvB = uvA } = {}) {
  const n = path.length; const pos = [], nrm = [], uv = [], idx = [];
  const P = path.map((p) => new THREE.Vector3(...p));
  const T = new THREE.Vector3(), U = new THREE.Vector3(), V = new THREE.Vector3(), D = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    T.copy(P[Math.min(i + 1, n - 1)]).sub(P[Math.max(i - 1, 0)]).normalize();
    U.set(1, 0, 0); if (Math.abs(T.x) > 0.9) U.set(0, 0, 1);
    U.sub(T.clone().multiplyScalar(U.dot(T))).normalize(); V.copy(T).cross(U);
    const t = i / (n - 1), r = r0 + (r1 - r0) * t;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      D.copy(U).multiplyScalar(Math.cos(a)).add(V.clone().multiplyScalar(Math.sin(a)));
      pos.push(P[i].x + D.x * r, P[i].y + D.y * r, P[i].z + D.z * r); nrm.push(D.x, D.y, D.z);
      uv.push(uvA[0] + (uvB[0] - uvA[0]) * t, uvA[1] + (uvB[1] - uvA[1]) * t);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let s = 0; s < sides; s++) {
    const a = i * sides + s, b = i * sides + (s + 1) % sides, c = a + sides, d = b + sides;
    idx.push(a, b, c, b, d, c);
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: new Uint32Array(idx) };
}

/** Tilt a geometry that stands on the origin by `tilt` radians towards compass direction `dir` (0 = +Z, PI/2 = +X), then move it to t. */
export function lean(g, { dir = 0, tilt = 0, spin = 0, s = 1, t = [0, 0, 0] } = {}) {
  return place(place(g, { ry: spin, s }), { rx: tilt, ry: dir, t });
}

/**
 * Opaque texels of an alpha map inside UV rect [u0, v0, u1, v1] (v from the top): returns { centroid: [u, v], radius, safe: [u, v] }
 * where `safe` is the opaque texel deepest inside the shape (largest distance to a transparent texel), for constant-colour UVs.
 */
export async function alphaShape(alphaFile, rect, size = 512) {
  const a = await sharp(alphaFile).resize(size, size, { fit: 'fill' }).greyscale().raw().toBuffer();
  const x0 = Math.floor(rect[0] * size), y0 = Math.floor(rect[1] * size), x1 = Math.ceil(rect[2] * size), y1 = Math.ceil(rect[3] * size);
  const w = x1 - x0, h = y1 - y0; const dist = new Float32Array(w * h);
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const on = a[(y + y0) * size + x + x0] >= 200; dist[y * w + x] = on ? 1e9 : 0; if (on) { sx += x; sy += y; n++; } }
  if (!n) throw new Error(`alphaShape: nothing opaque in ${rect}`);
  // two-pass chamfer distance transform
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!dist[i]) continue; let d = dist[i];
    if (x > 0) d = Math.min(d, dist[i - 1] + 1); else d = Math.min(d, 1); if (y > 0) d = Math.min(d, dist[i - w] + 1); else d = Math.min(d, 1); dist[i] = d; }
  let best = 0, bi = 0;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!dist[i]) continue; let d = dist[i];
    if (x < w - 1) d = Math.min(d, dist[i + 1] + 1); else d = Math.min(d, 1); if (y < h - 1) d = Math.min(d, dist[i + w] + 1); else d = Math.min(d, 1); dist[i] = d;
    if (d > best) { best = d; bi = i; } }
  const cx = sx / n, cy = sy / n; let r2 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (dist[y * w + x]) r2 = Math.max(r2, (x - cx) ** 2 + (y - cy) ** 2);
  return { centroid: [(cx + x0 + 0.5) / size, (cy + y0 + 0.5) / size], radius: Math.sqrt(r2) / size,
    safe: [((bi % w) + x0 + 0.5) / size, (Math.floor(bi / w) + y0 + 0.5) / size], safeDepth: best / size };
}

/** Write a copy of `base` in which the texels inside the UV rects come from `overlay` (same layout, e.g. Poly Haven's dry_diff). Returns the cache path. */
export async function overlayRects(base, overlay, rects, outRel, size = 1024) {
  const a = await rawRGB(base, size), b = await rawRGB(overlay, size);
  for (const [u0, v0, u1, v1] of rects) {
    for (let y = Math.floor(v0 * size); y < Math.ceil(v1 * size); y++) for (let x = Math.floor(u0 * size); x < Math.ceil(u1 * size); x++) {
      const i = (y * size + x) * 3; a[i] = b[i]; a[i + 1] = b[i + 1]; a[i + 2] = b[i + 2];
    }
  }
  const out = path.join(CACHE, outRel);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await sharp(a, { raw: { width: size, height: size, channels: 3 } }).png().toFile(out);
  return out;
}

/** recolor helper: set a texel from HSL. */
export function setHSL(px, h, s, l) { const [r, g, b] = hsl2rgb(h, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l))); px.r = r; px.g = g; px.b = b; }
