// Writes public/yard.schema.json (JSON Schema, draft 2020-12) for the layout files in layouts/.
// Run after adding a piece type or species: node scripts/make-schema.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const typesDir = path.join(ROOT, 'src/pieces/types'), speciesDir = path.join(ROOT, 'src/plants/species');
const pieceTypes = fs.readdirSync(typesDir).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)).sort();
const species = fs.readdirSync(speciesDir).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)).sort();

const ft = (description, extra = {}) => ({ type: 'number', description: `${description} (feet)`, ...extra });
const est = {
  description: 'Marks estimated numbers: true = all of this item; a list = only those fields. Remove when measured.',
  oneOf: [{ type: 'boolean' }, { type: 'array', items: { type: 'string' } }],
};
const common = {
  id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$', description: 'Unique name, lower case with dashes' },
  label: { type: 'string', description: 'Plain-words name shown in the app' },
  x: ft('Centre, measured from the left fence toward the right (or from the parent\'s centre when "parent" is set)'),
  z: ft('Centre, measured from the house back wall toward the back fence (or from the parent\'s centre)'),
  rot: { type: 'number', description: 'Turn in degrees, counter-clockwise seen from above; 0 faces the back fence' },
  parent: { type: 'string', description: 'Id of the thing this sits on; x, z and rot are then relative to it' },
  locked: { type: 'boolean', description: 'true = cannot be dragged in the app' },
  est,
};

// per-type fields (everything optional; defaults come from the type module)
const T = {
  house: { width: ft('Width of the main back wall'), depth: ft('Front-to-back depth of the house'), wallHeight: ft('Height of the walls to the eaves'), roofPitch: { type: 'number', description: 'Roof rise per foot of run (0.5 = 6 in 12)' }, eave: ft('Roof overhang'), sidingColor: { type: 'string' }, trimColor: { type: 'string' }, roofColor: { type: 'string' },
    bumpOut: { type: 'object', description: 'Gabled bump-out on the back wall. x is in yard coordinates.', properties: { x: ft('Centre'), width: ft('Width'), projection: ft('How far it sticks out toward the yard') } },
    openings: { type: 'array', items: { type: 'object', required: ['kind', 'x'], properties: { kind: { enum: ['window', 'sliding_door', 'door'] }, x: ft('Centre, yard coordinates'), width: ft('Width'), height: ft('Height'), sill: ft('Height of the bottom edge above the ground') } } } },
  fence: { side: { enum: ['left', 'right', 'back'], description: 'Which side of the yard' }, x1: ft('Start x'), z1: ft('Start z'), x2: ft('End x'), z2: ft('End z'), style: { enum: ['white_vinyl', 'cedar_slat', 'mural_wall'] }, height: ft('Height'), pastHouse: ft('How far the side fence continues beside the house') },
  slab: { width: ft('Width (along x before turning)'), depth: ft('Depth'), height: ft('Top above the lawn'), material: { type: 'string', description: 'Material name, see src/engine/materials.js' } },
  gazebo: { width: ft('Post-to-post width'), depth: ft('Post-to-post depth'), roofOverhang: ft('Roof beyond the posts'), postHeight: ft('Height to the beams'), roofRise: ft('Height of the roof above the beams') },
  bench: { width: ft('Length of the seat') },
  planter_box: { width: ft('Width'), depth: ft('Depth'), height: ft('Height'), flowers: { type: 'string', description: 'Flower colour: yellow, red, purple, white or pink' } },
  round_patio: { diameter: ft('Diameter'), gravelBorder: ft('Width of the gravel ring around the stones'), seed: { type: 'integer', description: 'Change to get a different stone pattern' } },
  fire_bowl: { diameter: ft('Diameter'), height: ft('Height') },
  adirondack_chair: { color: { type: 'string', description: 'Optional paint colour, e.g. "#2f5d50"' } },
  stepping_stone: { width: ft('Length'), depth: ft('Width'), seed: { type: 'integer', description: 'Change for a different stone shape' } },
  raised_planter: { width: ft('Length'), depth: ft('Width'), height: ft('Height') },
  trellis: { width: ft('Width'), height: ft('Height') },
  boulder: { size: ft('Largest width'), variant: { enum: ['a', 'b', 'c'] } },
  path_light: {},
  pergola: { width: ft('Post-to-post width'), depth: ft('Post-to-post depth'), height: ft('Headroom under the beams'), overhang: ft('How far the rafters reach past the posts'), color: { type: 'string', description: 'Optional paint or stain colour, e.g. "#2b2d30"; leave out for bare cedar' } },
  sun_lounger: { color: { type: 'string', description: 'Cushion colour, e.g. "#e9e6df"' } },
  dining_set: { seats: { enum: [4, 6, 8], description: 'Number of chairs' }, color: { type: 'string', description: 'Optional paint colour; leave out for bare wood' } },
  patio_umbrella: { diameter: ft('Width of the canopy'), height: ft('Height to the top'), color: { type: 'string', description: 'Canopy colour, e.g. "#e9e6df"' } },
  pool: { width: ft('Length of the water'), depth: ft('Width of the water'), waterDepth: ft('Depth of the water'), corner: ft('Radius of the rounded corners (0 = square)'), coping: ft('Width of the coping stones round the edge'), deck: ft('Width of the paved deck round the coping (0 = none)'), deckMaterial: { type: 'string', description: 'Material name for the deck, see src/engine/materials.js' }, steps: { type: 'boolean', description: 'Entry steps at the left end' } },
};

