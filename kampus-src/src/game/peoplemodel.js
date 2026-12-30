// The students' bodies: one mesh for brothers and one for sisters, each with every garment and
// bag it can wear. Built from rings (feet on y = 0, facing +z, left = +x, metres). Each vertex
// says how it follows the joints; people.js bends them in the vertex shader.
//   sk  = kind (0 trunk, 1 arm, 2 leg, 3 skirt), shoulder/hip weight, elbow/knee weight, spine weight
//   sk2 = colour slot, garment (0 = always worn), head weight (legs: ankle weight), baked shade
import * as THREE from "three/webgpu";

export const SLOT = { skin: 0, top: 1, bottom: 2, head: 3, bag: 4, shoe: 5, accent: 6 };
// garments that can be switched on (bit numbers; 0 = always on)
export const WEAR = { collar: 1, tunic: 2, sampin: 3, hair: 4, hair2: 5, kopiah: 6, backpack: 7, sling: 8, kurung: 2, bawal: 4, labuh: 5, tote: 6 };
// joints of the rest pose
export const JOINTS = {
  m: { hip: [0.092, 0.9], knee: [0.1, 0.48], ankle: 0.09, shoulder: [0.182, 1.405], elbow: [0.213, 1.14], neck: 1.47, spine: 0.98, face: 1.485 },
  f: { hip: [0.085, 0.84], knee: [0.09, 0.45], ankle: 0.08, shoulder: [0.155, 1.3], elbow: [0.185, 1.055], neck: 1.36, spine: 0.92, face: 1.375 },
};
const ramp = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

class Sculpt {
  constructor() { this.pos = []; this.sk = []; this.sk2 = []; this.uv = []; this.idx = []; }

  // rings: arrays of points (all the same length, closed loops); weigh(p) → [kind, root, joint, spine, head]
  loft(rings, { slot, wear = 0, weigh, shade = () => 1, cap = [true, true], uv = null }) {
    const o = this.pos.length / 3, n = rings[0].length;
    const vert = (p) => {
      const [k, a, b, s, h = 0] = weigh(p);
      this.pos.push(...p); this.sk.push(k, a, b, s); this.sk2.push(slot, wear, h, shade(p)); this.uv.push(...(uv ? uv(p) : [-1, -1]));
      return this.pos.length / 3 - 1;
    };
    for (const r of rings) r.forEach(vert);
    const tris = [];
    for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < n; j++) {
      const a = o + i * n + j, b = o + i * n + ((j + 1) % n), c = a + n, d = b + n;
      tris.push(a, b, c, b, d, c);
    }
    [0, rings.length - 1].forEach((i, e) => {
      if (!cap[e]) return;
      const r = rings[i], m = vert([0, 1, 2].map((k) => r.reduce((t, p) => t + p[k], 0) / n));
      for (let j = 0; j < n; j++) { const a = o + i * n + j, b = o + i * n + ((j + 1) % n); tris.push(...(e ? [a, b, m] : [b, a, m])); }
    });
    // face outwards: the signed volume of the closed shape must be positive
    let vol = 0;
    const c = [0, 1, 2].map((k) => { let t = 0; for (let i = o; i < this.pos.length / 3; i++) t += this.pos[i * 3 + k]; return t / (this.pos.length / 3 - o); });
    const P = (i) => [0, 1, 2].map((k) => this.pos[i * 3 + k] - c[k]);
    for (let i = 0; i < tris.length; i += 3) { const [a, b, d] = [P(tris[i]), P(tris[i + 1]), P(tris[i + 2])]; vol += a[0] * (b[1] * d[2] - b[2] * d[1]) + a[1] * (b[2] * d[0] - b[0] * d[2]) + a[2] * (b[0] * d[1] - b[1] * d[0]); }
    if (vol < 0) for (let i = 0; i < tris.length; i += 3) [tris[i], tris[i + 1]] = [tris[i + 1], tris[i]];
    this.idx.push(...tris);
  }

  geometry() {
    const g = new THREE.BufferGeometry(), f = (a, n) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute("position", f(this.pos, 3)); g.setIndex(this.idx);
    g.computeVertexNormals();
    // garment data in one buffer (WebGPU allows only 8)
    const n = this.pos.length / 3, d = new Float32Array(n * 10);
    for (let i = 0; i < n; i++) { d.set(this.sk.slice(i * 4, i * 4 + 4), i * 10); d.set(this.sk2.slice(i * 4, i * 4 + 4), i * 10 + 4); d.set(this.uv.slice(i * 2, i * 2 + 2), i * 10 + 8); }
    const b = new THREE.InterleavedBuffer(d, 10);
    g.setAttribute("sk", new THREE.InterleavedBufferAttribute(b, 4, 0));
    g.setAttribute("sk2", new THREE.InterleavedBufferAttribute(b, 4, 4));
    g.setAttribute("fuv", new THREE.InterleavedBufferAttribute(b, 2, 8));
    return g;
  }
}

