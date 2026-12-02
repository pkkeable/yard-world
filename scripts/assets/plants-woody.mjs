// Woody plants for yard world: optimised GLBs in public/assets/models/, all from CC0 Poly Haven models.
//
//   node scripts/assets/plants-woody.mjs            build every model, write credits/plants-woody.json, render previews
//   node scripts/assets/plants-woody.mjs juniper    build only the named model(s) (credits are not rewritten)
//
// Survey behind the choices (all 522 Poly Haven models and all 34 ambientCG 3D models were listed; every tree,
// shrub and conifer thumbnail was viewed): ambientCG has no plants at all (fruit, bread, a stick, a stump).
// Poly Haven has no columnar conifer and no dwarf / mounded conifer; see the notes on each model below.
//
// Each output: Y up, metres, origin at the centre of the base at ground level, one mesh, WebP textures
// (EXT_texture_webp), meshopt compression (EXT_meshopt_compression + KHR_mesh_quantization).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { download, polyhavenFiles, polyhavenInfo, writeCredits, ROOT } from './lib.mjs';
import {
  fetchPolyhavenGltf, rng, renderModels, readDoc, extractNodes, mergeGeoms, components, keepComponents, simplifyGeom,
  meshoptReady, triCount, quadsFromComponents, loadRaw, uvMask, bleedColour, packCells, alphaBlobs, webp, writeGlb, place, bounds,
} from './plants-woody-lib.mjs';

const OUT = path.join(ROOT, 'public', 'assets', 'models');
const PREVIEWS = path.join(ROOT, '.cache', 'previews');
const page = (id) => `https://polyhaven.com/a/${id}`;

const filesCache = new Map();
/** One texture map of a Poly Haven asset (e.g. 'leaves_alpha', '2k', 'png'), cached under .cache/assets. */
async function phMap(id, map, res, fmt) {
  if (!filesCache.has(id)) filesCache.set(id, await polyhavenFiles(id));
  const f = filesCache.get(id)[map]?.[res]?.[fmt];
  if (!f) throw new Error(`Poly Haven ${id} has no ${map} ${res} ${fmt}`);
  return download(f.url, `polyhaven/models/${id}/maps/${path.basename(new URL(f.url).pathname)}`);
}
const texDir = (gltf) => path.join(path.dirname(gltf), 'textures');
const woodTex = async (file, size, quality) => webp((await loadRaw(file, size)).data, size, size, 3, size, { quality });
const normalTex = async (file, size) => webp((await loadRaw(file, size)).data, size, size, 3, size, { quality: 84, smartSubsample: false });

/** Colour + separate alpha map -> RGBA WebP with the colour bled into the transparent area. */
async function alphaTex(colorFile, alphaFile, size, { quality = 82, tint } = {}) {
  const rgb = await loadRaw(colorFile, size), a = await loadRaw(alphaFile, size, 1);
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    let r = rgb.data[i * 3], g = rgb.data[i * 3 + 1], b = rgb.data[i * 3 + 2];
    if (tint) [r, g, b] = tint(r, g, b);
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = a.data[i];
  }
  bleedColour(rgba, size, size);
  return sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).webp({ quality, alphaQuality: 90 }).toBuffer();
}

/** Pick a deterministic random subset: fraction of the list. */
function sample(list, fraction, rand) {
  if (fraction >= 1) return list;
  return list.filter(() => rand() < fraction);
}

function baseCentre(geoms, band = 0.12) {
  let minY = 1e9;
  for (const g of geoms) for (let i = 1; i < g.pos.length; i += 3) minY = Math.min(minY, g.pos[i]);
  let x = 0, z = 0, n = 0;
  for (const g of geoms) for (let i = 0; i < g.pos.length; i += 3) if (g.pos[i + 1] < minY + band) { x += g.pos[i]; z += g.pos[i + 2]; n++; }
  return { cx: x / n, cz: z / n, minY };
}

