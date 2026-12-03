// Quality presets and the automatic fallback.
// "high" is the default; phones and tablets start on "low" (see startPreset). "low" is the fallback for slow
// graphics: 1K textures, cheaper shadows, no ambient occlusion, plant cards. On "Automatic" the app steps down by
// itself (FrameWatch below): three seconds under 48 frames a second trim the resolution, then three seconds under
// 40 switch to low.
// Texture size is the one thing that is only chosen when the page loads: switching while the app runs
// keeps the textures already loaded, and the other size is used from the next load on.

import { touchFirst } from '../device.js';

export const PRESETS = {
  high: {
    name: 'high',
    textures: '2k',        // preferred texture size (falls back to 1k when a set has no 2k); applies when the page loads
    anisotropy: 8,
    shadowMapSize: 4096,
    shadowRadius: 2.2,
    ao: true,
    antialias: 'smaa',     // post-process AA (hardware MSAA cannot be combined with the AO pass)
    maxPixelRatio: 1.5,
    grassDensity: 1.0,     // multiplier on lawn blade count
    plantCardDistance: 38, // feet: plants farther than this draw as flat cards
    plantCardsOnly: false,
  },
  low: {
    name: 'low',
    textures: '1k',
    anisotropy: 4,
    shadowMapSize: 2048,
    shadowRadius: 1.2,
    ao: false,
    antialias: 'msaa',
    maxPixelRatio: 1,
    grassDensity: 0.35,
    plantCardDistance: 0,
    plantCardsOnly: true,
  },
};

const KEY = 'yard.quality'; // 'high' | 'low' | 'auto'

/**
 * The preset a choice starts on: 'high' or 'low'. Automatic starts on Best, except on a phone or tablet: their
 * graphics are slower and their memory smaller, and Best's 2K textures alone take a few hundred MB of graphics
 * memory there. So Automatic starts them on Faster (1K textures, less to download), and only steps down from there.
 */
export function startPreset(choice) {
  return choice === 'low' || (choice === 'auto' && touchFirst()) ? 'low' : 'high';
}

/** What the person chose: 'auto' (default), 'high' or 'low'. A ?q=low in the address wins. */
export function chosenQuality() {
  const q = new URLSearchParams(location.search).get('q');
  if (q === 'high' || q === 'low' || q === 'auto') return q;
  try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; }
}
export function rememberQuality(choice) { try { localStorage.setItem(KEY, choice); } catch { /* private mode */ } }

/**
 * Watches the frame rate. When the choice is 'auto' it first trims resolution, then switches to low.
 *   tick(dt) every frame; onDrop(step) is called with 'resolution' then 'low'.
 */
export class FrameWatch {
  constructor({ onDrop, enabled = true }) {
    this.onDrop = onDrop;
    this.enabled = enabled;
    this.fps = 60;
    this.warmup = 4;      // seconds ignored after start or after any change (loading hitches)
    this.slowFor = 0;     // seconds spent under the threshold
    this.step = 0;        // 0 = nothing done, 1 = resolution trimmed, 2 = low
    this._acc = 0; this._frames = 0;
  }
  /** Call after anything that makes frame times unrepresentative (loading, resizing, mode change). */
  settle(seconds = 3) { this.warmup = Math.max(this.warmup, seconds); this.slowFor = 0; }
  tick(dt) {
    if (dt <= 0 || dt > 1) return; // tab was hidden
    this._acc += dt; this._frames++;
    if (this._acc < 0.5) return;
    this.fps = this._frames / this._acc;
    const span = this._acc;
    this._acc = 0; this._frames = 0;
    if (this.warmup > 0) { this.warmup -= span; return; }
    if (!this.enabled || this.step >= 2 || document.hidden) return;
    const limit = this.step === 0 ? 48 : 40;
    this.slowFor = this.fps < limit ? this.slowFor + span : Math.max(0, this.slowFor - span);
    if (this.slowFor >= 3) {
      this.step++;
      this.slowFor = 0;
      this.warmup = 3;
      this.onDrop(this.step === 1 ? 'resolution' : 'low');
    }
  }
}
