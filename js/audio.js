// audio.js: effects are synthesised with WebAudio. The battle music is a recorded track (generated with ACE Music,
// https://acemusic.ai) played as a crossfaded loop; until it has loaded, or if it cannot load, an original 16-bar tune
// in D minor, 6/8 is played by a small look-ahead sequencer (bass, lead, chord stabs, drums).
// The threat layers (drone, rumble, pad, war drums) play on top of either.
let AC = null, master = null, sfxBus = null, musicBus = null, noiseBuf = null, mlp = null, moodNodes = null;
const mood = { storm: 0, kraken: 0, whirl: 0, navy: 0 };
let musicOn = true, started = false;
let seqBus = null, trackSync = false;                                  // the synthesised tune; faded out once the recorded track plays
let trackG = null, trackLP = null, trackBuf = null, trackOn = false, trackNext = 0, trackTimer = null;
// loop region and tempo measured from the file (tools/bgm_beats.py): the loop is whole bars and the crossfade is one bar,
// so the beat carries across the seam; the threat drums lock to the same beat
const TRACK = { url: 'audio/bgm-battle.mp4', vol: 0.19, bpm: 129.95, beats: 4, loopStart: 0.5, loopEnd: 76.2229, xf: 1.8469 };   // 41 bars; the file is cut 0.5 s before the loop
const MUSIC_VOL = 0.13;   // battle music sits well under the effects
const PITCH = 0.7;        // every effect is pitched down by this factor (about six semitones)
const TRANSPOSE = -5;     // the music is played five semitones lower than written

export function unlockAudio() {
  if (!AC) {
    try {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      const comp = AC.createDynamicsCompressor();
      comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
      master = AC.createGain(); master.gain.value = 0.9; master.connect(comp); comp.connect(AC.destination);
      sfxBus = AC.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);
      // the music passes one gentle low-pass so square-wave edges never sound gritty under the effects
      musicBus = AC.createGain(); musicBus.gain.value = MUSIC_VOL;
      mlp = AC.createBiquadFilter(); mlp.type = 'lowpass'; mlp.frequency.value = 3200; mlp.Q.value = 0.5;
      musicBus.connect(mlp); mlp.connect(master);
      seqBus = AC.createGain(); seqBus.gain.value = 0; seqBus.connect(musicBus);   // silent until we know the recorded track is not coming
      // the recorded track skips the synth low-pass (it would dull it) and has its own, closed only under a threat
      trackG = AC.createGain(); trackG.gain.value = 0; trackLP = AC.createBiquadFilter(); trackLP.type = 'lowpass'; trackLP.frequency.value = 18000; trackLP.Q.value = 0.5;
      trackG.connect(trackLP); trackLP.connect(master);
      const n = AC.sampleRate * 2; noiseBuf = AC.createBuffer(1, n, AC.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      buildMood();
    } catch (e) { AC = null; }
  }
  if (AC && AC.state === 'suspended') AC.resume().catch(() => {});
}
const ok = () => AC && AC.state === 'running';

