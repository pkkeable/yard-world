// Checks a layout and explains any problem in plain words. Pure JS: used by the app and by
// `npm run validate`. It never throws: it returns what is wrong and repairs what it safely can.
//
//   const { errors, warnings, layout, skipped } = checkLayout(parsed, { pieceTypes, species })
//   skipped  -> entries that could not be used; they are kept and written back to the file untouched
//   errors   -> the layout cannot be used as it is
//   warnings -> it can be used, but something was skipped or fixed

const LISTS = ['pieces', 'beds', 'plants'];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function checkLayout(input, { pieceTypes = null, species = null } = {}) {
  const errors = [], warnings = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { errors: ['The layout must be an object with "yard", "pieces", "beds" and "plants".'], warnings, layout: null, skipped: { pieces: [], beds: [], plants: [] } };
  }
  const layout = input;
  const skipped = { pieces: [], beds: [], plants: [] };
  if (!layout.yard || typeof layout.yard !== 'object' || Array.isArray(layout.yard)) {
    return { errors: ['This does not look like a yard layout: it has no "yard" size.'], warnings, layout: null, skipped };
  }
  if (!LISTS.some((k) => Array.isArray(layout[k]))) {
    return { errors: ['This does not look like a yard layout: it has no "pieces", "beds" or "plants" list.'], warnings, layout: null, skipped };
  }
  for (const key of ['width', 'depth']) {
    if (!isNum(layout.yard[key]) || layout.yard[key] <= 0) errors.push(`yard.${key} must be a number of feet greater than 0 (it is ${JSON.stringify(layout.yard[key])}).`);
    else if (layout.yard[key] > 500) errors.push(`yard.${key} is ${layout.yard[key]} ft, which is too large. Units are feet.`);
  }
  if (!layout.site || typeof layout.site !== 'object') layout.site = {};
  const seen = new Map();
  for (const list of LISTS) {
    if (layout[list] == null) layout[list] = [];
    if (!Array.isArray(layout[list])) { errors.push(`"${list}" must be a list.`); layout[list] = []; continue; }
    const kept = [];
    const skip = (item) => { skipped[list].push(item); };
    layout[list].forEach((item, i) => {
      const where = `${list}[${i + 1}]`;
      if (!item || typeof item !== 'object' || Array.isArray(item)) { warnings.push(`${where} is not an object and was skipped.`); skip(item); return; }
      if (typeof item.id !== 'string' || !item.id) {
        const base = item.type || item.species || list.slice(0, -1);
        let n = 1; while (seen.has(`${base}-${n}`)) n++;
        item.id = `${base}-${n}`;
        warnings.push(`${where} had no "id"; it was named "${item.id}".`);
      }
      if (seen.has(item.id)) {
        let n = 2; while (seen.has(`${item.id}-${n}`)) n++;
        warnings.push(`Two things are called "${item.id}"; the second was renamed "${item.id}-${n}".`);
        item.id = `${item.id}-${n}`;
      }
      const name = `"${item.id}"`;
      if (list === 'beds') {
        if (!Array.isArray(item.points) || item.points.length < 3) { warnings.push(`Bed ${name} needs at least 3 points and is not shown (it stays in the file).`); skip(item); return; }
        const bad = item.points.findIndex((p) => !Array.isArray(p) || !isNum(p[0]) || !isNum(p[1]));
        if (bad >= 0) { warnings.push(`Bed ${name}: point ${bad + 1} is not [x, z] numbers, so the bed is not shown (it stays in the file).`); skip(item); return; }
      } else {
        if (list === 'pieces') {
          if (typeof item.type !== 'string') { warnings.push(`Piece ${name} has no "type" and is not shown (it stays in the file).`); skip(item); return; }
          if (pieceTypes && !pieceTypes.has(item.type)) warnings.push(`Piece ${name} has an unknown type "${item.type}"; it is shown as a grey block.`);
        } else {
          if (typeof item.species !== 'string') { warnings.push(`Plant ${name} has no "species" and is not shown (it stays in the file).`); skip(item); return; }
          if (species && !species.has(item.species)) warnings.push(`Plant ${name} has an unknown species "${item.species}"; a stand-in is shown.`);
        }
        for (const key of ['x', 'z', 'rot', 'width', 'depth', 'height', 'diameter', 'size']) {
          if (item[key] !== undefined && !isNum(item[key])) {
            const n = Number(item[key]);
            if (Number.isFinite(n) && item[key] !== '' && item[key] !== null) { item[key] = n; }
            else { warnings.push(`${name}: "${key}" should be a number but is ${JSON.stringify(item[key])}; it was ignored.`); delete item[key]; }
          }
        }
        for (const key of ['width', 'depth', 'height', 'diameter', 'size']) {
          if (isNum(item[key]) && item[key] <= 0) { warnings.push(`${name}: "${key}" must be greater than 0; the usual size is used.`); delete item[key]; }
        }
        const needsPosition = list === 'plants' || !(item.type === 'fence');
        if (needsPosition && (!isNum(item.x) || !isNum(item.z))) {
          warnings.push(`${name} has no x / z position; it was put at the middle of the yard.`);
          if (!isNum(item.x)) item.x = item.parent ? 0 : (layout.yard.width || 60) / 2;
          if (!isNum(item.z)) item.z = item.parent ? 0 : (layout.yard.depth || 40) / 2;
        }
      }
      seen.set(item.id, item);
      kept.push(item);
    });
    layout[list] = kept;
  }
  // parents must exist and must not loop
  for (const item of seen.values()) {
    if (item.parent === undefined) continue;
    if (!seen.has(item.parent) || item.parent === item.id) {
      warnings.push(`"${item.id}" sits on "${item.parent}", which does not exist; it now stands on its own.`);
      delete item.parent;
      continue;
    }
    let cursor = item, hops = 0;
    while (cursor && cursor.parent && hops++ < 20) cursor = seen.get(cursor.parent);
    if (hops >= 20) { warnings.push(`"${item.id}" and its parents form a loop; it now stands on its own.`); delete item.parent; }
  }
  // gentle sanity check on positions
  const w = layout.yard.width, d = layout.yard.depth;
  if (isNum(w) && isNum(d)) {
    for (const item of seen.values()) {
      if (item.parent || !isNum(item.x) || !isNum(item.z) || item.type === 'house') continue;
      if (item.x < -30 || item.x > w + 30 || item.z < -60 || item.z > d + 30) warnings.push(`"${item.id}" is far outside the yard (x ${item.x}, z ${item.z}). Units are feet.`);
    }
  }
  return { errors, warnings, layout: errors.length ? null : layout, skipped };
}
