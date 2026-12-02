// Where layouts come from.
//
// Run from the project folder (`npm run dev`): the layouts are the files in layouts/, read and
// written through the dev server's small endpoint (see vite.config.js). That works in every
// browser, Safari included, because it needs nothing but fetch.
// A built copy of the site (dist/): the layouts are read-only files next to the page.
const API = '/__yard/layouts';
const BASE = import.meta.env.BASE_URL || './';

/** Layout names are file names without ".json": lower-case letters, digits, "-" and "_". */
export const LAYOUT_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Turn what a person typed into a usable layout name ("My Yard 2" -> "my-yard-2"). Empty when nothing is left. */
export function tidyLayoutName(text) {
  return String(text || '').trim().toLowerCase().replace(/\.json$/, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 64);
}

/**
 * The layouts this copy of the app can show:
 *   { writable, default, layouts: [{ name }] }
 * writable is true when the dev server's endpoint is there, so layouts can be saved to disk.
 */
export async function listLayouts() {
  if (import.meta.env.DEV) {
    try {
      const res = await fetch(API, { cache: 'no-store' });
      if (res.ok) return { ...(await res.json()), writable: true };
    } catch { /* fall through to the static list */ }
  }
  try {
    const res = await fetch(`${BASE}layouts/index.json`, { cache: 'no-store' });
    if (res.ok) return { ...(await res.json()), writable: false };
  } catch { /* no list */ }
  return { writable: false, default: null, layouts: [] };
}

/** Read one layout as it is on disk / as shipped with the site. Resolves to the parsed JSON, or null. */
export async function fetchLayout(name) {
  if (!LAYOUT_NAME.test(name || '')) return null;
  try {
    const res = await fetch(import.meta.env.DEV ? `${API}/${name}.json` : `${BASE}layouts/${name}.json`, { cache: 'no-store' });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

/**
 * layouts/<name>.json on the dev server, made to look like the browser's own file handle where reading
 * goes (the same few methods io.js uses), so noticing outside edits and never saving over a broken
 * file work exactly as they do with a file picked through the File System Access API.
 * Writing is stricter than a browser file handle can be: there is no plain "write". Every save goes
 * through writeIfUnchanged(), and the server refuses it if the file is no longer the one the app saw.
 */
export function diskLayoutFile(name) {
  const url = `${API}/${name}.json`;
  return {
    name: `${name}.json`,
    layoutName: name,
    local: true,
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
    /** The file now. `revision` is the server's fingerprint of its content: it changes exactly when the content does. */
    async getFile() {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`could not read layouts/${name}.json (${res.status})`);
      const text = await res.text();
      return { lastModified: Number(res.headers.get('X-Modified')) || 0, revision: res.headers.get('ETag') || '', text: async () => text };
    },
    /**
     * One request that writes the file only if it is still as the app last saw it (`revision`, from
     * getFile() or from an earlier write). Nothing can slip in between the check and the write: the
     * server does both in one step.
     * Resolves to the file's new revision, or null when the file had changed and nothing was written.
     * It also serves when the page is going away: the request is sent at once and `keepalive` lets it
     * finish after the page has gone (browsers allow that up to about 64 KB).
     */
    async writeIfUnchanged(text, revision) {
      const res = await fetch(url, { method: 'PUT', body: text, keepalive: text.length < 60000, headers: { 'Content-Type': 'application/json', 'If-Match': String(revision) } });
      if (res.status === 412) return null;
      if (!res.ok) throw new Error((await res.text()) || `could not write layouts/${name}.json (${res.status})`);
      return res.headers.get('ETag') || '';
    },
  };
}

/** Write a NEW layout file. Throws (with a plain-words message) when the name is taken or the write fails. */
export async function createLayout(name, text) {
  if (!LAYOUT_NAME.test(name)) throw new Error('Use lower-case letters, digits and dashes for the name.');
  const res = await fetch(`${API}/${name}.json`, { method: 'PUT', body: text, headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' } });
  if (res.status === 409) throw new Error(`There is already a layout called "${name}".`);
  if (!res.ok) throw new Error((await res.text()) || `could not write layouts/${name}.json (${res.status})`);
}
