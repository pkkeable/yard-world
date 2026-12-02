// A fence or wall along one side of the yard.
//
//   side: 'left'  -> along x = 0 from z = -pastHouse to z = yard.depth
//         'right' -> along x = yard.width
//         'back'  -> along z = yard.depth from x = 0 to x = yard.width
//   or explicit x1, z1, x2, z2.
// The piece has no x / z of its own: everything is built in yard coordinates. The YARD-FACING face
// lies exactly on the boundary line and the thickness goes outward.
//
//   style 'white_vinyl' : privacy fence, 5x5 posts with pyramid caps, tongue-and-groove boards, two rails.
//                         Side fences also get a short return from the fence to the house's side wall.
//   style 'cedar_slat'  : horizontal cedar boards on the yard side of square posts, flat cap board.
//   style 'mural_wall'  : precast concrete panels between square columns, with one continuous
//                         mountain mural painted (in code) across the yard-facing side.
//
// Corners: the back fence owns the two back corners (it runs a post / column width past each end);
// a side fence stops against the back wall's corner column, and at its other end carries the
// corner post that the return dies into.
import * as THREE from 'three';
import { TriBuf } from '../../engine/geo.js';

const POST = 5 / 12;          // vinyl post, 5 x 5 in
const RAIL_T = 1.75 / 12;     // vinyl rail thickness
const RAIL_H = 5.5 / 12;      // vinyl rail height
const BOARD_T = 0.875 / 12;   // tongue-and-groove board thickness
const WALL_T = 0.5;           // precast panel thickness
const COL = 1.3;              // precast column, square
const COL_OUT = (COL - WALL_T) / 2; // how far a column stands proud of the panel face (each side)
const CAP_H = 0.17;           // wall cap thickness

// ------------------------------------------------------------------ small geometry toolkit
// Everything is built in a run frame: x = distance along the run, y = up, z = outward from the
// yard (0 = the boundary line), then moved into yard coordinates with one matrix.

/** The shared triangle collector plus what a fence run needs: boxes, post caps, and the move into yard coordinates. */
class Buf extends TriBuf {
  /** Box; `skip` lists faces to leave out: f (z1) b (z0) l (x0) r (x1) t(op) d(own). UVs in feet. */
  box(x0, x1, y0, y1, z0, z1, skip = '') {
    if (!skip.includes('f')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [x0, y0], [x1, y0], [x1, y1], [x0, y1]);
    if (!skip.includes('b')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], [-x0, y0], [-x1, y0], [-x1, y1], [-x0, y1]);
    if (!skip.includes('l')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [z0, y0], [z1, y0], [z1, y1], [z0, y1]);
    if (!skip.includes('r')) this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], [-z0, y0], [-z1, y0], [-z1, y1], [-z0, y1]);
    if (!skip.includes('t')) this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], [x0, z0], [x1, z0], [x1, z1], [x0, z1]);
    if (!skip.includes('d')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [x0, z0], [x1, z0], [x1, z1], [x0, z1]);
  }
  /** Low four-sided pyramid on a rectangle (a post or column cap). */
  pyramid(x0, x1, z0, z1, y, rise) {
    const top = [(x0 + x1) / 2, y + rise, (z0 + z1) / 2];
    const c = [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]];
    const hints = [[0, 0.5, -1], [1, 0.5, 0], [0, 0.5, 1], [-1, 0.5, 0]];
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) % 4];
      this.tri(a, b, top, hints[i], [a[0] + a[2], 0], [b[0] + b[2], 0], [top[0] + top[2], rise * 2]);
    }
  }
  append(other) {
    for (const key of ['p', 'n', 'u']) for (const v of other[key]) this[key].push(v);
  }
  /** Move the collected triangles from the run frame into yard coordinates. */
  transform(run) {
    const tx = run.outz, tz = -run.outx;      // run direction: up x out
    for (const arr of [this.p, this.n]) {
      const move = arr === this.p;
      for (let i = 0; i < arr.length; i += 3) {
        const s = arr[i], o = arr[i + 2];
        arr[i] = tx * s + run.outx * o + (move ? run.ax : 0);
        arr[i + 2] = tz * s + run.outz * o + (move ? run.az : 0);
      }
    }
    return this;
  }
}

