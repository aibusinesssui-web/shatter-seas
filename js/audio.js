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
const TRACKS = {
  battle: { url: 'audio/bgm-battle.mp4', vol: 0.19, bpm: 129.95, beats: 4, loopStart: 0.5, loopEnd: 76.2229, xf: 1.8469 },
  race: { url: 'audio/bgm-race.mp4', vol: 0.19, bpm: 150, beats: 4, loopStart: 0.5, loopEnd: 78.9, xf: 1.6 },   // 49 bars at 150 BPM; cut the same way
  treasure: { url: 'audio/bgm-treasure.mp4', vol: 0.19, bpm: 140, beats: 4, loopStart: 0.5, loopEnd: 79.357, xf: 1.7143 }   // 46 bars at 140 BPM; cut the same way
};
let TRACK = TRACKS.battle, wantTrack = 'battle', live = [];   // live: the passes of the loop now sounding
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
      buildMood(); buildFx();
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
  musicBus.gain.setTargetAtTime(on * duckK * MUSIC_VOL * (1 + 0.5 * threat), t, k);                   // the band plays louder over the threat
  moodNodes.lfoG.gain.setTargetAtTime(0.7 * mood.kraken + 0.35 * mood.storm, t, k);           // the drone pulses like a heartbeat under the kraken
  moodNodes.lfo.frequency.setTargetAtTime(mood.kraken > 0.3 ? 1.1 : 0.18, t, k);
  if (mlp) mlp.frequency.setTargetAtTime(3200 - 2300 * threat, t, k);                       // the tune goes darker and muffled
  if (trackG) { trackG.gain.setTargetAtTime(on * duckK * (trackOn ? TRACK.vol : 0) * (1 - 0.35 * threat), t, k); trackLP.frequency.setTargetAtTime(18000 - 16500 * threat, t, k); }
}

