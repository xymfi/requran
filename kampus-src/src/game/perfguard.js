// Watches the frame rate and steps the graphics down when the device can't keep up,
// so a slow phone ends up playable instead of laggy. Each step is cheap to apply at
// runtime; the reached level is remembered on the device for the next visit.
//
//   1. resolution down to 1× (biggest win on high-DPI phones)
//   2. sun/moon shadows off
//   3. view distance shortened (fog pulled in, far trees and buildings culled)
//   4. resolution down to 0.75×
import { Q } from "../config.js";

const KEY = "kampus-perf";
const TARGET = 24; // average FPS below this for a whole window → step down
const WINDOW = 4; // seconds of frames per measurement
const WARMUP = 6; // seconds after start before measuring (shaders compile, chunks load)

export class PerfGuard {
  constructor({ renderer, camera, env, onChange }) {
    this.renderer = renderer;
    this.camera = camera;
    this.env = env;
    this.onChange = onChange;
    this.level = 0;
    this.t = -WARMUP;
    this.n = 0;
    this.steps = [
      () => this.setRatio(Math.min(Q.pixelRatio, 1)),
      () => { env.sun.castShadow = false; },
      () => this.setFar(Math.min(Q.far, 800)),
      () => this.setRatio(Math.min(Q.pixelRatio, 0.75)),
    ];
    // a quality picked in the URL (?q=low|high) starts fresh instead of from the saved level
    let saved = 0;
    try { if (!new URLSearchParams(location.search).has("q")) saved = +localStorage.getItem(KEY) || 0; } catch {}
    while (this.level < Math.min(saved, this.steps.length)) this.steps[this.level++]();
  }

  get maxed() { return this.level >= this.steps.length; }

  setRatio(r) {
    this.renderer.setPixelRatio(r);
    this.renderer.setSize(innerWidth, innerHeight);
  }

  setFar(far) {
    const { camera, env } = this;
    camera.far = far;
    camera.updateProjectionMatrix();
    env.fog.near = far * 0.18;
    env.fog.far = far * 0.85;
    env.sky.scale.setScalar(far / Q.far); // the sky dome must stay inside the far plane
  }

  // call once per rendered frame with the real (unclamped) frame time in seconds
  update(rawDt) {
    if (this.maxed) return;
    if (rawDt > 0.5) { this.t = Math.min(this.t, 0); this.n = 0; return; } // tab was hidden / a hitch: start over
    this.t += rawDt;
    if (this.t <= 0) return;
    this.n++;
    if (this.t < WINDOW) return;
    const fps = this.n / this.t;
    this.t = -1.5; // let the change settle before measuring again
    this.n = 0;
    if (fps >= TARGET) return;
    this.steps[this.level++]();
    try { localStorage.setItem(KEY, String(this.level)); } catch {}
    this.onChange?.(this.level, fps);
  }
}
