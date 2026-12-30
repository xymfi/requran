// Faculty "identities" and facade detail, from the photo study (reference/STUDY.md):
// - every building gets a palette from its zone (block-code letter, its name, or the nearest
//   named building/POI): Sains yellow + blue, FSKTM white + purple, Kejuruteraan teal, ...
// - sun-shade ledges ("eyebrows") at every floor and coloured columns go into the shared
//   building mesh (no extra draw calls)
// - split air-con units are instanced, in spatial chunks so they frustum-cull
// - block codes (J03, I02, M16 …) are painted on one wall from a small canvas atlas
// - the honeycomb breeze-block screens of FSSS/APM are drawn in the shader (attribute "pat")
import * as THREE from "three/webgpu";
import { QUALITY, WORLD } from "../config.js";
import { area2, centroid, hash, obb, pointInPoly } from "./geo.js";

const LOW = QUALITY === "low";
// ?detail=0 turns the extra facade geometry off (performance comparisons)
export const DETAIL = new URLSearchParams(location.search).get("detail") !== "0";
const FH = WORLD.floorHeight;

// wall colours, window band, trim (columns), flat-roof colour; flags: cols (columns), brows
// (sun-shade ledges), screen (honeycomb facade on long walls), ac (air-con density)
const Z = (o) => ({ brows: true, cols: false, ac: 0.14, ...o, wall: o.wall.map((c) => new THREE.Color(c)), win: new THREE.Color(o.win), trim: new THREE.Color(o.trim), roof: o.roof != null ? new THREE.Color(o.roof) : null });
export const ZONES = {
  sains: Z({ wall: [0xe8d38e, 0xecdb9e, 0xe2cb80], win: 0x5d7c96, trim: 0x2f63b0, roof: 0x3d6cb8, cols: true, hip: 0x3d6cb8 }),
  sastera: Z({ wall: [0xebdfb8, 0xe5d5a6], win: 0x6c7c86, trim: 0xc7a96c, roof: 0x8c8f93, screen: true }),
  didik: Z({ wall: [0xf1efe9, 0xe8e6df], win: 0x5a7996, trim: 0x2b4a7a, roof: 0x7f8387 }),
  eng: Z({ wall: [0xe9ebeb, 0xdfe3e4], win: 0x557a90, trim: 0x1c8db0, roof: 0x8c8f93, cols: true }),
  fsktm: Z({ wall: [0xf4f1f3], win: 0x607892, trim: 0x93409f, roof: 0x8c8f93, cols: true, hip: 0x7a3d8a }),
  med: Z({ wall: [0xf3f3f0, 0xe7e9ea], win: 0x557ea8, trim: 0x9ba7b3, roof: 0x8c8f93 }),
  law: Z({ wall: [0xe9d7b5, 0xecd3c4], win: 0x6a7983, trim: 0xa0503c, roof: 0xa9553e, hip: 0xa9553e }),
  biz: Z({ wall: [0xf1f0eb], win: 0x5d7386, trim: 0x47525d, roof: 0x4b535d, hip: 0x4b535d }),
  sport: Z({ wall: [0xf3f0e7, 0xeae5d5], win: 0x68829a, trim: 0x2f5fb0, roof: 0x2f5fb0, cols: true, hip: 0x2f5fb0 }),
  api: Z({ wall: [0xdadd79, 0xd0d76d], win: 0x5d7985, trim: 0x3e8a4b, roof: 0x3e8a4b, cols: true, hip: 0x3e8a4b }),
  asasi: Z({ wall: [0xf2eadc], win: 0x6a7e8b, trim: 0xd27a5a, roof: 0x8c8f93, cols: true }),
  modern: Z({ wall: [0xe5e9ed, 0xdce1e5], win: 0x4c7898, trim: 0xb7c0c9, roof: 0x9aa1a8, brows: false, ac: 0 }),
  res: Z({ wall: [0xefe1c6, 0xf1d7be, 0xe9d2a6, 0xf3e6cf, 0xe7c8a6], win: 0x6b7983, trim: 0x9a6a4a, roof: 0x8c8f93, ac: 0.05 }),
};

