// Overview mode: look at the whole yard from above and orbit around it.
//   Drag to turn, scroll to zoom, right-drag (or two fingers) to slide.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const MAX_DISTANCE = 220; // feet: how far out you can zoom (further on a narrow screen, see reset)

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
    this.controls.maxDistance = MAX_DISTANCE;
    this.controls.zoomSpeed = 0.8;
    this._startPose = null; // where reset() put the camera: while it is still there, a new screen shape re-frames it
    this.reset();
  }

  /**
   * The starting view: above and behind the back wall, looking at the house. On a screen much narrower than a
   * computer's (a phone, above all held upright) the camera backs away along the same line until the four corners
   * of the yard are on screen, and the zoom-out limit moves with it. Wider screens keep the view they always had.
   */
  reset() {
    const { width, depth } = this.app.store.layout.yard;
    const target = this.controls.target.set(width / 2, 2, depth * 0.42);
    const start = new THREE.Vector3(width / 2, 58, depth + 44).sub(target);
    const corners = [[0, 0], [width, 0], [0, depth], [width, depth]].map(([x, z]) => new THREE.Vector3(x, 0, z));
    const onScreen = () => corners.every((c) => { const v = c.clone().project(this.camera); return Math.abs(v.x) <= 0.94 && Math.abs(v.y) <= 0.94; });
    let scale = 1;
    for (;;) {
      this.camera.position.copy(start).multiplyScalar(scale).add(target);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      if (this.camera.aspect >= 1.4 || scale >= 4 || onScreen()) break;
      scale *= 1.05;
    }
    this.controls.maxDistance = Math.max(MAX_DISTANCE, start.length() * scale * 1.15);
    this.controls.update();
    this._startPose = this.camera.position.clone();
  }

  enter() { this.controls.enabled = true; }
  exit() { this.controls.enabled = false; }
  onResize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // not turned or zoomed yet (by a person or a script): frame the yard for the new shape
    if (this._startPose && this._startPose.distanceTo(this.camera.position) < 0.01) this.reset();
  }
  update() {
    this.controls.update();
    // keep the point you orbit around inside the neighbourhood of the yard
    const t = this.controls.target, { width, depth } = this.app.store.layout.yard;
    t.x = Math.max(-10, Math.min(width + 10, t.x));
    t.z = Math.max(-20, Math.min(depth + 10, t.z));
    t.y = Math.max(0, Math.min(15, t.y));
  }
}
