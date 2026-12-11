// Synthesises the trailer score offline (no samples, nothing licensed) on the beat
// grid in src/trailer/timeline.js, and writes out/music.wav (48 kHz stereo).
//   node tools/trailer/music.mjs          full score: drums, 808, pads, plucks, impacts
//   PERC=1 node tools/trailer/music.mjs   percussion-only mix → out/music-perc.wav
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { BEAT, BAR, DURATION, HITS } from "../../src/trailer/timeline.js";

const PERC = process.env.PERC === "1";
const SR = 48000, N = Math.ceil(DURATION * SR), TAU = Math.PI * 2;
const L = new Float32Array(N), R = new Float32Array(N), SL = new Float32Array(N), SRv = new Float32Array(N);
let seed = 7;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const noise = () => rnd() * 2 - 1;
const STEP = BEAT / 4;

// ---------- mixing ----------
function put(t, x, gain = 1, pan = 0, send = 0) {
  const i0 = Math.round(t * SR), a = ((pan + 1) * Math.PI) / 4, gl = gain * Math.cos(a) * Math.SQRT2, gr = gain * Math.sin(a) * Math.SQRT2;
  for (let i = 0; i < x.length; i++) {
    const j = i0 + i;
    if (j < 0 || j >= N) continue;
    L[j] += x[i] * gl; R[j] += x[i] * gr;
    if (send) { SL[j] += x[i] * gl * send; SRv[j] += x[i] * gr * send; }
  }
}
const buf = (dur) => new Float32Array(Math.max(1, Math.round(dur * SR)));
const osc = (type, p) => {
  p -= Math.floor(p);
  return type === "sine" ? Math.sin(TAU * p) : type === "saw" ? 2 * p - 1 : type === "square" ? (p < 0.5 ? 1 : -1) : 1 - 4 * Math.abs(p - 0.5);
};
// Chamberlin state-variable filter; fc may be a function of time
function svf(x, fc, q = 0.8, mode = "lp") {
  let lo = 0, bp = 0;
  const out = new Float32Array(x.length), fn = typeof fc === "function";
  for (let i = 0; i < x.length; i++) {
    const c = Math.min(7000, Math.max(20, fn ? fc(i / SR) : fc)), f = 2 * Math.sin((Math.PI * c) / SR);
    lo += f * bp;
    const hi = x[i] - lo - q * bp;
    bp += f * hi;
    out[i] = mode === "lp" ? lo : mode === "bp" ? bp : hi;
  }
  return out;
}
function hp1(x, fc) {
  const a = 1 / (1 + (TAU * fc) / SR), out = new Float32Array(x.length);
  let y = 0, px = 0;
  for (let i = 0; i < x.length; i++) { y = a * (y + x[i] - px); px = x[i]; out[i] = y; }
  return out;
}

