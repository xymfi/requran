// Plant shapes and materials (UPGRADE-PLAN.md Phase C, reference/STUDY.md §5). vegetation.js
// decides where they stand.
//
// Each plant is instanced with two small vectors (place + turn, size + tint) instead of a full
// matrix. A tree is a trunk plus a crown of lumpy blobs; "far" is the same crown with fewer
// triangles. On the high tier, leaf cards grow out of the crown as you come near, so there is
// no visible switch between the two.
import * as THREE from "three/webgpu";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { Fn, attribute, positionGeometry, normalGeometry, cameraPosition, cameraViewMatrix, texture, uv, varying, vec2, vec3, vec4, float, sin, cos, time, mix, smoothstep, normalize, clamp } from "three/tsl";
import { hash as h1, random } from "./geo.js";
import { noiseTexture } from "./surfaces.js";

// ---------- materials ----------
const A = () => attribute("iA", "vec4"); // x, y, z, turn
const B = () => attribute("iB", "vec4"); // size, height factor, brightness, seed 0..1
const turn = (v, r) => vec3(v.x.mul(cos(r)).add(v.z.mul(sin(r))), v.y, v.z.mul(cos(r)).sub(v.x.mul(sin(r))));
const viewNormal = (n) => normalize(cameraViewMatrix.mul(vec4(normalize(varying(n)), 0)).xyz);
const wind = (amp, seed) => {
  const ph = seed.mul(6.28);
  return vec3(sin(time.mul(1.3).add(ph)), 0, cos(time.mul(0.9).add(ph.mul(1.7)))).mul(amp);
};
// crowns hang over the roads: near a high camera (bus, car) the leaves below it move up out of the view
const lift = (p, a) => {
  const near = smoothstep(12, 22, vec2(a.x, a.z).distance(cameraPosition.xz)).oneMinus();
  return clamp(cameraPosition.y.add(1.2).sub(p.y), 0, 3).mul(near);
};
// every plant its own green: brightness, and a little towards yellow or blue
// (a little grey and light mixed in: these plain matte materials have no sheen of their own)
const tinted = (c, b) => mix(c, vec3(c.g), 0.14).mul(1.32).mul(b.z).mul(vec3(b.w.sub(0.5).mul(0.3).add(1), 1, b.w.sub(0.5).mul(-0.3).add(1)));

// solid parts. fx = (sway 0..1, leaf 0/1)
export function plantMaterial({ sway = 0.1, canopy = false, open = false } = {}) {
  const m = new THREE.MeshLambertNodeMaterial({ side: open ? THREE.DoubleSide : THREE.FrontSide });
  const a = A(), b = B(), fx = attribute("fx", "vec2");
  m.positionNode = Fn(() => {
    const p = turn(positionGeometry, a.w).mul(vec3(b.x, b.x.mul(b.y), b.x)).add(a.xyz).add(wind(fx.x.mul(sway), b.w)).toVar();
    if (canopy) p.y.addAssign(lift(p, a).mul(fx.y));
    return p;
  })();
  m.normalNode = viewNormal(turn(normalGeometry, a.w));
  // leafy mottling from the shared noise texture; along a trunk it reads as bark
  const g = varying(positionGeometry), leaf = varying(fx.y);
  // (two directions multiplied, or it smears where the crown turns away from one of them)
  const s1 = mix(vec2(g.x.add(g.z), g.y.mul(0.16)).div(3), vec2(g.x.add(g.y.mul(0.8)), g.z.sub(g.y.mul(0.6))).div(8), leaf);
  const s2 = vec2(g.x.mul(0.8).sub(g.z.mul(0.6)).sub(g.y.mul(0.6)), g.x.mul(0.6).add(g.z.mul(0.8)).add(g.y.mul(0.8))).div(6.5), N = noiseTexture(), o = varying(b.w);
  const n = texture(N, s1.add(o)).g.sub(0.5).mul(mix(float(0.7), float(1.2), leaf)).add(1).mul(texture(N, s2.sub(o)).g.sub(0.5).mul(leaf).mul(1.2).add(1));
  m.colorNode = varying(tinted(attribute("color", "vec3"), b)).mul(n);
  return m;
}

