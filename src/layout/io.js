// Opening and saving the layout file.
//
// Run from the project folder (`npm run dev`), any browser: the layout is a file in layouts/, reached
// through the dev server (see localfile.js). Every edit is saved back to it automatically, and the
// file is re-read when something else (a text editor, a coding agent) changes it on disk.
// Chrome, optionally, and on a built copy of the site (File System Access API): the person picks any
// layout file once; the app remembers it and treats it the same way.
// Safari on a built copy of the site: "Open" uploads a file and "Save" downloads one.
// When no file is connected, a working copy is kept in the browser's storage so nothing is lost.
// The hosted demo (hooks.demo, see ../demo.js): no file is ever connected and nothing is stored; "Save" is a download.
//
// Rules that protect the person's file:
//   - A file is only adopted after it has been read and checked. A file with a mistake in it is never
//     saved over by autosave; only an explicit "Save layout" replaces it.
//   - A save never replaces something the app has not seen: if something else changed the file, that
//     change is loaded (Undo brings the in-app version back) instead of being overwritten. For a file
//     in layouts/ the server checks this in the same step as the write, so nothing can slip in between.
//     A file picked in the browser is read again just before each write and its content compared, the
//     closest a browser allows (see _write).
//   - A save that is waiting (edits are written 700 ms after the last one) is dropped whenever the app
//     gets in step with a file some other way: an outside change is loaded, the file turns out to be
//     broken, another file is opened. It can then never go out over something it was not meant for.
//   - Anything in the file the app could not use (a skipped item) is written back untouched.
import { serializeLayout, parseLayout } from './serialize.js';

const DB = 'yard-world', STORE = 'handles', KEY = 'layout-file', WORKING = 'yard.working.v1', WORKING_AT = 'yard.working.at';
// store.load() sources that are not the person changing something (so nothing needs saving)
const QUIET_SOURCES = new Set(['load', 'startup', 'open', 'disk', 'cancel']);
// What tells one state of a file from the next: a fingerprint of the content where the dev server
// gives one (layouts/ files), otherwise the modification time (files picked in the browser).
const revisionOf = (file) => file.revision ?? file.lastModified;

function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { open.result.close(); resolve(req ? req.result : undefined); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}

export class LayoutFile {
  /**
   * @param {import('./store.js').Store} store
   * @param {{ check: (parsed) => { errors, warnings, layout, skipped }, onStatus?: (status) => void,
   *           onMessage?: (text, kind) => void, persist?: boolean, layoutName?: string }} hooks
   *   persist: false keeps this visit out of the browser's working copy (the layout is on disk, or ?readonly=1).
   *   layoutName: which shipped layout this is; each one has its own working copy in the browser.
   *   demo: true on the hosted demo: no file pickers, no working copy, saving is a download.
   */
  constructor(store, hooks) {
    this.store = store;
    this.hooks = hooks;
    this.demo = hooks.demo === true;
    this.persist = hooks.persist !== false && !this.demo;
    this.layoutName = hooks.layoutName || null;
    this._workingKey = this.layoutName ? `${WORKING}:${this.layoutName}` : WORKING;
    this._workingAtKey = this.layoutName ? `${WORKING_AT}:${this.layoutName}` : WORKING_AT;
    this.supported = !this.demo && typeof window.showOpenFilePicker === 'function';
    this.handle = null;          // FileSystemFileHandle when a file is connected
    this.fileName = null;
    this.state = 'none';         // none | saved | saving | unsaved | needs-permission | error | downloaded
    this.problem = '';
    this._lastText = null;       // what we last read from or wrote to the file
    this._lastRevision = 0;      // the file's revision (see revisionOf) when we last read or wrote it
    this._blocked = false;       // the file on disk has a mistake: do not autosave over it
    this._busy = false;          // an open / save / sync is in progress: leave the file alone
    this._timer = 0;
    this._writing = false;
    this._poll = 0;
    store.on((evt) => {
      if (evt.transient) return;
      if (evt.kind === 'load' && QUIET_SOURCES.has(evt.source)) return;
      this._changed();
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this._flush(); else this._checkDisk(); });
    window.addEventListener('pagehide', () => this._flush());
    window.addEventListener('focus', () => this._checkDisk());
  }

