// Race courses: pure data and geometry (no three.js), so a course can be checked outside the game.
// A course is a closed centre line of points [x, z, hw, gate?]: hw is the half width of the channel there,
// gate = 1 marks a checkpoint (the first point is the start/finish line). The channel is walled by reef rocks
// generated along both edges; branches are side channels (shortcuts) with their own walls. A branch leaves the
// main line after point `from` and joins it again before point `to`, and no gate may lie between the two.
// Sides: +1 is the right of the direction of travel (the outside of these clockwise courses).

export const RACE_LAPS = 2;
export const COURSE_KEYS = ['storm', 'crescent'];

export const COURSES = {
  // a big archipelago: a whirlpool bay, a chicane, a bay that dips into the middle under a fort's guns, a rock gap,
  // a wreck to sail through, a wave to jump a reef, and a tidal cut that opens on the second lap
  storm: {
    name: '嵐の群島', aw: 326, az: 258, cam: 1.12,
    path: [
      [-60, 178, 26, 1], [30, 181, 26], [120, 177, 26], [180, 160, 28, 1], [232, 126, 36], [272, 70, 42], [278, 8, 42], [252, -50, 34],
      [208, -86, 24, 1], [234, -128, 18], [192, -152, 18], [218, -194, 20], [160, -224, 26], [100, -214, 26, 1], [72, -160, 24], [44, -100, 26],
      [-8, -90, 26], [-40, -140, 24], [-60, -196, 24, 1], [-130, -224, 24], [-210, -212, 22], [-268, -162, 20], [-284, -90, 18, 1], [-278, -25, 13],
      [-272, 38, 14], [-292, 118, 22], [-272, 186, 24], [-200, 210, 26], [-130, 192, 26]
    ],
    branches: [
      { path: [[-72, -186], [-130, -160], [-190, -140], [-240, -116], [-280, -72]], hw: 9, from: 18, to: 22, kind: 'gap' },
      { path: [[-276, 62], [-244, 128], [-196, 186]], hw: 10, from: 24, to: 28, kind: 'jump' },
      { path: [[196, 146], [160, 92], [160, 20], [205, -78]], hw: 10, from: 3, to: 8, kind: 'tide' }
    ],
    hazards: [[-118, -164, 2.6], [-158, -148, 2.4], [-206, -132, 2.6], [-248, -108, 2.2], [40, 176, 2.6], [-20, -100, 2.4], [262, -24, 2.8], [-282, -60, 2.2]],
    isles: [[16, -160, 15]],
    scatter: 34,
    boxes: [[1, 0.5], [5, 0.45], [12, 0.5], [16, 0.5], [20, 0.5], [23, 0.55], [27, 0.5]],
    bboxes: [[0, 0.55], [2, 0.45]],
    vortex: [250, 30, 26],
    winds: [{ a: 0, b: 3, side: 1 }, { a: 18, b: 22, side: 1 }],
    fort: { x: 16, z: -160, r: 15 },
    jump: { br: 1, at: 0.55, bar: 0.6, gap: 1 },
    wreck: { a: 22, b: 24 },
    tide: { br: 2, at: [0.32, 0.68] }
  },
  crescent: {
    name: '三日月の入り江', aw: 178, az: 116, cam: 1.15, tk: { galleon: 1.015, ghost: 0.985, marines: 0.988, navy: 0.995 },   // 【コース別の最高速補正】 short tight laps reward other strengths than the long open storm course
    path: [
      [-70, 88, 17, 1], [-10, 93, 17], [50, 90, 17], [105, 74, 16, 1], [138, 44, 15], [150, 6, 14],
      [134, -24, 11, 1], [150, -54, 11], [128, -86, 14], [84, -97, 16, 1], [46, -84, 15], [12, -56, 15],
      [-24, -74, 15], [-62, -96, 16, 1], [-110, -94, 16], [-150, -68, 15], [-160, -26, 14, 1], [-140, 6, 12],
      [-104, 10, 11], [-92, 40, 12, 1], [-120, 62, 14], [-112, 86, 16]
    ],
    // a narrow channel straight across the top of the crescent bay: shorter, but tight and studded with rocks
    branches: [{ path: [[68, -101], [36, -106], [6, -107], [-22, -106], [-48, -101]], hw: 6.5, from: 9, to: 13, kind: 'gap' }],
    // rocks inside the channel (x, z, r) and scenery islands (x, z, r): islands that would block a channel are dropped
    hazards: [[20, 93, 2.6], [-40, 90, 2.4], [146, 24, 2.6], [142, -40, 2.2], [-6, -64, 2.6], [-150, -48, 2.6], [-118, 70, 2.4], [16, -107, 1.9], [-14, -105, 1.9]],
    isles: [[0, 22, 17], [-52, 32, 9], [62, 26, 12], [92, -36, 9], [-96, -46, 11], [34, -28, 8], [-40, -22, 8], [100, 18, 6], [-12, -24, 5],
      [168, 104, 8], [-168, 106, 7], [170, -104, 7], [-170, -108, 6], [168, 70, 6], [-170, 40, 6], [0, -112, 4], [90, 110, 5], [-60, 112, 5]],
    // crate rows: centre-line segment index and how far along it (0..1)
    boxes: [[0, 0.6], [4, 0.5], [10, 0.5], [15, 0.5], [19, 0.4]]
  }
};

