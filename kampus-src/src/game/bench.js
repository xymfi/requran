// ?bench — fixed-spot FPS benchmark (TEXTURE-PLAN.md, Phase 0). tools/bench.mjs drives it.
//
// The game starts without the start screen, at a fixed hour (?bench=10 → 10:00, the default;
// ?bench=20 for night), with seeded traffic and crowd. The player is placed at each spot in
// turn; after SETTLE seconds the frame times are recorded for MEASURE seconds. The automatic
// graphics step-down (perfguard.js) is off, so every run measures the same settings.
// ?spots= replaces the spots (see below). Results are in window.__bench: { done, results: [{ spot, fps, p95, calls, tris }] }.
import { WORLD } from "../config.js";

const qs = new URLSearchParams(location.search);
export const BENCH = qs.has("bench");
export const BENCH_HOUR = +qs.get("bench") || 10;

// real metres (like ?at=), each standing on open ground and looking at something
export const SPOTS = [
  { spot: "spawn", at: [560, 556], look: [345, 224] }, // Lingkungan Budi by the lake, DTC far off
  { spot: "dtc", at: [331, 155], look: [345, 224] }, // the DTC concrete from Lingkungan Budi
  { spot: "junction", at: [586, 576], look: [540, 357] }, // road, traffic, kerbs
  { spot: "padang", at: [596, 302], look: [700, 302] }, // open grass
  { spot: "library", at: [-26, 348], look: [54, 346] }, // Perpustakaan Utama
  { spot: "carpark", at: [-69, 818], look: [-69, 700] }, // largest car park
];
// ?spots=x,z,lookX,lookZ;x,z,lookX,lookZ… replaces the list (for screenshots of one place)
const custom = qs.get("spots")?.split(";").map((t, i) => {
  const [x, z, lx, lz] = t.split(",").map(Number);
  return { spot: `custom${i + 1}`, at: [x, z], look: [lx, lz] };
});
if (custom?.length) SPOTS.splice(0, SPOTS.length, ...custom);
const SETTLE = 2.5, MEASURE = 5, WARMUP = 4; // seconds; WARMUP is added before the first spot

export class Bench {
  constructor({ player, rig, col, renderer }) {
    Object.assign(this, { player, rig, col, renderer });
    this.i = -1;
    this.state = window.__bench = { done: false, results: [] };
    this.next();
  }

  next() {
    this.i++;
    this.t = this.i ? 0 : -WARMUP;
    this.frames = [];
    this.gpu = { ms: 0, frames: 0, busy: false, flushed: false, done: false };
    const s = SPOTS[this.i];
    if (!s) {
      this.state.done = true;
      console.info("bench", JSON.stringify(this.state.results));
      return;
    }
    const k = WORLD.scale, p = this.player.pos;
    p.set(s.at[0] * k, 0, s.at[1] * k);
    p.y = this.col.groundAt(p.x, p.z);
    this.player.yaw = Math.atan2(s.look[0] * k - p.x, s.look[1] * k - p.z);
    this.rig.snap(this.player);
  }

  // GPU time from the WebGPU timestamp queries. A read returns the duration of every render
  // pass recorded since the previous read. So: one read when measuring starts (thrown away),
  // one when it ends, which then covers exactly the measured frames. A read can take a couple
  // of seconds with an uncapped frame rate, as it waits for the GPU queue.
  timeGPU(end) {
    const g = this.gpu, pool = this.renderer.backend?.timestampQueryPool?.render;
    if (!pool || g.busy || g.done || (end && !g.flushed) || (!end && g.flushed)) return;
    g.busy = true;
    const id = this.i;
    this.renderer.resolveTimestampsAsync("render").then(() => {
      g.busy = false;
      if (id !== this.i) return;
      if (!end) return (g.flushed = true);
      let ms = 0;
      for (const d of pool.timestamps?.values() || []) ms += d;
      const frames = pool.frames?.length || 0;
      if (frames && Number.isFinite(ms)) Object.assign(g, { ms, frames });
      g.done = true;
    }, () => (g.busy = false));
  }

  // once per frame, after rendering, with the real (unclamped) frame time in seconds
  update(dt) {
    if (this.state.done) return;
    this.t += dt;
    if (this.t > SETTLE) this.timeGPU(this.t >= SETTLE + MEASURE);
    if (this.t > SETTLE && this.t <= SETTLE + MEASURE) this.frames.push(dt);
    // wait (up to 6 s more) for the closing GPU read
    const gpuPending = this.renderer.backend?.trackTimestamp && !this.gpu.done && this.t < SETTLE + MEASURE + 6;
    if (this.t < SETTLE + MEASURE || gpuPending) return;
    const f = this.frames.sort((a, b) => a - b), sum = f.reduce((a, b) => a + b, 0);
    const info = this.renderer.info.render;
    this.state.results.push({
      spot: SPOTS[this.i].spot,
      fps: +(f.length / sum).toFixed(1),
      p95: +(f[Math.floor(f.length * 0.95)] * 1000).toFixed(1), // ms, the slow frames
      // ms of GPU work per frame (WebGPU timestamp queries), steadier than FPS; null if unsupported
      gpu: this.gpu.frames ? +(this.gpu.ms / this.gpu.frames).toFixed(2) : null,
      calls: info.drawCalls ?? info.calls,
      tris: info.triangles,
    });
    this.next();
  }
}