  /** Drop the save that is waiting, if there is one. */
  _cancelPending() { clearTimeout(this._timer); this._timer = 0; }
  _set(state, problem = '') { this.state = state; this.problem = problem; this.hooks.onStatus?.(this.status()); }
  _text() { return serializeLayout(this.store.layout, this.store.skipped); }

  /** Plain-words status for the toolbar. */
  status() {
    const name = this.fileName || (this.demo && this.layoutName ? `${this.layoutName}.json` : 'yard.json');
    if (this.demo) {
      if (this.state === 'downloaded') return { state: 'saved', text: `Downloaded ${name} (look in your Downloads folder)`, name };
      return { state: this.state === 'unsaved' ? 'unsaved' : 'none', text: 'Demo: changes are not saved. Download the layout to keep it.', name };
    }
    switch (this.state) {
      case 'saved': return { state: 'saved', text: this.local ? `Saved to layouts/${name}` : `Saved to ${name}`, name };
      case 'saving': return { state: 'saving', text: `Saving to ${name}…`, name };
      case 'unsaved': return { state: 'unsaved', text: this.handle ? `Changes not yet saved to ${name}` : this.persist ? 'Changes are kept in this browser only. Click “Save layout” to put them in a file.' : 'Changes are not saved: this page is only for looking.', name };
      case 'needs-permission': return { state: 'needs-permission', text: `Click “Reconnect ${name}” to keep saving to your file`, name };
      case 'error': return { state: 'error', text: this.problem || 'The file could not be saved', name };
      case 'downloaded': return { state: 'saved', text: `Downloaded ${name} (look in your Downloads folder)`, name };
      default: return { state: 'none', text: this.persist ? 'This is the starting layout. Changes you make are kept in this browser.' : 'This page is only for looking: changes you make are not saved.', name };
    }
  }

  // ---------------------------------------------------------------- the working copy in the browser
  /** The working copy kept in this browser: { layout, skipped } or null. */
  workingCopy() {
    if (!this.persist) return null;
    try {
      const raw = localStorage.getItem(this._workingKey);
      if (!raw) return null;
      const result = this.hooks.check(parseLayout(raw));
      return result.layout ? result : null;
    } catch { return null; }
  }
  _workingAt() { if (!this.persist) return 0; try { return Number(localStorage.getItem(this._workingAtKey)) || 0; } catch { return 0; } }
  _saveWorking() {
    if (!this.persist) return;
    try { localStorage.setItem(this._workingKey, this._text()); localStorage.setItem(this._workingAtKey, String(Date.now())); } catch { /* storage full or blocked */ }
  }
  /** Throw away the working copy (the next visit starts from the layout shipped with the site). */
  clearWorking() { try { localStorage.removeItem(this._workingKey); localStorage.removeItem(this._workingAtKey); } catch { /* nothing stored */ } }

  // ---------------------------------------------------------------- start-up and reconnecting
  /**
   * Try to pick up the file chosen on an earlier visit.
   * Returns 'loaded' (in step with the file), 'needs-permission' (the browser wants a click first) or 'none'.
   */
  async restore() {
    if (!this.supported) return 'none';
    try {
      const handle = await idb('readonly', (s) => s.get(KEY));
      if (!handle) return 'none';
      this.handle = handle;
      this.fileName = handle.name;
      const perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') return (await this._sync()) ? 'loaded' : 'none';
      this._set('needs-permission');
      return 'needs-permission';
    } catch (err) {
      console.warn('Could not restore the layout file', err);
      return 'none';
    }
  }

  /**
   * Use a layout file in the project's layouts/ folder (the app is running with `npm run dev`).
   * No file picker and nothing to remember: that file is simply the layout.
   */
  async useLocal(handle) {
    this.handle = handle;
    this.fileName = handle.name;
    this.local = true;
    this._cancelPending();
    try { return await this._sync(); } catch (err) { this._set('error', `Could not read ${this.fileName}: ${err.message}`); return false; }
  }

  /** Ask the browser to let us use the remembered file again (needs a click), then get in step with it. */
  async reconnect() {
    if (!this.handle) return false;
    try {
      const perm = await this.handle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { this._set('needs-permission'); return false; }
      return await this._sync();
    } catch (err) { this._set('error', `Could not open ${this.fileName}: ${err.message}`); return false; }
  }

