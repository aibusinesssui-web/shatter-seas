// 木っ端微塵 海賊船 — main module.
// Rendering: three.js r187 drawn small, outlined from depth and normals, enlarged with nearest sampling.
// Ships are voxel grids. Damage is an ordered log of operations (hits and repairs) that every device replays
// with the same seeds, so a ship breaks the same way everywhere. Each device sails its own ship(s); the room's
// creator (the host) also runs the CPUs, the clock, the map seed, the floating buffs and the sea's threats.
import * as THREE from 'three';
import { Grid, hash3, rng, meshGrid } from './voxel.js?v=202612191200';
import { TYPES, TYPE_KEYS, buildShip, SHIP_HEX, WORLD_HEX, CREWS, GLOW_IDS, buildIsland, buildRock, buildTentacle, buildBarrel, buildCrate, VI } from './designs.js?v=202612191200';
import { sfx, unlockAudio, startMusic, setMusic, musicIsOn, setMood, musicState, setTrack } from './audio.js?v=202612191200';
import { Net, getRoom, PeerNet, RelayNet, peerSupported, RECONNECT_T } from './net.js?v=202612191200';
import { COURSES, COURSE_KEYS, genCourse, RACE_LAPS } from './race.js?v=202612191200';
window.__started = true;

// ------------------------------------------------------------------ tuning
const CH = 16;   // hull mesh slab length in voxels
const CPU_LV = [ { gap: [1.4, 2.4], arc: 0.3, err: 4.5, smart: false, close: 0.95, hunt: false, tap: [3, 4] }, { gap: [0.4, 0.9], arc: 0.55, err: 1.4, smart: true, close: 0.62, hunt: false, tap: [4.5, 6] }, { gap: [0.15, 0.35], arc: 0.8, err: 0.3, smart: true, close: 0.48, hunt: true, tap: [5.5, 7.5] } ];
const ballSpeedOf = (st) => Math.sqrt(st.range * 18) * 1.02;   // the speed whose 45-degree shot just reaches the type's range
function launchAngle(BS, D, dy) { const s2 = BS * BS, disc = s2 * s2 - 18 * (18 * D * D + 2 * dy * s2); return disc >= 0 ? Math.atan((s2 - Math.sqrt(disc)) / (18 * Math.max(D, 0.01))) : Math.PI / 4; }
const flightTime = (BS, D, dy) => Math.max(D, 0.01) / (BS * Math.cos(launchAngle(BS, D, dy)));
let HIT_HOOK = null;
let START_HOLD = 3;   // seconds of countdown before a match starts (tests may set it to 0)
const HP_REF = 5000;   // voxels: hull damage is scored against at least this many, so small ships are not shredded by the same-size holes
let BOARD_FLOOD = 0.35, CALM_DELAY = 1.5, SAFE_R = 26;   // flood rate while boarding; seconds without a hit before the crew patches (tunable from tests)   // test hook: called (shooterId, targetId) for every cannonball that strikes a hull
const V = 0.2, G = 18, BALL_SPEED = 24, FH = 28, PITCH = 52 * Math.PI / 180;
let camK = 1, camKs = 1;   // view scale (a race follows the channel's width), and its smoothed target
const MATCH_TIME = 180, RESPAWN_T = 4.5, STEP = 1 / 60, BUFF_T = 16, MAX_SHIPS = 6;
const BUFFS = { fire: { name: '連射', col: '#ffd23a', desc: BUFF_T + '秒間 装填が2倍速' }, power: { name: '火薬増量', col: '#ff6a3a', desc: BUFF_T + '秒間 威力1.5倍' }, wind: { name: '追い風', col: '#5ad8ff', desc: BUFF_T + '秒間 速さ1.35倍' }, fix: { name: '修理', col: '#5aff8a', desc: '穴がすぐふさがり、たまった水も半分抜ける' } , guard: { name: '鉄壁', col: '#b48cff', desc: BUFF_T + '秒間 受けるダメージ0.6倍' }, sight: { name: '遠眼鏡', col: '#ff7ac8', desc: BUFF_T + '秒間 射程1.3倍' } };
const AMMO = { bomb: { name: '炸裂弾', col: '#ffae2a', desc: '当たると大爆発（3発）' }, chain: { name: '鎖弾', col: '#c8d4e4', desc: '帆を裂いて相手を遅くする（3発）' }, flame: { name: '火炎弾', col: '#ff4a3a', desc: '当たった船が燃え続ける（3発）' } , grape: { name: '散弾', col: '#c6ff5a', desc: '1門から3発ばらまく（3発）' }, pierce: { name: '穿孔弾', col: '#3aa0ff', desc: '喫水線をえぐって大浸水（3発）' } };
const AMMO_KEYS = ['bomb', 'chain', 'flame', 'grape', 'pierce'], KIND = { bomb: 1, chain: 2, flame: 3, grape: 4, pierce: 5 };
const itemInfo = (t) => BUFFS[t] || AMMO[t];
// 7x7 pixel icons for buffs, ammo and states ('#' = filled)
const ICONS = {
  fire: ['.......', '##.##..', '.##.##.', '..##.##', '.##.##.', '##.##..', '.......'],
  power: ['....#..', '...#...', '.###...', '#####..', '#####..', '#####..', '.###...'],
  wind: ['.......', '#####..', '.....#.', '######.', '.......', '####...', '....#..'],
  fix: ['..###..', '..###..', '#######', '#######', '#######', '..###..', '..###..'],
  bomb: ['.....#.', '....#.#', '..###..', '.#####.', '.#####.', '.#####.', '..###..'],
  chain: ['.......', '##...##', '###.###', '#######', '###.###', '##...##', '.......'],
  flame: ['...#...', '..##...', '..###..', '.####..', '.#####.', '#######', '.#####.'],
  slow: ['.#####.', '#.....#', '#..#..#', '#..##.#', '#.....#', '#.....#', '.#####.'],
  burn: ['...#...', '..##...', '..###..', '.####..', '.#####.', '#######', '.#####.'],
  guard: ['#######', '#######', '#######', '#######', '.#####.', '..###..', '...#...'],
  sight: ['.......', '..###..', '.#...#.', '#..#..#', '.#...#.', '..###..', '.......'],
  grape: ['.##..##', '.##..##', '.......', '...##..', '...##..', '##.....', '##.....'],
  gust: ['.......', '###.#..', '...#.#.', '####..#', '...#.#.', '###.#..', '.......'],
  gale: ['#..#..#', '.#..#..', '..#..#.', '...#..#', '..#..#.', '.#..#..', '#..#..#'],
  mine: ['...#...', '..###..', '.#####.', '##.#.##', '.#####.', '..###..', '...#...'],
  hook: ['..###..', '.#...#.', '.....#.', '....#..', '#..#...', '.##....', '.......'],
  gust3: ['.#.#.#.', '.#.#.#.', '#######', '#.#.#.#', '#######', '#######', '.......'],
  charm: ['..###..', '.#...#.', '#..#..#', '#.###.#', '#..#..#', '.#...#.', '..###..'],
  homing: ['....#..', '.....#.', '######.', '#######', '######.', '.....#.', '....#..'],
  thunder: ['..####.', '.####..', '####...', '..###..', '.###...', '.##....', '#......'],
  kraken: ['..##...', '.#..#..', '.#.##..', '..#....', '..#..#.', '..##.#.', '...###.'],
  pierce: ['...#...', '...#...', '...#...', '#######', '.#####.', '..###..', '...#...']
};
function pixArt(rows, pal) {
  const H = rows.length, W = rows[0].length, at = (x, y) => (y >= 0 && y < H && x >= 0 && x < W ? rows[y][x] : '.');
  let out = '', d = '';
  for (let y = -1; y <= H; y++) for (let x = -1; x <= W; x++) if (at(x, y) === '.' && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => at(x + a, y + b) !== '.')) d += 'M' + (x + 1) + ' ' + (y + 1) + 'h1v1h-1z';
  out += '<path d="' + d + '" fill="#05101c"/>';
  const by = {}; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = rows[y][x]; if (c !== '.') by[c] = (by[c] || '') + 'M' + (x + 1) + ' ' + (y + 1) + 'h1v1h-1z'; }
  for (const c in by) out += '<path d="' + by[c] + '" fill="' + pal[c] + '"/>';
  return '<svg viewBox="0 0 ' + (W + 2) + ' ' + (H + 2) + '" shape-rendering="crispEdges">' + out + '</svg>';
}
function sword(g, flip) {
  const S = (x, y, c) => { const xx = flip ? 11 - x : x; if (y >= 0 && y < 12 && xx >= 0 && xx < 12) g[y] = g[y].slice(0, xx) + c + g[y].slice(xx + 1); };
  for (let i = 0; i < 8; i++) { S(3 + i, 8 - i, 'w'); S(4 + i, 8 - i, i < 7 ? 's' : 'w'); }
  S(1, 7, 'g'); S(2, 8, 'g'); S(3, 9, 'g'); S(4, 10, 'g'); S(2, 9, 'G'); S(1, 10, 'r'); S(0, 11, 'G');
}
const blank = () => Array.from({ length: 12 }, () => '............');
const MENU_ICONS = {
  solo: (() => { const g = blank(); sword(g, false); return g; })(),
  online: (() => { const g = blank(); sword(g, false); sword(g, true); return g; })(),
  help: (() => {
    const g = blank(), S = (x, y, c) => { g[y] = g[y].slice(0, x) + c + g[y].slice(x + 1); };
    for (let y = 1; y <= 10; y++) for (let x = 1; x <= 10; x++) S(x, y, x === 1 || x === 10 ? 'P' : 'p');
    for (const [x, y] of [[2, 8], [3, 7], [4, 8], [5, 7], [6, 6], [7, 5]]) S(x, y, 'd');
    for (const [x, y] of [[7, 2], [9, 2], [8, 3], [7, 4], [9, 4]]) S(x, y, 'r');
    return g;
  })()
};
const MENU_PAL = { w: '#eef3f8', s: '#8fa2b4', g: '#ffd870', G: '#c9952e', r: '#d8403c', p: '#f0dfb0', P: '#c8a868', d: '#8a5a32' };
const CROWN = ['.y..y..y.', 'yyy.yy.yy', 'yYyyyyyYy', 'yyyyyyyyy', 'YYYYYYYYY'], CROWN_PAL = { y: '#ffd870', Y: '#c9952e' };
function iconSVG(key, col) {
  const g = ICONS[key]; if (!g) return '';
  let d = ''; g.forEach((row, y) => { for (let x = 0; x < 7; x++) if (row[x] === '#') d += 'M' + x + ' ' + y + 'h1v1h-1z'; });
  return '<svg viewBox="-0.5 -0.5 8 8"><path d="' + d + '" fill="' + col + '" stroke="#05101c" stroke-width="0.0"/></svg>';
}
const FL = { fire: 1, power: 2, wind: 4, slow: 8, burn: 16, guard: 32, sight: 64, boost: 128, air: 256, reel: 512 };
const BUFF_KEYS = ['fire', 'power', 'wind', 'fix', 'guard', 'sight'], TIMED = ['fire', 'power', 'wind', 'guard', 'sight'];
const rangeOf = (s) => s.st.range * (s.buffs.sight > 0 ? 1.3 : 1);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
const rnd = (a, b) => a + Math.random() * (b - a);
const r2 = (v) => Math.round(v * 100) / 100;
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ renderer and the pixel post pass
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.BasicShadowMap; renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#0b2a44');
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 200);
const camDir = new THREE.Vector3(0, Math.sin(PITCH), Math.cos(PITCH)), camUp = new THREE.Vector3(0, Math.cos(PITCH), -Math.sin(PITCH));
camera.position.copy(camDir).multiplyScalar(80); camera.up.copy(camUp); camera.lookAt(0, 0, 0);
let rtW = 2, rtH = 2;
const colorRT = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(2, 2) });
const normalRT = new THREE.WebGLRenderTarget(2, 2, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const normalMat = new THREE.MeshNormalMaterial();
const post = new THREE.ShaderMaterial({
  uniforms: { tColor: { value: colorRT.texture }, tDepth: { value: colorRT.depthTexture }, tNormal: { value: normalRT.texture }, uRes: { value: new THREE.Vector2(2, 2) }, uDepthK: { value: 200 / 0.35 }, uFlash: { value: 0 }, uStorm: { value: 0 }, uGrade: { value: new THREE.Vector4(1, 1, 1, 0) }, uMist: { value: new THREE.Vector4(1, 1, 1, 0) }, uView: { value: new THREE.Vector4(0, 0, 60, 60) }, uT: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    varying vec2 vUv;
    uniform sampler2D tColor; uniform sampler2D tDepth; uniform sampler2D tNormal; uniform vec2 uRes; uniform float uDepthK; uniform float uFlash; uniform float uStorm; uniform vec4 uGrade; uniform vec4 uMist; uniform vec4 uView; uniform float uT;
    float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }
    float D(vec2 o){ return texture2D(tDepth, vUv + o / uRes).x; }
    vec3 N(vec2 o){ return texture2D(tNormal, vUv + o / uRes).xyz * 2.0 - 1.0; }
    void main(){
      vec4 c = texture2D(tColor, vUv);
      float d = D(vec2(0.0)); vec3 n = N(vec2(0.0));
      float de = 0.0, ne = 0.0;
      vec2 o[4]; o[0] = vec2(1.0, 0.0); o[1] = vec2(-1.0, 0.0); o[2] = vec2(0.0, 1.0); o[3] = vec2(0.0, -1.0);
      for (int i = 0; i < 4; i++) {
        float dd = D(o[i]) - d;
        de += clamp(dd * uDepthK, 0.0, 1.0);
        vec3 nn = N(o[i]);
        ne += (1.0 - dot(n, nn)) * step(0.0, dot(n - nn, vec3(0.6))) * step(-0.002, dd);
      }
      if (de > 0.45) c.rgb *= 0.32; else if (ne > 0.25) c.rgb = c.rgb * 1.32 + 0.025;
      float l = dot(c.rgb, vec3(0.3, 0.59, 0.11));
      c.rgb = mix(c.rgb, vec3(l) * vec3(0.8, 0.95, 1.1), uStorm * 0.4);
      c.rgb = mix(c.rgb, c.rgb * uGrade.rgb, uGrade.w);   // the course's own light
      if (uMist.w > 0.0) {   // banks of mist that drift over the sea (in world space, so they stay put as the camera moves)
        vec2 w = uView.xy + vec2(vUv.x - 0.5, 0.5 - vUv.y) * uView.zw;
        vec2 q2 = w * 0.03 + vec2(uT * 0.05, uT * 0.02);
        float m = vn(q2) * 0.55 + vn(q2 * 2.3 - uT * 0.03) * 0.3 + vn(q2 * 5.1) * 0.15;
        float edge = 0.25 + 0.75 * smoothstep(0.12, 0.5, length((vUv - 0.5) * vec2(1.3, 1.0)));   // thinner around your ship, thick at the edges
        c.rgb = mix(c.rgb, uMist.rgb, smoothstep(0.38, 0.78, m) * uMist.w * edge);
      }
      c.rgb += uFlash * vec3(0.9, 0.95, 1.0);
      vec2 q = vUv - 0.5; c.rgb *= 1.0 - dot(q, q) * 0.6;
      gl_FragColor = vec4(c.rgb, 1.0);
      #include <colorspace_fragment>
    }`,
  depthTest: false, depthWrite: false
});
const postScene = new THREE.Scene(), postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post));
let lastW = 0, lastH = 0;
function resize() {
  const w = window.innerWidth, h = window.innerHeight; lastW = w; lastH = h; const s = Math.max(1, Math.round(h / 280));
  rtW = Math.ceil(w / s); rtH = Math.ceil(h / s);
  renderer.setSize(w, h, false); colorRT.setSize(rtW, rtH); normalRT.setSize(rtW, rtH); post.uniforms.uRes.value.set(rtW, rtH);
  camProj();
}
function camProj() { const a = (lastW || innerWidth) / (lastH || innerHeight), fh = FH * camK; camera.left = -fh * a / 2; camera.right = fh * a / 2; camera.top = fh / 2; camera.bottom = -fh / 2; camera.updateProjectionMatrix(); }
/* iOS Safari: after portrait->landscape the page can keep a scroll offset and a stale innerHeight,
   which leaves the whole view shifted down. Reset scroll and re-measure a few times after rotation. */
const fixLayout = () => { if (scrollX || scrollY) scrollTo(0, 0); document.documentElement.scrollTop = document.body.scrollTop = 0; resize(); };
addEventListener('resize', fixLayout);
addEventListener('orientationchange', () => [60, 250, 600, 1000].forEach(ms => setTimeout(fixLayout, ms)));
if (window.visualViewport) visualViewport.addEventListener('resize', fixLayout);
addEventListener('scroll', () => { if (scrollX || scrollY) scrollTo(0, 0); }, { passive: true });
resize();

// ------------------------------------------------------------------ light, materials, the sea
const grad = new THREE.DataTexture(new Uint8Array([95, 175, 255]), 3, 1, THREE.RedFormat);
grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true;
const voxMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad });
const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
const toon = (hex) => new THREE.MeshToonMaterial({ color: hex, gradientMap: grad });
const basic = (hex) => new THREE.MeshBasicMaterial({ color: hex });
const hemi = new THREE.HemisphereLight('#bfe3ff', '#24405a', 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff0d0', 2.6), SUN = new THREE.Vector3(-0.55, 1, 0.35).normalize();
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 36, bottom: -36, near: 1, far: 150 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; scene.add(sun, sun.target);

const MAXI = 16;
const seaU = { uTime: { value: 0 }, uIsl: { value: Array.from({ length: MAXI }, () => new THREE.Vector4(9999, 9999, 0, 0)) }, uNI: { value: 0 }, uBox: { value: new THREE.Vector2(50, 34) }, uWhirl: { value: new THREE.Vector4(0, 0, 1, 0) }, uStorm: { value: 0 }, uSh: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uShB: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uReef: { value: 0 }, uShoal: { value: Array.from({ length: 8 }, () => new THREE.Vector4(9999, 9999, 1, 0)) }, uNSh: { value: 0 }, uTint: { value: new THREE.Vector4(0, 0, 0, 0) }, uNS: { value: 0 } };
const seaMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
seaMat.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, seaU);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW; uniform float uTime; uniform vec4 uIsl[${MAXI}]; uniform int uNI; uniform vec2 uBox; uniform vec4 uWhirl; uniform float uStorm; uniform vec4 uSh[8]; uniform vec4 uShB[8]; uniform int uNS; uniform float uReef; uniform vec4 uTint; uniform vec4 uShoal[8]; uniform int uNSh;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p = floor(vW.xz * 5.0) / 5.0;
      float sp = 1.0 + uStorm * 0.8, t = uTime;
      float w1 = sin(p.x * 0.45 + t * 0.6 * sp + sin(p.y * 0.37 + t * 0.3) * 2.0);
      float w2 = sin(p.y * 0.62 - t * 0.45 * sp + sin(p.x * 0.29 - t * 0.25) * 1.8);
      float w3 = sin((p.x + p.y) * 1.3 + t * 1.1 * sp);
      float h = w1 * 0.5 + w2 * 0.35 + w3 * 0.15;
      vec3 col = h < -0.25 ? vec3(0.012, 0.075, 0.175) : h < 0.3 ? vec3(0.02, 0.12, 0.25) : vec3(0.035, 0.175, 0.32);
      col = mix(col, h < -0.25 ? vec3(0.02, 0.22, 0.30) : h < 0.3 ? vec3(0.03, 0.31, 0.38) : vec3(0.06, 0.42, 0.46), uReef);   // a reef: clear shallow water
      col = mix(col, uTint.rgb * (0.75 + h * 0.3), uTint.w);   // the course's water: muddy river, red volcanic, dark lair...
      for (int i = 0; i < 8; i++) {   // shoals: sand and coral just under the surface
        if (i >= uNSh) break;
        float d = length(p - uShoal[i].xy) / uShoal[i].z;
        if (d < 1.0) {
          float n = fract(sin(dot(floor(p * 1.25), vec2(12.9898, 78.233))) * 43758.5453);
          col = mix(col, mix(vec3(0.40, 0.70, 0.64), vec3(0.62, 0.84, 0.74), n), smoothstep(1.0, 0.78, d) * 0.85);
          if (n > 0.86 && d < 0.92) col = n > 0.95 ? vec3(1.0, 0.48, 0.55) : n > 0.91 ? vec3(1.0, 0.72, 0.35) : vec3(0.78, 0.52, 1.0);
          if (d > 0.93) col = vec3(0.85, 0.96, 0.95);
        }
      }
      float cr = sin(p.x * 3.1 + p.y * 1.7 + t * 1.6 * sp) * sin(p.y * 2.3 - t * 1.2 * sp + p.x * 0.4);
      if (h > 0.55 && cr > 0.6 - uStorm * 0.1) col = mix(vec3(0.42, 0.66, 0.8), vec3(0.8, 0.88, 0.92), uStorm);
      for (int i = 0; i < ${MAXI}; i++) {
        if (i >= uNI) break;
        float d = length(p - uIsl[i].xy) - uIsl[i].z;
        if (d < 3.6) col = mix(col, vec3(0.04, 0.27, 0.40), 0.7);
        if (d < 2.2) col = vec3(0.07, 0.40, 0.50);
        if (d < 1.0) col = vec3(0.14, 0.56, 0.60);
        float f1 = abs(d - 0.45 - 0.3 * sin(t * 1.8 + float(i) * 1.7));
        float f2 = abs(d - 1.5 - 0.4 * sin(t * 1.3 + float(i)));
        if (d > 0.0 && (f1 < 0.18 || (f2 < 0.12 && sin(atan(p.y - uIsl[i].y, p.x - uIsl[i].x) * 9.0 + t) > 0.0))) col = vec3(0.82, 0.94, 1.0);
      }
      for (int i = 0; i < 8; i++) {
        if (i >= uNS) break;
        vec2 dv = p - uSh[i].xy; float c = cos(uSh[i].z), sn = sin(uSh[i].z);
        float lx = dv.x * c - dv.y * sn, lz = dv.x * sn + dv.y * c;
        float e = length(vec2(lx / (uSh[i].w + 0.35), lz / (uShB[i].x + 0.35)));
        float br = sin(lx * 4.0 + t * 8.0) * 0.5 + 0.5;
        if (e > 0.98 && e < 1.1 + uShB[i].y * 0.02 && br > 0.25) col = vec3(0.85, 0.95, 1.0);
      }
      if (uWhirl.w != 0.0) {   // w: strength, its sign the way the water turns
        vec2 dv = p - uWhirl.xy; float d = length(dv), ww = abs(uWhirl.w);
        if (d < uWhirl.z) {
          float k = 1.0 - d / uWhirl.z, a = atan(dv.y, dv.x) * sign(uWhirl.w);
          col = mix(col, vec3(0.005, 0.03, 0.08), k * 0.85 * ww);
          float s = sin(a * 3.0 + d * 1.7 - uTime * 6.0);
          if (s > 0.72 - k * 0.3) col = mix(col, vec3(0.7, 0.88, 0.95), ww * (0.35 + k * 0.5));
        }
      }
      col *= 1.0 - uStorm * 0.35;
      vec2 q = abs(p) - uBox;
      if (max(q.x, q.y) > 0.0) col *= 0.68;
      if (abs(max(q.x, q.y)) < 0.25 && mod(floor(p.x + p.y), 2.0) < 1.0) col = vec3(0.75, 0.6, 0.35);
      diffuseColor.rgb = col;`);
};
const sea = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), seaMat);
sea.rotation.x = -Math.PI / 2; sea.receiveShadow = true; scene.add(sea);

// ------------------------------------------------------------------ the world (random islands and rocks, sized for the crew count)
const worldColorCache = new Map();
function worldColor(id) { let c = worldColorCache.get(id); if (!c) { c = new THREE.Color(WORLD_HEX[id] || '#ff00ff'); worldColorCache.set(id, c); } return c; }
const world = { meshes: [], isles: [], aw: 46, az: 30, spawns: [], seed: 0 };
let course = null;   // the race course on the water (null in every other mode)
const rockGeos = [], GRID_C = 10, NO_ISLES = [], ISLE_GEO = new Map();
const islesNear = (x, z) => (world.grid && world.grid.get(Math.floor(x / GRID_C) * 1000 + Math.floor(z / GRID_C))) || NO_ISLES;
let shadeT = 0;
function shadeIsles(force) {   // the sea shader draws shallows and surf for at most MAXI islands: the ones nearest the camera
  const L = world.shade || [];
  const pick = L.length <= MAXI ? L : L.slice().sort((a, b) => Math.hypot(a.x - camT.x, a.z - camT.z) - Math.hypot(b.x - camT.x, b.z - camT.z)).slice(0, MAXI);
  if (!force && L.length <= MAXI) return;
  pick.forEach((is, i) => seaU.uIsl.value[i].set(is.x, is.z, is.r - (is.rock ? 0.2 : 0.4), 0));
  seaU.uNI.value = pick.length;
}
function buildWorld(seed, n, lay) {   // lay: a fixed map (treasure mode) instead of random islands
  for (const m of world.meshes) { scene.remove(m); if (m.userData.dispose) m.geometry.dispose(); }
  world.meshes = []; world.seed = seed; course = null; seaU.uReef.value = 0; seaU.uNSh.value = 0; setTheme(null);
  const r = rng(seed), k = Math.sqrt(Math.max(2, n) / 2);
  world.aw = Math.round(46 * k); world.az = Math.round(30 * k);
  world.spawns = [];
  const a0 = r() * Math.PI * 2;
  for (let i = 0; i < Math.max(2, n); i++) {
    const a = a0 + i / Math.max(2, n) * Math.PI * 2, x = Math.cos(a) * world.aw * 0.8, z = Math.sin(a) * world.az * 0.8;
    world.spawns.push({ x, z, h: Math.atan2(z, -x) + 0.5 });
  }
  const isles = [];
  const fits = (x, z, R) => isles.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + R + 9) && world.spawns.every((s) => Math.hypot(s.x - x, s.z - z) > R + 13) && Math.abs(x) < world.aw - R - 6 && Math.abs(z) < world.az - R - 6;
  if (lay) {   // map points are fractions of the arena; sizes grow a little with the arena; anything on a start point is left out
    const sc = clamp(k, 1, 1.3);
    for (const [fx, fz, R, rock] of lay.isles) {
      const x = fx * world.aw, z = fz * world.az, rr = rock ? R : R * sc;
      if (world.spawns.some((s) => Math.hypot(s.x - x, s.z - z) < rr + 11)) continue;
      isles.push({ x, z, r: rr, rock: !!rock, seed: (r() * 1e9) | 0, rot: r() * 6.28 });
    }
    world.isles = isles; meshIsles(); return;
  }
  const big = 1 + Math.round(n * 0.7), rocks = 3 + n * 2;
  for (let t = 0; t < 400 && isles.length < big; t++) {
    const R = isles.length === 0 ? 7 + r() * 2 : 3.6 + r() * 4.4;
    const x = (r() * 2 - 1) * world.aw * (isles.length === 0 ? 0.3 : 0.9), z = (r() * 2 - 1) * world.az * (isles.length === 0 ? 0.3 : 0.9);
    if (fits(x, z, R)) isles.push({ x, z, r: R, rock: false, seed: (r() * 1e9) | 0 });
  }
  for (let t = 0; t < 400 && isles.length < big + rocks; t++) {
    const R = 1.7 + r() * 0.5, x = (r() * 2 - 1) * world.aw * 0.92, z = (r() * 2 - 1) * world.az * 0.92;
    if (fits(x, z, R)) isles.push({ x, z, r: R, rock: true, seed: (r() * 1e9) | 0, rot: r() * 6.28 });
  }
  world.isles = isles.slice(0, MAXI);
  meshIsles();
}
const CORAL_COLS = ['#ff8a9a', '#ffb070', '#d6a0ff', '#ff70b0', '#ffe080', '#8ff0d8', '#ff9a6a'].map((h) => new THREE.Color(h).multiplyScalar(1.5));   // the coral reef's walls, tinted (the rock voxels are grey)
function meshIsles() {
  if (!rockGeos.length) for (let i = 0; i < 3; i++) { const g = buildRock(101 + i * 7); rockGeos.push(meshGrid(g, worldColor, VI, g.sx / 2, 1.5, g.sz / 2).geo); }
  // reef walls (hundreds of rocks): one instanced mesh per rock shape
  const walls = world.isles.filter((is) => is.wall);
  for (let v = 0; v < 3; v++) {
    const list = walls.filter((is) => is.seed % 3 === v); if (!list.length) continue;
    const im = new THREE.InstancedMesh(rockGeos[v], voxMat, list.length);
    list.forEach((is, i) => { dummy.position.set(is.x, 0, is.z); dummy.rotation.set(0, is.rot, 0); dummy.scale.setScalar(is.r / 1.9); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); const rcs = course && (course.reef ? CORAL_COLS : theme.rock); if (rcs) im.setColorAt(i, rcs[(is.seed >> 3) % rcs.length]); });
    im.castShadow = im.receiveShadow = true; scene.add(im); world.meshes.push(im);
  }
  // a coarse grid, so collisions and the CPUs' feelers only look at the rocks nearby
  world.grid = new Map();
  for (const is of world.isles) { const m = is.r + 7; for (let cx = Math.floor((is.x - m) / GRID_C); cx <= Math.floor((is.x + m) / GRID_C); cx++) for (let cz = Math.floor((is.z - m) / GRID_C); cz <= Math.floor((is.z + m) / GRID_C); cz++) { const k = cx * 1000 + cz; if (!world.grid.has(k)) world.grid.set(k, []); world.grid.get(k).push(is); } }
  world.shade = world.isles.filter((is) => !is.wall); shadeT = 0;
  for (const is of world.isles) {
    if (is.wall || is.bare) continue;
    let mesh;
    if (is.rock) { mesh = new THREE.Mesh(rockGeos[is.seed % 3], voxMat); mesh.rotation.y = is.rot; mesh.scale.setScalar(is.r / 1.9); }
    else {   // a race course's islands are the same every time: their meshes are kept for the next race
      const key = is.r.toFixed(2) + ':' + is.seed; let geo = course ? ISLE_GEO.get(key) : null;
      if (!geo) { const b = buildIsland(is.r, is.seed); geo = meshGrid(b.g, worldColor, VI, b.ox, 2, b.oz).geo; if (course) ISLE_GEO.set(key, geo); }
      mesh = new THREE.Mesh(geo, (course && theme.isleMat) || voxMat); mesh.userData.dispose = !course;
    }
    mesh.position.set(is.x, 0, is.z); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); world.meshes.push(mesh);
  }
  shadeIsles(true);
  seaU.uBox.value.set(world.aw + 4, world.az + 4);
}

// ------------------------------------------------------------------ particle pools (instanced cubes)
// Boarding soldiers, 3x8x3 voxels, one look per ship type. Part 2 is the crew colour (drawn white and painted by the
// instance colour), so a soldier always shows which crew it fights for; everything else keeps its own colours.
const SOL_COL = { 1: '#2b2b33', 3: '#f0c8a0', 4: '#141418', 5: '#cfd6e0', 6: '#f2f2ee', 7: '#e8e2cc', 8: '#7dffb0', 9: '#1d2c55', 10: '#e7b84a', 11: '#6b4526', 12: '#8a8f98' };
const SOLDIERS = {
  // pirate: crew-colour coat, brown belt, black tricorn, cutlass
  brig: (S) => { solLegs(S, 1, 11); solTorso(S, 2); for (let z = 0; z <= 2; z++) S(2, 2, z, 11); S(1, 5, 1, 3); for (let z = 0; z <= 2; z++) S(1, 6, z, 4); S(0, 6, 1, 4); S(2, 6, 1, 4); solSword(S, 5); },
  // corsair: white shirt under a crew-colour vest, bandana with a tail, short blade
  sloop: (S) => { solLegs(S, 6, 11); solTorso(S, 2); for (let y = 2; y <= 4; y++) S(2, y, 1, 6); S(1, 5, 1, 3); S(1, 6, 1, 2); S(0, 6, 1, 2); S(0, 5, 2, 2); for (let y = 4; y <= 5; y++) S(2, y, 0, 5); },
  // conquistador: steel breastplate and a crested morion helmet
  galleon: (S) => { solLegs(S, 1, 4); solTorso(S, 2); for (let y = 2; y <= 4; y++) for (let z = 0; z <= 2; z++) S(2, y, z, 5); S(1, 5, 1, 3); for (let x = 0; x <= 2; x++) S(x, 6, 1, 5); S(1, 6, 0, 5); S(1, 6, 2, 5); S(1, 7, 1, 5); solSword(S, 5); },
  // skeleton: bone legs and ribs, a crew-colour rag, glowing eyes, a rusty blade
  ghost: (S) => { for (const z of [0, 2]) { S(1, 0, z, 7); S(1, 1, z, 7); } for (let y = 2; y <= 4; y++) { S(1, y, 1, 7); if (y !== 3) { S(1, y, 0, 7); S(1, y, 2, 7); } } for (let z = 0; z <= 2; z++) S(1, 3, z, 2); S(0, 4, 0, 2); S(1, 5, 1, 7); S(2, 5, 1, 8); S(1, 6, 1, 7); for (let y = 3; y <= 5; y++) S(2, y, 0, 11); },
  // navy sailor: blue coat with a crew-colour sash, white trousers, black bicorne with a gold cockade
  navy: (S) => { solLegs(S, 6, 4); solTorso(S, 9); S(2, 2, 0, 2); S(2, 3, 1, 2); S(2, 4, 2, 2); S(1, 5, 1, 3); for (let x = 0; x <= 2; x++) S(x, 6, 1, 4); S(2, 7, 1, 10); solSword(S, 5); },
  // marine: crew-colour coat with white cross-belts, white trousers, tall shako, musket with bayonet
  marines: (S) => { solLegs(S, 6, 4); solTorso(S, 2); S(2, 2, 0, 6); S(2, 3, 1, 6); S(2, 4, 2, 6); S(2, 4, 0, 6); S(2, 2, 2, 6); S(1, 5, 1, 3); S(1, 6, 1, 4); S(1, 7, 1, 4); S(2, 6, 1, 10); for (let y = 2; y <= 6; y++) S(2, y, 2, 11); S(2, 7, 2, 12); }
};
function solLegs(S, c, boot) { for (const z of [0, 2]) { S(1, 0, z, boot); S(1, 1, z, c); } }
function solTorso(S, c) { for (let y = 2; y <= 4; y++) for (let x = 0; x <= 2; x++) for (let z = 0; z <= 2; z++) if (!(y === 4 && x !== 1 && z !== 1)) S(x, y, z, c); }
function solSword(S, c) { for (let y = 4; y <= 6; y++) S(2, y, 0, c); }
function soldierGeo(type, coat) {
  const g = new Grid(3, 8, 3); SOLDIERS[type]((x, y, z, id) => g.set(x, y, z, id));
  const only = new Grid(3, 8, 3); for (let i = 0; i < g.d.length; i++) if (g.d[i] && (coat ? g.d[i] === 2 : g.d[i] !== 2)) only.d[i] = g.d[i];
  return meshGrid(only, (id) => new THREE.Color(id === 2 ? '#ffffff' : SOL_COL[id]), 0.24, 1.5, 0, 1.5).geo;
}
class Pool {
  constructor(geo, mat, max, shadow) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max); this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = !!shadow; this.mesh.frustumCulled = false; this.max = max; this.items = [];
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1)); this.mesh.count = 0; scene.add(this.mesh);
  }
  add(o) { if (this.items.length >= this.max) this.items.shift(); this.items.push(o); return o; }
}
const dummy = new THREE.Object3D(), WHITE = new THREE.Color(1, 1, 1);
function flushPool(pool, fn) {
  let n = 0;
  for (const o of pool.items) { fn(o, dummy); dummy.updateMatrix(); pool.mesh.setMatrixAt(n, dummy.matrix); pool.mesh.setColorAt(n, o.color || WHITE); n++; }
  pool.mesh.count = n; pool.mesh.instanceMatrix.needsUpdate = true; if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
}
const P = {
  debris: new Pool(new THREE.BoxGeometry(V, V, V), toon('#ffffff'), 700, true),
  balls: new Pool(new THREE.IcosahedronGeometry(0.17, 1), toon('#22222a'), 120, true),
  gballs: new Pool(new THREE.IcosahedronGeometry(0.2, 1), basic('#7dffb0'), 60, false),
  smoke: new Pool(new THREE.BoxGeometry(1, 1, 1), toon('#ffffff'), 500, false),
  fire: new Pool(new THREE.BoxGeometry(1, 1, 1), basic('#ffffff'), 300, false),
  sparks: new Pool(new THREE.BoxGeometry(0.12, 0.12, 0.12), basic('#ffffff'), 400, false),
  foam: new Pool(new THREE.BoxGeometry(1, 0.02, 1), basic('#ffffff'), 700, false),
  drops: new Pool(new THREE.BoxGeometry(0.16, 0.16, 0.16), basic('#ffffff'), 500, false),
  planks: new Pool(new THREE.BoxGeometry(0.95, 0.18, 0.34), toon('#ffffff'), 300, true),
  motes: new Pool(new THREE.BoxGeometry(0.22, 0.22, 0.22), basic('#ffffff'), 450, false),
  rain: new Pool(new THREE.BoxGeometry(0.08, 0.9, 0.08), basic('#bcd8ef'), 500, false),
  crew: new Pool(new THREE.BoxGeometry(0.28, 0.5, 0.28), toon('#ffffff'), 60, true),

  bridge: new Pool(new THREE.BoxGeometry(1, 0.14, 0.7), toon('#8a5d36'), 30, true)
};
const C = (hex) => new THREE.Color(hex);
const SOL = {};
for (const k of TYPE_KEYS) SOL[k] = { body: new Pool(soldierGeo(k, true), voxMat, 40, true), rest: new Pool(soldierGeo(k, false), voxMat, 40, true) };
const FIRE_COLS = ['#fff3b0', '#ffd23a', '#ff8a2a', '#ff4a1a'].map(C), GREEN_FIRE = ['#e8fff0', '#9dffc4', '#3ad87a'].map(C);
function smokeAt(p, n, o = {}) {
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3(rnd(-0.6, 0.6), rnd(0.8, 1.8), rnd(-0.6, 0.6)); if (o.dir) v.addScaledVector(o.dir, rnd(1.5, 4));
    const g = o.dark ? rnd(0.12, 0.28) : rnd(0.55, 0.95);
    P.smoke.add({ p: p.clone().add(new THREE.Vector3(rnd(-0.3, 0.3), rnd(0, 0.3), rnd(-0.3, 0.3))), v, t: 0, life: rnd(0.9, 1.8) * (o.long || 1), s: rnd(0.25, 0.45) * (o.big || 1), color: new THREE.Color().setScalar(g) });
  }
}
function fireAt(p, n, o = {}) {
  const cols = o.green ? GREEN_FIRE : FIRE_COLS;
  for (let i = 0; i < n; i++) P.fire.add({ p: p.clone().add(new THREE.Vector3(rnd(-0.3, 0.3), rnd(0, 0.2), rnd(-0.3, 0.3)).multiplyScalar(o.spread || 1)), v: new THREE.Vector3(rnd(-1, 1) * (o.burst || 0.6), rnd(1, 2.5) + (o.burst || 0), rnd(-1, 1) * (o.burst || 0.6)), t: 0, life: rnd(0.25, 0.55) * (o.long || 1), s: rnd(0.2, 0.4) * (o.big || 1), color: cols[(Math.random() * cols.length) | 0] });
}
function sparksAt(p, n, dir, green) {
  for (let i = 0; i < n; i++) { const v = new THREE.Vector3(rnd(-1, 1), rnd(0.3, 1.4), rnd(-1, 1)).normalize().multiplyScalar(rnd(4, 10)); if (dir) v.addScaledVector(dir, -3); P.sparks.add({ p: p.clone(), v, t: 0, life: rnd(0.25, 0.6), color: (green ? GREEN_FIRE : FIRE_COLS)[(Math.random() * 3) | 0] }); }
}
function ring(p, n, speed, life, size) { for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; P.foam.add({ p: new THREE.Vector3(p.x + Math.cos(a) * 0.3, 0.03, p.z + Math.sin(a) * 0.3), v: new THREE.Vector3(Math.cos(a) * speed, 0, Math.sin(a) * speed), t: 0, life, s: size }); } }
function splash(p, n, big) {
  for (let i = 0; i < n; i++) P.drops.add({ p: new THREE.Vector3(p.x + rnd(-0.2, 0.2), 0.05, p.z + rnd(-0.2, 0.2)), v: new THREE.Vector3(rnd(-1.5, 1.5) * (big ? 1.6 : 1), rnd(3, 7) * (big ? 1.5 : 1), rnd(-1.5, 1.5) * (big ? 1.6 : 1)), t: 0 });
  ring(p, big ? 18 : 10, big ? 3 : 1.6, big ? 1.2 : 0.8, big ? 0.3 : 0.22);
}
function spawnPlanks(p, n, push, src) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = rnd(0.8, 2.6), v = new THREE.Vector3(Math.cos(a) * sp, 0, Math.sin(a) * sp);
    if (push) v.add(push);
    P.planks.add({ p: new THREE.Vector3(p.x + rnd(-0.8, 0.8), 0.05, p.z + rnd(-0.8, 0.8)), v, t: 0, life: 40, src: src || null, rot: Math.random() * 6, ph: Math.random() * 6, color: C(SHIP_HEX[[2, 3, 4, 5][i % 4]]) });
  }
}
let flashT = 0, shake = 0, freeze = 0;
const camT = new THREE.Vector3();
const hearVol = (p) => clamp(1 - Math.hypot(p.x - camT.x, p.z - camT.z) / 70, 0.12, 1);
const panV = new THREE.Vector3();
const hearPan = (p) => clamp(panV.set(p.x, p.y || 0, p.z).project(camera).x, -1, 1) * 0.6;   // left/right on screen -> left/right speaker

// ------------------------------------------------------------------ race mode: a big reef-walled course, gates in order, laps
// The course data and its walls come from race.js. Ships race on their own handling table (RACE_ST), not their
// battle stats; guns only fire with shot picked up from the course crates.
// a race: hulls that have just rammed, or one that reels, slide past each other instead of locking together
const RAM_PASS = 1.2;   // 【体当たり後にすり抜ける秒数】
const START_GRACE = 6;   // 【レース開始から体当たりが起きない秒数】
const START_LANE = 8;    // 【レース開始からCPUが自分の列を守る秒数】
let RAM_DV = 4;
const RAM_SAFE = 3.5;   // 【体当たりされた後、次の体当たりを受けない秒数（レース）】          // 【レースで体当たりになる、相手との速さの差】
const RAM_SEE = 18;      // 【体当たりの目印を出す前方の距離】
const RBOX_BACK = 0.5;  // 【アイテム箱が復活するまでの秒数】
const reeling = (o) => (o.own ? o.stun > 0 : !!(o.fl & FL.reel));
const passes = (s, o) => reeling(s) || reeling(o) || s.passT[o.id] > time || (o.passT && o.passT[s.id] > time) || s.ramCd[o.id] > time;
const RACE_FIX = 5, RACE_BOX_FIX = 24;   // 【レース中に船員が直す速さ（ボクセル/秒）】【宝箱を拾ったときの修理量】
const RACE_TIME = 420, RACE_RESPAWN = 2.5, RACE_FLOOD = 0.35;   // 【浸水の速さ（レース）】 a race is lost by being knocked about, not sunk
const RACE_ST = {   // 【最高速】【加速】【旋回】【重さ】 and one trait per hull
  brig: { top: 18.08, acc: 1.02, turn: 1.0, mass: 1.0, tag: 'バランス型', desc: 'どれも平均的。迷ったらこれ。' },
  sloop: { top: 18.05, acc: 1.5, turn: 1.28, mass: 0.75, tag: '加速・小回り型', desc: '出足が速く、よく曲がる。軽いので押し負けやすい。' },
  galleon: { top: 18.2, acc: 0.8, turn: 0.82, mass: 1.5, tag: '重量型', desc: '体当たりで押し負けず、ぶつけた相手を長くよろめかせる。出足と曲がりは苦手。' },
  ghost: { top: 18.2, acc: 1.0, turn: 1.05, mass: 0.9, drift: 1.35, tag: '曲がり加速型', desc: '曲がりながら風をためるのが速く、加速も長い。' },
  navy: { top: 18.35, acc: 1.0, turn: 0.95, mass: 1.1, slip: 1.5, tag: '追い風乗り型', desc: '前の船の真後ろにつくと、すぐに追い風に乗れる。' },
  marines: { top: 18.25, acc: 1.08, turn: 0.95, mass: 1.3, tough: 1.7, tag: '頑丈型', desc: '機雷や体当たりでよろめいても、すぐ立ち直る。' }
};
const RS = (s) => RACE_ST[s.type] || RACE_ST.brig;
const RACE_SHOTS = 2;   // 【レースの砲弾アイテムの弾数】
const RITEMS = {
  shot: { name: '砲弾', col: '#ffae2a', desc: '特殊弾' + RACE_SHOTS + '発（右側タップ／Spaceで撃つ）' },
  gust: { name: '追い風の瓶', col: '#5ad8ff', desc: '帆が満タンになって全開' },
  gale: { name: '大追い風', col: '#b8f4ff', desc: '5秒間とても速く、当たった船をはね飛ばす' },
  mine: { name: '機雷樽', col: '#ff6a3a', desc: '後ろに落とす。触れた船は大きくよろめく' },
  hook: { name: '鉤縄', col: '#e7c27a', desc: '前の船に引っかけて引き寄せ、相手を遅くする' },
  kraken: { name: 'クラーケンの角笛', col: '#c79bff', desc: '1位の船をクラーケンが捕まえる（大追い風中は効かない）' },
  gust3: { name: '三連の瓶', col: '#7fe8ff', desc: '追い風の瓶が3本。続けて使える', n: 3 },
  charm: { name: '守りのお守り', col: '#9fffd0', desc: '12秒間、機雷・体当たり・砲撃などを1回だけ防ぐ' },
  homing: { name: '追尾砲弾', col: '#ff8f5a', desc: 'すぐ前の順位の船を追いかけて当たる' },
  thunder: { name: '雷雲', col: '#fff27a', desc: '自分より前の船すべてに雷。よろめいてしばらく遅くなる' }
};
const RITEM_MAX = 2;   // 【持てるアイテムの数】
// what a crate gives, by place: the further back, the stronger. q = 0 for the leader, 1 for the last ship
const ITEM_BANDS = [   // 【順位帯の上限（割合）】と【出る重み】
  [0.2, { mine: 35, shot: 25, charm: 25, gust: 15 }],
  [0.5, { shot: 20, gust: 22, mine: 13, hook: 18, charm: 12, homing: 15 }],
  [0.8, { gust: 12, gust3: 20, hook: 14, homing: 18, gale: 14, kraken: 10, thunder: 6, charm: 6 }],
  [1.01, { gust3: 22, gale: 22, homing: 14, kraken: 17, thunder: 17, hook: 8 }]
];
const CHARM_T = 12, HOMING = { speed: 46, hit: 0.9, slow: 1.2 }, THUNDER = { reel: 0.85, slow: 2.2 }, HOOK = { range: 58, cone: 1.2, slow: 1.5, pull: 1.8 };   // 【鉤縄の届く距離・角度・相手の減速秒・自分の加速秒】   // 【お守りの秒数】【追尾砲弾の速さ・よろめき・減速秒】【雷のよろめき・減速秒】
// catching up: a ship far behind the leader rides a following current (everyone, players and CPUs alike).
// The help grows with the distance along the course, not with the place, so a close pack gets none.
const TRAFFIC = { look: 7, side: 2.2, slack: 0.6, on: true, push: true, slot: true, line: true };   // 【追い越しを考える前方距離（＋速さ×0.5）】【横の余裕】【前の船がこれ以上速くなければ避ける】
const CATCH = { from: 35, span: 230, max: 0.12 };   // 【追い潮が始まる差（距離）】【最大になるまでの差】【最大の速さ（割合）】
function catchUp(s) {
  const rk = raceRank(); let lead = null;
  for (const id of rk) { const rc = meta[id].rc; if (rc && rc.f == null) { lead = id; break; } }
  if (!lead || lead === s.id) return 1;
  const d = (raceProg(lead) - raceProg(s.id)) * course.len / course.gates.length;
  return 1 + CATCH.max * clamp((d - CATCH.from) / CATCH.span, 0, 1);
}
// the kraken horn: tentacles rise round the race leader and slam down. Every device plays it; the leader's owner
// takes the blow. A ship under a gale is too quick for it.
const KRAKEN = { warn: 0.9, hold: 1.6 };   // 【警告の秒数】【捕まっている秒数】
let rkrak = [];
function callKraken(by, tid) {
  const v = byId(tid); if (!v) return;
  const ms = []; for (let i = 0; i < 3; i++) { const h = new THREE.Group(), m = new THREE.Mesh(tentGeo, voxMat); m.castShadow = true; h.add(m); h.visible = false; scene.add(h); ms.push(h); }
  rkrak.push({ tid, t: 0, ms, hit: false, a0: Math.random() * 6.28, by: by && by.id });
  if (v === me) { banner('クラーケンが来る！', 1.2); sfx.roar(1); }
  else if (by === me) toast((trOn() ? '' : '1位の ') + v.name + ' にクラーケンを呼んだ！', '#c79bff');
}
function updateKraken(dt) {
  for (const k of rkrak) {
    k.t += dt; const v = byId(k.tid), u = k.t - KRAKEN.warn;
    if (!v || !v.alive || k.t > KRAKEN.warn + 2.4) { k.done = true; continue; }
    if (u < 0) { if (Math.random() < dt * 8) ring(new THREE.Vector3(v.x, 0, v.z), 10, v.half + 3, 0.6, 0.25); continue; }
    k.ms.forEach((h, i) => {
      const a = k.a0 + i * 2.1, dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), axis = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
      let ang = -1.4, y = 0;
      if (u < 0.35) { const q = u / 0.35; ang = -1.4 + q * 1.4; y = -8 + q * 8; } else if (u < 0.55) { const q = (u - 0.35) / 0.2; ang = q * q * 1.5; } else if (u < 1.5) ang = 1.5 + Math.sin(u * 20) * 0.05; else { ang = 1.5; y = -(u - 1.5) * 9; }
      h.visible = true; h.position.set(v.x, y, v.z).addScaledVector(dir, -0.78 * tentGrid.g.sy * VT * 0.85); h.quaternion.setFromAxisAngle(axis, ang);
    });
    if (u >= 0.55 && !k.hit) {
      k.hit = true; const p = new THREE.Vector3(v.x, 0, v.z);
      splash(p, 34, true); smokeAt(p, 4); if (Math.hypot(v.x - camT.x, v.z - camT.z) < 70) { shake = Math.max(shake, 0.5); sfx.slam(hearVol(p)); }
      if (v.own && !(v.gale > 0) && v.shield <= 0) { v.stun = 0; if (spinOut(v, KRAKEN.hold) !== 'g') trHit(v, k.by); if (v === me) toast('クラーケンに捕まった！', '#c79bff'); }
    }
  }
  for (const k of rkrak) if (k.done) for (const h of k.ms) scene.remove(h);
  rkrak = rkrak.filter((k) => !k.done);
}
const COURSE_G = {};
const WIDE = { from: 4, per: 0.1, max: 1.3 };   // 【水路を広げ始める船の数】【1隻ふえるごとの幅の倍率】【最大】
const wideFor = (n) => (n >= WIDE.from ? Math.min(WIDE.max, 1 + WIDE.per * (n - WIDE.from + 1)) : 1);
const courseOf = (k, w = 1) => COURSE_G[k + w] || (COURSE_G[k + w] = genCourse(COURSES[k], w));
const raceOn = () => !!course && matchMode === 'race';
const GATE_COLS = { post: C('#e8e4dc'), red: C('#d83a2a'), blk: C('#1c1c22'), flag: C('#ffd23a'), buoy: C('#ffcf3a'), buoy2: C('#f4f1e8') };
const gatePostMat = toon('#ffffff'), gateBuoyMat = toon('#ffffff');
const beamMat = new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.45, depthWrite: false });
const gateBeam = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 18, 1.4), beamMat); m.visible = false; scene.add(m); return m; });
const arrowGeo = (() => { const sh = new THREE.Shape(); sh.moveTo(0, 1.5); sh.lineTo(1.3, -0.9); sh.lineTo(0, -0.25); sh.lineTo(-1.3, -0.9); sh.closePath(); return new THREE.ShapeGeometry(sh); })();
const raceArrow = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: '#ffd23a', transparent: true, opacity: 0.95, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
raceArrow.rotation.order = 'YXZ'; raceArrow.scale.setScalar(1.9); raceArrow.renderOrder = 5; raceArrow.visible = false; scene.add(raceArrow);
const gatePosts = (g) => [[g.x - g.nz * g.hw, g.z + g.nx * g.hw], [g.x + g.nz * g.hw, g.z - g.nx * g.hw]];
let boxGeo = null, mineGeo = null;
// the finish (it is also the start): chequered towers, a chequered banner between them, a chequered band on the water
// and GOAL written large on the water just past the line, so it reads from anywhere on screen
function checkerTex(cols, rows, label) {
  const cv = document.createElement('canvas'), S = 16; cv.width = cols * S; cv.height = rows * S; const x = cv.getContext('2d');
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { x.fillStyle = (i + j) % 2 ? '#f4f1e8' : '#1c1c22'; x.fillRect(i * S, j * S, S, S); }
  if (label) { x.font = 'bold ' + (rows * S * 0.78) + 'px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = rows * S * 0.16; x.strokeStyle = '#1c1c22'; x.strokeText(label, cv.width / 2, cv.height / 2 + 2); x.fillStyle = '#ffd23a'; x.fillText(label, cv.width / 2, cv.height / 2 + 2); }
  const t = new THREE.CanvasTexture(cv); t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function textTex(label) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96; const x = cv.getContext('2d');
  x.font = 'bold 84px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
  x.lineWidth = 16; x.strokeStyle = '#1c1c22'; x.strokeText(label, 128, 52); x.fillStyle = '#fff6c8'; x.fillText(label, 128, 52);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const FINISH = { tower: 13, band: 3.2 };   // 【ゴールの塔の高さ】【水面の市松帯の幅】
function buildFinish(g) {
  const yaw = Math.atan2(-g.nz, g.nx), L = [], add = (m) => { m.userData.dispose = true; scene.add(m); world.meshes.push(m); };
  for (const [x, z] of gatePosts(g)) for (let k = 0; k < FINISH.tower / 1.3; k++) L.push([x, 0.65 + k * 1.3, z, 1.9, 1.3, 1.9, (k % 2) ? '#f4f1e8' : '#1c1c22']);
  for (const [x, z] of gatePosts(g)) L.push([x, FINISH.tower + 1.2, z, 0.25, 2.4, 0.25, '#4a3020'], [x + 1.1, FINISH.tower + 1.8, z, 2, 1.2, 0.15, '#f4f1e8']);
  boxMesh(L);
  const span = g.hw * 2, ban = new THREE.Mesh(new THREE.BoxGeometry(span, 2.6, 0.5), new THREE.MeshBasicMaterial({ map: checkerTex(Math.max(8, Math.round(span / 1.3)), 2, 'GOAL') }));
  ban.position.set(g.x, FINISH.tower - 0.4, g.z); ban.rotation.y = yaw + Math.PI / 2; add(ban);
  const band = new THREE.Mesh(new THREE.PlaneGeometry(span, FINISH.band), new THREE.MeshBasicMaterial({ map: checkerTex(Math.max(8, Math.round(span / 1.6)), 2), depthWrite: false }));
  band.rotation.order = 'YXZ'; band.rotation.set(-Math.PI / 2, yaw + Math.PI / 2, 0); band.position.set(g.x, 0.22, g.z); add(band);
  const w = Math.min(18, g.hw * 1.1), lab = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.375), new THREE.MeshBasicMaterial({ map: textTex('GOAL'), transparent: true, depthWrite: false }));
  lab.rotation.x = -Math.PI / 2; lab.position.set(g.x + g.nx * (FINISH.band + w * 0.3), 0.25, g.z + g.nz * (FINISH.band + w * 0.3)); add(lab);
}
let rboxes = [], mines = [], ropes = [], mineSeq = 0;
function buildCourse(key, w = 1) {
  const c = courseOf(key, w);
  for (const m of world.meshes) { scene.remove(m); if (m.userData.dispose) m.geometry.dispose(); }
  world.meshes = []; world.seed = 0; course = c; world.aw = c.aw; world.az = c.az;
  setTheme(key); seaU.uReef.value = c.reef ? 1 : 0; seaU.uNSh.value = Math.min(8, c.shoals.length); c.shoals.slice(0, 8).forEach((h, i) => seaU.uShoal.value[i].set(h.x, h.z, h.r, 0));
  world.isles = [...c.rocks, ...c.hazards, ...c.isles].map((r, i) => ({ ...r, seed: 7001 + i * 131, rot: (i * 1.7) % 6.28 }));
  world.spawns = c.spawns;
  meshIsles();
  // gates: striped posts at the reef on both sides (the start/finish line in black and white) joined by a line of floats
  const box = new THREE.BoxGeometry(1.1, 1.3, 1.1), posts = new THREE.InstancedMesh(box, gatePostMat, c.gates.length * 2 * 4);
  const fl = new THREE.BoxGeometry(0.55, 0.3, 0.55), NF = 17, buoys = new THREE.InstancedMesh(fl, gateBuoyMat, c.gates.length * NF);
  let pi = 0, bi = 0;
  c.gates.forEach((g, gi) => {
    for (const [x, z] of gatePosts(g)) for (let k = 0; k < 4; k++) {
      dummy.position.set(x, 0.3 + k * 1.3, z); dummy.rotation.set(0, 0, 0); dummy.scale.set(k === 3 ? 0.6 : 1, 1, k === 3 ? 0.6 : 1); dummy.updateMatrix(); posts.setMatrixAt(pi, dummy.matrix);
      posts.setColorAt(pi++, k === 3 ? GATE_COLS.flag : (k % 2 ? GATE_COLS.post : gi === 0 ? GATE_COLS.blk : GATE_COLS.red));
    }
    const [[ax, az], [bx, bz]] = gatePosts(g);
    for (let k = 1; k <= NF; k++) { const t = k / (NF + 1); dummy.position.set(ax + (bx - ax) * t, 0.08, az + (bz - az) * t); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); buoys.setMatrixAt(bi, dummy.matrix); buoys.setColorAt(bi++, gi === 0 ? (k % 2 ? GATE_COLS.blk : GATE_COLS.buoy2) : (k % 2 ? GATE_COLS.buoy : GATE_COLS.buoy2)); }
  });
  for (const m of [posts, buoys]) { m.castShadow = true; m.userData.dispose = true; scene.add(m); world.meshes.push(m); }
  buildFinish(c.gates[0]);
  // crates
  if (!boxGeo) { const gold = C('#ffd23a'); boxGeo = meshGrid(buildCrate(), (id) => (id === 42 ? gold : worldColor(id)), 0.22, 4, 0, 4).geo; const red = C('#d83a2a'); mineGeo = meshGrid(buildBarrel(), (id) => (id === 42 ? red : worldColor(id)), 0.2, 4, 0, 4).geo; }
  rboxes = c.boxes.map((b, i) => { const m = new THREE.Mesh(boxGeo, voxMat); m.position.set(b.x, 0.2, b.z); m.castShadow = true; scene.add(m); world.meshes.push(m); return { x: b.x, z: b.z, m, back: 0, i }; });
  buildGimmicks(c);
}
function clearRace() {
  raceStorm = false; GIM.volcState = 'off'; GIM.lavaM = null; GIM.geyserM = null; GIM.tideK = GIM.tideK.map(() => 0); GIM.tideUp = []; GIM.tideMouth = null; GIM.lastK = null; GIM.fireK = null; streaks.items = []; seaU.uWhirl.value.w = 0;
  for (const m of [...GIM.shellM, ...GIM.markM]) m.visible = false;
  for (const m of mines) scene.remove(m.m); mines = [];
  for (const r of ropes) { scene.remove(r.line); r.line.geometry.dispose(); } ropes = [];
  rboxes = [];
  for (const k of rkrak) for (const h of k.ms) scene.remove(h); rkrak = [];
}
// race progress lives in meta (it outlasts a sinking): c = gates passed (the first crossing of the start line makes it 1;
// the race is won once it passes LAPS x gates), f = finish time, w = a CPU's next point on the racing line
const rcOf = (id) => { const m = meta[id]; if (!m) return null; if (!m.rc) m.rc = { c: 0, f: null, w: 0 }; return m.rc; };
const raceDone = (s) => raceOn() && !!meta[s.id] && !!meta[s.id].rc && meta[s.id].rc.f != null;
const LAPS = () => (course && course.laps) || RACE_LAPS;   // laps of this course
const raceLap = (rc) => clamp(Math.ceil(Math.max(1, rc.c) / course.gates.length), 1, LAPS());
function raceGate(s, px, pz) {   // did this own ship just sail through its next gate?
  const rc = rcOf(s.id); if (!rc || rc.f != null || holdT > 0 || phase !== 'play') return;
  if (rc.px != null && Math.hypot(rc.px - s.x, rc.pz - s.z) < 25) { px = rc.px; pz = rc.pz; }   // (a respawn jump is not a crossing)   // from where it was last checked: a shove by a ram or a collision counts too
  rc.px = s.x; rc.pz = s.z;
  const NG = course.gates.length, g = course.gates[rc.c % NG];
  const d0 = (px - g.x) * g.nx + (pz - g.z) * g.nz, d1 = (s.x - g.x) * g.nx + (s.z - g.z) * g.nz, lat = -(s.x - g.x) * g.nz + (s.z - g.z) * g.nx;
  if (!(d0 < 0 && d1 >= 0 && lat < (g.spanR || g.hw) + 3 && -lat < (g.spanL || g.hw) + 3)) {   // missed it: say so once, and the arrow shows the way back
    if (s === me && d1 > 6 && d1 < 70 && Math.abs(lat) < 60 && rc.warnC !== rc.c) { rc.warnC = rc.c; toast(rc.c % NG === 0 && rc.c ? 'ゴールの線をまだ通っていない！ 矢印の方へ' : 'ゲートを通っていない！ 矢印の方へ戻って', '#ff8a7a'); }
    return;
  }
  rc.c++;
  if (rc.c > LAPS() * NG) {
    rc.f = Math.round((matchT - STEP * clamp(d1 / ((d1 - d0) || 1), 0, 1)) * 1000) / 1000;   // the moment the ship crossed the line, worked out between two steps (to 1/1000 s)
    const place = 1 + Object.keys(meta).filter((id) => id !== s.id && meta[id].rc && meta[id].rc.f != null && meta[id].rc.f <= rc.f).length;
    if (s === me) { banner(place === 1 ? 'ゴール！ 1着！' : 'ゴール！ ' + place + '着', 3); sfx.horn(); burstConfetti(place === 1 ? 40 : 18); flashT = 0.25; }
    return;
  }
  if (s !== me) return;
  if (rc.c > 1 && rc.c % NG === 1) { const lap = raceLap(rc); banner(lap === LAPS() ? '最終ラップ！ ゴールは白黒のゲート' : 'LAP ' + lap + '/' + LAPS(), 1.6); sfx.horn(); }
  else if (rc.c > 1) sfx.pop();
}
// how far along the course: gates passed, plus the fraction of the way along the centre line to the next gate
function raceProg(id) {
  const rc = meta[id] && meta[id].rc; if (!rc) return 0;
  const s = byId(id), NG = course.gates.length; if (!s || !s.alive) return rc.c;
  const g = course.gates[rc.c % NG], pg = course.gates[(rc.c + NG - 1) % NG], W = course.wps, n = W.length;
  let tot = 0, at = 0, best = 1e9;   // walk the centre line from the last gate to the next and find where the ship is on it
  for (let i = pg.w; ; i = (i + 1) % n) {
    const a = W[i], b = W[(i + 1) % n], dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1, t = clamp(((s.x - a.x) * dx + (s.z - a.z) * dz) / (L * L), 0, 1), d = Math.hypot(s.x - a.x - dx * t, s.z - a.z - dz * t);
    if (d < best) { best = d; at = tot + L * t; }
    tot += L; if ((i + 1) % n === g.w) break;
  }
  return rc.c + clamp(at / (tot || 1), 0, 0.99);
}
function raceRank() {
  const ids = Object.keys(meta).filter((id) => !meta[id].npc), f = (id) => (meta[id].rc && meta[id].rc.f != null ? meta[id].rc.f : null), pr = {};
  for (const id of ids) pr[id] = raceProg(id);
  return ids.sort((a, b) => { const fa = f(a), fb = f(b); if (fa != null || fb != null) return fa == null ? 1 : fb == null ? -1 : fa - fb; return pr[b] - pr[a]; });
}
function raceSpawn(id) {   // back on the water just past the last gate sailed through
  const rc = rcOf(id), NG = course.gates.length;
  if (!rc || rc.c <= 0) return world.spawns[0];
  const g = course.gates[(rc.c - 1) % NG], j = rnd(-0.5, 0.5) * g.hw;
  rc.w = g.w + 1;
  return { x: g.x + g.nx * 3 - g.nz * j, z: g.z + g.nz * 3 + g.nx * j, h: Math.atan2(-g.nz, g.nx) };
}
function hostRace() {   // the host ends the race: everyone home, the captains home, or 60 s after the winner
  const ids = Object.keys(meta).filter((id) => !meta[id].npc), fin = ids.map((id) => meta[id].rc && meta[id].rc.f).filter((v) => v != null);
  if (!fin.length) return;
  const hum = roster.filter((r) => r.o).map((r) => r.i), humF = hum.map((id) => meta[id] && meta[id].rc ? meta[id].rc.f : null);
  if (fin.length === ids.length || matchT > Math.min(...fin) + 60 || (hum.length && humF.every((v) => v != null) && matchT > Math.max(...humF) + 4)) endMatch();
}
const fmtT = (t) => Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0');
const fmtT2 = (t) => Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0');   // finish times: to 1/100 s, so a photo finish shows who was ahead
// ---- crates and race items
function rollItem(s) {
  const rk = raceOn() ? raceRank() : trRank(), n = Math.max(2, rk.length), q = Math.max(0, rk.indexOf(s.id)) / (n - 1);
  const W = ITEM_BANDS.find((b) => q < b[0])[1], noTr = trOn() ? TR.noItems : [];   // treasure leaves some race items out
  const K = Object.keys(W).filter((k) => !noTr.includes(k));
  let r = Math.random() * K.reduce((a, k) => a + W[k], 0);
  for (const k of K) { r -= W[k]; if (r <= 0) return k; }
  return 'gust';
}
function updateBoxes(dt) {
  for (const b of rboxes) {
    if (b.back > 0) { b.back -= dt; b.m.visible = b.back <= 0; if (b.back > 0) continue; b.pop = 0.35; }
    if (b.pop > 0) { b.pop = Math.max(0, b.pop - dt); const k = 1 - b.pop / 0.35; b.m.scale.setScalar(k < 0.7 ? k / 0.7 * 1.25 : 1.25 - (k - 0.7) / 0.3 * 0.25); }   // pops back up out of the sea
    b.m.rotation.y += dt * 1.2; b.m.position.y = 0.2 + Math.sin(time * 2.5 + b.i) * 0.15;
    for (const s of ships) {
      if (!s.alive || s.axisDist(b.x, b.z) > s.rad + 1.6) continue;
      b.back = RBOX_BACK; b.m.visible = false; sparksAt(new THREE.Vector3(b.x, 1, b.z), 14);
      if (s.own && s.ritems.length < RITEM_MAX && phase === 'play') giveRItem(s, rollItem(s));
      if (s.own && s.lost.length && phase === 'play') { s.repairQ += RACE_BOX_FIX; s.wood++; if (s === me) toast((trOn() ? 'アイテム箱' : '宝箱') + 'の木材で修理！', '#4fb3e8'); }   // every crate carries planks too
      break;
    }
  }
}
function giveRItem(s, t) {
  if (t === 'shot') { SIM.items.shot = (SIM.items.shot || 0) + 1; }
  if (t === 'shot') {   // shells go to the guns, not to an item slot (more shells add to the ones aboard)
    if (s.ammo) { s.ammo.n = Math.min(RACE_SHOTS * 2, s.ammo.n + RACE_SHOTS); if (s === me) { sfx.buff(); toast('砲弾：' + AMMO[s.ammo.t].name + ' ×' + s.ammo.n, AMMO[s.ammo.t].col); } return; }
    const k = ['bomb', 'chain', 'flame', 'grape'][(Math.random() * 4) | 0]; s.ammo = { t: k, n: RACE_SHOTS }; if (s === me) { sfx.buff(); toast('砲弾：' + AMMO[k].name + ' ×' + RACE_SHOTS + '（右側タップで撃つ）', AMMO[k].col); } return;
  }
  s.ritems.push({ t, n: RITEMS[t].n || 1 }); if (s.ritems.length === 1) s.ritemT = matchT;
  if (s === me) { sfx.buff(); toast(RITEMS[t].name + '：' + RITEMS[t].desc, RITEMS[t].col); }
}
function useRItem(s) {
  const it = s.ritems[0]; if (!it || !s.alive || phase !== 'play' || holdT > 0) return false;
  const t = it.t; SIM.items[t] = (SIM.items[t] || 0) + 1;
  const LG = ITEMLOG ? { t: matchT, by: s.id, it: t, rk: raceOn() ? raceRank() : trRank(), tg: [] } : {}; if (ITEMLOG) ITEMLOG.push(LG);   // balance sims only
  if (--it.n <= 0) { s.ritems.shift(); s.ritemT = matchT; }
  if (t === 'gust' || t === 'gust3') { s.bst = 1; s.boosting = false; startBoost(s); s.noRam = time + BOOST.t + 0.2; }
  else if (t === 'gale') { s.gale = 5; s.boosting = false; if (s === me) { sfx.boost(); shake = Math.max(shake, 0.4); banner('大追い風！', 1.2); } }
  else if (t === 'mine') { const f = s.fwd(), x = r2(s.x - f.x * (s.half + 2.5)), z = r2(s.z - f.z * (s.half + 2.5)), id = s.id + ':' + (++mineSeq); addMine(id, s.id, x, z); pushOp(s, ['x', id, x, z]); if (s === me) sfx.pop(); }
  else if (t === 'hook' && trOn()) trHook(s, false, LG);
  else if (t === 'hook') {
    let tgt = null, bd = 1e9; const my = raceProg(s.id);
    for (const o of ships) { if (!foeOk(s, o)) continue; const d = Math.hypot(o.x - s.x, o.z - s.z), rel = Math.abs(wrap(Math.atan2(-(o.z - s.z), o.x - s.x) - s.h)); if (d < HOOK.range && rel < HOOK.cone && (!raceOn() || raceProg(o.id) > my) && d < bd) { bd = d; tgt = o; } }
    s.mb = Math.max(s.mb || 0, tgt ? HOOK.pull : 0.8); s.mbK = 1.35;
    if (tgt) { LG.tg = [tgt.id]; addRope(s.id, tgt.id); pushOp(s, ['g', tgt.id]); if (tgt.own) hookHit(tgt, s); }
    if (s === me) { sfx.special(); if (!tgt) toast('鉤縄は空振り（少しだけ加速）', '#e7c27a'); }
  }
  else if (t === 'kraken') {
    const lead = raceOn() ? raceRank().find((id) => meta[id].rc && meta[id].rc.f == null && id !== s.id) : aheadIds(s)[0];
    if (lead) { LG.tg = [lead]; pushOp(s, ['kr', lead]); callKraken(s, lead); } else if (s === me) toast('角笛は空振り', '#c79bff');
  }
  else if (t === 'charm') { s.charm = CHARM_T; if (s === me) { sfx.buff(); toast('お守りが光っている（' + CHARM_T + '秒）', '#9fffd0'); } }
  else if (t === 'homing') {   // the ship one place ahead (still racing and afloat)
    const rk = raceOn() ? raceRank().filter((id) => { const o = byId(id); return id === s.id || (o && o.alive && meta[id].rc && meta[id].rc.f == null); }) : null, i = rk ? rk.indexOf(s.id) : -1, ah = rk ? null : aheadIds(s), tid = rk ? (i > 0 ? rk[i - 1] : null) : ah[ah.length - 1] || null;
    if (tid) { LG.tg = [tid]; pushOp(s, ['hm', tid]); launchHoming(s, tid); if (s === me) sfx.special(); } else if (s === me) toast('前に船がいない（空振り）', '#ff8f5a');
  }
  else if (t === 'thunder') {
    const my = raceProg(s.id), ids = raceOn() ? ships.filter((o) => o !== s && o.alive && !o.npc && !raceDone(o) && raceProg(o.id) > my).map((o) => o.id) : aheadIds(s);
    LG.tg = ids; pushOp(s, ['th', ids.join(',')]); strikeThunder(s, ids);
  }
  return true;
}
// the charm: the next blow that would knock the ship about is turned aside (and spent)
function charmed(s) {
  if (!(s.charm > 0)) return false;
  s.charm = 0; const p = new THREE.Vector3(s.x, 1, s.z); sparksAt(p, 26, null, true); ring(p, 16, s.half + 4, 0.5, 0.35);
  if (s === me) { toast('お守りが守ってくれた！', '#9fffd0'); sfx.buff(); }
  return true;
}
// the homing shell: flies from the shooter to the ship ahead on every device; the target's owner takes the hit
const homings = [];
const homingGeo = new THREE.IcosahedronGeometry(0.7, 1), homingMat = new THREE.MeshBasicMaterial({ color: '#ff8f5a' });
function launchHoming(by, tid) {
  if (!by || !byId(tid)) return;
  const m = new THREE.Mesh(homingGeo, homingMat); m.position.set(by.x, 2, by.z); scene.add(m);
  homings.push({ tid, m, x: by.x, z: by.z, t: 0, by: by.id });
  const v = byId(tid); if (v === me) toast(by.name + ' の追尾砲弾が来る！', '#ff8f5a');
}
function updateHomings(dt) {
  for (const h of homings) {
    const v = byId(h.tid); h.t += dt;
    if (!v || !v.alive || h.t > 6) { h.done = true; continue; }
    const dx = v.x - h.x, dz = v.z - h.z, d = Math.hypot(dx, dz), step = (HOMING.speed + Math.max(0, v.v)) * dt;
    if (d <= step + v.rad) {
      h.done = true; const p = new THREE.Vector3(v.x, 1, v.z);
      fireAt(p, 18, { burst: 2, big: 1.4 }); smokeAt(p, 6); splash(p, 16, true); sfx.explode(hearVol(p), hearPan(p));
      if (v.own && !(v.gale > 0) && spinOut(v, HOMING.hit) !== 'g') { trHit(v, h.by); v.slowT = Math.max(v.slowT || 0, slowFor(v, HOMING.slow)); if (v === me) toast('追尾砲弾が当たった！', '#ff8a7a'); }
      continue;
    }
    h.x += dx / d * step; h.z += dz / d * step;
    h.m.position.set(h.x, 2 + Math.sin(Math.min(1, h.t * 2) * Math.PI) * 2, h.z);
    if (Math.random() < dt * 30) smokeAt(new THREE.Vector3(h.x, 2, h.z), 1);
  }
  for (const h of homings) if (h.done) scene.remove(h.m);
  for (let i = homings.length - 1; i >= 0; i--) if (homings[i].done) homings.splice(i, 1);
}
function boltFx(x, z) {   // a jagged bolt from the sky to the water
  const top = new THREE.Vector3(x + rnd(-3, 3), 26, z + rnd(-3, 3)); let prev = top.clone();
  for (let k = 1; k <= 9; k++) {
    const q = new THREE.Vector3().lerpVectors(top, new THREE.Vector3(x, 0.3, z), k / 9); if (k < 9) { q.x += rnd(-1.4, 1.4); q.z += rnd(-1.4, 1.4); }
    for (let j = 0; j < 7; j++) P.fire.add({ p: new THREE.Vector3().lerpVectors(prev, q, j / 7), v: new THREE.Vector3(), t: 0, life: rnd(0.18, 0.3), s: 0.42, color: j % 3 ? C('#ffffff') : C('#bfe2ff') });
    prev = q;
  }
  const p = new THREE.Vector3(x, 0, z); splash(p, 16, true); sparksAt(new THREE.Vector3(x, 1, z), 20);
}
function strikeThunder(by, ids) {   // every ship ahead of the caller: a bolt each, and their owners take the blow
  flashT = Math.max(flashT, 0.3); sfx.zap(1); shake = Math.max(shake, 0.35);
  if (!ids.length && by === me) toast('前に船がいない（空振り）', '#fff27a');
  for (const id of ids) {
    const v = byId(id); if (!v || !v.alive) continue;
    boltFx(v.x, v.z);
    if (v.own && !(v.gale > 0) && spinOut(v, THUNDER.reel) !== 'g') { trHit(v, by.id); v.slowT = Math.max(v.slowT || 0, slowFor(v, THUNDER.slow) / (RS(v).tough || 1)); if (v === me) toast(by.name + ' の雷雲！ 帆がしぼんだ', '#fff27a'); }
  }
  if (by === me && ids.length) toast('雷雲！ 前の ' + ids.length + ' 隻に落雷', '#fff27a');
}
function hookHit(v, by) { if (trOn()) { trHit(v, by.id); return; } if (charmed(v)) return; v.slowT = slowFor(v, HOOK.slow) / (RS(v).tough || 1); if (v === me) toast(by.name + ' の鉤縄に引っかかった！', '#ff8a7a'); }
function addRope(a, b) {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#e7c27a' }));
  scene.add(line); ropes.push({ a, b, line, t: 1.1 });
}
function addMine(id, owner, x, z) {
  if (mines.some((m) => m.id === id)) return;
  const m = new THREE.Mesh(mineGeo, voxMat); m.position.set(x, 0, z); m.castShadow = true; scene.add(m);
  mines.push({ id, owner, x, z, m, t: 0 }); splash(new THREE.Vector3(x, 0, z), 8);
  while (mines.length > 14) { const o = mines.shift(); scene.remove(o.m); }
}
function popMine(id, fx) {
  const i = mines.findIndex((m) => m.id === id); if (i < 0) return;
  const m = mines[i]; scene.remove(m.m); mines.splice(i, 1);
  if (fx) { const p = new THREE.Vector3(m.x, 1, m.z); fireAt(p, 22, { burst: 3, big: 1.8 }); smokeAt(p, 10, { dark: true, big: 1.6 }); splash(p, 20, true); sfx.explode(hearVol(p), hearPan(p)); }
}
// knocked about: speed bleeds away while the hull reels. A blow heels the ship hard over and slews her broadside
// (she broaches like a ship struck by a sea), rocks back and comes up on her old heading; only the whirlpool's eye
// still whirls her right round. side: which way she heels (+1 / -1), from where the blow came.
const REEL = { yaw: 0.55, heel: 0.34, rocks: 2.5 };   // 【横滑りの角度】【傾きの大きさ】【揺り返しの回数】
const REEL_BACK = 0.4;   // 【最下位ほどよろめきが短くなる割合】
const slowFor = (v, t) => (raceOn() ? t * (1 - REEL_BACK * backness(v)) : t);   // the slow after a blow: shorter the further back you are
function backness(s) { const r = raceRank(), i = r.indexOf(String(s.id)); return r.length > 1 && i >= 0 ? i / (r.length - 1) : 0; }   // 0 for the leader, 1 for the last ship
function spinOut(s, t, side, whirl) {
  if (!s.own || s.gale > 0 || (s.stun || 0) > 0) return;
  if ((raceOn() || trOn()) && charmed(s)) return 'g';
  if (raceOn()) t *= 1 - REEL_BACK * backness(s);
  SIM.spins++; s.stun = t / (RS(s).tough || 1); s.stun0 = s.stun; s.boosting = false; s.mb = 0; s.dc = 0;
  s.stunH = s.h; s.stunS = side || (Math.random() < 0.5 ? -1 : 1); s.stunW = !!whirl;
  reelFx(s, s.stunS);
  if (s === me) { shake = Math.max(shake, 0.7); freeze = Math.max(freeze, 0.08); }
}
function reelFx(s, side) {   // green water over the low rail and spray off the high one
  const f = s.fwd(), r = s.right();
  for (let k = 0; k < 18; k++) { const a = rnd(-0.8, 0.8), sd = k % 3 ? side : -side;
    P.foam.add({ p: new THREE.Vector3(s.x + f.x * s.half * a, 0.4, s.z + f.z * s.half * a).addScaledVector(r, sd * s.rad), v: r.clone().multiplyScalar(sd * rnd(2, 6)).add(new THREE.Vector3(0, rnd(3, 7), 0)), t: 0, life: rnd(0.5, 0.9), s: rnd(0.25, 0.45) }); }
  if (Math.hypot(s.x - camT.x, s.z - camT.z) < 60) { const p = new THREE.Vector3(s.x, 0, s.z); splash(p, 14, true); sfx.splash(hearVol(p), hearPan(p)); }
}
function updateRaceShip(s, dt) {   // per own ship, after it moved: the course, mines, gale bumps, drift sparks, slipstream
  courseForces(s, dt);
  s.cuT = (s.cuT || 0) - dt; if (s.cuT <= 0) { s.cuT = 0.25; s.cu = raceDone(s) ? 1 : catchUp(s); }
  if (s.cu > 1.02 && Math.random() < dt * 30 * (s.cu - 1) / CATCH.max) { const f = s.fwd(), r = s.right(), sd = Math.random() < 0.5 ? 1 : -1;
    P.foam.add({ p: new THREE.Vector3(s.x - f.x * s.half, 0.05, s.z - f.z * s.half).addScaledVector(r, sd * rnd(0, s.rad)), v: f.clone().multiplyScalar(rnd(4, 8)), t: 0, life: 0.6, s: 0.3 }); }
  itemHazards(s);
  // drift sparks: blue once the turn has stored some wind, orange when it is full
  if ((s.dc || 0) > 0.7 && Math.random() < dt * 30) { const f = s.fwd(), r = s.right(), sd = s.turn > 0 ? 1 : -1, p = new THREE.Vector3(s.x - f.x * s.half * 0.9, 0.3, s.z - f.z * s.half * 0.9).addScaledVector(r, sd * s.rad); P.sparks.add({ p, v: r.clone().multiplyScalar(sd * rnd(2, 4)).add(new THREE.Vector3(0, rnd(1, 3), 0)), t: 0, life: 0.35, color: C(s.dc > 1.6 ? '#ff9a2a' : '#7fe4ff') }); }
  raceSlip(s, dt);
}
function itemHazards(s) {   // a race or a treasure hunt: mines and the gale's bumps, for my own ship
  for (const m of mines) if (m.t > 0.6 || m.owner !== s.id) { if (Math.hypot(m.x - s.x, m.z - s.z) < s.rad + 1.4 || s.axisDist(m.x, m.z) < s.rad + 1.0) {
    popMine(m.id, true); pushOp(s, ['xx', m.id]);
    if (s.gale > 0) break;
    if (spinOut(s, 0.85) !== 'g' && s.shield <= 0) ownHit(s, Math.floor(s.L / 2), s.WL + 2, s.W / 2 | 0, 2.2, m.owner, new THREE.Vector3(0, 0, 1), 0);
    if (s === me) toast('機雷樽にぶつかった！', '#ff8a7a');
    break;
  } }
  if (s.gale > 0 && !trOn()) for (const o of ships) if (foeOk(s, o) && Math.hypot(o.x - s.x, o.z - s.z) < s.rad + o.rad + 2.2 && !(s.ramCd[o.id] > time)) {
    s.ramCd[o.id] = time + 1; const p = [(s.x + o.x) / 2, (s.z + o.z) / 2];
    if (o.own) { spinOut(o, 0.9); trHit(o, s.id); ramFx(p[0], p[1], s, o); } else { pushOp(s, ['k', o.id]); ramFx(p[0], p[1], s, o); }
  }
}
function raceSlip(s, dt) {
  // slipstream: right behind another ship going the same way
  let behind = false;
  for (const o of ships) { if (o === s || !o.alive) continue; const dx = o.x - s.x, dz = o.z - s.z, d = Math.hypot(dx, dz); if (d < 4 || d > 19) continue; if (Math.abs(wrap(Math.atan2(-dz, dx) - s.h)) < 0.22 && Math.abs(wrap(o.h - s.h)) < 0.7) { behind = true; break; } }
  s.ss = behind ? Math.min(2, (s.ss || 0) + dt * (RS(s).slip || 1)) : Math.max(0, (s.ss || 0) - dt * 2);
  if (s.ss > 0.8 && Math.random() < dt * 25) { const f = s.fwd(), p = new THREE.Vector3(s.x + rnd(-1.5, 1.5) + f.x * s.half, rnd(0.5, 2.5), s.z + rnd(-1.5, 1.5) + f.z * s.half); P.sparks.add({ p, v: f.clone().multiplyScalar(-rnd(8, 14)), t: 0, life: 0.3, color: C('#e8fbff') }); }
}
// the course line ahead of a ship: from the nearest leg between the last gate and the next (so a channel that crosses
// itself is never mistaken for the other pass), walk on along the line; returns points at the given distances
function routeWalk(s, rc, dists) {
  const W = course.wps, n = W.length, NG = course.gates.length, ng = course.gates[rc.c % NG], pg = course.gates[(rc.c + NG - 1) % NG];
  const i0 = pg.w, span = ((ng.w - pg.w + n) % n) || n;
  let bi = 0, bt = 0, bd = 1e9;
  for (let j = 0; j < span; j++) { const a = W[(i0 + j) % n], b = W[(i0 + j + 1) % n], dx = b.x - a.x, dz = b.z - a.z, t = clamp(((s.x - a.x) * dx + (s.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(s.x - a.x - dx * t, s.z - a.z - dz * t); if (d < bd) { bd = d; bi = j; bt = t; } }
  const out = []; let i = (i0 + bi) % n, a = W[i], b = W[(i + 1) % n], x = a.x + (b.x - a.x) * bt, z = a.z + (b.z - a.z) * bt, gone = 0;
  for (const want of dists) {
    for (let k = 0; k < n; k++) {
      const L = Math.hypot(b.x - x, b.z - z);
      if (gone + L >= want) { const f = (want - gone) / (L || 1); out.push({ x: x + (b.x - x) * f, z: z + (b.z - z) * f, ux: (b.x - x) / (L || 1), uz: (b.z - z) / (L || 1) }); x += (b.x - x) * f; z += (b.z - z) * f; gone = want; break; }
      gone += L; x = b.x; z = b.z; i = (i + 1) % n; b = W[(i + 1) % n];
    }
  }
  return out;
}
// route chevrons: a trail of arrows on the water along the line ahead, near a crossing of the course
const GUIDE = { n: 7, step: 9, from: 8, near: 60 };   // 【矢印の数】【間隔】【船からの距離】【交差点から何m以内で出すか】
const guideMat = new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
const guideGeo = (() => { const sh = new THREE.Shape(); sh.moveTo(0, 1.4); sh.lineTo(1.8, -0.6); sh.lineTo(1.1, -1.2); sh.lineTo(0, 0); sh.lineTo(-1.1, -1.2); sh.lineTo(-1.8, -0.6); sh.closePath(); const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); return g; })();
const guideM = Array.from({ length: GUIDE.n }, () => { const m = new THREE.Mesh(guideGeo, guideMat.clone()); m.visible = false; m.renderOrder = 4; m.scale.setScalar(1.6); scene.add(m); return m; });
function updateGuide(s, rc) {
  const c = course && course.cross, near = s && c && Math.hypot(s.x - c[0], s.z - c[1]) < GUIDE.near;
  if (!near) { for (const m of guideM) m.visible = false; return; }
  const pts = routeWalk(s, rc, guideM.map((_, i) => GUIDE.from + i * GUIDE.step));
  guideM.forEach((m, i) => { const p = pts[i]; m.visible = !!p; if (!p) return; m.position.set(p.x, 0.3, p.z); m.rotation.y = Math.atan2(-p.ux, -p.uz); m.material.opacity = 0.35 + 0.5 * Math.max(0, Math.sin(time * 6 - i * 0.9)); });
}
// shoals: the keel scrapes over sand and coral and the ship slows (cutting a corner over one does not pay)
const SHOAL = { k: 0.68 };   // 【浅瀬での最高速の倍率】
function shoalK(s) {
  if (!course || !course.shoals.length || s.air) return 1;
  for (const h of course.shoals) if (Math.hypot(s.x - h.x, s.z - h.z) < h.r - 0.5) {
    if (s.v > 4 && Math.random() < 0.3) P.foam.add({ p: new THREE.Vector3(s.x + rnd(-1.5, 1.5), 0.05, s.z + rnd(-1.5, 1.5)), v: new THREE.Vector3(rnd(-1, 1), 0, rnd(-1, 1)), t: 0, life: 0.6, s: 0.4 });
    if (s === me && !(s.shoalT > time)) { s.shoalT = time + 6; toast('浅瀬で船底をこすった！', '#8ff0d8'); }
    return SHOAL.k;
  }
  return 1;
}
// the kraken's lair: each tentacle keeps its own beat on the race clock (so every device sees the same):
// a red ring and bubbles, then it bursts up (anything on the spot is thrown), stands in the way, and slams down across the channel
const LAIR = { r: 2.6, hitR: 5.5, slamW: 2.5, spin: 0.9, size: 1.5 };   // 【立っている触手の当たりの太さ】【飛び出しで巻き込む半径】【叩きつけの幅】【よろめく秒数】【触手の大きさ】
const lairRingMat = new THREE.MeshBasicMaterial({ color: '#ff3a5a', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
function lairState(sp, t) {
  const K = course.krak, p = (((t + sp.o) % K.cycle) + K.cycle) % K.cycle;
  return p < K.warn ? ['warn', p] : p < K.warn + K.up ? ['up', p - K.warn] : p < K.warn + K.up + 0.6 ? ['slam', p - K.warn - K.up] : ['off', 0];
}
function updateLair(dt) {
  if (!GIM.lair) return;
  const len = tentGrid.g.sy * VT * LAIR.size, live = phase === 'play' && holdT <= 0 && matchT > 0;
  lairRingMat.opacity = 0.45 + 0.4 * Math.sin(time * 12);
  for (const T of GIM.lair) {
    const { sp, h, rg } = T, K = course.krak, [st, u] = live ? lairState(sp, matchT) : ['off', 0], cyc = Math.floor((matchT + sp.o) / K.cycle);
    if (cyc !== T.cyc) { T.cyc = cyc; T.upHit = false; T.slamHit = false; }
    rg.visible = st === 'warn' && u > 0.1; h.visible = st === 'up' || st === 'slam';
    const near = Math.hypot(sp.x - camT.x, sp.z - camT.z) < 80, p = new THREE.Vector3(sp.x, 0, sp.z);
    if (st === 'warn') { if (near && Math.random() < dt * 10) ring(p, 8, 3 + u * 2, 0.5, 0.22); continue; }
    if (st === 'up') {
      h.position.set(sp.x, -10 + Math.min(1, u / 0.3) * 10, sp.z); h.quaternion.setFromAxisAngle(T.axis, Math.sin(time * 3 + sp.o) * 0.12);
      if (!T.upHit) { T.upHit = true; if (near) { splash(p, 30, true); sfx.slam(hearVol(p)); }
        for (const s of ships) if (s.own && s.alive && s.axisDist(sp.x, sp.z) < LAIR.hitR) { const st0 = s.stun || 0; if (spinOut(s, LAIR.spin) !== 'g' && s === me) toast('クラーケンの触手に跳ね上げられた！', '#ff8aa0'); if ((s.stun || 0) > st0) SIM.tentUp = (SIM.tentUp || 0) + 1; } }
      for (const s of ships) { if (!s.own || !s.alive) continue; const d = s.axisDist(sp.x, sp.z), min = LAIR.r + s.rad; if (d < min) { const dx = s.x - sp.x, dz = s.z - sp.z, l = Math.hypot(dx, dz) || 1; s.x += dx / l * (min - d); s.z += dz / l * (min - d); s.v *= 0.96; } }   // a standing tentacle is a post in the way
      continue;
    }
    if (st === 'slam') {
      const q = Math.min(1, u / 0.25); h.position.set(sp.x, u > 0.3 ? -(u - 0.3) * 30 : 0, sp.z); h.quaternion.setFromAxisAngle(T.axis, q * q * 1.5);
      if (u >= 0.25 && !T.slamHit) {
        T.slamHit = true; const tip = p.clone().addScaledVector(T.dir, len * 0.6);
        if (near) { splash(tip, 34, true); smokeAt(tip, 3); sfx.slam(hearVol(tip)); if (Math.hypot(tip.x - camT.x, tip.z - camT.z) < 40) shake = Math.max(shake, 0.4); }
        for (const s of ships) {
          if (!s.own || !s.alive) continue;
          const ax = s.x - sp.x, az = s.z - sp.z, al = clamp(ax * T.dir.x + az * T.dir.z, 0, len), d = Math.hypot(ax - T.dir.x * al, az - T.dir.z * al);
          if (d < s.rad + LAIR.slamW) { const st0 = s.stun || 0; if (spinOut(s, LAIR.spin) !== 'g' && s === me) toast('クラーケンの触手に叩かれた！', '#ff8aa0'); if ((s.stun || 0) > st0) SIM.tentSlam = (SIM.tentSlam || 0) + 1; }
        }
      }
    }
  }
}
function updateRace(dt) {
  updateCourseFx(dt); updateLair(dt); updateItemFx(dt);
}
function updateItemFx(dt) {   // race items on the water: crates, the kraken, homing shells, mines, ropes (a race or a treasure hunt)
  updateBoxes(dt); updateKraken(dt); updateHomings(dt);
  for (const m of mines) { m.t += dt; m.m.position.y = Math.sin(time * 2 + m.x) * 0.1; m.m.rotation.y += dt * 0.4; }
  for (const m of mines.slice()) if (m.t > 50) popMine(m.id, false);
  for (const r of ropes) { r.t -= dt; const a = byId(r.a), b = byId(r.b); if (a && b) { const p = r.line.geometry.attributes.position; p.setXYZ(0, a.x, 1.6, a.z); p.setXYZ(1, b.x, 1.6, b.z); p.needsUpdate = true; } }
  for (const r of ropes.slice()) if (r.t <= 0) { scene.remove(r.line); r.line.geometry.dispose(); ropes.splice(ropes.indexOf(r), 1); }
}

// ---- course gimmicks: the whirlpool, wind lanes, the fort's guns, the wave, the wreck, the tide, corner boards.
// Everything here follows from the course data, the clock and the laps sailed, so every device sees the same sea
// without sending anything: shells fall on a fixed schedule, the tide goes out once anyone starts the second lap.
// 【コースの雰囲気】 sea: 海の色 [r,g,b,混ぜる量], grade: 画面の色味 [r,g,b,量], mist: 流れる霧 [r,g,b,濃さ], sun/hemi: 光の色と強さ(倍率),
// storm: スタートから降る雨の強さ, fx: 漂う粒（ash 火山灰と火の粉, spray 波しぶき, glint 月の照り返し, leaf 流れる葉, fish 魚, wisp 鬼火, bubble 泡）
const THEME = {
  storm: { rock: ['#8c9aac', '#7a8696'], sea: [0.05, 0.12, 0.17, 0.3], grade: [0.9, 0.96, 1.06, 0.5], sun: ['#dde8ff', 0.8], storm: 0.5, fx: 'spray' },
  crescent: { rock: ['#7884a8', '#68749a'], sea: [0.02, 0.035, 0.12, 0.6], grade: [0.7, 0.76, 1.1, 0.8], sun: ['#c8d4ff', 0.75], hemi: ['#98a8e8', 0.9], fx: 'glint' },
  eight: { rock: ['#e0d6bc', '#cfc4a8'], sea: [0.03, 0.3, 0.36, 0.35], grade: [1.03, 1.03, 0.98, 0.4], sun: ['#fff4d8', 1.05] },
  volcano: { isle: '#a08070', rock: ['#4a3f3f', '#5a4a46', '#6b4038'], sea: [0.13, 0.03, 0.03, 0.5], grade: [1.08, 0.96, 0.9, 0.5], sun: ['#ffd0a0', 0.95], mist: [0.18, 0.15, 0.15, 0.12], fx: 'ash' },
  river: { sea: [0.15, 0.19, 0.09, 0.55], grade: [1.02, 1.03, 0.94, 0.4], sun: ['#fff0c8', 1], fx: 'leaf' },
  fog: { isle: '#b4c4b4', rock: ['#90aa94', '#7f9682'], sea: [0.07, 0.12, 0.13, 0.35], grade: [0.92, 1.0, 0.97, 0.5], sun: ['#e8f0ec', 0.8], mist: [0.7, 0.77, 0.75, 0.48], fx: 'wisp' },
  coral: { grade: [1.02, 1.05, 1.02, 0.4], sun: ['#fff8e0', 1.1], fx: 'fish' },
  lair: { isle: '#a898c0', rock: ['#8a78a8', '#6e6090'], sea: [0.06, 0.02, 0.09, 0.45], grade: [0.97, 0.88, 1.08, 0.55], sun: ['#e0c8ff', 0.8], hemi: ['#b0a0d8', 0.95], mist: [0.2, 0.1, 0.26, 0.15], fx: 'bubble' }
};
let theme = {}, themeT = 0;
const LIGHT = { sun: 1, hemi: 1 }, SUN0 = '#fff0d0', HEMI0 = '#bfe3ff';
function setTheme(key) {
  theme = (key && THEME[key]) || {}; if (theme.rock && typeof theme.rock[0] === 'string') theme.rock = theme.rock.map(C);
  if (theme.isle && !theme.isleMat) { theme.isleMat = voxMat.clone(); theme.isleMat.color.set(theme.isle); }   // the islands' own look: scorched, pale with fog...
  const v4 = (a, d) => (a ? new THREE.Vector4(a[0], a[1], a[2], a[3]) : d);
  seaU.uTint.value.copy(v4(theme.sea, new THREE.Vector4(0, 0, 0, 0)));
  post.uniforms.uGrade.value.copy(v4(theme.grade, new THREE.Vector4(1, 1, 1, 0)));
  post.uniforms.uMist.value.copy(v4(theme.mist, new THREE.Vector4(1, 1, 1, 0)));
  sun.color.set(theme.sun ? theme.sun[0] : SUN0); LIGHT.sun = theme.sun ? theme.sun[1] : 1;
  hemi.color.set(theme.hemi ? theme.hemi[0] : HEMI0); LIGHT.hemi = theme.hemi ? theme.hemi[1] : 1;
  P.motes.items = [];
}
const MOTE_COLS = { ash: ['#b8b0aa', '#9a908a', '#d0c8c0'].map(C), ember: ['#ffd23a', '#ff8a2a', '#ff4a1a'].map(C), leaf: ['#5f9a3a', '#8db04a', '#a07a3a'].map(C), fish: ['#ffb03a', '#4fd0ff', '#ff6a8a', '#ffe14a'].map(C), wisp: ['#9dffc4', '#c8fff0'].map(C), bubble: ['#d8b8ff', '#ffffff'].map(C), glint: ['#ffffff', '#fff6c8'].map(C) };
const pickC = (a) => a[Math.floor(Math.random() * a.length)];
function updateTheme(dt) {
  const vw = (camera.right - camera.left) / camera.zoom, vh = (camera.top - camera.bottom) / camera.zoom / Math.sin(PITCH);
  post.uniforms.uView.value.set(camT.x, camT.z, vw, vh); post.uniforms.uT.value = time;
  if (!theme.fx || document.hidden) return;
  themeT += dt; const hx = vw * 0.55, hz = vh * 0.55, rx = () => camT.x + rnd(-hx, hx), rz = () => camT.z + rnd(-hz, hz);
  const add = (o) => P.motes.add(Object.assign({ t: 0, ph: Math.random() * 6.28 }, o));
  const every = (s) => { if (themeT < s) return false; themeT -= s; return true; };
  if (theme.fx === 'ash') {   // grey ash drifts down everywhere; the crater smokes and throws up sparks
    for (let k = 0; k < 2; k++) add({ p: new THREE.Vector3(rx(), rnd(6, 12), rz()), v: new THREE.Vector3(rnd(0.5, 1.5), -rnd(1.2, 2), rnd(-0.4, 0.4)), life: 6, s: rnd(0.6, 1.1), color: pickC(MOTE_COLS.ash), spin: 2, sway: 2 });
    const f = course && course.fort;
    if (f && every(0.12)) {
      smokeAt(new THREE.Vector3(f.x + rnd(-2, 2), 15, f.z + rnd(-2, 2)), 1, { dark: true, long: 3, big: 4 });
      for (let k = 0; k < 2; k++) add({ p: new THREE.Vector3(f.x + rnd(-2, 2), 14.5, f.z + rnd(-2, 2)), v: new THREE.Vector3(rnd(-3, 3), rnd(6, 11), rnd(-3, 3)), g: 9, life: 2.2, s: rnd(0.6, 1), color: pickC(MOTE_COLS.ember), spin: 6 });
    }
    if (Math.random() < dt * 9) add({ p: new THREE.Vector3(rx(), rnd(1, 6), rz()), v: new THREE.Vector3(rnd(-0.5, 0.5), rnd(0.4, 1), rnd(-0.5, 0.5)), life: 3, s: 0.55, color: pickC(MOTE_COLS.ember), sway: 3 });
  } else if (theme.fx === 'spray') {   // white caps torn off the waves by the wind
    if (Math.random() < dt * 14) { const x = rx(), z = rz(); for (let k = 0; k < 4; k++) add({ p: new THREE.Vector3(x + rnd(-0.6, 0.6), 0.2, z + rnd(-0.6, 0.6)), v: new THREE.Vector3(rnd(3, 6), rnd(2, 4), rnd(-1, 1)), g: 10, life: 1, s: rnd(0.3, 0.55), color: WHITE }); }
  } else if (theme.fx === 'glint') {   // moonlight twinkling on the swell
    if (Math.random() < dt * 30) add({ p: new THREE.Vector3(rx(), 0.1, rz()), v: new THREE.Vector3(), life: rnd(0.4, 0.9), s: rnd(0.5, 0.9), color: pickC(MOTE_COLS.glint), flat: true, sx: 3 });
  } else if (theme.fx === 'leaf') {   // leaves and twigs carried down the river
    for (let k = 0; k < 3; k++) if (Math.random() < dt * 8) {
      const x = rx(), z = rz(); let r = null; for (const w of course.currents || []) if ((r = curAt(w, x, z))) break;
      if (r) add({ p: new THREE.Vector3(x, 0.06, z), v: new THREE.Vector3(r.ux * 9, 0, r.uz * 9), life: 1.6, s: rnd(0.9, 1.4), color: WHITE, flat: true, sx: 4, ph: -Math.atan2(r.uz, r.ux) });   // white water racing down the rapids
      else if (k === 0) add({ p: new THREE.Vector3(x, 0.08, z), v: new THREE.Vector3(rnd(-1, 1), 0, rnd(-1, 1)), life: 6, s: rnd(1, 1.5), color: pickC(MOTE_COLS.leaf), flat: true, sx: 1.6, spin: 0.4 });
    }
  } else if (theme.fx === 'fish') {   // shoals of bright fish leap out of the reef
    if (Math.random() < dt * 1.8) { const x = rx(), z = rz(), a = Math.random() * 6.28, col = pickC(MOTE_COLS.fish); for (let k = 0; k < 5; k++) add({ p: new THREE.Vector3(x + rnd(-1.2, 1.2), 0, z + rnd(-1.2, 1.2)), v: new THREE.Vector3(Math.cos(a) * 5, rnd(4.5, 6), Math.sin(a) * 5), g: 14, life: 1.1, s: 0.5, color: col, spin: 5 }); }
  } else if (theme.fx === 'wisp') {   // green ghost-lights floating over the wrecks
    if (Math.random() < dt * 5) add({ p: new THREE.Vector3(rx(), rnd(0.8, 3), rz()), v: new THREE.Vector3(rnd(-0.3, 0.3), rnd(0.2, 0.5), rnd(-0.3, 0.3)), life: 4, s: rnd(0.35, 0.6), color: pickC(MOTE_COLS.wisp), sway: 1.5 });
  } else if (theme.fx === 'bubble') {   // bubbles welling up from something huge below
    if (Math.random() < dt * 4) { const x = rx(), z = rz(); for (let k = 0; k < 6; k++) add({ p: new THREE.Vector3(x + rnd(-1, 1), 0.05, z + rnd(-1, 1)), v: new THREE.Vector3(0, rnd(0.2, 0.6), 0), life: rnd(0.8, 1.6), s: rnd(0.25, 0.5), color: pickC(MOTE_COLS.bubble) }); }
  }
}
let raceStorm = false;   // the second lap has begun: the wind lanes turn round and the tide goes out
let courseKey = (() => { try { const k = localStorage.getItem('kp-course'); return COURSES[k] || k === 'random' ? k : COURSE_KEYS[0]; } catch (e) { return COURSE_KEYS[0]; } })();   // 'random': drawn when the race starts
let matchCourse = COURSE_KEYS[0];   // the course of the match being sailed (a guest takes the host's)
const FORT = { per: 0.42, fly: 1.5, r: 4.2 };   // 【砲撃の間隔】【着弾までの秒数】【爆風の半径】
const WIND = { k: 0.17, push: 1.6 };            // 【風の帯の速さ】追い風で＋、向かい風で－ 【流される強さ】
const VORTEX = { k: 0.3, flow: 7, pull: 3.5, eye: 0.3 };   // 【渦の縁の加速】【流れ】【吸い込み】【目の大きさ】
const JUMP = { need: 0.85, t: 1.1, h: 3.4 };
const CURRENT = { k: 0.24, push: 3.4 };          // 【海流の加速】流れに乗って＋、逆らって－（中心ほど強い） 【流される強さ】
const VOLC = { per: 0.3, warn: 2.5 };             // 【噴火中の噴石の間隔】【噴火の前ぶれ（秒）】
const FOG = { h: 24, me: 10, beam: 0.8 };         // 【霧の高さ】【自分のまわりの見える半径】【灯台の光の回る速さ（ラジアン/秒）】
const fortPer = () => (course && course.fort && course.fort.volcano ? VOLC.per : FORT.per);
// the volcano blows for `erupt` seconds at the end of every `cycle`: only the shells sent up then fall
const volcPhase = (t) => { const V = course.fort.volcano; return ((t % V.cycle) + V.cycle) % V.cycle; };
const shellOn = (k) => { const V = course && course.fort && course.fort.volcano; return !V || volcPhase(k * VOLC.per) >= V.cycle - V.erupt; };
const geyserOn = (t) => { const G = course.wave.geyser; return ((t % G.cycle) + G.cycle) % G.cycle < G.on; };    // 【跳ぶのに要る速さ（最高速比）】【滞空秒】【高さ】
const GIM = { tideK: [], tideUp: [], tideM: null, tideMouth: null, lampM: null, lampMat: null, waveM: null, shellM: [], markM: [], lastK: null, fireK: null };
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const yawOf = (dx, dz) => Math.atan2(-dz, dx);   // the rotation that lays a box's length along (dx, dz)
// a sunk ship's voxels, built once per look: 0 = a hulk lying over, 1 = broken in two, 2 = turned turtle
const WRECK_GEO = [];
function wreckGeo(kind) {
  if (WRECK_GEO[kind]) return WRECK_GEO[kind];
  const key = ['ghost', 'brig', 'sloop'][kind], T = TYPES[key], b = buildShip(key), g = b.g, L = b.L, WL = b.WL;
  const hole = [L * (kind === 2 ? 0.55 : 0.38), WL + 3, kind ? b.W - 1 : 0];
  for (let y = 0; y < g.sy; y++) for (let z = 0; z < g.sz; z++) for (let x = 0; x < g.sx; x++) {
    let id = g.get(x, y, z); if (!id) continue;
    const r = hash3(x * 3 + kind, y, z);
    if (id === 10 || id === 16) { if (r < 0.5 || hash3(z, x, y) < 0.25) id = 0; else id = 52; }   // rags of sail
    else if (GLOW_IDS.has(id) || id === 7) id = 8;                              // the lamps are out
    else if (Math.hypot(x - hole[0], (y - hole[1]) * 1.3, z - hole[2]) < 4.5 + r * 1.5) id = 0;   // a breach in the side
    else if (y <= WL + 2 + (hash3(x, z, 5) < 0.4 ? 1 : 0)) id = r < 0.12 ? 51 : 50;   // weed and barnacles where the sea washes
    else if (r < 0.05 && y < WL + 9) id = 0;                                    // rotted planks
    if (id === 0 || id !== g.get(x, y, z)) g.set(x, y, z, id);
  }
  // masts: the first snapped off low, the main snapped halfway, the rest kept with their rags
  T.masts.forEach((m, k) => { const cut = k === 0 ? T.deck + 8 : k === 1 ? T.deck + 13 + kind * 3 : 999; for (let y = cut; y < g.sy; y++) for (let z = 0; z < g.sz; z++) for (let x = m.x - 9; x <= m.x + 9; x++) if (x >= 0 && x < L && g.get(x, y, z) && Math.abs(x - m.x) < 9 && !(k === 1 && y < cut + 1)) g.set(x, y, z, 0); });
  const dark = C('#262a24'), col = (id) => id === 50 ? C('#2f4a2c') : id === 51 ? C('#8c8a76') : id === 52 ? C('#7d8078') : id === 8 ? C('#1c1c20') : C(SHIP_HEX[id] || '#3b2a22').clone().lerp(dark, 0.5);
  const cut = Math.round(L * 0.5), mk = (xr) => meshGrid(g, col, 0.21, L / 2, WL, b.W / 2, null, xr).geo;
  return (WRECK_GEO[kind] = kind === 1 ? { kind, a: mk([0, cut - 1]), b: mk([cut + 1, L]), cut: (cut - L / 2) * 0.21 } : { kind, a: mk(), cut: 0 });
}
function boxMesh(list, mat) {   // [x, y, z, sx, sy, sz, colour, yaw] -> one instanced mesh
  const m = new THREE.InstancedMesh(unitBox, mat || gatePostMat, list.length);
  list.forEach(([x, y, z, sx, sy, sz, col, ry], i) => { dummy.position.set(x, y, z); dummy.rotation.set(0, ry || 0, 0); dummy.scale.set(sx, sy, sz); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, C(col)); });
  m.castShadow = m.receiveShadow = true; scene.add(m); world.meshes.push(m); return m;
}
const markMat = new THREE.MeshBasicMaterial({ color: '#ff3a2a', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
for (let i = 0; i < 8; i++) {
  const mk = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 28), markMat); mk.rotation.x = -Math.PI / 2; mk.visible = false; scene.add(mk); GIM.markM.push(mk);
  const sh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), toon('#22222a')); sh.castShadow = true; sh.visible = false; scene.add(sh); GIM.shellM.push(sh);
}
// the fog (the wreck graveyard): a sheet high over the sea, see-through round each ship, near the lighthouse and in its beam.
// Where it is clear is worked out on the water under each point of the sheet (seen along the camera's line of sight).
const fogU = { uMe: { value: new THREE.Vector2() }, uLH: { value: new THREE.Vector4() }, uDir: { value: new THREE.Vector3(0, -1, 0) }, uTime: { value: 0 }, uSh: seaU.uSh, uNS: seaU.uNS, uR: { value: FOG.me } };
const fogMesh = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), new THREE.ShaderMaterial({
  uniforms: fogU, transparent: true, depthWrite: false,
  vertexShader: 'varying vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
  fragmentShader: `varying vec3 vW; uniform vec2 uMe; uniform vec4 uLH; uniform vec3 uDir; uniform float uTime; uniform vec4 uSh[8]; uniform int uNS; uniform float uR;
    float hs(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float ns(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }
    void main() {
      vec2 w = vW.xz - uDir.xz * (vW.y / uDir.y);
      w = floor(w * 1.5) / 1.5;
      float n = ns(w * 0.045 + vec2(uTime * 0.06, uTime * 0.035)) * 0.6 + ns(w * 0.12 - vec2(uTime * 0.09)) * 0.4;
      float a = 0.97 * (0.86 + 0.14 * n);
      a *= smoothstep(uR, uR + 9.0, length(w - uMe));
      for (int i = 0; i < 8; i++) { if (i >= uNS) break; a *= mix(0.5, 1.0, smoothstep(5.0, 11.0, length(w - uSh[i].xy))); }
      vec2 lv = w - uLH.xy; float ld = length(lv), df = abs(mod(atan(lv.y, lv.x) - uLH.z + 3.14159, 6.28318) - 3.14159);
      float beam = (1.0 - smoothstep(0.09, 0.17, df)) * (1.0 - smoothstep(200.0, 280.0, ld)) * uLH.w;
      float near = (1.0 - smoothstep(22.0, 36.0, ld)) * uLH.w;
      a *= 1.0 - max(beam * 0.9, near * 0.85);
      vec3 col = mix(vec3(0.16, 0.2, 0.25), vec3(0.3, 0.35, 0.4), n);
      col = mix(col, vec3(1.0, 0.92, 0.6), beam * 0.3);
      gl_FragColor = vec4(col, a);
    }`
}));
fogMesh.rotation.x = -Math.PI / 2; fogMesh.position.y = FOG.h; fogMesh.renderOrder = 20; fogMesh.visible = false; scene.add(fogMesh);
const _fd = new THREE.Vector3();
function updateFog() {
  const on = raceOn() && course && course.fogged; fogMesh.visible = !!on; if (!on) return;
  fogMesh.position.set(Math.round(camT.x / 10) * 10, FOG.h, Math.round(camT.z / 10) * 10);
  camera.getWorldDirection(_fd); fogU.uDir.value.copy(_fd); fogU.uTime.value = time;
  const f = me && me.alive ? me : camT; fogU.uMe.value.set(f.x, f.z);
  const L = course.lighthouse; fogU.uLH.value.set(L ? L.x : 0, L ? L.z : 0, time * FOG.beam, L ? 1 : 0);
}
const streaks = new Pool(new THREE.BoxGeometry(1, 0.06, 0.09), basic('#eefcff'), 240, false);   // wind lines on the water
function signTex(ang) {   // a yellow corner board with a black arrow pointing along the bend (screen angle)
  const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
  x.fillStyle = '#1c1c22'; x.fillRect(0, 0, 32, 32); x.fillStyle = '#ffd23a'; x.fillRect(2, 2, 28, 28);
  x.translate(16, 16); x.rotate(ang); x.fillStyle = '#1c1c22';
  for (const o of [-7, 3]) { x.beginPath(); x.moveTo(o, -9); x.lineTo(o + 6, 0); x.lineTo(o, 9); x.lineTo(o - 4, 9); x.lineTo(o + 2, 0); x.lineTo(o - 4, -9); x.closePath(); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function buildGimmicks(c) {
  const parts = [];
  // the fort on its island: a stone keep, crenels, four guns, the navy's flag
  if (c.fort && c.fort.volcano) {   // the volcano: a stepped cone of dark rock, lava runs down its sides, a lava lake in the crater
    const { x, z, r } = c.fort;
    for (let k = 0; k < 9; k++) { const w = r * 1.5 * (1 - k * 0.09); for (const ro of [0, Math.PI / 4]) parts.push([x, 0.6 + k * 1.6, z, w, 1.7, w, k % 2 ? '#6b5a50' : '#5d4d45', ro + k * 0.2]); }
    for (let i = 0; i < 5; i++) { const a = i * 1.26 + 0.3; for (let k = 3; k < 9; k++) { const d = r * 0.74 * (1 - k * 0.09); parts.push([x + Math.cos(a) * d, 0.8 + k * 1.6, z + Math.sin(a) * d, 1.3, 1.8, 1.3, k > 6 ? '#ff7a1a' : '#b8361a']); } }
    GIM.lavaM = boxMesh([[x, 14.2, z, r * 0.5, 0.5, r * 0.5, '#ffffff'], [x, 14.2, z, r * 0.5, 0.5, r * 0.5, '#ffffff']], new THREE.MeshBasicMaterial({ color: '#c4400f' })); GIM.lavaM.castShadow = false;
    GIM.lavaM.setMatrixAt(1, new THREE.Matrix4().compose(new THREE.Vector3(x, 14.2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4), new THREE.Vector3(r * 0.5, 0.5, r * 0.5)));
    for (const sh of GIM.shellM) sh.material.color.set('#ff5a1a');
  } else for (const sh of GIM.shellM) sh.material.color.set('#22222a');
  if (c.fort && !c.fort.volcano) {
    const { x, z } = c.fort, b = 2.2;
    parts.push([x, b + 1.4, z, 10, 2.8, 10, '#8d8d99'], [x, b + 4.6, z, 7, 3.6, 7, '#a9a9b4'], [x, b + 6.7, z, 7.6, 0.6, 7.6, '#8d8d99']);
    for (const [a, c2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) parts.push([x + a * 3.3, b + 7.6, z + c2 * 3.3, 1.2, 1.2, 1.2, '#a9a9b4']);
    for (const [a, c2] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) parts.push([x + a * 4.2, b + 4.8, z + c2 * 4.2, a ? 2.2 : 0.8, 0.8, c2 ? 2.2 : 0.8, '#22222a']);
    parts.push([x, b + 10, z, 0.3, 6, 0.3, '#6b4526'], [x + 1.4, b + 12.2, z, 2.6, 1.6, 0.15, '#1d2c55'], [x + 1.4, b + 12.2, z, 0.9, 0.9, 0.2, '#f2f2ee']);
  }
  // the kraken's lair: a tentacle under each spot, and a red ring that shows on the water before it bursts out
  GIM.lair = c.krak ? c.krak.spots.map((sp, i) => {
    let bd = 1e9, ux = 1, uz = 0;   // it slams across the channel: square to the nearest leg of the line
    c.wps.forEach((a, j) => { const b = c.wps[(j + 1) % c.wps.length], dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1, t = clamp(((sp.x - a.x) * dx + (sp.z - a.z) * dz) / (L * L), 0, 1), d = Math.hypot(sp.x - a.x - dx * t, sp.z - a.z - dz * t); if (d < bd) { bd = d; ux = dx / L; uz = dz / L; } });
    const sd = i % 2 ? 1 : -1, dir = new THREE.Vector3(-uz * sd, 0, ux * sd), axis = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const h = new THREE.Group(), m = new THREE.Mesh(tentGeo, voxMat); m.castShadow = true; h.add(m); h.scale.setScalar(LAIR.size); h.visible = false; scene.add(h); world.meshes.push(h);
    const rg = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 32), lairRingMat); rg.rotation.x = -Math.PI / 2; rg.position.set(sp.x, 0.35, sp.z); rg.scale.setScalar(LAIR.hitR); rg.visible = false; rg.renderOrder = 4; scene.add(rg); world.meshes.push(rg);
    return { sp, h, rg, dir, axis, cyc: -1, upHit: false, slamHit: false };
  }) : null;
  // the wreck: ribs arching over the water, broken planking along both sides
  for (const r of c.ribs || []) {
    const lx = -r.nz, lz = r.nx, w = r.hw + 1.2, yw = yawOf(lx, lz);
    for (const sd of [-1, 1]) parts.push([r.x + lx * w * sd, 2.6, r.z + lz * w * sd, 0.9, 5.2, 0.9, '#4a3020'], [r.x + lx * (w - 1.4) * sd, 5.6, r.z + lz * (w - 1.4) * sd, 3.2, 0.8, 0.9, '#4a3020', yw]);
    parts.push([r.x, 6.3, r.z, w * 1.3, 0.7, 0.8, '#5a3a24', yw]);
    for (const sd of [-1, 1]) parts.push([r.x + lx * (w + 0.6) * sd, 1.1, r.z + lz * (w + 0.6) * sd, 6.5, 2.2, 0.5, '#6b4526', yawOf(r.nx, r.nz)]);
  }
  // sunk ships: real voxel hulls, rotted dark and green at the waterline, lying over, bow down or broken in two
  (c.hulks || []).forEach((h, i) => {
    const W = wreckGeo(i % 3), out = new THREE.Group(); out.position.set(h.x, 0, h.z); out.rotation.y = -h.yaw;
    const put = (geo, px, rx, rz, y) => { const pv = new THREE.Group(); pv.position.set(px, y, 0); pv.rotation.set(rx, 0, rz); const m = new THREE.Mesh(geo, voxMat); m.position.x = -px; m.castShadow = m.receiveShadow = true; pv.add(m); out.add(pv); };
    const fl = i % 2 ? 1 : -1;
    if (W.kind === 0) put(W.a, 0, 0.42 * fl, -0.1, -0.9);                       // lying over on one side, bow down
    else if (W.kind === 1) { put(W.a, W.cut, 0.18 * fl, -0.24, -1.2); put(W.b, W.cut, -0.12 * fl, 0.27, -1.2); }   // broken in two, both ends rising
    else put(W.a, 0, 2.1 * fl, 0.06, -0.1);                                    // turned turtle: the keel shows
    scene.add(out); world.meshes.push(out);
    const cx = Math.cos(h.yaw), cz = Math.sin(h.yaw);
    for (let k = 0; k < 5; k++) { const a = hash3(i, k, 7) * 6.28, d = 7 + hash3(k, i, 3) * 5; parts.push([h.x + Math.cos(a) * d, 0.15, h.z + Math.sin(a) * d, 1.8 + hash3(i, k, 1) * 1.6, 0.3, 0.45, k % 2 ? '#3a2a1c' : '#4a3424', a]); }   // floating planks
    parts.push([h.x - cx * 9 + cz * 2, 0.35, h.z - cz * 9 - cx * 2, 0.9, 1, 0.9, '#5a3a22']);   // a barrel adrift
  });
  if (c.lighthouse) {   // the lighthouse: a striped tower, a lamp room on top
    const { x, z } = c.lighthouse;
    for (let k = 0; k < 7; k++) parts.push([x, 2.4 + k * 2, z, 4.4 - k * 0.3, 2, 4.4 - k * 0.3, k % 2 ? '#d83a2a' : '#f2f2ee']);
    parts.push([x, 17, z, 4.6, 0.6, 4.6, '#2a2a30'], [x, 20.6, z, 3.4, 0.6, 3.4, '#2a2a30']);
    GIM.lampLH = boxMesh([[x, 18.8, z, 2.8, 3, 2.8, '#ffffff']], new THREE.MeshBasicMaterial({ color: '#ffe680' })); GIM.lampLH.castShadow = false;
  }
  // the reef bar's gap: two yellow posts mark where a slow ship can squeeze through
  if (c.bar) { const { x, z, nx, nz, hw, gap } = c.bar; for (const l of [hw - 6.2, hw + 1.2]) parts.push([x - nz * l * gap, 1.6, z + nx * l * gap, 0.8, 3.2, 0.8, '#ffd23a']); }
  // corner boards on posts
  for (const sg of c.signs || []) parts.push([sg.x, 2.2, sg.z, 0.5, 4.4, 0.5, '#6b4526']);
  if (parts.length) boxMesh(parts);
  for (const sg of c.signs || []) {
    const p0 = new THREE.Vector3(sg.x, 5, sg.z), p1 = p0.clone().add(new THREE.Vector3(-sg.uz * sg.dir, 0, sg.ux * sg.dir).multiplyScalar(10)).add(new THREE.Vector3(sg.ux, 0, sg.uz).multiplyScalar(4));
    camera.updateMatrixWorld(); const a = p0.clone().project(camera), b2 = p1.clone().project(camera), ang = Math.atan2(-(b2.y - a.y), b2.x - a.x);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ map: signTex(ang) }));
    m.position.copy(p0); m.quaternion.copy(camera.quaternion); m.userData.dispose = true; scene.add(m); world.meshes.push(m);
  }
  // the wave: a crest of white water rising towards the reef
  GIM.geyserM = null;
  if (c.wave && c.wave.geyser) {   // the geyser: a ring of stones round a boiling pool, and the column of water it throws up
    const { x, z, nx, nz, hw } = c.wave, L = [], G = [];
    boxMesh([[x - nz * (hw + 1.2), 0.8, z + nx * (hw + 1.2), 1.6, 1.6, 1.6, '#6b6b74'], [x + nz * (hw + 1.2), 0.8, z - nx * (hw + 1.2), 1.6, 1.6, 1.6, '#6b6b74']]);
    for (let l = -hw + 1; l <= hw - 1; l += 1.8) for (let f = -1; f <= 1; f++) L.push([x - nz * l + nx * f * 1.4, 0.12, z + nx * l + nz * f * 1.4, 1.5, 0.2, 1.3, '#7fd8f0']);
    GIM.waveM = boxMesh(L, basic('#ffffff'));
    let q = 0; for (let l = -hw + 2.5; l <= hw - 2.5; l += 4.2) { const hh = [1, 0.7, 0.88, 0.62][q++ % 4]; G.push([x - nz * l, 0.5 * hh, z + nx * l, 2.4, hh, 2.4, q % 2 ? '#ffffff' : '#cfefff'], [x - nz * l, 0.5 * hh * 0.6, z + nx * l, 3.6, hh * 0.6, 3.6, '#9fdcf5']); }   // spouts, each with a skirt of spray
    GIM.geyserM = boxMesh(G, basic('#ffffff')); GIM.geyserM.castShadow = false; GIM.geyserM.visible = false;
  } else if (c.wave) {
    const { x, z, nx, nz, hw } = c.wave, L = [];
    for (let l = -hw; l <= hw; l += 1.6) for (let k = 0; k < 3; k++) L.push([x - nz * l + nx * (k - 1) * 1.2, 0.15 + k * 0.32, z + nx * l + nz * (k - 1) * 1.2, 1.5, 0.3 + k * 0.3, 1.3, k === 2 ? '#ffffff' : k ? '#bfefff' : '#6fc8ea', yawOf(nx, nz)]);
    GIM.waveM = boxMesh(L, basic('#ffffff'));
  } else GIM.waveM = null;
  // the tide's sandbars
  GIM.tideM = []; GIM.tideK = []; GIM.tideUp = [];
  if (c.tide) for (let r = 0; r < c.tide.rows; r++) { GIM.tideM.push(boxMesh(c.tide.bars.filter((b) => b.row === r).map((b, i) => (c.tide.lock ? [b.x, 0.9, b.z, b.r * 1.9, 2.2, b.r * 1.9, i % 2 ? '#7a5230' : '#5a3a22'] : [b.x, 0.45, b.z, b.r * 1.9, 1.1, b.r * 1.9, '#e2c886'])))); GIM.tideK.push(0); }
  // a tidal clock: a signal lamp on a tall post at each side of the cut's mouth (green: go now, red: shut, blinking: about to change)
  GIM.tideMouth = null;
  const TA = c.tide && c.tide.cycle && (c.alts || []).find((a) => a.kind === 'tide');
  if (TA) {
    const p0 = c.wps[TA.from % c.wps.length], p1 = TA.pts[0], dx = p1.x - p0.x, dz = p1.z - p0.z, l = Math.hypot(dx, dz) || 1, lx = -dz / l, lz = dx / l, L = [];
    const lp = [];
    for (const sd of [-1, 1]) lp.push([p1.x + lx * (TA.hw + 2.5) * sd, p1.z + lz * (TA.hw + 2.5) * sd]);
    const nW = c.wps.length, pa = c.wps[(TA.from + nW - 1) % nW], ax = p0.x - pa.x, az = p0.z - pa.z, al = Math.hypot(ax, az) || 1, hw0 = c.path[TA.from % nW][2] + 2;   // and on both banks of the approach, to be read in good time
    for (const sd of [-1, 1]) lp.push([p0.x - ax / al * 22 - az / al * hw0 * sd, p0.z - az / al * 22 + ax / al * hw0 * sd]);
    for (const [x, z] of lp) L.push([x, 3.5, z, 0.7, 7, 0.7, '#4a3020']);
    GIM.lampPos = lp;
    boxMesh(L);
    GIM.lampM = boxMesh(GIM.lampPos.map(([x, z]) => [x, 8, z, 3, 3, 3, '#ffffff']), GIM.lampMat || (GIM.lampMat = new THREE.MeshBasicMaterial({ color: '#ffffff' })));
    GIM.lampM.castShadow = false; GIM.lampPos = null; GIM.tideMouth = { x: p1.x, z: p1.z };
  }
}
const TIDE_SIG = { lead: 2, warn: 2 };   // 【信号が先読みする秒数】【点滅し始める残り秒数】
function tideSignal() {   // is the cut open to a ship entering now, and for how long (or how long until it opens)
  const T = course.tide, ph = ((matchT + TIDE_SIG.lead) % T.cycle + T.cycle) % T.cycle, go = ph > 0.3 && ph < T.open - 0.3;
  return { go, left: go ? T.open - 0.3 - ph : (ph < 0.3 ? 0.3 - ph : T.cycle - ph + 0.3) };
}
const tideOpen = () => !!course && !!course.tide && GIM.tideUp.length === 0;
// a sandbar row on a tidal course (cycle > 0) dries and drowns on a fixed clock, each row a few seconds after the one
// before, so a ship that keeps up its speed meets every row under water. Otherwise the tide goes out on lap 2.
const tideWet = (r, ahead = 0, margin = 0) => { const T = course.tide; if (!T.cycle) return raceStorm; const ph = ((matchT + ahead - r * T.shift) % T.cycle + T.cycle) % T.cycle; return ph > margin && ph < T.open - margin; };
// the current under a point, if any: its direction, and how strong (1 in mid-stream, less towards its edge)
function curAt(w, x, z) {
  const P = w.pts;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, t = ((x - a[0]) * ux + (z - a[1]) * uz) / L;
    if (t < 0 || t > 1) continue;
    const lat = Math.abs(-(x - a[0]) * uz + (z - a[1]) * ux), hw = (a[2] + (b[2] - a[2]) * t) * w.w;
    if (lat < hw) return { ux, uz, k: 1 - 0.5 * (lat / hw) * (lat / hw) };
  }
  return null;
}
// the wind lane a point is in, if any: its direction of travel along the course
function laneAt(w, x, z) {
  const P = w.pts;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, t = ((x - a[0]) * ux + (z - a[1]) * uz) / L;
    if (t < 0 || t > 1) continue;
    const lat = (-(x - a[0]) * uz + (z - a[1]) * ux) * w.side, hw = a[2] + (b[2] - a[2]) * t;
    if (lat > 1 && lat < hw) return { ux, uz };
  }
  return null;
}
const laneSpan = (w, x, z) => { const P = w.pts; for (let i = 0; i < P.length - 1; i++) { const a = P[i], b = P[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), t = ((x - a[0]) * dx + (z - a[1]) * dz) / (L * L); if (t >= 0 && t <= 1 && Math.abs(-(x - a[0]) * dz / L + (z - a[1]) * dx / L) < a[2] + 4) return true; } return false; };
// the course under a ship: the wind lanes, the whirlpool, the wave (own ships, each step)
function courseForces(s, dt) {
  s.zk = 1; s.inWind = 0; s.inVortex = 0;
  const air = s.air > 0;
  for (const w of course.winds || []) { const r = laneAt(w, s.x, s.z); if (!r) continue; const d = raceStorm ? -1 : 1, al = (Math.cos(s.h) * r.ux - Math.sin(s.h) * r.uz) * d; s.zk *= 1 + WIND.k * al; if (!air) { s.x += r.ux * d * WIND.push * dt; s.z += r.uz * d * WIND.push * dt; } s.inWind = al; break; }
  s.inCur = 0;
  for (const w of course.currents || []) { const r = curAt(w, s.x, s.z); if (!r) continue; const al = Math.cos(s.h) * r.ux - Math.sin(s.h) * r.uz; s.zk *= 1 + CURRENT.k * al * r.k; if (!air) { s.x += r.ux * CURRENT.push * r.k * dt; s.z += r.uz * CURRENT.push * r.k * dt; } s.inCur = al * r.k; break; }
  const V0 = course.vortex;
  if (V0 && !air) {
    const rx = s.x - V0.x, rz = s.z - V0.z, d = Math.hypot(rx, rz) || 0.01;
    s.vxT = Math.max(0, (s.vxT || 0) - dt);
    if (d < V0.r) {
      const k = 1 - d / V0.r, tx = rz / d * V0.dir, tz = -rx / d * V0.dir;
      if (s.vxT > 0) { s.x += rx / d * 9 * dt; s.z += rz / d * 9 * dt; }   // thrown clear after a spin in the eye
      else if (d < V0.r * VORTEX.eye) { s.vxT = 1.6; spinOut(s, 1.2, 1, true); if (s === me) toast('大渦の目に吸い込まれた！', '#ff8a7a'); }
      else {
        s.x += (tx * VORTEX.flow - rx / d * VORTEX.pull) * k * dt; s.z += (tz * VORTEX.flow - rz / d * VORTEX.pull) * k * dt;
        const al = Math.cos(s.h) * tx - Math.sin(s.h) * tz;
        if (al > 0.3) { s.zk *= 1 + VORTEX.k * al * Math.min(1, k * 1.8); s.inVortex = 1; }
      }
    }
  }
  const Wv = course.wave;
  if (Wv && !air && !(s.stun > 0)) {
    const ax = (s.x - Wv.x) * Wv.nx + (s.z - Wv.z) * Wv.nz, lat = Math.abs(-(s.x - Wv.x) * Wv.nz + (s.z - Wv.z) * Wv.nx);
    const fw = Math.cos(s.h) * Wv.nx - Math.sin(s.h) * Wv.nz;
    if (Math.abs(ax) < (Wv.geyser ? 3.2 : 2.2) && lat < Wv.hw && (Wv.geyser ? fw > 0.3 && geyserOn(matchT) : fw > 0.5 && s.v > RS(s).top * JUMP.need)) {   // a geyser throws any ship heading on, at any speed
      s.air = s.air0 = JUMP.t; SIM.jumps = (SIM.jumps || 0) + 1; splash(new THREE.Vector3(s.x, 0, s.z), 18, true);
      if (Wv.geyser) s.v = Math.max(s.v, RS(s).top * 0.9);
      if (s === me) { sfx.boost(); shake = Math.max(shake, 0.35); popText(new THREE.Vector3(s.x, 4, s.z), Wv.geyser ? '間欠泉ジャンプ！' : '大波ジャンプ！', '#bfefff'); }
    }
  }
  if (air) { s.air -= dt; if (s.air <= 0) { s.air = 0; splash(new THREE.Vector3(s.x, 0, s.z), 24, true); s.mb = Math.max(s.mb || 0, 0.8); s.mbK = RB.mb; if (s === me) { shake = Math.max(shake, 0.5); sfx.hit(1, 0); } } }
}
// shells from the fort: shell k leaves at k * per and lands FORT.fly later on target k (a hash of k)
const fortTarget = (k) => course.fort.targets[(Math.imul(k + 1, 2654435761) >>> 0) % course.fort.targets.length];
function updateFort() {
  const F = course.fort; if (!F || !F.targets.length) return;
  const live = phase === 'play' && holdT <= 0 && matchT > 1;
  const PER = fortPer(), k1 = Math.floor(matchT / PER), k0 = Math.ceil((matchT - FORT.fly) / PER), VO = F.volcano, top = VO ? 15 : 9;
  if (GIM.lastK == null) { GIM.lastK = k0 - 1; GIM.fireK = k1; }
  let mi = 0;
  if (live) for (let k = Math.max(k0, 1); k <= k1 && mi < GIM.markM.length; k++) {
    if (!shellOn(k)) continue;
    const [x, z] = fortTarget(k), u = (matchT - k * PER) / FORT.fly;
    if (Math.hypot(x - camT.x, z - camT.z) > 70) continue;
    const mk = GIM.markM[mi], sh = GIM.shellM[mi]; mi++;
    mk.visible = sh.visible = true; mk.position.set(x, 0.08, z); mk.scale.setScalar(FORT.r * (0.4 + 0.6 * u));
    sh.position.set(F.x + (x - F.x) * u, top + Math.sin(Math.PI * u) * 14 - u * top, F.z + (z - F.z) * u);
  }
  for (let i = mi; i < GIM.markM.length; i++) GIM.markM[i].visible = GIM.shellM[i].visible = false;
  markMat.opacity = 0.55 + 0.35 * Math.sin(time * 14);
  if (!live) { GIM.lastK = k0 - 1; GIM.fireK = k1; return; }
  if (VO) {   // the volcano: a plume always, a rumble before it blows, fire while it does
    const ph = volcPhase(matchT), on = ph >= VO.cycle - VO.erupt, near = Math.hypot(F.x - camT.x, F.z - camT.z) < F.r + 95, crater = new THREE.Vector3(F.x, top, F.z);
    if (near && Math.random() < 0.08) smokeAt(crater, 1, { dark: true, big: 1.6 });
    const warn = !on && ph >= VO.cycle - VO.erupt - VOLC.warn;
    if (warn && GIM.volcState !== 'warn') { GIM.volcState = 'warn'; if (near && me && !raceDone(me)) toast('火山がゴゴゴ…と鳴っている！ 噴火に注意', '#ffb27a'); }
    if (on && GIM.volcState !== 'on') { GIM.volcState = 'on'; if (near) { shake = Math.max(shake, 0.35); sfx.thunder(); if (me && !raceDone(me)) banner('噴火！ 赤い輪から逃げろ', 1.4); } }
    if (!on && !warn) GIM.volcState = 'off';
    if (warn && near && Math.random() < 0.3) smokeAt(crater, 2, { dark: true });
    if (on && near && Math.random() < 0.5) fireAt(crater.clone().add(new THREE.Vector3(rnd(-3, 3), 0, rnd(-3, 3))), 4, { burst: 3, big: 1.6 });
    if (GIM.lavaM) GIM.lavaM.material.color.set(on ? (Math.sin(time * 20) > 0 ? '#ffd23a' : '#ff6a1a') : warn ? '#ff8a2a' : '#c4400f');
  }
  for (let k = GIM.fireK + 1; k <= k1; k++) { if (!VO && Math.hypot(F.x - camT.x, F.z - camT.z) < 80) { const p = new THREE.Vector3(F.x, 9, F.z); smokeAt(p, 3, { big: 1.4 }); if (Math.random() < 0.5) sfx.cannon(hearVol(p) * 0.6, hearPan(p)); } }
  GIM.fireK = k1;
  for (let k = GIM.lastK + 1; k < k0; k++) {   // shells that have just come down
    if (k < 1 || !shellOn(k)) continue;
    const [x, z] = fortTarget(k), p = new THREE.Vector3(x, 0.5, z);
    if (Math.hypot(x - camT.x, z - camT.z) < 70) { splash(p, 22, true); fireAt(p, 14, { burst: 2.4, big: 1.5 }); smokeAt(p, 5, { dark: true }); sfx.explode(hearVol(p) * 0.7, hearPan(p)); }
    for (const s of ships) if (s.own && s.alive && !(s.air > 0) && !raceDone(s) && s.axisDist(x, z) < FORT.r) {
      spinOut(s, 0.8); if (s.shield <= 0) ownHit(s, Math.floor(s.L / 2), s.WL + 2, s.W / 2 | 0, 1.8, 'fort', new THREE.Vector3(0, 0, 1), 0);
      if (s === me) toast(VO ? '噴石をくらった！' : '砦の砲撃をくらった！', '#ff8a7a');
    }
  }
  GIM.lastK = k0 - 1;
}
function updateCourseFx(dt) {
  updateTheme(dt);
  // the second lap: storm, the wind turns, the tide goes out
  if (!raceStorm && Object.keys(meta).some((id) => meta[id].rc && meta[id].rc.c > course.gates.length)) {
    raceStorm = true; flashT = 0.3; sfx.thunder();
    banner(course.tide && !course.tide.cycle ? '嵐が来た！ 風が逆向きに・潮が引いて近道が開いた！' : (course.winds || []).length ? '嵐が来た！ 風が逆向きに！' : '嵐が来た！ 海が荒れてきた', 3);
  }
  if (GIM.tideMouth && GIM.lampMat) { const sg = tideSignal(), blink = sg.left < TIDE_SIG.warn && Math.sin(time * 18) < 0; GIM.lampMat.color.set(blink ? '#2a2a2a' : sg.go ? '#3dff6a' : '#ff3a2a'); }
  if (course.tide) {
    GIM.tideUp = [];
    for (let r = 0; r < course.tide.rows; r++) {
      const want = tideWet(r) ? 1 : 0, sp = course.tide.cycle ? 1.4 : 1 / 3;
      GIM.tideK[r] = clamp(GIM.tideK[r] + (want ? 1 : -1) * dt * sp, 0, 1);
      const m = GIM.tideM[r]; if (m) { m.position.y = -1.7 * GIM.tideK[r]; m.visible = GIM.tideK[r] < 1; }
      if (GIM.tideK[r] < 0.5) for (const b of course.tide.bars) if (b.row === r) GIM.tideUp.push(b);
      if (course.tide.cycle && tideWet(r) !== tideWet(r, 1.2) && Math.random() < dt * 25) {   // the water boils over a row about to rise or sink
        const rowB = course.tide.bars.filter((b) => b.row === r), b = rowB[(Math.random() * rowB.length) | 0];
        if (b && Math.hypot(b.x - camT.x, b.z - camT.z) < 60) P.foam.add({ p: new THREE.Vector3(b.x + rnd(-1, 1), 0.1, b.z + rnd(-1, 1)), v: new THREE.Vector3(rnd(-1, 1), rnd(1, 3), rnd(-1, 1)), t: 0, life: 0.6, s: 0.35 });
      }
    }
  }
  const V0 = course.vortex;
  if (V0) {
    seaU.uWhirl.value.set(V0.x, V0.z, V0.r, V0.dir);
    if (Math.hypot(V0.x - camT.x, V0.z - camT.z) < 70) for (let k = 0; k < 3; k++) { const a = Math.random() * 6.28, d = rnd(V0.r * 0.3, V0.r); P.foam.add({ p: new THREE.Vector3(V0.x + Math.cos(a) * d, 0.03, V0.z + Math.sin(a) * d), v: new THREE.Vector3(Math.sin(a) * 7 * V0.dir - Math.cos(a) * 2, 0, -Math.cos(a) * 7 * V0.dir - Math.sin(a) * 2), t: 0, life: 0.9, s: 0.3 }); }
  }
  if (GIM.geyserM) {   // the column rises while the geyser blows, and the pool boils just before
    const G = course.wave.geyser, ph = ((matchT % G.cycle) + G.cycle) % G.cycle, on = ph < G.on, h = on ? Math.sin(Math.PI * Math.min(1, ph / G.on)) * 14 + 3 : 0;
    GIM.geyserM.visible = on; GIM.geyserM.scale.y = Math.max(0.01, h);
    const Wv = course.wave, near = Math.hypot(Wv.x - camT.x, Wv.z - camT.z) < 70;
    if (near && (on || ph > G.cycle - 1.2) && Math.random() < (on ? 0.9 : 0.4)) { const l = rnd(-Wv.hw, Wv.hw); P.foam.add({ p: new THREE.Vector3(Wv.x - Wv.nz * l, on ? rnd(1, h) : 0.2, Wv.z + Wv.nx * l), v: new THREE.Vector3(rnd(-2, 2), on ? rnd(4, 9) : rnd(1, 3), rnd(-2, 2)), t: 0, life: 0.8, s: on ? 0.6 : 0.35 }); }
    if (GIM.waveM) GIM.waveM.position.y = on ? 0.15 : ph > G.cycle - 1.2 ? Math.sin(time * 30) * 0.12 : 0;
  } else if (GIM.waveM) GIM.waveM.position.y = Math.sin(time * 3) * 0.25;
  // wind lines streaming along the lanes near the camera
  for (const w of course.winds || []) for (let i = 0; i < w.pts.length - 1; i++) {
    const a = w.pts[i], b = w.pts[i + 1], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (Math.hypot(mx - camT.x, mz - camT.z) > Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 50 || Math.random() > dt * 28) continue;
    const t = Math.random(), dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, hw = a[2] + (b[2] - a[2]) * t, l = rnd(2, hw - 1) * w.side, d = raceStorm ? -1 : 1;
    streaks.add({ p: new THREE.Vector3(a[0] + dx * t - uz * l, 0.12, a[1] + dz * t + ux * l), v: new THREE.Vector3(ux * d * 18, 0, uz * d * 18), t: 0, life: 0.7, yaw: yawOf(ux, uz), len: rnd(2, 4) });
  }
  for (const w of course.currents || []) for (let i = 0; i < w.pts.length - 1; i++) {   // the current: foam lines running down mid-stream
    const a = w.pts[i], b = w.pts[i + 1], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (Math.hypot(mx - camT.x, mz - camT.z) > Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 50) continue;
    for (let q = 0; q < 3; q++) { if (Math.random() > dt * 40) continue;
    const t = Math.random(), dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, hw = (a[2] + (b[2] - a[2]) * t) * w.w, l = rnd(-hw, hw) * 0.9;
    streaks.add({ p: new THREE.Vector3(a[0] + dx * t - uz * l, 0.12, a[1] + dz * t + ux * l), v: new THREE.Vector3(ux * 15, 0, uz * 15), t: 0, life: 1.1, yaw: yawOf(ux, uz), len: rnd(3, 5.5) });
  } }
  for (const o of streaks.items) { o.t += dt; o.p.addScaledVector(o.v, dt); }
  streaks.items = streaks.items.filter((o) => o.t < o.life);
  flushPool(streaks, (o, d) => { d.position.copy(o.p); d.rotation.set(0, o.yaw, 0); d.scale.set(o.len * Math.sin(Math.PI * o.t / o.life) + 0.01, 1, 1); });
  updateFort();
}

// ------------------------------------------------------------------ ships
const shipColorCache = new Map();
function shipColor(type, crew, id) {
  const key = type + crew + ':' + id; let c = shipColorCache.get(key);
  if (!c) { const T = TYPES[type]; c = C(id === 11 ? CREWS[crew].hull : id === 16 ? CREWS[crew].sail : (T.hex && T.hex[id]) || SHIP_HEX[id] || '#ff00ff'); shipColorCache.set(key, c); }
  return c;
}
let ships = [], me = null;                 // me: the ship this device's player sails
const byId = (id) => ships.find((s) => s.id === id);
const meta = {};                            // per ship id, across respawns: name, crew, type, team, kills-by tally
// team battle (solo only): teamSize 0 = free-for-all, 2 = 2 vs 2, 3 = 3 vs 3. Team 0 is always the player's side.
let teamSize = 0, teamN = 2, teamOn = false;   // teamN: how many teams (2, or 3 for 2人×3チーム)
const TEAM_CREW = [1, 0, 2];   // team 0 sails blue, team 1 red, team 2 green
const nTeams = () => Math.max(2, ...Object.values(meta).filter((m) => m.team != null).map((m) => m.team + 1));
const teamOf = (s) => { const m = meta[s.id]; return m && m.team != null ? m.team : null; };
const ally = (a, b) => { const t = teamOf(a); return t != null && t === teamOf(b); };
const foeOk = (s, o) => o !== s && o.alive && !o.stale && !(s.npc && o.npc) && !ally(s, o) && !raceDone(s) && !raceDone(o);   // a ship that has crossed the finish line is out of the fight   // the navy patrol does not fight itself, teammates never fight
class Ship {
  constructor(o) {
    Object.assign(this, { id: o.id, type: o.type, crew: o.crew, name: o.name, own: o.own, cpu: !!o.cpu, npc: !!o.npc, ep: o.ep || 0 });
    this.T = TYPES[o.type]; this.st = this.T.stats;
    const b = buildShip(o.type); this.b = b; this.grid = b.g; this.guns = b.guns;
    this.L = b.L; this.W = b.W; this.WL = b.WL; this.CZ = b.CZ; this.size = b.W / 20;
    this.half = b.L * V / 2; this.rad = b.W * V / 2; this.sinkAt = (b.deck - b.WL) * V * 1.15;
    this.mat = voxMat.clone(); this.mat.emissive = new THREE.Color(0, 0, 0);
    this.group = new THREE.Group(); this.group.rotation.order = 'YZX'; scene.add(this.group);
    this.mesh = null; this.glow = null; this.rebuildCd = 0; this.rebuild(); this.total = this.count; this.sail0 = this.sailCount;
    this.x = o.x; this.z = o.z; this.h = o.h; this.v = 0; this.turn = 0; this.rl = [0, 0];
    this.roll = 0; this.rollV = 0; this.sink = 0; this.list = 0; this.listT = 0; this.leak = 0; this.lost = []; this.repairQ = 0; this.wood = 0;
    this.alive = true; this.deadT = 0; this.aiT = Math.random(); this.wakeT = 0; this.inv = new THREE.Matrix4();
    this.ops = []; this.opSeq = 0; this.applied = 0; this.pendRep = 0; this.repFlushT = 0; this.vols = []; this.volSeq = 0; this.seenVol = 0;
    this.buffs = { fire: 0, power: 0, wind: 0, guard: 0, sight: 0 }; this.shield = 2.5; this.lastHitBy = null; this.lastHitT = -99;
    this.ammo = null; this.debuff = { slow: 0, burn: 0 }; this.burnT = 0; this.whirlT = 0; this.fl = 0; this.board = null; this.boardCd = {}; this.flashT = 0; this.net = null; this.smokeT = 0; this.auraT = 0; this.whirlT = 0; this.struck = {}; this.bst = 1; this.boosting = false; this.ramCd = {}; this.passT = {}; this.ritems = []; this.charm = 0;
    this.label = makeLabel(this);
    this.aura = new THREE.Mesh(auraGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false })); this.aura.rotation.x = -Math.PI / 2; this.aura.rotation.order = 'YXZ'; this.aura.visible = false; scene.add(this.aura);
    this.place();
  }
  colorOf = (id) => shipColor(this.type, this.crew, id);
  // the hull is meshed in slabs of CH voxels along its length; only slabs touched by a change are rebuilt
  rebuild() {
    if (!this.cm) { this.cm = []; this.cd = new Set(); this.count = 0; this.sailCount = 0; for (let c = 0; c * CH < this.L; c++) { this.cm.push({ mesh: null, glow: null }); this.cd.add(c); } }
    for (const c of this.cd) {
      const m = meshGrid(this.grid, this.colorOf, V, this.L / 2, this.WL, this.W / 2, GLOW_IDS, [c * CH, (c + 1) * CH]), k = this.cm[c];
      if (!this.built) { this.count += m.count; this.sailCount += m.sail; }
      if (k.mesh) { k.mesh.geometry.dispose(); k.mesh.geometry = m.geo; }
      else { k.mesh = new THREE.Mesh(m.geo, this.mat); k.mesh.castShadow = k.mesh.receiveShadow = true; this.group.add(k.mesh); }
      if (k.glow) { k.glow.geometry.dispose(); this.group.remove(k.glow); k.glow = null; }
      if (m.glowGeo) { k.glow = new THREE.Mesh(m.glowGeo, glowMat); this.group.add(k.glow); }
    }
    this.cd.clear(); this.built = true;
    this.mesh = this.cm[0].mesh; this.dirty = false; this.dirtyRep = false; this.rebuildCd = 3; this.repCd = 0.35;
  }
  mark(x, id, delta) {          // a voxel changed: keep the counts and note which slabs need meshing
    this.count += delta; if (id === 10 || id === 16) this.sailCount += delta;
    const c = Math.floor(x / CH); this.cd.add(c); if (x % CH === 0 && c > 0) this.cd.add(c - 1); if (x % CH === CH - 1 && (c + 1) * CH < this.L) this.cd.add(c + 1);
  }
  fwd() { return new THREE.Vector3(Math.cos(this.h), 0, -Math.sin(this.h)); }
  right() { return new THREE.Vector3(Math.sin(this.h), 0, Math.cos(this.h)); }
  place() {
    const bob = Math.sin(time * 1.3 + this.x * 0.1) * 0.07 * (1 + seaU.uStorm.value * 2);
    this.group.position.set(this.x, bob - this.sink + (this.airY || 0), this.z);
    this.group.rotation.set(Math.sin(time * 0.9 + this.z) * 0.012 * (1 + seaU.uStorm.value * 3) + this.list, this.h, this.roll + Math.sin(time * 1.1 + this.x) * 0.02 * (1 + seaU.uStorm.value * 3));
    this.group.updateMatrixWorld(true); this.inv.copy(this.group.matrixWorld).invert();
  }
  local(p) { return p.clone().applyMatrix4(this.inv); }
  toVox(lp) { return [Math.floor(lp.x / V + this.L / 2), Math.floor(lp.y / V + this.WL), Math.floor(lp.z / V + this.W / 2)]; }
  world(vx, vy, vz) { return new THREE.Vector3((vx + 0.5 - this.L / 2) * V, (vy + 0.5 - this.WL) * V, (vz + 0.5 - this.W / 2) * V).applyMatrix4(this.group.matrixWorld); }
  sailFrac() { return this.sail0 ? this.sailCount / this.sail0 : 1; }
  // one HP number for everything: water in the hull and wood shot away both take it down, and 0 means sunk
  hp() { return clamp(1 - this.sink / this.sinkAt - (1 - this.hullFrac()) * HULL_W * this.total / Math.max(this.total, HP_REF), 0, 1); }   // a small hull loses no more HP per voxel than a mid-size one
  hullFrac() { return !this.own && this.net && this.net.hf >= 0 ? this.net.hf : this.count / this.total; }   // a remote ship's owner knows best
  circles() { const f = this.fwd(), o = this.half - 2.2; return [[this.x + f.x * o, this.z + f.z * o], [this.x - f.x * o, this.z - f.z * o], [this.x, this.z]]; }
  axisDist(px, pz) { const f = this.fwd(), along = clamp((px - this.x) * f.x + (pz - this.z) * f.z, -this.half + 0.5, this.half - 0.5); return Math.hypot(px - (this.x + f.x * along), pz - (this.z + f.z * along)); }
  dispose() { scene.remove(this.group); scene.remove(this.aura); this.aura.material.dispose(); for (const k of this.cm) { if (k.mesh) k.mesh.geometry.dispose(); if (k.glow) k.glow.geometry.dispose(); } this.mat.dispose(); this.label.remove(); }
}
const auraGeo = new THREE.RingGeometry(0.86, 1, 40);
let HULL_W = 0.8, FLOOD_K = 0.3, FLOOD_DMG = 0.8;   // hull loss weight in HP, flooding speed, extra damage taken when full of water
function flagsOf(s) { if (!s.own) return s.fl || 0; let f = 0; if (s.buffs.fire > 0) f |= FL.fire; if (s.buffs.power > 0) f |= FL.power; if (s.buffs.wind > 0) f |= FL.wind; if (s.buffs.guard > 0 || s.charm > 0) f |= FL.guard; if (s.buffs.sight > 0) f |= FL.sight; if (s.debuff.slow > 0) f |= FL.slow; if (s.debuff.burn > 0) f |= FL.burn; if (s.boosting || s.gale > 0 || s.mb > 0) f |= FL.boost; if (s.air > 0) f |= FL.air; if (s.stun > 0) f |= FL.reel; return f; }
function makeLabel(s) {
  const d = document.createElement('div'); d.className = 'slabel';
  const n = document.createElement('b'); n.textContent = s.name; n.style.color = CREWS[s.crew].css;
  const bar = document.createElement('i'), fill = document.createElement('u'); bar.appendChild(fill);
  d.append(n, bar); $('labels').appendChild(d); d._fill = fill; return d;
}

// ------------------------------------------------------------------ damage: every change is an op in the ship's log
function carve(s, cx, cy, cz, r, seed) {
  const R = rng(seed), g = s.grid, out = [], K = Math.ceil(r + 1);
  for (let y = cy - K; y <= cy + K; y++) for (let z = cz - K; z <= cz + K; z++) for (let x = cx - K; x <= cx + K; x++) {
    const id = g.get(x, y, z); if (!id) continue;
    const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
    if (id === 8 && s.st.gunGuard && d2 > r * r * 0.3) continue;   // sturdy gun mounts: only a near-direct hit knocks a cannon out
    if (d2 <= r * r + R() * 3) { g.set(x, y, z, 0); s.lost.push({ x, y, z, id }); out.push({ x, y, z, id }); s.mark(x, id, -1); }
  }
  return out;
}
const vis = new Uint8Array(80 * 60 * 26), que = new Int32Array(80 * 60 * 26);
function detach(s, dirLocal) {
  const g = s.grid, L = g.sx, H = g.sy, W = g.sz, N = L * H * W;
  vis.fill(0, 0, N); let qh = 0, qt = 0;
  for (let z = 0; z < W; z++) for (let x = 0; x < L; x++) for (let y = 0; y <= 2; y++) { const i = g.idx(x, y, z); if (g.d[i]) { vis[i] = 1; que[qt++] = i; } }
  while (qh < qt) {
    const i = que[qh++], x = i % L, z = Math.floor(i / L) % W, y = Math.floor(i / (L * W));
    if (x > 0) { const j = i - 1; if (g.d[j] && !vis[j]) { vis[j] = 1; que[qt++] = j; } }
    if (x < L - 1) { const j = i + 1; if (g.d[j] && !vis[j]) { vis[j] = 1; que[qt++] = j; } }
    if (z > 0) { const j = i - L; if (g.d[j] && !vis[j]) { vis[j] = 1; que[qt++] = j; } }
    if (z < W - 1) { const j = i + L; if (g.d[j] && !vis[j]) { vis[j] = 1; que[qt++] = j; } }
    if (y > 0) { const j = i - L * W; if (g.d[j] && !vis[j]) { vis[j] = 1; que[qt++] = j; } }
    if (y < H - 1) { const j = i + L * W; if (g.d[j] && !vis[j]) { vis[j] = 1; que[qt++] = j; } }
  }
  const chunk = new Grid(L, H, W); let n = 0, minY = H, sx = 0, sz = 0;
  for (let i = 0; i < N; i++) if (g.d[i] && !vis[i]) {
    const x = i % L, z = Math.floor(i / L) % W, y = Math.floor(i / (L * W));
    chunk.d[i] = g.d[i]; s.lost.push({ x, y, z, id: g.d[i] }); s.mark(x, g.d[i], -1); g.d[i] = 0; n++;
    if (y < minY) { minY = y; sx = x; sz = z; }
  }
  if (!n) return 0;
  const m = meshGrid(chunk, s.colorOf, V, sx + 0.5, minY, sz + 0.5);
  const holder = new THREE.Group(); holder.position.copy(s.group.position); holder.quaternion.copy(s.group.quaternion);
  const pivot = new THREE.Group(); pivot.position.set((sx + 0.5 - s.L / 2) * V, (minY - s.WL) * V, (sz + 0.5 - s.W / 2) * V); holder.add(pivot);
  const mesh = new THREE.Mesh(m.geo, voxMat); mesh.castShadow = true; pivot.add(mesh); scene.add(holder);
  const axis = new THREE.Vector3(dirLocal.z, 0, -dirLocal.x); if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0); axis.normalize();
  fallers.push({ holder, pivot, axis, ang: 0, av: 0.3, vy: 0, t: 0, n, splashed: false, ship: s, tall: (H - minY) * V });
  if (n > 40) sfx.mast(hearVol(s), hearPan(s));
  return n;
}
const fallers = [];
function updateLeak(s) {
  let leak = 0, side = 0;
  for (const o of s.lost) if (o.y <= s.WL + 3 && (o.id <= 9 || o.id === 11)) { const w = o.y <= s.WL ? 2 : 1; leak += w; side += (o.z - s.CZ) * w; }
  s.leak = leak; s.listT = leak ? clamp(side / leak, -8, 8) * 0.012 : 0;
}
// h: { x, y, z, r (x10), sd, dx, dz (local direction x100), by }
function applyHit(s, h) {
  const out = carve(s, h.x, h.y, h.z, h.r / 10, h.sd);
  if (h.k === 2) { out.push(...carve(s, h.x, h.y, h.z - 3, h.r / 12, h.sd + 1), ...carve(s, h.x, h.y, h.z + 3, h.r / 12, h.sd + 2)); }
  if (h.k === 5) out.push(...carve(s, h.x, h.y - 2, h.z, h.r * 0.9 / 12, h.sd + 3));   // piercing shot: the hole goes on below the waterline
  const dirL = new THREE.Vector3(h.dx / 100, 0, h.dz / 100);
  detach(s, dirL); updateLeak(s); s.dirty = true;
  if (h.by) { s.lastHitBy = h.by; s.lastHitT = time; }
  const p = s.world(h.x, h.y, h.z), dirW = dirL.clone().transformDirection(s.group.matrixWorld);
  for (const o of out) if (Math.random() < 0.5) P.debris.add({ p: s.world(o.x, o.y, o.z), v: new THREE.Vector3(rnd(-2, 2), rnd(2, 6.5), rnd(-2, 2)).addScaledVector(dirW, 2), t: 0, rs: new THREE.Vector3(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)), r: new THREE.Euler(), color: s.colorOf(o.id) });
  const green = h.by && byId(h.by) && byId(h.by).type === 'ghost';
  sparksAt(p, 12, dirW, green); fireAt(p, 6, { green, burst: 1.2 }); smokeAt(p, 4, { dark: true });
  if (h.k === 1) { ring(new THREE.Vector3(p.x, 0, p.z), 30, 7, 0.9, 0.5); ring(new THREE.Vector3(p.x, 0, p.z), 20, 3.5, 0.7, 0.35); popText(p, '炸裂！', '#ffae2a'); if (hearVol(p) > 0.6) { flashT = Math.max(flashT, 0.12); shake = Math.max(shake, 0.6); } }
  if (h.k === 2) { popText(p, '帆を裂いた！ 鈍足', '#c8d4e4'); for (let k = 0; k < 26; k++) P.debris.add({ p: p.clone().add(new THREE.Vector3(rnd(-1, 1), rnd(0, 2), rnd(-1, 1))), v: new THREE.Vector3(rnd(-3, 3), rnd(1, 5), rnd(-3, 3)), t: 0, rs: new THREE.Vector3(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)), r: new THREE.Euler(), color: C(k % 3 ? '#f1e6c8' : '#9aa6b4') }); }
  if (h.k === 5) { popText(p, '大浸水！', '#5ab8ff'); splash(new THREE.Vector3(p.x, 0, p.z), 26, true); ring(new THREE.Vector3(p.x, 0, p.z), 18, 4, 0.8, 0.4); }
  if (h.k === 4) sparksAt(p, 6, dirW);
  if (h.k === 3) { popText(p, '炎上！', '#ff5a3a'); fireAt(p, 26, { burst: 2.2, big: 1.8, long: 1.8, spread: 1.6 }); }
  if (h.k === 1) { fireAt(p, 30, { burst: 3, big: 2, long: 1.5, spread: 2 }); smokeAt(p, 12, { dark: true, big: 2, long: 1.6 }); P.fire.add({ p: p.clone(), v: new THREE.Vector3(), t: 0, life: 0.1, s: 3.5, color: FIRE_COLS[0] }); sfx.explode(hearVol(p) * 0.8, hearPan(p)); }
  if (h.k === 2) sparksAt(p, 16, dirW);
  if (h.k === 3) fireAt(p, 20, { burst: 1.5, big: 1.4, long: 1.6 });
  s.flashT = 0.09; s.rollV += (dirL.z > 0 ? 1 : -1) * 0.12;
  const wood = out.filter((o) => o.id <= 9 || o.id === 11).length;
  spawnPlanks(new THREE.Vector3(p.x, 0, p.z).addScaledVector(new THREE.Vector3(dirW.x, 0, dirW.z).normalize(), -2.5), Math.max(1, Math.round(wood / 22)), new THREE.Vector3(-dirW.x, 0, -dirW.z).normalize().multiplyScalar(1.2), s);
  const mine = s === me || (me && h.by === me.id);
  if (mine) { freeze = Math.max(freeze, 0.055); shake = Math.max(shake, s === me ? 0.55 : 0.3); }
  sfx.hit(hearVol(p), hearPan(p));
}
function pushOp(s, op) { flushRep(s); s.ops.push([++s.opSeq, ...op]); if (s.ops.length > 10) s.ops.shift(); }
function flushRep(s) { if (s.pendRep > 0) { s.ops.push([++s.opSeq, 'r', s.pendRep]); s.pendRep = 0; if (s.ops.length > 10) s.ops.shift(); } }
function ownHit(s, x, y, z, r, by, dirL, kind = 0) {
  s.hits = (s.hits || 0) + 1;
  const h = { x, y, z, r: Math.round(r * 10), sd: (Math.random() * 1e9) | 0, dx: Math.round(dirL.x * 100), dz: Math.round(dirL.z * 100), by: by || '' };
  h.k = kind;
  pushOp(s, ['h', h.x, h.y, h.z, h.r, h.sd, h.dx, h.dz, h.by, kind]);
  applyHit(s, h);
  if (by) trHit(s, by);
}
// ------------------------------------------------------------------ full sail (boost) and ramming
// 【ブーストの長さ】 BOOST.t s on a full gauge, 【溜まる時間】 BOOST.fill s from empty, 【最高速の倍率】 BOOST.mult.
// While the sails are full the guns are secured (no firing, no reloading) and the helm is heavier: speed costs firepower.
// game modes. 対戦 is the classic battle (no full sail, no ramming, no streak fanfare); the others are being built.
const MODES = { battle: { name: '海戦', ready: true, boost: false, streak: false }, race: { name: 'レース', ready: true, boost: true, streak: false }, treasure: { name: '宝取り', ready: true, boost: true, streak: true } };
let gameMode = (() => { try { const m = localStorage.getItem('kp-mode'); return MODES[m] && MODES[m].ready ? m : 'battle'; } catch (e) { return 'battle'; } })();
let matchMode = 'battle';   // the mode of the match being played (a guest takes the host's)
const modeOf = () => MODES[matchMode] || MODES.battle;
const BOOST = { t: 2.4, fill: 7, mult: 1.6, min: 0.3, turn: 0.72, acc: 2.6 };
const isBoost = (s) => (s.own ? s.boosting || s.gale > 0 || s.mb > 0 : !!(s.fl & FL.boost));
function startBoost(s) {
  if (NO_BOOST || !modeOf().boost || s.boosting || s.bst < BOOST.min || !s.alive || s.board || phase !== 'play' || holdT > 0) return false;
  s.boosting = true; SIM.boosts++;
  if (s === me) { sfx.boost(); shake = Math.max(shake, 0.25); }
  const f = s.fwd(); splash(new THREE.Vector3(s.x - f.x * s.half, 0.2, s.z - f.z * s.half), 14);
  return true;
}
// the bow of a boosting ship meets a foe: the rammer decides it (it sees itself touch), the rammed ship's owner takes the damage
let ITEMLOG = null;   // the balance sims' record of every item used
const SIM = { rams: 0, boosts: 0, items: {}, spins: 0, bursts: 0, slips: 0 };   // counters for the balance sims
function ram(s, o, b) {
  SIM.rams++;
  const imp = Math.abs(s.v), px = r2(b[0]), pz = r2(b[1]);
  if (!raceOn() && !trOn()) { s.boosting = false; s.v *= 0.35; } s.ramCd[o.id] = time + (raceOn() ? RAM_PASS : trOn() ? TR.pass : 1.2);   // a race: the rammer keeps its speed and full sail, and sails on past
  if (o.own) applyRam(o, s, imp, px, pz);
  else { pushOp(s, ['m', o.id, r2(imp), px, pz]); ramFx(px, pz, s, o); }
}
function ramFx(px, pz, a, v) {
  const p = new THREE.Vector3(px, 1, pz);
  splash(p, 28, true); sparksAt(p, 28); smokeAt(p, 5); sfx.slam(hearVol(p)); sfx.hit(hearVol(p), hearPan(p));
  if (a === me || v === me) { freeze = Math.max(freeze, 0.12); shake = Math.max(shake, 0.95); flashT = Math.max(flashT, 0.1); }
  if (hearVol(p) > 0.3) popText(p, '体当たり！', '#ffd870');
}
let RAM_R = 2.9, RAM_K = 1.2, RAM_Y = 3, NO_BOOST = false;   // 【体当たりの穴の大きさ】【速さによる上乗せ】【穴の高さ（喫水線から）】 (voxels; a cannonball makes about 3)
function applyRam(v, a, imp, px, pz) {
  if (!v.alive || !v.own) return;
  if (raceOn() && v.ramSafe > time) { v.passT[a.id] = time + RAM_PASS; ramFx(px, pz, a, v); return; }   // just rammed: shrugs off the next one
  if (trOn()) {   // treasure: a ram only knocks the treasure loose: no hole, no lost speed; both hulls slide apart and pass through for a while
    const ar = a.right(), side = (v.x - a.x) * ar.x + (v.z - a.z) * ar.z >= 0 ? 1 : -1;
    v.x += ar.x * side * TR.knock; v.z += ar.z * side * TR.knock; v.passT[a.id] = time + TR.pass; v.rollV += side * 0.8;
    trHit(v, a.id); if (v === me) toast('体当たりされた！', '#ff8a7a'); ramFx(px, pz, a, v); return;
  }
  if (raceOn()) { v.ramSafe = time + RAM_SAFE; const r = v.right(); if (spinOut(v, 0.6 * clamp(RS(a).mass / RS(v).mass, 0.6, 1.5), (a.x - v.x) * r.x + (a.z - v.z) * r.z > 0 ? -1 : 1) === 'g') { v.passT[a.id] = time + RAM_PASS; ramFx(px, pz, a, v); return; } }
  const k = clamp((imp - 8) / 8, 0, 1), r = (raceOn() ? 0.55 : 1) * (RAM_R + RAM_K * k) * Math.sqrt(a.size || 1) * (v.st.armor || 1) * (v.buffs.guard > 0 ? 0.6 : 1);
  const [vx, , vz] = v.toVox(v.local(new THREE.Vector3(px, 0, pz)));
  // aim the hole at the planking nearest the bow that struck (the contact point can lie outside a narrow bow or stern)
  const cx = clamp(vx, 3, v.L - 4), dl = a.fwd().transformDirection(v.inv), dir = vz < v.W / 2 ? 1 : -1;
  let cz = clamp(vz, 0, v.W - 1);
  for (let k = 0; k < v.W; k++, cz += dir) if (cz < 0 || cz >= v.W || v.grid.get(cx, v.WL, cz) || v.grid.get(cx, v.WL + 1, cz)) break;
  cz = clamp(cz, 0, v.W - 1);
  if (v.shield <= 0) ownHit(v, cx, v.WL + RAM_Y, cz, r, a.id, dl, 0);
  const f = a.fwd(), ar = a.right(), side = (v.x - a.x) * ar.x + (v.z - a.z) * ar.z >= 0 ? 1 : -1;
  if (raceOn()) { v.x += ar.x * side * 1.8; v.z += ar.z * side * 1.8; v.passT[a.id] = time + RAM_PASS; }   // a race: knocked aside, out of the rammer's way
  else { v.x += f.x * 1.4; v.z += f.z * 1.4; }
  v.v *= trOn() ? TR.ramKeep : 0.4; v.rollV += side * 0.8; v.boosting = false;
  if (v === me) toast('体当たりされた！', '#ff8a7a');
  ramFx(px, pz, a, v);
}
function repair(s, n) {
  let did = 0;
  const g = s.grid;
  while (n-- > 0 && s.lost.length) {
    let bi = -1, by = 1e9;
    for (let i = 0; i < s.lost.length; i++) {
      const o = s.lost[i]; if (o.y >= by && !(o.id === 8 && by > -1)) continue;
      if (o.y <= 2 || g.get(o.x + 1, o.y, o.z) || g.get(o.x - 1, o.y, o.z) || g.get(o.x, o.y - 1, o.z) || g.get(o.x, o.y + 1, o.z) || g.get(o.x, o.y, o.z + 1) || g.get(o.x, o.y, o.z - 1)) { bi = i; by = o.id === 8 ? -1 : o.y; }   // a supported cannon is remounted before anything else
    }
    if (bi < 0) { by = 1e9; for (let i = 0; i < s.lost.length; i++) if (s.lost[i].y < by) { by = s.lost[i].y; bi = i; } }   // sails and rigging hang off the yards with nothing beside them: re-rig them from the lowest up, or a ship could never be whole again
    const o = s.lost.splice(bi, 1)[0]; g.set(o.x, o.y, o.z, o.id); s.mark(o.x, o.id, 1); did++;
    if (Math.random() < 0.25) P.sparks.add({ p: s.world(o.x, o.y, o.z), v: new THREE.Vector3(rnd(-0.5, 0.5), rnd(1, 2.5), rnd(-0.5, 0.5)), t: 0, life: 0.5, color: C('#ffe08a') });
  }
  if (did) { s.dirtyRep = true; updateLeak(s); }
  return did;
}

// ------------------------------------------------------------------ firing: volleys are sent as a pose, a target and a seed
// vol: [seq, side, x, z, h, v, tx, ty, tz, seed, gunMask, power*100]
function gunWorld(s, gn, x, z, h) {
  const lx = (gn.x + 0.5 - s.L / 2) * V, lz = (gn.z + 0.5 - s.W / 2) * V, c = Math.cos(h), sn = Math.sin(h);
  return new THREE.Vector3(x + lx * c + lz * sn, (gn.y + 0.5 - s.WL) * V, z - lx * sn + lz * c);
}
function fire(s, side, kind = 0) {
  const k = side < 0 ? 0 : 1;
  if (!s.alive || s.rl[k] > 0 || s.board) return false;
  if (kind && !(s.ammo && KIND[s.ammo.t] === kind)) kind = 0;
  let mask = 0; s.guns.forEach((gn, i) => { if (gn.side === side && s.grid.get(gn.x, gn.y, gn.z) === 8) mask |= 1 << i; });
  if (!mask) { if (s === me && matchT - (s.noGunT || -9) > 2) { s.noGunT = matchT; toast(side < 0 ? '左舷の大砲が全部壊れている！ 木材で修理' : '右舷の大砲が全部壊れている！ 木材で修理', '#ff8a5c'); } return false; }
  s.rl[k] = s.st.reload * (s.buffs.fire > 0 ? 0.5 : 1);
  const n = s.right().multiplyScalar(side);
  let foe = null, best = 1e9;
  for (const o of ships) if (foeOk(s, o)) { const dx = o.x - s.x, dz = o.z - s.z, d = Math.hypot(dx, dz); const inArc = (dx * n.x + dz * n.z) / d > 0.25; const score = d + (inArc ? 0 : 100); if (d < rangeOf(s) * 1.1 && score < best) { best = score; foe = o; } }
  let tx = null, ty = 0, tz = 0, fvx = 0, fvz = 0;
  if (foe) {
    const d = Math.hypot(foe.x - s.x, foe.z - s.z), R = rangeOf(s), BS = ballSpeedOf(s.st) * Math.sqrt(R / s.st.range), fv = foe.fwd().multiplyScalar(foe.v);
    let lead = new THREE.Vector3();
    for (let it = 0; it < 3; it++) { const t = flightTime(BS, Math.hypot(foe.x + lead.x - s.x, foe.z + lead.z - s.z), -1); lead = fv.clone().multiplyScalar(t); }
    const err = s.cpu && !s.npc ? CPU_LV[cpuLevel].err : s.npc ? 1.2 : 0;
    tx = r2(foe.x + lead.x + rnd(-err, err)); tz = r2(foe.z + lead.z + rnd(-err, err));
    ty = r2((kind === 2 ? 4.2 : kind === 5 ? -0.5 : d < R * 0.7 ? -0.15 : d < R * 0.9 ? 0.6 : 4.2) - foe.sink);   // close: waterline, middle: hull, far: rigging
    fvx = r2(fv.x); fvz = r2(fv.z);
  }
  const pow = s.st.power * (s.buffs.power > 0 ? 1.5 : 1);
  const vol = [++s.volSeq, side, r2(s.x), r2(s.z), r2(s.h), r2(s.v), tx, ty, tz, (Math.random() * 1e9) | 0, mask, Math.round(pow * 100), kind, fvx, fvz, r2(rangeOf(s) / s.st.range)];
  if (kind) { s.ammo.n--; if (s.ammo.n <= 0) s.ammo = null; }
  s.vols.push(vol); if (s.vols.length > 3) s.vols.shift();
  spawnVolley(s, vol);
  s.rollV -= side * 0.08;
  return true;
}
// Picks the side to fire: the enemy best placed for a broadside (in range, near the beam) decides it.
// The other battery only fires if an enemy is in range on that side too, so a tap never shoots at empty sea
// just because the facing guns are still reloading.
function fireAuto(s, kind = 0) {
  const R = rangeOf(s) * 1.1, r = s.right(), sideOf = (o) => ((o.x - s.x) * r.x + (o.z - s.z) * r.z >= 0 ? 1 : -1);
  let foe = null, best = 1e9; const inRange = { '1': false, '-1': false };
  for (const o of ships) {
    if (!foeOk(s, o)) continue;
    const d = Math.hypot(o.x - s.x, o.z - s.z), rel = wrap(Math.atan2(-(o.z - s.z), o.x - s.x) - s.h);
    const off = Math.abs(Math.abs(rel) - Math.PI / 2);               // 0 = square on the beam
    if (d < R && off < 1.15) inRange[sideOf(o)] = true;
    const score = d + off * 14 + (d < R ? 0 : 200);
    if (score < best) { best = score; foe = o; }
  }
  if (!foe) return false;
  const side = sideOf(foe);
  if (fire(s, side, kind)) return true;
  return inRange[-side] ? fire(s, -side, kind) : false;
}
function spawnVolley(s, vol) {
  const [, side, x, z, h, v, tx, ty, tz, seed, mask, pw] = vol, kind = vol[12] | 0, R = rng(seed), BS = ballSpeedOf(s.st) * Math.sqrt(vol[15] || 1), SPR = s.st.spread || 1;
  const c = Math.cos(h), sn = Math.sin(h), n = new THREE.Vector3(Math.sin(h) * side, 0, Math.cos(h) * side), shipVel = new THREE.Vector3(c * v, 0, -sn * v);
  let i = 0; const out = [];
  s.guns.forEach((gn, gi) => {
    if (!(mask & (1 << gi))) return;
    const sp = gunWorld(s, gn, x, z, h).addScaledVector(n, 0.15);
    let dirH = n.clone(), theta = 0.12;
    if (tx !== null) {
      const dl = i * 0.08, gx = sp.x + shipVel.x * dl, gz = sp.z + shipVel.z * dl, Tx = tx + (vol[13] || 0) * dl, Tz = tz + (vol[14] || 0) * dl;
      const dy = ty - sp.y; let ax = Tx, az = Tz;
      for (let it = 0; it < 3; it++) { const t = flightTime(BS, Math.hypot(ax - gx, az - gz), dy); ax = Tx - shipVel.x * 0.5 * t; az = Tz - shipVel.z * 0.5 * t; }
      ax -= gx - sp.x; az -= gz - sp.z;   // the ball rides with the ship until it fires, so shift the aim back to the launch point
      const hv = new THREE.Vector3(ax - sp.x, 0, az - sp.z), D = hv.length(); hv.normalize();
      if (hv.dot(n) > Math.cos(0.95)) dirH = hv;   // the guns swing up to ~55 degrees fore or aft to follow the target
      theta = launchAngle(BS, D, dy);
    }
    theta += (R() - 0.5) * 0.04 * SPR; dirH.applyAxisAngle(new THREE.Vector3(0, 1, 0), (R() - 0.5) * 0.05 * SPR);
    const ghost = s.type === 'ghost', glow = ghost || kind === 3 || kind === 5;
    const color = kind === 3 ? C('#ff7a3a') : kind === 5 ? C('#3aa0ff') : kind === 4 ? C('#c6ff5a') : ghost ? C('#7dffb0') : kind === 2 ? C('#9aa6b4') : kind === 1 ? C('#141414') : C('#3a3a44');
    for (const fan of kind === 4 ? [-0.11, 0, 0.11] : [0]) {   // grapeshot: a fan of three lighter balls
      const dH = dirH.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), fan), th = theta + (kind === 4 ? (R() - 0.5) * 0.05 : 0);
      const vel = dH.multiplyScalar(Math.cos(th) * BS).add(new THREE.Vector3(0, Math.sin(th) * BS, 0)).addScaledVector(shipVel, 0.5);
      out.push((glow ? P.gballs : P.balls).add({ p: sp.clone(), v: vel, owner: s.id, ship: s, delay: i * 0.08, life: 4, pow: pw / 100 * (kind === 4 ? 0.47 : 1), ghost, kind, color, seed: (seed + gi * 7919) | 0, n: n.clone(), trailT: 0 }));
    }
    i++;
  });
  return out;
}
function muzzle(b) {
  const p = b.p, d = b.n;
  for (let k = 0; k < 5; k++) P.fire.add({ p: p.clone().addScaledVector(d, k * 0.18), v: d.clone().multiplyScalar(rnd(2, 6)).add(new THREE.Vector3(0, rnd(0, 1), 0)), t: 0, life: rnd(0.06, 0.14), s: 0.5 - k * 0.07, color: (b.ghost ? GREEN_FIRE : FIRE_COLS)[k % 3] });
  smokeAt(p.clone().addScaledVector(d, 0.4), b.kind ? 8 : 4, { dir: d, big: b.kind ? 1.5 : 1 });
  if (b.kind) sparksAt(p, 8, d.clone().negate());
  ring(new THREE.Vector3(p.x, 0, p.z).addScaledVector(d, 0.8), 8, 2.2, 0.5, 0.18);
  sfx.cannon(hearVol(p) * (b.ship === me ? 1 : 0.8), hearPan(p));
  if (b.ship === me) shake = Math.max(shake, 0.18);
}

// ------------------------------------------------------------------ floating buff barrels
const barrelGeos = {}, crateGeos = {};
for (const k of AMMO_KEYS) { const g = buildCrate(); const col = C(AMMO[k].col); crateGeos[k] = meshGrid(g, (id) => id === 42 ? col : worldColor(id), 0.16, 4, 0, 4).geo; }
const beamGeo = new THREE.CylinderGeometry(0.22, 0.5, 16, 8, 1, true); beamGeo.translate(0, 8, 0);
for (const k of BUFF_KEYS) { const g = buildBarrel(); const col = C(BUFFS[k].col); barrelGeos[k] = meshGrid(g, (id) => id === 42 ? col : worldColor(id), 0.16, 4, 0, 4).geo; }
let items = [], takenIds = [], itemSeq = 0, nextItemT = 10;
function dropItem(it) { scene.remove(it.g); it.lab.remove(); it.g.traverse((o) => { if (o.material && o.material.isMeshBasicMaterial) o.material.dispose(); if (o.geometry && o.geometry.type === 'RingGeometry') o.geometry.dispose(); }); }   // the crate mesh and voxMat are shared
function syncItems(list) {
  for (const it of items) if (!list.some((l) => l.i === it.i) || takenIds.includes(it.i)) { dropItem(it); it.dead = true; }
  items = items.filter((it) => !it.dead);
  for (const l of list) if (!takenIds.includes(l.i) && !items.some((it) => it.i === l.i)) {
    if (!itemInfo(l.t)) continue;
    const info = itemInfo(l.t), g = new THREE.Group(), m = new THREE.Mesh(AMMO[l.t] ? crateGeos[l.t] : barrelGeos[l.t], voxMat); m.castShadow = true; g.add(m);
    const rg = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.35, 24), new THREE.MeshBasicMaterial({ color: info.col, transparent: true, opacity: 0.85 })); rg.rotation.x = -Math.PI / 2; rg.position.y = 0.04; g.add(rg);
    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: info.col, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending })); g.add(beam);
    const lab = document.createElement('div'); lab.className = 'ilabel'; lab.innerHTML = iconSVG(l.t, info.col); const tx = document.createElement('span'); tx.textContent = info.name; lab.append(tx); lab.style.color = info.col; $('labels').appendChild(lab);
    g.position.set(l.x, 0, l.z); scene.add(g); items.push({ i: l.i, t: l.t, x: l.x, z: l.z, g, ring: rg, lab });
  }
}
function applyItem(s, t) {
  if (!AMMO[t]) return applyBuff(s, t);
  s.ammo = { t, n: 3 };
  const p = new THREE.Vector3(s.x, 1, s.z);
  for (let k = 0; k < 24; k++) P.sparks.add({ p: p.clone().add(new THREE.Vector3(rnd(-2, 2), rnd(0, 2), rnd(-2, 2))), v: new THREE.Vector3(0, rnd(2, 5), 0), t: 0, life: rnd(0.5, 1), color: C(AMMO[t].col) });
  if (s === me) { sfx.buff(); toast(AMMO[t].name + ' ×3', AMMO[t].col); }
}
function bail(s, frac) {   // pump out part of the water already aboard at once (repair buff, boarding win): the HP bar visibly comes back
  const out = (s.water || 0) * frac; if (out <= 0) return;
  s.water -= out; if (s === me) { healAcc += Math.min(out, s.sink) / s.sinkAt; healT = Math.max(healT, 1.2); }
}
function applyBuff(s, t) {
  if (t === 'fix') { s.repairQ += Math.round(130 * s.size); bail(s, 0.5); } else s.buffs[t] = BUFF_T;
  const p = new THREE.Vector3(s.x, 1, s.z);
  for (let k = 0; k < 24; k++) P.sparks.add({ p: p.clone().add(new THREE.Vector3(rnd(-2, 2), rnd(0, 2), rnd(-2, 2))), v: new THREE.Vector3(0, rnd(2, 5), 0), t: 0, life: rnd(0.5, 1), color: C(BUFFS[t].col) });
  if (s === me) { sfx.buff(); toast(BUFFS[t].name, BUFFS[t].col); }
}
function openWater(r, margin) {
  for (let t = 0; t < 60; t++) {
    const x = (r() * 2 - 1) * (world.aw - margin), z = (r() * 2 - 1) * (world.az - margin);
    if (world.isles.every((is) => Math.hypot(is.x - x, is.z - z) > is.r + 4)) return { x, z };
  }
  return { x: 0, z: 0 };
}

// ------------------------------------------------------------------ 宝の奪い合い: three rules (大宝箱 / 金貨集め / 持ち帰り) on a choice of maps
// The host owns the treasure itself (who holds the chest, the coins on the water); every ship's owner keeps its own
// score and sends it with the ship (tg), like kills. Taking the chest goes through the host (a claim op); letting go of
// it, or spilling coins, is the owner's call (it is the owner who decides the hits on its ship).
const TR = { spillLife: 15, hitMax: 4, sinkMax: 12, warn: 3, life: 30, hoard: 3, hotK: 0.6, hookRange: 40, hookCone: 0.6, hookN: 6, pass: 2, knock: 2.2, ramDV: 4, speed: 1.4, noItems: ['kraken', 'thunder'], turn: 1.1, sails: 0.25, flood: 0.15, fix: 6, ramKeep: 0.75, boxes: 4, rate: 1, slow: 0.86, top: 9, regrab: 2.5, safe: 1.5, cap: 12, per: 3, every: 2.4, hitCd: 0.8, hitLoss: 0.2, sinkLoss: 0.5, port: 8, weight: 0.006 };
// 【宝モードの基礎速さ】【旋回】【帆が破れたときの減速（対戦は0.65）】【浸水での減速（対戦は0.4）】【船員が走りながら直す速さ】【体当たりされても残る速さ】【アイテム箱の数（＋1隻ごとに1）】
// 【大宝箱：1秒の得点】【大宝箱を持つ船の速さ】【それより速い船は持つとこの速さまで落ちる】【落とした船が拾い直せない秒数】【奪った直後に落とさない秒数】【金貨の基本数】【1隻ふえるごとの金貨】
// 【金貨が湧く間隔】【被弾でこぼす間隔】【被弾でこぼす割合】【沈没でこぼす割合（持ち帰りは全部）】【港の半径】【金貨1枚の重さ（持ち帰り）】
const TR_RULES = {
  keep: { name: '宝箱キープ', unit: '秒', note: '宝箱をひとつ奪い合う。持っている間だけ得点。撃たれると落とす' },
  coins: { name: '金貨拾い', unit: '枚', note: '海に湧く金貨を拾った数で勝負。撃たれるとこぼす' },
  haul: { name: '金貨運び', unit: '枚', note: '金貨を自分の港（色の輪）に運ぶと得点。積むほど重く、沈むと全部落とす' }
};
// maps: islands [x, z, r, rock] in fractions of the arena (rock 1 keeps its size, 2 grows with the arena), where the
// chest may start, and where coins gather (hot spots); 群島 is a new random layout every match
const TMAPS = (() => {
  const ring = [];
  for (let i = 0; i < 14; i++) if (![0, 4, 7, 11].includes(i)) { const a = i / 14 * Math.PI * 2; ring.push([Math.cos(a) * 0.4, Math.sin(a) * 0.46, 2.1, 2]); }
  const maze = [];
  [-0.64, -0.38, -0.13, 0.13, 0.38, 0.64].forEach((x, i) => [-0.52, -0.2, 0.12, 0.44].forEach((z, j) => { if ((i + j) % 2 === 0) maze.push([x, z + (i % 2 ? 0.08 : 0), 1.9, 2]); }));
  return {
    isle: { name: '黄金の宝島', note: '大きな島のまわりに宝', isles: [[0, 0, 8.5], [-0.62, -0.5, 3.6], [0.62, 0.5, 3.6], [-0.6, 0.5, 2, 1], [0.6, -0.5, 2, 1], [0, -0.66, 2, 1], [0, 0.66, 2, 1]], chest: [[0, -0.48], [0, 0.48], [-0.36, 0], [0.36, 0]], hot: [[0, -0.42], [0, 0.42], [-0.34, 0], [0.34, 0]] },
    twin: { name: '双子の海峡', note: '2つの島の間の海峡', isles: [[-0.46, 0, 7], [0.46, 0, 7], [0, -0.6, 2.1, 1], [0, 0.6, 2.1, 1], [-0.46, -0.64, 2, 1], [0.46, 0.64, 2, 1]], chest: [[0, 0]], hot: [[0, 0], [0, -0.32], [0, 0.32]] },
    atoll: { name: '岩輪の入り江', note: '岩の輪の中の入り江。入口は4つ', isles: ring.concat([[-0.7, -0.66, 3.2], [0.7, 0.66, 3.2], [0.7, -0.66, 2.4, 1], [-0.7, 0.66, 2.4, 1]]), chest: [[0, 0]], hot: [[0, 0], [0, 0]] },
    reef: { name: '暗礁の浅瀬', note: '岩だらけ。弾が通りにくい', isles: maze.concat([[-0.25, -0.02, 3.2], [0.25, 0.02, 3.2]]), chest: [[0, -0.36], [0, 0.36]], hot: [[0, -0.36], [0, 0.36], [-0.5, 0.28], [0.5, -0.28]] },
    wild: { name: '気まぐれ諸島', note: '毎回ちがう島の配置', isles: null, chest: null, hot: null }
  };
})();
const TMAP_KEYS = Object.keys(TMAPS);
let trRule = 'keep', trMap = 'isle';
try { const a = localStorage.getItem('kp-tr'), b = localStorage.getItem('kp-tmap'); if (TR_RULES[a]) trRule = a; if (TMAPS[b] || b === 'random') trMap = b; } catch (e) { /* storage may be off */ }
let matchTr = { r: 'keep', m: 'isle' };   // the treasure match being played (a guest takes the host's)
const trOn = () => matchMode === 'treasure' && (phase === 'play' || phase === 'end');
let chest = null, coins = [], hostCoins = [], coinSeq = 0, nextCoinT = 0, coinWarn = [];   // coinWarn: [{ x, z, t }] where hoards are about to rise (the host also keeps n)   // chest: { h: holder id or '', x, z, e: a number that goes up with every change }
const noGrab = {};
const trOf = (id) => (meta[id] ? meta[id].tg || (meta[id].tg = { s: 0, c: 0 }) : { s: 0, c: 0 });
function trPort(id) { const r0 = roster.find((r) => r.i === id), i = Math.max(0, r0 && r0.tm != null ? roster.findIndex((r) => r.tm === r0.tm) : roster.findIndex((r) => r.i === id)); return world.spawns[i % world.spawns.length]; }   // a team shares its first ship's port
// the chest: a voxel strongbox with iron corners and a gold band and lock, a gold beam, and a ring on the water when it is free
const CHEST_GOLD = C('#ffcf3a');
const chestGeo = (() => {
  const g = new Grid(9, 8, 7);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) for (let z = 0; z < 7; z++) {
    if (y === 6 && (z === 0 || z === 6)) continue; if (y === 7 && (z < 2 || z > 4)) continue;   // a rounded lid
    const edge = (x === 0 || x === 8) + (z === 0 || z === 6 || (y === 6 && (z === 1 || z === 5)) || (y === 7)) + (y === 0) >= 2;
    const band = y === 4 || (x === 4 && y >= 2), lock = x === 4 && z === 0 && (y === 3 || y === 4);
    g.set(x, y, z, lock || band ? 42 : edge ? 41 : (y % 2 ? 40 : 43));
  }
  return meshGrid(g, (id) => (id === 42 ? CHEST_GOLD : worldColor(id)), 0.27, 4.5, 0, 3.5).geo;
})();
const chestG = new THREE.Group();
{
  const m = new THREE.Mesh(chestGeo, voxMat); m.castShadow = true; chestG.add(m);
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ffd23a', transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending })); beam.scale.set(2.2, 1.3, 2.2); chestG.add(beam);
  const rg = new THREE.Mesh(new THREE.RingGeometry(2.1, 2.6, 32), new THREE.MeshBasicMaterial({ color: '#ffd23a', transparent: true, opacity: 0.85, depthWrite: false })); rg.rotation.x = -Math.PI / 2; rg.position.y = 0.06; chestG.add(rg);
  chestG.userData.ring = rg; chestG.visible = false; scene.add(chestG);
}
const coinGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.22, 16);   // lying flat, so the camera above sees the whole face
const coinMat = new THREE.MeshBasicMaterial({ color: '#ffe066', toneMapped: false }), coinRimGeo = new THREE.TorusGeometry(0.95, 0.13, 6, 16), coinRimMat = new THREE.MeshBasicMaterial({ color: '#c88a10', toneMapped: false });
function syncCoins(list) {
  const want = new Set(); for (const l of list) if (!takenIds.includes(l.i)) want.add(l.i);
  for (const c of coins) if (!want.has(c.i)) { if (!c.dead && time - c.born > TR.life - 1.5) splash(new THREE.Vector3(c.x, 0.3, c.z), 6); scene.remove(c.m); c.dead = true; }
  coins = coins.filter((c) => !c.dead);
  if (coins.length === want.size) return;
  const have = new Set(coins.map((c) => c.i));
  for (const l of list) if (want.has(l.i) && !have.has(l.i)) {
    const m = new THREE.Mesh(coinGeo, coinMat); { const rim = new THREE.Mesh(coinRimGeo, coinRimMat); rim.rotation.x = Math.PI / 2; m.add(rim); } m.position.set(l.x, 0.8, l.z); m.scale.setScalar(0.01); scene.add(m);
    coins.push({ i: l.i, x: l.x, z: l.z, m, born: time - (l.a != null ? l.a : l.b != null ? matchT - l.b : 0) });
  }
}
const coinOk = (x, z) => Math.abs(x) < world.aw - 4 && Math.abs(z) < world.az - 4 && islesNear(x, z).every((c) => Math.hypot(c.x - x, c.z - z) > c.r + 2);
function addCoins(x, z, n, spread, minD = 0, age = 0) {   // age: a spilled coin starts part-way to sinking   // host: n coins around x, z (one that would sit on land goes a little further out)
  for (let k = 0; k < n; k++) {
    let px = x, pz = z;
    for (let t = 0; t < 8; t++) { const a = Math.random() * 6.283, d = (minD + spread * Math.random()) * (1 + t * 0.3); px = x + Math.cos(a) * d; pz = z + Math.sin(a) * d; if (coinOk(px, pz)) break; }
    if (!coinOk(px, pz)) { const o = openWater(Math.random, 6); px = o.x; pz = o.z; }
    hostCoins.push({ i: 100000 + ++coinSeq, x: r2(px), z: r2(pz), b: matchT - age });
  }
}
function clusterSpot() {   // where a hoard rises: often at one of the map's hot spots
  const M = TMAPS[matchTr.m], hot = M && M.hot;
  let x, z;
  if (hot && Math.random() < TR.hotK) { const h = hot[(Math.random() * hot.length) | 0]; x = h[0] * world.aw + rnd(-8, 8); z = h[1] * world.az + rnd(-6, 6); }
  else { const o = openWater(Math.random, 8); x = o.x; z = o.z; }
  if (!coinOk(x, z)) { const o = openWater(Math.random, 8); x = o.x; z = o.z; }
  return { x: r2(x), z: r2(z) };
}
function hostCluster(p) {   // a little hoard of 3 to 5 coins
  p = p || clusterSpot();
  addCoins(p.x, p.z, p.n || TR.hoard + ((Math.random() * 3) | 0), 2.8);
}
// the sign of a hoard about to rise: a pulsing gold ring and bubbles on the water
const warnMat = new THREE.MeshBasicMaterial({ color: '#ffd23a', transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false });
const warnMks = [0, 1, 2, 3].map(() => { const m = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 40), warnMat); m.rotation.x = -Math.PI / 2; m.visible = false; m.renderOrder = 20; scene.add(m); return m; });
function drawCoinWarn(dt) {
  const ws = trOn() && phase === 'play' ? coinWarn : [], k = (time * 1.6) % 1;
  warnMat.opacity = 0.75 * (1 - k);
  warnMks.forEach((m, i) => { const w = ws[i]; m.visible = !!w; if (!w) return; m.position.set(w.x, 0.35, w.z); m.scale.setScalar(2 + k * 4);
    if (Math.random() < dt * 14) P.sparks.add({ p: new THREE.Vector3(w.x + rnd(-2.5, 2.5), 0.4, w.z + rnd(-2.5, 2.5)), v: new THREE.Vector3(0, rnd(1.5, 3), 0), t: 0, life: 0.6, color: CHEST_GOLD }); });
}
function trSpot(list) {
  if (list && list.length) { const p = list[(Math.random() * list.length) | 0], x = p[0] * world.aw, z = p[1] * world.az; if (coinOk(x, z)) return { x, z }; }
  return openWater(Math.random, 12);
}
// a change of holder: everyone hears about it
function setChest(nc) {
  const old = chest; chest = nc;
  if (!old || !nc || old.h === nc.h) return;
  const nm = (id) => (meta[id] ? meta[id].name : '?');
  if (nc.h) {
    const s = byId(nc.h);
    if (s) { s.trSafe = time + TR.safe; ring(new THREE.Vector3(s.x, 0, s.z), 18, 4, 1, 0.3); }
    if (me && nc.h === me.id) { banner('宝箱を奪った！', 1.6); sfx.buff(); } else { feed(nm(nc.h) + ' が宝箱を奪った'); if (s) sfx.coin(4); }
  } else if (old.h) {
    splash(new THREE.Vector3(nc.x, 0.5, nc.z), 14, false);
    if (me && old.h === me.id) toast('宝箱を落とした！', '#ff8a7a'); else feed(nm(old.h) + ' が宝箱を落とした');
  }
}
function hostClaim(s, e, far) {
  if (!chest || chest.h || e !== chest.e || noGrab[s.id] > matchT || !s.alive || s.npc) return;
  if (Math.hypot(s.x - chest.x, s.z - chest.z) > (far ? TR.hookRange + 10 : s.half + 7)) return;   // (a remote ship's place here is only close to the real one)
  setChest({ h: s.id, x: chest.x, z: chest.z, e: chest.e + 1 });
}
function hostDropChest(id, x, z) {
  let px = clamp(x, -world.aw + 5, world.aw - 5), pz = clamp(z, -world.az + 5, world.az - 5);
  for (let t = 0; t < 10 && !coinOk(px, pz); t++) { px += rnd(-5, 5); pz += rnd(-5, 5); }
  if (!coinOk(px, pz)) { const o = openWater(Math.random, 8); px = o.x; pz = o.z; }
  noGrab[id] = matchT + TR.regrab;
  setChest({ h: '', x: r2(px), z: r2(pz), e: chest.e + 1 });
}
// my ship (or a CPU I sail) lets go: the chest falls astern, or some of the coins aboard spill around it
function trDrop(s, sink) {
  if (!trOn() || s.npc || !s.own) return;
  if (matchTr.r === 'keep') {
    if (!chest || chest.h !== s.id || s.trLostE === chest.e) return;
    if (!sink && s.trSafe > time) return;
    if (!sink && s.size >= 1.1 && s.trHold !== chest.e) { s.trHold = chest.e; if (s === me) toast('大きな船体で宝箱を守った！ 次は落とす', '#ffd23a'); return; }   // a big hull keeps the chest through the first hit
    s.trLostE = chest.e;
    const f = s.fwd(), x = s.x - f.x * (s.half + 3), z = s.z - f.z * (s.half + 3);
    if (isHost) hostDropChest(s.id, x, z); else pushOp(s, ['tx', r2(x), r2(z)]);
    return;
  }
  const t = trOf(s.id); if (t.c <= 0) return;
  const n = sink ? (matchTr.r === 'haul' ? t.c : Math.min(TR.sinkMax, Math.ceil(t.c * TR.sinkLoss))) : Math.min(t.c, TR.hitMax, Math.max(1, Math.round(t.c * TR.hitLoss)));   // 金貨拾い: a big pile only loses so much at once
  t.c -= n; if (matchTr.r === 'coins') t.s = t.c;
  if (isHost) addCoins(s.x, s.z, n, 4, s.half + 1.5, TR.life - TR.spillLife); else pushOp(s, ['cd', n, r2(s.x), r2(s.z)]);
  if (s === me && !sink) toast('金貨を' + n + '枚こぼした！', '#ff8a7a');
}
const trWorth = (o) => !trOn() || (matchTr.r === 'keep' ? !!(chest && chest.h === o.id) : matchTr.r === 'haul' ? trOf(o.id).c >= 3 : trOf(o.id).s >= 5);   // worth a ram: it carries treasure that would spill
function trHit(s, by) {   // my ship was struck by another ship's shot or bow
  if (!trOn() || !by || by === s.id || s.trHitT > time) return;
  const b = byId(by); if (b && ally(s, b)) return;
  if (s.charm > 0 && (matchTr.r !== 'keep' || (chest && chest.h === s.id)) && (matchTr.r === 'keep' || trOf(s.id).c > 0) && charmed(s)) return;   // the charm keeps the treasure aboard once
  s.trHitT = time + TR.hitCd; trDrop(s, false);
}
// treasure ranking for the race items (who is "ahead"): by score; in 大宝箱 the holder counts as ahead of everyone
function trRank() {
  const ids = Object.keys(meta).filter((id) => !meta[id].npc), h = matchTr.r === 'keep' && chest ? chest.h : '';
  return ids.sort((a, b) => (b === h) - (a === h) || trOf(b).s - trOf(a).s);
}
function aheadIds(s) {   // the foes ranked above this ship, nearest place first... reversed: the leader first
  const rk = trRank(), i = rk.indexOf(s.id);
  return rk.slice(0, Math.max(0, i)).filter((id) => { const o = byId(id); return o && o.alive && !o.npc && !ally(s, o); });
}
function trBoxes() {   // race item crates on the treasure map: the same places on every device (from the match seed)
  if (!boxGeo) { const gold = C('#ffd23a'); boxGeo = meshGrid(buildCrate(), (id) => (id === 42 ? gold : worldColor(id)), 0.22, 4, 0, 4).geo; const red = C('#d83a2a'); mineGeo = meshGrid(buildBarrel(), (id) => (id === 42 ? red : worldColor(id)), 0.2, 4, 0, 4).geo; }
  const r = rng((world.seed ^ 0x5eed) >>> 0), n = TR.boxes + roster.length, pts = [];
  for (let t = 0; t < 400 && pts.length < n; t++) {
    const x = (r() * 2 - 1) * (world.aw - 8), z = (r() * 2 - 1) * (world.az - 7);
    if (!coinOk(x, z) || islesNear(x, z).some((c) => Math.hypot(c.x - x, c.z - z) < c.r + 4)) continue;
    if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 16) || world.spawns.some((p) => Math.hypot(p.x - x, p.z - z) < 10)) continue;
    pts.push({ x, z });
  }
  rboxes = pts.map((b, i) => { const m = new THREE.Mesh(boxGeo, voxMat); m.position.set(b.x, 0.2, b.z); m.castShadow = true; scene.add(m); world.meshes.push(m); return { x: b.x, z: b.z, m, back: 0, i }; });
}
function trSpeed(s) {
  if (!trOn()) return 1;
  if (matchTr.r === 'keep') return chest && chest.h === s.id ? TR.slow * Math.min(1, TR.top / s.st.speed) : 1;   // a heavy chest: a fast hull loses more of its edge
  if (matchTr.r === 'haul') { const c = trOf(s.id).c; return (1 - Math.min(0.18, c * TR.weight)) * (c > 0 ? Math.min(1, (TR.top + 1) / s.st.speed) : 1); }   // a loaded hull: the fastest lose a little of their edge
  return 1;
}
function trSetup() {   // at the start of a match (after the ships are placed)
  trClear();
  if (!trOn()) return;
  const M = TMAPS[matchTr.m];
  trBoxes();
  if (isHost && matchTr.r === 'keep') { const sp = trSpot(M && M.chest); chest = { h: '', x: r2(sp.x), z: r2(sp.z), e: 1 }; }
  if (isHost && matchTr.r !== 'keep') { for (let k = 0; k < 4; k++) hostCluster(); nextCoinT = 3; }
  if (matchTr.r === 'haul') roster.forEach((r, i) => {   // each captain's port (a team's one shared port): a ring in the crew's colour with a flag
    if (r.tm != null && roster.findIndex((q) => q.tm === r.tm) !== i) return;
    const p = world.spawns[i % world.spawns.length], col = CREWS[r.c] ? CREWS[r.c].css : '#ffffff', g = new THREE.Group();
    const rg = new THREE.Mesh(new THREE.RingGeometry(TR.port - 0.6, TR.port, 40), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.7, depthWrite: false })); rg.rotation.x = -Math.PI / 2; rg.position.y = 0.05; g.add(rg);
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.25, 7, 0.25), toon('#4a3020')); pole.position.set(TR.port - 0.3, 3.5, 0); g.add(pole);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.6, 0.12), toon(col)); flag.position.set(TR.port + 1, 6.1, 0); g.add(flag);
    g.position.set(p.x, 0, p.z); scene.add(g); world.meshes.push(g);
  });
}
function trClear() {
  for (const c of coins) scene.remove(c.m); coins = []; hostCoins = []; chest = null; coinSeq = 0; nextCoinT = 0; coinWarn = []; chestG.visible = false;
  for (const k in noGrab) delete noGrab[k];
}
function updateTreasure(dt) {
  if (!trOn()) { if (chestG.visible) chestG.visible = false; return; }
  const R = matchTr.r, play = phase === 'play' && holdT <= 0;
  if (isHost && play) {
    if (R !== 'keep') {
      const cap = TR.cap + TR.per * ships.filter((s) => !s.npc).length;
      for (const w of coinWarn) if (matchT >= w.t) hostCluster(w);
      coinWarn = coinWarn.filter((w) => matchT < w.t);
      if (matchT >= nextCoinT && hostCoins.length + coinWarn.length * 4 < cap && coinWarn.length < 4) { nextCoinT = matchT + TR.every * rnd(0.7, 1.3); coinWarn.push(Object.assign(clusterSpot(), { t: matchT + TR.warn, n: TR.hoard + ((Math.random() * 3) | 0) })); }
      hostCoins = hostCoins.filter((c) => matchT - c.b < TR.life);   // an old coin sinks
    } else if (chest && chest.h) {
      const hs = byId(chest.h);
      if (hs) { chest.x = r2(hs.x); chest.z = r2(hs.z); } else hostDropChest(chest.h, chest.x, chest.z);   // the holder left the match
    }
  }
  updateItemFx(dt); drawCoinWarn(dt);
  if (isHost) { hostCoins = hostCoins.filter((c) => !claimed.has(c.i)); syncCoins(hostCoins); }
  if (play) for (const s of ships) {
    if (!s.own || !s.alive || s.npc) continue;
    const t = trOf(s.id);
    if (R === 'keep' && chest) {
      if (chest.h === s.id) { if (s.trLostE !== chest.e) t.s += TR.rate * dt; }
      else if (!chest.h && !(noGrab[s.id] > matchT) && s.axisDist(chest.x, chest.z) < s.rad + 2) {
        if (isHost) hostClaim(s, chest.e); else if (!(s.trClaimT > time)) { s.trClaimT = time + 0.4; pushOp(s, ['tc', chest.e]); }
      }
      continue;
    }
    for (const c of coins) if (!c.dead && time - c.born > 0.6 && s.axisDist(c.x, c.z) < s.rad + 1.5) {
      takeCoin(s, c); if (s === me) { sfx.coin(); popText(new THREE.Vector3(c.x, 2.4, c.z), '+1', '#ffd23a'); }
    }
    if (R === 'haul' && t.c > 0) {
      const p = trPort(s.id);
      if (Math.hypot(s.x - p.x, s.z - p.z) < TR.port + 1) {
        const n = t.c; t.s += n; t.c = 0; s.trHome = 0;
        if (s === me) { banner(n + '枚 持ち帰り！', 1.6); sfx.coin(5); setTimeout(() => sfx.buff(), 120); burstConfetti(8 + Math.min(20, n)); } else if (n >= 3) feed((meta[s.id] ? meta[s.id].name : '?') + ' が ' + n + '枚 持ち帰った');
        ring(new THREE.Vector3(p.x, 0, p.z), 20, TR.port, 1, 0.4);
      }
    }
  }
  coins = coins.filter((c) => !c.dead);
  for (const c of coins) { const age = time - c.born, a = Math.min(1, age / 0.35), old = age - (TR.life - 4); c.m.scale.setScalar(a < 1 ? a * (1.3 - 0.3 * a) : 1); c.m.visible = old < 0 || Math.sin(time * (10 + old * 4)) > -0.3; c.m.position.y = 0.8 + Math.sin(time * 3 + c.i) * 0.15 - Math.max(0, old) * 0.15; c.m.rotation.x = Math.sin(time * 2.2 + c.i) * 0.6; c.m.rotation.z = Math.cos(time * 1.7 + c.i) * 0.4; }
  if (coins.length && Math.random() < dt * 4) { const c = coins[(Math.random() * coins.length) | 0]; P.sparks.add({ p: new THREE.Vector3(c.x + rnd(-0.6, 0.6), 1.2, c.z + rnd(-0.6, 0.6)), v: new THREE.Vector3(0, rnd(1, 2), 0), t: 0, life: 0.5, color: CHEST_GOLD }); }
  if (R === 'keep' && chest) {
    const hs = chest.h ? byId(chest.h) : null;
    chestG.visible = true; chestG.userData.ring.visible = !hs;
    if (hs) { chestG.position.set(hs.x, deckY(hs) + 2.6 + Math.sin(time * 4) * 0.15, hs.z); chestG.rotation.y = hs.h; }
    else { chestG.position.set(chest.x, 0.15 + Math.sin(time * 2) * 0.12, chest.z); chestG.rotation.y += dt * 0.7; chestG.userData.ring.scale.setScalar(1 + Math.sin(time * 4) * 0.1); }
    if (Math.random() < dt * 6) P.sparks.add({ p: chestG.position.clone().add(new THREE.Vector3(rnd(-1.2, 1.2), rnd(0.5, 2), rnd(-1.2, 1.2))), v: new THREE.Vector3(0, rnd(1, 3), 0), t: 0, life: rnd(0.4, 0.8), color: CHEST_GOLD });
  } else if (chestG.visible) chestG.visible = false;
}
// the CPUs: where to sail for the treasure (null: leave it to the battle logic, which then hunts the preferred foe)
function trBias(s, x) {
  if (!trOn()) return 1;
  if (matchTr.r === 'keep') return chest && chest.h === x.id ? 0.3 : 1;
  return 1 / (1 + 0.08 * trOf(x.id).c);
}
function takeCoin(s, c) {   // my ship (or my CPU) takes a coin: gone here at once, and the host hears of it
  const t = trOf(s.id);
  c.dead = true; scene.remove(c.m); takenIds.push(c.i); if (takenIds.length > 40) takenIds.shift(); claimed.add(c.i);
  t.c++; if (matchTr.r === 'coins') t.s = t.c;
}
// 鉤縄 in treasure: it fishes treasure instead of slowing a ship. Coins ahead are reeled in (up to TR.hookN); in
// 宝箱キープ a chest afloat ahead is caught from afar; failing that, a treasure-laden foe ahead is snagged and spills it.
// dry: only say whether it would catch anything (for the CPUs)
function trHook(s, dry, LG) {
  const R = matchTr.r, cone = (x, z) => { const d = Math.hypot(x - s.x, z - s.z); return d < TR.hookRange && Math.abs(wrap(Math.atan2(-(z - s.z), x - s.x) - s.h)) < TR.hookCone ? d : -1; };
  let got = null;
  if (R === 'keep') { if (chest && !chest.h && !(noGrab[s.id] > matchT) && cone(chest.x, chest.z) >= 0) got = 'chest'; }
  else { const n = coins.filter((c) => !c.dead && cone(c.x, c.z) >= 0).length; if (n) got = 'coins'; }
  let foe = null;
  if (!got) { let bd = 1e9; for (const o of ships) { if (!foeOk(s, o) || !trWorth(o)) continue; const d = cone(o.x, o.z); if (d >= 0 && d < bd) { bd = d; foe = o; } } if (foe) got = 'foe'; }
  if (dry) return got;
  s.mb = Math.max(s.mb || 0, 0.6); s.mbK = 1.2;
  if (s === me) sfx.special();
  const line = (x, z) => { for (let k = 1; k <= 6; k++) sparksAt(new THREE.Vector3(s.x + (x - s.x) * k / 6, 1.2, s.z + (z - s.z) * k / 6), 3); };
  if (got === 'chest') {
    line(chest.x, chest.z);
    if (isHost) hostClaim(s, chest.e, true); else pushOp(s, ['tc', chest.e, 1]);
    if (s === me) toast('鉤縄で宝箱を引き寄せた！', '#e7c27a');
  } else if (got === 'coins') {
    const list = coins.filter((c) => !c.dead && cone(c.x, c.z) >= 0).sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z)).slice(0, TR.hookN);
    for (const c of list) { line(c.x, c.z); takeCoin(s, c); }
    if (s === me) { sfx.coin(list.length); popText(new THREE.Vector3(s.x, 3, s.z), '+' + list.length, '#ffd23a'); toast('鉤縄で金貨を' + list.length + '枚 引き寄せた！', '#e7c27a'); }
  } else if (got === 'foe') {
    if (LG) LG.tg = [foe.id]; addRope(s.id, foe.id); pushOp(s, ['g', foe.id]); if (foe.own) hookHit(foe, s);
    if (s === me) toast('鉤縄で ' + (meta[foe.id] ? meta[foe.id].name : '相手') + ' の宝を引っかけた！', '#e7c27a');
  } else if (s === me) toast('鉤縄は空振り（前に宝がない）', '#e7c27a');
  return got;
}
function trGoal(s, foe, fd) {
  s.trGo = false; s.trRun = false; s.trSlow = false;
  if (s.npc) return null;
  const R = matchTr.r, t = trOf(s.id);
  if (s.ritems.length < RITEM_MAX && !(chest && chest.h === s.id)) for (const b of rboxes) {   // an item crate close and roughly ahead: take it on the way
    if (b.back > 0) continue; const d = Math.hypot(b.x - s.x, b.z - s.z);
    if (d < 20 && Math.abs(wrap(Math.atan2(-(b.z - s.z), b.x - s.x) - s.h)) < 0.7) { s.trGo = true; return { x: b.x, z: b.z }; }
  }
  if (R === 'keep') {
    if (!chest) return null;
    if (chest.h === s.id) {   // run: away from the foes nearby, drawn back toward the middle so it does not pin itself in a corner
      let ax = -s.x / world.aw * 0.05, az = -s.z / world.az * 0.05;
      for (const o of ships) if (o !== s && o.alive && !o.npc && !ally(s, o)) { const d = Math.max(1, Math.hypot(o.x - s.x, o.z - s.z)); if (d < 45) { const w = 1 / Math.max(6, d); ax += (s.x - o.x) / d * w; az += (s.z - o.z) / d * w; } }
      const L = Math.hypot(ax, az) || 1; s.trGo = true; s.trRun = fd < 22;
      return { x: s.x + ax / L * 20, z: s.z + az / L * 20 };
    }
    if (!chest.h) { const d = Math.hypot(chest.x - s.x, chest.z - s.z); s.trGo = true; s.trRun = d > 25; return { x: chest.x, z: chest.z }; }
    const hs = byId(chest.h);
    if (hs && !ally(s, hs)) { const d = Math.hypot(hs.x - s.x, hs.z - s.z); if (d > rangeOf(s) * 0.9 || trWorth(hs) && s.bst > 0.6 && d < 22) { s.trGo = true; s.trRun = d > 24; const f = hs.fwd(), k = clamp(d / (Math.abs(s.v) + 6), 0.5, 2.5); return { x: hs.x + f.x * hs.v * k, z: hs.z + f.z * hs.v * k }; } }   // aim where the holder will be when we get there
    return null;
  }
  if (R === 'haul' && t.c > 0) {
    if (!s.trHome) s.trHome = 5 + ((Math.random() * 9) | 0);   // how much each CPU dares to carry before it heads home
    const p = trPort(s.id), dp = Math.hypot(p.x - s.x, p.z - s.z);
    if (t.c >= s.trHome || MATCH_TIME - matchT < dp / 9 + 6 || (s.hp() < 0.35 && t.c >= 2) || (dp < 30 && t.c >= 3) || (foe && fd < 20 && t.c >= 5)) { s.trGo = true; s.trRun = dp > 25; return { x: p.x, z: p.z }; }
  }
  // the cheapest coin to reach: near, and ahead (one abeam and close is inside the turning circle: a slow-turning hull
  // would only circle it); the coin already chosen is kept unless another is clearly better, so the helm does not dither
  let best = null, bd = 1e9; const tc = 9 / (s.st.turn || 1);
  for (const c of coins) { if (c.dead) continue; const a = Math.abs(wrap(Math.atan2(-(c.z - s.z), c.x - s.x) - s.h)), dist = Math.hypot(c.x - s.x, c.z - s.z); let d = dist * (1 + a * 0.2) + a * tc * (c.i === s.trCoin ? 0.5 : 1) - (c.i === s.trCoin ? 4 : 0);
    let n = 0; for (const q of coins) if (q !== c && !q.dead && Math.abs(q.x - c.x) < 7 && Math.abs(q.z - c.z) < 7) n++; d -= Math.min(4, n) * 3.5;   // a hoard is worth the trip
    for (const o of ships) if (o !== s && o.alive && !o.npc && Math.hypot(o.x - c.x, o.z - c.z) < dist * 0.5 - 3) { d += 30; break; }   // someone is nearly on it: look elsewhere
    if (time - c.born > TR.life - dist / 10 - 1) continue;   // it will sink before we get there
    if (d < bd) { bd = d; best = c; } }
  s.trCoin = best ? best.i : 0;
  if (foe && fd < rangeOf(s) * 0.75 && s.hp() > 0.4 && trOf(foe.id).c >= 6 && bd > 18) return null;   // a rich foe in range and no coin close: shoot it so it spills
  { let cw = null, dw = 70; for (const w of coinWarn) { const d = Math.hypot(w.x - s.x, w.z - s.z); if (d < dw) { dw = d; cw = w; } }
    if (cw && (!best || bd > dw - 8)) { s.trGo = true; s.trRun = dw > 30; return { x: cw.x, z: cw.z }; } }   // a hoard is about to rise there
  if (best) {
    s.trGo = true; s.trRun = bd > 35;
    // a coin inside the turning circle would be orbited for ever: ease off so the hull turns tighter
    const R = Math.max(2.5, Math.abs(s.v) / (s.st.turn * 1.2)), rv = s.right(), side = (best.x - s.x) * rv.x + (best.z - s.z) * rv.z >= 0 ? 1 : -1;
    s.trSlow = Math.hypot(best.x - (s.x + rv.x * side * R), best.z - (s.z + rv.z * side * R)) < R * 1.05;
    return { x: best.x, z: best.z };
  }
  return null;
}
// HUD: what to do now, and an arrow on the water toward it
function trHud() {
  const el = $('trhud');
  if (!trOn() || !me || phase !== 'play') { setHidden(el, true); if (trOn()) raceArrow.visible = false; return; }
  const R = matchTr.r, t = trOf(me.id); let txt = '', col = '#fff0b8', tx = null, tz = null;
  if (R === 'keep' && chest) {
    const hs = chest.h ? byId(chest.h) : null;
    if (chest.h === me.id) { txt = '宝箱を持っている！ 逃げ切れ'; col = '#ffd23a'; }
    else if (hs) { txt = (meta[chest.h] ? meta[chest.h].name : '?') + ' が宝箱を持っている'; col = CREWS[hs.crew].css; tx = hs.x; tz = hs.z; }
    else { txt = '宝箱を奪え！'; tx = chest.x; tz = chest.z; }
  } else if (R !== 'keep') {
    let best = null, bd = 1e9; for (const c of coins) { const d = Math.hypot(c.x - me.x, c.z - me.z); if (d < bd) { bd = d; best = c; } }
    if (best && bd > 22) { tx = best.x; tz = best.z; }
    if (R === 'coins') txt = '金貨 ' + t.c + '枚';
    else if (t.c > 0) { txt = '積荷 ' + t.c + '枚 → 港へ'; col = '#ffd23a'; const p = trPort(me.id); tx = p.x; tz = p.z; }
    else txt = '金貨を集めて港へ';
  }
  setHidden(el, false); setText(el, txt); if (el.style.color !== col) el.style.color = col;
  const dx = tx == null ? 0 : tx - me.x, dz = tx == null ? 0 : tz - me.z, dd = Math.hypot(dx, dz);
  raceArrow.visible = me.alive && phase === 'play' && tx != null && dd > 12;
  if (raceArrow.visible) { const r = me.half + 4.5; raceArrow.material.color.set('#ffd23a'); raceArrow.position.set(me.x + dx / dd * r, 0.2, me.z + dz / dd * r); raceArrow.rotation.set(-Math.PI / 2, Math.atan2(-dx, -dz), 0); }
}
function tmapThumb(k) {   // a little map for the card: the arena, its islands and rocks
  const cv = document.createElement('canvas'), W = 96, H = 54; cv.width = W; cv.height = H; const g = cv.getContext('2d'), M = TMAPS[k];
  g.fillStyle = '#1d4f78'; g.fillRect(0, 0, W, H);
  if (!M || !M.isles) { g.fillStyle = '#e8d9a8'; g.font = 'bold 34px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', W / 2, H / 2 + 2); return cv; }
  const aw = 46, az = 30, sc = Math.min((W - 6) / (2 * aw), (H - 6) / (2 * az)), X = (x) => W / 2 + x * aw * sc, Z = (z) => H / 2 + z * az * sc;
  for (const [x, z, r, rock] of M.isles) { g.fillStyle = rock ? '#9a9aa6' : '#e2c886'; g.beginPath(); g.arc(X(x), Z(z), Math.max(1.5, r * sc), 0, 6.29); g.fill(); if (!rock) { g.fillStyle = '#4f9a3c'; g.beginPath(); g.arc(X(x), Z(z), r * sc * 0.6, 0, 6.29); g.fill(); } }
  g.fillStyle = '#ffd23a'; for (const [x, z] of M.chest || []) g.fillRect(X(x) - 2, Z(z) - 2, 4, 4);
  return cv;
}

// ------------------------------------------------------------------ the sea's threats: kraken, whirlpool, storm (scheduled by the host)
let ev = null, nextEvT = 35, evSeq = 0, evBag = [];
const bolts = new Map();
const EV_NAMES = { kraken: 'クラーケン出現！', whirl: '大渦が発生！', storm: '嵐と雷が来る！', navy: '海軍の巡視艦が来た！' };
const tentGrid = buildTentacle(), VT = 0.2;
const tentGeo = meshGrid(tentGrid.g, worldColor, VT, tentGrid.ox, 0, tentGrid.oz).geo;
const tentacles = new Map();   // strike time -> object
let seenEv = 0;
function evActive(t) { return ev && ev.t === t && matchT >= ev.s && matchT < ev.s + ev.d; }
function evRamp() { if (!ev) return 0; const a = clamp((matchT - ev.s) / 2.5, 0, 1), b = clamp((ev.s + ev.d - matchT) / 2.5, 0, 1); return Math.min(a, b); }
function hostEvents(dt) {
  if (matchT >= nextEvT && matchT < MATCH_TIME - 15 && (!ev || matchT > ev.s + ev.d)) {
    // every match deals all four threats once, in a shuffled order; only if time is left over does one repeat
    const r = Math.random, kinds = ['kraken', 'whirl', 'storm', 'navy'].filter((k) => !ev || k !== ev.t), t = evBag.length ? evBag.shift() : kinds[(r() * kinds.length) | 0];
    const pos = openWater(r, 14);
    ev = { i: ++evSeq, t, x: r2(pos.x), z: r2(pos.z), s: r2(matchT + 1), d: t === 'storm' ? 28 : t === 'whirl' ? 20 : t === 'navy' ? 34 : 22, w: r2(r() * 6.28), k: [] };
    if (t === 'navy') spawnNavy();
    nextEvT = matchT + 1 + ev.d + 10 + r() * 4;
  }
  if (ev && ev.t === 'navy' && matchT > ev.s + ev.d) for (const s of ships.slice()) if (s.npc) removeShip(s, true);
  if (evActive('storm') && matchT > ev.s + 3) {
    const last = ev.k.length ? ev.k[ev.k.length - 1][2] : 0;
    if (matchT > last - 1.0) {
      const alive = ships.filter((s) => s.alive && s.shield <= 0);
      if (alive.length) { const s = alive[(Math.random() * alive.length) | 0], lead = s.fwd().multiplyScalar(s.v * 1.3); ev.k.push([r2(s.x + lead.x + rnd(-1.5, 1.5)), r2(s.z + lead.z + rnd(-1.5, 1.5)), r2(matchT + 1.4 + Math.random())]); if (ev.k.length > 4) ev.k.shift(); }
    }
  }
  if (evActive('kraken') && matchT > ev.s + 1.5) {
    const last = ev.k.length ? ev.k[ev.k.length - 1][2] : 0;
    if (matchT > last - 0.6) {
      const alive = ships.filter((s) => s.alive && s.shield <= 0);
      if (alive.length) {
        const s = alive[(Math.random() * alive.length) | 0], lead = s.fwd().multiplyScalar(s.v * 1.6);
        ev.k.push([r2(s.x + lead.x + rnd(-1.2, 1.2)), r2(s.z + lead.z + rnd(-1.2, 1.2)), r2(matchT + 2.4)]);
        if (ev.k.length > 4) ev.k.shift();
      }
    }
  }
}
function updateEvents(dt) {
  if (ev && ev.i !== seenEv && matchT >= ev.s - 0.5) {
    seenEv = ev.i; banner(EV_NAMES[ev.t]);
    if (ev.t === 'kraken') sfx.roar(1); else if (ev.t === 'whirl') sfx.whirl(); else if (ev.t === 'navy') sfx.horn(); else sfx.thunder();
    sfx.sting(ev.t);
  }
  // storm
  const storm = evActive('storm') ? evRamp() : raceOn() ? Math.max(raceStorm ? (theme.storm ? 0.75 : 0.5) : 0, theme.storm || 0) : 0;
  seaU.uStorm.value += (storm - seaU.uStorm.value) * Math.min(1, dt * 2); post.uniforms.uStorm.value = seaU.uStorm.value;
  const st = seaU.uStorm.value;
  sun.intensity = 2.6 * LIGHT.sun * (1 - st * 0.6); hemi.intensity = 1.15 * LIGHT.hemi * (1 - st * 0.35);
  if (st > 0.3) {
    for (let k = 0; k < 10 * st; k++) P.rain.add({ p: new THREE.Vector3(camT.x + rnd(-30, 30), rnd(8, 14), camT.z + rnd(-22, 22)), v: new THREE.Vector3(Math.cos(ev ? ev.w : 0) * 3, -22, -Math.sin(ev ? ev.w : 0) * 3), t: 0 });
    if (Math.random() < dt * 0.12 * st) { flashT = 0.25; setTimeout(() => sfx.thunder(), 300 + Math.random() * 700); }
  }
  // whirlpool
  const w = evActive('whirl') ? evRamp() : 0;
  if (ev && ev.t === 'whirl') seaU.uWhirl.value.set(ev.x, ev.z, 9, w); else seaU.uWhirl.value.w = 0;
  if (w > 0.05) {
    for (let k = 0; k < 2; k++) { const a = Math.random() * 6.28, d = rnd(2, 9); P.foam.add({ p: new THREE.Vector3(ev.x + Math.cos(a) * d, 0.03, ev.z + Math.sin(a) * d), v: new THREE.Vector3(-Math.sin(a) * 4 - Math.cos(a), 0, Math.cos(a) * 4 - Math.sin(a)), t: 0, life: 0.9, s: 0.25 }); }
    for (const s of ships) if (s.own && s.alive) {
      const dx = ev.x - s.x, dz = ev.z - s.z, d = Math.hypot(dx, dz) || 0.01;
      if (d < 16) {
        const k = w * (1 - d / 16);
        s.x += (dx / d * 3.2 + -dz / d * 4.5) * k * dt; s.z += (dz / d * 3.2 + dx / d * 4.5) * k * dt; s.h = wrap(s.h + k * 0.6 * dt);
        if (d < 3 && s.shield <= 0) { s.whirlT -= dt; if (s.whirlT <= 0) { s.whirlT = 0.9; ownHit(s, Math.floor(s.L / 2 + rnd(-8, 8)), s.WL - 1, Math.round(s.CZ + rnd(-3, 3)), 2.2, 'whirl', new THREE.Vector3(0, 0, 1)); } }
      }
    }
  }
  // lightning: a charge gathers over the target, then the bolt; anything under it loses its mast
  if (ev && ev.t === 'storm') for (const k of ev.k) {
    const key = 'L' + k[2]; if (bolts.has(key) || matchT > k[2] + 1) continue;
    bolts.set(key, { x: k[0], z: k[1], at: k[2], hit: false, t: 0, warned: false });
  }
  for (const [key, b] of bolts) {
    const u = matchT - b.at;
    if (u < 0) {
      if (u > -1.3) { b.t -= dt; if (b.t <= 0) { b.t = 0.08; P.sparks.add({ p: new THREE.Vector3(b.x + rnd(-1.5, 1.5), rnd(0, 0.5), b.z + rnd(-1.5, 1.5)), v: new THREE.Vector3(0, rnd(4, 8), 0), t: 0, life: 0.5, color: C('#d8ecff') }); if (Math.random() < 0.3) ring(new THREE.Vector3(b.x, 0, b.z), 10, 2.6, 0.5, 0.2); } }
      if (!b.warned && u > -1.3) { b.warned = true; if (hearVol(new THREE.Vector3(b.x, 0, b.z)) > 0.5) sfx.charge(); }
    } else if (!b.hit) {
      b.hit = true; const top = new THREE.Vector3(b.x + rnd(-3, 3), 26, b.z + rnd(-3, 3)); let prev = top.clone();
      for (let k = 1; k <= 9; k++) {
        const q = new THREE.Vector3().lerpVectors(top, new THREE.Vector3(b.x, 0.3, b.z), k / 9); if (k < 9) { q.x += rnd(-1.4, 1.4); q.z += rnd(-1.4, 1.4); }
        for (let j = 0; j < 7; j++) P.fire.add({ p: new THREE.Vector3().lerpVectors(prev, q, j / 7), v: new THREE.Vector3(), t: 0, life: rnd(0.18, 0.3), s: 0.42, color: j % 3 ? C('#ffffff') : C('#bfe2ff') });
        prev = q;
      }
      const p = new THREE.Vector3(b.x, 0, b.z); flashT = 0.28; splash(p, 20, true); sparksAt(new THREE.Vector3(b.x, 1, b.z), 24); sfx.zap(hearVol(p)); shake = Math.max(shake, 0.5 * hearVol(p));
      for (const s of ships) if (s.own && s.alive && s.shield <= 0 && s.axisDist(b.x, b.z) < s.rad + 1.8) {
        const lp = s.local(new THREE.Vector3(b.x, 0, b.z)); const [vx, , vz] = s.toVox(lp);
        ownHit(s, clamp(vx, 0, s.L - 1), Math.min(s.b.H - 4, s.b.deck + 22), clamp(vz, 0, s.W - 1), 3.2, 'storm', new THREE.Vector3(0, -1, 0), 0);
        s.debuff.burn = Math.max(s.debuff.burn, 3); if (s === me) toast('落雷', '#bfe2ff');
      }
    }
    if (u > 1.5) bolts.delete(key);
  }
  // kraken tentacles
  if (ev && ev.t === 'kraken') for (const k of ev.k) if (!tentacles.has(k[2]) && matchT < k[2] + 3) {
    const a = hash3(Math.round(k[2] * 100), 3, 7) * Math.PI * 2, dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const base = new THREE.Vector3(k[0], 0, k[1]).addScaledVector(dir, -0.78 * tentGrid.g.sy * VT);
    const holder = new THREE.Group(); holder.position.copy(base); const m = new THREE.Mesh(tentGeo, voxMat); m.castShadow = true; holder.add(m); scene.add(holder);
    tentacles.set(k[2], { at: k[2], x: k[0], z: k[1], dir, axis: new THREE.Vector3(0, 1, 0).cross(dir).normalize(), holder, m, hit: false, warnT: 0 });
  }
  for (const [key, t] of tentacles) {
    const u = matchT - t.at; let ang = -1.4, y = -8;
    if (u < -1.4) { t.warnT -= dt; if (t.warnT <= 0) { t.warnT = 0.25; ring(new THREE.Vector3(t.x, 0, t.z), 12, 2.5, 0.7, 0.25); P.drops.add({ p: new THREE.Vector3(t.x + rnd(-1, 1), 0.05, t.z + rnd(-1, 1)), v: new THREE.Vector3(0, rnd(1, 3), 0), t: 0 }); } }
    else if (u < -0.6) { const k = (u + 1.4) / 0.8; ang = -1.4 + k * 1.4; y = -8 + k * 8; if (k < 0.1) splash(t.holder.position, 10, true); }
    else if (u < -0.25) { ang = Math.sin((u + 0.6) * 18) * 0.08; y = 0; }
    else if (u < 0) { const k = (u + 0.25) / 0.25; ang = k * k * 1.62; y = 0; }
    else if (u < 1.1) { ang = 1.62; y = 0; }
    else { ang = 1.62; y = -(u - 1.1) * 7; }
    t.holder.position.y = y; t.holder.quaternion.setFromAxisAngle(t.axis, ang);
    if (u >= 0 && !t.hit) {
      t.hit = true; const p = new THREE.Vector3(t.x, 0, t.z);
      splash(p, 30, true); smokeAt(p, 4); shake = Math.max(shake, 0.6 * hearVol(p)); sfx.slam(hearVol(p));
      for (const s of ships) if (s.own && s.alive && s.shield <= 0 && s.axisDist(t.x, t.z) < s.rad + 2.2) {
        const lp = s.local(new THREE.Vector3(t.x, (s.b.deck - s.WL) * V, t.z)); const [vx, vy, vz] = s.toVox(lp);
        ownHit(s, clamp(vx, 0, s.L - 1), vy, clamp(vz, 0, s.W - 1), 3.8, 'kraken', new THREE.Vector3(0, 0, 1));
        if (s === me) toast('クラーケン', '#c79bff');
      }
    }
    if (u > 2.4) { scene.remove(t.holder); tentacles.delete(key); }
  }
}

// ------------------------------------------------------------------ boarding: side by side and slow -> grapple, mash to win
function pairOk(s, o) { return !raceOn() && !trOn() && o !== s && o.alive && !o.stale && !ally(s, o) && !(s.boardCd[o.id] > matchT); }
const boardMult = (s) => (s.st.board || 1) * (s.board && s.board.init ? 1.2 : 1);
const BOARD_T = 2.6;   // seconds of mashing in a boarding fight
const BOARD_REST = 5;   // seconds after any boarding before that ship can be grappled again (stops chain boardings in a crowd)
const boardRested = (x) => matchT - (x.boardEndT ?? -99) >= BOARD_REST;
function trackBoard(x) {   // when did this ship's last boarding end? (local ships: s.board; remote ships: their synced state)
  const inB = x.own ? !!x.board : !!(x.netBoard && x.netBoard.length === 2);
  if (x.wasB && !inB) x.boardEndT = matchT; x.wasB = inB;
}
function checkBoarding(s) {
  if (!s.own || !s.alive || s.board || s.shield > 0 || phase !== 'play' || holdT > 0 || !boardRested(s)) return;
  for (const o of ships) {
    if (!pairOk(s, o) || (o.board && o.board.with !== s.id) || !boardRested(o)) continue;
    const d = Math.hypot(o.x - s.x, o.z - s.z), dh = wrap(o.h - s.h);
    // slow alongside: either both ships have eased off, or they sail side by side at nearly the same speed (closing on a ship that keeps sailing works too)
    const rel = Math.hypot(Math.cos(s.h) * s.v - Math.cos(o.h) * o.v, Math.sin(s.h) * s.v - Math.sin(o.h) * o.v);
    if (d < s.rad + o.rad + 3.6 && (Math.abs(s.v) < 4.8 && Math.abs(o.v) < 4.8 || rel < 4.8) && Math.abs(Math.sin(dh)) < 0.75) {
      const sv = Math.abs(s.v), ov = Math.abs(o.v);   // whoever is still sailing in when the hulls meet started it
      s.board = { with: o.id, t: 0, taps: 0, init: sv > ov + 0.3 }; s.v = 0; s.turn = 0;
      if (o.own && !o.board) { o.board = { with: s.id, t: 0, taps: 0, init: ov > sv + 0.3 }; o.v = 0; o.turn = 0; }   // both ships enter the fight on the same frame
      const key = [s.id, o.id].sort().join('|');
      if (!battles.has(key)) battles.set(key, { a: s.id, b: o.id, t: 0, done: false, endT: 0, winner: null, ph: Array.from({ length: 10 }, () => Math.random() * 6.28), fell: [], len0: Math.hypot(o.x - s.x, o.z - s.z) - s.rad - o.rad + 2.2 });
      if (s === me || o === me) { const mb = me.board; banner(mb && mb.init ? '乗り込み！ 先手×1.2' : '乗り込み！'); sfx.horn(); }
      return;
    }
  }
}
// the other side's mash count: kept for two seconds after it resolves, so the side that resolves second
// still compares against the real number (otherwise both ships would think they won)
function boardTaps(o, sid) {
  if (o.own) { if (o.board && o.board.with === sid) return o.board.taps; return o.lastTaps && o.lastTaps.with === sid && matchT - o.lastTaps.t < 2 ? o.lastTaps.taps : 0; }
  return o.netBoard && o.netBoard[0] === sid ? o.netBoard[1] : 0;
}
const battles = new Map();
let lastBoard = null;
function deckY(s) { return s.group.position.y + (s.b.deck - s.WL + 1) * V; }
// soldiers run to a line between the ships, fight there (the line moves toward the side that is losing the mash),
// then the winners storm the other deck and the losers go over the side
function updateBattles(dt) {
  for (const k in SOL) { SOL[k].body.items = []; SOL[k].rest.items = []; } P.bridge.items = [];
  for (const [key, bt] of battles) {
    const A = byId(bt.a), B = byId(bt.b);
    if (!A || !B || (bt.done && bt.endT > 1.8) || (!bt.done && (!A.alive || !B.alive || Math.hypot(B.x - A.x, B.z - A.z) > A.rad + B.rad + 7))) { battles.delete(key); continue; }
    bt.t += dt; if (bt.done) bt.endT += dt;
    const dir = new THREE.Vector3(B.x - A.x, 0, B.z - A.z), dist = dir.length(); dir.normalize();
    const lat = new THREE.Vector3(-dir.z, 0, dir.x);
    const ta = A.own ? (A.board ? A.board.taps : 0) : boardTaps(A, B.id), tb = B.own ? (B.board ? B.board.taps : 0) : boardTaps(B, A.id);
    const share = bt.done ? (bt.winner === A.id ? 1 : 0) : (ta + tb > 0 ? ta / (ta + tb) : 0.5);
    bt.line = bt.line === undefined ? 0.5 : bt.line + (share - bt.line) * Math.min(1, dt * 4);
    const mid = new THREE.Vector3(A.x, 0, A.z).addScaledVector(dir, dist * (0.3 + 0.4 * bt.line));
    const yA = deckY(A), yB = deckY(B), yMid = (yA + yB) / 2;
    // three gangplanks across the gap (they drop away once the fight is over)
    if (!bt.done || bt.endT < 1.2) for (let k = -1; k <= 1; k++) { const c = new THREE.Vector3((A.x + B.x) / 2, yMid - 0.08 - (bt.done ? bt.endT * bt.endT * 3 : 0), (A.z + B.z) / 2).addScaledVector(lat, k * 1.8); P.bridge.items.push({ p: c, yaw: Math.atan2(-dir.z, dir.x), len: clamp(dist - A.rad - B.rad + 2.2, 1, bt.len0 + 1.5) }); }
    for (let i = 0; i < 10; i++) {
      const mine = i < 5, S = mine ? A : B, k = i % 5, sign = mine ? -1 : 1, ph = bt.ph[i];
      const start = new THREE.Vector3(S.x, 0, S.z).addScaledVector(dir, -sign * S.rad * 0.4).addScaledVector(lat, (k - 2) * 1.0);
      const spot = mid.clone().addScaledVector(dir, sign * 0.45).addScaledVector(lat, (k - 2) * 0.9);
      let p, y, swing = 0, gone = false;
      const run = clamp(bt.t / 0.6, 0, 1), e2 = run * run * (3 - 2 * run);
      p = start.clone().lerp(spot, e2); y = (mine ? yA : yB) + (yMid - (mine ? yA : yB)) * e2 + Math.abs(Math.sin(bt.t * 14 + ph)) * 0.18 * (1 - run * 0.5);
      if (run >= 1 && !bt.done) { p.addScaledVector(dir, -sign * Math.max(0, Math.sin(time * 11 + ph)) * 0.22); swing = Math.sin(time * 11 + ph) * 0.9; }
      if (bt.done) {
        const won = bt.winner === S.id, u = clamp(bt.endT / 1.1, 0, 1);
        if (won) { const T = S === A ? B : A; p = spot.clone().lerp(new THREE.Vector3(T.x, 0, T.z).addScaledVector(lat, (k - 2) * 0.8), u); y = yMid + ((S === A ? yB : yA) - yMid) * u + Math.abs(Math.sin(bt.endT * 14 + ph)) * 0.2; swing = Math.sin(time * 16 + ph) * 0.5; }
        else {
          p = spot.clone().addScaledVector(lat, (k - 2) * 0.4 * u).addScaledVector(dir, sign * 1.6 * u); y = yMid + 1.2 * u - 9 * bt.endT * bt.endT; swing = bt.endT * 9;
          if (y < 0) { gone = true; if (!bt.fell.includes(i)) { bt.fell.push(i); splash(p, 5); } }
        }
      }
      if (gone) continue;
      const yaw = Math.atan2(-dir.z * -sign, dir.x * -sign);
      const col = C(CREWS[S.crew].css);
      const SP = SOL[S.type] || SOL.brig;
      SP.body.items.push({ p: new THREE.Vector3(p.x, y, p.z), yaw, swing, color: col });
      SP.rest.items.push({ p: new THREE.Vector3(p.x, y, p.z), yaw, swing, color: null });
    }
  }
}
function updateBoard(s, dt) {
  const b = s.board; if (!b) return;
  const o = byId(b.with);
  if (!o || !o.alive || !s.alive) { s.board = null; return; }
  b.t += dt; s.v = 0; s.turn = 0;
  // hold the pair side by side at a fixed gap; if the other ship has sailed away anyway, the boarding is off
  { const dx = o.x - s.x, dz = o.z - s.z, d = Math.hypot(dx, dz) || 1e-3, want = s.rad + o.rad + 3.0;
    if (d > s.rad + o.rad + 7) { s.board = null; s.boardCd[o.id] = matchT + 4; const bt = battles.get([s.id, o.id].sort().join('|')); if (bt) battles.delete([s.id, o.id].sort().join('|')); return; }
    const k = Math.min(1, dt * 3) * (o.own ? 0.5 : 1); s.x += dx / d * (d - want) * k; s.z += dz / d * (d - want) * k; }
  if (s.cpu || (AUTO && s === me)) {
    // each fight the crew is in a different form (a good or a bad day), and now and then they fumble for a beat: totals vary from fight to fight
    if (b.cpuK == null) b.cpuK = s.npc ? rnd(1.1, 1.5) : rnd(1.0, 1.8);   // the crew's form this fight: totals vary from fight to fight
    b.cpuT = (b.cpuT || 0) - dt;
    if (b.cpuT <= 0) { b.taps += boardMult(s); const tr = s.npc ? [4, 5.5] : CPU_LV[cpuLevel].tap; b.cpuT = 1 / (rnd(tr[0], tr[1]) * b.cpuK) + (Math.random() < 0.08 ? rnd(0.15, 0.4) : 0); }
  }
  if (Math.random() < dt * 8) {
    const mid = new THREE.Vector3((s.x + o.x) / 2, 1.2, (s.z + o.z) / 2);
    sparksAt(mid.clone().add(new THREE.Vector3(rnd(-2, 2), rnd(0, 0.6), rnd(-2, 2))), 3);
    if (s === me || o === me) sfx.clash();
  }
  if (b.t >= BOARD_T) {
    const mine = b.taps, theirs = boardTaps(o, s.id);
    let win = mine > theirs || (mine === theirs && s.id < o.id);
    if (o.lastTaps && o.lastTaps.with === s.id && matchT - o.lastTaps.t < 0.5) win = !o.lastTaps.win;   // the other side already decided: agree with it
    if (!o.own && s.id > o.id) {   // the other ship is on another device and decides: wait (up to 1.5 s) for its verdict
      const nb = o.netBoard;
      if (nb && nb[0] === s.id && nb.length > 2) win = !nb[2]; else if (b.t < BOARD_T + 1.5) return;
    }
    s.boardCd[o.id] = matchT + 12; s.board = null; s.lastTaps = { with: o.id, taps: mine, t: matchT, win };
    { const bt = battles.get([s.id, o.id].sort().join('|')); if (bt && !bt.done) { bt.done = true; bt.endT = 0; bt.winner = win ? s.id : o.id; } }
    if (s === me) { lastBoard = { win, t: 0.9 }; banner(win ? '乗り込み成功！' : '撃退された…', 1.2); /* short: the fight goes on around you */ }
    if (win) {
      s.repairQ += Math.round(170 * s.size); bail(s, 0.5); const bk = ['fire', 'power', 'wind'][(Math.random() * 3) | 0]; s.buffs[bk] = 18; s.buffs[bk === 'power' ? 'fire' : 'power'] = 18;
      if (s.ammo) s.ammo.n += 2; else s.ammo = { t: AMMO_KEYS[(Math.random() * AMMO_KEYS.length) | 0], n: 2 };   // loot adds to the shells already aboard instead of replacing them
      if (s === me) { toast('略奪成功', '#ffd870'); sfx.buff(); popText(new THREE.Vector3(s.x, 4, s.z), '略奪！', '#ffd870'); }
    } else {
      for (let k = 0; k < 5; k++) ownHit(s, Math.floor(s.L * (0.15 + k * 0.17)), s.b.deck + 1, Math.round(s.CZ + rnd(-3, 3)), 2.9, o.id, new THREE.Vector3(0, 0, 1));
      s.debuff.slow = 5;
      if (s === me) toast('乗り込まれた', '#ff8a7a');
    }
    // push apart a little so they don't grapple again at once
    const f = new THREE.Vector3(s.x - o.x, 0, s.z - o.z).normalize(); s.x += f.x * 1.2; s.z += f.z * 1.2;
  }
}

// ------------------------------------------------------------------ input
const keys = new Set(), touch = { hd: null, thr: 0.7, fire: false, special: false, taps: 0, boost: false };   // taps: real presses, for the boarding mash
let ptr = null;
const onUI = (e) => e.target && e.target.closest && e.target.closest('.panel, .ui-btn, input, button');
const pad = $('pad'), padK = $('pad-k');
addEventListener('pointerdown', (e) => {
  unlockAudio(); if (onUI(e)) return;
  // the screen is split: the left half steers, the right half fires (and is mashed during boarding)
  if (e.clientX >= innerWidth / 2) {
    touch.fire = true; touch.taps++;
    if (phase === 'play') { const t = document.createElement('div'); t.className = 'tap'; t.style.left = e.clientX + 'px'; t.style.top = e.clientY + 'px'; document.body.appendChild(t); setTimeout(() => t.remove(), 400); }
    return;
  }
  if (ptr) return;
  ptr = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false };
  if (e.pointerType !== 'mouse' && phase === 'play') { pad.style.left = e.clientX + 'px'; pad.style.top = e.clientY + 'px'; padK.style.transform = 'translate(0,0)'; pad.className = 'on'; }
});
addEventListener('pointermove', (e) => {
  if (!ptr || e.pointerId !== ptr.id) return;
  ptr.x = e.clientX; ptr.y = e.clientY;
  const dx = ptr.x - ptr.x0, dy = ptr.y - ptr.y0, m = Math.hypot(dx, dy);
  if (m > 12) ptr.moved = true;
  if (ptr.moved) { touch.hd = Math.atan2(-dy / Math.sin(PITCH), dx); touch.thr = clamp(m / 70, 0.35, 1); pad.classList.add('act'); }
  const k = m > 52 ? 52 / m : 1; padK.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
});
const endPtr = (e) => { if (!ptr || e.pointerId !== ptr.id) return; ptr = null; pad.className = ''; touch.hd = null; };
addEventListener('pointerup', endPtr); addEventListener('pointercancel', endPtr);
addEventListener('keydown', (e) => {
  unlockAudio(); if (e.target && e.target.tagName === 'INPUT') return;
  keys.add(e.code); if (e.code === 'Space') { touch.fire = true; if (!e.repeat) touch.taps++; e.preventDefault(); } if (e.code === 'KeyF' || e.code === 'ShiftLeft' || e.code === 'KeyE') { touch.special = true; if (!e.repeat) touch.taps++; } if ((e.code === 'KeyQ' || e.code === 'KeyR') && !e.repeat) touch.boost = true; if (e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
function playerInput() {
  const k = (...c) => c.some((x) => keys.has(x));
  const o = { thr: 0, turn: 0, target: null, fire: touch.fire, special: touch.special, taps: touch.taps, boost: touch.boost };
  touch.fire = false; touch.special = false; touch.taps = 0; touch.boost = false;
  if (k('KeyW', 'ArrowUp')) o.thr = 1; else if (k('KeyS', 'ArrowDown')) o.thr = -1;
  o.turn = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0);
  if (o.thr || o.turn) touch.hd = null;
  if (touch.hd != null) { o.target = touch.hd; o.thr = touch.thr; }
  return o;
}
function aiInput(s, dt) {
  if (raceOn()) return aiRace(s, dt);
  const o = { thr: 0.8, turn: 0, target: null, fire: false };
  let foe = null, fd = 1e9;
  const LV = s.npc ? CPU_LV[1] : CPU_LV[cpuLevel];
  let best = 1e9;
  if (bCacheT !== matchT) { bCacheT = matchT; bCache = bountyNow(); }   // once per frame, shared by every CPU
  for (const x of ships) if (foeOk(s, x)) {
    const d = Math.hypot(x.x - s.x, x.z - s.z), hurt = 1 - x.hp();
    const score = d * (LV.hunt ? 1 - Math.min(0.6, hurt * 0.8) : 1) * (bCache.includes(x.id) && !s.npc && !bCache.includes(s.id) ? 0.55 : 1) * trBias(s, x);   // strong CPUs go for the ship that is already sinking; every CPU prefers the bounty
    if (score < best) { best = score; fd = d; foe = x; }
  }
  const head = (x, z) => Math.atan2(-(z - s.z), x - s.x);
  let want = s.h;
  if (foe) {
    // close to the distance this level fights at (near enough to hit the waterline), then turn the broadside on
    const pref = Math.max(8, rangeOf(s) * LV.close), a = head(foe.x, foe.z), rel = wrap(a - s.h);
    want = a - (rel >= 0 ? 1 : -1) * (fd > pref * 1.35 ? 0.35 : fd > pref * 1.1 ? 0.95 : fd < pref * 0.55 ? 2.2 : Math.PI / 2);
  }
  // a boarding run: come alongside the enemy, match its heading and slow down (marines love this; weak CPUs never try)
  let boarding = false;
  if (foe && LV.smart && BOARD_AI && !s.npc && !trOn()) {
    s.planT = (s.planT || 0) - dt;
    if (s.planT <= 0) { s.planT = rnd(6, 12); s.plan = Math.random() < (s.st.board ? 0.7 : 0.25) * (LV.hunt ? 1.2 : 1) * (trOn() ? 0.35 : 1); }   // the treasure comes first
    if (s.plan && fd < 24 && !(s.boardCd[foe.id] > matchT) && !foe.board) {
      const fr = foe.right(), side = (s.x - foe.x) * fr.x + (s.z - foe.z) * fr.z >= 0 ? 1 : -1;
      const tx = foe.x + fr.x * side * (s.rad + foe.rad + 2.4), tz = foe.z + fr.z * side * (s.rad + foe.rad + 2.4), dT = Math.hypot(tx - s.x, tz - s.z);
      want = dT > 3 ? head(tx, tz) : foe.h; boarding = true; s.boardThr = dT > 3 ? clamp(dT / 12, 0.35, 0.9) : 0.12;
    }
  }
  // grab nearby buffs, and planks when hurt
  let goal = null, gd = 1e9;
  for (const it of items) { const d = Math.hypot(it.x - s.x, it.z - s.z); if (d < 24 && d < gd) { gd = d; goal = it; } }
  if (!goal && s.lost.length > 60 * s.size && fd > 12) for (const p of P.planks.items) { if (p.src === s && p.t < 8) continue; const d = Math.hypot(p.p.x - s.x, p.p.z - s.z); if (d < 20 && d < gd) { gd = d; goal = { x: p.p.x, z: p.p.z }; } }
  if (goal && !boarding && (fd > rangeOf(s) * 0.7 || !foe || s.hp() < 0.5)) want = head(goal.x, goal.z);
  if (trOn() && !boarding) { const tg = trGoal(s, foe, fd); if (tg) want = head(tg.x, tg.z); } else s.trGo = s.trRun = false;
  // flee threats
  for (const t of tentacles.values()) if (matchT < t.at && Math.hypot(t.x - s.x, t.z - s.z) < 6) want = head(s.x * 2 - t.x, s.z * 2 - t.z);
  if (evActive('whirl') && Math.hypot(ev.x - s.x, ev.z - s.z) < 13) want = head(s.x * 2 - ev.x, s.z * 2 - ev.z) + 0.5;
  if (Math.abs(s.x) > world.aw - 8 || Math.abs(s.z) > world.az - 7) want = head(0, 0);
  // islands and rocks: three feelers (ahead, fore-left, fore-right). Once a turn away is chosen it is held for a
  // moment, so the ship does not swing back into the rock the instant the feeler clears (that used to pin CPUs)
  const blocked = (ang, dist) => { const fx = s.x + Math.cos(s.h + ang) * dist, fz = s.z - Math.sin(s.h + ang) * dist; return islesNear(fx, fz).some((c) => Math.hypot(fx - c.x, fz - c.z) < c.r + 2.6); };
  // no need to dodge if the course it wants is already clear and it is turning onto it anyway
  const wantRel = wrap(want - s.h), wantClear = Math.abs(wantRel) > 0.45 && !blocked(wantRel, s.half + 4) && !blocked(wantRel * 0.5, s.half + 2);
  const ahead = !wantClear && (blocked(0, s.half + 5) || blocked(0, s.half + 1.5));
  if (ahead && !(s.avoidT > 0)) {
    const L = blocked(0.55, s.half + 4), Rr = blocked(-0.55, s.half + 4);
    let dir = L && !Rr ? -1 : Rr && !L ? 1 : 0;
    if (!dir) { let nc = null, nd = 1e9; for (const c of world.isles) { const d = Math.hypot(c.x - s.x, c.z - s.z) - c.r; if (d < nd) { nd = d; nc = c; } } dir = nc && wrap(head(nc.x, nc.z) - s.h) >= 0 ? -1 : 1; }
    s.avoidT = 0.7; s.avoidH = s.h + dir * 1.15;
  }
  if (s.avoidT > 0) { s.avoidT -= dt; want = s.avoidH; }
  // still pinned (barely moved for 1.5 s while trying to sail): back off, then sail away from the nearest rock
  s.stkT = (s.stkT || 0) - dt; if (holdT > 0 || matchT < 1.5) { s.stkT = 1.5; s.stkP = null; }   /* waiting on the start line is not being stuck (it used to back every CPU off the line at the horn) */
  if (s.stkT <= 0) { s.stkT = 1.5; const moved = s.stkP ? Math.hypot(s.x - s.stkP[0], s.z - s.stkP[1]) : 9; s.stkP = [s.x, s.z]; if (moved < 1.2 && !boarding && !s.board && !(s.unstickT > 0) && world.isles.some((c) => Math.hypot(c.x - s.x, c.z - s.z) - c.r < s.half + 3)) s.unstickT = 2.2; }   // only against rock: a crippled ship is just slow
  o.target = want; o.thr = boarding ? s.boardThr : s.trGo ? (s.trSlow ? 0.2 : 1) : fd < 9 ? 0.45 : 0.85;
  if (s.unstickT > 0) {
    s.unstickT -= dt; let nc = null, nd = 1e9; for (const c of world.isles) { const d = Math.hypot(c.x - s.x, c.z - s.z) - c.r; if (d < nd) { nd = d; nc = c; } }
    const away = nc ? head(s.x * 2 - nc.x, s.z * 2 - nc.z) : head(0, 0);
    if (s.unstickT > 1.3) { o.target = null; o.thr = -1; o.turn = wrap(away - s.h) >= 0 ? 1 : -1; }   // back off while turning the bow toward open water
    else { o.target = away; o.thr = 0.8; }
  }
  // full sail: run down a far foe, ram one dead ahead (smart CPUs, now and then), or run away when sinking
  if (modeOf().boost && phase === 'play' && s.bst >= BOOST.min && !s.boosting && !boarding && !s.board && !(s.unstickT > 0)) {
    s.ramT = (s.ramT || 0) - dt;
    if (s.ramT <= 0) { s.ramT = rnd(4, 9); s.ramPlan = LV.smart && !s.npc && Math.random() < (LV.hunt ? 0.45 : 0.25) * (s.size > 1.1 ? 1.4 : 1); }
    const steerOk = Math.abs(wrap(o.target - s.h)) < 0.3, clear = !blocked(0, s.half + 6);
    if (foe && s.ramPlan && fd < 16 && fd > s.half + foe.half && s.bst > 0.6 && clear && trWorth(foe)) {
      const lead = fd / 15, tx = foe.x + foe.fwd().x * foe.v * lead, tz = foe.z + foe.fwd().z * foe.v * lead;
      o.target = head(tx, tz); o.thr = 1;
      if (Math.abs(wrap(o.target - s.h)) < 0.22) o.boost = true;
    } else if (steerOk && clear && s.trRun && s.bst > 0.5 && Math.random() < dt * (LV.smart ? 2 : 0.5)) o.boost = true;
    else if (steerOk && clear && foe && fd > rangeOf(s) * 1.5 && s.bst > 0.85 && Math.random() < dt * (LV.smart ? 1.2 : 0.3)) o.boost = true;
    else if (steerOk && clear && foe && s.hp() < 0.3 && fd < 14 && Math.abs(wrap(head(foe.x, foe.z) - s.h)) > 2.2) o.boost = true;
  }
  if (trOn() && s.ritems.length && phase === 'play' && holdT <= 0 && !s.npc) {   // race items in a treasure hunt
    const ri = s.ritems[0].t, held = matchT - (s.ritemT || 0), mine = chest && chest.h === s.id, rich = trOf(s.id).c;
    s.itemWait = s.itemWait || rnd(0.8, 2.5);
    let use = false;
    if (ri === 'gust' || ri === 'gust3' || ri === 'gale') use = (s.trRun && Math.abs(wrap(o.target - s.h)) < 0.35) || held > 14;
    else if (ri === 'mine') use = mine || rich >= 4 || held > 10;
    else if (ri === 'hook') { const g = trHook(s, true); use = held > 16 || g === 'chest' || g === 'foe' || (g === 'coins' && coins.filter((c) => !c.dead && Math.hypot(c.x - s.x, c.z - s.z) < TR.hookRange && Math.abs(wrap(head(c.x, c.z) - s.h)) < TR.hookCone).length >= 3); }
    else if (ri === 'charm') use = mine || rich >= 5 || held > 18;
    else use = held > s.itemWait && aheadIds(s).length > 0;   // kraken, homing, thunder: someone is ahead
    if (use) { o.item = true; s.itemWait = 0; }
  }
  s.aiT -= dt;
  if (foe) { const rel = wrap(head(foe.x, foe.z) - s.h); const L = s.npc ? CPU_LV[1] : CPU_LV[cpuLevel]; const rv = s.right(), facing = (foe.x - s.x) * rv.x + (foe.z - s.z) * rv.z >= 0 ? 1 : 0;   // the broadside that points at the foe
    if (fd < rangeOf(s) && Math.abs(Math.abs(rel) - Math.PI / 2) < L.arc && s.aiT <= 0 && s.rl[facing] <= 0) {   /* only try once that side has reloaded, so a fast-loading ship really fires faster */ if (s.ammo && L.smart && fd < rangeOf(s) * 0.8) o.special = true; else o.fire = true; s.aiT = rnd(L.gap[0], L.gap[1]); } }
  return o;
}

// a racing CPU: follows the racing line (with its own lane), dodges rocks, grabs crates on the way, boosts on the
// straights, rams a ship right ahead and fires broadsides at anyone alongside
// the line's next point, from where the ship really is: the end of the nearest leg of the centre line between the last
// gate and the next one, if that is further on than the point it was steering for (a ship flung ahead by a ram, a gust or
// the whirlpool, or one that left a shortcut half way, would otherwise turn round for a point now behind it)
function wpResync(s, rc, ng, force) {
  const W = course.wps, n = W.length, NG = course.gates.length, pg = ng ? course.gates[(rc.c + NG - 1) % NG] : null;
  const i0 = pg ? pg.w : 0, span = pg ? ((ng.w - pg.w + n) % n) || n : n;
  let bi = -1, bd = 1e9;
  for (let j = 0; j < span; j++) { const i = (i0 + j) % n, a = W[i], b = W[(i + 1) % n], dx = b.x - a.x, dz = b.z - a.z, t = clamp(((s.x - a.x) * dx + (s.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(s.x - a.x - dx * t, s.z - a.z - dz * t); if (d < bd) { bd = d; bi = j; } }
  if (bi < 0 || bd > course.path[(i0 + bi) % n][2] * 1.6 + 6) return;   // not in the channel (a branch, the open sea): leave it
  const cur = (rc.w - i0 + n * 4) % n, nw = Math.min(bi + 1, span);
  if (force || nw > cur || cur > span) rc.w = (i0 + nw) % n;
}
function shipAhead(s, gap) {   // another hull right in front of the bow (within gap past both ends)
  const f = s.fwd();
  return ships.some((o) => { if (o === s || !o.alive) return false; const dx = o.x - s.x, dz = o.z - s.z, a = dx * f.x + dz * f.z, l = Math.abs(dx * f.z - dz * f.x); return a > 0 && a < s.half + o.half + gap && l < s.rad + o.rad + 0.5; });
}
function aiRace(s, dt) {
  const L = CPU_LV[cpuLevel], R = RS(s), rc = rcOf(s.id), W = course.wps, n = W.length, NG = course.gates.length, PTH = course.path;
  const o = { thr: [0.86, 0.94, 1][cpuLevel], turn: 0, target: null, fire: false };
  const head = (x, z) => Math.atan2(-(z - s.z), x - s.x);
  if (rc.ln == null) {   // its own lane, as a share of the channel's half width: at the start, the one its grid slot is in (no cutting across the field)
    const g0 = course.gates[0], lat = -(s.x - g0.x) * g0.nz + (s.z - g0.z) * g0.nx;
    rc.ln = TRAFFIC.slot && rc.c === 0 && Math.abs(lat) < g0.hw * 1.2 ? clamp(lat / g0.hw, -0.8, 0.8) : rnd(-0.45, 0.45);
  }
  const ng = rc.f == null ? course.gates[rc.c % NG] : null;   // the gate still to sail through: the line never runs past it
  if (!s.alt) for (let k = 0; k < 3; k++) {   // next point on the line: reached, or already behind the ship
    if (ng && rc.w % n === ng.w) break;
    const a = W[rc.w % n], b = W[(rc.w + 1) % n], d = Math.hypot(a.x - s.x, a.z - s.z);
    if (d < 14 || ((s.x - a.x) * (b.x - a.x) + (s.z - a.z) * (b.z - a.z) > 0 && d < 45)) rc.w++; else break;
  }
  // shortcuts: decided once, when the line reaches the point where a branch leaves it
  if (!s.alt && rc.f == null) for (const al of course.alts || []) {
    const fw = W[al.from % n];   // decide in good time: on the way to the point the branch leaves from, or just past it
    if (rc.w % n !== (al.from + 1) % n && !(rc.w % n === al.from % n && Math.hypot(fw.x - s.x, fw.z - s.z) < 40)) continue;
    const key = rc.c * 100 + al.i; if (s.altKey === key) continue; s.altKey = key;
    if (al.kind === 'tide' && (course.tide.cycle ? !tideWet(0, 4, 0.6) : !tideOpen())) continue;   // on a tidal clock: only if the first row will be under water on arrival
    const pr = al.kind === 'tide' ? [0.25, 0.55, 0.85][cpuLevel] : al.kind === 'jump' ? [0.2, 0.5, 0.8][cpuLevel] : [0.1, 0.35, 0.6][cpuLevel];
    if (Math.random() < pr) { s.alt = { a: al, k: 0 }; break; }
  }
  if (s.alt) {   // where along the branch: the nearest of its legs (never backwards); off it at the end, or after too long
    const A = s.alt.a, pts = [W[A.from % n], ...A.pts, W[A.to % n]];
    let bi = 0, bd = 1e9, bt = 0;
    for (let i = 0; i < pts.length - 1; i++) { const p0 = pts[i], p1 = pts[i + 1], dx = p1.x - p0.x, dz = p1.z - p0.z, t = clamp(((s.x - p0.x) * dx + (s.z - p0.z) * dz) / (dx * dx + dz * dz), 0, 1), dd = Math.hypot(s.x - p0.x - dx * t, s.z - p0.z - dz * t); if (dd < bd) { bd = dd; bi = i; bt = t; } }
    s.alt.k = Math.max(s.alt.k, bi + (bt > 0.8 ? 1 : 0)); s.alt.t = (s.alt.t || 0) + dt;
    s.alt.off = bd > A.hw + 7 && !(bi === 0 && bt === 0) ? (s.alt.off || 0) + dt : 0;   // (still short of the branch: not off it)   // knocked out of the branch, or never found its mouth
    if (s.alt.k >= A.pts.length) {
      rc.w = A.to; s.alt = null;
      if (ng && ((ng.w - A.from + n) % n) <= ((A.to - A.from + n) % n)) rc.w = ng.w;   // a gate on the way is still to be sailed through
    } else if (s.alt.t > 30 || s.alt.off > 0.8) { s.alt = null; wpResync(s, rc, ng, true); }   // give the branch up: back to the main line, from where the ship is
  }
  if (!s.alt) { s.rsT = (s.rsT || 0) - dt; if (s.rsT <= 0) { s.rsT = 0.5; wpResync(s, rc, ng, false); } }
  let back = null;
  if (!s.alt && ng && rc.w % n === ng.w && (s.x - ng.x) * ng.nx + (s.z - ng.z) * ng.nz > (rc.back ? -5 : 1.5) && Math.hypot(s.x - ng.x, s.z - ng.z) < 50) {   // went past the gate outside the posts: come round to its near side
    if (!rc.back) { rc.back = true; rc.miss = (rc.miss || 0) + 1; }   // (once turned back, keep on until well on the near side)
    back = head(ng.x - ng.nx * 12, ng.z - ng.nz * 12); o.thr = 0.8;
  } else rc.back = false;
  const ia = rc.w % n, a = W[ia], b = W[(ia + 1) % n], d = Math.hypot(a.x - s.x, a.z - s.z), gp = PTH[ia][3], k = d < 24 ? (1 - d / 24) * (gp ? 0.2 : 0.55) : 0;
  let tx = a.x + (b.x - a.x) * k, tz = a.z + (b.z - a.z) * k;
  if (s.alt) {   // on a branch: its own line, a little lane of its own
    const A = s.alt.a, q = A.pts[s.alt.k], pq = A.pts[s.alt.k - 1] || W[A.from % n], sx = q.x - pq.x, sz = q.z - pq.z, l = Math.hypot(sx, sz) || 1, ln = rc.ln * A.hw * 0.5;
    tx = q.x - sz / l * ln; tz = q.z + sx / l * ln;
    for (const h of course.hazards || []) {   // a lone rock in a narrow branch: aim to pass it on the side away from the line, not into it
      const dx = tx - s.x, dz = tz - s.z, L2 = dx * dx + dz * dz || 1, t = ((h.x - s.x) * dx + (h.z - s.z) * dz) / L2;
      if (t <= 0 || t > 1.3) continue;
      const cx = s.x + dx * t - h.x, cz = s.z + dz * t - h.z, cd = Math.hypot(cx, cz), need = h.r + s.rad + 1.6;
      if (cd >= need) continue;
      const k = (need - cd) / (cd || 1), ux = cd ? cx : -dz, uz = cd ? cz : dx;
      tx += ux * (cd ? k : need / Math.sqrt(L2)); tz += uz * (cd ? k : need / Math.sqrt(L2)); break;
    }
    if (A.kind === 'gap' && s.alt.k <= 1) { const m0 = A.pts[0]; if (Math.hypot(m0.x - s.x, m0.z - s.z) < 30 || s.alt.k === 1) o.thr = Math.min(o.thr, 0.45); }   // ease off for the sharp turn into a narrow gap
    const B = course.bar;   // too slow for the wave: thread the gap by the yellow posts instead
    const Wg = course.wave && course.wave.geyser ? course.wave : null, eta = Wg ? Math.hypot(Wg.x - s.x, Wg.z - s.z) / Math.max(3, s.v) : 0;   // a geyser: will it be blowing when the ship gets there?
    if (A.kind === 'jump' && B && !(s.air > 0)) { const ab = (s.x - B.x) * B.nx + (s.z - B.z) * B.nz; if (ab < 3 && ab > -40 && (s.gapRun || (ab > -20 && (Wg ? !(geyserOn(matchT + eta) && geyserOn(matchT + eta + 0.25)) : s.v < RS(s).top * JUMP.need)))) { s.gapRun = true; const lg = B.gap * (B.hw - 2.6); tx = B.x - B.nz * lg + B.nx * 8; tz = B.z + B.nx * lg + B.nz * 8; } else if (ab >= 3) s.gapRun = false; }
  } else {
    let lnK = rc.ln;
    const early = matchT < START_LANE;   // just after the start: everyone keeps the lane of its grid slot (no cutting across the field)
    if (L.smart && !early) for (const w of course.winds || []) if (laneSpan(w, s.x, s.z) || laneSpan(w, b.x, b.z)) { lnK = (raceStorm ? -0.55 : 0.6) * w.side; break; }
    if (L.smart && !early) for (const w of course.currents || []) if (curAt(w, s.x, s.z) || curAt(w, b.x, b.z)) { lnK = rc.ln * 0.35; break; }   // mid-stream, where the current runs fastest   // ride the tailwind, keep out of a headwind
    const pa = W[(ia + n - 1) % n], sx = b.x - pa.x, sz = b.z - pa.z, l = Math.hypot(sx, sz) || 1;
    if (L.smart && lnK === rc.ln && !gp && !early && d < 55 && TRAFFIC.line) {   // a bend ahead: cut in on its inside (the racing line), and back to its own lane after
      const ix = a.x - pa.x, iz = a.z - pa.z, ox = b.x - a.x, oz = b.z - a.z, ang = Math.atan2(ix * oz - iz * ox, ix * ox + iz * oz), q = clamp((Math.abs(ang) - 0.2) / 0.6, 0, 1) * (cpuLevel > 1 ? 1 : 0.7);
      lnK = lnK * (1 - q) + Math.sign(ang) * 0.6 * q;
    }
    const ln = lnK * PTH[ia][2] * (gp ? (early ? 0.8 : 0.5) : 1); tx += -sz / l * ln; tz += sx / l * ln;
    if (early && ia <= 1) { const ux = sx / l, uz = sz / l, al = (s.x - a.x) * ux + (s.z - a.z) * uz + 30; tx = a.x + ux * al - uz * ln; tz = a.z + uz * al + ux * ln; }   // off the grid: sail straight on down its own lane
  }
  if (back == null && holdT <= 0 && TRAFFIC.on) {   // traffic: a slower ship in the way ahead is passed on its open side, not rammed from behind
    const dx = tx - s.x, dz = tz - s.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l;
    let best = null, bf = 1e9, push = 0;
    for (const x of ships) {
      if (x === s || !x.alive) continue;
      const rx = x.x - s.x, rz = x.z - s.z, f = rx * ux + rz * uz, sd = -rx * uz + rz * ux, room = s.rad + x.rad + TRAFFIC.side;
      if (TRAFFIC.push && L.smart && Math.abs(f) < (s.half + x.half) * 0.9 && Math.abs(sd) < room) push -= Math.sign(sd || 1) * (room - Math.abs(sd));   // alongside and too close: ease apart, no rubbing hulls
      if (f > 0 && f < s.half + x.half + TRAFFIC.look + s.v * 0.5 && Math.abs(sd) < room && x.v < s.v + TRAFFIC.slack && f < bf) { bf = f; best = { sd, room }; }
    }
    if (best) {
      const dir = best.sd >= 0 ? -1 : 1, lnNow = rc.ln, side = Math.abs(lnNow) > 0.5 && Math.sign(lnNow) === dir ? -dir : dir;   // (near the bank already: pass on the other side)
      const lat = (best.sd + side * best.room) * (L.smart ? 1 : 0.7), ahead = Math.min(l, bf + 8);   // aim beside it, a little past it
      tx = s.x + ux * ahead - uz * lat; tz = s.z + uz * ahead + ux * lat;
    }
    else if (push) { const lat = clamp(push, -4, 4) * 1.5; tx = s.x + ux * 14 - uz * lat; tz = s.z + uz * 14 + ux * lat; }
  }
  let want = back != null ? back : head(tx, tz);
  if (back == null && s.ritems.length < RITEM_MAX) for (const bx of rboxes) { if (bx.back > 0) continue; const di = Math.hypot(bx.x - s.x, bx.z - s.z); if (di < 22 && Math.abs(wrap(head(bx.x, bx.z) - want)) < 0.4) { want = head(bx.x, bx.z); break; } }
  if (course.shoals.length && L.smart && back == null) for (const h of course.shoals) {   // steer round a shoal ahead
    const dm = Math.hypot(h.x - s.x, h.z - s.z), rel = wrap(head(h.x, h.z) - want);
    if (dm < h.r + 16 && dm > h.r - 1 && Math.abs(rel) < Math.atan2(h.r + s.rad, dm)) { want = want + (rel >= 0 ? -1 : 1) * Math.min(0.5, Math.atan2(h.r + s.rad, dm) - Math.abs(rel) + 0.1); break; }
  }
  if (GIM.lair && L.smart && back == null) for (const T of GIM.lair) {   // keep clear of a tentacle that is up, or about to be
    const st = lairState(T.sp, matchT + 0.9)[0], st0 = lairState(T.sp, matchT)[0]; if (st === 'off' && st0 === 'off') continue;
    const dm = Math.hypot(T.sp.x - s.x, T.sp.z - s.z), rel = wrap(head(T.sp.x, T.sp.z) - want);
    if (dm < 22 && Math.abs(rel) < 0.5) { want = want + (rel >= 0 ? -0.5 : 0.5); break; }
  }
  for (const m of mines) { const dm = Math.hypot(m.x - s.x, m.z - s.z); if (dm < 16 && Math.abs(wrap(head(m.x, m.z) - s.h)) < 0.35 && L.smart) { want = s.h + (wrap(head(m.x, m.z) - s.h) >= 0 ? -0.6 : 0.6); break; } }   // steer round a mine ahead
  if (course.fort && L.smart && Math.hypot(course.fort.x - s.x, course.fort.z - s.z) < 80) for (let kk = Math.ceil((matchT - FORT.fly * 0.75) / fortPer()); kk <= Math.floor(matchT / fortPer()); kk++) {   // a shell's red ring on the water ahead
    if (kk < 1 || !shellOn(kk)) continue; const [mx, mz] = fortTarget(kk), dm = Math.hypot(mx - s.x, mz - s.z), rel = wrap(head(mx, mz) - s.h);
    if (dm < 16 && Math.abs(rel) < 0.5) { want = s.h + (rel >= 0 ? -0.55 : 0.55); break; }
  }
  const VX = cpuLevel > 0 ? course.vortex : null, TB = GIM.tideUp.length ? GIM.tideUp : null;
  const blocked = (ang, dist) => { const fx = s.x + Math.cos(s.h + ang) * dist, fz = s.z - Math.sin(s.h + ang) * dist; return islesNear(fx, fz).some((c) => Math.hypot(fx - c.x, fz - c.z) < c.r + 2.2 && !(c.jump && s.air > 0)) || (VX && Math.hypot(fx - VX.x, fz - VX.z) < VX.r * 0.42) || (TB && TB.some((c) => Math.hypot(fx - c.x, fz - c.z) < c.r + 2.2)); };
  const look = s.half + 3 + Math.abs(s.v) * 0.35;
  const wantRel = wrap(want - s.h), wantClear = Math.abs(wantRel) > 0.35 && !blocked(wantRel, look) && !blocked(wantRel * 0.5, s.half + 2);
  if (!wantClear && (blocked(0, look) || blocked(0, s.half + 1.5)) && !(s.avoidT > 0)) {
    const Lb = blocked(0.5, look), Rb = blocked(-0.5, look);
    let dir = Lb && !Rb ? -1 : Rb && !Lb ? 1 : 0;
    if (!dir) dir = wrap(want - s.h) >= 0 ? 1 : -1;
    s.avoidT = 0.35; s.avoidH = s.h + dir * 0.9;
  }
  if (s.avoidT > 0) { s.avoidT -= dt; want = s.avoidH; }
  s.stkT = (s.stkT || 0) - dt; if (holdT > 0 || matchT < 1.5) { s.stkT = 1.5; s.stkP = null; }   /* waiting on the start line is not being stuck (it used to back every CPU off the line at the horn) */
  if (s.stkT <= 0) { s.stkT = 1.5; const moved = s.stkP ? Math.hypot(s.x - s.stkP[0], s.z - s.stkP[1]) : 9; s.stkP = [s.x, s.z]; if (moved < 2 && holdT <= 0 && !(s.stun > 0) && !(s.unstickT > 0)) { s.unstickT = 1.8; if (s.alt && s.alt.k <= 1) { s.alt = null; wpResync(s, rc, ng, true); } } }   // pinned at a branch's mouth: give the branch up
  o.target = want;
  if (s.unstickT > 0) {
    s.unstickT -= dt; let nc = null, nd = 1e9; for (const c of islesNear(s.x, s.z)) { const dd = Math.hypot(c.x - s.x, c.z - s.z) - c.r; if (dd < nd) { nd = dd; nc = c; } }
    const away = nc ? head(s.x * 2 - nc.x, s.z * 2 - nc.z) : want;
    if (s.unstickT > 1.0) { o.target = null; o.thr = -1; o.turn = wrap(away - s.h) >= 0 ? 1 : -1; } else { o.target = want; o.thr = 0.8; }
  }
  // a little help for CPUs far behind the best captain, a little brake for ones far ahead (only a few per cent)
  let lead = -1e9; for (const r of roster) if (r.o) lead = Math.max(lead, raceProg(r.i));
  const gap = lead > -1e9 ? raceProg(s.id) - lead : 0;
  s.rb = gap < [-2, -2, -1][cpuLevel] ? [1.03, 1.05, 1.08][cpuLevel] : gap > 2 ? [0.95, 0.96, 0.985][cpuLevel] : 1;
  if (rc.f != null) { o.thr = 0.5; return o; }   // finished: cruise on, guns quiet
  let foe = null, fd = 1e9;
  for (const x of ships) if (foeOk(s, x)) { const dd = Math.hypot(x.x - s.x, x.z - s.z); if (dd < fd) { fd = dd; foe = x; } }
  const go = phase === 'play' && holdT <= 0 && back == null && !(s.unstickT > 0) && o.target != null;
  const steerOk = Math.abs(wrap((o.target ?? s.h) - s.h)) < 0.22, clear = !blocked(0, s.half + 10) && !blocked(0.1, s.half + 18) && !blocked(-0.1, s.half + 18);
  const straight = d > 26 && !gp;
  if (s.dashAt == null) s.dashAt = Math.random() < [0.55, 0.8, 0.95][cpuLevel] ? rnd(0.05, [0.9, 0.55, 0.3][cpuLevel]) : -1;   // 【CPUのスタートダッシュ：成功率・反応の遅さ】 by level
  if (go && s.dashAt >= 0 && matchT >= s.dashAt && matchT < s.dashAt + 0.6 && s.bst >= BOOST.min && !s.boosting && steerOk && !shipAhead(s, 6)) o.boost = true;   // full sail on the horn, like a player
  if (go && s.bst >= BOOST.min && !s.boosting && !s.gale) {
    if (s.ramT == null || (s.ramT -= dt) <= 0) { s.ramT = rnd(5, 9); s.ramPlan = Math.random() < (L.hunt ? 0.5 : L.smart ? 0.25 : 0); }
    const ramIt = s.ramPlan && foe && fd < 12 && !(raceOn() && matchT < START_GRACE) && Math.abs(wrap(head(foe.x, foe.z) - s.h)) < 0.2;
    const jumpRun = s.alt && s.alt.a.kind === 'jump' && course.wave && !course.wave.geyser && !s.gapRun && Math.hypot(course.wave.x - s.x, course.wave.z - s.z) < 45;   // full sail into the wave
    if (steerOk && clear && (ramIt || jumpRun || (straight && s.bst > [0.98, 0.9, 0.7][cpuLevel] && Math.random() < dt * (L.smart ? 2 : 0.6)))) o.boost = true;
  }
  // items
  const ri = s.ritems[0] ? s.ritems[0].t : null;
  if (go && ri) {
    const held = matchT - (s.ritemT || 0);
    if (ri === 'gust' || ri === 'gust3' || ri === 'gale') { if ((steerOk && clear && straight && !s.boosting) || held > 9) o.special = true; }
    else if (ri === 'mine') { let chaser = false; for (const x of ships) if (x !== s && x.alive) { const dx = x.x - s.x, dz = x.z - s.z, dd = Math.hypot(dx, dz); if (dd < 18 && Math.abs(wrap(Math.atan2(-dz, dx) - s.h)) > 2.4) chaser = true; } if (chaser || held > 7) o.special = true; }
    else if (ri === 'kraken') { if (held > 1.5) o.special = true; }
    else if (ri === 'charm') { if (!(s.charm > 0) && held > 0.6 && (!L.smart || held > 10 || s.ritems.length >= RITEM_MAX || homings.some((h) => h.tid === s.id) || ships.some((x) => foeOk(s, x) && Math.hypot(x.x - s.x, x.z - s.z) < 24 && Math.abs(wrap(head(x.x, x.z) - s.h)) > 2.2))) o.special = true; }   // a clever captain keeps the charm for when something comes for it
    else if (ri === 'homing') { if (held > 0.8) o.special = true; }
    else if (ri === 'thunder') { if (held > 1.2) o.special = true; }
    else if (ri === 'hook') { const my = raceProg(s.id); if (ships.some((x) => foeOk(s, x) && Math.hypot(x.x - s.x, x.z - s.z) < HOOK.range - 4 && Math.abs(wrap(head(x.x, x.z) - s.h)) < HOOK.cone - 0.2 && raceProg(x.id) > my) || held > 10) o.special = true; }
  }
  s.aiT -= dt;
  if (s.ammo && foe && fd < rangeOf(s) * 0.85) { const rel = wrap(head(foe.x, foe.z) - s.h), rv = s.right(), facing = (foe.x - s.x) * rv.x + (foe.z - s.z) * rv.z >= 0 ? 1 : 0;
    if (Math.abs(Math.abs(rel) - Math.PI / 2) < L.arc && s.aiT <= 0 && s.rl[facing] <= 0) { o.fire = true; s.aiT = rnd(L.gap[0], L.gap[1]); } }
  return o;
}

// ------------------------------------------------------------------ simulation
let time = 0, matchT = 0, phase = 'menu', mode = 'menu', isHost = true;
let holdT = 0;   // start-of-match countdown: ships wait and the clock stands still until it runs out
function drive(s, o, dt) {
  if (holdT > 0) { s.v -= s.v * Math.min(1, 2 * dt); s.turn = 0; return; }
  if (!s.alive || s.board) { if (s.board && !s.cpu) s.board.taps += (o.taps || 0) * boardMult(s); return; }
  let turn = o.turn, thr = o.thr;
  if (o.target != null) { const d = wrap(o.target - s.h); turn = clamp(d * 2.0, -1, 1); if (Math.abs(d) > 1.6) thr = Math.min(thr, 0.5); }
  if (raceOn()) return driveRace(s, o, turn, thr, dt);
  const tro = trOn();
  if (tro) {   // treasure: the race items' timers, and a reel after a blow (mine, homing shell, thunder, kraken, gale)
    s.mb = Math.max(0, (s.mb || 0) - dt); s.gale = Math.max(0, (s.gale || 0) - dt); s.slowT = Math.max(0, (s.slowT || 0) - dt); s.charm = Math.max(0, (s.charm || 0) - dt);
    if (s.stun > 0) {
      s.stun -= dt; s.v -= s.v * Math.min(1, 1.5 * dt); s.turn = 0;
      const p = 1 - Math.max(0, s.stun) / (s.stun0 || 1);
      s.h = wrap(s.stunH + s.stunS * REEL.yaw * Math.sin(Math.PI * p) * (1 - 0.25 * p)); s.roll = s.stunS * REEL.heel * Math.sin(Math.PI * REEL.rocks * p + 0.6) * Math.pow(1 - p, 0.7); s.rollV = 0;
      return;
    }
  }
  if (o.boost && !(s.gale > 0)) startBoost(s);
  // (treasure: faster, and torn sails, water aboard and chain shot slow the hull much less)
  let top = (s.debuff.slow > 0 ? (tro ? 0.8 : 0.6) : 1) * s.st.speed * (tro ? TR.speed * (1 - TR.sails + TR.sails * s.sailFrac()) : 0.35 + 0.65 * s.sailFrac()) * (1 - clamp(s.sink / s.sinkAt, 0, 1) * (tro ? TR.flood : 0.4)) * (s.buffs.wind > 0 ? 1.35 : 1) * (s.boosting ? BOOST.mult : 1) * trSpeed(s);
  if (evActive('storm')) top *= 1 + 0.3 * evRamp() * Math.cos(s.h - ev.w);
  if (tro) { if (s.gale > 0) top *= BOOST.mult; if (s.mb > 0) top *= s.mbK || RB.mb; if (s.slowT > 0) top *= RB.slow; }
  if (s.boosting || s.gale > 0 || s.mb > 0) { thr = 1; s.v += (top - s.v) * Math.min(1, BOOST.acc * dt); }
  else if (thr > 0) s.v += (thr * top - s.v) * (tro ? 1.1 : 0.7) * dt; else if (thr < 0) s.v += (-2.5 - s.v) * 1.0 * dt; else s.v -= s.v * Math.min(1, 1.4 * dt);
  const tr = clamp(turn, -1, 1) * s.st.turn * 1.35 * (tro ? TR.turn : 1) * (s.debuff.slow > 0 ? 0.8 : 1) * (0.55 + 0.45 * Math.min(1, Math.abs(s.v) / 4)) * (s.boosting ? BOOST.turn : 1);
  s.turn += (tr - s.turn) * Math.min(1, dt * 6);
  if (tro && phase === 'play' && (o.item || (o.special && !s.cpu)) && useRItem(s)) return;   // a race item (usable under full sail too)
  if (s.boosting) return;   // guns secured under full sail
  if (o.special && phase === 'play' && s.ammo) { if (fireAuto(s, KIND[s.ammo.t]) && s === me) sfx.special(); }
  else if (o.fire && phase === 'play') fireAuto(s);
}
// race handling: the hull's own table, the wind stored in a hard turn (released as a burst when the bow straightens),
// slipstream, item effects; the guns only fire with shot from a crate
const RB = { boost: 1.32, fill: 13, mb: 1.3, gale: 1.5, slip: 1.13, slow: 0.72, acc: 1.15, turn: 1.5 };   // 【全開の速さ】【帆がたまる秒数】【曲がり加速】【大追い風】【スリップストリーム】【鉤縄で減速】【加速の強さ】【旋回の強さ】
function driveRace(s, o, turn, thr, dt) {
  const R = RS(s);
  s.mb = Math.max(0, (s.mb || 0) - dt); s.gale = Math.max(0, (s.gale || 0) - dt); s.slowT = Math.max(0, (s.slowT || 0) - dt); s.charm = Math.max(0, (s.charm || 0) - dt);
  if (s.stun > 0) {
    s.stun -= dt; s.v -= s.v * Math.min(1, (raceOn() ? 1.5 : 2.6) * dt); s.turn = 0;   // a race: a reeling ship keeps some way on
    const p = 1 - Math.max(0, s.stun) / (s.stun0 || 1);
    if (s.stunW) s.h = wrap(s.h + dt * Math.PI * 2 / (s.stun0 || 1));
    else { s.h = wrap(s.stunH + s.stunS * REEL.yaw * Math.sin(Math.PI * p) * (1 - 0.25 * p)); s.roll = s.stunS * REEL.heel * Math.sin(Math.PI * REEL.rocks * p + 0.6) * Math.pow(1 - p, 0.7); s.rollV = 0; }
    return;
  }
  if (s.air > 0) { s.turn *= 1 - Math.min(1, dt * 3); return; }   // in the air: no rudder, no drag
  if (o.boost && !s.gale) startBoost(s);
  const fast = s.boosting || s.gale > 0 || s.mb > 0;
  let top = R.top * ((course && course.tk[s.type]) || 1) * (s.cu || 1) * shoalK(s) * (0.62 + 0.38 * s.sailFrac()) * (1 - clamp(s.sink / s.sinkAt, 0, 1) * 0.35) * (s.debuff.slow > 0 ? 0.7 : 1) * (s.slowT > 0 ? RB.slow : 1) * (s.rb || 1);
  top *= s.gale > 0 ? RB.gale : s.boosting ? RB.boost : 1;
  if (s.mb > 0) top *= s.mbK || RB.mb;
  if ((s.ss || 0) > 0.8) top *= RB.slip;
  top *= s.zk || 1;   // wind lanes and the whirlpool's rim
  if (fast) { thr = 1; s.v += (top - s.v) * Math.min(1, 3 * dt); }
  else if (thr > 0) s.v += (thr * top - s.v) * RB.acc * R.acc * dt; else if (thr < 0) s.v += (-3 - s.v) * dt; else s.v -= s.v * Math.min(1, 1.2 * dt);
  const ch = (s.dc || 0) > 0.2;   // a turn that is storing wind bites a little harder
  const tr = clamp(turn, -1, 1) * R.turn * RB.turn * (s.debuff.slow > 0 ? 0.85 : 1) * (0.5 + 0.5 * Math.min(1, Math.abs(s.v) / 6)) * (s.boosting || s.gale > 0 ? 0.8 : 1) * (ch ? 1.15 : 1);
  s.turn += (tr - s.turn) * Math.min(1, dt * 6);
  // wind stored in a hard turn at speed; straighten up to let it go
  const tmax = R.turn * RB.turn, hard = Math.abs(s.turn) > tmax * 0.55 && s.v > R.top * 0.5 && !fast;
  if (hard) s.dc = Math.min(2.4, (s.dc || 0) + dt * (R.drift || 1));
  else if (Math.abs(s.turn) < tmax * 0.3 && (s.dc || 0) > 0) {
    if (s.dc >= 0.7) { SIM.bursts++; s.mb = s.dc >= 1.6 ? 1.3 : 0.7; s.mbK = RB.mb * (R.drift ? 1.05 : 1); if (s === me) { sfx.boost(); shake = Math.max(shake, 0.2); } }
    s.dc = 0;
  } else if (!hard) s.dc = Math.max(0, (s.dc || 0) - dt * 0.5);
  if (raceDone(s) || phase !== 'play') return;
  if (o.special && !useRItem(s) && s.ammo) { if (fireAuto(s, KIND[s.ammo.t]) && s === me) sfx.special(); }
  else if (o.fire && s.ammo && !s.boosting) { if (fireAuto(s, KIND[s.ammo.t]) && s === me) sfx.special(); }
}
function collide(s) {
  const rs = raceOn(), tro = trOn();
  const air = s.air > 0, bars = rs && GIM.tideUp.length ? GIM.tideUp : null;
  if (bars && Math.hypot(bars[0].x - s.x, bars[0].z - s.z) < 60) for (const p of s.circles()) for (const c of bars) {
    const dx = p[0] - c.x, dz = p[1] - c.z, d = Math.hypot(dx, dz) || 1e-3, min = c.r + s.rad + 0.1;
    if (d < min) { s.x += dx / d * (min - d); s.z += dz / d * (min - d); s.v *= 0.97; }
  }
  for (const p of s.circles()) for (const c of islesNear(p[0], p[1])) {
    if (air && c.jump) continue;
    const dx = p[0] - c.x, dz = p[1] - c.z, d = Math.hypot(dx, dz) || 1e-3, min = c.r + s.rad + 0.1;
    if (d < min) { s.x += dx / d * (min - d); s.z += dz / d * (min - d); s.v *= rs ? 0.985 : 0.97; }
  }
  for (const o of ships) if (o !== s && o.alive && !((rs || tro) && passes(s, o))) for (const p of s.circles()) for (const q of o.circles()) {
    const dx = p[0] - q[0], dz = p[1] - q[1], d = Math.hypot(dx, dz) || 1e-3, min = s.rad + o.rad;
    if (d < min) { const k = (o.own ? 0.5 : 1) * (rs ? clamp(2 * RS(o).mass / (RS(s).mass + RS(o).mass), 0.4, 1.6) : 1); s.x += dx / d * (min - d) * k; s.z += dz / d * (min - d) * k; s.v *= rs || tro ? 0.997 : 0.99; }   // in a race the heavier hull shoves the lighter one aside
  }
  if (s.boosting) { const b = s.circles()[0]; for (const o of ships) { if (!foeOk(s, o) || o.board || s.ramCd[o.id] > time) continue; if (rs && (matchT < START_GRACE || s.v - o.v * Math.cos(o.h - s.h) < RAM_DV)) continue; if (tro && (s.noRam > time || s.v - o.v * Math.cos(o.h - s.h) < TR.ramDV)) continue;   /* a race: only a real charge counts, not a nudge in the pack */ if (o.circles().some((q) => Math.hypot(b[0] - q[0], b[1] - q[1]) < s.rad + o.rad + 0.4)) { ram(s, o, b); break; } } }
  s.x = clamp(s.x, -world.aw, world.aw); s.z = clamp(s.z, -world.az, world.az);
}
function spawnPoint(id) {
  let best = world.spawns[0], bs = -1;
  const tm = meta[id] && meta[id].team != null ? meta[id].team : null;   // in a team battle only enemies count
  for (const sp of world.spawns) { let m = 1e9; for (const o of ships) if (o.alive && o.id !== id && !(tm != null && teamOf(o) === tm)) m = Math.min(m, Math.hypot(o.x - sp.x, o.z - sp.z)); if (m > bs) { bs = m; best = sp; } }
  return best;
}
function burstConfetti(n) {   // a short shower for a kill streak (the end-of-match one clears the box itself)
  const cf = $('confetti');
  for (let i = 0; i < n; i++) { const c = document.createElement('i'); c.style.left = (Math.random() * 100) + '%'; c.style.background = ['#ffd870', '#ff6f63', '#6fa6ff', '#6fdc7c', '#fff0b8', '#ff9a2a'][i % 6]; c.style.animationDelay = (Math.random() * 0.5) + 's'; c.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg'); cf.appendChild(c); setTimeout(() => c.remove(), 4200); }
}
const streak = {};   // killer id -> { n, t }: sinkings in quick succession
const STREAK_T = 7, STREAK_NAMES = ['', '', 'ダブル撃沈！', 'トリプル撃沈！', '4連続撃沈！', '怒涛の5連続！'];
function die(s) {
  s.alive = false; s.deadT = 0; s.board = null; s.boosting = false;
  const p = new THREE.Vector3(s.x, 1.2, s.z);
  for (let k = 0; k < 3; k++) P.fire.add({ p: p.clone().add(new THREE.Vector3(rnd(-2, 2), rnd(0, 1), rnd(-1, 1))), v: new THREE.Vector3(0, 1, 0), t: 0, life: 0.12, s: 3, color: FIRE_COLS[0] });
  fireAt(p, 40, { burst: 4, big: 2.4, long: 2, spread: 4, green: s.type === 'ghost' });
  smokeAt(p, 26, { dark: true, big: 2.6, long: 2.5 });
  sparksAt(p, 30); splash(p, 30, true);
  for (let k = 0; k < 40; k++) P.debris.add({ p: p.clone().add(new THREE.Vector3(rnd(-3, 3), rnd(0, 2), rnd(-1, 1))), v: new THREE.Vector3(rnd(-6, 6), rnd(5, 12), rnd(-6, 6)), t: 0, rs: new THREE.Vector3(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)), r: new THREE.Euler(), color: s.colorOf([2, 3, 4, 9, 16][k % 5]) });
  spawnPlanks(p, Math.round(10 * s.size), null, null);
  sfx.explode(hearVol(p), hearPan(p)); setTimeout(() => sfx.sink(hearVol(p), hearPan(p)), 250);
  if (s === me || s.lastHitBy === (me && me.id)) { freeze = 0.22; shake = 1; flashT = 0.15; }
  const killer = s.lastHitBy && time - s.lastHitT < 25 ? s.lastHitBy : null;
  if (killer && byId(killer)) {
    const ks = byId(killer), kn = ks.name; feed(kn + ' が ' + s.name + ' を撃沈！');
    if (ks.own) ks.bst = 1;   // a sinking fills the sails again
    const st = !modeOf().streak ? { n: 1 } : streak[killer] = streak[killer] && time - streak[killer].t < STREAK_T ? { n: streak[killer].n + 1, t: time } : { n: 1, t: time };
    if (st.n >= 2) {
      const name = STREAK_NAMES[Math.min(st.n, STREAK_NAMES.length - 1)];
      if (ks === me) { banner(name, 2.2); freeze = Math.max(freeze, 0.22 + 0.08 * Math.min(st.n - 1, 3)); flashT = Math.max(flashT, 0.22); shake = Math.max(shake, 1.2); sfx.streak(st.n); burstConfetti(14 + st.n * 6); }
      else feed(kn + ' の' + name.replace('！', '') + '！');
    }
  }
  else feed(s.name + ' が沈没');
  if (s === me) banner('沈没'); else if (me && killer === me.id && !(streak[killer] && streak[killer].n >= 2)) banner('撃沈！');
  return killer;
}
function removeShip(s, fx) {
  if (fx && s.alive) { smokeAt(new THREE.Vector3(s.x, 1, s.z), 10, { big: 2 }); ring(new THREE.Vector3(s.x, 0, s.z), 16, 3, 1, 0.3); }
  s.dispose(); const i = ships.indexOf(s); if (i >= 0) ships.splice(i, 1);
  if (isHost) roster = roster.filter((r) => r.i !== s.id);
}
let navySeq = 0;
function spawnNavy() {
  const n = Math.min(2, Math.max(1, Math.floor(ships.length / 3)));
  for (let k = 0; k < n && ships.length < 8; k++) {
    const id = 'navy' + (++navySeq), sp = spawnPoint(id);
    roster.push({ i: id, nm: '海軍巡視艦', tp: 'navy', c: 6, o: '', npc: 1 });
    meta[id] = { name: '海軍巡視艦', crew: 6, type: 'navy', kc: {}, npc: true };
    ships.push(new Ship({ id, type: 'navy', crew: 6, name: '海軍巡視艦', own: true, cpu: true, npc: true, ep: 0, x: sp.x, z: sp.z, h: sp.h }));
  }
}
function updateSeaShips() {
  let n = 0;
  for (const s of ships) if (s.alive && n < 8) { seaU.uSh.value[n].set(s.x, s.z, s.h, s.half); seaU.uShB.value[n].set(s.rad, Math.abs(s.v), 0, 0); n++; }
  seaU.uNS.value = n;
}
// ship pictures for the selection cards: each type rendered once, small, then outlined in the pixel style
const previews = {};
function makePreviews() {
  const PW = 168, PH = 100, rt = new THREE.WebGLRenderTarget(PW, PH); rt.texture.colorSpace = THREE.SRGBColorSpace;
  const sc = new THREE.Scene(); sc.add(new THREE.HemisphereLight('#bfe3ff', '#24405a', 1.3));
  const dl = new THREE.DirectionalLight('#fff0d0', 2.6); dl.position.set(-0.55, 1, 0.35); sc.add(dl);
  const buf = new Uint8Array(PW * PH * 4), cv = document.createElement('canvas'); cv.width = PW; cv.height = PH;
  const cx = cv.getContext('2d');
  const prevCol = new THREE.Color(); renderer.getClearColor(prevCol); const prevA = renderer.getClearAlpha();
  renderer.setClearColor(0x000000, 0);
  for (const k of TYPE_KEYS) {
    const b = buildShip(k), m = meshGrid(b.g, (id) => shipColor(k, 0, id), V, b.L / 2, b.WL, b.W / 2, GLOW_IDS);
    const g = new THREE.Group(); g.add(new THREE.Mesh(m.geo, voxMat)); if (m.glowGeo) g.add(new THREE.Mesh(m.glowGeo, glowMat));
    g.rotation.y = 0.55; sc.add(g);
    const span = Math.max(b.L * V * 0.95 * PH / PW, b.H * V * 0.95), tgt = new THREE.Vector3(0, b.H * V * 0.36, 0);
    const cam = new THREE.OrthographicCamera(-span * PW / PH / 2, span * PW / PH / 2, span / 2, -span / 2, 1, 200);
    cam.position.copy(tgt).add(new THREE.Vector3(0, Math.sin(0.5), Math.cos(0.5)).multiplyScalar(60)); cam.lookAt(tgt);
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(sc, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, PW, PH, buf);
    const img = cx.createImageData(PW, PH), d = img.data;
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) { const si = ((PH - 1 - y) * PW + x) * 4, di = (y * PW + x) * 4; d[di] = buf[si]; d[di + 1] = buf[si + 1]; d[di + 2] = buf[si + 2]; d[di + 3] = buf[si + 3] > 8 ? 255 : 0; }
    const solid = (x, y) => x >= 0 && y >= 0 && x < PW && y < PH && d[(y * PW + x) * 4 + 3] === 255;
    const edge = [];
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) if (!solid(x, y) && (solid(x + 1, y) || solid(x - 1, y) || solid(x, y + 1) || solid(x, y - 1))) edge.push((y * PW + x) * 4);
    for (const i of edge) { d[i] = 6; d[i + 1] = 25; d[i + 2] = 43; d[i + 3] = 255; }
    cx.clearRect(0, 0, PW, PH); cx.putImageData(img, 0, 0); previews[k] = cv.toDataURL();
    sc.remove(g); m.geo.dispose(); if (m.glowGeo) m.glowGeo.dispose();
  }
  renderer.setRenderTarget(null); renderer.setClearColor(prevCol, prevA); rt.dispose();
}
function respawnOwn(s) {
  const sp = raceOn() ? raceSpawn(s.id) : trOn() && matchTr.r === 'haul' ? trPort(s.id) : spawnPoint(s.id);
  const n = new Ship({ id: s.id, type: s.type, crew: s.crew, name: s.name, own: true, cpu: s.cpu, ep: s.ep + 1, x: sp.x, z: sp.z, h: sp.h });
  n.opSeq = 0; s.dispose(); ships[ships.indexOf(s)] = n; if (s === me) me = n;
  ring(new THREE.Vector3(n.x, 0, n.z), 20, 4, 1, 0.3);
}
function update(dt) {
  time += dt; seaU.uTime.value = time;
  if (phase === 'play' && holdT > 0) {
    const n0 = Math.ceil(holdT); holdT -= dt; const n1 = Math.ceil(holdT);
    if (holdT <= 0) { holdT = 0; banner('出航！', 1.4); sfx.horn(); } else if (n1 !== n0) { banner(String(n1), 1); sfx.pop(); }
  }
  if (phase === 'play' && holdT <= 0) matchT += dt;
  if (phase === 'play' && isHost && holdT <= 0) {
    if (raceOn()) hostRace(); else hostEvents(dt);
    if (phase === 'play' && !raceOn() && matchT >= nextItemT && items.length < 3 + ships.length) {
      nextItemT = matchT + rnd(7, 10.5) * 4 / (ships.length + 2); const pos = openWater(Math.random, 8);
      hostItems.push({ i: ++itemSeq, t: Math.random() < 0.55 ? BUFF_KEYS[(Math.random() * BUFF_KEYS.length) | 0] : AMMO_KEYS[(Math.random() * AMMO_KEYS.length) | 0], x: r2(pos.x), z: r2(pos.z) });
    }
    hostItems = hostItems.filter((it) => !claimed.has(it.i));
    syncItems(hostItems);
    if (phase === 'play' && matchT >= (raceOn() ? RACE_TIME : MATCH_TIME)) endMatch();
  }
  if (phase === 'play' || phase === 'end') updateEvents(dt);
  if (phase === 'end') endFx(dt);
  moodT -= dt;
  if (moodT <= 0) {                     // the music follows the sea: storm, kraken, whirlpool, navy patrol
    moodT = 0.2; const on = phase === 'play';
    setMood({ storm: on ? seaU.uStorm.value : 0, kraken: on && evActive('kraken') ? evRamp() : 0, whirl: on && evActive('whirl') ? evRamp() : 0, navy: on && evActive('navy') ? evRamp() : 0 });
  }
  let repRebuilt = false;
  for (const s of ships) trackBoard(s);
  for (const s of ships.slice()) {
    if (!s.boosting) { s.rl[0] = Math.max(0, s.rl[0] - dt); s.rl[1] = Math.max(0, s.rl[1] - dt); }
    if (s.own) { if (s.boosting) { s.bst -= dt / BOOST.t; if (s.bst <= 0 || !s.alive || s.board) { s.bst = Math.max(0, s.bst); s.boosting = false; } } else if (phase === 'play' && holdT <= 0) s.bst = Math.min(1, s.bst + dt / (raceOn() ? RB.fill : BOOST.fill)); }
    s.shield = Math.max(0, s.shield - dt); s.flashT -= dt;
    for (const k in s.buffs) s.buffs[k] = Math.max(0, s.buffs[k] - dt);
    for (const k in s.debuff) s.debuff[k] = Math.max(0, s.debuff[k] - dt);
    if (s.own && s.alive && s.debuff.burn > 0) { s.burnT -= dt; if (s.burnT <= 0) { s.burnT = 0.9; ownHit(s, Math.floor(rnd(4, s.L - 4)), Math.floor(rnd(s.b.deck - 2, s.b.deck + 8)), Math.round(s.CZ + rnd(-s.W / 3, s.W / 3)), 1.5, s.lastHitBy || 'fire', new THREE.Vector3(0, 0, 1), 0); sfx.burn(hearVol(s)); } }
    if ((flagsOf(s) & FL.slow) && s.alive && Math.random() < dt * 10) { const a = Math.random() * 6.28; P.sparks.add({ p: new THREE.Vector3(s.x + Math.cos(a) * s.half * 0.9, 0.3, s.z + Math.sin(a) * s.rad * 1.3), v: new THREE.Vector3(0, -0.5, 0), t: 0, life: 0.7, color: C('#c8d4e4') }); }
    if ((flagsOf(s) & FL.burn) && s.alive && Math.random() < dt * 30) { const p = new THREE.Vector3(s.x + rnd(-s.half, s.half) * 0.8, rnd(1, 3), s.z + rnd(-s.rad, s.rad)); fireAt(p, 3, { big: 1.8, long: 1.4 }); if (Math.random() < 0.4) smokeAt(p, 1, { dark: true }); }
    if (s.own) {
      if (s.alive) {
        checkBoarding(s); updateBoard(s, dt);
        const inp = phase === 'menu' ? { thr: 0.25, turn: 0.25, target: null, fire: false } : s === me && !AUTO && !raceDone(s) ? playerInput() : (s.cpu || s === me ? aiInput(s, dt) : { thr: 0, turn: 0, target: null, fire: false });
        drive(s, inp, dt);
        s.h = wrap(s.h + s.turn * dt);
        const f = s.fwd(), px = s.x, pz = s.z; s.x += f.x * s.v * dt; s.z += f.z * s.v * dt;
        collide(s);
        if (raceOn()) { raceGate(s, px, pz); updateRaceShip(s, dt); } else if (trOn()) itemHazards(s);
        // water comes in through the holes over time (more holes, faster, but with diminishing returns) and the pumps
        // slowly take it out, so a waterline volley leaves seconds to repair or flee instead of sinking at once
        const lr = s.leak / Math.max(s.size, 0.95);   // a small hull no longer floods faster for the same holes
        // out of the line of fire (no hit for 1.5 s and no foe within SAFE_R) the crew patches the lowest holes and works the pumps harder, so
        // running away from a fight can save a leaking ship even with no wood around
        const safe = !ships.some((o) => o !== s && o.alive && !(s.npc && o.npc) && Math.hypot(o.x - s.x, o.z - s.z) < SAFE_R);   // only once no foe is close: an escape, not a lull in a knife fight
        const calm = safe ? clamp((time - s.lastHitT - CALM_DELAY) / 2, 0, 1) : 0;
        if (calm > 0 && s.leak > 0) s.repairQ += (1.5 + 2.5 * calm) * s.size * dt;
        if (raceOn() && s.own && s.lost.length) s.repairQ += RACE_FIX * s.size * dt;
        if (trOn() && s.lost.length) s.repairQ += TR.fix * s.size * dt;   // treasure: the crew patches as it sails, so a chase goes on   // a race: the crew patches as it sails (no stopping to fight it out), so a battered ship can still come back   // only plugs holes near the waterline; shot-away topsides need wood
        const inflow = (s.board ? BOARD_FLOOD : 1) * (raceOn() ? RACE_FLOOD : trOn() ? 0.6 : 1) * s.sinkAt * FLOOD_K * lr / (lr + 90) * (1 - 0.4 * calm), drain = s.sinkAt * (0.03 + 0.12 * calm);   // the crew also bails while out of fire
        s.water = clamp((s.water || 0) + (inflow - drain) * dt, 0, s.sinkAt * 1.2);
        s.sink += (s.water - s.sink) * Math.min(1, dt * 2);
        if (s === me) { const f = s.hp(); if (f < 0.35 && !s.warned) { s.warned = true; toast('危ない！ 逃げるか木材を拾え', '#4fb3e8'); sfx.horn(); } if (f > 0.5) s.warned = false; }
        s.list += (s.listT - s.list) * Math.min(1, dt);
        if (s.st.regen && s.lost.length) s.repairQ += s.st.regen * dt;
        if (s.repairQ >= (s.st.regen ? 1 : 3)) { const h0 = s === me ? s.hp() : 0; const did = repair(s, Math.min(4, Math.floor(s.repairQ))); if (s === me && did) { healAcc += Math.max(0, s.hp() - h0); healT = 0.7; }   /* patches land in small batches: fewer mesh rebuilds on phones */ s.repairQ -= did || s.repairQ; s.pendRep += did; }
        if (!s.lost.length) s.repairQ = 0;
        s.repFlushT -= dt; if (s.repFlushT <= 0) { s.repFlushT = 1.0; flushRep(s); }
        if (s.hp() <= 0 && phase !== 'menu') { trDrop(s, true); const killer = die(s); if (killer) { const bl = bountyNow(), bonus = killer !== s.id && bl.includes(s.id) && !bl.includes(killer) ? 2 : 1; meta[s.id].kc[killer] = (meta[s.id].kc[killer] || 0) + bonus; } }
      } else {
        s.deadT += dt; s.sink += dt * 1.4; s.roll += dt * 0.25 * (s.list >= 0 ? 1 : -1);
        if (s.deadT > (raceOn() ? RACE_RESPAWN : RESPAWN_T) && phase === 'play') { if (s.npc) { removeShip(s, false); continue; } respawnOwn(s); continue; }
      }
    } else remoteShip(s, dt);
    // shared look: wake, smoke from damage, buff aura, roll
    if (s.own) s.airY = s.air > 0 ? JUMP.h * Math.sin(Math.PI * (1 - s.air / (s.air0 || JUMP.t))) : 0;
    if (!s.own) {   // a remote ship that reels: its owner sends the heading, the heel is played here
      if (s.fl & FL.reel) { if (!(s.reelT >= 0)) { s.reelT = 0; s.reelS = Math.random() < 0.5 ? -1 : 1; reelFx(s, s.reelS); } s.reelT += dt; const p = Math.min(1, s.reelT / 0.9); s.roll = s.reelS * REEL.heel * Math.sin(Math.PI * REEL.rocks * p + 0.6) * Math.pow(1 - p, 0.7); s.rollV = 0; }
      else s.reelT = -1;
    }
    if (s.own) { /* airY above */ } else if (s.fl & FL.air) { s.airT = (s.airT || 0) + dt; s.airY = JUMP.h * Math.sin(Math.PI * Math.min(1, s.airT / JUMP.t)); } else { s.airT = 0; s.airY = 0; }
    if (!s.alive) s.aura.visible = false;   // a sunk ship must not leave its buff ring floating on the water
    if (s.alive) {
      s.wakeT -= dt;
      const f = s.fwd();
      const bo = isBoost(s);
      if (bo && Math.random() < dt * 40) { const r = s.right(), side = Math.random() < 0.5 ? 1 : -1, bp = new THREE.Vector3(s.x + f.x * (s.half - 0.5), 0.3, s.z + f.z * (s.half - 0.5)).addScaledVector(r, side * s.rad * 0.8);
        P.foam.add({ p: bp, v: r.clone().multiplyScalar(side * rnd(3, 6)).add(new THREE.Vector3(0, rnd(2, 4), 0)).addScaledVector(f, -2), t: 0, life: 0.6, s: 0.32 });
        if (Math.random() < 0.4) P.sparks.add({ p: bp.clone(), v: f.clone().multiplyScalar(-rnd(4, 8)).add(new THREE.Vector3(0, rnd(0.5, 2), 0)), t: 0, life: 0.35, color: C('#e8fbff') }); }
      if (s.wakeT <= 0 && Math.abs(s.v) > 1.2) {
        s.wakeT = bo ? 0.02 : 0.05; const r = s.right(), st = new THREE.Vector3(s.x - f.x * s.half, 0.03, s.z - f.z * s.half);
        void st;
        if (Math.random() < 0.6) P.foam.add({ p: new THREE.Vector3(s.x + f.x * s.half, 0.03, s.z + f.z * s.half).addScaledVector(r, rnd(-1, 1)), v: r.clone().multiplyScalar(rnd(-1.6, 1.6)), t: 0, life: 0.7, s: 0.22 });
      }
      const hurt = 1 - s.hullFrac() + s.sink / s.sinkAt;
      if (hurt > 0.25 && s.lost.length) { s.smokeT -= dt; if (s.smokeT <= 0) { s.smokeT = 0.35 / hurt; const o = s.lost[(Math.random() * s.lost.length) | 0]; if (o.y > s.WL) { const p = s.world(o.x, o.y, o.z); smokeAt(p, 1, { dark: true }); fireAt(p, 2, { green: s.type === 'ghost' }); } } }
      { const f = flagsOf(s), bk = f & FL.burn ? 'burn' : f & FL.slow ? 'slow' : TIMED.find((k) => f & FL[k]) || null; s.aura.visible = !!bk; if (bk) { s.aura.material.color.set(bk === 'burn' ? '#ff4a2a' : bk === 'slow' ? '#9aa6b4' : BUFFS[bk].col); s.aura.position.set(s.x, 0.06, s.z); s.aura.rotation.y = s.h; const k = 1 + Math.sin(time * 6) * 0.05; s.aura.scale.set((s.half + 1) * k, (s.rad + 1.2) * k, 1); } }
      s.auraT -= dt;
      if (s.auraT <= 0) { s.auraT = 0.1; const fl = flagsOf(s); for (const k of TIMED) if (fl & FL[k]) { const a = Math.random() * 6.28; P.sparks.add({ p: new THREE.Vector3(s.x + Math.cos(a) * s.half * 0.8, 0.2, s.z + Math.sin(a) * s.rad * 1.4), v: new THREE.Vector3(0, rnd(1, 2.5), 0), t: 0, life: 0.6, color: C(BUFFS[k].col) }); } }
      if (s.shield > 0 && Math.random() < dt * 20) { const a = Math.random() * 6.28; P.sparks.add({ p: new THREE.Vector3(s.x + Math.cos(a) * s.half, rnd(0, 2), s.z + Math.sin(a) * s.half), v: new THREE.Vector3(0, 1, 0), t: 0, life: 0.4, color: C('#bfefff') }); }
    }
    s.rollV += (-s.roll * 6 - s.rollV * 1.8) * dt; s.roll += s.rollV * dt;
    if (s.alive) s.roll = clamp(s.roll, -0.35, 0.35);
    s.place();
    // hits rebuild at once; repairs are batched (at most one such rebuild per frame) so meshing stays cheap
    s.rebuildCd--; s.repCd = (s.repCd || 0) - dt;
    if (s.dirty && s.rebuildCd <= 0) s.rebuild();
    else if (s.dirtyRep && s.repCd <= 0 && !repRebuilt) { s.rebuild(); repRebuilt = true; }
    s.mat.emissive.setScalar(s.flashT > 0 ? 0.9 : 0);
  }
  if (raceOn()) updateRace(dt);
  shadeT -= dt; if (shadeT <= 0) { shadeT = 0.4; shadeIsles(false); }
  sea.position.set(Math.round(camT.x / 10) * 10, 0, Math.round(camT.z / 10) * 10);
  updateFog();   // the sea goes along with the camera: a big course has water to its far edges (the waves are drawn in world space)
  updateBattles(dt); if (lastBoard) { lastBoard.t -= dt; if (lastBoard.t <= 0) lastBoard = null; }
  updateSeaShips(); updateBalls(dt); updateFallers(dt); updatePlanks(dt); updateItems(dt); updateTreasure(dt); updateParticles(dt);
}
// a ship whose owner has sent nothing new for a while has lost its link: it blinks, shows 「通信中断」, and is out of
// the fight (balls pass through, nobody aims at or boards it) until its owner is back or the host hands it to a CPU
const STALE_T = 1.5, TAKEOVER_T = 15;
function remoteShip(s, dt) {
  const n = s.net; if (!n) return;
  s.stale = phase === 'play' && !!net && net.connected !== false && !net.reconnecting && (performance.now() - Math.max(n.at, linkBackAt)) / 1000 > STALE_T;
  const age = Math.min(0.5, (performance.now() - n.at) / 1000 + (n.lat || 0)), k = Math.min(1, dt * 12);   // time since the data left its owner: since it arrived, plus the link delay
  const tx = n.x + Math.cos(n.h) * n.v * age, tz = n.z - Math.sin(n.h) * n.v * age;
  s.x += (tx - s.x) * k; s.z += (tz - s.z) * k; s.h = wrap(s.h + wrap(n.h - s.h) * k); s.v = n.v; s.turn = n.turn;
  s.roll += (n.roll - s.roll) * k; s.list += (n.list - s.list) * k;
  if (n.alive) s.sink += (n.sink - s.sink) * k;
  else { if (s.alive) die(s); s.sink += dt * 1.4; }
}
function updateBalls(dt) {
  for (const pool of [P.balls, P.gballs]) {
    for (const b of pool.items) stepBall(b, dt);
    pool.items = pool.items.filter((b) => !b.dead);
  }
}
// one ball, one step: rides with its ship until it fires, then flies, hits ships, islands or the sea.
// ff: a fast-forward step (a volley that arrived late from another device catching up), drawn without a trail
function stepBall(b, dt, ff = false) {
  if (b.dead) return;
  const owner = b.ship;
  if (b.delay > 0) { b.delay -= dt; if (owner && owner.alive) b.p.addScaledVector(owner.fwd(), owner.v * dt); if (b.delay <= 0) muzzle(b); return; }
  b.trailT -= dt; if (b.trailT <= 0 && !ff) {   // no trail for the stretch a late volley skips
    b.trailT = 0.03; P.smoke.add({ p: b.p.clone(), v: new THREE.Vector3(0, 0.3, 0), t: 0, life: b.kind ? 0.8 : 0.4, s: b.kind ? 0.22 : b.ghost ? 0.16 : 0.12, color: b.ghost ? C('#7dffb0') : b.kind === 1 ? C('#3a3a40') : C('#d8d8d8') });
    if (b.kind === 1) fireAt(b.p, 2, { burst: 0.2 });
    if (b.kind === 3) fireAt(b.p, 3, { burst: 0.3, big: 1.2 });
    if (b.kind === 2) P.sparks.add({ p: b.p.clone(), v: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)), t: 0, life: 0.3, color: C('#c8d4e4') });
  }
  for (let k = 0; k < 3 && !b.dead; k++) {
    b.p.addScaledVector(b.v, dt / 3); b.v.y -= G * dt / 3;
    for (const s of ships) {
      if (s.id === b.owner || !s.alive || s.stale || raceDone(s) || (s.npc && b.ship && b.ship.npc) || (b.ship && ally(s, b.ship)) || Math.hypot(b.p.x - s.x, b.p.z - s.z) > s.half + 2) continue;
      const lp = s.local(b.p), [vx, vy, vz] = s.toVox(lp), g = s.grid;
      if (g.get(vx, vy, vz) || g.get(vx + 1, vy, vz) || g.get(vx - 1, vy, vz) || g.get(vx, vy, vz + 1) || g.get(vx, vy, vz - 1) || g.get(vx, vy + 1, vz)) {
        b.dead = true; if (HIT_HOOK) HIT_HOOK(b.owner, s.id);
        if (s.shield > 0) { sparksAt(b.p, 8); sfx.clash(); break; }
        if (s.own) { const dl = b.v.clone().normalize().transformDirection(s.inv); ownHit(s, vx, vy, vz, rnd(2.6, 3.3) * b.pow * (s.st.armor || 1) * (b.kind === 1 ? 1.5 : 1) * (s.buffs.guard > 0 ? 0.6 : 1) * (1 + FLOOD_DMG * clamp(s.sink / s.sinkAt, 0, 1)) * (s.board && s.board.with !== b.owner ? 0.5 : 1), b.owner, dl, b.kind); if (b.kind === 2) s.debuff.slow = 6; if (b.kind === 3) s.debuff.burn = 6; }
        else { sparksAt(b.p, 6, null, b.ghost); }      // the owner's device sends the real damage
        break;
      }
    }
    if (b.dead) break;
    for (const c of world.isles) if (b.p.y < (c.rock ? 2.4 : 2.0) && Math.hypot(b.p.x - c.x, b.p.z - c.z) < c.r - 0.3) { b.dead = true; smokeAt(b.p, 3); sparksAt(b.p, 5); break; }
    if (!b.dead && b.p.y < 0) { b.dead = true; splash(b.p, 9); sfx.splash(hearVol(b.p), hearPan(b.p)); }
  }
  b.life -= dt; if (b.life < 0) b.dead = true;
}
function updateFallers(dt) {
  for (let i = fallers.length - 1; i >= 0; i--) {
    const f = fallers[i]; f.t += dt;
    if (f.ang < 1.45) { f.av += dt * 1.6; f.ang = Math.min(1.45, f.ang + f.av * dt); f.pivot.quaternion.setFromAxisAngle(f.axis, f.ang); }
    else { f.vy -= G * 0.25 * dt; f.holder.position.y += f.vy * dt; }
    if (!f.splashed && (f.ang > 1.3 || f.t > 2)) {
      f.splashed = true; const p = new THREE.Vector3(); f.pivot.getWorldPosition(p);
      const tip = new THREE.Vector3(0, Math.min(6, f.tall * 0.6), 0).applyQuaternion(f.pivot.getWorldQuaternion(new THREE.Quaternion())).add(p);
      splash(tip, 22, f.n > 80); shake = Math.max(shake, 0.4 * hearVol(tip)); sfx.splash(hearVol(tip), hearPan(tip));
      spawnPlanks(tip, Math.max(2, Math.round(f.n / 14)), null, f.ship);
    }
    if (f.t > 4.5) { scene.remove(f.holder); f.pivot.children[0].geometry.dispose(); fallers.splice(i, 1); }
  }
}
function updatePlanks(dt) {
  for (const p of P.planks.items) {
    p.t += dt; p.v.multiplyScalar(1 - dt * 1.2); p.p.addScaledVector(p.v, dt); p.rot += dt * 0.3;
    if (evActive('whirl')) { const dx = ev.x - p.p.x, dz = ev.z - p.p.z, d = Math.hypot(dx, dz) || 1; if (d < 14) { p.p.x += (dx / d * 2 - dz / d * 3) * dt; p.p.z += (dz / d * 2 + dx / d * 3) * dt; } }
    for (const s of ships) {
      if (!s.alive || (p.src === s && p.t < (raceOn() ? 1.2 : 8))) continue;   // (a racer can pick up its own planks)
      const d = s.axisDist(p.p.x, p.p.z);
      if (d < s.rad + 2.5) { const f = s.fwd(), along = clamp((p.p.x - s.x) * f.x + (p.p.z - s.z) * f.z, -s.half, s.half); const cx = s.x + f.x * along, cz = s.z + f.z * along; p.v.x += (cx - p.p.x) / (d || 1) * 9 * dt; p.v.z += (cz - p.p.z) / (d || 1) * 9 * dt; }
      if (d < s.rad + 0.2) { p.dead = true; if (s.own) { s.repairQ += 14; s.wood++; } if (s === me) sfx.pickup(); break; }
    }
    if (p.t > p.life) p.dead = true;
  }
  P.planks.items = P.planks.items.filter((p) => !p.dead);
}
function updateItems(dt) {
  for (const it of items) {
    it.g.position.y = Math.sin(time * 2 + it.i) * 0.08; it.g.rotation.y += dt * 0.8; it.ring.scale.setScalar(1 + Math.sin(time * 4) * 0.12);
    for (const s of ships) if (s.own && s.alive && s.axisDist(it.x, it.z) < s.rad + 1.2) {
      applyItem(s, it.t); takenIds.push(it.i); if (takenIds.length > 20) takenIds.shift(); claimed.add(it.i);
      dropItem(it); it.dead = true; break;
    }
  }
  items = items.filter((it) => !it.dead);
}
function updateParticles(dt) {
  for (const d of P.debris.items) { d.t += dt; d.v.y -= G * dt; d.p.addScaledVector(d.v, dt); d.r.x += d.rs.x * dt; d.r.y += d.rs.y * dt; if (d.p.y < 0) { d.dead = true; if (Math.random() < 0.15) ring(d.p, 6, 1, 0.4, 0.16); } }
  P.debris.items = P.debris.items.filter((d) => !d.dead);
  for (const s of P.smoke.items) { s.t += dt; s.p.addScaledVector(s.v, dt); s.v.multiplyScalar(1 - dt * 0.8); }
  P.smoke.items = P.smoke.items.filter((s) => s.t < s.life);
  for (const s of P.fire.items) { s.t += dt; s.p.addScaledVector(s.v, dt); s.v.multiplyScalar(1 - dt * 2); }
  P.fire.items = P.fire.items.filter((s) => s.t < s.life);
  for (const s of P.sparks.items) { s.t += dt; s.v.y -= G * 0.6 * dt; s.p.addScaledVector(s.v, dt); }
  P.sparks.items = P.sparks.items.filter((s) => s.t < s.life && s.p.y > -0.2);
  for (const f of P.foam.items) { f.t += dt; f.p.addScaledVector(f.v, dt); f.v.multiplyScalar(1 - dt * 2); }
  P.foam.items = P.foam.items.filter((f) => f.t < f.life);
  for (const d of P.drops.items) { d.t += dt; d.v.y -= G * 0.8 * dt; d.p.addScaledVector(d.v, dt); }
  P.drops.items = P.drops.items.filter((d) => d.p.y > -0.1 && d.t < 2.5);
  for (const r of P.rain.items) { r.t += dt; r.p.addScaledVector(r.v, dt); if (r.p.y < 0) { r.dead = true; if (Math.random() < 0.12) P.foam.add({ p: new THREE.Vector3(r.p.x, 0.03, r.p.z), v: new THREE.Vector3(), t: 0, life: 0.3, s: 0.15 }); } }
  P.rain.items = P.rain.items.filter((r) => !r.dead);
  for (const m of P.motes.items) { m.t += dt; m.v.y -= (m.g || 0) * dt; if (m.sway) m.p.x += Math.sin(m.t * m.sway + m.ph) * dt * 0.8; m.p.addScaledVector(m.v, dt); }
  P.motes.items = P.motes.items.filter((m) => m.t < m.life && m.p.y > -0.3);
  for (const c of P.crew.items) c.t += dt;
  P.crew.items = P.crew.items.filter((c) => c.t < c.life);
}
function drawPools() {
  flushPool(P.debris, (o, d) => { d.position.copy(o.p); d.rotation.copy(o.r); d.scale.setScalar(1); });
  for (const pool of [P.balls, P.gballs]) flushPool(pool, (o, d) => { d.position.copy(o.p); d.rotation.set(0, o.kind === 2 ? time * 22 : 0, 0); if (o.delay > 0) d.scale.setScalar(0.001); else if (o.kind === 2) d.scale.set(3.2, 0.7, 0.7); else d.scale.setScalar(o.kind === 4 ? 0.75 : o.kind ? 1.45 : 1); });
  flushPool(P.smoke, (o, d) => { const k = o.t / o.life; d.position.copy(o.p); d.rotation.set(o.t, o.t * 0.7, 0); d.scale.setScalar(o.s * (1 + k * 1.6) * (1 - k * k)); });
  flushPool(P.fire, (o, d) => { const k = o.t / o.life; d.position.copy(o.p); d.rotation.set(o.t * 3, o.t * 2, 0); d.scale.setScalar(o.s * (1 - k * 0.8)); });
  flushPool(P.sparks, (o, d) => { d.position.copy(o.p); d.rotation.set(0, 0, 0); d.scale.setScalar(1 - o.t / o.life * 0.6); });
  flushPool(P.foam, (o, d) => { const k = o.t / o.life; d.position.copy(o.p); d.rotation.set(0, 0, 0); d.scale.set(o.s * (1 - k), 1, o.s * (1 - k)); });
  flushPool(P.drops, (o, d) => { d.position.copy(o.p); d.rotation.set(0, 0, 0); d.scale.setScalar(1); });
  flushPool(P.planks, (o, d) => { d.position.set(o.p.x, 0.04 + Math.sin(time * 2 + o.ph) * 0.05, o.p.z); d.rotation.set(Math.sin(time * 1.7 + o.ph) * 0.12, o.rot, 0); const k = o.life - o.t < 1 ? o.life - o.t : 1; d.scale.setScalar(Math.max(0.01, k)); });
  flushPool(P.rain, (o, d) => { d.position.copy(o.p); d.rotation.set(0.15, 0, 0.1); d.scale.setScalar(1); });
  flushPool(P.motes, (o, d) => { const k = o.t / o.life, f = Math.min(1, k * 5, (1 - k) * 3); d.position.copy(o.p); d.rotation.set(o.t * (o.spin || 0), o.ph + o.t * (o.spin || 0) * 0.7, 0); if (o.flat) d.scale.set(o.s * f * (o.sx || 1), 0.15, o.s * f); else d.scale.setScalar(o.s * f); });
  flushPool(P.bridge, (o, d) => { d.position.copy(o.p); d.rotation.set(0, o.yaw, 0); d.scale.set(o.len, 1, 1); });
  for (const k in SOL) for (const pool of [SOL[k].body, SOL[k].rest]) flushPool(pool, (o, d) => { d.position.copy(o.p); d.rotation.set(o.swing * 0.35, o.yaw, 0, 'YXZ'); d.scale.setScalar(1); });
  flushPool(P.crew, (o, d) => { const k = o.t / o.life; d.position.lerpVectors(o.a, o.b, k); d.position.y += Math.sin(k * Math.PI) * 2; d.rotation.set(0, 0, k * 6); d.scale.setScalar(1); });
}

// ------------------------------------------------------------------ camera, labels, HUD
function updateCamera(dt) {
  const s = (phase === 'end' && byId(winnerId)) || me || ships[0]; if (!s) return;
  const want = new THREE.Vector3(s.x, 0, s.z).addScaledVector(s.fwd(), raceOn() ? Math.min(s.v * 0.5, FH * camK * 0.3) : s.v * 0.35);
  if (raceOn() && phase !== 'end') {   // a wide bay pulls the view back, and so does full speed; quantised so the pixels hold still
    let hw = 26, bd = 1e9; const W = course.path;
    for (let i = 0; i < W.length; i++) { const a = W[i], b = W[(i + 1) % W.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz, t = clamp(((s.x - a[0]) * dx + (s.z - a[1]) * dz) / l2, 0, 1), d = Math.hypot(s.x - a[0] - dx * t, s.z - a[1] - dz * t); if (d < bd) { bd = d; hw = a[2] + (b[2] - a[2]) * t; } }
    const kt = course.cam * clamp(Math.sqrt(hw / 26), 0.92, 1.3) * (isBoost(s) ? 1.08 : 1);
    camKs += (kt - camKs) * Math.min(1, dt * 1.2); const q = Math.round(camKs * 40) / 40; if (q !== camK) { camK = q; camProj(); }
  }
  if (phase === 'menu') want.set(s.x - 9, 0, s.z - 9);   // keep the showcase ship clear of the title, low on the right
  camT.lerp(want, Math.min(1, dt * 3));
  const tex = FH * camK / rtH, Pc = camT.clone().addScaledVector(camDir, 80);
  const r = Math.round(Pc.x / tex) * tex, u = Math.round(Pc.dot(camUp) / tex) * tex, f = Pc.dot(camDir);
  camera.position.set(r, 0, 0).addScaledVector(camUp, u).addScaledVector(camDir, f);
  if (shake > 0.01) { camera.position.x += rnd(-1, 1) * shake * 0.3; camera.position.addScaledVector(camUp, rnd(-1, 1) * shake * 0.3); }
  shake *= Math.pow(0.01, dt);
  sun.position.copy(camT).addScaledVector(SUN, 60); sun.target.position.copy(camT); sun.target.updateMatrixWorld();
  flashT = Math.max(0, flashT - dt); post.uniforms.uFlash.value = flashT > 0 ? flashT * 1.1 : 0;
}
const tmpV = new THREE.Vector3();
function updateItemLabels() {
  for (const it of items) {
    const show = phase === 'play';
    it.lab.style.display = show ? 'flex' : 'none'; if (!show) continue;
    tmpV.set(it.x, 2.6, it.z).project(camera);
    let x = (tmpV.x + 1) / 2 * innerWidth, y = (1 - tmpV.y) / 2 * innerHeight;
    const off = x < 30 || y < 70 || x > innerWidth - 30 || y > innerHeight - 30;
    x = clamp(x, 30, innerWidth - 30); y = clamp(y, 70, innerHeight - 30);
    it.lab.classList.toggle('edge', off);
    it.lab.style.transform = `translate(${x | 0}px, ${y | 0}px) translate(-50%, -100%)`;
  }
}
// the ram mark: a ring round the ship ahead that your bow would hit. Yellow = boost (Q) now to ram it,
// red = boosting and fast enough, it will be a ram; grey = boosting but not faster than it by enough
const ramMat = new THREE.MeshBasicMaterial({ color: '#ffd23a', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
const ramMk = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40), ramMat); ramMk.rotation.x = -Math.PI / 2; ramMk.visible = false; ramMk.renderOrder = 21; scene.add(ramMk);
function ramTarget(s) {
  let best = null, bd = RAM_SEE; const f = s.fwd(), rs = raceOn();
  for (const o of ships) {
    if (!foeOk(s, o) || o.board || s.ramCd[o.id] > time || ((rs || trOn()) && passes(s, o))) continue;
    const dx = o.x - s.x, dz = o.z - s.z, fd = dx * f.x + dz * f.z, lat = Math.abs(dx * f.z - dz * f.x);
    if (fd < s.half * 0.4 || fd > bd || lat > s.rad + o.rad + 1.2) continue;
    best = o; bd = fd;
  }
  return best;
}
function updateRamMark() {
  const el = $('ramtip'), s = me;
  const ok = s && s.alive && phase === 'play' && holdT <= 0 && !(raceOn() && matchT < START_GRACE) && modeOf().boost && !NO_BOOST && !s.board && !raceDone(s) && (s.boosting || s.bst >= BOOST.min);
  const o = ok ? ramTarget(s) : null;
  ramMk.visible = !!o; el.style.display = o ? 'block' : 'none'; if (!o) return;
  const fast = trOn() ? !(s.noRam > time) && s.v - o.v * Math.cos(o.h - s.h) >= TR.ramDV : !raceOn() || s.v - o.v * Math.cos(o.h - s.h) >= RAM_DV, st = !s.boosting ? 'ready' : fast ? 'hot' : 'slow';
  ramMat.color.set(st === 'hot' ? '#ff4a2a' : st === 'slow' ? '#b8c0c8' : '#ffd23a');
  ramMat.opacity = st === 'hot' ? 0.65 + 0.3 * Math.sin(time * 18) : 0.8;
  ramMk.scale.setScalar((o.half + 1.6) * (st === 'ready' ? 1 + 0.06 * Math.sin(time * 6) : 1)); ramMk.position.set(o.x, 0.4, o.z);
  const t = st === 'hot' ? '体当たり！' : st === 'slow' ? '速さが足りない' : '全開(Q)で体当たり';
  if (el.textContent !== t) el.textContent = t;
  if (el.className !== st) el.className = st;
  tmpV.set(o.x, 1, o.z).project(camera);
  el.style.transform = `translate(${((tmpV.x + 1) / 2 * innerWidth) | 0}px, ${((1 - tmpV.y) / 2 * innerHeight) | 0}px) translate(-50%, 20%)`;
}
function updateLabels() {
  updateItemLabels(); updateBounty(); updateRamMark();
  for (const s of ships) {
    const show = phase !== 'menu' && s.alive;
    s.label.style.display = show ? 'block' : 'none'; if (!show) continue;
    if (s.label.classList.contains('bounty') !== bountyIds.includes(s.id)) s.label.classList.toggle('bounty', bountyIds.includes(s.id));   // respawned ships get a new label
    tmpV.set(s.x, 6.5 + s.size * 2, s.z).project(camera);
    s.label.style.transform = `translate(${((tmpV.x + 1) / 2 * innerWidth) | 0}px, ${((1 - tmpV.y) / 2 * innerHeight) | 0}px) translate(-50%, -100%)`;
    s.label._fill.style.width = (s.hp() * 100).toFixed(0) + '%';
    if (s.label.classList.contains('lost') !== !!s.stale) s.label.classList.toggle('lost', !!s.stale);
    s.group.visible = !s.stale || performance.now() % 600 < 380;
  }
}
let toastT = 0, bannerT = 0, hudBuffKey = '', hudBoardKey = '', mmT = 0;
const mmc = $('minimap'), mmx = mmc.getContext('2d');
const blink0 = () => (time * 4 | 0) % 2;
function drawMinimap(dt) {
  mmT -= dt; if (mmT > 0) return; mmT = 0.1;
  const aw = world.aw + 4, az = world.az + 4, W = 150, H = Math.round(150 * az / aw);
  if (mmc.height !== H) { mmc.height = H; mmc.style.height = 'auto'; }
  const X = (x) => (x + aw) / (2 * aw) * W, Z = (z) => (z + az) / (2 * az) * H, k = W / (2 * aw);
  mmx.fillStyle = '#0a2a46'; mmx.fillRect(0, 0, W, H);
  mmx.strokeStyle = '#c99a2a'; mmx.lineWidth = 1; mmx.strokeRect(X(-world.aw) + 0.5, Z(-world.az) + 0.5, (world.aw * 2) * k - 1, (world.az * 2) * k * (H / W) * (aw / az) - 1);
  for (const is of world.isles) {
    if (is.wall) continue;
    mmx.fillStyle = '#1c6a86'; mmx.beginPath(); mmx.arc(X(is.x), Z(is.z), (is.r + 1.6) * k, 0, 6.29); mmx.fill();
    mmx.fillStyle = is.rock ? '#8d8d99' : '#e2c886'; mmx.beginPath(); mmx.arc(X(is.x), Z(is.z), is.r * k, 0, 6.29); mmx.fill();
    if (!is.rock) { mmx.fillStyle = '#4f9a3c'; mmx.beginPath(); mmx.arc(X(is.x), Z(is.z), is.r * k * 0.6, 0, 6.29); mmx.fill(); }
  }
  if (course) {
    mmx.strokeStyle = '#1d5c86'; mmx.lineJoin = 'round'; mmx.lineCap = 'round';
    for (const ch of course.chans) { mmx.lineWidth = Math.max(2, ch.pts[0][2] * 1.7 * k); mmx.beginPath(); ch.pts.forEach((p, i) => (i ? mmx.lineTo(X(p[0]), Z(p[1])) : mmx.moveTo(X(p[0]), Z(p[1])))); if (ch.closed) mmx.closePath(); mmx.stroke(); }
    mmx.lineWidth = 1;
    for (const m of mines) { mmx.fillStyle = '#ff6a3a'; mmx.fillRect(X(m.x) - 1.5, Z(m.z) - 1.5, 3, 3); }
    if (GIM.lair) for (const T of GIM.lair) { const st = lairState(T.sp, matchT)[0]; mmx.fillStyle = st === 'off' ? '#7a4a8a' : '#ff3a5a'; mmx.beginPath(); mmx.arc(X(T.sp.x), Z(T.sp.z), st === 'off' ? 2 : 3.2, 0, 6.29); mmx.fill(); }
    if (course.vortex) { const v = course.vortex; mmx.strokeStyle = '#9fe0ff'; mmx.lineWidth = 1.5; mmx.beginPath(); mmx.arc(X(v.x), Z(v.z), v.r * k, 0, 6.29); mmx.stroke(); mmx.lineWidth = 1; }
    for (const w of course.currents || []) { mmx.strokeStyle = 'rgba(150,225,255,.7)'; mmx.lineWidth = Math.max(1.5, w.pts[0][2] * w.w * 1.4 * k); mmx.beginPath(); w.pts.forEach((p, i) => (i ? mmx.lineTo(X(p[0]), Z(p[1])) : mmx.moveTo(X(p[0]), Z(p[1])))); mmx.stroke(); mmx.lineWidth = 1; }
    if (course.fort) { mmx.fillStyle = course.fort.volcano ? (GIM.volcState === 'on' && blink0() ? '#ffd23a' : '#ff6a1a') : '#d83a2a'; mmx.fillRect(X(course.fort.x) - 3, Z(course.fort.z) - 3, 6, 6); }
    if (course.lighthouse) { mmx.fillStyle = '#ffe680'; mmx.fillRect(X(course.lighthouse.x) - 2, Z(course.lighthouse.z) - 2, 4, 4); }
    if (GIM.tideUp.length) { mmx.fillStyle = '#e2c886'; for (const b of GIM.tideUp) mmx.fillRect(X(b.x) - 1, Z(b.z) - 1, 2, 2); }
    const rc = me && meta[me.id] && meta[me.id].rc, nx = rc && rc.f == null ? rc.c % course.gates.length : -1;
    course.gates.forEach((g, i) => { const [[ax, az], [bx, bz]] = gatePosts(g); mmx.strokeStyle = i === nx ? (blink0() ? '#ffe066' : '#fff6c8') : i === 0 ? '#f4f1e8' : '#d8a03a'; mmx.lineWidth = i === nx ? 2.5 : 1.5; mmx.beginPath(); mmx.moveTo(X(ax), Z(az)); mmx.lineTo(X(bx), Z(bz)); mmx.stroke(); });
    { const g = course.gates[0], fx = X(g.x) - 4, fz = Z(g.z) - 12; mmx.fillStyle = '#4a3020'; mmx.fillRect(fx - 1, fz, 1, 12); for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) { mmx.fillStyle = (i + j) % 2 ? '#f4f1e8' : '#1c1c22'; mmx.fillRect(fx + i * 2, fz + j * 2, 2, 2); } }   // the finish flag
    mmx.lineWidth = 1;
  }
  if (evActive('whirl')) { mmx.strokeStyle = '#9fe0ff'; mmx.beginPath(); mmx.arc(X(ev.x), Z(ev.z), 9 * k, 0, 6.29); mmx.stroke(); }
  const blink = (time * 4 | 0) % 2;
  for (const t of tentacles.values()) if (matchT < t.at + 1) { mmx.fillStyle = blink ? '#c79bff' : '#7a3a9a'; mmx.fillRect(X(t.x) - 2, Z(t.z) - 2, 4, 4); }
  for (const b of bolts.values()) if (matchT < b.at + 0.5) { mmx.fillStyle = blink ? '#ffffff' : '#9fd0ff'; mmx.fillRect(X(b.x) - 2, Z(b.z) - 2, 4, 4); }
  for (const it of items) { mmx.fillStyle = itemInfo(it.t).col; mmx.fillRect(X(it.x) - 1.5, Z(it.z) - 1.5, 3, 3); }
  if (trOn()) {   // treasure: coins, item crates, mines, the ports, the chest
    for (const c of coins) { mmx.fillStyle = '#ffe066'; mmx.fillRect(X(c.x) - 1, Z(c.z) - 1, 2, 2); }
    if (Math.sin(time * 10) > 0) for (const w of coinWarn) { mmx.strokeStyle = '#ffd23a'; mmx.lineWidth = 1.5; mmx.beginPath(); mmx.arc(X(w.x), Z(w.z), 4, 0, Math.PI * 2); mmx.stroke(); }   // a hoard about to rise
    for (const b of rboxes) if (b.back <= 0) { mmx.fillStyle = '#ffae2a'; mmx.fillRect(X(b.x) - 1.5, Z(b.z) - 1.5, 3, 3); }
    for (const m of mines) { mmx.fillStyle = '#ff6a3a'; mmx.fillRect(X(m.x) - 1.5, Z(m.z) - 1.5, 3, 3); }
    if (matchTr.r === 'haul') { mmx.lineWidth = 1.5; roster.forEach((r, i) => { if (r.tm != null && roster.findIndex((q) => q.tm === r.tm) !== i) return; const p = world.spawns[i % world.spawns.length]; mmx.strokeStyle = CREWS[r.c] ? CREWS[r.c].css : '#fff'; mmx.strokeRect(X(p.x) - 4, Z(p.z) - 4, 8, 8); }); mmx.lineWidth = 1; }
  }
  // the camera's view
  const vw = FH * camK * innerWidth / innerHeight, vd = FH * camK / Math.sin(PITCH);
  mmx.strokeStyle = 'rgba(255,240,184,.35)'; mmx.strokeRect(X(camT.x - vw / 2), Z(camT.z - vd / 2), vw * k, vd * k * (H / W) * (aw / az));
  for (const s of ships) {
    if (!s.alive) continue;
    const x = X(s.x), y = Z(s.z), f = s.fwd(), r = s === me ? 4.5 : 3.5;
    mmx.fillStyle = CREWS[s.crew].css;
    mmx.beginPath(); mmx.moveTo(x + f.x * r * 1.4, y + f.z * r * 1.4); mmx.lineTo(x - f.x * r + f.z * r * 0.8, y - f.z * r - f.x * r * 0.8); mmx.lineTo(x - f.x * r - f.z * r * 0.8, y - f.z * r + f.x * r * 0.8); mmx.closePath(); mmx.fill();
    if (s === me) { mmx.strokeStyle = '#ffffff'; mmx.lineWidth = 1.2; mmx.stroke(); mmx.lineWidth = 1; }
  }
  if (trOn() && chest && matchTr.r === 'keep') { const hs = chest.h && byId(chest.h), cx = hs ? hs.x : chest.x, cz = hs ? hs.z : chest.z; mmx.fillStyle = (time * 4 | 0) % 2 ? '#fff6c8' : '#ffd23a'; mmx.fillRect(X(cx) - 3, Z(cz) - 3, 6, 6); mmx.strokeStyle = '#3a2a00'; mmx.strokeRect(X(cx) - 3, Z(cz) - 3, 6, 6); }
}
function toast(t, col) { const e = $('toast'); e.textContent = t; e.style.color = col || '#ffd870'; e.style.opacity = 1; toastT = 1.6; }
function banner(t, dur = 2.4) { const e = $('banner'); e.textContent = t; e.classList.add('on'); e.style.opacity = 1; bannerT = dur; }
function popText(p, t, col) {
  tmpV.copy(p).project(camera); if (Math.abs(tmpV.x) > 1.1 || Math.abs(tmpV.y) > 1.1) return;
  const e = document.createElement('div'); e.className = 'pop'; e.textContent = t; e.style.color = col;
  e.style.left = ((tmpV.x + 1) / 2 * innerWidth | 0) + 'px'; e.style.top = ((1 - tmpV.y) / 2 * innerHeight | 0) + 'px';
  $('labels').appendChild(e); setTimeout(() => e.remove(), 1100);
}
function feed(t) { const e = document.createElement('div'); e.textContent = t; $('feed').prepend(e); setTimeout(() => e.remove(), 5000); while ($('feed').children.length > 4) $('feed').lastChild.remove(); }
// bounty: a leader 3+ kills ahead of second place is worth 2 kills to whoever sinks them. When the top two pull
// away together (both 3+ ahead of third), both are bounties, and only the chasers get the +2. Everyone works it
// out from the same synced kill table, so no extra network data is needed.
let bountyIds = [], bountyKey = '', bCache = [], bCacheT = -1;
function bountyNow() {
  if (phase !== 'play' || teamOn || raceOn() || trOn()) return [];   // no bounties in a team battle, a race or a treasure hunt (sinkings score nothing there)
  const sc = scores();
  if (sc.length >= 2 && sc[0].k >= 3 && sc[0].k >= sc[1].k + 3) return [sc[0].id];
  if (sc.length >= 3 && sc[1].k >= 3 && sc[1].k >= sc[2].k + 3) return [sc[0].id, sc[1].id];
  return [];
}
function updateBounty() {
  const b = bountyNow(), key = b.join();
  if (key === bountyKey) return;
  const sunk = bountyIds.filter((id) => { const x = byId(id); return x && !x.alive; }), added = b.filter((id) => !bountyIds.includes(id));
  bountyIds = b; bountyKey = key;
  for (const s of ships) s.label.classList.toggle('bounty', b.includes(s.id));
  if (sunk.length) { toast('賞金首を撃沈！ 撃破+2', '#ffd23a'); sfx.horn(); }   // every device sees this, not only the owner of the sunk ship
  else if (added.length) toast(me && added.includes(me.id) ? 'あなたが賞金首に！ 狙われるぞ' : '賞金首：' + added.map((id) => meta[id] ? meta[id].name : '').join('・') + '（沈めると+2）', '#ffd23a');
}
function scores() {
  const sc = {};
  for (const id in meta) sc[id] = 0;
  for (const id in meta) for (const k in meta[id].kc) if (k in sc) sc[k] += meta[id].kc[k];
  // ties: fewer times sunk ranks higher; still tied = shared rank
  const deaths = (id) => { const sh = ships.find((x) => x.id === id); return sh ? sh.ep + (sh.alive ? 0 : 1) : 0; };
  const tro = trOn();
  return Object.keys(meta).filter((id) => !meta[id].npc).map((id) => ({ id, name: meta[id].name, crew: meta[id].crew, tm: meta[id].team, k: tro ? Math.floor(trOf(id).s) : sc[id], d: deaths(id) })).sort((a, b) => b.k - a.k || a.d - b.d);
}
// team totals, the player's team first: [{ tm, k, d }]
function teamScores() {
  const t = Array.from({ length: nTeams() }, (_, tm) => ({ tm, k: 0, d: 0 }));
  for (const r of scores()) if (t[r.tm]) { t[r.tm].k += r.k; t[r.tm].d += r.d; }
  return t;
}
const TEAM_COL = (t) => CREWS[TEAM_CREW[t] != null ? TEAM_CREW[t] : 0].css;
const myTeam = () => (me && teamOf(me)) || 0;
const teamLabel = (t) => t === myTeam() ? '味方' : nTeams() > 2 ? CREWS[TEAM_CREW[t]].name + 'チーム' : '敵';   // three teams: the foes go by their colour
const teamOrder = (ts) => [ts[myTeam()]].concat(ts.filter((t) => t.tm !== myTeam())).filter(Boolean);   // my team first
function hud(dt) {
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').style.opacity = 0; }
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) { $('banner').style.opacity = 0; $('banner').classList.remove('on'); } }
  const inGame = phase === 'play' || phase === 'end';
  $('hud').style.display = inGame ? 'block' : 'none';
  if (!inGame || !me) return;
  drawMinimap(dt);
  const s = me;
  $('me-name').textContent = s.name + '（' + TYPES[s.type].name + '）'; $('me-name').style.color = CREWS[s.crew].css;
  $('me-hull').style.width = (s.hp() * 100).toFixed(1) + '%';
  healT -= dt; healPopT -= dt; $('me-hull').parentElement.classList.toggle('heal', healT > 0 && s.alive);
  if (healPopT <= 0 && healAcc >= 0.004 && s.alive) { popText(new THREE.Vector3(s.x, 4.5, s.z), '修理 +' + Math.max(1, Math.round(healAcc * 100)) + '%', '#7dff9a'); healAcc = 0; healPopT = 0.9; }
  if (!s.alive) healAcc = 0;
  $('me-leak').style.width = (clamp(s.sink / s.sinkAt, 0, 1) * 100).toFixed(1) + '%';
  const dz = s.alive && phase === 'play' && s.hp() < 0.3; $('me-hull').parentElement.classList.toggle('danger', dz); $('danger').classList.toggle('on', dz);
  const rel = s.st.reload * (s.buffs.fire > 0 ? 0.5 : 1);
  $('me-rl0').style.width = ((1 - s.rl[0] / rel) * 100).toFixed(0) + '%'; $('me-rl1').style.width = ((1 - s.rl[1] / rel) * 100).toFixed(0) + '%';
  $('me-wood').textContent = '木材 ' + s.wood;
  const chips = [];
  for (const k of TIMED) if (s.buffs[k] > 0) chips.push([BUFFS[k].name, BUFFS[k].col, Math.min(1, s.buffs[k] / BUFF_T), k]);
  if (s.debuff.slow > 0) chips.push(['鈍足', '#9aa6b4', s.debuff.slow / 6, 'slow']);
  if (s.debuff.burn > 0) chips.push(['炎上', '#ff5a3a', s.debuff.burn / 6, 'burn']);
  const key = chips.map((c) => c[0] + Math.ceil(c[2] * 10)).join();
  if (key !== hudBuffKey) {
    hudBuffKey = key; const box = $('me-buffs'); box.textContent = '';
    for (const [n, col, f, ik] of chips) { const c = document.createElement('div'); c.className = 'chip'; c.style.setProperty('--c', col); c.innerHTML = iconSVG(ik, col); const t = document.createElement('span'); t.textContent = n; const b = document.createElement('i'); b.style.width = (f * 100).toFixed(0) + '%'; c.append(t, b); box.appendChild(c); }
  }
  const sb2 = $('b-special');
  const rio = raceOn() || trOn(), ri0 = rio && s.ritems[0], ri1 = rio && s.ritems[1], nx = $('sp-next'), nk = ri1 ? ri1.t : '';
  if (nx.dataset.t !== nk) { nx.dataset.t = nk; nx.hidden = !ri1; nx.innerHTML = ri1 ? iconSVG(ri1.t, RITEMS[ri1.t].col) : ''; nx.title = ri1 ? '次：' + RITEMS[ri1.t].name : ''; }
  if (ri0 && phase === 'play') { const it = RITEMS[ri0.t]; sb2.hidden = false; sb2.style.setProperty('--c', it.col); if (sb2.dataset.t !== ri0.t) { sb2.dataset.t = ri0.t; $('sp-ic').innerHTML = iconSVG(ri0.t, '#05101c'); } $('sp-name').textContent = it.name; [...$('sp-pips').children].forEach((e, i) => e.classList.toggle('f', it.n > 1 && i < ri0.n)); }
  else if (s.ammo && phase === 'play') { sb2.hidden = false; sb2.style.setProperty('--c', AMMO[s.ammo.t].col); if (sb2.dataset.t !== s.ammo.t) { sb2.dataset.t = s.ammo.t; $('sp-ic').innerHTML = iconSVG(s.ammo.t, '#05101c'); } $('sp-name').textContent = AMMO[s.ammo.t].name; [...$('sp-pips').children].forEach((e, i) => e.classList.toggle('f', i < s.ammo.n)); } else sb2.hidden = true;
  { const bb = $('b-boost'), on = phase === 'play' && s.alive && modeOf().boost; if (bb.hidden === on) bb.hidden = !on;
    if (on) { const g = Math.round(s.bst * 100) / 100; if (bb._g !== g) { bb._g = g; bb.style.setProperty('--g', g * 360 + 'deg'); } bb.classList.toggle('ready', !s.boosting && s.bst >= BOOST.min); bb.classList.toggle('on', s.boosting); }
    const sf = $('speedfx'), sOn = s.boosting && phase === 'play'; if (sf.classList.contains('on') !== sOn) sf.classList.toggle('on', sOn); }
  if (raceOn()) { raceHud(dt); return; }
  setHidden($('racepos'), true); trHud();
  const left = Math.max(0, MATCH_TIME - matchT);
  $('timer').textContent = Math.floor(left / 60) + ':' + String(Math.floor(left % 60)).padStart(2, '0');
  const sc = scores(), sk = sc.map((r) => r.id + r.name + r.crew + ':' + r.k + '/' + r.d).join() + (me ? me.id : '');
  const sb = $('board'); if (sk !== hudBoardKey) { hudBoardKey = sk; sb.textContent = ''; } else sc.length = 0;   // rebuilt only when the ranking changes
  if (teamOn && sc.length) { const ts = teamScores(), mt = myTeam(); const row = document.createElement('div'); row.className = 'teams'; teamOrder(ts).forEach((t, j, a) => { const n = document.createElement('span'); n.textContent = teamLabel(t.tm) + ' ' + t.k; n.style.color = TEAM_COL(t.tm); row.appendChild(n); if (j < a.length - 1) { const v = document.createElement('i'); v.textContent = '－'; row.appendChild(v); } }); sb.appendChild(row); }
  sc.forEach((r, i) => { const row = document.createElement('div'); const rk = document.createElement('b'); rk.className = 'rk num'; rk.textContent = teamOn ? teamLabel(r.tm)[0] : i + 1; if (teamOn) rk.style.color = TEAM_COL(r.tm); const dot = document.createElement('i'); dot.className = 'dot'; dot.style.background = CREWS[r.crew].css; const n = document.createElement('span'); n.textContent = r.name; n.style.color = CREWS[r.crew].css; const k = document.createElement('b'); k.className = 'num'; k.textContent = r.k; row.append(rk, dot, n, k); if (me && r.id === me.id) row.className = 'you'; sb.appendChild(row); });
  const b = s.board;
  $('boardbox').style.display = (b || lastBoard) && phase === 'play' ? 'block' : 'none';
  if (!b && lastBoard) {
    $('tap-me').style.width = lastBoard.win ? '100%' : '0%'; $('tap-me').style.background = CREWS[s.crew].css;
    $('tap-left').textContent = ''; const v = $('tug-v'); v.textContent = lastBoard.win ? '成功！' : '失敗…'; v.style.color = lastBoard.win ? '#ffd870' : '#ff8a7a';
  }
  if (b) { const o = byId(b.with); const th = o ? boardTaps(o, s.id) : 0; const sh = b.taps + th > 0 ? b.taps / (b.taps + th) : 0.5; $('tap-me').style.width = (sh * 100).toFixed(0) + '%'; $('tap-me').style.background = CREWS[s.crew].css; $('tap-me').parentElement.style.background = '#1a2433';
    const v = $('tug-v'); v.textContent = sh > 0.55 ? '優勢！ このまま連打' : sh < 0.45 ? '劣勢！ もっと連打' : '互角！'; v.style.color = sh > 0.55 ? CREWS[s.crew].css : sh < 0.45 ? '#ff8a7a' : '#fff0b8';
    $('tug-me').textContent = Math.round(b.taps); $('tug-op').textContent = Math.round(th); $('tap-left').textContent = (b.init ? '先手×1.2　' : '') + '右側を連打！ 残り ' + Math.max(0, BOARD_T - b.t).toFixed(1) + '秒'; }
}

// race HUD: elapsed time, my place and lap, the order on the board, and the way to my next gate
let raceKey = '', raceSeen = {};
function raceHud(dt) {
  const s = me, rk = raceRank(), NG = course.gates.length, rc = rcOf(s.id);
  setText($('timer'), fmtT(phase === 'end' && rc.f != null ? rc.f : matchT));
  const pl = rk.indexOf(s.id) + 1, rp = $('racepos'); setHidden(rp, false);
  const toGo = (LAPS() * NG + 1 - raceProg(s.id)) * course.len / NG, last = rc.f == null && toGo < course.len;
  const t = rc.f != null ? pl + '着 ゴール' : pl + '位　LAP ' + raceLap(rc) + '/' + LAPS() + (last ? '　ゴールまで ' + Math.max(0, Math.round(toGo / 10) * 10) + 'm' : '') + (s.cu > 1.02 ? '　追い潮+' + Math.round((s.cu - 1) * 100) + '%' : ''); setText(rp, t);
  const th = $('tidehud'), near = GIM.tideMouth && rc.f == null && s.alive && Math.hypot(GIM.tideMouth.x - s.x, GIM.tideMouth.z - s.z) < 110;
  setHidden(th, !near);
  if (near) { const sg = tideSignal(), n = Math.ceil(sg.left); const nm = course.tide.lock ? '水門の近道' : '砂州の近道'; setText(th, sg.go ? nm + '　● 通れる　あと' + n + '秒' : nm + '　● 閉じている　あと' + n + '秒で開く'); th.classList.toggle('go', sg.go); }
  const key = rk.map((id) => id + ':' + (meta[id].rc ? (meta[id].rc.f != null ? 'f' : raceLap(meta[id].rc)) : 1)).join() + s.id;
  if (key !== raceKey) {
    raceKey = key; const sb = $('board'); sb.textContent = '';
    rk.forEach((id, i) => { const m = meta[id], r = m.rc || { c: 0, f: null }, row = document.createElement('div'); const a = document.createElement('b'); a.className = 'rk num'; a.textContent = i + 1; const dot = document.createElement('i'); dot.className = 'dot'; dot.style.background = CREWS[m.crew].css; const n = document.createElement('span'); n.textContent = m.name; n.style.color = CREWS[m.crew].css; const k = document.createElement('b'); k.className = 'num'; k.textContent = r.f != null ? 'GOAL' : raceLap(r) + '/' + LAPS(); row.append(a, dot, n, k); if (id === s.id) row.className = 'you'; sb.appendChild(row); });
  }
  for (const id of rk) { const r = meta[id].rc; if (r && r.f != null && !raceSeen[id]) { raceSeen[id] = 1; if (id !== s.id) feed(meta[id].name + ' が ' + (rk.indexOf(id) + 1) + '着でゴール！'); } }
  // the next gate glows, and an arrow on the water points to it
  const on = phase === 'play' && s.alive && rc.f == null, g = course.gates[rc.c % NG];
  gateBeam.forEach((m, i) => { m.visible = on; if (on) { const p = gatePosts(g)[i]; m.position.set(p[0], 8, p[1]); } });
  beamMat.opacity = 0.42 + 0.18 * Math.sin(time * 6);
  const fin = on && rc.c === LAPS() * NG; beamMat.color.set(fin ? (Math.sin(time * 10) > 0 ? '#ffffff' : '#222228') : '#ffe066'); raceArrow.material.color.set(fin ? '#ffffff' : '#ffd23a');
  // the arrow follows the course (a point a little way ahead along the line), not the straight line to the gate,
  // so at the figure of eight's crossing it shows which arm to take
  const ahead = on ? routeWalk(s, rc, [26])[0] : null, gd = Math.hypot(g.x - s.x, g.z - s.z), tg = ahead && gd > 30 ? ahead : g;
  const dx = tg.x - s.x, dz = tg.z - s.z, dd = Math.hypot(dx, dz);
  updateGuide(on ? s : null, rc);
  raceArrow.visible = on && dd > 10;
  if (raceArrow.visible) { const r = s.half + 4.5; raceArrow.position.set(s.x + dx / dd * r, 0.2, s.z + dz / dd * r); raceArrow.rotation.set(-Math.PI / 2, Math.atan2(-dx, -dz), 0); }
}
function raceHide() { gateBeam.forEach((m) => { m.visible = false; }); raceArrow.visible = false; setHidden($('racepos'), true); setHidden($('tidehud'), true); raceKey = ''; raceSeen = {}; }

// ------------------------------------------------------------------ online glue
// ping to the host, shown under the timer: over WebRTC a direct ping/pong; over the room, a stamp the host echoes back in its presence
let pingOut = null, pingRtt = null, pingAt = 0, pingT = 0, pingSeq = 0;
function pingTick(dt) {
  pingT -= dt; if (pingT > 0 || !net || isHost) return; pingT = 1;
  if (net.p2p) net.ping(); else if (!pingOut || performance.now() - pingOut.at > 3000) pingOut = { s: ++pingSeq, at: performance.now() };
}
function myRtt() { if (!net || isHost) return 0; const r = net.p2p ? net.rtt : pingRtt; return r == null ? 0 : r; }
// one-way delay (s) of a remote ship's data, from both ends' pings to the host. Host-owned ships (the host and the CPUs)
// reach a guest in about half its own ping; a guest's ship reaches the host in half of that guest's ping; between two
// guests the relay passes data straight across (about a quarter of each ping), the star of direct links goes via the host
// (half of each). Capped, so a wild reading never flings ships far ahead.
function linkDelay(senderIsHost, senderRtt) {
  if (!LAT_COMP || !net) return 0;
  const mine = myRtt(), d = isHost ? senderRtt / 2 : senderIsHost ? mine / 2 : (senderRtt + mine) / (net.relay ? 4 : 2);
  return clamp(d / 1000, 0, 0.25);
}
let LAT_COMP = true, BALL_FF = true;   // test hooks can switch the delay compensation (ship prediction / volley fast-forward) off
function pingHud() {
  const e = $('ping'), on = mode === 'online' && !!net && (phase === 'play' || phase === 'end'); e.hidden = !on; if (!on) return;
  if (isHost) { e.textContent = 'ホスト'; e.style.color = '#9fb3c8'; return; }
  const rtt = net.p2p ? net.rtt : pingRtt, at = net.p2p ? net.rttAt : pingAt;
  if (rtt == null || performance.now() - at > 4000) { e.textContent = 'Ping ---'; e.style.color = '#9fb3c8'; return; }
  const ms = Math.round(rtt); e.textContent = 'Ping ' + ms + 'ms'; e.style.color = ms < 80 ? '#7dff9a' : ms < 150 ? '#ffd85a' : '#ff8a7a';
}
let pubSeq = 0, linkBackAt = 0, hostQ = null, hostHeardAt = 0, lostNoteT = 0, sawHost = false, hostGoneT = 0, lobbyT = 0, net = null, hostItems = [], claimed = new Set(), roster = [], matchId = 0, lastSend = 0, gRecv = null, hostPeer = null;
let myName = '', myType = 'brig', cpuCount = 2, cpuLevel = 1, myReady = false;   // myReady: a guest's 準備完了 in the lobby
try { myName = localStorage.getItem('kp-name') || ''; myType = localStorage.getItem('kp-type') || 'brig'; } catch (e) { /* storage may be off */ }
if (!TYPES[myType]) myType = 'brig';
function publish() {
  if (!net || !net.nr) return;
  const sh = ships.filter((s) => s.own).map((s) => ({
    i: s.id, e: s.ep, s: [r2(s.x), r2(s.z), r2(s.h), r2(s.v), r2(s.sink), r2(s.roll), r2(s.list), s.alive ? 1 : 0, r2(s.turn), Math.round(s.hullFrac() * 1000), flagsOf(s)],
    o: s.ops.slice(-8), vo: s.vols.slice(-2), kc: meta[s.id] ? meta[s.id].kc : {}, rc: meta[s.id] && meta[s.id].rc ? [meta[s.id].rc.c, meta[s.id].rc.f] : null, tg: meta[s.id] && meta[s.id].tg ? [Math.round(meta[s.id].tg.s * 10) / 10, meta[s.id].tg.c] : null, bt: s.board ? [s.board.with, s.board.taps] : s.lastTaps && matchT - s.lastTaps.t < 2 ? [s.lastTaps.with, s.lastTaps.taps, s.lastTaps.win ? 1 : 0] : null
  }));
  const pr = { v: 3, q: ++pubSeq, nm: myName || '船長', tp: myType, host: isHost && mode === 'online' ? 1 : 0, rd: myReady ? 1 : 0, pg: pingOut ? pingOut.s : 0, rt: isHost ? 0 : Math.round(myRtt()), sh: phase === 'play' || phase === 'end' ? sh : [], tk: takenIds.slice(-10) };
  if (isHost && !net.p2p) { const po = {}; for (const p of net.others()) if (p.presence && p.presence.pg) po[p.peer] = p.presence.pg; pr.po = po; }
  if (isHost) pr.g = { m: matchId, st: phase === 'lobby' ? 'lobby' : phase, seed: world.seed, n: roster.length, mt: r2(matchT), ro: roster, it: hostItems, ev, rk: phase === 'end' ? finalRk || scores().map((r) => [r.id, r.k, r.d]) : null, tw: teamWin, tp: teamPlace, tk: finalTeam, ts: effTeam(), tn: effN(), md: phase === 'lobby' ? gameMode : matchMode, ck: phase === 'lobby' ? courseKey : matchCourse, tr: phase === 'lobby' ? [trRule, trMap] : [matchTr.r, matchTr.m] };
  if (isHost && trOn()) { pr.g.ch = chest ? [chest.h, r2(chest.x), r2(chest.z), chest.e] : null; const co = []; for (const c of hostCoins) co.push(c.i - 100000, Math.round(c.x * 2) / 2, Math.round(c.z * 2) / 2, Math.round(matchT - c.b)); pr.g.co = co; pr.g.cw = coinWarn.flatMap((w) => [w.x, w.z]); }   // flat and short: it goes out 15 times a second
  net.send(pr);
}
function consume() {
  if (!net) return;
  const others = net.others();
  const host = others.find((p) => p.presence && p.presence.host === 1);
  hostPeer = host ? host.peer : null;
  if (!isHost) {
    const now = performance.now();
    if (host && host.presence.q !== hostQ) { hostQ = host.presence.q; hostHeardAt = now; }
    const hostLive = host && (host.presence.q == null || now - hostHeardAt < STALE_T * 1000);   // present AND still sending (a phone in the background keeps its seat but goes quiet)
    if (net.reconnecting) { hostGoneT = 0; if (now > lostNoteT) { lostNoteT = now + 1000; toast('通信が途切れました　再接続中…', '#ffb070'); } }
    else if (hostLive) { sawHost = true; hostGoneT = 0; }
    else if (sawHost && (phase === 'play' || phase === 'lobby' || phase === 'end')) {
      if (!hostGoneT) hostGoneT = now;
      // the host gets as long as a dropped link keeps retrying; a host that is still in the room but silent, a little longer
      if (now - hostGoneT > (host ? 30 : RECONNECT_T + 2) * 1000) { leaveToMenu(host ? 'ホストからの通信が止まったままです。' : 'ホストとの通信が切れました。'); return; }
      if (now > lostNoteT && now - hostGoneT > 1000) { lostNoteT = now + 1000; toast('ホストの通信が途切れています…', '#ffb070'); }
    }
    if (host && host.presence.g) guestGame(host.presence.g);
    if (host && pingOut && host.presence.po && host.presence.po[net.me] === pingOut.s) { const r = performance.now() - pingOut.at; pingRtt = pingRtt == null ? r : pingRtt * 0.7 + r * 0.3; pingAt = performance.now(); pingOut = null; }
  } else {
    for (const p of others) for (const id of p.presence.tk || []) claimed.add(id);
  }
  if (phase === 'lobby') { lobbyT -= 1 / 60; if (lobbyT <= 0) { lobbyT = 0.4; renderLobby(others); } }
  if (phase !== 'play' && phase !== 'end') return;
  for (const s of ships.slice()) if (!s.own && !roster.some((r) => r.i === s.id)) removeShip(s, true);
  if (net.reconnecting || net.connected === false) linkBackAt = performance.now();   // my own outage: nobody else counts as gone for it
  if (isHost && phase === 'play') for (const r of roster) {   // a captain silent for too long: a CPU takes the helm for the rest of the match
    if (!r.o || r.o === net.me) continue;
    const s = byId(r.i);
    if (s && !s.own && s.net && (performance.now() - Math.max(s.net.at, linkBackAt)) / 1000 > TAKEOVER_T) takeOver(s, r);
  }
  for (const p of others) for (const sh of (p.presence && p.presence.sh) || []) {
    const lat = linkDelay(p.presence.host === 1, +p.presence.rt || 0);
    const r0 = roster.find((r) => r.i === sh.i);
    if (!r0) continue;
    if (r0.o ? r0.o !== p.peer : p.presence.host !== 1) continue;   // only the ship's owner speaks for it (CPU ships: the host), so a seat the host took over is not pulled back by its old owner's last words
    let s = byId(sh.i);
    if (s && s.own) continue;
    if (s && s.ep === sh.e && p.presence.q != null && s.srcQ === p.presence.q) continue;   // nothing new from this sender since the last frame
    if (s) s.srcQ = p.presence.q;
    if (!s || s.ep !== sh.e) {
      const r = roster.find((x) => x.i === sh.i);
      if (!TYPES[r.tp]) continue;
      const n = new Ship({ id: sh.i, type: r.tp, crew: r.c, name: r.nm, own: false, npc: !!r.npc, ep: sh.e, x: sh.s[0], z: sh.s[1], h: sh.s[2] });
      n.applied = 0; n.seenVol = Math.max(0, ...(sh.vo || []).map((v) => v[0])); n.srcQ = p.presence.q;
      if (s) { ships[ships.indexOf(s)] = n; s.dispose(); } else ships.push(n);
      s = n;
    }
    const a = sh.s;
    s.net = { x: a[0], z: a[1], h: a[2], v: a[3], sink: a[4], roll: a[5], list: a[6], alive: !!a[7], turn: a[8], hf: a[9] / 1000, at: performance.now(), lat };
    s.fl = a[10] | 0;
    if (a[7]) s.alive = true;
    const ops = (sh.o || []).slice().sort((x, y) => x[0] - y[0]);
    for (const o of ops) { if (o[0] <= s.applied) continue; s.applied = o[0]; if (o[1] === 'h') applyHit(s, { x: o[2], y: o[3], z: o[4], r: o[5], sd: o[6], dx: o[7], dz: o[8], by: o[9], k: o[10] | 0 }); else if (o[1] === 'r') repair(s, o[2]); else if (o[1] === 'm') { const v = byId(o[2]); if (v && v.own) applyRam(v, s, +o[3] || 0, +o[4] || 0, +o[5] || 0); }
      else if (o[1] === 'x') addMine(o[2], s.id, +o[3], +o[4]); else if (o[1] === 'xx') popMine(o[2], true);
      else if (o[1] === 'g') { addRope(s.id, o[2]); const v = byId(o[2]); if (v && v.own) hookHit(v, s); }
      else if (o[1] === 'k') { const v = byId(o[2]); if (v && v.own) { spinOut(v, 0.9); trHit(v, s.id); } }
      else if (o[1] === 'kr') callKraken(s, o[2]);
      else if (o[1] === 'hm') launchHoming(s, o[2]);
      else if (o[1] === 'th') strikeThunder(s, String(o[2] || '').split(',').filter(Boolean));
      else if (o[1] === 'tc') { if (isHost) hostClaim(s, o[2], o[3]); }
      else if (o[1] === 'tx') { if (isHost && chest && chest.h === s.id) hostDropChest(s.id, +o[2], +o[3]); }
      else if (o[1] === 'cd') { if (isHost && trOn()) addCoins(+o[3], +o[4], Math.min(o[2] | 0, 40), 4, (s.half || 4) + 1.5, TR.life - TR.spillLife); } }
    for (const v of sh.vo || []) if (v[0] > s.seenVol) {
      s.seenVol = v[0]; const nb = spawnVolley(s, v);
      // the volley left the gun ~lat seconds ago on the shooter's screen: fly it forward so it lands where (and when) the shooter saw it
      // (only when the delay is big enough to matter: on a fast link the catch-up is smaller than the jitter)
      if (LAT_COMP && BALL_FF && lat >= 0.04) for (let k = Math.round(Math.min(lat, 0.25) * 60); k > 0; k--) for (const b of nb) stepBall(b, 1 / 60, true);
    }
    if (meta[s.id] && sh.kc) meta[s.id].kc = Object.assign({}, sh.kc);
    if (meta[s.id] && Array.isArray(sh.tg)) meta[s.id].tg = { s: +sh.tg[0] || 0, c: sh.tg[1] | 0 };
    if (meta[s.id] && Array.isArray(sh.rc)) { const rc = rcOf(s.id); rc.c = sh.rc[0] | 0; rc.f = sh.rc[1] == null ? null : +sh.rc[1]; }
    s.netBoard = sh.bt;
  }
}
function takeOver(s, r) {
  r.o = '';   // the roster goes out with every host message: everyone now takes this ship's data from the host
  Object.assign(s, { own: true, cpu: true, stale: false, net: null, board: null, ops: [], vols: [], opSeq: Math.max(s.opSeq, s.applied), volSeq: Math.max(s.volSeq, s.seenVol) });   // carry on the numbering, so the others take the new data as newer
  s.group.visible = true;
  feed((meta[s.id] ? meta[s.id].name : '船長') + ' の通信が切れたため、CPUが代わりに操縦');
}
function guestGame(g) {
  if (g.st === 'play' && g.m !== matchId) {
    if (!g.ro.some((r) => r.o === net.me)) { setLobbyNote('試合中'); return; }
    matchId = g.m; roster = g.ro; matchMode = MODES[g.md] ? g.md : 'battle'; matchCourse = COURSES[g.ck] ? g.ck : COURSE_KEYS[0]; if (Array.isArray(g.tr)) matchTr = { r: TR_RULES[g.tr[0]] ? g.tr[0] : 'keep', m: TMAPS[g.tr[1]] ? g.tr[1] : 'isle' }; startMatch(g.seed);
  }
  if (phase === 'play') {
    gRecv = g; matchT = g.mt + 0.05;
    if (Array.isArray(g.ro) && me && g.ro.some((r) => r.i === me.id && r.o !== net.me)) {   // I was gone too long and a CPU sails my ship now: watch from the lobby until the next match
      clearMatch(); phase = 'lobby'; myReady = false; buildWorld((Math.random() * 1e9) | 0, 2); showcase(); show('p-lobby'); setLobbyNote('試合中');
      toast('通信が長く切れたため、この試合はCPUが代わりに操縦しています。次の試合から参加できます', '#ffb070'); return;
    }
    if (Array.isArray(g.ro)) { roster = g.ro; for (const r of roster) if (!meta[r.i]) meta[r.i] = { name: r.nm, crew: r.c, type: r.tp, kc: {}, npc: !!r.npc, team: r.tm != null ? r.tm : null }; }
    syncItems((g.it || []).filter((it) => !takenIds.includes(it.i)));
    if (trOn()) { if (Array.isArray(g.ch) && (!chest || chest.e !== g.ch[3])) setChest({ h: g.ch[0] || '', x: +g.ch[1], z: +g.ch[2], e: g.ch[3] | 0 }); if (Array.isArray(g.co)) { const L = []; for (let k = 0; k + 3 < g.co.length; k += 4) L.push({ i: 100000 + (g.co[k] | 0), x: +g.co[k + 1], z: +g.co[k + 2], a: +g.co[k + 3] }); syncCoins(L); } coinWarn = []; if (Array.isArray(g.cw)) for (let k = 0; k + 1 < g.cw.length; k += 2) coinWarn.push({ x: +g.cw[k], z: +g.cw[k + 1] }); }
    if (g.ev && (!ev || ev.i !== g.ev.i || ev.k.length !== g.ev.k.length)) ev = g.ev;
    if (g.st === 'end') { if (typeof g.tw === 'number') teamWin = g.tw; if (Array.isArray(g.tp)) teamPlace = g.tp; if (Array.isArray(g.tk)) finalTeam = g.tk; endSequence(g.rk); }
  }
  if (g.st === 'lobby' && phase === 'end') { myReady = false; phase = 'lobby'; clearMatch(); buildWorld((Math.random() * 1e9) | 0, 2); showcase(); show('p-lobby'); }
}

// ------------------------------------------------------------------ game flow
function clearMatch() {
  for (const s of ships) s.dispose(); ships = []; me = null;
  for (const it of items) dropItem(it); items = []; hostItems = []; claimed.clear(); takenIds = [];
  for (const t of tentacles.values()) scene.remove(t.holder); tentacles.clear(); bolts.clear(); ev = null; seenEv = 0;
  for (const f of fallers) scene.remove(f.holder); fallers.length = 0; battles.clear(); lastBoard = null;
  for (const k in P) P[k].items = [];
  for (const k in meta) delete meta[k];
  for (const k in streak) delete streak[k];
  raceHide(); clearRace(); trClear(); if (camK !== 1) { camK = 1; camProj(); }
  $('feed').textContent = '';
}
// the start grid: one row abreast across the start line when there is room, else two close rows with the second row
// sitting in the gaps of the first. Who gets which slot is drawn (online: from the match id and the roster, so every
// device draws the same), so nobody always starts in front or on the inside.
const GRID = { back: 9, row2: 17, room: 8, max: 9, edge: 2.5 };   // 【線からの距離】【列の間隔】【横の最低間隔】【最大間隔】【岸との余白】
function raceGrid(n) {
  // as many abreast as fit with room to sail apart; each row behind sits in the gaps of the one ahead
  const g = course.gates[0], h = Math.atan2(-g.nz, g.nx), span = 2 * g.hw - 2 * GRID.edge;
  const per = clamp(Math.floor(span / GRID.room), 1, n), sp = Math.min(GRID.max, span / per), slots = [];
  for (let r = 0, left = n; left > 0; r++) {   // rows of per, per - 1, per, ... : a shorter row sits in the gaps
    const cap = r % 2 && per > 1 ? per - 1 : per, m = Math.min(cap, left), back = GRID.back + r * GRID.row2;
    for (let k = 0; k < m; k++) { const lat = (k - (m - 1) / 2) * sp; slots.push({ x: g.x - g.nx * back - g.nz * lat, z: g.z - g.nz * back + g.nx * lat, h }); }
    left -= m;
  }
  let sd = (matchId * 7919 + 13) | 0; for (const r of roster) for (const ch of String(r.i)) sd = (sd * 31 + ch.charCodeAt(0)) | 0;
  const rr = mode === 'solo' ? Math.random : rng(sd >>> 0);
  for (let i = slots.length - 1; i > 0; i--) { const k = (rr() * (i + 1)) | 0; [slots[i], slots[k]] = [slots[k], slots[i]]; }
  return slots;
}
function startMatch(seed) {
  if (mode !== 'online' || isHost) { matchMode = gameMode; matchCourse = courseKey === 'random' ? COURSE_KEYS[(Math.random() * COURSE_KEYS.length) | 0] : courseKey; matchTr = { r: trRule, m: trMap === 'random' ? TMAP_KEYS[(Math.random() * TMAP_KEYS.length) | 0] : trMap }; }   // the host draws a random course; guests get the drawn one
  setTrack(matchMode === 'race' ? 'race' : matchMode === 'treasure' ? 'treasure' : 'battle');
  clearMatch(); finalRk = null; finalTeam = null; teamWin = -1; teamPlace = null;
  teamOn = roster.some((r) => r.tm != null);
  if (matchMode === 'race') buildCourse(COURSES[matchCourse] ? matchCourse : COURSE_KEYS[0], wideFor(roster.length));   // (the roster is the same on every device)
  if (matchMode === 'race') setTimeout(() => { if (raceOn()) toast('コース：' + course.name, '#ffffff'); }, 300);   // (a random draw shows which one it is)
  else if (matchMode === 'treasure') { buildWorld(seed, roster.length, TMAPS[matchTr.m] && TMAPS[matchTr.m].isles ? TMAPS[matchTr.m] : null); setTimeout(() => { if (trOn()) toast(TR_RULES[matchTr.r].name + '　海域：' + TMAPS[matchTr.m].name, '#ffffff'); }, 300); }
  else buildWorld(seed, roster.length);
  const ck = matchMode === 'race' ? course.cam : 1; camKs = ck; if (camK !== ck) { camK = ck; camProj(); }
  const grid = matchMode === 'race' ? raceGrid(roster.length) : null;
  roster.forEach((r, i) => {
    meta[r.i] = { name: r.nm, crew: r.c, type: r.tp, kc: {}, tg: { s: 0, c: 0 }, npc: !!r.npc, team: r.tm != null ? r.tm : null };
    const own = mode === 'solo' || (r.o ? r.o === net.me : isHost);
    const sp = grid ? grid[i] : world.spawns[i % world.spawns.length];
    const s = new Ship({ id: r.i, type: r.tp, crew: r.c, name: r.nm, own, cpu: !r.o, ep: 0, x: sp.x, z: sp.z, h: sp.h });
    ships.push(s);
    if (mode === 'solo' ? i === 0 : r.o === (net && net.me)) me = s;
  });
  if (me) camT.set(me.x, 0, me.z);
  matchT = 0; nextEvT = 20; nextItemT = 6;
  evBag = ['kraken', 'whirl', 'storm', 'navy'].sort(() => Math.random() - 0.5); phase = 'play'; show(null); trSetup();
  touch.hd = null; holdT = START_HOLD; banner(String(START_HOLD), 1); sfx.pop();
  const hz = $('zones'); hz.classList.remove('on'); void hz.offsetWidth; hz.classList.add('on');
}
let endT = 0, winnerId = null, fwT = 0, moodT = 0;
let healAcc = 0, healT = 0, healPopT = 0;   // HUD feedback for repairs on my ship
function endMatch() {
  if (raceOn()) { finalRk = raceRank().map((id) => [id, meta[id].rc && meta[id].rc.f != null ? meta[id].rc.f : -1, meta[id].rc ? meta[id].rc.c : 0]); endSequence(finalRk); return; }
  const sc = scores();
  if (teamOn) {   // the winning team's ships first, each team by kills
    const t = teamScores(); for (const x of t) x.hp = ships.reduce((a, s) => a + (s.alive && teamOf(s) === x.tm ? s.hp() : 0), 0);   // last tie-break: the hull left afloat
    const cmp = (a, b) => b.k - a.k || a.d - b.d || (Math.abs(a.hp - b.hp) > 0.05 ? b.hp - a.hp : 0), order = t.slice().sort(cmp);
    const wt = order.length > 1 && cmp(order[0], order[1]) === 0 ? -1 : order[0].tm;
    const place = {}; order.forEach((x, i) => { place[x.tm] = i; });
    teamWin = wt; teamPlace = order.map((x) => x.tm); finalTeam = t.map((x) => x.k); sc.sort((a, b) => place[a.tm] - place[b.tm] || b.k - a.k || a.d - b.d);
  }
  finalRk = sc.map((r) => [r.id, r.k, r.d]);
  endSequence(finalRk);
}
let teamWin = -1, teamPlace = null, finalRk = null, finalTeam = null;   // finalTeam: team kills frozen when the result was decided (sinkings during the finale do not change it)   // team battle result: the winning team (0 blue, 1 red), -1 = a draw; finalRk: the ranking the host sends
function endSequence(rk) {
  if (phase === 'end') return;
  phase = 'end'; endT = 0; winnerId = rk && rk[0] ? rk[0][0] : null;
  freeze = 0.35; flashT = 0.3; touch.hd = null;
  const e = $('banner'); e.textContent = raceOn() ? 'レース終了' : '終戦'; e.classList.add('on', 'big'); e.style.opacity = 1; bannerT = 2.6;
  sfx.ceasefire(); setTimeout(() => sfx.fanfare(), 700);
  const cf = $('confetti'); cf.textContent = '';
  for (let i = 0; i < 46; i++) { const c = document.createElement('i'); c.style.left = (Math.random() * 100) + '%'; c.style.background = ['#ffd870', '#ff6f63', '#6fa6ff', '#6fdc7c', '#fff0b8', '#ff9a2a'][i % 6]; c.style.animationDelay = (0.4 + Math.random() * 1.6) + 's'; c.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg'); cf.appendChild(c); }
  setTimeout(() => { $('banner').classList.remove('big'); if (phase === 'end') showResults(rk); }, 2900);
  setTimeout(() => { cf.textContent = ''; }, 7000);
}
function endFx(dt) {
  endT += dt; fwT -= dt;
  const w = byId(winnerId); if (!w || endT > 6 || fwT > 0) return;
  fwT = 0.32; const p = new THREE.Vector3(w.x + rnd(-6, 6), rnd(9, 14), w.z + rnd(-4, 4)), col = C(CREWS[w.crew].css), col2 = C('#fff0b8');
  for (let k = 0; k < 34; k++) { const a = Math.random() * 6.28, b = Math.random() * 3.14, sp = rnd(5, 9); P.sparks.add({ p: p.clone(), v: new THREE.Vector3(Math.cos(a) * Math.sin(b) * sp, Math.cos(b) * sp + 2, Math.sin(a) * Math.sin(b) * sp), t: 0, life: rnd(0.7, 1.2), color: k % 3 ? col : col2 }); }
  sfx.pop();
}
function showResults(rk) {
  const list = $('results'); list.textContent = '';
  if (raceOn()) { raceResults(rk); return; }
  if (teamOn) {
    const ts = finalTeam ? finalTeam.map((k, tm) => ({ tm, k })) : teamScores(), mt = myTeam(), row = document.createElement('div'); row.className = 'rin teams';
    teamOrder(ts).forEach((t, j, a) => { const n = document.createElement('b'); n.className = 'num'; n.textContent = teamLabel(t.tm) + '  ' + t.k; n.style.color = TEAM_COL(t.tm); row.appendChild(n); if (j < a.length - 1) { const v = document.createElement('span'); v.textContent = 'VS'; row.appendChild(v); } });
    list.appendChild(row);
  }
  (rk || []).forEach(([id, k, d], i) => {
    const m = meta[id]; if (!m) return;
    let place = i; while (place > 0 && rk[place - 1][1] === k && (rk[place - 1][2] || 0) === (d || 0)) place--;   // a full tie shares the place
    if (teamOn) place = m.team === teamWin && i === 0 ? 0 : 9;   // team battle: a crown for the best of the winners only
    const row = document.createElement('div'); row.className = 'rin' + (me && id === me.id ? ' you' : ''); row.style.animationDelay = (i * 0.12) + 's';
    const rk2 = document.createElement('b'); rk2.className = 'num rk'; rk2.textContent = teamOn ? teamLabel(m.team)[0] : place + 1; if (teamOn) rk2.style.color = TEAM_COL(m.team); if (place === 0) rk2.innerHTML = pixArt(CROWN, CROWN_PAL);
    const a = document.createElement('span'); a.textContent = m.name + '　' + TYPES[m.type].name; a.style.color = CREWS[m.crew].css;
    const b = document.createElement('b'); b.className = 'num'; b.textContent = k; if (trOn()) { const u = document.createElement('small'); u.textContent = TR_RULES[matchTr.r].unit; b.append(u); } if (d != null) { const dd = document.createElement('small'); dd.className = 'dth'; dd.textContent = '沈' + d; b.append(dd); } row.append(rk2, a, b); list.appendChild(row);
  });
  const mine = me && (rk || []).find((r) => r[0] === me.id), top = rk && rk[0];
  const tw = teamWin < 0 ? -1 : teamWin === myTeam() ? 0 : 1;   // 0 = my team won
  const tpl = teamPlace ? teamPlace.indexOf(myTeam()) : (tw === 0 ? 0 : 1);   // my team's place (three teams: 2nd of 3 is not quite a loss)
  $('end-title').textContent = teamOn ? (tw === 0 ? '勝利' : tw < 0 ? '引き分け' : nTeams() > 2 ? (tpl === 1 ? '2位' : '3位') : '敗北') : mine && top && mine[1] === top[1] && (mine[2] || 0) === (top[2] || 0) ? '勝利' : '試合終了';
  if (teamOn) sfx.result(tw === 0 ? 0 : tw < 0 ? 1 : tpl >= nTeams() - 1 ? rk.length - 1 : 1, rk.length);
  else if (mine) { const better = rk.filter((r) => r[1] > mine[1] || (r[1] === mine[1] && (r[2] || 0) < (mine[2] || 0))).length; sfx.result(better, rk.length); }   // a full tie shares the place
  $('b-again').style.display = isHost ? '' : 'none';
  $('end-note').textContent = isHost ? '' : 'ホスト待ち';
  show('p-end');
}
function raceResults(rk) {
  const list = $('results'), NG = course.gates.length;
  (rk || []).forEach(([id, f, c], i) => {
    const m = meta[id]; if (!m) return;
    const row = document.createElement('div'); row.className = 'rin' + (me && id === me.id ? ' you' : ''); row.style.animationDelay = (i * 0.12) + 's';
    const a = document.createElement('b'); a.className = 'num rk'; a.textContent = i + 1; if (i === 0 && f >= 0) a.innerHTML = pixArt(CROWN, CROWN_PAL);
    const n = document.createElement('span'); n.textContent = m.name + '　' + TYPES[m.type].name; n.style.color = CREWS[m.crew].css;
    const b = document.createElement('b'); b.className = 'num'; b.textContent = f >= 0 ? fmtT2(f) : '--'; if (f < 0) { const dd = document.createElement('small'); dd.className = 'dth'; dd.textContent = Math.min(LAPS(), Math.max(0, Math.floor(((c || 1) - 1) / NG))) + '/' + LAPS() + '周'; b.append(dd); }
    row.append(a, n, b); list.appendChild(row);
  });
  const i = me ? (rk || []).findIndex((r) => r[0] === me.id) : -1, fin = i >= 0 && rk[i][1] >= 0;
  $('end-title').textContent = !fin ? '完走ならず' : i === 0 ? '優勝！' : (i + 1) + '着';
  if (i >= 0) sfx.result(fin ? i : rk.length - 1, rk.length);
  $('b-again').style.display = isHost ? '' : 'none';
  $('end-note').textContent = isHost ? '' : 'ホスト待ち';
  show('p-end');
}

let lastCpuTypes = null;
const randType = () => TYPE_KEYS[(Math.random() * TYPE_KEYS.length) | 0];
function startSolo() {
  mode = 'solo'; isHost = true; net = null;
  // the CPU crews pick their ships at random every match (repeats allowed, but not the very same line-up as last time)
  const teamSize = effTeam(), nCpu = teamSize ? teamSize * effN() - 1 : cpuCount;
  let pick = [], tries = 0;
  do pick = Array.from({ length: nCpu }, () => randType());   // any ship, repeats allowed
  while (++tries < 12 && lastCpuTypes && pick.slice().sort().join() === lastCpuTypes.slice().sort().join());
  lastCpuTypes = pick;
  if (teamSize) {   // team battle: blue = the player's team, red = the enemy; teammates start side by side
    roster = [{ i: 'you', nm: myName || 'あなた', tp: myType, c: TEAM_CREW[0], o: 'local', tm: 0 }];
    for (let k = 0; k < nCpu; k++) { const tm = k < teamSize - 1 ? 0 : 1 + Math.floor((k - teamSize + 1) / teamSize), no = tm ? k - teamSize + 2 - (tm - 1) * teamSize : k + 1; roster.push({ i: 'cpu' + (k + 1), nm: (tm ? (effN() > 2 ? CREWS[TEAM_CREW[tm]].name : '敵') : '味方') + no, tp: pick[k], c: TEAM_CREW[tm], o: '', tm }); }
  } else {
    roster = [{ i: 'you', nm: myName || 'あなた', tp: myType, c: 0, o: 'local' }];
    for (let k = 0; k < nCpu; k++) roster.push({ i: 'cpu' + (k + 1), nm: 'CPU' + (k + 1), tp: pick[k], c: k + 1, o: '' });
  }
  roster[0].o = 'local';
  startMatch((Math.random() * 1e9) | 0);
  for (const r of roster) if (r.o === 'local') { me = byId(r.i); }
  for (const s of ships) { s.own = true; s.cpu = s !== me; }
}
function leaveToMenu(note) {
  if (net) { net.leave(); net = null; }
  clearMatch(); mode = 'menu'; phase = 'menu'; isHost = true;
  buildWorld((Math.random() * 1e9) | 0, 2); showcase(); show('p-title');
  if (note) toast(note, '#ffb070');
}
function showcase() {
  for (const s of ships) s.dispose(); ships = [];
  const sp = world.spawns[0];
  const s = new Ship({ id: 'show', type: myType, crew: 0, name: '', own: true, ep: 0, x: sp.x, z: sp.z, h: sp.h });
  s.shield = 0; ships.push(s); me = s; camT.set(s.x, 0, s.z);
}

// ------------------------------------------------------------------ menus
const PANELS = ['p-title', 'p-ship', 'p-online', 'p-lobby', 'p-end', 'p-help'];
function show(id) { for (const p of PANELS) $(p).hidden = p !== id; $('b-quit').hidden = !(phase === 'play'); $('ui').classList.toggle('clear', !id); if (phase !== 'play') { $('b-special').hidden = true; $('b-boost').hidden = true; $('speedfx').classList.remove('on'); $('danger').classList.remove('on'); } document.body.classList.toggle('menu-mode', phase !== 'play' && phase !== 'end'); }
let shipNext = null;
function renderShipCards(el) {
  el.textContent = '';
  const maxV = { speed: 11, turn: 1.3, reload: 2.8, power: 1.35 };
  for (const k of TYPE_KEYS) {
    const T = TYPES[k], card = document.createElement('button'); card.className = 'card' + (k === myType ? ' on' : '');
    const img = document.createElement('img'); img.alt = T.name; img.className = 'pv'; if (previews[k]) img.src = previews[k]; card.appendChild(img);
    const race = gameMode === 'race', R = RACE_ST[k];   // in race mode the cards show the race handling instead
    const h = document.createElement('b'); h.textContent = T.name; const tg = document.createElement('small'); tg.textContent = race ? R.tag : T.tag;
    const p = document.createElement('p'); p.textContent = race ? R.desc : T.desc;
    card.append(h, tg, p);
    const st = T.stats, fire = st.power ** 3 * T.guns.length / st.reload;
    const rows = race ? [['最高速', (R.top - 16.4) / 2.2], ['加速', R.acc / 1.4], ['旋回', R.turn / 1.32], ['重さ', R.mass / 1.65]] : [['速さ', st.speed / maxV.speed], ['小回り', st.turn / maxV.turn], ['火力', fire / 2.9], ['射程', st.range / 34], ['耐久', (T.W / 24) / (st.armor || 1)]];
    for (const [n, v] of rows) { const r = document.createElement('div'); r.className = 'stat'; const l = document.createElement('span'); l.textContent = n; const bar = document.createElement('i'); const f = document.createElement('u'); f.style.width = clamp(v, 0.1, 1) * 100 + '%'; bar.appendChild(f); r.append(l, bar); card.appendChild(r); }
    card.onclick = () => { sfx.click(); myType = k; try { localStorage.setItem('kp-type', k); } catch (e) { /* ok */ } renderShipCards(el); if (phase === 'menu' || phase === 'lobby') showcase(); };
    el.appendChild(card);
  }
}
// the lobby is redrawn a few times a second: touch the page only where something changed, so a finger scrolling the
// ship cards on a phone is not jolted by layout work that changes nothing
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const setHidden = (el, h) => { if (el.hidden !== h) el.hidden = h; };
function setLobbyNote(t) { setText($('lobby-note'), t); }
let lobbyKey = '';
function renderLobby(others) {
  const list = $('lobby-list');
  const people = [{ nm: myName || '船長', tp: myType, host: isHost, me: true, rd: isHost || myReady }].concat(others.filter((p) => p.presence && p.presence.v === 3).map((p) => ({ nm: String(p.presence.nm || '船長').slice(0, 10), tp: TYPES[p.presence.tp] ? p.presence.tp : 'brig', host: p.presence.host === 1, rd: p.presence.host === 1 || p.presence.rd === 1 })));
  const key = JSON.stringify(people.slice(0, MAX_SHIPS));
  if (key !== lobbyKey || !list.firstChild) { lobbyKey = key; list.textContent = ''; people.slice(0, MAX_SHIPS).forEach((p, i) => {
    const row = document.createElement('div'); row.className = 'lp';
    const n = document.createElement('span'); n.textContent = (p.host ? '★ ' : '・') + p.nm + '　' + TYPES[p.tp].name + (p.me ? '（あなた）' : ''); n.style.color = CREWS[i % 6].css;
    const r = document.createElement('b'); r.className = 'rd' + (p.rd ? ' ok' : ''); r.textContent = p.host ? 'ホスト' : p.rd ? '準備完了' : '準備中…';
    row.append(n, r); list.appendChild(row);
  }); }
  const humans = Math.min(MAX_SHIPS, people.length), waiting = people.slice(0, MAX_SHIPS).filter((p) => !p.rd).length;
  if (isHost && effTeam() && humans > teamSize * effN()) { teamSize = 3; teamN = 2; renderTm(); }   // too many captains for 2 vs 2
  const cpus = lobbyCpus(humans), ts = effTeam();
  setText($('lobby-cpu'), String(cpus));
  const vis = ts ? 'hidden' : ''; if ($('lcpu-minus').style.visibility !== vis) $('lcpu-minus').style.visibility = $('lcpu-plus').style.visibility = vis;
  for (const b of document.querySelectorAll('#lobby-host .tmsel button')) { const d = b.dataset.tm === '2' && humans > 4; if (b.disabled !== d) b.disabled = d; }
  const sd = humans + cpus < 2 || waiting > 0; if ($('b-sail').disabled !== sd) $('b-sail').disabled = sd;
  if (isHost) setLobbyNote(waiting ? '全員の準備完了を待っています（あと' + waiting + '人）' : '');
  setHidden($('lobby-host'), !isHost); setHidden($('lobby-guest'), isHost); setHidden($('b-sail'), !isHost); setHidden($('b-ready'), isHost);
  setText($('lobby-size'), ts ? vsText(ts, effN()) : (humans + cpus) + ' SHIPS');
  if (!isHost) { setText($('b-ready'), myReady ? '準備完了を取り消す' : '準備完了'); if ($('b-ready').classList.contains('ghost') !== myReady) $('b-ready').classList.toggle('ghost', myReady); const h = others.find((p) => p.presence && p.presence.host === 1), g = h && h.presence.g, gt = g && g.ts; setLobbyNote(!h ? 'ホスト待ち' : g && g.st !== 'lobby' ? '試合中。次の試合から参加できます' : myReady ? '準備完了！ ホストの出航を待っています' : '船を選んだら「準備完了」を押してね');  setText($('lobby-rule'), 'モード：' + (MODES[g && g.md] || MODES.battle).name + '　' + (g && g.md === 'treasure' && Array.isArray(g.tr) ? 'ルール：' + (TR_RULES[g.tr[0]] || TR_RULES.keep).name + '（' + (g.tr[1] === 'random' ? '海域はランダム' : (TMAPS[g.tr[1]] || TMAPS.isle).name) + '）' + (gt ? '・チーム戦 ' + vsText(gt, g.tn || 2) : '') : g && g.md === 'race' ? 'ルール：' + (g.ck === 'random' ? RACE_LAPS + '〜3' : ((COURSES[g.ck] || COURSES[COURSE_KEYS[0]]).laps || RACE_LAPS)) + '周レース（' + (g.ck === 'random' ? 'コースはランダム' : (COURSES[g.ck] || COURSES[COURSE_KEYS[0]]).name) + '）' : gt ? 'ルール：チーム戦 ' + vsText(gt, g.tn || 2) + '（チームは出航時に決まる）' : 'ルール：個人戦')); }
}
// CPUs in an online match: free-for-all up to 3; a team battle fills every empty seat so both sides are even
const effTeam = () => (gameMode === 'race' ? 0 : teamSize);
const effN = () => (effTeam() ? teamN : 0);
const vsText = (ts, n) => Array(n || 2).fill(ts).join('対');   // 2対2, 3対3, 2対2対2   // a race is always every ship for itself
function lobbyCpus(humans) { const teamSize = effTeam(); return teamSize ? Math.max(0, teamSize * effN() - humans) : Math.min(cpuCount, MAX_SHIPS - humans, 3); }
function hostStart() {
  const others = net.others().filter((p) => p.presence && p.presence.v === 3).slice(0, MAX_SHIPS - 1);
  roster = [{ i: 'h-' + net.me, nm: myName || '船長', tp: myType, c: 0, o: net.me }];
  others.forEach((p, i) => roster.push({ i: 'h-' + p.peer, nm: String(p.presence.nm || '船長').slice(0, 10), tp: TYPES[p.presence.tp] ? p.presence.tp : 'brig', c: i + 1, o: p.peer }));
  if (effTeam() && roster.length > teamSize * effN()) { teamSize = 3; teamN = 2; }
  const cpus = lobbyCpus(roster.length);
  for (let k = 0; k < cpus; k++) roster.push({ i: 'cpu' + (k + 1), nm: 'CPU' + (k + 1), tp: randType(), c: roster.length, o: '' });
  if (effTeam()) {   // captains alternate blue / red (the host is blue), CPUs fill the short side; each team starts side by side
    const N = effN(), n = Array(N).fill(0), least = () => n.indexOf(Math.min(...n));
    roster.forEach((r, i) => { let tm = r.o ? (i % N) : least(); if (n[tm] >= teamSize) tm = least(); r.tm = tm; n[tm]++; r.c = TEAM_CREW[tm]; });
    roster.sort((a, b) => a.tm - b.tm);
  }
  matchId++; startMatch((Math.random() * 1e9) | 0);
}
async function enterRoom(code, host) {
  const room = await getRoom();
  if (!room && typeof WebSocket !== 'function' && !peerSupported()) { $('online-note').textContent = 'このブラウザではオンライン対戦ができません。'; return; }
  $('online-note').textContent = '';
  try {
    if (room) { net = new Net(room); await net.join(code, host); }
    else {   // the game's own relay first (any network); a direct WebRTC link only if the relay cannot be reached
      try { net = new RelayNet(); await net.join(code, host); }
      catch (e) {
        // relay unreachable, or (as a guest) no such room on the relay: the host may still be on an older page that
        // uses direct links, so try those too before giving up
        const retry = e && (e.code === 'relay-down' || e.code === 'relay-timeout' || (e.code === 'peer-unavailable' && !host));
        if (!retry || !peerSupported()) throw e; net.leave(); net = new PeerNet(); await net.join(code, host);
      }
    }
    mode = 'online'; isHost = host; phase = 'lobby'; matchId = 0; sawHost = false; hostGoneT = 0; myReady = false; pingRtt = null; pingOut = null;
    $('lobby-code').textContent = code; setLobbyNote(host ? '' : 'ホスト待ち');
    hostQ = null; hostHeardAt = 0; const myNet = net;
    net.onLost = () => { if (net === myNet) leaveToMenu('通信が切れて、部屋に戻れませんでした。'); };
    show('p-lobby'); renderLobby([]);
  } catch (e) {
    const c = (e && e.code) || 'error'; if (net) net.leave(); net = null;
    $('online-note').textContent = c === 'unavailable-id' ? 'もう一度「部屋を作る」' : c === 'peer-unavailable' ? '部屋が見つかりません。コードを確かめて、相手と自分の両方でページを再読み込みしてからもう一度' : c === 'no-route' ? '部屋はあるのに通信がつながりません（回線の相性）。少し待ってもう一度' : c === 'room-full' ? '部屋がいっぱいです' : '接続できません（' + c + '）';
  }
}
function genCode() { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 4; i++) s += A[(Math.random() * A.length) | 0]; return s; }
function renderModes() {
  setTrack(gameMode === 'race' ? 'race' : gameMode === 'treasure' ? 'treasure' : 'battle');
  document.body.classList.toggle('race-mode', gameMode === 'race'); document.body.classList.toggle('treasure-mode', gameMode === 'treasure');
  for (const b of document.querySelectorAll('#modesel button')) { const m = MODES[b.dataset.md]; b.classList.toggle('on', b.dataset.md === gameMode); b.disabled = !m.ready; }
}
for (const b of document.querySelectorAll('#modesel button')) b.onclick = () => { if (!MODES[b.dataset.md].ready) return; sfx.click(); gameMode = b.dataset.md; try { localStorage.setItem('kp-mode', gameMode); } catch (e) { /* ok */ } renderModes(); renderTm(); warmCourse(); renderShipCards($('cards')); renderShipCards($('lobby-cards')); if (phase === 'lobby' && net) renderLobby(net.others()); };
renderModes();
// the course picker: a card per course with a little map, drawn in the course's own colours (land, water)
const CCARD = {
  storm: ['風の帯・2周目は大嵐', '#2b3440', '#3f6f96'], crescent: ['夜の細い水路・砂州の近道', '#1a1f33', '#2f4f9a'], eight: ['3周・交差点で鉢合わせ', '#d8cfb4', '#2bb0bc'],
  volcano: ['噴火する火山・溶岩弾', '#2a1f1f', '#8a3e2a'], river: ['急流に乗って加速', '#4a5a3a', '#6f9a72'], fog: ['霧に沈む難破船', '#7f8a88', '#b4c2be'],
  coral: ['浅瀬と抜け道の迷路', '#e07a9a', '#3fd0d0'], lair: ['触手が飛び出す巣', '#2a1a38', '#6a4aa0'], random: ['8コースのどれか', '#283848', '#3d5f80']
};
function courseThumb(k) {
  const cv = document.createElement('canvas'), W = 96, H = 54; cv.width = W; cv.height = H; const g = cv.getContext('2d'), cc = CCARD[k];
  g.fillStyle = cc[1]; g.fillRect(0, 0, W, H);
  const c = COURSES[k];
  if (!c) { g.fillStyle = '#e8d9a8'; g.font = 'bold 34px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', W / 2, H / 2 + 2); return cv; }
  const sc = Math.min((W - 10) / (2 * c.aw), (H - 8) / (2 * c.az)), X = (x) => W / 2 + x * sc, Z = (z) => H / 2 + z * sc;
  const line = (pts, closed, col, wk) => { g.strokeStyle = col; g.lineJoin = g.lineCap = 'round';
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; g.lineWidth = Math.max(2, ((a[2] || 20) + (b[2] || 20)) * sc * wk); g.beginPath(); g.moveTo(X(a[0]), Z(a[1])); g.lineTo(X(b[0]), Z(b[1])); g.stroke(); } };
  for (const br of c.branches || []) if (br.path) line([c.path[br.from] || br.path[0], ...br.path.map((q) => [q[0], q[1], br.hw]), c.path[br.to % c.path.length] || br.path[br.path.length - 1]].map((q) => [q[0], q[1], br.hw]), false, cc[2], 0.9);
  line(c.path, true, cc[2], 1);
  const p0 = c.path[0], p1 = c.path[1], a = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);   // the start line
  g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(p0[0]) - Math.sin(a) * 5, Z(p0[1]) + Math.cos(a) * 5); g.lineTo(X(p0[0]) + Math.sin(a) * 5, Z(p0[1]) - Math.cos(a) * 5); g.stroke();
  return cv;
}
for (const b of document.querySelectorAll('.csel button[data-ck]')) {
  const k = b.dataset.ck, cc = CCARD[k]; if (!cc) continue;
  const nm = COURSES[k] ? COURSES[k].name : 'ランダム', laps = COURSES[k] ? COURSES[k].laps || RACE_LAPS : 0;
  b.textContent = ''; b.classList.add('ccard'); b.append(courseThumb(k));
  const t = document.createElement('b'); t.textContent = nm; const d = document.createElement('small'); d.textContent = cc[0] + (laps ? '・' + laps + '周' : '');
  b.append(t, d);
}
function renderCourse() { for (const b of document.querySelectorAll('.csel button[data-ck]')) b.classList.toggle('on', b.dataset.ck === courseKey); }
for (const b of document.querySelectorAll('.csel button[data-ck]')) b.onclick = () => { sfx.click(); courseKey = b.dataset.ck; try { localStorage.setItem('kp-course', courseKey); } catch (e) { /* ok */ } renderCourse(); warmCourse(); };
function warmCourse() { setTimeout(() => { if (gameMode === 'race' && phase !== 'play' && COURSES[courseKey]) { courseOf(courseKey); setTimeout(() => { if (phase !== 'play') courseOf(courseKey, wideFor(cpuCount + 1)); }, 400); } }, 60); }   // the course is generated once, before the race starts
renderCourse(); warmCourse();
// the treasure picker: the rule, and a card per map
function renderTr() {
  for (const b of document.querySelectorAll('.rsel button')) b.classList.toggle('on', b.dataset.tr === trRule);
  for (const b of document.querySelectorAll('.tsel button')) b.classList.toggle('on', b.dataset.tk === trMap);
  for (const e of document.querySelectorAll('.trnote')) setText(e, TR_RULES[trRule].note);
}
for (const b of document.querySelectorAll('.rsel button')) b.onclick = () => { sfx.click(); trRule = b.dataset.tr; try { localStorage.setItem('kp-tr', trRule); } catch (e) { /* ok */ } renderTr(); };
for (const b of document.querySelectorAll('.tsel button')) {
  const k = b.dataset.tk, M = TMAPS[k];
  b.textContent = ''; b.classList.add('ccard'); b.append(tmapThumb(k));
  const t = document.createElement('b'); t.textContent = M ? M.name : 'ランダム'; const d = document.createElement('small'); d.textContent = M ? M.note : '5つの海域のどれか'; b.append(t, d);
  b.onclick = () => { sfx.click(); trMap = k; try { localStorage.setItem('kp-tmap', trMap); } catch (e) { /* ok */ } renderTr(); };
}
renderTr();
$('b-solo').onclick = () => { sfx.click(); unlockAudio(); startMusic(); shipNext = 'solo'; $('ship-solo').hidden = false; $('ship-title').textContent = gameMode === 'race' ? 'ひとりで（レース）' : gameMode === 'treasure' ? 'ひとりで（宝取り）' : 'ひとりで（海戦）'; renderShipCards($('cards')); show('p-ship'); };
$('b-online').onclick = () => { sfx.click(); unlockAudio(); startMusic(); show('p-online'); getRoom().then((r) => { const ok = !!r || typeof WebSocket === 'function' || peerSupported(); $('b-create').disabled = $('b-join').disabled = !ok; $('online-note').textContent = ok ? '' : 'このブラウザでは使えません'; }); };
$('b-help').onclick = () => { sfx.click(); show('p-help'); };
$('b-help-back').onclick = $('b-online-back').onclick = $('b-ship-back').onclick = () => { sfx.click(); show('p-title'); };
$('cpu-minus').onclick = () => { cpuCount = Math.max(1, cpuCount - 1); $('cpu-n').textContent = cpuCount; };
$('cpu-plus').onclick = () => { cpuCount = Math.min(5, cpuCount + 1); $('cpu-n').textContent = cpuCount; };
$('b-go').onclick = () => { sfx.click(); startSolo(); };
$('b-create').onclick = () => { sfx.click(); enterRoom(genCode(), true); };
$('b-join').onclick = () => { sfx.click(); const c = $('i-code').value.trim().toUpperCase(); if (c.length !== 4) { $('online-note').textContent = 'コードは4文字'; return; } enterRoom(c, false); };
$('i-code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); });
$('i-name').value = myName;
$('i-name').addEventListener('input', (e) => { myName = e.target.value.slice(0, 10); try { localStorage.setItem('kp-name', myName); } catch (er) { /* ok */ } });
$('lcpu-minus').onclick = () => { cpuCount = Math.max(0, cpuCount - 1); renderLobby(net ? net.others() : []); };
$('lcpu-plus').onclick = () => { cpuCount = Math.min(3, cpuCount + 1); renderLobby(net ? net.others() : []); };
$('b-sail').onclick = () => { sfx.click(); hostStart(); };
$('b-ready').onclick = () => { sfx.click(); myReady = !myReady; renderLobby(net ? net.others() : []); if (net) publish(); };
$('b-lobby-leave').onclick = () => leaveToMenu();
$('b-again').onclick = () => {
  sfx.click();
  if (mode === 'solo') { startSolo(); return; }
  clearMatch(); phase = 'lobby'; buildWorld((Math.random() * 1e9) | 0, 2); showcase(); show('p-lobby'); renderLobby(net.others());
};
$('b-menu').onclick = () => leaveToMenu();
$('b-quit').onclick = () => leaveToMenu();
$('b-special').addEventListener('pointerdown', (e) => { e.preventDefault(); unlockAudio(); touch.special = true; touch.taps++; });
$('b-boost').addEventListener('pointerdown', (e) => { e.preventDefault(); unlockAudio(); touch.boost = true; });
$('b-music').onclick = () => { unlockAudio(); startMusic(); setMusic(!musicIsOn()); $('b-music').style.opacity = musicIsOn() ? 1 : 0.4; };
makePreviews();
function renderLv() { for (const b of document.querySelectorAll('.lvsel button')) b.classList.toggle('on', +b.dataset.lv === cpuLevel); }
for (const b of document.querySelectorAll('.lvsel button')) b.onclick = () => { sfx.click(); cpuLevel = +b.dataset.lv; renderLv(); };
renderLv();
function renderTm() {
  const cur = teamSize ? (teamN > 2 ? teamSize + 'x' + teamN : String(teamSize)) : '0';
  for (const b of document.querySelectorAll('.tmsel button')) b.classList.toggle('on', b.dataset.tm === cur);
  const ts = effTeam(); $('cpu-n').textContent = ts ? ts * effN() - 1 : cpuCount;
  $('cpu-minus').style.visibility = $('cpu-plus').style.visibility = ts ? 'hidden' : '';
}
for (const b of document.querySelectorAll('.tmsel button')) b.onclick = () => { sfx.click(); const [a, n] = b.dataset.tm.split('x'); teamSize = +a; teamN = +(n || 2); renderTm(); if (phase === 'lobby' && net) renderLobby(net.others()); };
for (const el of document.querySelectorAll('.mi')) el.innerHTML = pixArt(MENU_ICONS[el.dataset.ic], MENU_PAL);
$('sp-pips').innerHTML = '<i></i><i></i><i></i>';
renderShipCards($('lobby-cards'));
renderTm();

// ------------------------------------------------------------------ main loop
buildWorld((Math.random() * 1e9) | 0, 2); showcase(); show('p-title');
const timer = new THREE.Timer(); timer.connect(document);
let acc = 0;
// phones: on the first touch go full screen and lock the screen sideways (Android Chrome and installed apps;
// iPhone Safari cannot lock, so the "turn sideways" notice stays for it)
const coarse = matchMedia('(pointer: coarse)').matches;
async function goLandscape() {
  try { if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { /* not allowed here */ }
  try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (e) { /* not supported */ }
}
if (coarse) { addEventListener('pointerup', function first() { removeEventListener('pointerup', first); goLandscape(); }); document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement) goLandscape(); }); }
// the screen must never stay black: survive a lost GPU context (phones drop it under memory pressure or after
// the app was in the background) and keep the loop alive if one frame throws
let ctxLost = false, frameErrs = 0;
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ctxLost = true; $('gpu-lost').hidden = false; });
canvas.addEventListener('webglcontextrestored', () => { ctxLost = false; $('gpu-lost').hidden = true; });   // three.js re-uploads meshes and textures by itself
$('gpu-reload').onclick = () => location.reload();
renderer.setAnimationLoop(() => { try { frame(); frameErrs = 0; } catch (e) { console.error(e); if (++frameErrs > 30) { $('gpu-lost').hidden = false; } } });
function frame() {
  if (innerWidth !== lastW || innerHeight !== lastH) fixLayout(); /* catch rotations whose resize event was missed or stale */
  if (ctxLost) return;
  timer.update();
  const dt = clamp(timer.getDelta(), 0, 0.1);
  if (net) consume();
  if (PAUSED) { /* test hook: hold the picture */ }
  else if (freeze > 0) freeze -= dt;
  else { acc += dt; let n = 0; while (acc >= STEP && n++ < 6) { update(STEP); acc -= STEP; } if (acc > STEP) acc = 0; }
  lastSend -= dt; if (net && lastSend <= 0) { lastSend = 1 / 15; publish(); }
  pingTick(dt); pingHud();
  updateCamera(dt); drawPools(); updateLabels(); hud(dt);
  renderer.shadowMap.needsUpdate = true;
  renderer.setRenderTarget(colorRT); renderer.render(scene, camera);
  scene.overrideMaterial = normalMat; renderer.setRenderTarget(normalRT); renderer.render(scene, camera); scene.overrideMaterial = null;
  renderer.setRenderTarget(null); renderer.render(postScene, postCam);
}
let AUTO = false, PAUSED = false, BOARD_AI = true;   // test hook: let the CPU sail the player's ship
window.game = { tr: () => ({ r: matchTr.r, m: matchTr.m, chest, coins: coins.length, cl: coins.map((c) => [c.x, c.z, Math.round(time - c.born)]), hc: hostCoins.length, sc: Object.fromEntries(Object.keys(meta).filter((id) => !meta[id].npc).map((id) => [id, Object.assign({}, trOf(id))])) }), setTr: (r, m) => { trRule = r; trMap = m; renderTr(); }, trTune: TR, itemLog: (on) => (on ? (ITEMLOG = []) : ITEMLOG), prog: (id) => raceProg(id), rank: () => raceRank(), traffic: TRAFFIC, mode: (m) => { gameMode = m; renderModes(); }, get course() { return course; }, get cam() { return camera; }, rc: (id) => rcOf(id), courseKey: (k) => { courseKey = k; }, race: () => (raceOn() ? raceRank().map((id) => [id, Object.assign({}, meta[id].rc)]) : null), noBoost: (v) => { NO_BOOST = v; }, stats: () => SIM, ram: (o) => { if (o.dv != null) RAM_DV = o.dv; if (o.r != null) RAM_R = o.r; if (o.k != null) RAM_K = o.k; if (o.y != null) RAM_Y = o.y; }, latComp: (v) => { LAT_COMP = v; }, ballFF: (v) => { BALL_FF = v; }, get balls() { return [...P.balls.items, ...P.gballs.items]; }, linkDelay, team: (n, k = 2) => { teamSize = n; teamN = k; }, teamPlace: () => teamPlace, roster: () => roster, teamScores, get teamWin() { return teamWin; }, hold: (v) => { START_HOLD = v; }, give: (t, s = me) => { if (AMMO[t] || BUFFS[t]) applyItem(s, t); }, music: musicState, setBoardAI: (v) => { BOARD_AI = v; }, setHitHook: (f) => { HIT_HOOK = f; }, get world() { return world; }, tune: (o) => { if (o.w != null) HULL_W = o.w; if (o.k != null) FLOOD_K = o.k; if (o.d != null) FLOOD_DMG = o.d; if (o.bf != null) BOARD_FLOOD = o.bf; if (o.cd != null) CALM_DELAY = o.cd; if (o.sr != null) SAFE_R = o.sr; }, bounty: () => { const b = bountyNow(); return b.length ? b : null; }, pause: (v) => { PAUSED = v; }, get battles() { return [...battles.values()].map((b) => ({ t: b.t, done: b.done, line: b.line, sol: Object.values(SOL).reduce((a, v) => a + v.body.items.length, 0) })); }, startCustom: (types, tms) => { mode = 'solo'; isHost = true; net = null; roster = types.map((t, i) => ({ i: i ? 'cpu' + i : 'you', nm: i ? 'CPU' + i : 'あなた', tp: t, c: tms ? TEAM_CREW[tms[i]] : i, o: i ? '' : 'local', tm: tms ? tms[i] : undefined })); startMatch((Math.random() * 1e9) | 0); me = byId('you'); for (const s of ships) { s.own = true; s.cpu = s !== me; } }, setAuto: (v) => { AUTO = v; }, pump: (n) => { for (let i = 0; i < n; i++) { if (net) consume(); update(STEP); if (net && i % 4 === 0) publish(); } }, hostStart: () => hostStart(), enterRoom, get net() { return net; }, get ships() { return ships; }, get me() { return me; }, step: (n) => { for (let i = 0; i < n; i++) update(STEP); }, fire, touch, keys, get state() { return { phase, mode, matchT, ev, items: items.length, n: ships.length, aw: world.aw }; }, startSolo, setEvent: (t) => { ev = { i: ++evSeq, t, x: 0, z: 0, s: matchT, d: t === 'navy' ? 45 : 20, w: 0.5, k: [] }; nextEvT = matchT + 999; if (t === 'navy') spawnNavy(); }, scores, renderer };