const segDist = (px, pz, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
  return { d: Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t), t };
};
// distance from a point to a channel's centre line, and the half width there
function chanDist(ch, x, z) {
  const P = ch.pts, n = P.length; let best = { d: 1e9, hw: 0 };
  for (let i = 0; i < (ch.closed ? n : n - 1); i++) {
    const a = P[i], b = P[(i + 1) % n], r = segDist(x, z, a, b);
    if (r.d < best.d) best = { d: r.d, hw: a[2] + (b[2] - a[2]) * r.t };
  }
  return best;
}
// a point a share t of the way along an open polyline, with the direction there
function along(pts, t) {
  let L = 0; const seg = [];
  for (let i = 0; i < pts.length - 1; i++) { const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); seg.push(l); L += l; }
  let d = t * L;
  for (let i = 0; i < seg.length; i++) {
    if (d <= seg[i] || i === seg.length - 1) { const a = pts[i], b = pts[i + 1], k = Math.min(1, d / seg[i]), nx = (b[0] - a[0]) / seg[i], nz = (b[1] - a[1]) / seg[i]; return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k, nx, nz }; }
    d -= seg[i];
  }
  return null;
}
// the course built from its data: gates, waypoints, wall rocks, hazards, islands, crate spots, start grid, gimmicks
export function genCourse(c) {
  const P = c.path, n = P.length;
  const main = { pts: P.map((p) => [p[0], p[1], p[2]]), closed: true };
  const brs = (c.branches || []).map((b) => ({ pts: b.path.map((p) => [p[0], p[1], b.hw]), closed: false }));
  const chans = [main, ...brs];
  const inside = (x, z, m) => chans.some((ch) => { const r = chanDist(ch, x, z); return r.d < r.hw + m; });
  const wps = P.map(([x, z]) => ({ x, z }));
  const gates = [];
  P.forEach(([x, z, hw, g], i) => { if (!g) return; const a = P[(i + n - 1) % n], b = P[(i + 1) % n]; let nx = b[0] - a[0], nz = b[1] - a[1]; const l = Math.hypot(nx, nz); nx /= l; nz /= l; gates.push({ x, z, nx, nz, hw, w: i }); });
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // walls: the channels are painted onto a grid, then reef rocks are scattered along the band just outside them.
  // Working from the union (not edge by edge) keeps the wall closed at folds, junctions and tight corners.
  const CS = 1.25, GW = Math.ceil((c.aw + 10) / CS), GH = Math.ceil((c.az + 10) / CS), NX = GW * 2 + 1, NZ = GH * 2 + 1;
  const dist = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) dist[j * NX + i] = inside((i - GW) * CS, (j - GH) * CS, 0) ? 0 : 1e9;
  const D1 = CS, D2 = CS * Math.SQRT2;   // two-pass chamfer distance to the nearest water of a channel
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const k = j * NX + i; let d = dist[k]; if (i > 0) d = Math.min(d, dist[k - 1] + D1); if (j > 0) { d = Math.min(d, dist[k - NX] + D1); if (i > 0) d = Math.min(d, dist[k - NX - 1] + D2); if (i < NX - 1) d = Math.min(d, dist[k - NX + 1] + D2); } dist[k] = d; }
  for (let j = NZ - 1; j >= 0; j--) for (let i = NX - 1; i >= 0; i--) { const k = j * NX + i; let d = dist[k]; if (i < NX - 1) d = Math.min(d, dist[k + 1] + D1); if (j < NZ - 1) { d = Math.min(d, dist[k + NX] + D1); if (i < NX - 1) d = Math.min(d, dist[k + NX + 1] + D2); if (i > 0) d = Math.min(d, dist[k + NX - 1] + D2); } dist[k] = d; }
  const cand = [];
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const d = dist[j * NX + i]; if (d >= 1.6 && d <= 3.0) cand.push([(i - GW) * CS + (rnd() - 0.5) * 0.6, (j - GH) * CS + (rnd() - 0.5) * 0.6]); }
  for (let i = cand.length - 1; i > 0; i--) { const k = (rnd() * (i + 1)) | 0; [cand[i], cand[k]] = [cand[k], cand[i]]; }
  const rocks = [], cell = new Map();
  const free = (x, z, m) => { const cx = Math.floor(x / 4), cz = Math.floor(z / 4); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const r of cell.get((cx + a) + ',' + (cz + b)) || []) if (Math.hypot(r.x - x, r.z - z) < m) return false; return true; };
  for (const [x, z] of cand) {
    if (!free(x, z, 3.1)) continue;
    const r = { x, z, r: 2.4 + rnd() * 0.9, rock: true, wall: true }; rocks.push(r);
    const k = Math.floor(x / 4) + ',' + Math.floor(z / 4); if (!cell.has(k)) cell.set(k, []); cell.get(k).push(r);
  }
  const hazards = (c.hazards || []).map(([x, z, r]) => ({ x, z, r, rock: true }));
  // scenery islands: the listed ones, then (if asked) a scatter over the open water between the channels
  const fits = (x, z, r) => !inside(x, z, r + 4) && Math.abs(x) < c.aw - r && Math.abs(z) < c.az - r;
  const isles = (c.isles || []).filter(([x, z, r]) => fits(x, z, r)).map(([x, z, r]) => ({ x, z, r, rock: false }));
  const dropped = (c.isles || []).length - isles.length, want = isles.length + (c.scatter || 0);
  for (let t = 0; t < 4000 && isles.length < want; t++) {
    const r = 4 + rnd() * 11, x = (rnd() * 2 - 1) * c.aw, z = (rnd() * 2 - 1) * c.az;
    if (fits(x, z, r + 2) && isles.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + r + 7)) isles.push({ x, z, r, rock: false });
  }
  // crate rows across the channel (and pairs in a branch)
  const boxes = [];
  for (const [i, t] of c.boxes || []) {
    const a = P[i], b = P[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), x = a[0] + dx * t, z = a[1] + dz * t, hw = a[2] + (b[2] - a[2]) * t;
    for (let k = 0; k < 4; k++) { const j = (k - 1.5) / 1.5 * hw * 0.62; boxes.push({ x: x - dz / L * j, z: z + dx / L * j }); }
  }
  for (const [bi, t] of c.bboxes || []) { const p = along(brs[bi].pts, t), hw = brs[bi].pts[0][2]; for (const j of [-0.4, 0.4]) boxes.push({ x: p.x - p.nz * j * hw, z: p.z + p.nx * j * hw }); }
  // start grid: staggered pairs behind the line, facing along the course
  const g0 = gates[0], spawns = [];
  for (let i = 0; i < 8; i++) { const row = (i / 2) | 0, side = i % 2 ? 1 : -1, back = 8 + row * 13 + (side > 0 ? 6 : 0), lat = side * g0.hw * 0.38; spawns.push({ x: g0.x - g0.nx * back - g0.nz * lat, z: g0.z - g0.nz * back + g0.nx * lat, h: Math.atan2(-g0.nz, g0.nx) }); }
  let len = 0; for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; len += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  const out = { name: c.name, cam: c.cam || 1, tk: c.tk || {}, aw: c.aw, az: c.az, wps, path: P, gates, rocks, hazards, isles, boxes, spawns, chans, len, dropped };
  // ---- gimmicks
  // the routes a CPU may take instead of the main line
  out.alts = (c.branches || []).map((b, i) => ({ kind: b.kind || 'gap', from: b.from, to: b.to, pts: b.path.map(([x, z]) => ({ x, z })), hw: b.hw, i })).filter((a) => a.from != null);
  if (c.vortex) out.vortex = { x: c.vortex[0], z: c.vortex[1], r: c.vortex[2] };
  // wind lanes: one side of the channel between two points of the main line, blowing along it
  out.winds = (c.winds || []).map((w) => { const pts = []; for (let i = w.a; ; i = (i + 1) % n) { pts.push(P[i]); if (i === w.b) break; } return { pts, side: w.side }; });
  // the fort's guns: shells fall on the water of the main channel within reach of its island
  if (c.fort) {
    const f = c.fort, tg = [];
    for (let x = f.x - 70; x <= f.x + 70; x += 4) for (let z = f.z - 70; z <= f.z + 70; z += 4) {
      const d = Math.hypot(x - f.x, z - f.z), r = chanDist(main, x, z);
      if (d > f.r + 8 && d < f.r + 44 && r.d < r.hw - 2) tg.push([x, z]);
    }
    for (let i = tg.length - 1; i > 0; i--) { const k = (rnd() * (i + 1)) | 0; [tg[i], tg[k]] = [tg[k], tg[i]]; }
    out.fort = { x: f.x, z: f.z, r: f.r, targets: tg };
  }
  // the wave: a band across a branch that throws a fast ship over the reef bar further on (the bar keeps one narrow gap)
  if (c.jump) {
    const j = c.jump, pts = brs[j.br].pts, hw = pts[0][2], w = along(pts, j.at), b = along(pts, j.bar);
    out.wave = { x: w.x, z: w.z, nx: w.nx, nz: w.nz, hw };
    for (let l = -hw - 1; l <= hw + 1; l += 2.5) { if (l * j.gap > hw - 6.5) continue; hazards.push({ x: b.x - b.nz * l, z: b.z + b.nx * l, r: 1.8, rock: true, jump: true }); }
    out.bar = { x: b.x, z: b.z, nx: b.nx, nz: b.nz, hw, gap: j.gap };
  }
  // a wrecked galleon lying along the channel: its ribs arch over the water
  if (c.wreck) {
    const ribs = [];
    for (let i = c.wreck.a; i < c.wreck.b; i++) {
      const a = P[i], b = P[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let d = i === c.wreck.a ? 6 : 0; d < L; d += 9) { const t = d / L; ribs.push({ x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, nx: (b[0] - a[0]) / L, nz: (b[1] - a[1]) / L, hw: a[2] + (b[2] - a[2]) * t }); }
    }
    out.ribs = ribs;
  }
  // the tidal cut: sandbars block a branch until the tide goes out on the second lap
  if (c.tide) {
    const pts = brs[c.tide.br].pts, hw = pts[0][2], bars = [];
    for (const t of c.tide.at) { const p = along(pts, t); for (let l = -hw - 1; l <= hw + 1; l += 2.4) bars.push({ x: p.x - p.nz * l, z: p.z + p.nx * l, r: 1.9 }); }
    out.tide = { br: c.tide.br, bars };
  }
  // corner boards: on the outer wall before every sharp turn, chevrons pointing the way
  out.signs = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i + n - 1) % n], b = P[i], d = P[(i + 1) % n];
    const h1 = Math.atan2(b[1] - a[1], b[0] - a[0]), h2 = Math.atan2(d[1] - b[1], d[0] - b[0]);
    let turn = h2 - h1; while (turn > Math.PI) turn -= Math.PI * 2; while (turn < -Math.PI) turn += Math.PI * 2;
    if (Math.abs(turn) < 0.55) continue;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, back = Math.min(L * 0.5, b[2] + 14);
    const side = turn > 0 ? -1 : 1, off = b[2] + 4.5;   // the outside of the bend
    out.signs.push({ x: b[0] - ux * back - uz * off * side, z: b[1] - uz * back + ux * off * side, ux, uz, dir: turn > 0 ? 1 : -1 });
  }
  return out;
}
