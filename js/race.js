// Race courses: pure data and geometry (no three.js), so a course can be checked outside the game.
// A course is a closed centre line of points [x, z, hw, gate?]: hw is the half width of the channel there,
// gate = 1 marks a checkpoint (the first point is the start/finish line). The channel is walled by reef rocks
// generated along both edges; branches are optional side channels (shortcuts) with their own walls.

export const RACE_LAPS = 2;

export const COURSES = {
  crescent: {
    name: '三日月の入り江', aw: 178, az: 116,
    path: [
      [-70, 88, 17, 1], [-10, 93, 17], [50, 90, 17], [105, 74, 16, 1], [138, 44, 15], [150, 6, 14],
      [134, -24, 11, 1], [150, -54, 11], [128, -86, 14], [84, -97, 16, 1], [46, -84, 15], [12, -56, 15],
      [-24, -74, 15], [-62, -96, 16, 1], [-110, -94, 16], [-150, -68, 15], [-160, -26, 14, 1], [-140, 6, 12],
      [-104, 10, 11], [-92, 40, 12, 1], [-120, 62, 14], [-112, 86, 16]
    ],
    // a narrow channel straight across the top of the crescent bay: shorter, but tight and studded with rocks
    branches: [{ path: [[68, -101], [36, -106], [6, -107], [-22, -106], [-48, -101]], hw: 6.5 }],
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
// the course built from its data: gates, waypoints, wall rocks, hazards, islands, crate spots, start grid
export function genCourse(c) {
  const P = c.path, n = P.length;
  const main = { pts: P.map((p) => [p[0], p[1], p[2]]), closed: true };
  const chans = [main, ...(c.branches || []).map((b) => ({ pts: b.path.map((p) => [p[0], p[1], b.hw]), closed: false }))];
  const inside = (x, z, m) => chans.some((ch) => { const r = chanDist(ch, x, z); return r.d < r.hw + m; });
  const wps = P.map(([x, z]) => ({ x, z }));
  const gates = [];
  P.forEach(([x, z, hw, g], i) => { if (!g) return; const a = P[(i + n - 1) % n], b = P[(i + 1) % n]; let nx = b[0] - a[0], nz = b[1] - a[1]; const l = Math.hypot(nx, nz); nx /= l; nz /= l; gates.push({ x, z, nx, nz, hw, w: i }); });
  // walls: the channels are painted onto a grid, then reef rocks are scattered along the band just outside them.
  // Working from the union (not edge by edge) keeps the wall closed at folds, junctions and tight corners.
  const CS = 1.25, GW = Math.ceil((c.aw + 10) / CS), GH = Math.ceil((c.az + 10) / CS), NX = GW * 2 + 1, NZ = GH * 2 + 1;
  const dist = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) dist[j * NX + i] = inside((i - GW) * CS, (j - GH) * CS, 0) ? 0 : 1e9;
  const D1 = CS, D2 = CS * Math.SQRT2;   // two-pass chamfer distance to the nearest water of a channel
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const k = j * NX + i; let d = dist[k]; if (i > 0) d = Math.min(d, dist[k - 1] + D1); if (j > 0) { d = Math.min(d, dist[k - NX] + D1); if (i > 0) d = Math.min(d, dist[k - NX - 1] + D2); if (i < NX - 1) d = Math.min(d, dist[k - NX + 1] + D2); } dist[k] = d; }
  for (let j = NZ - 1; j >= 0; j--) for (let i = NX - 1; i >= 0; i--) { const k = j * NX + i; let d = dist[k]; if (i < NX - 1) d = Math.min(d, dist[k + 1] + D1); if (j < NZ - 1) { d = Math.min(d, dist[k + NX] + D1); if (i < NX - 1) d = Math.min(d, dist[k + NX + 1] + D2); if (i > 0) d = Math.min(d, dist[k + NX - 1] + D2); } dist[k] = d; }
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const cand = [];
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const d = dist[j * NX + i]; if (d >= 1.6 && d <= 3.0) cand.push([(i - GW) * CS + (rnd() - 0.5) * 0.6, (j - GH) * CS + (rnd() - 0.5) * 0.6]); }
  for (let i = cand.length - 1; i > 0; i--) { const k = (rnd() * (i + 1)) | 0; [cand[i], cand[k]] = [cand[k], cand[i]]; }
  const rocks = [], cell = new Map(), key = (x, z) => ((x / 4) | 0) + ',' + ((z / 4) | 0);
  const free = (x, z, m) => { const cx = Math.floor(x / 4), cz = Math.floor(z / 4); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const r of cell.get((cx + a) + ',' + (cz + b)) || []) if (Math.hypot(r.x - x, r.z - z) < m) return false; return true; };
  for (const [x, z] of cand) {
    if (!free(x, z, 3.1)) continue;
    const r = { x, z, r: 2.4 + rnd() * 0.9, rock: true, wall: true }; rocks.push(r);
    const k = Math.floor(x / 4) + ',' + Math.floor(z / 4); if (!cell.has(k)) cell.set(k, []); cell.get(k).push(r);
  }
  void key;
  const hazards = (c.hazards || []).map(([x, z, r]) => ({ x, z, r, rock: true }));
  const isles = (c.isles || []).filter(([x, z, r]) => !inside(x, z, r + 3) && Math.abs(x) < c.aw + 6 && Math.abs(z) < c.az + 6).map(([x, z, r]) => ({ x, z, r, rock: false }));
  const dropped = (c.isles || []).length - isles.length;
  // crate rows across the channel
  const boxes = [];
  for (const [i, t] of c.boxes || []) {
    const a = P[i], b = P[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), x = a[0] + dx * t, z = a[1] + dz * t, hw = a[2] + (b[2] - a[2]) * t;
    for (let k = 0; k < 4; k++) { const j = (k - 1.5) / 1.5 * hw * 0.62; boxes.push({ x: x - dz / L * j, z: z + dx / L * j }); }
  }
  // start grid: staggered pairs behind the line, facing along the course
  const g0 = gates[0], spawns = [];
  for (let i = 0; i < 8; i++) { const row = (i / 2) | 0, side = i % 2 ? 1 : -1, back = 8 + row * 13 + (side > 0 ? 6 : 0), lat = side * g0.hw * 0.38; spawns.push({ x: g0.x - g0.nx * back - g0.nz * lat, z: g0.z - g0.nz * back + g0.nx * lat, h: Math.atan2(-g0.nz, g0.nx) }); }
  let len = 0; for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; len += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return { name: c.name, aw: c.aw, az: c.az, wps, path: P, gates, rocks, hazards, isles, boxes, spawns, chans, len, dropped };
}
