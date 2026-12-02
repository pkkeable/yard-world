// Asset group "ground": PBR texture sets for the surfaces seen up close and underfoot.
// Re-runnable:  node scripts/assets/ground.mjs            (all six sets)
//               node scripts/assets/ground.mjs lawn soil  (only the named sets; credits are still written for all)
//
// Every source is CC0 1.0 and downloadable without an account:
//   Poly Haven  https://polyhaven.com/license   ("All assets are CC0")
//   ambientCG   https://docs.ambientcg.com/license/  ("all assets are provided under CC0 1.0 Universal")
//
// Outputs: public/assets/textures/<name>/{color,normal,arm}_{2k,1k}.webp + meta.json, credits/ground.json,
// and 2x2 tiled check images in .cache/previews/ground_<name>_2x2.jpg.
//
// Colour maps that are graded here (see `grade` on each entry) are changed only in tone/saturation/low-frequency
// evenness; normal and ARM maps are always the untouched source maps, so relief and roughness stay physically sourced.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { download, textureSet, writeCredits, unzip, ROOT, CACHE, mb } from './lib.mjs';

const FT_PER_M = 3.28084;

// ---------------------------------------------------------------------------------------------------------------
// Sources. `tileFt` is how many feet of real ground one texture repeat should cover.
// ---------------------------------------------------------------------------------------------------------------
const SETS = [
  {
    name: 'flagstone',
    source: 'Poly Haven',
    id: 'worn_rock_natural_01',
    title: 'Worn Rock Natural 01',
    author: 'Rob Tuytel, Dimitrios Savva',
    url: 'https://polyhaven.com/a/worn_rock_natural_01',
    files: {
      color: 'https://dl.polyhaven.org/file/ph-assets/Textures/png/2k/worn_rock_natural_01/worn_rock_natural_01_diff_2k.png',
      normal: 'https://dl.polyhaven.org/file/ph-assets/Textures/png/2k/worn_rock_natural_01/worn_rock_natural_01_nor_gl_2k.png',
      arm: 'https://dl.polyhaven.org/file/ph-assets/Textures/png/2k/worn_rock_natural_01/worn_rock_natural_01_arm_2k.png',
    },
    sizes: [2048, 1024],
    sourceMetres: 2.0,
    tileFt: 6.5,
    usedFor: 'Natural face of the buff sandstone flagstones (patio and stepping stones); stone outlines are cut in code',
    grade: 'flagstone',
  },
  {
    name: 'pea_gravel',
    source: 'ambientCG',
    id: 'Rocks022',
    title: 'Rocks 022',
    author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Rocks022',
    zip: 'https://ambientcg.com/get?file=Rocks022_2K-JPG.zip',
    res: '2K',
    sizes: [2048, 1024],
    sourceMetres: 0.5,
    tileFt: 1.5,
    usedFor: 'Pea gravel between and around the flagstones of the fire-bowl patio',
    grade: null,
    quality: { color: 78, normal: 76, arm: 66 },
  },
  {
    name: 'mulch_black',
    source: 'ambientCG',
    id: 'WoodChips003',
    title: 'Wood Chips 003',
    author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/WoodChips003',
    zip: 'https://ambientcg.com/get?file=WoodChips003_2K-JPG.zip',
    res: '2K',
    sizes: [2048, 1024],
    sourceMetres: 1.6,
    tileFt: 5.25,
    usedFor: 'Continuous black dyed mulch in every planting bed',
    grade: 'mulch',
    quality: { color: 80, normal: 74, arm: 62 },
  },
  {
    name: 'concrete',
    source: 'Poly Haven',
    id: 'brushed_concrete_03',
    title: 'Brushed Concrete 03',
    author: 'Amal Kumar',
    url: 'https://polyhaven.com/a/brushed_concrete_03',
    files: {
      color: 'https://dl.polyhaven.org/file/ph-assets/Textures/png/2k/brushed_concrete_03/brushed_concrete_03_diff_2k.png',
      normal: 'https://dl.polyhaven.org/file/ph-assets/Textures/png/2k/brushed_concrete_03/brushed_concrete_03_nor_gl_2k.png',
      arm: 'https://dl.polyhaven.org/file/ph-assets/Textures/png/2k/brushed_concrete_03/brushed_concrete_03_arm_2k.png',
    },
    sizes: [2048, 1024],
    sourceMetres: 2.0,
    tileFt: 6.5,
    usedFor: 'Existing broom-finished concrete patio slab and walk under the gazebo',
    grade: 'concrete',
    quality: { color: 76, normal: 76, arm: 70 },
  },
  {
    name: 'lawn',
    source: 'ambientCG',
    id: 'Grass005',
    title: 'Grass 005',
    author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Grass005',
    zip: 'https://ambientcg.com/get?file=Grass005_2K-JPG.zip',
    res: '2K',
    sizes: [2048, 1024],
    sourceMetres: null, // procedural, no stated size; blade scale matches its 1.4 m siblings Grass001-004
    tileFt: 5,
    usedFor: 'Mown lawn',
    grade: 'lawn',
    quality: { color: 78, normal: 72, arm: 58 },
  },
  {
    name: 'soil',
    source: 'ambientCG',
    id: 'Ground048',
    title: 'Ground 048',
    author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Ground048',
    zip: 'https://ambientcg.com/get?file=Ground048_1K-JPG.zip',
    res: '1K',
    sizes: [1024],
    sourceMetres: 1.4,
    tileFt: 4.5,
    usedFor: 'Dark planting soil inside the planter boxes',
    grade: 'soil',
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Image helpers (all wrap-around aware so graded colour maps stay seamless)
// ---------------------------------------------------------------------------------------------------------------
async function loadRGB(file) {
  const { data, info } = await sharp(file).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`expected RGB: ${file}`);
  return { data, w: info.width, h: info.height };
}

const lumOf = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

function luminance({ data, w, h }) {
  const out = new Float32Array(w * h);
  for (let p = 0, i = 0; p < out.length; p++, i += 3) out[p] = lumOf(data, i);
  return out;
}

/** Wrap-around low-pass of a w*h float field. Returns a sampler(x, y) giving the smoothed value at full resolution. */
function lowPass(field, w, h, cells = 96, radius = 6) {
  const fx = w / cells, fy = h / cells;
  let small = new Float32Array(cells * cells);
  const count = new Float32Array(cells * cells);
  for (let y = 0; y < h; y++) {
    const cy = Math.min(cells - 1, Math.floor(y / fy));
    for (let x = 0; x < w; x++) {
      const c = cy * cells + Math.min(cells - 1, Math.floor(x / fx));
      small[c] += field[y * w + x]; count[c]++;
    }
  }
  for (let i = 0; i < small.length; i++) small[i] /= count[i];
  const pass = (src, dx, dy) => {
    const dst = new Float32Array(src.length);
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = (x + k * dx + cells * 8) % cells, yy = (y + k * dy + cells * 8) % cells;
        s += src[yy * cells + xx];
      }
      dst[y * cells + x] = s / (2 * radius + 1);
    }
    return dst;
  };
  for (let n = 0; n < 3; n++) small = pass(pass(small, 1, 0), 0, 1); // 3 box passes ~ gaussian
  return (x, y) => {
    const gx = (x + 0.5) / fx - 0.5, gy = (y + 0.5) / fy - 0.5;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), tx = gx - x0, ty = gy - y0;
    const at = (xx, yy) => small[((yy + cells) % cells) * cells + ((xx + cells) % cells)];
    return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
  };
}