// =============================================================================================
// 1. serviceberry.glb  <-  Poly Haven "Tree Small 02" (tree_small_02), https://polyhaven.com/a/tree_small_02
//    A 4.6 m (15 ft) small deciduous tree with an airy rounded crown and small oval leaflets.
//    The source is 2.06 million triangles with every leaflet modelled. Here: trunk and branches are
//    simplified with meshopt; each leaf sprig / leaf (a small cut-out mesh) becomes one alpha-tested quad
//    fitted to it, textured from a re-packed leaf atlas; a share of the loose single leaves is dropped
//    and the rest enlarged to keep the crown as full.
// =============================================================================================
async function buildServiceberry() {
  const id = 'tree_small_02';
  const gltf = await fetchPolyhavenGltf(id, '1k');
  const mats = extractNodes(await readDoc(gltf)).get('tree_small_02_LOD0');
  const leaves = mats.get('tree_small_02_leaves'), trunk0 = mats.get('tree_small_02_trunk'), branches0 = mats.get('tree_small_02_branches');
  const original = triCount(leaves) + triCount(trunk0) + triCount(branches0);
  const rand = rng(20261);

  // ---- wood
  const trunk = simplifyGeom(trunk0, 6500, 0.01);
  // twigs are 6-sided tubes; the thinnest quarter only carries leaves that hide it at this triangle budget
  const bcomps = components(branches0);
  const branches = simplifyGeom(keepComponents(branches0, bcomps.filter((c) => c.diag > 0.16)), 13500, 0.02);

  // ---- foliage: classify the leaf components by their UV island (instances of one modelled leaf share it)
  const SRC = 2048;
  const [diff, alpha, nor] = await Promise.all([phMap(id, 'leaves_diff', '2k', 'jpg'), phMap(id, 'leaves_alpha', '2k', 'png'), phMap(id, 'leaves_nor_gl', '2k', 'jpg')]);
  const src = { rgb: await loadRaw(diff, SRC), a: await loadRaw(alpha, SRC, 1), n: await loadRaw(nor, SRC) };
  const kindOf = (c) => {
    const [u0, v0, u1, v1] = c.uvRect, t = c.tris.length;
    if (Math.abs(u0 - 0.553) < 0.01 && Math.abs(v0 - 0.044) < 0.01) return { kind: 'sprig', keep: 1, scale: 1.15, cell: 1 };          // compound-leaf sprig, 5 x 10 cm
    if (t <= 19) return { kind: 'leaf', keep: 0.42, scale: 1.5, cell: 1 };                                                       // single leaflet, 3 x 1.5 cm
    if (t === 69) return { kind: 'rachis', keep: 0.5, scale: 1.1, cell: 0.75 };                                                    // bare leaf stalk with stubs
    if (t === 58) return { kind: 'stem', keep: 1, scale: 1, cell: 0.2, minWidth: 0.0035 };                                         // green shoot (a thin tube)
    if (t === 50) return { kind: 'pod', keep: 1, scale: 1, cell: 0.4 };
    return { kind: 'drop', keep: 0 };                                                                                              // 2 cm buds
  };
  const types = new Map();
  for (const c of components(leaves)) {
    const k = kindOf(c);
    const key = k.kind === 'sprig' ? 'sprig' : `${k.kind}|${c.tris.length}|${c.uvRect.map((x) => x.toFixed(2)).join(',')}`;
    let t = types.get(key);
    if (!t) types.set(key, t = { ...k, key, comps: [], rect: [...c.uvRect], reps: new Map() });
    t.comps.push(c);
    t.rect = [Math.min(t.rect[0], c.uvRect[0]), Math.min(t.rect[1], c.uvRect[1]), Math.max(t.rect[2], c.uvRect[2]), Math.max(t.rect[3], c.uvRect[3])];
    if (!t.reps.has(c.tris.length)) t.reps.set(c.tris.length, c); // one representative per variant (sprigs: 5 variants share a cell)
  }
  // ---- re-pack the atlas: one cell per type holding only that type's own texels (the source atlas packs
  //      islands so tightly that a quad over an island's bounding box would show its neighbours)
  const cells = [];
  for (const t of types.values()) {
    if (t.kind === 'drop') continue;
    const px = [Math.floor(t.rect[0] * SRC) - 3, Math.floor(t.rect[1] * SRC) - 3, Math.ceil(t.rect[2] * SRC) + 3, Math.ceil(t.rect[3] * SRC) + 3]
      .map((v) => Math.max(0, Math.min(SRC, v)));
    const w = px[2] - px[0], h = px[3] - px[1];
    let mask = null;
    for (const rep of t.reps.values()) {
      const m = uvMask(leaves, rep, SRC, SRC, 2);
      if (!mask) mask = m; else for (let i = 0; i < m.length; i++) if (m[i]) mask[i] = 255;
    }
    const rgba = Buffer.alloc(w * h * 4), nrm = Buffer.alloc(w * h * 3);
    let inside = 0, opaque = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = (px[1] + y) * SRC + px[0] + x, d = y * w + x;
      const a = Math.min(src.a.data[s], mask[s]);
      if (mask[s]) { inside++; if (src.a.data[s] > 128) opaque++; }
      rgba[d * 4] = src.rgb.data[s * 3]; rgba[d * 4 + 1] = src.rgb.data[s * 3 + 1]; rgba[d * 4 + 2] = src.rgb.data[s * 3 + 2]; rgba[d * 4 + 3] = a;
      nrm[d * 3] = a > 8 ? src.n.data[s * 3] : 128; nrm[d * 3 + 1] = a > 8 ? src.n.data[s * 3 + 1] : 128; nrm[d * 3 + 2] = a > 8 ? src.n.data[s * 3 + 2] : 255;
    }
    const cw = Math.max(8, Math.round(w * t.cell)), ch = Math.max(8, Math.round(h * t.cell));
    const cell = {
      type: t, w: cw, h: ch, srcRect: [px[0] / SRC, px[1] / SRC, px[2] / SRC, px[3] / SRC], coverage: opaque / inside,
      rgba: await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).resize(cw, ch, { fit: 'fill' }).raw().toBuffer(),
      nrm: await sharp(nrm, { raw: { width: w, height: h, channels: 3 } }).resize(cw, ch, { fit: 'fill' }).raw().toBuffer(),
    };
    t.cell = cell;
    cells.push(cell);
  }
  const side = packCells(cells, 8);
  const atlas = Buffer.alloc(side * side * 4), atlasN = Buffer.alloc(side * side * 3);
  for (let i = 0; i < side * side; i++) { atlasN[i * 3] = 128; atlasN[i * 3 + 1] = 128; atlasN[i * 3 + 2] = 255; }
  for (const c of cells) {
    for (let y = 0; y < c.h; y++) {
      c.rgba.copy(atlas, ((c.y + y) * side + c.x) * 4, y * c.w * 4, (y + 1) * c.w * 4);
      c.nrm.copy(atlasN, ((c.y + y) * side + c.x) * 3, y * c.w * 3, (y + 1) * c.w * 3);
    }
    c.dstRect = [c.x / side, c.y / side, (c.x + c.w) / side, (c.y + c.h) / side];
  }
  bleedColour(atlas, side, side);
  const ATLAS = side > 1500 ? 2048 : 1024; // the cells are at the source's 2k texel density; 1024 keeps >= 68 % of it
  const leafColor = await webp(atlas, side, side, 4, ATLAS, { quality: 84, alphaQuality: 92 });
  const leafNormal = await webp(atlasN, side, side, 3, 1024, { quality: 82, smartSubsample: false });
  await sharp(leafColor).flatten({ background: '#d040d0' }).resize(1024, 1024).jpeg({ quality: 82 }).toFile(path.join(PREVIEWS, 'pw_serviceberry_atlas.jpg'));

  // ---- quads
  let cen = [0, 0, 0], n = 0;
  for (const t of types.values()) if (t.kind === 'sprig') for (const c of t.comps) { for (let k = 0; k < 3; k++) cen[k] += c.centroid[k]; n++; }
  cen = cen.map((x) => x / n);
  const items = [];
  const kept = {};
  for (const t of types.values()) {
    if (t.kind === 'drop') continue;
    for (const comp of sample(t.comps, t.keep, rand)) {
      items.push({ comp, srcRect: t.cell.srcRect, dstRect: t.cell.dstRect, scale: t.scale, minWidth: t.minWidth });
      kept[t.kind] = (kept[t.kind] ?? 0) + 1;
    }
  }
  const foliage = quadsFromComponents(leaves, items, { centre: cen, puff: 0.55 });

  // ---- assemble
  const { cx, cz } = baseCentre([trunk0], 0.15);
  const P = (g) => place(g, { cx, cz, ground: 0 });
  const t1 = texDir(gltf);
  const parts = [
    { name: 'trunk', geom: P(trunk), material: { name: 'serviceberry_trunk', color: await woodTex(`${t1}/tree_small_02_diff_1k.jpg`, 1024, 80), normal: await normalTex(`${t1}/tree_small_02_nor_gl_1k.jpg`, 1024), arm: await woodTex(`${t1}/tree_small_02_arm_1k.jpg`, 512, 78) } },
    { name: 'branches', geom: P(branches), material: { name: 'serviceberry_branches', color: await woodTex(`${t1}/tree_small_02_branch_diff_1k.jpg`, 512, 80), normal: await normalTex(`${t1}/tree_small_02_branch_nor_gl_1k.jpg`, 512), arm: await woodTex(`${t1}/tree_small_02_branch_arm_1k.jpg`, 256, 78) } },
    { name: 'leaves', geom: P(foliage), material: { name: 'serviceberry_leaves', color: leafColor, normal: leafNormal, alphaMode: 'MASK', alphaCutoff: 0.4, doubleSided: true, roughness: 0.6 } },
  ];
  const file = path.join(OUT, 'serviceberry.glb');
  const bytes = await writeGlb(file, 'serviceberry', parts);
  return {
    name: 'serviceberry', file, bytes, source: id, original,
    triangles: { trunk: triCount(trunk), branches: triCount(branches), leaves: triCount(foliage) },
    bbox: bounds(parts.map((p) => p.geom)), alphaMode: 'MASK 0.4 (leaves, double sided)', leafAtlas: `${ATLAS} px (packed ${side} px at source 2k density)`,
    notes: { kept, cells: cells.map((c) => `${c.type.key} ${c.w}x${c.h} alphaCoverage=${c.coverage.toFixed(2)}`) },
  };
}

