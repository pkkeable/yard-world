// Perennials, grasses, vine and filler shrubs for yard world.
//
//   node scripts/assets/plants-perennial.mjs            build every model, credits, contact sheet, report
//   node scripts/assets/plants-perennial.mjs hosta ...  build only the named ones (no credits / report rewrite)
//
// Every model is CC0 from Poly Haven (https://polyhaven.com/license). Poly Haven has no garden perennials, only
// small wild plants scanned at 10-40 cm, so most models here are COMPOSED: copies of the scanned plants (or of
// their leaves / flower heads / seed plumes) are scaled, arranged into a clump with a fixed random seed, the
// atlas is re-coloured where the species needs it, and the result is simplified and written as one
// meshopt-compressed GLB (EXT_meshopt_compression + EXT_texture_webp, textures <= 1024, alphaMode MASK).
// All models: metres, Y up, origin at the centre of the base on the ground (y = 0 is the lowest point).
//
// Sources (glTF 1k + the separate alpha map, downloaded through api.polyhaven.com/files/<id>):
//   calathea_orbifolia_01  https://polyhaven.com/a/calathea_orbifolia_01   -> hosta.glb
//   celandine_01           https://polyhaven.com/a/celandine_01            -> coral_bells.glb
//   grass_medium_01        https://polyhaven.com/a/grass_medium_01         -> karl_foerster.glb, lavender.glb
//   flower_gazania         https://polyhaven.com/a/flower_gazania          -> echinacea.glb
//   periwinkle_plant       https://polyhaven.com/a/periwinkle_plant        -> clematis.glb, shrub_flower.glb
//   searsia_lucida         https://polyhaven.com/a/searsia_lucida          -> shrub_green.glb
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { ROOT, writeCredits, mb } from './lib.mjs';
import {
  GROUP, MODELS_DIR, fetchPolyhavenModel, loadSource, nodeGeo, merge, place, lean, bounds, triCount, weldGeo,
  simplifyGeo, filterTris, groundAndCentre, selectComponents, splitComponents, uvInAny, uvInRect, layFlat, warp, tube,
  alphaShape, overlayRects, makeTextures, rgb2hsl, setHSL, writePlant, rng, ready,
} from './plants-perennial-lib.mjs';
import { renderModels } from './plants-perennial-render.mjs';

const TAU = Math.PI * 2;
const LIMIT = { tris: 12000, bytes: 2 * 1048576, group: 12 * 1048576 };
const page = (id) => `https://polyhaven.com/a/${id}`;

// ------------------------------------------------------------------------------------------- sources

const cache = new Map();
/** Download (cached) and parse a Poly Haven model at 1k. */
async function source(id) {
  if (!cache.has(id)) {
    const src = await fetchPolyhavenModel(id, '1k');
    const ld = await loadSource(src);
    ld.alpha = src.extra[Object.keys(src.extra).find((k) => /alpha|opacity/i.test(k))] ?? null;
    ld.mat = [...ld.materials.values()][0];           // every source here uses one texture set
    ld.sourceTris = [...ld.nodes.values()].flat().reduce((n, p) => n + triCount(p.geo), 0);
    cache.set(id, ld);
  }
  return cache.get(id);
}
const texturesOf = (ld, opt = {}) => makeTextures({ color: ld.mat.color, normal: ld.mat.normal, orm: ld.mat.orm, alpha: ld.alpha, normalSize: 512, ormSize: 512, ...opt });
/** A source node, standing on the origin. */
const plantOf = (ld, node) => groundAndCentre(nodeGeo(ld, node));
/** Lift anything that a tilt pushed under the ground back to just above it, then put the lowest point on y = 0. */
function settle(g) {
  const pos = new Float32Array(g.pos);
  for (let i = 1; i < pos.length; i += 3) if (pos[i] < 0.004) pos[i] = 0.004 + Math.max(-0.004, pos[i] * 0.05);
  const out = { ...g, pos }; const b = bounds(out);
  return place(out, { t: [0, -b.min[1], 0] });
}

// ------------------------------------------------------------------------------------------- recipes
// Each returns { parts: [{ geo, textures, materialName, alphaCutoff }], source, composedTris, standIn, flaws }.

