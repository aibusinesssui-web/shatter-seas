// voxel.js: voxel grids, a seeded random generator, and a mesher that turns a grid into one lit mesh
// (plus a second mesh for glowing voxels such as lanterns and windows).
import * as THREE from 'three';

export class Grid {
  constructor(sx, sy, sz) { this.sx = sx; this.sy = sy; this.sz = sz; this.d = new Uint8Array(sx * sy * sz); }
  idx(x, y, z) { return (y * this.sz + z) * this.sx + x; }
  get(x, y, z) { return x < 0 || y < 0 || z < 0 || x >= this.sx || y >= this.sy || z >= this.sz ? 0 : this.d[(y * this.sz + z) * this.sx + x]; }
  set(x, y, z, v) { if (x >= 0 && y >= 0 && z >= 0 && x < this.sx && y < this.sy && z < this.sz) this.d[(y * this.sz + z) * this.sx + x] = v; }
}

export function hash3(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// mulberry32: the same seed gives the same numbers on every device
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0; let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FACES = [];
for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
  const u = (a + 1) % 3, w = (a + 2) % 3, n = [0, 0, 0]; n[a] = s;
  let cs = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([cu, cw]) => { const p = [0, 0, 0]; p[a] = s > 0 ? 1 : 0; p[u] = cu; p[w] = cw; return { p, cu, cw }; });
  const e1 = cs[1].p.map((v, i) => v - cs[0].p[i]), e2 = cs[2].p.map((v, i) => v - cs[0].p[i]);
  const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) cs = [cs[0], cs[3], cs[2], cs[1]];
  FACES.push({ a, s, u, w, n, cs });
}
const AO = [0.5, 0.68, 0.84, 1];

// colorOf(id) -> THREE.Color (linear). glow: a Set of ids drawn unlit into the second geometry.
// xr: optional [x0, x1) to mesh only that slab of the grid (neighbours outside it are still read for culling and AO)
export function meshGrid(g, colorOf, vs, ox, oy, oz, glow, xr) {
  const X0 = xr ? xr[0] : 0, X1 = xr ? Math.min(xr[1], g.sx) : g.sx;
  const A = { pos: [], nor: [], col: [], ind: [] }, B = { pos: [], nor: [], col: [], ind: [] };
  let count = 0, sail = 0;
  const q = [0, 0, 0], b = [0, 0, 0], c = new THREE.Color();
  for (let y = 0; y < g.sy; y++) for (let z = 0; z < g.sz; z++) for (let x = X0; x < X1; x++) {
    const id = g.d[(y * g.sz + z) * g.sx + x];
    if (!id) continue;
    count++; if (id === 10 || id === 16) sail++;
    const T = glow && glow.has(id) ? B : A;
    const base = colorOf(id), jit = 0.9 + hash3(x, y, z) * 0.16;
    for (const f of FACES) {
      q[0] = x; q[1] = y; q[2] = z; q[f.a] += f.s;
      if (g.get(q[0], q[1], q[2])) continue;
      const v0 = T.pos.length / 3, aos = [];
      for (const k of f.cs) {
        b[0] = q[0]; b[1] = q[1]; b[2] = q[2];
        const du = k.cu ? 1 : -1, dw = k.cw ? 1 : -1;
        b[f.u] += du; const s1 = g.get(b[0], b[1], b[2]) ? 1 : 0;
        b[f.w] += dw; const cr = g.get(b[0], b[1], b[2]) ? 1 : 0;
        b[f.u] -= du; const s2 = g.get(b[0], b[1], b[2]) ? 1 : 0;
        const ao = s1 && s2 ? 0 : 3 - (s1 + s2 + cr); aos.push(ao);
        T.pos.push((x + k.p[0] - ox) * vs, (y + k.p[1] - oy) * vs, (z + k.p[2] - oz) * vs);
        T.nor.push(f.n[0], f.n[1], f.n[2]);
        c.copy(base).multiplyScalar(T === B ? 1 : jit * AO[ao]);
        T.col.push(c.r, c.g, c.b);
      }
      if (aos[0] + aos[2] < aos[1] + aos[3]) T.ind.push(v0 + 1, v0 + 2, v0 + 3, v0 + 1, v0 + 3, v0);
      else T.ind.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
    }
  }
  const make = (T) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(T.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(T.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(T.col, 3));
    geo.setIndex(T.ind); geo.computeBoundingSphere();
    return geo;
  };
  return { geo: make(A), glowGeo: B.pos.length ? make(B) : null, count, sail };
}
