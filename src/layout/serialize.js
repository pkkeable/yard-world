// Turns a layout object into the text of a layout file (layouts/<name>.json).
// Format rule: every piece, bed and plant sits on ONE line, so a person or an AI
// can change one thing by editing one line. Pure JS (no DOM) so Node scripts can use it too.

/** Round to 2 decimals so the file never fills up with 12.300000000001. */
export const round2 = (n) => Math.round(n * 100) / 100;

/** Compact single-line JSON with spaces: { "id": "bench", "x": 23 } */
export function inline(v) {
  if (Array.isArray(v)) return '[' + v.map(inline).join(', ') + ']';
  if (v && typeof v === 'object') {
    const parts = Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => JSON.stringify(k) + ': ' + inline(x));
    return parts.length ? '{ ' + parts.join(', ') + ' }' : '{}';
  }
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0'; // rounding happens when the app changes a value, never on save
  return JSON.stringify(v);
}

/**
 * Layout object -> pretty text. Keys keep their order; lists are one entry per line.
 * `skipped` ({ pieces: [...], beds: [...], plants: [...] }) are entries the app could not use when it
 * read the file; they are written back untouched so a typo never costs the person a line of their file.
 */
export function serializeLayout(layout, skipped = null) {
  const keys = Object.keys(layout);
  const lines = ['{'];
  keys.forEach((k, i) => {
    const extra = skipped && Array.isArray(skipped[k]) ? skipped[k] : null;
    const v = extra && extra.length && Array.isArray(layout[k]) ? [...layout[k], ...extra] : layout[k];
    const comma = i < keys.length - 1 ? ',' : '';
    if (Array.isArray(v)) {
      if (v.length === 0) {
        lines.push(`  ${JSON.stringify(k)}: []${comma}`);
      } else {
        lines.push(`  ${JSON.stringify(k)}: [`);
        v.forEach((item, j) => lines.push('    ' + inline(item) + (j < v.length - 1 ? ',' : '')));
        lines.push(`  ]${comma}`);
      }
    } else {
      lines.push(`  ${JSON.stringify(k)}: ${inline(v)}${comma}`);
    }
  });
  lines.push('}');
  return lines.join('\n') + '\n';
}

/** Text -> layout object. Throws an Error with a plain-words message when the text is not valid JSON. */
export function parseLayout(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    const m = /position (\d+)/.exec(String(err.message));
    let where = '';
    if (m) {
      const pos = Number(m[1]);
      const line = text.slice(0, pos).split('\n').length;
      where = ` (near line ${line})`;
    }
    throw new Error(`The layout file is not valid JSON${where}: ${err.message}`);
  }
}
