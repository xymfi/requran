// Where the plants stand (UPGRADE-PLAN.md Phase C; shapes in plants.js): forest, lawn groups,
// avenues, rows along paths, the lake and stream banks, and the beds at the foot of the
// buildings. Placement uses the painted campus map as a mask: only on green pixels,
// never on roads, paths, buildings, water, car parks or sports pitches.
//
// Tiles show the full crowns near the camera and a simple version further off; small plants
// are hidden in the distance. On the high tier a near layer adds leaf cards and grass tufts
// round the camera. URL switches: ?leaves=0, ?tufts=0, ?beds=0.
import * as THREE from "three/webgpu";
import { QUALITY } from "../config.js";
import { hash as h1, random, pointInPoly, pointInRing, bbox, area2 } from "./geo.js";
import { makePlants, plantMaterial, cardMaterial, leafTexture, tuftGeometry, tuftMaterial } from "./plants.js";
import { RoadGrid, groundRoads } from "./roadgrid.js";

const qs = new URLSearchParams(location.search), on = (k) => qs.get(k) !== "0";
const LOW = QUALITY === "low";
const TILE = 100;
const LIMIT = LOW ? 7000 : 17000; // trees; the campus comes first, the hills outside are thinned
const NEAR = LOW ? 45 : 110; // m from a tile for the full crowns
const SMALL = LOW ? 70 : 150; // m from a tile for shrubs
const LEAVES = !LOW && on("leaves"), TUFTS = !LOW && on("tufts"), BEDS = on("beds");
const LEAF_REACH = 75, SHRUB_REACH = 32, TUFT_REACH = 26, TUFT_STEP = 1.05;

