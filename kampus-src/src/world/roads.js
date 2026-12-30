// Road and footpath surfaces as real meshes draped on the terrain, so they stay
// crisp up close (the painted ground texture is only the far-distance fallback).
// Markings: white edge lines and dashed centre lines, trimmed at junctions, plus
// road names painted on the asphalt like the reference video ("LINGKUNGAN BUDI").
// Surfaces (TEXTURE-PLAN.md, Phase 2; ?tex=0 gives the plain look): textured asphalt with
// tyre tracks, repair patches and dusty edges; worn paint; concrete kerbs; monsoon drains
// behind the kerbs; textured pavers. Relief (normal maps) on the high tier only.
import * as THREE from "three/webgpu";
import { attribute, positionWorld, cameraPosition, floor, fract, step, mix, color, float, smoothstep, hash, distance, vec2, vec3, max, min, abs, normalWorld, select } from "three/tsl";
import { COLORS, QUALITY } from "../config.js";
import { pointInRing, pointInPoly, bbox } from "./geo.js";
import { RoadGrid, groundRoads, ROAD_LIFT } from "./roadgrid.js";
import { surface, sample, contrast, perturb, nearFade, rotate } from "./surfaces.js";

const LOW = QUALITY === "low";

const SAMPLE = 3; // metres between ribbon cross-sections
const key = (p) => p[0].toFixed(2) + "," + p[1].toFixed(2);

