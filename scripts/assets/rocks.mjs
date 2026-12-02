// Landscape boulders for the mulch beds: three CC0 photoscanned rocks from Poly Haven, optimised to small GLBs.
//
//   node scripts/assets/rocks.mjs
//
// regenerates public/assets/models/boulder_{a,b,c}.glb, credits/rocks.json and
// .cache/previews/rocks_boulder_{a,b,c}.png from the source URLs listed in BOULDERS below.
//
// Pipeline per boulder: download the Poly Haven 1k glTF (+ .bin + textures) -> keep one rock -> dedup, weld,
// simplify (MeshoptSimplifier) to <= 3000 triangles -> normalise -> textures to 1024 WebP (EXT_texture_webp)
// -> prune -> one .glb with EXT_meshopt_compression.
//
// Normalised form (what the engine relies on):
//   * Y up, node transforms baked into the vertices (the mesh node is identity, positions are float32)
//   * the rock's long horizontal axis lies along X and is exactly 1.0 unit long (bbox x = -0.5 .. 0.5);
//     the bbox is centred on the origin in X and Z
//   * the ground plane is y = 0; the lowest point is `sink` units below it so the rock sits IN the mulch
//     (the closed underside of each scan stays in the file, below y = 0)
//   * one mesh, one opaque single-sided material: baseColor + normal (OpenGL) + ARM (occlusion R, roughness G,
//     metalness B, the same texture is wired to occlusionTexture and metallicRoughnessTexture), all 1024 WebP
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, flatten, prune, quantize, reorder, simplify, weld, listTextureSlots } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { download, getJSON, writeCredits, ROOT, PUBLIC_ASSETS } from './lib.mjs';
import { renderModels } from './rocks-render.mjs';

const MAX_TRIS = 3000;
const MAX_BYTES = 1024 * 1024;
const TEX = 1024;
const PH = 'https://dl.polyhaven.org/file/ph-assets/Models';

// Poly Haven model files (https://api.polyhaven.com/files/<id> -> gltf.1k). All Poly Haven assets are CC0.
const phFiles = (id) => ({
  gltf: `${PH}/gltf/1k/${id}/${id}_1k.gltf`,
  include: {
    [`${id}.bin`]: `${PH}/gltf/8k/${id}/${id}.bin`, // the .bin is shared by every resolution; verified against the API below
    [`textures/${id}_diff_1k.jpg`]: `${PH}/jpg/1k/${id}/${id}_diff_1k.jpg`,
    [`textures/${id}_nor_gl_1k.jpg`]: `${PH}/jpg/1k/${id}/${id}_nor_gl_1k.jpg`,
    [`textures/${id}_arm_1k.jpg`]: `${PH}/jpg/1k/${id}/${id}_arm_1k.jpg`,
  },
});

const BOULDERS = [
  {
    out: 'boulder_a',
    id: 'namaqualand_boulder_05',
    title: 'Namaqualand Boulder 05',
    url: 'https://polyhaven.com/a/namaqualand_boulder_05',
    author: 'Jenelle van Heerden, Dario Barresi',
    node: null, // only one rock in the file
    // The scan has a deep undercut along one side: it is rolled 32 degrees about its long axis so that side
    // goes down, and set deeper than the others, which hides the undercut below the mulch.
    tilt: -32,
    sink: 0.12, // units below y = 0 after scaling
    look: 'buff / pale tan, long low rounded boulder with a pitted weathered face',
  },
  {
    out: 'boulder_b',
    id: 'namaqualand_boulders_01',
    title: 'Namaqualand Boulders 01',
    url: 'https://polyhaven.com/a/namaqualand_boulders_01',
    author: 'Greg Zaal, Jenelle van Heerden',
    node: 'namaqualand_rocks_01_a', // the file holds two rocks; this is the smooth rounded one
    sink: 0.03,
    look: 'warm tan-brown, smooth water-rounded egg-shaped fieldstone',
  },
  {
    out: 'boulder_c',
    id: 'moon_rock_02',
    title: 'Moon Rock 02',
    url: 'https://polyhaven.com/a/moon_rock_02',
    author: 'Rico Cilliers, Greg Zaal, Jenelle van Heerden',
    node: null,
    sink: 0.04,
    look: 'light warm grey, tall chunky boulder with rounded-off facets',
  },
];

const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const triCount = (doc) => {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) n += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
  return n;
};

/** Download the 1k glTF and everything it includes; returns the local .gltf path. */
async function fetchSource(b) {
  const files = phFiles(b.id);
  // Cross-check the hard-coded URLs against the live file listing, so a moved file fails loudly.
  const api = (await getJSON(`https://api.polyhaven.com/files/${b.id}`)).gltf['1k'].gltf;
  if (api.url !== files.gltf) throw new Error(`${b.id}: gltf URL changed to ${api.url}`);
  for (const [rel, url] of Object.entries(files.include)) {
    if (api.include[rel]?.url !== url) throw new Error(`${b.id}: include ${rel} is now ${api.include[rel]?.url}`);
  }
  if (Object.keys(api.include).length !== Object.keys(files.include).length) throw new Error(`${b.id}: include list changed`);
  const main = await download(files.gltf, `rocks/${b.id}/${b.id}_1k.gltf`);
  for (const [rel, url] of Object.entries(files.include)) await download(url, `rocks/${b.id}/${rel}`);
  return main;
}

