// Road and footpath surfaces as real meshes draped on the terrain, so they stay
// crisp up close (the painted ground texture is only the far-distance fallback).
// Markings: white edge lines and dashed centre lines, trimmed at junctions, plus
// road names painted on the asphalt like the reference video ("LINGKUNGAN BUDI").
import * as THREE from "three/webgpu";
import { attribute, positionWorld, cameraPosition, floor, fract, step, mix, color, float, smoothstep, hash, distance, vec2, max } from "three/tsl";
import { COLORS, QUALITY } from "../config.js";
import { pointInRing } from "./geo.js";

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
  const surface = new RoadGrid();
  roads.forEach((r) => surface.add(r));

  const asphalt = new Strip(), pathStrip = new Strip(), paverStrip = new Strip(), lines = new Strip(), blue = new Strip(), kerbs = new Kerbs();
  // footways and pedestrian areas are red interlocking pavers on campus; park paths stay plain
  for (const p of paths) ribbon(/^(footway|pedestrian|cycleway)$/.test(p.k) ? paverStrip : pathStrip, terrain, resample(p.p, SAMPLE), p.w / 2, -p.w / 2, 0.07);
  // kerbs: black-and-white blocks, yellow-and-black at bus stops
  const stops = world.pois.filter((p) => p.k === "bus_stop").map((p) => p.p);
  const atStop = (q) => stops.some((s) => Math.abs(s[0] - q[0]) < 9 && Math.abs(s[1] - q[1]) < 9);
  for (const r of roads) {
    const pts = resample(r.p, SAMPLE);
    ribbon(asphalt, terrain, pts, r.w / 2, -r.w / 2, 0.1);
    if (r.w < 4.8) continue;
    // edge lines (continuous) and centre dashes, cut around junctions
    const hw = r.w / 2;
    const fine = resample(r.p, 1.5);
    for (const run of runs(fine, (p) => !junctions.near(p[0], p[1]))) {
      ribbon(lines, terrain, run, hw - 0.3, hw - 0.5, 0.13);
      ribbon(lines, terrain, run, -hw + 0.5, -hw + 0.3, 0.13);
      if (/^(motorway|trunk)/.test(r.k)) continue;
      for (const sd of [1, -1]) {
        // probe just outside this edge, on the kerb top and a little beyond it
        const free = (p, i) => {
          const q = run[Math.min(run.length - 1, i + 1)], o = run[Math.max(0, i - 1)];
          const [sx, sz] = side(o, q);
          return ![0.25, 0.8].some((d) => surface.on(p[0] + sx * (hw + d) * sd, p[1] + sz * (hw + d) * sd, r));
        };
        for (const part of runs(run, free)) kerbs.add(terrain, part, hw * sd, sd, atStop);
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

  const group = new THREE.Group();
  group.name = "roads";
  const mat = (color, units) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: units });
  group.add(asphalt.mesh(mat(COLORS.road, -4)), pathStrip.mesh(mat(0xb9b5ab, -2)), lines.mesh(mat(0xf2f0e6, -8)));
  if (paverStrip.pos.length) group.add(paverStrip.mesh(paverMaterial()));
  if (blue.pos.length) group.add(blue.mesh(mat(0x3f86d8, -8)));
  if (kerbs.pos.length) group.add(kerbs.mesh());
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
  constructor() { this.pos = []; this.nor = []; this.s = []; this.k = []; this.idx = []; }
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
      this.v(r.inner[0], r.g0 + base - 0.05, r.inner[1], r.nx, 0, r.nz, r.d, r.y);
      this.v(r.inner[0], top, r.inner[1], r.nx, 0, r.nz, r.d, r.y);
      this.v(r.inner[0], top, r.inner[1], 0, 1, 0, r.d, r.y);
      this.v(r.outer[0], top, r.outer[1], 0, 1, 0, r.d, r.y);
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
  v(x, y, z, nx, ny, nz, s, k) { this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.s.push(s); this.k.push(k); }
  mesh() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("s", new THREE.Float32BufferAttribute(this.s, 1));
    g.setAttribute("k", new THREE.Float32BufferAttribute(this.k, 1));
    g.setIndex(this.idx);
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, side: THREE.DoubleSide });
    const stripe = step(0.5, fract(attribute("s", "float").div(2)));
    const light = mix(color(0xeeeeea), color(0xf2c21b), attribute("k", "float"));
    m.colorNode = mix(color(0x2a2b2e), light, stripe);
    const mesh = new THREE.Mesh(g, m);
    mesh.name = "kerbs";
    return mesh;
  }
}

