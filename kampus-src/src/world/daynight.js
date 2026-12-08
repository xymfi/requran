// Game clock and the day/night cycle: the real sun path over Kuala Lumpur in
// late November (lat 3.1°N, declination −21°: it rises in the east-southeast and
// passes high to the south), sky/fog/light palettes keyed by sun altitude, the
// moon at night, and approximate prayer times for the Kuala Lumpur zone.
import * as THREE from "three/webgpu";
import { NIGHT } from "./sky.js";

const qs = new URLSearchParams(location.search);
export const HOUR_SECONDS = +qs.get("hour") > 0 ? +qs.get("hour") : 120; // real seconds per game hour (48-minute day)
const START = qs.has("time") && !isNaN(+qs.get("time")) ? +qs.get("time") : 17;

const LAT = (3.12 * Math.PI) / 180, DEC = (-21 * Math.PI) / 180, NOON = 13.1;

// Approximate times for the Kuala Lumpur zone in late November
export const PRAYERS = [
  { n: "Subuh", t: 5 + 50 / 60 },
  { n: "Zohor", t: 13 + 5 / 60 },
  { n: "Asar", t: 16 + 25 / 60 },
  { n: "Maghrib", t: 19 + 5 / 60 },
  { n: "Isyak", t: 20 + 15 / 60 },
];

// palette stops by sun altitude (degrees)
const STOPS = [
  { a: -90, zen: 0x08122a, hor: 0x16223e, gnd: 0x10182a, fog: 0x141d33, hs: 0x3a4f86, hg: 0x1a2218, hi: 0.55, lc: 0xa8bce8, li: 0.55, cloud: 0.04, stars: 1 },
  { a: -14, zen: 0x0b1733, hor: 0x1e2c4c, gnd: 0x141c30, fog: 0x1a2540, hs: 0x44578a, hg: 0x1c2418, hi: 0.6, lc: 0xa8bce8, li: 0.55, cloud: 0.05, stars: 1 },
  { a: -6, zen: 0x1f325c, hor: 0xc77a62, gnd: 0x3c3646, fog: 0x5a4c5c, hs: 0x7a80a8, hg: 0x2a2a22, hi: 0.75, lc: 0xffa070, li: 0.0, cloud: 0.18, stars: 0.35 },
  { a: 0, zen: 0x4a78b2, hor: 0xf2a06a, gnd: 0x9a8a80, fog: 0xd5a888, hs: 0xc8c0d0, hg: 0x5a5a40, hi: 1.0, lc: 0xff9a5a, li: 0.9, cloud: 0.4, stars: 0 },
  { a: 10, zen: 0x6a9fd2, hor: 0xf3cfa4, gnd: 0xd2d8d8, fog: 0xe6d2b8, hs: 0xd6e2f8, hg: 0x6b7a4a, hi: 1.2, lc: 0xffcf96, li: 2.4, cloud: 0.5, stars: 0 },
  { a: 28, zen: 0x6fa6d6, hor: 0xf3dcc0, gnd: 0xd8e4e6, fog: 0xe6dccb, hs: 0xd6e8ff, hg: 0x6b7a4a, hi: 1.25, lc: 0xffe2b8, li: 2.6, cloud: 0.55, stars: 0 },
  { a: 90, zen: 0x5d9bd8, hor: 0xe4e4d8, gnd: 0xd8e4e6, fog: 0xe2e0d4, hs: 0xdcecff, hg: 0x6f7e4c, hi: 1.3, lc: 0xfff0d8, li: 2.8, cloud: 0.6, stars: 0 },
];
const COLS = ["zen", "hor", "gnd", "fog", "hs", "hg", "lc"];
for (const s of STOPS) for (const k of COLS) s[k] = new THREE.Color(s[k]);