// a horizontal ring [y, rx, rz, cx = 0, cz = 0, squareness = 2]
const ring = (seg, [y, rx, rz, cx = 0, cz = 0, q = 2]) => Array.from({ length: seg }, (_, i) => {
  const a = (i / seg) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a), e = 2 / q;
  return [cx + Math.sign(s) * Math.abs(s) ** e * rx, y, cz + Math.sign(c) * Math.abs(c) ** e * rz];
});
const rings = (seg, list, sx = 1) => list.map((r) => ring(seg, [r[0], r[1], r[2], (r[3] || 0) * sx, r[4], r[5]]));
// radius table lookup: [[y, a, b], ...] from high to low
const table = (t, y) => { for (let i = 1; i < t.length; i++) if (y >= t[i][0]) { const [a, ...A] = t[i - 1], [b, ...B] = t[i], k = Math.max(0, Math.min(1, (a - y) / (a - b))); return A.map((v, j) => v + (B[j] - v) * k); } return t.at(-1).slice(1); };
// a flat strap along points
const strap = (pts, w, t) => pts.map((p, i) => {
  const a = new THREE.Vector3(...pts[Math.max(0, i - 1)]), b = new THREE.Vector3(...pts[Math.min(pts.length - 1, i + 1)]), d = b.sub(a).normalize();
  const out = new THREE.Vector3(p[0] * 0.4, 0, p[2]).addScaledVector(d, -(p[0] * 0.4 * d.x + p[2] * d.z)).normalize(), side = d.clone().cross(out);
  return [[-w, -t], [w, -t], [w, t], [-w, t]].map(([u, v]) => new THREE.Vector3(...p).addScaledVector(side, u).addScaledVector(out, v).toArray());
});
const box = (x, y0, y1, z, w, d, seg = 8) => rings(seg, [[y0, w * 0.86, d * 0.8, x, z, 5], [y0 + 0.03, w, d, x, z, 5], [(y0 + y1) / 2, w, d * 1.08, x, z, 5], [y1 - 0.05, w * 0.97, d, x, z, 5], [y1, w * 0.72, d * 0.6, x, z, 4]]);

