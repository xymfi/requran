// Low-poly vegetation, instanced per 200 m tile so frustum culling works:
// rain trees (the broad umbrella trees in the reference), palms, conifers, shrubs.
// Placement uses the painted campus map as a mask: only on green pixels,
// never on roads, paths, buildings, water, car parks or sports pitches.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { attribute, hash, instanceIndex, positionLocal, sin, cos, time, vec3, float } from "three/tsl";
import { QUALITY } from "../config.js";
import { hash as h1, pointInPoly, pointInRing } from "./geo.js";

const TILE = 200;
const LIMIT = QUALITY === "low" ? 5000 : 14000;

export function buildVegetation(world, terrain, map, clear = []) {
  const species = makeSpecies();
  const mask = new Mask(map);
  const pitches = world.green.filter((g) => g.k === "pitch");
  const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
  const okAt = (x, z, r = 2.2) =>
    mask.green(x, z) && mask.green(x + r, z) && mask.green(x - r, z) && mask.green(x, z + r) && mask.green(x, z - r) &&
    !pitches.some((p) => pointInPoly(x, z, p)) && !clear.some((f) => f(x, z));

  const items = []; // [species, x, z, scale, rot]
  let seed = 1;
  const rnd = () => h1(seed++);

  // 1. scatter on green areas: dense in forest, sparse on lawns
  const CELL = 7;
  for (let z = terrain.z0 + 8; z < terrain.z0 + terrain.depth - 8; z += CELL)
    for (let x = terrain.x0 + 8; x < terrain.x0 + terrain.width - 8; x += CELL) {
      const px = x + (rnd() - 0.5) * CELL, pz = z + (rnd() - 0.5) * CELL;
      const kind = mask.kind(px, pz);
      if (!kind) continue;
      const campus = inCampus(px, pz);
      const p = kind === "forest" ? 0.55 : !campus ? 0.12 : kind === "park" ? 0.05 : 0.035;
      if (rnd() > p || !okAt(px, pz, kind === "forest" ? 1.2 : 2.5)) continue;
      const r = rnd();
      const sp = kind === "forest" ? (r < 0.55 ? "rain" : r < 0.72 ? "pine" : "bush") : r < 0.45 ? "rain" : r < 0.7 ? "palm" : "bush";
      items.push([sp, px, pz, 0.8 + rnd() * 0.5, rnd() * Math.PI * 2]);
    }

  // 2. avenue trees along campus roads (alternating palms and rain trees per road)
  for (const r of world.roads) {
    if (r.elevated || r.b || r.w < 5 || /^(motorway|trunk)/.test(r.k)) continue;
    const palmRoad = h1(r.p.length * 31 + Math.round(r.p[0][0])) < 0.4;
    let acc = 0;
    for (let i = 1; i < r.p.length; i++) {
      const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i];
      const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let s = (14 - acc) % 14; s < len; s += 14) {
        const x = ax + dx * s, z = az + dz * s;
        if (!inCampus(x, z)) continue;
        for (const sd of [-1, 1]) {
          const off = r.w / 2 + 3.2, tx = x + dz * sd * off, tz = z - dx * sd * off;
          if (rnd() < 0.25 || !okAt(tx, tz, 1.6)) continue;
          items.push([palmRoad ? "palm" : "rain", tx, tz, 0.85 + rnd() * 0.3, rnd() * Math.PI * 2]);
        }
      }
      acc = (acc + len) % 14;
    }
  }

  // 3. palms ringing the lakes
  for (const w of world.water) {
    const ring = w.p;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, bz - az);
      for (let s = 0; s < len; s += 15) {
        const x = ax + ((bx - ax) * s) / len, z = az + ((bz - az) * s) / len;
        // a few metres off the shore, on whichever side is land
        const nx = (bz - az) / len, nz = -(bx - ax) / len;
        for (const sd of [1, -1]) {
          const tx = x + nx * 6 * sd, tz = z + nz * 6 * sd;
          if (!pointInPoly(tx, tz, w) && okAt(tx, tz, 1.5) && rnd() < 0.4) items.push(["palm", tx, tz, 0.9 + rnd() * 0.3, rnd() * 6.3]);
        }
      }
    }
  }

  // thin out to the quality budget (keep the curated avenue/lake trees first)
  let list = items;
  if (list.length > LIMIT) {
    const keepEvery = list.length / LIMIT;
    list = list.filter((_, i) => h1(i * 7 + 3) * keepEvery < 1);
  }

  // build per-tile instanced meshes
  const tiles = new Map();
  const trunks = [];
  for (const [sp, x, z, s, rot] of list) {
    const k = Math.floor(x / TILE) + "," + Math.floor(z / TILE) + "," + sp;
    if (!tiles.has(k)) tiles.set(k, []);
    tiles.get(k).push([x, terrain.heightAt(x, z) - 0.1, z, s, rot]);
    if (sp !== "bush") trunks.push({ x, z, r: (sp === "palm" ? 0.3 : 0.45) * s });
  }
  const group = new THREE.Group();
  group.name = "vegetation";
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  for (const [k, arr] of tiles) {
    const sp = species[k.split(",")[2]];
    const mesh = new THREE.InstancedMesh(sp.geometry, sp.material, arr.length);
    arr.forEach(([x, y, z, s, rot], i) => {
      q.setFromAxisAngle(up, rot);
      m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s * (0.9 + h1(i) * 0.25), s));
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, c.setScalar(0.85 + h1(i + 99) * 0.3));
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = QUALITY !== "low"; // tree shadows are the biggest cost on phones
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group, trunks, count: list.length };
}

