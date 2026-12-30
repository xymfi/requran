// Procedural landmarks, built on their real OSM footprints from photo references
// (kampus-src/reference/buildings/<name>/). Each builder replaces the plain
// extrusion for that building (b.landmark = true).
//
// Facade orientation comes from the site: e.g. Dewan Tunku Canselor's lettered
// long side faces Lingkungan Budi (north) and its entrance canopy faces south.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { obb, dilate, area2 } from "./geo.js";
import { TEX_ON } from "./surfaces.js";
import { MeshAcc, extrudeWalls, flatRoof, groundRange, nightWindowsMaterial, BAKED_AO, bakeGroundHeight, layer, KIND, GLASS as GLASS_LOOK } from "./buildings.js";
import { NIGHT } from "./sky.js";
import { bakeConcrete, concreteMaterial, concreteReady } from "./concrete.js";
import { color, vec3, attribute, mix, float } from "three/tsl";

// Gold leaf on the domes and finials: metal that shows the sky (skyenv.js), the rest painted
const GOLD = 0xd8a92e;
let partsMat = null;
function partsMaterial() {
  if (partsMat) return partsMat;
  partsMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
  const mt = attribute("mt", "float");
  partsMat.metalnessNode = mt.mul(0.9);
  partsMat.roughnessNode = mix(float(0.7), float(0.3), mt);
  return partsMat;
}

const BUILDERS = {
  "Dewan Tunku Canselor": dewanTunkuCanselor,
  "Perpustakaan Utama": perpustakaanUtama,
  "Masjid Ar-Rahman": masjidArRahman,
  "Surau API": musollaApium,
};

const GLASS = 0x2c3a44;
const COMPASS = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };

export function buildLandmarks(world, terrain) {
  const group = new THREE.Group();
  group.name = "landmarks";
  const colliders = [], clear = [];
  for (const b of world.buildings) {
    const fn = b.n && BUILDERS[b.n];
    if (!fn) continue;
    const k = new Kit(b, terrain);
    fn(k);
    group.add(k.finish());
    colliders.push(...k.colliders);
    b.landmark = true;
    // OSM canopies hugging this landmark are replaced by the landmark's own entrance canopy
    clear.push(obbContains(k.box, 14)); // keep the forecourt free of trees
    const near = obbContains(k.box, 7);
    for (const o of world.buildings) if (o.t === "roof" && o.p.every(([x, z]) => near(x, z))) o.skip = true;
  }
  return { group, colliders, clear };
}

// point-in-oriented-box test with margin
function obbContains(box, m) {
  return (x, z) => {
    const dx = x - box.c[0], dz = z - box.c[1];
    return Math.abs(dx * box.u[0] + dz * box.u[1]) <= box.L / 2 + m && Math.abs(dx * box.v[0] + dz * box.v[1]) <= box.W / 2 + m;
  };
}

// ---------- facade kit ----------
// A Face is a planar side of the building: c = centre on the ground line, n = outward
// normal, t = "right" as seen by someone facing the facade, len = width.
class Face {
  constructor(c, n, len) {
    this.c = c; this.n = n; this.len = len;
    this.t = [n[1], -n[0]];
    this.ry = Math.atan2(n[0], n[1]); // rotates local +z → n and local +x → t
  }
  at(s, out = 0) { return [this.c[0] + this.t[0] * s + this.n[0] * out, this.c[1] + this.t[1] * s + this.n[1] * out]; }
}