function percentiles(field, qs) {
  const step = Math.max(1, Math.floor(field.length / 400000));
  const s = [];
  for (let i = 0; i < field.length; i += step) s.push(field[i]);
  s.sort((a, b) => a - b);
  return qs.map((q) => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]);
}

const mean = (field) => { let s = 0; for (let i = 0; i < field.length; i++) s += field[i]; return s / field.length; };
const clamp8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * Generic grade: even out large light/dark blotches (so repeats are harder to spot), pull saturation toward grey,
 * tint, then scale brightness so the mean luminance lands on `targetLum` (sRGB 0-255).
 */
function gradeBasic(img, { flatten = 0, keepChroma = 1, tint = [1, 1, 1], targetLum = null, gain = 1 }) {
  const { data, w, h } = img;
  const Y = luminance(img);
  const m = mean(Y);
  const lp = flatten > 0 ? lowPass(Y, w, h) : null;
  const k = targetLum ? targetLum / m : gain;
  for (let y = 0, p = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, p++, i += 3) {
    const f = lp ? Math.pow(m / Math.max(1, lp(x, y)), flatten) : 1;
    const yy = Y[p];
    for (let c = 0; c < 3; c++) {
      const v = yy + (data[i + c] - yy) * keepChroma;
      data[i + c] = clamp8(v * f * k * tint[c]);
    }
  }
  return img;
}

