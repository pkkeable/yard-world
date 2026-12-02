# Yard world: guide for coding agents (and people)

A walkable, editable 3D backyard in the browser. three.js + Vite, plain JavaScript, macOS on Apple silicon.
**Each yard is one file in `layouts/`.** Most requests ("move the sun deck 3 ft left", "add a bench by the
back wall") are edits to one of those files and nothing else.

## 0. Working on this repo

```bash
npm install
npm run dev          # http://127.0.0.1:5173 (this Mac only). The app shows AND saves the files in layouts/
```

`npm run dev` does not return, so start it in the background or in its own terminal. Node 26 (`.nvmrc`) is the tested
version; 22.12 or newer is expected to work but is untested.

**While it runs, the file in `layouts/` is the yard.** The app saves what a person drags into that file, and
re-reads the file within about two seconds when it changes on disk. So:

- Edit the layout file in place, changing only the lines you need. The person may be dragging things at the same
  time: re-read the file just before you edit it instead of writing back an old copy.
- Code changes (anything under `src/`) reload the page by themselves. The layout is not lost: it is in the file.
- After a layout edit run `npm run validate`. After a code change also run `npm test` (about twelve minutes; it works
  on a throwaway copy of `layouts/`, never the real files).

**Pick the smallest change that does the job:**

1. *A different position, size, colour or count* → edit the layout file (section 1). Most requests end here.
   "Square pavers for the walkway" is a layout edit: replace the `stepping_stone` lines with `slab` pieces about
   2 × 2 ft, `"material": "concrete"`, `"height": 0.12`.
2. *An existing piece should look different in a way its fields do not offer* → add a field to that piece's module
   (section 4) and set it in the layout.
3. *A new kind of thing* ("a hot tub", "chairs like this photo") → add a new piece type (sections 4 and 4b).
   Do not rewrite an existing type into something else: add a new file, so layouts that use the old one still work.

**Before you say it is done, look at it.** Use a browser, or take pictures and look at them:
`npm run shots -- --tag check --out test-results/shots --measure false --views focus:<id>:40:0.5,eye`
(section 2). Check proportions against real-world sizes and against any photo you were given.

Commit before and after each request, so "put it back the way it was" is one `git revert` away. Say in one or two
plain sentences what you changed and anything you had to guess.

## 1. Editing a layout (`layouts/<name>.json`)

Units are **feet**. Stand at the back wall facing the house:

```
            house back wall  (z = 0)
   x = 0  ┌──────────────────────────┐  x = yard.width
 left     │                          │     right
 fence    │            +z ↓          │     fence
          └──────────────────────────┘
            back wall  (z = yard.depth)              y is up
```

- `x`, `z` are the **centre** of a thing. `rot` is degrees; `rot: 0` faces the back wall (+z), `rot: 90` faces the
  right fence (+x).
- One piece, bed or plant per line. Change a number, save, done.
- `"parent": "<id>"` places a thing relative to another thing (its x, z, rot are then offsets from the parent's
  centre). Move the parent and everything on it follows. Example: the loungers and the umbrella have `"parent": "sun-deck"`.
  A thing whose parent is a slab, deck, patio or pool also stands on top of it (a plant in a `raised_planter` grows
  from its soil); other parents, such as a trellis, only give the position.
- `"est": true` marks numbers that are an estimate, not measured. `"est": ["width", "x"]` marks only those fields.
  When you put in a real measurement, remove the flag (or that field name).
- `"locked": true` means the app will not let it be dragged by accident (house, fences).
- Ids are unique, lower-case with dashes. Keep them stable.
- Unknown fields are kept as they are, and numbers are written back exactly as you wrote them. Unknown types are
  drawn as grey blocks with a warning, never a crash. An entry the app cannot use at all (say, a bed with a bad
  point) is not shown, but it stays in the file. A file that is not valid JSON is never saved over: the app says so
  and waits.
- A new layout is a new file: copy `layouts/tiny.json` to `layouts/<name>.json` (lower-case letters, digits and
  dashes). It appears in the app's Layout menu, or open `http://127.0.0.1:5173/?layout=<name>`.

Top level:

| key | what |
|---|---|
| `yard` | `width` (left fence to right fence), `depth` (house wall to back wall), `ground` |
| `site` | `northToward` (`house`/`right`/`back`/`left`), `northOffsetDeg`, `latitude`, `month`, `day`, `time` (clock hours, 14 = 2 pm), `solarNoon` |
| `pieces` | hardscape, structures, furniture: each has `id`, `type`, `label`, position and that type's fields |
| `beds` | mulch beds: `points` is a closed outline of `[x, z]` control points |
| `plants` | `species`, `x`, `z`, optional `height` (ft), `width` (ft), `rot` (left out: the plant gets a random turn of its own that never changes) |

Beds: plain points are joined by a smooth curve. `[x, z, "corner"]` keeps a sharp corner, and the stretch between
two neighbouring corner points is a straight line with no edging (use it along fences, the house and paving).

The exact fields of every type are in `public/yard.schema.json`; `src/catalog.js` lists every piece type and plant
the Add panel offers.

### Piece types

| type | what it is | main fields |
|---|---|---|
| `house` | back of the house: siding walls, windows, door, hip roof, gabled bump-out | `x` centre of back wall, `width`, `depth`, `wallHeight`, `roofPitch`, `eave`, `bumpOut {x, width, projection}`, `openings [{kind, x, width, height, sill}]` (`kind`: `window`, `sliding_door`, or `door` for a hinged door; doors stand on the floor unless `sill` is given), colours |
| `fence` | a fence or wall along one side of the yard | `side` (`left`/`right`/`back`) or `x1,z1,x2,z2`; `style` (`white_vinyl`/`cedar_slat`/`mural_wall`), `height`, `pastHouse` |
| `slab` | a rectangular slab, deck or low platform | `width`, `depth`, `height`, `material` |
| `pool` | in-ground swimming pool with coping and a deck | `width`, `depth` (of the water), `waterDepth`, `corner`, `coping`, `deck`, `deckMaterial`, `steps` |
| `gazebo` | wood posts and beams with a metal hip roof | `width`, `depth` (post to post), `roofOverhang`, `postHeight`, `roofRise` |
| `pergola` | open wooden pergola: posts, beams, rafters and shade slats | `width`, `depth` (post to post), `height`, `overhang`, `color` (optional) |
| `bench` | wooden garden bench | `width` |
| `sun_lounger` | slatted sun lounger with a cushion | `color` (cushion) |
| `dining_set` | outdoor table with chairs round it | `seats` (4, 6 or 8), `color` (optional) |
| `patio_umbrella` | umbrella on a weighted base | `diameter`, `height`, `color` |
| `planter_box` | small square planter with flowers | `width`, `depth`, `height`, `flowers` (colour name) |
| `round_patio` | round flagstone patio with a pea-gravel border | `diameter`, `gravelBorder`, `seed` |
| `fire_bowl` | steel fire bowl on a low stand | `diameter`, `height` |
| `adirondack_chair` | Adirondack chair | `color` (optional) |
| `stepping_stone` | one irregular flagstone | `width`, `depth`, `seed` |
| `raised_planter` | raised wooden planter bed | `width`, `depth`, `height` |
| `trellis` | lattice panel for climbers | `width`, `height` |
| `boulder` | natural boulder | `size` (ft across), `variant` (`a`/`b`/`c`) |
| `path_light` | low path light | none |

### Plant species

`serviceberry`, `taylor_juniper`, `karl_foerster_grass`, `mugo_pine`, `echinacea`, `hosta`, `coral_bells`, `clematis`
(give it `"parent": "<trellis id>"`), `lavender`, plus two extras: `shrub_green`, `shrub_flower`.
There is no CC0 3D scan of these species, so each one is the closest CC0 plant, re-shaped and re-coloured.
`CREDITS.md` says which model stands in for which.

## 2. Commands

```
npm run dev          # the app on http://127.0.0.1:5173; edits to layouts/ appear live
npm run validate     # checks every file in layouts/ against the schema and the app's own rules
npm run shots -- --tag check --views eye,top,pool,overview     # headless screenshots into screenshots/ (+ frame cost)
npm test             # validate + end-to-end tests in WebKit (Safari's engine) and Chromium
npm run schema       # rebuilds public/yard.schema.json (run it after adding a piece type or species)
npm run credits      # rebuilds CREDITS.md from credits/*.json
npm run build        # static site in dist/ (also regenerates the schema and re-validates the layouts)
npm run build:demo   # the hosted demo in dist/: sample yard only, "Download layout" instead of saving (see src/demo.js)
```

The screenshot script and the tests use Playwright's own browsers: `npx playwright install webkit chromium` once.
Screenshot options: `--layout <name>`, `--q high|low`, `--time 18.5`, `--browser webkit`, `--out <folder>`,
`--measure false`. Views: `eye` (back wall, eye level, facing the house), `top`, `pool`, `terrace`, `overview`,
`stand:<x>:<z>:<lookX>:<lookZ>` to stand anywhere, and `focus:<id>[:degrees[:zoom]]` to look at one thing, e.g.
`--views focus:pergola:40`.

A built copy of the site (`dist/`) can be put on any static host. It shows the layouts read-only and saves through
the browser instead: Chrome can open and save a file directly, Safari uploads and downloads.

## 3. How the code is laid out

```
layouts/*.json              the yards (the heart of it)         public/yard.schema.json   their schema
public/assets/              CC0 textures, sky, models (see CREDITS.md; scripts/assets/*.mjs record how each was made)
vite.config.js              dev server on 127.0.0.1 + the endpoint that reads and writes layouts/
src/app.js                  owns renderer, scene, store, modes; frame loop
src/layout/                 store.js (state + undo), serialize.js (file format), shapes.js (2D maths),
                            io.js (saving rules), localfile.js (layouts on disk)
src/engine/                 renderer.js, environment.js (sky + sun), materials.js, geo.js (geometry helpers),
                            world.js (layout -> 3D), quality.js (high / low presets, automatic fallback)
src/pieces/types/<type>.js  ONE MODULE PER PIECE TYPE (auto-registered)
src/plants/species/<id>.js  one module per plant species (auto-registered)
src/systems/                lawn.js (grass), beds.js (mulch beds), plants.js (instancing + level of detail),
                            surroundings.js (made-up scenery beyond the fences)
src/modes/                  walk.js, overview.js, edit.js
src/ui/                     buttons and panels (plain DOM)
src/catalog.js              what the "Add" panel offers
tests/                      Playwright end-to-end tests
```

## 4. Add a new piece type

Create `src/pieces/types/<type>.js`. It registers itself; `"type": "<type>"` then works in a layout.
Then add it to `src/catalog.js` (so it shows in the Add panel), add its fields to the table in
`scripts/make-schema.mjs` and run `npm run schema`.

```js
export default {
  type: 'bird_bath',                 // same as the file name and the "type" in the layout
  label: 'Bird bath',                // plain words for the Add panel
  category: 'garden',                // structure | ground | furniture | garden | lighting | site
  defaults: { diameter: 2, height: 2.5 },             // used for any field the layout leaves out
  fields: [                          // what the edit panel lets a person change
    { key: 'diameter', label: 'Width across', unit: 'ft', min: 1, max: 5, step: 0.25 },
    { key: 'height', label: 'Height', unit: 'ft', min: 1, max: 4, step: 0.25 },
  ],
  coversGround: false,               // true: no grass grows under it (slabs, patios, stones)
  // surfaceHeight(p) { return p.height; },   // optional: the top you can put things on; children ("parent") are lifted by it
  solid: true,                       // true: you cannot walk through its footprint
  footprint(p) { return { kind: 'circle', radius: p.diameter / 2 }; },   // or { kind:'rect', width, depth } / { kind:'polygon', points }
  // colliders(p) { return [{ kind: 'circle', x: 0, z: 0, radius: 0.3 }]; },   // optional: finer walk-blocking shapes (e.g. posts only)
  // groundHole(p) { return { kind: 'rect', width: 4, depth: 4 }; },           // optional: cut the lawn away under it (see pool.js)
  build(p, ctx) {                    // return a THREE.Object3D; origin = the piece's x,z on the ground, y up, front = +z
    const { geo, mat } = ctx;
    const bowl = geo.cylinder(p.diameter / 2, p.diameter / 2 - 0.2, 0.3, { at: [0, p.height - 0.3, 0] });
    const stem = geo.cylinder(0.25, 0.4, p.height - 0.3);
    return geo.mesh([bowl, stem], mat('concrete_precast'));
  },
};
```

Rules that keep it fast and good-looking:

- **UVs are in feet.** Use the helpers in `src/engine/geo.js` (`box`, `board`, `easedBoard`, `cylinder`, `prism`, `flatPolygon`) or
  call `geo.projectUV(geometry)` on anything hand-built. Materials know how many feet one texture tile covers.
- **Few draw calls.** Merge everything of one material into one mesh: `geo.mesh([geomA, geomB, ...], material)`.
  A piece should be 1–4 meshes. The whole scene must stay under about 250 draw calls (the tests check this).
- **Shared materials.** `ctx.mat('wood_cedar')` returns a shared material: never change its properties. Ask for a
  variant instead: `ctx.mat('siding', { color: '#8f9498' })`. Names are listed in `src/engine/materials.js`.
- `p` already has `defaults` filled in. Do not modify it. The world applies `x`, `z`, `rot` and `parent` for you, including the
  height of the parent's surface: build with the piece's feet on y = 0 and never add a parent's height yourself.
- For many small copies of one thing (stones, lights, chairs) export `buildBatch(pieces, ctx)` instead of `build`:
  it receives every piece of the type, each with `piece.world = { x, z, rot }` and `piece.baseHeight` (the height it
  stands at: 0, or the top of its parent; use it as the y of each copy), and returns ONE object for all of
  them (merged geometry or `THREE.InstancedMesh`), positioned in yard coordinates.
- `build` may be `async` (for `await ctx.loadModel('boulder_a')`, which resolves to a shared scene or `null`: keep a fallback).
- **What you return is thrown away for you.** When a piece is rebuilt or removed the world disposes every geometry in
  what `build` returned (and the instance buffers of instanced meshes). So return geometry of your own: `.clone()`
  anything you keep in a module-level cache or take from `ctx.loadModel`. A material or texture you create yourself
  (not from `ctx.mat`) is only freed if you mark it: `material.userData.owned = true`, and on such a material
  `texture.userData.owned = true` for a texture you made for it.
  `npx playwright test tests/lifecycle.spec.js` checks that nothing piles up on the graphics card.
- `ctx`: `THREE`, `geo`, `mat(name, opts)`, `loadModel(name)`, `texture(path, opts)`, `rng(seed)`, `hash(text)`,
  `yard`, `layout`, `preset` (quality), `quality` (`'high'`/`'low'`), `sun`.

## 4b. Worked example: "make the chairs look like this photo"

1. Look at the photo and write down what you see with real sizes in feet: overall width / depth / height, seat
   height (usually 1.3–1.5 ft), back angle, arm style, leg style, material and colour. Ask only if something
   important is unclear.
2. Copy `src/pieces/types/adirondack_chair.js` to a new file, e.g. `src/pieces/types/patio_chair.js`. Change
   `type` (same as the file name), `label`, and rebuild `chairGeometry()` from boards, boxes and cylinders using
   the helpers in `src/engine/geo.js` (everything in feet, front of the chair toward +z, feet on y = 0, footprint
   centred on the origin). Keep it one merged geometry and under about 1,500 triangles: the batch code draws every
   chair with one instanced mesh.
3. Materials: `ctx.mat('wood_cedar')`, `ctx.mat('wood_weathered')`, `ctx.mat('steel_black')`, or a painted colour
   with `ctx.mat('siding', { color: '#2f5d50' })`. Add a `color` field if it should be changeable. A new texture
   must be CC0 and listed in `CREDITS.md`; a plain colour is usually enough for furniture.
4. Update `footprint()` / `colliders()` to the new size.
5. Add the type to a group in `src/catalog.js` and to `scripts/make-schema.mjs`, then run `npm run schema`.
6. Put it in the yard: in the layout change `"type": "adirondack_chair"` to `"type": "patio_chair"` on the chairs
   meant (keep their `id`, `parent`, `x`, `z`, `rot`).
7. Look: `npm run shots -- --tag chair --out test-results/shots --measure false --views focus:<chair id>:40:0.45,focus:<chair id>:200:0.45,terrace`
   and read the pictures. Compare with the photo; fix proportions; repeat until it reads as that chair.
8. `npm run validate`, `npm test`, commit.

## 5. Add a new plant

Create `src/plants/species/<id>.js`, add it to `src/catalog.js`, and run `npm run schema`.

With a CC0 model in `public/assets/models/<name>.glb` (any size; y up, standing on its origin) it is three lines:

```js
import { modelSpecies } from '../util.js';
export default modelSpecies({ species: 'boxwood', label: 'Boxwood', botanical: 'Buxus sempervirens',
  model: 'boxwood', height: 3, width: 3 /*, tint: '#dfe8d8', brightness: 1.3, alphaTest: 0.3 */ });
```

`height` / `width` are the natural size in feet (the model is scaled to it; each placement can override `height`).
The plant system draws every placement with instancing (one draw call per material). Far from the camera and on
the low setting each plant is drawn as a picture of itself that turns to face the camera, baked from the model
when the app starts (`bakeCards` in `src/plants/util.js`), so new species get that for free.
For a hand-built plant, export `{ species, label, defaults, async create(ctx) { return { parts: [{ geometry, material }], height, width }; } }`.

## 6. House rules

- Assets must be CC0 and listed in `CREDITS.md` (source URL + licence): add the entry to `credits/<group>.json` and
  run `npm run credits`. No accounts, no CC-BY-NC.
- The app is served on `127.0.0.1` only. Do not change `server.host`.
- Target: 60 fps on integrated graphics at 1080p. Check with `npm run shots` (it prints draw calls and frame cost)
  or `npx playwright test tests/performance.spec.js`.
- Layout files written by the app keep one item per line. If you generate one, write it with `serializeLayout`
  from `src/layout/serialize.js`.