// ------------------------------------------------------------------ where the fence runs

/**
 * The nominal run of a fence: start point (ax, az), outward normal (outx, outz) and length L.
 * The run direction is always "up x out", so seen from the yard it runs from right to left.
 */
function nominalRun(p, yard) {
  const W = yard?.width ?? 60, D = yard?.depth ?? 40;
  const past = Math.max(0, p.pastHouse ?? 0);
  // an explicit run (x1, z1) -> (x2, z2) wins over "side" (the type's default side would otherwise hide it)
  const explicit = [p.x1, p.z1, p.x2, p.z2].every((v) => typeof v === 'number') && Math.hypot(p.x2 - p.x1, p.z2 - p.z1) > 0.1;
  if (explicit) p = { ...p, side: undefined };
  if (p.side === 'left') return { ax: 0, az: -past, outx: -1, outz: 0, L: D + past };
  if (p.side === 'right') return { ax: W, az: D, outx: 1, outz: 0, L: D + past };
  if (p.side === 'back') return { ax: 0, az: D, outx: 0, outz: 1, L: W };
  if ([p.x1, p.z1, p.x2, p.z2].every((v) => typeof v === 'number')) {
    const dx = p.x2 - p.x1, dz = p.z2 - p.z1, L = Math.hypot(dx, dz);
    if (L > 0.1) {
      // two ways to walk the line; keep the one whose outward side faces away from the middle of the yard
      const mx = (p.x1 + p.x2) / 2 - W / 2, mz = (p.z1 + p.z2) / 2 - D / 2;
      const ox = -dz / L, oz = dx / L;
      if (ox * mx + oz * mz >= 0) return { ax: p.x1, az: p.z1, outx: ox, outz: oz, L };
      return { ax: p.x2, az: p.z2, outx: -ox, outz: -oz, L };
    }
  }
  return { ax: 0, az: D, outx: 0, outz: 1, L: W };
}

/** Ground outline of a run: the strip from the boundary line outward by `thick`. */
function stripOutline(run, thick, inward = 0) {
  const tx = run.outz, tz = -run.outx;
  const at = (s, o) => [run.ax + tx * s + run.outx * o, run.az + tz * s + run.outz * o];
  return [at(0, -inward), at(run.L, -inward), at(run.L, thick), at(0, thick)];
}

const thicknessOf = (p) => (p.style === 'mural_wall' ? WALL_T : POST);

// ------------------------------------------------------------------ white vinyl privacy fence

