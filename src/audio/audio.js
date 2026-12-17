// Procedural audio engine. No samples: everything is synthesized with WebAudio.
// Scares are built like film sound: the forest holds its breath (ambience ducks to silence),
// something inhales behind you, then the hit — voices come from a crude vocal-tract synth
// (buzz/noise -> formant resonances), so screams and whispers sound like throats, not oscillators.
// After a death the world goes muffled, your ears ring, and your heart slows to nothing.
import { forestWind } from './wind.js';
import { bootBuffer, shelterAt } from './foley.js';
import { settings } from '../core/storage.js';
import { getLang } from '../core/i18n.js';

// vowel formants F1/F2/F3 (Hz), rough adult averages; 'A' is a screamed «а» (throat wide open)
const VOWELS = {
  a: [800, 1250, 2600],
  o: [500, 880, 2500],
  u: [340, 760, 2300],
  i: [290, 2250, 3000],
  e: [470, 1850, 2600],
  y: [420, 1450, 2400],
  A: [1000, 1500, 3000],
};
const VOWEL_KEYS = ['a', 'o', 'u', 'i', 'e', 'y'];
const sstep = (a, b, v) => {
  const x = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

// The meadow recording is a field recording: it arrives 20-25 dB quieter than the game's own voices, which
// is exactly why the flies over a body could not be heard (2.1j). Normalize it once, on load, to a level
// that sits with the synthesized ambience — a gentle lift only (never past 16x), so loud material stays put.
export const MEADOW_RMS_DB = -21;
export function meadowGain(buf, targetDb = MEADOW_RMS_DB, max = 16) {
  if (!buf || typeof buf.getChannelData !== 'function') return 1; // (the tests' stand-in buffers)
  let sum = 0, n = 0;
  const ch = buf.numberOfChannels || 1;
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    if (!d) continue;
    for (let i = 0; i < d.length; i += 16) {
      const v = d[i];
      sum += v * v;
      n++;
    }
  }
  if (!n || sum < 1e-12) return 1;
  const rmsDb = 10 * Math.log10(sum / n);
  const lift = Math.pow(10, (targetDb - rmsDb) / 20);
  return Math.min(max, Math.max(1, lift));
}

function makeNoise(ctx, type, seconds = 2) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (type === 'white') d[i] = w;
    else if (type === 'pink') {
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    } else {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  }
  return buf;
}

function makeIR(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // sparse early reflections (trees) + diffuse tail
      const early = i < ctx.sampleRate * 0.12 && Math.random() < 0.004 ? (Math.random() * 2 - 1) * 2 : 0;
      d[i] = ((Math.random() * 2 - 1) * Math.pow(1 - t, decay) + early) * 0.6;
    }
  }
  return buf;
}

function distCurve(amount) {
  const n = 1024;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    c[i] = ((Math.PI + amount) * x) / (Math.PI + amount * Math.abs(x));
  }
  return c;
}

// co-op voices (see voiceAttach). Levels are dBFS of the levelled voice before the limiter; tuned so a friend
// at arm's length sits clearly above the night's ambience in the speech band (tests: /tmp/harness/voicelevel.mjs)
const VOICE = {
  target: -21, // where the auto-level puts a friend's speech (into the limiter)
  start: -30, // what we assume about a mic we haven't heard yet (between a laptop mic and a headset)
  minDb: -10, // auto-level range
  maxDb: 20,
  gate: -58, // below this nobody is talking
  hissCeil: -46, // never lift someone's room noise above this
  limThreshold: -10, // per-voice limiter: speech peaks touch it, screams get held
  limMakeup: 4.1, // Chrome's DynamicsCompressor adds makeup gain on its own (measured for these settings)
  post: 4.5, // after the limiter: up to the level we want (≈ -16 LUFS at the output in the lobby)
  ref: 3, // proximity: full level within 3 m, then a gentle inverse falloff
  roll: 0.9,
};
const dbGain = (db) => Math.pow(10, db / 20);

