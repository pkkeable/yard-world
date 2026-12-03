// The app: owns the renderer, the scene, the layout store and the three modes, and runs the frame loop.
import * as THREE from 'three';
import { Renderer } from './engine/renderer.js';
import { Environment } from './engine/environment.js';
import { Materials } from './engine/materials.js';
import { World } from './engine/world.js';
import { PRESETS, chosenQuality, rememberQuality, startPreset, FrameWatch } from './engine/quality.js';
import { onProgress, whenIdle } from './engine/assets.js';
import { Store } from './layout/store.js';
import { loadPieceTypes } from './pieces/index.js';
import { loadSpecies } from './plants/index.js';
import { WalkMode } from './modes/walk.js';
import { OverviewMode } from './modes/overview.js';
import { EditMode } from './modes/edit.js';

export class App {
  constructor(canvas) {
    this.canvas = canvas;
    this.store = new Store();
    this.scene = new THREE.Scene();
    this.choice = chosenQuality();                       // 'auto' | 'high' | 'low'
    this.preset = PRESETS[startPreset(this.choice)];
    this.modes = {};
    this.mode = null;
    this.ui = null;
    this.listeners = new Set();
    this.clock = new THREE.Timer();
    this.frame = 0;
    this.paused = false;
  }

  /** Subscribe to app events: fn(name, data). Names: 'mode', 'quality', 'time', 'fps'. */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(name, data) { for (const fn of [...this.listeners]) fn(name, data); }

  async init(layout) {
    this.renderer = new Renderer(this.canvas, this.preset);
    this.materials = await Materials.create(this.preset);
    this.loadedTextures = this.preset.textures; // the texture size the page loaded with; a live quality switch keeps it
    this.environment = new Environment(this.scene, this.renderer, this.preset);
    await Promise.all([loadPieceTypes(), loadSpecies(), this.environment.load()]);
    this.store.load(layout);
    this.world = new World({ scene: this.scene, store: this.store, materials: this.materials, preset: this.preset, environment: this.environment, renderer: this.renderer.three });
    this.hours = Number(new URLSearchParams(location.search).get('time')) || this.store.layout.site?.time || 14;
    this.environment.setSite(this.store.layout.site, this.store.layout.yard);
    this.environment.setTime(this.hours);
    this.store.on((evt) => {
      if (evt.kind === 'load' || evt.kind === 'site' || evt.kind === 'yard') this.environment.setSite(this.store.layout.site, this.store.layout.yard);
      for (const m of Object.values(this.modes)) m.invalidate?.(evt);
      this._shadowDirty = true;
      this.watch?.settle(1.5);
    });

    this.modes.walk = new WalkMode(this);
    this.modes.overview = new OverviewMode(this);
    this.modes.edit = new EditMode(this);
    this.watch = new FrameWatch({ enabled: this.choice === 'auto', onDrop: (step) => this._autoDrop(step) });
    onProgress(({ pending }) => { if (pending > 0) this.watch.settle(3); });

    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => this.watch.settle(2));
    this.resize();
    this.setMode('overview');
    this.renderer.three.setAnimationLoop(() => this.tick());
  }

  setMode(name) {
    const next = this.modes[name];
    if (!next || next === this.mode) return;
    this.mode?.exit?.();
    this.mode = next;
    next.onResize?.(this.renderer.width, this.renderer.height);
    next.enter?.();
    this.watch?.settle(2);
    this.emit('mode', name);
  }

  /** Clock time for the sun, in hours (14.5 = 2:30 pm). */
  setTime(hours) {
    this.hours = hours;
    this.environment.setTime(hours);
    this._shadowDirty = true;
    this.emit('time', hours);
  }

  /**
   * 'auto' | 'high' | 'low'. Everything switches now except texture size: the textures already loaded stay
   * (see `loadedTextures`), and the other size is used from the next time the page loads.
   */
  setQuality(choice) {
    this.choice = choice;
    rememberQuality(choice);
    this._applyPreset(PRESETS[startPreset(choice)]);
    this.renderer.pixelRatioCap = this.preset.maxPixelRatio; // undo any automatic resolution trim
    this.renderer.resize();
    this.watch.enabled = choice === 'auto';
    this.watch.step = 0;
    this.watch.settle(3); // a fresh start: slow seconds counted under the previous setting do not carry over
    this.emit('quality', { choice, preset: this.preset.name, auto: false });
  }

  _applyPreset(preset) {
    if (preset === this.preset) return;
    this.preset = preset;
    this.materials.preset = preset;
    this.renderer.setPreset(preset);
    this.environment.setPreset(preset);
    this.world.setPreset(preset);
    this.watch?.settle(3);
  }

  _autoDrop(step) {
    if (step === 'resolution') { this.renderer.capPixelRatio(1); return; }
    if (this.preset === PRESETS.low) return; // already there (a phone or tablet starts on it)
    this._applyPreset(PRESETS.low);
    this.emit('quality', { choice: this.choice, preset: 'low', auto: true });
  }

  resize() {
    this.renderer.resize();
    for (const m of Object.values(this.modes)) m.onResize?.(this.renderer.width, this.renderer.height);
    this.watch?.settle(1.5);
  }

  tick() {
    this.clock.update();
    const dt = Math.min(0.1, this.clock.getDelta());
    if (this.paused) return;
    this.frame++;
    this.watch.tick(dt);
    const mode = this.mode;
    mode.update?.(dt);
    const camera = mode.camera;
    this.world.update(dt, camera);
    this.environment.update(camera);
    // the shadow map is the most expensive thing drawn: refresh it about 10 times a second (enough for
    // leaves swaying) and at once when the sun or the layout changes
    this._shadowClock = (this._shadowClock ?? 0) + dt;
    const sm = this.renderer.three.shadowMap;
    if (this._shadowDirty || this.world.plants.changed || this._shadowClock > 0.1) {
      sm.needsUpdate = true; this._shadowClock = 0; this._shadowDirty = false; this.world.plants.changed = false;
    }
    this.renderer.render(this.scene, camera);
    mode.afterRender?.();
    if (this.frame % 30 === 0) this.emit('fps', { fps: this.watch.fps, calls: this.renderer.stats.calls, triangles: this.renderer.stats.triangles });
  }

  /** Resolves when all files are loaded and a few frames have been drawn. */
  async settled(frames = 6) {
    await whenIdle(300);
    const target = this.frame + frames;
    await new Promise((resolve) => { const wait = () => (this.frame >= target ? resolve() : requestAnimationFrame(wait)); wait(); });
    await whenIdle(200);
  }
}