// ------------------------------------------------------------------ effect chain: reverb, distance, stereo, variation
// Every battle sound goes through its own small chain (fxVoice): far sounds lose their top end and get more of the
// shared reverb (a synthetic open-sea / wooden-hull impulse), sounds sit left or right with where they happen on
// screen, and each one is pitched a little differently so a volley does not sound like one sample repeated.
let revIn = null, driveCurve = null, PV = 1;
const lastAt = {};
function buildFx() {
  const sr = AC.sampleRate, len = (sr * 1.9) | 0, ir = AC.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch); let y = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr, a = 0.9 * Math.exp(-t * 3.2) + 0.04;          // the tail darkens as it decays
      y += a * ((Math.random() * 2 - 1) - y);
      d[i] = t < 0.01 ? 0 : y * Math.pow(1 - i / len, 2.6);
    }
    for (const [ms, g] of [[19, 0.5], [31, 0.35], [47, 0.28], [71, 0.2]]) d[(((ms + ch * 4) / 1000) * sr) | 0] += g * (ch ? 0.8 : 1);   // early reflections (hulls, swell)
  }
  const conv = AC.createConvolver(); conv.buffer = ir;
  revIn = AC.createGain(); const wet = AC.createGain(); wet.gain.value = 0.5;
  revIn.connect(conv); conv.connect(wet); wet.connect(master);
  driveCurve = new Float32Array(1024); const k = 1.8;
  for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; driveCurve[i] = Math.tanh(k * x) / Math.tanh(k); }
}
function fxVoice(v, pan = 0, o = {}) {
  const inp = AC.createGain(), lp = AC.createBiquadFilter(), nodes = [inp, lp]; inp.gain.value = o.gain || 1;
  lp.type = 'lowpass'; lp.frequency.value = 900 + 17000 * v * v; lp.Q.value = 0.4;   // distance takes the top end off
  let head = inp;
  if (o.drive) { const pre = AC.createGain(), ws = AC.createWaveShaper(); pre.gain.value = 0.55; ws.curve = driveCurve; ws.oversample = '2x'; inp.connect(pre); pre.connect(ws); head = ws; nodes.push(pre, ws); }   // grit for the big bangs
  head.connect(lp);
  let dry = lp;
  if (AC.createStereoPanner) { const pn = AC.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, pan)); lp.connect(pn); dry = pn; nodes.push(pn); }
  dry.connect(sfxBus);
  const send = AC.createGain(); send.gain.value = (o.rev ?? 0.25) * (0.6 + 1.4 * (1 - v)); lp.connect(send); send.connect(revIn); nodes.push(send);
  setTimeout(() => nodes.forEach((n) => n.disconnect()), (o.life || 3) * 1000);
  return inp;
}
const vary = (r) => 1 + (Math.random() * 2 - 1) * r;
// ---- ceremony instruments (end of the match): real pitches, no PITCH factor
// brass: three detuned saws and a soft octave below, through a filter that blares open on the attack and a late vibrato
function brass(t, f, dur, vol, out) {
  const g = AC.createGain(), lp = AC.createBiquadFilter(), vib = AC.createOscillator(), vg = AC.createGain();
  lp.type = 'lowpass'; lp.Q.value = 1.2;
  lp.frequency.setValueAtTime(350, t); lp.frequency.linearRampToValueAtTime(Math.min(6000, f * 7), t + 0.06); lp.frequency.exponentialRampToValueAtTime(Math.min(3600, f * 4), t + 0.3);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.03); g.gain.setValueAtTime(vol * 0.8, t + Math.max(0.05, dur - 0.12)); g.gain.linearRampToValueAtTime(0, t + dur);
  vib.frequency.value = 5.2; vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(dur > 0.5 ? f * 0.006 : 0, t + Math.min(dur, 0.6));
  vib.connect(vg); lp.connect(g); g.connect(out);
  for (const [m, det, type, k] of [[1, -7, 'sawtooth', 0.4], [1, 0, 'sawtooth', 0.4], [1, 7, 'sawtooth', 0.4], [0.5, 0, 'square', 0.18]]) {
    const o = AC.createOscillator(), og = AC.createGain(); o.type = type; o.frequency.value = f * m; o.detune.value = det; og.gain.value = k;
    vg.connect(o.frequency); o.connect(og); og.connect(lp); o.start(t); o.stop(t + dur + 0.05);
  }
  vib.start(t); vib.stop(t + dur + 0.05);
}
function timpani(t, f, vol, out) {
  const o = AC.createOscillator(), g = AC.createGain(); o.type = 'sine';
  o.frequency.setValueAtTime(f * 1.04, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.08);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + 1.4);
  const s = AC.createBufferSource(), lp = AC.createBiquadFilter(), ng = AC.createGain(); s.buffer = noiseBuf; lp.type = 'lowpass'; lp.frequency.value = 400;
  env(ng, t, 0.002, vol * 0.5, 0.12); s.connect(lp); lp.connect(ng); ng.connect(out); s.start(t, Math.random(), 0.2);
}
function cymbal(t, vol, out, dur = 2.4) {
  for (const [type, f0, f1, k] of [['highpass', 5200, 3800, 1], ['bandpass', 8500, 7000, 0.5]]) {
    const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = noiseBuf; f.type = type; f.Q.value = 0.7;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol * k, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(out); s.start(t, Math.random() * 0.5, dur + 0.05);
  }
}
function bell(t, f, vol, out) {   // glockenspiel: a few inharmonic partials that ring off
  for (const [m, k, d] of [[1, 1, 1.2], [2.76, 0.35, 0.5], [5.4, 0.15, 0.25]]) {
    const o = AC.createOscillator(), g = AC.createGain(); o.type = 'sine'; o.frequency.value = f * m;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol * k, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + d + 0.05);
  }
}
// the music steps back while the ceremony plays
let duckK = 1, duckTimer = null;
export function duckMusic(sec) { duckK = 0.3; setMood({}); clearTimeout(duckTimer); duckTimer = setTimeout(() => { duckK = 1; setMood({}); }, sec * 1000); }
// the same sound started again within `ms` is dropped (a 15-ball grape volley is one roar, not fifteen)
function gate(k, ms) { const n = performance.now(); if (lastAt[k] && n - lastAt[k] < ms) return false; lastAt[k] = n; return true; }