// (3.1g) how big a buffer the sound card gets. The smallest ('interactive', ~10 ms) answers a ping fastest, but on
// Bluetooth headphones any hiccup becomes an underrun — and some Bluetooth stacks answer one by dropping the
// stream for seconds, for the whole PC (the author's «звук пропадает на всём ПК» after a generator start).
// 'playback' trades ~100 ms of delay for a buffer that does not run dry. 'auto' looks at the output's name.
export const BT_OUTPUT = /bluetooth|hands-?free|headset|airpods|buds|\bwh-|\bwf-|jbl|sony|beats|bose|marshall|\bbt\b/i;
export function latencyFor(pref, outputLabel = '') {
  if (pref === 'bt') return 'playback';
  if (pref === 'fast') return 'interactive';
  return BT_OUTPUT.test(String(outputLabel || '')) ? 'playback' : 'interactive';
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ambOn = false;
    this.nextAmbEvent = 0;
    this.nextBeat = 0;
    this.listener = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1 };
    this._healthAt = -Infinity;
    this._repairAt = -Infinity;
    this._outBuf = null;
    this.offline = false; // true when rendering into an OfflineAudioContext (sound tests)
    this.voices = new Map(); // co-op: friends' microphones
    this.voiceGains = new Map(); // co-op: your volume for each friend (linear gain), kept across reconnects
    this.voiceMemo = new Map(); // co-op: what the auto-level learned about each friend's mic (a new stream picks it up)
    this._agcTimer = 0;
    this._samples = new Map(); // recorded sounds, fetched and decoded once (public/audio)
    this._meadowState = 'idle'; // 'idle' | 'loading' | 'ok' | 'fail'
    this._meadowBuf = null;
    this._meadowNorm = 1; // (how far the quiet field recording is lifted — see meadowGain)
    this._anglerFoundState = 'idle'; // the Angler's entrance: a borrowed recording (see anglerFound)
    this._anglerFoundBuf = null;
    this._anglerFoundNorm = 1;
    this.latencyHint = 'interactive'; // (3.1g) set before the first init (main.js: pickAudioBuffer)
  }

  get ready() {
    return !!this.ctx && (this.ctx.state === 'running' || this.offline);
  }
  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  init(ctxOverride) {
    if (this.ctx) {
      if (this.ctx.state !== 'running' && !this.offline) this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC && !ctxOverride) return;
    const ctx = (this.ctx = ctxOverride || new AC({ latencyHint: this.latencyHint || 'interactive' }));
    this.offline = !!ctxOverride;
    this.master = ctx.createGain();
    this.master.gain.value = settings.volume;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -9;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 14;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.22;
    this.master.connect(this.limiter);
    this.limiter.connect(ctx.destination);
    this.outAnalyser = ctx.createAnalyser();
    this.outAnalyser.fftSize = 512;
    this.limiter.connect(this.outAnalyser);
    this._outBuf = new Float32Array(this.outAnalyser.fftSize);

    // everything in the world passes a "stun" lowpass: after a hit your ears shut down for a moment
    this.stunLP = ctx.createBiquadFilter();
    this.stunLP.type = 'lowpass';
    this.stunLP.frequency.value = 20000;
    this.stunLP.Q.value = 0.6;
    this.stunLP.connect(this.master);
    this.pauseGain = ctx.createGain();
    this.pauseGain.connect(this.stunLP);
    const bus = (g) => {
      const n = ctx.createGain();
      n.gain.value = g;
      n.connect(this.pauseGain);
      return n;
    };
    this.sfx = bus(1);
    this.amb = bus(0);
    this.echoBus = bus(0.9);
    this.body = bus(1); // your own heartbeat: not ducked, not heard by the mic gate
    // the forest can fall silent: ambience runs through a duck stage
    this.duckGain = ctx.createGain();
    this.amb.disconnect();
    this.amb.connect(this.duckGain);
    this.duckGain.connect(this.pauseGain);
    this._freshDeathBus();
    this.ui = ctx.createGain();
    this.ui.gain.value = 0.5;
    this.ui.connect(this.master);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeIR(ctx, 3.2, 2.6);
    this.revSend = ctx.createGain();
    this.revSend.gain.value = 1;
    const revOut = ctx.createGain();
    revOut.gain.value = 0.55;
    this.revSend.connect(this.reverb);
    this.reverb.connect(revOut);
    revOut.connect(this.pauseGain);

    // what could leak back into the microphone: transient SFX + voice echo + reverb (not the steady ambience)
    this.gateAnalyser = ctx.createAnalyser();
    this.gateAnalyser.fftSize = 512;
    this.sfx.connect(this.gateAnalyser);
    this.echoBus.connect(this.gateAnalyser);
    revOut.connect(this.gateAnalyser);
    this._gateBuf = new Float32Array(this.gateAnalyser.fftSize);

    // co-op voices: muffled by a hit like everything else, but never paused (the world doesn't stop online),
    // and fed to the mic's self-gate so a friend in your speakers doesn't count as you making noise
    this.voiceBus = ctx.createGain();
    this.voiceBus.gain.value = 1;
    this.voiceBus.connect(this.stunLP);
    this.voiceBus.connect(this.gateAnalyser);

    this.white = makeNoise(ctx, 'white', 2);
    this.pink = makeNoise(ctx, 'pink', 3);
    this.brown = makeNoise(ctx, 'brown', 4);
    this.distHard = distCurve(80);
    this.distSoft = distCurve(12);
    this.distScream = distCurve(40);

    if (ctx.listener.positionX) {
      ctx.listener.upX.value = 0;
      ctx.listener.upY.value = 1;
      ctx.listener.upZ.value = 0;
    }
  }

  setVolume(v) {
    if (this.master) this.master.gain.setTargetAtTime(v, this.now, 0.05);
  }

  setPaused(p) {
    this.pausedFlag = p;
    if (!this.ctx) return;
    this.pauseGain.gain.setTargetAtTime(p ? 0 : 1, this.now, 0.06);
  }

  // RMS (dBFS) of the transient sounds we're playing, at speaker level (used so the mic doesn't hear the game)
  outputDb() {
    if (!this.gateAnalyser || this.pausedFlag) return -100;
    const b = this._gateBuf;
    this.gateAnalyser.getFloatTimeDomainData(b);
    let s = 0;
    for (let i = 0; i < b.length; i++) {
      if (!Number.isFinite(b[i])) return -100;
      s += b[i] * b[i];
    }
    const vol = Math.max(0.001, this.master.gain.value);
    return 20 * Math.log10(Math.sqrt(s / b.length) * vol + 1e-9);
  }

  setListener(x, y, z, fx, fy, fz) {
    const old = this.listener;
    x = Number.isFinite(x) ? x : old.x;
    y = Number.isFinite(y) ? y : old.y;
    z = Number.isFinite(z) ? z : old.z;
    let len = Math.hypot(fx, fy, fz);
    if (!Number.isFinite(len) || len < 1e-6) {
      fx = old.fx; fy = old.fy || 0; fz = old.fz;
      len = Math.hypot(fx, fy, fz) || 1;
    }
    fx /= len; fy /= len; fz /= len;
    // HRTF needs a real basis. Looking straight up must not make forward parallel to up.
    const flat = Math.hypot(fx, fz);
    if (flat < 0.02) {
      const yawLen = Math.hypot(old.fx, old.fz) || 1;
      fx = old.fx / yawLen * 0.02; fz = old.fz / yawLen * 0.02;
      fy = Math.sign(fy) * Math.sqrt(1 - 0.02 * 0.02);
    }
    Object.assign(old, { x, y, z, fx, fy, fz });
    if (!this.ctx) return;
    const L = this.ctx.listener, t = this.now;
    if (L.positionX) {
      L.positionX.setTargetAtTime(x, t, 0.02);
      L.positionY.setTargetAtTime(y, t, 0.02);
      L.positionZ.setTargetAtTime(z, t, 0.02);
      // Do not interpolate opposite look vectors THROUGH (0,0,0). One poisoned HRTF can silence the mix.
      for (const [param, value] of [[L.forwardX, fx], [L.forwardY, fy], [L.forwardZ, fz]]) {
        param.cancelScheduledValues(t);
        param.setValueAtTime(value, t);
      }
    } else if (L.setPosition) {
      L.setPosition(x, y, z);
      L.setOrientation(fx, fy, fz, 0, 1, 0);
    }
    this.watchdog();
  }

  // A safety net, not a silence detector: quiet gameplay is valid. Only invalid samples rebuild the
  // stateful output filters. A browser/driver interruption is resumed without replacing sources or voices.
  watchdog(wall = performance.now() / 1000) {
    if (!this.ctx || this.offline || wall - this._healthAt < 0.5) return;
    this._healthAt = wall;
    if (this.ctx.state === 'closed') return;
    if (this.ctx.state !== 'running') {
      if (!this.pausedFlag && !this._resuming) {
        this._resuming = true;
        Promise.resolve(this.ctx.resume()).catch(() => {}).finally(() => { this._resuming = false; });
      }
      return;
    }
    if (!this.outAnalyser || !this._outBuf) return;
    this.outAnalyser.getFloatTimeDomainData(this._outBuf);
    if (this._outBuf.every(Number.isFinite) || wall - this._repairAt < 3) return;
    this._repairAt = wall;
    this._repairOutput();
  }

  _repairOutput() {
    const ctx = this.ctx, old = this.stunLP;
    const freq = Number.isFinite(old.frequency.value) ? old.frequency.value : 20000;
    for (const bus of [this.pauseGain, this.voiceBus, this.deathBus]) {
      if (bus) { try { bus.disconnect(old); } catch { /* already detached */ } }
    }
    old.disconnect();
    this.master.disconnect(this.limiter);
    this.limiter.disconnect();
    this.stunLP = this._filter('lowpass', Math.max(40, Math.min(ctx.sampleRate * 0.45, freq)), 0.6);
    this.stunLP.connect(this.master);
    for (const bus of [this.pauseGain, this.voiceBus, this.deathBus]) bus?.connect(this.stunLP);
    this.limiter = ctx.createDynamicsCompressor();
    Object.assign(this.limiter.threshold, { value: -9 });
    this.limiter.knee.value = 6; this.limiter.ratio.value = 14;
    this.limiter.attack.value = 0.002; this.limiter.release.value = 0.22;
    this.master.connect(this.limiter);
    this.limiter.connect(ctx.destination);
    this.limiter.connect(this.outAnalyser);
    this._audioRepairs = (this._audioRepairs || 0) + 1;
  }

  // pan [-1,1] of a world point relative to the listener (cheap stereo)
  panOf(x, z) {
    const L = this.listener;
    const dx = x - L.x, dz = z - L.z;
    const d = Math.hypot(dx, dz) || 1;
    const rx = -L.fz, rz = L.fx; // right vector = (-fz, fx)
    return Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d));
  }
  behindOf(x, z) {
    const L = this.listener;
    const dx = x - L.x, dz = z - L.z;
    const d = Math.hypot(dx, dz) || 1;
    return (dx * L.fx + dz * L.fz) / d < -0.2;
  }

  // ---------- building blocks ----------
  _noise(buf = this.white) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    return s;
  }
  _gain(v = 0) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }
  _filter(type, f, q = 1) {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }
  _osc(type, f) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    return o;
  }
  _env(g, t, a, peak, d, hold = 0) {
    const p = g.gain;
    p.cancelScheduledValues(t);
    p.setValueAtTime(0.0001, t);
    p.linearRampToValueAtTime(peak, t + a);
    if (hold) p.setValueAtTime(peak, t + a + hold);
    p.exponentialRampToValueAtTime(0.0001, t + a + hold + d);
    return t + a + hold + d;
  }
  _panner(x, y, z, ref = 3, roll = 1.1) {
    x = Number.isFinite(x) ? x : this.listener.x;
    y = Number.isFinite(y) ? y : this.listener.y;
    z = Number.isFinite(z) ? z : this.listener.z;
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = roll;
    p.maxDistance = 150;
    if (p.positionX) {
      p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z;
    } else p.setPosition(x, y, z);
    return p;
  }
  _stereo(pan) {
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    return p;
  }
  // route node -> dest (+ reverb send)
  _out(node, dest, rev = 0) {
    node.connect(dest);
    if (rev > 0) {
      const s = this._gain(rev);
      node.connect(s);
      s.connect(this.revSend);
    }
  }
  _noiseBurst(t, { buf, type = 'bandpass', f = 1000, q = 1, a = 0.002, d = 0.1, gain = 0.5, dest, rev = 0, fEnd, hold = 0 }) {
    const n = this._noise(buf || this.white);
    const fl = this._filter(type, f, q);
    if (fEnd) fl.frequency.exponentialRampToValueAtTime(fEnd, t + a + hold + d);
    const g = this._gain();
    n.connect(fl).connect(g);
    this._out(g, dest || this.sfx, rev);
    const end = this._env(g, t, a, gain, d, hold);
    n.start(t, Math.random() * 1.5);
    n.stop(end + 0.05);
    return g;
  }
  _tone(t, { type = 'sine', f = 440, fEnd, a = 0.005, d = 0.2, gain = 0.3, dest, rev = 0, hold = 0, detune = 0 }) {
    const o = this._osc(type, f);
    o.detune.value = detune;
    if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t + a + hold + d);
    const g = this._gain();
    o.connect(g);
    this._out(g, dest || this.sfx, rev);
    const end = this._env(g, t, a, gain, d, hold);
    o.start(t);
    o.stop(end + 0.05);
    return { o, g };
  }

  // ---------- player sounds ----------
  click(loud = 0.3, dest = null) {
    if (!this.ready) return;
    const t = this.now;
    const o = dest || this.sfx;
    this._noiseBurst(t, { f: 3400, q: 2.5, a: 0.0008, d: 0.03, gain: 0.7 + loud, dest: o });
    this._tone(t, { f: 2100, fEnd: 900, a: 0.001, d: 0.05, gain: 0.35, dest: o });
    this._tone(t + 0.01, { f: 1250, fEnd: 990, a: 0.004, d: 0.7, gain: 0.07, rev: 0.6, dest: o });
  }

  clap(loud = 0.6, dest = null) {
    if (!this.ready) return;
    const t = this.now;
    const o = dest || this.sfx;
    for (let i = 0; i < 3; i++) this._noiseBurst(t + i * 0.009, { f: 1150 + i * 200, q: 0.9, a: 0.001, d: 0.012, gain: 0.6 * loud, dest: o });
    this._noiseBurst(t + 0.027, { f: 1200, q: 0.7, a: 0.001, d: 0.14, gain: 0.9 * loud, rev: 0.9, dest: o });
  }

  shout(loud = 0.9, dest = null) {
    if (!this.ready) return;
    const out = dest || this.sfx;
    const t = this.now;
    const dur = 0.35 + loud * 0.25;
    const src = this._osc('sawtooth', 170 + loud * 90);
    src.frequency.linearRampToValueAtTime(230 + loud * 120, t + 0.08);
    src.frequency.linearRampToValueAtTime(190 + loud * 60, t + dur);
    const vib = this._osc('sine', 5.5);
    const vg = this._gain(6 + loud * 10);
    vib.connect(vg).connect(src.frequency);
    const f1 = this._filter('bandpass', 720, 6), f2 = this._filter('bandpass', 1180, 7), f3 = this._filter('bandpass', 2600, 8);
    const g = this._gain();
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = loud > 0.75 ? this.distSoft : null;
    src.connect(f1); src.connect(f2); src.connect(f3);
    const mix = this._gain(1);
    f1.connect(mix); f2.connect(mix); const g3 = this._gain(0.5); f3.connect(g3).connect(mix);
    mix.connect(shaper).connect(g);
    this._out(g, out, 0.8);
    this._env(g, t, 0.03, 0.55 * loud, 0.25, dur - 0.1);
    src.start(t); vib.start(t);
    src.stop(t + dur + 0.4); vib.stop(t + dur + 0.4);
    this._noiseBurst(t, { f: 1800, q: 0.8, a: 0.02, d: 0.25, hold: dur - 0.15, gain: 0.08 * loud, dest: out });
  }

  // (4.0) the echolocator: the press of a small button and one clean, quiet ping — a device, not a voice. The
  // returns are the echo ticks (see tick), scheduled as the wave reaches things
  echoPing(dest = null, gain = 1) {
    if (!this.ready) return;
    const t = this.now;
    const o = dest || this.sfx;
    this._noiseBurst(t+.061,{f:1420,q:1.25,a:.001,d:.034,gain:.115*gain,dest:o});
    this._noiseBurst(t, { f: 4200, q: 3, a: 0.0006, d: 0.012, gain: 0.22 * gain, dest: o });
    this._tone(t + 0.012, { f: 2350, fEnd: 2240, a: 0.003, d: 0.2, gain: 0.15 * gain, rev: 0.55, dest: o });
    this._tone(t + 0.012, { f: 4700, fEnd: 4480, a: 0.002, d: 0.08, gain: 0.035 * gain, dest: o });
    this._tone(t + 0.02, { type: 'triangle', f: 1175, fEnd: 1120, a: 0.004, d: 0.38, gain: 0.045 * gain, rev: 0.7, dest: o });
  }

  // the device is full again: two soft ticks, for you alone
  echoReady() {
    if (!this.ready) return;
    const t = this.now;
    this._tone(t, { f: 1800, a: 0.002, d: 0.05, gain: 0.045 });
    this._tone(t + 0.09, { f: 2400, a: 0.002, d: 0.06, gain: 0.04 });
  }

  // SPACE while it is still empty: the button clicks dully and nothing goes out
  echoDeny() {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { f: 900, q: 1.2, a: 0.001, d: 0.03, gain: 0.16 });
    this._tone(t, { f: 220, fEnd: 170, a: 0.002, d: 0.06, gain: 0.05 });
  }

  // (4.0) the camera: the mirror's slap and the shutter, the flash going off (a hard white pop), and the capacitor
  // charging again behind it — the thin rising whine of every flash camera there was. A friend's comes from where
  // they are; an empty one only clicks.
  cameraShot(x, y, z, own = true, empty = false) {
    if (!this.ready) return;
    const t = this.now;
    let o = this.sfx;
    if (!own) {
      o = this._panner(x, y, z, 4, 1.05);
      o.connect(this.sfx);
    }
    this._noiseBurst(t, { f: 3100, q: 2.4, a: 0.0005, d: 0.014, gain: 0.26, dest: o }); // the shutter
    this._noiseBurst(t + 0.018, { type: 'lowpass', f: 900, q: 0.9, a: 0.001, d: 0.03, gain: 0.14, dest: o });
    if (empty) return;
    this._noiseBurst(t + 0.006, { f: 6500, q: 0.7, a: 0.0004, d: 0.05, gain: 0.2, rev: 0.25, dest: o }); // the flash
    this._noiseBurst(t + 0.034, { f: 2600, q: 2, a: 0.0005, d: 0.012, gain: 0.18, dest: o }); // the second curtain
    this._tone(t + 0.12, { f: 1900, fEnd: 7600, a: 0.08, d: 1.4, gain: own ? 0.018 : 0.03, dest: o }); // the whine
    this._tone(t + 0.12, { f: 3800, fEnd: 15000, a: 0.08, d: 1.3, gain: own ? 0.006 : 0.01, dest: o });
  }

  // a friend's echolocator, from where they stand
  mateEcho(x, y, z) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 3, 1.2);
    pn.connect(this.sfx);
    this.echoPing(pn, 0.9);
  }

  sonarSweep(loud, big = false) {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { buf: this.pink, f: 300, fEnd: 2400, q: 1.6, a: 0.05, d: 0.6 + loud * 0.6, gain: 0.05 + loud * 0.08, rev: 0.5 });
    if (big) this._tone(t, { f: 70, fEnd: 38, a: 0.01, d: 0.7, gain: 0.35 * loud });
  }

  // echo return from an object, scheduled when the visual wave reaches it
  tick(delay, pan, gain, pitch = 1, kind = 0) {
    if (!this.ready || gain < 0.01) return;
    const t = this.now + delay;
    const ctx = this.ctx;
    const p = this._stereo(pan);
    p.connect(this.sfx);
    const g = this._gain();
    g.connect(p);
    if (kind === 3) {
      // metal: ringing
      const o = this._osc('triangle', 1900 * pitch);
      const o2 = this._osc('sine', 2930 * pitch);
      o.connect(g); o2.connect(g);
      this._env(g, t, 0.001, gain * 0.5, 0.35);
      o.start(t); o2.start(t); o.stop(t + 0.4); o2.stop(t + 0.4);
    } else if (kind === 4) {
      // water: soft slap
      const n = this._noise();
      const f = this._filter('lowpass', 1600, 0.7);
      n.connect(f).connect(g);
      this._env(g, t, 0.003, gain * 0.6, 0.12);
      n.start(t, Math.random()); n.stop(t + 0.2);
    } else {
      const o = this._osc('sine', (kind === 1 ? 2300 : kind === 2 ? 1500 : 3000) * pitch);
      o.connect(g);
      this._env(g, t, 0.001, gain * 0.45, kind === 1 ? 0.04 : 0.03);
      o.start(t); o.stop(t + 0.08);
    }
    void ctx;
  }

  // eerie return when a wave hits a monster
  monsterReturn(delay, x, y, z, gain = 0.6) {
    if (!this.ready) return;
    const t = this.now + delay;
    const pn = this._panner(x, y, z, 4, 0.8);
    pn.connect(this.sfx);
    const g = this._gain();
    g.connect(pn);
    const o = this._osc('sawtooth', 62);
    const o2 = this._osc('sawtooth', 93.5);
    const lp = this._filter('lowpass', 420, 4);
    o.connect(lp); o2.connect(lp); lp.connect(g);
    this._env(g, t, 0.01, gain * 0.5, 0.45);
    o.start(t); o2.start(t); o.stop(t + 0.6); o2.stop(t + 0.6);
    // reversed-like breathy swell
    const n = this._noise();
    const bp = this._filter('bandpass', 900, 3);
    const ng = this._gain();
    n.connect(bp).connect(ng).connect(pn);
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(gain * 0.25, t + 0.22);
    ng.gain.linearRampToValueAtTime(0.0001, t + 0.24);
    n.start(t, Math.random()); n.stop(t + 0.3);
  }

  chime(x, y, z, step = 0, gain = 0.3, spatial = true) {
    if (!this.ready) return;
    const t = this.now;
    const f = 660 * Math.pow(2, (step % 12) / 12);
    const car = this._osc('sine', f);
    const mod = this._osc('sine', f * 2.76);
    const mg = this._gain(f * 1.8);
    mg.gain.exponentialRampToValueAtTime(1, t + 1.2);
    mod.connect(mg).connect(car.frequency);
    const g = this._gain();
    car.connect(g);
    if (spatial) {
      const pn = this._panner(x, y, z, 4, 1.0);
      g.connect(pn);
      pn.connect(this.sfx);
    } else this._out(g, this.sfx, 0.5);
    const s = this._gain(0.35);
    g.connect(s); s.connect(this.revSend);
    this._env(g, t, 0.003, gain, 1.8);
    car.start(t); mod.start(t);
    car.stop(t + 2); mod.stop(t + 2);
  }

  shardPickup(count) {
    if (!this.ready) return;
    const t0 = this.now;
    const base = [0, 4, 7, 12];
    base.forEach((st, i) => {
      const t = t0 + i * 0.06;
      const f = 523 * Math.pow(2, (st + (count % 5)) / 12);
      this._tone(t, { f, a: 0.003, d: 0.9, gain: 0.16, rev: 0.6 });
      this._tone(t, { f: f * 2.01, a: 0.003, d: 0.4, gain: 0.05 });
    });
    this._noiseBurst(t0, { f: 7000, q: 1, a: 0.01, d: 0.5, gain: 0.08, type: 'highpass' });
  }

  _boot(surface, intensity, dest, scale=1) {
    const cache = this.boots ||= new Map();
    const key = surface || 'moss';
    if (!cache.has(key)) cache.set(key,[]);
    const rows = cache.get(key);
    if(rows.length<4) rows.push(bootBuffer(this.ctx,key));
    const source=this.ctx.createBufferSource();
    source.buffer=rows.length<4 ? rows.at(-1) : rows[Math.floor(Math.random()*4)];
    source.playbackRate.value=.88+Math.random()*.19+intensity*.068;
    const out=this._gain(scale*(.045+intensity*.48));
    source.connect(out);
    this._out(out,dest,.035);
    source.start(this.now);
  }

  footstep(intensity = 0.5, dest = null, surface = null) {
    if (!this.ready) return;
    let out=dest;
    if(!out) {
      this.bootSide=-(this.bootSide || 1);
      out=this._stereo(this.bootSide*.102);
      out.connect(this.sfx);
    }
    this._boot(surface,intensity,out);
  }

  bloodStep(x,y,z,power) {
    if(!this.ready) return;
    const p=this._panner(x,y+.13,z,1.7,1.08);
    p.connect(this.sfx);
    this._boot('blood',power,p,.58);
    // Air escapes in quick, uneven bursts, then the tread releases.
    for(let i=0;i<5;i++) {
      const t=this.now+.033+i*.029+Math.random()*.022;
      const f=310+Math.random()*690;
      this._tone(t,{f,fEnd:f*1.63,a:.002,d:.036+Math.random()*.036,gain:.047*power,dest:p});
      this._noiseBurst(t,{f:f*1.89,fEnd:f*3,q:2,a:.003,d:.052,gain:.104*power,dest:p});
    }
    this._noiseBurst(this.now+.015,{f:1280,fEnd:280,q:.77,a:.008,d:.153,gain:.21*power,dest:p});
  }

  // (4.0) the undergrowth around your legs: leaves dragging over cloth (a soft band of noise that swells and dies
  // with the stride) and, in dry brushwood, a stick snapping under the boot — k: how thick, 0..1
  rustle(k = 0.5, intensity = 0.5, dry = false, dest = null) {
    if (!this.ready) return;
    const t = this.now;
    const o = dest || this.sfx;
    const g = 0.03 + 0.09 * k * (0.5 + intensity);
    this._noiseBurst(t, { f: 2600 + Math.random() * 900, q: 0.6, a: 0.05, d: 0.22 + 0.1 * k, gain: g, dest: o });
    this._noiseBurst(t + 0.06 + Math.random() * 0.05, { buf: this.pink, f: 1500 + Math.random() * 500, q: 0.9, a: 0.04, d: 0.18, gain: g * 0.7, dest: o });
    if (Math.random() < 0.35 * k) this._noiseBurst(t + 0.12, { f: 5200, q: 2.2, a: 0.01, d: 0.07, gain: g * 0.45, dest: o }); // a needle twig flicks back
    if (dry) {
      // the snap: a sharp click and a woody knock under it, sometimes a second, smaller one
      const at = t + 0.015 + Math.random() * 0.03;
      this._noiseBurst(at, { f: 3400 + Math.random() * 1200, q: 3.5, a: 0.001, d: 0.025, gain: 0.12 + 0.12 * intensity, dest: o });
      this._tone(at, { type: 'triangle', f: 480 + Math.random() * 160, fEnd: 260, a: 0.001, d: 0.04, gain: 0.05 + 0.05 * intensity, dest: o });
      if (Math.random() < 0.5) this._noiseBurst(at + 0.05 + Math.random() * 0.04, { f: 2800, q: 3, a: 0.001, d: 0.02, gain: 0.06, dest: o });
    }
  }

  // (4.0) the push off a jump: cloth, kit shifting on the back, a short breath through the nose
  jumpPush(wet = false, dest = null) {
    if (!this.ready) return;
    const t = this.now;
    const o = dest || this.sfx;
    this._noiseBurst(t, { f: 1400, q: 0.7, a: 0.01, d: 0.09, gain: 0.07, dest: o });
    this._noiseBurst(t + 0.03, { buf: this.pink, f: 900, q: 1.1, a: 0.02, d: 0.16, gain: 0.05, dest: o });
    if (wet) this.wade(0.6, 0.35, o);
  }

  // (4.0) a landing: both boots at once and the body's weight behind them — a low thud under the step, a rattle of
  // kit; k: 0 a hop .. 1 a hard fall
  land(k = 0.5, wet = false, dest = null) {
    if (!this.ready) return;
    const t = this.now;
    const o = dest || this.sfx;
    if (wet) this.wade(0.7 + k * 0.3, 0.4, o);
    else {
      this.footstep(0.55 + k * 0.4, o);
      this._noiseBurst(t + 0.012, { f: 520 + Math.random() * 200, q: 0.8, a: 0.002, d: 0.09 + k * 0.05, gain: 0.14 + k * 0.2, dest: o });
    }
    this._tone(t, { f: 78, fEnd: 42, a: 0.002, d: 0.12 + k * 0.1, gain: 0.22 + k * 0.3, dest: o });
    this._noiseBurst(t + 0.05, { f: 3100, q: 3, a: 0.003, d: 0.05, gain: 0.025 + k * 0.03, dest: o });
  }

  // (4.0) the arms on the horizon (render/tentacles.js). Where it is: a bearing in the world, heard from far off —
  // a panner a long way out in that direction, barely attenuated, so it is "over there" and not "in your ear"
  _farAt(az, eye) {
    const e = eye || { x: 0, y: 0, z: 0 };
    const pn = this._panner(e.x + Math.sin(az) * 90, (e.y || 0) + 6, e.z + Math.cos(az) * 90, 80, 0.25);
    pn.connect(this.sfx);
    return pn;
  }

  // ...one coming up out of the ground: the earth tearing a long way off, then a groan too low to have a throat.
  // delay: how long the sound takes to get here (it is a long way)
  tentacleRise(az, eye, delay = 1.8) {
    if (!this.ready) return;
    const t = this.now + delay, o = this._farAt(az, eye);
    const n = this._noise(this.brown);
    const lp = this._filter('lowpass', 90, 0.9);
    lp.frequency.setValueAtTime(70, t);
    lp.frequency.linearRampToValueAtTime(260, t + 1.4);
    lp.frequency.exponentialRampToValueAtTime(80, t + 5.5);
    const g = this._gain(0);
    n.connect(lp).connect(g).connect(o);
    this._env(g, t, 1.1, 0.42, 4.2, 0.6);
    n.start(t, Math.random() * 2);
    n.stop(t + 6.6);
    this._tone(t + 0.6, { type: 'sawtooth', f: 41, fEnd: 29, a: 1.4, hold: 1.2, d: 3.2, gain: 0.07, dest: o, rev: 0.7, detune: -12 });
    this._tone(t + 0.9, { type: 'triangle', f: 63, fEnd: 47, a: 1.2, hold: 0.8, d: 2.6, gain: 0.05, dest: o, rev: 0.8, detune: 9 });
    for (let i = 0; i < 4; i++) this._noiseBurst(t + 0.2 + Math.random() * 2.5, { buf: this.brown, type: 'lowpass', f: 380, a: 0.02, d: 0.5, gain: 0.12, dest: o });
  }

  // ...and one coming down: a blow you feel more than hear, and the rumble rolling on after it
  tentacleCrash(az, eye, delay = 1.8, k = 1) {
    if (!this.ready) return;
    const t = this.now + delay, o = this._farAt(az, eye);
    this._tone(t, { f: 46, fEnd: 22, a: 0.01, d: 1.6, gain: 0.5 * k, dest: o, rev: 0.4 });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 520, fEnd: 90, a: 0.008, d: 1.1, gain: 0.5 * k, dest: o, rev: 0.6 });
    const n = this._noise(this.brown);
    const lp = this._filter('lowpass', 140, 0.7);
    lp.frequency.setValueAtTime(240, t + 0.2);
    lp.frequency.exponentialRampToValueAtTime(60, t + 6.5);
    const g = this._gain(0);
    n.connect(lp).connect(g).connect(o);
    this._env(g, t + 0.15, 0.4, 0.34 * k, 5.5, 0.5);
    n.start(t, Math.random() * 2);
    n.stop(t + 7.2);
    for (let i = 0; i < 5; i++) this._noiseBurst(t + 0.3 + i * 0.5 + Math.random() * 0.4, { buf: this.brown, type: 'lowpass', f: 300, a: 0.03, d: 0.6, gain: 0.1 * k, dest: o }); // debris
  }

  // a friend's landing, from where they came down
  mateLand(x, y, z, k = 0.5) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 2.5, 1.3);
    pn.connect(this.sfx);
    this.land(k * 0.85, false, pn);
  }

  // the midges (3.0e): a thin, high cloud of noise, right up against your ears
  gnatSwarm() {
    if (!this.ready) return;
    const t = this.now;
    const o = this.sfx;
    for (let i = 0; i < 3; i++) {
      this._noiseBurst(t + i * 0.06, { f: 3200 + i * 700, q: 6, a: 0.05, d: 0.5, gain: 0.05, dest: o });
    }
    this._tone(t, { type: 'sawtooth', f: 186, fEnd: 240, a: 0.12, d: 0.7, gain: 0.02, dest: o, detune: 14 });
  }

  // 3.0f: the drum takes up the slack, then the chain under the car — three hits of metal, no reverb, gone
  winchClank() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime;
    for (const [at, f, g0] of [[0, 210, 0.5], [0.09, 130, 0.7], [0.17, 88, 0.45]]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(f, t0 + at);
      o.frequency.exponentialRampToValueAtTime(f * 0.55, t0 + at + 0.12);
      g.gain.setValueAtTime(g0 * 0.09, t0 + at);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.22);
      o.connect(g).connect(this.master);
      o.start(t0 + at);
      o.stop(t0 + at + 0.26);
    }
  }

  // ---------- the bog (3.0d): the thing in the water ----------
  // it comes up: water running off a body, a long wet breath
  drownedRise(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 5, 0.9);
    pn.connect(this.sfx);
    const o = pn;
    this._noiseBurst(t, { f: 420, fEnd: 180, q: 0.8, a: 0.05, d: 0.7, gain: 0.16, dest: o, rev: 0.4 });
    this._noiseBurst(t + 0.12, { f: 1300, q: 1.4, a: 0.02, d: 0.35, gain: 0.07, dest: o });
    this._tone(t + 0.05, { f: 88, fEnd: 62, a: 0.08, d: 0.8, gain: 0.1, dest: o, rev: 0.5 });
  }

  // the hand closes on your ankle: a slap of water and a low tug
  drownedGrab() {
    if (!this.ready) return;
    const t = this.now;
    const o = this.sfx;
    this._noiseBurst(t, { f: 900, fEnd: 300, q: 0.7, a: 0.004, d: 0.24, gain: 0.34, dest: o });
    this._tone(t + 0.02, { f: 70, fEnd: 44, a: 0.01, d: 0.5, gain: 0.3, dest: o });
    this._tone(t + 0.3, { f: 118, fEnd: 96, a: 0.2, d: 1.2, gain: 0.06, dest: o, rev: 0.7 });
  }

  // ---------- the bog (3.0b): water under a foot, and planks over it ----------
  // a step in the water: a short wet slap, a little lower and softer than peat
  splash(intensity = 0.5) {
    if (!this.ready) return;
    const t = this.now;
    const o = this.sfx;
    this._noiseBurst(t, { f: 1500 - intensity * 500, q: 0.7, a: 0.004, d: 0.1 + intensity * 0.12, gain: 0.09 + intensity * 0.22, dest: o });
    this._noiseBurst(t + 0.03, { f: 620, q: 1.6, a: 0.006, d: 0.16, gain: 0.05 + intensity * 0.12, dest: o });
    this._tone(t, { f: 180, fEnd: 120, a: 0.004, d: 0.09, gain: 0.05 * intensity, dest: o });
  }

  // (3.0k) a foot going into the water and coming out again: the slap of it, the water closing over the
  // shin, the wet drag of the lift. Depth (0..1.2 m) is heard as pitch, not as volume: a knee-deep step is
  // duller and heavier than an ankle, and that is how you can tell the deep from the edge without seeing it.
  wade(intensity = 0.5, depth = 0.3, dest = null) {
    if (!this.ready) return;
    const t = this.now;
    const o = dest || this.sfx;
    const d = Math.max(0, Math.min(1.2, depth)) / 1.2; // 0 ankle .. 1 knee and over
    this._noiseBurst(t, { f: 2300 - 950 * d, q: 0.7, a: 0.003, d: 0.07 + intensity * 0.06, gain: 0.11 + intensity * 0.24, dest: o });
    this._noiseBurst(t + 0.015, { f: 780 - 300 * d, fEnd: 400 - 120 * d, q: 1.2, a: 0.006, d: 0.2 + 0.18 * d, gain: 0.08 + intensity * 0.16, dest: o, rev: 0.25 });
    this._tone(t + 0.04, { f: 250 - 90 * d, fEnd: 155 - 45 * d, a: 0.008, d: 0.16, gain: 0.03 + intensity * 0.06, dest: o });
    this._noiseBurst(t + 0.14, { f: 3300, q: 2.4, a: 0.006, d: 0.22, gain: 0.02 + intensity * 0.05, dest: o }); // the water running off the leg
  }

  // a board taking your weight: a short wooden creak with a knock under it
  creak(intensity = 0.4) {
    if (!this.ready) return;
    const t = this.now;
    const o = this.sfx;
    this._tone(t, { type: 'triangle', f: 210 + Math.random() * 60, fEnd: 150, a: 0.01, d: 0.13, gain: 0.05 + intensity * 0.09, dest: o });
    this._noiseBurst(t + 0.01, { f: 900, q: 1.8, a: 0.002, d: 0.05, gain: 0.05 + intensity * 0.1, dest: o });
    this._tone(t + 0.04, { f: 90, fEnd: 62, a: 0.002, d: 0.07, gain: 0.06 + intensity * 0.1, dest: o });
  }

  // ---------- co-op: your friends in the forest ----------
  // a teammate's footstep, from where they walk
  mateStep(x, y, z, intensity = 0.4, waterDepth = 0, brush = 0, dry = false, surface = null) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 2.5, 1.3);
    pn.connect(this.sfx);
    // (3.0k) a friend wading sounds like a friend wading, not like a friend on peat
    if (waterDepth > 0) this.wade(intensity * 0.9, waterDepth, pn);
    else this.footstep(intensity * 0.8, pn, surface);
    if (brush > 0.08) this.rustle(brush, intensity, dry, pn); // (4.0) ...and one in a bush, like one in a bush
  }

  // a teammate's click / clap / shout (their mic voice comes through the voice chat instead)
  matePing(x, y, z, loud, scream = 0.78) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 4, 1.0);
    pn.connect(this.sfx);
    if (loud < 0.36) this.click(loud, pn);
    else if (loud < scream) this.clap(loud, pn);
    else this.shout(loud, pn);
  }

  // somewhere out there, a friend just died
  mateDeath(x, y, z, near = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 6, 0.8);
    pn.connect(this.sfx);
    // a cut-off human scream: formant buzz that chokes into silence
    const o = this._osc('sawtooth', 310);
    o.frequency.linearRampToValueAtTime(420, t + 0.12);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.75);
    const f1 = this._filter('bandpass', 950, 5), f2 = this._filter('bandpass', 1500, 6);
    const g = this._gain();
    o.connect(f1); o.connect(f2); f1.connect(g); f2.connect(g);
    this._out(g, pn, 0.9);
    this._env(g, t, 0.02, near ? 0.5 : 0.38, 0.12, 0.55);
    o.start(t); o.stop(t + 0.95);
    this._noiseBurst(t + 0.58, { type: 'lowpass', f: 420, q: 0.8, a: 0.004, d: 0.4, gain: 0.55, dest: pn, rev: 0.6 });
    this._tone(t + 0.6, { f: 60, fEnd: 34, a: 0.004, d: 0.5, gain: 0.4, dest: pn });
  }

  // ---------- co-op voices: a friend's microphone, placed where they stand ----------
  // Friends' mics arrive raw — no browser auto-gain, because the mic is also everyone's echolocator — so a
  // laptop mic can be 20 dB quieter than a headset. Each voice is levelled to the same loudness (well above
  // the night's ambience), a limiter keeps a scream from flattening the whole mix, then your volume for that
  // friend, then proximity.
  //   src → hp → lp ─┬→ agc → lim → trim → user → g ─┬→ dry ───────→ voiceBus   (lobby)
  //                  └→ level (meter + agc input)    ├→ wet → pn ──→ voiceBus   (forest)
  //                                                  └→ rv ────────→ reverb
  voiceAttach(id, stream) {
    this.init();
    if (!this.ctx) return;
    this.voiceDetach(id);
    const ctx = this.ctx;
    // Chrome only feeds a remote WebRTC stream into Web Audio while some media element is playing it
    const el = new Audio();
    el.muted = true;
    el.srcObject = stream;
    const pl = el.play();
    if (pl && pl.catch) pl.catch(() => {});
    let src;
    try {
      src = ctx.createMediaStreamSource(stream);
    } catch (e) {
      console.warn('[voice] no audio track yet', e);
      return;
    }
    const hp = this._filter('highpass', 100, 0.7);
    const lp = this._filter('lowpass', 7500, 0.7);
    const level = ctx.createAnalyser();
    level.fftSize = 2048;
    const memo = this.voiceMemo.get(id);
    const speech = memo ? memo.speech : VOICE.start;
    const agcDb = memo ? memo.agcDb : VOICE.target - VOICE.start;
    const agc = this._gain(dbGain(agcDb));
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = VOICE.limThreshold;
    lim.knee.value = 6;
    lim.ratio.value = 8;
    lim.attack.value = 0.003;
    lim.release.value = 0.25;
    const trim = this._gain(dbGain(VOICE.post - VOICE.limMakeup)); // (minus the makeup the compressor adds on its own)
    const user = this._gain(this.voiceGains.has(id) ? this.voiceGains.get(id) : 1);
    const g = this._gain(1); // mute / proximity fade
    const dry = this._gain(1); // lobby: straight into your ears
    const wet = this._gain(0); // in the forest: from where they are
    const rv = this._gain(0); // ...with a little of the forest around it
    const pn = this._panner(0, 0, 0, VOICE.ref, VOICE.roll);
    pn.maxDistance = 90;
    src.connect(hp).connect(lp).connect(agc).connect(lim).connect(trim).connect(user).connect(g);
    lp.connect(level);
    g.connect(dry);
    g.connect(wet);
    g.connect(rv);
    dry.connect(this.voiceBus);
    wet.connect(pn).connect(this.voiceBus);
    rv.connect(this.revSend);
    this.voices.set(id, {
      el, src, hp, lp, agc, lim, trim, user, g, dry, wet, rv, pn, level, buf: new Float32Array(level.fftSize), spatial: false, mode: 'lobby',
      speech, floor: memo ? memo.floor : -62, agcDb, db: -100,
      hist: new Float32Array(50), hn: 0, hi: 0, sorted: new Float32Array(50),
    });
    if (!this._agcTimer) this._agcTimer = setInterval(() => this._voiceAgc(), 100);
  }

  // auto-level: follow how loud this friend talks (fast up, slow down, only while they're clearly talking)
  // and steer the gain toward the target — but never lift their background hiss above VOICE.hissCeil
  _voiceAgc() {
    if (!this.voices.size || !this.ctx) {
      clearInterval(this._agcTimer);
      this._agcTimer = 0;
      return;
    }
    const t = this.now;
    for (const v of this.voices.values()) {
      v.level.getFloatTimeDomainData(v.buf);
      let s = 0;
      for (let i = 0; i < v.buf.length; i++) s += v.buf[i] * v.buf[i];
      const db = 10 * Math.log10(s / v.buf.length + 1e-12);
      v.db = db;
      // the room behind them: a low percentile of the last 5 s (digital silence — muted, not started — doesn't count)
      if (db > -90) {
        v.hist[v.hi] = db;
        v.hi = (v.hi + 1) % v.hist.length;
        v.hn = Math.min(v.hist.length, v.hn + 1);
        const srt = v.sorted.subarray(0, v.hn);
        srt.set(v.hist.subarray(0, v.hn));
        srt.sort();
        v.floor = srt[Math.floor(v.hn * 0.08)];
      }
      if (db > VOICE.gate && db > v.floor + 9) v.speech += (db - v.speech) * (db > v.speech ? 0.22 : 0.035);
      let want = VOICE.target - v.speech;
      want = Math.min(want, VOICE.hissCeil - v.floor);
      want = Math.max(VOICE.minDb, Math.min(VOICE.maxDb, want));
      if (Math.abs(want - v.agcDb) > 0.2) {
        v.agcDb = want;
        v.agc.gain.setTargetAtTime(dbGain(want), t, 0.25);
      }
    }
  }

  // your volume for one friend (linear gain; 0 = muted). Remembered even before their voice connects.
  cleanImitation(id, buffer, x, y, z) {
    if (!this.ready || !buffer) return null;
    const ctx = this.ctx, source = ctx.createBufferSource();
    source.buffer = buffer; source.playbackRate.value = 1; source.detune.value = 0;
    const samples = buffer.getChannelData(0);
    let sum = 0; for (const v of samples) sum += v * v;
    // A constant volume match, not compression or distortion: all dynamics/timing stay intact.
    const base = Math.max(0.5, Math.min(8, 0.13 / Math.sqrt(sum / samples.length + 1e-9)));
    const user = ctx.createGain(); user.gain.value = base * (this.voiceGains.get(id) ?? 1);
    const pn = this._panner(x, y, z, VOICE.ref, VOICE.roll);
    source.connect(user).connect(pn).connect(this.voiceBus);
    let ended = false;
    const sound = {
      source, buffer, owner: id,
      gain: (value) => { if (!ended) user.gain.setTargetAtTime(base * Math.max(0, value), ctx.currentTime, 0.03); },
      stop: () => {
        if (ended) return; ended = true;
        try { source.stop(); } catch { /* already finished */ }
        source.disconnect(); user.disconnect(); pn.disconnect();
      },
    };
    source.onended = () => sound.stop(); source.start();
    return sound;
  }

  voiceVolume(id, gain) {
    this.voiceGains.set(id, gain);
    const v = this.voices.get(id);
    if (v) v.user.gain.setTargetAtTime(gain, this.now, 0.04);
  }

  // where a friend's voice comes from. 'lobby': straight into your ears. 'forest': from where they are, with a
  // little of the forest around it. 'beyond': you're both dead — close and everywhere at once, wherever they lie,
  // thinner and echoing, as if from the next room of somewhere else (the living don't hear it at all)
  voiceMode(id, mode) {
    const v = this.voices.get(id);
    if (!v || v.mode === mode) return;
    v.mode = mode;
    v.spatial = mode === 'forest';
    const t = this.now;
    v.dry.gain.setTargetAtTime(mode === 'lobby' ? 1 : mode === 'beyond' ? 0.9 : 0, t, 0.08);
    v.wet.gain.setTargetAtTime(mode === 'forest' ? 1 : 0, t, 0.08);
    v.rv.gain.setTargetAtTime(mode === 'forest' ? 0.22 : mode === 'beyond' ? 0.5 : 0, t, 0.08);
    v.hp.frequency.setTargetAtTime(mode === 'beyond' ? 260 : 100, t, 0.1);
  }

  voiceSpatial(id, on) {
    this.voiceMode(id, on ? 'forest' : 'lobby');
  }

  voiceSet(id, x, y, z, gain) {
    const v = this.voices.get(id);
    if (!v) return;
    const t = this.now;
    const p = v.pn;
    if (p.positionX) {
      p.positionX.setTargetAtTime(x, t, 0.03);
      p.positionY.setTargetAtTime(y, t, 0.03);
      p.positionZ.setTargetAtTime(z, t, 0.03);
    } else p.setPosition(x, y, z);
    if (Math.abs((v.lastGain ?? -1) - gain) > 0.01) {
      v.lastGain = gain;
      v.g.gain.setTargetAtTime(gain, t, 0.06);
    }
  }

  // how loud a friend is talking right now (0..1) — for the lobby's talk indicator
  voiceLevel(id) {
    const v = this.voices.get(id);
    if (!v) return 0;
    v.level.getFloatTimeDomainData(v.buf);
    let s = 0;
    for (let i = 0; i < v.buf.length; i++) s += v.buf[i] * v.buf[i];
    // as you hear them: after the auto-level and your volume for them
    const u = v.user.gain.value;
    if (u < 0.001) return 0;
    const db = 10 * Math.log10(s / v.buf.length + 1e-12) + v.agcDb + 20 * Math.log10(u);
    return Math.max(0, Math.min(1, (db + 50) / 34));
  }

  voiceDetach(id) {
    const v = this.voices.get(id);
    if (!v) return;
    this.voices.delete(id);
    this.voiceMemo.set(id, { speech: v.speech, agcDb: v.agcDb, floor: v.floor });
    try {
      v.src.disconnect();
      v.lp.disconnect();
      v.g.disconnect();
      v.pn.disconnect();
      v.rv.disconnect();
    } catch { /* */ }
    v.el.srcObject = null;
  }

  voiceDetachAll() {
    for (const id of [...this.voices.keys()]) this.voiceDetach(id);
  }

  bump() {
    if (!this.ready) return;
    const t = this.now;
    this._tone(t, { f: 90, fEnd: 42, a: 0.002, d: 0.3, gain: 0.7 });
    this._noiseBurst(t, { type: 'lowpass', f: 600, q: 0.7, a: 0.002, d: 0.12, gain: 0.5, rev: 0.4 });
    const o = this._osc('sawtooth', 130);
    o.frequency.linearRampToValueAtTime(95, t + 0.35);
    const bp = this._filter('bandpass', 520, 6);
    const g = this._gain();
    o.connect(bp).connect(g);
    this._out(g, this.sfx, 0.3);
    this._env(g, t + 0.05, 0.03, 0.12, 0.3);
    o.start(t); o.stop(t + 0.5);
  }

  throwWhoosh() {
    if (!this.ready) return;
    this._noiseBurst(this.now, { f: 500, fEnd: 2600, q: 2.2, a: 0.04, d: 0.22, gain: 0.18 });
  }

  // ---------- glow sticks ----------
  // the inner vial snaps, then a shake: liquid rattling in plastic (own = in your hand: not positioned)
  glowCrack(x, y, z, own = false) {
    if (!this.ready) return;
    const t = this.now;
    let dest = this.sfx;
    if (!own) {
      dest = this._panner(x, y, z, 2.5, 1.2);
      dest.connect(this.sfx);
    }
    this._noiseBurst(t, { type: 'highpass', f: 3200, a: 0.0006, d: 0.03, gain: 0.7, dest });
    this._tone(t, { f: 2650, fEnd: 2100, a: 0.001, d: 0.05, gain: 0.08, dest });
    this._noiseBurst(t + 0.012, { type: 'bandpass', f: 5200, q: 3, a: 0.001, d: 0.035, gain: 0.25, dest });
    for (let i = 0; i < 4; i++) {
      const at = t + 0.24 + i * (0.13 + Math.random() * 0.03);
      this._noiseBurst(at, { type: 'bandpass', f: 1900 + Math.random() * 600, q: 1.6, a: 0.01, d: 0.07, gain: 0.12, dest });
      this._noiseBurst(at + 0.02, { type: 'highpass', f: 4500, a: 0.002, d: 0.03, gain: 0.05, dest });
    }
  }

  // a light plastic tick where it lands (k: how hard)
  glowLand(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    this._noiseBurst(t, { type: 'bandpass', f: 2400, q: 2.5, a: 0.0008, d: 0.04, gain: 1.1 * k, dest: pn });
    this._noiseBurst(t + 0.06 + Math.random() * 0.03, { type: 'bandpass', f: 1600, q: 2, a: 0.0008, d: 0.03, gain: 0.55 * k, dest: pn });
  }

  // the flashlight's switch: a firm plastic click (flat battery: a dull double tick, and nothing)
  torchClick(on, dead = false) {
    if (!this.ready) return;
    const t = this.now;
    if (dead) {
      for (const dt of [0, 0.11]) this._noiseBurst(t + dt, { type: 'bandpass', f: 900, q: 1.6, a: 0.001, d: 0.03, gain: 0.12 });
      this._tone(t + 0.02, { type: 'square', f: 70, a: 0.002, d: 0.05, gain: 0.03 });
      return;
    }
    this._noiseBurst(t, { type: 'bandpass', f: on ? 2600 : 1900, q: 2.2, a: 0.001, d: 0.025, gain: 0.2 });
    this._noiseBurst(t + 0.012, { type: 'lowpass', f: 700, q: 0.8, a: 0.001, d: 0.05, gain: 0.12 });
    if (on) this._tone(t + 0.02, { type: 'sine', f: 7400, fEnd: 7000, a: 0.01, d: 0.18, gain: 0.006 }); // the bulb's faint whine
  }

  glowPick() {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { type: 'bandpass', f: 1300, q: 0.9, a: 0.03, d: 0.12, gain: 0.14 });
    this._noiseBurst(t + 0.09, { type: 'bandpass', f: 2200, q: 2, a: 0.002, d: 0.04, gain: 0.12 });
  }

  // ---------- carrying a friend ----------
  // cloth and weight: a heave, a held breath let out (own = it's you lifting)
  bodyLift(x, y, z, own = false) {
    if (!this.ready) return;
    const t = this.now;
    let dest = this.sfx;
    if (!own) {
      dest = this._panner(x, y, z, 3, 1.1);
      dest.connect(this.sfx);
    }
    this._noiseBurst(t, { type: 'bandpass', f: 900, q: 0.8, a: 0.05, d: 0.25, gain: 0.16, dest });
    this._noiseBurst(t + 0.18, { buf: this.brown, type: 'lowpass', f: 260, a: 0.005, d: 0.16, gain: 0.5, dest });
    this._noiseBurst(t + 0.32, { type: 'bandpass', f: 650, fEnd: 420, q: 1.4, a: 0.06, d: 0.35, hold: 0.06, gain: own ? 0.09 : 0.06, dest });
  }

  // a body set down: a soft heavy thud — on the cot, a creak of old canvas and wood
  bodyDrop(x, y, z, cot = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 220, a: 0.004, d: 0.22, gain: 1.3, dest: pn, rev: 0.2 });
    this._noiseBurst(t + 0.01, { type: 'bandpass', f: 1100, q: 0.7, a: 0.01, d: 0.16, gain: 0.08, dest: pn });
    if (cot) {
      const o = this._osc('sawtooth', 180);
      o.frequency.linearRampToValueAtTime(240, t + 0.18);
      o.frequency.linearRampToValueAtTime(150, t + 0.42);
      const bp = this._filter('bandpass', 900, 9);
      const g = this._gain();
      o.connect(bp).connect(g).connect(pn);
      this._env(g, t + 0.05, 0.05, 0.05, 0.3, 0.05);
      o.start(t + 0.05);
      o.stop(t + 0.6);
    }
  }

  // two fingers on a friend's neck: what you feel, as sound. k: 1 steady, 0.6 weak, 0.3 faint, 0 nothing
  pulseFelt(k) {
    if (!this.ready) return;
    const t = this.now;
    if (k <= 0) {
      // nothing. just your own blood in your ears
      this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 90, a: 0.4, d: 1.2, hold: 0.4, gain: 0.08, dest: this.body });
      return;
    }
    const gap = k >= 1 ? 0.82 : k >= 0.6 ? 0.62 : 0.5;
    const n = 3;
    for (let i = 0; i < n; i++) {
      const at = t + 0.06 + i * gap + (k < 0.5 && i > 0 ? (Math.random() - 0.5) * 0.12 : 0); // (faint: it stumbles)
      this._tone(at, { f: 58, fEnd: 40, a: 0.008, d: 0.12, gain: 0.25 * k + 0.08, dest: this.body });
      this._noiseBurst(at, { buf: this.brown, type: 'lowpass', f: 140, a: 0.006, d: 0.1, gain: 0.18 * k + 0.04, dest: this.body });
    }
  }

  // one push on someone's chest, on the creaking cot
  cprPush(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.1);
    pn.connect(this.sfx);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 200, a: 0.01, d: 0.12, gain: 1.1, dest: pn });
    this._noiseBurst(t + 0.02, { type: 'bandpass', f: 700 + Math.random() * 200, q: 6, a: 0.02, d: 0.1, gain: 0.1, dest: pn });
    this._noiseBurst(t + 0.05, { type: 'bandpass', f: 500, q: 0.8, a: 0.04, d: 0.18, gain: 0.12, dest: pn });
  }

  // a breath dragged back in, then coughing (own = it's you, coming back)
  reviveGasp(x, y, z, own = false) {
    if (!this.ready) return;
    const t = this.now;
    let dest = this.sfx;
    if (!own) {
      dest = this._panner(x, y, z, 3, 1.0);
      dest.connect(this.sfx);
    } else dest = this.body;
    // the gasp: noise swept up through a narrowing throat
    this._noiseBurst(t, { type: 'bandpass', f: 380, fEnd: 2300, q: 2.2, a: 0.09, d: 0.32, hold: 0.12, gain: own ? 0.34 : 0.28, dest, rev: own ? 0 : 0.3 });
    this._noiseBurst(t + 0.04, { type: 'highpass', f: 3000, a: 0.08, d: 0.3, hold: 0.06, gain: 0.05, dest });
    // ...and the coughs
    for (let i = 0; i < 3; i++) {
      const at = t + 0.75 + i * (0.3 + Math.random() * 0.08);
      this._noiseBurst(at, { type: 'bandpass', f: 520 + Math.random() * 120, q: 1.1, a: 0.004, d: 0.13, gain: (own ? 0.3 : 0.24) * (1 - i * 0.2), dest });
      this._noiseBurst(at, { buf: this.brown, type: 'lowpass', f: 300, a: 0.003, d: 0.1, gain: 0.2 * (1 - i * 0.2), dest });
    }
  }

  impact(x, y, z, water = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 0.9);
    pn.connect(this.sfx);
    const s = this._gain(0.7); pn.connect(s); s.connect(this.revSend);
    if (water) {
      const n = this._noise(); const lp = this._filter('lowpass', 3500, 1); const g = this._gain();
      lp.frequency.exponentialRampToValueAtTime(500, t + 0.45);
      n.connect(lp).connect(g).connect(pn);
      this._env(g, t, 0.005, 0.9, 0.45);
      n.start(t, Math.random()); n.stop(t + 0.6);
      return;
    }
    const n = this._noise(); const bp = this._filter('bandpass', 1700, 3); const g = this._gain();
    n.connect(bp).connect(g).connect(pn);
    this._env(g, t, 0.001, 1.2, 0.05);
    n.start(t, Math.random()); n.stop(t + 0.1);
    const o = this._osc('sine', 420); o.frequency.exponentialRampToValueAtTime(180, t + 0.1);
    const g2 = this._gain(); o.connect(g2).connect(pn);
    this._env(g2, t, 0.001, 0.8, 0.12);
    o.start(t); o.stop(t + 0.2);
    // second small bounce
    const n2 = this._noise(); const bp2 = this._filter('bandpass', 2300, 3); const g3 = this._gain();
    n2.connect(bp2).connect(g3).connect(pn);
    this._env(g3, t + 0.16, 0.001, 0.4, 0.04);
    n2.start(t + 0.16, Math.random()); n2.stop(t + 0.25);
  }

  // ---------- scare infrastructure ----------
  _freshDeathBus() {
    // death sounds (scream, ringing, the last heartbeats) live on their own bus so a quick
    // restart can cut them off cleanly
    if (this.deathBus) {
      const old = this.deathBus;
      old.gain.setTargetAtTime(0, this.now, 0.04);
      setTimeout(() => { try { old.disconnect(); } catch { /* */ } }, 600);
    }
    this.deathBus = this.ctx.createGain();
    this.deathBus.connect(this.stunLP);
  }

  // new run / back to menu: clear any lingering stun, silence, or death tail
  resetFx() {
    if (!this.ctx) return;
    const t = this.now;
    this.stunLP.frequency.cancelScheduledValues(t);
    this.stunLP.frequency.setValueAtTime(20000, t);
    this.duckGain.gain.cancelScheduledValues(t);
    this.duckGain.gain.setValueAtTime(this.duckGain.gain.value, t);
    this.duckGain.gain.linearRampToValueAtTime(1, t + 0.4);
    this.psychosis(0); // and the Watcher's grip never follows you into the garage
    this._freshDeathBus();
  }

  // ears shutting down after a hit: everything sinks under a lowpass, then slowly comes back
  stun(depth = 1, dur = 3) {
    if (!this.stunLP) return;
    const t = this.now;
    const f = this.stunLP.frequency;
    const low = 20000 * Math.pow(0.03, depth); // depth 1 -> 600 Hz
    f.cancelScheduledValues(t);
    f.setValueAtTime(20000, t);
    f.setValueAtTime(20000, t + 0.14);
    f.exponentialRampToValueAtTime(low, t + 0.5);
    f.setValueAtTime(low, t + 0.5 + dur * 0.22);
    f.exponentialRampToValueAtTime(20000, t + dur);
  }

  // a thin, beating whine in both ears (bypasses the stun filter: it's inside your head)
  tinnitus(t, dur = 3, gain = 0.02) {
    [6150, 6163].forEach((f, i) => this._tone(t, { f, a: 0.4, hold: dur * 0.3, d: dur * 0.7, gain: gain * (i ? 0.6 : 1), dest: this.master }));
  }

  // the forest holds its breath
  duck(depth = 0.1, attack = 0.3, hold = 1, release = 2) {
    if (!this.duckGain) return;
    const t = this.now, g = this.duckGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(Math.max(0.0001, g.value), t);
    g.linearRampToValueAtTime(depth, t + attack);
    g.setValueAtTime(depth, t + attack + hold);
    g.linearRampToValueAtTime(1, t + attack + hold + release);
  }

  // the second before a scare: silence, then (sometimes) something breathes in right behind you,
  // or a pressure you feel more than hear. Leaves a sliver of dead air before the hit.
  preScare(lead = 0.9, mode = null, intensity = 1) {
    if (!this.ready) return;
    const t = this.now;
    this.duck(0.03, lead * 0.5, lead * 0.5 + 0.6, 2.8);
    if (!mode) mode = Math.random() < 0.45 ? 'inhale' : Math.random() < 0.55 ? 'pressure' : 'silence';
    const end = t + lead - 0.12;
    if (mode === 'inhale') {
      const L = this.listener;
      const side = Math.random() < 0.5 ? -1 : 1;
      const x = L.x - L.fx * 0.5 - L.fz * side * 0.3, z = L.z - L.fz * 0.5 + L.fx * side * 0.3;
      const pn = this._panner(x, L.y + 0.05, z, 0.5, 1.6);
      pn.connect(this.sfx);
      const n = this._noise(this.pink);
      const bp = this._filter('bandpass', 480, 1.7);
      bp.frequency.setValueAtTime(480, t + 0.1);
      bp.frequency.exponentialRampToValueAtTime(1800, end);
      const g = this._gain(0);
      n.connect(bp).connect(g).connect(pn);
      g.gain.setValueAtTime(0.0001, t + 0.1);
      g.gain.exponentialRampToValueAtTime(0.5 * intensity, end - 0.02);
      g.gain.linearRampToValueAtTime(0.0001, end);
      n.start(t, Math.random()); n.stop(end + 0.05);
    } else if (mode === 'pressure') {
      this._tone(t, { f: 33, fEnd: 47, a: lead - 0.13, d: 0.02, gain: 0.2 * intensity, dest: this.body });
      this._noiseBurst(t, { f: 5500, q: 0.9, a: lead - 0.13, d: 0.015, gain: 0.04 * intensity });
    }
  }

  _shaper(curve) {
    const s = this.ctx.createWaveShaper();
    s.curve = curve;
    s.oversample = '4x';
    return s;
  }

  // multiply a signal by a sine: inharmonic, metallic sidebands
  _ring(input, freq, t, dur) {
    const m = this._gain(0);
    const o = this._osc('sine', freq);
    o.connect(m.gain);
    input.connect(m);
    o.start(t);
    o.stop(t + dur + 0.05);
    return m;
  }

  // A throat: buzzing source (+ breath noise) through three moving formant resonances.
  // o: { f0: [[dt, hz], ...], vowel: 'a' | [[dt, vowel], ...], dur, vib: [rate, cents], jitter: cents,
  //      rasp: breath level, q, fg: formant makeup gain, type }
  _voice(t, o) {
    const dur = o.dur;
    const src = this._osc(o.type || 'sawtooth', o.f0[0][1]);
    const f = src.frequency;
    f.setValueAtTime(o.f0[0][1], t);
    for (let i = 1; i < o.f0.length; i++) f.exponentialRampToValueAtTime(o.f0[i][1], t + o.f0[i][0]);
    if (o.vib) {
      const vib = this._osc('sine', o.vib[0]);
      const vg = this._gain(o.vib[1]);
      vib.connect(vg).connect(src.detune);
      vib.start(t);
      vib.stop(t + dur + 0.05);
    }
    if (o.jitter) {
      for (let tt = t; tt < t + dur; tt += 0.028) src.detune.setValueAtTime((Math.random() * 2 - 1) * o.jitter, tt);
    }
    const tract = this._gain(1);
    src.connect(tract);
    if (o.rasp) {
      const n = this._noise(this.white);
      const ng = this._gain(o.rasp);
      n.connect(ng).connect(tract);
      n.start(t, Math.random() * 1.5);
      n.stop(t + dur + 0.05);
    }
    const out = this._gain(1);
    const vow = typeof o.vowel === 'string' ? [[0, o.vowel]] : o.vowel;
    const q = o.q || 7;
    const amps = [1, 0.7, 0.4];
    for (let k = 0; k < 3; k++) {
      const bp = this._filter('bandpass', VOWELS[vow[0][1]][k], k === 0 ? q * 0.7 : q);
      bp.frequency.setValueAtTime(VOWELS[vow[0][1]][k], t);
      for (let i = 1; i < vow.length; i++) bp.frequency.linearRampToValueAtTime(VOWELS[vow[i][1]][k], t + vow[i][0]);
      const g = this._gain(amps[k] * (o.fg || 3));
      tract.connect(bp).connect(g).connect(out);
    }
    src.start(t);
    src.stop(t + dur + 0.05);
    return out;
  }

  heartbeat(gain, at = 0, dest = null) {
    if (!this.ready) return;
    const t = at || this.now;
    const d = dest || this.body;
    this._tone(t, { f: 62, fEnd: 38, a: 0.006, d: 0.14, gain, dest: d });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 150, q: 0.7, a: 0.004, d: 0.12, gain: gain * 0.6, dest: d });
    this._tone(t + 0.21, { f: 55, fEnd: 36, a: 0.006, d: 0.16, gain: gain * 0.7, dest: d });
    this._noiseBurst(t + 0.21, { buf: this.brown, type: 'lowpass', f: 125, q: 0.7, a: 0.004, d: 0.12, gain: gain * 0.4, dest: d });
  }

  breathHeavy() {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { f: 950, q: 1.1, a: 0.12, d: 0.25, hold: 0.1, gain: 0.12 });
    this._noiseBurst(t + 0.5, { f: 700, q: 1.1, a: 0.08, d: 0.3, hold: 0.05, gain: 0.09 });
  }

  // ---------- monster sounds ----------
  // Two throats, one breath. The old voice tears down into dry fragments,
  // then the new voice inhales through them before the bones lock together.
  morph(x, y, z, before, form, own = false) {
    if (!this.ready) return null;
    const t = this.now, pitch = [89, 128, 58], vowel = ['e', 'i', 'o'];
    const mix = this._gain(own ? .84 : 1);
    this._out(mix, this.sfx, .26);
    // At a distance the source follows the collapsing chest. For your own
    // ears keep the throat centred and spread the debris around your head.
    const voice = own ? mix : this._panner(x, y+1, z, 3.4, .94);
    let left = voice, right = voice;
    if (own) {
      left = this._stereo(-.72);
      right = this._stereo(.72);
      left.connect(mix);
      right.connect(mix);
    } else {
      voice.connect(mix);
      if (voice.positionY) {
        const heights = [2.28, .63, 1.8];
        voice.positionY.setValueAtTime(y+heights[before], t);
        voice.positionY.linearRampToValueAtTime(y+.09, t+.66);
        voice.positionY.setValueAtTime(y+.09, t+.91);
        voice.positionY.linearRampToValueAtTime(y+heights[form], t+1.54);
      }
    }

    const throat = (at, f0, vowels, attack, level, tail) => {
      const envelope = this._gain();
      const src = this._voice(t+at, {
        f0, vowel:vowels, dur:attack+tail, vib:[6.7,51], jitter:45, rasp:.54, q:5.2, fg:2.2,
      });
      src.connect(envelope).connect(voice);
      this._env(envelope, t+at, attack, level, tail);
    };
    const f = pitch[before], next = pitch[form];
    throat(0, [[0,f*1.6],[.093,f*1.93],[.44,36]], [[0,vowel[before]],[.109,'A'],[.47,'u']], .081, .37, .52);
    this._tone(t, {f:96, fEnd:29, a:.018, d:.67, gain:.29, dest:voice});
    this._noiseBurst(t, {f:3350, fEnd:482, q:.65, gain:.46, d:.33, dest:voice});

    // Brittle impacts, falling in pitch and becoming sparser as the pile settles.
    for (let i=0; i<17; i++) {
      const k = i / 17, at = t + .046 + .717*k*k + Math.random()*.033;
      this._noiseBurst(at, {f:4250-2600*k+Math.random()*480, q:1.75, a:.0007,
        d:.026+.059*Math.random(), gain:.46-.19*k, dest:i%2 ? left : right});
    }
    this._noiseBurst(t+.44, {buf:this.brown, type:'lowpass', f:560, gain:.43, a:.17, d:.33, dest:voice});
    // The scattering reverses. A thin second pitch splits away from the rising fundamental.
    this._noiseBurst(t+.85, {f:1940, q:1.25, a:.58, d:.14, gain:.29, dest:left});
    this._tone(t+.93, {type:'triangle', f:next*2.08, a:.548, d:.13, gain:.075, dest:right});
    throat(.9, [[0,31],[.41,next*.81],[.607,next*1.5],[.86,next*.66]],
      [[0,'u'],[.38,'y'],[.6,vowel[form]],[.83,'a']], .582, .48, .33);
    this._tone(t+1.535, {f:next*.71, a:.007, d:.394, gain:.34, dest:voice});
    this._noiseBurst(t+1.553, {f:1030, q:.68, gain:.78, d:.144, dest:voice});
    this._noiseBurst(t+1.581, {type:'highpass', f:3380, q:.57, gain:.18, d:.108, dest:voice});
    return () => mix.gain.setTargetAtTime(0, this.now, .012);
  }

  // a low, wet throat that keeps catching (vocal fry) — it heard something
  growl(x, y, z, gain = 0.8) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 0.9);
    pn.connect(this.sfx);
    const rs = this._gain(0.25); pn.connect(rs); rs.connect(this.revSend);
    const out = this._gain(0);
    const sh = this._shaper(this.distSoft);
    const post = this._gain(0.7);
    out.connect(sh).connect(post).connect(pn);
    const f0 = 62 + Math.random() * 18;
    const v = this._voice(t, {
      f0: [[0, f0], [0.5, f0 * 1.14], [1.35, f0 * 0.76]],
      vowel: [[0, 'u'], [0.5, 'o'], [1.25, 'y']],
      dur: 1.45, vib: [5, 25], jitter: 60, rasp: 0.55, q: 4, fg: 2.8,
    });
    const fry = this._gain(0.6);
    const fo = this._osc('square', 23 + Math.random() * 10);
    const fg = this._gain(0.4);
    fo.connect(fg).connect(fry.gain);
    v.connect(fry).connect(out);
    fo.start(t); fo.stop(t + 1.5);
    // a sub-octave under it: something big
    const sub = this._osc('triangle', f0 / 2);
    sub.frequency.exponentialRampToValueAtTime(f0 * 0.38, t + 1.35);
    const sg = this._gain(0.35);
    sub.connect(sg).connect(out);
    sub.start(t); sub.stop(t + 1.5);
    this._env(out, t, 0.18, gain, 0.75, 0.42);
  }

  // the hunt: a shriek with a huge chest behind it, metal in its throat, echoing through the trees
  screech(x, y, z, gain = 1) {
    if (!this.ready) return;
    const t = this.now;
    const ctx = this.ctx;
    const pn = this._panner(x, y, z, 6, 0.6);
    pn.connect(this.sfx);
    // forest slap-back: the trees answer twice, darker each time
    const dl = ctx.createDelay(1.5);
    dl.delayTime.value = 0.43 + Math.random() * 0.1;
    const elp = this._filter('lowpass', 1600, 0.7);
    const fb = this._gain(0.36);
    dl.connect(elp).connect(fb).connect(dl);
    const eg = this._gain(0.4);
    elp.connect(eg);
    eg.connect(this.sfx);
    eg.connect(this.revSend);
    if (!this.offline) setTimeout(() => { try { dl.disconnect(); fb.disconnect(); } catch { /* */ } }, 6000);

    const mix = this._gain(0);
    const sh = this._shaper(this.distScream);
    const hp = this._filter('highpass', 90, 0.7);
    const post = this._gain(0.5); // drive the throat hard, then sit it below the death scream
    mix.connect(sh).connect(hp).connect(post);
    post.connect(pn);
    post.connect(dl);
    const rs = this._gain(0.55); post.connect(rs); rs.connect(this.revSend);
    [720, 860].forEach((b, i) => {
      const f0 = b * (0.95 + Math.random() * 0.1);
      const v = this._voice(t, {
        f0: [[0, f0 * 0.7], [0.12, f0 * 1.22], [0.45, f0 * 1.08], [1.5, f0 * 0.5]],
        vowel: [[0, 'A'], [0.35, 'i'], [1.25, 'e']],
        dur: 1.6, vib: [6.5 + i * 1.3, 70], jitter: 50, rasp: 0.45, q: 6, fg: 3.5,
      });
      const g = this._gain(0.5);
      v.connect(g).connect(mix);
    });
    const body = this._voice(t, {
      f0: [[0, 90], [0.2, 112], [1.4, 62]], vowel: [[0, 'o'], [1.2, 'u']],
      dur: 1.5, vib: [4, 30], jitter: 35, rasp: 0.3, q: 4, fg: 3,
    });
    const bg = this._gain(0.6);
    body.connect(bg).connect(mix);
    const metal = this._osc('sawtooth', 1900);
    metal.frequency.exponentialRampToValueAtTime(1150, t + 1.3);
    const rm = this._ring(metal, 1350, t, 1.4);
    const mbp = this._filter('bandpass', 2800, 1.2);
    const mg = this._gain(0.14);
    rm.connect(mbp).connect(mg).connect(mix);
    metal.start(t); metal.stop(t + 1.45);
    this._env(mix, t, 0.025, 0.6 * gain, 1.15, 0.3);
    this._noiseBurst(t, { type: 'highpass', f: 2000, a: 0.0008, d: 0.03, gain: 0.5 * gain, dest: pn });
  }

  heavyStep(x, y, z, gain = 0.5, pitch = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.2);
    pn.connect(this.sfx);
    const o = this._osc('sine', 75 * pitch); o.frequency.exponentialRampToValueAtTime(40 * pitch, t + 0.12 / pitch);
    const g = this._gain(); o.connect(g).connect(pn);
    this._env(g, t, 0.003, gain, 0.15 / pitch);
    o.start(t); o.stop(t + 0.2 / pitch + 0.05);
    const n = this._noise(); const bp = this._filter('bandpass', (500 + Math.random() * 400) * pitch, 1); const g2 = this._gain();
    n.connect(bp).connect(g2).connect(pn);
    this._env(g2, t, 0.003, gain * 0.6, 0.09);
    n.start(t, Math.random()); n.stop(t + 0.15);
  }

  // (3.1c) a magpie: the dry «чак-чак-чак» rattle, each «чак» a scrape of noise and a falling buzz
  _magpieRattle(pn, t0, gain, pitch = 1, n = 6) {
    for (let i = 0; i < n; i++) {
      const tt = t0 + i * (0.075 + Math.random() * 0.02);
      const nz = this._noise(); const bp = this._filter('bandpass', (2300 + Math.random() * 700) * pitch, 4); const g = this._gain();
      nz.connect(bp).connect(g).connect(pn);
      this._env(g, tt, 0.002, gain, 0.045);
      nz.start(tt, Math.random()); nz.stop(tt + 0.07);
      const o = this._osc('sawtooth', 1150 * pitch); o.frequency.exponentialRampToValueAtTime(680 * pitch, tt + 0.05);
      const ob = this._filter('bandpass', 1600 * pitch, 3); const og = this._gain();
      o.connect(ob).connect(og).connect(pn);
      this._env(og, tt, 0.002, gain * 0.35, 0.05);
      o.start(tt); o.stop(tt + 0.08);
    }
  }
  // perched: one bird, quietly, now and then — how you know a flock is up there
  magpieChatter(x, y, z, gain = 0.22) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 4, 1.2);
    pn.connect(this.sfx);
    this._magpieRattle(pn, this.now, gain, 0.95 + Math.random() * 0.1, 3 + Math.floor(Math.random() * 3));
  }
  // the whole flock going up: several rattles over each other and the clatter of wings, with the forest's echo
  magpieFlight(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 6, 0.8);
    pn.connect(this.sfx);
    const s = this._gain(0.6); pn.connect(s); s.connect(this.revSend);
    for (let k = 0; k < 3; k++) this._magpieRattle(pn, t + k * 0.11 + Math.random() * 0.05, 0.85 - k * 0.15, 0.9 + k * 0.08, 7 + Math.floor(Math.random() * 4));
    for (let i = 0; i < 16; i++) {
      const tt = t + i * (0.07 + Math.random() * 0.03);
      const nz = this._noise(); const lp = this._filter('lowpass', 700 + Math.random() * 300, 1); const g = this._gain();
      nz.connect(lp).connect(g).connect(pn);
      this._env(g, tt, 0.008, 0.55 * (1 - i / 18), 0.06);
      nz.start(tt, Math.random()); nz.stop(tt + 0.1);
    }
  }

  chitter(x, y, z, gain = 0.5) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.1);
    pn.connect(this.sfx);
    const count = 6 + Math.floor(Math.random() * 6);
    for (let i = 0; i < count; i++) {
      const tt = t + i * (0.03 + Math.random() * 0.02);
      const n = this._noise(); const bp = this._filter('bandpass', 2500 + Math.random() * 2500, 6); const g = this._gain();
      n.connect(bp).connect(g).connect(pn);
      this._env(g, tt, 0.001, gain, 0.02);
      n.start(tt, Math.random()); n.stop(tt + 0.04);
    }
  }

  // short wet sniffs, then a long exhale — it's smelling for you
  sniff(x, y, z, gain = 0.6) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 1.5, 1.3);
    pn.connect(this.sfx);
    const count = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const tt = t + i * (0.13 + Math.random() * 0.05);
      this._noiseBurst(tt, { f: 2100 + Math.random() * 900, q: 2.2, a: 0.03, d: 0.07, gain: gain * 2.4, dest: pn });
    }
    this.exhale(x, y, z, gain * 1.6, t + count * 0.16 + 0.15, pn);
  }

  exhale(x, y, z, gain = 0.4, at = 0, pnIn = null) {
    if (!this.ready) return;
    const t = at || this.now;
    let pn = pnIn;
    if (!pn) {
      pn = this._panner(x, y, z, 1.5, 1.3);
      pn.connect(this.sfx);
    }
    this._noiseBurst(t, { buf: this.pink, f: 620, fEnd: 360, q: 1.3, a: 0.09, d: 0.7, hold: 0.18, gain, dest: pn });
  }

  // persistent breathing voice attached to a monster (returns handle with setPos / stop)
  breather(x, y, z, low = false) {
    if (!this.ready) return null;
    const pn = this._panner(x, y, z, low ? 4 : 2.5, low ? 1.1 : 1.4);
    pn.connect(this.sfx);
    const g = this._gain(0);
    const n = this._noise(this.pink);
    const bp = this._filter('bandpass', low ? 300 : 520, 2.2);
    n.connect(bp).connect(g).connect(pn);
    n.start(this.now, Math.random() * 2);
    const self = this;
    let next = 0;
    return {
      setPos(px, py, pz) {
        const t = self.now;
        if (pn.positionX) {
          pn.positionX.setTargetAtTime(px, t, 0.05);
          pn.positionY.setTargetAtTime(py, t, 0.05);
          pn.positionZ.setTargetAtTime(pz, t, 0.05);
        } else pn.setPosition(px, py, pz);
      },
      update(rate, gain) {
        const t = self.now;
        if (t < next) return;
        const per = 2.6 / rate;
        next = t + per;
        const p = g.gain;
        p.cancelScheduledValues(t);
        p.setValueAtTime(0.0001, t);
        p.linearRampToValueAtTime(gain, t + per * 0.35);
        p.linearRampToValueAtTime(0.0001, t + per * 0.5);
        p.linearRampToValueAtTime(gain * 0.8, t + per * 0.75);
        p.linearRampToValueAtTime(0.0001, t + per * 0.98);
        bp.frequency.setValueAtTime(low ? 230 + Math.random() * 150 : 420 + Math.random() * 300, t);
      },
      stop() {
        try { g.gain.setTargetAtTime(0, self.now, 0.05); n.stop(self.now + 0.3); } catch { /* */ }
      },
    };
  }

  // ---------- scares ----------
  // the apparition: a hard, out-of-tune string stab, an ugly low brass blat, sub drop, air blast
  sting(gain = 1) {
    if (!this.ready) return;
    const t = this.now;
    const big = gain >= 0.9;
    this._tone(t, { f: 74, fEnd: 26, a: 0.004, d: 1.0, gain: 0.8 * gain });
    this._noiseBurst(t, { f: 2000, fEnd: 450, q: 0.6, a: 0.002, d: 0.55, gain: 0.45 * gain, rev: 0.6 });
    const str = this._gain(0);
    const lp = this._filter('lowpass', 7000, 0.7);
    str.connect(lp);
    this._out(lp, this.sfx, 0.8);
    [1046.5, 1108.7, 1480, 1568, 554.4].forEach((f, i) => {
      const o = this._osc('sawtooth', f * (1 + (Math.random() - 0.5) * 0.006));
      const vib = this._osc('sine', 5.5 + Math.random() * 2);
      const vg = this._gain(14 + i * 3);
      vib.connect(vg).connect(o.detune);
      o.frequency.exponentialRampToValueAtTime(f * 0.982, t + 1.1);
      const og = this._gain(0.075);
      o.connect(og).connect(str);
      o.start(t); vib.start(t); o.stop(t + 1.3); vib.stop(t + 1.3);
    });
    this._env(str, t, 0.004, gain, 1.0, 0.12);
    this._noiseBurst(t, { f: 3300, q: 2.5, a: 0.003, d: 0.3, gain: 0.22 * gain, rev: 0.4 });
    const br = this._gain(0);
    const blp = this._filter('lowpass', 200, 4);
    blp.frequency.setValueAtTime(200, t);
    blp.frequency.exponentialRampToValueAtTime(2200, t + 0.06);
    blp.frequency.exponentialRampToValueAtTime(260, t + 1.0);
    [61.7, 65.4, 92.5].forEach((f) => {
      const o = this._osc('sawtooth', f);
      o.connect(blp);
      o.start(t); o.stop(t + 1.2);
    });
    blp.connect(br);
    this._out(br, this.sfx, 0.5);
    this._env(br, t, 0.01, 0.24 * gain, 0.9, 0.1);
    if (big) this.stun(0.45, 1.7);
  }

  // one whispering mouth: noise through moving formants (vowels), a sibilant band (s/sh/t)
  // and an aspiration band (h/breath). plan: [[type, dur, arg, amp], ...]
  _whisperVoice(t, x, y, z, gain, plan) {
    const pn = this._panner(x, y, z, 0.55, 1.6);
    pn.connect(this.sfx);
    const rs = this._gain(0.12); pn.connect(rs); rs.connect(this.revSend);
    const n = this._noise(this.white);
    const fo = [0, 1, 2].map((k) => this._filter('bandpass', 1000, k ? 9 : 6));
    const vg = this._gain(0);
    fo.forEach((f, k) => {
      const g = this._gain([1, 0.8, 0.45][k] * 7);
      n.connect(f).connect(g).connect(vg);
    });
    const sib = this._filter('bandpass', 4000, 1.3);
    const sg = this._gain(0);
    n.connect(sib).connect(sg);
    const asp = this._filter('bandpass', 1300, 0.7);
    const ag = this._gain(0);
    n.connect(asp).connect(ag);
    const mix = this._gain(gain);
    const air = this._filter('highpass', 260, 0.7); // a whisper has no chest
    vg.connect(mix); sg.connect(mix); ag.connect(mix);
    mix.connect(air).connect(pn);
    let tt = t;
    for (const [type, d, arg, amp = 1] of plan) {
      if (type === 'v') {
        const F = VOWELS[arg];
        fo.forEach((f, k) => f.frequency.setTargetAtTime(F[k], tt, 0.012));
        vg.gain.setTargetAtTime(0.9 * amp, tt, 0.02);
        vg.gain.setTargetAtTime(0, tt + d * 0.75, 0.03);
      } else if (type === 's') {
        sib.frequency.setValueAtTime(arg, tt);
        sg.gain.setTargetAtTime(0.75 * amp, tt, 0.03);
        sg.gain.setTargetAtTime(0, tt + d * 0.8, 0.03);
      } else if (type === 't') {
        sib.frequency.setValueAtTime(arg || 4800, tt);
        sg.gain.setValueAtTime(1.1 * amp, tt);
        sg.gain.setTargetAtTime(0, tt + 0.004, 0.007);
      } else if (type === 'h') {
        ag.gain.setTargetAtTime(0.55 * amp, tt, d * 0.3);
        ag.gain.setTargetAtTime(0, tt + d * 0.6, d * 0.15);
      }
      tt += d;
    }
    n.start(t, Math.random());
    n.stop(tt + 0.4);
    return tt;
  }

  // a whisper right behind your head: a breath, unintelligible murmur, then the word — «тише»
  whisper(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const ru = getLang() !== 'en';
    const plan = [['h', 0.3, null, 0.7]];
    const syl = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < syl; i++) {
      const c = Math.random();
      if (c < 0.4) plan.push(['t', 0.03, 4200 + Math.random() * 1500, 0.6]);
      else if (c < 0.7) plan.push(['s', 0.09, Math.random() < 0.5 ? 5500 : 3000, 0.55]);
      else plan.push(['h', 0.07, null, 0.6]);
      plan.push(['v', 0.1 + Math.random() * 0.07, VOWEL_KEYS[Math.floor(Math.random() * VOWEL_KEYS.length)], 0.55 + Math.random() * 0.2]);
    }
    plan.push(['_', 0.28]);
    if (ru) plan.push(['s', 0.4, 2900, 0.8], ['_', 0.12], ['t', 0.035, 4800], ['v', 0.16, 'i'], ['s', 0.3, 2800, 0.95], ['v', 0.32, 'e', 0.85], ['h', 0.4, null, 0.45]);
    else plan.push(['s', 0.4, 2900, 0.8], ['_', 0.12], ['h', 0.1, null, 0.9], ['v', 0.2, 'a', 0.9], ['s', 0.45, 2800, 0.95], ['h', 0.35, null, 0.4]);
    this._whisperVoice(t, x, y, z, 0.3, plan);
    // a second mouth at the other ear, a breath behind the first
    const L = this.listener;
    const rx = -L.fz, rz = L.fx;
    const side = (x - L.x) * rx + (z - L.z) * rz >= 0 ? 1 : -1;
    const x2 = L.x - L.fx * 0.45 - rx * side * 0.35, z2 = L.z - L.fz * 0.45 - rz * side * 0.35;
    this._whisperVoice(t + 0.06, x2, y, z2, 0.13, plan);
  }

  // a dry branch breaking behind you: a crackle of fibres, a woody knock, a little thump.
  // close=true: then something takes one slow step, and breathes out.
  branchSnap(x, y, z, gain = 1, close = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 0.8);
    pn.connect(this.sfx);
    const s = this._gain(0.6); pn.connect(s); s.connect(this.revSend);
    const cracks = 5 + Math.floor(Math.random() * 4);
    let tt = t;
    for (let i = 0; i < cracks; i++) {
      const g = gain * (i === 0 ? 4 : 1.2 + Math.random() * 1.4);
      this._noiseBurst(tt, { type: 'highpass', f: 1200 + Math.random() * 2400, q: 0.8, a: 0.0004, d: 0.01 + Math.random() * 0.018, gain: g, dest: pn });
      tt += 0.005 + Math.random() * (i === 0 ? 0.02 : 0.014);
    }
    this._noiseBurst(t, { f: 900 + Math.random() * 600, q: 6, a: 0.0008, d: 0.09, gain: gain * 2.2, dest: pn });
    this._tone(t, { f: 170, fEnd: 70, a: 0.002, d: 0.1, gain: gain * 0.5, dest: pn });
    if (close) {
      // ...one slow, heavy step where it broke...
      const ts = t + 0.85;
      this._tone(ts, { f: 75, fEnd: 40, a: 0.003, d: 0.15, gain: 0.22 * gain, dest: pn });
      this._noiseBurst(ts, { buf: this.brown, type: 'lowpass', f: 600, a: 0.002, d: 0.09, gain: 0.3 * gain, dest: pn });
      this._noiseBurst(ts + 0.006, { type: 'highpass', f: 2800, a: 0.001, d: 0.05, gain: 0.2 * gain, dest: pn });
      // ...and a long breath out
      this.exhale(x, y + 0.5, z, 0.32 * gain, t + 1.5);
    }
  }

  // something sprints past in the dark: footfalls, panting and a snarl sweeping across your head
  runnerPass(x0, y0, z0, x1, y1, z1, dur = 1.1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x0, y0, z0, 3, 1.0);
    if (pn.positionX) {
      pn.positionX.setValueAtTime(x0, t); pn.positionX.linearRampToValueAtTime(x1, t + dur);
      pn.positionY.setValueAtTime(y0, t); pn.positionY.linearRampToValueAtTime(y1, t + dur);
      pn.positionZ.setValueAtTime(z0, t); pn.positionZ.linearRampToValueAtTime(z1, t + dur);
    } else pn.setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    pn.connect(this.sfx);
    const rs = this._gain(0.25); pn.connect(rs); rs.connect(this.revSend);
    const steps = Math.round(dur * 7);
    for (let i = 0; i < steps; i++) {
      const tt = t + i / 7 + Math.random() * 0.02;
      this._noiseBurst(tt, { buf: this.brown, type: 'lowpass', f: 700, q: 0.7, a: 0.002, d: 0.08, gain: 1.6, dest: pn });
      this._noiseBurst(tt + 0.005, { type: 'highpass', f: 2600 + Math.random() * 1500, q: 0.7, a: 0.001, d: 0.05, gain: 0.55, dest: pn });
    }
    const n = this._noise(this.pink);
    const bp = this._filter('bandpass', 760, 1.4);
    const g = this._gain(0);
    n.connect(bp).connect(g).connect(pn);
    for (let tt = t; tt < t + dur; tt += 0.19) {
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.linearRampToValueAtTime(0.65, tt + 0.06);
      g.gain.linearRampToValueAtTime(0.0001, tt + 0.17);
    }
    n.start(t, Math.random()); n.stop(t + dur + 0.1);
    const mid = t + dur * 0.45;
    const v = this._voice(mid, { f0: [[0, 135], [0.28, 100]], vowel: 'a', dur: 0.32, vib: [11, 50], jitter: 80, rasp: 0.6, q: 4, fg: 3 });
    const sg = this._gain(0);
    const sh = this._shaper(this.distSoft);
    v.connect(sh).connect(sg).connect(pn);
    this._env(sg, mid, 0.02, 0.85, 0.26, 0.05);
  }

  // death. The hit, three throats screaming out of tune and tearing in time with the strobe,
  // metal, an air blast — then your ears give out, ring, and your heart slows down.
  jumpscare(intensity = 1) {
    if (!this.ready) return;
    const t = this.now;
    const full = intensity > 0.7;
    const I = full ? intensity : intensity * 0.6;
    let bus = this.deathBus;
    if (!full) {
      bus = this._gain(0.4);
      bus.connect(this.deathBus);
    }
    this._tone(t, { f: 120, fEnd: 24, a: 0.002, d: 1.2, gain: 1.0 * I, dest: bus });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 320, q: 0.8, a: 0.001, d: 0.3, gain: 1.4 * I, dest: bus });
    this._noiseBurst(t, { type: 'highpass', f: 2500, q: 0.7, a: 0.0005, d: 0.04, gain: 0.9 * I, dest: bus });

    const scream = this._gain(1);
    const stut = this._gain(1);
    const sh = this._shaper(full ? this.distScream : this.distSoft);
    const hp = this._filter('highpass', 170, 0.7);
    const sg = this._gain(0);
    scream.connect(stut).connect(sh).connect(hp).connect(sg).connect(bus);
    const rs = this._gain(0.5); sg.connect(rs); rs.connect(this.revSend);
    if (full) {
      const sq = this._osc('square', 14);
      const sqg = this._gain(0.55);
      sq.connect(sqg).connect(stut.gain);
      sq.start(t); sq.stop(t + 0.6);
    }
    [560, 650, 800].forEach((b, i) => {
      const f0 = b * (0.97 + Math.random() * 0.06);
      const v = this._voice(t, {
        f0: [[0, f0 * 0.82], [0.07, f0 * 1.18], [0.5, f0 * 1.06], [1.45, f0 * 0.58]],
        vowel: [[0, 'A'], [0.6, 'A'], [1.4, 'o']],
        dur: 1.5, vib: [9 + i * 1.7, 55], jitter: 45, rasp: 0.5, q: 5, fg: 4,
      });
      const g = this._gain(0.34);
      v.connect(g).connect(scream);
    });
    this._env(sg, t, 0.004, 0.95 * I, 1.05, 0.42);
    if (full) {
      const a = this._osc('sawtooth', 2350);
      a.frequency.exponentialRampToValueAtTime(1500, t + 0.6);
      const rm = this._ring(a, 1730, t, 0.6);
      const bp = this._filter('bandpass', 3200, 1.1);
      const mg = this._gain(0);
      rm.connect(bp).connect(mg).connect(bus);
      this._env(mg, t, 0.003, 0.42 * I, 0.5, 0.05);
      a.start(t); a.stop(t + 0.65);
    }
    this._noiseBurst(t, { f: 5200, fEnd: 700, q: 0.7, a: 0.002, d: 0.5, gain: 0.55 * I, dest: bus });
    this.duck(0.0001, 0.05, 3, 3);
    if (full) {
      this.stun(1, 3.8);
      this.tinnitus(t + 0.35, 3.6, 0.022);
      this.heartbeat(0.55, t + 2.3, bus);
      this.heartbeat(0.32, t + 3.9, bus);
    } else this.stun(0.4, 1.8);
  }

  // ---------- ambience ----------
  // Decorrelated treetops and the wash of the near shore. All layers share
  // the existing ambience duck, stun and pause ramps.
  _outdoors(t) {
    const air=this._filter('lowpass',11500,.46);
    air.connect(this.amb);
    const wind=this._gain(1);
    wind.connect(air);
    const breeze=this._noise(forestWind(this.ctx));
    breeze.connect(wind);
    breeze.start(t);
    const shore=this._gain(0), pan=this._stereo(0);
    // A soft low wash under individual wavelets. No continuous bright surf.
    const surge=this._noise(this.brown);
    surge.playbackRate.value=.73;
    surge.connect(this._filter('bandpass',264,1.3)).connect(this._gain(.044)).connect(shore);
    shore.connect(pan).connect(air);
    surge.start(t,.87);
    // Two short, filtered wall returns for nearby actions. No feedback loop.
    const walls=this._gain(0);
    this.sfx.connect(this._filter('lowpass',4300,.52)).connect(walls);
    for(const side of [-1,1]) {
      const delay=this.ctx.createDelay(.1);
      delay.delayTime.value=side<0?.016:.029;
      walls.connect(delay).connect(this._stereo(side*.71)).connect(this.pauseGain);
    }
    this.forestMix={air,wind,shore,pan,walls,next:0,waterAt:0,fireAt:0,treesAt:t+1.5};
  }

  // Wood under tension slips in short uneven pulses. A rafter rings faster
  // and closer than a trunk, but both settle into a lower resonance.
  _woodStrain(t, dest, level, indoor=false) {
    const pitch=(indoor?245:112)*(.87+Math.random()*.32);
    const length=(indoor?.38:1.04)*(.8+Math.random()*.52);
    this._noiseBurst(t,{buf:this.brown,f:pitch*2.7,fEnd:pitch*1.6,q:4,
      a:length*.32,d:length*.9,hold:length*.21,gain:.21*level,dest});
    for (let i=0, at=0; at<length && i<18; i++) {
      const u=at/length, tension=Math.sin(u*Math.PI);
      const f=pitch*(1.09+.14*tension-.29*u+.04*Math.random());
      const gain=level*(.18+.82*tension)*(.68+.32*Math.random());
      this._tone(t+at,{f,fEnd:f*.91,gain:.012*gain,a:.006,d:.15,dest});
      this._noiseBurst(t+at,{buf:this.brown,f:f*3.23,q:6,gain:.18*gain,a:.003,d:.09,dest});
      at+=(.086-.049*tension)*(.65+.85*Math.random());
    }
  }

  forestSound(world, danger=0, heat=0) {
    const n=this.forestMix;
    if (!n || !world || world.mapId!=='forest' || this.now<n.next) return;
    const t=this.now, {x,y,z}=this.listener, L=world.lake;
    n.next=t+.11;
    const shelter=shelterAt(world.landmarks,x,z);
    const lake=L ? 1-sstep(2,20,Math.max(0,Math.hypot(L.x-x,L.z-z)-L.r)) : 0;
    const room=1-.6*shelter, space=room*(1-.59*danger);
    n.walls.gain.setTargetAtTime(shelter*.12,t,.095);
    n.air.frequency.setTargetAtTime(13100-11700*shelter,t,.15);
    n.wind.gain.setTargetAtTime(space*(this.morning?1.38:.97),t,.33);
    n.shore.gain.setTargetAtTime(lake*space,t,.5);
    n.pan.pan.setTargetAtTime(L?.r ? .66*this.panOf(L.x,L.z) : 0,t,.22);
    if (lake>.04 && t>=n.waterAt) {
      const a=Math.atan2(z-L.z,x-L.x)+(Math.random()-.5)*.49;
      const d=Math.min(L.r,Math.hypot(x-L.x,z-L.z));
      const pn=this._panner(L.x+d*Math.cos(a),L.y,L.z+d*Math.sin(a),4,.89);
      pn.connect(n.air);
      const near=lake*space;
      this._noiseBurst(t,{buf:this.brown,f:290,fEnd:615,a:.48,d:1.08,gain:.134*near,q:1.4,dest:pn});
      this._noiseBurst(t+.33,{buf:this.pink,f:870,fEnd:340,a:.12,d:.82,gain:.056*near,q:1.65,dest:pn});
      const drops=1+Math.floor(Math.random()*4);
      for(let j=0;j<drops;j++) {
        const f=490+Math.random()*660, at=t+.32+Math.random()*.75;
        this._tone(at,{f,fEnd:f*1.28,a:.002,d:.042+Math.random()*.049,gain:.012*near,dest:pn});
        this._noiseBurst(at,{buf:this.pink,f:f*1.7,q:1.7,a:.001,d:.034,gain:.04*near,dest:pn});
      }
      n.waterAt=t+1.85+Math.random()*4.1;
    }
    if (heat>.015 && Math.hypot(x,z)<13 && t>=n.fireAt) {
      const fire=this._panner(0,world.terrain.height(0,0)+.46,0,2,.98);
      fire.connect(this.amb);
      const amp=(.35+Math.random()*.65)*space*Math.min(1,heat);
      this._noiseBurst(t,{buf:this.brown,f:320,a:.07,d:.53,gain:.34*amp,dest:fire});
      for(let j=0;j<3;j++)
        this._noiseBurst(t+Math.random()*.36,{f:1400+Math.random()*4600,q:1.6,a:.0007,d:.024+Math.random()*.032,gain:.134*amp,dest:fire});
      n.fireAt=t+.17+Math.random()*.7;
    }
    if(t>=n.treesAt) {
      const a=Math.random()*Math.PI*2;
      const indoor=shelter>.55, radius=indoor?1.8:8+Math.random()*5;
      const tree=this._panner(x+radius*Math.cos(a),y+(indoor?1.4:4),z+radius*Math.sin(a),indoor?2:5,1.1);
      tree.connect(this._filter('lowpass',1750,.3)).connect(indoor?this.amb:n.air);
      if(!indoor) {
        const pitch=510+Math.random()*350;
        this._noiseBurst(t,{buf:this.brown,f:pitch,fEnd:pitch*.56,q:1.35,a:.82,d:2.4,gain:.075*space,dest:tree});
      }
      if(indoor || Math.random()<.66) this._woodStrain(t+(indoor?0:.45),tree,space,indoor);
      n.treesAt=t+6+Math.random()*9;
    }
  }

  startAmbience() {
    if (!this.ready || this.ambOn) return;
    this.ambOn = true;
    const t = this.now;
    this._outdoors(t);
    // low drone
    const dg = this._gain(.022);
    const dl = this._filter('lowpass', 240, 0.7);
    dl.connect(dg).connect(this.amb);
    [41.2, 41.75, 82.9].forEach((f, i) => {
      const o = this._osc(i === 2 ? 'triangle' : 'sine', f);
      o.connect(dl);
      o.start(t);
    });
    // tension, rising with danger: a dissonant string cluster whose voices swell independently,
    // a sub pressure that beats at 2 Hz, and a faint glassy shimmer
    const tg = this._gain(0);
    const tlp = this._filter('lowpass', 500, 0.8);
    tlp.connect(tg).connect(this.amb);
    [82.41, 87.31, 116.54, 123.47, 174.61].forEach((f) => {
      const o = this._osc('sawtooth', f);
      o.detune.value = (Math.random() - 0.5) * 18;
      const sw = this._osc('sine', 0.05 + Math.random() * 0.12);
      const swg = this._gain(0.5);
      const og = this._gain(0.5);
      sw.connect(swg).connect(og.gain);
      o.connect(og).connect(tlp);
      o.start(t); sw.start(t);
    });
    const sub = this._gain(0);
    [31, 33.1].forEach((f) => { const o = this._osc('sine', f); o.connect(sub); o.start(t); });
    sub.connect(this.amb);
    const glass = this._gain(0);
    [2093, 2117.5].forEach((f) => { const o = this._osc('sine', f); o.connect(glass); o.start(t); });
    glass.connect(this.amb);
    this.ambNodes = { dg, tg, tlp, sub, glass };
    this.nextAmbEvent = t + 4;
  }

  setAmbience(level, dread = 0) {
    if (!this.ctx) return;
    const t = this.now;
    this.amb.gain.setTargetAtTime(level, t, 0.8);
    const n = this.ambNodes;
    if (!n) return;
    n.dg.gain.setTargetAtTime(this.morning ? 0 : .021 + dread * .107, t, 1.5);
    n.tg.gain.setTargetAtTime(sstep(0.2, 0.9, dread) * 0.06, t, 0.9);
    n.tlp.frequency.setTargetAtTime(420 + dread * 1500, t, 1.0);
    n.sub.gain.setTargetAtTime(dread * dread * 0.16, t, 0.8);
    n.glass.gain.setTargetAtTime(sstep(0.3, 0.6, dread) * (1 - sstep(0.8, 1, dread)) * 0.005, t, 1.2);
  }

  // progress 0..1 through the night: the later it gets, the less of the forest is "nature"
  ambientEvent(progress = 0, force = null) {
    if (!this.ready) return;
    const L = this.listener;
    let kind = force;
    if (!kind) {
      if (Math.random() < 0.22 + progress * 0.5) kind = ['knocks', 'scream', 'steps', 'groan'][Math.floor(Math.random() * 4)];
      else {
        const r = Math.random();
        kind = r < 0.25 ? 'owl' : r < 0.45 ? 'howl' : r < 0.7 ? 'creak' : r < 0.87 ? 'snap' : 'leaves';
      }
    }
    const wrong = kind === 'knocks' || kind === 'scream' || kind === 'steps' || kind === 'groan';
    const a = Math.random() * Math.PI * 2, d = wrong ? 22 + Math.random() * 20 : 30 + Math.random() * 40;
    const x = L.x + Math.cos(a) * d, z = L.z + Math.sin(a) * d, y = L.y + 4;
    const t = this.now;
    const pn = this._panner(x, y, z, 6, 0.7);
    pn.connect(this.amb);
    const s = this._gain(0.8); pn.connect(s); s.connect(this.revSend);
    if (kind === 'owl') {
      for (let i = 0; i < 2; i++) {
        const o = this._osc('sine', 390); const g = this._gain();
        const tt = t + i * 0.45;
        o.frequency.setValueAtTime(360, tt); o.frequency.linearRampToValueAtTime(410, tt + 0.08); o.frequency.linearRampToValueAtTime(330, tt + 0.35);
        o.connect(g).connect(pn);
        this._env(g, tt, 0.04, 0.25, 0.3);
        o.start(tt); o.stop(tt + 0.5);
      }
    } else if (kind === 'howl') {
      const o = this._osc('sine', 380); const g = this._gain();
      const v = this._osc('sine', 5); const vg = this._gain(12); v.connect(vg).connect(o.frequency);
      o.frequency.setValueAtTime(300, t); o.frequency.linearRampToValueAtTime(560, t + 0.9); o.frequency.linearRampToValueAtTime(380, t + 2.8);
      o.connect(g).connect(pn);
      this._env(g, t, 0.5, 0.18, 1.6, 0.8);
      o.start(t); v.start(t); o.stop(t + 3.2); v.stop(t + 3.2);
    } else if (kind === 'creak') {
      this._woodStrain(t,pn,2.4);
    } else if (kind === 'snap') {
      this.branchSnap(x, y, z, 0.35);
    } else if (kind === 'leaves') {
      const n = this._noise(this.pink); const bp = this._filter('bandpass', 990, 1.25); const g = this._gain();
      n.connect(bp).connect(this._filter('lowpass',1900,.3)).connect(g).connect(pn);
      this._env(g, t, 0.6, 0.067, 1.2, 0.4);
      n.start(t, Math.random()); n.stop(t + 2.4);
    } else if (kind === 'knocks') {
      // somebody knocking on a tree. two, three times. nobody lives out here.
      const k = 2 + Math.floor(Math.random() * 2);
      const f = 210 + Math.random() * 70; // the same trunk every time: a struck, hollow resonance
      for (let i = 0; i < k; i++) {
        const tt = t + i * (0.34 + Math.random() * 0.08);
        this._tone(tt, { f, fEnd: f * 0.9, a: 0.001, d: 0.17, gain: 0.9, dest: pn });
        this._tone(tt, { f: f * 2.7, fEnd: f * 2.5, a: 0.001, d: 0.06, gain: 0.3, dest: pn });
        this._noiseBurst(tt, { type: 'highpass', f: 1500, a: 0.0005, d: 0.014, gain: 0.55, dest: pn });
      }
    } else if (kind === 'scream') {
      // far away, somebody (something) screams once
      const v = this._voice(t, { f0: [[0, 880], [0.3, 1080], [1.7, 500]], vowel: [[0, 'A'], [1.5, 'o']], dur: 1.8, vib: [6, 45], jitter: 30, rasp: 0.3, q: 6, fg: 3 });
      const lp = this._filter('lowpass', 2200, 0.7);
      const g = this._gain(0);
      v.connect(lp).connect(g).connect(pn);
      const r2 = this._gain(1.2); g.connect(r2); r2.connect(this.revSend);
      this._env(g, t, 0.08, 0.55, 1.2, 0.5);
    } else if (kind === 'steps') {
      // slow footsteps, walking around you in the dark
      const dir = Math.random() < 0.5 ? -1 : 1;
      const x1 = L.x + Math.cos(a + dir * 0.5) * d, z1 = L.z + Math.sin(a + dir * 0.5) * d;
      if (pn.positionX) {
        pn.positionX.setValueAtTime(x, t); pn.positionX.linearRampToValueAtTime(x1, t + 3.2);
        pn.positionZ.setValueAtTime(z, t); pn.positionZ.linearRampToValueAtTime(z1, t + 3.2);
        pn.positionY.setValueAtTime(L.y, t);
      }
      for (let i = 0; i < 6; i++) {
        const tt = t + i * (0.55 + Math.random() * 0.08);
        this._noiseBurst(tt, { buf: this.brown, type: 'lowpass', f: 650, a: 0.002, d: 0.1, gain: 3.2, dest: pn });
        this._noiseBurst(tt + 0.008, { type: 'highpass', f: 2400, a: 0.001, d: 0.06, gain: 1.0, dest: pn });
      }
    } else if (kind === 'groan') {
      // something huge and metal settling, somewhere it shouldn't be
      const o = this._osc('sawtooth', 46);
      o.frequency.linearRampToValueAtTime(58, t + 2.4);
      const tr = this._osc('sine', 7); const tg = this._gain(4); tr.connect(tg).connect(o.frequency);
      const bp = this._filter('bandpass', 260, 6);
      bp.frequency.linearRampToValueAtTime(430, t + 2.4);
      const bp2 = this._filter('bandpass', 1450, 8);
      const rm = this._ring(o, 173, t, 2.9); // rust: inharmonic sidebands
      const g = this._gain(0);
      o.connect(bp).connect(g);
      rm.connect(bp2).connect(g);
      g.connect(pn);
      this._env(g, t, 0.6, 5, 1.2, 0.9);
      o.start(t); tr.start(t); o.stop(t + 2.9); tr.stop(t + 2.9);
    }
  }

  // called every frame while playing
  update(dangerBeat, progress = 0) {
    if (!this.ready) return;
    const t = this.now;
    if (this.ambOn && t > this.nextAmbEvent) {
      this.ambientEvent(progress);
      this.nextAmbEvent = t + 7 + Math.random() * 14;
    }
    if (dangerBeat > 0.05) {
      if (t > this.nextBeat) {
        this.heartbeat(0.25 + dangerBeat * 0.55);
        const bpm = 62 + dangerBeat * 90;
        this.nextBeat = t + 60 / bpm;
      }
    } else this.nextBeat = Math.max(this.nextBeat, t);
  }

  dawn() {
    if (!this.ready) return;
    const t = this.now;
    [220, 277.2, 329.6, 440, 554.4].forEach((f, i) => this._tone(t + i * 0.4, { f, a: 2.5, d: 5, hold: 2, gain: 0.05, rev: 0.6 }));
    for (let i = 0; i < 14; i++) {
      const tt = t + 1.5 + Math.random() * 7;
      const f = 2800 + Math.random() * 1800;
      this._tone(tt, { f, fEnd: f * (0.7 + Math.random() * 0.6), a: 0.01, d: 0.12, gain: 0.04 });
      this._tone(tt + 0.15, { f: f * 1.1, fEnd: f * 0.8, a: 0.01, d: 0.1, gain: 0.03 });
    }
  }

  // ---------- morning ----------
  // daylight: no drone under the forest, birds everywhere
  setMorning(on) {
    this.morning = on;
    if (!this.ctx) return;
    const t = this.now;
    const n = this.ambNodes;
    if (n) {
      n.dg.gain.cancelScheduledValues(t);
      n.dg.gain.setTargetAtTime(on ? 0 : .021, t, on ? 0.2 : 2.5);
      n.tg.gain.setTargetAtTime(0, t, 0.3);
      n.sub.gain.setTargetAtTime(0, t, 0.3);
    }
    if (on) this.nextBird = t + 0.4;
  }

  morningTick() {
    if (!this.ready || !this.morning) return;
    const t = this.now;
    if (t < (this.nextBird || 0)) return;
    this.nextBird = t + 0.3 + Math.random() * 1.5;
    this.bird();
  }

  bird(kind = null) {
    if (!this.ready) return;
    const L = this.listener;
    const r = Math.random();
    kind = kind || (r < 0.4 ? 'chirp' : r < 0.64 ? 'trill' : r < 0.84 ? 'tsee' : r < 0.92 ? 'cuckoo' : 'pecker');
    const far = kind === 'cuckoo' || kind === 'pecker';
    const a = Math.random() * Math.PI * 2, d = far ? 35 + Math.random() * 25 : 10 + Math.random() * 28;
    const x = L.x + Math.cos(a) * d, z = L.z + Math.sin(a) * d, y = L.y + 3 + Math.random() * 7;
    const pn = this._panner(x, y, z, 6, 0.6);
    const bg = this._gain(6); // calls are synthesized quietly; this is where they get their voice
    bg.connect(pn);
    pn.connect(this.amb);
    const rs = this._gain(0.35); pn.connect(rs); rs.connect(this.revSend);
    const t = this.now;
    const dest = bg;
    if (kind === 'chirp') {
      const n = 2 + Math.floor(Math.random() * 4);
      const f0 = 3000 + Math.random() * 2200;
      const up = Math.random() < 0.5;
      for (let i = 0; i < n; i++) {
        const tt = t + i * (0.07 + Math.random() * 0.05);
        const f = f0 * (1 + (Math.random() - 0.5) * 0.12);
        this._tone(tt, { f, fEnd: f * (up ? 1.35 : 0.7), a: 0.004, d: 0.055, gain: 0.07, dest });
      }
    } else if (kind === 'trill') {
      const dur = 0.5 + Math.random() * 0.6;
      const o = this._osc('sine', 3800 + Math.random() * 1200);
      const m = this._osc('sine', 24 + Math.random() * 10);
      const mg = this._gain(500 + Math.random() * 400);
      m.connect(mg).connect(o.frequency);
      const g = this._gain(0);
      o.connect(g).connect(dest);
      this._env(g, t, 0.05, 0.05, dur * 0.6, dur * 0.3);
      o.start(t); m.start(t); o.stop(t + dur + 0.1); m.stop(t + dur + 0.1);
    } else if (kind === 'tsee') {
      // "tea-cher, tea-cher": high, low, high, low
      const reps = 2 + Math.floor(Math.random() * 2);
      const hi = 5600 + Math.random() * 900, lo = hi * 0.72;
      for (let i = 0; i < reps; i++) {
        const tt = t + i * 0.36;
        this._tone(tt, { f: hi, fEnd: hi * 0.96, a: 0.01, d: 0.1, gain: 0.05, dest });
        this._tone(tt + 0.15, { f: lo, fEnd: lo * 0.9, a: 0.01, d: 0.12, gain: 0.05, dest });
      }
    } else if (kind === 'cuckoo') {
      this._tone(t, { type: 'triangle', f: 680, fEnd: 650, a: 0.04, d: 0.22, gain: 0.1, dest });
      this._tone(t + 0.34, { type: 'triangle', f: 560, fEnd: 530, a: 0.04, d: 0.3, gain: 0.09, dest });
    } else {
      // a woodpecker, somewhere
      const n = 12 + Math.floor(Math.random() * 8);
      const f = 900 + Math.random() * 400;
      for (let i = 0; i < n; i++) {
        const tt = t + i * 0.055;
        this._tone(tt, { f, fEnd: f * 0.85, a: 0.001, d: 0.025, gain: 0.16 * (1 - i / (n * 1.6)), dest });
      }
    }
  }

  // the light dies: birds cut out, the forest holds its breath, something enormous booms far away
  dusk() {
    if (!this.ready) return;
    this.setMorning(false);
    const t = this.now;
    this.duck(0.03, 0.5, 2.2, 4);
    this._noiseBurst(t, { buf: this.pink, type: 'lowpass', f: 260, fEnd: 2600, a: 1.7, d: 0.05, gain: 0.22, dest: this.body });
    const tb = t + 1.8;
    this._tone(tb, { f: 52, fEnd: 21, a: 0.008, d: 2.8, gain: 0.95, dest: this.body });
    this._noiseBurst(tb, { buf: this.brown, type: 'lowpass', f: 220, a: 0.01, d: 2.4, gain: 1.4, dest: this.body, rev: 0.9 });
    this._noiseBurst(tb, { type: 'bandpass', f: 900, q: 0.7, a: 0.004, d: 0.5, gain: 0.25, dest: this.body, rev: 0.6 });
    [3136, 3322].forEach((f) => this._tone(tb, { f, a: 0.002, d: 2.2, gain: 0.012, dest: this.body }));
  }

  // ---------- the camp fire ----------
  // A bed of flame (brown noise under a lowpass, a breath of hiss over it) panned at the pit, plus the odd
  // crack. Returns { level(k), crackle(), stop() }: the intro drives it through the last evening and the
  // dousing — see game/intro.js.
  fire(x, y, z) {
    if (!this.ready) return { level() {}, crackle() {}, stop() {} };
    const t = this.now;
    const pn = this._panner(x, y + 0.5, z, 1.5, 1.05);
    pn.connect(this.sfx);
    const n = this._noise(this.brown);
    const lp = this._filter('lowpass', 380, 0.8);
    const g = this._gain(0);
    n.connect(lp).connect(g).connect(pn);
    const h = this._noise(this.pink); // the hiss of the flame
    const bp = this._filter('bandpass', 1350, 0.55);
    const hg = this._gain(0);
    h.connect(bp).connect(hg).connect(pn);
    n.start(t, Math.random() * 2);
    h.start(t, Math.random() * 2);
    const self = this;
    let level = 1;
    let stopped = false;
    return {
      level(k, damp = 0.14) {
        level = Math.max(0, k);
        const now = self.now;
        g.gain.setTargetAtTime(0.2 * level, now, damp);
        hg.gain.setTargetAtTime(0.035 * level, now, damp);
        lp.frequency.setTargetAtTime(300 + 420 * level, now, damp);
      },
      crackle(strength = 1) {
        if (stopped || level < 0.05) return;
        self._noiseBurst(self.now, { f: 900 + Math.random() * 1500, q: 1.4, a: 0.001, d: 0.02 + Math.random() * 0.04, gain: (0.05 + Math.random() * 0.12) * level * strength, dest: pn });
      },
      stop(damp = 1.4) {
        if (stopped) return;
        stopped = true;
        const now = self.now;
        g.gain.setTargetAtTime(0, now, damp / 3);
        hg.gain.setTargetAtTime(0, now, damp / 3);
        setTimeout(() => { try { n.stop(); h.stop(); } catch { /* */ } }, damp * 1000 + 400);
      },
    };
  }

  // water over the coals: a hard hiss that softens into steam
  steam(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y + 0.4, z, 1.2, 1.1);
    pn.connect(this.sfx);
    this._noiseBurst(t, { f: 3400, fEnd: 900, q: 0.7, a: 0.01, d: 0.9 + k * 0.7, gain: 0.3 * k, dest: pn, rev: 0.25 });
    this._noiseBurst(t + 0.02, { buf: this.brown, type: 'lowpass', f: 300, a: 0.02, d: 0.5, gain: 0.5 * k, dest: pn });
    [0, 0.11, 0.26].forEach((d, i) => this._tone(t + d, { f: 2200 + i * 700, fEnd: 900, a: 0.004, d: 0.25, gain: 0.02 * k, dest: pn }));
  }

  // a boot on the embers (or a tarp beating the flames): a soft thud and a scatter of sparks
  stomp(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y + 0.2, z, 1.6, 1.1);
    pn.connect(this.sfx);
    this._tone(t, { f: 96, fEnd: 44, a: 0.004, d: 0.22, gain: 0.5 * k, dest: pn });
    this._noiseBurst(t, { type: 'lowpass', f: 700, a: 0.002, d: 0.16, gain: 0.42 * k, dest: pn });
    for (let i = 0; i < 6; i++) this._noiseBurst(t + 0.02 + Math.random() * 0.22, { f: 1800 + Math.random() * 2600, q: 1.6, a: 0.001, d: 0.02 + Math.random() * 0.03, gain: 0.05 * k, dest: pn });
  }

  // a folded tarp / a jacket over the flames: a flat whump of cloth, then the fire's breath cut short
  whump(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y + 0.5, z, 1.4, 1.1);
    pn.connect(this.sfx);
    this._noiseBurst(t, { buf: this.pink, type: 'lowpass', f: 520, a: 0.02, d: 0.28, gain: 0.34 * k, dest: pn });
    this._noiseBurst(t + 0.03, { f: 1400, q: 0.6, a: 0.01, d: 0.2, gain: 0.06 * k, dest: pn });
  }

  // ---------- generators ----------
  // a persistent engine at (x,y,z): returns { spin(level 0..1), sputter(), stop() }
  // the enduro bike under you: a two-stroke buzz whose pitch follows the throttle, non-spatial
  // (it's your own engine — the forest hears it through playerNoise, your ears through this)
  motoOn() {
    if (!this.ready) return null;
    if (this.moto) { this.moto.on(); return this.moto; }
    const t = this.now;
    const out = this._gain(0.0001);
    out.connect(this.amb);
    const o1 = this._osc('sawtooth', 68), o2 = this._osc('square', 137);
    const lp = this._filter('lowpass', 900, 1.1);
    o1.connect(lp); o2.connect(lp); lp.connect(out);
    o1.start(t); o2.start(t);
    const self = this;
    const m = {
      on() { out.gain.setTargetAtTime(0.05, self.now, 0.2); },
      rev(k) {
        const now = self.now;
        o1.frequency.setTargetAtTime(58 + 150 * k, now, 0.09);
        o2.frequency.setTargetAtTime(117 + 300 * k, now, 0.09);
        lp.frequency.setTargetAtTime(700 + 1800 * k, now, 0.12);
        out.gain.setTargetAtTime(0.045 + 0.075 * k, now, 0.15);
      },
      off() {
        out.gain.setTargetAtTime(0.0001, self.now, 0.3);
      },
      kill() {
        m.off();
        setTimeout(() => { try { o1.stop(); o2.stop(); } catch { /* */ } }, 1400);
        self.moto = null;
      },
    };
    this.moto = m;
    m.on();
    return m;
  }

  motoLoop(k, riding) {
    if (!this.ready || !this.moto) return;
    if (riding) this.moto.rev(k);
    else this.moto.kill();
  }

  motoOff() {
    if (this.moto) this.moto.kill();
  }

  // Positional traffic for the opening. Independent of the training bike loop: skipping the film
  // stops every source, and the Doppler estimate is bounded across the film's deliberate jump cuts.
  policeSiren(x, y, z) { return this._trafficLoop(true, x, y, z); }
  filmMoto(x, y, z) { return this._trafficLoop(false, x, y, z); }
  _trafficLoop(siren, x, y, z) {
    if (!this.ready) return null;
    x = Number.isFinite(x) ? x : this.listener.x;
    y = Number.isFinite(y) ? y : this.listener.y;
    z = Number.isFinite(z) ? z : this.listener.z;
    const t = this.now, pn = this._panner(x, y, z, siren ? 12 : 5, 0.9);
    const out = this._gain(0), lp = this._filter('lowpass', siren ? 2400 : 1800, 0.7);
    const osc = this._osc(siren ? 'triangle' : 'sawtooth', siren ? 770 : 145);
    const harmonic = this._osc('sine', siren ? 1540 : 292), hg = this._gain(siren ? 0.15 : 0.35);
    const lfo = this._osc('sine', siren ? 0.9 : 19), lg = this._gain(siren ? 280 : 9);
    osc.connect(lp); harmonic.connect(hg).connect(lp);
    lfo.connect(lg).connect(osc.frequency);
    lp.connect(out).connect(pn).connect(this.sfx);
    out.gain.setTargetAtTime(siren ? 0.17 : 0.11, t, 0.12);
    const sources = [osc, harmonic, lfo]; sources.forEach((s) => s.start(t));
    let dead = false, lastT = t, lastD = Math.hypot(x - this.listener.x, z - this.listener.z);
    const self = this;
    return {
      move(px, py, pz) {
        if (dead || ![px, py, pz].every(Number.isFinite)) return;
        const now = self.now, d = Math.hypot(px - self.listener.x, pz - self.listener.z);
        const dt = now - lastT;
        const radial = dt > 0.01 ? Math.max(-45, Math.min(45, (d - lastD) / dt)) : 0;
        const doppler = 343 / (343 + radial);
        osc.frequency.setTargetAtTime((siren ? 770 : 145) * doppler, now, 0.07);
        harmonic.frequency.setTargetAtTime((siren ? 1540 : 292) * doppler, now, 0.07);
        if (pn.positionX) {
          pn.positionX.setTargetAtTime(px, now, 0.025); pn.positionY.setTargetAtTime(py, now, 0.025); pn.positionZ.setTargetAtTime(pz, now, 0.025);
        } else pn.setPosition(px, py, pz);
        lastD = d; lastT = now;
      },
      stop() {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.setTargetAtTime(0, now, 0.06);
        osc.onended = () => { for (const n of [osc, harmonic, lfo, lg, hg, lp, out, pn]) { try { n.disconnect(); } catch { /* */ } } };
        sources.forEach((s) => s.stop(now + 0.35));
      },
    };
  }

  // ---------- (5.0b) «Кортеж»: the night highway, the convoy, the blockade, the arm ----------

  // a convoy siren, where the car is: 'police' a quick wail, 'ambulance' the two-tone, 'fire' a slow deep wail.
  // { move(x, y, z), stop() } — the same bounded Doppler as the opening's traffic
  sirenLoop(kind, x, y, z) {
    if (!this.ready) return null;
    const P = {
      police: { type: 'triangle', f: 900, lfo: 'sine', rate: 0.62, depth: 330, lp: 2600, g: 0.15 },
      ambulance: { type: 'square', f: 730, lfo: 'square', rate: 0.95, depth: 115, lp: 1900, g: 0.09 },
      fire: { type: 'sawtooth', f: 610, lfo: 'triangle', rate: 0.27, depth: 250, lp: 1700, g: 0.12 },
    }[kind] || null;
    if (!P) return null;
    const t = this.now, pn = this._panner(x, y, z, 14, 0.85);
    const out = this._gain(0), lp = this._filter('lowpass', P.lp, 0.8);
    const osc = this._osc(P.type, P.f);
    const sub = this._osc('sine', P.f / 2), sg = this._gain(0.25);
    const lfo = this._osc(P.lfo, P.rate), lg = this._gain(P.depth), lg2 = this._gain(P.depth / 2);
    lfo.connect(lg).connect(osc.frequency);
    lfo.connect(lg2).connect(sub.frequency);
    osc.connect(lp); sub.connect(sg).connect(lp);
    const rs = this._gain(0.35);
    lp.connect(out).connect(pn).connect(this.sfx);
    pn.connect(rs).connect(this.revSend);
    out.gain.setTargetAtTime(P.g, t, 0.25);
    const srcs = [osc, sub, lfo];
    srcs.forEach((s) => s.start(t));
    let dead = false, lastT = t, lastD = Math.hypot(x - this.listener.x, z - this.listener.z);
    const self = this;
    return {
      move(px, py, pz) {
        if (dead || ![px, py, pz].every(Number.isFinite)) return;
        const now = self.now, d = Math.hypot(px - self.listener.x, pz - self.listener.z), dt = now - lastT;
        const radial = dt > 0.01 ? Math.max(-45, Math.min(45, (d - lastD) / dt)) : 0;
        const dop = 343 / (343 + radial);
        osc.frequency.setTargetAtTime(P.f * dop, now, 0.08);
        sub.frequency.setTargetAtTime((P.f / 2) * dop, now, 0.08);
        if (pn.positionX) {
          pn.positionX.setTargetAtTime(px, now, 0.03); pn.positionY.setTargetAtTime(py, now, 0.03); pn.positionZ.setTargetAtTime(pz, now, 0.03);
        } else pn.setPosition(px, py, pz);
        lastD = d; lastT = now;
      },
      stop(fade = 0.4) {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, fade / 3);
        srcs.forEach((s) => { try { s.stop(now + fade + 0.2); } catch { /* */ } });
      },
    };
  }

  // The car radio of chapter 1: a night station, synthesized — a slow lo-fi loop (electric piano chords, a soft
  // kit, the bass) through the same small speaker as carRadio. { tune(dur), cabin(k), crackle(k), off(fade) }:
  // crackle 0..1 breaks the station up into static (something out there is drowning it), 1 is static alone.
  nightRadio() {
    if (!this.ready) return null;
    const ctx = this.ctx;
    const vol = () => Math.pow(settings.music ?? 0.55, 1.15) * 1.5;
    const out = this._gain(0);
    out.connect(this.master);
    const cabin = this._filter('lowpass', 3400, 0.7);
    cabin.connect(out);
    const music = this._gain(0);
    const hp = this._filter('highpass', 180, 0.7);
    const peak = this._filter('peaking', 1300, 1.0);
    peak.gain.value = 4;
    const lp = this._filter('lowpass', 4200, 0.8);
    const sh = this._shaper(this.distSoft);
    const trim = this._gain(0.42);
    music.connect(hp).connect(peak).connect(lp).connect(sh).connect(trim).connect(cabin);
    const hiss = this._noise(this.pink), hissBand = this._filter('bandpass', 2600, 0.6), hissG = this._gain(0.011);
    hiss.connect(hissBand).connect(hissG).connect(cabin);
    const stat = this._noise(this.white), statBand = this._filter('bandpass', 1800, 1.6), statG = this._gain(0);
    stat.connect(statBand).connect(statG).connect(cabin);
    const t0 = this.now;
    hiss.start(t0);
    stat.start(t0);
    out.gain.setValueAtTime(0.0001, t0);
    out.gain.linearRampToValueAtTime(vol(), t0 + 0.4);
    // the loop: 72 bpm, four chords a bar each (Am9, Fmaj9, Cmaj7, G6), a soft kit with a lazy swing
    const BEAT = 60 / 72;
    const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const CH = [[45, 60, 64, 67, 71], [41, 57, 60, 64, 67], [48, 64, 67, 71, 74], [43, 59, 62, 64, 69]];
    const key = (t, m, dur, g) => {
      const f = midi(m);
      for (const [mul, gg, d] of [[1, g, dur], [2, g * 0.22, dur * 0.35], [3.01, g * 0.06, dur * 0.18]]) {
        const o = this._osc('sine', f * mul), e = this._gain(0);
        o.connect(e).connect(music);
        e.gain.setValueAtTime(0.0001, t);
        e.gain.linearRampToValueAtTime(gg, t + 0.018);
        e.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.start(t); o.stop(t + d + 0.05);
      }
    };
    const bass = (t, m, dur) => this._tone(t, { type: 'triangle', f: midi(m), a: 0.02, d: dur, gain: 0.22, dest: music });
    const kick = (t) => this._tone(t, { f: 92, fEnd: 44, a: 0.004, d: 0.28, gain: 0.5, dest: music });
    const snare = (t) => {
      this._noiseBurst(t, { f: 1900, q: 0.9, a: 0.002, d: 0.16, gain: 0.16, dest: music });
      this._tone(t, { f: 190, fEnd: 150, a: 0.002, d: 0.08, gain: 0.08, dest: music });
    };
    const hat = (t, g) => this._noiseBurst(t, { type: 'highpass', f: 7200, q: 0.7, a: 0.001, d: 0.045, gain: g, dest: music });
    let next = 0, bar = 0, playing = false, dead = false;
    const schedule = () => {
      if (dead || !playing) return;
      const now = this.now;
      while (next < now + 0.6) {
        const c = CH[bar % 4], t = next;
        bass(t, c[0], BEAT * 1.7);
        bass(t + BEAT * 2.5, c[0] + (bar % 2 ? 7 : 12), BEAT * 1.2);
        c.slice(1).forEach((m, i) => key(t + 0.02 + i * 0.035, m, BEAT * 3.6, 0.05));
        key(t + BEAT * 2.5, c[2 + (bar % 3)], BEAT * 1.4, 0.035); // a note picked out of the chord
        for (let b = 0; b < 4; b++) {
          const bt = t + b * BEAT;
          if (b === 0 || (b === 2 && bar % 2)) kick(bt);
          if (b === 2 && !(bar % 2)) kick(bt + BEAT * 0.55);
          if (b === 1 || b === 3) snare(bt);
          hat(bt, 0.05);
          hat(bt + BEAT * 0.58, 0.03); // the swing
        }
        next += BEAT * 4;
        bar++;
      }
    };
    const timer = setInterval(schedule, 120);
    let crackK = 0;
    return {
      tune: (dur = 1.4) => {
        if (dead) return;
        const n = this.now;
        statG.gain.cancelScheduledValues(n);
        statG.gain.setValueAtTime(0.0001, n);
        statG.gain.linearRampToValueAtTime(0.15, n + 0.1);
        for (let i = 0; i < 6; i++) statBand.frequency.setValueAtTime(900 + ((i * 1733) % 2600), n + (i * dur) / 6);
        statG.gain.setValueAtTime(0.15, n + dur * 0.8);
        statG.gain.linearRampToValueAtTime(0.0001, n + dur + 0.25);
        music.gain.setValueAtTime(0.0001, n + dur * 0.75);
        music.gain.linearRampToValueAtTime(1, n + dur + 0.3);
        next = n + dur * 0.8;
        playing = true;
        schedule();
      },
      cabin: (k) => {
        if (dead) return;
        const n = this.now;
        cabin.frequency.setTargetAtTime(1100 + 2300 * k, n, 0.12);
        out.gain.setTargetAtTime(vol() * (0.4 + 0.6 * k), n, 0.12);
      },
      // the station breaks up: static rises, the music drops out in bursts, the band wanders
      crackle: (k) => {
        if (dead) return;
        k = Math.max(0, Math.min(1, k));
        const n = this.now;
        if (Math.abs(k - crackK) < 0.01 && Math.random() > 0.3) return;
        crackK = k;
        const drop = Math.random() < k * 0.6;
        statG.gain.setTargetAtTime(0.012 + 0.2 * k * (drop ? 1.4 : 0.7), n, 0.05);
        music.gain.setTargetAtTime(drop ? 0.08 * (1 - k) : 1 - 0.85 * k, n, 0.04);
        statBand.frequency.setTargetAtTime(700 + Math.random() * 2600, n, 0.08);
      },
      off: (fade = 0.15) => {
        if (dead) return;
        dead = true;
        clearInterval(timer);
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        setTimeout(() => {
          try { hiss.stop(); stat.stop(); } catch { /* */ }
          try { out.disconnect(); } catch { /* */ }
        }, (fade + 0.2) * 1000);
      },
    };
  }

  // a police radio somewhere in the cordon: the beep, a voice you cannot make out, the squelch's tail
  radioSquelch(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3.5, 1.0);
    pn.connect(this.sfx);
    this._tone(t, { type: 'square', f: 1420, a: 0.002, d: 0.07, gain: 0.05, dest: pn });
    const dur = 0.9 + Math.random() * 1.1;
    const n = this._noise(this.white), bp = this._filter('bandpass', 1150, 1.3), am = this._gain(0), g = this._gain(0);
    const lfo = this._osc('square', 8 + Math.random() * 4), lfg = this._gain(0.5);
    lfo.connect(lfg).connect(am.gain);
    am.gain.value = 0.5;
    n.connect(bp).connect(am).connect(g).connect(pn);
    for (let i = 0; i < 8; i++) bp.frequency.setValueAtTime(800 + Math.random() * 1300, t + 0.1 + (i * dur) / 8);
    g.gain.setValueAtTime(0.0001, t + 0.08);
    g.gain.linearRampToValueAtTime(0.12, t + 0.12);
    g.gain.setValueAtTime(0.12, t + 0.1 + dur);
    g.gain.linearRampToValueAtTime(0.0001, t + 0.14 + dur);
    n.start(t + 0.08, Math.random()); n.stop(t + 0.2 + dur);
    lfo.start(t + 0.08); lfo.stop(t + 0.2 + dur);
    this._noiseBurst(t + 0.16 + dur, { f: 2600, q: 0.6, a: 0.002, d: 0.14, gain: 0.08, dest: pn });
  }

  // the wait: a dread under everything, two low tones beating against each other. { set(k 0..1), stop() }
  tensionDrone() {
    if (!this.ready) return null;
    const t = this.now;
    const out = this._gain(0);
    out.connect(this.sfx);
    const a = this._osc('sine', 41.2), b = this._osc('sine', 43.7), c = this._osc('triangle', 82.4);
    const cg = this._gain(0.2);
    const n = this._noise(this.brown), lp = this._filter('lowpass', 120, 0.7), ng = this._gain(0.6);
    a.connect(out); b.connect(out); c.connect(cg).connect(out);
    n.connect(lp).connect(ng).connect(out);
    const hi = this._osc('sine', 1318), hi2 = this._osc('sine', 1397), hg = this._gain(0);
    hi.connect(hg); hi2.connect(hg); hg.connect(out);
    const srcs = [a, b, c, n, hi, hi2];
    srcs.forEach((s) => s.start(t));
    let dead = false;
    return {
      set: (k) => {
        if (dead) return;
        const now = this.now;
        k = Math.max(0, Math.min(1, k));
        out.gain.setTargetAtTime(0.06 + 0.22 * k, now, 0.4);
        lp.frequency.setTargetAtTime(90 + 180 * k, now, 0.4);
        hg.gain.setTargetAtTime(0.004 * k * k, now, 0.6); // the thinnest whine on top, near the end
      },
      stop: (fade = 0.6) => {
        if (dead) return;
        dead = true;
        const now = this.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, fade / 3);
        srcs.forEach((s) => { try { s.stop(now + fade + 0.3); } catch { /* */ } });
      },
    };
  }

  // the arm, up close: the earth under it giving, and a groan too low to have come from a throat
  armGroan(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 12, 0.4, 0.6);
    const n = this._noise(this.brown), lp = this._filter('lowpass', 70, 0.9), g = this._gain(0);
    lp.frequency.setValueAtTime(60, t);
    lp.frequency.linearRampToValueAtTime(240, t + 1.2);
    lp.frequency.exponentialRampToValueAtTime(70, t + 3.6);
    n.connect(lp).connect(g).connect(o);
    this._env(g, t, 0.6, 0.5 * k, 3.0, 0.5);
    n.start(t, Math.random() * 2); n.stop(t + 4.4);
    this._tone(t + 0.2, { type: 'sawtooth', f: 37, fEnd: 26, a: 0.9, hold: 0.8, d: 2.4, gain: 0.09 * k, dest: o, rev: 0.6, detune: -10 });
    this._tone(t + 0.35, { type: 'sawtooth', f: 55, fEnd: 41, a: 0.8, hold: 0.6, d: 2.0, gain: 0.05 * k, dest: o, rev: 0.6, detune: 13 });
    for (let i = 0; i < 3; i++) this._noiseBurst(t + 0.3 + Math.random() * 1.6, { buf: this.brown, type: 'lowpass', f: 420, a: 0.02, d: 0.4, gain: 0.12 * k, dest: o }); // the wet creak of it
  }

  // it comes down on a car: a blow you feel, the roof folding, the glass going, the bits coming down after
  armSlam(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 10, 0.45, 0.8);
    this._tone(t, { f: 54, fEnd: 20, a: 0.004, d: 1.4, gain: 0.95 * k, dest: o, rev: 0.4 });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 900, fEnd: 80, a: 0.003, d: 0.9, gain: 1.1 * k, dest: o, rev: 0.5 });
    for (const [f, d] of [[183, 0.9], [262, 1.2], [397, 0.7], [523, 0.5]]) this._tone(t + 0.01, { type: 'square', f, fEnd: f * 0.82, a: 0.002, d, gain: 0.05 * k, dest: o, rev: 0.6 });
    for (let i = 0; i < 10; i++) this._noiseBurst(t + i * 0.025 + Math.random() * 0.03, { f: 1500 + Math.random() * 3800, q: 3 + Math.random() * 5, a: 0.0008, d: 0.05 + Math.random() * 0.12, gain: 0.5 * k, dest: o });
    for (let i = 0; i < 16; i++) this._noiseBurst(t + 0.04 + Math.random() * 0.7, { type: 'highpass', f: 4200 + Math.random() * 4500, q: 1, a: 0.0005, d: 0.03 + Math.random() * 0.08, gain: 0.22 * k, dest: o }); // glass
    for (let i = 0; i < 6; i++) this._noiseBurst(t + 0.4 + i * 0.22 + Math.random() * 0.2, { buf: this.brown, type: 'lowpass', f: 320, a: 0.01, d: 0.35, gain: 0.25 * k, dest: o }); // what comes down after
  }

  // metal dragged along asphalt: a grinding shriek with a stutter in it
  metalScrape(x, y, z, dur = 1.6) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 8, 0.5, 0.6);
    const n = this._noise(this.white), bp = this._filter('bandpass', 2300, 5), am = this._gain(0.6), g = this._gain(0);
    const lfo = this._osc('square', 23), lg = this._gain(0.4);
    lfo.connect(lg).connect(am.gain);
    n.connect(bp).connect(am).connect(g).connect(o);
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.linearRampToValueAtTime(3100, t + dur);
    this._env(g, t, 0.05, 0.3, dur * 0.6, dur * 0.4);
    n.start(t, Math.random()); n.stop(t + dur + 0.2);
    lfo.start(t); lfo.stop(t + dur + 0.2);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 300, a: 0.02, d: dur, gain: 0.35, dest: o });
  }

  // tyres losing their grip on the asphalt
  tyreScreech(x, y, z, dur = 1.0) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 5, 0.7, 0.4);
    const n = this._noise(this.pink), bp = this._filter('bandpass', 1700, 11), g = this._gain(0);
    bp.frequency.setValueAtTime(1600, t);
    bp.frequency.linearRampToValueAtTime(2300, t + dur * 0.4);
    bp.frequency.linearRampToValueAtTime(1900, t + dur);
    n.connect(bp).connect(g).connect(o);
    this._env(g, t, 0.06, 0.55, dur * 0.5, dur * 0.4);
    n.start(t, Math.random()); n.stop(t + dur + 0.2);
  }

  // a car horn in the queue, leaned on
  filmHorn(x, y, z, dur = 0.5) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 6, 0.6, 0.3);
    for (const f of [415, 493]) this._tone(t, { type: 'square', f, a: 0.01, hold: dur, d: 0.08, gain: 0.05, dest: o });
  }

  // ---------- (5.0c) «Грунтовка»: the chase, the roots, the car on the ruts ----------

  // the arm coming after you along the road: the ground grinding under it, a groan in it, where it is.
  // { move(x, y, z), set(k 0..1), stop() }
  chaseRumble() {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._panner(this.listener.x, this.listener.y, this.listener.z, 10, 0.55);
    const out = this._gain(0);
    out.connect(pn).connect(this.sfx);
    const rs = this._gain(0.3);
    pn.connect(rs).connect(this.revSend);
    const n = this._noise(this.brown), lp = this._filter('lowpass', 130, 0.8), ng = this._gain(0.9);
    n.connect(lp).connect(ng).connect(out);
    const o = this._osc('sawtooth', 31), olp = this._filter('lowpass', 160, 1), og = this._gain(0.35);
    o.connect(olp).connect(og).connect(out);
    const am = this._osc('sine', 0.7), amg = this._gain(0.4);
    am.connect(amg).connect(ng.gain);
    const cr = this._noise(this.white), cbp = this._filter('bandpass', 900, 3), cg = this._gain(0);
    cr.connect(cbp).connect(cg).connect(out); // the crackle of what it breaks
    const srcs = [n, o, am, cr];
    srcs.forEach((q) => q.start(t));
    let dead = false;
    const self = this;
    return {
      move(x, y, z) {
        if (dead || ![x, y, z].every(Number.isFinite)) return;
        const now = self.now;
        if (pn.positionX) {
          pn.positionX.setTargetAtTime(x, now, 0.05); pn.positionY.setTargetAtTime(y, now, 0.05); pn.positionZ.setTargetAtTime(z, now, 0.05);
        } else pn.setPosition(x, y, z);
      },
      set(k) {
        if (dead) return;
        const now = self.now;
        k = Math.max(0, Math.min(1, k));
        out.gain.setTargetAtTime(0.55 * k, now, 0.25);
        lp.frequency.setTargetAtTime(90 + 140 * k, now, 0.3);
        cg.gain.setTargetAtTime(0.05 * k * (Math.random() < 0.5 ? 1 : 0.2), now, 0.04);
        cbp.frequency.setTargetAtTime(500 + Math.random() * 1600, now, 0.05);
      },
      stop() {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, 0.2);
        srcs.forEach((q) => { try { q.stop(now + 1); } catch { /* */ } });
      },
    };
  }

  // the car on a dirt road: gravel under the tyres, louder and rougher off it. { set(v m/s, off), stop() }
  gravelRoll() {
    if (!this.ready) return null;
    const t = this.now;
    const out = this._gain(0);
    out.connect(this.sfx);
    const n = this._noise(this.pink), bp = this._filter('bandpass', 700, 0.8);
    const n2 = this._noise(this.brown), lp = this._filter('lowpass', 160, 0.7), g2 = this._gain(0.8);
    n.connect(bp).connect(out);
    n2.connect(lp).connect(g2).connect(out);
    n.start(t);
    n2.start(t);
    let dead = false;
    const self = this;
    return {
      set(v, off = false) {
        if (dead) return;
        const now = self.now, k = Math.min(1, Math.abs(v) / 15);
        out.gain.setTargetAtTime(k * (off ? 0.16 : 0.09), now, 0.1);
        bp.frequency.setTargetAtTime(500 + 900 * k + (off ? 300 : 0), now, 0.1);
        bp.Q.setTargetAtTime(off ? 0.5 : 0.9, now, 0.2);
      },
      stop() {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.setTargetAtTime(0, now, 0.1);
        try { n.stop(now + 0.6); n2.stop(now + 0.6); } catch { /* */ }
      },
    };
  }

  // the road swelling: the earth giving from underneath, a crunch that climbs, roots tearing
  rootSwell(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 7, 0.6, 0.3);
    const n = this._noise(this.brown), lp = this._filter('lowpass', 60, 1.2), g = this._gain(0);
    lp.frequency.setValueAtTime(60, t);
    lp.frequency.linearRampToValueAtTime(420, t + 1.15);
    n.connect(lp).connect(g).connect(o);
    this._env(g, t, 0.9, 0.6, 0.35, 0.2);
    n.start(t, Math.random()); n.stop(t + 1.6);
    for (let i = 0; i < 9; i++) this._noiseBurst(t + 0.2 + (i / 9) * 0.95 + Math.random() * 0.05, { f: 700 + Math.random() * 1800, q: 4, a: 0.001, d: 0.03 + Math.random() * 0.04, gain: 0.12 + i * 0.03, dest: o });
  }

  // ...and out of it: the ground bursting, a wet lash
  rootStrike(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 7, 0.6, 0.5);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 1100, fEnd: 120, a: 0.002, d: 0.5, gain: 1.1, dest: o, rev: 0.4 });
    this._tone(t, { f: 70, fEnd: 30, a: 0.003, d: 0.5, gain: 0.6, dest: o });
    this._noiseBurst(t + 0.05, { f: 2400, fEnd: 700, q: 1.5, a: 0.004, d: 0.22, gain: 0.35, dest: o }); // the lash
    for (let i = 0; i < 8; i++) this._noiseBurst(t + 0.15 + Math.random() * 0.6, { buf: this.brown, type: 'lowpass', f: 400, a: 0.005, d: 0.12, gain: 0.18, dest: o }); // clods coming down
  }

  // the car into something: a dull thud in the body, the springs, a rattle of glass and tin
  carHit(x, y, z, k = 0.5) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 4, 0.8, 0.2);
    this._tone(t, { f: 95, fEnd: 45, a: 0.002, d: 0.35, gain: 0.7 * k, dest: o });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 700, a: 0.002, d: 0.25, gain: 0.9 * k, dest: o });
    this._tone(t + 0.01, { type: 'square', f: 230, fEnd: 190, a: 0.002, d: 0.3, gain: 0.04 * k, dest: o });
    for (let i = 0; i < Math.round(4 + 8 * k); i++) this._noiseBurst(t + 0.02 + Math.random() * 0.3, { type: 'highpass', f: 3500 + Math.random() * 4000, a: 0.0005, d: 0.03, gain: 0.12 * k, dest: o });
  }

  // (5.0d) the car into the pine: the whole body folding at once — a deep blow, sheet metal tearing, the glass
  // going, and things in the cabin still falling a moment later
  crashSmash(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 6, 0.6, 0.6);
    this._tone(t, { f: 72, fEnd: 26, a: 0.002, d: 0.9, gain: 1.4, dest: o });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 900, fEnd: 90, a: 0.002, d: 0.7, gain: 1.5, dest: o, rev: 0.5 });
    this._noiseBurst(t + 0.02, { f: 1800, fEnd: 500, q: 2, a: 0.004, d: 0.5, gain: 0.5, dest: o }); // the metal
    this._tone(t + 0.03, { type: 'square', f: 180, fEnd: 120, a: 0.002, d: 0.6, gain: 0.07, dest: o });
    for (let i = 0; i < 22; i++) this._noiseBurst(t + 0.03 + Math.random() * 0.5, { type: 'highpass', f: 3000 + Math.random() * 5000, a: 0.0005, d: 0.02 + Math.random() * 0.05, gain: 0.18, dest: o }); // glass
    for (let i = 0; i < 5; i++) this._noiseBurst(t + 0.7 + Math.random() * 1.2, { buf: this.brown, type: 'lowpass', f: 700, a: 0.003, d: 0.08, gain: 0.2, dest: o }); // settling
    // and in you: a blow on the body bus
    this._tone(t, { f: 58, fEnd: 24, a: 0.002, d: 0.8, gain: 1.0, dest: this.body });
  }

  // the ring after it: a high whine that fills everything, then slowly lets the world back. { set(k), stop() }
  ringing() {
    if (!this.ready) return null;
    const t = this.now;
    const out = this._gain(0);
    out.connect(this.body);
    const o1 = this._osc('sine', 4180), o2 = this._osc('sine', 4235); // two close tones: it beats, like ears do
    o1.connect(out); o2.connect(out);
    o1.start(t); o2.start(t);
    out.gain.setTargetAtTime(0.09, t, 0.02);
    let dead = false;
    const self = this;
    return {
      set(k) {
        if (dead) return;
        out.gain.setTargetAtTime(0.09 * Math.max(0, k), self.now, 0.3);
      },
      stop(fade = 1.5) {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, fade / 4);
        try { o1.stop(now + fade + 0.5); o2.stop(now + fade + 0.5); } catch { /* */ }
      },
    };
  }

  // a rope tied to a post taking a body's weight: hemp creaking against wood. k: how hard it was pulled
  ropeCreak(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 3, 1.0, 0.25);
    const f = 300 + Math.random() * 220;
    this._noiseBurst(t, { type: 'bandpass', f, fEnd: f * 0.7, q: 7, a: 0.03, d: 0.22 + Math.random() * 0.1, gain: 0.5 * k, dest: o });
    this._tone(t + 0.02, { type: 'sawtooth', f: f * 0.5, fEnd: f * 0.42, a: 0.03, d: 0.18, gain: 0.025 * k, dest: o }); // the wood answering
  }

  // the keeper's boots: slow and heavy, a man who knows the ground
  keeperStep(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 4, 1.0, 0.3);
    this._tone(t, { f: 90, fEnd: 50, a: 0.004, d: 0.12, gain: 0.32 * k, dest: o });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 520, a: 0.004, d: 0.14, gain: 0.5 * k, dest: o });
    if (Math.random() < 0.5) this._noiseBurst(t + 0.04, { type: 'bandpass', f: 1200 + Math.random() * 800, q: 3, a: 0.002, d: 0.04, gain: 0.08 * k, dest: o }); // a twig
  }

  // his lantern's bail squeaking in its ring as it swings
  lanternSqueak(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 3, 1.1, 0.2);
    const f = 1700 + Math.random() * 500;
    this._tone(t, { f, fEnd: f * 1.12, a: 0.03, d: 0.12, gain: 0.035, dest: o });
    this._tone(t + 0.16, { f: f * 1.1, fEnd: f * 0.96, a: 0.03, d: 0.1, gain: 0.025, dest: o });
  }

  // (5.0g) a trunk splitting in the dark where the thing is moving: a dry crack, a creak, splinters. k: how near
  treeCrack(x, y, z, k = 0.7) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 9, 0.6, 0.6);
    this._noiseBurst(t, { type: 'highpass', f: 1400, a: 0.0008, d: 0.05 + Math.random() * 0.04, gain: 0.55 * k, dest: o }); // the crack
    this._noiseBurst(t + 0.01, { buf: this.brown, type: 'lowpass', f: 600, fEnd: 180, a: 0.002, d: 0.25, gain: 0.5 * k, dest: o });
    const f = 160 + Math.random() * 120;
    this._tone(t + 0.04, { type: 'sawtooth', f, fEnd: f * 0.6, a: 0.02, d: 0.3 + Math.random() * 0.3, gain: 0.03 * k, dest: o }); // the wood groaning
    for (let i = 0; i < 3 + Math.floor(Math.random() * 4); i++) this._noiseBurst(t + 0.05 + Math.random() * 0.35, { type: 'bandpass', f: 2200 + Math.random() * 2500, q: 2, a: 0.001, d: 0.02, gain: 0.12 * k, dest: o }); // splinters
  }

  // crows startled out of the crowns: wings beating hard, two or three harsh calls
  crowsFlush(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 10, 0.6, 0.5);
    for (let i = 0; i < 14; i++) this._noiseBurst(t + i * 0.05 + Math.random() * 0.03, { type: 'bandpass', f: 700 + Math.random() * 500, q: 1.2, a: 0.004, d: 0.04, gain: 0.14, dest: o }); // wings
    for (let i = 0; i < 3; i++) {
      const tt = t + 0.15 + i * (0.22 + Math.random() * 0.2), f = 620 + Math.random() * 180;
      this._tone(tt, { type: 'sawtooth', f, fEnd: f * 0.72, a: 0.01, d: 0.16, gain: 0.05, dest: o }); // caw
      this._noiseBurst(tt, { type: 'bandpass', f: f * 2, q: 3, a: 0.01, d: 0.14, gain: 0.08, dest: o });
    }
  }

  // a pine coming down across the road: the trunk giving at its foot, a long tearing creak, the crown thrashing
  // through the others, the ground taking it
  treeFall(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 10, 0.5, 0.7);
    this.treeCrack(x, y, z, 1.2);
    this._noiseBurst(t + 0.05, { type: 'bandpass', f: 260, fEnd: 140, q: 6, a: 0.1, d: 0.8, gain: 0.45, dest: o });
    this._tone(t + 0.05, { type: 'sawtooth', f: 120, fEnd: 70, a: 0.1, d: 0.8, gain: 0.05, dest: o });
    for (let i = 0; i < 10; i++) this._noiseBurst(t + 0.4 + i * 0.05, { type: 'bandpass', f: 900 + Math.random() * 900, q: 1, a: 0.01, d: 0.08, gain: 0.15, dest: o }); // the crown in the branches
    this._tone(t + 0.95, { f: 70, fEnd: 30, a: 0.002, d: 0.6, gain: 1.0, dest: o }); // down
    this._noiseBurst(t + 0.95, { buf: this.brown, type: 'lowpass', f: 500, a: 0.002, d: 0.5, gain: 0.9, dest: o, rev: 0.5 });
  }

  // (5.0f) the bog closing over a rider: a heavy wet swallow, bubbles coming up after
  bogGulp(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 5, 0.8, 0.4);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 380, fEnd: 120, a: 0.01, d: 0.6, gain: 0.9, dest: o });
    this._tone(t + 0.05, { f: 90, fEnd: 40, a: 0.01, d: 0.5, gain: 0.4, dest: o });
    for (let i = 0; i < 7; i++) this._tone(t + 0.6 + i * 0.18 + Math.random() * 0.1, { f: 300 + Math.random() * 400, fEnd: 700 + Math.random() * 500, a: 0.004, d: 0.06, gain: 0.06, dest: o }); // the bubbles
  }

  // (5.0e) a piece of the map changing hands: dry paper, folded and unfolded
  paperRustle(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 2.5, 1.2, 0.1);
    for (let i = 0; i < 4; i++) this._noiseBurst(t + i * 0.06 + Math.random() * 0.04, { type: 'bandpass', f: 2600 + Math.random() * 2400, q: 1.2, a: 0.004, d: 0.05 + Math.random() * 0.05, gain: 0.16, dest: o });
  }

  // the bog gate's two leaves swinging open: old hinges, a long groan, wood knocking at the end
  gateSwing(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 6, 0.7, 0.4);
    for (let i = 0; i < 2; i++) {
      const f = 210 + i * 70;
      this._noiseBurst(t + i * 0.3, { type: 'bandpass', f, fEnd: f * 0.6, q: 9, a: 0.1, d: 1.6, gain: 0.35, dest: o });
      this._tone(t + i * 0.3, { type: 'sawtooth', f: f * 0.5, fEnd: f * 0.36, a: 0.1, d: 1.4, gain: 0.03, dest: o });
    }
    this._noiseBurst(t + 2.5, { buf: this.brown, type: 'lowpass', f: 500, a: 0.003, d: 0.2, gain: 0.5, dest: o }); // the leaves against their stops
  }

  // a lamp on the causeway coming on: the click of its switch, a filament's tick
  lampOn(x, y, z) {
    if (!this.ready) return;
    const t = this.now, o = this._far(x, y, z, 6, 0.8, 0.4);
    this._noiseBurst(t, { type: 'highpass', f: 3000, a: 0.0005, d: 0.02, gain: 0.25, dest: o });
    this._tone(t + 0.01, { f: 100, fEnd: 100, a: 0.01, d: 0.25, gain: 0.04, dest: o });
  }

  genHum(x, y, z, spinning = false) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.15);
    pn.connect(this.amb);
    const out = this._gain(0);
    out.connect(pn);
    const o1 = this._osc('sawtooth', 52), o2 = this._osc('sawtooth', 104.5);
    const lp = this._filter('lowpass', 460, 1.3);
    const am = this._gain(0.6);
    const lfo = this._osc('square', 13);
    const lfoG = this._gain(0.38);
    lfo.connect(lfoG).connect(am.gain);
    o1.connect(lp); o2.connect(lp);
    lp.connect(am).connect(out);
    const n = this._noise(this.white);
    const bp = this._filter('bandpass', 2300, 1.5);
    const ng = this._gain(0.035);
    n.connect(bp).connect(ng).connect(am);
    const srcs = [o1, o2, lfo, n];
    srcs.forEach((q) => q.start(t));
    const self = this;
    const set = (lvl, tc = 0.25) => {
      lvl = Number.isFinite(lvl) ? Math.min(1, Math.max(0, lvl)) : 0;
      const now = self.now;
      o1.frequency.setTargetAtTime(30 + 22 * lvl, now, tc);
      o2.frequency.setTargetAtTime(60 + 44.5 * lvl, now, tc);
      lfo.frequency.setTargetAtTime(6 + 7 * lvl, now, tc);
      lp.frequency.setTargetAtTime(260 + 200 * lvl, now, tc);
      out.gain.setTargetAtTime(0.03 + 0.17 * lvl, now, tc);
    };
    if (spinning) set(0.05, 0.05);
    else set(1, 0.4);
    let dead = false;
    return {
      spin(lvl) { if (!dead) set(Math.min(1, Math.max(0, lvl)), 0.3); },
      sputter() {
        if (dead) return;
        const now = self.now;
        // it catches, misses, catches, and runs down to nothing
        for (let i = 0; i < 7; i++) {
          const tt = now + i * 0.19;
          out.gain.setValueAtTime(i % 2 ? 0.04 : 0.2 * (1 - i / 9), tt);
          o1.frequency.setValueAtTime(52 - i * 4.2, tt);
          lfo.frequency.setValueAtTime(13 - i * 1.3, tt);
        }
        out.gain.setTargetAtTime(0, now + 1.35, 0.12);
      },
      stop() {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, 0.15);
        srcs.forEach((q) => { try { q.stop(now + 0.8); } catch { /* */ } });
      },
    };
  }

  genStart(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 0.9);
    pn.connect(this.sfx);
    const rs = this._gain(0.4); pn.connect(rs); rs.connect(this.revSend);
    // starter whine, two coughs, then it catches
    for(let j=0;j<9;j++) {
      const at=t+.14+j*.099-j*j*.0043;
      this._noiseBurst(at,{buf:this.brown,f:167+j*18,q:.89,a:.002,d:.098,gain:.43,dest:pn});
      this._noiseBurst(at+.018,{f:1630,q:1.58,a:.001,d:.034,gain:.118,dest:pn});
    }
    const st = this._osc('sawtooth', 170);
    st.frequency.exponentialRampToValueAtTime(420, t + 0.6);
    const sbp = this._filter('bandpass', 900, 2);
    const sg = this._gain(0);
    st.connect(sbp).connect(sg).connect(pn);
    this._env(sg, t, 0.04, 0.115, 0.12, 0.45);
    st.start(t); st.stop(t + 0.7);
    [0.22, 0.46].forEach((d) => this._noiseBurst(t + d, { buf: this.brown, type: 'lowpass', f: 320, a: 0.005, d: 0.16, gain: 1.6, dest: pn }));
    this._noiseBurst(t + 0.68, { buf: this.brown, type: 'lowpass', f: 420, a: 0.004, d: 0.3, gain: 2.0, dest: pn });
    this._noiseBurst(t + 0.7, { type: 'highpass', f: 3000, a: 0.0006, d: 0.02, gain: 0.5, dest: pn }); // relay
    // the lamp: a hot filament tink and mains hum swelling up
    this._tone(t + 0.85, { f: 3700, a: 0.001, d: 0.35, gain: 0.05, dest: pn });
    [100, 150].forEach((f, i) => this._tone(t + 0.8, { f, a: 0.3, d: 1.2, hold: 0.4, gain: i ? 0.03 : 0.05, dest: pn }));
    // and in your chest: relief (a warm chord that doesn't quite resolve)
    [196, 246.9, 293.7, 370].forEach((f, i) => this._tone(t + 0.75 + i * 0.06, { type: 'triangle', f, a: 0.6, d: 2.6, hold: 0.4, gain: 0.035, dest: this.body, rev: 0.7 }));
  }

  // ---------------- the pumps (3.0l) ----------------
  // A pump is not a generator, and it must never sound like one: there is no mains hum in it, nothing idles,
  // nothing beeps. What you hear is a cylinder pulling water — a slow double stroke of air and the valve
  // knocking shut — and the wash of the water it is moving, running away somewhere out of sight.
  pumpRun(x, y, z, lvl = 1) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.amb);
    const out = this._gain(0);
    out.connect(pn);
    // the stroke: air in the cylinder, a valve shutting on every half cycle
    const air = this._noise(this.brown);
    const airBp = this._filter('bandpass', 260, 1.1);
    const airAm = this._gain(0.5);
    const stroke = this._osc('square', 1.9);
    const strokeG = this._gain(0.42);
    const airG = this._gain(0.55);
    stroke.connect(strokeG).connect(airAm.gain);
    air.connect(airBp).connect(airAm).connect(airG).connect(out);
    // the body of the machine under it: a knock, not a note
    const knock = this._osc('sawtooth', 44);
    const knockLp = this._filter('lowpass', 150, 1.8);
    const knockAm = this._gain(0.5);
    const knockG = this._gain(0.09);
    const kAm = this._osc('square', 1.9);
    const kAmG = this._gain(0.45);
    kAm.connect(kAmG).connect(knockAm.gain);
    knock.connect(knockLp).connect(knockAm).connect(knockG).connect(out);
    // the water: a wash, and the slap of it going away down the drain
    const water = this._noise(this.pink);
    const wBp = this._filter('bandpass', 780, 0.9);
    const wG = this._gain(0.16);
    water.connect(wBp).connect(wG).connect(out);
    const slur = this._osc('sine', 5.3);
    const slurG = this._gain(0.05);
    const slurAm = this._gain(0.5);
    slur.connect(slurG).connect(slurAm.gain);
    const w2 = this._noise(this.pink);
    const w2Bp = this._filter('bandpass', 1500, 1.6);
    const w2G = this._gain(0.1);
    w2.connect(w2Bp).connect(w2G).connect(slurAm).connect(out);
    const srcs = [air, stroke, knock, kAm, water, slur, w2];
    for (const s of srcs) s.start(t);
    const self = this;
    const set = (k, tc = 0.3) => {
      const v = Math.min(1, Math.max(0, k));
      const now = self.now;
      const hz = 1.35 + 1.15 * v;
      stroke.frequency.setTargetAtTime(hz, now, tc);
      kAm.frequency.setTargetAtTime(hz, now, tc);
      airBp.frequency.setTargetAtTime(220 + 180 * v, now, tc);
      wBp.frequency.setTargetAtTime(620 + 260 * v, now, tc);
      out.gain.setTargetAtTime(0.1 + 0.5 * v, now, tc);
    };
    set(lvl, 0.2);
    let dead = false;
    return {
      level(k) { if (!dead) set(k); },
      // a body of water moves: the suction takes, or the level drops another hand's width
      glug(pos) {
        if (dead) return;
        const now = self.now;
        const p = pos || null;
        self._noiseBurst(now, { buf: self.brown, type: 'bandpass', f: 420, q: 1.6, a: 0.01, d: 0.3, gain: 0.9, dest: pn });
        self._tone(now + 0.02, { f: 120, fEnd: 62, a: 0.01, d: 0.26, gain: 0.16, dest: pn });
        if (p && pn.positionX) {
          pn.positionX.setTargetAtTime(p.x, now, 0.2);
          pn.positionZ.setTargetAtTime(p.z, now, 0.2);
        }
      },
      stop(fade = 0.8) {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, Math.max(0.05, fade * 0.3));
        for (const s of srcs) { try { s.stop(now + fade + 0.4); } catch { /* */ } }
      },
    };
  }

  // starting one by hand: the lever, the pin taking the load, three strokes while it primes, and then the
  // water coming up the suction line — a rush that settles into the running voice.
  pumpStart(x, y, z) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    this._tone(t, { f: 240, fEnd: 118, a: 0.002, d: 0.14, gain: 0.5, dest: pn }); // the lever
    this._noiseBurst(t, { type: 'bandpass', f: 1500, q: 3, a: 0.001, d: 0.05, gain: 0.35, dest: pn });
    this._noiseBurst(t + 0.07, { type: 'bandpass', f: 900, q: 4, a: 0.001, d: 0.09, gain: 0.3, dest: pn }); // the pin
    for (let i = 0; i < 3; i++) {
      const tt = t + 0.24 + i * 0.52;
      this._noiseBurst(tt, { buf: this.brown, type: 'lowpass', f: 300, a: 0.004, d: 0.17, gain: 1.2, dest: pn });
      this._noiseBurst(tt + 0.03, { type: 'bandpass', f: 1300, q: 2.5, a: 0.001, d: 0.05, gain: 0.28, dest: pn });
    }
    const r = this._noise(this.pink);
    const bp = this._filter('bandpass', 380, 0.8);
    const g = this._gain(0);
    r.connect(bp).connect(g).connect(pn);
    bp.frequency.setValueAtTime(380, t + 1.2);
    bp.frequency.linearRampToValueAtTime(1100, t + 2.0);
    g.gain.setValueAtTime(0.0001, t + 1.2);
    g.gain.linearRampToValueAtTime(0.42, t + 1.8);
    g.gain.setTargetAtTime(0.05, t + 2.8, 0.6);
    r.start(t + 1.2);
    r.stop(t + 7.5);
    return { stop() { try { r.stop(); } catch { /* */ } } };
  }

  // A pull can be sent as a success flag or as a numeric stroke strength.
  // Only a full stroke catches. A partial pull must still play the sputter.
  cordPull(x, y, z, k = 0.6) {
    if (!this.ready) return;
    const ok = k === true || (typeof k === 'number' && k >= 1);
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.1);
    pn.connect(this.sfx);
    this._noiseBurst(t, { type: 'bandpass', f: 1100, fEnd: 3600, q: 2, a: 0.03, d: 0.18, gain: 0.5, dest: pn }); // the cord zips out
    for(let j=0;j<6;j++) {
      this._noiseBurst(t+.041+j*.016+j*j*.002,{f:2180-j*140,q:2.6,a:.001,d:.029,gain:.21,dest:pn});
    }
    if (ok) return; // genStart takes it from here
    for (let i = 0; i < 4; i++) {
      this._noiseBurst(t + 0.18 + i * 0.075, { buf: this.brown, type: 'lowpass', f: 300, a: 0.004, d: 0.07, gain: 1.0 * (1 - i / 4.5), dest: pn });
    }
    this._noiseBurst(t + 0.5, { buf: this.pink, type: 'bandpass', f: 500, q: 0.8, a: 0.05, d: 0.5, gain: 0.15, dest: pn }); // exhaust sigh
  }

  clank(x, y, z, heavy = 0.6) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.2);
    pn.connect(this.sfx);
    this._noiseBurst(t+.028,{f:740,fEnd:340,q:1.1,a:.002,d:.074,gain:.36*heavy,dest:pn});
    this._noiseBurst(t+.085,{f:2560,q:2.6,a:.001,d:.032,gain:.135*heavy,dest:pn});
    const f = 405 + Math.random() * 196;
    [[1, 0.32, 0.22], [2.76, 0.18, 0.14], [5.4, 0.09, 0.08], [8.93, 0.05, 0.05]].forEach(([m, d, g]) => {
      this._tone(t, { f: f * m, a: 0.001, d: d * (0.7 + heavy * 0.6), gain: g * heavy * 1.52, dest: pn });
    });
    this._noiseBurst(t, { type: 'highpass', f: 2800, a: 0.0005, d: 0.012, gain: 0.9 * heavy, dest: pn });
  }

  glug(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2, 1.3);
    pn.connect(this.sfx);
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      const tt = t + i * (0.09 + Math.random() * 0.06);
      this._noiseBurst(tt+.015,{buf:this.pink,f:810+Math.random()*1900,a:.012,d:.14,gain:.34,q:.83,dest:pn});
      const f = 180 + Math.random() * 140;
      this._tone(tt, { f, fEnd: f * 2.1, a: 0.004, d: 0.067, gain: 0.092, dest: pn });
    }
    this._noiseBurst(t, { buf: this.pink, type: 'lowpass', f: 700, a: 0.08, d: 0.4, hold: 0.2, gain: 0.25, dest: pn });
  }

  // ---------- the Angler (the man with the lantern) ----------
  // no beast-voice for him: cloth, rope, weight and one piece of steel. He is a man at work.

  // he has found his loner and is on his way: the borrowed sting (angler-found.mp3), from
  // where he stepped out of the trees — far off, but everyone in earshot should feel it.
  // Until the recording lands (or if it never does) a plain synthesized sting stands in.
  anglerFound(x, y, z, I = 1) {
    if (!this.ready) return;
    this._loadAnglerFound();
    const buf = this._anglerFoundBuf;
    if (!buf) { this.sting(0.5 * I); return; }
    const pn = this._panner(x, y, z, 7, 1.15); // it carries across the forest
    pn.connect(this.sfx);
    const g = this._gain(0.9 * I * (this._anglerFoundNorm || 1));
    g.connect(pn);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(g);
    src.start(this.now);
  }

  // ---------- the Stray (2.1v; a dog's voice since 3.0t) ----------
  // Дворняжка does not sing and does not scream. It breathes through its nose, it whines, it growls with its
  // teeth showing — and now and then, from the dark, it says a word in a person's voice that it heard somewhere.

  // short sniffs through a wet nose: a bright hiss in, a little air out; n of them, `gap` apart
  _sniffs(t, dest, n = 3, I = 1, gap = 0.13) {
    for (let i = 0; i < n; i++) {
      const tt = t + i * (gap + (Math.random() - 0.5) * 0.03);
      this._noiseBurst(tt, { type: 'bandpass', f: 2900 + Math.random() * 900, q: 1.3, a: 0.012, d: 0.07, gain: 0.32 * I, dest });
      this._noiseBurst(tt + 0.01, { buf: this.pink, type: 'lowpass', f: 900, a: 0.01, d: 0.06, gain: 0.12 * I, dest });
    }
  }

  // a whine through the nose: a thin throat, rising (or falling) and wavering
  _whine(t, dest, { f0 = [[0, 560], [0.6, 820]], dur = 0.8, gain = 0.07, rev = 0.3 } = {}) {
    const v = this._voice(t, { f0, vowel: [[0, 'u'], [dur * 0.8, 'i']], dur, vib: [7.5, 40], jitter: 25, rasp: 0.12, q: 10, fg: 2, type: 'triangle' });
    const g = this._gain(0);
    v.connect(g).connect(dest);
    if (rev) { const rs = this._gain(rev); g.connect(rs); rs.connect(this.revSend); }
    this._env(g, t, 0.08, gain, dur * 0.85);
  }

  // the word it took from someone: «эй», in a person's voice, a beat too slow and pitched a little wrong
  _hey(t, dest, I = 1, q = 1) {
    const f = 150 * q;
    const v = this._voice(t, { f0: [[0, f * 1.12], [0.12, f * 1.2], [0.34, f * 0.86]], vowel: [[0, 'e'], [0.16, 'e'], [0.3, 'i']], dur: 0.38, vib: [5, 18], jitter: 14, rasp: 0.18, q: 7, fg: 3 });
    const g = this._gain(0);
    v.connect(g).connect(dest);
    const rs = this._gain(0.35); g.connect(rs); rs.connect(this.revSend);
    this._env(g, t, 0.04, 0.14 * I, 0.32, 0.02);
  }

  // it shows itself: it smells the air three times, snorts, and whines once through its nose
  strayHum(x, y, z, I = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 1.1);
    pn.connect(this.sfx);
    this._sniffs(t, pn, 3, I);
    this._noiseBurst(t + 0.48, { type: 'bandpass', f: 700, q: 1.2, a: 0.01, d: 0.18, gain: 0.3 * I, dest: pn }); // the snort
    this._whine(t + 0.8, pn, { f0: [[0, 520], [0.5, 640], [0.85, 880]], dur: 0.9, gain: 0.06 * I });
  }

  // it stops on its toes and smells the air: four or five sniffs and the breath going out
  straySniff(x, y, z, I = 0.8) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.15);
    pn.connect(this.sfx);
    const n = 4 + (Math.random() < 0.5 ? 1 : 0);
    this._sniffs(t, pn, n, I, 0.11);
    this._noiseBurst(t + n * 0.11 + 0.08, { buf: this.pink, type: 'bandpass', f: 820, q: 0.9, a: 0.03, d: 0.32, gain: 0.16 * I, dest: pn });
  }

  // the moment running near it is a mistake: lips back, a growl through the teeth that keeps catching; on the
  // chase (I > 1) it ends in two barks — short, hoarse, not quite a dog's
  strayAnger(x, y, z, I = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.2);
    pn.connect(this.sfx);
    const rs = this._gain(0.2); pn.connect(rs); rs.connect(this.revSend);
    const dur = 1.15;
    const v = this._voice(t, { f0: [[0, 74], [0.45, 98], [dur, 72]], vowel: [[0, 'o'], [0.5, 'a'], [dur, 'o']], dur, vib: [26, 160], jitter: 140, rasp: 0.9, q: 4, fg: 3 });
    const sh = this._shaper(this.distSoft);
    const g = this._gain(0);
    v.connect(sh).connect(g).connect(pn);
    this._env(g, t, 0.18, 0.5 * I, dur - 0.25, 0.1);
    this._noiseBurst(t + 0.05, { type: 'highpass', f: 3800, a: 0.12, d: 0.6, gain: 0.05 * I, dest: pn }); // spit through the teeth
    if (I > 1) {
      for (const at of [dur + 0.05, dur + 0.33]) {
        const bv = this._voice(t + at, { f0: [[0, 330], [0.1, 250]], vowel: [[0, 'A'], [0.1, 'o']], dur: 0.16, jitter: 90, rasp: 0.7, q: 5, fg: 3 });
        const bg = this._gain(0);
        bv.connect(this._shaper(this.distSoft)).connect(bg).connect(pn);
        this._env(bg, t + at, 0.008, 0.55, 0.13);
        this._noiseBurst(t + at, { buf: this.brown, type: 'lowpass', f: 380, a: 0.004, d: 0.12, gain: 0.5, dest: pn });
      }
    }
  }

  // its hand closes: a snarl in your face, the jaw snapping shut, the breath leaving you — and then, close,
  // the word it took from someone else
  strayTake(x, y, z, I = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.4, 1.15);
    pn.connect(this.sfx);
    const v = this._voice(t, { f0: [[0, 120], [0.2, 160], [0.55, 90]], vowel: [[0, 'A'], [0.4, 'o']], dur: 0.6, vib: [30, 180], jitter: 160, rasp: 1, q: 3.5, fg: 3 });
    const g = this._gain(0);
    v.connect(this._shaper(this.distSoft)).connect(g).connect(pn);
    this._env(g, t, 0.02, 0.8 * I, 0.5);
    for (const at of [0.26, 0.3]) this._noiseBurst(t + at, { type: 'highpass', f: 2600, a: 0.0008, d: 0.03, gain: 0.7 * I, dest: pn }); // the teeth meet
    this._noiseBurst(t + 0.27, { buf: this.brown, type: 'lowpass', f: 320, fEnd: 120, a: 0.01, d: 0.6, gain: 1.0 * I, dest: pn });
    this._tone(t + 0.3, { type: 'sine', f: 200, fEnd: 52, a: 0.02, d: 1.1, gain: 0.26 * I, dest: pn, rev: 0.4 });
    this._hey(t + 1.15, pn, 0.9 * I, 0.94);
  }

  // it goes: a whine falling away, already a long way off
  strayLeave(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 5, 1.1);
    pn.connect(this.sfx);
    this._whine(t, pn, { f0: [[0, 760], [1.1, 470]], dur: 1.2, gain: 0.045, rev: 0.5 });
  }

  // its feet: nails on the ground before the pad — two of them walking, four at once on the chase
  strayStep(x, y, z, I = 0.6, four = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2, 1.2);
    pn.connect(this.sfx);
    const nails = four ? 4 : 2;
    for (let i = 0; i < nails; i++) {
      this._noiseBurst(t + i * (four ? 0.045 : 0.02), { type: 'highpass', f: 2800 + Math.random() * 1600, a: 0.0006, d: 0.018, gain: 0.22 * I, dest: pn });
    }
    this._noiseBurst(t + 0.015, { buf: this.pink, type: 'lowpass', f: 520, q: 0.8, a: 0.003, d: 0.07, gain: (four ? 0.36 : 0.2) * I, dest: pn });
  }

  // now and then, stopped in the dark, it says the word: a person's «эй», from where there is no person
  strayHey(x, y, z, I = 0.8) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 4, 1.05);
    pn.connect(this.sfx);
    this._hey(this.now, pn, I, 0.92 + Math.random() * 0.12);
  }

  // the tenth meeting: its skin is yours now — the word, quiet and close, a whine, and a chime of glass
  strayMet(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 1.1);
    pn.connect(this.sfx);
    this._hey(t, pn, 0.6, 0.97);
    this._whine(t + 0.6, pn, { f0: [[0, 600], [0.7, 520]], dur: 0.8, gain: 0.05, rev: 0.6 });
    this._tone(t + 1.5, { type: 'sine', f: 1760, a: 0.002, d: 0.5, gain: 0.05, dest: this.ui });
  }

  // its words, in someone else's place: a radio opening on breathing through a nose
  strayRadio() {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { type: 'bandpass', f: 1800, q: 4, a: 0.004, d: 0.09, gain: 0.12, dest: this.ui, fEnd: 900 });
    for (let i = 0; i < 3; i++) this._noiseBurst(t + 0.12 + i * 0.16, { type: 'bandpass', f: 1500, q: 3, a: 0.02, d: 0.09, gain: 0.05, dest: this.ui });
  }

  anglerGrab(x, y, z, I = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.2);
    pn.connect(this.sfx);
    // a fistful of coat, then the whole weight of him arrives
    this._noiseBurst(t, { type: 'highpass', f: 1800, a: 0.001, d: 0.09, gain: 0.8 * I, dest: pn });
    this._noiseBurst(t + 0.03, { buf: this.brown, type: 'lowpass', f: 300, a: 0.004, d: 0.22, gain: 1.3 * I, dest: pn });
    this._tone(t + 0.02, { f: 95, fEnd: 42, a: 0.004, d: 0.3, gain: 0.9 * I, dest: pn });
    // his grunt: a low voice through a closed throat, no hurry in it
    this._tone(t + 0.05, { type: 'sawtooth', f: 82, fEnd: 64, a: 0.03, d: 0.32, gain: 0.16 * I, dest: pn });
    this._noiseBurst(t + 0.05, { type: 'bandpass', f: 420, q: 2.2, a: 0.03, d: 0.3, gain: 0.22 * I, dest: pn });
  }

  dragScrape(x, y, z, I = 0.8) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.2);
    pn.connect(this.sfx);
    // cloth and heels over roots and needle-litter, a stone turned now and then
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 520, a: 0.03, d: 0.26, gain: 0.5 * I, dest: pn });
    if (Math.random() < 0.4) this._tone(t + Math.random() * 0.12, { f: 300 + Math.random() * 500, a: 0.001, d: 0.03, gain: 0.12 * I, dest: pn });
  }

  ropeTie(x, y, z, I = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.2);
    pn.connect(this.sfx);
    for (let i = 0; i < 3; i++) {
      const tt = t + i * (0.16 + Math.random() * 0.06);
      this._noiseBurst(tt, { type: 'bandpass', f: 280 + i * 140, q: 4, a: 0.01, d: 0.14, gain: 0.4 * I, dest: pn }); // hemp taking the strain
    }
    this._noiseBurst(t + 0.55, { type: 'bandpass', f: 900, q: 3, a: 0.005, d: 0.07, gain: 0.35 * I, dest: pn }); // the knot pulled home
  }

  ropeRub(x, y, z) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 2, 1.3);
    pn.connect(this.sfx);
    this._noiseBurst(this.now, { type: 'bandpass', f: 500 + Math.random() * 400, q: 3, a: 0.008, d: 0.09, gain: 0.18, dest: pn });
  }

  koThud(x, y, z, I = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.2);
    pn.connect(this.sfx);
    this._tone(t, { f: 110, fEnd: 36, a: 0.002, d: 0.42, gain: 1.1 * I, dest: pn });
    this._noiseBurst(t, { type: 'highpass', f: 2600, a: 0.0005, d: 0.025, gain: 0.5 * I, dest: pn });
    if (I > 1) { // yours: felt in the teeth, on the body bus past the duck
      this._tone(t, { f: 70, fEnd: 30, a: 0.002, d: 0.6, gain: 0.9, dest: this.body });
      this._tone(t + 0.01, { f: 4200, fEnd: 2600, a: 0.002, d: 0.8, gain: 0.06, dest: this.body }); // the ring as the lights go
    }
  }

  cleaverStrike(x, y, z, I = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.2);
    pn.connect(this.sfx);
    // the steel sings first, then the weight of it lands
    [[1, 0.5, 0.16], [2.93, 0.3, 0.09], [6.1, 0.16, 0.05]].forEach(([m, d, gn]) => {
      this._tone(t, { f: 660 * m, a: 0.001, d, gain: gn * I * 1.6, dest: pn });
    });
    this._noiseBurst(t + 0.012, { buf: this.brown, type: 'lowpass', f: 420, a: 0.002, d: 0.3, gain: 1.4 * I, dest: pn });
    this._tone(t + 0.01, { f: 85, fEnd: 34, a: 0.002, d: 0.5, gain: 1.0 * I, dest: pn });
  }

  spark(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    const rs = this._gain(0.3); pn.connect(rs); rs.connect(this.revSend);
    this._noiseBurst(t, { type: 'highpass', f: 2200, a: 0.0004, d: 0.035, gain: 2.2, dest: pn });
    const o = this._osc('sawtooth', 118);
    const bp = this._filter('bandpass', 1700, 2.2);
    const rm = this._ring(o, 61, t, 0.4);
    const g = this._gain(0);
    rm.connect(bp).connect(g).connect(pn);
    this._env(g, t, 0.002, 0.5, 0.25, 0.05);
    o.start(t); o.stop(t + 0.4);
    this._noiseBurst(t + 0.02, { type: 'highpass', f: 6000, a: 0.01, d: 0.45, gain: 0.18, dest: pn });
  }

  // a portable radio taped to the generator: it chirps until somebody makes it run
  beacon(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 8, 0.45);
    pn.connect(this.sfx);
    this._noiseBurst(t, { type: 'bandpass', f: 2600, q: 1.2, a: 0.004, d: 0.1, gain: 0.26, dest: pn });
    this._tone(t + 0.05, { type: 'square', f: 1318.5, a: 0.003, d: 0.06, hold: 0.04, gain: 0.12, dest: pn });
    this._tone(t + 0.19, { type: 'square', f: 987.8, a: 0.003, d: 0.08, hold: 0.04, gain: 0.12, dest: pn });
  }

  // ---------- cabin doors ----------
  // a dry hinge: the leaf sticks and slips, and every slip rings through the planks. dur s, pitch ~1
  doorCreak(x, y, z, dur = 0.6, pitch = 1, gain = 0.45) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    const rs = this._gain(0.4); pn.connect(rs); rs.connect(this.revSend);
    const steps = Math.max(3, Math.round(dur * 6));
    // stick-slip: a buzzing pulse train whose rate wanders as the hinge binds and frees
    const o = this._osc('sawtooth', 62 * pitch);
    for (let i = 1; i <= steps; i++) o.frequency.linearRampToValueAtTime((42 + Math.random() * 64) * pitch, t + (dur * i) / steps);
    const am = this._gain(0.5);
    const lfo = this._osc('square', 19 + Math.random() * 12);
    const lg = this._gain(0.5);
    lfo.connect(lg).connect(am.gain);
    o.connect(am);
    const env = this._gain(0);
    // the wood's voice: three resonances, the top one the squeal
    [[540, 5, 1.0], [1180, 9, 2.5], [2480, 12, 1.8]].forEach(([f, q, g]) => {
      const bp = this._filter('bandpass', f * pitch * (0.94 + Math.random() * 0.12), q);
      const gg = this._gain(g);
      am.connect(bp).connect(gg).connect(env);
    });
    env.connect(pn);
    const p = env.gain;
    p.setValueAtTime(0.0001, t);
    p.linearRampToValueAtTime(gain, t + 0.05);
    for (let i = 1; i < steps; i++) p.linearRampToValueAtTime(gain * (0.35 + Math.random() * 0.65), t + (dur * i) / steps);
    p.linearRampToValueAtTime(0.0001, t + dur + 0.1);
    o.start(t); lfo.start(t);
    o.stop(t + dur + 0.2); lfo.stop(t + dur + 0.2);
    // and the soft rub of the leaf moving through the air
    this._noiseBurst(t, { buf: this.pink, type: 'bandpass', f: 420, q: 1.1, a: 0.1, d: dur * 0.6, hold: dur * 0.3, gain: gain * 0.3, dest: pn });
  }

  // the leaf meets the frame (or the stop out front): a thump, a knock, the latch
  doorShut(x, y, z, hard = 0.6) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3.5, 1.0);
    pn.connect(this.sfx);
    const rs = this._gain(0.55); pn.connect(rs); rs.connect(this.revSend);
    this._tone(t, { f: 96, fEnd: 46, a: 0.002, d: 0.24, gain: 0.9 * hard, dest: pn });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 720, a: 0.001, d: 0.13, gain: 1.6 * hard, dest: pn });
    this._noiseBurst(t, { type: 'bandpass', f: 430, q: 2.4, a: 0.001, d: 0.08, gain: 0.9 * hard, dest: pn });
    this._noiseBurst(t + 0.05, { type: 'highpass', f: 3200, a: 0.0005, d: 0.016, gain: 0.45 * hard, dest: pn });
    this._noiseBurst(t + 0.078, { type: 'bandpass', f: 2300, q: 4, a: 0.0005, d: 0.03, gain: 0.3 * hard, dest: pn });
  }

  // something heavy hitting the door from the other side. final: it gives
  doorBash(x, y, z, final = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 5, 0.85);
    pn.connect(this.sfx);
    const rs = this._gain(0.9); pn.connect(rs); rs.connect(this.revSend);
    const k = final ? 1.25 : 1;
    this._tone(t, { f: 74, fEnd: 36, a: 0.002, d: 0.42, gain: 1.15 * k, dest: pn }); // the whole door booms
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 950, a: 0.001, d: 0.24, gain: 2.2 * k, dest: pn });
    this._noiseBurst(t, { type: 'bandpass', f: 300, q: 1.5, a: 0.001, d: 0.17, gain: 1.3 * k, dest: pn });
    for (let i = 0; i < 4; i++) {
      // the frame and the hinges rattle
      this._noiseBurst(t + 0.05 + i * 0.045, { type: 'bandpass', f: 1400 + Math.random() * 1100, q: 5, a: 0.001, d: 0.026, gain: 0.5 * (1 - i / 5), dest: pn });
    }
    this._tone(t + 0.02, { type: 'square', f: 650, fEnd: 590, a: 0.001, d: 0.09, gain: 0.04, dest: pn });
    if (final) {
      // wood splits; the leaf slams round into the wall
      for (let i = 0; i < 8; i++) {
        this._noiseBurst(t + 0.015 + i * (0.018 + Math.random() * 0.03), { type: 'bandpass', f: 1700 + Math.random() * 2800, q: 3, a: 0.0006, d: 0.03 + Math.random() * 0.05, gain: 0.85, dest: pn });
      }
      this._noiseBurst(t + 0.26, { buf: this.brown, type: 'lowpass', f: 620, a: 0.002, d: 0.32, gain: 1.7, dest: pn });
      this._tone(t + 0.26, { f: 62, fEnd: 33, a: 0.002, d: 0.42, gain: 0.95, dest: pn });
    }
  }

  // ---------- the flare gun ----------
  // a big bore at low pressure: more of a hollow thoonk than a bang. local = your own gun (in your hands)
  flareShot(x, y, z, local = false) {
    if (!this.ready) return;
    const t = this.now;
    let dest = this.sfx;
    if (!local) {
      const pn = this._panner(x, y, z, 6, 0.8);
      pn.connect(this.sfx);
      dest = pn;
    }
    this._tone(t, { f: 170, fEnd: 52, a: 0.001, d: 0.22, gain: 1.0, dest, rev: 0.5 });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 1300, a: 0.001, d: 0.16, gain: 2.4, dest, rev: 0.7 });
    this._noiseBurst(t, { type: 'bandpass', f: 760, q: 1.2, a: 0.001, d: 0.08, gain: 1.1, dest });
    this._noiseBurst(t + 0.006, { type: 'highpass', f: 4200, a: 0.0005, d: 0.03, gain: 0.5, dest }); // the breech
  }

  // the star bursting out at the top of the arc
  flarePop(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 10, 0.7);
    pn.connect(this.sfx);
    const rs = this._gain(1.0); pn.connect(rs); rs.connect(this.revSend);
    this._noiseBurst(t, { type: 'bandpass', f: 1700, q: 0.8, a: 0.0008, d: 0.06, gain: 1.7, dest: pn });
    this._tone(t, { f: 220, fEnd: 70, a: 0.001, d: 0.26, gain: 0.6, dest: pn });
    this._noiseBurst(t + 0.02, { buf: this.brown, type: 'lowpass', f: 520, a: 0.004, d: 0.55, gain: 1.1, dest: pn });
  }

  // a flare burning: magnesium fizz with a roar under it, never even. returns { setPos, level, crackle, stop }
  flareBurn(x, y, z) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._panner(x, y, z, 7, 0.75);
    pn.connect(this.sfx);
    const rs = this._gain(0.45); pn.connect(rs); rs.connect(this.revSend);
    const out = this._gain(0);
    out.connect(pn);
    const n = this._noise(this.white);
    const hp = this._filter('highpass', 2600, 0.7);
    const fz = this._gain(0.42);
    n.connect(hp).connect(fz).connect(out);
    const n2 = this._noise(this.pink);
    const bp = this._filter('bandpass', 850, 0.6);
    const rg = this._gain(0.4);
    n2.connect(bp).connect(rg).connect(out);
    const lfo = this._osc('sawtooth', 8.5);
    const lg = this._gain(0.2);
    lfo.connect(lg).connect(fz.gain);
    n.start(t, Math.random()); n2.start(t, Math.random()); lfo.start(t);
    const self = this;
    let dead = false;
    return {
      setPos(px, py, pz) {
        if (dead) return;
        const now = self.now;
        if (pn.positionX) {
          pn.positionX.setTargetAtTime(px, now, 0.05);
          pn.positionY.setTargetAtTime(py, now, 0.05);
          pn.positionZ.setTargetAtTime(pz, now, 0.05);
        } else pn.setPosition(px, py, pz);
      },
      level(v, tc = 0.08) {
        if (!dead) out.gain.setTargetAtTime(v * 0.5, self.now, tc);
      },
      crackle() {
        if (dead) return;
        self._noiseBurst(self.now, { type: 'bandpass', f: 2200 + Math.random() * 3600, q: 3, a: 0.0005, d: 0.008 + Math.random() * 0.02, gain: 0.25 + Math.random() * 0.35, dest: pn });
      },
      stop(fade = 0.4) {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, Math.max(0.02, fade / 3));
        [n, n2, lfo].forEach((q) => { try { q.stop(now + fade + 0.6); } catch { /* */ } });
      },
    };
  }

  // the atlas page: a couple of seconds of a flare burning, self-contained
  flareHiss(x, y, z, dur = 2.4) {
    const s = this.flareBurn(x, y, z);
    if (!s) return;
    s.level(0.9, 0.04);
    for (let i = 0; i < Math.round(dur * 10); i++) setTimeout(() => s.crackle(), 40 + Math.random() * dur * 1000);
    setTimeout(() => s.stop(0.7), dur * 1000);
  }

  // a flare into the lake: one angry hiss and it's gone
  flareDrown(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 5, 0.9);
    pn.connect(this.sfx);
    this._noiseBurst(t, { type: 'highpass', f: 3000, fEnd: 1200, a: 0.004, d: 0.9, gain: 0.7, dest: pn, rev: 0.4 });
    this._noiseBurst(t, { buf: this.pink, type: 'lowpass', f: 900, a: 0.01, d: 0.4, gain: 0.5, dest: pn });
  }

  // you picked up the flare gun: a heavy click, cartridges rattling in a pocket
  flareFound() {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { type: 'bandpass', f: 2600, q: 3, a: 0.0006, d: 0.02, gain: 0.5, dest: this.body });
    this._tone(t, { f: 1200, fEnd: 700, a: 0.001, d: 0.05, gain: 0.08, dest: this.body });
    [0.16, 0.24].forEach((d) => this._noiseBurst(t + d, { type: 'bandpass', f: 3400, q: 5, a: 0.0006, d: 0.025, gain: 0.25, dest: this.body }));
  }

  // ---------- recorded sound ----------
  // A file from public/audio, fetched and decoded once and kept for the whole session. The menu's
  // record is streamed as an <audio> element (see audio/music.js); a short loop like the meadow is
  // decoded here so it can live on the ambience bus with a panner like any other voice.
  _sample(path) {
    let p = this._samples.get(path);
    if (p) return p;
    p = (async () => {
      if (!this.ctx || typeof fetch !== 'function' || typeof document === 'undefined') return null;
      const url = new URL(path, document.baseURI).href;
      const res = await fetch(url);
      if (!res.ok) return null;
      const bytes = await res.arrayBuffer();
      return await this.ctx.decodeAudioData(bytes);
    })().catch(() => null);
    this._samples.set(path, p);
    return p;
  }

  // the meadow over a body: z_uki-prirody-lug.mp3, one loop for every corpse
  _loadMeadow() {
    if (this._meadowState !== 'idle') return;
    this._meadowState = 'loading';
    this._sample('audio/meadow.mp3').then((buf) => {
      this._meadowBuf = buf || null;
      this._meadowNorm = meadowGain(buf);
      this._meadowState = buf ? 'ok' : 'fail';
    });
  }

  // start fetching it early (the atlas opens on the corpse page, the menu has time to spare)
  prefetchMeadow() {
    if (!this.ready) return;
    this._loadMeadow();
  }

  // the Angler's entrance is a recording too (public/audio/angler-found.mp3 — the
  // the-rake-remastered-found sting): fetched and decoded once, like the meadow
  _loadAnglerFound() {
    if (this._anglerFoundState !== 'idle') return;
    this._anglerFoundState = 'loading';
    this._sample('audio/angler-found.mp3').then((buf) => {
      this._anglerFoundBuf = buf || null;
      this._anglerFoundNorm = meadowGain(buf, -16, 5); // a floor lift only — mastered material stays put
      this._anglerFoundState = buf ? 'ok' : 'fail';
    });
  }

  prefetchAnglerFound() {
    if (!this.ready) return;
    this._loadAnglerFound();
  }

  _meadowVoice(x, y, z, { dur = 0, gain = 0.34, dest = null } = {}) {
    const buf = this._meadowBuf;
    if (!buf) return null;
    gain *= this._meadowNorm || 1; // (the recording is normalized on load, see meadowGain)
    const t = this.now;
    const pn = this._panner(x, y, z, 1.7, 1.4);
    pn.connect(dest || this.amb);
    const hp = this._filter('highpass', 150, 0.7); // a field recording's room tone would sit on the sonar
    const g = this._gain(0);
    hp.connect(g).connect(pn);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = dur <= 0;
    src.playbackRate.value = 0.92 + Math.random() * 0.12;
    src.connect(hp);
    const offset = Math.random() * Math.max(0.05, buf.duration - 0.6);
    src.start(t, offset);
    const fade = dur > 0 ? Math.min(0.5, dur * 0.25) : 0.9;
    g.gain.setTargetAtTime(gain, t, fade / 2);
    if (dur > 0) {
      g.gain.setTargetAtTime(0, t + Math.max(0.05, dur - fade), 0.18);
      try { src.stop(t + dur + 0.4); } catch { /* */ }
    }
    const self = this;
    let stopped = false;
    return {
      stop() {
        if (stopped) return;
        stopped = true;
        const n = self.now;
        g.gain.setTargetAtTime(0, n, 0.22);
        try { src.stop(n + 1.4); } catch { /* already gone */ }
      },
    };
  }

  // a short meadow cue, for the atlas plate: true when the recording was there to play
  meadowCue(x, y, z, dur = 2.6, gain = 0.4) {
    if (!this.ready) return false;
    if (!this._meadowBuf) {
      this._loadMeadow();
      return false;
    }
    const h = this._meadowVoice(x, y, z, { dur, gain, dest: this.sfx });
    return !!h;
  }

  // flies over a body: returns { stop() }. The meadow recording when it is loaded; the old
  // synthesized buzz while it decodes (or if the file cannot be fetched at all)
  flies(x, y, z) {
    if (!this.ready) return null;
    if (this._meadowState === 'idle') { this._loadMeadow(); return null; }
    if (this._meadowState === 'loading') return null; // the game asks again once the loop is in memory
    if (this._meadowBuf) return this._meadowVoice(x, y, z, { gain: 0.42 });
    return this._fliesSynth(x, y, z);
  }

  _fliesSynth(x, y, z) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._panner(x, y, z, 1.1, 1.5);
    pn.connect(this.amb);
    const bp = this._filter('bandpass', 620, 1.2);
    const g = this._gain(0);
    bp.connect(g).connect(pn);
    const srcs = [];
    [188, 212, 243].forEach((f) => {
      const o = this._osc('sawtooth', f);
      const m = this._osc('sine', 6 + Math.random() * 8);
      const mg = this._gain(14 + Math.random() * 10);
      m.connect(mg).connect(o.frequency);
      const og = this._gain(0.33);
      const tr = this._osc('sine', 0.3 + Math.random() * 0.6);
      const tg = this._gain(0.3);
      tr.connect(tg).connect(og.gain);
      o.connect(og).connect(bp);
      srcs.push(o, m, tr);
    });
    srcs.forEach((q) => q.start(t));
    g.gain.setTargetAtTime(0.5, t, 0.6);
    const self = this;
    return {
      stop() {
        const now = self.now;
        g.gain.setTargetAtTime(0, now, 0.3);
        srcs.forEach((q) => { try { q.stop(now + 1.5); } catch { /* */ } });
      },
    };
  }

  // your echo just touched a body: something low and wrong in your chest
  discover(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const g = this._gain(0);
    const lp = this._filter('lowpass', 650, 0.8);
    g.connect(lp);
    this._out(lp, this.body, 0.5);
    [110, 116.5].forEach((f) => { const o = this._osc('sawtooth', f); o.connect(g); o.start(t); o.stop(t + 3); });
    this._env(g, t, 0.7, 0.05, 1.9, 0.2);
    this._tone(t + 0.2, { f: 1975, a: 0.6, d: 1.6, gain: 0.006, dest: this.body });
    void x; void y; void z;
  }

  paper() {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { type: 'bandpass', f: 1400, q: 0.8, a: 0.06, d: 0.18, gain: 0.12, dest: this.body });
    for (let i = 0; i < 5; i++) {
      this._noiseBurst(t + 0.05 + i * (0.04 + Math.random() * 0.05), { type: 'highpass', f: 2600 + Math.random() * 2000, a: 0.001, d: 0.02 + Math.random() * 0.03, gain: 0.16, dest: this.body });
    }
  }

  // ---------- the Watcher ----------
  // a thin ringing that grows as it closes in, breath-like hiss while it moves, and something
  // under it you feel in your teeth. level 0 = gone.
  watcherPresence(level, x = 0, y = 0, z = 0, moving = false) {
    if (!this.ready) return;
    if (!this.wNodes) {
      if (level <= 0) return;
      const t = this.now;
      const pn = this._panner(x, y, z, 4, 1.0);
      pn.connect(this.amb);
      const out = this._gain(1);
      out.connect(pn);
      const g1 = this._gain(0), g2 = this._gain(0), g3 = this._gain(0);
      [1760, 1767.3].forEach((f) => { const o = this._osc('sine', f); o.connect(g1); o.start(t); });
      const n = this._noise(this.pink);
      const bp = this._filter('bandpass', 2600, 3);
      const am = this._gain(0.6);
      const lfo = this._osc('sine', 0.35); const lg = this._gain(0.4); lfo.connect(lg).connect(am.gain);
      n.connect(bp).connect(am).connect(g2);
      n.start(t); lfo.start(t);
      const lp = this._filter('lowpass', 320, 0.8);
      [73.4, 77.8].forEach((f) => { const o = this._osc('sawtooth', f); o.connect(lp); o.start(t); });
      lp.connect(g3);
      [g1, g2, g3].forEach((g) => g.connect(out));
      this.wNodes = { pn, g1, g2, g3, level: 0 };
    }
    const n = this.wNodes;
    if (level <= 0 && n.level <= 0) return;
    n.level = level;
    const t = this.now;
    n.g1.gain.setTargetAtTime(level * level * 0.03, t, 0.4);
    n.g2.gain.setTargetAtTime(level * (moving ? 0.14 : 0.04), t, 0.25);
    n.g3.gain.setTargetAtTime(level * 0.1, t, 0.5);
    if (level > 0 && n.pn.positionX) {
      n.pn.positionX.setTargetAtTime(x, t, 0.1);
      n.pn.positionY.setTargetAtTime(y, t, 0.1);
      n.pn.positionZ.setTargetAtTime(z, t, 0.1);
    }
  }

  // joints popping, somewhere close
  crack(x, y, z, gain = 0.5) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2, 1.2);
    pn.connect(this.sfx);
    const n = 2 + Math.floor(Math.random() * 3);
    let tt = t;
    for (let i = 0; i < n; i++) {
      this._noiseBurst(tt, { type: 'bandpass', f: 1600 + Math.random() * 1800, q: 4, a: 0.0005, d: 0.008 + Math.random() * 0.01, gain: gain * 3.2, dest: pn });
      tt += 0.015 + Math.random() * 0.035;
    }
    this._tone(t, { f: 150, fEnd: 90, a: 0.001, d: 0.05, gain: gain * 0.3, dest: pn });
  }

  // a tether chain brushed in a stall mouth (2.1s): bright links, a second of ring, one last knock settling
  chain(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 1.6, 1.3);
    pn.connect(this.sfx);
    for (let i = 0; i < 6; i++) {
      const tt = t + i * (0.02 + Math.random() * 0.035);
      this._noiseBurst(tt, { type: 'bandpass', f: 2900 + Math.random() * 2600, q: 7, a: 0.0005, d: 0.05 + Math.random() * 0.05, gain: 0.5 - i * 0.05, dest: pn });
    }
    [3410, 4720, 6180].forEach((f, i) => this._tone(t + i * 0.015, { f, a: 0.001, d: 0.3 - i * 0.06, gain: 0.04, dest: pn }));
    this._noiseBurst(t + 0.17, { type: 'bandpass', f: 2100, q: 3, a: 0.001, d: 0.09, gain: 0.15, dest: pn });
  }

  // it has hold of you (2.1s): the sound goes as wrong as the picture — a cluster of close sines
  // sliding down against each other, something whispering through swept static in almost-syllables,
  // and your own pulse in your ears, speeding up. level 0 = it let go.
  psychosis(level) {
    if (!this.ready) return;
    if (!this.pNodes) {
      if (level <= 0) return;
      const t = this.now;
      const out = this._gain(1);
      out.connect(this.body);
      const gC = this._gain(0), gW = this._gain(0), gH = this._gain(0);
      const oscs = [];
      [1244.5, 1318.5, 1396.9, 1479.9, 2093].forEach((f) => {
        const o = this._osc('sine', f);
        const og = this._gain(0.15);
        o.connect(og).connect(gC);
        o.start(t);
        oscs.push({ o, f });
      });
      const n = this._noise(this.pink);
      const f1 = this._filter('bandpass', 900, 6), f2 = this._filter('bandpass', 2400, 8);
      const gate = this._gain(0.5);
      const glfo = this._osc('square', 3.7); const gg = this._gain(0.5); glfo.connect(gg).connect(gate.gain);
      const sweep = this._osc('sine', 0.23); const sg = this._gain(480); sweep.connect(sg); sg.connect(f1.frequency); sg.connect(f2.frequency);
      n.connect(f1); n.connect(f2); f1.connect(gate); f2.connect(gate); gate.connect(gW);
      n.start(t); glfo.start(t); sweep.start(t);
      const heart = this._osc('sine', 52);
      const hg = this._gain(0.55);
      const hlfo = this._osc('sine', 1.05); const hlg = this._gain(0.5); hlfo.connect(hlg).connect(hg.gain);
      heart.connect(hg).connect(gH);
      heart.start(t); hlfo.start(t);
      [gC, gW, gH].forEach((g) => g.connect(out));
      this.pNodes = { gC, gW, gH, oscs, hlfo, level: 0 };
    }
    const n = this.pNodes;
    if (level <= 0 && n.level <= 0) return;
    n.level = level;
    const t = this.now;
    n.gC.gain.setTargetAtTime(level * level * 0.13, t, 0.12);
    n.gW.gain.setTargetAtTime(level * 0.1, t, 0.2);
    n.gH.gain.setTargetAtTime(level * 0.5, t, 0.1);
    n.hlfo.frequency.setTargetAtTime(1.05 + level * 1.55, t, 0.3);
    for (const { o, f } of n.oscs) o.frequency.setTargetAtTime(f * (1 - level * 0.22), t, 0.4);
  }

  // the first time your echo finds it: a thin, high shriek of strings and a drop
  watcherSting() {
    if (!this.ready) return;
    const t = this.now;
    this._tone(t, { f: 60, fEnd: 24, a: 0.004, d: 1.2, gain: 0.7 });
    const str = this._gain(0);
    const lp = this._filter('lowpass', 7500, 0.7);
    str.connect(lp);
    this._out(lp, this.sfx, 0.9);
    [1568, 1661.2, 1760, 2093, 2217.5].forEach((f, i) => {
      const o = this._osc('sawtooth', f);
      const vib = this._osc('sine', 7 + Math.random() * 3);
      const vg = this._gain(20 + i * 6);
      vib.connect(vg).connect(o.detune);
      o.frequency.exponentialRampToValueAtTime(f * 1.03, t + 1.2);
      const og = this._gain(0.06);
      o.connect(og).connect(str);
      o.start(t); vib.start(t); o.stop(t + 1.5); vib.stop(t + 1.5);
    });
    this._env(str, t, 0.006, 0.9, 1.2, 0.08);
    this._noiseBurst(t, { type: 'highpass', f: 4000, a: 0.002, d: 0.4, gain: 0.15, rev: 0.6 });
  }

  // far away, something like a wet finger on the rim of a glass
  watcherArrive() {
    if (!this.ready) return;
    const L = this.listener;
    const a = Math.random() * Math.PI * 2;
    const x = L.x + Math.cos(a) * 40, z = L.z + Math.sin(a) * 40;
    const pn = this._panner(x, L.y + 3, z, 12, 0.6);
    pn.connect(this.sfx);
    const rs = this._gain(0.8); pn.connect(rs); rs.connect(this.revSend);
    const t = this.now;
    [1244.5, 1864.7].forEach((f, i) => {
      const o = this._osc('sine', f);
      const v = this._osc('sine', 4.5); const vg = this._gain(9); v.connect(vg).connect(o.detune);
      const g = this._gain(0);
      o.connect(g).connect(pn);
      this._env(g, t, 1.4, i ? 0.05 : 0.09, 2.2, 1.6);
      o.start(t); v.start(t); o.stop(t + 5.4); v.stop(t + 5.4);
    });
  }

  // ---------- the Howler ----------
  howlerInhale(x, y, z) {
    if (!this.ready) return;
    const t = this.now, dur = 1.8;
    const pn = this._panner(x, y, z, 7, 0.6);
    pn.connect(this.sfx);
    const rs = this._gain(0.5); pn.connect(rs); rs.connect(this.revSend);
    const n = this._noise(this.pink);
    const bp = this._filter('bandpass', 260, 1.4);
    bp.frequency.exponentialRampToValueAtTime(1150, t + dur);
    const g = this._gain(0);
    n.connect(bp).connect(g).connect(pn);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.3, t + dur - 0.05);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    n.start(t, Math.random()); n.stop(t + dur + 0.05);
    const o = this._osc('sawtooth', 36);
    o.frequency.linearRampToValueAtTime(44, t + dur);
    const lp = this._filter('lowpass', 170, 1);
    const og = this._gain(0);
    o.connect(lp).connect(og).connect(pn);
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.5, t + dur - 0.05);
    og.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
    this.duck(0.25, 0.6, dur - 0.6, 1.5); // the forest holds its breath with it
  }

  howlerHowl(x, y, z, gain = 1) {
    if (!this.ready) return;
    const t = this.now;
    const ctx = this.ctx;
    const pn = this._panner(x, y, z, 10, 0.45);
    pn.connect(this.sfx);
    // the panner only attenuates the dry voice: scale the forest's answer by distance too
    const L = this.listener;
    const dist = Math.hypot(x - L.x, z - L.z);
    const wet = Math.sqrt(10 / (10 + 0.45 * Math.max(0, dist - 10)));
    const dl = ctx.createDelay(1.5);
    dl.delayTime.value = 0.55;
    const elp = this._filter('lowpass', 1200, 0.7);
    const fb = this._gain(0.4);
    dl.connect(elp).connect(fb).connect(dl);
    const eg = this._gain(0.45 * wet);
    elp.connect(eg);
    eg.connect(this.sfx);
    eg.connect(this.revSend);
    if (!this.offline) setTimeout(() => { try { dl.disconnect(); fb.disconnect(); } catch { /* */ } }, 8000);
    const mix = this._gain(0);
    const sh = this._shaper(this.distScream);
    const post = this._gain(0.55);
    mix.connect(sh).connect(post);
    post.connect(pn);
    post.connect(dl);
    const rs = this._gain(0.9 * wet); post.connect(rs); rs.connect(this.revSend);
    const v = this._voice(t, {
      f0: [[0, 92], [0.3, 150], [1.3, 126], [2.1, 66]], vowel: [[0, 'o'], [0.35, 'A'], [1.5, 'u']],
      dur: 2.2, vib: [4.5, 45], jitter: 45, rasp: 0.6, q: 5, fg: 3,
    });
    const vg = this._gain(0.7); v.connect(vg).connect(mix);
    const v2 = this._voice(t, {
      f0: [[0, 300], [0.3, 470], [1.3, 410], [2.1, 220]], vowel: [[0, 'A'], [1.2, 'o']],
      dur: 2.2, vib: [5.5, 60], jitter: 40, rasp: 0.3, q: 6, fg: 3,
    });
    const v2g = this._gain(0.35); v2.connect(v2g).connect(mix);
    this._env(mix, t, 0.12, 0.55 * gain, 1.2, 0.8);
    const sub = this._osc('sine', 46);
    sub.frequency.exponentialRampToValueAtTime(32, t + 2.2);
    const sg = this._gain(0);
    sub.connect(sg).connect(pn);
    this._env(sg, t, 0.1, 0.7 * gain, 1.6, 0.5);
    sub.start(t); sub.stop(t + 2.3);
  }

  howlerBark(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 6, 0.7);
    pn.connect(this.sfx);
    const mix = this._gain(0);
    const sh = this._shaper(this.distScream);
    const post = this._gain(0.5);
    mix.connect(sh).connect(post).connect(pn);
    const rs = this._gain(0.4); post.connect(rs); rs.connect(this.revSend);
    const v = this._voice(t, { f0: [[0, 120], [0.08, 175], [0.38, 85]], vowel: [[0, 'A'], [0.3, 'o']], dur: 0.42, jitter: 60, rasp: 0.8, q: 5, fg: 3 });
    v.connect(mix);
    this._env(mix, t, 0.015, 0.6, 0.3, 0.05);
  }

  // the calm is over: something far off calls out, something else answers, and the birds go up
  forestWake(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const ctx = this.ctx;
    const L = this.listener;
    const call = (at, px, pz, pitch, len, gain) => {
      const pn = this._panner(px, y, pz, 30, 0.6);
      pn.connect(this.sfx);
      const dist = Math.hypot(px - L.x, pz - L.z);
      const wet = Math.sqrt(30 / (30 + 0.6 * Math.max(0, dist - 30)));
      const dl = ctx.createDelay(1.5);
      dl.delayTime.value = 0.48 + Math.random() * 0.12;
      const elp = this._filter('lowpass', 900, 0.7);
      const fb = this._gain(0.42);
      dl.connect(elp).connect(fb).connect(dl);
      const eg = this._gain(0.5 * wet);
      elp.connect(eg);
      eg.connect(this.sfx);
      eg.connect(this.revSend);
      if (!this.offline) setTimeout(() => { try { dl.disconnect(); fb.disconnect(); } catch { /* */ } }, 9000);
      const mix = this._gain(0);
      const sh = this._shaper(this.distSoft);
      const lp = this._filter('lowpass', 1500, 0.7); // far away: the trees eat the top
      const post = this._gain(0.2);
      mix.connect(sh).connect(lp).connect(post);
      post.connect(pn);
      post.connect(dl);
      const rs = this._gain(1.0 * wet); post.connect(rs); rs.connect(this.revSend);
      const f = 170 * pitch;
      const v = this._voice(at, {
        f0: [[0, f * 0.8], [0.45 * len, f * 1.45], [0.75 * len, f * 1.25], [len, f * 0.62]],
        vowel: [[0, 'u'], [0.35 * len, 'o'], [0.6 * len, 'A'], [len, 'u']],
        dur: len, vib: [4.6, 55], jitter: 45, rasp: 0.4, q: 6, fg: 3,
      });
      const vg = this._gain(0.75); v.connect(vg).connect(mix);
      const hi = this._voice(at, { // a thin, wrong overtone riding on top
        f0: [[0, f * 2.4], [0.45 * len, f * 3.6], [len, f * 1.9]],
        vowel: [[0, 'i'], [len, 'e']],
        dur: len, vib: [6.2, 70], jitter: 40, rasp: 0.15, q: 8, fg: 3,
      });
      const hg = this._gain(0.18); hi.connect(hg).connect(mix);
      this._env(mix, at, 0.25 * len, 0.5 * gain, 0.55 * len, 0.2 * len);
    };
    call(t, x, z, 1, 2.6, 1);
    // the answer comes from the other side of you
    call(t + 1.5, L.x - (x - L.x) * 0.8 + (z - L.z) * 0.5, L.z - (z - L.z) * 0.8 - (x - L.x) * 0.5, 0.82, 2.0, 0.8);
    // under it all, the ground itself seems to shift
    const sub = this._noise(this.brown);
    const slp = this._filter('lowpass', 85, 0.8);
    const sg = this._gain(0);
    sub.connect(slp).connect(sg).connect(this.sfx);
    this._env(sg, t, 1.4, 0.3, 2.4, 0.6);
    sub.start(t, Math.random() * 2);
    sub.stop(t + 4.6);
    // the birds that were sleeping in the tops go up all at once
    for (let i = 0; i < 16; i++) {
      const at = t + 0.25 + Math.random() * 1.1;
      const pan = this._stereo(Math.random() * 1.6 - 0.8);
      pan.connect(this.sfx);
      this._noiseBurst(at, { f: 900 + Math.random() * 900, q: 1.4, a: 0.006, d: 0.05, gain: 0.05 + Math.random() * 0.04, dest: pan, rev: 0.3 });
      this._noiseBurst(at + 0.07, { f: 800 + Math.random() * 700, q: 1.4, a: 0.006, d: 0.045, gain: 0.04, dest: pan, rev: 0.3 });
    }
  }

  // ---------- the wardrobe ----------
  // a wire hanger on the rail, cloth, a hat being settled, a drop of dye, the stage's own echo
  wardrobe(kind) {
    if (!this.ready) return;
    const t = this.now;
    const out = this.ui;
    if (kind === 'open' || kind === 'close') {
      const up = kind === 'open';
      this._tone(t, { type: 'triangle', f: up ? 1250 : 980, fEnd: up ? 900 : 760, a: 0.001, d: 0.09, gain: 0.07, dest: out });
      this._tone(t + 0.035, { type: 'triangle', f: up ? 1830 : 1460, a: 0.001, d: 0.07, gain: 0.035, dest: out });
      this._noiseBurst(t + 0.02, { buf: this.pink, type: 'bandpass', f: 1800, q: 0.7, a: 0.05, d: 0.28, gain: 0.16, dest: out, fEnd: 900 });
    } else if (kind === 'hat') {
      this._noiseBurst(t, { buf: this.pink, type: 'bandpass', f: 2400, q: 0.9, a: 0.015, d: 0.12, gain: 0.18, dest: out, fEnd: 1200 });
      this._noiseBurst(t + 0.14, { buf: this.pink, type: 'lowpass', f: 900, q: 0.7, a: 0.004, d: 0.07, gain: 0.22, dest: out });
    } else if (kind === 'cloth') {
      for (let i = 0; i < 3; i++) {
        this._noiseBurst(t + i * 0.09 + Math.random() * 0.03, { buf: this.pink, type: 'bandpass', f: 1400 + Math.random() * 1400, q: 0.8, a: 0.03, d: 0.14, gain: 0.14, dest: out, fEnd: 700 });
      }
    } else if (kind === 'dye') {
      const f = 520 + Math.random() * 120;
      this._tone(t, { type: 'sine', f, fEnd: f * 2.5, a: 0.002, d: 0.09, gain: 0.08, dest: out });
      this._tone(t + 0.05, { type: 'sine', f: 1500, fEnd: 2100, a: 0.002, d: 0.05, gain: 0.03, dest: out });
    } else if (kind === 'deny') {
      // not yours yet: two flat thuds, no sparkle (the Stray's skin is earned, not bought — 2.1v)
      this._tone(t, { type: 'triangle', f: 180, fEnd: 120, a: 0.002, d: 0.1, gain: 0.06, dest: out });
      this._tone(t + 0.11, { type: 'triangle', f: 150, fEnd: 100, a: 0.002, d: 0.12, gain: 0.05, dest: out });
    } else if (kind === 'tap') {
      this._tone(t, { type: 'sine', f: 2300, fEnd: 1500, a: 0.001, d: 0.05, gain: 0.06, dest: out });
      this._tone(t + 0.16, { type: 'sine', f: 1500, fEnd: 1100, a: 0.001, d: 0.08, gain: 0.025, dest: out });
    } else if (kind === 'buy') {
      // amber shards poured out: a run of glassy chimes, a low thump of the deal
      const notes = [1046, 1318, 1568, 2093, 2637];
      notes.forEach((f, i) => this._tone(t + i * 0.055, { type: 'sine', f, a: 0.002, d: 0.32, gain: 0.06 - i * 0.006, dest: out }));
      for (let i = 0; i < 7; i++) this._tone(t + 0.02 + i * 0.03 + Math.random() * 0.02, { type: 'triangle', f: 2600 + Math.random() * 1800, a: 0.001, d: 0.05, gain: 0.018, dest: out });
      this._tone(t, { type: 'sine', f: 140, fEnd: 70, a: 0.004, d: 0.22, gain: 0.12, dest: out });
    }
  }

  // ---------- UI ----------
  uiHover() {
    if (!this.ready) return;
    const t = this.now;
    const o = this._osc('sine', 1900); const g = this._gain(); o.connect(g).connect(this.ui);
    this._env(g, t, 0.002, 0.08, 0.04); o.start(t); o.stop(t + 0.08);
  }
  // ---------- the forestry yard and the УАЗ ----------
  // a positional source that carries: the yard's siren is meant to be heard across the north of the forest
  _far(x, y, z, ref = 8, roll = 0.5, rev = 0.5) {
    const pn = this._panner(x, y, z, ref, roll);
    pn.connect(this.sfx);
    if (rev > 0) {
      const rs = this._gain(rev);
      pn.connect(rs);
      rs.connect(this.revSend);
    }
    return pn;
  }

  // the gate's siren: an old rotating-beacon wail, up and down, rough in the horn. Returns { stop(fade) }
  gateSiren(x, y, z, dur = 8) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._far(x, y, z, 9, 0.42, 0.7);
    const out = this._gain(0);
    out.connect(pn);
    const o = this._osc('sawtooth', 620);
    const o2 = this._osc('square', 310);
    const o2g = this._gain(0.35);
    const bp = this._filter('bandpass', 1300, 0.9);
    const sh = this._shaper(this.distSoft);
    const post = this._gain(0.28);
    o.connect(bp);
    o2.connect(o2g).connect(bp);
    bp.connect(sh).connect(post).connect(out);
    const period = 1.7;
    for (let tt = t, k = 0; tt < t + dur; tt += period, k++) {
      for (const p of [o.frequency, o2.frequency]) {
        const m = p === o.frequency ? 1 : 0.5;
        p.setValueAtTime(520 * m, tt);
        p.linearRampToValueAtTime(1180 * m, tt + period * 0.55);
        p.linearRampToValueAtTime(520 * m, tt + period);
      }
    }
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(1, t + 0.5);
    out.gain.setValueAtTime(1, t + dur - 0.9);
    out.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.start(t);
    o2.start(t);
    o.stop(t + dur + 0.1);
    o2.stop(t + dur + 0.1);
    // a relay clacks as it powers up
    this._noiseBurst(t, { type: 'highpass', f: 2800, a: 0.0005, d: 0.02, gain: 0.8, dest: pn });
    this._tone(t, { f: 100, a: 0.02, d: 0.6, gain: 0.12, dest: pn });
    let stopped = false;
    return {
      stop: (fade = 0.3) => {
        if (stopped) return;
        stopped = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        try { o.stop(n + fade + 0.05); o2.stop(n + fade + 0.05); } catch { /* */ }
      },
    };
  }

  // ...and as everyone else hears it: far off, muffled by the forest, from the yard's direction
  gateFar(x, z, dur = 8) {
    if (!this.ready) return;
    const t = this.now;
    const L = this.listener;
    const d = Math.hypot(x - L.x, z - L.z);
    if (d < 70) return; // (close enough to hear the real one)
    const pan = this._stereo(this.panOf(x, z) * 0.8);
    const lp = this._filter('lowpass', 700, 0.7);
    const g = this._gain(0);
    lp.connect(g).connect(pan).connect(this.sfx);
    const rs = this._gain(0.9);
    g.connect(rs).connect(this.revSend);
    const o = this._osc('sawtooth', 520);
    o.connect(lp);
    for (let tt = t; tt < t + dur; tt += 1.7) {
      o.frequency.setValueAtTime(520, tt);
      o.frequency.linearRampToValueAtTime(1180, tt + 0.94);
      o.frequency.linearRampToValueAtTime(520, tt + 1.7);
    }
    const lvl = 0.05 * Math.max(0.35, 1 - d / 600);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(lvl, t + 0.8);
    g.gain.setValueAtTime(lvl, t + dur - 1);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.start(t);
    o.stop(t + dur + 0.1);
  }

  // the gate's drive: a motor's whine, the gear on the rack, the rollers rumbling, a rattle. { stop(fade) }
  gateMotor(x, y, z, dur = 7.5) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._far(x, y, z, 5, 0.7, 0.4);
    const out = this._gain(0);
    out.connect(pn);
    const m1 = this._osc('sawtooth', 96), m2 = this._osc('sine', 192);
    const mlp = this._filter('lowpass', 600, 1.2);
    const mg = this._gain(0.18);
    m1.connect(mlp); m2.connect(mlp);
    mlp.connect(mg).connect(out);
    const gw = this._osc('triangle', 940);
    const gwg = this._gain(0.025);
    gw.connect(gwg).connect(out);
    for (const [o, f0, f1] of [[m1, 60, 96], [m2, 120, 192], [gw, 600, 940]]) {
      o.frequency.setValueAtTime(f0, t);
      o.frequency.linearRampToValueAtTime(f1, t + 0.8);
      o.frequency.setValueAtTime(f1, t + dur - 0.8);
      o.frequency.linearRampToValueAtTime(f0 * 0.8, t + dur);
    }
    const rum = this._noise(this.brown);
    const rlp = this._filter('lowpass', 220, 0.8);
    const rg = this._gain(0.55);
    const rl = this._osc('sine', 3.1);
    const rlg = this._gain(0.25);
    rl.connect(rlg).connect(rg.gain);
    rum.connect(rlp).connect(rg).connect(out);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(1, t + 0.4);
    out.gain.setValueAtTime(1, t + dur - 0.5);
    out.gain.linearRampToValueAtTime(0.0001, t + dur + 0.1);
    const srcs = [m1, m2, gw, rum, rl];
    for (const s of srcs) s.start(t);
    for (const s of srcs) s.stop(t + dur + 0.2);
    // the rack's teeth and the leaf's loose bolts
    for (let tt = t + 0.3; tt < t + dur - 0.3; tt += 0.11 + Math.random() * 0.05) {
      this._noiseBurst(tt, { type: 'bandpass', f: 1800 + Math.random() * 1600, q: 4, a: 0.0006, d: 0.02, gain: 0.08 + Math.random() * 0.06, dest: pn });
    }
    for (let i = 0; i < 5; i++) this._noiseBurst(t + 0.6 + Math.random() * (dur - 1.2), { type: 'bandpass', f: 600 + Math.random() * 500, q: 2, a: 0.002, d: 0.12, gain: 0.25, dest: pn });
    let stopped = false;
    return {
      stop: (fade = 0.2) => {
        if (stopped) return;
        stopped = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
      },
    };
  }

  // the leaf hits its stop: a heavy steel clunk that rings
  gateClunk(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._far(x, y, z, 5, 0.8, 0.8);
    this._tone(t, { f: 70, fEnd: 38, a: 0.002, d: 0.5, gain: 1.0, dest: pn });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 900, a: 0.001, d: 0.25, gain: 1.6, dest: pn });
    [[312, 0.9], [497, 0.7], [783, 0.5], [1240, 0.3]].forEach(([f, d]) => this._tone(t, { f, a: 0.001, d, gain: 0.07, dest: pn }));
  }

  // ---------------- 3.0q: the shelter under the yard ----------------
  // the knife switch thrown under load: the bang, the arc, and the mains rushing into the contactor
  bunkerBreaker(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._far(x, y, z, 4, 0.7, 0.6);
    this._noiseBurst(t, { type: 'bandpass', f: 2400, q: 1.6, a: 0.0005, d: 0.05, gain: 1.1, dest: pn });
    this._tone(t, { f: 120, fEnd: 46, a: 0.001, d: 0.4, gain: 0.9, dest: pn });
    this._noiseBurst(t + 0.02, { buf: this.brown, type: 'lowpass', f: 700, a: 0.001, d: 0.22, gain: 1.4, dest: pn });
    for (let i = 0; i < 7; i++) {
      this._noiseBurst(t + 0.04 + i * 0.035, { type: 'highpass', f: 3600, q: 2, a: 0.0004, d: 0.02 + Math.random() * 0.02, gain: 0.45 + Math.random() * 0.4, dest: pn });
    }
    // ...and then it holds: a mains hum with the earth in it
    const hum = this._osc('sawtooth', 50);
    const hl = this._filter('lowpass', 300, 0.9);
    const hg = this._gain(0.0001);
    hum.connect(hl).connect(hg).connect(pn);
    hg.gain.setValueAtTime(0.0001, t + 0.12);
    hg.gain.linearRampToValueAtTime(0.15, t + 0.34);
    hg.gain.setValueAtTime(0.15, t + 2.4);
    hg.gain.linearRampToValueAtTime(0.0001, t + 3.3);
    hum.start(t + 0.12);
    hum.stop(t + 3.5);
  }

  // the closing doors' siren: slower and deeper than the gate's, and it does not stop until it is over.
  // { stop(fade) }
  bunkerAlarm(x, y, z, dur = 180) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._far(x, y, z, 7, 0.5, 0.85);
    const out = this._gain(0);
    out.connect(pn);
    const o = this._osc('sawtooth', 330);
    const o2 = this._osc('square', 165);
    const o2g = this._gain(0.3);
    const bp = this._filter('bandpass', 760, 1.4);
    const sh = this._shaper(this.distSoft);
    const post = this._gain(0.3);
    o.connect(bp);
    o2.connect(o2g).connect(bp);
    bp.connect(sh).connect(post).connect(out);
    const period = 2.6; // (the gate's is 1.7: this one is slower, and lower)
    for (let tt = t, k = 0; tt < t + dur; tt += period, k++) {
      for (const p of [o.frequency, o2.frequency]) {
        const m = p === o.frequency ? 1 : 0.5;
        p.setValueAtTime(300 * m, tt);
        p.linearRampToValueAtTime(690 * m, tt + period * 0.52);
        p.linearRampToValueAtTime(300 * m, tt + period);
      }
    }
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(0.9, t + 0.7);
    out.gain.setValueAtTime(0.9, t + dur - 1.2);
    out.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.start(t); o2.start(t);
    o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
    // the relay that started it, and the rattle in the horn
    this._noiseBurst(t, { type: 'highpass', f: 2600, a: 0.0005, d: 0.03, gain: 0.8, dest: pn });
    let stopped = false;
    return {
      stop: (fade = 0.4) => {
        if (stopped) return;
        stopped = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        try { o.stop(n + fade + 0.05); o2.stop(n + fade + 0.05); } catch { /* */ }
      },
    };
  }

  // six tonnes of steel slab coming down in its slot: a rumble under everything, and the ratchet that lets it
  bunkerDoors(x, y, z, dur = 180) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._far(x, y, z, 6, 0.6, 0.7);
    const out = this._gain(0.0001);
    out.connect(pn);
    const rum = this._noise(this.brown);
    const lp = this._filter('lowpass', 160, 0.9);
    const rg = this._gain(0.5);
    rum.connect(lp).connect(rg).connect(out);
    const sub = this._osc('sine', 31);
    const sg = this._gain(0.16);
    sub.connect(sg).connect(out);
    rum.start(t); sub.start(t);
    rum.stop(t + dur + 0.3); sub.stop(t + dur + 0.3);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(0.85, t + 1.4);
    out.gain.setValueAtTime(0.85, t + dur - 1.0);
    out.gain.linearRampToValueAtTime(0.0001, t + dur);
    // every so often the slab catches on its guides: a hard clank, then the rumble goes on
    for (let tt = t + 2.5; tt < t + dur; tt += 5.4 + Math.random() * 3.4) {
      this._tone(tt, { f: 88, fEnd: 54, a: 0.002, d: 0.35, gain: 0.5, dest: pn });
      this._noiseBurst(tt, { type: 'bandpass', f: 1500 + Math.random() * 900, q: 3, a: 0.001, d: 0.08, gain: 0.3, dest: pn });
    }
    let stopped = false;
    return {
      stop: (fade = 0.5) => {
        if (stopped) return;
        stopped = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        try { rum.stop(n + fade + 0.05); sub.stop(n + fade + 0.05); } catch { /* */ }
      },
    };
  }

  // the wall at the far end moving: a sub-bass swell with stone grinding in it, and no direction you can fix
  riftWake(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._far(x, y, z, 9, 0.45, 1.0);
    const out = this._gain(0.0001);
    out.connect(pn);
    const sub = this._osc('sine', 24);
    const sg = this._gain(0.9);
    sub.connect(sg).connect(out);
    sub.frequency.setValueAtTime(24, t);
    sub.frequency.linearRampToValueAtTime(43, t + 3.4);
    sub.frequency.linearRampToValueAtTime(19, t + 6.2);
    // the stone: brown noise pushed through a band that opens as the crack does
    const nz = this._noise(this.brown);
    const bp = this._filter('bandpass', 180, 1.1);
    const ng = this._gain(0.55);
    nz.connect(bp).connect(ng).connect(out);
    bp.frequency.setValueAtTime(150, t);
    bp.frequency.linearRampToValueAtTime(620, t + 3.0);
    bp.frequency.linearRampToValueAtTime(230, t + 5.6);
    nz.start(t); sub.start(t);
    nz.stop(t + 6.4); sub.stop(t + 6.4);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(0.9, t + 1.6);
    out.gain.setValueAtTime(0.9, t + 3.6);
    out.gain.linearRampToValueAtTime(0.0001, t + 6.2);
    // grit coming off the ceiling
    for (let i = 0; i < 10; i++) {
      this._noiseBurst(t + 1.2 + Math.random() * 3.4, { type: 'bandpass', f: 2600 + Math.random() * 2200, q: 4, a: 0.0005, d: 0.04, gain: 0.12, dest: pn });
    }
  }

  // the lamps go out: a contactor drops somewhere behind the wall, and the room is not the same room
  bunkerBlackout(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._far(x, y, z, 5, 0.7, 0.9);
    this._noiseBurst(t, { type: 'bandpass', f: 1300, q: 1.2, a: 0.0004, d: 0.06, gain: 0.9, dest: pn });
    this._tone(t, { f: 300, fEnd: 70, a: 0.001, d: 0.5, gain: 0.35, dest: pn });
    this._tone(t + 0.06, { f: 1800, fEnd: 900, a: 0.002, d: 1.6, gain: 0.05, dest: pn }); // a filament cooling
    // and, under it, something drawing breath
    this._noiseBurst(t + 0.35, { buf: this.brown, type: 'lowpass', f: 240, a: 0.5, d: 1.4, gain: 0.5, dest: pn });
  }

  // one of them, coming up out of the crack: wet, and higher than a throat should go
  razlomScreech(x, y, z, k = 1) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._far(x, y, z, 5, 0.65, 0.9);
    const out = this._gain(0.0001);
    out.connect(pn);
    const a = this._osc('sawtooth', 420);
    const b = this._osc('square', 208);
    const bp = this._filter('bandpass', 1400, 3.2);
    const sh = this._shaper(this.distSoft);
    a.connect(bp); b.connect(bp);
    bp.connect(sh).connect(out);
    a.frequency.setValueAtTime(420, t);
    a.frequency.exponentialRampToValueAtTime(1150, t + 0.22);
    a.frequency.exponentialRampToValueAtTime(300, t + 0.75);
    b.frequency.setValueAtTime(208, t);
    b.frequency.exponentialRampToValueAtTime(610, t + 0.22);
    b.frequency.exponentialRampToValueAtTime(140, t + 0.75);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(0.5 * k, t + 0.05);
    out.gain.linearRampToValueAtTime(0.0001, t + 0.85);
    a.start(t); b.start(t);
    a.stop(t + 0.95); b.stop(t + 0.95);
    this._noiseBurst(t + 0.03, { buf: this.brown, type: 'lowpass', f: 500, a: 0.02, d: 0.3, gain: 0.5 * k, dest: pn });
  }

  // picked up: a grunt of effort, and the thing itself (own: it's in your arms)
  partPick(x, y, z, key, own = false) {
    if (!this.ready) return;
    const t = this.now;
    let dest = this.sfx;
    if (!own) {
      dest = this._panner(x, y, z, 3, 1.1);
      dest.connect(this.sfx);
    }
    this._noiseBurst(t, { type: 'bandpass', f: 800, q: 0.8, a: 0.04, d: 0.18, gain: 0.12, dest }); // cloth
    if (key === 'wheel') {
      this._noiseBurst(t + 0.05, { buf: this.brown, type: 'lowpass', f: 300, a: 0.006, d: 0.18, gain: 0.5, dest });
      this._tone(t + 0.06, { type: 'sawtooth', f: 420, fEnd: 360, a: 0.01, d: 0.08, gain: 0.02, dest }); // rubber squeak
    } else if (key === 'battery') {
      this._noiseBurst(t + 0.05, { buf: this.brown, type: 'lowpass', f: 260, a: 0.005, d: 0.14, gain: 0.55, dest });
      this._slosh(t + 0.12, 0.6, dest);
    } else if (key === 'can') {
      this._tone(t + 0.04, { f: 380, fEnd: 340, a: 0.002, d: 0.25, gain: 0.06, dest }); // hollow tin
      this._slosh(t + 0.1, 0.25, dest); // (all but empty)
    } else {
      [2300, 3100].forEach((f, i) => this._tone(t + 0.03 + i * 0.03, { f, a: 0.001, d: 0.08, gain: 0.04, dest }));
    }
    if (own) this._noiseBurst(t + 0.15, { type: 'bandpass', f: 500, fEnd: 380, q: 1.5, a: 0.05, d: 0.25, gain: 0.05, dest: this.body }); // your breath
  }

  _slosh(t, k, dest) {
    for (let i = 0; i < 4; i++) {
      const at = t + i * (0.07 + Math.random() * 0.05);
      this._noiseBurst(at, { buf: this.pink, type: 'bandpass', f: 500 + Math.random() * 400, q: 2.2, a: 0.02, d: 0.09, gain: 0.12 * k, dest });
      this._tone(at, { f: 220 + Math.random() * 120, fEnd: 360, a: 0.004, d: 0.05, gain: 0.04 * k, dest });
    }
  }

  // it hits the ground (or a tree): what it's made of decides the sound. k: how hard; flat: just tips over
  partLand(x, y, z, key, k = 1, flat = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 0.95);
    pn.connect(this.sfx);
    const rs = this._gain(0.4 * k);
    pn.connect(rs);
    rs.connect(this.revSend);
    if (key === 'wheel') {
      this._tone(t, { f: 95, fEnd: 52, a: 0.003, d: 0.28, gain: 0.9 * k, dest: pn }); // rubber, a boomy thump
      this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 420, a: 0.002, d: 0.18, gain: 1.0 * k, dest: pn });
      if (flat) for (let i = 0; i < 6; i++) this._noiseBurst(t + 0.05 + i * (0.09 - i * 0.01), { buf: this.brown, type: 'lowpass', f: 300, a: 0.002, d: 0.05, gain: 0.35 * (1 - i / 7), dest: pn }); // the wobble down
    } else if (key === 'battery') {
      this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 320, a: 0.002, d: 0.16, gain: 1.4 * k, dest: pn }); // dead weight
      this._noiseBurst(t, { type: 'bandpass', f: 1200, q: 1.5, a: 0.001, d: 0.05, gain: 0.4 * k, dest: pn });
      this._slosh(t + 0.05, 0.5 * k, pn);
    } else if (key === 'can') {
      this._tone(t, { f: 330, fEnd: 290, a: 0.001, d: 0.35, gain: 0.45 * k, dest: pn }); // a hollow tin bonk
      this._tone(t, { f: 870, a: 0.001, d: 0.18, gain: 0.18 * k, dest: pn });
      this._noiseBurst(t, { type: 'bandpass', f: 1600, q: 1.2, a: 0.001, d: 0.06, gain: 1.0 * k, dest: pn });
      this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 400, a: 0.002, d: 0.12, gain: 0.8 * k, dest: pn });
      this._slosh(t + 0.06, 0.5 * k, pn);
    } else {
      [1850, 2700, 4100].forEach((f, i) => this._tone(t, { f: f * (0.95 + Math.random() * 0.1), a: 0.0008, d: 0.16 - i * 0.03, gain: 0.08 * k, dest: pn })); // cast alloy: clink
      this._noiseBurst(t, { type: 'highpass', f: 2600, a: 0.0006, d: 0.03, gain: 0.5 * k, dest: pn });
      this._noiseBurst(t + 0.09, { type: 'highpass', f: 3000, a: 0.0006, d: 0.02, gain: 0.25 * k, dest: pn });
    }
  }

  // one step of the work at the car: the wheel brace on a nut, a clamp, a bolt, a glug of petrol
  partWork(x, y, z, key) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.15);
    pn.connect(this.sfx);
    if (key === 'wheel') {
      for (let i = 0; i < 3; i++) this._noiseBurst(t + i * 0.07, { type: 'bandpass', f: 3400, q: 5, a: 0.0005, d: 0.02, gain: 0.3, dest: pn }); // the brace's ratchet
      this.clank(x, y, z, 0.75);
    } else if (key === 'battery') {
      this._noiseBurst(t, { type: 'bandpass', f: 2600, q: 3, a: 0.0006, d: 0.03, gain: 0.35, dest: pn });
      this._tone(t + 0.02, { f: 1900, a: 0.001, d: 0.06, gain: 0.05, dest: pn });
    } else if (key === 'carb') {
      for (let i = 0; i < 4; i++) this._noiseBurst(t + i * 0.05, { type: 'bandpass', f: 4200, q: 6, a: 0.0004, d: 0.015, gain: 0.22, dest: pn });
      this.clank(x, y, z, 0.35);
    } else this.glug(x, y, z);
  }

  // it's in: the last turn of the brace, a spark off the terminal, the clip on the hose, the cap screwed down
  partFitted(x, y, z, key) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    if (key === 'battery') {
      this.spark(x, y, z);
      this._tone(t + 0.25, { type: 'square', f: 3100, a: 0.001, d: 0.04, gain: 0.03, dest: pn });
    } else if (key === 'wheel') {
      this.clank(x, y, z, 1);
      this._noiseBurst(t + 0.25, { buf: this.brown, type: 'lowpass', f: 260, a: 0.004, d: 0.25, gain: 1.0, dest: pn }); // the car settles onto it
    } else if (key === 'can') {
      for (let i = 0; i < 3; i++) this._noiseBurst(t + i * 0.06, { type: 'bandpass', f: 1500, q: 3, a: 0.001, d: 0.03, gain: 0.25, dest: pn });
      this._tone(t + 0.3, { f: 330, fEnd: 300, a: 0.002, d: 0.3, gain: 0.1, dest: pn });
    } else {
      this._noiseBurst(t, { type: 'bandpass', f: 1800, q: 2, a: 0.001, d: 0.04, gain: 0.4, dest: pn });
      this.clank(x, y, z, 0.5);
    }
    // and in your chest: one more step done
    [261.6, 329.6, 392].forEach((f, i) => this._tone(t + 0.15 + i * 0.05, { type: 'triangle', f, a: 0.15, d: 1.0, gain: 0.025, dest: this.body, rev: 0.5 }));
  }

  // a УАЗ door: the handle, the clunk (in = getting in)
  carDoor(x, y, z, entering = true) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    this._noiseBurst(t, { type: 'bandpass', f: 2400, q: 2.5, a: 0.001, d: 0.03, gain: 0.3, dest: pn });
    const at = t + (entering ? 0.45 : 0.25);
    this._tone(at, { f: 110, fEnd: 60, a: 0.002, d: 0.18, gain: 0.42, dest: pn });
    this._noiseBurst(at, { buf: this.brown, type: 'lowpass', f: 700, a: 0.001, d: 0.12, gain: 0.7, dest: pn });
    this._noiseBurst(at + 0.02, { type: 'bandpass', f: 1600, q: 3, a: 0.001, d: 0.04, gain: 0.3, dest: pn });
  }

  hoodSlam(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 0.9);
    pn.connect(this.sfx);
    const rs = this._gain(0.5);
    pn.connect(rs);
    rs.connect(this.revSend);
    this._tone(t, { f: 140, fEnd: 70, a: 0.002, d: 0.3, gain: 0.8, dest: pn });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 1100, a: 0.001, d: 0.2, gain: 1.3, dest: pn });
    [520, 860, 1330].forEach((f) => this._tone(t, { f, a: 0.001, d: 0.3, gain: 0.04, dest: pn }));
  }

  // the starter: with a battery it drags the engine round (on and on, until you let go); without, the
  // solenoid just clicks. Returns { stop(fade) }
  uazCrank(x, y, z, battery = true) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._far(x, y, z, 4, 0.8, 0.35);
    this._noiseBurst(t, { type: 'highpass', f: 3200, a: 0.001, d: 0.025, gain: 0.35, dest: pn }); // the key
    if (!battery) {
      for (let i = 0; i < 3; i++) this._noiseBurst(t + 0.1 + i * 0.22, { type: 'bandpass', f: 2100, q: 4, a: 0.0006, d: 0.025, gain: 0.3, dest: pn });
      return { stop() {} };
    }
    const out = this._gain(1);
    out.connect(pn);
    const st = this._osc('sawtooth', 210);
    const sbp = this._filter('bandpass', 1300, 1.4);
    const sg = this._gain(0);
    st.connect(sbp).connect(sg).connect(out);
    sg.gain.setValueAtTime(0.0001, t + 0.06);
    sg.gain.linearRampToValueAtTime(0.09, t + 0.12);
    const end = t + 12;
    for (let tt = t + 0.08; tt < end; tt += 0.17) {
      st.frequency.setValueAtTime(235, tt);
      st.frequency.linearRampToValueAtTime(160, tt + 0.11);
      st.frequency.linearRampToValueAtTime(235, tt + 0.17);
    }
    // each compression: a cough through the dry pipe
    const thumps = [];
    for (let tt = t + 0.16; tt < t + 6; tt += 0.17) thumps.push(this._noiseBurst(tt, { buf: this.brown, type: 'lowpass', f: 240, a: 0.01, d: 0.09, gain: 0.7, dest: out }));
    st.start(t + 0.06);
    st.stop(end);
    let stopped = false;
    return {
      stop: (fade = 0.12) => {
        if (stopped) return;
        stopped = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        try { st.stop(n + fade + 0.05); } catch { /* */ }
      },
    };
  }

  // Tie the embedded film soundtrack to master volume and the output limiter.
  filmSource(video) {
    if (!this.ready || !this.ctx.createMediaElementSource) return null;
    const source = this.ctx.createMediaElementSource(video);
    source.connect(this.master);
    return source;
  }

  // The UAZ's radio in the live fallback film.
  // An original emergency transmission (tools/lastSignal.py), streamed and filtered
  // into a car speaker: a 260–3400 Hz band, the cabin's resonance, a little drive, a bed of hiss. tune(at, dur):
  // static sweeps until the station locks and the song comes up; cabin(k): 1 heard inside the car, 0 from outside
  // (duller, quieter); off(fade): the ignition is off. Its level follows the music setting, like the menu's record.
  // Returns null where there is no audio (tests, a browser that refuses), and the film simply plays without it.
  carRadio(src = 'audio/road-radio.mp3') {
    if (!this.ready || typeof Audio === 'undefined' || typeof document === 'undefined') return null;
    const ctx = this.ctx;
    const el = new Audio();
    el.preload = 'auto';
    el.src = new URL(src, document.baseURI).href;
    let node;
    try { node = ctx.createMediaElementSource(el); } catch { return null; }
    const vol = () => Math.pow(settings.music ?? 0.55, 1.15) * 1.6;
    const out = this._gain(0);
    out.connect(this.master);
    const cabin = this._filter('lowpass', 3400, 0.7); // the car's own body between the speaker and you
    cabin.connect(out);
    const music = this._gain(0);
    const hp = this._filter('highpass', 260, 0.75);
    const peak = this._filter('peaking', 1350, 1.1);
    peak.gain.value = 5;
    const lp = this._filter('lowpass', 3400, 0.9);
    const sh = this._shaper(this.distSoft);
    const trim = this._gain(0.5);
    node.connect(hp).connect(peak).connect(lp).connect(sh).connect(trim).connect(music).connect(cabin);
    // the hiss under it, and the static of the tuning
    const hiss = this._noise(this.pink);
    const hissBand = this._filter('bandpass', 2600, 0.6);
    const hissG = this._gain(0.012);
    hiss.connect(hissBand).connect(hissG).connect(cabin);
    const stat = this._noise(this.white);
    const statBand = this._filter('bandpass', 1800, 2.5);
    const statG = this._gain(0);
    stat.connect(statBand).connect(statG).connect(cabin);
    const t0 = this.now;
    hiss.start(t0);
    stat.start(t0);
    out.gain.setValueAtTime(0.0001, t0);
    out.gain.linearRampToValueAtTime(vol(), t0 + 0.4);
    let off = false;
    return {
      el,
      // static sweeping across the band for `dur` s, then the song: it starts from its first second
      tune: (dur = 1.6) => {
        if (off) return;
        const n = this.now;
        statG.gain.cancelScheduledValues(n);
        statG.gain.setValueAtTime(0.0001, n);
        statG.gain.linearRampToValueAtTime(0.16, n + 0.12);
        for (let i = 0; i < 6; i++) statBand.frequency.setValueAtTime(900 + ((i * 1733) % 2600), n + (i * dur) / 6);
        statG.gain.setValueAtTime(0.16, n + dur * 0.8);
        statG.gain.linearRampToValueAtTime(0.0001, n + dur + 0.25);
        music.gain.setValueAtTime(0.0001, n);
        music.gain.setValueAtTime(0.0001, n + dur * 0.75);
        music.gain.linearRampToValueAtTime(1, n + dur + 0.3);
        try { el.currentTime = 0; } catch { /* not loaded yet: it starts at 0 anyway */ }
        const pl = el.play();
        if (pl && pl.catch) pl.catch(() => {});
      },
      cabin: (k) => {
        if (off) return;
        const n = this.now;
        cabin.frequency.setTargetAtTime(1100 + 2300 * k, n, 0.12);
        out.gain.setTargetAtTime(vol() * (0.45 + 0.55 * k), n, 0.12);
      },
      off: (fade = 0.15) => {
        if (off) return;
        off = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        setTimeout(() => {
          try { el.pause(); el.removeAttribute('src'); el.load(); } catch { /* */ }
          try { hiss.stop(); stat.stop(); } catch { /* */ }
          try { out.disconnect(); node.disconnect(); } catch { /* */ }
        }, (fade + 0.1) * 1000);
      },
    };
  }

  // it catches: a bang through the pipe, a rev, then a lumpy idle — in the world, where the car is.
  // { stop(fade), rev(k 0..1, pos) } — rev: the engine's pitch, and where it is now (it drives away)

  uazStart(x, y, z) {
    if (!this.ready) return null;
    const t = this.now;


    const pn = this._far(x, y, z, 5, 0.75, 0.3);
    const out = this._gain(1);
    out.connect(pn);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 520, a: 0.004, d: 0.3, gain: 1.4, dest: out });
    const eng = this._gain(0);
    const lp = this._filter('lowpass', 520, 0.9);
    const sh = this._shaper(this.distSoft);
    const post = this._gain(0.13);
    eng.connect(sh).connect(lp).connect(post).connect(out);
    const f = (rpm) => rpm / 30;
    const o1 = this._osc('sawtooth', f(500));
    const o2 = this._osc('square', f(500) / 2);
    const o2g = this._gain(0.55);
    o1.connect(eng);
    o2.connect(o2g).connect(eng);
    const ex = this._noise(this.pink);
    const exg = this._gain(0);
    const am = this._osc('sine', f(500));
    const amg = this._gain(0.5);
    am.connect(amg).connect(exg.gain);
    const exlp = this._filter('lowpass', 650, 0.8);
    const exo = this._gain(0.4);
    ex.connect(exg).connect(exlp).connect(exo).connect(eng);
    const revs = [[0.12, 1400], [0.38, 2300], [0.75, 1500], [1.5, 900], [2.4, 840]];
    for (const p of [o1.frequency, am.frequency]) {
      p.setValueAtTime(f(500), t);
      for (const [dt, rpm] of revs) p.exponentialRampToValueAtTime(f(rpm), t + dt);
    }
    o2.frequency.setValueAtTime(f(500) / 2, t);
    for (const [dt, rpm] of revs) o2.frequency.exponentialRampToValueAtTime(f(rpm) / 2, t + dt);
    lp.frequency.setValueAtTime(380, t);
    lp.frequency.linearRampToValueAtTime(1300, t + 0.38);
    lp.frequency.linearRampToValueAtTime(560, t + 1.6);
    eng.gain.setValueAtTime(0.0001, t);
    eng.gain.linearRampToValueAtTime(1.2, t + 0.08);
    eng.gain.linearRampToValueAtTime(0.65, t + 0.45);
    eng.gain.linearRampToValueAtTime(0.32, t + 1.9);
    const srcs = [o1, o2, ex, am];
    for (const s of srcs) s.start(t);
    let stopped = false;
    let lastK = -1;
    return {
      rev: (k, pos) => {
        if (stopped) return;
        const n = this.now;
        if (Math.abs(k - lastK) > 0.01) {
          lastK = k;
          const rpm = 840 + 3400 * k;
          o1.frequency.setTargetAtTime(f(rpm), n, 0.12);
          am.frequency.setTargetAtTime(f(rpm), n, 0.12);
          o2.frequency.setTargetAtTime(f(rpm) / 2, n, 0.12);
          lp.frequency.setTargetAtTime((560 + 1500 * k), n, 0.15);
          eng.gain.setTargetAtTime(0.32 + 0.55 * k, n, 0.15);
        }
        if (pos && pn.positionX) {
          pn.positionX.setTargetAtTime(pos.x, n, 0.03);
          pn.positionY.setTargetAtTime(pos.y + 0.8, n, 0.03);
          pn.positionZ.setTargetAtTime(pos.z, n, 0.03);
        }
      },
      stop: (fade = 1) => {
        if (stopped) return;
        stopped = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        for (const s of srcs) {
          try { s.stop(n + fade + 0.05); } catch { /* */ }
        }
      },
    };
  }

  // the УАЗ through the chained back gate: the chain snaps, the leaves bang open, wire rattles
  gateCrash(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._far(x, y, z, 6, 0.7, 0.9);
    this._tone(t, { f: 80, fEnd: 40, a: 0.002, d: 0.45, gain: 1.2, dest: pn });
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 1200, a: 0.001, d: 0.3, gain: 2.0, dest: pn });
    for (let i = 0; i < 10; i++) this._noiseBurst(t + 0.01 + i * (0.02 + Math.random() * 0.03), { type: 'bandpass', f: 1500 + Math.random() * 3500, q: 4, a: 0.0006, d: 0.04 + Math.random() * 0.05, gain: 0.7, dest: pn });
    [[0.0, 2900], [0.03, 3700]].forEach(([d, f]) => this._tone(t + d, { f, a: 0.0005, d: 0.25, gain: 0.08, dest: pn })); // the chain
    for (let i = 0; i < 14; i++) this._noiseBurst(t + 0.15 + i * 0.05, { type: 'bandpass', f: 2600 + Math.random() * 2000, q: 6, a: 0.001, d: 0.03, gain: 0.25 * (1 - i / 15), dest: pn });
    this._noiseBurst(t + 0.35, { buf: this.brown, type: 'lowpass', f: 600, a: 0.002, d: 0.3, gain: 1.0, dest: pn }); // a leaf slams round
    this._noiseBurst(t + 0.5, { buf: this.brown, type: 'lowpass', f: 600, a: 0.002, d: 0.25, gain: 0.7, dest: pn });
  }

  // a car on the highway, going by (far: a hiss of tyres and an engine note that drops as it passes)
  // (5.0b: dest — the film's cars go to the effects bus; the forest's far highway stays under the ambience)
  carPass(x, y, z, dir, v, dest = null) {
    if (!this.ready) return;
    const t = this.now;
    const dur = 80 / v;
    const pn = this._panner(x, y, z, 14, 1.0);
    pn.connect(dest || this.amb);
    if (pn.positionX) {
      pn.positionX.setValueAtTime(x, t);
      pn.positionX.linearRampToValueAtTime(x + dir * v * dur, t + dur);
    }
    const g = this._gain(0);
    g.connect(pn);
    const n = this._noise(this.pink);
    const bp = this._filter('bandpass', 900, 0.7);
    n.connect(bp).connect(g);
    const o = this._osc('sawtooth', 95);
    const olp = this._filter('lowpass', 400, 1);
    const og = this._gain(0.25);
    o.connect(olp).connect(og).connect(g);
    o.frequency.setValueAtTime(102, t);
    o.frequency.linearRampToValueAtTime(102, t + dur * 0.45);
    o.frequency.linearRampToValueAtTime(84, t + dur * 0.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + dur * 0.48);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    n.start(t, Math.random() * 2);
    o.start(t);
    n.stop(t + dur + 0.1);
    o.stop(t + dur + 0.1);
  }

  // out on the highway: a long warm chord that finally resolves
  escapeChord() {
    if (!this.ready) return;
    const t = this.now;
    [196, 246.9, 293.7, 392, 493.9].forEach((f, i) => this._tone(t + i * 0.12, { type: 'triangle', f, a: 1.4, d: 5.5, hold: 1.5, gain: 0.04, dest: this.body, rev: 0.8 }));
    this._tone(t + 2.2, { type: 'sine', f: 587.3, a: 1.2, d: 4, hold: 1, gain: 0.025, dest: this.body, rev: 0.9 });
  }

  // ---------- the garage (co-op lobby) ----------
  // its own buses straight to the master: the menu isn't "paused", but the garage shouldn't go through the
  // night's stun/duck either. Transient garage sounds feed the mic's self-gate (the engine isn't your voice).
  _gbus() {
    if (this.gSfx || !this.ctx) return;
    const ctx = this.ctx;
    this.gAmbBus = this._gain(0);
    this.gAmbBus.connect(this.master);
    this.gSfx = this._gain(0.9);
    this.gSfx.connect(this.master);
    if (this.gateAnalyser) this.gSfx.connect(this.gateAnalyser);
    this.gRev = ctx.createConvolver();
    this.gRev.buffer = makeIR(ctx, 0.9, 3.4); // a small concrete box
    this.gRevSend = this._gain(1);
    const out = this._gain(0.45);
    this.gRevSend.connect(this.gRev);
    this.gRev.connect(out);
    out.connect(this.gSfx);
  }


  // rain on the tin roof, wind in the gap of the wicket door, the bulb's hum, now and then a drip
  garageAmb(on) {
    if (!this.ctx) return;
    this._gbus();
    const t = this.now;
    const g = this.gAmbBus.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(on ? 1 : 0, t + (on ? 1.2 : 0.4));
    clearTimeout(this._gAmbOff);
    if (!on) {
      this._gAmbOff = setTimeout(() => this._garageAmbStop(), 700);
      return;
    }
    if (this._gAmb) return;
    const ctx = this.ctx;
    const nodes = [];
    const keep = (n) => (nodes.push(n), n);
    // rain: pink noise, the roof's ring, a slow swell
    const rain = keep(this._noise(this.pink));
    const hp = this._filter('highpass', 700, 0.7);
    const pk = this._filter('peaking', 3600, 0.8);
    pk.gain.value = -3;
    const rg = this._gain(0.022);
    const lfo = keep(this._osc('sine', 0.11));
    const lg = this._gain(0.008);
    lfo.connect(lg).connect(rg.gain);
    rain.connect(hp).connect(pk).connect(this._filter('lowpass',2600,.3)).connect(rg).connect(this.gAmbBus);
    // drips and ticks on the roof: a pre-rendered loop
    const len = Math.floor(ctx.sampleRate * 6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let k = 0; k < 150; k++) {
      const at = Math.floor(Math.random() * (len - 2000));
      const a = 0.05 + Math.random() * 0.25;
      for (let i = 0; i < 300; i++) d[at + i] += (Math.random() * 2 - 1) * a * Math.exp(-i / 40);
    }
    for (let k = 0; k < 3; k++) {
      // a fat drop into a puddle by the gate
      const at = Math.floor(Math.random() * (len - 9000));
      const f = 900 + Math.random() * 700;
      for (let i = 0; i < 8000; i++) {
        const tt = i / ctx.sampleRate;
        d[at + i] += Math.sin(2 * Math.PI * f * tt * (1 + tt * 3)) * 0.35 * Math.exp(-tt * 28);
      }
    }
    const drips = keep(ctx.createBufferSource());
    drips.buffer = buf;
    drips.loop = true;
    const dbp = this._filter('bandpass', 2600, 0.6);
    const dg = this._gain(0.07);
    drips.connect(dbp).connect(dg).connect(this.gAmbBus);
    const dr = this._gain(0.25);
    dg.connect(dr).connect(this.gRevSend);
    // wind through the gap
    const wind = keep(this._noise(this.brown));
    const wbp = this._filter('bandpass', 380, 0.9);
    const wlfo = keep(this._osc('sine', 0.07));
    const wl = this._gain(160);
    wlfo.connect(wl).connect(wbp.frequency);
    const wg = this._gain(0.04);
    const wlfo2 = keep(this._osc('sine', 0.045));
    const wl2 = this._gain(0.02);
    wlfo2.connect(wl2).connect(wg.gain);
    wind.connect(wbp).connect(this._filter('lowpass',900,.3)).connect(wg).connect(this.gAmbBus);
    // the bulb: mains hum and a filament buzz
    const h1 = keep(this._osc('sine', 100));
    const h1g = this._gain(0.006);
    h1.connect(h1g).connect(this.gAmbBus);
    const bz = keep(this._osc('sawtooth', 100));
    const bbp = this._filter('bandpass', 2400, 6);
    const bg = this._gain(0.0025);
    bz.connect(bbp).connect(bg).connect(this.gAmbBus);
    for (const n of nodes) {
      try { n.start(t, n.buffer && n.loop && n !== drips ? Math.random() * 1.5 : 0); } catch { n.start(t); }
    }
    this._gAmb = nodes;
  }

  _garageAmbStop() {
    if (!this._gAmb) return;
    for (const n of this._gAmb) {
      try { n.stop(); } catch { /* */ }
    }
    this._gAmb = null;
  }

  // far-off thunder, after the gap and the window flash
  garageThunder() {
    if (!this.ready) return;
    this._gbus();
    const t = this.now;
    const n = this._noise(this.brown);
    const lp = this._filter('lowpass', 150, 0.8);
    lp.frequency.setValueAtTime(420, t);
    lp.frequency.exponentialRampToValueAtTime(110, t + 3.5);
    const g = this._gain(0);
    n.connect(lp).connect(g).connect(this.gSfx);
    this._env(g, t, 0.35, 0.38, 3.6, 0.3);
    n.start(t, Math.random() * 2);
    n.stop(t + 4.5);
    for (let i = 0; i < 3; i++) this._noiseBurst(t + 0.05 + Math.random() * 0.5, { buf: this.brown, type: 'lowpass', f: 700, a: 0.01, d: 0.4, gain: 0.25, dest: this.gSfx });
  }

  // something heavy walks past outside, on wet gravel, left to right (or back)
  garageSteps(dur, dir = 1) {
    if (!this.ready) return;
    this._gbus();
    const t = this.now;
    const pan = this._stereo(-0.8 * dir);
    pan.pan.linearRampToValueAtTime(0.8 * dir, t + dur);
    const wall = this._filter('lowpass', 650, 0.7); // through the blocks
    const g = this._gain(0.9);
    wall.connect(g).connect(pan).connect(this.gSfx);
    const n = Math.max(3, Math.round(dur / 0.95));
    for (let i = 0; i < n; i++) {
      const at = t + 0.2 + i * (dur / n) + Math.random() * 0.08;
      const near = 1 - Math.abs(i / (n - 1) - 0.5) * 1.2;
      this._noiseBurst(at, { buf: this.brown, type: 'lowpass', f: 260, a: 0.006, d: 0.22, gain: 0.5 * near, dest: wall });
      this._noiseBurst(at + 0.01, { type: 'bandpass', f: 1600 + Math.random() * 600, q: 1.2, a: 0.004, d: 0.12, gain: 0.12 * near, dest: wall });
    }
    // halfway, by the window: a long, low breath out
    this._noiseBurst(t + dur * 0.5, { buf: this.brown, type: 'bandpass', f: 380, q: 1.5, a: 0.5, d: 0.9, hold: 0.2, gain: 0.35, dest: wall });
  }

  // the УАЗ: key, starter, a cough, it catches, revs and settles into a lumpy idle. Returns { stop(fade) }
  carStart() {
    if (!this.ready) return null;
    this._gbus();
    const ctx = this.ctx;
    const t = this.now;
    const out = this._gain(1);
    out.connect(this.gSfx);
    const rs = this._gain(0.35);
    out.connect(rs).connect(this.gRevSend);
    // the key, the solenoid
    this._noiseBurst(t, { type: 'highpass', f: 3200, a: 0.001, d: 0.025, gain: 0.3, dest: out });
    this._tone(t, { f: 2700, a: 0.001, d: 0.04, gain: 0.04, dest: out });
    this._noiseBurst(t + 0.06, { buf: this.brown, type: 'lowpass', f: 700, a: 0.002, d: 0.06, gain: 0.6, dest: out });
    // the starter dragging the engine round: a whine that sags on each compression
    const ts = t + 0.08, te = t + 0.9;
    const st = this._osc('sawtooth', 210);
    const sbp = this._filter('bandpass', 1300, 1.4);
    const sg = this._gain(0);
    st.connect(sbp).connect(sg).connect(out);
    sg.gain.setValueAtTime(0.0001, ts);
    sg.gain.linearRampToValueAtTime(0.07, ts + 0.05);
    sg.gain.setValueAtTime(0.07, te - 0.05);
    sg.gain.linearRampToValueAtTime(0.0001, te + 0.03);
    for (let k = 0, tt = ts; tt < te; k++, tt += 0.15) {
      st.frequency.setValueAtTime(235, tt);
      st.frequency.linearRampToValueAtTime(165, tt + 0.1);
      st.frequency.linearRampToValueAtTime(235, tt + 0.15);
      this._noiseBurst(tt + 0.08, { buf: this.brown, type: 'lowpass', f: 240, a: 0.01, d: 0.09, gain: 0.55, dest: out });
    }
    st.start(ts);
    st.stop(te + 0.1);
    // it catches: a bang through the pipe, then the engine's own voice
    const tc = t + 0.9;
    this._noiseBurst(tc, { buf: this.brown, type: 'lowpass', f: 520, a: 0.004, d: 0.3, gain: 1.1, dest: out });
    const eng = this._gain(0);
    const lp = this._filter('lowpass', 500, 0.9);
    const sh = this._shaper(this.distSoft);
    const post = this._gain(0.1); // (the shaper runs hot; this sets the level)
    eng.connect(sh).connect(lp).connect(post).connect(out);
    const f = (rpm) => rpm / 30; // four cylinders: two firings per revolution
    const o1 = this._osc('sawtooth', f(500));
    const o2 = this._osc('square', f(500) / 2);
    const o2g = this._gain(0.55);
    o1.connect(eng);
    o2.connect(o2g).connect(eng);
    // the exhaust: noise chopped by the firing
    const ex = this._noise(this.pink);
    const exg = this._gain(0);
    const am = this._osc('sine', f(500));
    const amg = this._gain(0.5);
    am.connect(amg).connect(exg.gain);
    const exlp = this._filter('lowpass', 600, 0.8);
    const exo = this._gain(0.35);
    ex.connect(exg).connect(exlp).connect(exo).connect(eng);
    const rev = [[0, 500], [0.12, 1300], [0.38, 2250], [0.7, 1500], [1.5, 900], [2.4, 830]];
    for (const p of [o1.frequency, am.frequency]) {
      p.setValueAtTime(f(500), tc);
      for (const [dt, rpm] of rev.slice(1)) p.exponentialRampToValueAtTime(f(rpm), tc + dt);
    }
    o2.frequency.setValueAtTime(f(500) / 2, tc);
    for (const [dt, rpm] of rev.slice(1)) o2.frequency.exponentialRampToValueAtTime(f(rpm) / 2, tc + dt);
    lp.frequency.setValueAtTime(380, tc);
    lp.frequency.linearRampToValueAtTime(1300, tc + 0.38);
    lp.frequency.linearRampToValueAtTime(520, tc + 1.6);
    eng.gain.setValueAtTime(0.0001, tc);
    eng.gain.linearRampToValueAtTime(1.2, tc + 0.08);
    eng.gain.linearRampToValueAtTime(0.6, tc + 0.45);
    eng.gain.linearRampToValueAtTime(0.1, tc + 1.9);
    // a lumpy idle: the revs hunt a little
    for (let tt = tc + 2.5; tt < tc + 30; tt += 0.35 + Math.random() * 0.3) {
      const r = f(830 * (0.96 + Math.random() * 0.08));
      o1.frequency.linearRampToValueAtTime(r, tt);
      am.frequency.linearRampToValueAtTime(r, tt);
      o2.frequency.linearRampToValueAtTime(r / 2, tt);
    }
    // valve tick
    const tick = this._noise(this.white);
    const tg = this._gain(0);
    const tam = this._osc('square', f(830) * 2);
    const tamg = this._gain(0.004);
    tam.connect(tamg).connect(tg.gain);
    const thp = this._filter('highpass', 4000, 0.7);
    tick.connect(thp).connect(tg).connect(out);
    const nodes = [o1, o2, ex, am, tick, tam];
    for (const n of nodes) n.start(tc);
    let stopped = false;
    return {
      stop: (fade = 1) => {
        if (stopped) return;
        stopped = true;
        const n = this.now;
        out.gain.cancelScheduledValues(n);
        out.gain.setValueAtTime(out.gain.value, n);
        out.gain.linearRampToValueAtTime(0.0001, n + fade);
        for (const x of nodes) {
          try { x.stop(Math.max(n, tc) + fade + 0.05); } catch { /* */ }
        }
        try { st.stop(n + 0.05); } catch { /* */ }
        if (!this.offline) setTimeout(() => { try { out.disconnect(); } catch { /* */ } }, (fade + 0.3) * 1000);
      },
    };
  }

  // two notes of an old Soviet horn: "come on, get in"
  carHorn(second = false) {
    if (!this.ready) return;
    this._gbus();
    const t = this.now;
    const mix = this._gain(0);
    const bp = this._filter('bandpass', 950, 0.9);
    const sh = this._shaper(this.distSoft);
    const post = this._gain(0.45);
    mix.connect(sh).connect(bp).connect(post).connect(this.gSfx);
    const rs = this._gain(0.5);
    post.connect(rs).connect(this.gRevSend);
    for (const fq of [405, 508]) {
      const o = this._osc('sawtooth', fq * (second ? 0.995 : 1));
      o.connect(mix);
      o.start(t);
      o.stop(t + 0.4);
    }
    this._env(mix, t, 0.012, 0.22, 0.06, second ? 0.22 : 0.11);
  }

  // a petrol lighter: the lid, the wheel, the flame catching, the lid shut
  lighter() {
    if (!this.ready) return;
    this._gbus();
    const t = this.now;
    this._tone(t, { f: 3300, a: 0.001, d: 0.09, gain: 0.025, dest: this.gSfx });
    this._tone(t, { f: 4150, a: 0.001, d: 0.07, gain: 0.018, dest: this.gSfx });
    this._noiseBurst(t + 0.28, { type: 'bandpass', f: 2600, q: 1.5, a: 0.002, d: 0.05, gain: 0.18, dest: this.gSfx });
    this._noiseBurst(t + 0.3, { type: 'lowpass', f: 1300, a: 0.06, d: 0.4, gain: 0.07, dest: this.gSfx });
    this._noiseBurst(t + 1.25, { type: 'bandpass', f: 1900, q: 2, a: 0.002, d: 0.04, gain: 0.12, dest: this.gSfx });
    this._tone(t + 1.25, { f: 2500, a: 0.001, d: 0.05, gain: 0.02, dest: this.gSfx });
  }

  // a rucksack's zip, tooth by tooth
  zipper(fast = false) {
    if (!this.ready) return;
    this._gbus();
    const t = this.now;
    const dur = fast ? 0.28 : 0.5;
    const n = fast ? 16 : 26;
    for (let i = 0; i < n; i++) {
      const at = t + dur * Math.pow(i / n, 0.8);
      this._noiseBurst(at, { type: 'highpass', f: 2600, a: 0.0008, d: 0.007, gain: 0.07, dest: this.gSfx });
    }
    this._noiseBurst(t, { type: 'bandpass', f: 3400, fEnd: 4600, q: 2, a: 0.04, d: 0.12, hold: dur - 0.1, gain: 0.03, dest: this.gSfx });
  }

  // a rucksack set down on concrete
  softThud() {
    if (!this.ready) return;
    this._gbus();
    const t = this.now;
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 240, a: 0.003, d: 0.14, gain: 0.9, dest: this.gSfx });
    this._noiseBurst(t, { type: 'bandpass', f: 1300, q: 0.8, a: 0.004, d: 0.16, gain: 0.08, dest: this.gSfx });
  }

  // someone takes their place: a step, a breath of the echo
  garageArrive() {
    if (!this.ready) return;
    this._gbus();
    const t = this.now;
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 300, a: 0.004, d: 0.1, gain: 0.25, dest: this.gSfx });
    this._tone(t + 0.04, { f: 1320, fEnd: 1290, a: 0.004, d: 0.7, gain: 0.018, dest: this.gSfx, rev: 0 });
    const g = this._gain(0.4);
    const o = this._osc('sine', 1320);
    o.connect(g).connect(this.gRevSend);
    this._env(g, t + 0.04, 0.004, 0.02, 0.5);
    o.start(t + 0.04);
    o.stop(t + 0.7);
  }

  // ---------- cupboards, the шкафандр ----------
  // a cupboard door: a short wooden creak and the latch (the locker: a tin latch and a squeal)
  cabinetOpen(x, y, z, kind = 'wardrobe') {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 2.5, 1.1);
    pn.connect(this.sfx);
    if (kind === 'locker') {
      this._noiseBurst(t, { type: 'highpass', f: 2600, a: 0.0005, d: 0.02, gain: 0.5, dest: pn });
      [1, 2.71, 5.2].forEach((m, i) => this._tone(t + 0.01, { f: 640 * m, a: 0.001, d: 0.22 - i * 0.05, gain: 0.12 / (i + 1), dest: pn }));
      const o = this._osc('sawtooth', 1500);
      o.frequency.linearRampToValueAtTime(1900, t + 0.18);
      o.frequency.linearRampToValueAtTime(1350, t + 0.42);
      const bp = this._filter('bandpass', 1900, 9);
      const g = this._gain();
      o.connect(bp).connect(g);
      this._out(g, pn, 0.3);
      this._env(g, t + 0.06, 0.04, 0.08, 0.2, 0.15);
      o.start(t + 0.05); o.stop(t + 0.6);
      return;
    }
    if (kind === 'firstaid') {
      this._noiseBurst(t, { type: 'highpass', f: 3000, a: 0.0005, d: 0.015, gain: 0.35, dest: pn });
      this._tone(t, { f: 2300, a: 0.001, d: 0.08, gain: 0.05, dest: pn });
      this.doorCreak(x, y, z, 0.25, 1.7, 0.12);
      return;
    }
    this._noiseBurst(t, { type: 'bandpass', f: 1800, q: 3, a: 0.0006, d: 0.025, gain: 0.3, dest: pn }); // the latch
    this.doorCreak(x, y, z, kind === 'wardrobe' ? 0.55 : 0.4, kind === 'wardrobe' ? 1.1 : 1.35, 0.26);
  }

  // what you take: a clink of nuts, a cartridge in your pocket
  cabinetItem(kind) {
    if (!this.ready) return;
    const t = this.now;
    if (kind === 'nuts') {
      for (let i = 0; i < 5; i++) {
        const tt = t + i * 0.035 + Math.random() * 0.02;
        this._tone(tt, { f: 2600 + Math.random() * 2400, a: 0.001, d: 0.05, gain: 0.05 });
      }
      this._noiseBurst(t, { type: 'bandpass', f: 1500, q: 0.9, a: 0.02, d: 0.1, gain: 0.1 });
    } else {
      this._noiseBurst(t, { type: 'bandpass', f: 900, q: 1.4, a: 0.004, d: 0.05, gain: 0.25 });
      this._tone(t + 0.04, { f: 210, fEnd: 150, a: 0.002, d: 0.08, gain: 0.12 });
      this._noiseBurst(t + 0.1, { type: 'bandpass', f: 1300, q: 0.9, a: 0.03, d: 0.12, gain: 0.1 });
    }
  }

  // close to it, now and then: something in there ticks over, slow, and breathes out through the gap
  shkafTell(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 1.2, 1.6);
    pn.connect(this.sfx);
    for (let i = 0; i < 3; i++) {
      const tt = t + i * 0.42;
      this._noiseBurst(tt, { type: 'bandpass', f: 2600, q: 6, a: 0.0006, d: 0.025, gain: 0.16, dest: pn });
      this._tone(tt, { f: 140, fEnd: 90, a: 0.002, d: 0.06, gain: 0.07, dest: pn });
    }
    this._noiseBurst(t + 1.35, { buf: this.pink, type: 'lowpass', f: 520, q: 0.7, a: 0.5, d: 1.1, hold: 0.2, gain: 0.22, dest: pn, rev: 0.2 });
    this._noiseBurst(t + 1.5, { buf: this.pink, type: 'bandpass', f: 260, q: 3, a: 0.4, d: 0.9, gain: 0.12, dest: pn }); // wet
  }

  // it opens on you: the doors bang out, the motor roars up, steel on steel. mine: it's you
  shkafSpring(x, y, z, mine = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4.5, 0.85);
    pn.connect(this.sfx);
    const rs = this._gain(0.6); pn.connect(rs); rs.connect(this.revSend);
    this.doorShut(x, y, z, 1.3);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 260, fEnd: 1600, q: 1.2, a: 0.01, d: 0.6, gain: 2.2, dest: pn });
    const o = this._osc('sawtooth', 38);
    o.frequency.exponentialRampToValueAtTime(96, t + 0.5);
    const sh = this.ctx.createWaveShaper();
    sh.curve = this.distHard;
    const lp = this._filter('lowpass', 900, 1.2);
    const g = this._gain();
    o.connect(sh).connect(lp).connect(g).connect(pn);
    this._env(g, t, 0.03, 0.5, 0.5, 0.4);
    o.start(t); o.stop(t + 1.0);
    // steel scraping steel
    const sc = this._osc('sawtooth', 2100);
    sc.frequency.exponentialRampToValueAtTime(3400, t + 0.3);
    sc.frequency.exponentialRampToValueAtTime(1700, t + 0.8);
    const sbp = this._filter('bandpass', 2600, 6);
    const sg = this._gain();
    sc.connect(sbp).connect(sg).connect(pn);
    this._env(sg, t + 0.05, 0.03, 0.16, 0.5, 0.25);
    sc.start(t); sc.stop(t + 0.9);
    if (mine) {
      this.sting(0.85);
      this._tone(t, { f: 55, fEnd: 30, a: 0.003, d: 0.9, gain: 0.7, dest: this.body });
    }
  }

  // the grinding while it has someone: a motor, the teeth on the beat of its rollers, something wet
  shkafGrind(x, y, z) {
    if (!this.ready) return null;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    const rs = this._gain(0.35); pn.connect(rs); rs.connect(this.revSend);
    const out = this._gain(0);
    out.connect(pn);
    const o1 = this._osc('sawtooth', 46), o2 = this._osc('square', 92.6);
    const lp = this._filter('lowpass', 620, 1.6);
    const am = this._gain(0.55);
    const lfo = this._osc('square', 9);
    const lg = this._gain(0.45);
    lfo.connect(lg).connect(am.gain);
    const og2 = this._gain(0.25);
    o1.connect(lp); o2.connect(og2).connect(lp);
    lp.connect(am).connect(out);
    // the teeth: crunchy noise gated by the same rollers
    const n = this._noise(this.white);
    const bp = this._filter('bandpass', 1500, 1.4);
    const ng = this._gain(0.0);
    const lg2 = this._gain(0.22);
    lfo.connect(lg2).connect(ng.gain);
    n.connect(bp).connect(ng).connect(out);
    // something wet
    const w = this._noise(this.pink);
    const wbp = this._filter('bandpass', 320, 2.5);
    const wg = this._gain(0.22);
    const wl = this._osc('sine', 1.3);
    const wlg = this._gain(160);
    wl.connect(wlg).connect(wbp.frequency);
    w.connect(wbp).connect(wg).connect(out);
    const srcs = [o1, o2, lfo, n, w, wl];
    srcs.forEach((q) => q.start(t, q.buffer ? Math.random() * 1.5 : undefined));
    out.gain.setTargetAtTime(0.32, t, 0.12);
    const self = this;
    let dead = false;
    return {
      rate(k) {
        if (dead) return;
        const now = self.now;
        o1.frequency.setTargetAtTime(36 + 22 * k, now, 0.2);
        o2.frequency.setTargetAtTime(72 + 44 * k, now, 0.2);
        lfo.frequency.setTargetAtTime(6 + 6 * k, now, 0.2);
        if (k <= 0) out.gain.setTargetAtTime(0.06, now, 0.25);
      },
      stop(fade = 0.5) {
        if (dead) return;
        dead = true;
        const now = self.now;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, Math.max(0.03, fade / 3));
        o1.frequency.setTargetAtTime(14, now, fade / 2);
        srcs.forEach((q) => { try { q.stop(now + fade + 0.6); } catch { /* */ } });
      },
    };
  }

  // a human scream from inside it (isMe: yours, close and dry). k 0..1: the clock running out
  humanScream(x, y, z, isMe = false, k = 0) {
    if (!this.ready) return;
    const t = this.now;
    const dest = isMe ? this._gain(0.55) : this._panner(x, y, z, 3.5, 0.9);
    dest.connect(isMe ? this.body : this.sfx);
    const f = 260 + Math.random() * 60 + k * 120;
    const dur = 0.7 + Math.random() * 0.4 + k * 0.4;
    const v = this._voice(t, {
      dur, type: 'sawtooth', f0: [[0, f * 0.8], [0.08, f * 1.25], [dur * 0.6, f * (1.1 + k * 0.2)], [dur, f * 0.7]],
      vowel: [[0, 'a'], [dur * 0.5, 'A'], [dur, 'o']], vib: [6.5, 30 + k * 40], jitter: 22, rasp: 0.5 + k * 0.4, q: 6, fg: 2.4,
    });
    const g = this._gain();
    const sh = this.ctx.createWaveShaper();
    sh.curve = this.distScream;
    v.connect(sh).connect(g);
    this._out(g, dest, isMe ? 0.2 : 0.7);
    this._env(g, t, 0.03, isMe ? 0.2 : 0.3, 0.22, dur - 0.2);
  }

  // you've got their hand
  grabHand() {
    if (!this.ready) return;
    const t = this.now;
    this._noiseBurst(t, { type: 'bandpass', f: 1400, q: 1, a: 0.01, d: 0.09, gain: 0.25, dest: this.body });
    this._tone(t + 0.02, { f: 130, fEnd: 70, a: 0.003, d: 0.12, gain: 0.3, dest: this.body });
  }

  // the beat (a tick in your head), a hit on it, a miss
  qteTick() {
    if (!this.ready) return;
    const t = this.now;
    this._tone(t, { f: 1250, a: 0.001, d: 0.035, gain: 0.05, dest: this.body });
    this._tone(t, { f: 62, fEnd: 48, a: 0.003, d: 0.09, gain: 0.18, dest: this.body });
  }

  qteHit(perfect = false, victim = false) {
    if (!this.ready) return;
    const t = this.now;
    if (perfect) {
      [1760, 2637, 3520].forEach((f, i) => this._tone(t, { f, a: 0.001, d: 0.28 - i * 0.06, gain: 0.07 / (i + 1), dest: this.body }));
    }
    this._tone(t, { type: 'triangle', f: victim ? 330 : 440, fEnd: victim ? 300 : 400, a: 0.002, d: 0.1, gain: 0.16, dest: this.body });
    this._noiseBurst(t, { type: 'bandpass', f: 2400, q: 1.5, a: 0.0006, d: 0.02, gain: 0.18, dest: this.body });
  }

  qteMiss() {
    if (!this.ready) return;
    const t = this.now;
    const o = this._osc('sawtooth', 98);
    o.frequency.linearRampToValueAtTime(82, t + 0.16);
    const lp = this._filter('lowpass', 500, 2);
    const g = this._gain();
    o.connect(lp).connect(g).connect(this.body);
    this._env(g, t, 0.004, 0.13, 0.14, 0.04);
    o.start(t); o.stop(t + 0.25);
  }

  // a heave together: a grunt, cloth, the thing giving a little (off: tearing at each other — a scrape, no give)
  trapPull(x, y, z, strong = false, off = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 3, 1.0);
    pn.connect(this.sfx);
    if (off) {
      this._noiseBurst(t, { type: 'bandpass', f: 900, fEnd: 500, q: 2, a: 0.01, d: 0.18, gain: 0.3, dest: pn });
      this._tone(t, { type: 'sawtooth', f: 180, fEnd: 120, a: 0.005, d: 0.15, gain: 0.05, dest: pn });
      return;
    }
    const v = this._voice(t, { dur: 0.22, type: 'sawtooth', f0: [[0, 150], [0.06, 175], [0.22, 120]], vowel: 'y', rasp: 0.6, q: 5, fg: 2 });
    const vg = this._gain();
    v.connect(vg).connect(pn);
    this._env(vg, t, 0.01, strong ? 0.22 : 0.15, 0.1, 0.1);
    this._noiseBurst(t, { type: 'bandpass', f: 1500, q: 0.8, a: 0.01, d: 0.12, gain: 0.25, dest: pn }); // cloth
    this._noiseBurst(t + 0.05, { buf: this.pink, type: 'bandpass', f: 520, fEnd: 260, q: 2, a: 0.01, d: 0.25, gain: strong ? 0.5 : 0.3, dest: pn }); // it gives
    if (strong) this._noiseBurst(t + 0.06, { buf: this.brown, type: 'lowpass', f: 300, a: 0.004, d: 0.18, gain: 1.1, dest: pn });
  }

  // out! the machine chokes on it: a crack, sparks, the motor dying, steam — and air
  trapRescue(x, y, z) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, 4, 0.9);
    pn.connect(this.sfx);
    const rs = this._gain(0.6); pn.connect(rs); rs.connect(this.revSend);
    this._noiseBurst(t, { buf: this.brown, type: 'lowpass', f: 900, a: 0.002, d: 0.3, gain: 2.0, dest: pn });
    this._tone(t, { f: 80, fEnd: 36, a: 0.003, d: 0.5, gain: 0.7, dest: pn });
    for (let i = 0; i < 9; i++) this._noiseBurst(t + 0.05 + Math.random() * 0.6, { type: 'highpass', f: 3500 + Math.random() * 3000, a: 0.0005, d: 0.01 + Math.random() * 0.02, gain: 0.35, dest: pn });
    const o = this._osc('sawtooth', 70);
    o.frequency.exponentialRampToValueAtTime(18, t + 1.3);
    const lp = this._filter('lowpass', 500, 2);
    const g = this._gain();
    o.connect(lp).connect(g).connect(pn);
    this._env(g, t, 0.01, 0.3, 1.0, 0.25);
    o.start(t); o.stop(t + 1.5);
    this._noiseBurst(t + 0.15, { type: 'highpass', f: 2800, a: 0.05, d: 1.6, gain: 0.18, dest: pn, rev: 0.3 }); // steam
    [220, 277.2, 329.6, 440].forEach((f, i) => this._tone(t + 0.25 + i * 0.05, { type: 'triangle', f, a: 0.4, d: 1.8, hold: 0.2, gain: 0.03, dest: this.body, rev: 0.6 }));
  }

  // it keeps them: the doors slam, a crunch, the motor hauls up and stops. isMe: you're inside
  trapKill(x, y, z, isMe = false) {
    if (!this.ready) return;
    const t = this.now;
    const pn = this._panner(x, y, z, isMe ? 1 : 4, 0.9);
    pn.connect(this.sfx);
    const rs = this._gain(0.7); pn.connect(rs); rs.connect(this.revSend);
    this.doorShut(x, y, z, 1.5);
    for (let i = 0; i < 4; i++) this._noiseBurst(t + 0.08 + i * 0.12, { buf: this.brown, type: 'lowpass', f: 420 + i * 60, a: 0.003, d: 0.14, gain: 1.6, dest: pn });
    this._noiseBurst(t + 0.1, { buf: this.pink, type: 'bandpass', f: 380, q: 1.5, a: 0.02, d: 0.7, gain: 0.5, dest: pn }); // wet
    const o = this._osc('sawtooth', 50);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.7);
    const sh = this.ctx.createWaveShaper();
    sh.curve = this.distHard;
    const lp = this._filter('lowpass', 1000, 1);
    const g = this._gain();
    o.connect(sh).connect(lp).connect(g).connect(pn);
    this._env(g, t, 0.02, 0.45, 0.08, 0.68);
    o.start(t); o.stop(t + 0.9);
    if (!isMe) this.mateDeath(x, y + 0.2, z, true);
    else {
      this._tone(t, { f: 45, fEnd: 22, a: 0.003, d: 1.6, gain: 0.8, dest: this.body });
      this.stun(0.5, 2.2);
    }
  }

  // A cassette's narrow-band voice, or the prerecorded knock on an old door. The handle is stopped when
  // picked up / out of battery / back at the menu. Bounded loops: no setInterval or wall-clock gameplay.
  tapeLoop(x, y, z, buffer = null, horn = false) {
    if (!this.ready) return null;
    const ctx = this.ctx, t = this.now;
    if (!buffer) {
      const key = horn ? '_campTape' : '_knockTape';
      if (!this[key]) {
        const sr = 12000, dur = horn ? 4 : 2;
        const buf = ctx.createBuffer(1, sr * dur, sr), a = buf.getChannelData(0);
        for (let i = 0; i < a.length; i++) {
          const tt = i / sr;
          if (horn) {
            // a worn-out assembly call, three descending notes, breaking up in the horn
            const k = Math.floor(tt / 0.65), age = tt - k * 0.65;
            const f = [392, 330, 262, 330, 262, 196][Math.min(5, k)];
            const env = Math.min(1, age / 0.04) * Math.max(0, 1 - age / 0.56);
            a[i] = (Math.sin(tt * f * Math.PI * 2) * 0.4 + Math.sin(tt * f * Math.PI * 4) * 0.18 + Math.sin(tt * f * Math.PI * 6) * 0.08) * env;
          } else {
            let v = 0;
            for (const at of [0.1, 0.42, 0.75]) {
              const age = tt - at;
              if (age >= 0 && age < 0.22) v += (Math.sin(age * 170 * Math.PI * 2) + Math.sin(age * 311 * Math.PI * 2) * 0.3) * Math.exp(-age * 24) * 0.5;
            }
            a[i] = v;
          }
        }
        this[key] = buf;
      }
      buffer = this[key];
    }
    const pn = this._panner(x, y, z, horn ? 13 : 5, horn ? 0.65 : 0.95);
    const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
    const hp = this._filter('highpass', horn ? 350 : 220, 0.7);
    const lp = this._filter('lowpass', horn ? 2900 : 2400, 0.7);
    const out = this._gain(horn ? 0.75 : 0.9);
    src.connect(hp).connect(lp).connect(out).connect(pn); pn.connect(this.sfx);
    const hiss = this._noise(this.white), hf = this._filter('bandpass', 2100, 0.5), hg = this._gain(horn ? 0.035 : 0.018);
    hiss.connect(hf).connect(hg).connect(out);
    src.start(t); hiss.start(t);
    let stopped = false;
    src.onended = () => { [src,hp,lp,out,pn,hiss,hf,hg].forEach((n) => { try { n.disconnect(); } catch { /* already gone */ } }); };
    return { stop: () => {
      if (stopped) return;
      stopped = true;
      const end = this.now + 0.12;
      out.gain.setTargetAtTime(0, this.now, 0.025);
      try { src.stop(end); hiss.stop(end); } catch { /* stopped */ }
    } };
  }
  campSpeaker(x, y, z) { return this.tapeLoop(x, y, z, null, true); }

  crowbarHit(x, y, z) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 4, 0.95); pn.connect(this.sfx);
    const t = this.now;
    this._noiseBurst(t, { type: 'bandpass', f: 1700, q: 3, a: 0.002, d: 0.16, gain: 0.55, dest: pn, rev: 0.18 });
    this._tone(t, { type: 'triangle', f: 730, fEnd: 190, a: 0.005, d: 0.48, gain: 0.16, dest: pn });
    this._noiseBurst(t + 0.07, { type: 'highpass', f: 3900, a: 0.002, d: 0.045, gain: 0.17, dest: pn });
  }
  ladderStep(x, y, z) {
    if (!this.ready) return;
    const pn = this._panner(x, y, z, 3, 1.1); pn.connect(this.sfx);
    this._tone(this.now, { type: 'sawtooth', f: 310, fEnd: 180, a: 0.02, d: 0.26, gain: 0.035, dest: pn });
    this._noiseBurst(this.now, { type: 'bandpass', f: 700, q: 2, a: 0.004, d: 0.08, gain: 0.16, dest: pn });
  }

  uiClick() {
    if (!this.ready) return;
    const t = this.now;
    const o = this._osc('sine', 700); o.frequency.exponentialRampToValueAtTime(1500, t + 0.08);
    const g = this._gain(); o.connect(g).connect(this.ui);
    this._env(g, t, 0.003, 0.18, 0.14); o.start(t); o.stop(t + 0.2);
  }
}

export const audio = new AudioEngine();
