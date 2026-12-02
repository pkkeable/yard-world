// Patio umbrella: a weighted base, a pole and an eight-sided canopy with a small vent cap.
// Two meshes: canopy, and pole + base.

export default {
  type: 'patio_umbrella',
  label: 'Patio umbrella',
  category: 'furniture',
  defaults: { diameter: 9, height: 8.5, color: '#ece8df' },
  fields: [
    { key: 'diameter', label: 'Canopy width', unit: 'ft', min: 5, max: 14, step: 0.5 },
    { key: 'height', label: 'Height', unit: 'ft', min: 6.5, max: 11, step: 0.25 },
    { key: 'color', label: 'Canopy colour', type: 'color' },
  ],
  coversGround: false,
  solid: false,
  footprint(p) { return { kind: 'circle', radius: p.diameter / 2 }; },
  colliders() { return [{ kind: 'circle', x: 0, z: 0, radius: 0.75 }]; },
  build(p, ctx) {
    const { geo, mat, THREE } = ctx;
    const r = Math.max(2, p.diameter / 2), H = Math.max(6, p.height);
    const rise = r * 0.3, eave = H - rise - 0.25;
    const canopy = [
      geo.cylinder(0.5, r, rise, { segments: 8, at: [0, eave, 0] }),
      geo.cylinder(0.06, 0.95, 0.3, { segments: 8, at: [0, eave + rise + 0.03, 0] }),
      geo.cylinder(r, r, 0.14, { segments: 8, at: [0, eave - 0.14, 0], open: true }),
    ];
    const frame = [
      geo.cylinder(0.075, 0.075, H, { segments: 10 }),
      geo.cylinder(0.85, 0.95, 0.22, { segments: 20 }),
      geo.cylinder(0.16, 0.2, 0.7, { segments: 12, at: [0, 0.22, 0] }),
    ];
    // ribs under the canopy, from the pole out to each corner
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8, len = Math.hypot(r - 0.1, rise * 0.9);
      const g = geo.box(len, 0.05, 0.05);
      g.rotateZ(-Math.atan2(rise * 0.9, r - 0.1));
      g.translate((r - 0.1) / 2, eave + rise * 0.45 - 0.06, 0);
      g.rotateY(a);
      frame.push(g);
    }
    const group = new THREE.Group();
    const top = geo.mesh(canopy, mat('painted_wall', { color: p.color || '#ece8df' }), { name: 'umbrella-canopy' });
    group.add(top);
    group.add(geo.mesh(frame, mat('steel_black'), { name: 'umbrella-frame' }));
    return group;
  },
};
