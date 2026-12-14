// designs.js: every voxel model in the game, written as code.
//   ships: four types built by one parametric builder (hull, castles, guns, masts, sails, flag)
//   world: islands of any radius, rocks, the kraken's tentacle, the floating buff barrel
import { Grid, hash3, rng } from './voxel.js?v=202612151200';

// palette ids shared by all ships; each type overrides some, and 11/16 take the crew colour
// 1 hull below water, 2 hull, 3 hull light, 4 deck, 5 deck dark, 6 rail, 7 trim, 8 iron, 9 mast, 10 sail,
// 11 crew colour (hull), 12 flag, 13 bone, 14 window (glows), 15 rope, 16 crew colour (sail), 17 lantern (glows)
export const SHIP_HEX = {
  1: '#3a2216', 2: '#6e4127', 3: '#87532f', 4: '#c79d66', 5: '#a77e4c', 6: '#4f2f1b', 7: '#e2b246', 8: '#2a2a33',
  9: '#8a5d36', 10: '#f1e6c8', 12: '#18181e', 13: '#f4f0e4', 14: '#ffcf66', 15: '#c4ab7e', 17: '#ffe08a', 18: '#c4232b', 19: '#f0c8a0'
};
export const WORLD_HEX = {
  20: '#ead193', 21: '#d4b676', 22: '#64b045', 23: '#4b9436', 24: '#8d8d99', 25: '#6a6a78', 26: '#8f6638', 27: '#3f9f4a', 28: '#64c55c', 29: '#6b4a2a',
  30: '#7b3f8f', 31: '#e7b3d6', 32: '#5a2b6a', 33: '#b05ac8',
  40: '#8a5a32', 41: '#3a3a44', 42: '#ffffff', 43: '#6b4526'
};
export const CREWS = [
  { name: '赤', hull: '#b8282f', sail: '#d8403c', css: '#ff6f63' },
  { name: '青', hull: '#2a57b0', sail: '#3c74d6', css: '#6fa6ff' },
  { name: '緑', hull: '#2b8a3c', sail: '#3fb04e', css: '#6fdc7c' },
  { name: '黄', hull: '#c99a1a', sail: '#ecc032', css: '#ffd85a' },
  { name: '紫', hull: '#7a3ab0', sail: '#9e58d6', css: '#c79bff' },
  { name: '橙', hull: '#c8641e', sail: '#ec8638', css: '#ffa65e' },
  { name: '海軍', hull: '#1d2c55', sail: '#eef2f6', css: '#9cc4ff' }   // the navy patrol (not a player crew)
];