export function buildRoads(world, terrain, { spawn } = {}) {
  const roads = world.roads.filter((r) => !r.elevated && !r.b && !r.u);
  const paths = world.paths.filter((p) => !p.b && !p.u);

  // junctions: vertices shared by two or more ways → markings stop short of them
  const count = new Map();
  for (const r of roads) for (const p of new Set(r.p.map(key))) count.set(p, (count.get(p) || 0) + 1);
  const junctions = new JunctionGrid();
  for (const r of roads)
    for (const p of r.p) {
      const c = count.get(key(p));
      if (c >= 2) junctions.add(p[0], p[1], r.w / 2 + 1.5);
    }
  // ends of a way that meet another way also count (T-junctions on the other road's interior vertex)
  for (const r of roads) for (const p of [r.p[0], r.p.at(-1)]) if (count.get(key(p)) >= 2) junctions.add(p[0], p[1], r.w / 2 + 2);
  // where two ways overlap (slip lanes, Y-splits, merges) one road's edge runs across the
  // other's asphalt: no raised kerb there, only the painted edge line
  const onRoad = groundRoads(world);
  // footpaths, so no drain is laid across one
  const walk = new RoadGrid(paths);
  // car parks: their aisles are not drawn as roads, the whole lot is one sheet of asphalt
  const lots = world.parking.map((p) => ({ p, b: bbox(p.p) }));
  const inLot = ([x, z]) => lots.some(({ p, b }) => x > b[0] && x < b[2] && z > b[1] && z < b[3] && pointInPoly(x, z, p));

  const asphalt = new Strip(true), pathStrip = new Strip(), paverStrip = new Strip(), lines = new Strip(), blue = new Strip(), kerbs = new Kerbs(), drains = new Strip(true);
  // footways and pedestrian areas are red interlocking pavers on campus; park paths stay plain
  for (const p of paths) ribbon(/^(footway|pedestrian|cycleway)$/.test(p.k) ? paverStrip : pathStrip, terrain, resample(p.p, SAMPLE), p.w / 2, -p.w / 2, 0.07);
  // kerbs: black-and-white blocks, yellow-and-black at bus stops
  const stops = world.pois.filter((p) => p.k === "bus_stop").map((p) => p.p);
  const atStop = (q) => stops.some((s) => Math.abs(s[0] - q[0]) < 9 && Math.abs(s[1] - q[1]) < 9);
  for (const r of roads) {
    const narrow = r.w < 4.8, pts = resample(r.p, narrow ? 1.5 : SAMPLE);
    // lane width, for the tyre tracks (lanes counted from the left edge)
    const lanes = r.o ? Math.max(1, Math.round(r.w / 3.3)) : 2 * Math.max(1, Math.round(r.w / 6.6));
    // the inner cuts follow the ground between the edges, so no hump shows through the road
    const cuts = r.w > 5 ? [0.25, 0.5, 0.75] : [0.5];
    for (const run of narrow ? runs(pts, (p) => !inLot(p)) : [pts]) ribbon(asphalt, terrain, run, r.w / 2, -r.w / 2, ROAD_LIFT, r.w / lanes, cuts);
    if (narrow) continue;
    // edge lines (continuous) and centre dashes, cut around junctions
    const hw = r.w / 2;
    const fine = resample(r.p, 1.5);
    for (const run of runs(fine, (p) => !junctions.near(p[0], p[1]))) {
      for (const sd of [1, -1]) {
        // no edge line across another road's lanes (merges, slip roads)
        const clear = (p, i) => {
          const [sx, sz] = side(run[Math.max(0, i - 1)], run[Math.min(run.length - 1, i + 1)]);
          return !onRoad.on(p[0] + sx * (hw - 0.4) * sd, p[1] + sz * (hw - 0.4) * sd, r, -0.6);
        };
        for (const part of runs(run, clear)) ribbon(lines, terrain, part, hw * sd - 0.4 * sd + 0.1, hw * sd - 0.4 * sd - 0.1, 0.13);
      }
      if (/^(motorway|trunk)/.test(r.k)) continue;
      for (const sd of [1, -1]) {
        // probe just outside this edge, on the kerb top and a little beyond it
        const free = (p, i) => {
          const q = run[Math.min(run.length - 1, i + 1)], o = run[Math.max(0, i - 1)];
          const [sx, sz] = side(o, q);
          return ![0.25, 0.8].some((d) => onRoad.on(p[0] + sx * (hw + d) * sd, p[1] + sz * (hw + d) * sd, r));
        };
        for (const part of runs(run, free)) {
          if (part.length < 4) continue; // no stubs between two side roads
          kerbs.add(terrain, part, hw * sd, sd, atStop);
          // monsoon drain right behind the kerb, unless a footpath runs there
          const open = (p, i) => {
            const q = part[Math.min(part.length - 1, i + 1)], o = part[Math.max(0, i - 1)];
            const [sx, sz] = side(o, q), d = (hw + 0.65) * sd;
            return !walk.on(p[0] + sx * d, p[1] + sz * d, null, 0.6) && !onRoad.on(p[0] + sx * (hw + 1.1) * sd, p[1] + sz * (hw + 1.1) * sd, r);
          };
          for (const dr of runs(part, open)) if (dr.length > 5) ribbon(drains, terrain, dr, sd > 0 ? hw + 1 : -hw - 0.3, sd > 0 ? hw + 0.3 : -hw - 1, 0.09);
        }
      }
    }
    if (!r.o && r.w >= 5.5 && r.k !== "service") {
      let s = 0;
      const dash = (p, i) => {
        if (i) s += Math.hypot(p[0] - fine[i - 1][0], p[1] - fine[i - 1][1]);
        return s % 7.5 < 3 && !junctions.near(p[0], p[1]);
      };
      // Lingkungan Budi's lane lines are painted blue
      const strip = /^L[ie]ngkungan Budi/.test(r.n || "") ? blue : lines;
      for (const run of runs(fine, dash)) ribbon(strip, terrain, run, 0.12, -0.12, 0.13);
    }
  }

  // streams on campus are open concrete drains, up to river width (Sungai Pantai)
  const inside = world.buildings.map((b) => ({ r: b.p, b: bbox(b.p) }));
  for (const s of world.streams) {
    if (s.u) continue;
    const w = Math.max(1.6, s.w), h = w / 2;
    const dry = ([x, z]) => {
      const g = s.gorge;
      return !(g && x > g.x0 && x < g.x1 && z > g.z0 && z < g.z1) && !onRoad.on(x, z, null, 0.3) && !walk.on(x, z, null, 0.2) && !world.water.some((l) => pointInPoly(x, z, l)) &&
        !inside.some(({ r, b }) => x > b[0] && x < b[2] && z > b[1] && z < b[3] && pointInRing(x, z, r));
    };
    for (const run of runs(resample(s.p, 2), dry)) if (run.length > 5) ribbon(drains, terrain, run, h, -h, 0.1, w, w > 3 ? [0.2, 0.4, 0.6, 0.8] : [0.5]);
  }

  // car parks: a low concrete kerb round the lot, open where a road or path comes in
  for (const { p } of lots) {
    const ring = resample([...p.p, p.p[0]], 1.5);
    for (const run of runs(ring, ([x, z]) => !onRoad.on(x, z, null, 0.4) && !walk.on(x, z, null, 0.2))) ribbon(pathStrip, terrain, run, 0.16, -0.16, 0.16);
  }

  const group = new THREE.Group();
  group.name = "roads";
  const mat = (color, units) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: units });
  group.add(asphalt.mesh(asphaltMaterial() || mat(COLORS.road, -4)), pathStrip.mesh(pathMaterial() || mat(0xb9b5ab, -2)), lines.mesh(paintMaterial(0xf2f0e6) || mat(0xf2f0e6, -8)));
  if (paverStrip.pos.length) group.add(paverStrip.mesh(paverMaterial()));
  if (blue.pos.length) group.add(blue.mesh(paintMaterial(0x3f86d8) || mat(0x3f86d8, -8)));
  if (kerbs.pos.length) group.add(kerbs.mesh());
  if (drains.pos.length && surface("kerb")) group.add(Object.assign(drains.mesh(drainMaterial()), { name: "drains" }));
  const names = buildNameDecals(world, roads, terrain, spawn);
  if (names) group.add(names);
  group.children.forEach((m) => (m.receiveShadow = true));
  return group;
}