// =============================================================================================
// Shared by the shrub builders: copies of source variants, each rotated about Y, scaled and moved.
//   foliage materials (alpha cards) -> one quad per card, optionally thinned / enlarged
//   wood -> meshopt simplification
// =============================================================================================
function transformed(g, { rotY = 0, scale = [1, 1, 1], move = [0, 0, 0], origin = [0, 0, 0] }) {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const pos = new Float32Array(g.pos.length), nrm = new Float32Array(g.nrm.length);
  for (let i = 0; i < g.pos.length; i += 3) {
    const x = g.pos[i] - origin[0], y = g.pos[i + 1] - origin[1], z = g.pos[i + 2] - origin[2];
    pos[i] = (c * x + s * z) * scale[0] + move[0]; pos[i + 1] = y * scale[1] + move[1]; pos[i + 2] = (-s * x + c * z) * scale[2] + move[2];
    const nx = (c * g.nrm[i] + s * g.nrm[i + 2]) / scale[0], ny = g.nrm[i + 1] / scale[1], nz = (-s * g.nrm[i] + c * g.nrm[i + 2]) / scale[2];
    const l = Math.hypot(nx, ny, nz) || 1;
    nrm[i] = nx / l; nrm[i + 1] = ny / l; nrm[i + 2] = nz / l;
  }
  return { ...g, pos, nrm };
}

