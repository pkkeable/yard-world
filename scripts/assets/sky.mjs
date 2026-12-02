// Sky / HDRI assets for yard world. Run from the project root:  node scripts/assets/sky.mjs
//
// Regenerates everything in public/assets/hdri/ from Poly Haven (all CC0, no account):
//   <id>_1k.hdr    the unmodified Poly Haven 1k Radiance HDR (image-based lighting)
//   <id>_sky.webp  sharp LDR background: Poly Haven's tonemapped 8k JPG cropped to the upper part of the panorama
//   meta.json      what the engine reads (sun position, crop, clamp, exposure)
// and credits/sky.json. Previews for eyeballing go to .cache/previews/sky-final-*.jpg and the full measurement
// table to .cache/sky/analysis.json.
//
// Conventions written to meta.json:
//   sunU   0..1 from the LEFT edge of the full equirectangular panorama
//   sunV   0..1 from the BOTTOM edge (0.5 = horizon, 1 = zenith)
//   crop   [vBottom, vTop] of the full panorama covered by <id>_sky.webp (same v convention)
//   clamp  linear HDR value (raw file units, before `exposure`) just above the brightest ordinary cloud / sky
//   exposure  1 / (solid-angle-weighted mean luminance of the clamped upper hemisphere)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { download, writeCredits, ROOT, PUBLIC_ASSETS, mb } from './lib.mjs';
import { readHDR, analyseSky, tonemapPreview, luminance } from './sky-hdr.mjs';

const SKIES = [
  {
    id: 'day',
    source: 'kloofendal_48d_partly_cloudy_puresky',
    page: 'https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky',
    hdr: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloofendal_48d_partly_cloudy_puresky_1k.hdr',
    jpg: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/kloofendal_48d_partly_cloudy_puresky.jpg',
    author: 'Greg Zaal (original), Jarod Guest (sky edits)',
    budget: 3.5e6,
    sunCore: false,
    usedFor: 'Daytime image-based lighting and sky background',
    description: 'Early-afternoon blue sky with scattered soft cumulus; high sun at the edge of a cloud. Pure-sky HDRI (no ground).',
  },
  {
    id: 'golden',
    source: 'hilly_terrain_01_puresky',
    page: 'https://polyhaven.com/a/hilly_terrain_01_puresky',
    hdr: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/hilly_terrain_01_puresky_1k.hdr',
    jpg: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/hilly_terrain_01_puresky.jpg',
    author: 'Sergej Majboroda (original), Jarod Guest (sky edits)',
    budget: 2.5e6,
    // Poly Haven's tonemapped JPG shows the low sun as a small yellow ring artefact; paint a soft white core over it.
    sunCore: true,
    usedFor: 'Golden-hour image-based lighting and sky background',
    description: 'Golden hour: low warm sun in light haze with thin cirrus wisps, teal-blue sky above. Pure-sky HDRI (no ground).',
  },
];

// The background keeps the zenith down to 11.25 degrees below the horizon: the top 56.25% of the rows.
const CROP = [0.4375, 1.0];
const WIDTHS = [8192, 6144, 4096];
const QUALITIES = [92, 90, 88, 86, 84, 82, 80];
const OUT = path.join(PUBLIC_ASSETS, 'hdri');
const PREVIEWS = path.join(ROOT, '.cache', 'previews');
const round = (v, d) => Number(v.toFixed(d));

/** Check the tonemapped JPG is pixel-aligned with the HDR: correlation of log luminance over horizontal shifts. */
async function alignment(hdr, jpgTopRaw, W, rows) {
  const w = hdr.width, h = Math.round(rows * w / W);
  const small = await sharp(jpgTopRaw, { raw: { width: W, height: rows, channels: 3 } }).resize(w, h, { fit: 'fill' }).greyscale().raw().toBuffer();
  const a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    a[i] = Math.log(1e-3 + Math.min(4, luminance(hdr.data[i * 3], hdr.data[i * 3 + 1], hdr.data[i * 3 + 2])));
    b[i] = small[i] / 255;
  }
  const corr = (shift) => {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = a[y * w + x], q = b[y * w + ((x + shift + w) % w)];
      sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q;
    }
    const n = w * h;
    return (sab - sa * sb / n) / Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n));
  };
  let best = { shift: 0, r: -1 };
  for (let s = -16; s <= 16; s++) { const r = corr(s); if (r > best.r) best = { shift: s, r }; }
  return { ...best, r0: corr(0) };
}

