// Checks the layouts against public/yard.schema.json and the app's own rules.
//   npm run validate                        every file in layouts/
//   npm run validate -- path/to/yard.json   one file anywhere
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { checkLayout } from '../src/layout/validate.js';
import { parseLayout } from '../src/layout/serialize.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(ROOT, 'layouts');
const files = process.argv.length > 2 ? process.argv.slice(2).map((f) => path.resolve(f)) : fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f));
if (!files.length) { console.error('✗ There are no layouts in layouts/.'); process.exit(1); }
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/yard.schema.json'), 'utf8'));
const names = (d) => new Set(fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)));
const pieceTypes = names('src/pieces/types'), species = names('src/plants/species');
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
let bad = 0;
for (const file of files) {
  const rel = path.relative(ROOT, file);
  let layout;
  try { layout = parseLayout(fs.readFileSync(file, 'utf8')); } catch (err) { console.error(`✗ ${rel}: ${err.message}`); bad++; continue; }
  const schemaErrors = validate(layout) ? [] : validate.errors.map((e) => `${e.instancePath || '(top)'} ${e.message}${e.params && e.params.allowedValues ? ': ' + e.params.allowedValues.join(', ') : ''}`);
  const { errors, warnings } = checkLayout(JSON.parse(JSON.stringify(layout)), { pieceTypes, species });
  for (const e of [...schemaErrors, ...errors]) console.error(`✗ ${rel}: ${e}`);
  for (const w of warnings) console.warn(`! ${rel}: ${w}`);
  const n = (k) => (Array.isArray(layout[k]) ? layout[k].length : 0);
  if (schemaErrors.length || errors.length) { console.error(`  ${rel} has ${schemaErrors.length + errors.length} problem(s).`); bad++; }
  else console.log(`✓ ${rel} is valid: ${n('pieces')} pieces, ${n('beds')} beds, ${n('plants')} plants${warnings.length ? `, ${warnings.length} note(s)` : ''}.`);
}
process.exit(bad ? 1 : 0);
