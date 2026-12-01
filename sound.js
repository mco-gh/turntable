// Vinyl noises, synthesized with Web Audio: surface crackle and hiss while the
// needle is in the groove, a soft thump when it drops, a tick when it lifts.
// (Spotify's own audio can't be processed, so this plays alongside it.)

let ctx = null;
let master = null;
let crackle = null; // { src, gain }
let level = 0.5;

function ensure() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);
  return ctx;
}

/** Call from a click, so the browser lets us make sound later. */
export function unlockAudio() {
  const c = ensure();
  if (c?.state === 'suspended') c.resume().catch(() => {});
}

export function setCrackleLevel(v) {
  level = v;
  if (crackle) crackle.gain.gain.setTargetAtTime(gainFor(), ctx.currentTime, 0.2);
}

const gainFor = () => level * 0.22;

function crackleBuffer(c) {
  const seconds = 6;
  const rate = c.sampleRate;
  const buf = c.createBuffer(2, seconds * rate, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let hiss = 0;
    for (let i = 0; i < d.length; i++) {
      hiss = hiss * 0.86 + (Math.random() * 2 - 1) * 0.14;   // softened hiss
      d[i] = hiss * 0.05;
    }
    // Pops: sparse, random, each a tiny decaying spike. A few bigger ones.
    const pops = seconds * 34;
    for (let p = 0; p < pops; p++) {
      const at = Math.floor(Math.random() * (d.length - 400));
      const big = Math.random() < 0.06;
      const amp = (big ? 0.9 : 0.22 + Math.random() * 0.3) * (Math.random() < 0.5 ? -1 : 1);
      const len = big ? 260 : 40 + Math.random() * 80;
      for (let k = 0; k < len; k++) d[at + k] += amp * Math.exp(-k / (len / 5)) * (k % 2 ? -0.6 : 1);
    }
    // Once per revolution-ish, a faint repeating tick from a "scratch".
    for (let t = 0.4; t < seconds; t += 1.8) {
      const at = Math.floor(t * rate) + ch * 7;
      for (let k = 0; k < 120; k++) d[at + k] += 0.35 * Math.exp(-k / 18);
    }
  }
  return buf;
}

let buffer = null;

export function startCrackle() {
  const c = ensure();
  if (!c || crackle || level <= 0) return;
  buffer ??= crackleBuffer(c);
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 260;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 7000;
  const gain = c.createGain();
  gain.gain.value = 0;
  src.connect(hp).connect(lp).connect(gain).connect(master);
  src.start(0, Math.random() * 5);
  gain.gain.setTargetAtTime(gainFor(), c.currentTime, 0.15);
  crackle = { src, gain };
}

export function stopCrackle() {
  if (!crackle) return;
  const { src, gain } = crackle;
  crackle = null;
  gain.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
  src.stop(ctx.currentTime + 0.5);
}

/** The needle landing: a low thump and a click. */
export function needleDrop() {
  const c = ensure();
  if (!c || level <= 0) return;
  const t = c.currentTime;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.frequency.setValueAtTime(90, t);
  osc.frequency.exponentialRampToValueAtTime(38, t + 0.18);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.35 * level + 0.05, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + 0.3);
  tick(0.4);
}

/** A short tick, for the needle lifting or a button. */
export function tick(amount = 0.25) {
  const c = ensure();
  if (!c || level <= 0) return;
  const len = Math.floor(c.sampleRate * 0.03);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len / 8));
  const src = c.createBufferSource();
  src.buffer = buf;
  const g = c.createGain();
  g.gain.value = amount * level;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 1200;
  src.connect(hp).connect(g).connect(master);
  src.start();
}

/**
 * Route an <audio> element through Web Audio so we can listen to it: returns a
 * function giving { low, high } loudness (0–1) for the speakers, or null when
 * Web Audio isn't available (the element then plays as it is).
 */
export function listenTo(el) {
  const c = ensure();
  if (!c) return null;
  const src = c.createMediaElementSource(el);
  const an = c.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0.3;
  src.connect(an);
  an.connect(c.destination);
  const bins = new Uint8Array(an.frequencyBinCount);
  const hz = c.sampleRate / an.fftSize;
  const band = (lo, hi) => [Math.max(1, Math.round(lo / hz)), Math.max(2, Math.round(hi / hz))];
  const [l0, l1] = band(40, 250);
  const [h0, h1] = band(900, 3500);   // old records have little above 3–4 kHz
  // Old recordings are quiet and thin, new ones loud: measure each band against its
  // own recent average and peak, so the cones kick on the beats whatever the record.
  const band2 = () => ({ avg: 0.1, peak: 0.2 });
  const L = band2(), H = band2();
  const kick = (b, v, curve) => {
    b.avg = b.avg * 0.96 + v * 0.04;
    b.peak = Math.max(v, b.peak * 0.995, b.avg + 0.03);
    const floor = b.avg * 0.8;
    return Math.min(1, Math.max(0, (v - floor) / (b.peak - floor))) ** curve;
  };
  return () => {
    an.getByteFrequencyData(bins);
    let lo = 0, hi = 0;
    for (let i = l0; i <= l1; i++) lo += bins[i];
    for (let i = h0; i <= h1; i++) hi += bins[i];
    lo /= (l1 - l0 + 1) * 255;
    hi /= (h1 - h0 + 1) * 255;
    return { low: kick(L, lo, 1.5), high: kick(H, hi, 0.8) };
  };
}
