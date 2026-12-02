// Walk mode: first person, eye height 5.5 ft.
//   W A S D or arrow keys to move (left / right arrows turn), mouse to look, Shift to go faster.
//   Click the view to look around with the mouse; Esc gives the mouse back.
// You cannot walk through fences, the house, or anything a piece marks as solid.
import * as THREE from 'three';
import { pointInPolygon, closestOnSegment } from '../layout/shapes.js';

const EYE = 5.5;
const RADIUS = 0.85;      // body radius in feet
const WALK = 4.6, RUN = 10; // feet per second
const TURN = 1.9;         // radians per second for arrow-key turning

export class WalkMode {
  constructor(app) {
    this.app = app;
    this.name = 'walk';
    this.camera = new THREE.PerspectiveCamera(64, 1, 0.3, 3000);
    this.pos = new THREE.Vector3(30, EYE, 36);
    this.yaw = 0;      // 0 looks toward the house (-z); positive turns left
    this.pitch = -0.06;
    this.keys = new Set();
    this.locked = false;
    this.dragging = false;
    this._colliders = null;
    this._bind();
    this.reset();
  }

  /** Stand at the middle of the back wall, facing the house. */
  reset() {
    const { width, depth } = this.app.store.layout.yard;
    this.pos.set(width / 2, EYE, depth - 2.2);
    this.yaw = 0; this.pitch = -0.05;
    this._apply();
  }

  /** Put the walker somewhere specific (used by the screenshot views). lookAt: [x, y, z]. */
  place(x, z, lookAt) {
    this.pos.set(x, EYE, z);
    if (lookAt) {
      const dx = lookAt[0] - x, dy = lookAt[1] - EYE, dz = lookAt[2] - z;
      this.yaw = Math.atan2(-dx, -dz);
      this.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }
    this._apply();
  }

  _bind() {
    const canvas = this.app.canvas;
    this._onKey = (e) => {
      if (!this.active || e.target.matches?.('input, textarea, select')) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift', 'q', 'e'].includes(k)) {
        if (e.type === 'keydown') this.keys.add(k); else this.keys.delete(k);
        if (k.startsWith('Arrow')) e.preventDefault();
      }
    };
    window.addEventListener('keydown', this._onKey);
    window.addEventListener('keyup', this._onKey);
    window.addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('click', () => {
      if (this.active && !this.locked && !this._dragged) canvas.requestPointerLock?.()?.catch?.(() => {});
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      this.app.ui?.setWalkHint?.(this.locked);
    });
    // mouse look: free while locked, or by holding the button down when the browser will not lock
    canvas.addEventListener('pointerdown', (e) => { if (this.active && !this.locked) { this.dragging = true; this._dragged = false; this._last = [e.clientX, e.clientY]; } });
    window.addEventListener('pointerup', () => { this.dragging = false; });
    window.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      let dx = 0, dy = 0;
      if (this.locked) { dx = e.movementX; dy = e.movementY; }
      else if (this.dragging) {
        dx = e.clientX - this._last[0]; dy = e.clientY - this._last[1];
        this._last = [e.clientX, e.clientY];
        if (Math.abs(dx) + Math.abs(dy) > 2) this._dragged = true;
      } else return;
      this.yaw -= dx * 0.0023;
      this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch - dy * 0.0023));
    });
  }

  enter() {
    this.active = true;
    this._colliders = null;
    this.app.ui?.setWalkHint?.(false);
  }
  exit() {
    this.active = false;
    this.keys.clear();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  onResize(w, h) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  /** The layout changed: fetch fresh colliders next frame. */
  invalidate() { this._colliders = null; }

  update(dt) {
    const k = this.keys;
    if (k.has('ArrowLeft') || k.has('q')) this.yaw += TURN * dt;
    if (k.has('ArrowRight') || k.has('e')) this.yaw -= TURN * dt;
    let f = 0, s = 0;
    if (k.has('w') || k.has('ArrowUp')) f += 1;
    if (k.has('s') || k.has('ArrowDown')) f -= 1;
    if (k.has('d')) s += 1;
    if (k.has('a')) s -= 1;
    if (f || s) {
      const len = Math.hypot(f, s);
      const speed = (k.has('Shift') ? RUN : WALK) * dt;
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      // forward is (-sin, -cos) in (x, z); right is (cos, -sin)
      const dx = ((-sin * f + cos * s) / len) * speed;
      const dz = ((-cos * f - sin * s) / len) * speed;
      this._move(dx, dz);
    }
    this._apply();
  }

  _move(dx, dz) {
    if (!this._colliders) this._colliders = this.app.world.colliders();
    const { width, depth } = this.app.store.layout.yard;
    const back = this.app.world.lawn.pastHouse ?? 12;
    // take the step in small bites so thin walls are never skipped
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (RADIUS * 0.5)));
    for (let i = 0; i < steps; i++) {
      let x = this.pos.x + dx / steps, z = this.pos.z + dz / steps;
      for (let pass = 0; pass < 3; pass++) {
        for (const c of this._colliders) {
          if (c.kind === 'circle') {
            const ox = x - c.x, oz = z - c.z, dist = Math.hypot(ox, oz), min = c.radius + RADIUS;
            if (dist < min) { const d = dist || 1e-4; x = c.x + (ox / d) * min; z = c.z + (oz / d) * min; }
          } else {
            const pts = c.points;
            let best = null;
            for (let j = 0; j < pts.length; j++) {
              const q = closestOnSegment([x, z], pts[j], pts[(j + 1) % pts.length]);
              if (!best || q.dist < best.dist) best = q;
            }
            if (!best) continue;
            const inside = pointInPolygon(x, z, pts);
            if (inside) {
              // push out through the nearest edge
              const ox = best.x - x, oz = best.z - z, d = Math.hypot(ox, oz) || 1e-4;
              x = best.x + (ox / d) * RADIUS; z = best.z + (oz / d) * RADIUS;
            } else if (best.dist < RADIUS) {
              const ox = x - best.x, oz = z - best.z, d = best.dist || 1e-4;
              x = best.x + (ox / d) * RADIUS; z = best.z + (oz / d) * RADIUS;
            }
          }
        }
      }
      // never leave the fenced area, whatever the pieces say
      x = Math.max(RADIUS + 0.3, Math.min(width - RADIUS - 0.3, x));
      z = Math.max(-back + RADIUS + 0.3, Math.min(depth - RADIUS - 0.3, z));
      this.pos.x = x; this.pos.z = z;
    }
  }

  _apply() {
    this.camera.position.copy(this.pos);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
