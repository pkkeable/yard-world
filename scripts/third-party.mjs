// Third-party notices for the built site.
//
// `vite build` bundles code from node_modules into dist/assets/*.js and minifies the comments away,
// so the licences would otherwise not travel with the copy. The Vite plugin below looks at which
// node_modules files really ended up in the bundle and writes dist/THIRD-PARTY-NOTICES.txt from
//   - the licence file of every package those files belong to, exactly as the package ships it, and
//   - the copyright / licence comment at the top of any bundled file that has one of its own
//     (a library copied into another package, such as the meshoptimizer decoder inside three.js).
// A bundled package without a licence file stops the build.
//
// Nothing here asserts a licence: the file texts are copied, and the "license" field of each
// package.json is quoted next to them. Where the two disagree, NOTES says so in plain words.
import fs from 'node:fs';
import path from 'node:path';

export const NOTICES_FILE = 'THIRD-PARTY-NOTICES.txt';

/** Remarks printed with a package's entry (keyed by package name). Facts read from the installed files only. */
export const NOTES = {
  n8ao: (pkg) => (pkg.license !== 'ISC' ? null
    : 'The package.json of this package says "license": "ISC", but the package contains no ISC text. The LICENSE file it ships is '
    + 'the CC0 1.0 Universal text, reproduced below as shipped, and its README says "A CC0 license is used for this project."'),
};

const LICENCE_FILE = /^(licen[sc]e|copying|notice|unlicense)([.-].*)?$/i;

/** The package a file under node_modules belongs to: { name, dir }, or null for a file of this project. */
export function packageOf(file) {
  const clean = file.replace(/^\0+/, '').split('?')[0].split(path.sep).join('/');
  const at = clean.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const parts = clean.slice(at + '/node_modules/'.length).split('/');
  const name = parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
  return { name, dir: `${clean.slice(0, at)}/node_modules/${name}`, file: clean };
}

/** The comment a source file opens with, if it speaks of copyright or a licence; otherwise null. */
export function headerNotice(source) {
  const lines = [];
  const text = source.replace(/^﻿/, '');
  const block = /^\s*\/\*[\s\S]*?\*\//.exec(text);
  if (block) lines.push(...block[0].trim().split('\n').map((l) => l.replace(/^\s*\/?\*+\/?\s?|\s*\*+\/\s*$/g, '').trimEnd()));
  else for (const line of text.split('\n')) { if (/^\s*\/\//.test(line)) lines.push(line.replace(/^\s*\/\/\s?/, '').trimEnd()); else if (line.trim()) break; }
  const notice = lines.join('\n').trim();
  return /copyright|licen[sc]e|\(c\)|©/i.test(notice) ? notice : null;
}

/**
 * Build the notices from the files that went into the bundle.
 * Returns { text, packages: [{ name, version, license, files }], missing: [names without a licence file] }.
 */
export function collectNotices(files) {
  const byName = new Map();
  for (const f of files) {
    const p = packageOf(f);
    if (!p) continue;
    if (!byName.has(p.name)) byName.set(p.name, { ...p, sources: new Set() });
    byName.get(p.name).sources.add(p.file);
  }
  const packages = [], missing = [];
  const rule = '='.repeat(78);
  const out = [
    'THIRD-PARTY NOTICES',
    '',
    'This site contains code from the open-source packages below. Each licence text is copied,',
    'unchanged, from the licence file inside that package; the "license" line is the field of its',
    'package.json. The site\'s own code is MIT licensed. The textures, models and skies are CC0 and are',
    'listed in CREDITS.md in the source repository.',
    '',
  ];
  for (const name of [...byName.keys()].sort()) {
    const { dir, sources } = byName.get(name);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const licenceFiles = fs.readdirSync(dir).filter((f) => LICENCE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile()).sort();
    const license = typeof pkg.license === 'string' ? pkg.license : pkg.license ? JSON.stringify(pkg.license) : null;
    packages.push({ name, version: pkg.version, license, files: licenceFiles });
    if (!licenceFiles.length) { missing.push(name); continue; }
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    out.push(rule, `${name} ${pkg.version}`, `package.json "license": ${license ? `"${license}"` : '(none)'}`);
    if (pkg.homepage || repo) out.push(`source: ${pkg.homepage || repo}`);
    const note = NOTES[name]?.(pkg);
    if (note) out.push('', `Note: ${note}`);
    for (const f of licenceFiles) out.push('', `--- ${name}/${f} ---`, '', fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim());
    // bundled files that carry a notice of their own
    for (const src of [...sources].sort()) {
      let notice = null;
      try { notice = headerNotice(fs.readFileSync(src, 'utf8')); } catch { /* not a file on disk */ }
      if (notice) out.push('', `--- notice at the top of ${name}${src.slice(dir.length)} ---`, '', notice);
    }
    out.push('');
  }
  return { text: `${out.join('\n').trimEnd()}\n`, packages, missing };
}

/** Vite plugin: writes THIRD-PARTY-NOTICES.txt into the build, and fails the build when a bundled package has no licence file. */
export function thirdPartyNotices() {
  return {
    name: 'yard-third-party-notices',
    apply: 'build',
    generateBundle(options, bundle) {
      const files = new Set();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, info] of Object.entries(chunk.modules || {})) if (!info || info.renderedLength !== 0) files.add(id);
      }
      const { text, packages, missing } = collectNotices(files);
      if (missing.length) {
        this.error(`These packages are in the bundle but ship no licence file, so ${NOTICES_FILE} would be incomplete: ${missing.join(', ')}. `
          + 'Find out what their licence is and add the text before publishing a build.');
      }
      if (!packages.length) this.error(`No third-party package was found in the bundle; ${NOTICES_FILE} would be empty. (three.js should always be there.)`);
      this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: text });
      this.info?.(`${NOTICES_FILE}: ${packages.map((p) => `${p.name} ${p.version}`).join(', ')}`);
    },
  };
}
