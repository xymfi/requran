// Low-poly car bodies (forward = +z): a side profile extruded across the car with a slightly
// larger glasshouse, plus bumpers, lamps, plates, mirrors and wheels. Body vertex colour is
// white so the traffic can tint each instance; `paintRGB` bakes a colour in instead.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { attribute, float } from "three/tsl";
import { NIGHT } from "../world/sky.js";

let carMat = null;
export function carMaterial() {
  if (carMat) return carMat;
  carMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.2 });
  carMat.emissiveNode = attribute("glowc", "vec3").mul(NIGHT.mul(2.6).add(float(0.12)));
  return carMat;
}

// carModel(name, { L, W, H, belt, nose, hood, ws, rs, tail, ... }) → { name, geo, len, white }
export const carModel = (() => {
  const BODY0 = [1, 1, 1], GLASS = [0.12, 0.14, 0.17], DARK = [0.08, 0.08, 0.09], LENS = [0.95, 0.93, 0.88], PLATE = [0.06, 0.06, 0.07], HUB = [0.62, 0.64, 0.67];
  const HEAD = [1, 0.9, 0.65], TAIL = [1, 0.08, 0.04];
  const paint = (g, rgb, glow = [0, 0, 0]) => {
    g.deleteAttribute("uv");
    const n = g.attributes.position.count, col = new Float32Array(n * 3), gl = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col.set(rgb, i * 3); gl.set(glow, i * 3); }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("glowc", new THREE.BufferAttribute(gl, 3));
    return g;
  };
  const part = (w, h, l, x, y, z, rgb, glow) => paint(new THREE.BoxGeometry(w, h, l).toNonIndexed().translate(x, y, z), rgb, glow);
  // side profile [[z, y], ...] (z forward) extruded to width w, centred on x = 0
  const prism = (pts, w, rgb) => {
    const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, -w / 2).rotateY(-Math.PI / 2);
    return paint(g.index ? g.toNonIndexed() : g, rgb);
  };
  const wheel = (x, z, r) => [
    paint(new THREE.CylinderGeometry(r, r, 0.24, 12).toNonIndexed().rotateZ(Math.PI / 2).translate(x, r, z), DARK),
    paint(new THREE.CylinderGeometry(r * 0.58, r * 0.58, 0.26, 8).toNonIndexed().rotateZ(Math.PI / 2).translate(x, r, z), HUB),
  ];
  // L length, W width, H roof, belt = top of the doors, nose = top of the front face,
  // hood = bonnet length, ws/rs = windscreen and rear-glass run, tail = rear deck length (0 for a hatch)
  const build = (name, { L, W, H, belt, nose, hood, ws, rs, tail = 0, white = false, stripe = null, paintRGB = null }) => {
    const BODY = paintRGB || BODY0;
    const r = 0.31, base = 0.27, F = L / 2, R = -L / 2;
    const zf = F - hood, zr = R + 0.08 + tail;
    const roofF = zf - ws, roofR = zr + rs;
    const profile = [[F, base], [F, nose], [F - 0.12, belt - 0.02], [zf, belt + 0.04], [roofF, H], [roofR, H], [zr, belt + 0.04]];
    if (tail) profile.push([R + 0.06, belt - 0.02], [R, belt - 0.12]);
    profile.push([R, base]);
    // glasshouse: the same lines, pushed out a little and stopping short of the roof
    const at = (z0, z1, y) => z0 + (z1 - z0) * (y - belt - 0.04) / (H - belt - 0.04);
    const gTop = H - 0.07, gBot = belt - 0.04;
    const glass = [[zf + 0.03, gBot], [at(zf, roofF, gTop) + 0.02, gTop], [at(zr, roofR, gTop) - 0.02, gTop], [zr - 0.03, gBot]];
    const parts = [
      prism(profile, W, BODY),
      prism(glass, W + 0.02, GLASS),
      part(W + 0.04, H - belt - 0.12, 0.11, 0, (H + belt) / 2 - 0.04, (roofF + roofR) / 2 + 0.1, BODY), // B-pillar
      part(W + 0.02, 0.18, 0.1, 0, base + 0.1, F + 0.02, DARK), // bumpers
      part(W + 0.02, 0.18, 0.1, 0, base + 0.1, R - 0.02, DARK),
      part(W * 0.42, 0.12, 0.04, 0, nose - 0.16, F + 0.01, DARK), // grille
      part(0.5, 0.13, 0.03, 0, base + 0.28, F + 0.06, PLATE), // number plates (black, Malaysian style)
      part(0.5, 0.13, 0.03, 0, belt - 0.32, R - 0.02, PLATE),
    ];
    if (stripe) parts.push(part(W + 0.03, 0.12, L - 1.3, 0, belt - 0.22, -0.2, stripe));
    for (const s of [-1, 1]) {
      parts.push(part(0.34, 0.12, 0.05, s * (W / 2 - 0.26), nose - 0.1, F + 0.01, LENS, HEAD));
      parts.push(part(0.26, 0.16, 0.05, s * (W / 2 - 0.18), belt - 0.16, R - 0.01, [0.6, 0.1, 0.08], TAIL));
      parts.push(part(0.14, 0.09, 0.12, s * (W / 2 + 0.06), belt + 0.1, zf - 0.18, BODY)); // mirrors
      for (const z of [F - Math.min(0.85, hood * 0.75), R + 0.78]) parts.push(...wheel(s * (W / 2 - 0.12), z, r));
    }
    const geo = mergeGeometries(parts);
    geo.computeVertexNormals();
    return { name, geo, len: L, white, plates: { front: [base + 0.28, F + 0.08], rear: [belt - 0.32, R - 0.04] } };
  };
  return build;
})();

// Local shapes from the photo study (reference/STUDY.md §3), no badges: a small and a tall
// hatchback (Axia- and Myvi-like), a three-box sedan (Saga-like), a 7-seat MPV and a white
// Hiace-type van.
export function carTypes() {
  const build = carModel;
  return [
    build("axia", { L: 3.65, W: 1.62, H: 1.5, belt: 0.92, nose: 0.68, hood: 0.85, ws: 0.62, rs: 0.18 }),
    build("myvi", { L: 3.9, W: 1.72, H: 1.56, belt: 0.94, nose: 0.7, hood: 0.8, ws: 0.72, rs: 0.28 }),
    build("saga", { L: 4.33, W: 1.7, H: 1.46, belt: 0.9, nose: 0.66, hood: 1.0, ws: 0.7, rs: 0.55, tail: 0.75 }),
    build("mpv", { L: 4.45, W: 1.74, H: 1.68, belt: 0.98, nose: 0.74, hood: 0.92, ws: 0.72, rs: 0.12 }),
    build("van", { L: 4.7, W: 1.7, H: 1.98, belt: 1.05, nose: 0.92, hood: 0.55, ws: 0.4, rs: 0.04, white: true, stripe: [0.12, 0.56, 0.62] }),
  ];
}
