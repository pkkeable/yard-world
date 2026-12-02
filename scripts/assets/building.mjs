// Asset group "building": PBR texture sets for the structures (gazebo, house, walls, furniture, fire bowl).
// Re-runnable:  node scripts/assets/building.mjs                 (all nine sets)
//               node scripts/assets/building.mjs siding shingles (only the named sets; credits are written for all)
//
// Every source is CC0 1.0 and downloadable without an account:
//   Poly Haven  https://polyhaven.com/license          ("All assets are CC0")
//   ambientCG   https://docs.ambientcg.com/license/    ("all assets are provided under CC0 1.0 Universal")
//   TextureCan  https://www.texturecan.com/terms/      ("All the PBR textures, graphics and photos offered by
//               TextureCan.com are under the Creative Commons CC0 1.0 Universe License")
//
// Outputs: public/assets/textures/<name>/{color,normal,arm}_{2k,1k}.webp + meta.json, credits/building.json,
// and check images in .cache/previews/: building_<name>_2x2.jpg (colour tiled 2x2) and building_<name>_lit.jpg
// (the written colour + normal + roughness relit from the upper left, tiled 2x2).
//
// Boards, lap-siding courses, seams and panels are geometry in the engine, so every set here is a continuous
// surface (the shingles are the one exception: their tab pattern is the material).
// Wood grain runs along the image's horizontal (U) axis in every wood set; sources with vertical grain are rotated
// 90 degrees clockwise here, with the normal map's X/Y channels rotated to match.
// Colour maps that are graded (see `grade`) change only in tone / saturation / low-frequency evenness; normal and
// ARM maps are the untouched source maps.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { download, textureSet, writeCredits, unzip, ROOT, CACHE, mb } from './lib.mjs';

const acg = (id, res) => `https://ambientcg.com/get?file=${id}_${res}-JPG.zip`;
const ph = (id, map, res) => `https://dl.polyhaven.org/file/ph-assets/Textures/png/${res}/${id}/${id}_${map}_${res}.png`;