/** Cards of one material as quads over their own UV rectangles (same atlas), thinned and enlarged. */
function cardQuads(g, { keep = 1, scale = 1, rand, centre, puff = 0.5, filter = () => true, minWidth }) {
  const items = sample(components(g).filter(filter), keep, rand).map((comp) => ({ comp, srcRect: comp.uvRect, dstRect: comp.uvRect, scale, minWidth }));
  return quadsFromComponents(g, items, { centre, puff });
}

// =============================================================================================
// 3. mugo_pine.glb  <-  Poly Haven "Wild Rooibos Bush" (wild_rooibos_bush), https://polyhaven.com/a/wild_rooibos_bush
//    There is no dwarf conifer among the CC0 models. This is a 0.5 m needle-leaved shrub whose foliage is
//    fans of 5 cm needles (photographed), the closest thing to pine needle tufts. Three copies of its
//    largest variants are overlapped into one mound, sunk so the bare lower stems are below ground,
//    scaled to mugo size and the needles re-coloured from dry olive to pine green.
// =============================================================================================
async function buildMugoPine() {
  const id = 'wild_rooibos_bush';
  const gltf = await fetchPolyhavenGltf(id, '1k');
  const nodes = extractNodes(await readDoc(gltf));
  const rand = rng(77003);
  const base = (name) => { const { cx, cz } = baseCentre([nodes.get(name).get('wild_rooibos_bush')], 0.04); return [cx, 0, cz]; };
  const SINK = 0.13; // metres of bare stem pushed below ground (before scaling)
  const copies = [
    { node: 'wild_rooibos_bush_a', rotY: 0, scale: [1.3, 1.6, 1.2], move: [0, 0, 0] },
    { node: 'wild_rooibos_bush_a', rotY: 2.3, scale: [1.2, 1.4, 1.3], move: [0.04, 0, -0.03] },
    { node: 'wild_rooibos_bush_b', rotY: 4.2, scale: [1.55, 1.5, 1.55], move: [-0.05, 0, 0.06] },
    { node: 'wild_rooibos_bush_c', rotY: 1.1, scale: [1.7, 1.6, 1.7], move: [0.03, 0, 0.05] },
  ];
  let original = 0;
  const wood = [], needles = [], twigs = [];
  for (const c of copies) {
    const m = nodes.get(c.node), t = { ...c, origin: base(c.node), move: [c.move[0], c.move[1] - SINK * c.scale[1], c.move[2]] };
    for (const g of m.values()) original += triCount(g);
    wood.push(transformed(simplifyGeom(m.get('wild_rooibos_bush'), c.node.endsWith('_a') ? 800 : 450, 0.03), t));
    needles.push(transformed(m.get('wild_rooibos_bush_leaves'), t));
    twigs.push(transformed(m.get('wild_rooibos_bush_twigs'), t));
  }
  const centre = [0, 0.2, 0];
  const allNeedles = mergeGeoms(needles);
  // bare twig cards that poke out beyond the needles read as dead wood: keep only those inside the mound
  const nb = bounds([allNeedles]);
  const inside = (c) => c.tris.length > 4 && c.max[1] < nb.max[1] * 0.8 && Math.hypot(c.centroid[0], c.centroid[2]) < 0.3 * Math.max(nb.size[0], nb.size[2]);
  const needleQuads = cardQuads(allNeedles, { keep: 1, scale: 1.4, rand, centre, puff: 0.65 });
  const twigQuads = cardQuads(mergeGeoms(twigs), { keep: 1, scale: 1, rand, centre, puff: 0.3, filter: inside });
  const below = (g) => g; // geometry under y = 0 is simply hidden by the ground
  // ---- fill: the bush is open in the middle, a mugo is not. Extra needle fans (the model's own tuft sprites)
  //      on a low dome inside the mound, plus a dark core dome, close it up.
  const DOME_R = 0.40, DOME_H = 0.50, FILL = 1150;
  const tuftRects = [[0.197, 0.028, 0.289, 0.136], [0.337, 0.018, 0.457, 0.139]]; // u0, v0(top), u1, v1 in the source atlas
  const fill = { pos: new Float32Array(FILL * 12), nrm: new Float32Array(FILL * 12), uv: new Float32Array(FILL * 8), idx: new Uint32Array(FILL * 6) };
  for (let i = 0; i < FILL; i++) {
    const r = tuftRects[i % 2], len = 0.085 + 0.04 * rand(), wid = len * (r[2] - r[0]) / (r[3] - r[1]);
    const hf = Math.pow((i + rand()) / FILL, 1.25), th = i * 2.399963 + rand(), layer = 1 - 0.35 * rand();
    const sinT = Math.sqrt(1 - hf * hf), out = [Math.cos(th), 0, Math.sin(th)];
    const tilt = Math.asin(sinT) * (0.55 + 0.4 * rand());
    const dir = [out[0] * Math.sin(tilt), Math.cos(tilt), out[2] * Math.sin(tilt)];
    const basePt = [out[0] * DOME_R * sinT * layer, DOME_H * hf * layer, out[2] * DOME_R * sinT * layer];
    const roll = rand() * 6.28, tan = [-out[2], 0, out[0]], perp = [out[0] * Math.cos(tilt), -Math.sin(tilt), out[2] * Math.cos(tilt)];
    const wAxis = [0, 1, 2].map((k) => tan[k] * Math.cos(roll) + perp[k] * Math.sin(roll));
    const nn = [dir[0] * 0.6 + out[0] * 0.4, dir[1] * 0.6 + 0.3, dir[2] * 0.6 + out[2] * 0.4], nl = Math.hypot(...nn);
    const fn = [wAxis[1] * dir[2] - wAxis[2] * dir[1], wAxis[2] * dir[0] - wAxis[0] * dir[2], wAxis[0] * dir[1] - wAxis[1] * dir[0]];
    const flip = fn[0] * nn[0] + fn[1] * nn[1] + fn[2] * nn[2] < 0;
    const corners = [[-0.92, 0, r[0], r[3]], [0.08, 0, r[2], r[3]], [0.08, 1, r[2], r[1]], [-0.92, 1, r[0], r[1]]]; // fascicle base is the sprite's bottom right
    for (let c = 0; c < 4; c++) {
      const [x, y, u, v] = corners[c], vi = i * 4 + c;
      for (let k = 0; k < 3; k++) { fill.pos[vi * 3 + k] = basePt[k] + wAxis[k] * x * wid + dir[k] * y * len; fill.nrm[vi * 3 + k] = nn[k] / nl; }
      fill.uv[vi * 2] = u; fill.uv[vi * 2 + 1] = v;
    }
    const tri = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    for (let k = 0; k < 6; k++) fill.idx[i * 6 + k] = i * 4 + tri[k];
  }
  const core = { pos: [], nrm: [], uv: [], idx: [] };
  for (let r = 0; r <= 4; r++) for (let s2 = 0; s2 < 10; s2++) {
    const a = (r / 4) * 1.5708, th = s2 * 0.62832;
    core.pos.push(Math.cos(th) * Math.cos(a) * DOME_R * 0.5, Math.sin(a) * DOME_H * 0.6, Math.sin(th) * Math.cos(a) * DOME_R * 0.5);
    core.nrm.push(Math.cos(th) * Math.cos(a), Math.sin(a), Math.sin(th) * Math.cos(a)); core.uv.push(0.5, 0.5);
  }
  for (let r = 0; r < 4; r++) for (let s2 = 0; s2 < 10; s2++) { const a = r * 10 + s2, b = r * 10 + (s2 + 1) % 10; core.idx.push(a, a + 10, b, b, a + 10, b + 10); }
  const coreGeom = { pos: Float32Array.from(core.pos), nrm: Float32Array.from(core.nrm), uv: Float32Array.from(core.uv), idx: Uint32Array.from(core.idx) };
  // baked occlusion in COLOR_0: needles deep inside the mound are darker
  const foliage = mergeGeoms([needleQuads, twigQuads, fill]);
  foliage.col = new Float32Array(foliage.pos.length);
  for (let i = 0; i < foliage.pos.length; i += 3) {
    const d = Math.hypot(foliage.pos[i] / 0.5, Math.max(0, foliage.pos[i + 1]) / 0.66, foliage.pos[i + 2] / 0.5);
    const t = Math.min(1, Math.max(0, (d - 0.35) / 0.55)), ao = 0.38 + 0.62 * t * t * (3 - 2 * t);
    foliage.col[i] = foliage.col[i + 1] = foliage.col[i + 2] = ao;
  }
  const t1 = texDir(gltf);
  const alpha = await phMap(id, 'Alpha', '1k', 'png');
  // needle tufts live in the top strip of the atlas (v < 0.15): re-colour only those rows to pine green
  let row = 0, col = 0;
  const color = await alphaTex(`${t1}/wild_rooibos_bush_diff_1k.jpg`, alpha, 1024, {
    tint: (r, g, b) => {
      const y = row; if (++col === 1024) { col = 0; row++; }
      if (y > 0.15 * 1024) return [r, g, b];
      const L = 0.3 * r + 0.59 * g + 0.11 * b;
      return [0.2 * r + 0.8 * L * 0.58, 0.2 * g + 0.8 * L * 1.02, 0.2 * b + 0.8 * L * 0.46].map((x) => Math.min(255, Math.round(x)));
    },
  });
  const normal = await normalTex(`${t1}/wild_rooibos_bush_nor_gl_1k.jpg`, 1024);
  const arm = await woodTex(`${t1}/wild_rooibos_bush_arm_1k.jpg`, 512, 78);
  const cards = { name: 'mugo_needles', color, normal, alphaMode: 'MASK', alphaCutoff: 0.35, doubleSided: true, roughness: 0.92 };
  const parts = [
    { name: 'wood', geom: below(mergeGeoms(wood)), material: { name: 'mugo_wood', color, normal, arm } },
    { name: 'needles', geom: foliage, material: cards },
    { name: 'core', geom: coreGeom, material: { name: 'mugo_core', colorFactor: [0.02, 0.03, 0.018, 1], roughness: 1 } },
  ];
  const file = path.join(OUT, 'mugo_pine.glb');
  const bytes = await writeGlb(file, 'mugo_pine', parts);
  return {
    name: 'mugo_pine', file, bytes, source: id, original,
    triangles: { wood: triCount(parts[0].geom), needles: triCount(parts[1].geom), core: triCount(coreGeom) },
    bbox: bounds(parts.map((p) => p.geom)), alphaMode: 'MASK 0.35 (needles + twig cards, double sided)',
  };
}