export function buildVegetation(world, terrain, map, clear = [], groundTex = null) {
  const plants = makePlants(LEAVES);
  const mask = new Mask(map);
  const boxed = (g) => ({ g, b: bbox(g.p) });
  const pitches = world.green.filter((g) => g.k === "pitch").map(boxed);
  const inBox = (x, z, b) => x > b[0] && x < b[2] && z > b[1] && z < b[3];
  const onPitch = (x, z) => pitches.some(({ g, b }) => inBox(x, z, b) && pointInPoly(x, z, g));
  const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
  const isClear = (x, z) => !clear.some((f) => f(x, z));
  const okAt = (x, z, r = 2.2) =>
    mask.green(x, z) && mask.green(x + r, z) && mask.green(x - r, z) && mask.green(x, z + r) && mask.green(x, z - r) &&
    !onPitch(x, z) && isClear(x, z);
  // crowns may hang over roads, but not into walls or flyovers
  const RING = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
  const crownFits = (x, z, r) => RING.every(([c, s]) => !mask.solid(x + c * r, z + s * r));

  const trees = [], far = [], shrubs = []; // [name, x, z, size, turn]
  const rnd = random(20261224);
  const taken = new Map(); // no two trunks closer than a few metres
  const free = (x, z, r) => {
    const i = Math.floor(x / 8), j = Math.floor(z / 8);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const [px, pz, pr] of taken.get(a * 9973 + b) || []) if (Math.hypot(px - x, pz - z) < Math.max(r, pr)) return false;
    return true;
  };
  const tree = (name, x, z, size, space, list = trees) => {
    const s = plants[name], fit = [1, 0.8, 0.62].find((k) => crownFits(x, z, s.crown * size * k * 0.95));
    if (!fit || !free(x, z, space)) return false;
    const key = Math.floor(x / 8) * 9973 + Math.floor(z / 8);
    if (!taken.has(key)) taken.set(key, []);
    taken.get(key).push([x, z, space]);
    list.push([name, x, z, size * fit, rnd() * Math.PI * 2]);
    return true;
  };

  // 1. avenues: big shade trees whose crowns meet over the campus roads; some roads get palms
  for (const r of world.roads) {
    if (r.elevated || r.b || r.u || r.w < 5 || /^(motorway|trunk)/.test(r.k)) continue;
    const pick = random(r.p.length * 31 + Math.round(r.p[0][0]))(), name = pick < 0.14 ? "royal" : pick < 0.36 ? "tall" : "rain";
    const step = name === "rain" ? 11.5 : 9;
    along(r.p, step, (x, z, dx, dz) => {
      if (!inCampus(x, z)) return;
      for (const sd of [-1, 1]) {
        const off = r.w / 2 + 2.9 + rnd() * 0.8, tx = x + dz * sd * off + dx * (rnd() - 0.5) * 3, tz = z - dx * sd * off + dz * (rnd() - 0.5) * 3;
        if (rnd() < (LOW ? 0.4 : 0.14) || !okAt(tx, tz, 1.5)) continue;
        tree(name, tx, tz, 0.85 + rnd() * 0.3, 5.5);
      }
    });
  }
  // 2. rows of tall trees along the longer footpaths
  for (const p of world.paths) {
    const len = p.p.reduce((a, q, i) => a + (i ? Math.hypot(q[0] - p.p[i - 1][0], q[1] - p.p[i - 1][1]) : 0), 0);
    if (len < 35 || random(Math.round(p.p[0][0] * 7 + p.p[0][1]))() > 0.5) continue;
    along(p.p, 8.5, (x, z, dx, dz) => {
      if (!inCampus(x, z)) return;
      for (const sd of [-1, 1]) {
        const off = p.w / 2 + 1.9, tx = x + dz * sd * off, tz = z - dx * sd * off;
        if (rnd() < (LOW ? 0.5 : 0.2) || !okAt(tx, tz, 1.1)) continue;
        tree("tall", tx, tz, 0.75 + rnd() * 0.3, 5);
      }
    });
  }
  // 3. the lake shore: coconut palms, bamboo and shade trees; bamboo and forest along streams
  for (const w of world.water)
    along([...w.p, w.p[0]], 8, (x, z, dx, dz) => {
      for (const sd of [1, -1]) {
        const off = 4 + rnd() * 4, tx = x + dz * sd * off, tz = z - dx * sd * off, k = rnd();
        if (k > 0.72 || pointInPoly(tx, tz, w) || !okAt(tx, tz, 1.5)) continue;
        tree(k < 0.34 ? "coconut" : k < 0.52 ? "bamboo" : "rain", tx, tz, 0.8 + rnd() * 0.35, k < 0.34 ? 3 : 5.5);
      }
    });
  for (const s of world.streams)
    along(s.p, 9, (x, z, dx, dz) => {
      if (!inCampus(x, z)) return;
      for (const sd of [1, -1]) {
        const off = Math.max(1.6, s.w) / 2 + 3 + rnd() * 3, tx = x + dz * sd * off, tz = z - dx * sd * off, k = rnd();
        if (k > 0.6 || !okAt(tx, tz, 1.4)) continue;
        tree(k < 0.3 ? "bamboo" : k < 0.45 ? "rain" : "jungle", tx, tz, 0.75 + rnd() * 0.35, 5);
      }
    });

  // 4. scatter on green areas: closed canopy in the forest, groups of trees on the lawns
  const CELL = 6.5;
  for (let z = terrain.z0 + 8; z < terrain.z0 + terrain.depth - 8; z += CELL)
    for (let x = terrain.x0 + 8; x < terrain.x0 + terrain.width - 8; x += CELL) {
      const px = x + (rnd() - 0.5) * CELL, pz = z + (rnd() - 0.5) * CELL, k = rnd(), r = rnd(), s = rnd();
      const kind = mask.kind(px, pz);
      if (!kind) continue;
      const campus = inCampus(px, pz), clump = lump(px, pz, 38);
      const p = kind === "forest" ? 0.8 : !campus ? 0.1 + 0.3 * clump : clump > 0.5 ? 0.42 : 0.05;
      if (k > p || !okAt(px, pz, kind === "forest" ? 1.2 : 2.2)) continue;
      const list = campus ? trees : far;
      if (kind === "forest" || !campus) tree(r < 0.84 ? "jungle" : r < 0.95 ? "rain" : "bamboo", px, pz, 0.8 + s * 0.5, 4.2, list);
      else if (r < 0.2) shrubs.push(["bush", px, pz, 0.8 + s * 0.7, r * 31]);
      else tree(r < 0.62 ? "rain" : r < 0.8 ? "tall" : r < 0.9 ? "coconut" : "jungle", px, pz, 0.75 + s * 0.4, 6, list);
    }

  // 5. beds and hedges along the foot of the campus buildings, palms at their corners
  if (BEDS)
    world.buildings.forEach((b, bi) => {
      if (!inCampus(...b.p[0]) || b.top === -Infinity) return;
      const out = area2(b.p) > 0 ? 1 : -1, style = h1(bi * 13 + 5);
      const main = style < 0.45 ? "hedge" : style < 0.7 ? "ixora" : style < 0.86 ? "cordyline" : "bush";
      for (let i = 0; i < b.p.length; i++) {
        const [ax, az] = b.p[i], [bx, bz] = b.p[(i + 1) % b.p.length], L = Math.hypot(bx - ax, bz - az);
        if (L < 5) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L, nx = dz * out, nz = -dx * out;
        if (h1(bi * 97 + i) < 0.8) {
          const n = Math.floor((L - 1.5) / 2), gap = Math.floor(h1(bi * 7 + i) * n), kind = h1(bi * 31 + i) < 0.7 ? main : "cordyline";
          for (let k = 0; k < n; k++) {
            if (Math.abs(k - gap) < 1 || (LOW && k % 2)) continue; // a way through to the door
            const t = L / 2 + (k - (n - 1) / 2) * 2, x = ax + dx * t + nx * 1.35, z = az + dz * t + nz * 1.35;
            if (!mask.green(x + nx * 0.5, z + nz * 0.5) || !mask.green(x + nx + dx, z + nz + dz) || !mask.green(x + nx - dx, z + nz - dz) || !isClear(x, z)) continue;
            shrubs.push([kind, x, z, kind === "bush" ? 0.85 + rnd() * 0.3 : 1, Math.atan2(-dz, dx) + (kind !== "hedge" && rnd() < 0.5 ? Math.PI : 0)]);
          }
        }
        if (h1(bi * 53 + i) < 0.3) {
          const x = ax + (nx - dx) * 1.5, z = az + (nz - dz) * 1.5;
          if (okAt(x, z, 0.8) && !mask.solid(x, z)) tree("areca", x, z, 0.9 + rnd() * 0.4, 2);
        }
      }
    });

  // the paint mask is coarse (1.5 m a pixel): drop the few that still touch a road, path or wall
  const ways = [groundRoads(world), new RoadGrid(world.paths.filter((p) => !p.u))], walls = world.buildings.map((b) => ({ r: b.p, b: bbox(b.p) }));
  const offWays = ([, x, z]) => !ways.some((g) => g.on(x, z, null, 0.3)) && !walls.some(({ r, b }) => inBox(x, z, b) && pointInRing(x, z, r));
  for (const l of [trees, shrubs]) l.splice(0, l.length, ...l.filter(offWays));

  // the budget: everything on campus, then as many trees outside as fit
  const room = Math.max(0, LIMIT - trees.length), every = far.length / Math.max(1, room);
  const list = [...trees, ...(every > 1 ? far.filter((_, i) => h1(i * 7 + 3) * every < 1) : far)];

  // ---------- instances ----------
  const group = new THREE.Group();
  group.name = "vegetation";
  const mats = {};
  const matFor = (s) => (mats[`${s.sway}|${!!s.canopy}|${!!s.open}`] ||= plantMaterial(s));
  const items = [...list, ...shrubs].map(([name, x, z, size, rot], i) => ({ name, small: plants[name].small, x, z, a: [x, terrain.heightAt(x, z) - 0.08, z, rot], b: [size, 0.9 + h1(i) * 0.25, 0.82 + h1(i + 99) * 0.36, h1(i * 3 + 7)] }));
  const instanced = (geo, iA, iB, n) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(geo.index);
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    g.setAttribute("iA", iA);
    g.setAttribute("iB", iB);
    g.instanceCount = n;
    return g;
  };
  const layer = (geo, mat, cap) => {
    const iA = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4), iB = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const mesh = new THREE.Mesh(instanced(geo, iA, iB, 0), mat);
    mesh.frustumCulled = false; // the lists hold only what is in view
    mesh.visible = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return { mesh, iA, iB, cap, n: 0 };
  };
  const flush = (l) => {
    l.mesh.geometry.instanceCount = l.n;
    l.mesh.visible = l.n > 0;
    // whole lists: partial uploads (addUpdateRange) left stale plants on WebGPU in three 0.187
    if (l.n) l.iA.needsUpdate = l.iB.needsUpdate = true;
  };
  // One draw call per plant and level of detail for the whole map: each keeps a list of the
  // tiles in view, refilled only when that set changes. A mesh per tile and plant needed almost
  // twice the draw calls and was clearly slower.
  const kinds = [];
  for (const name of new Set(items.map((it) => it.name))) {
    const s = plants[name], mine = items.filter((it) => it.name === name), byTile = new Map();
    for (const it of mine) {
      const k = `${Math.floor(it.x / TILE)},${Math.floor(it.z / TILE)}`;
      if (!byTile.has(k)) byTile.set(k, []);
      byTile.get(k).push(it);
    }
    const tiles = [...byTile.values()].map((arr) => {
      const t = { box: new THREE.Box3(), a: new Float32Array(arr.length * 4), b: new Float32Array(arr.length * 4), n: arr.length, state: 0 };
      const r = s.small ? 2 : 7, h = s.small ? 5 : 18;
      arr.forEach((it, i) => {
        t.a.set(it.a, i * 4);
        t.b.set(it.b, i * 4);
        Object.assign(it, { t, i });
        t.box.expandByPoint(new THREE.Vector3(it.a[0] - r, it.a[1] - 1, it.a[2] - r)).expandByPoint(new THREE.Vector3(it.a[0] + r, it.a[1] + h, it.a[2] + r));
      });
      return t;
    });
    const near = layer(s.near, matFor(s), mine.length), farther = s.far ? layer(s.far, matFor(s), mine.length) : null;
    // only the near trees reach into the shadow map; tree shadows are the biggest cost on phones
    near.mesh.castShadow = !LOW && !s.bed;
    kinds.push({ name, small: s.small, tiles, near, far: farther, dirty: true });
  }
  const fill = (l, tiles, state) => {
    l.n = 0;
    for (const t of tiles) if (t.state === state) { l.iA.array.set(t.a, l.n * 4); l.iB.array.set(t.b, l.n * 4); l.n += t.n; }
    flush(l);
  };

  // ---------- the near layer (high tier): leaf cards and grass round the camera ----------
  const layers = [];
  const put = (l, a, b) => { if (l.n < l.cap) { l.iA.array.set(a, l.n * 4); l.iB.array.set(b, l.n * 4); l.n++; } };
  const cells = new Map(), CK = 32, cellOf = (x, z) => Math.floor(x / CK) * 9973 + Math.floor(z / CK);
  if (LEAVES) {
    const maps = { broad: leafTexture("broad"), narrow: leafTexture("narrow") };
    for (const [name, s] of Object.entries(plants)) {
      if (!s.cards) continue;
      const reach = s.small ? SHRUB_REACH : LEAF_REACH;
      layers.push({ name, reach, ...layer(s.cards, cardMaterial(maps[s.leaf || "broad"], { reach, sway: s.sway * 0.8, canopy: s.canopy }), 500) });
    }
    for (const it of items) if (plants[it.name].cards) { const k = cellOf(it.x, it.z); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(it); }
  }
  const tufts = TUFTS && groundTex ? layer(tuftGeometry(), tuftMaterial(groundTex, terrain, TUFT_REACH), 2600) : null;
  let leafAt = null, tuftAt = null;
  const moved = (p, q, d) => !q || Math.hypot(p.x - q[0], p.z - q[1]) > d;

  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  // every frame, with the camera already placed
  function update(camera) {
    const cam = camera.position;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    for (const k of kinds) {
      for (const t of k.tiles) {
        const d = t.box.distanceToPoint(cam);
        // trees close to the camera stay in the list when out of view: their shadows may fall into it
        const state = k.small ? (d < SMALL && frustum.intersectsBox(t.box) ? 1 : 0) : d < NEAR && (d < (LOW ? 0 : 35) || frustum.intersectsBox(t.box)) ? 1 : frustum.intersectsBox(t.box) ? 2 : 0;
        if (state !== t.state) { t.state = state; k.dirty = true; }
      }
      if (!k.dirty) continue;
      k.dirty = false;
      fill(k.near, k.tiles, 1);
      if (k.far) fill(k.far, k.tiles, 2);
    }
    if (layers.length && moved(cam, leafAt, 4)) {
      leafAt = [cam.x, cam.z];
      const byName = Object.fromEntries(layers.map((l) => [l.name, l]));
      for (const l of layers) l.n = 0;
      const R = LEAF_REACH + 4;
      for (let i = Math.floor((cam.x - R) / CK); i <= Math.floor((cam.x + R) / CK); i++)
        for (let j = Math.floor((cam.z - R) / CK); j <= Math.floor((cam.z + R) / CK); j++)
          for (const it of cells.get(i * 9973 + j) || []) {
            const l = byName[it.name];
            if (Math.hypot(it.x - cam.x, it.z - cam.z) < l.reach + 8 && it.b[0] > 0) put(l, it.a, it.b);
          }
      layers.forEach(flush);
    }
    if (tufts && moved(cam, tuftAt, 2.5)) {
      tuftAt = [cam.x, cam.z];
      tufts.n = 0;
      const R = TUFT_REACH + 1, i0 = Math.floor((cam.x - R) / TUFT_STEP), i1 = Math.floor((cam.x + R) / TUFT_STEP), j0 = Math.floor((cam.z - R) / TUFT_STEP), j1 = Math.floor((cam.z + R) / TUFT_STEP);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const s = random(i * 7919 + j * 104729), x = (i + s()) * TUFT_STEP, z = (j + s()) * TUFT_STEP;
          if (Math.hypot(x - cam.x, z - cam.z) > R || !mask.green(x, z) || !mask.green(x + 0.9, z) || !mask.green(x - 0.9, z) || !mask.green(x, z + 0.9) || !mask.green(x, z - 0.9)) continue;
          const y = terrain.heightAt(x, z), slope = Math.abs(terrain.heightAt(x + 1, z) - y) + Math.abs(terrain.heightAt(x, z + 1) - y);
          // short on the lawns, longer on banks and in the woods
          const size = 0.6 + s() * 0.5 + Math.min(1, slope * 1.6) + (mask.kind(x, z) === "forest" ? 0.8 : 0);
          put(tufts, [x, y - 0.02, z, s() * 6.28], [size, 1, 0.9 + s() * 0.25, s()]);
        }
      flush(tufts);
    }
  }

  // take plants away round a place chosen later (study circles, the signing table)
  function clearAt(x, z, r) {
    for (const it of items) {
      if (!plants[it.name].small || Math.hypot(it.x - x, it.z - z) > r) continue;
      it.b[0] = it.t.b[it.i * 4] = 0;
      kinds.forEach((k) => (k.dirty = true));
    }
  }

  const trunks = list.map(([name, x, z, size]) => ({ x, z, r: Math.min(0.9, plants[name].r) * size }));
  const count = {};
  for (const it of items) count[it.name] = (count[it.name] || 0) + 1;
  return { group, trunks, count: list.length, items, stats: { ...count, onCampus: trees.length, outside: far.length }, update, clearAt };
}