const pieceSchema = {
  type: 'object',
  required: ['id', 'type'],
  properties: { ...common, type: { enum: pieceTypes, description: 'Piece type: one module in src/pieces/types/' } },
  allOf: pieceTypes.filter((t) => T[t]).map((t) => ({ if: { properties: { type: { const: t } } }, then: { properties: T[t] } })),
};

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'yard.schema.json',
  title: 'Backyard layout',
  description: 'The whole yard. Units are feet. x: left fence -> right; z: house back wall -> back fence; y up. See AGENTS.md.',
  type: 'object',
  required: ['yard', 'pieces', 'beds', 'plants'],
  properties: {
    _about: { type: 'array', items: { type: 'string' }, description: 'Notes for people; ignored by the app' },
    version: { type: 'integer' },
    units: { const: 'feet' },
    yard: { type: 'object', required: ['width', 'depth'], properties: { width: ft('Left fence to right fence', { exclusiveMinimum: 0 }), depth: ft('House back wall to back fence', { exclusiveMinimum: 0 }), ground: { type: 'string' }, est } },
    site: { type: 'object', properties: {
      northToward: { enum: ['house', 'right', 'back', 'left'], description: 'Which way north is' },
      northOffsetDeg: { type: 'number', description: 'Fine turn of north, degrees clockwise seen from above' },
      latitude: { type: 'number' }, month: { type: 'integer', minimum: 1, maximum: 12 }, day: { type: 'integer', minimum: 1, maximum: 31 },
      time: { type: 'number', description: 'Clock time the app opens at, hours (14.5 = 2:30 pm)' },
      solarNoon: { type: 'number', description: 'Clock time when the sun is highest (about 13 in summer)' }, est } },
    pieces: { type: 'array', items: pieceSchema },
    beds: { type: 'array', items: { type: 'object', required: ['id', 'points'], properties: {
      id: common.id, label: common.label, est,
      material: { type: 'string', description: 'Ground material, normally mulch_black' },
      edging: { type: 'boolean', description: 'Draw an edging strip along the curved edges' },
      points: { type: 'array', minItems: 3, description: 'Closed outline. [x, z] = smooth curve through the point; [x, z, "corner"] = sharp corner (straight between two corners).',
        items: { type: 'array', minItems: 2, maxItems: 3, prefixItems: [{ type: 'number' }, { type: 'number' }, { const: 'corner' }] } } } } },
    plants: { type: 'array', items: { type: 'object', required: ['id', 'species'], properties: {
      ...common, species: { enum: species, description: 'Plant species: one module in src/plants/species/' },
      height: ft('Height of this plant'), width: ft('Spread (optional; otherwise in proportion to the height)') } } },
  },
};
fs.writeFileSync(path.join(ROOT, 'public/yard.schema.json'), JSON.stringify(schema, null, 2) + '\n');
console.log(`Wrote public/yard.schema.json: ${pieceTypes.length} piece types, ${species.length} species`);
