// Registry of piece types. Every file in ./types is one piece type and registers itself here
// just by existing: add src/pieces/types/<type>.js and "type": "<type>" works in a layout.
// See AGENTS.md ("Add a new piece type") for the module contract.
const loaders = import.meta.glob('./types/*.js');

/** type name -> module */
export const pieceTypes = new Map();
/** type name -> error message, for modules that failed to load */
export const pieceErrors = new Map();

export async function loadPieceTypes() {
  await Promise.all(Object.entries(loaders).map(async ([path, load]) => {
    const name = path.replace(/^.*\/|\.js$/g, '');
    try {
      const mod = (await load()).default;
      if (!mod || !mod.type) throw new Error('module has no default export with a "type"');
      pieceTypes.set(mod.type, mod);
    } catch (err) {
      pieceErrors.set(name, String(err && err.message ? err.message : err));
      console.error(`Piece type "${name}" failed to load:`, err);
    }
  }));
  return pieceTypes;
}

/** The piece with the type's default values filled in. Never changes the original. */
export function withDefaults(piece) {
  const mod = pieceTypes.get(piece.type);
  const p = mod && mod.defaults ? { ...mod.defaults, ...piece } : { ...piece };
  // keep sizes inside each field's sensible range, whatever the file says (a 300 ft patio would freeze the page)
  for (const f of (mod && mod.fields) || []) {
    const v = p[f.key];
    if (typeof v !== 'number') continue;
    if (typeof f.max === 'number' && v > f.max * 2) p[f.key] = f.max * 2;
    else if (typeof f.min === 'number' && v < f.min / 2) p[f.key] = f.min / 2;
  }
  return p;
}

/**
 * How high above the lawn the thing an item stands on is: 0 on the ground, otherwise the top of its
 * "parent" (a deck's boards, a patio's paving, the soil in a raised planter), following the parent
 * chain, so a chair on a platform on a deck is lifted by both. A parent type says where its top is
 * with `surfaceHeight(p)`; a type without one (a trellis, a pergola, a bench) does not lift anything.
 * The world applies this to every piece and plant: piece modules must not add it themselves.
 * `byId` is a Map of every item by id.
 */
export function baseHeightOf(item, byId, depth = 0) {
  if (!item || !item.parent || depth > 8) return 0;
  const parent = byId.get(item.parent);
  if (!parent || parent === item) return 0;
  const mod = pieceTypes.get(parent.type);
  let top = 0;
  if (mod && mod.surfaceHeight) {
    try { top = Number(mod.surfaceHeight(withDefaults(parent))) || 0; } catch (err) { console.warn(`surfaceHeight(${parent.id})`, err); }
  }
  return baseHeightOf(parent, byId, depth + 1) + top;
}

/** Ground outline of a piece in its own local frame. yard = layout.yard. */
export function pieceFootprint(piece, yard) {
  const mod = pieceTypes.get(piece.type);
  const p = withDefaults(piece);
  if (mod && mod.footprint) {
    try { return mod.footprint(p, yard); } catch (err) { console.warn(`footprint(${piece.id})`, err); }
  }
  if (p.diameter) return { kind: 'circle', radius: p.diameter / 2 };
  if (p.size) return { kind: 'circle', radius: p.size / 2 };
  return { kind: 'rect', width: p.width ?? 2, depth: p.depth ?? 2 };
}