function vinylRun(buf, L, height, { startPost = true, endPost = true, rnd }) {
  const h = Math.max(2, height);
  const zc = POST / 2;                       // everything is centred in the post
  const postTop = h + 0.17;
  const first = startPost ? POST / 2 : 0, last = endPost ? L - POST / 2 : L;
  const bays = Math.max(1, Math.ceil((last - first) / 8 - 1e-6));
  const pitch = (last - first) / bays;
  for (let i = 0; i <= bays; i++) {
    const c = first + i * pitch;
    if ((i === 0 && !startPost) || (i === bays && !endPost)) continue;
    const x0 = c - POST / 2, x1 = c + POST / 2;
    buf.box(x0, x1, -0.3, postTop, 0, POST, 'dt');
    // cap: a flange that overhangs the post, then a low pyramid
    const f = 0.035;
    buf.box(x0 - f, x1 + f, postTop, postTop + 0.07, -f, POST + f, '');
    buf.pyramid(x0 - f + 0.012, x1 + f - 0.012, -f + 0.012, POST + f - 0.012, postTop + 0.07, 0.15);
  }
  const railBottom = 0.17;
  const yA = railBottom + RAIL_H, yB = h - RAIL_H;   // boards span between the rails
  const zf = zc - BOARD_T / 2, zb = zc + BOARD_T / 2;
  const GW = 0.05, GD = 0.024;                        // V-groove width and depth
  for (let i = 0; i < bays; i++) {
    const a = first + i * pitch + (i === 0 && !startPost ? 0 : POST / 2);
    const b = first + (i + 1) * pitch - (i === bays - 1 && !endPost ? 0 : POST / 2);
    if (b - a < 0.05) continue;
    buf.box(a, b, railBottom, yA, zc - RAIL_T / 2, zc + RAIL_T / 2, 'lr');
    buf.box(a, b, yB, h, zc - RAIL_T / 2, zc + RAIL_T / 2, 'lr');
    // a small routed lip where the boards enter the rails (reads as a shadow line)
    const n = Math.max(1, Math.round((b - a) / 0.54));
    const bw = (b - a) / n;
    const uo = rnd() * 20;
    for (let k = 0; k < n; k++) {
      const s0 = a + k * bw + (k === 0 ? 0 : GW / 2), s1 = a + (k + 1) * bw - (k === n - 1 ? 0 : GW / 2);
      for (const [z, dir] of [[zf, -1], [zb, 1]]) {
        buf.quad([s0, yA, z], [s1, yA, z], [s1, yB, z], [s0, yB, z], [0, 0, dir], [s0 + uo, yA], [s1 + uo, yA], [s1 + uo, yB], [s0 + uo, yB]);
        if (k < n - 1) {
          const sm = s1 + GW / 2, zg = z - dir * GD;
          buf.quad([s1, yA, z], [sm, yA, zg], [sm, yB, zg], [s1, yB, z], [0.6, 0, dir], [s1, yA], [sm, yA], [sm, yB], [s1, yB]);
          buf.quad([sm, yA, zg], [sm + GW / 2, yA, z], [sm + GW / 2, yB, z], [sm, yB, zg], [-0.6, 0, dir], [sm, yA], [sm + GW / 2, yA], [sm + GW / 2, yB], [sm, yB]);
        }
      }
    }
  }
}

// ------------------------------------------------------------------ horizontal cedar slat fence

/** Horizontal cedar boards on the yard side of square posts, under a flat cap board. */
function slatRun(buf, L, height, { startPost = true, endPost = true, rnd }) {
  const h = Math.max(2, height);
  const T = 0.07, PZ = T;                      // board thickness; the posts stand just behind the boards
  const first = startPost ? POST / 2 : 0, last = endPost ? L - POST / 2 : L;
  const bays = Math.max(1, Math.ceil((last - first) / 6 - 1e-6));
  const pitch = (last - first) / bays;
  for (let i = 0; i <= bays; i++) {
    if ((i === 0 && !startPost) || (i === bays && !endPost)) continue;
    const c = first + i * pitch;
    buf.box(c - POST / 2, c + POST / 2, -0.3, h + 0.02, PZ, PZ + POST, 'd');
  }
  const GAP = 0.05, low = 0.14;
  const n = Math.max(1, Math.round((h - low) / (5.5 / 12 + GAP)));
  const bh = (h - low - (n - 1) * GAP) / n;
  for (let k = 0; k < n; k++) {
    const y0 = low + k * (bh + GAP), y1 = y0 + bh;
    // each course is cut from boards of its own length, so the butt joints are staggered
    let a = 0;
    while (a < L - 0.01) {
      const b = Math.min(L, a + (a === 0 ? 4 + rnd() * 8 : 10 + rnd() * 4));
      const e = b < L ? 0.012 : 0;             // a hairline at the butt joint
      const uo = rnd() * 40, vo = rnd() * 9;
      buf.quad([a, y0, 0], [b - e, y0, 0], [b - e, y1, 0], [a, y1, 0], [0, 0, -1], [a + uo, y0 + vo], [b + uo, y0 + vo], [b + uo, y1 + vo], [a + uo, y1 + vo]);
      buf.quad([a, y0, T], [b - e, y0, T], [b - e, y1, T], [a, y1, T], [0, 0, 1], [a + uo, y0 + vo], [b + uo, y0 + vo], [b + uo, y1 + vo], [a + uo, y1 + vo]);
      buf.box(a, b - e, y0, y1, 0, T, 'fb');
      a = b;
    }
  }
  buf.box(0, L, h, h + 0.09, -0.05, PZ + POST + 0.05, '');
}