function env(g, t, a, peak, dur) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
function noise(t, dur, type, f0, f1, vol, q, bus, atk) {
  const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  s.buffer = noiseBuf; f.type = type; f.Q.value = q || 0.8;
  f0 *= PITCH * PV; f1 *= PITCH * PV;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  env(g, t, atk || 0.004, vol, dur); s.connect(f); f.connect(g); g.connect(bus || sfxBus);
  s.start(t, Math.random(), dur + 0.05);
}
function tone(t, dur, type, f0, f1, vol, bus, a) {
  const o = AC.createOscillator(), g = AC.createGain();
  f0 *= PITCH * PV; f1 *= PITCH * PV;
  o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  env(g, t, a || 0.004, vol, dur); o.connect(g); g.connect(bus || sfxBus); o.start(t); o.stop(t + dur + 0.05);
}

// v: 0..1 loudness (callers scale by distance to the camera)
export const sfx = {
  cannon(v = 1, pan = 0) {
    if (!ok() || v < 0.03 || !gate('cannon', 40)) return; const t = AC.currentTime + Math.random() * 0.01;
    PV = vary(0.08); const out = fxVoice(v, pan, { rev: 0.3, drive: true, life: 2.6, gain: 1.25 });
    noise(t, 0.012, 'highpass', 6000, 5000, 0.5 * v, 0.7, out, 0.001);     // ignition crack
    noise(t, 0.09, 'bandpass', 2600, 900, 0.8 * v, 0.9, out, 0.002);       // muzzle blast
    tone(t, 0.5, 'sine', 125, 34, 1.0 * v, out, 0.003);                    // body thump
    noise(t, 0.6, 'lowpass', 1800, 140, 0.75 * v, 0.7, out, 0.003);        // the boom
    if (v > 0.45) tone(t, 0.9, 'sine', 58, 28, 0.7 * v * v, out, 0.006);   // sub you only feel up close
    noise(t + 0.07, 1.5, 'lowpass', 520, 60, 0.22 * v, 0.6, out, 0.05);    // rolling tail across the water
    PV = 1;
  },
  hit(v = 1, pan = 0) {
    if (!ok() || v < 0.03 || !gate('hit', 25)) return; const t = AC.currentTime;
    PV = vary(0.1); const out = fxVoice(v, pan, { rev: 0.22, life: 2, gain: 1.4 });
    tone(t, 0.16, 'triangle', 170, 55, 0.75 * v, out);                    // the ball strikes oak
    noise(t, 0.05, 'highpass', 4500, 3000, 0.45 * v, 0.7, out, 0.001);     // crack
    noise(t, 0.24, 'bandpass', 1700, 520, 0.95 * v, 1.6, out);             // crunch of planking
    tone(t + 0.02, 0.22, 'sawtooth', 260, 140, 0.07 * v, out, 0.01);       // timber groan
    const n = 5 + ((Math.random() * 4) | 0);
    for (let i = 0; i < n; i++) { const d = 0.03 + Math.random() * 0.28; noise(t + d, 0.03 + Math.random() * 0.05, 'bandpass', 2200 + Math.random() * 3000, 1400, (0.12 + Math.random() * 0.16) * v, 3 + Math.random() * 3, out); }   // splinters
    noise(t + 0.12, 0.5, 'lowpass', 1400, 200, 0.18 * v, 0.7, out, 0.02);  // debris falling to the deck
    PV = 1;
  },
  splash(v = 1, pan = 0) {
    if (!ok() || v < 0.03 || !gate('splash', 30)) return; const t = AC.currentTime;
    PV = vary(0.15); const out = fxVoice(v, pan, { rev: 0.18, life: 2 });
    tone(t, 0.07, 'sine', 520, 140, 0.35 * v, out, 0.002);                // the plunge
    noise(t, 0.08, 'lowpass', 900, 300, 0.4 * v, 0.7, out, 0.002);         // thump of the water
    noise(t + 0.01, 0.55, 'bandpass', 600, 2400, 0.4 * v, 0.8, out, 0.03); // the column going up
    noise(t + 0.06, 0.8, 'highpass', 4200, 6500, 0.12 * v, 0.7, out, 0.05); // spray hiss
    for (let i = 0; i < 6; i++) { const d = 0.12 + Math.random() * 0.6, f = 900 + Math.random() * 1800; tone(t + d, 0.04, 'sine', f, f * 1.6, (0.03 + Math.random() * 0.05) * v, out, 0.003); }   // droplets falling back
    PV = 1;
  },
  mast(v = 1, pan = 0) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime;
    PV = vary(0.06); const out = fxVoice(v, pan, { rev: 0.3, life: 2.5, gain: 1.2 });
    noise(t, 0.03, 'highpass', 5000, 3500, 0.4 * v, 0.7, out, 0.001);      // the spar snaps
    noise(t, 0.18, 'bandpass', 1500, 600, 0.5 * v, 2, out);
    tone(t + 0.04, 0.7, 'sawtooth', 110, 70, 0.12 * v, out, 0.08);         // creak as it leans
    tone(t + 0.09, 0.6, 'sawtooth', 93, 61, 0.08 * v, out, 0.1);
    noise(t + 0.75, 0.6, 'lowpass', 900, 100, 0.6 * v, 0.7, out);          // crash into the sea
    noise(t + 0.8, 0.7, 'bandpass', 700, 2200, 0.25 * v, 0.8, out, 0.03);
    PV = 1;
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
  sink(v = 1, pan = 0) {
    if (!ok() || v < 0.03) return; const t = AC.currentTime;
    PV = vary(0.06); const out = fxVoice(v, pan, { rev: 0.35, life: 5, gain: 1.3 });
    // the hull's timbers groan as she goes down
    const o = AC.createOscillator(), f = AC.createBiquadFilter(), g = AC.createGain(), lfo = AC.createOscillator(), lg = AC.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(95 * PITCH * PV, t); o.frequency.exponentialRampToValueAtTime(48 * PITCH * PV, t + 2.4);
    lfo.frequency.value = 5.5; lg.gain.value = 6; lfo.connect(lg); lg.connect(o.frequency);
    f.type = 'bandpass'; f.frequency.value = 420 * PITCH; f.Q.value = 2.5; env(g, t, 0.25, 0.22 * v, 2.6);
    o.connect(f); f.connect(g); g.connect(out); o.start(t); lfo.start(t); o.stop(t + 2.7); lfo.stop(t + 2.7);
    noise(t, 2.6, 'lowpass', 700, 50, 0.75 * v, 0.6, out, 0.05);           // the sea rushing into the hold
    tone(t, 1.6, 'sine', 70, 28, 0.6 * v, out, 0.02);
    // gurgle: a narrow band of noise whose pitch wobbles
    const gs = AC.createBufferSource(), gf = AC.createBiquadFilter(), gg = AC.createGain(), gl = AC.createOscillator(), glg = AC.createGain();
    gs.buffer = noiseBuf; gf.type = 'bandpass'; gf.frequency.value = 380 * PITCH; gf.Q.value = 4; gl.frequency.value = 7; glg.gain.value = 160; gl.connect(glg); glg.connect(gf.frequency);
    env(gg, t + 0.3, 0.2, 0.35 * v, 2.2); gs.connect(gf); gf.connect(gg); gg.connect(out); gs.start(t + 0.3, Math.random(), 2.4); gl.start(t + 0.3); gl.stop(t + 2.8);
    // bubbles: rising chirps, thick at first and thinning out
    for (let i = 0; i < 16; i++) { const d = 0.25 + Math.pow(Math.random(), 1.6) * 2.6, fq = 180 + Math.random() * 420; tone(t + d, 0.05 + Math.random() * 0.06, 'sine', fq, fq * (1.8 + Math.random()), (0.06 + Math.random() * 0.1) * v * (1 - d / 3.2), out, 0.004); }
    PV = 1;
  },
  explode(v = 1, pan = 0) {
    if (!ok() || v < 0.03 || !gate('explode', 60)) return; const t = AC.currentTime;
    PV = vary(0.07); const out = fxVoice(v, pan, { rev: 0.4, drive: true, life: 4, gain: 1.55 });
    noise(t, 0.02, 'highpass', 6000, 4000, 0.6 * v, 0.7, out, 0.001);      // the crack
    tone(t, 0.9, 'sine', 95, 24, 1.0 * v, out, 0.004);
    noise(t, 1.5, 'lowpass', 3200, 60, 0.9 * v, 0.6, out, 0.003);
    for (let i = 0; i < 7; i++) noise(t + 0.05 + Math.random() * 0.5, 0.05, 'bandpass', 1500 + Math.random() * 2500, 900, 0.15 * v, 2, out);   // burning debris crackle
    noise(t + 0.2, 2.2, 'lowpass', 400, 40, 0.35 * v, 0.5, out, 0.2);      // long rumble
    PV = 1;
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
  // ---- end of the match
  // "終戦": a three-gun salute left, right, centre, a timpani strike and a cymbal crash
  ceasefire() {
    if (!ok()) return; const t = AC.currentTime, out = fxVoice(1, 0, { rev: 0.5, life: 4, gain: 0.75 });
    sfx.cannon(0.65, -0.6); setTimeout(() => sfx.cannon(0.65, 0.6), 140); setTimeout(() => sfx.cannon(0.75, 0), 300);
    timpani(t + 0.3, 73.42, 0.9, out); cymbal(t + 0.3, 0.22, out, 2.6);
    duckMusic(6.5);
  },
  // the fanfare: a triplet call and an answer in D major over a timpani roll, landing on a full brass chord with a crash
  fanfare() {
    if (!ok()) return; const t = AC.currentTime, out = fxVoice(1, 0, { rev: 0.45, life: 5, gain: 0.7 });
    const N = { A3: 220, D4: 293.66, Fs4: 369.99, A4: 440, B4: 493.88, D5: 587.33, E5: 659.25, Fs5: 739.99 };
    [[0, 'A4', 0.1], [0.11, 'A4', 0.1], [0.22, 'A4', 0.1], [0.34, 'D5', 0.34], [0.7, 'A4', 0.12], [0.84, 'D5', 0.12]].forEach(([d, n, l]) => brass(t + d, N[n], l, 0.075, out));
    brass(t + 0.98, N.Fs5, 1.5, 0.08, out);                                          // the top note
    for (const n of ['D4', 'Fs4', 'A4']) brass(t + 0.98, N[n], 1.5, 0.05, out);       // the chord under it
    brass(t + 0.98, 146.83, 1.5, 0.06, out);                                         // low D
    for (let i = 0; i < 12; i++) timpani(t + 0.36 + i * 0.05, 73.42, 0.12 + i * 0.04, out);   // roll, growing
    timpani(t + 0.98, 73.42, 0.9, out); timpani(t + 0.98, 110, 0.4, out); cymbal(t + 0.98, 0.25, out, 2.8);
  },
  // over the results: how it sounds depends on your place (1st: triumph; podium: proud; the rest: a gentle "well fought")
  result(place, n) {
    if (!ok()) return; const t = AC.currentTime + 0.15, out = fxVoice(1, 0, { rev: 0.45, life: 5 });
    if (place === 0) {
      [[0, 587.33], [0.1, 739.99], [0.2, 880]].forEach(([d, f]) => brass(t + d, f, 0.12, 0.06, out));
      brass(t + 0.32, 1174.66, 1.2, 0.055, out); brass(t + 0.32, 587.33, 1.2, 0.05, out); brass(t + 0.32, 880, 1.2, 0.04, out); brass(t + 0.32, 146.83, 1.2, 0.05, out);
      timpani(t + 0.32, 73.42, 0.7, out); cymbal(t + 0.32, 0.2, out, 2.4);
      [1760, 2217.46, 2637.02, 3520].forEach((f, i) => bell(t + 0.45 + i * 0.09, f, 0.07, out));   // sparkle
    } else if (place <= 2 && n > 3) {
      brass(t, 440, 0.16, 0.055, out); brass(t + 0.18, 587.33, 0.9, 0.055, out); brass(t + 0.18, 369.99, 0.9, 0.04, out); brass(t + 0.18, 146.83, 0.9, 0.045, out);
      timpani(t + 0.18, 73.42, 0.45, out); bell(t + 0.3, 1760, 0.05, out); bell(t + 0.42, 2217.46, 0.04, out);
    } else {
      brass(t, 293.66, 0.4, 0.045, out); brass(t + 0.42, 261.63, 0.4, 0.045, out); brass(t + 0.84, 220, 1.1, 0.05, out); brass(t + 0.84, 146.83, 1.1, 0.04, out);   // D, C, A: a calm falling close
      timpani(t + 0.84, 55, 0.35, out);
    }
  },
  coin(n = 1) {                                  // a coin picked up: a bright two-note ching (a bigger haul rings longer)
    if (!ok()) return; const t = AC.currentTime;
    [1568, 2093].concat(n > 3 ? [2637] : []).forEach((f, i) => tone(t + i * 0.05, 0.12, 'square', f, f, 0.045));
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
  boost() { if (!ok()) return; const t = AC.currentTime; noise(t, 0.8, 'bandpass', 300, 2600, 0.4, 0.15); tone(t, 0.45, 'sawtooth', 80, 190, 0.07); },   // sails snapping full: a rising rush of wind
  streak(n = 2) { if (!ok()) return; const t = AC.currentTime, base = 392 * Math.pow(1.12, Math.min(n, 5) - 2); [0, 0.09, 0.18].forEach((d, i) => tone(t + d, 0.22, 'square', base * [1, 1.26, 1.5][i], base * [1, 1.26, 1.5][i], 0.07)); tone(t + 0.3, 0.6, 'square', base * 2, base * 2, 0.07); noise(t, 0.6, 'highpass', 5000, 3000, 0.08); },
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
const trackData = {}, trackBufs = {};
const fetchTrack = (k) => trackData[k] || (trackData[k] = fetch(TRACKS[k].url).then((r) => { if (!r.ok) throw new Error('bgm ' + r.status); return r.arrayBuffer(); }));
fetchTrack('battle').catch(() => {});
async function decodeTrack(k) {
  if (trackBufs[k]) return trackBufs[k];
  const data = (await fetchTrack(k)).slice(0);
  const b = await new Promise((res, rej) => { const p = AC.decodeAudioData(data, res, rej); if (p && p.catch) p.catch(rej); });   // callback form for older Safari
  const T = TRACKS[k]; if (!T.loopEnd || T.loopEnd > b.duration) T.loopEnd = b.duration;
  return (trackBufs[k] = b);
}
function playTrack(k) {   // the track in play bows out over a second and the other starts on its downbeat
  const now = AC.currentTime;
  for (const p of live) { try { p.g.gain.cancelScheduledValues(now); p.g.gain.setValueAtTime(p.g.gain.value, now); p.g.gain.linearRampToValueAtTime(0, now + 1); p.src.stop(now + 1.05); } catch (e) { /* not started yet */ } }
  live = [];
  TRACK = TRACKS[k]; trackBuf = trackBufs[k];
  trackOn = true; trackNext = now + 0.3; trackSync = true;
  seqBus.gain.setTargetAtTime(0, now, 0.4);           // the synth tune bows out
  setMood({});                                        // the track's own level (respecting the music switch)
  pumpTrack(); if (!trackTimer) trackTimer = setInterval(pumpTrack, 500);
}
// which recorded track to play: 'battle' or 'race' (fetched the first time it is wanted)
export function setTrack(k) {
  if (!TRACKS[k] || k === wantTrack) return;
  wantTrack = k; fetchTrack(k).catch(() => {});
  if (!started || !AC || !seqBus) return;
  decodeTrack(k).then(() => { if (wantTrack === k) playTrack(k); }).catch(() => {});
}
function synthFallback() { if (!trackOn && seqBus) seqBus.gain.setTargetAtTime(1, AC.currentTime, 0.3); }
async function loadTrack() {
  const late = setTimeout(synthFallback, 6000);   // a slow connection: play the synth tune meanwhile; the track takes over when it arrives
  try {
    const k = wantTrack; await decodeTrack(k);
    if (k === wantTrack) playTrack(k);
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
  live = live.filter((p) => p.end > now); live.push({ src, g, end: t + len });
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