// first match wins (names from OSM: "J03 - Dewan Kuliah 4", "Jabatan Fizik", …)
const RULES = [
  ["res", /Kolej|KK\d|Rumah Pengetua|Asrama|Rumah Kediaman|Dewan Makan|Flat Penyelia/i],
  ["modern", /^G2\d|Alam Bina|Canseleri|Berimpak Tinggi|^J33|Inkubator|Azman Hashim/i],
  ["api", /^API |Pengajian Islam|Surau API|APIUM/i],
  ["fsktm", /^M1\d|Sains Komputer|FSKTM/i],
  ["eng", /Kejuruteraan|Engineering|CAD Computer|Blok Struktur|Blok Ukur/i],
  ["med", /^F\d\d|PPUM|Perubatan|Pergigian|Farmasi|Kejururawatan|Pharmac|Biomedical|Forensic|Rehabilitation|Menara (Utama|Timur|Selatan)|Clinical/i],
  ["law", /^C0\d|Undang/i],
  ["biz", /Ekonomi|Perniagaan|Business|Perakaunan/i],
  ["sport", /^P0\d|^D2\d|Sukan|Arena|Squa|Jimnasium|Gelanggang|Kolam Renang/i],
  ["didik", /^I(09|1\d)|Pendidikan/i],
  ["sastera", /^I0[1-8]|Sastera|Sejarah|Geografi|Inggeris|Pengajian (Asia|India|Cina|Media|Melayu)|Antropologi|Keadilan Sosial|Za'ba/i],
  ["sains", /^J\d\d|^H1\d|Institut Sains|Jabatan (Kimia|Fizik|Geolog)|Pengajian Sains|Fakulti Sains\b/i],
  ["asasi", /^B\d\d|PASUM|Asasi/i],
];
const RES_TYPES = /^(dormitory|apartments|residential|house|detached|terrace|bungalow|yes;house)$/;
const byName = (n) => (n ? RULES.find(([, re]) => re.test(n))?.[0] : undefined);

// zone key for every building (null = generic campus palette)
export function assignZones(world) {
  const seeds = [];
  for (const b of world.buildings) {
    const z = byName(b.n);
    if (z) seeds.push({ z, c: centroid(b.p) });
  }
  for (const p of world.pois) {
    const z = byName(p.n);
    if (z) seeds.push({ z, c: p.p });
  }
  const R = 150 * WORLD.scale; // a faculty's unnamed blocks sit close to its named ones
  for (const b of world.buildings) {
    let z = byName(b.n) || (b.t === "hospital" ? "med" : RES_TYPES.test(b.t || "") ? "res" : null);
    if (!z && b.t !== "roof" && b.t !== "carport") {
      const [cx, cz] = centroid(b.p);
      let best = R * R;
      for (const s of seeds) {
        const d = (s.c[0] - cx) ** 2 + (s.c[1] - cz) ** 2;
        if (d < best) { best = d; z = s.z; }
      }
    }
    b.zone = z || null;
  }
}

// ---------- geometry helpers that append to a MeshAcc ----------
// horizontal quad (a,b,c,d in order around), facing up or down
export function hquad(acc, a, b, c, d, y, up, col) {
  const A = [a[0], y, a[1]], B = [b[0], y, b[1]], C = [c[0], y, c[1]], D = [d[0], y, d[1]];
  // triangle normal = (B-A)×(C-A); flip the winding until it points the way we want
  const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
  if ((ny > 0) === up) { acc.tri(A, B, C, col); acc.tri(A, C, D, col); }
  else { acc.tri(A, C, B, col); acc.tri(A, D, C, col); }
}

// vertical quad a→b that faces (nx,nz): MeshAcc.wall(p, q) faces (dz, −dx) of q − p
export function wallFacing(acc, a, b, y0, y1, nx, nz, col) {
  const ok = (b[1] - a[1]) * nx - (b[0] - a[0]) * nz > 0;
  ok ? acc.wall(a[0], a[1], b[0], b[1], y0, y1, nx, nz, col) : acc.wall(b[0], b[1], a[0], a[1], y0, y1, nx, nz, col);
}

// a vertical box (column) of half-size h at (x,z), y0..y1
function column(acc, x, z, h, y0, y1, col) {
  const p = [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]];
  const n = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  for (let i = 0; i < 4; i++) {
    wallFacing(acc, p[i], p[(i + 1) % 4], y0, y1, n[i][0], n[i][1], col);
  }
  hquad(acc, p[0], p[1], p[2], p[3], y1, true, col);
}

