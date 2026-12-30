// The campus motorcycle: a small underbone ("kapcai"), as they stand in rows outside every block.
// The same shape is the player's bike (wheels apart, so they turn) and the parked rows.
// Vertex data `bk` = colour (rgb) and how much body paint shows (w); paint comes from `carc`.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { attribute, vec4, mix, float } from "three/tsl";

export const AXLES = [0.62, -0.63], BIKE_R = 0.3;
const DARK = [0.012, 0.012, 0.014, 0], TYRE = [0.008, 0.008, 0.008, 0], METAL = [0.42, 0.44, 0.46, 0], PAINT = [0, 0, 0, 1], GREY = [0.06, 0.065, 0.07, 0], GLASS = [0.6, 0.6, 0.55, 0], REDL = [0.35, 0.01, 0.01, 0], ORANGE = [0.6, 0.18, 0.02, 0], WHITE = [0.65, 0.65, 0.62, 0];

const paint = (g, c) => {
  const o = g.index ? g.toNonIndexed() : g;
  o.deleteAttribute("uv");
  const n = o.attributes.position.count, a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) a.set(c, i * 4);
  return o.setAttribute("bk", new THREE.BufferAttribute(a, 4));
};
// a rod between two points
const rod = (a, b, r, c, seg = 6) => {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const g = new THREE.CylinderGeometry(r, r, d.length(), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return paint(g.translate(...A.add(B).multiplyScalar(0.5).toArray()), c);
};
// a side outline [[z, y], ...] made w wide with rounded edges
const panel = (pts, w, c, fine, bevel = 0.03) => {
  const v = pts.map(([z, y]) => new THREE.Vector2(z, y));
  const s = new THREE.Shape();
  if (fine) { s.moveTo((v.at(-1).x + v[0].x) / 2, (v.at(-1).y + v[0].y) / 2); v.forEach((p, i) => { const q = v[(i + 1) % v.length]; s.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2); }); }
  else v.forEach((p, i) => (i ? s.lineTo(p.x, p.y) : s.moveTo(p.x, p.y)));
  const d = w - bevel * 2;
  const g = new THREE.ExtrudeGeometry(s, { depth: d, curveSegments: 3, bevelEnabled: fine, bevelThickness: bevel, bevelSize: bevel * 0.6, bevelOffset: -bevel * 0.6, bevelSegments: 1 });
  return paint(g.translate(0, 0, -d / 2).rotateY(-Math.PI / 2), c);
};
const box = (w, h, l, x, y, z, c, rx = 0) => paint(new THREE.BoxGeometry(w, h, l).rotateX(rx).translate(x, y, z), c);
const ball = (sx, sy, sz, x, y, z, c, fine) => paint(new THREE.SphereGeometry(1, fine ? 10 : 6, fine ? 8 : 4).scale(sx, sy, sz).translate(x, y, z), c);

// a wheel about its own axle (x)
export function bikeWheel(fine = true) {
  const p = [
    paint(new THREE.TorusGeometry(BIKE_R - 0.045, 0.045, fine ? 8 : 4, fine ? 20 : 10).rotateY(Math.PI / 2), TYRE),
    paint(new THREE.TorusGeometry(BIKE_R - 0.095, 0.016, 4, fine ? 20 : 10).rotateY(Math.PI / 2), METAL),
    paint(new THREE.CylinderGeometry(0.055, 0.055, 0.1, fine ? 10 : 6).rotateZ(Math.PI / 2), METAL),
  ];
  for (let i = 0; i < (fine ? 5 : 3); i++) p.push(paint(new THREE.BoxGeometry(0.022, 0.4, 0.034).rotateX((i / (fine ? 5 : 3)) * Math.PI), METAL));
  if (fine) p.push(paint(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 14).rotateZ(Math.PI / 2).translate(-0.045, 0, 0), GREY)); // brake disc
  return mergeGeometries(p);
}