const RECIPES = {
  /** Hosta: Calathea orbifolia (broad, ribbed, striped leaves on stalks) — one large plant ringed by five tilted smaller ones. */
  async hosta() {
    const ld = await source('calathea_orbifolia_01');
    const R = rng(11);
    const raw = { a: plantOf(ld, 'calathea_orbifolia_01_a'), b: plantOf(ld, 'calathea_orbifolia_01_b'), c: plantOf(ld, 'calathea_orbifolia_01_c') };
    const A = simplifyGeo(raw.a, 3300), B = simplifyGeo(raw.b, 1700), C = simplifyGeo(raw.c, 1700);
    const geos = [lean(A, { spin: R() * TAU, s: 1.12 })];
    const composed = [raw.a];
    [B, C, B, C, B].forEach((g, i) => {
      const dir = (i / 5) * TAU + (R() - 0.5) * 0.5, r = 0.11 + R() * 0.05;
      geos.push(lean(g, { spin: R() * TAU, s: 1.2 + R() * 0.2, tilt: 0.3 + R() * 0.15, dir, t: [Math.sin(dir) * r, 0, Math.cos(dir) * r] }));
      composed.push(g === B ? raw.b : raw.c);
    });
    // Calathea is a very dark house-plant green; hosta foliage is a lighter mid green.
    const textures = await texturesOf(ld, { normalSize: 1024, recolor(px) {
      const [h, s, l] = rgb2hsl(px.r, px.g, px.b);
      setHSL(px, h + (h > 60 && h < 170 ? 4 : 0), s * 0.95, Math.pow(l, 0.72) * 0.98);
    } });
    return { parts: [{ geo: settle(merge(geos)), textures, materialName: 'hosta' }], source: 'calathea_orbifolia_01', composedTris: composed.reduce((n, g) => n + triCount(g), 0),
      standIn: 'Calathea orbifolia (variants a, b, c): 1 + 5 plants arranged as a mound, lightened.',
      flaws: 'Leaves are rounder than most hostas and carry pale Calathea stripes instead of plain parallel ribs; stalks are a little long, so the mound is more open than a mature hosta.' };
  },

  /** Coral bells: lesser celandine rosettes (rounded, lobed leaves on long petioles) piled into a low mound and re-coloured burgundy. */
  async coral_bells() {
    const ld = await source('celandine_01');
    const R = rng(23);
    const src = ['a', 'b', 'e'].map((k) => plantOf(ld, `celandine_01_${k}_LOD0`));
    const geos = []; let composed = 0;
    const add = (n, r0, r1, t0, t1, s0, s1) => { for (let i = 0; i < n; i++) {
      const g = src[Math.floor(R() * src.length)], dir = (i / n) * TAU + R() * 0.6, r = r0 + R() * (r1 - r0);
      geos.push(lean(g, { spin: R() * TAU, s: s0 + R() * (s1 - s0), tilt: t0 + R() * (t1 - t0), dir, t: [Math.sin(dir) * r, 0, Math.cos(dir) * r] })); composed += triCount(g);
    } };
    add(3, 0.0, 0.03, 0.0, 0.15, 1.7, 1.9);
    add(6, 0.04, 0.06, 0.25, 0.42, 1.5, 1.8);
    add(9, 0.07, 0.10, 0.45, 0.65, 1.35, 1.6);
    const textures = await texturesOf(ld, { recolor(px) {
      const [h, s, l] = rgb2hsl(px.r, px.g, px.b);
      if (h > 38 && h < 68 && s > 0.55 && l > 0.42) setHSL(px, 350, 0.45, 0.55 + l * 0.3);          // yellow petals -> pale pink bells
      else setHSL(px, 338 + (h - 100) * 0.12, 0.34 + s * 0.3, Math.pow(l, 1.1) * 0.95);             // foliage and stalks -> wine red
    } });
    return { parts: [{ geo: settle(merge(geos)), textures, materialName: 'coral_bells' }], source: 'celandine_01', composedTris: composed,
      standIn: 'Lesser celandine (rosettes a, b, e): 18 rosettes as a mound, atlas re-coloured from green to burgundy.',
      flaws: 'Leaves are heart / kidney shaped with shallow lobes (heuchera leaves are more scalloped and veined) and sit on visible petioles; colour is baked burgundy (re-colour in the script for lime).' };
  },

  /** Karl Foerster: the tall seed-stalk variants of grass_medium_01, scaled up into a tight upright sheaf over a base of leafy tufts. */
  async karl_foerster() {
    const ld = await source('grass_medium_01');
    const R = rng(37);
    const tall = ['a', 'b', 'c'].map((k) => plantOf(ld, `grass_medium_01_tall_${k}_LOD0`));
    const tuftRaw = ['b', 'c'].map((k) => plantOf(ld, `grass_medium_01_mid_${k}_LOD0`));
    const tuft = tuftRaw.map((g) => simplifyGeo(g, 760, { error: 0.08 }));
    const geos = []; let composed = 0;
    for (let i = 0; i < 5; i++) {
      const k = i % 2, dir = (i / 5) * TAU + R(), r = i === 0 ? 0 : 0.05 + R() * 0.04;
      geos.push(lean(tuft[k], { spin: R() * TAU, s: [2.3, 3.8 + R() * 0.7, 2.3], tilt: i === 0 ? 0 : 0.08 + R() * 0.1, dir, t: [Math.sin(dir) * r, 0, Math.cos(dir) * r] })); composed += triCount(tuftRaw[k]);
    }
    for (let i = 0; i < 24; i++) {
      const g = tall[i % 3], dir = R() * TAU, r = Math.sqrt(R()) * 0.11, h = 3.9 + R() * 0.8;
      geos.push(lean(g, { spin: R() * TAU, s: [2.6, h, 2.6], tilt: 0.02 + (r / 0.11) * 0.1 + R() * 0.04, dir, t: [Math.sin(dir) * r, 0, Math.cos(dir) * r] })); composed += triCount(g);
    }
    // seed plumes from Poly Haven's "dry" colour map (tan), blades from the green one
    const color = await overlayRects(ld.mat.color, path.join(ld.src.dir, 'textures/grass_medium_01_dry_diff_1k.jpg'), GRASS_PLUMES, `${GROUP}/derived/karl_foerster_color.png`);
    const textures = await texturesOf(ld, { color, recolor(px) {
      const [h, s, l] = rgb2hsl(px.r, px.g, px.b);
      if (GRASS_PLUMES.some((r) => px.u >= r[0] && px.u <= r[2] && px.v >= r[1] && px.v <= r[3])) { setHSL(px, 38, 0.42, Math.min(0.82, 0.3 + l * 0.9)); px.a = Math.min(255, px.a * 1.5); }
      else setHSL(px, h + 6, s * 0.95, Math.pow(l, 0.8) * 1.05);
    } });
    return { parts: [{ geo: settle(merge(geos)), textures, materialName: 'karl_foerster', alphaCutoff: 0.4 }], source: 'grass_medium_01', composedTris: composed,
      standIn: 'grass_medium_01: 24 seed stalks (tall a/b/c) scaled about 4.3x in height over 5 leafy tufts (mid b/c); plumes take the tan "dry" colour map.',
      flaws: 'A meadow grass enlarged about 4.5x, so blades are wider and fewer than real Calamagrostis; the plumes are open and wispy rather than dense, narrow feathers.' };
  },

  /** Lavender: the same grass — fine-bladed tufts as a grey-green mound, leafless seed stalks as flower spikes with the plumes re-coloured violet. */
  async lavender() {
    const ld = await source('grass_medium_01');
    const R = rng(41);
    const isStem = (c) => c.uvMax[0] <= 0.765 && c.uvMin[0] >= 0.74 && c.uvMin[1] >= 0.37;
    const spikes = ['a', 'b', 'c'].map((k) => {
      const g = plantOf(ld, `grass_medium_01_tall_${k}_LOD0`);
      const seen = new Set();                                             // the scan doubles each stalk card (front + back); the material is double sided, so keep one
      const stems = selectComponents(g, (c) => { if (!isStem(c)) return false; const key = c.center.map((v) => Math.round(v * 200)).join(','); if (seen.has(key)) return false; seen.add(key); return true; });
      // the scan stacks two plume cards on each stalk tip; turn the second of each pair 90 degrees about its own vertical axis so a spike has body from every side
      const tips = new Set();
      const plumes = splitComponents(g, (c) => uvInAny(c, GRASS_PLUMES)).map(({ geo, info }) => {
        const key = [info.center[0], info.center[2]].map((v) => Math.round(v * 100)).join(',');
        if (!tips.has(key)) { tips.add(key); return geo; }
        return place(geo, { ry: Math.PI / 2, pivot: [info.center[0], 0, info.center[2]], t: [info.center[0], 0, info.center[2]] });
      });
      return merge([stems, ...plumes]);
    });
    const tuftRaw = ['b', 'c'].map((k) => plantOf(ld, `grass_medium_01_mid_${k}_LOD0`));
    const tuft = tuftRaw.map((g) => simplifyGeo(g, 520, { error: 0.1 }));
    const geos = []; let composed = 0;
    for (let i = 0; i < 10; i++) {
      const k = i % 2, ring = i >= 3, dir = (i / (ring ? 7 : 3)) * TAU + R() * 0.5, r = ring ? 0.11 + R() * 0.04 : 0.03;
      geos.push(lean(tuft[k], { spin: R() * TAU, s: [1.5, 1.45 + R() * 0.3, 1.5], tilt: ring ? 0.55 + R() * 0.3 : 0.15, dir, t: [Math.sin(dir) * r, 0, Math.cos(dir) * r] })); composed += triCount(tuftRaw[k]);
    }
    for (let i = 0; i < 42; i++) {
      const g = spikes[i % 3], dir = R() * TAU, u = Math.sqrt(R()), r = u * 0.12;
      geos.push(lean(g, { spin: R() * TAU, s: [1.5, 1.45 + R() * 0.5, 1.5], tilt: 0.05 + u * 0.6 + R() * 0.08, dir, t: [Math.sin(dir) * r, 0, Math.cos(dir) * r] })); composed += triCount(g);
    }
    const textures = await texturesOf(ld, { recolor(px) {
      const [h, s, l] = rgb2hsl(px.r, px.g, px.b);
      if (GRASS_PLUMES.some((r) => px.u >= r[0] && px.u <= r[2] && px.v >= r[1] && px.v <= r[3])) { setHSL(px, 266, 0.5, Math.min(0.72, 0.42 + l * 0.6)); px.a = Math.min(255, px.a * 2.4); }
      else setHSL(px, 100, 0.2, Math.min(0.75, Math.pow(l, 0.7) * 1.05));                              // silvery grey-green foliage and stems
    } });
    return { parts: [{ geo: settle(merge(geos)), textures, materialName: 'lavender', alphaCutoff: 0.4 }], source: 'grass_medium_01', composedTris: composed,
      standIn: 'grass_medium_01: 10 fine-bladed tufts (mid b/c) tinted grey-green as the mound, 42 leafless seed stalks (tall a/b/c) as spikes with the plumes re-coloured violet.',
      flaws: 'Not a lavender scan: the "flowers" are grass seed plumes in violet, so spikes are wispy, not the dense whorled heads of lavender or salvia, and the foliage is grass blades. Reads as a purple-spiked mound from 10 ft only.' };
  },

  /** Echinacea: gazania flower heads re-shaped (drooping rays, domed centre) and re-coloured, on built stems with gazania leaves. */
  async echinacea() {
    const ld = await source('flower_gazania');
    const R = rng(53);
    const g = nodeGeo(ld, 'flower_gazania_g_LOD0'), hgeo = nodeGeo(ld, 'flower_gazania_h_LOD0');
    // flower heads (one 304-triangle disc per flower; two different photographs in the atlas)
    const heads = [...splitComponents(g, (c) => c.tris > 250 && uvInAny(c, GAZANIA.flowers)), ...splitComponents(hgeo, (c) => c.tris > 250 && uvInAny(c, GAZANIA.flowers))]
      .map(({ geo }) => {
        const flat = layFlat(geo); const b = bounds(flat); const rad = Math.max(b.size[0], b.size[2]) / 2;
        const unit = place(flat, { s: 1 / rad });                          // radius 1, facing +Y
        return warp(unit, (p) => { const r = Math.hypot(p.x, p.z);
          p.y = r < 0.36 ? 0.2 * (1 - (r / 0.36) ** 2) : -0.5 * ((r - 0.36) / 0.64) ** 1.4;                // domed cone, drooping rays
          if (r > 0.36) { const k = 1 - 0.12 * ((r - 0.36) / 0.64); p.x *= k; p.z *= k; } });
      });
    // leaves: the plainer, lance-shaped leaf sprites; each is turned to lie along +X from its base at the origin
    const leaves = [...splitComponents(g, (c) => uvInAny(c, GAZANIA.leaves)), ...splitComponents(hgeo, (c) => uvInAny(c, GAZANIA.leaves))]
      .filter(({ info }) => info.tris >= 40).slice(0, 8).map(({ geo }) => {
        const ctr = rosetteCentre(geo, g, hgeo); let base = 0, tip = 0, bd = Infinity, td = -1;
        for (let i = 0; i < geo.pos.length; i += 3) { const d = Math.hypot(geo.pos[i] - ctr[0], geo.pos[i + 2] - ctr[1]); if (d < bd) { bd = d; base = i; } if (d > td) { td = d; tip = i; } }
        const bx = geo.pos[base], by = geo.pos[base + 1], bz = geo.pos[base + 2];
        const yaw = Math.atan2(geo.pos[tip + 2] - bz, geo.pos[tip] - bx);
        const out = place(geo, { ry: yaw, pivot: [bx, by, bz] }); const ob = bounds(out);
        return place(out, { s: 1 / Math.max(ob.size[0], 1e-6) });            // unit length
      });
    const stemUV = (await alphaShape(ld.alpha, GAZANIA.stem)).safe;
    const stems = [], flowers = [], leafGeos = [];
    const N = 15;
    for (let i = 0; i < N; i++) {
      const dir = (i / N) * TAU + R() * 0.7, u = Math.sqrt((i + 0.5) / N), r0 = u * 0.09, tilt = 0.04 + u * 0.3 + R() * 0.06, H = 0.56 + R() * 0.28 - u * 0.08;
      const base = new V(Math.sin(dir) * r0, 0, Math.cos(dir) * r0), top = new V(Math.sin(dir) * (r0 + Math.sin(tilt) * H), Math.cos(tilt) * H, Math.cos(dir) * (r0 + Math.sin(tilt) * H));
      const pts = []; for (let k = 0; k <= 5; k++) { const t = k / 5; pts.push([base.x + (top.x - base.x) * (t * t * 0.6 + t * 0.4), top.y * t, base.z + (top.z - base.z) * (t * t * 0.6 + t * 0.4)]); }
      stems.push(tube(pts, { r0: 0.0035, r1: 0.0025, sides: 4, uvA: stemUV, uvB: stemUV }));
      const fr = 0.042 + R() * 0.012;                                         // flower radius: 8-11 cm across
      flowers.push(lean(heads[i % heads.length], { spin: R() * TAU, s: fr, tilt: tilt * 1.2 + R() * 0.25, dir: dir + (R() - 0.5), t: pts[5] }));
      const nl = 3 + Math.floor(R() * 2);
      for (let k = 0; k < nl; k++) {
        const t = 0.12 + (k / nl) * 0.6 + R() * 0.08, p = pts[Math.min(5, Math.round(t * 5))], len = (0.15 - t * 0.07) * (0.8 + R() * 0.4);
        leafGeos.push(place(place(leaves[Math.floor(R() * leaves.length)], { s: len, rz: 0.35 + R() * 0.5 }), { ry: R() * TAU, t: p }));
      }
    }
    for (let i = 0; i < 12; i++) leafGeos.push(place(place(leaves[i % leaves.length], { s: 0.16 + R() * 0.06, rz: 0.5 + R() * 0.5 }), { ry: (i / 12) * TAU + R() * 0.4, t: [0, 0.005, 0] }));
    const shapes = await Promise.all(GAZANIA.flowers.map((r) => alphaShape(ld.alpha, r)));
    const textures = await texturesOf(ld, { recolor(px) {
      const [h, s, l] = rgb2hsl(px.r, px.g, px.b);
      for (let i = 0; i < shapes.length; i++) {
        const f = shapes[i], q = GAZANIA.flowers[i];
        if (px.u < q[0] || px.u > q[2] || px.v < q[1] || px.v > q[3]) continue;
        const d = Math.hypot(px.u - f.centroid[0], px.v - f.centroid[1]) / f.radius;
        if (d < 0.37) setHSL(px, 20 + l * 22, 0.72, 0.2 + l * 0.75);                                    // cone: orange-brown, keeps the scan's bristly detail
        else setHSL(px, 322, 0.5 + 0.1 * d, 0.36 + l * 0.52 + 0.06 * d);                               // rays: pink-purple, paler to the tips
        return;
      }
      if (h > 60 && h < 170) setHSL(px, h + 8, Math.min(0.6, s * 1.5 + 0.08), l * 0.88);                // grey-felted gazania leaf -> plainer green
    } });
    const geo = settle(merge([...stems, ...flowers, ...leafGeos]));
    return { parts: [{ geo, textures, materialName: 'echinacea' }], source: 'flower_gazania', composedTris: triCount(geo),
      standIn: 'flower_gazania (plants g, h): its daisy heads re-shaped (domed centre, drooping rays) and re-coloured pink-purple / orange-brown, set on 15 code-built stems with gazania leaves.',
      flaws: 'Assembled, not a scan: stems are plain tapered tubes; leaves are gazania leaves (grey-green origin, some lobed) rather than rough lance-shaped coneflower leaves; ray petals are narrower and more numerous than a real coneflower.' };
  },

  /** Clematis: periwinkle sprigs flattened against the z = 0 plane as a vine panel, with its five-petalled flowers turned to face out and re-coloured purple. */
  async clematis() {
    const ld = await source('periwinkle_plant');
    const R = rng(67);
    const raw = ['01', '02', '03', '04'].map((k) => plantOf(ld, `periwinkle_plant_${k}_LOD0`));
    const isFlower = (c) => uvInAny(c, PERIWINKLE.flowers) && c.tris >= 150;
    const isCalyx = (c) => uvInRect(c, PERIWINKLE.calyx);
    const isStem = (c) => c.uvMax[0] <= 0.12;                               // the bark strip down the left edge of the atlas
    // leaves keep most of the triangle budget; the scan's finely tessellated stems are cut hard
    const sprig = raw.map((g, i) => merge([
      simplifyGeo(selectComponents(g, isStem), [120, 100, 70, 60][i], { error: 0.25 }),
      simplifyGeo(selectComponents(g, (c) => !isStem(c) && !isFlower(c) && !isCalyx(c)), [900, 760, 480, 400][i], { error: 0.15 }),
    ]));
    const heads = splitComponents(raw[2], isFlower).map(({ geo }) => { const f = layFlat(geo); const b = bounds(f); return simplifyGeo(place(f, { s: 2 / Math.max(b.size[0], b.size[2]) }), 44, { error: 0.1 }); });
    const W = 0.84, HGT = 1.6, D = 0.26;                                    // panel width / height, depth squash
    const geos = []; let composed = 0;
    // the sprigs are bare for their lowest quarter, so the bottom row starts below the ground and is cut off at y = 0
    const rows = [{ y: -0.22, kinds: [0, 2, 1, 3] }, { y: 0.24, kinds: [2, 1, 3, 0] }, { y: 0.62, kinds: [2, 3, 3, 2] }, { y: 0.9, kinds: [3, 2, 3] }];
    for (const [ri, row] of rows.entries()) {
      row.kinds.forEach((k, i) => {
        const n = row.kinds.length, s = 2.1 + R() * 0.4, x = ((i + 0.5) / n - 0.5) * W * 0.86 + (R() - 0.5) * 0.08, y = row.y + (R() - 0.5) * 0.08;
        const roll = (R() - 0.5) * (ri === 0 ? 0.5 : 1.3) - x * 0.5;       // in-plane lean; upper shoots wander sideways like twining stems
        const g = place(place(sprig[k], { ry: R() * TAU, s }), { rz: roll });
        geos.push(place(g, { s: [1, 1, D], t: [x, y, 0] })); composed += triCount(raw[k]);
      });
    }
    let panel = merge(geos);
    panel = filterTris(panel, (t) => panel.pos[panel.idx[t * 3] * 3 + 1] + panel.pos[panel.idx[t * 3 + 1] * 3 + 1] + panel.pos[panel.idx[t * 3 + 2] * 3 + 1] > 0.03);
    let b = bounds(panel);
    // keep the panel inside its width, then push it forward so the back just clears the lattice plane z = 0
    panel = warp(panel, (p) => { p.x = Math.max(-W / 2, Math.min(W / 2, p.x)); p.y = Math.min(HGT, p.y); });
    panel = settle(panel); b = bounds(panel); panel = place(panel, { t: [-(b.min[0] + b.max[0]) / 2, 0, 0.012 - b.min[2]] }); b = bounds(panel);
    // twining main stems (bark strip of the atlas), then the flowers, facing out of the wall
    const bark = (await alphaShape(ld.alpha, PERIWINKLE.bark)).safe;
    const vines = [];
    for (let i = 0; i < 4; i++) {
      const x0 = ((i + 0.5) / 4 - 0.5) * W * 0.55, ph = R() * TAU, amp = 0.06 + R() * 0.07, top = HGT * (0.8 + R() * 0.15), pts = [];
      for (let k = 0; k <= 12; k++) { const t = k / 12; pts.push([x0 + Math.sin(ph + t * 5.5) * amp * (0.3 + t) + (x0 * 0.5) * t, 0.006 + t * top, 0.014 + 0.012 * (1 + Math.sin(ph + t * 9))]); }
      vines.push(tube(pts, { r0: 0.005, r1: 0.002, sides: 4, uvA: bark, uvB: bark }));
    }
    const flowers = [];
    for (let i = 0; i < 26; i++) {
      const x = (R() - 0.5) * W * 0.9, y = 0.18 + Math.pow(R(), 0.8) * (HGT - 0.28), s = 0.036 + R() * 0.016;   // 7-10 cm across
      const f = place(heads[i % heads.length], { ry: R() * TAU, s });
      flowers.push(place(f, { rx: Math.PI / 2 + (R() - 0.5) * 0.7, ry: (R() - 0.5) * 0.9, t: [x, y, b.max[2] * (0.55 + R() * 0.4) + 0.01] }));
    }
    const textures = await texturesOf(ld, { recolor(px) {
      const [h, s, l] = rgb2hsl(px.r, px.g, px.b);
      if (h > 285 && h < 345 && s > 0.25) setHSL(px, 272, 0.56, l * 0.74);                               // pink -> clematis purple
      else if (h > 30 && h < 62 && s > 0.45 && l > 0.3 && px.u > 0.11) setHSL(px, 92, 0.5, l * 0.62);    // yellowed leaves -> green
    } });
    const geo = merge([panel, ...vines, ...flowers]);
    return { parts: [{ geo, textures, materialName: 'clematis' }], source: 'periwinkle_plant', composedTris: composed, panel: true,
      standIn: 'periwinkle_plant (sprigs 01-04): 15 leafy sprigs squashed to 26 % depth against the plane z = 0, 4 code-built twining stems, 26 periwinkle flowers turned to face +Z and re-coloured purple.',
      flaws: 'Leaves are simple ovals (clematis has compound, three-part leaves); flowers have 5 rounded petals (large-flowered clematis has 6-8 pointed sepals). A flat panel: convincing from the front, thin from the side.' };
  },

  /** Flowering filler shrub: periwinkle sprigs as a rounded, pink-flowered bush. */
  async shrub_flower() {
    const ld = await source('periwinkle_plant');
    const R = rng(71);
    const raw = ['01', '02', '03', '04'].map((k) => plantOf(ld, `periwinkle_plant_${k}_LOD0`));
    const sprig = raw.map((g, i) => simplifyGeo(g, [1500, 1300, 900, 760][i], { error: 0.1 }));
    const geos = []; let composed = 0;
    const order = [0, 1, 2, 3, 2, 3, 1, 2, 3, 3, 2];
    order.forEach((k, i) => {
      const centre = i < 2, dir = (i / order.length) * TAU * 1.9 + R() * 0.5, r = centre ? 0.02 : 0.05 + R() * 0.06;
      geos.push(lean(sprig[k], { spin: R() * TAU, s: (centre ? 1.6 : 1.45) + R() * 0.3, tilt: centre ? 0.08 : 0.3 + R() * 0.4, dir, t: [Math.sin(dir) * r, 0, Math.cos(dir) * r] })); composed += triCount(raw[k]);
    });
    const textures = await texturesOf(ld, { recolor(px) {
      const [h, s, l] = rgb2hsl(px.r, px.g, px.b);
      if (h > 30 && h < 62 && s > 0.45 && l > 0.3 && px.u > 0.11) setHSL(px, 92, 0.5, l * 0.62);        // yellowed leaves -> green
    } });
    return { parts: [{ geo: settle(merge(geos)), textures, materialName: 'shrub_flower' }], source: 'periwinkle_plant', composedTris: composed,
      standIn: 'periwinkle_plant (Madagascar periwinkle, sprigs 01-04): 11 sprigs arranged as a rounded bush; yellowed leaves re-coloured green, flowers left pink.',
      flaws: 'A bedding plant enlarged about 1.6x into a small shrub: open and twiggy, glossy oval leaves, flowers only at the shoot tips.' };
  },

  /** Leafy filler shrub: Searsia lucida variant e, simplified only. */
  async shrub_green() {
    const ld = await source('searsia_lucida');
    const raw = plantOf(ld, 'searsia_lucida_e_LOD0');
    const geo = settle(simplifyGeo(raw, 11900, { error: 0.05 }));
    const textures = await texturesOf(ld);
    return { parts: [{ geo, textures, materialName: 'shrub_green' }], source: 'searsia_lucida', composedTris: triCount(raw),
      standIn: null, flaws: 'A real scanned shrub (Searsia lucida, glossy currant). Fairly open and twiggy; yellow-green small leaves.' };
  },
};