// an oriented box: centre (x,z), half sizes along its own axes, rotated by yaw (0 = +z forward)
export function box(acc, x, z, hx, hz, y0, y1, yaw, col, top = true) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const P = (a, b) => [x + a * c + b * s, z - a * s + b * c];
  const p = [P(-hx, -hz), P(hx, -hz), P(hx, hz), P(-hx, hz)];
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4], mx = (a[0] + b[0]) / 2 - x, mz = (a[1] + b[1]) / 2 - z, l = Math.hypot(mx, mz) || 1;
    wallFacing(acc, a, b, y0, y1, mx / l, mz / l, col);
  }
  if (top) hquad(acc, p[0], p[1], p[2], p[3], y1, true, col);
}

// Nearest-road lookups (game space) for placing porches and signs
export class RoadIndex {
  constructor(roads, cell = 25) {
    this.cell = cell;
    this.grid = new Map();
    for (const r of roads) {
      if (r.elevated || r.b || r.u || /^(motorway|trunk)/.test(r.k)) continue;
      for (let i = 1; i < r.p.length; i++) {
        const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i];
        const seg = { ax, az, bx, bz, w: r.w, n: r.n };
        const x0 = Math.floor(Math.min(ax, bx) / cell), x1 = Math.floor(Math.max(ax, bx) / cell);
        const z0 = Math.floor(Math.min(az, bz) / cell), z1 = Math.floor(Math.max(az, bz) / cell);
        for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
          const k = gx + "," + gz;
          (this.grid.get(k) || this.grid.set(k, []).get(k)).push(seg);
        }
      }
    }
  }
  // closest point on a road centre line within maxD: { x, z, d, w, tx, tz }
  nearest(x, z, maxD = 60) {
    const c = this.cell, r = Math.ceil(maxD / c), gx = Math.floor(x / c), gz = Math.floor(z / c);
    let best = null;
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      for (const s of this.grid.get(gx + i + "," + (gz + j)) || []) {
        const ex = s.bx - s.ax, ez = s.bz - s.az, l2 = ex * ex + ez * ez || 1;
        const t = Math.max(0, Math.min(1, ((x - s.ax) * ex + (z - s.az) * ez) / l2));
        const px = s.ax + ex * t, pz = s.az + ez * t, d = Math.hypot(px - x, pz - z);
        if (d < maxD && (!best || d < best.d)) { const l = Math.sqrt(l2); best = { x: px, z: pz, d, w: s.w, tx: ex / l, tz: ez / l, n: s.n }; }
      }
    }
    return best;
  }
}

// outward wall edges of a footprint: [{ax,az,bx,bz,len,nx,nz}]
export function edgesOf(ring) {
  const sgn = area2(ring) > 0 ? 1 : -1, out = [];
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    out.push({ ax, az, bx, bz, len, ux: dx / len, uz: dz / len, nx: (dz / len) * sgn, nz: (-dx / len) * sgn });
  }
  return out;
}

// is this wall drawn as a honeycomb screen (long walls of "screen" zones)?
export const isScreenWall = (zone, levels, len) => !!zone?.screen && levels >= 2 && len >= 9;

/**
 * Ledges, columns, air-con units and the block-code decal for one building.
 * out = { ac: [], codes: [] } collects the instanced/decal parts.
 */