// Red interlocking pavers (running bond) in world space; fades to the average tone with
// distance so the small pattern never shimmers.
function paverMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3 });
  const p = positionWorld.xz;
  const v = p.y.div(0.2), row = floor(v);
  const u = p.x.div(0.4).add(row.mul(0.5)), cell = floor(u);
  const tone = hash(cell.add(row.mul(157.0)));
  const brick = mix(color(0xb2503b), color(0xc8714f), tone);
  const fu = fract(u), fv = fract(v);
  const mortar = max(step(fu, 0.06), step(fv, 0.1));
  const near = mix(brick, color(0x8f4a3a), mortar);
  const far = color(0xb55e45);
  const fade = smoothstep(QUALITY === "low" ? 10 : 18, QUALITY === "low" ? 25 : 40, distance(positionWorld, cameraPosition));
  m.colorNode = mix(near, far, fade);
  return m;
}

// ---------- geometry helpers ----------
class Strip {
  constructor() { this.pos = []; this.idx = []; }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return new THREE.Mesh(g, material);
  }
}

// Ribbon between lateral offsets a (left) and b (right) of a polyline, draped on the terrain
function ribbon(strip, terrain, pts, a, b, lift) {
  if (pts.length < 2) return;
  const base = strip.pos.length / 3;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
    // mitred side vector (average of neighbouring segment normals)
    let n1 = side(o, p), n2 = side(p, q);
    if (i === 0) n1 = n2;
    if (i === pts.length - 1) n2 = n1;
    let sx = n1[0] + n2[0], sz = n1[1] + n2[1];
    const l = Math.hypot(sx, sz) || 1;
    sx /= l; sz /= l;
    const m = 1 / Math.max(0.5, sx * n1[0] + sz * n1[1]);
    for (const off of [a, b]) {
      const x = p[0] + sx * off * m, z = p[1] + sz * off * m;
      strip.pos.push(x, terrain.heightAt(x, z) + lift, z);
    }
    if (i) {
      const L0 = base + (i - 1) * 2, R0 = L0 + 1, L1 = L0 + 2, R1 = L0 + 3;
      strip.idx.push(L0, R0, L1, R0, R1, L1);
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

// road centrelines bucketed in 16 m cells: is a point on some other road's asphalt?
class RoadGrid {
  constructor() { this.g = new Map(); }
  add(r) {
    const hw = r.w / 2;
    for (let i = 1; i < r.p.length; i++) {
      const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i];
      const seg = [ax, az, bx, bz, hw, r];
      for (let x = Math.floor((Math.min(ax, bx) - hw) / 16); x <= Math.floor((Math.max(ax, bx) + hw) / 16); x++)
        for (let z = Math.floor((Math.min(az, bz) - hw) / 16); z <= Math.floor((Math.max(az, bz) + hw) / 16); z++) {
          const k = x * 100003 + z;
          if (!this.g.has(k)) this.g.set(k, []);
          this.g.get(k).push(seg);
        }
    }
  }
  on(x, z, self) {
    const l = this.g.get(Math.floor(x / 16) * 100003 + Math.floor(z / 16));
    if (!l) return false;
    for (const [ax, az, bx, bz, hw, r] of l) {
      if (r === self) continue;
      const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < hw - 0.15) return true;
    }
    return false;
  }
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