// atlas regions (glTF UVs: u from the left, v from the TOP of the image), read off the atlases and the component listings
const GRASS_PLUMES = [[0.815, 0.0, 0.915, 0.175], [0.915, 0.0, 1.0, 0.222], [0.93, 0.222, 1.0, 0.57], [0.46, 0.30, 0.59, 0.61], [0.662, 0.27, 0.706, 0.57]];
const GAZANIA = {
  flowers: [[0.02, 0.65, 0.35, 0.995], [0.38, 0.72, 0.63, 0.985]],
  leaves: [[0.68, 0.51, 0.98, 0.61], [0.80, 0.35, 0.98, 0.46], [0.28, 0.52, 0.75, 0.69]],
  stem: [0.40, 0.22, 0.80, 0.46],
};
const PERIWINKLE = { flowers: [[0.27, 0.22, 0.55, 0.51], [0.78, 0.58, 0.99, 0.79]], calyx: [0.13, 0.87, 0.28, 0.98], bark: [0.035, 0.1, 0.075, 0.9] };

const V = THREE.Vector3;
/** xz of the rosette centre a gazania leaf belongs to (the nearer plant's footprint centre). */
function rosetteCentre(leaf, ...plants) {
  const lb = bounds(leaf); let best = null, bd = Infinity;
  for (const p of plants) { const b = bounds(p); const d = Math.hypot(lb.center[0] - b.center[0], lb.center[2] - b.center[2]); if (d < bd) { bd = d; best = [b.center[0], b.center[2]]; } }
  return best;
}