export function decorate(acc, b, bi, zone, { gMax, yb, top, levels, wall }, out) {
  if (!DETAIL || b.t === "shed" || b.t === "greenhouse") return;
  const edges = edgesOf(b.p);
  const D = 0.55, T = 0.14; // ledge depth and thickness (m)
  const browC = wall.clone().multiplyScalar(0.94);
  const trim = zone?.trim;

  // sun-shade ledges over every floor's window band
  if ((zone ? zone.brows : true) && levels >= 2) {
    for (const e of edges) {
      if (e.len < 2.2 || isScreenWall(zone, levels, e.len)) continue;
      const a = [e.ax - e.ux * D * 0.5, e.az - e.uz * D * 0.5], bb = [e.bx + e.ux * D * 0.5, e.bz + e.uz * D * 0.5];
      const a2 = [a[0] + e.nx * D, a[1] + e.nz * D], b2 = [bb[0] + e.nx * D, bb[1] + e.nz * D];
      for (let f = 0; f < levels; f++) {
        const y = gMax + f * FH + FH * 0.74;
        wallFacing(acc, a2, b2, y, y + T, e.nx, e.nz, browC); // front lip
        hquad(acc, a, bb, b2, a2, y, false, browC.clone().multiplyScalar(0.8)); // underside (seen from the street)
        if (!LOW) hquad(acc, a, bb, b2, a2, y + T, true, browC);
      }
    }
  }

  // columns in the faculty's trim colour: at the corners and every ~7 m on long walls
  if (zone?.cols && levels >= 2) {
    const h = 0.26, off = 0.18;
    for (const e of edges) {
      if (e.len < 2.5) continue;
      const n = e.len >= 9 ? Math.round(e.len / 7) : 1;
      for (let k = 0; k < n; k++) {
        const t = (k / n) * e.len;
        column(acc, e.ax + e.ux * t + e.nx * off, e.az + e.uz * t + e.nz * off, h, yb, top + 0.25, trim);
      }
    }
  }

  // entrance porch on the wall that faces the nearest road: a flat canopy on two columns
  // over a short flight of steps (the typical UM faculty entrance)
  if (zone && zone !== ZONES.res && levels >= 2 && out.roads) {
    const [cx, cz] = centroid(b.p);
    const rd = out.roads.nearest(cx, cz, 90);
    if (rd) {
      let e = null, bestDot = 0.35;
      for (const q of edges) {
        if (q.len < 7) continue;
        const mx = (q.ax + q.bx) / 2, mz = (q.az + q.bz) / 2, dx = rd.x - mx, dz = rd.z - mz, l = Math.hypot(dx, dz) || 1;
        const dot = (q.nx * dx + q.nz * dz) / l + q.len * 0.004;
        if (dot > bestDot) { bestDot = dot; e = q; }
      }
      if (e) {
        const W = Math.min(6.5, e.len * 0.45) / 2, Dp = 3.2, yTop = gMax + FH * 0.98;
        const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2, yaw = Math.atan2(e.nx, e.nz);
        const slab = zone.cols ? trim : wall.clone().multiplyScalar(0.9), post = zone.cols ? trim : new THREE.Color(0xf0eee8);
        // canopy: box centred Dp/2 out from the wall; local x along the wall, z outward
        box(acc, mx + e.nx * Dp / 2, mz + e.nz * Dp / 2, W, Dp / 2, yTop, yTop + 0.35, yaw, slab);
        hquad(acc, ...[[-W, 0], [W, 0], [W, Dp], [-W, Dp]].map(([a, bb]) => [mx + e.ux * a + e.nx * bb, mz + e.uz * a + e.nz * bb]), yTop - 0.001, false, slab.clone().multiplyScalar(0.75));
        for (const sgn of [-1, 1]) {
          const px = mx + e.ux * sgn * (W - 0.3) + e.nx * (Dp - 0.3), pz = mz + e.uz * sgn * (W - 0.3) + e.nz * (Dp - 0.3);
          box(acc, px, pz, 0.18, 0.18, gMax - 0.6, yTop, yaw, post, false);
          out.colliders.push({ x: px, z: pz, r: 0.3 });
        }
        // steps: three treads stepping down from the floor level
        const stone = new THREE.Color(0xc9c4ba);
        for (let k = 0; k < 3; k++) box(acc, mx + e.nx * (0.6 + k * 0.45), mz + e.nz * (0.6 + k * 0.45), W - 0.4, 0.6 + 0.0, gMax - 0.8, gMax + 0.45 - k * 0.15, yaw, stone);
      }
    }
  }

  // split air-con units under the windows
  const pAC = (zone ? zone.ac : 0.12) * (LOW ? 0.5 : 1);
  if (pAC > 0 && b.t !== "roof") {
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (e.len < 3 || isScreenWall(zone, levels, e.len)) continue;
      const cells = Math.floor(e.len / 2.6);
      for (let f = 0; f < Math.min(levels, 8); f++) {
        for (let k = 0; k < cells; k++) {
          if (hash(bi * 977 + i * 131 + f * 17 + k * 7 + 3) > pAC) continue;
          const t = ((k + 0.5) / cells) * e.len;
          const y = f === 0 ? gMax + 0.3 : gMax + f * FH + 0.02;
          out.ac.push(e.ax + e.ux * t + e.nx * 0.17, y, e.az + e.uz * t + e.nz * 0.17, Math.atan2(e.nx, e.nz));
        }
      }
    }
  }

  // block code painted high on the longest wall, near its left end
  const m = /^([A-Z]\d{2}[A-Z]?)\b/.exec(b.n || "");
  if (m && edges.length) {
    const e = edges.reduce((p, q) => (q.len > p.len ? q : p));
    if (e.len > 5) {
      const w = 2.1, hgt = 1.05;
      // seen from outside, "right" along the wall is (nz, -nx)
      const rx = e.nz, rz = -e.nx;
      const along = (rx * e.ux + rz * e.uz) > 0 ? 1.0 + w / 2 + 0.6 : e.len - (1.0 + w / 2 + 0.6);
      const cx = e.ax + e.ux * along + e.nx * 0.06, cz = e.az + e.uz * along + e.nz * 0.06;
      const cy = top - (levels >= 2 ? 0.8 : 0.9);
      out.codes.push({ text: m[1], cx, cy, cz, rx, rz, nx: e.nx, nz: e.nz, w, h: hgt, color: zone === ZONES.sains || zone === ZONES.sport ? 0x23488a : 0x33373f });
    }
  }
}