// ---------- instruments ----------
function kick(t, g = 1, low = false) {
  const x = buf(0.5);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const s = i / SR, f = (low ? 38 : 46) + (low ? 70 : 115) * Math.exp(-s * 30);
    ph += f / SR;
    x[i] = Math.tanh((Math.sin(TAU * ph) * Math.exp(-s * (low ? 5 : 6.5)) + (low ? 0 : noise() * Math.exp(-s * 400) * 0.35)) * 1.6);
  }
  put(t, x, 0.85 * g);
}
function bass(t, f, dur, g = 1) {
  if (PERC) return;
  const x = buf(dur + 0.08);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    ph += (f * (1 + 0.6 * Math.exp(-s * 45))) / SR;
    const env = Math.min(1, s / 0.004) * Math.exp(-s * 1.3) * Math.min(1, (dur + 0.08 - s) / 0.06);
    x[i] = Math.tanh(Math.sin(TAU * ph) * 2.2) * env;
  }
  put(t, x, 0.42 * g);
}
function clap(t, g = 1, pan = 0) {
  const x = buf(0.35);
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    let e = Math.exp(-s * 18) * 0.6;
    for (const o of [0, 0.011, 0.023]) if (s >= o) e += Math.exp(-(s - o) * 160);
    x[i] = noise() * e;
  }
  const b = svf(x, 1500, 0.9, "bp"), body = buf(0.2);
  for (let i = 0; i < body.length; i++) body[i] = Math.sin((TAU * 185 * i) / SR) * Math.exp((-i / SR) * 22) * 0.5;
  put(t, b, 0.75 * g, pan, 0.25);
  put(t, body, 0.5 * g, pan);
}
function hat(t, g = 1, open = false, pan = 0.15) {
  const x = buf(open ? 0.3 : 0.06);
  for (let i = 0; i < x.length; i++) x[i] = noise() * Math.exp((-i / SR) * (open ? 11 : 75));
  put(t, hp1(hp1(x, 7000), 7000), 0.32 * g, pan, 0.05);
}
function crash(t, g = 1) {
  const x = buf(1.6);
  for (let i = 0; i < x.length; i++) x[i] = noise() * Math.exp((-i / SR) * 2.6);
  put(t, hp1(hp1(x, 4500), 4500), 0.22 * g, 0, 0.3);
}
function pad(t, dur, notes, g = 1, cutoff = 1200) {
  if (PERC) return;
  const x = buf(dur + 1.2), det = [-0.006, 0, 0.0055];
  const ph = notes.flatMap(() => det.map(() => rnd()));
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    let v = 0, k = 0;
    for (const f of notes) for (const d of det) { ph[k] += (f * (1 + d)) / SR; v += osc("saw", ph[k++]); }
    const env = Math.min(1, s / 0.7) * Math.min(1, Math.max(0, (dur + 1.2 - s) / 1.2));
    x[i] = (v / (notes.length * 3)) * env;
  }
  put(t, svf(x, cutoff, 0.9), 0.5 * g, 0, 0.45);
}
function pluck(t, f, g = 1, pan = 0) {
  if (PERC) return;
  const x = buf(0.45);
  let p = 0;
  for (let i = 0; i < x.length; i++) { const s = i / SR; p += f / SR; x[i] = (osc("saw", p) * 0.6 + osc("square", p * 1.003) * 0.4) * Math.exp(-s * 7); }
  put(t, svf(x, (s) => 380 + 2600 * Math.exp(-s * 16), 0.7), 0.2 * g, pan, 0.3);
}
function stab(t, notes, g = 1) {
  if (PERC) return;
  const x = buf(0.32);
  const ph = notes.map(() => 0);
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    let v = 0;
    notes.forEach((f, k) => { ph[k] += f / SR; v += osc("saw", ph[k]) + osc("saw", ph[k] * 1.007); });
    x[i] = (v / (notes.length * 2)) * Math.min(1, s / 0.004) * Math.exp(-s * 9);
  }
  put(t, svf(x, (s) => 700 + 2400 * Math.exp(-s * 10), 0.6), 0.36 * g, 0, 0.3);
}
function bell(t, f, g = 1, pan = 0) {
  if (PERC) return;
  const x = buf(2.2);
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    x[i] = (Math.sin(TAU * f * s) + 0.35 * Math.sin(TAU * f * 2.76 * s) * Math.exp(-s * 3) + 0.15 * Math.sin(TAU * f * 5.4 * s) * Math.exp(-s * 6)) * Math.exp(-s * 1.8) * Math.min(1, s / 0.003);
  }
  put(t, x, 0.16 * g, pan, 0.55);
}
function riser(t0, t1, g = 1) {
  const d = t1 - t0, x = buf(d), tone = buf(d);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const u = i / x.length;
    x[i] = noise() * u * u;
    ph += (180 * Math.pow(7, u)) / SR;
    tone[i] = PERC ? 0 : Math.sin(TAU * ph) * u * u * 0.25;
  }
  put(t0, svf(x, (s) => 300 * Math.pow(20, s / d), 1.2, "bp"), 0.55 * g, 0, 0.35);
  put(t0, tone, 0.35 * g, 0, 0.3);
}
function reverseCymbal(t0, t1, g = 1) {
  const x = buf(t1 - t0);
  for (let i = 0; i < x.length; i++) x[i] = noise() * Math.pow(i / x.length, 3);
  put(t0, hp1(hp1(x, 3500), 3500), 0.4 * g, 0, 0.2);
}
function snareRoll(t0, t1, r0, r1, g = 1) {
  for (let t = t0, k = 0; t < t1; k++) {
    const u = (t - t0) / (t1 - t0);
    clap(t, g * (0.25 + 0.75 * u * u), (k % 2 ? 0.2 : -0.2));
    t += 1 / (r0 + (r1 - r0) * u);
  }
}
function boom(t, g = 1) {
  const x = buf(3.2);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    ph += (28 + 34 * Math.exp(-s * 2.2)) / SR;
    x[i] = Math.tanh(Math.sin(TAU * ph) * Math.exp(-s * 1.2) * 2.2 + noise() * Math.exp(-s * 9) * 0.6);
  }
  put(t, svf(x, 1800, 0.7), 0.95 * g, 0, 0.5);
}
function hit(t, g = 1) {
  const x = buf(0.9);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    ph += (52 + 80 * Math.exp(-s * 18)) / SR;
    x[i] = Math.tanh(Math.sin(TAU * ph) * Math.exp(-s * 4.5) * 1.8 + noise() * Math.exp(-s * 35) * 0.8);
  }
  put(t, svf(x, 3000, 0.7), 0.6 * g, 0, 0.35);
}
function braam(t, root, g = 1) {
  if (PERC) return;
  const x = buf(4.5), fs = [root, root * 2, root * 2.006, root * 3, root * 4.01];
  const ph = fs.map(() => rnd());
  for (let i = 0; i < x.length; i++) {
    const s = i / SR;
    let v = 0;
    fs.forEach((f, k) => { ph[k] += f / SR; v += osc("saw", ph[k]) / (k + 1); });
    x[i] = v * Math.min(1, s / 0.03) * Math.exp(-s * 0.9);
  }
  put(t, svf(x, (s) => 160 + 1600 * Math.exp(-((s - 0.5) ** 2) * 3), 0.7), 0.5 * g, 0, 0.5);
}
function whoosh(tc, g = 1) {
  const d = 0.55, x = buf(d);
  for (let i = 0; i < x.length; i++) { const u = i / x.length; x[i] = noise() * Math.sin(Math.PI * u) ** 2; }
  const y = svf(x, (s) => 3500 * Math.pow(0.12, s / d), 1.3, "bp");
  put(tc - d * 0.75, y, 0.55 * g, -0.4, 0.2);
}