// ---------- shared parts ----------
const HEAD = [[0.236, 0.03, 0.045, -0.012], [0.225, 0.052, 0.07, -0.01], [0.2, 0.071, 0.092, -0.007], [0.165, 0.079, 0.101, -0.003], [0.125, 0.079, 0.1, 0], [0.09, 0.075, 0.095, 0.003], [0.055, 0.068, 0.086, 0.008], [0.028, 0.054, 0.07, 0.016], [0.008, 0.036, 0.046, 0.026], [0, 0.018, 0.024, 0.032]];
function head(s, J, k, cell) {
  const y0 = J.face, w = () => [0, 0, 0, 1, 1], S = 14;
  s.loft(rings(S, HEAD.map(([y, a, b, z]) => [y0 + y * k, a * k, b * k, 0, z * k, 2.15])), {
    slot: SLOT.skin, weigh: w, shade: (p) => 0.78 + 0.22 * ramp(y0 - 0.01, y0 + 0.05, p[1]),
    uv: (p) => [(p[0] / (0.19 * k) + 0.5) * 0.25 + cell * 0.25, (p[1] - y0) / (0.25 * k)],
  });
  s.loft([[0.115, 0.005, 0.005, 0.098], [0.086, 0.009, 0.012, 0.097], [0.075, 0.012, 0.011, 0.095], [0.069, 0.005, 0.005, 0.091]].map(([y, a, b, z]) => ring(6, [y0 + y * k, a * k, b * k, 0, z * k])), { slot: SLOT.skin, weigh: w }); // nose
}
function arms(s, J, list, hand, loose) {
  const [ex, ey] = J.elbow, [sx, sy] = J.shoulder;
  for (const sd of [1, -1]) {
    const weigh = (p) => [1, 1, ramp(ey + 0.05, ey - 0.05, p[1]), 1];
    s.loft(rings(9, list, sd), { slot: SLOT.top, weigh, shade: (p) => 0.86 + 0.14 * Math.max(ramp(-0.02, 0.02, Math.abs(p[0]) - sx), ramp(sy - 0.06, sy, p[1])), cap: [true, true] });
    const [x, y] = hand, h = (r) => rings(7, r.map(([dy, a, b, z = 0]) => [y - dy, a, b, x, z]), sd);
    s.loft(h([[-0.03, 0.019, 0.022], [0.0, 0.019, 0.025], [0.035, 0.018, 0.036, 0.004], [0.075, 0.016, 0.037, 0.004], [0.115, 0.013, 0.031, 0.006], [0.15, 0.007, 0.016, 0.008]]), { slot: SLOT.skin, weigh });
    s.loft(h([[0.02, 0.009, 0.011, 0.03], [0.05, 0.009, 0.011, 0.045], [0.08, 0.006, 0.007, 0.05]]).map((r) => r.map(([a, b, c]) => [a - sd * 0.006, b, c])), { slot: SLOT.skin, weigh });
  }
}
function legs(s, J, list, slot, shoe) {
  const ky = J.knee[1];
  for (const sd of [1, -1]) {
    const weigh = (p) => [2, 1, ramp(ky + 0.07, ky - 0.07, p[1]), 0];
    s.loft(rings(9, list, sd), { slot, weigh, shade: (p) => 0.7 + 0.3 * ramp(-0.03, 0.05, p[0] * sd - J.hip[0] + 0.02) });
    s.loft(rings(10, shoe, sd), { slot: SLOT.shoe, weigh: () => [2, 1, 1, 0, 1] });
  }
}
const trunk = () => [0, 0, 0, 1];