/**
 * Flat roofs (UPGRADE-PLAN.md Phase B, from the photo study): a concrete coping proud of the
 * wall along the roof edge (a crisp shadow line), a stair/lift tower on taller blocks, a water
 * tank room on most, and dark drainpipes down some corners. All in the shared building mesh.
 * surf: the wall surface layer for the towers.
 */
export function roofKit(acc, b, bi, { yb, top, levels, wall, surf }) {
  if (!DETAIL) return;
  const edges = edgesOf(b.p), keep = acc.surf;
  if (!LOW) {
    const cap = wall.clone().multiplyScalar(0.88), under = cap.clone().multiplyScalar(0.7), o = 0.09, y0 = top - 0.28, y1 = top + 0.12;
    for (const e of edges) {
      if (e.len < 1) continue;
      const A = [e.ax, e.az], B = [e.bx, e.bz];
      const a = [e.ax + (e.nx - e.ux) * o, e.az + (e.nz - e.uz) * o], bb = [e.bx + (e.nx + e.ux) * o, e.bz + (e.nz + e.uz) * o];
      wallFacing(acc, a, bb, y0, y1, e.nx, e.nz, cap);
      hquad(acc, A, B, bb, a, y1, true, cap);
      hquad(acc, A, B, bb, a, y0, false, under);
      wallFacing(acc, A, B, top, y1, -e.nx, -e.nz, cap); // inner face, seen from above
    }
  }
  const area = Math.abs(area2(b.p)) / 2;
  if (levels >= 2 && area > 160) {
    const o = obb(b.p), yaw = Math.atan2(o.u[0], o.u[1]);
    // a box on the roof at (fa, fb) of the half-length/half-width, only if it fits the footprint
    const place = (fa, fb, hl, hw, h, col) => {
      const at = (a, w) => [o.c[0] + o.u[0] * a + o.v[0] * w, o.c[1] + o.u[1] * a + o.v[1] * w];
      const ca = fa * (o.L / 2 - hl - 1), cb = fb * (o.W / 2 - hw - 1);
      if (o.L / 2 - hl - 1 < 0 || o.W / 2 - hw - 1 < 0) return;
      for (const [sa, sb] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) if (!pointInPoly(...at(ca + sa * hl, cb + sb * hw), b)) return; // b has p (outline) and h (courtyards)
      const [x, z] = at(ca, cb);
      box(acc, x, z, hw, hl, top - 0.1, top + h, yaw, col);
    };
    acc.surf = surf;
    if (levels >= 3 && hash(bi + 61) < 0.8) place(hash(bi + 62) < 0.5 ? 0.6 : -0.6, 0, 2.4, 1.9, 3.1, wall.clone().multiplyScalar(0.96));
    if (hash(bi + 63) < 0.7) place(hash(bi + 64) < 0.5 ? -0.2 : 0.25, hash(bi + 65) < 0.5 ? 0.35 : -0.35, 1.5, 1.1, 1.7, new THREE.Color(0xbfc1bf));
  }
  // drainpipes: down the start corner of the longer walls, up to four per building
  acc.surf = -1;
  const pipe = new THREE.Color(0x5d6266);
  let n = 0;
  for (const e of edges) {
    if (e.len < 8 || n >= 4 || hash(bi * 13 + n * 7 + e.len) < 0.35) continue;
    n++;
    const x = e.ax + e.ux * 0.35 + e.nx * 0.12, z = e.az + e.uz * 0.35 + e.nz * 0.12;
    box(acc, x, z, 0.06, 0.06, yb, top - 0.05, Math.atan2(e.nx, e.nz), pipe, false);
  }
  acc.surf = keep;
}