// =============================================================================================
// 2. juniper.glb  --  NOT an existing model. No CC0 columnar conifer (juniper, cypress, arborvitae) exists on
//    Poly Haven or ambientCG, and the nearest upright shrub (othonna_cerarioides, tried: squeezed and tinted)
//    reads as a broad-leaved willow, not a conifer. So this file is ASSEMBLED here from CC0 parts:
//    the photographed frond cards of Poly Haven "Moss 01" (moss_01), https://polyhaven.com/a/moss_01 --
//    feathery scale-like sprays that look like juniper / arborvitae foliage once enlarged about 6x and
//    re-coloured blue-green -- scattered over a narrow tapering column (9 ft x 2.6 ft) around a dark core.
//    Vertex colours (COLOR_0) carry a baked occlusion term: dark inside, lighter at the tips.
// =============================================================================================
async function buildJuniper() {
  const id = 'moss_01';
  const SRC = 2048, H = 2.75, R = 0.335, CARDS = 6800;
  const [diff, alpha, nor] = await Promise.all([phMap(id, 'Diffuse', '2k', 'jpg'), phMap(id, 'Alpha', '2k', 'png'), phMap(id, 'nor_gl', '2k', 'jpg')]);
  const src = { rgb: await loadRaw(diff, SRC), a: await loadRaw(alpha, SRC, 1), n: await loadRaw(nor, SRC) };
  const rand = rng(90210);

  // ---- sprites: the frond blobs of the alpha map (the two long bare moss stems are left out),
  //      cut off below the lowest row that is still mostly green (drops the black root tangle)
  const sprites = [];
  for (const b of alphaBlobs(src.a.data, SRC, SRC, { minArea: 12000 })) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (h / w > 2.6) continue;
    const green = [];
    for (let y = b.y0; y < b.y1; y++) {
      let n = 0, g = 0;
      for (let x = b.x0; x < b.x1; x++) {
        const i = y * SRC + x;
        if (src.a.data[i] < 128) continue;
        n++;
        const r = src.rgb.data[i * 3], gg = src.rgb.data[i * 3 + 1], bb = src.rgb.data[i * 3 + 2];
        if (gg > r * 0.98 && gg > bb * 1.3 && 0.3 * r + 0.59 * gg + 0.11 * bb > 55) g++;
      }
      green.push(n ? g / n : 0);
    }
    let cut = green.length - 1;
    const smooth = (y) => { let s = 0, c = 0; for (let k = -6; k <= 6; k++) if (green[y + k] !== undefined) { s += green[y + k]; c++; } return s / c; };
    while (cut > green.length * 0.45 && smooth(cut) < 0.5) cut--;
    const y1 = Math.min(b.y1, b.y0 + cut + Math.round(h * 0.04));
    // pivot: centre of the stem where the sprite was cut
    let px = 0, pn = 0;
    for (let y = y1 - 10; y < y1; y++) for (let x = b.x0; x < b.x1; x++) if (src.a.data[y * SRC + x] >= 128) { px += x; pn++; }
    sprites.push({ x0: b.x0 - 4, y0: b.y0 - 4, x1: b.x1 + 4, y1, pivot: pn ? px / pn : (b.x0 + b.x1) / 2 });
  }
  // ---- atlas: sprites re-packed, re-coloured from moss yellow-green to juniper blue-green
  const cells = sprites.map((sp) => ({ sp, w: sp.x1 - sp.x0, h: sp.y1 - sp.y0 }));
  const side = packCells(cells, 10);
  const atlas = Buffer.alloc(side * side * 4), atlasN = Buffer.alloc(side * side * 3);
  for (let i = 0; i < side * side; i++) { atlasN[i * 3] = 128; atlasN[i * 3 + 1] = 128; atlasN[i * 3 + 2] = 255; }
  for (const c of cells) {
    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
      const s = (c.sp.y0 + y) * SRC + c.sp.x0 + x, d = (c.y + y) * side + c.x + x;
      const r = src.rgb.data[s * 3], g = src.rgb.data[s * 3 + 1], b = src.rgb.data[s * 3 + 2];
      const L = 0.3 * r + 0.59 * g + 0.11 * b;
      atlas[d * 4] = Math.min(255, 0.18 * r + 0.82 * L * 0.58); atlas[d * 4 + 1] = Math.min(255, 0.18 * g + 0.82 * L * 0.92); atlas[d * 4 + 2] = Math.min(255, 0.18 * b + 0.82 * L * 0.66);
      atlas[d * 4 + 3] = src.a.data[s];
      if (src.a.data[s] > 8) { atlasN[d * 3] = src.n.data[s * 3]; atlasN[d * 3 + 1] = src.n.data[s * 3 + 1]; atlasN[d * 3 + 2] = src.n.data[s * 3 + 2]; }
    }
    c.sp.uv = [c.x / side, c.y / side, (c.x + c.w) / side, (c.y + c.h) / side];
    c.sp.aspect = c.w / c.h; c.sp.pivotU = (c.sp.pivot - c.sp.x0) / c.w; c.sp.rel = c.h / Math.max(...cells.map((k) => k.h));
  }
  bleedColour(atlas, side, side);
  const color = await webp(atlas, side, side, 4, 1024, { quality: 84, alphaQuality: 92 });
  const normal = await webp(atlasN, side, side, 3, 512, { quality: 82, smartSubsample: false });
  await sharp(color).flatten({ background: '#d040d0' }).jpeg({ quality: 82 }).toFile(path.join(PREVIEWS, 'pw_juniper_atlas.jpg'));

  // ---- the column: radius profile (fraction of R) over height fraction h, slightly lumpy
  const ph1 = rand() * 6.28, ph2 = rand() * 6.28;
  const profile = (h) => Math.min(1, 0.74 + 1.1 * h) * Math.pow(Math.max(0, 1 - Math.pow(h, 2.3)), 0.8);
  // mostly vertical ribs (upright branches), wandering a little with height
  const envelope = (h, th) => R * profile(h) * (1 + 0.065 * Math.sin(4 * th + ph1 + 1.2 * Math.sin(5 * h + ph2)) + 0.04 * Math.sin(7 * th + ph2 + 2 * h));
  const cdf = [0];
  for (let i = 1; i <= 400; i++) cdf.push(cdf[i - 1] + profile((i - 0.5) / 400) + 0.06);
  const hAt = (u) => { const t = u * cdf[400]; let lo = 0, hi = 400; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cdf[m] < t) lo = m; else hi = m; } return (lo + (t - cdf[lo]) / (cdf[hi] - cdf[lo])) / 400; };
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const g = { pos: new Float32Array(CARDS * 12), nrm: new Float32Array(CARDS * 12), uv: new Float32Array(CARDS * 8), col: new Float32Array(CARDS * 12), idx: new Uint32Array(CARDS * 6) };
  for (let i = 0; i < CARDS; i++) {
    const sp = sprites[Math.floor(rand() * sprites.length)];
    const len = (0.13 + 0.07 * rand()) * (0.75 + 0.25 * sp.rel), wid = len * sp.aspect;
    const hf = hAt((i + rand()) / CARDS), th = i * 2.399963 + rand() * 0.6;
    const tilt = (0.62 - 0.45 * smooth(0.75, 1, hf)) * (0.55 + 0.75 * rand());       // radians away from vertical
    const out = [Math.cos(th), 0, Math.sin(th)], tan = [-Math.sin(th), 0, Math.cos(th)];
    const dir = [out[0] * Math.sin(tilt), Math.cos(tilt), out[2] * Math.sin(tilt)];
    const layer = 1 - 0.5 * rand() * rand();                                           // most cards near the surface
    const env = envelope(hf, th);
    const baseR = Math.max(0, env - len * Math.sin(tilt) * 0.9) * layer;
    const base = [out[0] * baseR, Math.min(hf * H, H - len * Math.cos(tilt)), out[2] * baseR];
    // width axis: the tangent, rolled about the card's own axis
    const roll = (rand() - 0.5) * 1.9, perp = [out[0] * Math.cos(tilt), -Math.sin(tilt), out[2] * Math.cos(tilt)];
    const wAxis = [0, 1, 2].map((k) => tan[k] * Math.cos(roll) + perp[k] * Math.sin(roll));
    let fn = [wAxis[1] * dir[2] - wAxis[2] * dir[1], wAxis[2] * dir[0] - wAxis[0] * dir[2], wAxis[0] * dir[1] - wAxis[1] * dir[0]];
    const flip = fn[0] * out[0] + fn[2] * out[2] < 0;
    if (flip) fn = fn.map((x) => -x);
    const nn = [out[0] * 0.72 + dir[0] * 0.12 + fn[0] * 0.22, 0.1 + dir[1] * 0.12 + fn[1] * 0.22, out[2] * 0.72 + dir[2] * 0.12 + fn[2] * 0.22];
    const nl = Math.hypot(...nn);
    const shade = 0.86 + 0.24 * rand(), warm = (rand() - 0.5) * 0.08;
    const corners = [[-sp.pivotU, 0, sp.uv[0], sp.uv[3]], [1 - sp.pivotU, 0, sp.uv[2], sp.uv[3]], [1 - sp.pivotU, 1, sp.uv[2], sp.uv[1]], [-sp.pivotU, 1, sp.uv[0], sp.uv[1]]];
    for (let c = 0; c < 4; c++) {
      const [x, y, u, v] = corners[c], vi = i * 4 + c;
      const p = [0, 1, 2].map((k) => base[k] + wAxis[k] * x * wid + dir[k] * y * len);
      const rr = Math.hypot(p[0], p[2]) / Math.max(0.05, envelope(Math.min(1, p[1] / H), th));
      const ao = (0.3 + 0.7 * smooth(0.45, 1.0, rr)) * (0.82 + 0.18 * smooth(0, 0.2, p[1] / H)) * shade;
      for (let k = 0; k < 3; k++) { g.pos[vi * 3 + k] = p[k]; g.nrm[vi * 3 + k] = nn[k] / nl; }
      g.col[vi * 3] = Math.min(1, ao * (1 + warm)); g.col[vi * 3 + 1] = Math.min(1, ao); g.col[vi * 3 + 2] = Math.min(1, ao * (1 - warm));
      g.uv[vi * 2] = u; g.uv[vi * 2 + 1] = v;
    }
    const tri = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    for (let k = 0; k < 6; k++) g.idx[i * 6 + k] = i * 4 + tri[k];
  }
  // ---- dark core so the column is never see-through
  const RINGS = 9, SEG = 10, core = { pos: [], nrm: [], uv: [], col: [], idx: [] };
  for (let r = 0; r <= RINGS; r++) for (let s = 0; s < SEG; s++) {
    const hf = (r / RINGS) * 0.93, th = (s / SEG) * 6.2832, rad = R * profile(hf) * 0.58;
    core.pos.push(Math.cos(th) * rad, hf * H, Math.sin(th) * rad); core.nrm.push(Math.cos(th), 0.15, Math.sin(th)); core.uv.push(0.5, 0.5); core.col.push(1, 1, 1);
  }
  for (let r = 0; r < RINGS; r++) for (let s = 0; s < SEG; s++) {
    const a = r * SEG + s, b = r * SEG + (s + 1) % SEG, c = a + SEG, d = b + SEG;
    core.idx.push(a, c, b, b, c, d);
  }
  const coreGeom = { pos: Float32Array.from(core.pos), nrm: Float32Array.from(core.nrm), uv: Float32Array.from(core.uv), col: Float32Array.from(core.col), idx: Uint32Array.from(core.idx) };
  const parts = [
    { name: 'foliage', geom: g, material: { name: 'juniper_foliage', color, normal, alphaMode: 'MASK', alphaCutoff: 0.4, doubleSided: true, roughness: 0.72 } },
    { name: 'core', geom: coreGeom, material: { name: 'juniper_core', colorFactor: [0.018, 0.03, 0.022, 1], roughness: 1 } },
  ];
  const file = path.join(OUT, 'juniper.glb');
  const bytes = await writeGlb(file, 'juniper', parts);
  return {
    name: 'juniper', file, bytes, source: id, original: 204,
    triangles: { foliage: triCount(g), core: triCount(coreGeom) }, bbox: bounds(parts.map((p) => p.geom)),
    alphaMode: 'MASK 0.4 (foliage cards, double sided); core opaque', notes: { sprites: sprites.length, atlasSide: side, cards: CARDS },
  };
}