class Kit {
  constructor(b, terrain) {
    this.b = b;
    this.terrain = terrain;
    this.ring = b.p;
    [this.gMin, this.gMax] = groundRange(b.p, terrain);
    this.box = obb(b.p);
    this.acc = new MeshAcc();
    this.acc.surf = layer("plaster"); // painted render unless a part says otherwise
    this.acc.kind = KIND.glass + 0.3; // kept up: light weathering
    this.parts = [];
    this.glass = [];
    this.extra = [];
    this.colliders = [];
  }
  // side of the oriented box facing a compass direction
  side(dir) {
    const { box } = this, d = COMPASS[dir];
    const faces = [
      new Face([box.c[0] + box.u[0] * box.L / 2, box.c[1] + box.u[1] * box.L / 2], box.u, box.W),
      new Face([box.c[0] - box.u[0] * box.L / 2, box.c[1] - box.u[1] * box.L / 2], [-box.u[0], -box.u[1]], box.W),
      new Face([box.c[0] + box.v[0] * box.W / 2, box.c[1] + box.v[1] * box.W / 2], box.v, box.L),
      new Face([box.c[0] - box.v[0] * box.W / 2, box.c[1] - box.v[1] * box.W / 2], [-box.v[0], -box.v[1]], box.L),
    ];
    return faces.reduce((a, f) => (f.n[0] * d[0] + f.n[1] * d[1] > a.n[0] * d[0] + a.n[1] * d[1] ? f : a));
  }
  // every footprint edge as a Face (outward normals)
  edges(minLen = 0) {
    const r = this.ring, sgn = area2(r) > 0 ? 1 : -1, out = [];
    for (let i = 0; i < r.length; i++) {
      const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], l = Math.hypot(bx - ax, bz - az);
      if (l < minLen) continue;
      out.push(new Face([(ax + bx) / 2, (az + bz) / 2], [((bz - az) / l) * sgn, (-(bx - ax) / l) * sgn], l));
    }
    return out;
  }
  // the longest footprint edge facing a compass direction
  edgeFacing(dir) {
    const d = COMPASS[dir];
    return this.edges(2).reduce((best, f) => {
      const s = f.len * Math.max(0, f.n[0] * d[0] + f.n[1] * d[1]) ** 4;
      return !best || s > best.s ? { f, s } : best;
    }, null).f;
  }
  // rectangle corners around the oriented box, grown by (dl, dw), shifted along the long axis
  rect(dl = 0, dw = 0, shift = 0, scaleL = 1, scaleW = 1) {
    const { box } = this, L = (box.L * scaleL) / 2 + dl, W = (box.W * scaleW) / 2 + dw;
    const c = [box.c[0] + box.u[0] * shift, box.c[1] + box.u[1] * shift];
    return [[-L, -W], [L, -W], [L, W], [-L, W]].map(([a, b]) => [c[0] + box.u[0] * a + box.v[0] * b, c[1] + box.u[1] * a + box.v[1] * b]);
  }
  // triangle forced to face direction d
  tri(a, b, c, color, d) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    n[0] * d[0] + n[1] * d[1] + n[2] * d[2] >= 0 ? this.acc.tri(a, b, c, color) : this.acc.tri(a, c, b, color);
  }
  // band between two rings (same vertex count); faces away from the centre, or along dir if given
  band(r0, y0, r1, y1, color, dir = null) {
    const cx = r0.reduce((s, p) => s + p[0], 0) / r0.length, cz = r0.reduce((s, p) => s + p[1], 0) / r0.length;
    for (let i = 0; i < r0.length; i++) {
      const j = (i + 1) % r0.length;
      const A = [r0[i][0], y0, r0[i][1]], B = [r0[j][0], y0, r0[j][1]], C = [r1[j][0], y1, r1[j][1]], D = [r1[i][0], y1, r1[i][1]];
      const d = dir || [(r0[i][0] + r0[j][0]) / 2 - cx, 0, (r0[i][1] + r0[j][1]) / 2 - cz];
      this.tri(A, B, C, color, d);
      this.tri(A, C, D, color, d);
    }
  }
  // flat polygon (convex ring) facing up (+1) or down (-1)
  cap(r, y, color, dir = 1) {
    for (let i = 1; i < r.length - 1; i++) this.tri([r[0][0], y, r[0][1]], [r[i][0], y, r[i][1]], [r[i + 1][0], y, r[i + 1][1]], color, [0, dir, 0]);
  }
  part(geo, hex, x, y, z, ry = 0, glass = false) {
    geo = geo.index ? geo.toNonIndexed() : geo;
    if (ry) geo.rotateY(ry);
    geo.translate(x, y, z);
    const c = new THREE.Color(hex), n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    // gilded parts (domes, finials) are metal (attribute "mt", see finish())
    geo.setAttribute("mt", new THREE.BufferAttribute(new Float32Array(n).fill(hex === GOLD ? 1 : 0), 1));
    (glass ? this.glass : this.parts).push(geo);
    return geo;
  }
  // geometry built facing +z (local x = along the facade), placed on a face
  on(face, geo, hex, s, y, out, glass = false) {
    const [x, z] = face.at(s, out);
    return this.part(geo, hex, x, y, z, face.ry, glass);
  }
  // text or emblem plane on a face (own material; transparent when bg is null)
  label(face, canvas, width, s, y, out, tilt = 0, doubleSide = false) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(width, (width * canvas.height) / canvas.width),
      new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, side: doubleSide ? THREE.DoubleSide : THREE.FrontSide, alphaTest: 0.02 }),
    );
    const [x, z] = face.at(s, out);
    m.position.set(x, y, z);
    m.rotation.order = "YXZ";
    m.rotation.y = face.ry;
    m.rotation.x = tilt;
    this.extra.push(m);
    return m;
  }
  finish() {
    const g = new THREE.Group();
    g.name = "landmark:" + this.b.n;
    // this.concrete = { y0, top, towers }: textured concrete for the walls and solid parts
    const conc = this.concrete && concreteReady() ? this.concrete : null, concMat = conc && concreteMaterial({ ...conc, ao: BAKED_AO });
    if (this.acc.pos.length) {
      const m = this.acc.mesh(concMat || nightWindowsMaterial({}, { ao: BAKED_AO }));
      if (conc) bakeConcrete(m.geometry, { towers: conc.towers, capY: conc.y0 + 0.5 });
      if (BAKED_AO) bakeGroundHeight(m.geometry, this.terrain);
      g.add(m);
    }
    if (conc) for (const p of this.parts) bakeConcrete(p, { towers: p.userData.tower, plain: p.userData.plain });
    const mk = (list, mat) => {
      if (!list.length) return;
      const m = new THREE.Mesh(mergeGeometries(list), mat);
      if (mat === concMat && BAKED_AO) bakeGroundHeight(m.geometry, this.terrain);
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    };
    mk(this.parts, concMat || partsMaterial());
    // landmark glazing glows warm after dark (lit halls, the mosque at Maghrib and Isyak)
    const glass = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.15, metalness: 0.4, side: THREE.DoubleSide });
    glass.emissiveNode = color(0xffcf8a).mul(NIGHT.mul(0.7));
    if (TEX_ON) {
      // smooth glass that shows the sky (TEXTURE-PLAN.md Phase 3), as on the other buildings
      glass.colorNode = vec3(GLASS_LOOK.tint);
      glass.roughness = 0.06;
      glass.metalness = GLASS_LOOK.metal;
    }
    mk(this.glass, glass);
    for (const e of this.extra) g.add(e);
    return g;
  }
}

