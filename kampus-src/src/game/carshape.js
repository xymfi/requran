// Vehicle bodies (forward = +z, left = +x), built as a loft: cross-sections along the length,
// joined into one smooth skin with real wheel arches. Windows, lamps, door lines and grilles are
// not modelled: they are drawn into the vehicle atlas (caratlas.js), and every face takes its
// picture from the side, front, rear or top view, whichever it faces.
import * as THREE from "three/webgpu";

export const WHEEL_R = 0.31;

// ---------- the lines of a car ----------
// p: L, W, H; base = sill height; belt = bottom of the windows; nose = top of the front face;
// cowl = foot of the windscreen; hood = bonnet length; ws / rs = run of the windscreen and the
// rear glass; tail = boot length (0 for a hatch); wf / wr = axles from the front and rear ends
export function carLines(p) {
  const F = p.L / 2, R = -F, base = p.base ?? 0.2, r = p.r ?? WHEEL_R;
  const zf = F - p.hood, roofF = zf - p.ws, zr = R + 0.07 + (p.tail || 0), roofR = zr + p.rs, cowl = p.cowl ?? p.belt + 0.05;
  const deck = p.tail ? p.belt + 0.05 : p.belt + 0.02;
  const pts = [[F, p.nose], [F - 0.1, p.nose + 0.07], [zf, cowl], [roofF, p.H - 0.035], [(roofF * 2 + roofR) / 3, p.H], [roofR, p.H - (p.tail ? 0.05 : 0.07)], [zr, deck]];
  if (p.tail) pts.push([R + 0.08, deck - 0.02], [R, p.belt - 0.08]);
  else pts.push([R, p.belt - 0.14]);
  const poly = (z) => {
    if (z >= F) return pts[0][1];
    for (let i = 1; i < pts.length; i++) if (z >= pts[i][0]) { const [a, ya] = pts[i - 1], [b, yb] = pts[i]; return ya + ((yb - ya) * (a - z)) / (a - b || 1); }
    return pts.at(-1)[1];
  };
  // centre line of the bonnet, screen, roof and tail, with its corners rounded off
  const top = (z) => {
    const w = Math.min(0.1, F - z, z - R);
    return w <= 0.001 ? poly(z) : (poly(z - w) + poly(z - w / 2) + poly(z) + poly(z + w / 2) + poly(z + w)) / 5;
  };
  const beltAt = (z) => Math.min(p.belt + 0.05 * (0.5 - z / p.L) - 0.02, top(z) - 0.045);
  const wheels = [F - p.wf, R + p.wr];
  const ra = r + 0.055;
  const bot = (z) => {
    for (const c of wheels) { const d = Math.abs(z - c); if (d <= ra + 1e-6) return r + Math.sqrt(Math.max(0, ra * ra - d * d)); }
    return base;
  };
  const half = (z) => { // half width in plan: the corners sweep in
    let h = p.W / 2;
    for (const [d, c, k] of [[F - z, 0.6, 0.17], [z - R, 0.45, 0.1]]) if (d < c) h *= 1 - k * (1 - Math.max(0, d) / c) ** 2.2;
    return h;
  };
  const cabin = (z) => Math.max(0, Math.min(1, (top(z) - beltAt(z) - 0.05) / (p.H - p.belt - 0.05)));
  const edgeY = (z) => top(z) - 0.03 - 0.03 * cabin(z); // where the side turns into the roof
  const edgeX = (z) => half(z) * (0.87 - (p.lean ?? 0.15) * cabin(z));
  return { ...p, F, R, base, r, ra, zf, zr, roofF, roofR, cowl, deck, top, beltAt, bot, half, cabin, edgeX, edgeY, wheels };
}