// ------------------------------------------------------------------ mood layer: deep sound under the music during the sea's threats
// A sub-bass drone (D1 + A1, slowly swelling), a low rumble (filtered noise) and a slow tremolo. They always run silent;
// setMood() fades them in and darkens the music, and the sequencer adds war drums for the threat in play.
function buildMood() {
  const out = AC.createGain(); out.gain.value = 1; out.connect(master);
  const droneG = AC.createGain(); droneG.gain.value = 0;
  const trem = AC.createGain(); trem.gain.value = 1; droneG.connect(trem); trem.connect(out);
  const lfo = AC.createOscillator(), lfoG = AC.createGain(); lfo.frequency.value = 0.18; lfoG.gain.value = 0; lfo.connect(lfoG); lfoG.connect(trem.gain); lfo.start();
  const oscs = [36.71, 55, 73.42].map((f, i) => { const o = AC.createOscillator(), g = AC.createGain(); o.type = i === 2 ? 'triangle' : 'sine'; o.frequency.value = f; g.gain.value = [1, 0.6, 0.18][i]; o.connect(g); g.connect(droneG); o.start(); return o; });
  const rum = AC.createBufferSource(); rum.buffer = noiseBuf; rum.loop = true;
  const rumF = AC.createBiquadFilter(); rumF.type = 'lowpass'; rumF.frequency.value = 130; rumF.Q.value = 0.7;
  const rumG = AC.createGain(); rumG.gain.value = 0; rum.connect(rumF); rumF.connect(rumG); rumG.connect(out); rum.start();
  const swirlF = AC.createBiquadFilter(); swirlF.type = 'bandpass'; swirlF.frequency.value = 300; swirlF.Q.value = 3;
  const swirlG = AC.createGain(); swirlG.gain.value = 0; rum.connect(swirlF); swirlF.connect(swirlG); swirlG.connect(out);
  const sw = AC.createOscillator(), swG = AC.createGain(); sw.frequency.value = 0.35; swG.gain.value = 180; sw.connect(swG); swG.connect(swirlF.frequency); sw.start();
  // a dark brass pad (D minor with a low A), slowly opening and closing
  const padG = AC.createGain(); padG.gain.value = 0; const padF = AC.createBiquadFilter(); padF.type = 'lowpass'; padF.frequency.value = 420; padF.Q.value = 2;
  padF.connect(padG); padG.connect(out);
  [73.42, 87.31, 110, 55].forEach((f, i) => { const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = (i - 1.5) * 6; o.connect(padF); o.start(); });
  const pl = AC.createOscillator(), plG = AC.createGain(); pl.frequency.value = 0.12; plG.gain.value = 220; pl.connect(plG); plG.connect(padF.frequency); pl.start();
  moodNodes = { droneG, lfo, lfoG, rumG, swirlG, oscs, padG };
}
export function setMood(m) {
  if (!moodNodes) return;
  Object.assign(mood, m);
  const on = musicOn ? 1 : 0, t = AC.currentTime, k = 0.6;
  const threat = Math.max(mood.storm, mood.kraken, mood.whirl, mood.navy);
  moodNodes.droneG.gain.setTargetAtTime(on * (0.38 * mood.storm + 0.5 * mood.kraken + 0.25 * mood.whirl + 0.2 * mood.navy), t, k);
  moodNodes.rumG.gain.setTargetAtTime(on * (0.8 * mood.storm + 0.25 * mood.kraken), t, k);
  moodNodes.swirlG.gain.setTargetAtTime(on * 0.16 * mood.whirl, t, k);
  moodNodes.padG.gain.setTargetAtTime(on * (0.05 * mood.storm + 0.06 * mood.kraken + 0.04 * mood.whirl + 0.035 * mood.navy), t, k);
  musicBus.gain.setTargetAtTime(on * MUSIC_VOL * (1 + 0.5 * threat), t, k);                   // the band plays louder over the threat
  moodNodes.lfoG.gain.setTargetAtTime(0.7 * mood.kraken + 0.35 * mood.storm, t, k);           // the drone pulses like a heartbeat under the kraken
  moodNodes.lfo.frequency.setTargetAtTime(mood.kraken > 0.3 ? 1.1 : 0.18, t, k);
  if (mlp) mlp.frequency.setTargetAtTime(3200 - 2300 * threat, t, k);                       // the tune goes darker and muffled
  if (trackG) { trackG.gain.setTargetAtTime(on * (trackOn ? TRACK.vol : 0) * (1 - 0.35 * threat), t, k); trackLP.frequency.setTargetAtTime(18000 - 16500 * threat, t, k); }
}

function env(g, t, a, peak, dur) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
function noise(t, dur, type, f0, f1, vol, q, bus, atk) {
  const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  s.buffer = noiseBuf; f.type = type; f.Q.value = q || 0.8;
  f0 *= PITCH; f1 *= PITCH;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  env(g, t, atk || 0.004, vol, dur); s.connect(f); f.connect(g); g.connect(bus || sfxBus);
  s.start(t, Math.random(), dur + 0.05);
}
function tone(t, dur, type, f0, f1, vol, bus, a) {
  const o = AC.createOscillator(), g = AC.createGain();
  f0 *= PITCH; f1 *= PITCH;
  o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  env(g, t, a || 0.004, vol, dur); o.connect(g); g.connect(bus || sfxBus); o.start(t); o.stop(t + dur + 0.05);
}