/** Brighten towards white around the sun centre: out = 255 - (255 - in) * (1 - k * exp(-(r / sigma)^2)), r in degrees. */
function paintSunCore(raw, W, rows, fullH, sunU, sunVTop, k = 0.97, sigmaDeg = 1.3) {
  const sunEl = (0.5 - sunVTop) * Math.PI, sunPhi = (sunU - 0.5) * 2 * Math.PI;
  const s = [Math.cos(sunEl) * Math.cos(sunPhi), Math.sin(sunEl), Math.cos(sunEl) * Math.sin(sunPhi)];
  const cx = Math.round(sunU * W), cy = Math.round(sunVTop * fullH);
  const reachY = Math.ceil(6 * sigmaDeg / 180 * fullH), reachX = Math.ceil(reachY / Math.cos(sunEl));
  for (let y = Math.max(0, cy - reachY); y <= Math.min(rows - 1, cy + reachY); y++) {
    const el = (0.5 - (y + 0.5) / fullH) * Math.PI;
    for (let xx = cx - reachX; xx <= cx + reachX; xx++) {
      const x = ((xx % W) + W) % W;
      const phi = ((x + 0.5) / W - 0.5) * 2 * Math.PI;
      const d = Math.cos(el) * Math.cos(phi) * s[0] + Math.sin(el) * s[1] + Math.cos(el) * Math.sin(phi) * s[2];
      const r = Math.acos(Math.min(1, d)) * 180 / Math.PI;
      const keep = 1 - k * Math.exp(-((r / sigmaDeg) ** 2));
      const o = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(255 - (255 - raw[o + c]) * keep);
    }
  }
}