// ---------- the score ----------
const CH = [
  { root: 55.0, notes: [220.0, 261.63, 329.63] }, // Am
  { root: 43.65, notes: [174.61, 220.0, 261.63] }, // F
  { root: 49.0, notes: [196.0, 246.94, 293.66] }, // G
  { root: 41.2, notes: [164.81, 196.0, 246.94] }, // Em
];
const chord = (bar) => CH[((bar % 4) + 4) % 4];
const T = (bar, step = 0) => bar * BAR + step * STEP;

// intro 0–10: braam, pad opening up, heartbeat, then a build
braam(0.05, 55, 0.7);
boom(0.05, 0.5);
for (let b = 0; b < 4; b++) pad(T(b), BAR, chord(b).notes, 0.8, 450 + b * 260);
for (let b = 1; b < 4; b++) { kick(T(b), 0.6, true); kick(T(b) + 0.27, 0.42, true); }
for (let b = 2; b < 4; b++) for (let s = 0; s < 16; s += 2) hat(T(b, s), 0.35 + (s % 4 ? 0 : 0.15));
riser(6.25, 10, 0.9);
reverseCymbal(8.0, 10, 1);
snareRoll(8.75, 9.92, 5, 18, 0.6);

// a drum bar: boom-bap with trap hats; `full` adds 16th hats and stabs (drop 2)
function drums(b, full = false) {
  const c = chord(b);
  for (const s of [0, 7, 10]) kick(T(b, s), s ? 0.8 : 1);
  const kicks = [0, 7, 10, 16];
  for (let k = 0; k < 3; k++) bass(T(b, kicks[k]), c.root, (kicks[k + 1] - kicks[k]) * STEP - 0.03, k ? 0.85 : 1);
  clap(T(b, 4)); clap(T(b, 12));
  const roll = b % 2 === 1;
  for (let s = 0; s < 16; s++) {
    if (!full && s % 2 && !(roll && s >= 13)) continue;
    hat(T(b, s), (s % 4 === 0 ? 0.9 : s % 2 ? 0.45 : 0.65), false, s % 2 ? -0.2 : 0.2);
  }
  if (roll) for (let k = 0; k < 3; k++) hat(T(b, 14) + k * (STEP / 1.5), 0.5);
  if (b % 4 === 3) hat(T(b, 14), 0.7, true);
  // 8th-note arp an octave up
  for (let s = 0; s < 16; s += full ? 1 : 2) pluck(T(b, s), c.notes[(s / (full ? 1 : 2)) % 3] * 2, full ? 0.75 : 1, s % 4 < 2 ? -0.35 : 0.35);
  if (full) { stab(T(b, 6), c.notes.map((f) => f * 2)); stab(T(b, 14), c.notes.map((f) => f * 2), 0.8); }
  pad(T(b), BAR, c.notes, 0.35, 900);
}

