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
  { a: -90, zen: 0x0b1a30, hor: 0x343848, gnd: 0x161f33, fog: 0x232c3e, hs: 0x5f78b4, hg: 0x2c352a, hi: 1.05, lc: 0xb4c8f0, li: 0.85, stars: 1 },
  { a: -14, zen: 0x0f2038, hor: 0x3c3e50, gnd: 0x1a2338, fog: 0x283246, hs: 0x657cb4, hg: 0x2e362c, hi: 1.05, lc: 0xb4c8f0, li: 0.75, stars: 1 },
  { a: -6, zen: 0x2b4276, hor: 0xd98a6c, gnd: 0x4c4656, fog: 0x7c6a78, hs: 0x9498bc, hg: 0x3e3e35, hi: 1.15, lc: 0xffa070, li: 0.0, stars: 0.35 },
  { a: 0, zen: 0x4675b4, hor: 0xf4ae78, gnd: 0xa09088, fog: 0xcfae9c, hs: 0xccc6d8, hg: 0x68684e, hi: 1.45, lc: 0xff9f62, li: 1.2, stars: 0 },
  { a: 10, zen: 0x4a88cc, hor: 0xead8ba, gnd: 0xc8cfd0, fog: 0xd2d2cb, hs: 0xd2e2fa, hg: 0x727f52, hi: 1.55, lc: 0xffd29c, li: 2.5, stars: 0 },
  { a: 28, zen: 0x3f82cb, hor: 0xd8e2e6, gnd: 0xc6d2d8, fog: 0xc4d0d6, hs: 0xd4e6ff, hg: 0x72804f, hi: 1.55, lc: 0xffeacb, li: 2.6, stars: 0 },
  { a: 90, zen: 0x3a7cc8, hor: 0xd4e1ea, gnd: 0xc6d2d8, fog: 0xc2cfd8, hs: 0xd8e8ff, hg: 0x76844f, hi: 1.6, lc: 0xfff4e2, li: 2.5, stars: 0 },
];
// what a thick cloud cover turns the day into
const GREY = { zen: new THREE.Color(0x8b98a4), hor: new THREE.Color(0xc4ccd0), fog: new THREE.Color(0xb2bdc3), hs: new THREE.Color(0xdde6ec), lc: new THREE.Color(0xe9eef2) };
const WHITE = new THREE.Color(1, 1, 1);
// afternoons cloud over on every second game day, as they do in KL (the first day stays fair);
// ?overcast=1 keeps it cloudy all day, ?overcast=0 never lets it
const OVERCAST = qs.get("overcast");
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
    this.day = 0;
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
    if (this.hour >= 24) { this.hour -= 24; this.day++; }
    this.env.U.drift.value += dt * 0.0011; // clouds
    this.apply();
    const p = this.currentPrayer();
    if (p !== this.lastPrayer) { this.lastPrayer = p; this.on.prayer(p); }
  }

  // how far the sky is clouded over: 0 fair … 1 overcast
  overcast() {
    if (OVERCAST !== null) return OVERCAST === "0" ? 0 : 1;
    const h = this.timeOfDay, { smoothstep } = THREE.MathUtils;
    return (this.day + Math.floor(this.hour / 24)) % 2 ? smoothstep(h, 12.8, 15) * (1 - smoothstep(h, 17.6, 19.2)) : 0;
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
    const grey = this.overcast() * THREE.MathUtils.smoothstep(alt, -8, 6), k = grey * 0.85;
    U.zenith.value.lerp(GREY.zen, k);
    U.horizon.value.lerp(GREY.hor, k);
    env.fog.color.lerp(GREY.fog, k);
    U.sunGlow.value.multiplyScalar(1 - grey * 0.9);
    U.cover.value = 0.5 + this.overcast() * 0.46;
    const day = THREE.MathUtils.smoothstep(alt, -9, 12);
    U.cloudLit.value.copy(U.horizon.value).lerp(WHITE, 0.72 * day).multiplyScalar(0.75 + 0.35 * day);
    U.cloudShade.value.copy(U.zenith.value).lerp(U.horizon.value, 0.62).multiplyScalar(0.85 - grey * 0.12);
    C("hs", env.hemi.color).lerp(GREY.hs, k);
    C("hg", env.hemi.groundColor);
    env.hemi.intensity = L("hi") * (1 + grey * 0.12);

    // one shadow-casting light: the sun by day, the moon by night; the swap happens
    // while the sun is just below the horizon and the light is dark anyway
    const useMoon = alt < -6;
    env.lightDir.copy(useMoon ? this.moon : sun);
    C("lc", env.sun.color).lerp(GREY.lc, k);
    env.sun.intensity = L("li") * (1 - grey * 0.72);
    if (this.clouds) {
      this.clouds.emissiveIntensity = 0.04 + 0.52 * day;
      this.clouds.color.setScalar(0.25 + 0.75 * THREE.MathUtils.smoothstep(alt, -12, 4));
    }
    this.night = 1 - THREE.MathUtils.smoothstep(alt, -5, 5);
    NIGHT.value = this.night;
    if (this.renderer) this.renderer.toneMappingExposure = 1.05 + this.night * 0.35;
  }
}