// ---------- painted road names ----------
function buildNameDecals(world, roads, terrain, spawn) {
  const inCampus = (p) => world.boundary.some((r) => pointInRing(p[0], p[1], r));
  const byName = new Map();
  for (const r of roads) {
    if (!r.n || r.w < 5 || /^(motorway|trunk)/.test(r.k)) continue;
    for (let i = 1; i < r.p.length; i++) {
      const a = r.p[i - 1], b = r.p[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (len < 12 || !inCampus(mid)) continue;
      // prefer the segment nearest the spawn point when the road passes it, else the longest
      const ds = spawn ? Math.hypot(mid[0] - spawn[0], mid[1] - spawn[1]) : Infinity;
      const score = ds < 120 ? 1e6 - ds : len;
      const cur = byName.get(r.n);
      if (!cur || score > cur.score) byName.set(r.n, { a, b, len, w: r.w, score });
    }
  }
  const items = [...byName.entries()].sort((x, y) => y[1].score - x[1].score).slice(0, 16);
  if (!items.length) return null;

  // atlas: 2 columns × 8 rows of 512×256 "pages", one name per page (1–2 lines)
  const CW = 512, CH = 256, canvas = document.createElement("canvas");
  canvas.width = CW * 2;
  canvas.height = CH * 8;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const pos = [], uv = [], idx = [];
  items.forEach(([name, s], n) => {
    const col = n % 2, row = Math.floor(n / 2);
    const words = name.toUpperCase().split(" ");
    const lines = words.length > 1 ? splitTwo(words) : [words[0]];
    let size = 120;
    ctx.font = `800 ${size}px 'DM Sans', Arial, sans-serif`;
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    size = Math.min(size, Math.floor((size * (CW - 12)) / widest));
    ctx.font = `800 ${size}px 'DM Sans', Arial, sans-serif`;
    lines.forEach((l, i) => ctx.fillText(l, col * CW + CW / 2, row * CH + CH / 2 + (i - (lines.length - 1) / 2) * size * 0.98));

    // page laid in the left lane (Malaysia drives on the left), upright for traffic going a→b:
    // page left→right = across the lane, page top = further along the road
    const [ax, az] = s.a, [bx, bz] = s.b, dx = (bx - ax) / s.len, dz = (bz - az) / s.len;
    const lx = dz, lz = -dx; // left of travel
    const across = Math.min(3.6, s.w / 2 - 0.35), along = Math.min(s.len * 0.85, across * (CH / CW) * 4.2); // road lettering is stretched ~4× along the lane
    const cx = (ax + bx) / 2 + lx * (s.w / 4), cz = (az + bz) / 2 + lz * (s.w / 4);
    const u0 = col / 2, u1 = (col + 1) / 2, v0 = row / 8, v1 = (row + 1) / 8;
    (world.nameSpots ??= []).push({ x: cx, z: cz, r: along / 2 }); // no crossings or bars over it
    const N = 4, base = pos.length / 3;
    for (let k = 0; k <= N; k++) {
      const t = 0.5 - k / N; // k=0 → far end (page top)
      const x = cx + dx * t * along, z = cz + dz * t * along;
      for (const sd of [1, -1]) { // left edge, right edge of the page
        const px = x + lx * sd * (across / 2), pz = z + lz * sd * (across / 2);
        pos.push(px, terrain.heightAt(px, pz) + 0.16, pz);
        uv.push(sd > 0 ? u0 : u1, v0 + (v1 - v0) * (k / N));
      }
      if (k) { const a = base + (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const m = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -10, depthWrite: false }),
  );
  m.name = "road-names";
  return m;
}
// split words into two balanced lines
function splitTwo(words) {
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    const d = Math.abs(a.length - b.length);
    if (!best || d < best[0]) best = [d, a, b];
  }
  return [best[1], best[2]];
}

// ---------- kerbs ----------
// A raised kerb along one road edge: a top strip and the face toward the road. The block
// pattern is drawn in the shader from the distance along the kerb (attribute "s").
class Kerbs {
  constructor() { this.pos = []; this.nor = []; this.s = []; this.k = []; this.h = []; this.idx = []; }
  add(terrain, pts, off, sd, yellowAt) {
    const H = 0.22, Wd = 0.3, base = 0.1;
    let dist = 0;
    const rows = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
      if (i) dist += Math.hypot(p[0] - o[0], p[1] - o[1]);
      let [sx, sz] = side(i ? o : p, i ? p : q);
      const [tx, tz] = side(p, q);
      sx += tx; sz += tz;
      const l = Math.hypot(sx, sz) || 1;
      sx /= l; sz /= l;
      const inner = [p[0] + sx * off, p[1] + sz * off], outer = [p[0] + sx * (off + Wd * sd), p[1] + sz * (off + Wd * sd)];
      const g0 = terrain.heightAt(inner[0], inner[1]), g1 = terrain.heightAt(outer[0], outer[1]);
      rows.push({ inner, outer, g0, g1, d: dist, y: yellowAt(p) ? 1 : 0, nx: -sx * sd, nz: -sz * sd });
    }
    // per row: face bottom, face top (inner), top outer
    for (const r of rows) {
      const top = Math.max(r.g0, r.g1) + base + H;
      this.v(r.inner[0], r.g0 + base - 0.05, r.inner[1], r.nx, 0, r.nz, r.d, r.y, 0);
      this.v(r.inner[0], top, r.inner[1], r.nx, 0, r.nz, r.d, r.y, 1);
      this.v(r.inner[0], top, r.inner[1], 0, 1, 0, r.d, r.y, 1);
      this.v(r.outer[0], top, r.outer[1], 0, 1, 0, r.d, r.y, 1);
    }
    const n0 = this.pos.length / 3 - rows.length * 4;
    for (let i = 1; i < rows.length; i++) {
      const a = n0 + (i - 1) * 4, b = n0 + i * 4;
      // winding depends on which side of the road this kerb is on
      const quad = (p0, p1, q0, q1) => (sd > 0 ? this.idx.push(p0, q0, p1, p1, q0, q1) : this.idx.push(p0, p1, q0, p1, q1, q0));
      quad(a, a + 1, b, b + 1); // face
      quad(a + 2, a + 3, b + 2, b + 3); // top
    }
  }
  v(x, y, z, nx, ny, nz, s, k, h) { this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.s.push(s); this.k.push(k); this.h.push(h); }
  mesh() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("s", new THREE.Float32BufferAttribute(this.s, 1));
    g.setAttribute("k", new THREE.Float32BufferAttribute(this.k, 1));
    g.setAttribute("kh", new THREE.Float32BufferAttribute(this.h, 1));
    g.setIndex(this.idx);
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, side: THREE.DoubleSide });
    const sAlong = attribute("s", "float"), stripe = step(0.5, fract(sAlong.div(2)));
    const light = mix(color(0xeeeeea), color(0xf2c21b), attribute("k", "float"));
    m.colorNode = mix(color(0x2a2b2e), light, stripe);
    const K = surface("kerb");
    if (K) {
      // concrete grain (along the kerb and up the face; world xz on the top), road grime at the foot
      const top = normalWorld.y.greaterThan(0.5);
      const q = select(top, positionWorld.xz, vec2(sAlong, positionWorld.y)).div(K.tile);
      const k = sample(K, q);
      const foot = mix(float(0.55), float(1), smoothstep(0, 0.8, attribute("kh", "float")));
      m.colorNode = m.colorNode.mul(contrast(k.detail, 0.7)).mul(foot);
      m.roughnessNode = k.rough.mul(0.3).add(0.65);
    }
    const mesh = new THREE.Mesh(g, m);
    mesh.name = "kerbs";
    return mesh;
  }
}