/**
 * Black dyed mulch from pale wood chips: flatten blotches, drop almost all chroma, then remap luminance so
 * chip tops sit around sRGB 60-80, typical chips 35-45 and the gaps between chips ~18 (never 0).
 */
function gradeMulch(img) {
  const { data, w, h } = img;
  const Y = luminance(img);
  const m = mean(Y);
  const lp = lowPass(Y, w, h);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) Y[p] *= Math.pow(m / Math.max(1, lp(x, y)), 0.85);
  const [p02, p50, p98] = percentiles(Y, [0.02, 0.5, 0.98]);
  const LO = 15, HI = 80, MED = 38;
  const gamma = Math.log((MED - LO) / (HI - LO)) / Math.log((p50 - p02) / (p98 - p02));
  const KEEP = 0.16, TINT = [1.04, 1.0, 0.95];
  for (let p = 0, i = 0; p < Y.length; p++, i += 3) {
    const y0 = Math.max(1, lumOf(data, i));
    const t = Math.min(1.25, Math.max(0, (Y[p] - p02) / (p98 - p02)));
    const out = LO + (HI - LO) * Math.pow(t, gamma);
    for (let c = 0; c < 3; c++) {
      const ratio = 1 + (data[i + c] / y0 - 1) * KEEP;
      data[i + c] = clamp8(Math.max(11, out * ratio * TINT[c]));
    }
  }
  return img;
}

/**
 * Sandstone face: the scan has a handful of bright yellow lichen dots that would visibly repeat on every stone.
 * Recolour them to the surrounding rock (keeping their fine luminance detail), then lift the stone to a light buff.
 */