// ---------- brothers ----------
function brother() {
  const s = new Sculpt(), J = JOINTS.m, body = [[1.462, 0.066, 0.064, 0, -0.004], [1.45, 0.112, 0.08, 0, -0.004], [1.43, 0.163, 0.093], [1.39, 0.19, 0.108], [1.3, 0.184, 0.12, 0, 0.004], [1.18, 0.168, 0.114, 0, 0.004], [1.05, 0.16, 0.11], [0.94, 0.176, 0.126], [0.845, 0.187, 0.138]];
  const low = (p) => [3, 0.55 * ramp(0.96, 0.8, p[1]), 0, ramp(0.9, 1.12, p[1])];
  s.loft(rings(16, body.map((r) => [r[0], r[1], r[2], r[3], r[4], 2.35])), { slot: SLOT.top, weigh: low, shade: (p) => 1 - 0.22 * ramp(0.12, 0.17, Math.abs(p[0])) * ramp(1.42, 1.3, p[1]) });
  s.loft(rings(9, [[1.54, 0.05, 0.053, 0, -0.012], [1.48, 0.052, 0.054, 0, -0.01], [1.435, 0.06, 0.062, 0, -0.006]]), { slot: SLOT.skin, weigh: (p) => [0, 0, 0, 1, ramp(1.46, 1.54, p[1])], shade: () => 0.8 });
  head(s, J, 1.0, 0);
  for (const sd of [1, -1]) s.loft(rings(6, [[1.622, 0.006, 0.013, 0.078], [1.605, 0.011, 0.019, 0.083, -0.004], [1.575, 0.009, 0.014, 0.08], [1.56, 0.004, 0.006, 0.076]], sd), { slot: SLOT.skin, weigh: () => [0, 0, 0, 1, 1], shade: () => 0.9 });
  arms(s, J, [[1.43, 0.018, 0.028, 0.15], [1.421, 0.036, 0.046, 0.162], [1.392, 0.048, 0.059, 0.177], [1.335, 0.05, 0.06, 0.191], [1.25, 0.046, 0.054, 0.202], [1.17, 0.042, 0.047, 0.211], [1.11, 0.041, 0.045, 0.215], [1.03, 0.038, 0.042, 0.219], [0.94, 0.029, 0.034, 0.223], [0.885, 0.024, 0.029, 0.225]], [0.226, 0.885]);
  legs(s, J, [[0.95, 0.066, 0.09, 0.075], [0.87, 0.083, 0.104, 0.084], [0.76, 0.083, 0.1, 0.09], [0.6, 0.07, 0.08, 0.096], [0.52, 0.062, 0.071, 0.099], [0.44, 0.06, 0.068, 0.1], [0.3, 0.058, 0.066, 0.101], [0.15, 0.053, 0.063, 0.102], [0.065, 0.055, 0.07, 0.102, 0.004]], SLOT.bottom,
    [[0.13, 0.034, 0.045, 0.102, -0.008], [0.085, 0.041, 0.075, 0.102, 0.012], [0.05, 0.046, 0.122, 0.104, 0.046, 2.3], [0.02, 0.049, 0.134, 0.105, 0.05, 2.5], [0, 0.047, 0.13, 0.105, 0.05, 2.5]]);
  s.loft(rings(14, [[1.442, 0.092, 0.083, 0, 0.002], [1.476, 0.069, 0.071, 0, -0.004], [1.49, 0.063, 0.065, 0, -0.008], [1.478, 0.058, 0.06, 0, -0.008]]), { slot: SLOT.top, wear: WEAR.collar, weigh: trunk, cap: [false, false], shade: () => 1.08 });
  // baju Melayu: the longer tunic, and the sampin wrapped over it
  const skirt = (p) => [3, ramp(0.94, 0.66, p[1]), 0.6 * ramp(0.5, 0.42, p[1]), ramp(0.9, 1.12, p[1])];
  s.loft(rings(16, [[0.95, 0.176, 0.126], [0.86, 0.189, 0.14], [0.75, 0.195, 0.146], [0.65, 0.2, 0.152]].map((r) => [...r, 0, 0, 2.3])), { slot: SLOT.top, wear: WEAR.tunic, weigh: skirt, cap: [false, false] });
  s.loft(rings(16, [[1.03, 0.164, 0.114], [1.0, 0.18, 0.13], [0.9, 0.192, 0.142], [0.78, 0.202, 0.152], [0.58, 0.209, 0.16]].map((r) => [...r, 0, 0.002, 2.3])), { slot: SLOT.accent, wear: WEAR.sampin, weigh: skirt, cap: [false, false] });
  // hair: a shell over the head, down to a hairline that dips at the back and in front of the ears
  const shell = (wear, out, line) => {
    const S = 16, R = 6, y0 = J.face, rs = [];
    const T = HEAD.map(([y, a, b, z]) => [y, a, b, z]);
    for (let r = 0; r <= R; r++) rs.push(Array.from({ length: S }, (_, i) => {
      const a = (i / S) * Math.PI * 2, back = -Math.cos(a), lo = line(a, back), t = r / R, y = 0.236 + 0.012 + (lo - 0.248) * t ** 1.25;
      const [rx, rz, cz] = table(T, Math.min(0.234, y)), g = out(a, t) * (r === R ? 0.35 : 1), q = r === 0 ? 0.35 : 1;
      return [Math.sin(a) * (rx + g) * q, y0 + y + (r === R ? 0 : g * 0.35), cz + Math.cos(a) * (rz + g) * q];
    }));
    s.loft(rs, { slot: SLOT.head, wear, weigh: () => [0, 0, 0, 1, 1], cap: [true, false], shade: (p) => 0.85 + 0.15 * ramp(y0 + 0.1, y0 + 0.24, p[1]) });
  };
  const side = (a) => Math.abs(Math.sin(a));
  shell(WEAR.hair, (a, t) => 0.013 + 0.004 * t, (a, b) => (b > 0.25 ? 0.05 : b > -0.35 ? 0.105 : 0.187 - 0.02 * side(a)));
  shell(WEAR.hair2, (a, t) => 0.02 + 0.014 * Math.max(0, Math.cos(a)) * (1 - t) + 0.004 * Math.sin(a * 3), (a, b) => (b > 0.25 ? 0.035 : b > -0.35 ? 0.095 : 0.172 - 0.03 * Math.max(0, Math.sin(a))));
  s.loft(rings(16, [[1.742, 0.05, 0.066], [1.738, 0.081, 0.1], [1.7, 0.0875, 0.108], [1.655, 0.089, 0.11]].map((r) => [r[0], r[1], r[2], 0, -0.006])), { slot: SLOT.accent, wear: WEAR.kopiah, weigh: () => [0, 0, 0, 1, 1], cap: [true, false] });
  backpack(s, 1.0, 1.42, 0.118, 0.105);
  // sling bag on the right hip, its strap across the chest from the left shoulder
  s.loft(box(-0.2, 0.86, 1.06, 0.03, 0.045, 0.11), { slot: SLOT.bag, wear: WEAR.sling, weigh: trunk });
  s.loft(strap([[-0.19, 1.04, 0.06], [-0.15, 1.12, 0.1], [-0.06, 1.22, 0.134], [0.03, 1.32, 0.132], [0.085, 1.4, 0.108], [0.105, 1.452, 0.04], [0.1, 1.452, -0.04], [0.05, 1.36, -0.12], [-0.05, 1.22, -0.13], [-0.14, 1.1, -0.1], [-0.19, 1.04, -0.02]], 0.014, 0.004), { slot: SLOT.bag, wear: WEAR.sling, weigh: trunk, shade: () => 0.8 });
  return s.geometry();
}

