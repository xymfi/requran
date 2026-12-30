// The campus car fleet: seven local shapes from the photo study (reference/STUDY.md §3), no
// badges. Bodies come from carshape.js, their looks from the shared atlas (caratlas.js), so all
// cars are one material. Each has a near and a far version.
//
// The per-car attribute `carc` = colour (rgb, linear) and w: < 0 parked with its lights off,
// otherwise how far the wheels have turned (radians); the rim picture turns in the shader.
import * as THREE from "three/webgpu";
import { attribute, float, texture, uv, vec2, vec4, vec3, varying, step, mix, sin, cos, smoothstep } from "three/tsl";
import { NIGHT } from "../world/sky.js";
import { Atlas, drawCar, drawWheel, K } from "./caratlas.js";
import { carLines, carRows, Skin } from "./carshape.js";

const TYPES = [
  { name: "axia", L: 3.65, W: 1.62, H: 1.5, belt: 0.92, nose: 0.72, hood: 0.88, ws: 0.72, rs: 0.3, wf: 0.72, wr: 0.56, quarter: -1.05, plate: "IQR 114" },
  { name: "myvi", L: 3.9, W: 1.74, H: 1.54, belt: 0.94, nose: 0.72, hood: 0.86, ws: 0.86, rs: 0.36, wf: 0.77, wr: 0.62, quarter: -1.12, plate: "IQR 36" },
  { name: "saga", L: 4.33, W: 1.7, H: 1.47, belt: 0.91, nose: 0.7, hood: 1.05, ws: 0.76, rs: 0.62, tail: 0.6, wf: 0.8, wr: 0.98, quarter: -0.86, plate: "IQR 55" },
  { name: "suv", L: 4.3, W: 1.79, H: 1.62, belt: 1.04, nose: 0.86, hood: 0.98, ws: 0.78, rs: 0.5, base: 0.26, r: 0.345, wf: 0.84, wr: 0.82, quarter: -1.1, clad: true, plate: "IQR 67" },
  { name: "mpv", L: 4.45, W: 1.75, H: 1.68, belt: 0.98, nose: 0.78, hood: 0.95, ws: 0.85, rs: 0.22, wf: 0.82, wr: 0.86, quarter: -0.92, plate: "IQR 18" },
  { name: "van", L: 4.7, W: 1.72, H: 1.98, belt: 1.08, nose: 0.98, cowl: 1.12, hood: 0.36, ws: 0.62, rs: 0.1, lean: 0.07, wf: 0.95, wr: 1.05, doorB: 0.75, cargo: true, white: true, stripe: "#8a9096", plate: "IQR 78" },
  // the traffic's stand-in for the detailed Bezza (player/bezza.js), without a plate text
  { name: "bezza", L: 4.15, W: 1.67, H: 1.5, belt: 0.93, nose: 0.73, hood: 0.98, ws: 0.8, rs: 0.64, tail: 0.52, wf: 0.8, wr: 0.88, quarter: -0.8 },
];
const S = 150; // atlas pixels per metre
const RIM = { x: 1792, y: 1792, R: 116 }; // the wheel picture, in the corner tile of the atlas

let fleet = null;
function build() {
  if (fleet) return fleet;
  const at = new Atlas();
  let y = 0;
  const lines = TYPES.map((t) => carLines(t));
  const views = lines.map((c) => { const v = drawCar(at, c, 0, Math.round(y), S); y += (c.H + 0.08) * S + 4; return v; });
  drawWheel(at, 1920, 1920, RIM.R);
  // flat colours for small parts
  const flat = (x, o) => { const v = at.view(x, 1984, 0.4, 0.4, 100, 0); v.all(o); return v.uv(0.2, 0.2); };
  const black = flat(0, { c: "#060607", rough: 0.88 }), paint = flat(48, { c: "#000000", paint: 1, rough: 0.27 });
  const tile = { u: 1920 / 2048, v: 1920 / 2048, k: RIM.R / 2048, kv: RIM.R / 2048 };

  const mesh = (c, v, fine) => {
    const s = new Skin(), rows = carRows(c, fine);
    const P = [(x, y, z) => v.side.uv(z, y), (x, y) => v.front.uv(x, y), (x, y) => v.rear.uv(-x, y), (x, y, z) => v.top.uv(z, Math.abs(x))];
    P.forEach((f, i) => (f.id = i));
    s.loft(rows, (nx, ny, nz) => (ny > 0.72 && ny > Math.abs(nx) ? P[3] : Math.abs(nx) > Math.abs(nz) ? P[0] : nz > 0 ? (ny > 0.8 ? P[3] : P[1]) : P[2]));
    s.under(rows, c.W / 2 - 0.3, c.base, black);
    for (const z of c.wheels) for (const sd of [1, -1]) s.wheel(sd * (c.half(z) * 0.985 - 0.11), c.r, z, c.r, 0.2, sd, fine ? 16 : 8, tile, black);
    const mz = c.zf - (c.cargo ? 0.02 : 0.28), my = c.belt + 0.1; // door mirrors
    for (const sd of [1, -1]) {
      const g = fine ? new THREE.SphereGeometry(1, 8, 6) : new THREE.BoxGeometry(1.6, 1.6, 1.6);
      s.add(g.scale(0.095, 0.07, 0.055).translate(sd * (c.W / 2 + 0.07), my, mz), paint);
      s.add(new THREE.BoxGeometry(0.1, 0.03, 0.05).translate(sd * (c.W / 2 - 0.01), my - 0.05, mz), black);
    }
    return s.geometry();
  };
  const tex = at.textures();
  fleet = { tex, types: lines.map((c, i) => ({
    name: c.name, len: c.L, wid: c.W, white: !!c.white, near: mesh(c, views[i], true), far: mesh(c, views[i], false),
    plates: { front: [c.plateY[0], c.F + 0.012], rear: [c.plateY[1], c.R - 0.012] },
  })) };
  return fleet;
}

