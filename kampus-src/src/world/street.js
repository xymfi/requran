// Street furniture from the photo study (reference/STUDY.md):
// - zebra crossings (yellow and white) where footways cross roads, with yellow rumble bars
//   on both approaches
// - boom barriers and guardhouses at the OSM gates (public/data/barriers.json), white pillars
//   at the named gates, and the main "UNIVERSITI MALAYA" arch over Lingkungan Budi
// - state-flag banners on the lamp posts along the named campus roads
// Everything is merged: one vertex-coloured mesh, one decal mesh, two small textured meshes.
import * as THREE from "three/webgpu";
import { WORLD, QUALITY } from "../config.js";
import { MeshAcc, hipRoof } from "./buildings.js";
import { box } from "./facades.js";
import { pointInRing } from "./geo.js";
import { groundRoads } from "./roadgrid.js";

const C = (h) => new THREE.Color(h);
const WHITE = C(0xf2f1ec), YELLOW = C(0xf2c21b), BLACK = C(0x2a2b2e), RED = C(0xc8302c), BLUE = C(0x2f6db5), GLASS = C(0x34495a), TERRACOTTA = C(0xa9553e), CREAM = C(0xf1ead8), GOLD = C(0xc9a24a);

// Main UM gate (the arch off Jalan Pantai Baharu): this far along Lingkungan Budi from its
// east end, in real metres. Local knowledge — tune by eye.
const ARCH_FROM_EAST = 95;