// leaf cards: a quad round its anchor, which shrinks to nothing at the edge of the near zone
export function cardMaterial(map, { reach, sway = 0.1, canopy = false }) {
  const m = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.4 });
  const a = A(), b = B(), anchor = attribute("anchor", "vec3");
  m.positionNode = Fn(() => {
    const sc = vec3(b.x, b.x.mul(b.y), b.x);
    const c = turn(anchor, a.w).mul(sc).add(a.xyz).add(wind(sway, b.w)).toVar();
    if (canopy) c.y.addAssign(lift(c, a));
    const d = c.distance(cameraPosition);
    const k = smoothstep(reach * 0.55, reach, d).oneMinus().mul(smoothstep(1.2, 3, d));
    return c.add(turn(positionGeometry.sub(anchor), a.w).mul(b.x).mul(k));
  })();
  m.normalNode = viewNormal(turn(normalGeometry, a.w));
  const t = texture(map, uv());
  m.colorNode = vec4(varying(tinted(attribute("color", "vec3"), b)).mul(t.r.mul(1.5)), t.a);
  return m;
}

// grass tufts take the colour of the painted ground under them, so they never stand out
export function tuftMaterial(groundTex, terrain, reach) {
  const m = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const a = A(), b = B(), h = positionGeometry.y;
  m.positionNode = Fn(() => {
    const k = smoothstep(reach * 0.5, reach, a.xyz.distance(cameraPosition)).oneMinus();
    return turn(positionGeometry, a.w).mul(b.x).mul(vec3(1, k, 1)).add(a.xyz).add(wind(h.mul(h).mul(0.35), b.w));
  })();
  m.normalNode = viewNormal(vec3(0, 1, 0).add(normalGeometry.mul(0)));
  const at = vec2(a.x.sub(terrain.x0).div(terrain.width), a.z.sub(terrain.z0).div(terrain.depth));
  m.colorNode = texture(groundTex, varying(at)).rgb.mul(varying(mix(float(0.78), float(1.18), clamp(h.mul(3), 0, 1)).mul(b.z).mul(1.15)));
  return m;
}

// Leaf sprays drawn on a canvas (no photos): brightness in RGB, cut-out in alpha
export function leafTexture(kind, S = 256) {
  const c = Object.assign(document.createElement("canvas"), { width: S, height: S }), g = c.getContext("2d");
  const r = random(kind.length * 977);
  const leaf = (x, y, ang, len, w, v) => {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.45, -w, len, 0);
    g.quadraticCurveTo(len * 0.45, w, 0, 0);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fill();
    g.restore();
  };
  const n = kind === "narrow" ? 95 : 130;
  for (let i = 0; i < n; i++) {
    // twigs fan out from the middle; later (upper) leaves are lighter
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * S * 0.36, v = Math.round(105 + (i / n) * 90 + r() * 45);
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d;
    if (kind === "narrow") leaf(x, y, Math.PI / 2 + (r() - 0.5) * 1.5, S * (0.14 + r() * 0.1), S * 0.018, v);
    else leaf(x, y, a + (r() - 0.5) * 1.8, S * (0.07 + r() * 0.06), S * 0.034, v);
  }
  // the clear pixels get a leaf grey, or the mip levels bleed black into the edges
  const img = g.getImageData(0, 0, S, S), px = img.data;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 8) px[i] = px[i + 1] = px[i + 2] = 150;
  const t = new THREE.DataTexture(new Uint8Array(px.buffer.slice(0)), S, S, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

// ---------- shape helpers ----------
const C = (hex) => new THREE.Color(hex);
const bump = (x, y, z, s) => Math.sin(x * 2.1 + s) * Math.sin(y * 2.7 + s * 1.7) * Math.sin(z * 2.3 + s * 2.3) + 0.5 * Math.sin(x * 4.7 + s * 3) * Math.sin(z * 5.1 - y * 3.9 + s);

function finish(g, leaf, swayAt, colorAt, normalAt) {
  g = g.index ? g.toNonIndexed() : g;
  const p = g.attributes.position, n = g.attributes.normal, N = p.count;
  const col = new Float32Array(N * 3), fx = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), c = colorAt(x, y, z, i);
    col.set([c.r, c.g, c.b], i * 3);
    fx.set([swayAt(x, y, z), leaf], i * 2);
    if (normalAt) n.setXYZ(i, ...normalAt(x, y, z, i));
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("fx", new THREE.BufferAttribute(fx, 2));
  g.deleteAttribute("uv");
  return g;
}