// ---------- shapes ----------
function windowGeo(w, h, kind = "rect") {
  const s = new THREE.Shape(), hw = w / 2;
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  if (kind === "round") {
    const sh = h - hw;
    s.lineTo(hw, sh);
    s.absarc(0, sh, hw, 0, Math.PI, false);
  } else if (kind === "pointed") {
    const sh = h - w * 0.9;
    s.lineTo(hw, sh);
    s.quadraticCurveTo(hw, sh + w * 0.6, 0, h);
    s.quadraticCurveTo(-hw, sh + w * 0.6, -hw, sh);
  } else {
    s.lineTo(hw, h);
    s.lineTo(-hw, h);
  }
  s.lineTo(-hw, 0);
  return new THREE.ShapeGeometry(s, 8);
}
function onionGeo(r, h) {
  const p = [[0, 0], [r * 0.9, 0], [r * 1.08, h * 0.2], [r * 1.02, h * 0.42], [r * 0.66, h * 0.66], [r * 0.25, h * 0.86], [r * 0.07, h], [0, h * 1.02]];
  return new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 24);
}
function textCanvas(text, { fg = "#fff", bg = null, weight = 800, font = "'DM Sans', Arial, sans-serif", w = 1024, h = 160, pad = 24 } = {}) {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d");
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
  let size = h * 0.72;
  g.font = `${weight} ${size}px ${font}`;
  size = Math.min(size, (size * (w - pad * 2)) / g.measureText(text).width);
  g.font = `${weight} ${size}px ${font}`;
  g.fillText(text, w / 2, h / 2 + size * 0.04);
  return cv;
}
// simplified university-style shield (not the official crest artwork)
function shieldCanvas() {
  const cv = document.createElement("canvas");
  cv.width = 256; cv.height = 300;
  const g = cv.getContext("2d");
  g.beginPath();
  g.moveTo(16, 16); g.lineTo(240, 16); g.lineTo(240, 170); g.quadraticCurveTo(240, 260, 128, 292); g.quadraticCurveTo(16, 260, 16, 170); g.closePath();
  g.fillStyle = "#1f3a8a"; g.fill();
  g.lineWidth = 10; g.strokeStyle = "#e8c440"; g.stroke();
  g.fillStyle = "#e8c440"; g.fillRect(40, 40, 176, 46); // book band
  g.fillStyle = "#c8302c"; g.fillRect(118, 100, 20, 150); // centre stripe
  g.fillStyle = "#e8c440";
  for (const [x, y] of [[70, 150], [186, 150], [128, 230]]) { g.beginPath(); g.arc(x, y, 22, 0, Math.PI * 2); g.fill(); }
  return cv;
}
// least-squares circle through points: [cx, cz, r]
function fitCircle(pts) {
  let sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0, sxr = 0, szr = 0, sr = 0;
  const n = pts.length;
  for (const [x, z] of pts) { const r = x * x + z * z; sx += x; sz += z; sxx += x * x; szz += z * z; sxz += x * z; sxr += x * r; szr += z * r; sr += r; }
  const A = [[sxx, sxz, sx], [sxz, szz, sz], [sx, sz, n]], B = [-sxr, -szr, -sr];
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A), s = [0, 1, 2].map((i) => det(A.map((row, j) => row.map((v, k) => (k === i ? B[j] : v)))) / D);
  const cx = -s[0] / 2, cz = -s[1] / 2;
  return [cx, cz, Math.sqrt(cx * cx + cz * cz - s[2])];
}
// curved runs of short edges in a footprint → circles (round towers)
function findTowers(r, maxEdge = 2.2) {
  const n = r.length, short = r.map((p, i) => Math.hypot(r[(i + 1) % n][0] - p[0], r[(i + 1) % n][1] - p[1]) < maxEdge);
  const s = short.findIndex((v) => !v);
  if (s < 0) return [];
  const out = [];
  let run = [];
  for (let k = 1; k <= n; k++) {
    const i = (s + k) % n;
    if (short[i]) run.push(i);
    else {
      if (run.length >= 4) out.push(fitCircle([...run.map((j) => r[j]), r[(run.at(-1) + 1) % n]]));
      run = [];
    }
  }
  return out.filter(([, , rad]) => rad > 1.2 && rad < 12);
}