async function build(sky) {
  // 1. HDR for lighting: straight copy of the Poly Haven 1k file
  const hdrSrc = await download(sky.hdr, `sky/candidates/${sky.source}_1k.hdr`);
  const hdrName = `${sky.id}_1k.hdr`;
  await fsp.copyFile(hdrSrc, path.join(OUT, hdrName));
  const hdr = readHDR(hdrSrc);
  const a = analyseSky(hdr);
  if (!a.sunVisible) throw new Error(`${sky.source}: no sun disc found`);

  // exposure from the clamped upper hemisphere; also the per-channel-clamp variant for comparison
  let sum = 0, omega = 0;
  for (let y = 0; y < hdr.height / 2; y++) {
    const w = Math.cos((0.5 - (y + 0.5) / hdr.height) * Math.PI);
    for (let x = 0; x < hdr.width; x++) {
      const o = (y * hdr.width + x) * 3;
      sum += luminance(Math.min(a.clamp, hdr.data[o]), Math.min(a.clamp, hdr.data[o + 1]), Math.min(a.clamp, hdr.data[o + 2])) * w;
      omega += w;
    }
  }
  const meanPerChannelClamp = sum / omega;
  const exposure = 1 / a.skyMeanLuminance;

  // 2. LDR background from the tonemapped 8k JPG
  const jpgSrc = await download(sky.jpg, `sky/tonemapped/${sky.source}.jpg`);
  const m = await sharp(jpgSrc, { limitInputPixels: false }).metadata();
  if (m.width !== 2 * m.height) throw new Error(`${sky.source}: tonemapped JPG is not 2:1 (${m.width}x${m.height})`);
  const fullRows = Math.round(m.height * (1 - CROP[0]));
  const full = await sharp(jpgSrc, { limitInputPixels: false })
    .extract({ left: 0, top: 0, width: m.width, height: fullRows }).removeAlpha().toColourspace('srgb').raw().toBuffer();
  const align = await alignment(hdr, full, m.width, fullRows);
  if (align.shift !== 0) throw new Error(`${sky.source}: tonemapped JPG is shifted ${align.shift}px (at 1k) against the HDR`);
  if (sky.sunCore) paintSunCore(full, m.width, fullRows, m.height, a.sunU, a.sunV);

  let chosen = null;
  for (const W of WIDTHS) {
    if (W > m.width) continue;
    const rows = Math.round(W / 2 * (1 - CROP[0]));
    const raw = W === m.width ? full
      : await sharp(full, { raw: { width: m.width, height: fullRows, channels: 3 } }).resize(W, rows, { kernel: 'lanczos3', fit: 'fill' }).raw().toBuffer();
    for (const q of QUALITIES) {
      const buf = await sharp(raw, { raw: { width: W, height: rows, channels: 3 } }).webp({ quality: q, effort: 6, smartSubsample: true }).toBuffer();
      if (buf.length <= sky.budget) { chosen = { W, rows, q, buf }; break; }
    }
    if (chosen) break;
  }
  if (!chosen) throw new Error(`${sky.source}: no WebP encoding fits ${sky.budget} bytes`);
  const skyName = `${sky.id}_sky.webp`;
  await fsp.writeFile(path.join(OUT, skyName), chosen.buf);

  // 3. previews to look at: the delivered background, its wrap seam, the sun at 1:1, and the clamped lighting capture
  const webp = path.join(OUT, skyName);
  await sharp(webp).resize(2048).jpeg({ quality: 85 }).toFile(path.join(PREVIEWS, `sky-final-${sky.id}.jpg`));
  const seamW = 1024;
  const left = await sharp(webp).extract({ left: chosen.W - seamW / 2, top: 0, width: seamW / 2, height: chosen.rows }).toBuffer();
  const right = await sharp(webp).extract({ left: 0, top: 0, width: seamW / 2, height: chosen.rows }).toBuffer();
  const seam = await sharp({ create: { width: seamW, height: chosen.rows, channels: 3, background: '#000' } })
    .composite([{ input: left, left: 0, top: 0 }, { input: right, left: seamW / 2, top: 0 }]).png().toBuffer();
  await sharp(seam).extract({ left: 0, top: Math.max(0, chosen.rows - 1280), width: seamW, height: Math.min(chosen.rows, 1280) })
    .jpeg({ quality: 90 }).toFile(path.join(PREVIEWS, `sky-final-${sky.id}-seam.jpg`));
  const sx = Math.round(a.sunU * chosen.W), sy = Math.round(a.sunV * chosen.W / 2);
  await sharp(webp).extract({
    left: Math.max(0, Math.min(chosen.W - 900, sx - 450)), top: Math.max(0, Math.min(chosen.rows - 600, sy - 300)), width: 900, height: 600,
  }).jpeg({ quality: 90 }).toFile(path.join(PREVIEWS, `sky-final-${sky.id}-sun.jpg`));
  await tonemapPreview(hdr, exposure * 0.45, a.clamp).jpeg({ quality: 88 }).toFile(path.join(PREVIEWS, `sky-final-${sky.id}-lighting.jpg`));

  const hdrBytes = fs.statSync(path.join(OUT, hdrName)).size;
  const meta = {
    id: sky.id,
    source: sky.source,
    files: { hdr1k: hdrName, sky: skyName },
    sunU: round(a.sunU, 4),
    sunV: round(1 - a.sunV, 4),
    sunElevationDeg: round(a.sunElevationDeg, 1),
    crop: CROP,
    exposure: round(exposure, 2),
    clamp: a.clamp,
    envIntensity: 1.0,
    description: sky.description,
  };
  const norm = (v) => { const mx = Math.max(...v); return v.map((x) => round(x / mx, 3)); };
  const stats = {
    id: sky.id, source: sky.source,
    hdr: { file: hdrName, bytes: hdrBytes, width: hdr.width, height: hdr.height, url: sky.hdr },
    sky: { file: skyName, bytes: chosen.buf.length, width: chosen.W, height: chosen.rows, quality: chosen.q, url: sky.jpg, sunCorePainted: sky.sunCore },
    sun: {
      u: a.sunU, vFromBottom: 1 - a.sunV, elevationDeg: a.sunElevationDeg, azimuthDegFromPlusXTowardsPlusZ: a.sunAzimuthDeg,
      direction: a.sunDirection, peakPixel: a.peakPixel, peakLuminance: a.peakLuminance,
      irradiance: a.sunIrradiance, colour: norm(a.sunIrradianceRGB),
    },
    skyLuminance: {
      ...a.skyPercentiles, brightestBeyond10degOfSun: a.skyMaxAway,
      meanUpperHemisphereClamped: a.skyMeanLuminance, meanUpperHemispherePerChannelClamp: meanPerChannelClamp,
      meanUpperHemisphereUnclamped: a.skyMeanLuminanceUnclamped, meanColour: norm(a.skyMeanRGB),
      irradianceHorizontal: a.skyIrradianceHorizontal, irradianceSunFacing: a.skyIrradianceSunFacing,
    },
    clamp: a.clamp, clampedPixels: a.clampedPixels, strayExcessBeyond10deg: a.strayExcess,
    exposure, jpgAlignment: align,
  };
  console.log(`${sky.id.padEnd(7)} ${sky.source}`);
  console.log(`  ${hdrName}  ${hdrBytes} bytes (${hdr.width}x${hdr.height})`);
  console.log(`  ${skyName}  ${chosen.buf.length} bytes (${chosen.W}x${chosen.rows}, q${chosen.q})  jpg alignment r=${align.r0.toFixed(3)} at shift 0`);
  console.log(`  sun u ${meta.sunU} v ${meta.sunV} elevation ${meta.sunElevationDeg} deg, peak ${a.peakLuminance.toFixed(0)}, irradiance ${a.sunIrradiance.toFixed(2)}, colour ${stats.sun.colour.join(' ')}`);
  console.log(`  sky luminance median ${a.skyPercentiles.p50.toFixed(2)}, p95 ${a.skyPercentiles.p95.toFixed(2)}, brightest beyond 10 deg of the sun ${a.skyMaxAway.toFixed(2)}; clamp ${a.clamp} (${a.clampedPixels} px), clamped mean ${a.skyMeanLuminance.toFixed(3)} -> exposure ${meta.exposure}`);
  return { meta, stats, sky };
}

await fsp.mkdir(OUT, { recursive: true });
await fsp.mkdir(PREVIEWS, { recursive: true });
const built = [];
for (const sky of SKIES) built.push(await build(sky));

await fsp.writeFile(path.join(OUT, 'meta.json'), JSON.stringify({ skies: built.map((b) => b.meta) }, null, 2) + '\n');
await fsp.mkdir(path.join(ROOT, '.cache', 'sky'), { recursive: true });
await fsp.writeFile(path.join(ROOT, '.cache', 'sky', 'analysis.json'), JSON.stringify(built.map((b) => b.stats), null, 2) + '\n');
await writeCredits('sky', built.map(({ sky, stats }) => ({
  name: sky.source,
  kind: 'hdri',
  source: 'Poly Haven',
  url: sky.page,
  license: 'CC0 1.0',
  author: sky.author,
  usedFor: sky.usedFor,
  files: [`assets/hdri/${stats.hdr.file}`, `assets/hdri/${stats.sky.file}`],
})));

const total = built.reduce((s, b) => s + b.stats.hdr.bytes + b.stats.sky.bytes, 0);
console.log(`total sky files ${total} bytes (${mb(total)})`);
if (total > 10e6) throw new Error('Sky files exceed the 10 MB budget');