// a leafy lump: an ellipsoid with dents, dark underneath and light on top
function blob([x, y, z, rx, ry, rz = rx], detail, seed, hex, H) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = p.getX(i), b = p.getY(i), c = p.getZ(i), k = 1 + 0.2 * bump(a, b, c, seed);
    p.setXYZ(i, x + a * rx * k, y + b * ry * k * (b < 0 ? 0.7 : 1), z + c * rz * k);
  }
  const base = C(hex), out = new THREE.Color(), nv = new THREE.Vector3();
  return finish(g, 1, (_, yy) => Math.min(1, yy / H) ** 2, (_, yy) => out.copy(base).multiplyScalar(0.55 + 0.6 * THREE.MathUtils.smoothstep((yy - y) / ry, -0.8, 0.8)),
    (a, b, c) => nv.set((a - x) / rx, (b - y) / ry + 0.35, (c - z) / rz).normalize().toArray());
}

// a round branch through points [x, y, z, radius]
function limb(pts, seg, hex, H, leaf = 0) {
  const pos = [], nor = [], idx = [];
  const dir = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  pts.forEach((q, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    u.set(0, 0, 1).cross(dir);
    if (u.lengthSq() < 0.01) u.set(1, 0, 0);
    u.normalize();
    v.crossVectors(dir, u);
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * Math.PI * 2, cu = Math.cos(t), cv = Math.sin(t);
      const n = [u.x * cu + v.x * cv, u.y * cu + v.y * cv, u.z * cu + v.z * cv];
      pos.push(q[0] + n[0] * q[3], q[1] + n[1] * q[3], q[2] + n[2] * q[3]);
      nor.push(...n);
      if (i && k < seg) { const o = i * (seg + 1) + k, l = o - seg - 1; idx.push(l, l + 1, o, l + 1, o + 1, o); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  const c = C(hex);
  return finish(g, leaf, (_, y) => Math.min(1, Math.max(0, y) / H) ** 2, () => c);
}

// loose triangles with given normals (fronds, blades, petals)
class Tris {
  p = []; n = []; c = []; f = [];
  add(a, b, c, normal, colA, colB, colC, sway) {
    this.p.push(...a, ...b, ...c);
    this.n.push(...normal, ...normal, ...normal);
    for (const k of [colA, colB, colC]) this.c.push(k.r, k.g, k.b);
    for (let i = 0; i < 3; i++) this.f.push(Array.isArray(sway) ? sway[i] : sway, 1);
  }
  geo() {
    const g = new THREE.BufferGeometry(), F = THREE.Float32BufferAttribute;
    g.setAttribute("position", new F(this.p, 3));
    g.setAttribute("normal", new F(this.n, 3));
    g.setAttribute("color", new F(this.c, 3));
    g.setAttribute("fx", new F(this.f, 2));
    return g;
  }
}
const merge = (parts) => mergeVertices(mergeGeometries(parts), 1e-4);

// a feather frond: a drooping midrib with leaflet triangles on both sides
function frond(T, [ox, oy, oz], yaw, rise, len, wide, n, light, dark, droop = 1.1) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const at = (t) => { const r = len * t * (1 - 0.18 * t * droop); return [ox + sy * r, oy + len * (rise * t - 0.75 * droop * t * t), oz + cy * r]; };
  for (let i = 0; i < n; i++) {
    const t0 = 0.06 + (i / n) * 0.94, t1 = 0.06 + ((i + 1) / n) * 0.94, a = at(t0), b = at(t1);
    const w = wide * Math.sin(Math.PI * Math.min(1, 0.18 + ((t0 + t1) / 2) * 0.82)) + 0.05;
    for (const s of [-1, 1]) {
      const tip = at(Math.min(1.05, t1 + 0.06));
      const q = [tip[0] + cy * w * s, tip[1] - w * 0.45, tip[2] - sy * w * s];
      T.add(a, b, q, new THREE.Vector3(cy * s * 0.45, 0.85, -sy * s * 0.45).normalize().toArray(), dark, dark, light, 0.5 + t1 * 0.5);
    }
  }
}

// cards scattered over the outside of blobs
function cards(blobs, count, size, hex, seed0) {
  const pos = [], nor = [], uvs = [], col = [], anc = [], base = C(hex);
  const r = random(seed0);
  const area = blobs.map((b) => b[3] * (b[4] + b[3])), sum = area.reduce((a, b) => a + b, 0);
  const lo = Math.min(...blobs.map((b) => b[1] - b[4] * 0.7)), hi = Math.max(...blobs.map((b) => b[1] + b[4]));
  const n = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), f = new THREE.Vector3();
  blobs.forEach(([x, y, z, rx, ry, rz = rx], bi) => {
    const m = Math.round((count * area[bi]) / sum);
    for (let i = 0; i < m; i++) {
      const cy = 1 - ((i + 0.5) / m) * 1.8, t = i * 2.39996 + r(), q = Math.sqrt(Math.max(0, 1 - cy * cy));
      n.set(Math.cos(t) * q, cy, Math.sin(t) * q);
      const c = [x + n.x * rx, y + n.y * ry * (cy < 0 ? 0.7 : 1), z + n.z * rz];
      // not inside a neighbouring lump
      if (blobs.some((o, j) => j !== bi && ((c[0] - o[0]) / o[3]) ** 2 + ((c[1] - o[1]) / o[4]) ** 2 + ((c[2] - o[2]) / (o[5] ?? o[3])) ** 2 < 0.7)) continue;
      f.set(n.x + (r() - 0.5) * 1.3, n.y + (r() - 0.5) * 1.3, n.z + (r() - 0.5) * 1.3).normalize();
      u.set(f.z, 0, -f.x);
      if (u.lengthSq() < 0.01) u.set(1, 0, 0);
      u.normalize();
      v.crossVectors(f, u);
      const h = size * (0.75 + r() * 0.5), k = 0.62 + 0.55 * ((c[1] - lo) / (hi - lo)) + (r() - 0.5) * 0.18;
      n.y += 0.45;
      n.normalize();
      const P = (a, b) => [c[0] + (u.x * a + v.x * b) * h, c[1] + (u.y * a + v.y * b) * h, c[2] + (u.z * a + v.z * b) * h];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
        pos.push(...P(a, b));
        nor.push(n.x, n.y, n.z);
        uvs.push((a + 1) / 2, (b + 1) / 2);
        col.push(base.r * k, base.g * k, base.b * k);
        anc.push(...c);
      }
    }
  });
  const g = new THREE.BufferGeometry(), F = THREE.Float32BufferAttribute;
  g.setAttribute("position", new F(pos, 3));
  g.setAttribute("normal", new F(nor, 3));
  g.setAttribute("uv", new F(uvs, 2));
  g.setAttribute("color", new F(col, 3));
  g.setAttribute("anchor", new F(anc, 3));
  return mergeVertices(g, 1e-4);
}