// ---------------------------------------------------------------------------------------------------------------
// Sources. `tileFt` = feet of real surface one texture repeat should cover. `grain` = direction of grain / streaks
// in the OUTPUT image ('U' = along the horizontal axis, 'none' = isotropic).
// `grade` = options for gradeBasic (null = colour untouched).
// ---------------------------------------------------------------------------------------------------------------
const SETS = [
  {
    name: 'wood_cedar',
    source: 'ambientCG', id: 'Wood092', title: 'Wood 092', author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Wood092',
    zip: acg('Wood092', '2K'), res: '2K',
    sizes: [2048, 1024],
    rotate: true, // source grain is vertical
    sourceMetres: 0.8, tileFt: 2.6, grain: 'U',
    usedFor: 'Gazebo posts, beams and braces, bench, planter boxes and trellis: smooth sawn cedar',
    grade: { flatten: 0.45 },
    gradeNote: 'large light/dark patches very slightly evened out',
  },
  {
    name: 'wood_weathered',
    source: 'ambientCG', id: 'Wood062', title: 'Wood 062', author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Wood062',
    zip: acg('Wood062', '1K'), res: '1K',
    sizes: [1024],
    sourceMetres: null, tileFt: 2, grain: 'U',
    usedFor: 'Weathered grey-brown wood of the Adirondack chairs',
    grade: { flatten: 0.5, keepChroma: 0.8, targetLum: 108 },
    gradeNote: 'colour slightly lightened and greyed',
  },
  {
    name: 'shingles',
    source: 'TextureCan', id: 'rooftop_0010', title: 'Square Asphalt Rooftop Texture (Rooftop 0010)', author: 'TextureCan',
    url: 'https://www.texturecan.com/details/560/',
    licenseUrl: 'https://www.texturecan.com/terms/',
    zip: 'https://www.texturecan.com/downloads/rooftop_0010/rooftop_0010_2k_gS9tan.zip', res: '2k',
    sizes: [2048, 1024],
    sourceMetres: null, tileFt: 8, grain: 'U (courses run along U; 16 courses and 10 tabs per tile)',
    usedFor: 'Grey asphalt shingle roof of the house',
    grade: { flatten: 0.6, keepChroma: 0.35, targetLum: 118 },
    gradeNote: 'colour lightened from dark to mid grey, desaturated, moss/dirt blotches evened out',
  },
  {
    name: 'siding',
    source: 'ambientCG', id: 'Wood048', title: 'Wood 048', author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Wood048',
    zip: acg('Wood048', '1K'), res: '1K',
    sizes: [1024],
    sourceMetres: 0.8, tileFt: 3, grain: 'U',
    usedFor: 'Painted lap siding of the house (courses are geometry; code tints it grey)',
    grade: { flatten: 0.5, keepChroma: 0.05, contrast: 0.12, targetLum: 216 },
    gradeNote: 'colour reduced to a near-white neutral with only a faint trace of the grain, as a paint coat',
  },
  {
    name: 'concrete_precast',
    source: 'ambientCG', id: 'Concrete015', title: 'Concrete 015', author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Concrete015',
    zip: acg('Concrete015', '1K'), res: '1K',
    sizes: [1024],
    sourceMetres: null, tileFt: 6.5, grain: 'none',
    usedFor: 'Smooth precast concrete wall panels and posts',
    grade: { flatten: 0.9, keepChroma: 0.3, contrast: 0.5, tint: [1.01, 1.0, 0.985], targetLum: 184 },
    gradeNote: 'colour lightened from dark blue-grey to a clean light grey and evened out',
  },
  {
    name: 'painted_wall',
    source: 'Poly Haven', id: 'beige_wall_001', title: 'Beige Wall 001', author: 'Dimitrios Savva, Rico Cilliers',
    url: 'https://polyhaven.com/a/beige_wall_001',
    files: { color: ph('beige_wall_001', 'diff', '1k'), normal: ph('beige_wall_001', 'nor_gl', '1k'), arm: ph('beige_wall_001', 'arm', '1k') },
    sizes: [1024],
    sourceMetres: 3.0, tileFt: 9.8, grain: 'none',
    usedFor: 'Smoothly painted face of the precast wall (normal + roughness under the mural painted in code)',
    grade: { flatten: 0.5, keepChroma: 0.1, targetLum: 228 },
    gradeNote: 'colour neutralised from beige to near-white so the mural colour can be multiplied over it',
  },
  {
    name: 'steel_rust',
    source: 'ambientCG', id: 'Rust010', title: 'Rust 010', author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Rust010',
    zip: acg('Rust010', '1K'), res: '1K',
    sizes: [1024],
    sourceMetres: null, tileFt: 2.5, grain: 'faint streaks along V',
    usedFor: 'Weathered corten steel fire bowl',
    grade: null,
  },
  {
    name: 'metal_dark',
    source: 'ambientCG', id: 'Metal027', title: 'Metal 027', author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Metal027',
    zip: acg('Metal027', '1K'), res: '1K',
    sizes: [1024],
    // The source metalness map is a uniform 1.0. A powder coat / paint film is a dielectric, so metalness is packed
    // as 0 here; the engine can still raise material.metalness for a bare-metal look.
    dropMetal: true,
    sourceMetres: null, tileFt: 3, grain: 'none',
    usedFor: 'Dark powder-coated sheet metal of the gazebo roof (standing seams are geometry)',
    grade: { keepChroma: 0.3, targetLum: 70 },
    gradeNote: 'colour lifted from near-black blue to a neutral dark grey so code can tint it',
  },
  {
    name: 'composite_gray',
    source: 'ambientCG', id: 'Wood049', title: 'Wood 049', author: 'ambientCG (Lennart Demes)',
    url: 'https://ambientcg.com/a/Wood049',
    zip: acg('Wood049', '1K'), res: '1K',
    sizes: [1024],
    sourceMetres: 0.8, tileFt: 2.6, grain: 'U',
    usedFor: 'Grey composite decking boards of the steps / landing (board gaps are geometry)',
    grade: { flatten: 0.4, keepChroma: 0.07, contrast: 0.55, tint: [0.995, 1.0, 1.01], targetLum: 142 },
    gradeNote: 'brown brushed wood recoloured to a low-contrast mid grey (embossed composite board)',
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Image helpers (wrap-around aware so graded colour maps stay seamless)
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
  for (let n = 0; n < 3; n++) small = pass(pass(small, 1, 0), 0, 1);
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
 * Even out large light/dark blotches (flatten 0..1), scale luminance contrast about the mean (contrast), pull
 * saturation toward grey (keepChroma), tint, then scale so the mean luminance lands on targetLum (sRGB 0-255).
 */
function gradeBasic(img, { flatten = 0, keepChroma = 1, contrast = 1, tint = [1, 1, 1], targetLum = null, gain = 1 }) {
  const { data, w, h } = img;
  const Y = luminance(img);
  const m = mean(Y);
  const lp = flatten > 0 ? lowPass(Y, w, h) : null;
  const k = targetLum ? targetLum / m : gain;
  for (let y = 0, p = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, p++, i += 3) {
    const yy = Math.max(1, Y[p]);
    const flat = yy * (lp ? Math.pow(m / Math.max(1, lp(x, y)), flatten) : 1);
    const f = (m + (flat - m) * contrast) / yy; // luminance factor for this pixel
    for (let c = 0; c < 3; c++) {
      const v = yy + (data[i + c] - yy) * keepChroma;
      data[i + c] = clamp8(v * f * k * tint[c]);
    }
  }
  return img;
}

async function stats(file) {
  const img = await loadRGB(await sharp(file).resize(512, 512, { fit: 'fill' }).png().toBuffer());
  const Y = luminance(img);
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < img.data.length; i += 3) { r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; }
  const n = img.w * img.h;
  const [p5, p50, p95] = percentiles(Y, [0.05, 0.5, 0.95]).map(Math.round);
  // grain direction: mean |dY/dx| against mean |dY/dy|. Grain along U varies mostly from row to row (dy >> dx).
  let dx = 0, dy = 0;
  for (let y = 0; y < img.h - 1; y++) for (let x = 0; x < img.w - 1; x++) {
    const p = y * img.w + x;
    dx += Math.abs(Y[p + 1] - Y[p]); dy += Math.abs(Y[p + img.w] - Y[p]);
  }
  return { meanSRGB: [r, g, b].map((v) => Math.round(v / n)), lumP5: p5, lumP50: p50, lumP95: p95, grainRatioVoverU: +(dy / dx).toFixed(2) };
}
/** Mean of one channel of an image as 0..1 (converted to 8 bit first: Poly Haven PNGs are 16 bit). */
async function channelMean(file, channel = 0) {
  if (!file) return null;
  const { data, info } = await sharp(file).resize(256, 256, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  let s = 0;
  for (let i = channel; i < data.length; i += info.channels) s += data[i];
  return +(s / (data.length / info.channels) / 255).toFixed(2);
}

const PREV = path.join(ROOT, '.cache', 'previews');
async function grid2x2(buf, cell, out) {
  await fsp.mkdir(PREV, { recursive: true });
  await sharp({ create: { width: cell * 2, height: cell * 2, channels: 3, background: '#000' } })
    .composite([{ input: buf, left: 0, top: 0 }, { input: buf, left: cell, top: 0 }, { input: buf, left: 0, top: cell }, { input: buf, left: cell, top: cell }])
    .jpeg({ quality: 88 }).toFile(out);
  return out;
}
async function tiled2x2(file, name, cell = 768) {
  const t = await sharp(file).resize(cell, cell, { fit: 'fill' }).removeAlpha().png().toBuffer();
  return grid2x2(t, cell, path.join(PREV, `building_${name}_2x2.jpg`));
}
/** Relight the WRITTEN webp maps with a light from the upper left (checks normal orientation and roughness). */
async function litPreview(name, cell = 640) {
  const dir = path.join(ROOT, 'public', 'assets', 'textures', name);
  const rd = (f, ch) => sharp(path.join(dir, f)).resize(cell, cell, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const col = await rd('color_1k.webp'), nor = await rd('normal_1k.webp'), arm = await rd('arm_1k.webp');
  const out = Buffer.alloc(cell * cell * 3);
  let L = [-0.62, 0.48, 0.62]; const ll = Math.hypot(...L); L = L.map((v) => v / ll);
  let H = [L[0], L[1], L[2] + 1]; const hl = Math.hypot(...H); H = H.map((v) => v / hl);
  for (let p = 0; p < cell * cell; p++) {
    let nx = nor[p * 3] / 127.5 - 1, ny = nor[p * 3 + 1] / 127.5 - 1, nz = nor[p * 3 + 2] / 127.5 - 1;
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const d = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    const ao = arm[p * 3] / 255, rg = arm[p * 3 + 1] / 255;
    const sh = 2 / Math.max(0.02, rg ** 4) - 2;
    const sp = Math.pow(Math.max(0, nx * H[0] + ny * H[1] + nz * H[2]), Math.min(sh, 400)) * (1 - rg) * 0.6;
    for (let k = 0; k < 3; k++) {
      const lin = Math.pow(col[p * 3 + k] / 255, 2.2) * (0.25 * ao + 1.15 * d) + sp;
      out[p * 3 + k] = clamp8(Math.pow(Math.min(1, lin), 1 / 2.2) * 255);
    }
  }
  const t = await sharp(out, { raw: { width: cell, height: cell, channels: 3 } }).png().toBuffer();
  return grid2x2(t, cell, path.join(PREV, `building_${name}_lit.jpg`));
}

// ---------------------------------------------------------------------------------------------------------------
// Fetch + prepare
// ---------------------------------------------------------------------------------------------------------------
async function fetchMaps(set) {
  const base = `building/${set.id}`;
  if (set.source === 'Poly Haven') {
    const out = {};
    for (const [k, url] of Object.entries(set.files)) out[k] = await download(url, `${base}/${path.basename(url)}`);
    return out;
  }
  if (set.source === 'TextureCan') {
    const zip = await download(set.zip, `${base}/${set.id}_${set.res}.zip`);
    const dir = unzip(zip, `${base}/${set.id}_${set.res}`);
    const f = (map, ext) => path.join(dir, `${set.id}_${map}_${set.res}.${ext}`);
    return { color: f('color', 'jpg'), normal: f('normal_opengl', 'png'), rough: f('roughness', 'jpg'), ao: f('ao', 'jpg') };
  }
  const zipName = `${set.id}_${set.res}-JPG`;
  const zip = await download(set.zip, `${base}/${zipName}.zip`);
  const dir = unzip(zip, `${base}/${zipName}`);
  const f = (map) => { const p = path.join(dir, `${zipName}_${map}.jpg`); return fs.existsSync(p) ? p : undefined; };
  return { color: f('Color'), normal: f('NormalGL'), rough: f('Roughness'), ao: f('AmbientOcclusion'), metal: set.dropMetal ? undefined : f('Metalness') };
}

/**
 * Rotate every map 90 degrees clockwise so vertical grain becomes horizontal. For the tangent-space normal map the
 * vector rotates with the image: new X = old Y, new Y = -old X  (R' = G, G' = 255 - R; OpenGL convention kept).
 * (Checked against the height map: the rotated-and-remapped normal correlates with the rotated height's gradient
 * exactly as the original pair does; without the remap the correlation is ~0.)
 */
async function rotated(set, maps) {
  const dir = path.join(CACHE, 'building', 'rotated');
  await fsp.mkdir(dir, { recursive: true });
  const out = {};
  for (const [k, file] of Object.entries(maps)) {
    if (!file) continue;
    const dest = path.join(dir, `${set.name}_${k}.png`);
    if (k === 'normal') {
      const { data, info } = await sharp(file).removeAlpha().rotate(90).raw().toBuffer({ resolveWithObject: true });
      for (let i = 0; i < data.length; i += 3) { const r = data[i], g = data[i + 1]; data[i] = g; data[i + 1] = 255 - r; }
      await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png({ compressionLevel: 3 }).toFile(dest);
    } else {
      await sharp(file).rotate(90).png({ compressionLevel: 3 }).toFile(dest);
    }
    out[k] = dest;
  }
  return out;
}

async function graded(set, colorFile) {
  if (!set.grade) return colorFile;
  const img = gradeBasic(await loadRGB(colorFile), set.grade);
  const out = path.join(CACHE, 'building', 'graded', `${set.name}_color.png`);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await sharp(img.data, { raw: { width: img.w, height: img.h, channels: 3 } }).png({ compressionLevel: 3 }).toFile(out);
  return out;
}

const only = process.argv.slice(2);
for (const set of SETS) {
  if (only.length && !only.includes(set.name)) continue;
  console.log(`- ${set.name}  <-  ${set.source} ${set.id}`);
  let maps = await fetchMaps(set);
  if (set.rotate) maps = await rotated(set, maps);
  const color = await graded(set, maps.color);
  const res = await textureSet({
    name: set.name, color, normal: maps.normal, arm: maps.arm, rough: maps.rough, ao: maps.ao, metal: maps.metal,
    sizes: set.sizes, quality: set.quality ?? {},
  });
  const st = await stats(color);
  const roughMean = maps.rough ? await channelMean(maps.rough, 0) : await channelMean(maps.arm, 1);
  const meta = {
    ...res.meta,
    tileFeet: set.tileFt,
    sourceMetres: set.sourceMetres,
    grain: set.grain,
    rotated90: !!set.rotate,
    normalConvention: 'OpenGL (+Y)',
    arm: 'R=AO, G=roughness, B=metalness(0)',
    roughnessMean: roughMean,
    colorMeanSRGB: st.meanSRGB,
    source: `${set.source} ${set.id}`, url: set.url, license: 'CC0 1.0',
    colorGraded: !!set.grade,
  };
  await fsp.writeFile(path.join(ROOT, 'public', 'assets', 'textures', set.name, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  const prev = await tiled2x2(color, set.name);
  await litPreview(set.name);
  console.log(`    ${res.files.length} files, ${mb(res.bytes)} (${res.bytes} B)  mean sRGB ${st.meanSRGB}  lum p5/p50/p95 ${st.lumP5}/${st.lumP50}/${st.lumP95}  rough ${roughMean}  dV/dU ${st.grainRatioVoverU}`);
  console.log(`    tiled check: ${path.relative(ROOT, prev)}`);
}

const listFiles = (set) => {
  const dir = path.join(ROOT, 'public', 'assets', 'textures', set.name);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.webp')).sort().map((f) => `assets/textures/${set.name}/${f}`) : [];
};
await writeCredits('building', SETS.map((set) => ({
  name: set.name,
  kind: 'texture',
  source: set.source,
  title: set.title,
  url: set.url,
  license: 'CC0 1.0',
  ...(set.licenseUrl ? { licenseUrl: set.licenseUrl } : {}),
  author: set.author,
  usedFor: set.usedFor,
  tileFeet: set.tileFt,
  grain: set.grain,
  modified: [set.rotate ? 'rotated 90 degrees so the grain runs horizontally' : null, set.grade ? set.gradeNote : null,
    set.dropMetal ? 'metalness packed as 0 (paint film)' : null].filter(Boolean).join('; ') || 'none (resized and re-encoded only)',
  files: listFiles(set),
})));

let total = 0;
for (const set of SETS) for (const f of listFiles(set)) total += fs.statSync(path.join(ROOT, 'public', f)).size;
console.log(`building total on disk: ${mb(total)}`);