// ------------------------------------------------------------------------------------------- build

const ORDER = ['karl_foerster', 'echinacea', 'hosta', 'coral_bells', 'clematis', 'lavender', 'shrub_green', 'shrub_flower'];
const USED_FOR = {
  karl_foerster: 'Karl Foerster feather reed grass', echinacea: 'purple coneflower', hosta: 'hosta', coral_bells: 'coral bells (heuchera)',
  clematis: 'clematis on the trellises', lavender: 'lavender / catmint / salvia', shrub_green: 'filler: small leafy shrub', shrub_flower: 'filler: flowering shrub',
};

await ready();
const want = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const names = want.length ? want : ORDER;
const report = [];
for (const name of names) {
  const recipe = await RECIPES[name]();
  const st = await writePlant(name, recipe.parts);
  const ld = await source(recipe.source);
  const b = st.bounds;
  const entry = {
    name, file: st.file, bytes: st.bytes, source: recipe.source, url: page(recipe.source), gltf: ld.src.gltfUrl,
    sourceModelTris: ld.sourceTris, composedTris: recipe.composedTris, tris: st.tris, meshes: 1, materials: recipe.parts.length,
    alphaMode: 'MASK', alphaCutoff: recipe.parts[0].alphaCutoff ?? 0.5, doubleSided: true,
    bboxMin: b.min.map((v) => +v.toFixed(3)), bboxMax: b.max.map((v) => +v.toFixed(3)), size: b.size.map((v) => +v.toFixed(3)),
    standIn: recipe.standIn, flaws: recipe.flaws,
  };
  if (st.tris > LIMIT.tris) throw new Error(`${name}: ${st.tris} triangles is over the ${LIMIT.tris} limit`);
  if (st.bytes > LIMIT.bytes) throw new Error(`${name}: ${mb(st.bytes)} is over the 2 MB limit`);
  report.push(entry);
  console.log(`${name.padEnd(14)} ${String(st.tris).padStart(6)} tris  ${mb(st.bytes)}  ${b.size.map((v) => v.toFixed(2)).join(' x ')} m   (${recipe.source}, composed from ${recipe.composedTris} tris)`);
}