// ---------- loft ----------
// Skin: collects triangles with smooth normals and picture coordinates
export class Skin {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.idx = []; }

  // rows: cross-sections front to rear, each the half outline [[x, y, z], ...] from the bottom
  // edge over the shoulder to the middle (x = 0). view(nx, ny, nz) → a function (x, y, z) → [u, v].
  loft(rows, view) {
    const J = rows[0].length, C = 2 * J - 1, P = [];
    for (const r of rows) for (let c = 0; c < C; c++) { const [x, y, z] = r[c < J ? c : C - 1 - c]; P.push([c < J ? x : -x, y, z]); }
    const quads = [];
    for (let i = 0; i + 1 < rows.length; i++) for (let c = 0; c + 1 < C; c++) quads.push([i * C + c, i * C + c + 1, (i + 1) * C + c + 1, (i + 1) * C + c]);
    for (const [row, rev] of [[0, false], [rows.length - 1, true]]) // end faces: strips from side to side
      for (let j = 0; j + 1 < J; j++) {
        const o = row * C, q = [o + j, o + C - 1 - j, o + C - 2 - j, o + j + 1];
        quads.push(rev ? q.reverse() : q);
      }
    // which way round? the roof must face up
    const N = P.map(() => [0, 0, 0]);
    const cross = (a, b, c) => { const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]); return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; };
    const faceN = (q) => { const a = cross(P[q[0]], P[q[1]], P[q[2]]), b = cross(P[q[0]], P[q[2]], P[q[3]]); return a.map((v, k) => v + b[k]); };
    const midRow = rows.length >> 1, mid = quads[midRow * (C - 1) + J - 2], flip = faceN(mid)[1] < 0;
    const endFlip = faceN(quads[(rows.length - 1) * (C - 1)])[2] < 0;
    const ends = (rows.length - 1) * (C - 1);
    quads.forEach((q, i) => { if (i < ends ? flip : endFlip) q.reverse(); });
    const fn = quads.map(faceN);
    quads.forEach((q, i) => q.forEach((v) => fn[i].forEach((f, k) => (N[v][k] += f))));
    const seen = new Map();
    quads.forEach((q, i) => {
      const l = Math.hypot(...fn[i]);
      if (l < 1e-8) return;
      const pr = view(fn[i][0] / l, fn[i][1] / l, fn[i][2] / l);
      const v = q.map((k) => {
        const key = pr.id * 1e5 + k;
        if (!seen.has(key)) { seen.set(key, this.vert(P[k], N[k], pr(...P[k]))); }
        return seen.get(key);
      });
      this.idx.push(v[0], v[1], v[2], v[0], v[2], v[3]);
    });
    return this;
  }

  vert(p, n, uv) {
    const l = Math.hypot(...n) || 1;
    this.pos.push(...p); this.nor.push(n[0] / l, n[1] / l, n[2] / l); this.uv.push(...uv);
    return this.pos.length / 3 - 1;
  }

  // a flat four-sided face with one normal
  quad(a, b, c, d, n, uv) {
    const t = Array.isArray(uv[0]) ? uv : [uv, uv, uv, uv];
    const k = [a, b, c, d].map((p, i) => this.vert(p, n, t[i]));
    const u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]);
    const s = (u[1] * w[2] - u[2] * w[1]) * n[0] + (u[2] * w[0] - u[0] * w[2]) * n[1] + (u[0] * w[1] - u[1] * w[0]) * n[2];
    this.idx.push(...(s >= 0 ? [k[0], k[1], k[2], k[0], k[2], k[3]] : [k[0], k[2], k[1], k[0], k[3], k[2]]));
  }

  // floor and wheel wells under a loft: the well roof, its inner wall and the floor
  under(rows, inner, base, uv) {
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i][0], b = rows[i + 1][0], xi = Math.min(inner, a[0], b[0]);
      for (const s of [1, -1]) {
        this.quad([s * a[0], a[1], a[2]], [s * b[0], b[1], b[2]], [s * xi, b[1], b[2]], [s * xi, a[1], a[2]], [0, -1, 0], uv);
        if (Math.max(a[1], b[1]) > base + 0.02) this.quad([s * xi, a[1], a[2]], [s * xi, b[1], b[2]], [s * xi, base, b[2]], [s * xi, base, a[2]], [s, 0, 0], uv);
      }
      this.quad([-xi, base, a[2]], [xi, base, a[2]], [xi, base, b[2]], [-xi, base, b[2]], [0, -1, 0], uv);
    }
  }

  // any three.js geometry in one flat colour of the atlas
  add(g, uv) {
    const p = g.attributes.position, n = g.attributes.normal, o = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) this.vert([p.getX(i), p.getY(i), p.getZ(i)], [n.getX(i), n.getY(i), n.getZ(i)], uv);
    const ix = g.index ? g.index.array : [...Array(p.count).keys()];
    for (const i of ix) this.idx.push(o + i);
  }

  // a wheel: tread, rounded shoulder and a face that shows the rim picture. s = side (+1 left)
  wheel(x, y, z, r, w, s, seg, tile, black) {
    const ring = (rr, xx) => Array.from({ length: seg + 1 }, (_, i) => { const a = (i / seg) * Math.PI * 2; return [xx, y + rr * Math.cos(a), z + rr * Math.sin(a), Math.cos(a), Math.sin(a)]; });
    const out = x + (s * w) / 2, inn = x - (s * w) / 2;
    const rows = [ring(r, inn), ring(r, out - s * 0.03), ring(r * 0.95, out)];
    for (let k = 0; k < 2; k++) {
      const o = this.pos.length / 3;
      for (const row of [rows[k], rows[k + 1]]) for (const [a, b, c, ny, nz] of row) this.vert([a, b, c], [k ? s * 0.6 : 0, ny, nz], black);
      for (let i = 0; i < seg; i++) {
        const a = o + i, b = a + 1, c = a + seg + 1, d = c + 1;
        this.idx.push(...(s > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
      }
    }
    const at = (yy, zz) => [tile.u + (zz / r) * tile.k, tile.v - (yy / r) * tile.kv];
    const rim = 0.62, dish = s * Math.min(0.05, w * 0.18); // the rim sits a little inside the tyre
    const o = this.pos.length / 3;
    for (const [rr, xx] of [[0.95 * r, out], [rim * r, out - dish]]) for (const [a, b, c, ny, nz] of ring(rr, xx)) this.vert([a, b, c], [s, ny * 0.12, nz * 0.12], at(b - y, c - z));
    const m = this.vert([out - dish * 0.6, y, z], [s, 0, 0], at(0, 0));
    for (let i = 0; i < seg; i++) {
      const a = o + i, b = a + 1, c = a + seg + 1, d = c + 1;
      this.idx.push(...(s > 0 ? [a, b, c, b, d, c, c, d, m] : [a, c, b, b, c, d, c, m, d]));
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return g;
  }
}

// cross-sections of a car; `fine` false = the far version
export function carRows(c, fine = true) {
  const zs = [];
  const push = (z, gap = fine ? 0.045 : 0.12) => { if (z <= c.F && z >= c.R && !zs.some((o) => Math.abs(o - z) < gap)) zs.push(z); };
  for (const w of c.wheels) {
    for (const k of fine ? [-1, -0.86, -0.5, 0, 0.5, 0.86, 1] : [-1, -0.6, 0.6, 1]) push(w + k * c.ra, 0);
    push(w + c.ra + 0.012, 0); push(w - c.ra - 0.012, 0);
  }
  push(c.F, 0); push(c.R, 0);
  for (const z of [c.zf, c.roofF, c.roofR, c.zr, c.F - 0.1, c.R + 0.1]) push(z);
  if (fine) for (const z of [c.F - 0.04, c.F - 0.24, (c.zf + c.roofF) / 2, c.zf + 0.1, c.zf - 0.1, c.roofF + 0.09, c.roofF - 0.12, (c.roofF + c.roofR) / 2, c.roofR + 0.12, c.roofR - 0.08, (c.roofR + c.zr) / 2, c.zr + 0.07, c.R + 0.04, c.R + 0.25]) push(z);
  zs.sort((a, b) => b - a);
  // half width by height: tucked in at the sill, fullest below the door handles, in again at the belt
  const bulge = [[0, 0.945], [0.2, 0.985], [0.55, 1], [0.84, 0.985], [1, 0.94]];
  const side = (t) => { for (let i = 1; i < 5; i++) if (t <= bulge[i][0]) { const [a, x] = bulge[i - 1], [b, y] = bulge[i]; return x + ((y - x) * (t - a)) / (b - a); } return 0.94; };
  return zs.map((z) => {
    const h = c.half(z), t = c.top(z), b = c.beltAt(z), lo = Math.min(c.bot(z), b - 0.04), ex = c.edgeX(z), ey = c.edgeY(z);
    const at = (y) => [h * side(Math.max(0, (y - c.base) / (b - c.base))), y];
    const o = [at(lo)];
    for (const k of fine ? [0.2, 0.55, 0.85] : [0.5]) o.push(at(lo + (b - lo) * k));
    o.push([h * 0.94, b]);
    if (fine) o.push([ex + (h * 0.94 - ex) * 0.42 + 0.012 * c.cabin(z), b + (ey - b) * 0.6]);
    o.push([ex, ey]);
    if (fine) o.push([ex * 0.62, t - 0.012]);
    o.push([0, t]);
    // the bumpers stand out a little, the bonnet edge and tailgate lean back
    const df = c.F - z, dr = z - c.R;
    return o.map(([x, y]) => {
      const k = Math.max(0, (y - 0.45) / 0.6);
      return [x, y, z - (df < 0.3 ? 0.13 * k * k * (1 - df / 0.3) : 0) + (dr < 0.3 ? 0.08 * k * (1 - dr / 0.3) : 0)];
    });
  });
}