// v: 0..1 loudness (callers scale by distance to the camera)
export const sfx = {
  cannon(v = 1) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime + Math.random() * 0.01;
    tone(t, 0.45, 'sine', 120, 32, 0.9 * v);                 // body thump
    noise(t, 0.5, 'lowpass', 2200, 120, 0.7 * v, 0.7);       // blast
    noise(t, 0.05, 'highpass', 3000, 2000, 0.35 * v);        // crack of the charge
    noise(t + 0.08, 1.1, 'lowpass', 500, 80, 0.18 * v);      // rolling tail
  },
  hit(v = 1) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime;
    tone(t, 0.18, 'triangle', 160, 55, 0.7 * v);
    noise(t, 0.22, 'bandpass', 1900, 700, 0.9 * v, 1.4);
    noise(t + 0.01, 0.09, 'highpass', 5000, 3000, 0.3 * v);
    for (let i = 0; i < 3; i++) noise(t + 0.04 + i * 0.05 + Math.random() * 0.03, 0.06, 'bandpass', 2600 + Math.random() * 1500, 1500, 0.22 * v, 3);   // splinters
  },
  splash(v = 1) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime;
    noise(t, 0.45, 'bandpass', 700, 2600, 0.35 * v, 0.9); noise(t + 0.05, 0.3, 'highpass', 4000, 2500, 0.08 * v);
  },
  mast(v = 1) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime;
    tone(t, 0.7, 'sawtooth', 110, 70, 0.12 * v, sfxBus, 0.08);    // creak
    tone(t + 0.05, 0.6, 'sawtooth', 93, 61, 0.08 * v, sfxBus, 0.1);
    noise(t + 0.75, 0.6, 'lowpass', 900, 100, 0.6 * v);            // crash into the sea
  },
  pickup() {
    if (!ok()) return; const t = AC.currentTime;
    [988, 1319, 1568].forEach((f, i) => tone(t + i * 0.045, 0.09, 'square', f, f, 0.06));
  },
  buff() {
    if (!ok()) return; const t = AC.currentTime;
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(t + i * 0.06, 0.16, 'square', f, f * 1.01, 0.07));
    noise(t, 0.5, 'highpass', 6000, 9000, 0.05);
  },
  sink(v = 1) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime;
    noise(t, 1.6, 'lowpass', 600, 60, 0.7 * v); tone(t, 1.2, 'sine', 70, 30, 0.6 * v);
    for (let i = 0; i < 9; i++) { const f = 220 + Math.random() * 300; tone(t + 0.3 + i * 0.13, 0.07, 'sine', f, f * 2, 0.15 * v); }
  },
  explode(v = 1) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime;
    tone(t, 0.8, 'sine', 90, 25, 1.0 * v); noise(t, 1.4, 'lowpass', 3000, 60, 0.9 * v, 0.6);
  },
  roar(v = 1) {
    if (!ok()) return; const t = AC.currentTime;
    const o = AC.createOscillator(), lfo = AC.createOscillator(), lg = AC.createGain(), g = AC.createGain(), f = AC.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(70 * PITCH, t); o.frequency.exponentialRampToValueAtTime(42 * PITCH, t + 1.6);
    lfo.frequency.value = 9; lg.gain.value = 12; lfo.connect(lg); lg.connect(o.frequency);
    f.type = 'lowpass'; f.frequency.value = 500 * PITCH; env(g, t, 0.2, 0.35 * v, 1.7);
    o.connect(f); f.connect(g); g.connect(sfxBus); o.start(t); lfo.start(t); o.stop(t + 1.8); lfo.stop(t + 1.8);
    noise(t, 1.6, 'bandpass', 300, 150, 0.25 * v, 1.2);
  },
  slam(v = 1) { if (!ok()) return; const t = AC.currentTime; tone(t, 0.5, 'sine', 70, 28, 1.0 * v); noise(t, 0.9, 'lowpass', 1500, 80, 0.8 * v); noise(t + 0.05, 0.6, 'bandpass', 800, 2500, 0.3 * v); },
  thunder() { if (!ok()) return; const t = AC.currentTime; noise(t, 0.15, 'highpass', 2000, 1500, 0.4); noise(t + 0.05, 2.6, 'lowpass', 500, 40, 0.8, 0.5); },
  whirl() { if (!ok()) return; const t = AC.currentTime; noise(t, 2.0, 'bandpass', 200, 900, 0.3, 2); },
  clash() { if (!ok()) return; const t = AC.currentTime; const f = 1400 + Math.random() * 800; tone(t, 0.12, 'square', f, f * 0.98, 0.05); tone(t, 0.12, 'square', f * 1.33, f * 1.3, 0.04); noise(t, 0.05, 'highpass', 6000, 4000, 0.12); },
  fanfare() {
    if (!ok()) return; const t = AC.currentTime;
    [[0, 294], [0.16, 370], [0.32, 440], [0.48, 587], [0.9, 587]].forEach(([d, f], i) => { tone(t + d, i === 4 ? 1.2 : 0.22, 'square', f, f, 0.07); tone(t + d, i === 4 ? 1.2 : 0.22, 'sawtooth', f / 2, f / 2, 0.05); });
    noise(t + 0.9, 1.0, 'highpass', 5000, 9000, 0.05);
  },
  pop() { if (!ok()) return; const t = AC.currentTime; tone(t, 0.25, 'sine', 300, 900, 0.06); noise(t + 0.05, 0.5, 'highpass', 4000, 2000, 0.06); },
  sting(kind) {                                 // a low brass chord that swells when a threat arrives
    if (!ok() || !musicOn) return; const t = AC.currentTime, root = { storm: 73.42, kraken: 61.74, whirl: 82.41, navy: 98 }[kind] || 73.42;
    for (const [m, v] of [[1, 0.12], [1.5, 0.09], [2, 0.08], [2.38, 0.05]]) {
      const o = AC.createOscillator(), g = AC.createGain(), f = AC.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.value = root * m;
      f.type = 'lowpass'; f.frequency.setValueAtTime(200, t); f.frequency.linearRampToValueAtTime(1400, t + 0.5); f.frequency.linearRampToValueAtTime(300, t + 2.2);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.25); g.gain.linearRampToValueAtTime(0, t + 2.4);
      o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + 2.5);
    }
    tone(t, 1.2, 'sine', 70, 30, 0.8, sfxBus, 0.01);
  },
  horn() { if (!ok()) return; const t = AC.currentTime; tone(t, 0.9, 'sawtooth', 147, 147, 0.12, sfxBus, 0.06); tone(t, 0.9, 'sawtooth', 220, 220, 0.08, sfxBus, 0.06); },
  zap(v = 1) {                                     // a lightning bolt: hard crack, then the roll
    if (!ok()) return; const t = AC.currentTime;
    noise(t, 0.08, 'highpass', 7000, 4000, 0.7 * v); tone(t, 0.12, 'sawtooth', 900, 120, 0.25 * v);
    noise(t + 0.04, 0.35, 'bandpass', 2500, 600, 0.6 * v, 0.7); noise(t + 0.12, 2.4, 'lowpass', 600, 40, 0.9 * v, 0.5);
  },
  charge() { if (!ok()) return; const t = AC.currentTime; tone(t, 1.0, 'sawtooth', 60, 260, 0.05, sfxBus, 0.6); noise(t, 1.0, 'highpass', 3000, 8000, 0.05); },
  special(v = 1) { if (!ok()) return; const t = AC.currentTime; tone(t, 0.25, 'square', 330, 660, 0.08 * v); noise(t, 0.3, 'bandpass', 1200, 3000, 0.2 * v, 1.5); },
  burn(v = 1) { if (!ok() || v < 0.05) return; const t = AC.currentTime; noise(t, 0.4, 'bandpass', 900, 1600, 0.12 * v, 0.6); },
  click() { if (!ok()) return; tone(AC.currentTime, 0.05, 'square', 880, 880, 0.04); }
};

