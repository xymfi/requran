// Highways: elevated viaducts (e.g. the stacked Sprint / Kerinchi Link) and
// fenced at-grade expressways. None of them are reachable on foot — like the
// real thing, the campus is cut off from the Sprint by a valley and barriers.
//
// planHighways() must run before the ground is painted: it marks roads that
// become viaducts (r.elevated) so they are not painted flat on the terrain.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { pointInPoly } from "./geo.js";
import { groundRoads } from "./roadgrid.js";
import { surface, sample, contrast } from "./surfaces.js";
import { color, positionWorld } from "three/tsl";

const FENCED = /^(motorway|trunk)(_link)?$/; // expressways: no pedestrians
const MAJOR = /^(motorway|trunk|primary|secondary)(_link)?$/;
const CLEARANCE = 6.5; // deck height per OSM layer (game metres)
const RAMP = 60; // distance over which a viaduct climbs from ground to full height
const STEP = 8; // resample spacing for smooth deck heights

const key = (p) => p[0].toFixed(2) + "," + p[1].toFixed(2);

export function planHighways(world, terrain) {
  const overWater = (x, z) => world.water.some((w) => pointInPoly(x, z, w));
  const crossesWater = (r) => r.p.some((p, i) => overWater(p[0], p[1]) || (i > 0 && overWater((p[0] + r.p[i - 1][0]) / 2, (p[1] + r.p[i - 1][1]) / 2)));

  // 1. candidate viaducts: bridges that are not lake crossings (those are walkable, see water.js)
  const cand = world.roads.filter((r) => r.b && !crossesWater(r));

  // 2. group into connected components; tiny non-major bridges (culverts over drains) stay on the ground
  const byEnd = new Map();
  for (const r of cand) for (const p of [r.p[0], r.p.at(-1)]) {
    const k = key(p);
    if (!byEnd.has(k)) byEnd.set(k, []);
    byEnd.get(k).push(r);
  }
  const seen = new Set();
  for (const r of cand) {
    if (seen.has(r)) continue;
    const comp = [], stack = [r];
    seen.add(r);
    while (stack.length) {
      const c = stack.pop();
      comp.push(c);
      for (const p of [c.p[0], c.p.at(-1)]) for (const n of byEnd.get(key(p))) if (!seen.has(n)) { seen.add(n); stack.push(n); }
    }
    const len = comp.reduce((a, c) => a + polyLen(c.p), 0);
    if (comp.some((c) => MAJOR.test(c.k)) || len > 60) for (const c of comp) c.elevated = true;
  }
  const elevated = world.roads.filter((r) => r.elevated);

  // 3. graph of resampled deck nodes
  const nodes = new Map(); // key → node
  const node = (x, z, layer) => {
    const k = key([x, z]);
    let n = nodes.get(k);
    if (!n) nodes.set(k, (n = { x, z, layer, nb: new Set(), anchor: false, h: 0 }));
    n.layer = Math.max(n.layer, layer);
    return n;
  };
  const ways = [];
  for (const r of elevated) {
    const layer = Math.max(1, r.y || 1);
    const pts = resample(r.p, STEP);
    const ns = pts.map(([x, z], i) => (i === 0 || i === pts.length - 1 ? node(x, z, layer) : { x, z, layer, nb: new Set(), anchor: false, h: 0 }));
    for (let i = 1; i < ns.length; i++) { ns[i].nb.add(ns[i - 1]); ns[i - 1].nb.add(ns[i]); }
    ways.push({ r, ns });
  }
  const all = new Set(ways.flatMap((w) => w.ns));

  // anchors: where a viaduct meets a ground road, or simply ends
  const groundEnds = new Set();
  for (const r of world.roads) if (!r.elevated) { groundEnds.add(key(r.p[0])); groundEnds.add(key(r.p.at(-1))); for (const p of r.p) groundEnds.add(key(p)); }
  for (const n of all) if (n.nb.size <= 1 || groundEnds.has(key([n.x, n.z]))) n.anchor = true;

  // 4. distance to nearest anchor (Dijkstra-lite: BFS with float costs, graph is small)
  for (const n of all) n.dA = n.anchor ? 0 : Infinity;
  let queue = [...all].filter((n) => n.anchor);
  while (queue.length) {
    const next = [];
    for (const n of queue) for (const m of n.nb) {
      const d = n.dA + Math.hypot(n.x - m.x, n.z - m.z);
      if (d < m.dA - 0.01) { m.dA = d; next.push(m); }
    }
    queue = next;
  }

  // 5. heights: at least (terrain + clearance·ramp), otherwise as straight as possible
  //    between anchors (relaxation) — so a viaduct spans a valley instead of diving into it
  for (const n of all) {
    n.t = terrain.heightAt(n.x, n.z);
    const ramp = Math.min(1, n.dA / RAMP);
    n.floor = n.t + (n.anchor ? 0.15 : CLEARANCE * n.layer * smooth(ramp));
    n.h = n.floor;
  }
  const order = [...all];
  for (let it = 0; it < 120; it++) {
    const seq = it % 2 ? order : order.slice().reverse();
    for (const n of seq) {
      if (n.anchor) continue;
      let s = 0;
      for (const m of n.nb) s += m.h;
      n.h = Math.max(n.floor, s / n.nb.size);
    }
  }
  return { ways, fencedGround: world.roads.filter((r) => !r.elevated && FENCED.test(r.k)) };
}

