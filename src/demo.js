// The hosted demo (`npm run build:demo`, which is `vite build --mode demo`).
//
// A static host has nowhere to save to, so the demo build shows the sample yard and keeps every change
// in the tab: "Save layout" becomes "Download layout", "Open layout" takes a file by upload, and a line
// on screen says that changes are not saved. Nothing is kept in the browser's storage either: a reload
// is the sample yard again.
//
// The files that would otherwise pull in the code that talks to the layouts endpoint (main.js,
// ui/editpanel.js) test `import.meta.env.MODE === 'demo'` themselves. Vite replaces that with true or
// false while building, so that code is left out of the demo's bundle rather than merely switched off.
export const DEMO = import.meta.env.MODE === 'demo';

/** Where the full version lives (the demo's note links to it). */
export const SOURCE_URL = 'https://github.com/pkkeable/yard-world';