/** Apply fn(x, y, z) -> [x, y, z] to every POSITION; rot(x, y, z) to every NORMAL (then renormalised). */
function mapVertices(doc, fn, rot) {
  const seen = new Set();
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!seen.has(pos)) {
        seen.add(pos);
        const v = [0, 0, 0];
        for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, v); pos.setElement(i, fn(v[0], v[1], v[2])); }
      }
      const nor = prim.getAttribute('NORMAL');
      if (nor && rot && !seen.has(nor)) {
        seen.add(nor);
        const v = [0, 0, 0];
        for (let i = 0; i < nor.getCount(); i++) {
          nor.getElement(i, v);
          const r = rot(v[0], v[1], v[2]);
          const l = Math.hypot(r[0], r[1], r[2]) || 1;
          nor.setElement(i, [r[0] / l, r[1] / l, r[2] / l]);
        }
      }
    }
  }
}

function bounds(doc) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const v = [0, 0, 0];
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v);
      for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

/** Yaw (radians) that turns the footprint's widest direction onto +X (rotating calipers by brute force). */
function longAxisYaw(doc) {
  const pts = [];
  const v = [0, 0, 0];
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, v); pts.push(v[0], v[2]); }
  }
  let best = 0, bestW = -1;
  for (let deg = 0; deg < 180; deg += 0.5) {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { const d = pts[i] * c + pts[i + 1] * s; if (d < lo) lo = d; if (d > hi) hi = d; }
    if (hi - lo > bestW) { bestW = hi - lo; best = a; }
  }
  return best; // direction (cos, sin) in the XZ plane is the long axis
}