export function buildStreet(world, terrain, col, roads, lamps, barriers = []) {
  const S = WORLD.scale;
  const inCampus = (x, z, m = 0) => world.boundary.some((r) => pointInRing(x, z, r)) || (m && world.boundary.some((r) => r.some((p) => Math.abs(p[0] - x) < m && Math.abs(p[1] - z) < m)));
  const acc = new MeshAcc(); // solid props
  const decals = new MeshAcc(); // road paint
  const group = new THREE.Group();
  group.name = "street";

  // ---------- zebra crossings + rumble bars ----------
  const ground = groundRoads(world);
  const onName = (x, z, m) => (world.nameSpots || []).some((s) => Math.hypot(s.x - x, s.z - z) < s.r + m);
  const crossings = findCrossings(world, roads, inCampus, ground);
  for (const c of crossings) {
    const { x, z, tx, tz, w } = c, nx = -tz, nz = tx;
    const n = Math.max(3, Math.round(w / 0.75)), step = w / n;
    for (let i = 0; i < n; i++) {
      const a = -w / 2 + i * step + step * 0.2, b = a + step * 0.6;
      paint(decals, terrain, x, z, tx, tz, nx, nz, -1.5, 1.5, a, b, i % 2 ? YELLOW : WHITE);
    }
    // rumble bars on the main roads only, where the approach is straight and clear
    if (w >= 5.5 && c.main) for (const sd of [-1, 1]) {
      const clear = [6, 8].every((d) => {
        const px = x + tx * sd * d, pz = z + tz * sd * d, rd = roads.nearest(px, pz, 6);
        return rd && rd.d < 0.5 && !onName(px, pz, 0.5) && !ground.on(px, pz, null, 1.5, [tx, tz]);
      }) && !crossings.some((o) => o !== c && Math.hypot(o.x - x - tx * sd * 7, o.z - z - tz * sd * 7) < 8);
      if (clear) for (const d of [6, 7, 8]) paint(decals, terrain, x, z, tx, tz, nx, nz, sd * d - 0.18, sd * d + 0.18, -w / 2 + 0.4, w / 2 - 0.4, YELLOW);
    }
  }

  // ---------- gates ----------
  const guards = [];
  const guardhouse = (gx, gz, yaw) => {
    if (guards.some(([x, z]) => Math.hypot(x - gx, z - gz) < 40) || col.solidAt(gx, gz, 1.8)) return false;
    // all four corners off every road
    if ([[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].some(([a, b]) => ground.on(gx + a * 1.3, gz + b * 1.3, null, 0.25))) return false;
    guards.push([gx, gz]);
    const y = terrain.heightAt(gx, gz);
    box(acc, gx, gz, 1.25, 1.25, y - 0.4, y + 2.6, yaw, WHITE);
    box(acc, gx, gz, 1.27, 1.27, y - 0.4, y + 0.9, yaw, BLUE, false);
    box(acc, gx, gz, 1.27, 1.27, y + 1.25, y + 2.1, yaw, GLASS, false);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    hipRoof(acc, { c: [gx, gz], u: [c, -s], v: [s, c], L: 2.5, W: 2.5 }, y + 2.6, TERRACOTTA, 0.45);
    col.addCircle({ x: gx, z: gz, r: 1.7 });
    return true;
  };
  // beside the road at the gate, on the mapped side first, a little further out or along if needed
  const guardBeside = (rd, sd, from, yaw) => {
    for (const out of [0, 1.2, 2.4]) for (const s of [sd, -sd]) for (const a of [0, 4, -4, 8, -8]) {
      const o = (rd.w / 2 + from + out) * s;
      if (guardhouse(rd.x - rd.tz * o + rd.tx * a, rd.z + rd.tx * o + rd.tz * a, yaw)) return;
    }
  };
  const pillar = (px, pz, h = 2.4, hw = 0.35) => {
    if (ground.on(px, pz, null, 0.1)) return;
    const y = terrain.heightAt(px, pz);
    box(acc, px, pz, hw, hw, y - 0.4, y + h, 0, WHITE);
    box(acc, px, pz, hw + 0.08, hw + 0.08, y + h, y + h + 0.18, 0, WHITE.clone().multiplyScalar(0.9));
    col.addCircle({ x: px, z: pz, r: hw + 0.15 });
  };
  const boom = (px, pz, len) => {
    if (ground.on(px, pz, null, 0.1)) return;
    const y = terrain.heightAt(px, pz);
    box(acc, px, pz, 0.2, 0.2, y - 0.3, y + 0.55, 0, YELLOW);
    box(acc, px, pz, 0.2, 0.2, y + 0.55, y + 1.1, 0, BLACK);
    // the arm is raised (open) by day: red and white bands
    const n = Math.max(3, Math.round(len / 0.6));
    for (let k = 0; k < n; k++) box(acc, px, pz, 0.05, 0.05, y + 1.1 + k * 0.6, y + 1.7 + k * 0.6, 0, k % 2 ? WHITE : RED, k === n - 1);
    col.addCircle({ x: px, z: pz, r: 0.35 });
  };
  let gates = 0;
  for (const b of barriers) {
    const x = b.p[0] * S, z = b.p[1] * S;
    if (!/gate/.test(b.k) || !inCampus(x, z, 25)) continue;
    const rd = roads.nearest(x, z, 8);
    if (!rd || rd.w < 3.5) continue;
    const nx = -rd.tz, nz = rd.tx, sd = Math.sign((x - rd.x) * nx + (z - rd.z) * nz) || 1;
    const edge = rd.w / 2;
    const yaw = Math.atan2(rd.tx, rd.tz);
    if (b.k === "lift_gate") {
      boom(rd.x + nx * sd * (edge + 0.45), rd.z + nz * sd * (edge + 0.45), Math.min(rd.w, 5));
      if (rd.w >= 5) guardBeside(rd, sd, 2.6, yaw);
    } else {
      for (const k of [-1, 1]) pillar(rd.x + nx * k * (edge + 0.5), rd.z + nz * k * (edge + 0.5), b.n ? 2.6 : 1.9, b.n ? 0.4 : 0.3);
      if (b.n) guardBeside(rd, sd, 3, yaw);
    }
    gates++;
  }

  // ---------- the main arch ----------
  const arch = mainArch(world, terrain, col, acc, ARCH_FROM_EAST * S);
  if (arch) group.add(arch);

  // ---------- flag banners on lamp posts ----------
  const banners = flagBanners(lamps.filter((l, i) => l.main && i % 2 === 0 && inCampus(l.x, l.z)));
  if (banners) group.add(banners);

  const solid = acc.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }));
  solid.castShadow = QUALITY !== "low";
  group.add(solid);
  if (decals.pos.length) {
    const dm = decals.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -12 }));
    dm.castShadow = false;
    group.add(dm);
  }
  group.userData.stats = { crossings: crossings.length, gates, guardhouses: guards.length, banners: banners ? banners.geometry.attributes.position.count / 6 : 0 };
  group.userData.spots = { crossings: crossings.map((c) => [c.x / S, c.z / S]), guards: guards.map(([x, z]) => [x / S, z / S]), arch: arch && [arch.userData.at.x / S, arch.userData.at.z / S] };
  return group;
}