// ---------- instanced air-con units ----------
export function buildAC(list) {
  const group = new THREE.Group();
  group.name = "aircon";
  if (!list.length) return group;
  const geo = new THREE.BoxGeometry(0.78, 0.52, 0.28);
  geo.translate(0, 0.26, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.7 });
  // spatial chunks so each InstancedMesh's bounding sphere is small and culls well
  const CH = 160, chunks = new Map();
  for (let i = 0; i < list.length; i += 4) {
    const k = Math.floor(list[i] / CH) + "," + Math.floor(list[i + 2] / CH);
    (chunks.get(k) || chunks.set(k, []).get(k)).push(i);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (const idx of chunks.values()) {
    const im = new THREE.InstancedMesh(geo, mat, idx.length);
    idx.forEach((i, j) => {
      p.set(list[i], list[i + 1], list[i + 2]);
      q.setFromAxisAngle(up, list[i + 3]);
      im.setMatrixAt(j, m4.compose(p, q, s));
    });
    im.computeBoundingSphere();
    im.receiveShadow = true;
    group.add(im);
  }
  return group;
}

// ---------- block-code decals from one canvas atlas ----------
export function buildCodes(codes) {
  if (!codes.length) return null;
  const texts = [...new Set(codes.map((c) => c.text))];
  const COLS = 16, CW = 128, CHT = 64, rows = Math.ceil(texts.length / COLS);
  const cv = document.createElement("canvas");
  cv.width = COLS * CW;
  cv.height = rows * CHT;
  const g = cv.getContext("2d");
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "bold 52px Arial, Helvetica, sans-serif";
  texts.forEach((t, i) => g.fillText(t, (i % COLS) * CW + CW / 2, Math.floor(i / COLS) * CHT + CHT / 2 + 3, CW - 10));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  const pos = [], nor = [], uv = [], col = [], c = new THREE.Color();
  for (const d of codes) {
    const i = texts.indexOf(d.text);
    const u0 = (i % COLS) / COLS, u1 = u0 + 1 / COLS;
    const v1 = 1 - Math.floor(i / COLS) / rows, v0 = v1 - 1 / rows;
    const hw = d.w / 2, hh = d.h / 2;
    const P = (sx, sy) => [d.cx + d.rx * hw * sx, d.cy + hh * sy, d.cz + d.rz * hw * sx];
    const [A, B, C, D] = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
    pos.push(...A, ...B, ...C, ...A, ...C, ...D);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    c.set(d.color);
    for (let k = 0; k < 6; k++) { nor.push(d.nx, 0, d.nz); col.push(c.r, c.g, c.b); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, alphaTest: 0.5, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "block-codes";
  mesh.receiveShadow = true;
  return mesh;
}