// ---------- the plants ----------
// name → { near, far, cards?, leaf?, r: trunk radius, crown: crown radius, tree, sway, canopy }
export function makePlants(withCards) {
  const out = {};
  const BARK = 0x5d544a, GREY = 0x86807a;
  const crownTree = (name, o) => {
    const { H, trunk, limbs, blobs, hex, detail = 1 } = o;
    const wood = (seg) => [limb(trunk, seg, o.bark || BARK, H), ...limbs.map((l) => limb(l, Math.max(3, seg - 2), o.bark || BARK, H))];
    const leaves = (d) => blobs.map((b, i) => blob(b, d, i * 1.7 + H, hex[i % hex.length], H));
    out[name] = {
      near: merge([...wood(7), ...leaves(detail)]),
      far: merge([limb([trunk[0], trunk.at(-1)], 3, o.bark || BARK, H), ...leaves(0)]),
      cards: withCards ? cards(blobs, o.cards, o.size, o.cardHex || hex[0], H * 100) : null,
      leaf: o.leaf || "broad", r: trunk[0][3], crown: o.crown, tree: true, sway: o.sway ?? 0.12, canopy: o.canopy ?? true,
    };
  };

  // rain tree / angsana: short trunk, wide umbrella whose edge hangs a little
  crownTree("rain", {
    H: 10.5, crown: 5.4, hex: [0x51702f, 0x486829, 0x587733], cards: 230, size: 1.3,
    trunk: [[0, -0.4, 0, 0.55], [0.05, 0.7, 0, 0.38], [0.12, 3.1, 0.05, 0.32]],
    limbs: [[[0.1, 2.9, 0, 0.24], [1.5, 4.9, 0.7, 0.16], [2.9, 6.6, 1.2, 0.08]], [[0.1, 3, 0, 0.23], [-1.3, 5.1, 0.9, 0.15], [-2.5, 6.8, 1.6, 0.08]], [[0.1, 3, 0, 0.23], [-0.2, 5, -1.4, 0.15], [-0.4, 6.8, -2.8, 0.08]]],
    blobs: [[0, 8.3, 0, 3.1, 2], [3, 7.2, 1.1, 2.4, 1.5], [-2.4, 7.4, 2.1, 2.5, 1.6], [-2.7, 7, -1.5, 2.3, 1.5], [0.6, 7.3, -3, 2.5, 1.6], [0.5, 6.9, 3.2, 2, 1.3]],
  });
  // the tall forked trees in rows beside the padang
  crownTree("tall", {
    H: 13, crown: 3.4, hex: [0x5a7634, 0x4f6e30, 0x62803a], cards: 170, size: 1.15,
    trunk: [[0, -0.4, 0, 0.42], [0.08, 0.6, 0, 0.29], [0.25, 3.2, 0.1, 0.24]],
    limbs: [[[0.2, 3, 0.1, 0.2], [0.9, 5.6, 0.4, 0.14], [1.2, 8.6, 0.6, 0.07]], [[0.2, 3, 0.1, 0.19], [-0.6, 5.9, -0.2, 0.13], [-1, 9, -0.5, 0.07]]],
    blobs: [[0.2, 11, 0, 2.2, 1.9], [1.4, 9, 0.7, 1.9, 1.7], [-1.3, 9.4, -0.5, 1.9, 1.8], [0.1, 8.3, -1.5, 1.6, 1.3], [-0.3, 8, 1.5, 1.6, 1.2]],
  });
  // forest tree: leaves almost to the ground, for the wooded hills
  crownTree("jungle", {
    H: 10, crown: 3.8, hex: [0x47632d, 0x506d35, 0x425d2b], cards: 130, size: 1.4,
    trunk: [[0, -0.4, 0, 0.4], [0, 5.5, 0, 0.2]], limbs: [], canopy: false,
    blobs: [[0, 7.4, 0, 2.7, 2.6], [1.7, 4.9, 1, 2.3, 2], [-1.7, 5.2, -0.7, 2.4, 2.1]],
  });
  // bamboo: arching culms in a clump
  {
    const wood = [], blobs = [];
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4, lean = 1.1 + h1(i + 5) * 1.9, H = 6.5 + h1(i + 9) * 2.6, cx = Math.cos(a), cz = Math.sin(a), b = 0.35 + h1(i) * 0.4;
      wood.push(limb([[cx * b, -0.2, cz * b, 0.07], [cx * (b + lean * 0.25), H * 0.55, cz * (b + lean * 0.25), 0.06], [cx * (b + lean), H, cz * (b + lean), 0.02]], 3, i % 3 ? 0x8a9147 : 0x6f7d3a, 9));
      if (i % 2 === 0) blobs.push([cx * (b + lean * 0.85), H * 0.86, cz * (b + lean * 0.85), 1.05, 1.3]);
    }
    blobs.push([0, 4.6, 0, 1.5, 1.7]);
    const leaves = (d) => blobs.map((b, i) => blob(b, d, i * 1.3, i % 2 ? 0x6d8038 : 0x607533, 9));
    out.bamboo = { near: merge([...wood, ...leaves(1)]), far: merge([...wood.slice(0, 4), ...leaves(0)]), cards: withCards ? cards(blobs, 210, 1.05, 0x72863c, 77) : null, leaf: "narrow", r: 0.8, crown: 3, tree: true, sway: 0.28 };
  }
  // palms: coconut by the water, royal along drives, areca clumps at entrances
  const palm = (name, { H, bend, r0, r1, bark, fronds, len, wide, n, rise, shaft, light, dark, swell = 0, sway = 0.16 }) => {
    const stem = (k) => Array.from({ length: k + 1 }, (_, i) => { const t = i / k, y = t * H; return [bend * y * y, y - (i ? 0 : 0.4), 0, r0 + (r1 - r0) * t + swell * Math.sin(Math.PI * Math.min(1, t * 1.6))]; });
    const make = (seg, k, leaflets, every) => {
      const parts = [limb(stem(k), seg, bark, H)], top = [bend * H * H, H, 0], T = new Tris();
      if (shaft) parts.push(limb([[top[0], H - 0.05, 0, r1 * 1.15], [top[0], H + shaft, 0, r1 * 0.7]], seg, 0x6f8d3c, H));
      for (let i = 0; i < fronds; i += every) frond(T, [top[0], H + (shaft || 0) * 0.9, 0], i * 2.39996, rise * (0.35 + 0.65 * h1(i + 3)) , len * (0.85 + 0.3 * h1(i)), wide * every ** 0.5, leaflets, C(light), C(dark), 0.8 + 0.5 * h1(i + 7));
      return merge([...parts, T.geo()]);
    };
    out[name] = { near: make(6, 6, n, 1), far: make(3, 2, 3, 2), r: r0, crown: len * 0.8, tree: true, sway, open: true };
  };
  palm("coconut", { H: 8.2, bend: 0.014, r0: 0.21, r1: 0.12, bark: 0x7d7263, fronds: 15, len: 3.7, wide: 0.62, n: 9, rise: 0.75, light: 0x71893a, dark: 0x465c26, sway: 0.2 });
  palm("royal", { H: 9.5, bend: 0, r0: 0.24, r1: 0.17, bark: 0x9d978c, swell: 0.07, shaft: 1.3, fronds: 13, len: 3.2, wide: 0.6, n: 8, rise: 0.8, light: 0x64823a, dark: 0x40592a });
  // areca clump: thin canes with a few upright fronds each
  {
    const T = new Tris(), canes = [];
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4, d = 0.12 + h1(i + 2) * 0.35, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 1.1 + h1(i + 4) * 1.6, tx = x * 2.2, tz = z * 2.2;
      canes.push(limb([[x, -0.2, z, 0.05], [tx, h, tz, 0.035]], 3, i % 2 ? 0x9a9440 : 0x7f8a3c, 3.5));
      for (let k = 0; k < 4; k++) frond(T, [tx, h, tz], a + (k - 1.5) * 1.3, 0.95, 1.5, 0.34, 6, C(0x7d9440), C(0x51692a), 0.9);
    }
    out.areca = { near: merge([...canes, T.geo()]), far: null, r: 0.4, crown: 1.3, tree: true, small: true, sway: 0.08, open: true };
  }

  // ---------- shrubs ----------
  const shrub = (name, near, o = {}) => (out[name] = { near, far: null, cards: null, small: true, sway: 0.03, ...o });
  // loose bush
  {
    const b = [[0, 0.55, 0, 0.8, 0.62], [0.72, 0.42, 0.3, 0.58, 0.48], [-0.6, 0.42, -0.25, 0.64, 0.5]];
    shrub("bush", merge(b.map((q, i) => blob(q, 1, i, [0x4c6a2e, 0x5a7736][i % 2], 1.2))), { cards: withCards ? cards(b, 46, 0.34, 0x5c7a36, 31) : null, r: 0.4 });
  }
  // clipped hedge, 2 m long (x), slightly uneven
  {
    const g = new THREE.BoxGeometry(2.06, 0.85, 0.7, 5, 2, 2), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.05 * bump(x * 2, y * 3, z * 3, 4), inner = Math.abs(x) < 1 ? 1 : 0;
      p.setXYZ(i, x, y + 0.42 + (y > 0 ? k : 0), z * (y > 0.4 ? 0.86 : 1) + Math.sign(z) * k * inner);
    }
    const c = C(0x50702f), t = new THREE.Color(), v = new THREE.Vector3();
    shrub("hedge", merge([finish(g, 1, () => 0, (_, y) => t.copy(c).multiplyScalar(0.45 + 0.7 * Math.min(1, Math.max(0, y) / 0.85)), (x, y, z) => v.set(0, y > 0.6 ? 1.2 : 0.35, Math.sign(z) * Math.min(1, Math.abs(z) * 3)).normalize().toArray())]), {
      cards: withCards ? cards([[-0.6, 0.45, 0, 0.62, 0.46, 0.36], [0, 0.47, 0, 0.62, 0.46, 0.36], [0.6, 0.45, 0, 0.62, 0.46, 0.36]], 46, 0.2, 0x5e7d36, 53) : null, sway: 0, bed: true,
    });
  }
  // spiky and flowering bed plants, 2 m of bed per instance
  const bed = (name, each, n) => {
    const T = new Tris();
    for (let i = 0; i < n; i++) each(T, -1 + ((i + 0.5) / n) * 2 + (h1(i + 60) - 0.5) * 0.2, (h1(i + 80) - 0.5) * 0.5, i);
    return merge([T.geo()]);
  };
  const spikes = (T, x, z, i, n, H, w, root, tip) => {
    for (let k = 0; k < n; k++) {
      const a = k * 2.39996 + i, out1 = 0.12 + 0.34 * h1(i * 31 + k), h = H * (0.65 + 0.45 * h1(i * 17 + k)), cx = Math.cos(a), cz = Math.sin(a);
      const c = tip[k % tip.length];
      T.add([x - cz * w, h * 0.3, z + cx * w], [x + cz * w, h * 0.3, z - cx * w], [x + cx * out1, h, z + cz * out1], [cx * 0.5, 0.8, cz * 0.5], root, root, c, [0, 0, 1]);
      T.add([x - cz * w, h * 0.3, z + cx * w], [x + cz * w, h * 0.3, z - cx * w], [x, 0, z], [cx * 0.8, 0.5, cz * 0.8], root, root, root, 0);
    }
  };
  // cordyline (ti plant): red and maroon leaves
  shrub("cordyline", bed("cordyline", (T, x, z, i) => spikes(T, x, z, i, 13, 1.05, 0.075, C(0x3f2a2a), [C(0x9c2f42), C(0x7a2436), C(0x5b6b34)]), 5), { sway: 0.05, open: true, bed: true });
  // ixora: a low green mound with orange-red flower heads
  {
    const b = [[-0.62, 0.32, 0, 0.5, 0.4, 0.42], [0.05, 0.36, 0.05, 0.5, 0.42, 0.42], [0.68, 0.32, -0.03, 0.46, 0.4, 0.42]];
    const T = new Tris();
    for (let i = 0; i < 17; i++) {
      const q = b[i % 3], a = i * 2.4, d = 0.15 + 0.75 * h1(i + 7), cx = Math.cos(a) * d, cz = Math.sin(a) * d, y = q[1] + q[4] * Math.sqrt(Math.max(0.05, 1 - d * d)) + 0.05;
      const x = q[0] + cx * q[3], z = q[2] + cz * q[5], c = C(i % 4 ? 0xc8482c : 0xd9782f), s = 0.085;
      T.add([x - s, y, z - s], [x + s, y, z - s * 0.4], [x, y + 0.03, z + s], [0, 1, 0], c, c, c, 0.2);
    }
    shrub("ixora", merge([...b.map((q, i) => blob(q, 1, i + 3, 0x4a682c, 1)), T.geo()]), { cards: withCards ? cards(b, 34, 0.2, 0x5a7832, 91) : null, bed: true });
  }
  return out;
}

// one clump of grass blades, for the ground near the camera
export function tuftGeometry() {
  const T = new Tris(), w = C(0xffffff);
  for (let i = 0; i < 16; i++) {
    const a = i * 2.39996, d = 0.62 * Math.sqrt((i + 0.5) / 16), x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.1 + 0.13 * h1(i + 11), t = h1(i + 40) * 6.3;
    const cx = Math.cos(t) * 0.022, cz = Math.sin(t) * 0.022, lx = (h1(i + 70) - 0.5) * 0.16, lz = (h1(i + 90) - 0.5) * 0.16;
    T.add([x - cx, 0, z - cz], [x + cx, 0, z + cz], [x + lx, h, z + lz], [0, 1, 0], w, w, w, 0);
  }
  const g = T.geo();
  g.deleteAttribute("color");
  g.deleteAttribute("fx");
  return g;
}

