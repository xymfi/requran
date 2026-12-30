// Board-marked concrete for the Dewan Tunku Canselor (?dtctex=0 turns it off, ?tex=0 all textures).
// Surface "concrete" (ambientCG Concrete029, CC0) from surfaces.js. Only its brightness
// detail is multiplied over the vertex colours, so the palette stays ours. Panel joints and
// the dark streaks under the roof edge are drawn in the shader.
// Low tier: 512 px, a single sample, no relief and no streaks.
import * as THREE from "three/webgpu";
import { QUALITY } from "../config.js";
import { surface, sample, perturb } from "./surfaces.js";
import { wallFootAO } from "./buildings.js";
import { attribute, vec2, vec3, float, normalWorld, normalize, smoothstep, fract, abs, positionWorld, mix, step } from "three/tsl";

const LOW = QUALITY === "low";
const ON = new URLSearchParams(location.search).get("dtctex") !== "0";
const CONTRAST = 0.84; // how strongly the boards show (matches the 14 Dec look)
const surf = () => (ON ? surface("concrete") : null);

// load surfaces.js first; without the texture the landmark keeps its plain material
export const concreteReady = () => !!surf();

// surface kinds (attribute "ckind")
const WALL = 0, CAP = 1, FLAT = 2, TOWER = 3, PLAIN = 4;

// Wall coordinates in metres (u along the wall, v up) for a non-indexed geometry.
// towers: [[cx, cz, r]] get u along the arc; capY: walls above it belong to the roof cap.
export function bakeConcrete(geo, { towers = [], capY = Infinity, plain = false } = {}) {
  const P = geo.attributes.position, uv = new Float32Array(P.count * 2), kind = new Float32Array(P.count).fill(PLAIN);
  const [A, B, C, n] = [0, 1, 2, 3].map(() => new THREE.Vector3());
  for (let i = 0; !plain && i < P.count; i += 3) {
    A.fromBufferAttribute(P, i); B.fromBufferAttribute(P, i + 1); C.fromBufferAttribute(P, i + 2);
    n.subVectors(B, A).cross(C.clone().sub(A)).normalize();
    const mx = (A.x + B.x + C.x) / 3, my = (A.y + B.y + C.y) / 3, mz = (A.z + B.z + C.z) / 3;
    const flat = Math.abs(n.y) > 0.8, l = Math.hypot(n.x, n.z) || 1, tx = n.z / l, tz = -n.x / l;
    const t = flat || my > capY ? null : towers.find(([x, z, r]) => Math.abs(Math.hypot(mx - x, mz - z) - r) < 0.45);
    const k = flat ? FLAT : t ? TOWER : my > capY ? CAP : WALL;
    let a0 = null;
    [A, B, C].forEach((p, j) => {
      let u = flat ? p.x : p.x * tx + p.z * tz;
      if (t) {
        let a = Math.atan2(p.x - t[0], p.z - t[1]);
        a0 ??= a;
        if (a - a0 > Math.PI) a -= Math.PI * 2; else if (a0 - a > Math.PI) a += Math.PI * 2;
        u = a * t[2];
      }
      uv[(i + j) * 2] = u;
      uv[(i + j) * 2 + 1] = flat ? p.z : p.y;
      kind[i + j] = k;
    });
  }
  geo.setAttribute("cuv", new THREE.BufferAttribute(uv, 2));
  geo.setAttribute("ckind", new THREE.BufferAttribute(kind, 1));
  return geo;
}

// y0..top = the roof cap's height range; ao: the geometry has "hy" (bakeGroundHeight)
export function concreteMaterial({ y0, top, ao = false }) {
  const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide });
  const uv = attribute("cuv", "vec2"), kind = attribute("ckind", "float"), y = positionWorld.y;
  const is = (k) => step(k - 0.5, kind).mul(step(kind, k + 0.5));
  const S = surf(), s = sample(S, uv.div(vec2(2.4, 3.3)));
  let d = s.detail.sub(1).mul(CONTRAST).add(1.04);
  // formwork joints: 2.4 m panels in two rows on the cap, pour lines round the towers
  const every = (v, size) => abs(fract(v.div(size)).sub(0.5)).mul(size);
  const line = (dist) => float(1).sub(smoothstep(0.02, 0.055, dist));
  const cap = line(every(uv.x, 2.4)).max(line(abs(y.sub(y0 + (top - y0) * 0.55)))).mul(is(CAP));
  d = d.mul(float(1).sub(cap.max(line(every(y, 2.6)).mul(is(TOWER))).mul(0.45)));
  if (!LOW) {
    // rain streaks running down from the roof edge (the same texture, stretched)
    const st = sample(S, vec2(uv.x.div(11), uv.y.div(60))).detail.sub(1).mul(0.65);
    const fade = smoothstep(top - 3.6, top + 0.3, y).mul(float(1).sub(is(FLAT)));
    d = d.mul(float(1).sub(fade.mul(st.mul(3.2).add(0.45).clamp(0, 1)).mul(0.4)));
    // shallow relief on the walls
    // +u runs along the wall (see bakeConcrete), +v up
    const n = normalWorld, t = normalize(vec3(n.z, 0, n.x.negate()).add(vec3(1e-4, 0, 0)));
    m.normalNode = perturb(n, t, vec3(0, 1, 0), s.nxy, step(abs(n.y), 0.8).mul(float(1).sub(is(PLAIN))).mul(1.1));
  }
  m.colorNode = vec3(mix(d, float(1), is(PLAIN)));
  if (ao) m.colorNode = m.colorNode.mul(wallFootAO());
  return m;
}