export function buildHighways(plan, terrain, world) {
  const concrete = [], asphalt = [], paint = [];
  const walls = [];
  const box = (list, w, h, len, x, y, z, yaw, pitch = 0) => {
    const g = new THREE.BoxGeometry(w, h, len);
    if (pitch) g.rotateX(-pitch);
    g.rotateY(yaw);
    g.translate(x, y, z);
    list.push(g);
  };

  const ground = groundRoads(world);
  // decks near a point: is it on the carriageway of another viaduct at about this height
  // (test "same"), or is there a lower deck below (test "below")?
  const decks = plan.ways.flatMap(({ r, ns }) => ns.slice(1).map((b, i) => ({ r, a: ns[i], b, hw: Math.max(r.w, 7) / 2 })));
  const onDeck = (x, z, h, self, margin, below = false) =>
    decks.some(({ r, a, b, hw }) => {
      if (r === self || Math.abs(a.x - x) > 20 || Math.abs(a.z - z) > 20) return false;
      const dx = b.x - a.x, dz = b.z - a.z, t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1);
      if (t < 0 || t > 1 || Math.hypot(x - a.x - dx * t, z - a.z - dz * t) > hw + margin) return false;
      const y = a.h + (b.h - a.h) * t;
      return below ? y < h - 2.5 : Math.abs(y - h) < 2;
    });
  // call place(t0, t1) for each stretch of 0..1 where open(t) holds, in steps of about 1.5 m
  const stretches = (len, open, place) => {
    const n = Math.max(1, Math.round(len / 1.5));
    let from = -1;
    for (let k = 0; k <= n; k++) {
      // also closed within 1.5 m of a closed spot, so no crumbs are left at a merge
      const ok = k < n && [-1, 0, 1].every((e) => open((k + 0.5 + e) / n));
      if (ok && from < 0) from = k;
      if (!ok && from >= 0) { place(from / n, k / n); from = -1; }
    }
  };

  // viaducts
  for (const { r, ns } of plan.ways) {
    const w = Math.max(r.w, 7);
    let sincePillar = 16;
    for (let i = 1; i < ns.length; i++) {
      const a = ns[i - 1], b = ns[i];
      const dx = b.x - a.x, dz = b.z - a.z, l2 = Math.hypot(dx, dz);
      if (l2 < 0.05) continue;
      const dh = b.h - a.h, yaw = Math.atan2(dx, dz), pitch = Math.atan2(dh, l2), l3 = Math.hypot(l2, dh) + 0.6;
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, my = (a.h + b.h) / 2;
      const sx = dz / l2, sz = -dx / l2; // sideways
      box(concrete, w + 0.8, 1.1, l3, mx, my - 0.6, mz, yaw, pitch); // slab
      box(asphalt, w, 0.06, l3, mx, my, mz, yaw, pitch); // road surface
      // parapet and edge line on each side, open where another deck or a ground road joins
      for (const s of [-1, 1])
        for (const [list, off, bw, bh, up, m] of [[concrete, w / 2 + 0.2, 0.35, 1.0, 0.45, 0.1], [paint, w / 2 - 0.5, 0.18, 0.07, 0.01, -0.3]])
          stretches(l2, (t) => {
            const x = a.x + dx * t + sx * s * off, z = a.z + dz * t + sz * s * off, h = a.h + dh * t;
            return !onDeck(x, z, h, r, m) && !(h - terrain.heightAt(x, z) < 1.5 && ground.on(x, z, r, m));
          }, (t0, t1) => {
            const t = (t0 + t1) / 2, len = l3 * (t1 - t0) + (t1 - t0 < 1 ? 0.05 : 0);
            box(list, bw, bh, len, a.x + dx * t + sx * s * off, a.h + dh * t + up, a.z + dz * t + sz * s * off, yaw, pitch);
          });
      // pillar + crossbeam about every 24 m where the deck is high enough, moved along to the
      // next free spot when it would stand on a road or on a deck below
      const clear = a.h - a.t;
      sincePillar += l2;
      if (sincePillar >= 22 && clear > 2.5 && !ground.on(a.x, a.z, null, 1.3) && !onDeck(a.x, a.z, a.h, r, 1.3, true)) {
        sincePillar = 0;
        const ph = clear - 0.9;
        box(concrete, 1.6, ph + 1, 1.6, a.x, a.t + ph / 2 - 0.5, a.z, yaw);
        box(concrete, w * 0.8, 0.9, 1.4, a.x, a.h - 1.4, a.z, yaw);
      }
      // where the ramp is still near the ground, it is a barrier too
      if (Math.min(a.h - a.t, b.h - b.t) < 3) walls.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, hw: w / 2 + 0.6 });
    }
  }

  // fenced at-grade expressways: jersey barriers both sides + no-go corridor
  for (const r of plan.fencedGround) {
    const pts = resample(r.p, STEP);
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
      const dx = bx - ax, dz = bz - az, l2 = Math.hypot(dx, dz);
      if (l2 < 0.05) continue;
      const sx = dz / l2, sz = -dx / l2, yaw = Math.atan2(dx, dz);
      const off = r.w / 2 + 0.35;
      for (const s of [-1, 1]) {
        const x0 = ax + sx * s * off, z0 = az + sz * s * off, x1 = bx + sx * s * off, z1 = bz + sz * s * off;
        const h0 = terrain.heightAt(x0, z0), h1 = terrain.heightAt(x1, z1);
        // open where another road merges, or where a ramp sets off
        stretches(l2, (t) => {
          const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
          return !ground.on(x, z, r, 0.1) && !onDeck(x, z, h0 + (h1 - h0) * t, null, 0.3);
        }, (t0, t1) => {
          const t = (t0 + t1) / 2;
          box(concrete, 0.45, 0.95, Math.hypot(l2, h1 - h0) * (t1 - t0) + 0.1, x0 + (x1 - x0) * t, h0 + (h1 - h0) * t + 0.4, z0 + (z1 - z0) * t, yaw, Math.atan2(h1 - h0, l2));
        });
      }
      walls.push({ ax, az, bx, bz, hw: r.w / 2 + 0.6 });
    }
  }

  const group = new THREE.Group();
  group.name = "highways";
  const add = (list, hex, rough, tex) => {
    if (!list.length) return;
    const m = new THREE.Mesh(mergeGeometries(list), deckMaterial(hex, rough, tex));
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  };
  add(concrete, 0xb9b5aa, 0.9);
  add(asphalt, 0x4a4d52, 0.95, "asphalt");
  add(paint, 0xf2efe6, 0.8);
  return { group, walls };
}

// plain colour, with the ground asphalt's grain when its texture is loaded
function deckMaterial(hex, roughness, tex) {
  const S = tex && surface(tex);
  if (!S) return new THREE.MeshStandardMaterial({ color: hex, roughness });
  const m = new THREE.MeshStandardNodeMaterial({ roughness });
  m.colorNode = color(hex).mul(contrast(sample(S, positionWorld.xz.div(S.tile)).detail, 0.85));
  return m;
}

// ---------- helpers ----------
function polyLen(p) {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return l;
}
function resample(p, step) {
  const out = [p[0]];
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}
const smooth = (t) => t * t * (3 - 2 * t);
