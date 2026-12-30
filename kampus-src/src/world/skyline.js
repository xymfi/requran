// The towers of Kuala Lumpur over the treeline to the east and north (UPGRADE-PLAN.md Phase C,
// reference/STUDY.md §5). Generic shapes at the real bearings and distances; no names, no logos.
//
// Most of them stand outside the view distance. So the whole skyline is drawn at the back of
// the depth range, after the sky: its perspective is right from anywhere on campus, and hills,
// trees and buildings always cover it. One draw call. ?skyline=0 turns it off.
import * as THREE from "three/webgpu";
import { attribute, cameraProjectionMatrix, cameraViewMatrix, cameraPosition, positionGeometry, normalGeometry, varying, vec3, vec4, float, mix, smoothstep, step, fract, floor, hash, max, dot, normalize, color, Fn } from "three/tsl";
import { WORLD } from "../config.js";
import { random } from "./geo.js";
import { NIGHT } from "./sky.js";

const DEG_LAT = 110574, DEG_LON = 111320 * Math.cos((3.1235 * Math.PI) / 180);
const at = (lat, lon) => [(lon - 101.6535) * DEG_LON * WORLD.scale, -(lat - 3.1235) * DEG_LAT * WORLD.scale];

const TALL = 0.72; // the campus is drawn at 0.6 of its real distances, so full height would loom

// clusters: [lat, lon, spread m, towers, min height, max height]
const CLUSTERS = [
  [3.1125, 101.6665, 260, 7, 90, 170], // Bangsar South / Pantai
  [3.1175, 101.6765, 330, 10, 110, 220], // Mid Valley, KL Eco City
  [3.1335, 101.6865, 420, 11, 110, 210], // KL Sentral
  [3.1460, 101.6980, 800, 13, 80, 190], // the old centre
  [3.1530, 101.7120, 900, 16, 140, 300], // Bukit Bintang, KLCC
  [3.1660, 101.6540, 700, 9, 90, 170], // Mont Kiara
  [3.1290, 101.6700, 260, 4, 60, 110], // Bangsar
];