// ======================================================================
// Dewan Tunku Canselor — brutalist raw concrete: heavy outward-sloping roof cap,
// egg-crate sun-breakers, round stair towers, entrance canopy with a glass pyramid.
// ======================================================================
function dewanTunkuCanselor(k) {
  const { ring, gMin, gMax } = k;
  const concrete = new THREE.Color(0xaaa69c), capC = new THREE.Color(0xb7b3a9), under = new THREE.Color(0x8d8a82);
  const top = gMax + 19, y0 = top - 6; // cap from y0 to top
  extrudeWalls(k.acc, ring, null, gMin - 0.8, gMax, y0, 1, concrete, concrete, { bands: false });
  flatRoof(k.acc, ring, null, y0, under);
  // the cap: an inverted, outward-leaning band
  const inner = k.rect(-0.8, -0.8), low = k.rect(0.6, 0.6), high = k.rect(2.4, 2.4);
  k.band(low, y0, high, top, capC);
  k.band(inner, y0, low, y0, under, [0, -1, 0]); // soffit
  k.cap(high, top, new THREE.Color(0x9d9990));

  // round towers detected in the footprint, rising just above the cap
  const towers = findTowers(ring);
  k.concrete = { y0, top, towers };
  for (const [cx, cz, r] of towers) {
    k.part(new THREE.CylinderGeometry(r, r, top + 1.5 - gMin + 1, 28), 0xa39f95, cx, (top + 1.5 + gMin - 1) / 2, cz).userData.tower = [[cx, cz, r]];
  }

  // south: entrance front — ground glazing, egg-crate grid, canopy with glass pyramid
  const S = k.side("S"), span = S.len * 0.88;
  k.on(S, new THREE.PlaneGeometry(span, 4.6), GLASS, 0, gMax + 2.3, 0.06, true);
  const ey0 = gMax + 5.4, ey1 = y0 - 0.3, cols = Math.floor(span / 2.1), rows = Math.max(2, Math.floor((ey1 - ey0) / 2.3));
  k.on(S, new THREE.PlaneGeometry(span, ey1 - ey0), GLASS, 0, (ey0 + ey1) / 2, 0.06, true);
  for (let c = 0; c <= cols; c++) k.on(S, new THREE.BoxGeometry(0.28, ey1 - ey0, 1.1), 0xb2aea4, -span / 2 + (span * c) / cols, (ey0 + ey1) / 2, 0.55);
  for (let r = 0; r <= rows; r++) k.on(S, new THREE.BoxGeometry(span, 0.24, 1.1), 0xb2aea4, 0, ey0 + ((ey1 - ey0) * r) / rows, 0.55);
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      const g = new THREE.BoxGeometry((span / cols) * 0.7, ((ey1 - ey0) / rows) * 0.75, 0.1);
      g.rotateY(0.62);
      k.on(S, g, 0xbcb8ae, -span / 2 + (span * (c + 0.5)) / cols, ey0 + ((ey1 - ey0) * (r + 0.5)) / rows, 0.5);
    }
  const cw = Math.min(16, S.len * 0.4), cd = 9;
  k.on(S, new THREE.BoxGeometry(cw, 1.3, cd), 0xb5b1a7, 0, gMax + 5.0, cd / 2);
  for (const s of [-1, 1]) for (const o of [1.8, cd - 0.9]) k.on(S, new THREE.CylinderGeometry(0.38, 0.38, 4.4, 12), 0xb5b1a7, s * (cw / 2 - 1.2), gMax + 2.2, o);
  const pyr = new THREE.ConeGeometry(cw * 0.3, 2.1, 4);
  pyr.rotateY(Math.PI / 4);
  k.on(S, pyr, 0x6f8b9b, 0, gMax + 5.65 + 1.05, cd / 2, true);
  k.label(S, textCanvas("DEWAN  TUNKU  CANSELOR", { fg: "#2f3236" }), cw * 0.82, 0, gMax + 5.0, cd + 0.02);
  k.label(S, shieldCanvas(), 2.6, 0, top - 3, 1.65, 0.29);
  // flag poles on the forecourt
  for (let i = 0; i < 6; i++) k.on(S, new THREE.CylinderGeometry(0.07, 0.09, 11, 6), 0xd9d9d9, -S.len / 2 + 1 + i * 1.6, gMax + 5.5, cd + 5).userData.plain = true;

  // north: long elevation on Lingkungan Budi — pilasters, first-floor concourse, blue lettering
  const N = k.side("N"), nspan = N.len * 0.9;
  k.on(N, new THREE.PlaneGeometry(nspan, y0 - gMax), GLASS, 0, (gMax + y0) / 2, 0.06, true);
  for (let s = -nspan / 2; s <= nspan / 2 + 0.01; s += 3.4) k.on(N, new THREE.BoxGeometry(0.7, y0 - gMax - 4.6, 0.9), 0xaeaaa0, s, (gMax + 4.6 + y0) / 2, 0.45);
  k.on(N, new THREE.BoxGeometry(nspan * 0.92, 0.7, 4.2), 0xb5b1a7, 0, gMax + 4.6, 2.1);
  k.on(N, new THREE.BoxGeometry(nspan * 0.92, 1.0, 0.25), 0xb5b1a7, 0, gMax + 5.45, 4.1);
  for (let s = -nspan * 0.44; s <= nspan * 0.44; s += 6) k.on(N, new THREE.CylinderGeometry(0.35, 0.35, 4.6, 10), 0xb5b1a7, s, gMax + 2.3, 3.7);
  k.label(N, textCanvas("DEWAN TUNKU CANSELOR", { fg: "#2c3f9e" }), Math.min(nspan * 0.55, 24), 2, top - 3, 1.75, 0.29);
  k.label(N, shieldCanvas(), 2.4, -Math.min(nspan * 0.55, 24) / 2 - 0.5, top - 3, 1.75, 0.29);
  k.b.top = top + 1.5;
}