export function bikeBody(fine = true) {
  const p = [
    // leg shield and nose, the backbone, the tail
    panel([[0.5, 1.0], [0.4, 1.04], [0.29, 0.92], [0.17, 0.5], [0.04, 0.4], [0.1, 0.33], [0.28, 0.4], [0.4, 0.68]], 0.3, PAINT, fine),
    panel([[0.3, 0.72], [0.1, 0.6], [-0.1, 0.72], [-0.2, 0.7], [-0.14, 0.46], [0.12, 0.4]], 0.16, GREY, fine),
    panel([[0.0, 0.73], [-0.3, 0.76], [-0.84, 0.88], [-0.86, 0.8], [-0.5, 0.6], [-0.2, 0.47], [-0.06, 0.52]], 0.22, PAINT, fine),
    panel([[0.05, 0.76], [-0.1, 0.8], [-0.35, 0.8], [-0.45, 0.86], [-0.74, 0.9], [-0.76, 0.85], [-0.3, 0.73], [0.02, 0.7]], 0.25, DARK, fine),
    // front fork, handlebar with grips, fenders
    rod([0.075, 0.3, 0.62], [0.06, 0.98, 0.42], 0.022, METAL), rod([-0.075, 0.3, 0.62], [-0.06, 0.98, 0.42], 0.022, METAL),
    rod([-0.33, 1.1, 0.42], [0.33, 1.1, 0.42], 0.014, METAL), rod([0.2, 1.1, 0.42], [0.35, 1.09, 0.4], 0.02, DARK), rod([-0.2, 1.1, 0.42], [-0.35, 1.09, 0.4], 0.02, DARK),
    panel([[0.56, 1.02], [0.46, 1.12], [0.3, 1.12], [0.28, 1.02], [0.42, 0.96]], 0.2, PAINT, fine), // lamp cowl
    paint(new THREE.CylinderGeometry(0.335, 0.335, 0.11, fine ? 12 : 6, 1, true, -0.3, 2.0).rotateZ(Math.PI / 2).rotateX(-1.45).translate(0, 0.3, 0.62), PAINT),
    box(0.14, 0.02, 0.34, 0, 0.62, -0.82, DARK, 0.55),
    // engine, exhaust, chain cover, swing arm, pegs, stand
    box(0.17, 0.2, 0.3, 0, 0.35, -0.02, GREY), paint(new THREE.CylinderGeometry(0.09, 0.09, 0.24, fine ? 12 : 6).rotateZ(Math.PI / 2).translate(0, 0.33, -0.08), METAL),
    rod([-0.12, 0.24, 0.02], [-0.15, 0.28, -0.4], 0.02, METAL), rod([-0.15, 0.28, -0.38], [-0.17, 0.42, -0.86], 0.045, METAL, 8),
    rod([0.075, 0.33, -0.12], [0.075, 0.3, -0.63], 0.026, DARK), rod([-0.075, 0.33, -0.12], [-0.075, 0.3, -0.63], 0.026, DARK),
    rod([0.1, 0.32, -0.63], [0.1, 0.72, -0.5], 0.026, METAL), rod([-0.1, 0.32, -0.63], [-0.1, 0.72, -0.5], 0.026, METAL),
    rod([-0.24, 0.27, -0.02], [0.24, 0.27, -0.02], 0.018, DARK),
    // rear rack and plate
    rod([0.1, 0.87, -0.5], [0.08, 0.93, -0.92], 0.012, METAL, 4), rod([-0.1, 0.87, -0.5], [-0.08, 0.93, -0.92], 0.012, METAL, 4), rod([0.08, 0.93, -0.92], [-0.08, 0.93, -0.92], 0.012, METAL, 4),
    box(0.19, 0.13, 0.012, 0, 0.66, -0.93, DARK, 0.2),
    box(0.16, 0.07, 0.05, 0, 0.82, -0.87, REDL),
    ball(0.075, 0.055, 0.03, 0, 1.04, 0.545, GLASS, fine),
  ];
  for (const s of [-1, 1]) {
    p.push(rod([s * 0.26, 1.1, 0.42], [s * 0.3, 1.27, 0.37], 0.008, DARK, 4), ball(0.065, 0.045, 0.014, s * 0.32, 1.29, 0.365, DARK, fine), ball(0.03, 0.022, 0.03, s * 0.14, 1.0, 0.5, ORANGE, false), ball(0.028, 0.02, 0.03, s * 0.12, 0.8, -0.84, ORANGE, false));
    if (fine) p.push(box(0.15, 0.028, 0.004, 0, 0.675 + s * 0.022, -0.94, WHITE, 0.2));
  }
  if (fine) p.push(box(0.006, 0.05, 0.36, 0.151, 0.7, 0.32, WHITE, 1.25), box(0.006, 0.05, 0.36, -0.151, 0.7, 0.32, WHITE, 1.25));
  return mergeGeometries(p);
}

// body and wheels in one, for the parked rows
export function parkedBike(fine) {
  return mergeGeometries([bikeBody(fine), ...AXLES.map((z) => bikeWheel(fine).translate(0, BIKE_R, z)), rod([0.08, 0.3, -0.1], [0.24, 0.0, -0.2], 0.014, METAL, 4)]);
}

let mat = null;
export function bikeMaterial() {
  if (mat) return mat;
  mat = new THREE.MeshStandardNodeMaterial({ metalness: 0.15 });
  const k = attribute("bk", "vec4");
  mat.colorNode = vec4(k.rgb.add(attribute("carc", "vec4").rgb.mul(k.w)), 1);
  mat.roughnessNode = mix(float(0.5), float(0.28), k.w);
  return mat;
}