export function sunVector(hour, out = new THREE.Vector3()) {
  const H = ((hour - NOON) * 15 * Math.PI) / 180;
  const E = -Math.cos(DEC) * Math.sin(H);
  const N = Math.sin(DEC) * Math.cos(LAT) - Math.cos(DEC) * Math.sin(LAT) * Math.cos(H);
  const U = Math.sin(DEC) * Math.sin(LAT) + Math.cos(DEC) * Math.cos(LAT) * Math.cos(H);
  return out.set(E, U, -N).normalize(); // game: +x east, +y up, +z south
}

export const fmtTime = (h) => {
  const m = Math.floor((((h % 24) + 24) % 24) * 60);
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
};

export class DayNight {
  constructor(env, { clouds, renderer } = {}) {
    this.env = env;
    this.clouds = clouds;
    this.renderer = renderer;
    this.hour = START;
    this.sun = new THREE.Vector3();
    this.moon = new THREE.Vector3();
    this.night = 0;
    this.on = { prayer: () => {} };
    this.lastPrayer = this.currentPrayer();
    this.tmp = { c: new THREE.Color() };
    this.apply();
  }

  // the prayer whose time has most recently begun
  currentPrayer(h = this.hour) {
    const t = ((h % 24) + 24) % 24;
    let cur = PRAYERS.at(-1);
    for (const p of PRAYERS) if (t >= p.t) cur = p;
    return cur;
  }
  nextPrayer(h = this.hour) {
    const t = ((h % 24) + 24) % 24;
    return PRAYERS.find((p) => p.t > t) || PRAYERS[0];
  }
  get timeOfDay() { return ((this.hour % 24) + 24) % 24; }

  skip(hours) { this.hour += hours; this.apply(); this.lastPrayer = this.currentPrayer(); }

  update(dt) {
    this.hour += dt / HOUR_SECONDS;
    if (this.hour >= 24) this.hour -= 24;
    this.apply();
    const p = this.currentPrayer();
    if (p !== this.lastPrayer) { this.lastPrayer = p; this.on.prayer(p); }
  }

  apply() {
    const { env } = this;
    const sun = sunVector(this.timeOfDay, this.sun);
    const alt = (Math.asin(sun.y) * 180) / Math.PI;
    // moon: roughly opposite the sun (a full moon), never below the horizon at night
    this.moon.set(-sun.x * 0.9 + 0.15, Math.max(0.25, -sun.y), -sun.z * 0.9 - 0.2).normalize();

    // blend palette
    let i = 0;
    while (i < STOPS.length - 2 && alt > STOPS[i + 1].a) i++;
    const A = STOPS[i], B = STOPS[i + 1];
    const t = THREE.MathUtils.clamp((alt - A.a) / (B.a - A.a), 0, 1);
    const L = (k) => A[k] + (B[k] - A[k]) * t;
    const C = (k, out) => out.copy(A[k]).lerp(B[k], t);

    const U = env.U;
    C("zen", U.zenith.value);
    C("hor", U.horizon.value);
    C("gnd", U.ground.value);
    C("fog", env.fog.color);
    U.sunDir.value.copy(sun);
    U.moonDir.value.copy(this.moon);
    U.stars.value = L("stars");
    U.sunGlow.value.setRGB(1, 0.85, 0.6).multiplyScalar(THREE.MathUtils.smoothstep(alt, -4, 6));
    C("hs", env.hemi.color);
    C("hg", env.hemi.groundColor);
    env.hemi.intensity = L("hi");

    // one shadow-casting light: the sun by day, the moon by night; the swap happens
    // while the sun is just below the horizon and the light is dark anyway
    const useMoon = alt < -6;
    env.lightDir.copy(useMoon ? this.moon : sun);
    C("lc", env.sun.color);
    env.sun.intensity = L("li");
    if (this.clouds) {
      this.clouds.emissiveIntensity = L("cloud");
      this.clouds.color.setScalar(0.25 + 0.75 * THREE.MathUtils.smoothstep(alt, -12, 4));
    }
    this.night = 1 - THREE.MathUtils.smoothstep(alt, -5, 5);
    NIGHT.value = this.night;
    if (this.renderer) this.renderer.toneMappingExposure = 1.05 + this.night * 0.35;
  }
}
