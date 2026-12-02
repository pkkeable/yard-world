// Builds CREDITS.md from credits/*.json (written by the asset scripts in scripts/assets/).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The software paragraph. Versions and licence statements are read from the installed packages, not typed
 * in, and N8AO's two statements are quoted as found. If they stop being what is described here, this stops
 * and asks for a fresh look rather than printing something nobody checked.
 */
function software() {
  const dirOf = (name) => path.join(ROOT, 'node_modules', name);
  const pkg = (name) => JSON.parse(fs.readFileSync(path.join(dirOf(name), 'package.json'), 'utf8'));
  const need = (ok, what) => { if (!ok) throw new Error(`CREDITS.md: ${what}. Read the package again and update scripts/build-credits.mjs.`); };
  const three = pkg('three'), n8ao = pkg('n8ao'), post = pkg('postprocessing');
  need(three.license === 'MIT' && /MIT License/.test(fs.readFileSync(path.join(dirOf('three'), 'LICENSE'), 'utf8')), 'three.js no longer states MIT in both package.json and LICENSE');
  need(post.license === 'Zlib', 'postprocessing no longer states Zlib in package.json');
  const meshopt = fs.readFileSync(path.join(dirOf('three'), 'examples/jsm/libs/meshopt_decoder.module.js'), 'utf8').split('\n')[0];
  need(/meshoptimizer library and is distributed under the terms of MIT License/.test(meshopt), 'the meshoptimizer decoder inside three.js no longer opens with its MIT notice');
  // N8AO: quote what each file says
  const licenceHead = fs.readFileSync(path.join(dirOf('n8ao'), 'LICENSE'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2);
  const readme = /^A CC0 license is used for this project\./m.exec(fs.readFileSync(path.join(dirOf('n8ao'), 'README.md'), 'utf8'));
  need(n8ao.license === 'ISC' && licenceHead[0] === 'Creative Commons Legal Code' && licenceHead[1] === 'CC0 1.0 Universal' && readme,
    `N8AO ${n8ao.version} no longer says what is recorded here (package.json "license": "${n8ao.license}", LICENSE starts "${licenceHead.join(' / ')}")`);
  return [
    '## Software',
    '',
    'Code from these packages is inside the built site (`npm run build`). The build writes their licence texts, copied',
    'from the packages, to `THIRD-PARTY-NOTICES.txt` in the output, and stops if a bundled package has no licence file.',
    '',
    `- [three.js](https://threejs.org) ${three.version}: MIT (\`package.json\` and \`LICENSE\` agree). It contains a copy of the`,
    '  [meshoptimizer](https://meshoptimizer.org) decoder, whose own notice says MIT; that notice ships too.',
    `- [N8AO](https://github.com/N8python/n8ao) ${n8ao.version}: **the package states two different licences.** Its \`package.json\` says`,
    `  \`"license": "${n8ao.license}"\`. Its \`LICENSE\` file is the text headed "${licenceHead[0]}" / "${licenceHead[1]}", and its README says`,
    `  "${readme[0]}" The package contains no ISC text. The built site ships the \`LICENSE\` file as it`,
    '  is (the CC0 text) together with this remark. Which of the two the author intends has not been asked.',
    '',
    `Installed but not in the built site: [postprocessing](https://github.com/pmndrs/postprocessing) ${post.version} (Zlib), which N8AO names as a peer dependency;`,
    'the bundler leaves all of it out, and a test checks which packages the notices file lists.',
    '',
    'Build and test only: [Vite](https://vite.dev) (MIT), [Playwright](https://playwright.dev) (Apache-2.0), [sharp](https://sharp.pixelplumbing.com) (Apache-2.0),',
    '[glTF Transform](https://gltf-transform.dev) (MIT), [meshoptimizer](https://meshoptimizer.org) (MIT), [Ajv](https://ajv.js.org) (MIT).',
  ];
}
const dir = path.join(ROOT, 'credits');
const groups = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const lines = ['# Credits', '',
  'The code in this repository is MIT licensed (see `LICENSE`). Every third-party asset is **CC0 1.0** (public domain',
  'dedication): free to use, change and redistribute without attribution. They are credited here anyway, with their source.',
  '',
  'Licence statements at the sources, checked on 2026-11-28:',
  '[Poly Haven](https://polyhaven.com/license), [ambientCG](https://docs.ambientcg.com/license/),',
  '[TextureCan](https://www.texturecan.com/terms/). All three license everything they publish as CC0; none has a separate',
  'licence line per asset.',
  '',
  'The scripts in `scripts/assets/` record how each asset was fetched and processed. Several are stand-ins that were',
  're-shaped or re-coloured; the "Used for" column says so.',
  '',
  ...software(), ''];
let count = 0;
for (const g of groups) {
  const entries = JSON.parse(fs.readFileSync(path.join(dir, g), 'utf8'));
  lines.push(`## ${g.replace('.json', '')}`, '', '| Asset | Used for | Source | Author | Licence |', '|---|---|---|---|---|');
  for (const e of entries) {
    const files = (e.files || []).map((f) => f.replace(/^public\//, '')).slice(0, 3).join(', ') + ((e.files || []).length > 3 ? ', …' : '');
    lines.push(`| ${e.name}${files ? `<br><sub>${files}</sub>` : ''} | ${e.usedFor || ''} | [${e.source}](${e.url}) | ${e.author || '—'} | ${e.license} |`);
    count++;
  }
  lines.push('');
}
fs.writeFileSync(path.join(ROOT, 'CREDITS.md'), lines.join('\n'));
console.log(`CREDITS.md: ${count} assets from ${groups.length} groups`);
