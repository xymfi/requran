// Road and footpath surfaces as real meshes draped on the terrain, so they stay
// crisp up close (the painted ground texture is only the far-distance fallback).
// Markings: white edge lines and dashed centre lines, trimmed at junctions, plus
// road names painted on the asphalt like the reference video ("LINGKUNGAN BUDI").
import * as THREE from "three/webgpu";
import { COLORS } from "../config.js";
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

  const asphalt = new Strip(), pathStrip = new Strip(), lines = new Strip();
  for (const p of paths) ribbon(pathStrip, terrain, resample(p.p, SAMPLE), p.w / 2, -p.w / 2, 0.07);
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
    }
    if (!r.o && r.w >= 5.5 && r.k !== "service") {
      let s = 0;
      const dash = (p, i) => {
        if (i) s += Math.hypot(p[0] - fine[i - 1][0], p[1] - fine[i - 1][1]);
        return s % 7.5 < 3 && !junctions.near(p[0], p[1]);
      };
      for (const run of runs(fine, dash)) ribbon(lines, terrain, run, 0.12, -0.12, 0.13);
    }
  }

  const group = new THREE.Group();
  group.name = "roads";
  const mat = (color, units) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: units });
  group.add(asphalt.mesh(mat(COLORS.road, -4)), pathStrip.mesh(mat(COLORS.path, -2)), lines.mesh(mat(0xf2f0e6, -8)));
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