export async function build(b, outDir = path.join(PUBLIC_ASSETS, 'models')) {
  const src = await fetchSource(b);
  const doc = await io.read(src);
  const root = doc.getRoot();

  // Keep one rock.
  const meshNodes = root.listNodes().filter((n) => n.getMesh());
  if (b.node) {
    if (!meshNodes.some((n) => n.getName() === b.node)) throw new Error(`${b.id}: no node ${b.node} (have ${meshNodes.map((n) => n.getName())})`);
    for (const n of meshNodes) if (n.getName() !== b.node) n.dispose();
  } else if (meshNodes.length !== 1) {
    throw new Error(`${b.id}: expected one mesh node, found ${meshNodes.map((n) => n.getName())}`);
  }
  await doc.transform(prune(), flatten(), dedup());
  const node = root.listNodes().find((n) => n.getMesh());
  const srcTris = triCount(doc);

  // Bake the node's world transform into the vertices (so the node can be identity).
  const m = node.getWorldMatrix();
  mapVertices(doc,
    (x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]],
    (x, y, z) => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]);
  node.setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const srcSize = bounds(doc).size;

  // Weld and simplify. The simplifier keeps UV seams; error is unbounded so the triangle target is reached.
  await doc.transform(weld());
  let ratio = (MAX_TRIS - 40) / srcTris;
  for (let pass = 0; pass < 6 && triCount(doc) > MAX_TRIS; pass++) {
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, ratio), error: 1 }));
    ratio = ((MAX_TRIS - 40) / triCount(doc)) * 0.98;
  }
  const tris = triCount(doc);
  if (tris > MAX_TRIS) throw new Error(`${b.out}: still ${tris} triangles`);

  // Normalise: long footprint axis -> X, longest horizontal dimension = 1, centred, sunk into the ground.
  const yaw = longAxisYaw(doc);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const rotY = (x, y, z) => [x * c + z * s, y, -x * s + z * c];
  mapVertices(doc, rotY, rotY);
  if (b.tilt) { // roll about the long axis, to turn an undercut side of the scan down into the ground
    const t = (b.tilt * Math.PI) / 180, ct = Math.cos(t), st = Math.sin(t);
    const rotX = (x, y, z) => [x, y * ct - z * st, y * st + z * ct];
    mapVertices(doc, rotX, rotX);
  }
  const bb = bounds(doc);
  const k = 1 / Math.max(bb.size[0], bb.size[2]);
  const cx = (bb.min[0] + bb.max[0]) / 2, cz = (bb.min[2] + bb.max[2]) / 2;
  mapVertices(doc, (x, y, z) => [(x - cx) * k, (y - bb.min[1]) * k - b.sink, (z - cz) * k], null);

  // Names, material.
  node.setName(b.out);
  node.getMesh().setName(b.out);
  root.listScenes()[0].setName(b.out);
  const mat = root.listMaterials()[0];
  mat.setName(`${b.out}_rock`).setDoubleSided(false).setAlphaMode('OPAQUE').setMetallicFactor(0).setRoughnessFactor(1);
  if (mat.getMetallicRoughnessTexture() && !mat.getOcclusionTexture()) mat.setOcclusionTexture(mat.getMetallicRoughnessTexture());

  // Textures -> 1024 WebP.
  for (const tex of root.listTextures()) {
    const slots = listTextureSlots(tex);
    const kind = slots.includes('normalTexture') ? 'normal' : slots.includes('baseColorTexture') ? 'color' : 'arm';
    const quality = { color: 84, normal: 86, arm: 76 }[kind];
    const img = sharp(Buffer.from(tex.getImage())).resize(TEX, TEX, { fit: 'fill' }).removeAlpha();
    const webp = await img.webp({ quality, effort: 6, smartSubsample: kind === 'normal' }).toBuffer();
    tex.setImage(webp).setMimeType('image/webp').setName(`${b.out}_${kind}`).setURI(`${b.out}_${kind}.webp`);
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);

  // Pack: vertex-cache order, compact normals / UVs (positions stay float32 so no node transform is needed),
  // meshopt compression.
  await MeshoptEncoder.ready;
  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder }),
    quantize({ pattern: /^(NORMAL|TEXCOORD_\d+)$/, quantizeNormal: 10, quantizeTexcoord: 14 }),
  );
  doc.createExtension(KHRMeshQuantization).setRequired(true); // int16 normals / uint16 UVs
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  root.getAsset().generator = 'yard-world scripts/assets/rocks.mjs (glTF-Transform)';
  root.getAsset().copyright = `CC0 1.0 - ${b.title} by ${b.author}, polyhaven.com`;

  const outFile = path.join(outDir, `${b.out}.glb`);
  await fsp.mkdir(path.dirname(outFile), { recursive: true });
  await fsp.writeFile(outFile, await io.writeBinary(doc));

  // Read it back and measure what was actually written.
  const check = await io.read(outFile);
  const cb = bounds(check);
  const bytes = fs.statSync(outFile).size;
  const info = {
    out: b.out, file: path.relative(ROOT, outFile), bytes,
    source: b.id, url: b.url,
    srcTris, tris: triCount(check),
    meshes: check.getRoot().listMeshes().length, materials: check.getRoot().listMaterials().length,
    alphaMode: check.getRoot().listMaterials()[0].getAlphaMode(),
    textures: check.getRoot().listTextures().map((t) => `${t.getName()} ${t.getSize()?.join('x')} ${t.getMimeType()} ${t.getImage().byteLength}b`),
    sourceSizeMetres: srcSize.map((v) => +v.toFixed(3)),
    bboxMin: cb.min.map((v) => +v.toFixed(4)), bboxMax: cb.max.map((v) => +v.toFixed(4)),
    footprint: [+cb.size[0].toFixed(4), +cb.size[2].toFixed(4)],
    heightAboveGround: +cb.max[1].toFixed(4),
    heightToWidth: +(cb.max[1] / Math.max(cb.size[0], cb.size[2])).toFixed(3),
    sink: b.sink,
  };
  if (info.tris > MAX_TRIS) throw new Error(`${b.out}: ${info.tris} triangles`);
  if (bytes > MAX_BYTES) throw new Error(`${b.out}: ${bytes} bytes`);
  if (Math.abs(Math.max(cb.size[0], cb.size[2]) - 1) > 1e-4) throw new Error(`${b.out}: longest horizontal dimension is ${Math.max(cb.size[0], cb.size[2])}`);
  return info;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = [];
  for (const b of BOULDERS) {
    const info = await build(b);
    results.push({ ...b, ...info });
    console.log(JSON.stringify(info));
  }

  // Render each finished boulder (three 3/4 views + top-down, 1 x 1 unit outline on the ground) to look at.
  const shots = await renderModels(results.map((r) => ({
    file: path.join(ROOT, r.file), fit: false, out: path.join(ROOT, '.cache', 'previews', `rocks_${r.out}.png`),
  })));
  for (const s of shots) console.log('preview', path.relative(ROOT, s.out), s.tris, 'tris', JSON.stringify(s.textures));

  await writeCredits('rocks', results.map((r) => ({
    name: r.out,
    kind: 'model',
    source: 'Poly Haven',
    title: r.title,
    url: r.url,
    license: 'CC0 1.0',
    author: r.author,
    usedFor: `Natural landscape boulder in the mulch beds (${r.look})`,
    modified: `one rock kept, simplified ${r.srcTris} -> ${r.tris} triangles, rescaled so the long axis is 1 unit, textures re-encoded as 1024 WebP`,
    triangles: r.tris,
    heightToWidth: r.heightToWidth,
    files: [`assets/models/${r.out}.glb`],
  })));

  console.table(results.map((r) => ({ out: r.out, source: r.id, srcTris: r.srcTris, tris: r.tris, bytes: r.bytes, 'x*z': r.footprint.join(' x '), height: r.heightAboveGround, 'h/w': r.heightToWidth })));
}