// ---------- surface materials ----------
// Each returns null without its texture (?tex=0), and the caller keeps the plain colour.
const groundPlane = { t: vec3(1, 0, 0), b: vec3(0, 0, 1) }; // +u, +v of world-xz mapping

// Asphalt: texture grain over our road colour, darker polished tyre tracks in every lane, an
// oil line down the lane centre, lane-wide repair patches, resurfaced sections of slightly
// different tone, and dust along the edges. Attribute "rd" = (metres along, metres from the
// left edge, road width, lane width), from ribbon().
function asphaltMaterial() {
  const A = surface("asphalt");
  if (!A) return null;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  const rd = attribute("rd", "vec4"), along = rd.x, lat = rd.y, w = rd.z, lw = rd.w;
  const p = positionWorld.xz, smp = sample(A, p.div(A.tile));
  const f = fract(lat.div(lw));
  const band = (c, half) => float(1).sub(smoothstep(half * 0.35, half, abs(f.sub(c))));
  const track = max(band(0.27, 0.14), band(0.73, 0.14));
  const drip = band(0.5, 0.06);
  const edge = float(1).sub(smoothstep(0.1, 0.9, min(lat, w.sub(lat))));
  // patches: some 9 m × one-lane cells get a fresher (darker, smoother) rectangle
  const cx = floor(along.div(9)), cy = floor(lat.div(lw));
  const h = hash(cx.mul(17.13).add(cy.mul(311.7))), h2 = hash(cx.mul(5.3).add(cy.mul(97.1)).add(41));
  const u = fract(along.div(9)), v = f;
  const box = smoothstep(0.08, 0.1, u).mul(smoothstep(0.08, 0.1, h2.mul(0.5).add(0.35).sub(u)));
  const patch = step(h, 0.12).mul(box).mul(smoothstep(0.02, 0.05, v)).mul(smoothstep(0.02, 0.05, float(1).sub(v)));
  const section = hash(floor(along.div(40)).add(7)).mul(0.12).add(0.94);
  const tone = contrast(smp.detail, 0.85).mul(section).mul(mix(float(1), float(0.9), track)).mul(mix(float(1), float(0.86), drip)).mul(mix(float(1), float(0.74), patch));
  m.colorNode = mix(color(COLORS.road).mul(tone), color(0x7a7366).mul(contrast(smp.detail, 0.6)), edge.mul(0.45));
  m.roughnessNode = smp.rough.mul(mix(float(1), float(0.72), max(track, patch))).clamp(0.35, 1);
  if (!LOW) m.normalNode = perturb(normalWorld, groundPlane.t, groundPlane.b, smp.nxy, nearFade(4, 45).mul(mix(float(0.9), float(0.4), patch)));
  return m;
}