// drop 1 10–25
crash(10, 1.2);
for (let b = 4; b < 10; b++) drums(b);
snareRoll(T(9, 12), 24.5, 8, 8, 0.5);

// break 25–30: maghrib, pad and bells, then the build
pad(25, BAR, CH[0].notes, 0.9, 700);
pad(27.5, BAR, CH[1].notes, 0.9, 900);
kick(25.0, 0.6, true);
kick(27.5, 0.5, true);
[[25.6, 659.25], [26.25, 587.33], [26.9, 523.25], [27.55, 493.88], [28.2, 523.25], [28.85, 440.0]].forEach(([t, f], i) => bell(t, f, 1, i % 2 ? 0.3 : -0.3));
riser(27.0, 30, 1);
reverseCymbal(28.2, 30, 1);
snareRoll(28.75, 29.92, 6, 22, 0.65);

// drop 2 30–40
crash(30, 1.3);
for (let b = 12; b < 16; b++) drums(b, true);
// montage 40–42.5: a hit on every beat
for (let k = 0; k < 4; k++) {
  const t = 40 + k * BEAT;
  kick(t, 1); clap(t, 0.8); crash(t, 0.5);
  stab(t, chord(16).notes.map((f) => f * 2), 1);
  bass(t, chord(k).root, BEAT - 0.03, 1);
  for (let s = 1; s < 4; s++) hat(t + s * STEP, 0.6);
}
// slow motion 42.5–45: drums out, low pad, build into silence
pad(42.5, 2.2, CH[0].notes, 0.9, (s) => 1400 - s * 450);
kick(42.5, 0.8, true);
bass(42.5, 55, 2.0, 0.8);
riser(42.6, 44.85, 1.1);
reverseCymbal(43.3, 44.85, 1.1);

// title 45: the boom
braam(45, 55, 1);
crash(45, 1.4);
pad(45.3, 4.4, [220, 261.63, 329.63, 493.88], 0.7, 800);
kick(47.5, 0.6, true);
for (let s = 0; s < 16; s += 2) hat(T(19, s), 0.25);
// end card 50–57: soft resolve
pad(50, 5.2, [220, 329.63, 493.88, 554.37], 0.75, 1100);
bell(50, 880, 1.1, 0); bell(50.02, 659.25, 0.8, -0.3); bell(50.04, 440, 0.8, 0.3);
kick(50, 0.4, true);