// ======================================================================
// Perpustakaan Utama — white neo-classical block, central gabled bay with three
// tall arched windows and the crest, columned portico, arched top-floor windows,
// blue cornice (current livery; older photos show red).
// ======================================================================
function perpustakaanUtama(k) {
  const { ring, gMin, gMax } = k;
  const FH = 4.2, levels = 4, top = gMax + levels * FH + 0.4;
  const white = new THREE.Color(0xf3f3f0), blue = 0x2f5fb3;
  extrudeWalls(k.acc, ring, k.b.h, gMin - 0.8, gMax, top, levels, white, white, { bands: false });
  const corn = dilate(ring, 0.35);
  extrudeWalls(k.acc, corn, null, top - 1.1, top, top + 0.35, 1, new THREE.Color(blue), white, { bands: false });
  flatRoof(k.acc, corn, null, top + 0.35, new THREE.Color(0xc9c9c4));

  const F = k.edgeFacing("E"), bw = Math.min(F.len * 0.34, 15);
  // windows on every wall (skip the central bay on the front)
  for (const f of k.edges(3)) {
    const n = Math.floor((f.len - 2) / 3.4);
    for (let i = 0; i < n; i++) {
      const s = -((n - 1) * 3.4) / 2 + i * 3.4;
      const isFront = Math.hypot(f.c[0] - F.c[0], f.c[1] - F.c[1]) < 0.01;
      if (isFront && Math.abs(s) < bw / 2 + 1) continue;
      for (let fl = 0; fl < levels; fl++) {
        const kind = fl === levels - 1 ? "round" : "rect";
        const w = fl === 0 ? 1.7 : 1.5, h = fl === levels - 1 ? 2.7 : fl === 0 ? 2.5 : 2.1;
        k.on(f, windowGeo(w, h, kind), GLASS, s, gMax + fl * FH + 0.9, 0.05, true);
      }
    }
  }
  // central bay: projecting, taller, gable with crest, three tall arched windows
  const bayTop = top + 3.2, bd = 2.4;
  k.on(F, new THREE.BoxGeometry(bw, bayTop - (gMin - 0.8), bd), 0xf6f6f3, 0, (bayTop + gMin - 0.8) / 2, bd / 2);
  const tri = new THREE.Shape();
  tri.moveTo(-bw / 2 - 0.4, 0); tri.lineTo(bw / 2 + 0.4, 0); tri.lineTo(0, 4.2); tri.lineTo(-bw / 2 - 0.4, 0);
  const gable = new THREE.ExtrudeGeometry(tri, { depth: bd + 0.2, bevelEnabled: false });
  gable.translate(0, 0, -0.1);
  k.on(F, gable, 0xf6f6f3, 0, bayTop, 0);
  const slope = Math.atan2(4.2, bw / 2 + 0.4), sl = Math.hypot(4.2, bw / 2 + 0.4);
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(sl, 0.4, 0.35);
    g.rotateZ(-s * slope);
    k.on(F, g, blue, (s * (bw / 2 + 0.4)) / 2, bayTop + 2.1, bd + 0.15);
  }
  k.on(F, new THREE.BoxGeometry(bw + 0.4, 0.5, 0.3), blue, 0, bayTop, bd + 0.15);
  k.label(F, shieldCanvas(), 1.6, 0, bayTop + 1.5, bd + 0.12);
  for (const s of [-3.7, 0, 3.7]) {
    k.on(F, windowGeo(2.8, 11.5, "round"), GLASS, s, gMax + 4.9, bd + 0.03, true);
    for (let y = gMax + 6.5; y < gMax + 15; y += 1.7) k.on(F, new THREE.BoxGeometry(2.8, 0.1, 0.08), 0xf6f6f3, s, y, bd + 0.06);
  }
  // portico
  const pw = bw + 3, pd = 5.5;
  k.on(F, new THREE.BoxGeometry(pw, 0.8, pd), 0xf6f6f3, 0, gMax + 4.4, bd + pd / 2);
  k.on(F, new THREE.BoxGeometry(pw + 0.1, 0.45, 0.12), blue, 0, gMax + 4.4, bd + pd + 0.02);
  for (const s of [-pw / 2 + 0.8, -pw / 6, pw / 6, pw / 2 - 0.8]) k.on(F, new THREE.CylinderGeometry(0.42, 0.46, 4.0, 14), 0xf6f6f3, s, gMax + 2.0, bd + pd - 0.7);
  // names on the cornice, left and right wings
  const wing = (F.len - bw) / 2;
  k.label(F, textCanvas("PERPUSTAKAAN", { fg: "#ffffff" }), Math.min(9, wing * 0.75), -(bw / 2 + wing / 2), top - 0.4, 0.4);
  k.label(F, textCanvas("LIBRARY", { fg: "#ffffff" }), Math.min(5.5, wing * 0.5), bw / 2 + wing / 2, top - 0.4, 0.4);
  // "I ♥ UM" letters by the entrance
  const love = document.createElement("canvas");
  love.width = 512; love.height = 160;
  const g = love.getContext("2d");
  g.font = "900 130px 'DM Sans', Arial, sans-serif"; g.textBaseline = "middle"; g.textAlign = "center";
  g.fillStyle = "#ffffff"; g.fillText("I", 70, 86);
  g.fillStyle = "#d8262f"; g.fillText("♥", 210, 90);
  g.fillStyle = "#1f3a8a"; g.fillText("UM", 390, 86);
  k.label(F, love, 4.5, pw / 2 + 4, gMax + 0.75, bd + pd + 3, 0, true);
  // small rooftop pavilion
  k.part(new THREE.BoxGeometry(8, 3, 6), 0xf3f3f0, k.box.c[0], top + 1.8, k.box.c[1], F.ry);
  k.part(new THREE.BoxGeometry(8.3, 0.6, 6.3), blue, k.box.c[0], top + 3.3, k.box.c[1], F.ry);
  k.b.top = bayTop + 4.2;
}