// ------------------------------------------------------------------ precast wall with the mural

/** Seeded smooth 1D noise, 0..1. */
function noise1(rnd) {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) table[i] = rnd();
  return (x) => {
    const i = Math.floor(x), f = x - i, t = f * f * (3 - 2 * f);
    return table[i & 255] * (1 - t) + table[(i + 1) & 255] * t;
  };
}

const mix = (a, b, t) => a + (b - a) * t;
const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/**
 * Paint the mountain mural: a pale warm sky, then ridgelines from far (pale, hazy, high) to near
 * (deeper blue-grey, low), each fading into mist toward its foot.
 * `feet` = wall length, so the mountains keep their proportions on a longer or shorter wall.
 */
function paintMural(canvas, rnd, feet, wallH) {
  const W = canvas.width, H = canvas.height;
  const c = canvas.getContext('2d');
  const aspect = (feet / wallH) / (W / H);       // horizontal stretch of a canvas pixel once it is on the wall

  // sky: soft blue-grey at the top easing into a warm cream glow behind the far ridges
  const sky = c.createLinearGradient(0, 0, 0, H * 0.62);
  sky.addColorStop(0, '#b9c8d6');
  sky.addColorStop(0.38, '#d3dade');
  sky.addColorStop(0.72, '#ecdfcd');
  sky.addColorStop(1, '#f1dcc0');
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);
  // a low sun glow, off-centre
  const sunX = W * (0.3 + rnd() * 0.4), sunY = H * 0.5;
  c.save();
  c.translate(sunX, sunY);
  c.scale(4.5 / aspect, 1);
  const glow = c.createRadialGradient(0, 0, 0, 0, 0, H * 0.55);
  glow.addColorStop(0, 'rgba(255,238,205,0.85)');
  glow.addColorStop(0.45, 'rgba(250,228,198,0.35)');
  glow.addColorStop(1, 'rgba(250,228,198,0)');
  c.fillStyle = glow;
  c.fillRect(-W, -H, W * 2, H * 2);
  c.restore();
  // thin streaks of cloud
  const cloud = noise1(rnd);
  for (let i = 0; i < 26; i++) {
    const cx = rnd() * W, cy = H * (0.06 + rnd() * 0.34), len = W * (0.03 + rnd() * 0.07) / aspect * 1.6, th = H * (0.012 + rnd() * 0.02);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(255,250,242,${0.2 + cloud(i * 3.7) * 0.25})`);
    g.addColorStop(1, 'rgba(255,250,242,0)');
    c.save();
    c.translate(cx, cy);
    c.scale(len, th);
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, 1, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  const far = [176, 190, 205], near = [58, 78, 99], haze = [226, 229, 228];
  const LAYERS = 7;
  for (let i = 0; i < LAYERS; i++) {
    const t = i / (LAYERS - 1);
    const n = noise1(rnd);
    const baseY = mix(0.6, 0.2, Math.pow(t, 0.9));        // mean ridge height, fraction of the wall from the bottom
    const amp = mix(0.2, 0.13, t);
    const scale = mix(13, 7, t);                           // feet per big mountain
    const phase = rnd() * 100;
    const ridge = (px) => {
      const x = (px / W) * feet / scale + phase;
      // big shapes with pointed peaks, then smaller shoulders and a little roughness
      const big = 1 - Math.abs(2 * n(x) - 1);
      const mid = 1 - Math.abs(2 * n(x * 2.7 + 31) - 1);
      const small = n(x * 9 + 7) - 0.5;
      const fine = n(x * 31 + 3) - 0.5;
      const v = big * 0.62 + mid * 0.27 + small * 0.09 + fine * 0.025 * (0.4 + t);
      return H * (1 - (baseY + (v - 0.45) * amp * 2));
    };
    let top = H;
    c.beginPath();
    c.moveTo(0, H);
    for (let px = 0; px <= W; px += 2) { const y = ridge(px); if (y < top) top = y; c.lineTo(px, y); }
    c.lineTo(W, H);
    c.closePath();
    const col = mix3(far, near, Math.pow(t, 1.15));
    const foot = Math.min(H, top + H * mix(0.34, 0.5, t));
    const g = c.createLinearGradient(0, top, 0, foot);
    g.addColorStop(0, rgb(mix3(col, [255, 255, 255], 0.04)));
    g.addColorStop(0.35, rgb(col));
    g.addColorStop(1, rgb(mix3(col, haze, mix(0.85, 0.35, t))));   // mist pooling at the foot of each range
    c.fillStyle = g;
    c.fill();
    // a soft light edge along the ridge, like a loaded brush
    c.strokeStyle = rgb(mix3(col, [255, 255, 255], 0.35), 0.35);
    c.lineWidth = Math.max(1, H / 300);
    c.beginPath();
    for (let px = 0; px <= W; px += 2) { const y = ridge(px) + c.lineWidth * 0.5; if (px) c.lineTo(px, y); else c.moveTo(px, y); }
    c.stroke();
  }
  // foreground: a last dark band of foothills along the bottom
  const base = c.createLinearGradient(0, H * 0.86, 0, H);
  base.addColorStop(0, 'rgba(50,68,86,0)');
  base.addColorStop(1, 'rgba(50,68,86,0.55)');
  c.fillStyle = base;
  c.fillRect(0, H * 0.86, W, H * 0.14);

  // paint is never perfectly even: fine grain plus soft roller-width mottling
  try {
    const img = c.getImageData(0, 0, W, H), d = img.data;
    const blot = noise1(rnd), blot2 = noise1(rnd);
    for (let y = 0, k = 0; y < H; y++) {
      const by = blot2(y / 37);
      for (let x = 0; x < W; x++, k += 4) {
        const v = (rnd() - 0.5) * 7 + (blot(x / 53 + by * 3) - 0.5) * 6 + (by - 0.5) * 4;
        d[k] += v; d[k + 1] += v; d[k + 2] += v;
      }
    }
    c.putImageData(img, 0, 0);
  } catch { /* a tainted or unsupported canvas just stays smooth */ }
}

const muralCanvases = new Map(); // key -> canvas (painting takes a moment, so keep it between rebuilds)

function muralTexture(ctx, seed, feet, wallH) {
  if (typeof document === 'undefined') return null;
  const w = ctx.quality === 'low' ? 2048 : 4096, h = w / 8;
  const key = `${seed}:${w}:${feet.toFixed(1)}:${wallH.toFixed(1)}`;
  let canvas = muralCanvases.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    paintMural(canvas, ctx.rng(seed), feet, wallH);
    if (muralCanvases.size > 3) muralCanvases.clear();
    muralCanvases.set(key, canvas);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.channel = 1;                         // 0..1 across the whole wall (second UV set)
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = ctx.preset?.anisotropy ?? 4;
  tex.userData.owned = true;
  return tex;
}

/** Precast wall in the run frame. Fills `conc` (columns, caps, outer faces) and `mural` (yard faces). */
function muralWall(conc, mural, L, height) {
  const h = Math.max(2, height);
  const panelTop = h - CAP_H;
  const bays = Math.max(1, Math.round((L - COL) / 10.6));
  const pitch = (L - COL) / bays;
  for (let i = 0; i <= bays; i++) {
    const c = COL / 2 + i * pitch;
    const x0 = c - COL / 2, x1 = c + COL / 2, z0 = -COL_OUT, z1 = WALL_T + COL_OUT;
    const colTop = h + 0.5;
    conc.box(x0, x1, -0.3, colTop, z0, z1, 'dt');
    // base course and cap: both step out a little so they catch light and shadow
    conc.box(x0 - 0.06, x1 + 0.06, -0.3, 0.55, z0 - 0.06, z1 + 0.06, 'd');
    const f = 0.11;
    conc.box(x0 - f, x1 + f, colTop, colTop + 0.2, z0 - f, z1 + f, '');
    conc.pyramid(x0 - f + 0.04, x1 + f - 0.04, z0 - f + 0.04, z1 + f - 0.04, colTop + 0.2, 0.16);
  }
  for (let i = 0; i < bays; i++) {
    const a = COL + i * pitch, b = (i + 1) * pitch;
    if (b - a < 0.05) continue;
    conc.box(a, b, -0.3, panelTop, 0, WALL_T, 'lrdtb');            // outer face only (the yard face is the mural)
    conc.box(a, b, panelTop, h, -0.09, WALL_T + 0.09, 'lr');       // wall cap
    // yard face: feet UVs for the paint texture (running left to right as you look at it), 0..1 UVs for the mural
    const y0 = -0.3, y1 = panelTop;
    const u = (s) => L - s, m = (s) => 1 - s / L, v = (y) => y / panelTop;
    mural.quad([a, y0, 0], [b, y0, 0], [b, y1, 0], [a, y1, 0], [0, 0, -1],
      [u(a), y0], [u(b), y0], [u(b), y1], [u(a), y1],
      [m(a), v(y0)], [m(b), v(y0)], [m(b), v(y1)], [m(a), v(y1)]);
  }
}

// ------------------------------------------------------------------ the module

/** Where the return of a side fence runs (from the fence to the house's side wall), or null. */
function returnRun(p, ctx) {
  if (p.side !== 'left' && p.side !== 'right') return null;
  const house = (ctx.layout?.pieces || []).find((q) => q.type === 'house');
  if (!house || typeof house.x !== 'number') return null;
  const W = ctx.yard?.width ?? 60;
  const half = (house.width ?? 40) / 2;
  const z = -(p.pastHouse ?? 0);
  const houseBack = house.z ?? 0;
  if (z > houseBack - 0.5 || z < houseBack - (house.depth ?? 30) + 0.3) return null; // no side wall there to meet
  if (p.side === 'left') {
    const wall = house.x - half;
    return wall > 0.6 ? { ax: wall, az: z, outx: 0, outz: -1, L: wall, startPost: true, endPost: false } : null;
  }
  const wall = house.x + half;
  return W - wall > 0.6 ? { ax: W, az: z, outx: 0, outz: -1, L: W - wall, startPost: false, endPost: true } : null;
}

const returnsById = new Map(); // piece id -> outline of its return, for walking collisions

export default {
  type: 'fence',
  label: 'Fence or wall',
  category: 'site',
  defaults: { side: 'back', style: 'white_vinyl', height: 6, pastHouse: 12 },
  fields: [
    { key: 'style', label: 'Kind', type: 'select', options: [
      { value: 'white_vinyl', label: 'White vinyl privacy fence' },
      { value: 'cedar_slat', label: 'Horizontal cedar slat fence' },
      { value: 'mural_wall', label: 'Concrete wall with mountain mural' },
    ] },
    { key: 'height', label: 'Height', unit: 'ft', min: 3, max: 10, step: 0.5 },
    { key: 'pastHouse', label: 'How far it runs past the back of the house', unit: 'ft', min: 0, max: 60, step: 1 },
  ],
  coversGround: false,
  solid: true,

  footprint(p, yard) {
    return { kind: 'polygon', points: stripOutline(nominalRun(p, yard), thicknessOf(p)) };
  },

  colliders(p, yard) {
    const mural = p.style === 'mural_wall';
    const shapes = [{ kind: 'polygon', points: stripOutline(nominalRun(p, yard), thicknessOf(p), mural ? COL_OUT : 0) }];
    const ret = returnsById.get(p.id);
    if (ret && !mural && (p.side === 'left' || p.side === 'right')) shapes.push({ kind: 'polygon', points: ret });
    return shapes;
  },

  build(p, ctx) {
    const { geo } = ctx;
    const yard = ctx.yard;
    const run = nominalRun(p, yard);
    const tx = run.outz, tz = -run.outx;
    const rnd = ctx.rng(ctx.hash(`fence:${p.id ?? p.side ?? ''}`));
    const group = new THREE.Group();
    group.name = `fence-${p.side ?? 'run'}`;
    returnsById.delete(p.id);

    if (p.style === 'mural_wall') {
      if (p.side === 'back') {           // take in both back corners
        const ext = POST + 0.05;
        run.ax -= tx * ext; run.az -= tz * ext; run.L += ext * 2;
      }
      const conc = new Buf(), mural = new Buf(true);
      muralWall(conc, mural, run.L, p.height);
      group.add(geo.mesh(conc.transform(run).geometry(), ctx.mat('concrete_precast'), { name: 'wall-concrete' }));

      let material = null;
      try {
        const tex = muralTexture(ctx, ctx.hash(`mural:${p.id ?? ''}`), run.L, Math.max(2, p.height) - CAP_H);
        if (tex) {
          const paint = ctx.mat('painted_wall');           // shared: only read its detail maps
          material = new THREE.MeshStandardMaterial({
            map: tex, normalMap: paint.normalMap, roughnessMap: paint.roughnessMap, aoMap: paint.aoMap,
            roughness: paint.roughnessMap ? 1 : 0.85, metalness: 0,
          });
          if (paint.normalMap) material.normalScale.copy(paint.normalScale);
          material.name = 'mural';
          material.userData.owned = true;
        }
      } catch (err) {
        console.warn('Mural could not be painted; using plain paint.', err);
        material = null;
      }
      group.add(geo.mesh(mural.transform(run).geometry(), material || ctx.mat('painted_wall', { color: '#aab8c6' }), { name: 'wall-mural' }));
      group.userData.triangles = conc.triangles + mural.triangles;
      return group;
    }

    // ---- white vinyl, or cedar slats: the same posts-and-bays run in another material
    const slat = p.style === 'cedar_slat';
    const runOf = slat ? slatRun : vinylRun;
    const buf = new Buf();
    if (p.side === 'back') {             // take in both back corners
      run.ax -= tx * POST; run.az -= tz * POST; run.L += POST * 2;
    } else if (p.side === 'left' || p.side === 'right') {
      // stop against the back wall's corner column, and carry the corner post for the return
      const back = (ctx.layout?.pieces || []).find((q) => q.type === 'fence' && q.side === 'back');
      const cut = back && back.style === 'mural_wall' ? COL_OUT : 0;
      const ret = returnRun(p, ctx);
      const ext = ret ? POST : 0;
      if (p.side === 'left') { run.az -= ext; run.L += ext - cut; }      // starts at the house end
      else { run.az -= cut; run.L += ext - cut; }                        // starts at the back end
      if (ret) {
        const rb = new Buf();
        runOf(rb, ret.L, p.height, { startPost: ret.startPost, endPost: ret.endPost, rnd });
        buf.append(rb.transform(ret));
        returnsById.set(p.id, stripOutline(ret, POST));
      }
    }
    const main = new Buf();
    runOf(main, run.L, p.height, { rnd });
    buf.append(main.transform(run));
    group.add(geo.mesh(buf.geometry(), ctx.mat(slat ? 'wood_cedar' : 'vinyl_white'), { name: slat ? 'fence-cedar' : 'fence-vinyl' }));
    group.userData.triangles = buf.triangles;
    return group;
  },
};