// ------------------------------------------------------------------ battle music
// Chords (one per bar): Dm Dm C C | Bb C Dm A | Dm Dm F C | Bb Gm A Dm. Melody in eighth notes; '-' holds, null rests.
const _ = null, h = '-';
const MEL = [
  [69, h, 74, 74, 72, 69], [65, h, 67, 69, h, _], [67, h, 72, 72, 70, 67], [64, h, 65, 67, h, _],
  [65, h, 70, 70, 69, 67], [64, h, 67, 72, h, 70], [69, h, 65, 62, h, 65], [64, h, 61, 69, h, _],
  [74, h, 74, 76, 77, 76], [74, h, 69, 65, h, 69], [72, h, 72, 74, 72, 69], [67, h, 64, 60, h, 64],
  [65, 67, 69, 70, h, 74], [74, h, 70, 67, h, 70], [69, h, 76, 73, h, 69], [74, h, h, h, _, _]
];
const ROOT = [38, 38, 36, 36, 34, 36, 38, 33, 38, 38, 41, 36, 34, 43, 33, 38];
const CHORD = { 38: [62, 65, 69], 36: [60, 64, 67], 34: [58, 62, 65], 33: [57, 61, 64], 41: [60, 65, 69], 43: [58, 62, 67] };
let EIGHTH = 0.19, SPB = 6, SPBEAT = 3;   // eighth length, eighths per bar and per beat (6/8 for the synth tune; set from the track when it plays)
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
let step = 0, nextT = 0, timerId = null;