// =============================================================================================
const BUILDERS = { serviceberry: buildServiceberry, juniper: buildJuniper, mugo_pine: buildMugoPine };

const VIEWS = {
  serviceberry: [{ az: 25, el: 6 }, { az: 205, el: 6 }, { az: 25, el: 4, dist: 0.42, zoom: true, zoomY: 0.68 }],
  juniper: [{ az: 25, el: 8 }, { az: 140, el: 8, dist: 0.5, zoom: true, zoomY: 0.5 }],
  mugo_pine: [{ az: 25, el: 14, dist: 1.0 }, { az: 200, el: 35, dist: 1.0 }],
};

await meshoptReady();
const want = process.argv.slice(2);
const names = want.length ? want : Object.keys(BUILDERS);
const reports = [];
for (const name of names) {
  const t = Date.now();
  const r = await BUILDERS[name]();
  r.totalTriangles = Object.values(r.triangles).reduce((s, x) => s + x, 0);
  reports.push(r);
  console.log(`${name}: ${r.totalTriangles} triangles (from ${r.original}), ${r.bytes} bytes, ${((Date.now() - t) / 1000).toFixed(1)} s`);
  console.log(JSON.stringify(r));
}
const rendered = await renderModels(reports.map((r) => ({ file: r.file, out: path.join(PREVIEWS, `pw_${r.name}.png`), views: VIEWS[r.name] })));
for (const r of rendered) console.log(path.basename(r.file), 'three.js:', r.tris, 'tris', r.meshes, 'meshes', r.materials, 'materials', JSON.stringify(r.mats), r.outs.map((o) => path.relative(ROOT, o)).join(' '));