export function buildSkyline(U, baseY) {
  if (new URLSearchParams(location.search).get("skyline") === "0") return null;
  const towers = []; // { x, z, draw }
  const P = [], N = [], C = [], idx = [];
  const quad = (a, b, c, d, n, col) => { const k = P.length / 3; P.push(...a, ...b, ...c, ...d); for (let i = 0; i < 4; i++) { N.push(...n); C.push(...col); } idx.push(k, k + 1, k + 2, k, k + 2, k + 3); };
  // a stack of rings (x half, z half, height), square or many-sided
  const stack = (x, z, rot, rings, sides, col, glow = 1) => {
    const pt = ([rx, rz, y, ox = 0], k) => {
      const t = ((k + 0.5) / sides) * Math.PI * 2, m = sides === 4 ? Math.SQRT2 : 1, a = Math.cos(t) * rx * m + ox, b = Math.sin(t) * rz * m;
      return [x + a * Math.cos(rot) - b * Math.sin(rot), y, z + a * Math.sin(rot) + b * Math.cos(rot)];
    };
    for (let i = 1; i < rings.length; i++)
      for (let k = 0; k < sides; k++) {
        const a = pt(rings[i - 1], k), b = pt(rings[i - 1], k + 1), c = pt(rings[i], k + 1), d = pt(rings[i], k);
        const t = ((k + 1) / sides) * Math.PI * 2 + rot;
        quad(b, a, d, c, [Math.cos(t), 0, Math.sin(t)], [...col, glow]);
      }
    const top = rings.at(-1);
    if (top[0] > 1) for (let k = 0; k < sides; k++) { const a = pt(top, k), b = pt(top, k + 1); quad(b, a, [x, top[2], z], [x, top[2], z], [0, 1, 0], [...col, 0]); }
  };
  const T = (rings) => rings.map(([a, b, y, o]) => [a, b, y * TALL, o]);
  const TONES = [[0.62, 0.66, 0.7], [0.72, 0.7, 0.66], [0.5, 0.58, 0.66], [0.78, 0.76, 0.72], [0.44, 0.52, 0.6]];
  const r = random(400);
  for (const [lat, lon, spread, n, lo, hi] of CLUSTERS) {
    const [cx, cz] = at(lat, lon);
    for (let i = 0; i < n; i++) {
      const a = r() * 6.28, d = Math.sqrt(r()) * spread * WORLD.scale, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d, h = (lo + r() ** 1.5 * (hi - lo)) * TALL, w = 11 + r() * 9, q = w * (0.6 + r() * 0.5), col = TONES[Math.floor(r() * 5)], rot = r() * 1.5, crown = r();
      towers.push({ x, z, draw: () => stack(x, z, rot, crown < 0.4 ? [[w, q, 0], [w, q, h * 0.86], [w * 0.7, q * 0.7, h * 0.86], [w * 0.7, q * 0.7, h]] : [[w, q, 0], [w, q, h], [w * 0.45, q * 0.45, h + 4]], 4, col) });
    }
  }
  // landmarks: a very tall tapered spire, twin spires, a mast tower, and a sail-shaped tower close by
  const lm = (lat, lon, f) => { const [x, z] = at(lat, lon); towers.push({ x, z, draw: () => f(x, z) }); };
  lm(3.1417, 101.7007, (x, z) => stack(x, z, 0.5, T([[27, 24, 0], [30, 26, 160], [23, 27, 330], [20, 16, 470], [5, 5, 515], [1.6, 1.6, 560], [0.4, 0.4, 670]]), 6, [0.6, 0.68, 0.76]));
  for (const o of [-24, 24]) lm(3.1579, 101.7116, (x, z) => stack(x + o * 0.4, z + o, 0, T([[17, 17, 0], [17, 17, 270], [13, 13, 330], [8, 8, 380], [2, 2, 405], [0.4, 0.4, 445]]), 8, [0.7, 0.74, 0.78]));
  lm(3.1528, 101.7038, (x, z) => stack(x, z, 0, T([[8, 8, 0], [5.5, 5.5, 330], [14, 14, 352], [14, 14, 366], [3, 3, 384], [0.5, 0.5, 440]]), 10, [0.8, 0.78, 0.74], 0.3));
  lm(3.1163, 101.6653, (x, z) => {
    // a blade with one straight and one curved edge, and a round lift tower with a disc beside it
    stack(x, z, 0.9, T([[7, 7, 0, 21], [7, 7, 196, 21], [12, 12, 206, 21], [12, 12, 213, 21]]), 10, [0.66, 0.7, 0.72]);
    stack(x, z, 0.9, T([[14, 10, 0, 1], [14, 10, 120, 1], [12.5, 9.5, 195, -0.5], [10, 9, 250, -3], [6, 7, 290, -7], [1.5, 5, 310, -11.5]]), 4, [0.46, 0.56, 0.68]);
  });

  // far ones first, so nearer towers paint over them (nothing here writes depth)
  const mid = at(3.1225, 101.656);
  towers.sort((a, b) => Math.hypot(b.x - mid[0], b.z - mid[1]) - Math.hypot(a.x - mid[0], a.z - mid[1])).forEach((t) => t.draw());

  const g = new THREE.BufferGeometry(), F = THREE.Float32BufferAttribute;
  g.setAttribute("position", new F(P, 3));
  g.setAttribute("normal", new F(N, 3));
  g.setAttribute("tone", new F(C, 4));
  g.setIndex(idx);
  const m = new THREE.MeshBasicNodeMaterial({ fog: false, depthWrite: false });
  const lift = vec3(0, baseY, 0);
  m.vertexNode = Fn(() => {
    const c = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(positionGeometry.add(lift), 1)).toVar();
    c.z.assign(c.w.mul(0.99999));
    return c;
  })();
  const p = varying(positionGeometry), n = varying(normalGeometry), tone = varying(attribute("tone", "vec4"));
  const dist = p.add(lift).sub(cameraPosition).length();
  // floors and window columns, faded out with distance
  const along = p.x.mul(n.z).sub(p.z.mul(n.x));
  const cellX = along.div(3.2), cellY = p.y.div(3.6);
  const near = smoothstep(500, 1800, dist).oneMinus().mul(tone.w);
  const glass = step(0.3, fract(cellY)).mul(step(0.16, fract(cellX))).mul(near).mul(0.32);
  const day = tone.rgb.mul(float(0.52).add(max(dot(n, normalize(U.sunDir)), 0).mul(0.6))).mul(glass.oneMinus());
  const lit = step(0.66, hash(floor(cellX).add(floor(cellY).mul(57)).add(500))).mul(step(0.3, fract(cellY))).mul(step(0.2, fract(cellX))).mul(tone.w);
  // thick city haze: towers at 5 km are only a shade darker than the sky behind them
  const haze = float(1).sub(dist.div(-2600).exp()).mul(0.85).add(0.1);
  const night = color(0xffd9a0).mul(lit).mul(0.55).add(vec3(0.015, 0.02, 0.035));
  m.colorNode = mix(mix(day.mul(NIGHT.oneMinus().mul(0.95).add(0.05)), U.horizon, haze), night, NIGHT.mul(haze.mul(0.5).oneMinus()));
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10; // after the sky dome (9)
  mesh.name = "skyline";
  return mesh;
}
// which way (radians, x → z) the city lies: scenery.js leaves the hills out there
export const CITY = { from: -1.35, to: 0.75 };