// A painted rectangle on the road: along-road [a0,a1] × across [b0,b1] around (x,z)
function paint(acc, terrain, x, z, tx, tz, nx, nz, a0, a1, b0, b1, col) {
  const P = (a, b) => { const px = x + tx * a + nx * b, pz = z + tz * a + nz * b; return [px, terrain.heightAt(px, pz) + 0.15, pz]; };
  const A = P(a0, b0), B = P(a1, b0), Cc = P(a1, b1), D = P(a0, b1);
  const up = (p, q, r) => ((q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]) > 0 ? acc.tri(p, q, r, col) : acc.tri(p, r, q, col));
  up(A, B, Cc); up(A, Cc, D);
}

// where footways cross campus roads (deduplicated)
// (one per ~40 real metres of road, off junctions, never on a slip road's merge)
function findCrossings(world, roads, inCampus, ground) {
  const out = [], GAP = 24;
  const cell = roads.cell;
  for (const p of world.paths) {
    if (p.b || p.u || !/^(footway|pedestrian|path)$/.test(p.k)) continue;
    for (let i = 1; i < p.p.length; i++) {
      const [ax, az] = p.p[i - 1], [bx, bz] = p.p[i];
      const seen = new Set();
      for (const [gx, gz] of [[ax, az], [bx, bz], [(ax + bx) / 2, (az + bz) / 2]]) {
        for (const s of roads.grid.get(Math.floor(gx / cell) + "," + Math.floor(gz / cell)) || []) {
          if (seen.has(s) || s.w < 5) continue;
          seen.add(s);
          const hit = segX(ax, az, bx, bz, s.ax, s.az, s.bx, s.bz);
          if (!hit) continue;
          const [x, z] = hit;
          if (!inCampus(x, z) || out.some((c) => Math.hypot(c.x - x, c.z - z) < GAP)) continue;
          const l = Math.hypot(s.bx - s.ax, s.bz - s.az) || 1, tx = (s.bx - s.ax) / l, tz = (s.bz - s.az) / l;
          // the painted area must not touch a road that crosses this one, and must sit on a straight
          if ([-1.8, 0, 1.8].some((a) => ground.on(x + tx * a, z + tz * a, null, 0.3, [tx, tz]))) continue;
          if ([-1.6, 1.6].some((a) => (roads.nearest(x + tx * a, z + tz * a, 8)?.d ?? 9) > 0.5)) continue;
          if ((world.nameSpots || []).some((n) => Math.hypot(n.x - x, n.z - z) < n.r + 2)) continue;
          out.push({ x, z, tx, tz, w: s.w, main: !!s.n });
        }
      }
    }
  }
  return out;
}
function segX(ax, az, bx, bz, cx, cz, dx, dz) {
  const r = [bx - ax, bz - az], s = [dx - cx, dz - cz], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * s[1] - (cz - az) * s[0]) / den, u = ((cx - ax) * r[1] - (cz - az) * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [ax + r[0] * t, az + r[1] * t] : null;
}

