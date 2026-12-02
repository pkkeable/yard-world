// The catalog: everything the "Add something" panel offers, in the order it is shown.
// Piece types come from src/pieces/types/<type>.js and plants from src/plants/species/<id>.js;
// their labels and default sizes are read from those modules. To offer a new thing, add its id here.
import { pieceTypes } from './pieces/index.js';
import { speciesTypes } from './plants/index.js';

/** Groups shown in the Add panel. `pieces` are piece type ids, `plants` are species ids. */
export const CATALOG = [
  { title: 'Sitting and fire', pieces: ['adirondack_chair', 'bench', 'sun_lounger', 'dining_set', 'patio_umbrella', 'fire_bowl'] },
  { title: 'Patios and paths', pieces: ['round_patio', 'slab', 'stepping_stone'] },
  { title: 'Water', pieces: ['pool'] },
  { title: 'Structures', pieces: ['gazebo', 'pergola', 'raised_planter', 'planter_box', 'trellis'] },
  { title: 'Garden', pieces: ['boulder', 'path_light'], bed: true },
  { title: 'Trees and shrubs', plants: ['serviceberry', 'taylor_juniper', 'mugo_pine', 'shrub_green', 'shrub_flower'] },
  { title: 'Flowers and grasses', plants: ['karl_foerster_grass', 'echinacea', 'lavender', 'hosta', 'coral_bells', 'clematis'] },
  { title: 'House and fences', pieces: ['fence', 'house'], advanced: true },
];

const pretty = (id) => id.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Plain-words name for a piece type or species id. */
export function labelFor(kind, id) {
  const mod = kind === 'plant' ? speciesTypes.get(id) : pieceTypes.get(id);
  return (mod && mod.label) || pretty(id);
}

/**
 * The catalog with labels filled in:
 *   [{ title, entries: [{ kind: 'piece' | 'plant' | 'bed', id, label, available }] }]
 */
export function catalogEntries() {
  return CATALOG.map((group) => {
    const entries = [];
    for (const id of group.pieces || []) entries.push({ kind: 'piece', id, label: labelFor('piece', id), available: pieceTypes.has(id) });
    if (group.bed) entries.push({ kind: 'bed', id: 'bed', label: 'Mulch bed', available: true });
    for (const id of group.plants || []) entries.push({ kind: 'plant', id, label: labelFor('plant', id), available: speciesTypes.has(id) });
    return { title: group.title, advanced: !!group.advanced, entries };
  });
}

/** A new layout item for a catalog entry, centred on (x, z). */
export function newItem(entry, x, z) {
  if (entry.kind === 'bed') {
    const r = 3, pts = [];
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; pts.push([Math.round((x + Math.cos(a) * r * 1.4) * 2) / 2, Math.round((z + Math.sin(a) * r) * 2) / 2]); }
    return { list: 'beds', item: { id: 'bed', label: 'Mulch bed', material: 'mulch_black', edging: true, points: pts } };
  }
  if (entry.kind === 'plant') {
    const mod = speciesTypes.get(entry.id);
    return { list: 'plants', item: { id: entry.id.split('_').pop(), species: entry.id, x, z, height: mod?.defaults?.height } };
  }
  const mod = pieceTypes.get(entry.id);
  const item = { id: entry.id.replace(/_/g, '-'), type: entry.id, label: entry.label, x, z, rot: 0, ...(mod?.defaults || {}) };
  if (entry.id === 'fence') { delete item.x; delete item.z; delete item.rot; delete item.side; delete item.pastHouse; Object.assign(item, { x1: x - 4, z1: z, x2: x + 4, z2: z }); }
  return { list: 'pieces', item };
}

/** "14 ft across", "16 × 22 ft", "9 ft tall" — a short size for labels. */
export function sizeText(item, list) {
  const f = (n) => String(Math.round(n * 10) / 10);
  if (list === 'plants') { const h = item.height ?? speciesTypes.get(item.species)?.defaults?.height; return h ? `${f(h)} ft tall` : ''; }
  if (list === 'beds') return '';
  const mod = pieceTypes.get(item.type);
  const p = { ...(mod?.defaults || {}), ...item };
  if (p.diameter) return `${f(p.diameter)} ft across`;
  if (p.size) return `${f(p.size)} ft across`;
  if (p.width && p.depth) return `${f(p.width)} × ${f(p.depth)} ft`;
  if (p.width && p.height) return `${f(p.width)} ft wide, ${f(p.height)} ft tall`;
  if (p.width) return `${f(p.width)} ft wide`;
  if (p.height) return `${f(p.height)} ft tall`;
  return '';
}