export const TYPES = {
  brig: {
    name: 'ブリッグ', tag: 'バランス型', desc: '速さも火力も平均的。迷ったらこれ。',
    L: 60, W: 20, H: 52, WL: 6, base: 5.4, flare: 0.27, deck: 11, top: 13, bowRise: 14,
    aft: { at: -17, deck: 15, top: 17 }, fore: { at: 21, deck: 13, top: 14 },
    guns: [15, 22, 29, 36, 43],
    masts: [{ x: 16, top: 40, sails: [[20, 33, 5.5, 4]] }, { x: 29, top: 50, sails: [[19, 31, 8.5, 7.5], [33, 44, 7, 5.5]], flag: true, nest: 46 }, { x: 42, top: 45, sails: [[18, 29, 7.5, 6.5], [31, 40, 6, 5]] }],
    stats: { speed: 8.8, turn: 0.95, reload: 2.1, power: 1.08, regen: 0, range: 26, armor: 0.92 }
  },
  sloop: {
    name: 'スループ', tag: '快速型', desc: '小さく速く、よく曲がる。装填が早く、砲台は頑丈で壊れにくい。',
    L: 46, W: 16, H: 48, WL: 5, base: 4.3, flare: 0.24, deck: 9, top: 11, bowRise: 10,
    aft: { at: -14, deck: 12, top: 13 }, fore: null,
    guns: [13, 21, 29], jib: true,
    masts: [{ x: 24, top: 46, sails: [[14, 28, 7, 6], [30, 41, 5.5, 4.5]], flag: true, nest: 42 }],
    stats: { speed: 11, turn: 1.3, reload: 1.85, power: 1.05, regen: 0, range: 23, armor: 0.95, gunGuard: true }
  },
  galleon: {
    name: 'ガレオン', tag: '重装型', desc: '巨大で頑丈、大砲7門。遅くて曲がりにくい。',
    L: 76, W: 24, H: 58, WL: 7, base: 6.6, flare: 0.3, deck: 13, top: 15, bowRise: 20,
    aft: { at: -22, deck: 19, top: 21 }, fore: { at: 26, deck: 16, top: 17 },
    guns: [16, 23, 30, 37, 44, 51, 58],
    masts: [{ x: 20, top: 46, sails: [[24, 38, 6.5, 5]] }, { x: 36, top: 56, sails: [[22, 35, 10, 9], [37, 50, 8.5, 6.5]], flag: true, nest: 52 }, { x: 52, top: 51, sails: [[21, 33, 9, 8], [35, 46, 7, 5.5]] }],
    stats: { speed: 7.9, turn: 0.82, reload: 2.5, power: 0.95, regen: 0, range: 24, armor: 0.78 }
  },
  ghost: {
    name: '幽霊船', tag: '呪い型', desc: '朽ちた船体はゆっくり自分で再生する。呪いの緑炎弾を撃つ。',
    L: 58, W: 19, H: 52, WL: 6, base: 5.2, flare: 0.26, deck: 11, top: 13, bowRise: 14,
    aft: { at: -16, deck: 15, top: 17 }, fore: { at: 20, deck: 13, top: 14 },
    guns: [17, 25, 33, 41], ghost: true,
    masts: [{ x: 17, top: 39, sails: [[20, 32, 5, 4]] }, { x: 30, top: 49, sails: [[19, 30, 8, 7], [32, 43, 6.5, 5]], flag: true, nest: 45 }, { x: 42, top: 44, sails: [[18, 28, 7, 6], [30, 38, 5.5, 4.5]] }],
    hex: { 1: '#1f2422', 2: '#3b403a', 3: '#4b5148', 4: '#5c6152', 5: '#4b5044', 6: '#262a26', 7: '#6fdc8a', 9: '#4a4438', 10: '#b7c7ae', 12: '#0c100e', 13: '#c9f5d2', 14: '#7dffb0', 15: '#7f8a70', 17: '#7dffb0' },
    stats: { speed: 9, turn: 1.0, reload: 1.7, power: 1.08, regen: 7, range: 24, armor: 0.96 }
  },
  navy: {
    name: '海軍フリゲート', tag: '長射程型', desc: '黒い船体に金の帯。弾が速く遠くまでまっすぐ飛ぶ。',
    L: 64, W: 19, H: 54, WL: 6, base: 5.2, flare: 0.25, deck: 11, top: 13, bowRise: 16,
    aft: { at: -19, deck: 14, top: 16 }, fore: { at: 23, deck: 12, top: 13 },
    guns: [14, 20, 26, 32, 38, 44], flagStyle: 'cross',
    masts: [{ x: 17, top: 42, sails: [[20, 33, 5.5, 4.5]] }, { x: 31, top: 51, sails: [[19, 31, 8.5, 7.5], [33, 45, 7, 5.5]], flag: true, nest: 47 }, { x: 45, top: 46, sails: [[18, 29, 7.5, 6.5], [31, 41, 6, 5]] }],
    hex: { 1: '#16161c', 2: '#23232b', 3: '#2c2c36', 6: '#14141a', 7: '#e8c060', 10: '#f6f3ea', 4: '#d2ab72' },
    stats: { speed: 9, turn: 0.95, reload: 2.25, power: 1.0, regen: 0, spread: 0.4, range: 33, armor: 0.92 }
  },
  marines: {
    name: '海兵隊', tag: '白兵戦型', desc: '甲板に兵士がずらり。乗り込み勝負にとても強い。',
    L: 56, W: 20, H: 48, WL: 6, base: 5.6, flare: 0.28, deck: 11, top: 13, bowRise: 13,
    aft: { at: -16, deck: 15, top: 17 }, fore: { at: 19, deck: 13, top: 14 },
    guns: [16, 24, 32, 40], flagStyle: 'anchor', soldiers: true,
    masts: [{ x: 20, top: 44, sails: [[19, 31, 7.5, 6.5], [33, 40, 5.5, 4.5]], flag: true, nest: 41 }, { x: 36, top: 40, sails: [[18, 28, 7, 6], [30, 36, 5, 4]] }],
    hex: { 1: '#2b3138', 2: '#46515c', 3: '#55616d', 6: '#2a3036', 7: '#d8d8d8', 10: '#f2f2ee' },
    stats: { speed: 9.2, turn: 1.05, reload: 2.2, power: 1.05, regen: 0, board: 1.3, range: 20, armor: 0.97 }
  }
};
export const TYPE_KEYS = ['brig', 'sloop', 'galleon', 'ghost', 'navy', 'marines'];
export const GLOW_IDS = new Set([14, 17]);

