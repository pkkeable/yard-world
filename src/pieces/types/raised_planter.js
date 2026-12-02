// Raised wooden garden bed: corner posts, stacked horizontal boards, a flat cap rail, soil inside.
// Two meshes: wood and soil. The origin is the middle of the bed on the ground; the long side runs along x.

const POST = 0.29;        // 4x4 post
const BOARD_T = 0.125;    // 2x6 boards, 1.5 in thick
const CAP_W = 0.46, CAP_T = 0.125;

export default {
  type: 'raised_planter',
  label: 'Raised planter bed',
  category: 'garden',
  defaults: { width: 6, depth: 2.2, height: 2 },
  fields: [
    { key: 'width', label: 'Length', unit: 'ft', min: 2, max: 16, step: 0.5 },
    { key: 'depth', label: 'Width', unit: 'ft', min: 1, max: 6, step: 0.25 },
    { key: 'height', label: 'Height', unit: 'ft', min: 0.5, max: 4, step: 0.25 },
  ],
  coversGround: true,
  solid: true,
  /** Plants placed in the planter (its "parent") grow from the soil, a few inches below the cap rail. */
  surfaceHeight(p) { return p.height - 0.25; },
  footprint(p) { return { kind: 'rect', width: p.width, depth: p.depth }; },
  build(p, ctx) {
    const { geo, mat, THREE } = ctx;
    const w = p.width, d = p.depth, h = p.height;
    const hw = w / 2, hd = d / 2;
    const wood = [];
    let seed = ctx.hash(p.id || 'planter') % 97;
    // corner posts (and a mid post on long beds)
    const postX = [-hw + POST / 2, hw - POST / 2];
    if (w > 7) postX.push(0);
    for (const x of postX) for (const z of [-hd + POST / 2, hd - POST / 2]) wood.push(geo.board(h - CAP_T, POST, POST, { axis: 'y', at: [x, (h - CAP_T) / 2, z], seed: ++seed }));
    // stacked boards on the four sides, with a hairline gap between courses
    const rows = Math.max(1, Math.round((h - CAP_T) / 0.46));
    const rowH = (h - CAP_T) / rows;
    for (let r = 0; r < rows; r++) {
      const y = rowH * (r + 0.5);
      const bh = rowH - 0.02;
      for (const z of [-hd + BOARD_T / 2 + 0.03, hd - BOARD_T / 2 - 0.03]) wood.push(geo.board(w - POST * 2 + 0.02, bh, BOARD_T, { axis: 'x', at: [0, y, z], seed: ++seed }));
      for (const x of [-hw + BOARD_T / 2 + 0.03, hw - BOARD_T / 2 - 0.03]) wood.push(geo.board(d - POST * 2 + 0.02, BOARD_T, bh, { axis: 'z', at: [x, y, 0], seed: ++seed }));
    }
    // cap rail, overhanging a little
    const o = 0.06, y = h - CAP_T / 2;
    wood.push(geo.board(w + o * 2, CAP_T, CAP_W, { axis: 'x', at: [0, y, -hd + CAP_W / 2 - o], seed: ++seed }));
    wood.push(geo.board(w + o * 2, CAP_T, CAP_W, { axis: 'x', at: [0, y, hd - CAP_W / 2 + o], seed: ++seed }));
    wood.push(geo.board(d - CAP_W * 2 + o * 2, CAP_W, CAP_T, { axis: 'z', at: [-hw + CAP_W / 2 - o, y, 0], seed: ++seed }));
    wood.push(geo.board(d - CAP_W * 2 + o * 2, CAP_W, CAP_T, { axis: 'z', at: [hw - CAP_W / 2 + o, y, 0], seed: ++seed }));
    const group = new THREE.Group();
    group.add(geo.mesh(wood, mat('wood_cedar'), { name: 'raised-planter-wood' }));
    // soil a few inches below the cap, slightly mounded
    const soil = new THREE.PlaneGeometry(w - 0.3, d - 0.3, 8, 3);
    soil.rotateX(-Math.PI / 2);
    const pos = soil.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const fx = 1 - Math.abs(pos.getX(i)) / (w / 2), fz = 1 - Math.abs(pos.getZ(i)) / (d / 2);
      pos.setY(i, h - 0.3 + 0.08 * Math.min(1, fx * 3) * Math.min(1, fz * 3));
    }
    soil.computeVertexNormals();
    geo.projectUV(soil);
    group.add(geo.mesh(soil, mat('soil'), { cast: false, name: 'raised-planter-soil' }));
    return group;
  },
};