function gradeFlagstone(img) {
  const { data, w, h } = img;
  const n = w * h;
  // soft mask of saturated yellow / yellow-green pixels
  const mask = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 3) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    const yellowness = (g - r * 0.9) / Math.max(1, mx); // rock: g/r ~0.85 -> ~-0.05 ; lichen: g>=r -> >0.08
    // lichen is the only thing in this scan with very little blue for its green (b/g ~0.4; rock is 0.63-0.75)
    const blueLack = 0.57 - b / Math.max(1, g);
    mask[p] = Math.min(1, Math.max(0, blueLack / 0.07)) * Math.min(1, Math.max(0, (sat - 0.4) / 0.08)) * (yellowness > -0.14 ? 1 : 0);
  }
  // dilate + feather the mask a little (wrap-around)
  const spread = (src, r) => {
    const tmp = new Float32Array(n), dst = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0; for (let k = -r; k <= r; k++) v = Math.max(v, src[y * w + ((x + k + w) % w)]); tmp[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0; for (let k = -r; k <= r; k++) v = Math.max(v, tmp[((y + k + h) % h) * w + x]); dst[y * w + x] = v;
    }
    return dst;
  };
  const boxBlur = (src, r) => {
    const tmp = new Float32Array(n), dst = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0; for (let k = -r; k <= r; k++) v += src[y * w + ((x + k + w) % w)]; tmp[y * w + x] = v / (2 * r + 1);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0; for (let k = -r; k <= r; k++) v += tmp[((y + k + h) % h) * w + x]; dst[y * w + x] = v / (2 * r + 1);
    }
    return dst;
  };
  const soft = boxBlur(spread(mask, Math.round(w / 340)), Math.round(w / 500));
  // local rock colour = low-pass of each channel with lichen pixels excluded
  const Y = luminance(img);
  const chan = [0, 1, 2].map((c) => {
    const f = new Float32Array(n), wgt = new Float32Array(n);
    for (let p = 0; p < n; p++) { const k = 1 - Math.min(1, soft[p] * 4); f[p] = data[p * 3 + c] * k; wgt[p] = k; }
    const a = lowPass(f, w, h, 128, 3), b = lowPass(wgt, w, h, 128, 3);
    return (x, y) => a(x, y) / Math.max(1e-3, b(x, y));
  });
  let fixed = 0;
  for (let y = 0, p = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, p++, i += 3) {
    const a = soft[p];
    if (a < 0.01) continue;
    fixed++;
    const lr = chan[0](x, y), lg = chan[1](x, y), lb = chan[2](x, y);
    const ly = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    // keep 60 % of the pixel's own luminance contrast so the patch still has grain, at the rock's hue
    const scale = (ly + (Y[p] - ly) * 0.6) / Math.max(1, ly);
    data[i] = clamp8(data[i] * (1 - a) + lr * scale * a);
    data[i + 1] = clamp8(data[i + 1] * (1 - a) + lg * scale * a);
    data[i + 2] = clamp8(data[i + 2] * (1 - a) + lb * scale * a);
  }
  console.log(`    flagstone: recoloured ${(100 * fixed / n).toFixed(2)} % of pixels (lichen spots)`);
  return gradeBasic(img, { flatten: 0.35, keepChroma: 0.9, targetLum: 164 });
}

const GRADES = {
  flagstone: gradeFlagstone,
  mulch: gradeMulch,
  // brown, dark broom-finished scan -> light, faintly warm grey residential slab; relief/roughness untouched
  concrete: (img) => gradeBasic(img, { flatten: 0.6, keepChroma: 0.28, tint: [1.012, 1.0, 0.975], targetLum: 172 }),
  // even out the faint light/dark clouds so a 5 ft repeat does not read as a grid across a 65 ft lawn; a touch less yellow
  lawn: (img) => gradeBasic(img, { flatten: 0.8, keepChroma: 0.94, tint: [0.93, 1.0, 0.98], gain: 0.97 }),
  // red-brown peat -> darker, cooler potting soil
  soil: (img) => gradeBasic(img, { flatten: 0.5, keepChroma: 0.72, tint: [0.99, 1.0, 1.0], targetLum: 50 }),
};

async function graded(set, colorFile) {
  if (!set.grade) return colorFile;
  const img = GRADES[set.grade](await loadRGB(colorFile));
  const out = path.join(CACHE, 'ground', 'graded', `${set.name}_color.png`);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await sharp(img.data, { raw: { width: img.w, height: img.h, channels: 3 } }).png({ compressionLevel: 3 }).toFile(out);
  return out;
}

async function stats(file) {
  const img = await loadRGB(await sharp(file).resize(512, 512, { fit: 'fill' }).png().toBuffer());
  const Y = luminance(img);
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < img.data.length; i += 3) { r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; }
  const n = img.w * img.h;
  const [p5, p50, p95] = percentiles(Y, [0.05, 0.5, 0.95]).map(Math.round);
  return { meanSRGB: [r, g, b].map((v) => Math.round(v / n)), lumP5: p5, lumP50: p50, lumP95: p95 };
}