function backpack(s, y0, y1, x, z, out = 0.026) {
  s.loft(box(0, y0, y1, -z - 0.085, 0.145, 0.08, 12), { slot: SLOT.bag, wear: WEAR.backpack, weigh: trunk });
  s.loft(box(0, y0 + 0.04, y0 + 0.2, -z - 0.17, 0.105, 0.03, 8), { slot: SLOT.bag, wear: WEAR.backpack, weigh: trunk, shade: () => 0.85 });
  for (const sd of [1, -1]) s.loft(strap([[0.8, -0.03, -z - 0.02], [0.84, 0.032, -0.05], [0.86, 0.036, 0.02], [0.9, -0.03, z - 0.008], [0.96, -0.12, z + out], [1.04, -0.26, z + out - 0.008], [1.25, -0.36, z * 0.55], [1.2, -0.4, -z * 0.6]].map(([k, dy, zz]) => [sd * x * k, y1 + dy, zz]), 0.017, 0.006), { slot: SLOT.bag, wear: WEAR.backpack, weigh: trunk, shade: () => 0.75 });
}

// ---------- sisters ----------
function sister() {
  const s = new Sculpt(), J = JOINTS.f;
  // skirts: rounded folds that grow towards the hem
  const folds = (list, amp, seg = 20) => rings(seg, list).map((r, i) => r.map(([x, y, z], j) => { const k = 1 + amp * (i / (list.length - 1)) * Math.cos((j / seg) * Math.PI * 2 * 5 + 0.7); return [x * k, y, z * k]; }));
  const flow = (p) => [3, ramp(0.9, 0.6, p[1]), ramp(0.52, 0.36, p[1]), ramp(0.82, 1.04, p[1])];
  const body = [[1.352, 0.05, 0.05], [1.335, 0.09, 0.07], [1.31, 0.13, 0.086], [1.27, 0.156, 0.102], [1.19, 0.162, 0.122, 0, 0.006], [1.08, 0.155, 0.112, 0, 0.003], [0.97, 0.156, 0.112], [0.86, 0.172, 0.127], [0.74, 0.184, 0.142]];
  s.loft(rings(16, body), { slot: SLOT.top, weigh: flow, shade: (p) => 1 - 0.2 * ramp(0.11, 0.15, Math.abs(p[0])) * ramp(1.3, 1.2, p[1]) });
  s.loft(folds([[0.84, 0.176, 0.131], [0.74, 0.188, 0.147], [0.63, 0.199, 0.16], [0.52, 0.208, 0.17]], 0.03), { slot: SLOT.top, wear: WEAR.kurung, weigh: flow, cap: [false, false] });
  s.loft(folds([[0.86, 0.155, 0.115], [0.7, 0.172, 0.135], [0.55, 0.184, 0.15], [0.42, 0.193, 0.16], [0.3, 0.2, 0.168], [0.18, 0.207, 0.175], [0.065, 0.214, 0.182]], 0.05), { slot: SLOT.bottom, weigh: flow, cap: [false, false], shade: (p) => 0.86 + 0.14 * ramp(0.52, 0.4, p[1]) });
  legs(s, J, [[0.5, 0.05, 0.055, 0.088], [0.3, 0.046, 0.052, 0.088], [0.07, 0.04, 0.045, 0.088]], SLOT.bottom, [[0.1, 0.03, 0.038, 0.088, -0.006], [0.06, 0.036, 0.075, 0.089, 0.018], [0.035, 0.041, 0.108, 0.09, 0.04, 2.2], [0.012, 0.043, 0.117, 0.09, 0.043, 2.4], [0, 0.041, 0.113, 0.09, 0.043, 2.4]]);
  head(s, J, 0.94, 2);
  arms(s, J, [[1.322, 0.018, 0.026, 0.128], [1.312, 0.035, 0.042, 0.14], [1.285, 0.046, 0.054, 0.152], [1.23, 0.048, 0.056, 0.165], [1.15, 0.049, 0.055, 0.176], [1.08, 0.047, 0.053, 0.183], [1.02, 0.047, 0.053, 0.187], [0.94, 0.047, 0.053, 0.191], [0.85, 0.048, 0.055, 0.195]], [0.196, 0.85]);
  // tudung: the hood is loops around the face opening, back over the head
  // [z top, z side, z bottom, y top, y bottom, half width]
  const loops = [[0.093, 0.04, 0.05, 1.543, 1.362, 0.069], [0.099, 0.047, 0.063, 1.556, 1.352, 0.079], [0.083, 0.02, 0.045, 1.59, 1.343, 0.088], [0.045, -0.01, 0.015, 1.615, 1.343, 0.093], [-0.008, -0.048, -0.03, 1.624, 1.35, 0.092], [-0.075, -0.088, -0.08, 1.6, 1.372, 0.077], [-0.113, -0.116, -0.112, 1.545, 1.42, 0.044]];
  s.loft(loops.map(([zt, zs, zb, yt, yb, a]) => Array.from({ length: 16 }, (_, i) => { const t = (i / 16) * Math.PI * 2, c = Math.cos(t); return [Math.sin(t) * a, (yt + yb) / 2 + (c * (yt - yb)) / 2, zs + ((c > 0 ? zt : zb) - zs) * c * c]; })), { slot: SLOT.head, weigh: () => [0, 0, 0, 1, 1], cap: [false, true], shade: (p) => 0.86 + 0.14 * ramp(1.38, 1.46, p[1]) });
  // the drape: bawal falls in a point on the chest and back, labuh hangs wide and round
  const D = [[1.43, 0.07, 0.074], [1.395, 0.076, 0.079], [1.365, 0.106, 0.094], [1.338, 0.158, 0.108], [1.3, 0.208, 0.125], [1.25, 0.224, 0.138], [1.15, 0.232, 0.146], [1.0, 0.232, 0.146]];
  const drape = (wear, hem, grow) => {
    const S = 20, R = 7;
    s.loft(Array.from({ length: R + 1 }, (_, r) => Array.from({ length: S }, (_, i) => {
      const a = (i / S) * Math.PI * 2, y = 1.43 + (hem(a) - 1.43) * (r / R) ** 0.9, [rx, rz] = table(D, y), f = 1 + grow * (r / R) + 0.02 * (r / R) * Math.cos(a * 6);
      return [Math.sin(a) * rx * f, y, Math.cos(a) * rz * f + 0.004];
    })), { slot: SLOT.head, wear, weigh: (p) => [0, 0, 0, 1, ramp(1.34, 1.43, p[1])], cap: [false, false], shade: (p) => 0.84 + 0.16 * ramp(0.05, 0.12, Math.hypot(p[0], p[2])) });
  };
  drape(WEAR.bawal, (a) => { const f = Math.abs(((a / Math.PI + 1) % 2) - 1), v = Math.min(f, 1 - f) * 2; return 1.075 + 0.125 * Math.min(1, v * 1.25) + (f > 0.5 ? 0.03 : 0); }, 0.02);
  drape(WEAR.labuh, (a) => 1.05 + 0.035 * Math.abs(Math.sin(a)), 0.05);
  backpack(s, 0.93, 1.29, 0.115, 0.108, 0.02);
  // tote bag at the left side, straps over the shoulder
  s.loft(box(0.265, 0.72, 1.0, -0.01, 0.035, 0.15), { slot: SLOT.bag, wear: WEAR.tote, weigh: trunk });
  for (const z of [0.07, -0.07]) s.loft(strap([[0.262, 0.97, z], [0.25, 1.15, z], [0.232, 1.27, z * 0.8], [0.175, 1.352, z * 0.3]], 0.012, 0.005), { slot: SLOT.bag, wear: WEAR.tote, weigh: trunk, shade: () => 0.8 });
  return s.geometry();
}