const files = names.map((n) => `public/assets/models/${n}.glb`);
const sheet = `.cache/previews/plants-perennial${want.length ? '_' + names.join('+') : ''}.png`;
await renderModels(sheet, files, { views: ['iso', 'front', 'top', 'walk'], cell: 512 });
console.log('contact sheet', sheet);

if (!want.length) {
  const total = report.reduce((n, r) => n + r.bytes, 0);
  if (total > LIMIT.group) throw new Error(`group is ${mb(total)}, over 12 MB`);
  await writeCredits(GROUP, report.map((r) => ({
    name: path.basename(r.file), kind: 'model', source: 'Poly Haven', url: r.url, license: 'CC0 1.0', author: 'Poly Haven (polyhaven.com)',
    usedFor: USED_FOR[r.name] + (r.standIn ? ` — stand-in: ${r.standIn}` : ''), files: [r.file.replace(/^public\//, '')],
  })));
  await fsp.mkdir(path.join(ROOT, '.cache', GROUP), { recursive: true });
  await fsp.writeFile(path.join(ROOT, '.cache', GROUP, 'report.json'), JSON.stringify({ totalBytes: total, models: report }, null, 2) + '\n');
  // structural check of every GLB, read straight from its JSON chunk: meshopt compression and WebP textures
  for (const f of files) {
    const buf = await fsp.readFile(path.join(ROOT, f));
    const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
    const webp = (json.images || []).every((img) => img.mimeType === 'image/webp');
    if (!(json.extensionsUsed || []).includes('EXT_meshopt_compression') || !webp) throw new Error(`${f}: expected meshopt compression and WebP textures`);
  }
  console.log(`group total ${mb(total)} in ${report.length} models; credits/${GROUP}.json and .cache/${GROUP}/report.json written`);
}
