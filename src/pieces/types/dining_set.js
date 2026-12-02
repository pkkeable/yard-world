// Outdoor dining set: a plank-top table with chairs round it (4, 6 or 8). The table's long side
// runs along x. One mesh. The origin is the middle of the table on the ground.

const TABLE_H = 2.45, TABLE_W = 3.2;
const SEAT_H = 1.45, CHAIR_W = 1.55, CHAIR_D = 1.6, BACK_H = 2.85;

const tableLength = (seats) => (seats >= 8 ? 8 : seats >= 6 ? 6 : 3.6);

/** Chair places: [x, z, turn] with turn in radians; a chair at turn 0 faces +z. */
function places(seats) {
  const L = tableLength(seats), out = [];
  const perSide = seats >= 8 ? 3 : 2, ends = seats >= 6;
  const reach = TABLE_W / 2 + 0.45;
  for (let i = 0; i < perSide; i++) {
    const x = perSide === 1 ? 0 : -L / 2 + 1.0 + ((L - 2.0) * i) / (perSide - 1);
    out.push([x, -reach, 0], [x, reach, Math.PI]);
  }
  if (ends) out.push([-L / 2 - 0.5, 0, Math.PI / 2], [L / 2 + 0.5, 0, -Math.PI / 2]);
  return out;
}

function chair(geo, seed) {
  const parts = [], hw = CHAIR_W / 2 - 0.07, hd = CHAIR_D / 2 - 0.07;
  for (const sx of [-1, 1]) {
    parts.push(geo.board(SEAT_H - 0.08, 0.13, 0.13, { axis: 'y', at: [sx * hw, (SEAT_H - 0.08) / 2, hd], seed: ++seed }));
    const back = geo.board(BACK_H, 0.13, 0.13, { axis: 'y', seed: ++seed });
    back.translate(0, BACK_H / 2, 0); back.rotateX(-0.09); back.translate(sx * hw, 0, -hd + 0.1);
    parts.push(back);
    parts.push(geo.board(CHAIR_D - 0.2, 0.1, 0.16, { axis: 'z', at: [sx * hw, SEAT_H - 0.16, 0], seed: ++seed }));
  }
  for (let i = 0; i < 5; i++) parts.push(geo.board(CHAIR_W, 0.07, 0.27, { axis: 'x', at: [0, SEAT_H - 0.035, -hd + 0.22 + i * 0.3], seed: ++seed }));
  for (let i = 0; i < 3; i++) {
    const y = SEAT_H + 0.5 + i * 0.36;
    parts.push(geo.board(CHAIR_W - 0.1, 0.24, 0.06, { axis: 'x', at: [0, y, -hd + 0.03 - (y * 0.09)], seed: ++seed }));
  }
  return geo.merge(parts);
}

export default {
  type: 'dining_set',
  label: 'Dining table and chairs',
  category: 'furniture',
  defaults: { seats: 6 },
  fields: [
    { key: 'seats', label: 'Chairs (4, 6 or 8)', min: 4, max: 8, step: 2 },
    { key: 'color', label: 'Paint colour (leave grey for bare wood)', type: 'color' },
  ],
  coversGround: false,
  solid: true,
  footprint(p) { const s = Number(p.seats) || 6; return { kind: 'rect', width: tableLength(s) + (s >= 6 ? 3.6 : 0), depth: TABLE_W + 3.6 }; },
  colliders(p) { const L = tableLength(Number(p.seats) || 6); return [-1, 0, 1].map((k) => ({ kind: 'circle', x: (k * (L - TABLE_W)) / 2, z: 0, radius: TABLE_W / 2 })); },
  build(p, ctx) {
    const { geo, mat } = ctx;
    const seats = Number(p.seats) || 6, L = tableLength(seats);
    const parts = [];
    let seed = 20;
    // table top: planks along x with small gaps, on an apron and four legs
    const planks = 6, pw = TABLE_W / planks;
    for (let i = 0; i < planks; i++) parts.push(geo.board(L, 0.11, pw - 0.02, { axis: 'x', at: [0, TABLE_H - 0.055, -TABLE_W / 2 + pw * (i + 0.5)], seed: ++seed }));
    const lx = L / 2 - 0.3, lz = TABLE_W / 2 - 0.3;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(geo.board(TABLE_H - 0.11, 0.3, 0.3, { axis: 'y', at: [sx * lx, (TABLE_H - 0.11) / 2, sz * lz], seed: ++seed }));
    for (const sz of [-1, 1]) parts.push(geo.board(2 * lx - 0.3, 0.32, 0.09, { axis: 'x', at: [0, TABLE_H - 0.27, sz * lz], seed: ++seed }));
    for (const sx of [-1, 1]) parts.push(geo.board(2 * lz - 0.3, 0.09, 0.32, { axis: 'z', at: [sx * lx, TABLE_H - 0.27, 0], seed: ++seed }));
    for (const [x, z, turn] of places(seats)) {
      const g = chair(geo, seed += 17);
      g.rotateY(turn);
      g.translate(x, 0, z);
      parts.push(g);
    }
    return geo.mesh(parts, p.color ? mat('siding', { color: p.color }) : mat('wood_weathered'), { name: 'dining-set' });
  },
};
