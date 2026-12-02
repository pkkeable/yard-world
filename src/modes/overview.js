// Overview mode: look at the whole yard from above and orbit around it.
//   Drag to turn, scroll to zoom, right-drag (or two fingers) to slide.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export class OverviewMode {
  constructor(app) {
    this.app = app;
    this.name = 'overview';
    this.camera = new THREE.PerspectiveCamera(42, 1, 1, 4000);
    this.controls = new OrbitControls(this.camera, app.canvas);
    this.controls.enabled = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.47; // never below the ground
    this.controls.minDistance = 18;
    this.controls.maxDistance = 220;
    this.controls.zoomSpeed = 0.8;
    this.reset();
  }

  /** The starting view: above and behind the back wall, looking at the house. */
  reset() {
    const { width, depth } = this.app.store.layout.yard;
    this.controls.target.set(width / 2, 2, depth * 0.42);
    this.camera.position.set(width / 2, 58, depth + 44);
    this.controls.update();
  }

  enter() { this.controls.enabled = true; }
  exit() { this.controls.enabled = false; }
  onResize(w, h) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  update() {
    this.controls.update();
    // keep the point you orbit around inside the neighbourhood of the yard
    const t = this.controls.target, { width, depth } = this.app.store.layout.yard;
    t.x = Math.max(-10, Math.min(width + 10, t.x));
    t.z = Math.max(-20, Math.min(depth + 10, t.z));
    t.y = Math.max(0, Math.min(15, t.y));
  }
}