// ---------- main gate arch over Lingkungan Budi ----------
function mainArch(world, terrain, col, acc, fromEast) {
  const lb = world.roads.filter((r) => /^L[ie]ngkungan Budi/.test(r.n || "") && !r.elevated && !r.b);
  if (!lb.length) return null;
  // the east-most end of the road, then walk back along that way
  let best = null;
  for (const r of lb) for (const [i, p] of [[0, r.p[0]], [r.p.length - 1, r.p.at(-1)]]) if (!best || p[0] > best.p[0]) best = { r, i, p };
  const pts = best.i === 0 ? best.r.p : [...best.r.p].reverse();
  let d = fromEast, x = pts[0][0], z = pts[0][1], tx = 1, tz = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i], l = Math.hypot(bx - ax, bz - az);
    tx = (bx - ax) / l; tz = (bz - az) / l;
    if (d <= l) { x = ax + tx * d; z = az + tz * d; d = 0; break; }
    d -= l; x = bx; z = bz;
  }
  const nx = -tz, nz = tx;
  // span both carriageways if the road is mapped as two one-way halves
  let lo = -best.r.w / 2, hi = best.r.w / 2;
  for (const r of lb) {
    if (r === best.r) continue;
    for (let i = 1; i < r.p.length; i++) {
      const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i];
      const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
      const px = ax + ex * t, pz = az + ez * t, off = (px - x) * nx + (pz - z) * nz;
      if (Math.hypot(px - x, pz - z) < 22) { lo = Math.min(lo, off - r.w / 2); hi = Math.max(hi, off + r.w / 2); }
    }
  }
  lo -= 1.2; hi += 1.2;
  const mid = (lo + hi) / 2, span = hi - lo;
  const P = (o) => [x + nx * o, z + nz * o];
  const yaw = Math.atan2(nx, nz) + Math.PI / 2; // local x across the road
  const y0 = Math.min(terrain.heightAt(...P(lo)), terrain.heightAt(...P(hi)));
  const H = 6.2, BEAM = 1.3;
  for (const o of [lo, hi]) {
    const [px, pz] = P(o);
    box(acc, px, pz, 0.75, 0.75, y0 - 0.5, y0 + H, yaw, CREAM);
    box(acc, px, pz, 0.82, 0.82, y0 - 0.5, y0 + 1.0, yaw, CREAM.clone().multiplyScalar(0.85), false);
    col.addCircle({ x: px, z: pz, r: 1.0 });
    // smaller side pillar outside each main one
    const [sx, sz] = P(o + Math.sign(o - mid) * 2.2);
    box(acc, sx, sz, 0.45, 0.45, y0 - 0.5, y0 + 3.6, yaw, CREAM);
    col.addCircle({ x: sx, z: sz, r: 0.6 });
  }
  if (span > 14) { // median pillar between the carriageways
    const [mx, mz] = P(mid);
    box(acc, mx, mz, 0.5, 0.5, y0 - 0.5, y0 + H, yaw, CREAM);
    col.addCircle({ x: mx, z: mz, r: 0.7 });
  }
  const [cx, cz] = P(mid);
  // beam with a gold trim, and the Malay roof peak on top
  box(acc, cx, cz, span / 2 + 0.9, 0.8, y0 + H, y0 + H + BEAM, yaw, CREAM);
  box(acc, cx, cz, span / 2 + 0.95, 0.85, y0 + H - 0.12, y0 + H + 0.05, yaw, GOLD, false);
  gable(acc, cx, cz, nx, nz, span * 0.32, 0.95, y0 + H + BEAM, 2.6, CREAM, GOLD);

  // "UNIVERSITI MALAYA" in gold on both faces of the beam
  const cv = document.createElement("canvas");
  cv.width = 1024; cv.height = 96;
  const g = cv.getContext("2d");
  g.fillStyle = "#c9a24a";
  g.font = "bold 70px Georgia, 'Times New Roman', serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText("U N I V E R S I T I    M A L A Y A", 512, 52, 1000);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const pos = [], nor = [], uv = [];
  for (const sd of [1, -1]) {
    // face out along ±t (toward the traffic); "right" seen from that side
    const fx = tx * sd, fz = tz * sd, rx = fz, rz = -fx, w = Math.min(span, 22) / 2, h = 0.5, yc = y0 + H + BEAM / 2;
    const ox = cx + fx * 0.83, oz = cz + fz * 0.83;
    const Q = (a, b) => [ox + rx * w * a, yc + h * b, oz + rz * w * a];
    pos.push(...Q(-1, -1), ...Q(1, -1), ...Q(1, 1), ...Q(-1, -1), ...Q(1, 1), ...Q(-1, 1));
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    for (let k = 0; k < 6; k++) nor.push(fx, 0, fz);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, roughness: 0.4, metalness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.name = "um-arch-text";
  m.userData.at = { x, z };
  return m;
}

