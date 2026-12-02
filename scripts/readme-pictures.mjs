// Copies the pictures the tests took into docs/ as smaller JPEGs for the README.
//   npm test && npm run pictures
// Source: test-results/screenshots/ (written by tests/performance.spec.js and tests/journey.spec.js, sample yard only).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(ROOT, 'test-results', 'screenshots'), to = path.join(ROOT, 'docs');
// [source file, name in docs/, width]
const PICTURES = [
  ['webkit-terrace-high.png', 'terrace.jpg', 1600],
  ['webkit-overview-high.png', 'overview.jpg', 1200],
  ['webkit-plan.png', 'plan.jpg', 1200],
  ['chromium-pool-high.png', 'pool-best.jpg', 1200],
  ['chromium-pool-low.png', 'pool-faster.jpg', 1200],
];
fs.mkdirSync(to, { recursive: true });
for (const [src, name, width] of PICTURES) {
  const file = path.join(from, src);
  if (!fs.existsSync(file)) { console.error(`missing ${path.relative(ROOT, file)}: run "npm test" first`); process.exit(1); }
  // sharp writes no metadata unless asked to
  const info = await sharp(file).resize({ width }).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(to, name));
  console.log(`docs/${name}  ${info.width} x ${info.height}  ${Math.round(info.size / 1024)} KB`);
}
