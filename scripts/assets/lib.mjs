// Shared helpers for the asset fetch scripts in scripts/assets/*.mjs.
// Every asset in this project must be CC0 and downloadable without an account.
//
// Usage from a group script (run from the project root):
//   import { download, textureSet, writeCredits, polyhavenFiles, unzip, ROOT } from './lib.mjs';
//
// Outputs:
//   public/assets/textures/<name>/{color,normal,arm}_{2k,1k}.webp
//   credits/<group>.json   (merged into CREDITS.md by scripts/build-credits.mjs)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const CACHE = path.join(ROOT, '.cache', 'assets');
export const PUBLIC_ASSETS = path.join(ROOT, 'public', 'assets');
const UA = 'yard-world-asset-fetch/1.0';

/** Download a URL into .cache/assets/<rel> (skipped when already there). Returns the local path. */
export async function download(url, rel) {
  const dest = path.join(CACHE, rel);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed ${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fsp.writeFile(dest, buf);
  return dest;
}

/** GET JSON with the project user agent. */
export async function getJSON(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`GET failed ${res.status} ${url}`);
  return res.json();
}

/** Poly Haven file listing for an asset id, e.g. polyhavenFiles('brown_mud_leaves_01'). */
export const polyhavenFiles = (id) => getJSON(`https://api.polyhaven.com/files/${id}`);
/** Poly Haven asset info (name, categories, tags, authors, polycount for models). */
export const polyhavenInfo = (id) => getJSON(`https://api.polyhaven.com/info/${id}`);

/** Unzip an archive into .cache/assets/<relDir>. Returns the directory. */
export function unzip(zipPath, relDir) {
  const dir = path.join(CACHE, relDir);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('unzip', ['-o', '-q', zipPath, '-d', dir]);
  return dir;
}

const SIZE_TAG = { 4096: '4k', 2048: '2k', 1024: '1k', 512: '512' };

async function grey(file, size, fallback) {
  if (!file) return Buffer.alloc(size * size, fallback);
  return sharp(file).resize(size, size, { fit: 'fill' }).greyscale().raw().toBuffer();
}

/**
 * Convert one PBR texture set into the project layout.
 *   name    folder name under public/assets/textures (snake_case)
 *   color   path to base color / albedo image (required)
 *   normal  path to an OpenGL-convention normal map (set normalIsDX when it is DirectX)
 *   rough, ao, metal   greyscale maps (optional); packed as ARM: R=AO, G=roughness, B=metalness
 *   arm     alternatively, an already packed ARM image (Poly Haven ships these)
 *   opacity greyscale alpha (leaf atlases); written into the color image's alpha channel
 *   sizes   output sizes in pixels, e.g. [2048, 1024]; use [1024] for materials only seen from afar
 * Returns { name, files: [...relative paths], bytes }.
 */
export async function textureSet({
  name, color, normal, rough, ao, metal, arm, opacity,
  sizes = [2048, 1024], normalIsDX = false, quality = {},
}) {
  const outDir = path.join(PUBLIC_ASSETS, 'textures', name);
  await fsp.mkdir(outDir, { recursive: true });
  const q = { color: 82, normal: 86, arm: 80, ...quality };
  const files = [];
  let bytes = 0;
  const save = async (img, file) => {
    const out = path.join(outDir, file);
    const info = await img.toFile(out);
    bytes += info.size;
    files.push(path.relative(path.join(ROOT, 'public'), out));
  };
  const maps = { color: true, normal: !!normal, arm: !!(arm || rough || ao || metal), alpha: !!opacity };
  for (const size of sizes) {
    const tag = SIZE_TAG[size] ?? String(size);
    if (opacity) {
      const rgb = await sharp(color).resize(size, size, { fit: 'fill' }).removeAlpha().raw().toBuffer();
      const a = await grey(opacity, size, 255);
      const rgba = Buffer.alloc(size * size * 4);
      for (let i = 0; i < size * size; i++) {
        rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = a[i];
      }
      await save(sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).webp({ quality: q.color, alphaQuality: 90 }), `color_${tag}.webp`);
    } else {
      await save(sharp(color).resize(size, size, { fit: 'fill' }).removeAlpha().webp({ quality: q.color }), `color_${tag}.webp`);
    }
    if (normal) {
      let n = sharp(normal).resize(size, size, { fit: 'fill' }).removeAlpha();
      if (normalIsDX) {
        const raw = await n.raw().toBuffer();
        for (let i = 1; i < raw.length; i += 3) raw[i] = 255 - raw[i];
        n = sharp(raw, { raw: { width: size, height: size, channels: 3 } });
      }
      await save(n.webp({ quality: q.normal, smartSubsample: false }), `normal_${tag}.webp`);
    }
    if (maps.arm) {
      if (arm) {
        await save(sharp(arm).resize(size, size, { fit: 'fill' }).removeAlpha().webp({ quality: q.arm }), `arm_${tag}.webp`);
      } else {
        const [r, g, b] = await Promise.all([grey(ao, size, 255), grey(rough, size, 255), grey(metal, size, 0)]);
        const rgb = Buffer.alloc(size * size * 3);
        for (let i = 0; i < size * size; i++) { rgb[i * 3] = r[i]; rgb[i * 3 + 1] = g[i]; rgb[i * 3 + 2] = b[i]; }
        await save(sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: q.arm }), `arm_${tag}.webp`);
      }
    }
  }
  const meta = { name, sizes: sizes.map((s) => SIZE_TAG[s] ?? String(s)), maps };
  await fsp.writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  return { name, files, bytes, meta };
}

/**
 * Record where assets came from. entries: [{ name, kind, source, url, license, author, usedFor, files }]
 *   kind: 'texture' | 'hdri' | 'model' | 'atlas';  source: 'Poly Haven' | 'ambientCG' | ...
 *   license must be 'CC0 1.0'.
 */
export async function writeCredits(group, entries) {
  for (const e of entries) {
    if (e.license !== 'CC0 1.0') throw new Error(`Only CC0 assets are allowed: ${e.name} is ${e.license}`);
    if (!e.url) throw new Error(`Credit for ${e.name} needs a source url`);
  }
  const file = path.join(ROOT, 'credits', `${group}.json`);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(entries, null, 2) + '\n');
  return file;
}

/** Write a small preview JPG of any image into .cache/previews so it can be eyeballed. */
export async function preview(file, name, size = 768) {
  const out = path.join(ROOT, '.cache', 'previews', `${name}.jpg`);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await sharp(file).resize(size, size, { fit: 'inside' }).jpeg({ quality: 80 }).toFile(out);
  return out;
}

export const mb = (bytes) => (bytes / 1048576).toFixed(2) + ' MB';