// ======================================================================
// Masjid Ar-Rahman — white walls with pointed-arch windows, maroon lower roof,
// charcoal raised deck, gold onion dome + four small domed kiosks, a taller front
// block with three pointed arches and a gold calligraphy panel, slim minaret.
// ======================================================================
function masjidArRahman(k) {
  const { ring, gMin, gMax, box } = k;
  const white = new THREE.Color(0xf1f1ee), wallTop = gMax + 6.5;
  extrudeWalls(k.acc, ring, k.b.h, gMin - 0.8, gMax, wallTop, 1, white, white, { bands: false });
  flatRoof(k.acc, ring, k.b.h, wallTop, new THREE.Color(0xe0ddd6));
  for (const f of k.edges(3.5)) {
    const n = Math.floor((f.len - 1.5) / 4.2);
    for (let i = 0; i < n; i++) k.on(f, windowGeo(1.7, 3.6, "pointed"), 0x3c6a5e, -((n - 1) * 4.2) / 2 + i * 4.2, gMax + 1.1, 0.05, true);
  }
  // the front block sits at the end of the long axis that faces north (towards the road loop)
  const fromFront = box.u[1] < 0 ? 1 : -1; // +1 if the +u end is the northern one
  const F = { n: [box.u[0] * fromFront, box.u[1] * fromFront] };
  const fd = box.L * 0.2; // front block depth
  const hallShift = -fromFront * fd / 2, hallL = 1 - fd / box.L; // hall = rest of the box
  // maroon skirt roof rising to a charcoal deck
  const yR = wallTop + 0.1;
  const r0 = k.rect(0.6, 0.6, hallShift, hallL), r1 = k.rect(0, 0, hallShift, hallL * 0.56, 0.56);
  k.acc.surf = layer("rooftile");
  k.band(r0, yR, r1, yR + 2.4, new THREE.Color(0x8e2f2c));
  const r2 = k.rect(0, 0, hallShift, hallL * 0.48, 0.48);
  k.acc.surf = layer("metal");
  k.band(r1, yR + 2.4, r2, yR + 3.6, new THREE.Color(0x3b3d42));
  k.cap(r2, yR + 3.6, new THREE.Color(0x46484d));
  k.acc.surf = layer("plaster");
  k.cap(r0, yR, new THREE.Color(0xe0ddd6), -1); // eave soffit
  const deckY = yR + 3.6, hc = [box.c[0] + box.u[0] * hallShift, box.c[1] + box.u[1] * hallShift];
  // central drum + gold onion dome + finial
  const rd = Math.min(box.W * 0.13, 4.5);
  k.part(new THREE.CylinderGeometry(rd, rd, 2.6, 8), 0xf4f4f1, hc[0], deckY + 1.3, hc[1]);
  k.part(onionGeo(rd * 1.05, rd * 2.3), GOLD, hc[0], deckY + 2.6, hc[1]);
  k.part(new THREE.CylinderGeometry(0.06, 0.12, 2, 6), GOLD, hc[0], deckY + 2.6 + rd * 2.3 + 0.9, hc[1]);
  // four small domed kiosks on the deck corners
  for (const [x, z] of k.rect(-1.2, -1.2, hallShift, hallL * 0.48, 0.48)) {
    for (const [dx, dz] of [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]]) k.part(new THREE.BoxGeometry(0.18, 2, 0.18), 0xf4f4f1, x + dx, deckY + 1, z + dz);
    k.part(new THREE.BoxGeometry(1.7, 0.25, 1.7), 0xf4f4f1, x, deckY + 2.1, z);
    k.part(onionGeo(0.9, 2.0), GOLD, x, deckY + 2.2, z);
  }
  // front block: taller, three tall pointed arches, gold panel, glass canopy
  const fw = box.W * 0.7, fh = gMax + 10.5;
  const fc = [box.c[0] + box.u[0] * fromFront * (box.L / 2 - fd / 2), box.c[1] + box.u[1] * fromFront * (box.L / 2 - fd / 2)];
  const front = new Face([fc[0] + F.n[0] * (fd / 2), fc[1] + F.n[1] * (fd / 2)], F.n, fw);
  k.on(front, new THREE.BoxGeometry(fw, fh - (gMin - 0.8), fd + 0.4), 0xe9e9e6, 0, (fh + gMin - 0.8) / 2, -fd / 2);
  k.on(front, new THREE.BoxGeometry(fw + 0.4, 0.5, fd + 0.8), 0xd6d6d2, 0, fh + 0.2, -fd / 2);
  for (const s of [-fw * 0.26, 0, fw * 0.26]) k.on(front, windowGeo(Math.min(2.4, fw * 0.17), 6.2, "pointed"), 0x2e3f3a, s, gMax + 3.6, 0.22, true);
  const panel = textCanvas("مسجد الرحمن", { fg: "#2a1d05", bg: "#c9a23a", weight: 700, font: "'Amiri', 'Traditional Arabic', 'Arial', serif", w: 640, h: 200 });
  k.label(front, panel, Math.min(4.2, fw * 0.4), 0, gMax + 9.4, 0.23);
  k.on(front, new THREE.BoxGeometry(fw * 0.85, 0.12, 2.6), 0x9fc7c0, 0, gMax + 3.2, 1.3, true);
  // slim minaret beside the front block
  const [mx, mz] = front.at(fw / 2 + 3.5, -fd * 0.3);
  const mb = k.terrain.heightAt(mx, mz);
  k.part(new THREE.CylinderGeometry(0.9, 1.1, 22, 8), 0xe9e9e6, mx, mb + 11, mz);
  k.part(new THREE.CylinderGeometry(1.5, 1.2, 0.6, 8), 0xdcdcd8, mx, mb + 17, mz);
  k.part(new THREE.CylinderGeometry(0.7, 0.8, 4, 8), 0xe9e9e6, mx, mb + 24, mz);
  k.part(onionGeo(0.85, 2.2), GOLD, mx, mb + 26, mz);
  k.colliders.push({ x: mx, z: mz, r: 1.2 });
  k.b.top = deckY + 2.6 + rd * 2.3;
}