let made = null;
export function peopleGeometry() { return (made ??= { m: brother(), f: sister() }); }

// Four small faces side by side: brother, brother with a goatee, sister, sister with glasses
export function faceTexture() {
  const W = 256, cv = document.createElement("canvas");
  cv.width = W * 4; cv.height = W;
  const g = cv.getContext("2d");
  for (let c = 0; c < 4; c++) {
    const fem = c > 1, X = (u) => c * W + W / 2 + u * W, Y = (v) => W - v * W; // u: −0.5…0.5, v: 0 chin … 1 crown
    const oval = (u, v, a, b, f, r = 0) => { g.fillStyle = f; g.beginPath(); g.ellipse(X(u), Y(v), a * W, b * W, r, 0, 7); g.fill(); };
    const line = (p, w, f) => { g.strokeStyle = f; g.lineWidth = w * W; g.lineCap = "round"; g.beginPath(); g.moveTo(X(p[0]), Y(p[1])); g.quadraticCurveTo(X(p[2]), Y(p[3]), X(p[4]), Y(p[5])); g.stroke(); };
    for (const s of [1, -1]) {
      oval(s * 0.17, 0.5, 0.075, 0.045, "rgba(60,25,15,0.18)"); // socket
      oval(s * 0.17, 0.495, 0.058, 0.03, "#efe9e2");
      oval(s * 0.166, 0.497, 0.029, 0.031, "#24160f");
      oval(s * 0.158, 0.507, 0.008, 0.008, "#ffffff");
      line([s * 0.108, 0.497, s * 0.165, 0.555, s * 0.235, 0.503], fem ? 0.017 : 0.013, "#1c110c");
      line([s * 0.1, 0.578, s * 0.17, fem ? 0.632 : 0.622, s * 0.255, 0.578], fem ? 0.016 : 0.028, fem ? "rgba(40,24,18,0.75)" : "rgba(28,18,14,0.88)");
      oval(s * 0.24, 0.36, 0.075, 0.05, fem ? "rgba(200,70,60,0.14)" : "rgba(170,60,40,0.08)");
      oval(s * 0.026, 0.292, 0.013, 0.009, "rgba(60,20,12,0.5)"); // nostril
    }
    line([-0.1, 0.2, 0, 0.165, 0.1, 0.2], 0.034, fem ? "rgba(168,72,66,0.75)" : "rgba(140,70,58,0.6)");
    line([-0.105, 0.206, 0, 0.18, 0.105, 0.206], 0.009, "rgba(70,24,20,0.85)"); // a small smile
    if (c === 1) { oval(0, 0.075, 0.075, 0.05, "rgba(30,20,16,0.6)"); line([-0.105, 0.245, 0, 0.275, 0.105, 0.245], 0.022, "rgba(30,20,16,0.55)"); }
    if (c === 3) {
      for (const s of [1, -1]) { g.strokeStyle = "#1b1b20"; g.lineWidth = 0.014 * W; g.beginPath(); g.ellipse(X(s * 0.17), Y(0.49), 0.1 * W, 0.075 * W, 0, 0, 7); g.stroke(); }
      line([-0.07, 0.505, 0, 0.53, 0.07, 0.505], 0.014, "#1b1b20");
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = true; t.premultiplyAlpha = true; t.anisotropy = 4;
  return t;
}