// walk a line in even steps
function along(p, step, f) {
  let acc = step / 2;
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i], len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    let s = step - acc;
    for (; s < len; s += step) f(ax + dx * s, az + dz * s, dx, dz);
    acc = len - (s - step);
  }
}

// smooth 0..1 noise, for groups of trees with open lawn between them
function lump(x, z, size) {
  const fx = x / size, fz = z / size, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v), at = (a, b) => h1(a * 7919 + b * 104729 + 17);
  return (at(i, j) * (1 - su) + at(i + 1, j) * su) * (1 - sv) + (at(i, j + 1) * (1 - su) + at(i + 1, j + 1) * su) * sv;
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
  at(x, z) {
    const i = Math.floor((x - this.x0) * this.k), j = Math.floor((z - this.z0) * this.k);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : (j * this.w + i) * 4;
  }
  green(x, z) {
    const o = this.at(x, z), d = this.d;
    return o >= 0 && d[o + 1] > d[o] + 18 && d[o + 1] > d[o + 2] + 25;
  }
  // buildings (cream) and flyovers (their light grey)
  solid(x, z) {
    const o = this.at(x, z), d = this.d;
    if (o < 0) return false;
    const r = d[o], g = d[o + 1], b = d[o + 2];
    return (r > 205 && g > 190 && b > 165) || (Math.abs(r - 0x8a) < 4 && Math.abs(g - 0x8e) < 4 && Math.abs(b - 0x95) < 4);
  }
  kind(x, z) {
    if (!this.green(x, z)) return null;
    const g = this.d[this.at(x, z) + 1];
    return g < 138 ? "forest" : g > 178 ? "park" : "grass";
  }
}