// ======================================================================
// Musolla Al-Jami'ah (Surau API) — two storeys, big grid windows upstairs,
// lime-green fascia with the name, small mint-green onion dome.
// ======================================================================
function musollaApium(k) {
  const { ring, gMin, gMax, box } = k;
  const top = gMax + 8.4, white = new THREE.Color(0xf2f2ef);
  extrudeWalls(k.acc, ring, k.b.h, gMin - 0.8, gMax, top, 1, white, white, { bands: false });
  const band = dilate(ring, 0.3);
  extrudeWalls(k.acc, band, null, top - 1.7, top, top + 0.2, 1, new THREE.Color(0x9dc43c), white, { bands: false });
  flatRoof(k.acc, band, null, top + 0.2, new THREE.Color(0xbdbdb8));
  for (const f of k.edges(3)) {
    const n = Math.max(1, Math.floor((f.len - 1) / 3.8));
    for (let i = 0; i < n; i++) {
      const s = -((n - 1) * 3.8) / 2 + i * 3.8;
      k.on(f, windowGeo(3.0, 2.3), GLASS, s, gMax + 4.6, 0.05, true);
      k.on(f, new THREE.BoxGeometry(0.1, 2.3, 0.08), 0xf2f2ef, s, gMax + 5.75, 0.09);
      k.on(f, new THREE.BoxGeometry(3.0, 0.1, 0.08), 0xf2f2ef, s, gMax + 5.3, 0.09);
      k.on(f, windowGeo(2.2, 2.6), 0x3a4148, s, gMax + 0.2, 0.05, true);
    }
  }
  const F = k.side("S");
  k.label(F, textCanvas("MUSOLLA AL-JAMI'AH", { fg: "#1e4d27" }), Math.min(F.len * 0.85, 10), 0, top - 0.75, 0.33);
  k.on(F, new THREE.BoxGeometry(Math.min(6, F.len * 0.5), 0.3, 3), 0x3e8f55, 0, gMax + 3.5, 1.5);
  for (const s of [-1, 1]) k.on(F, new THREE.BoxGeometry(0.2, 3.5, 0.2), 0xdddddd, s * Math.min(2.8, F.len * 0.23), gMax + 1.75, 2.9);
  k.part(new THREE.CylinderGeometry(1.7, 1.7, 1.3, 16), 0xf2f2ef, box.c[0], top + 0.85, box.c[1]);
  k.part(onionGeo(2.0, 3.8), 0x86c5a0, box.c[0], top + 1.5, box.c[1]);
  k.part(new THREE.CylinderGeometry(0.05, 0.1, 1.4, 6), GOLD, box.c[0], top + 6, box.c[1]);
  k.b.top = top + 5.3;
}
