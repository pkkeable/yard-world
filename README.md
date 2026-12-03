# Yard world

**[Try the demo](https://pkkeable.github.io/yard-world/)**: the sample yard in your browser, nothing to install.

A backyard you can walk through and rearrange in the browser. One JSON file describes the yard. three.js draws
it with real grass blades, soft shadows and ambient occlusion, and it stays fast on integrated graphics.

[![Under the pergola of the sample yard, looking across the dining table toward the pool](docs/terrace.jpg)](https://pkkeable.github.io/yard-world/)

The demo cannot save to disk: changes stay in the tab until you download the layout. For saving, your own
layouts and editing the code, run the full version ([Quick start](#quick-start)).

> **Change the yard by asking.** The yard is one JSON file. Run the full version, tell a coding agent such as
> Claude Code to "move the dining set under the pergola". Once the agent saves the layout file, the yard on screen
> updates within about two seconds. [AGENTS.md](AGENTS.md) is the guide for agents.

How it was reviewed, audited and tested: [How it was built](docs/HOW-IT-WAS-BUILT.md).

| Seen from above | The plan view, where you change things |
|---|---|
| ![The sample yard from above](docs/overview.jpg) | ![Plan view of the sample yard with the pool selected](docs/plan.jpg) |

## What it does

- **Walk around** at eye level with W A S D or the arrow keys. Fences, walls, furniture and the pool's water stop you.
- **See from above**, turning and zooming the whole yard.
- **Change things** on a plan: drag on a 1 ft grid, turn, copy, add from a catalog, reshape the planting beds,
  measure with a tape, undo.
- The sun follows the yard's latitude, date and clock time. Drag the slider and the shadows move.
- Picture quality is **Best**, **Faster** or **Automatic**. Automatic trims the resolution first, then switches to
  Faster if the frame rate stays low. On a phone or tablet it starts on Faster.
- **On a phone**, the view from above works by touch: one finger turns, a pinch zooms. Walking needs a keyboard,
  and changing things needs a tablet or a computer.

## Quick start

**Supported and tested: macOS on Apple silicon.** Nothing stops it installing or running elsewhere, but no other
machine has been tried. `start.command` says so when it starts on one.

Tested on Node 26 (the version in `.nvmrc`). Node 22.12 or newer is expected to work but untested: Vite 8 requires
that minimum, and the project's scripts use nothing newer. `start.command` allows these untested versions with a
warning and refuses older ones. With [Homebrew](https://brew.sh):

```bash
brew install node    # Node 26 at the time of writing. If Homebrew has moved on: brew install node@26
```

Then clone this repository and:

```bash
cd yard-world
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The app is served on this Mac only, never on the network.

Or double-click **`start.command`** in Finder. It installs the packages on the first start, starts the app and
opens your browser. Close its window to stop.

## Layouts

Each yard is one file in `layouts/`. `sample-yard.json` is the made-up 80 × 45 ft yard in the pictures;
`tiny.json` shows the format in a dozen lines. Units are feet, `x` is measured from the left fence and `z` from
the house, and every piece, bed and plant is one line:

```json
{ "id": "sun-deck", "type": "slab", "label": "Sun deck", "x": 60, "z": 11.5, "width": 22, "depth": 9, "height": 0.3, "material": "composite_gray" },
```

- **In the app:** every change is written to the file about a second later. This works in Safari and in Chrome,
  because the app saves through its own local server. "Save as…" makes a new layout file.
- **Outside the app:** change the file by hand, or ask a coding agent to. The app re-reads it within about two
  seconds, and Undo brings the previous version back. [AGENTS.md](AGENTS.md) is the guide for agents: the file
  format, every piece type, and how to add a new one.
- The app does not save over a file it could not read, or over a change another program made.
- `npm run validate` checks every layout against [the schema](public/yard.schema.json).

Chrome can also open a layout file anywhere on disk ("Open file…", File System Access API).

## Building and the demo

`npm run build:demo` writes the hosted demo (sample yard only, download instead of save).
`.github/workflows/pages.yml` publishes it to GitHub Pages.

`npm run build` writes a static copy of the site to `dist/`. In that build, layouts are read-only and saving goes
through the browser.

The build also writes `dist/THIRD-PARTY-NOTICES.txt`, the license texts of the packages bundled into it. Keep that
file with any copy you publish.

## Performance

Cost of one frame on an **Apple M5** (10-core CPU, 24 GB, built-in GPU), sample yard, 1920 × 1080:

| | Best (high) | Faster (low) |
|---|---|---|
| WebKit 27.2 (Safari's engine), eye level | 3.3 ms (305 fps) | 1.4 ms (698 fps) |
| WebKit 27.2, from above | 4.1 ms (244 fps) | 1.6 ms (625 fps) |
| WebKit 27.2, plan view | 4.5 ms (225 fps) | 1.5 ms (652 fps) |
| WebKit 27.2, eye level, Retina (2x) screen | 6.2 ms (162 fps) | 1.4 ms (727 fps) |
| Chromium 159, eye level | 3.4 ms (298 fps) | 1.2 ms (808 fps) |
| Chromium 159, from above | 4.2 ms (239 fps) | 1.3 ms (771 fps) |
| Chromium 159, plan view | 4.4 ms (225 fps) | 1.4 ms (722 fps) |
| Chromium 159, eye level, Retina (2x) screen | 6.3 ms (159 fps) | 1.3 ms (756 fps) |

The tests draw 120 frames back to back in a headless browser on the GPU and wait for it to finish. The figure is
the cost of a frame, not the screen's refresh rate; on screen the app runs at the display's rate. These are
Playwright's browser builds, not Safari and Chrome themselves, and no other machine was measured. `npm test`
repeats the measurement and writes `test-results/performance.md`.

| Best | Faster |
|---|---|
| ![The pool on Best](docs/pool-best.jpg) | ![The pool on Faster](docs/pool-faster.jpg) |

What keeps it fast:

- **Grass** is one instanced draw call. Real blades (about 78 per square foot) near the camera thin out to a
  texture by about 78 ft.
- **Plants** are instanced. Beyond about 38 ft each is drawn as two pictures of itself, baked from its model
  when the app starts (on Best, trees stay full models).
- **Shadows** use one 4096 px map fitted to the yard, redrawn about ten times a second instead of every frame.
- **Ambient occlusion** (N8AO) runs at half resolution.
- **Each piece** merges its geometry per material. The sample yard takes 63 to 85 draw calls, depending on the view
  and the quality, against a budget of 250.
- **Faster** uses a 2048 px shadow map, a third of the grass, plant pictures only, and hardware anti-aliasing in
  place of ambient occlusion and SMAA. Loading the page on Faster uses 1K textures instead of 2K. Switching quality
  keeps the loaded textures until the next page load; the app explains this when you switch.

## Tests

`npm test` validates the layouts and runs Playwright in WebKit and Chromium against a throwaway copy of
`layouts/`: open the sample yard, walk, drag, save to disk, reload, switch quality, the automatic step down to
Faster, the saving rules, the built site, phones and tablets (touch emulation), and the frame cost above.
`npm run test:clean-clone` clones the repository into a temporary folder, installs, and runs it all twice. The
first time, get the browsers with `npx playwright install webkit chromium`.

## Credits and license

The code is MIT licensed ([LICENSE](LICENSE)). Every texture, model and sky is CC0, from
[Poly Haven](https://polyhaven.com), [ambientCG](https://ambientcg.com) and [TextureCan](https://www.texturecan.com);
[CREDITS.md](CREDITS.md) lists each one with its source and author. The plants are stand-ins: there is no CC0 scan
of these species, so each is the closest CC0 plant, reshaped and recolored. Built with
[three.js](https://threejs.org), [N8AO](https://github.com/N8python/n8ao) and [Vite](https://vite.dev).