// Road paint, worn: the asphalt grain breaks through where the stones are dark, and larger
// worn-off patches come from the same texture sampled big and rotated.
function paintMaterial(hex) {
  const A = surface("asphalt");
  if (!A) return null;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8 });
  const p = positionWorld.xz;
  const grain = sample(A, p.div(A.tile)).detail, macro = sample(A, rotate(p, 0.9).div(A.tile * 7)).detail;
  const worn = smoothstep(0.1, 0.45, float(1).sub(grain).mul(1.2).add(float(1).sub(macro).mul(2.2)).add(0.12));
  const road = color(COLORS.road).mul(contrast(grain, 0.85));
  m.colorNode = mix(color(hex).mul(contrast(grain, 0.25)), road, worn.mul(0.85));
  m.roughnessNode = mix(float(0.62), float(0.92), worn);
  return m;
}

// Park paths: plain weathered concrete
function pathMaterial() {
  const K = surface("kerb");
  if (!K) return null;
  const m = new THREE.MeshStandardNodeMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const k = sample(K, positionWorld.xz.div(K.tile));
  m.colorNode = color(0xb9b5ab).mul(contrast(k.detail, 0.8));
  m.roughnessNode = k.rough.mul(0.3).add(0.65);
  return m;
}

// Monsoon drain (longkang), drawn flat: concrete lips, inner walls shading into a dark
// channel, a wet silty strip down the middle. Attribute "rd": y = metres across, z = width.
function drainMaterial() {
  const K = surface("kerb");
  const m = new THREE.MeshStandardNodeMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -5 });
  const rd = attribute("rd", "vec4"), v = rd.y.div(rd.z);
  const k = sample(K, vec2(rd.x, rd.y).div(K.tile));
  const lip = float(1).sub(smoothstep(0.13, 0.17, v).mul(smoothstep(0.87, 0.83, v)));
  const depth = smoothstep(0.15, 0.4, v).mul(smoothstep(0.85, 0.6, v));
  const wet = smoothstep(0.38, 0.44, v).mul(smoothstep(0.62, 0.56, v));
  const wall = mix(float(0.62), float(0.42), smoothstep(0.15, 0.5, v)); // the far wall catches less light
  const concrete = color(0xa9a59b).mul(contrast(k.detail, 0.8));
  m.colorNode = mix(mix(concrete.mul(wall), concrete.mul(0.22), depth), color(0x2b3027).mul(contrast(k.detail, 0.5)), wet.mul(0.85));
  m.colorNode = mix(m.colorNode, concrete, lip);
  m.roughnessNode = mix(k.rough.mul(0.3).add(0.65), float(0.18), wet);
  return m;
}