// ---------- species ----------
function makeSpecies() {
  const out = {};
  const material = (amp) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
    // gentle wind sway, stronger towards the top (per-vertex "sway" 0..1), phase per instance
    const ph = hash(instanceIndex).mul(6.28);
    const w = attribute("sway", "float").mul(float(amp));
    m.positionNode = positionLocal.add(vec3(sin(time.mul(1.3).add(ph)), 0, cos(time.mul(0.9).add(ph.mul(1.7)))).mul(w));
    return m;
  };
  const geo = (parts) => {
    const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
    // sway weight from height
    const pos = g.attributes.position, sway = new Float32Array(pos.count);
    let top = 0;
    for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getY(i));
    for (let i = 0; i < pos.count; i++) sway[i] = Math.pow(Math.max(0, pos.getY(i)) / top, 2);
    g.setAttribute("sway", new THREE.BufferAttribute(sway, 1));
    g.computeVertexNormals();
    return g;
  };
  const paint = (g, hex, jitter = 0.06, seed = 0) => {
    const c = new THREE.Color(hex), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const j = 1 + (h1(seed * 1000 + Math.floor(i / 3)) - 0.5) * jitter * 2;
      col[i * 3] = c.r * j; col[i * 3 + 1] = c.g * j; col[i * 3 + 2] = c.b * j;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  };
  const T = (g, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    g.scale(sx, sy, sz);
    g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz);
    g.translate(x, y, z);
    return g;
  };

  // rain tree: short trunk, spreading branches, flat broad canopy clusters
  {
    const p = [];
    p.push(paint(T(new THREE.CylinderGeometry(0.22, 0.42, 3.6, 6), 0, 1.8, 0), 0x6b4f3a));
    for (const [a, l] of [[0.5, 0], [-0.6, 2.1], [0.4, 4.2]]) p.push(paint(T(new THREE.CylinderGeometry(0.1, 0.18, 2.4, 5), 0, 0, 0, 0, l, a).translate(0, 4.2, 0), 0x6b4f3a));
    const greens = [0x4f8a3a, 0x5e9a43, 0x6aa84c, 0x578f3f];
    [[0, 5.6, 0, 2.6], [1.9, 5.1, 0.6, 2.0], [-1.7, 5.0, -0.5, 2.1], [0.4, 5.2, -1.9, 1.9], [-0.6, 5.3, 1.8, 1.8]].forEach(([x, y, z, r], i) =>
      p.push(paint(T(new THREE.IcosahedronGeometry(r, 0), x, y, z, 0, i, 0, 1, 0.5, 1), greens[i % 4], 0.08, i + 1)),
    );
    out.rain = { name: "rain", geometry: geo(p), material: material(0.12) };
  }
  // palm: one smoothly curved trunk, tapered drooping fronds
  {
    const p = [];
    const H = 7.5, bend = 0.012;
    const trunk = new THREE.CylinderGeometry(0.15, 0.22, H, 6, 5);
    trunk.translate(0, H / 2, 0);
    const tp = trunk.attributes.position;
    for (let i = 0; i < tp.count; i++) tp.setX(i, tp.getX(i) + bend * tp.getY(i) ** 2);
    p.push(paint(trunk, 0x86704f, 0.08));
    const tx = bend * H * H;
    for (let i = 0; i < 9; i++) {
      const f = new THREE.ConeGeometry(0.42, 3.4, 4, 1);
      f.rotateX(Math.PI / 2); // tip along +z
      f.scale(1, 0.25, 1);
      f.translate(0, 0, 1.7);
      f.rotateX(0.45 + (i % 3) * 0.18); // droop
      f.rotateY((i / 9) * Math.PI * 2 + (i % 2) * 0.2);
      f.translate(tx, H + 0.05, 0);
      p.push(paint(f, i % 2 ? 0x5f9a3c : 0x6fae46, 0.06, i));
    }
    p.push(paint(T(new THREE.IcosahedronGeometry(0.32, 0), tx, H - 0.25, 0), 0x7a6a2a));
    out.palm = { name: "palm", geometry: geo(p), material: material(0.18) };
  }
  // conifer: stacked cones
  {
    const p = [paint(T(new THREE.CylinderGeometry(0.15, 0.25, 2, 5), 0, 1, 0), 0x5e4634)];
    [[2.2, 2.4, 2.6], [1.7, 2.1, 4.1], [1.1, 1.8, 5.4]].forEach(([r, h, y], i) => p.push(paint(T(new THREE.ConeGeometry(r, h, 7), 0, y, 0, 0, i), 0x3f7a3a, 0.07, i)));
    out.pine = { name: "pine", geometry: geo(p), material: material(0.08) };
  }
  // shrub: a clump of small blobs
  {
    const p = [];
    [[0, 0.55, 0, 0.8], [0.7, 0.45, 0.3, 0.6], [-0.6, 0.4, -0.2, 0.65]].forEach(([x, y, z, r], i) =>
      p.push(paint(T(new THREE.IcosahedronGeometry(r, 0), x, y, z, 0, i, 0, 1, 0.8, 1), i % 2 ? 0x5f9a45 : 0x6aa64a, 0.08, i)),
    );
    out.bush = { name: "bush", geometry: geo(p), material: material(0.04) };
  }
  return out;
}

// ---------- placement mask from the painted campus map ----------
class Mask {
  constructor({ canvas, pxPerMetre, x0, z0 }) {
    this.k = pxPerMetre;
    this.x0 = x0;
    this.z0 = z0;
    this.w = canvas.width;
    this.h = canvas.height;
    this.d = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, this.w, this.h).data;
  }
  px(x, z) {
    const i = Math.floor((x - this.x0) * this.k), j = Math.floor((z - this.z0) * this.k);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return null;
    const o = (j * this.w + i) * 4;
    return [this.d[o], this.d[o + 1], this.d[o + 2]];
  }
  green(x, z) {
    const p = this.px(x, z);
    return !!p && p[1] > p[0] + 18 && p[1] > p[2] + 25;
  }
  kind(x, z) {
    const p = this.px(x, z);
    if (!p || !(p[1] > p[0] + 18 && p[1] > p[2] + 25)) return null;
    return p[1] < 138 ? "forest" : p[1] > 178 ? "park" : "grass";
  }
}