function voice(t, m, dur, type, vol, det) {
  const o = AC.createOscillator(), g = AC.createGain(), f = AC.createBiquadFilter();
  o.type = type; o.frequency.setValueAtTime(mtof(m + TRANSPOSE), t); if (det) o.detune.setValueAtTime(det, t);
  f.type = 'lowpass'; f.frequency.value = type === 'square' ? 2200 : 1800;
  const a = Math.min(0.015, dur * 0.25), r = Math.min(0.06, dur * 0.4);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.setValueAtTime(vol, t + dur - r); g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(f); f.connect(g); g.connect(seqBus); o.start(t); o.stop(t + dur + 0.03);
}
function schedule() {
  if (!AC || !musicOn) return;
  // after a stall (tab in the background, a long frame) skip what is already late instead of starting notes in the past
  if (nextT < AC.currentTime + 0.02) { const miss = Math.ceil((AC.currentTime + 0.05 - nextT) / EIGHTH); step += miss; nextT += miss * EIGHTH; }
  while (nextT < AC.currentTime + 0.4) {
    const bar = Math.floor(step / SPB) % 16, e = step % SPB, t = nextT;
    const mel = trackOn ? null : MEL[bar][e];   // the synth tune rests while the recorded track plays
    if (typeof mel === 'number') { let len = 1; while (e + len < 6 && MEL[bar][e + len] === h) len++; voice(t, mel, EIGHTH * len * 0.95, 'square', 0.07, 4); voice(t, mel + 12, EIGHTH * len * 0.6, 'triangle', 0.025); }
    const root = ROOT[bar];
    if (!trackOn) {
    if (e === 0 || e === 3) voice(t, root, EIGHTH * 1.6, 'triangle', 0.22);
    if (e === 2 || e === 5) voice(t, root + 7, EIGHTH * 0.8, 'triangle', 0.14);
    if (e === 1 || e === 2 || e === 4 || e === 5) for (const n of CHORD[root]) voice(t, n, EIGHTH * 0.4, 'square', 0.018);
    // drums
    if (e === 0) tone(t, 0.2, 'sine', 140, 45, 0.5, seqBus, 0.008);
    if (e === 3) noise(t, 0.16, 'bandpass', 2200, 1200, 0.16, 0.9, seqBus, 0.01);
    if (bar % 4 === 3 && e === 5) noise(t, 0.14, 'bandpass', 1800, 900, 0.13, 0.9, seqBus, 0.01);
    }
    // threat drums: storm = timpani on every beat with a roll into the bar; kraken = a slow double heartbeat; navy = a marching snare
    if (mood.storm > 0.3) {                    // storm: big timpani on every beat, a roll into each bar, and thunder hits on the downbeat
      if (e % SPBEAT === 0) tone(t, 0.6, 'sine', 120, 50, 1.1 * mood.storm, musicBus, 0.01);
      if (e === SPB - 1) for (let r = 0; r < 4; r++) tone(t + r * 0.045, 0.3, 'sine', 130, 70, 0.55 * mood.storm, musicBus, 0.01);
      if (e === 0 && bar % 2 === 0) noise(t, 0.9, 'lowpass', 500, 60, 0.5 * mood.storm, 0.6, musicBus, 0.02);
    }
    if (mood.kraken > 0.3 && e % SPBEAT === 0) { tone(t, 0.4, 'sine', 80, 36, 1.4 * mood.kraken, musicBus, 0.01); tone(t + 0.17, 0.35, 'sine', 70, 33, 1.0 * mood.kraken, musicBus, 0.01); }
    if (mood.whirl > 0.3 && e === 0) tone(t, EIGHTH * SPB, 'triangle', 220, 110, 0.25 * mood.whirl, musicBus, 0.3);
    if (mood.navy > 0.3) { noise(t, 0.1, 'bandpass', 1500, 1100, (e % SPBEAT === 0 ? 0.3 : 0.15) * mood.navy, 1.2, musicBus, 0.012); if (e % SPBEAT === 0) tone(t, 0.3, 'sine', 100, 45, 0.9 * mood.navy, musicBus, 0.01); }
    step++; nextT += EIGHTH;
  }
}
export function startMusic() {
  if (!AC || started) return; started = true;
  nextT = AC.currentTime + 0.1; step = 0;
  timerId = setInterval(schedule, 50);
  loadTrack();
}
// ------------------------------------------------------------------ recorded track: fetched once, then looped with a crossfade
// the file is fetched as soon as the page loads, so it is usually ready by the first tap
const trackData = fetch(TRACK.url).then((r) => { if (!r.ok) throw new Error('bgm ' + r.status); return r.arrayBuffer(); });
trackData.catch(() => {});
function synthFallback() { if (!trackOn && seqBus) seqBus.gain.setTargetAtTime(1, AC.currentTime, 0.3); }
async function loadTrack() {
  const late = setTimeout(synthFallback, 6000);   // a slow connection: play the synth tune meanwhile; the track takes over when it arrives
  try {
    const data = await trackData;
    trackBuf = await new Promise((res, rej) => { const p = AC.decodeAudioData(data, res, rej); if (p && p.catch) p.catch(rej); });   // callback form for older Safari
    if (!TRACK.loopEnd || TRACK.loopEnd > trackBuf.duration) TRACK.loopEnd = trackBuf.duration;
    trackOn = true; trackNext = AC.currentTime + 0.3; trackSync = true;
    seqBus.gain.setTargetAtTime(0, AC.currentTime, 0.4);           // the synth tune bows out
    setMood({});                                                     // brings the track's gain up (respecting the music switch)
    pumpTrack(); trackTimer = setInterval(pumpTrack, 500);
  } catch (e) { trackOn = false; synthFallback(); }                  // no track: the synthesised tune plays
  clearTimeout(late);
}
// Starts each pass of the loop a little before it is due. Each pass fades in over TRACK.xf seconds while the one
// before fades out, so the seam is a short crossfade instead of a click.
function pumpTrack() {
  if (!trackBuf || !AC) return;
  const now = AC.currentTime; if (trackNext < now) trackNext = now + 0.05;
  if (trackNext > now + 1.5) return;
  const t = trackNext, len = TRACK.loopEnd - TRACK.loopStart, xf = TRACK.xf;
  if (trackSync) { trackSync = false; EIGHTH = 30 / TRACK.bpm; SPBEAT = 2; SPB = 2 * TRACK.beats; nextT = t; step = 0; }   // the loop starts on a downbeat
  const src = AC.createBufferSource(), g = AC.createGain(); src.buffer = trackBuf;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + xf);
  g.gain.setValueAtTime(1, t + len - xf); g.gain.linearRampToValueAtTime(0, t + len);
  src.connect(g); g.connect(trackG); src.start(t, TRACK.loopStart, len); src.stop(t + len + 0.05);
  trackNext = t + len - xf;
}
export function setMusic(on) {
  musicOn = on;
  if (musicBus) musicBus.gain.setTargetAtTime(on ? MUSIC_VOL : 0, AC.currentTime, 0.1);
  if (on && AC) nextT = Math.max(nextT, AC.currentTime + 0.05);
  setMood({});
}
export function musicIsOn() { return musicOn; }
// test hook: what is playing, and the level at a bus (RMS over ~0.1 s)
let probe = null;
export function musicState(bus = 'master') {
  if (!AC) return { ac: null };
  const node = { master, track: trackG, synth: musicBus }[bus] || master;
  if (!probe || probe.bus !== bus) { probe = { bus, an: AC.createAnalyser() }; probe.an.fftSize = 4096; node.connect(probe.an); }
  const d = new Float32Array(probe.an.fftSize); probe.an.getFloatTimeDomainData(d);
  let e = 0; for (const v of d) e += v * v;
  return { ac: AC.state, trackOn, loaded: !!trackBuf, dur: trackBuf ? +trackBuf.duration.toFixed(3) : 0, eighth: +EIGHTH.toFixed(4), spb: SPB, rms: +Math.sqrt(e / d.length).toFixed(4) };
}
export function stopMusic() { if (timerId) clearInterval(timerId); timerId = null; started = false; }
