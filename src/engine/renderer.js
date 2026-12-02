// The WebGL renderer and the post-processing chain.
//   high: scene -> ambient occlusion (N8AO, half resolution) -> filmic tone mapping -> SMAA
//   low:  scene straight to the screen with hardware anti-aliasing and tone mapping
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { N8AOPass } from 'n8ao';
import { EXPOSURE } from './environment.js';

export class Renderer {
  constructor(canvas, preset) {
    this.canvas = canvas;
    this.preset = preset;
    this.pixelRatioCap = preset.maxPixelRatio;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.three = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = EXPOSURE;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // soft PCF in three r182+
    renderer.shadowMap.autoUpdate = false;        // app.js decides when the shadow map is redrawn
    renderer.info.autoReset = false;
    this.stats = { calls: 0, triangles: 0 };
    this.composer = null;
    this.ao = null;
    this._camera = null;
    this._scene = null;
    this.resize();
  }

  get maxAnisotropy() { return this.three.capabilities.getMaxAnisotropy(); }

  /** Switch quality live (shadows are handled by environment.js; this covers AO, AA and resolution). */
  setPreset(preset) {
    this.preset = preset;
    this.pixelRatioCap = preset.maxPixelRatio;
    this._disposeComposer();
    this.resize();
  }

  /** Lower the resolution cap (used by the automatic fallback before dropping to low). */
  capPixelRatio(cap) { this.pixelRatioCap = Math.min(this.pixelRatioCap, cap); this.resize(); }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const pr = Math.min(window.devicePixelRatio || 1, this.pixelRatioCap);
    this.width = w; this.height = h; this.pixelRatio = pr;
    this.three.setPixelRatio(pr);
    this.three.setSize(w, h, false);
    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }
  }

  _disposeComposer() {
    if (!this.composer) return;
    for (const pass of this.composer.passes) pass.dispose?.();
    // N8AOPass has no dispose of its own: free everything it made by hand, or it piles up on every quality
    // switch: its render targets (with their depth textures), the depth atlas, the noise texture, and the
    // shader materials of its full-screen helpers
    const ao = this.ao;
    if (ao) {
      for (const [key, v] of Object.entries(ao)) {
        if (!v || typeof v.dispose !== 'function') continue;
        if (v.isRenderTarget) { v.depthTexture?.dispose?.(); v.dispose(); }
        else if (v.isTexture || v.isMaterial) v.dispose();
        else if (key === 'depthMipAtlas' || /(Quad|CopyPass)$/.test(key)) v.dispose(); // helpers: a material, some a target
      }
    }
    this.composer.dispose();
    this.composer = null;
    this.ao = null;
  }

  _buildComposer(scene, camera) {
    const composer = new EffectComposer(this.three);
    composer.setPixelRatio(this.pixelRatio);
    composer.setSize(this.width, this.height);
    const ao = new N8AOPass(scene, camera, this.width * this.pixelRatio, this.height * this.pixelRatio);
    ao.configuration.gammaCorrection = false; // OutputPass does tone mapping and sRGB
    ao.configuration.aoRadius = 1.6;          // feet
    ao.configuration.distanceFalloff = 1.0;
    ao.configuration.intensity = 2.6;
    ao.configuration.halfRes = true;
    ao.configuration.color = new THREE.Color(0.02, 0.03, 0.02);
    ao.setQualityMode('Medium');
    composer.addPass(ao);
    composer.addPass(new OutputPass());
    composer.addPass(new SMAAPass());
    this.composer = composer;
    this.ao = ao;
    this._scene = scene; this._camera = camera;
  }

  render(scene, camera) {
    const info = this.three.info;
    info.reset();
    if (this.preset.ao) {
      if (!this.composer || this._scene !== scene) { this._disposeComposer(); this._buildComposer(scene, camera); }
      if (this._camera !== camera) { this.ao.camera = camera; this._camera = camera; }
      this.composer.render();
    } else {
      this.three.render(scene, camera);
    }
    this.stats.calls = info.render.calls;
    this.stats.triangles = info.render.triangles;
  }
}