  /**
   * Get the app and the connected file in step. Whichever changed last wins:
   * a newer file is loaded (Undo goes back); newer changes made here are written to the file.
   */
  async _sync() {
    this._busy = true;
    this._cancelPending(); // whatever was waiting is settled here: either the file is loaded or the layout is written
    try {
      const file = await this.handle.getFile();
      const text = await file.text();
      this._lastRevision = revisionOf(file);
      if (text === this._text()) {
        this._lastText = text; this._blocked = false;
        this._set('saved'); this._startPolling();
        return true;
      }
      if (file.lastModified >= this._workingAt()) return this._fromDisk(text, 'disk', true);
      // changes made here are newer than the file
      this._lastText = text;
      this._startPolling();
      return await this._write({ force: true });
    } finally { this._busy = false; }
  }

  // ---------------------------------------------------------------- open
  /** Let the person choose a layout file. Returns true when a layout was loaded. */
  async open() {
    if (!this.supported) return this._openByUpload();
    let handle;
    try {
      [handle] = await window.showOpenFilePicker({ id: 'yard-layout', types: [{ description: 'Yard layout', accept: { 'application/json': ['.json'] } }] });
    } catch (err) { if (err.name === 'AbortError') return false; throw err; }
    this._busy = true;
    try {
      // read and check first; the file only becomes "the" file when it is a usable layout
      const file = await handle.getFile();
      const text = await file.text();
      const result = this._check(text, handle.name);
      if (!result) return false;
      try { await handle.requestPermission?.({ mode: 'readwrite' }); } catch { /* read-only is still useful */ }
      // An edit made a moment ago that is still waiting to be saved belongs to the file it was made in:
      // write it there now, before that file is let go. (If that file changed outside, the usual rule applies.)
      if (this._timer && this.handle) { this._cancelPending(); await this._write(); }
      this._cancelPending();
      this.handle = handle;
      this.fileName = handle.name;
      this.local = false; // from here on the picked file is the layout, not the one in layouts/
      this._lastRevision = revisionOf(file);
      try { await idb('readwrite', (s) => s.put(handle, KEY)); } catch (err) { console.warn('Could not remember the file', err); }
      this._adopt(text, result, 'open');
      return true;
    } finally { this._busy = false; }
  }