// Red interlocking pavers. With the texture: its stones and joints over our red, relief on
// high. Without: a procedural running bond, fading to the average tone with distance.
function paverMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3 });
  const P = surface("pavers");
  if (P) {
    const s = sample(P, positionWorld.xz.div(P.tile));
    m.colorNode = color(0xb55e45).mul(contrast(s.detail, 0.9));
    m.roughnessNode = s.rough.mul(0.4).add(0.55);
    if (!LOW) m.normalNode = perturb(normalWorld, groundPlane.t, groundPlane.b, s.nxy, nearFade(3, 30));
    return m;
  }
  const p = positionWorld.xz;
  const v = p.y.div(0.2), row = floor(v);
  const u = p.x.div(0.4).add(row.mul(0.5)), cell = floor(u);
  const tone = hash(cell.add(row.mul(157.0)));
  const brick = mix(color(0xb2503b), color(0xc8714f), tone);
  const fu = fract(u), fv = fract(v);
  const mortar = max(step(fu, 0.06), step(fv, 0.1));
  const near = mix(brick, color(0x8f4a3a), mortar);
  const far = color(0xb55e45);
  const fade = smoothstep(LOW ? 10 : 18, LOW ? 25 : 40, distance(positionWorld, cameraPosition));
  m.colorNode = mix(near, far, fade);
  return m;
}