if (!want.length) {
  const meta = {
    serviceberry: { usedFor: 'Autumn Brilliance serviceberry (small deciduous tree, 15 ft)', modified: 'trunk and branches simplified with meshopt; every leaf sprig / leaf replaced by one alpha-tested quad on a re-packed leaf atlas; 58 % of loose single leaves dropped, the rest enlarged 1.5x' },
    juniper: { usedFor: 'Taylor juniper (columnar conifer, 9 ft x 2.75 ft)', modified: 'NOT a model of a juniper: assembled by the script from the moss frond cards of this asset (enlarged about 6x, re-coloured blue-green) scattered over a tapering column with a dark core; baked occlusion in vertex colours' },
    mugo_pine: { usedFor: 'Dwarf mugo pine (needle mound, 2.2 ft x 3.4 ft)', modified: 'stand-in, not a pine: four overlapped copies of three variants of this needle-leaved shrub, sunk 0.2 m, needles re-coloured olive -> pine green, 1150 extra needle fans and a dark core added inside, wood simplified, baked occlusion in vertex colours' },
  };
  const entries = [];
  for (const r of reports) {
    const info = await polyhavenInfo(r.source);
    entries.push({
      name: r.name, kind: 'model', source: 'Poly Haven', title: info.name, url: page(r.source), license: 'CC0 1.0',
      author: Object.keys(info.authors ?? {}).join(', '), ...meta[r.name], triangles: r.totalTriangles, bytes: r.bytes,
      files: [`assets/models/${r.name}.glb`],
    });
  }
  console.log('credits ->', path.relative(ROOT, await writeCredits('plants-woody', entries)));
}