export function buildShip(key) {
  const T = TYPES[key], L = T.L, W = T.W, H = T.H, WL = T.WL, CZ = (W - 1) / 2;
  const g = new Grid(L, H, W), guns = [];
  const maxHW = CZ - 1;
  const hullHalf = (x, y) => {
    const lx = x - (L - 1) / 2;
    const prof = lx > 0 ? 1 - Math.pow(lx / (L / 2 + 0.5), 2) : 1 - Math.pow(-lx / (L / 2 - 0.4), 6);
    if (prof <= 0) return -1;
    return Math.min(maxHW, Math.sqrt(prof) * (T.base + Math.min(y, T.top - 1) * T.flare) * Math.min(1, 0.45 + y * 0.11));
  };
  const deckAt = (lx) => T.aft && lx < T.aft.at ? T.aft.deck : T.fore && lx > T.fore.at ? T.fore.deck : T.deck;
  const topAt = (lx) => T.aft && lx < T.aft.at ? T.aft.top : T.fore && lx > T.fore.at ? T.fore.top : T.top;
  const minYAt = (lx) => lx > T.bowRise ? (lx - T.bowRise) * 0.55 : 0;
  // inHull: inside the hull's outer envelope. Used to close seams: a cell whose neighbour lies outside becomes planking,
  // so the narrow transom, the bow taper and the steps up to the castles never leave a slit into the hollow hull
  const inHull = (x, y, z) => {
    if (x < 0 || x >= L) return false;
    const lx = x - (L - 1) / 2; if (y < minYAt(lx) || y > topAt(lx)) return false;
    const hw = hullHalf(x, y); return hw >= 0 && Math.abs(z - CZ) <= hw;
  };
  for (let x = 0; x < L; x++) {
    const lx = x - (L - 1) / 2, top = topAt(lx), deckY = deckAt(lx), minY = minYAt(lx);
    for (let y = 0; y <= top; y++) {
      if (y < minY) continue;
      const hw = hullHalf(x, y); if (hw < 0) continue;
      for (let z = 0; z < W; z++) {
        const az = Math.abs(z - CZ); if (az > hw) continue;
        const transom = lx < -(L / 2 - 1.4);
        const seam = !inHull(x - 1, y, z) || !inHull(x + 1, y, z) || !inHull(x, y - 1, z) || !inHull(x, y, z - 1) || !inHull(x, y, z + 1);
        // bulkhead: below a castle deck, facing the lower open waist next door
        const bulk = y < deckY && [x - 1, x + 1].some((nx) => { const nl = nx - (L - 1) / 2; return nx >= 0 && nx < L && y > deckAt(nl) && y <= topAt(nl); });
        const shell = az > hw - 1.6 || y <= minY + 1.2 || transom || seam || bulk;
        let id = 0;
        if (shell) {
          if (y === top) id = 6;
          else if (y < WL - 1) id = 1;
          else if (y === WL + 2 || y === WL + 3) id = 11;
          else if (y === WL + 4) id = 7;
          else id = y % 2 ? 3 : 2;
          if (transom && y >= deckY - 3 && y <= deckY - 1 && az < 4 && Math.round(z) % 2 === 0) id = 14;
          if (T.ghost && y > WL && y < top && az > hw - 0.8 && !seam && !bulk && hash3(x, y, z) < 0.05) id = 0;   // rotten holes, outer plank only (no view into the hull)
        } else if (y === deckY) id = x % 3 === 0 ? 5 : 4;
        if (id) g.set(x, y, z, id);
      }
    }
  }
  // guns: iron barrels poking through both sides one row above the deck
  for (const gx of T.guns) for (const side of [-1, 1]) {
    const y = T.deck + 1, hw = hullHalf(gx, y), z0 = Math.round(CZ + side * (hw - 1.2)), z1 = side > 0 ? W - 1 : 0;
    for (let z = z0; side > 0 ? z <= z1 : z >= z1; z += side) g.set(gx, y, z, 8);
    g.set(gx, y, z0 - side, 8);
    guns.push({ x: gx, y, z: z1, side });
  }
  // masts, yards and sails (braced at an angle so the cloth shows from the side)
  for (const m of T.masts) {
    const deckY = deckAt(m.x - (L - 1) / 2);
    for (let y = deckY; y <= m.top; y++) for (const z of [Math.floor(CZ), Math.ceil(CZ)]) for (const x of [m.x, m.x + 1]) g.set(x, y, z, y % 9 === 0 ? 15 : 9);
    const BR = 0.62, sk = (zc) => Math.round(zc * BR);
    for (const [y0, y1, wb, wt] of m.sails) {
      for (const yy of [y0 - 1, y1 + 1]) {
        const hw = (yy > y1 ? wt : wb) + 0.5;
        for (let z = 0; z < W; z++) { const zc = z - CZ; if (Math.abs(zc) <= hw) { g.set(m.x + sk(zc), yy, z, 9); g.set(m.x + 1 + sk(zc), yy, z, 9); } }
      }
      for (let y = y0; y <= y1; y++) {
        const t = (y - y0) / (y1 - y0), hw = wb + (wt - wb) * t;
        for (let z = 0; z < W; z++) {
          const zc = z - CZ; if (Math.abs(zc) > hw) continue;
          if (T.ghost && (hash3(z, y, m.x) < 0.16 || (y - y0 < 3 && hash3(z, m.x, y) < 0.5))) continue;   // tattered cloth
          const belly = Math.round(3.2 * (1 - (zc / (hw + 0.6)) ** 2) * Math.sin(Math.PI * t));
          const stripe = Math.floor((zc + 12) / 3) % 2 === 0, id = stripe ? 16 : 10;
          const sx = m.x + 2 + belly + sk(zc);
          g.set(sx, y, z, id); if (belly >= 1) g.set(sx - 1, y, z, id);
        }
      }
    }
    if (m.nest) for (let x = m.x - 2; x <= m.x + 3; x++) for (let z = Math.floor(CZ) - 2; z <= Math.ceil(CZ) + 2; z++) {
      const e = x === m.x - 2 || x === m.x + 3 || z === Math.floor(CZ) - 2 || z === Math.ceil(CZ) + 2;
      g.set(x, m.nest, z, 6); if (e) g.set(x, m.nest + 1, z, 6);
    }
    if (m.flag) {
      const style = T.flagStyle || 'skull';
      const art = style === 'skull' ? ['.....', '.###.', '#.#.#', '.###.', '.#.#.'] : style === 'anchor' ? ['..#..', '.###.', '..#..', '#.#.#', '.###.'] : null;
      for (let y = 0; y < 5; y++) for (let x = 0; x < 8; x++) {
        let id;
        if (style === 'cross') id = (x === 3 || y === 2) ? 13 : 16;
        else { const on = x >= 2 && x <= 6 && art[4 - y][x - 2] === '#'; id = on ? 13 : style === 'skull' ? 12 : 16; }
        g.set(m.x - 1 - x, m.top - 5 + y, Math.ceil(CZ), id);
      }
    }
  }
  if (T.jib) for (let y = 0; y < 22; y++) {            // a triangular foresail from the bowsprit to the mast
    const x0 = L - 5 - Math.floor(y * 0.75);
    for (let x = x0; x <= L - 5 - Math.floor(y * 0.3) && x < L; x++) g.set(x, T.deck + 3 + y, Math.ceil(CZ), y % 5 === 2 ? 16 : 10);
  }
  // marines standing along both rails: white trousers, red coat, face, black hat
  if (T.soldiers) for (let x = 12; x < L - 12; x += 3) for (const side of [-1, 1]) {
    const lx = x - (L - 1) / 2; if ((T.aft && lx < T.aft.at) || (T.fore && lx > T.fore.at)) continue;
    const hw = hullHalf(x, T.deck), z = Math.round(CZ + side * (hw - 2.4)), y0 = T.deck + 1;
    if (g.get(x, y0, z) || g.get(x, y0 + 3, z)) continue;
    [13, 13, 18, 18, 19, 12].forEach((id, k) => g.set(x, y0 + k, z, id));
  }
  // bowsprit and stern lanterns
  for (let i = 0; i < 8; i++) { const x = L - 8 + i, y = topAt(L / 2) + Math.floor(i * 0.6); g.set(x, y, Math.floor(CZ), 9); g.set(x, y, Math.ceil(CZ), 9); }
  const aftTop = T.aft ? T.aft.top : T.top;
  for (const z of [1, W - 2]) { g.set(1, aftTop + 1, z, 7); g.set(1, aftTop + 2, z, 17); }
  return { g, guns, L, W, H, WL, CZ, deck: T.deck };
}