// ---------- geometry helpers ----------
// rd: also keep attribute "rd" = (metres along, metres across from the left edge, width,
// lane width) for shaders that need road coordinates
class Strip {
  constructor(rd = false) { this.pos = []; this.idx = []; this.rd = rd ? [] : null; }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    if (this.rd) g.setAttribute("rd", new THREE.Float32BufferAttribute(this.rd, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return new THREE.Mesh(g, material);
  }
}

// Ribbon between lateral offsets a (left) and b (right) of a polyline, draped on the terrain.
// cuts: extra lengthwise cuts, as fractions of the way from a to b
function ribbon(strip, terrain, pts, a, b, lift, lane = a - b, cuts = []) {
  if (pts.length < 2) return;
  const base = strip.pos.length / 3, across = [0, ...cuts, 1], n = across.length;
  let along = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) along += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (strip.rd) for (const f of across) strip.rd.push(along, f * (a - b), a - b, lane);
    const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
    // mitred side vector (average of neighbouring segment normals)
    let n1 = side(o, p), n2 = side(p, q);
    if (i === 0) n1 = n2;
    if (i === pts.length - 1) n2 = n1;
    let sx = n1[0] + n2[0], sz = n1[1] + n2[1];
    const l = Math.hypot(sx, sz) || 1;
    sx /= l; sz /= l;
    const m = 1 / Math.max(0.5, sx * n1[0] + sz * n1[1]);
    for (const f of across) {
      const off = a + (b - a) * f;
      const x = p[0] + sx * off * m, z = p[1] + sz * off * m;
      strip.pos.push(x, terrain.heightAt(x, z) + lift, z);
    }
    if (i) {
      for (let k = 0; k < n - 1; k++) {
        const L0 = base + (i - 1) * n + k, R0 = L0 + 1, L1 = L0 + n, R1 = L1 + 1;
        strip.idx.push(L0, R0, L1, R0, R1, L1);
      }
    }
  }
}
function side(p, q) {
  const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
  return [dz / l, -dx / l];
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
// consecutive runs of points passing the test
function runs(pts, test) {
  const out = [];
  let cur = [];
  pts.forEach((p, i) => {
    if (test(p, i)) cur.push(p);
    else { if (cur.length > 1) out.push(cur); cur = []; }
  });
  if (cur.length > 1) out.push(cur);
  return out;
}

class JunctionGrid {
  constructor() { this.g = new Map(); }
  add(x, z, r) {
    for (let i = Math.floor((x - r) / 16); i <= Math.floor((x + r) / 16); i++)
      for (let j = Math.floor((z - r) / 16); j <= Math.floor((z + r) / 16); j++) {
        const k = i * 100003 + j;
        if (!this.g.has(k)) this.g.set(k, []);
        this.g.get(k).push([x, z, r]);
      }
  }
  near(x, z) {
    const l = this.g.get(Math.floor(x / 16) * 100003 + Math.floor(z / 16));
    return !!l && l.some(([jx, jz, r]) => (jx - x) ** 2 + (jz - z) ** 2 < r * r);
  }
}
