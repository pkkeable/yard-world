// Hooks for the screenshot script (scripts/screenshots.mjs) and for poking at the app from the
// browser console: window.__yard.view('eye'), window.__yard.measure().
import * as THREE from 'three';

export function installDebug(app) {
  const params = new URLSearchParams(location.search);
  const api = {
    app,
    /**
     * Named camera views for screenshots and measurements:
     *   eye       eye level at the back wall, facing the house
     *   terrace   standing on the first slab (the terrace), looking across it toward the pool
     *   pool      standing beside the first pool, looking along it
     *   top       straight down, the whole yard (the plan view)
     *   overview  the starting view, above and behind the back wall
     *   stand:<x>:<z>:<lookX>:<lookZ>[:<lookY>]   stand anywhere and look at a point
     *   focus:<id>[:<degrees around>[:<distance scale>]]   look at one thing
     */
    async view(name) {
      const { width, depth } = app.store.layout.yard;
      const first = (type) => app.store.layout.pieces.find((p) => p.type === type && !p.parent);
      if (name === 'eye') {
        app.setMode('walk');
        app.modes.walk.place(width / 2, depth - 2.2, [width / 2, 4.6, 0]);
      } else if (name === 'terrace') {
        app.setMode('walk');
        const t = first('slab') || { x: width * 0.3, z: depth * 0.25, width: 20, depth: 12 };
        const hw = (t.width ?? 20) / 2, hd = (t.depth ?? 12) / 2, pool = first('pool');
        // Stand well inside the terrace (inside the posts of a pergola on it), at the end away from the pool,
        // and look along the table toward the water. With no pool, look across the terrace into the yard.
        const toward = pool ? Math.sign(pool.x - t.x) || 1 : (t.x > width / 2 ? -1 : 1);
        const look = pool ? [pool.x, 3.2, pool.z + 1] : [t.x + toward * hw * 2.2, 3.2, t.z + hd * 2.4];
        app.modes.walk.place(t.x - toward * Math.max(0, hw - 4.5), t.z + 1, look);
      } else if (name === 'pool') {
        app.setMode('walk');
        const pool = first('pool') || { x: width / 2, z: depth / 2, width: 28, depth: 14 };
        const hw = (pool.width ?? 28) / 2, hd = (pool.depth ?? 14) / 2;
        app.modes.walk.place(pool.x + hw + 3.2, pool.z + hd + 3.2, [pool.x - hw * 0.6, 0.5, pool.z - hd * 0.4]);
      } else if (name.startsWith('stand:')) {
        const [, x, z, lx, lz, ly = '3'] = name.split(':');
        app.setMode('walk');
        app.modes.walk.place(Number(x), Number(z), [Number(lx), Number(ly), Number(lz)]);
      } else if (name === 'top') {
        if (app.modes.edit) { app.setMode('edit'); if (params.get('ui') === '0') app.modes.edit.setOption('clipRoofs', false); app.modes.edit.fit?.(); }
        else { app.setMode('overview'); const o = app.modes.overview; o.controls.target.set(width / 2, 0, depth / 2 - 4); o.camera.position.set(width / 2, 130, depth / 2 - 3.9); o.controls.update(); }
      } else if (name.startsWith('focus:')) {
        const [, id, deg = '25', scale = '1'] = name.split(':');
        const item = app.store.get(id);
        app.setMode('overview');
        if (item) {
          const pts = app.world.outlineOf(item);
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
          const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
          const size = Math.max(4, maxX - minX, maxZ - minZ, (item.height ?? item.postHeight ?? item.wallHeight ?? 3) * 1.4);
          const dist = size * 1.9 * Number(scale), a = (Number(deg) * Math.PI) / 180;
          const o = app.modes.overview;
          o.controls.minDistance = 2;
          o.controls.target.set(cx, Math.min(4, size * 0.25), cz);
          o.camera.position.set(cx + Math.sin(a) * dist, size * 0.75 + 2, cz + Math.cos(a) * dist);
          o.controls.update();
        }
      } else {                         // the starting view: above and behind the back wall
        app.setMode('overview');
        app.modes.overview.reset();
      }
      await app.settled(8);
    },
    /** Render `frames` frames flat out and report the average cost. Not tied to the screen's refresh rate. */
    async measure(frames = 120) {
      await app.settled(4);
      const gl = app.renderer.three.getContext();
      const px = new Uint8Array(4);
      app.paused = true;
      const camera = app.mode.camera;
      const run = (n) => { for (let i = 0; i < n; i++) { app.world.update(1 / 60, camera); app.environment.update(camera); if (i % 6 === 0) app.renderer.three.shadowMap.needsUpdate = true; app.renderer.render(app.scene, camera); } gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      run(10);
      const t0 = performance.now();
      run(frames);
      const ms = (performance.now() - t0) / frames;
      app.paused = false;
      const info = app.renderer.three.info;
      return {
        msPerFrame: +ms.toFixed(2), fps: +(1000 / ms).toFixed(0), calls: app.renderer.stats.calls, triangles: app.renderer.stats.triangles,
        geometries: info.memory.geometries, textures: info.memory.textures, quality: app.preset.name,
        size: [app.renderer.width, app.renderer.height], pixelRatio: app.renderer.pixelRatio,
        gpu: (() => { const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })(),
      };
    },
    three: THREE,
  };
  window.__yard = api;
  if (params.get('ui') === '0') document.documentElement.classList.add('no-ui');
  return api;
}