  _openByUpload() {
    // a dialog still waiting from an earlier click is answered first (browsers do not always say it was closed)
    this._cancelUpload?.();
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = '.json,application/json';
      let done = false;
      const answer = (value) => { if (done) return; done = true; if (this._cancelUpload === cancel) this._cancelUpload = null; resolve(value); };
      const cancel = () => answer(false);
      this._cancelUpload = cancel;
      // the dialog was closed without choosing a file
      input.addEventListener('cancel', cancel);
      input.onchange = async () => {
        const file = input.files && input.files[0];
        if (!file || done) return answer(false);
        try {
          const text = await file.text();
          const result = this._check(text, file.name);
          if (!result || done) return answer(false);
          this.fileName = file.name;
          this._adopt(text, result, 'open');
          answer(true);
        } catch (err) {
          this.hooks.onMessage?.(`${file.name} could not be read: ${err.message} Nothing was changed.`, 'error');
          answer(false);
        }
      };
      input.click();
    });
  }

  /** Parse and check text. Returns the check result, or null after telling the person what is wrong. */
  _check(text, name) {
    let parsed;
    try { parsed = parseLayout(text); } catch (err) { this.hooks.onMessage?.(`${name}: ${err.message} Nothing was changed.`, 'error'); return null; }
    const result = this.hooks.check(parsed);
    if (result.errors.length || !result.layout) { this.hooks.onMessage?.(`${name} cannot be used: ${result.errors[0]} Nothing was changed.`, 'error'); return null; }
    return result;
  }

  /** Make a checked layout the current one. */
  _adopt(text, result, source, note = '') {
    this._cancelPending(); // a save that was waiting was for the layout this one replaces
    this._lastText = text;
    this._blocked = false;
    this.store.load(result.layout, { undoable: true, source, skipped: result.skipped });
    this._saveWorking();
    this._set(this.handle ? 'saved' : 'unsaved');
    const w = result.warnings;
    const warn = w.length ? ` Note: ${w[0]}${w.length > 1 ? ` (and ${w.length - 1} more)` : ''}` : '';
    if (note || warn) this.hooks.onMessage?.((note + warn).trim(), w.length ? 'warn' : 'info', w);
    this._startPolling();
  }

  /** The connected file changed outside the app (or differs at start-up): load it if it is usable. */
  _fromDisk(text, source = 'disk', quiet = false) {
    this._lastText = text; // remember it either way, so the same content is not reported twice
    let parsed, result = null, problem = '';
    try { parsed = parseLayout(text); result = this.hooks.check(parsed); if (result.errors.length) problem = result.errors[0]; }
    catch (err) { problem = err.message; }
    if (problem || !result || !result.layout) {
      this._blocked = true;
      this._cancelPending(); // a save that was waiting must not go out over the broken file
      const msg = `${this.fileName} has a mistake in it, so the yard was not updated and nothing is being saved over the file. ${problem}`;
      this._set('error', `${this.fileName} has a mistake in it. Fix the file, or click “Save layout” to replace it with what you see here.`);
      this.hooks.onMessage?.(msg, 'error');
      return false;
    }
    this._adopt(text, result, source, quiet ? '' : `${this.fileName} was changed outside the app, so the yard was updated. (Undo brings the old one back.)`);
    return true;
  }

  // ---------------------------------------------------------------- save
  _changed() {
    this._saveWorking();
    if (!this.handle) { this._set('unsaved'); return; }
    if (this.state === 'needs-permission') return;
    if (this._blocked) { this._set('error', `${this.fileName} has a mistake in it, so your changes are ${this.persist ? 'only kept in this browser' : 'not being saved'}. Click “Save layout” to replace the file.`); return; }
    this._set('unsaved');
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { this._timer = 0; this._write(); }, 700);
  }

  /** Save now if a save is waiting (the tab is being hidden or closed). */
  _flush() {
    if (!this._timer) return;
    this._cancelPending();
    const handle = this.handle;
    // nothing is sent over a file with a mistake in it, or to a file the browser wants a click for first
    if (!handle || this._blocked || this.state === 'needs-permission') return;
    if (handle.writeIfUnchanged && !this._writing) {
      // A closing page cannot wait for anything. A layouts/ file gets ONE request, sent now, which the
      // server only carries out if the file is still as we last saw it.
      const text = this._text(), revision = this.store.revision;
      this._writing = true;
      handle.writeIfUnchanged(text, this._lastRevision).then((written) => {
        this._writing = false;
        if (written === null) return this._write(); // something else changed the file: the careful way sorts it out
        this._lastText = text; this._lastRevision = written;
        this._set(this.store.revision === revision ? 'saved' : 'unsaved');
        return true;
      }).catch((err) => { this._writing = false; this._set('error', `Could not save to ${this.fileName}: ${err.message}`); });
      return;
    }
    this._write();
  }

  /** "Save layout": write to the connected file, or ask where to save, or download. */
  async save() {
    if (this.handle) {
      if (this.state === 'needs-permission') return this.reconnect();
      // An explicit Save replaces a file that has a mistake in it; otherwise the usual checks apply.
      // The file stays protected until that write has worked (_write lifts it), so a Save that fails
      // does not leave autosave free to try again by itself.
      return this._write({ force: this._blocked });
    }
    if (!this.supported) return this._download();
    let handle;
    try {
      handle = await window.showSaveFilePicker({ id: 'yard-layout', suggestedName: 'yard.json', types: [{ description: 'Yard layout', accept: { 'application/json': ['.json'] } }] });
    } catch (err) { if (err.name === 'AbortError') return false; throw err; }
    this._busy = true;
    try {
      this.handle = handle;
      this.fileName = handle.name;
      try { await idb('readwrite', (s) => s.put(handle, KEY)); } catch (err) { console.warn('Could not remember the file', err); }
      const ok = await this._write({ force: true }); // the person just chose to put the layout in this file
      this._startPolling();
      return ok;
    } finally { this._busy = false; }
  }

  /** Save a copy through the browser's download (works everywhere). */
  download() {
    const blob = new Blob([this._text()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = this.status().name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    this._set('downloaded');
    return true;
  }
  _download() { return this.download(); }

  /**
   * Write the layout to the connected file, unless something else changed the file since we last read
   * or wrote it: then that change is loaded instead of overwritten.
   * `force` replaces the file even though the app is not in step with it (an explicit "Save layout" over
   * a file with a mistake in it; changes made here that are newer than the file). For a layouts/ file
   * even that only replaces the version the app last saw, never one that appeared since.
   *
   * A file picked in the browser (File System Access API) has no "write only if unchanged". The file is
   * read again here and its CONTENT compared with what the app last saw (not just its modification
   * time, which some disks keep to the second and some programs put back). A layout is a few tens of
   * kilobytes, so that costs nothing. What remains is the moment between this read and the write
   * below: a browser offers no way to close it. The layouts/ path has no such moment.
   */
  async _write({ force = false } = {}) {
    if (!this.handle) return false;
    // a file with a mistake in it is only ever replaced on purpose ("Save layout" passes force)
    if (this._blocked && !force) return false;
    if (this._writing) { clearTimeout(this._timer); this._timer = setTimeout(() => { this._timer = 0; this._write({ force }); }, 300); return false; }
    this._writing = true;
    try {
      const perm = await this.handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { this._set('needs-permission'); return false; }
      if (!force && !this.handle.writeIfUnchanged) {
        const file = await this.handle.getFile();
        const onDisk = await file.text();
        this._lastRevision = revisionOf(file);
        if (onDisk !== this._lastText) return this._fromDisk(onDisk);
      }
      const revision = this.store.revision;
      const text = this._text();
      this._set('saving');
      if (this.handle.writeIfUnchanged) {
        // a layouts/ file: the check and the write are one step on the server
        let written = await this.handle.writeIfUnchanged(text, this._lastRevision);
        if (written === null) {
          // The file is not the one we last saw. Look at what is there now.
          const file = await this.handle.getFile();
          const onDisk = await file.text();
          this._lastRevision = revisionOf(file);
          if (onDisk === text) written = this._lastRevision;                  // it already says what we wanted to write
          else if (onDisk !== this._lastText) return this._fromDisk(onDisk);  // changed outside: that change wins
          else written = await this.handle.writeIfUnchanged(text, this._lastRevision); // same content as we knew: try once more
          if (written === null) throw new Error('the file keeps changing; nothing was written');
        }
        this._lastRevision = written;
      } else {
        const w = await this.handle.createWritable();
        await w.write(text);
        await w.close();
        this._lastRevision = revisionOf(await this.handle.getFile());
      }
      this._lastText = text;
      this._blocked = false;
      this._set(this.store.revision === revision ? 'saved' : 'unsaved');
      return true;
    } catch (err) {
      this._set('error', `Could not save to ${this.fileName}: ${err.message}`);
      return false;
    } finally { this._writing = false; }
  }

  // ---------------------------------------------------------------- noticing outside edits
  _startPolling() {
    if (!this.handle || this._poll) return;
    this._poll = setInterval(() => this._checkDisk(), 1500);
  }

  async _checkDisk() {
    if (!this.handle || this._writing || this._busy || this._checking || document.hidden) return;
    if (this.state === 'needs-permission' || this.state === 'saving') return;
    this._checking = true;
    try {
      if ((await this.handle.queryPermission({ mode: 'read' })) !== 'granted') return;
      const file = await this.handle.getFile();
      // a content fingerprint (layouts/ files) settles it; a modification time alone does not, so a
      // picked file's content is compared every time
      if (file.revision !== undefined && file.revision === this._lastRevision) return;
      const text = await file.text();
      if (text === this._lastText) { if (!this._writing && !this._busy) this._lastRevision = revisionOf(file); return; }
      // A save started while we were reading: leave it to that save. The revision is NOT taken over
      // here, so the save cannot mistake this unseen version of the file for one the app has loaded.
      if (this._writing || this._busy) return;
      this._lastRevision = revisionOf(file);
      this._fromDisk(text);
    } catch (err) {
      console.warn('Could not check the layout file', err);
    } finally { this._checking = false; }
  }}
