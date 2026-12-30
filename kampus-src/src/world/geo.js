// Loads the pre-processed campus data and converts it to game space.
// Data files are in real metres (x = east, z = south). Game space = real × WORLD.scale.
import { WORLD } from "../config.js";

export async function loadData(onProgress) {
  const base = import.meta.env.BASE_URL;
  const get = async (f) => {
    const r = await fetch(base + "data/" + f);
    if (!r.ok) throw new Error("Gagal memuatkan " + f);
    return r.json();
  };
  onProgress?.("Memuatkan peta kampus…");
  const [campus, terrain] = await Promise.all([get("campus.json"), get("terrain.json")]);
  return { campus: toGameSpace(campus), terrain };
}

function toGameSpace(c) {
  const S = WORLD.scale;
  const pt = (p) => [p[0] * S, p[1] * S];
  const ring = (r) => r.map(pt);
  const poly = (o) => ({ ...o, p: ring(o.p), h: o.h?.map(ring) });
  const line = (o) => ({ ...o, p: ring(o.p), w: o.w * WORLD.roadScale });
  return {
    attribution: c.attribution,
    boundary: c.boundary.map(ring), // array of parcels, largest (main campus) first
    bounds: c.bounds.map((v) => v * S),
    buildings: c.buildings.map((b) => ({ ...b, p: ring(b.p), h: b.h?.map(ring) })),
    roads: c.roads.map(line),
    paths: c.paths.map(line),
    streams: c.streams.map((s) => ({ ...s, p: ring(s.p), w: s.w * S })),
    water: c.water.map(poly),
    green: c.green.map(poly),
    parking: c.parking.map(poly),
    pois: (c.pois || []).map((o) => ({ ...o, p: pt(o.p) })),
  };
}

// ---------- 2D polygon helpers (x,z arrays) ----------
export function pointInRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], zi = r[i][1], xj = r[j][0], zj = r[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPoly(x, z, p) {
  if (!pointInRing(x, z, p.p)) return false;
  if (p.h) for (const h of p.h) if (pointInRing(x, z, h)) return false;
  return true;
}

// Closest point on a ring's edges; returns [cx, cz, distance]
export function closestOnRing(x, z, r) {
  let best = Infinity, bx = 0, bz = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const ax = r[j][0], az = r[j][1], ex = r[i][0] - ax, ez = r[i][1] - az;
    const len2 = ex * ex + ez * ez || 1e-9;
    let t = ((x - ax) * ex + (z - az) * ez) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + ex * t, pz = az + ez * t;
    const d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < best) { best = d; bx = px; bz = pz; }
  }
  return [bx, bz, Math.sqrt(best)];
}

export function bbox(r) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, z] of r) { if (x < a) a = x; if (z < b) b = z; if (x > c) c = x; if (z > d) d = z; }
  return [a, b, c, d];
}

export function centroid(r) {
  let x = 0, z = 0;
  for (const p of r) { x += p[0]; z += p[1]; }
  return [x / r.length, z / r.length];
}

// Signed doubled area; > 0 means edge normal (dz, -dx) points outward
export function area2(r) {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

// Minimum-area oriented rectangle of a ring: { c:[x,z], u:[ux,uz] long axis, v short axis, L, W }
export function obb(r) {
  let best = null;
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length];
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.01) continue;
    const ux = (bx - ax) / l, uz = (bz - az) / l, vx = -uz, vz = ux;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of r) {
      const a = x * ux + z * uz, b = x * vx + z * vz;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area) best = { area, ux, uz, vx, vz, a0, a1, b0, b1 };
  }
  const { ux, uz, vx, vz, a0, a1, b0, b1 } = best;
  const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2, la = a1 - a0, lb = b1 - b0;
  const c = [ux * ca + vx * cb, uz * ca + vz * cb];
  return la >= lb
    ? { c, u: [ux, uz], v: [vx, vz], L: la, W: lb }
    : { c, u: [vx, vz], v: [ux, uz], L: lb, W: la };
}

export function hash(i) {
  let h = (i | 0) * 2654435761;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// A seeded random stream. hash() of consecutive numbers forms patterns when two or more draws
// are combined (points fall on spirals and rows); this does not.
export function random(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Offset a ring outward by d (mitre-limited). The water surface is drawn a bit
// larger than the lake so the carved terrain, not the polygon edge, forms the shore.
export function dilate(r, d) {
  const sgn = area2(r) > 0 ? 1 : -1, n = r.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = r[(i - 1 + n) % n], c = r[i], q = r[(i + 1) % n];
    const n1 = norm((c[1] - p[1]) * sgn, -(c[0] - p[0]) * sgn), n2 = norm((q[1] - c[1]) * sgn, -(q[0] - c[0]) * sgn);
    const m = norm(n1[0] + n2[0], n1[1] + n2[1]);
    const k = d / Math.max(0.35, m[0] * n1[0] + m[1] * n1[1]);
    out.push([c[0] + m[0] * k, c[1] + m[1] * k]);
  }
  return out;
}
const norm = (x, z) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