// accents from the timeline
for (const h of HITS) {
  if (h.k === "slam") { whoosh(h.t, h.a); hit(h.t, h.a); }
  if (h.k === "drop") { hit(h.t, 1.2); boom(h.t, 0.7); }
  if (h.k === "boom") boom(h.t, 1.2);
  if (h.k === "soft") hit(h.t, 0.35);
}

// ---------- tape stop into the break (24.45 → 25.0) ----------
function tapeStop(a, t0, t1) {
  const i0 = Math.round(t0 * SR), i1 = Math.round(t1 * SR), src = a.slice(i0, i1);
  let p = 0;
  for (let i = i0; i < i1; i++) {
    const u = (i - i0) / (i1 - i0);
    const k = Math.floor(p), fr = p - k;
    a[i] = ((src[k] ?? 0) * (1 - fr) + (src[k + 1] ?? 0) * fr) * (1 - u * u);
    p += 1 - u;
  }
}
for (const a of [L, R, SL, SRv]) tapeStop(a, 24.45, 25.0);

// ---------- reverb (Freeverb-style) on the send ----------
function reverb(inp, spread) {
  const k = SR / 44100, combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((d) => Math.round((d + spread) * k));
  const aps = [556, 441, 341, 225].map((d) => Math.round((d + spread) * k));
  const out = new Float32Array(N);
  for (const d of combs) {
    const line = new Float32Array(d);
    let idx = 0, filt = 0;
    for (let i = 0; i < N; i++) {
      const y = line[idx];
      filt = y * 0.75 + filt * 0.25;
      line[idx] = inp[i] * 0.015 + filt * 0.86;
      out[i] += y;
      idx = (idx + 1) % d;
    }
  }
  for (const d of aps) {
    const line = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < N; i++) {
      const b = line[idx], x = out[i];
      out[i] = -x + b;
      line[idx] = x + b * 0.5;
      idx = (idx + 1) % d;
    }
  }
  return out;
}
const WL = reverb(SL, 0), WR = reverb(SRv, 23);

// ---------- master: sum, DC block, soft clip, normalise, fade ----------
const mix = [L, R].map((d, c) => hp1(d.map((v, i) => v + (c ? WR : WL)[i] * 2.2), 25));
let raw = 0, peak = 0;
for (const ch of mix) for (let i = 0; i < N; i++) raw = Math.max(raw, Math.abs(ch[i]));
const drive = 1.35 / raw; // a little saturation on the loudest hits only
for (const ch of mix) for (let i = 0; i < N; i++) { ch[i] = Math.tanh(ch[i] * drive); peak = Math.max(peak, Math.abs(ch[i])); }
const fadeIn = 0.05 * SR, fadeOut = Math.round(55.8 * SR);
for (const ch of mix) for (let i = 0; i < N; i++) {
  ch[i] *= 0.93 / peak;
  if (i < fadeIn) ch[i] *= i / fadeIn;
  if (i > fadeOut) ch[i] *= Math.max(0, 1 - (i - fadeOut) / (N - fadeOut));
}

// ---------- WAV ----------
const out = Buffer.alloc(44 + N * 4);
out.write("RIFF", 0); out.writeUInt32LE(36 + N * 4, 4); out.write("WAVE", 8);
out.write("fmt ", 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
out.writeUInt32LE(SR, 24); out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
out.write("data", 36); out.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix[0][i])) * 32767), 44 + i * 4);
  out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix[1][i])) * 32767), 46 + i * 4);
}
const dir = join(dirname(fileURLToPath(import.meta.url)), "out");
mkdirSync(dir, { recursive: true });
const file = join(dir, PERC ? "music-perc.wav" : "music.wav");
writeFileSync(file, out);
console.log("wrote", file, `${DURATION}s`, `raw peak ${raw.toFixed(2)}`);