async function tiled2x2(file, name, cell = 768) {
  const t = await sharp(file).resize(cell, cell, { fit: 'fill' }).removeAlpha().png().toBuffer();
  const out = path.join(ROOT, '.cache', 'previews', `ground_${name}_2x2.jpg`);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await sharp({ create: { width: cell * 2, height: cell * 2, channels: 3, background: '#000' } })
    .composite([{ input: t, left: 0, top: 0 }, { input: t, left: cell, top: 0 }, { input: t, left: 0, top: cell }, { input: t, left: cell, top: cell }])
    .jpeg({ quality: 88 }).toFile(out);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
async function fetchMaps(set) {
  if (set.source === 'Poly Haven') {
    const out = {};
    for (const [k, url] of Object.entries(set.files)) out[k] = await download(url, `ground/${set.id}/${path.basename(url)}`);
    return out;
  }
  const zipName = `${set.id}_${set.res}-JPG`;
  const zip = await download(set.zip, `ground/${set.id}/${zipName}.zip`);
  const dir = unzip(zip, `ground/${set.id}/${zipName}`);
  const f = (map) => { const p = path.join(dir, `${zipName}_${map}.jpg`); return fs.existsSync(p) ? p : undefined; };
  return { color: f('Color'), normal: f('NormalGL'), rough: f('Roughness'), ao: f('AmbientOcclusion') };
}

const only = process.argv.slice(2);
const results = {};
for (const set of SETS) {
  if (only.length && !only.includes(set.name)) continue;
  console.log(`- ${set.name}  <-  ${set.source} ${set.id}`);
  const maps = await fetchMaps(set);
  const color = await graded(set, maps.color);
  const res = await textureSet({
    name: set.name, color, normal: maps.normal, arm: maps.arm, rough: maps.rough, ao: maps.ao,
    sizes: set.sizes, quality: set.quality ?? {},
  });
  // extend meta.json with what the engine needs to know
  const metaFile = path.join(ROOT, 'public', 'assets', 'textures', set.name, 'meta.json');
  const st = await stats(color);
  const meta = {
    ...res.meta,
    tileFeet: set.tileFt,
    sourceMetres: set.sourceMetres,
    normalConvention: 'OpenGL (+Y)',
    arm: 'R=AO, G=roughness, B=metalness(0)',
    colorMeanSRGB: st.meanSRGB,
    source: `${set.source} ${set.id}`, url: set.url, license: 'CC0 1.0',
    colorGraded: !!set.grade,
  };
  await fsp.writeFile(metaFile, JSON.stringify(meta, null, 2) + '\n');
  const prev = await tiled2x2(color, set.name);
  results[set.name] = { ...res, stats: st };
  console.log(`    ${res.files.length} files, ${mb(res.bytes)}  mean sRGB ${st.meanSRGB}  lum p5/p50/p95 ${st.lumP5}/${st.lumP50}/${st.lumP95}`);
  console.log(`    tiled check: ${path.relative(ROOT, prev)}`);
}

const GRADE_NOTE = {
  flagstone: 'colour lightened to a pale buff and a few yellow lichen dots recoloured to the surrounding stone',
  mulch: 'colour desaturated and darkened to read as black dyed mulch',
  concrete: 'colour desaturated and lightened from brown to light grey',
  lawn: 'colour very slightly evened out and shifted away from yellow',
  soil: 'colour darkened and slightly desaturated',
};
const listFiles = (set) => {
  const dir = path.join(ROOT, 'public', 'assets', 'textures', set.name);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.webp')).sort().map((f) => `assets/textures/${set.name}/${f}`) : [];
};
await writeCredits('ground', SETS.map((set) => ({
  name: set.name,
  kind: 'texture',
  source: set.source,
  title: set.title,
  url: set.url,
  license: 'CC0 1.0',
  author: set.author,
  usedFor: set.usedFor,
  tileFeet: set.tileFt,
  modified: set.grade ? GRADE_NOTE[set.grade] : 'none (resized and re-encoded only)',
  files: listFiles(set),
})));

let total = 0;
for (const set of SETS) for (const f of listFiles(set)) total += fs.statSync(path.join(ROOT, 'public', f)).size;
console.log(`ground total on disk: ${mb(total)}`);