// ------------------------------------------------------------------ world models
export const VI = 0.25;
export function buildIsland(R, seed) {
  const r = rng(seed), S = Math.ceil((R + 1.6) * 2 / VI), g = new Grid(S, 40, S), c = (S - 1) / 2;
  const p1 = r() * 6, p2 = r() * 6, hill = 1.2 + r() * 0.8;
  for (let x = 0; x < S; x++) for (let z = 0; z < S; z++) {
    const dx = (x - c) * VI, dz = (z - c) * VI, d = Math.hypot(dx, dz), a = Math.atan2(dz, dx);
    const RR = R * (1 + 0.11 * Math.sin(3 * a + p1) + 0.06 * Math.sin(5 * a + p2));
    if (d > RR) continue;
    const h = Math.min(Math.round(4 + R * 0.9), Math.floor((RR - d) * hill)) + 2;
    for (let y = 0; y <= h; y++) {
      let id = y >= 5 ? (y === h ? 22 : 21) : (y === h ? 20 : 21);
      if (y >= 5 && y === h && hash3(x, y, z + seed) < 0.25) id = 23;
      if (y <= 2 && RR - d < 1.3 && hash3(x, 7, z + seed) < 0.35) id = y === 2 ? 24 : 25;
      g.set(x, y, z, id);
    }
  }
  const palms = Math.max(1, Math.round(R / 3));
  for (let i = 0; i < palms; i++) {
    const a = r() * Math.PI * 2, d = R * (0.15 + r() * 0.35);
    const px = Math.round(c + Math.cos(a) * d / VI), pz = Math.round(c + Math.sin(a) * d / VI);
    let top = 0; for (let y = 0; y < 40; y++) if (g.get(px, y, pz)) top = y;
    const rot = r() * 6.28, lean = 0.9 + r() * 0.6, len = 13 + Math.floor(r() * 4);
    let tx = px, tz = pz;
    for (let k = 1; k <= len; k++) { tx = px + Math.round(Math.cos(rot) * lean * k * k / 40); tz = pz + Math.round(Math.sin(rot) * lean * k * k / 40); g.set(tx, top + k, tz, k % 3 ? 26 : 29); }
    const ty = top + len;
    for (let f = 0; f < 7; f++) {
      const fa = f / 7 * Math.PI * 2 + rot;
      for (let d2 = 1; d2 <= 7; d2++) { const fx = Math.round(tx + Math.cos(fa) * d2), fz = Math.round(tz + Math.sin(fa) * d2), fy = ty - Math.floor(d2 * d2 / 14); g.set(fx, fy, fz, d2 < 4 ? 28 : 27); if (d2 > 2 && d2 < 6) g.set(fx, fy - 1, fz, 27); }
    }
    g.set(tx, ty + 1, tz, 28); g.set(tx + 1, ty - 1, tz, 29); g.set(tx, ty - 1, tz + 1, 29);
  }
  return { g, ox: S / 2, oz: S / 2 };
}
export function buildRock(seed) {
  const r = rng(seed), S = 16, g = new Grid(S, 13, S), c = (S - 1) / 2, ph = r() * 6, tall = 0.45 + r() * 0.25;
  for (let x = 0; x < S; x++) for (let y = 0; y < 13; y++) for (let z = 0; z < S; z++) {
    const dx = x - c, dz = z - c, a = Math.atan2(dz, dx), rr = 7 - y * tall * 1.2 + Math.sin(a * 3 + y * 0.7 + ph) * 0.9;
    if (Math.hypot(dx, dz * 1.15) < rr) g.set(x, y, z, hash3(x, y, z + seed) < 0.3 ? 25 : 24);
  }
  return g;
}
// a kraken tentacle, base at the bottom middle, rising along +y and curling towards +x at the tip
export function buildTentacle() {
  const S = 22, H = 64, g = new Grid(S, H, S), c = (S - 1) / 2;
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1), r = 4.6 * (1 - t) + 0.9, cx = c + Math.pow(t, 3) * 7, cz = c;
    for (let x = 0; x < S; x++) for (let z = 0; z < S; z++) {
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
      if (d > r) continue;
      const front = dx > r * 0.35 && Math.abs(dz) < r * 0.7;
      g.set(x, y, z, front ? ((y % 4 < 2 && Math.abs(dz) < r * 0.45) ? 31 : 33) : d > r - 1 ? 30 : 32);
    }
  }
  return { g, ox: S / 2, oz: S / 2 };
}
export function buildBarrel() {
  const g = new Grid(8, 9, 8), c = 3.5;
  for (let y = 0; y < 9; y++) for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) {
    const r = 3.3 - Math.abs(y - 4) * 0.22;
    if (Math.hypot(x - c, z - c) < r) g.set(x, y, z, (y === 1 || y === 7) ? 41 : (y === 4 ? 42 : 40));
  }
  return g;
}

// an ammunition crate: wooden box with an iron frame and a coloured X on each side (42 is tinted per ammo)
export function buildCrate() {
  const g = new Grid(8, 7, 8);
  for (let y = 0; y < 7; y++) for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) {
    const edge = (x === 0 || x === 7) + (z === 0 || z === 7) + (y === 0 || y === 6) >= 2;
    const xm = (x === 0 || x === 7) && (Math.abs((y + 0.5) - (z + 0.5) * 7 / 8) < 0.6 || Math.abs((y + 0.5) - (7.5 - z) * 7 / 8) < 0.6);
    const zm = (z === 0 || z === 7) && (Math.abs((y + 0.5) - (x + 0.5) * 7 / 8) < 0.6 || Math.abs((y + 0.5) - (7.5 - x) * 7 / 8) < 0.6);
    g.set(x, y, z, edge ? 41 : (xm || zm) ? 42 : (y % 2 ? 40 : 43));
  }
  return g;
}