// the shared look of anything drawn from an atlas. cabin: the mask's red channel is interior
// light (the bus) instead of body paint
export function atlasMaterial({ map, mask }, { cabin = false } = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0.12 });
  const inst = cabin ? null : attribute("carc", "vec4");
  let at = uv();
  if (inst) {
    // turn the rim picture with the wheels
    const c = vec2(1920 / 2048), d = at.sub(c), a = inst.w.max(0), rim = step(RIM.x / 2048, at.x).mul(step(RIM.y / 2048, at.y));
    // v runs down the picture, so "up" is −d.y
    const turned = vec2(d.x.mul(cos(a)).add(d.y.mul(sin(a))), d.y.mul(cos(a)).sub(d.x.mul(sin(a)))).add(c);
    at = varying(mix(at, turned, rim));
  }
  const col = texture(map, at), msk = texture(mask, at);
  m.colorNode = inst ? vec4(col.rgb.add(varying(inst.rgb).mul(msk.r)), 1) : vec4(col.rgb, 1);
  m.roughnessNode = msk.g;
  const on = NIGHT.mul(2.6).add(0.1), glow = col.rgb.mul(msk.b).mul(inst ? varying(step(0, inst.w)).mul(on) : on);
  m.emissiveNode = cabin ? glow.add(vec3(1, 0.8, 0.5).mul(msk.r.mul(msk.r)).mul(NIGHT).mul(0.17)) : glow;
  return m;
}

let carMat = null;
export function carMaterial() { return (carMat ??= atlasMaterial(build().tex)); }

// [{ name, len, wid, white, near, far, plates }]
export function carTypes() { return build().types.filter((t) => t.name !== "bezza"); }
export function carType(name) { return build().types.find((t) => t.name === name); }

// A copy of a car's shape with its own list of cars: { geo, carc } for an InstancedMesh, or
// give one [r, g, b, w] for a single Mesh
export function carInstances(geo, count, keep = ["position", "normal", "uv"]) {
  const g = new THREE.BufferGeometry();
  for (const k of keep) g.setAttribute(k, geo.attributes[k]);
  if (geo.index) g.setIndex(geo.index);
  const carc = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  g.setAttribute("carc", carc);
  return { geo: g, carc };
}
export function paintedCar(geo, rgbw) {
  const g = geo.clone(), n = g.attributes.position.count, a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) a.set(rgbw, i * 4);
  return g.setAttribute("carc", new THREE.BufferAttribute(a, 4));
}

// ---------- contact shadow ----------
// a soft dark patch under every vehicle, so it sits on the road (the low tier has no shadows)
let shadeMat = null;
export function contactMaterial() {
  if (shadeMat) return shadeMat;
  shadeMat = new THREE.MeshBasicNodeMaterial({ color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -12 });
  const e = uv().sub(0.5).abs().mul(2);
  shadeMat.opacityNode = smoothstep(1, 0.55, e.x).mul(smoothstep(1, 0.78, e.y)).mul(0.62);
  return shadeMat;
}
// the patch for a vehicle of this size, lying on the ground
export function contactPlane(wid, len) {
  return new THREE.PlaneGeometry(wid * 1.45, len * 1.13).rotateX(-Math.PI / 2).translate(0, 0.035, 0);
}
