// Path light: a small low-voltage garden light, about 1.6 ft tall — thin black stem, shallow "hat" shade,
// a small warm lens under the hat. All path lights are drawn with two meshes: the black metal and the lenses.
// (No real light is cast: the lens only glows faintly.)
import * as THREE from 'three';

const HEIGHT = 1.6;     // ground to the top of the finial
const HAT_R = 0.29;     // 7 in shade
const STEM_R = 0.021;   // 1/2 in stem

/** Turn a geometry inside out (for the underside of the hat). */
function flipped(g) {
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}

/** Open cone / tube between two heights. */
function shell(rTop, rBottom, y0, y1, segments) {
  const g = new THREE.CylinderGeometry(rTop, rBottom, y1 - y0, segments, 1, true);
  g.translate(0, (y0 + y1) / 2, 0);
  return g;
}

/** One light standing on the origin: { metal: [geometries], lens: [geometries] }. */
function lightParts(geo) {
  const hatRim = HEIGHT - 0.2, hatTop = HEIGHT - 0.05;     // the hat: rim at 1.40, crown at 1.55
  const lens0 = hatRim - 0.105, lens1 = hatRim + 0.055;    // glass from 1.295 to 1.455 (up inside the hat)
  const metal = [
    geo.cylinder(0.036, 0.048, 0.07, { segments: 8, at: [0, -0.02, 0] }),             // collar at the ground
    geo.cylinder(STEM_R, STEM_R, lens0 - 0.04, { segments: 6 }),                        // stem
    geo.cylinder(0.052, 0.03, 0.05, { segments: 10, at: [0, lens0 - 0.05, 0] }),        // lamp holder under the glass
    shell(0.03, HAT_R, hatRim, hatTop, 18),                                              // hat, top side
    flipped(shell(0.03, HAT_R - 0.012, hatRim + 0.004, hatTop - 0.012, 18)),            // hat, underside
    shell(HAT_R, HAT_R, hatRim - 0.014, hatRim, 18),                                     // rolled rim, outside
    flipped(shell(HAT_R - 0.012, HAT_R - 0.012, hatRim - 0.014, hatRim + 0.004, 18)),   // rolled rim, inside
    geo.cylinder(0.03, 0.03, 0.012, { segments: 10, at: [0, hatTop - 0.006, 0] }),      // crown cap
    geo.cylinder(0.012, 0.02, 0.05, { segments: 6, at: [0, hatTop, 0] }),               // finial
  ];
  // close the underside of the rolled rim
  const lip = new THREE.RingGeometry(HAT_R - 0.012, HAT_R, 18, 1);
  lip.rotateX(Math.PI / 2);
  lip.translate(0, hatRim - 0.014, 0);
  metal.push(lip);
  const lens = [geo.cylinder(0.043, 0.043, lens1 - lens0, { segments: 10, at: [0, lens0, 0] })];
  return { metal, lens };
}

export default {
  type: 'path_light',
  label: 'Path light',
  category: 'lighting',
  defaults: {},
  fields: [],
  coversGround: false,
  solid: false,
  footprint() { return { kind: 'circle', radius: HAT_R }; },

  buildBatch(pieces, ctx) {
    const { geo, mat } = ctx;
    const metal = [], lens = [];
    for (const p of pieces) {
      const w = p.world || { x: p.x ?? 0, z: p.z ?? 0, rot: p.rot ?? 0 };
      const parts = lightParts(geo);
      for (const g of parts.metal) metal.push(g.translate(w.x, p.baseHeight ?? 0, w.z));
      for (const g of parts.lens) lens.push(g.translate(w.x, p.baseHeight ?? 0, w.z));
    }
    const group = new THREE.Group();
    group.name = 'path-lights';
    group.add(geo.mesh(metal, mat('steel_black'), { name: 'path-light-metal' }));
    const glow = new THREE.MeshStandardMaterial({ color: '#fff3dc', emissive: '#ffc98a', emissiveIntensity: 0.55, roughness: 0.35 });
    glow.name = 'path light lens';
    glow.userData.owned = true;
    group.add(geo.mesh(lens, glow, { cast: false, receive: false, name: 'path-light-lens' }));
    return group;
  },
};
