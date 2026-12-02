// Scans public/assets/textures and writes index.json so the app knows which texture sets
// (and which sizes and maps) are installed. Run automatically before dev and build.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'public', 'assets', 'textures');
const sets = {};
if (fs.existsSync(DIR)) {
  for (const name of fs.readdirSync(DIR).sort()) {
    const dir = path.join(DIR, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const files = fs.readdirSync(dir);
    const sizes = [...new Set(files.map((f) => /^color_(\w+)\.webp$/.exec(f)?.[1]).filter(Boolean))].sort().reverse();
    if (!sizes.length) continue;
    const has = (map) => sizes.every((s) => files.includes(`${map}_${s}.webp`));
    let alpha = false;
    try { alpha = !!JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).maps?.alpha; } catch { /* no meta */ }
    sets[name] = { sizes, maps: { color: true, normal: has('normal'), arm: has('arm'), alpha } };
  }
}
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify({ sets }, null, 1) + '\n');
console.log(`Texture index: ${Object.keys(sets).length} sets (${Object.keys(sets).join(', ')})`);