// a gable roof (triangular prism) along the road normal, ridge across the road
function gable(acc, cx, cz, nx, nz, halfLen, halfDepth, y, h, col, trim) {
  // local: a along the beam (across the road, direction (nx,nz)), b along the road
  const tx = nz, tz = -nx;
  const P = (a, b, yy) => [cx + nx * a + tx * b, yy, cz + nz * a + tz * b];
  for (const sd of [1, -1]) {
    // sloped roof face from the eave (b = ±halfDepth·1.3) up to the ridge (b = 0)
    const e = halfDepth * 1.3 * sd;
    const A = P(-halfLen, e, y), B = P(halfLen, e, y), Cc = P(halfLen, 0, y + h), D = P(-halfLen, 0, y + h);
    const up = (p, q, r) => {
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
      const ny = uz * vx - ux * vz;
      return ny > 0 ? acc.tri(p, q, r, trim) : acc.tri(p, r, q, trim);
    };
    up(A, B, Cc); up(A, Cc, D);
  }
  // triangular gable ends, facing ±(nx,nz)
  for (const sd of [1, -1]) {
    const a = halfLen * sd;
    const A = P(a, -halfDepth * 1.3, y), B = P(a, halfDepth * 1.3, y), T = P(a, 0, y + h);
    const ux = B[0] - A[0], uz = B[2] - A[2], vx = T[0] - A[0], vy = T[1] - A[1], vz = T[2] - A[2];
    const n = [ (B[1] - A[1]) * vz - uz * vy, uz * vx - ux * vz, ux * vy - (B[1] - A[1]) * vx ];
    (n[0] * nx + n[2] * nz) * sd > 0 ? acc.tri(A, B, T, col) : acc.tri(A, T, B, col);
  }
}

// ---------- state flag banners ----------
const STATES = ["johor", "selangor", "kedah", "perak", "pahang", "perlis", "sabah", "wp"];
function flagBanners(lamps) {
  if (!lamps.length) return null;
  const CW = 96, CH = 256;
  const cv = document.createElement("canvas");
  cv.width = CW * STATES.length; cv.height = CH;
  const g = cv.getContext("2d");
  STATES.forEach((s, i) => drawBanner(g, i * CW, 0, CW, CH, s));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const pos = [], nor = [], uv = [];
  lamps.forEach((l, i) => {
    const k = (i * 5 + Math.floor(l.x)) % STATES.length, u0 = k / STATES.length, u1 = (k + 1) / STATES.length;
    // hangs off the pole on the road side, in the plane of the arm (seen by the traffic)
    const a0 = 0.1, a1 = 0.62, y0 = l.y + 3.0, y1 = l.y + 4.7;
    const A = [l.x + l.ax * a0, y0, l.z + l.az * a0], B = [l.x + l.ax * a1, y0, l.z + l.az * a1];
    const Cc = [B[0], y1, B[2]], D = [A[0], y1, A[2]];
    pos.push(...A, ...B, ...Cc, ...A, ...Cc, ...D);
    uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
    for (let k2 = 0; k2 < 6; k2++) nor.push(l.az, 0, -l.ax);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
  m.name = "flag-banners";
  return m;
}

// simplified vertical state banners (colour fields + a crescent where the flag has one)
function drawBanner(g, x, y, w, h, s) {
  const band = (c, a, b) => { g.fillStyle = c; g.fillRect(x, y + h * a, w, h * (b - a) + 1); };
  const crescent = (cx, cy, r, c, bg) => {
    g.fillStyle = c; g.beginPath(); g.arc(x + cx * w, y + cy * h, r * w, 0, Math.PI * 2); g.fill();
    g.fillStyle = bg; g.beginPath(); g.arc(x + cx * w + r * w * 0.3, y + cy * h, r * w * 0.82, 0, Math.PI * 2); g.fill();
  };
  if (s === "johor") { band("#0a2a8a", 0, 1); band("#d01f2a", 0, 0.42); crescent(0.45, 0.2, 0.22, "#fff", "#d01f2a"); }
  else if (s === "selangor") { band("#f4c400", 0, 1); band("#d01f2a", 0, 0.5); crescent(0.45, 0.25, 0.22, "#fff", "#d01f2a"); }
  else if (s === "kedah") { band("#d01f2a", 0, 1); crescent(0.42, 0.25, 0.25, "#f4c400", "#d01f2a"); }
  else if (s === "perak") { band("#ffffff", 0, 0.34); band("#f4c400", 0.34, 0.67); band("#111111", 0.67, 1); }
  else if (s === "pahang") { band("#ffffff", 0, 0.5); band("#111111", 0.5, 1); }
  else if (s === "perlis") { band("#f4c400", 0, 0.5); band("#1a3f9c", 0.5, 1); }
  else if (s === "sabah") { band("#7fb8e6", 0, 0.25); band("#1a3f9c", 0.25, 0.5); band("#ffffff", 0.5, 0.75); band("#d01f2a", 0.75, 1); }
  else { band("#1a3f9c", 0, 0.34); band("#d01f2a", 0.34, 0.67); band("#ffffff", 0.67, 1); crescent(0.45, 0.2, 0.2, "#f4c400", "#1a3f9c"); }
  g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 3; g.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
}
