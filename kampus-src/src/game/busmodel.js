// The UM buses (reference/STUDY.md §3): the older yellow and navy fleet and the 2024 silver
// e-bus. Same method as the cars: a lofted body with real wheel arches, and an atlas with both
// liveries seen from the left (doors), right, front and rear. UM lettering only, no maker badges.
import * as THREE from "three/webgpu";
import { Atlas, drawWheel, GLASS, TRIM, BLACK } from "./caratlas.js";
import { Skin } from "./carshape.js";
import { atlasMaterial } from "./carmodels.js";

export const BUS = { L: 10, W: 2.5, H: 3.12, base: 0.32, r: 0.5, axles: [3.1, -3.1] };
const { L, W, H, base, r, axles } = BUS, F = L / 2, R = -L / 2, RA = r + 0.08;
const S = 148;

function rows() {
  const zs = [F, F - 0.05, F - 0.15, F - 0.35, F - 0.65, 0, R + 0.4, R + 0.15, R + 0.05, R];
  for (const a of axles) for (const k of [-1, -0.86, -0.5, 0, 0.5, 0.86, 1]) zs.push(a + k * RA, ...(Math.abs(k) === 1 ? [a + k * (RA + 0.015)] : []));
  zs.sort((a, b) => b - a);
  return zs.map((z) => {
    const df = F - z, dr = z - R, tf = Math.max(0, 1 - df / 0.6), tr = Math.max(0, 1 - dr / 0.4);
    const h = (W / 2) * (1 - 0.13 * tf ** 2.2 - 0.07 * tr ** 2.2), t = H - 0.13 * tf ** 2 - 0.08 * tr ** 2;
    let bot = base;
    for (const a of axles) { const d = Math.abs(z - a); if (d <= RA + 1e-6) bot = r + Math.sqrt(Math.max(0, RA * RA - d * d)); }
    return [[h * 0.975, bot], [h, Math.max(bot + 0.06, 0.55)], [h, 1.3], [h * 0.988, 2.45], [h * 0.965, t - 0.24], [h * 0.9, t - 0.07], [h * 0.65, t - 0.01], [0, t]]
      .map(([x, y]) => [x, y, z - 0.34 * Math.max(0, (y - 1.1) / 2) ** 1.4 * Math.max(0, 1 - df / 0.66) + 0.05 * tr * Math.max(0, (y - 1.2) / 2)]);
  });
}

const YEL = { c: "#eeb71f", rough: 0.3 }, NAVY = { c: "#141c44", rough: 0.32 }, SILVER = { c: "#a9aeb3", rough: 0.3 }, SKY = { c: "#2f9fe0", rough: 0.3 }, BLUE = { c: "#195a9c", rough: 0.3 };
const SEAM = { c: "#000000", rough: 0.6, a: 0.45 }, GRIME = { c: "#4b4030", rough: 0.85, a: 0.4 }, NONE = { ...GRIME, a: 0 };
const PANE = { c: "#18232a", rough: 0.07, paint: 0.8 }, PANE_HI = { c: "#2b3f4a", rough: 0.07, paint: 0.9 }, SEAT = { c: "#0c1216", rough: 0.12, paint: 0.25 };
const HEAD = { c: "#fff3d6", rough: 0.1, glow: 1 }, LENS = { c: "#6f7a82", rough: 0.1, glow: 0.5 }, RED = { c: "#b3171a", rough: 0.15, glow: 1 }, AMBER = { c: "#c9701a", rough: 0.2, glow: 0.3 };

function drawSide(v, left, e) {
  const q = (z) => (left ? -z : z); // the left side is seen with the front to the left
  const rect = (z0, y0, z1, y1, o, rr) => v.rect(q(z0), y0, q(z1), y1, o, rr);
  const poly = (p, o) => v.poly(p.map(([z, y]) => [q(z), y]), o), line = (p, w, o) => v.line(p.map(([z, y]) => [q(z), y]), w, o);
  const wy0 = e ? 1.2 : 1.36, wy1 = e ? 2.66 : 2.5;
  v.all(e ? SILVER : YEL);
  if (e) {
    rect(F + 0.1, wy0 - 0.06, R + 0.5, 2.82, { ...TRIM, rough: 0.12 }); // black glazing all along
    // the swoosh: thin at the rear, widening as it climbs to the front
    const up = (t) => 0.42 + 0.9 * t ** 2.6, zz = (t) => R + 0.3 + t * (L - 0.9), ts = Array.from({ length: 25 }, (_, i) => i / 24);
    poly([...ts.map((t) => [zz(t), up(t)]), ...ts.slice().reverse().map((t) => [zz(t), up(t) - 0.03 - 0.34 * t ** 1.5])], SKY);
    poly([...ts.map((t) => [zz(t), up(t) - 0.05 - 0.36 * t ** 1.5]), ...ts.slice().reverse().map((t) => [zz(t), up(t) - 0.08 - 0.47 * t ** 1.5])], BLUE);
    rect(R + 0.4, 2.84, F, 2.88, SKY);
    v.text("UNIVERSITI MALAYA", q(left ? -1.56 : -0.55), 0.92, left ? 0.2 : 0.27, { c: "#1c2a5e", rough: 0.35 }, left ? 1.62 : 2.6);
  } else {
    // silver lower middle from behind the front wheel, navy skirt with a gold edge that sweeps up at the rear
    poly([[2.35, 1.36], [1.95, 0.8], [R - 0.1, 0.8], [R - 0.1, 1.36]], SILVER);
    poly([[F + 0.1, base - 0.1], [F + 0.1, 0.66], [2, 0.72], [-3, 0.84], [R - 0.1, 1.36], [R - 0.1, base - 0.1]], NAVY);
    line([[F + 0.1, 0.68], [2, 0.74], [-3, 0.86], [R - 0.1, 1.38]], 0.035, YEL);
    line([[F - 0.4, 1.31], [R, 1.31]], 0.03, NAVY);
    rect(4.72, wy0 - 0.05, R + 0.25, wy1 + 0.05, { ...TRIM, rough: 0.15 });
    v.text("UNIVERSITI MALAYA", q(left ? -1.56 : -0.35), 1.07, left ? 0.2 : 0.29, { c: "#141c44", rough: 0.35 }, left ? 1.62 : 2.8);
  }
  // panes, with a sliding light on top and seat backs behind the glass
  const doors = left ? [[4.62, 3.72], [0.62, -0.62]] : [[4.62, 3.72]];
  const edges = [3.62, 2.3, 0.72, -0.72, -2.1, -3.4, e ? -4.45 : -4.7];
  for (let i = 1; i < edges.length; i++) {
    const a = edges[i - 1] - 0.035, b = edges[i] + 0.035;
    if (left && a < 0.75 && b > -0.75) continue;
    rect(a, wy0, b, wy1, PANE, 0.05);
    rect(a, wy1 - 0.38, b, wy1, PANE_HI, 0.04);
    for (let z = a - 0.3; z > b + 0.2; z -= 0.72) rect(z, wy0, z - 0.3, wy0 + 0.42, SEAT, 0.08);
    line([[a, wy1 - 0.38], [b, wy1 - 0.38]], 0.02, TRIM);
  }
  doors.forEach(([a, b], i) => {
    if (!left) { rect(a, wy0 - 0.12, b, wy1, PANE, 0.06); rect(a, wy1 - 0.3, b, wy1, PANE_HI, 0.04); return; } // the driver's window
    rect(a + 0.05, base + 0.04, b - 0.05, wy1 + 0.06, { c: "#1b1e21", rough: 0.4 });
    const mid = (a + b) / 2;
    for (const [c, d] of [[a, mid], [mid, b]]) { rect(c - 0.05, base + 0.16, d + 0.05, wy1 - 0.03, PANE, 0.04); rect(c - 0.05, 1.7, d + 0.05, wy1 - 0.03, PANE_HI, 0.04); }
    line([[mid, base + 0.05], [mid, wy1]], 0.025, BLACK);
    for (const s of [-1, 1]) line([[mid + s * 0.1, 0.95], [mid + s * 0.1, 1.55]], 0.02, { c: "#e0b73a", rough: 0.3 });
  });
  // panel seams, flaps, side lamps
  for (const z of [2.3, 0.72, -0.72, -2.1, -4.05]) if (!(left && Math.abs(z) < 0.8)) line([[z, 0.4], [z, wy0 - 0.08]], 0.01, SEAM);
  line([[F, 0.6], [R, 0.6]], 0.008, SEAM);
  for (let k = 0; k < 7; k++) rect(-4.15, 0.78 + k * 0.05, -4.75, 0.8 + k * 0.05, { ...SEAM, a: 0.7 });
  for (const z of [4.85, 1.5, -1.5, -4.85]) rect(z + 0.05, 0.64, z - 0.05, 0.68, AMBER, 0.01);
  v.fade(-6, base, 6, base + 0.65, GRIME, NONE);
  rect(F + 0.1, base - 0.4, R - 0.1, base + 0.03, BLACK);
  for (const a of axles) { v.disc(q(a), r, RA + 0.05, e ? { c: "#5f6468", rough: 0.5 } : TRIM); v.disc(q(a), r, RA, BLACK); }
}

function drawFront(v, e) {
  v.all(e ? SILVER : YEL);
  const curve = (y, dip) => Array.from({ length: 17 }, (_, i) => { const x = -1.4 + (2.8 * i) / 16; return [x, y + dip * (x / 1.2) ** 2]; });
  const lo = e ? 0.88 : 1.22;
  if (e) { v.poly([...curve(lo - 0.045, 0.3), [1.4, 3], [-1.4, 3]], SKY); v.poly([...curve(lo, 0.3), [1.4, 2.98], [-1.4, 2.98]], { ...TRIM, rough: 0.12 }); }
  else v.poly([...curve(lo, 0.08), [1.02, 2.98], [-1.02, 2.98]], { ...TRIM, round: 0.05, rough: 0.15 });
  const top = 2.52, gl = e ? 1.22 : 1.3, gw = e ? 1.12 : 1.02;
  v.poly([[-gw, gl], [gw, gl], [gw - 0.04, top], [-gw + 0.04, top]], { ...PANE, c: "#1b2930", paint: 0.5, round: 0.05 });
  v.rect(-gw + 0.02, top - 0.42, gw - 0.02, top, { ...PANE_HI, paint: 0.6 }, 0.05);
  v.rect(-0.95, gl, -0.35, gl + 0.5, SEAT, 0.12); // the driver's seat and wheel, on the right-hand side of the bus
  v.ring(-0.62, gl + 0.12, 0.2, 0.03, SEAT);
  v.rect(0.42, gl + 0.03, 0.86, gl + 0.4, { c: "#e9e9e4", rough: 0.5, glow: 0.05 }, 0.01); // route card
  v.text("LALUAN", 0.64, gl + 0.29, 0.1, NAVY, 0.4); v.text("AB", 0.64, gl + 0.15, 0.17, NAVY);
  v.rect(-0.95, 2.58, 0.95, 2.9, { c: "#070708", rough: 0.2 }, 0.03); // destination board
  v.text(e ? "UM | AB" : "BAS UM · KAMPUS", 0, 2.735, 0.24, { c: e ? "#e9eef2" : "#ffb020", rough: 0.4, glow: 0.7 }, 1.75);
  for (const s of [-1, 1]) v.line([[s * 0.12, gl - 0.05], [s * 0.2 + 0.1, gl + 0.75]], 0.025, BLACK); // wipers
  v.text("UNIVERSITI MALAYA", 0, e ? 1.08 : 1.1, 0.12, e ? { c: "#cfd6da", rough: 0.3 } : NAVY, 1.3);
  if (!e) { v.poly([[-1.4, base - 0.1], [1.4, base - 0.1], [1.4, 0.62], [0.9, 0.52], [-0.9, 0.52], [-1.4, 0.62]], NAVY); v.rect(-0.55, 0.62, 0.55, 0.82, { ...TRIM }, 0.05); for (const y of [0.67, 0.72, 0.77]) v.line([[-0.5, y], [0.5, y]], 0.012, { c: "#3c4046", rough: 0.4 }); }
  for (const s of [-1, 1]) {
    const y = e ? 0.72 : 0.84;
    v.poly([[s * 0.62, y - 0.1], [s * 0.68, y + 0.09], [s * 1.3, y + 0.17], [s * 1.3, y - 0.06]], { ...TRIM, round: 0.03 });
    v.disc(s * 0.76, y, 0.075, LENS); v.disc(s * 0.93, y + 0.025, 0.08, HEAD); v.disc(s * 1.07, y + 0.05, 0.05, AMBER);
    v.disc(s * 0.85, 0.43, 0.04, LENS);
  }
  v.line([[-1.3, 0.56], [1.3, 0.56]], 0.01, SEAM);
  v.rect(-0.27, 0.4, 0.27, 0.53, { c: "#0a0a0b", rough: 0.4 }, 0.012);
  v.text(e ? "IQR 604" : "IQR 77", 0, 0.463, 0.1, { c: "#e8e8e4", rough: 0.4 });
  v.fade(-2, base, 2, base + 0.35, GRIME, NONE);
  v.rect(-2, base - 0.4, 2, base + 0.04, BLACK);
}

function drawRear(v, e) {
  v.all(e ? { c: "#c2c6c9", rough: 0.32 } : YEL);
  if (e) { v.rect(-0.95, 0.72, 0.95, 2.86, SKY, 0.1); v.rect(-0.92, 0.76, 0.92, 2.83, { ...TRIM, rough: 0.2 }, 0.08); }
  else { v.rect(-1.4, base - 0.1, 1.4, 0.9, NAVY); v.rect(-1.4, 0.9, 1.4, 0.94, SILVER); }
  v.rect(-0.85, 1.75, 0.85, 2.45, PANE, 0.08); v.rect(-0.85, 2.2, 0.85, 2.45, PANE_HI, 0.08);
  v.rect(-0.7, 2.53, 0.7, 2.76, { c: "#070708", rough: 0.3 }, 0.02);
  v.text(e ? "UM | AB" : "KAMPUS", 0, 2.64, 0.18, { c: e ? "#e9eef2" : "#ffb020", rough: 0.4, glow: 0.6 }, 1.3);
  for (let i = 0; i < 6; i++) v.line([[-0.7, 1.24 + i * 0.05], [0.7, 1.24 + i * 0.05]], 0.02, { c: "#2f3337", rough: 0.6 }); // engine grille
  v.text("UNIVERSITI MALAYA", 0, 1.64, 0.11, e ? { c: "#cfd6da", rough: 0.3 } : NAVY, 1.3);
  for (const s of [-1, 1]) { // orange and red chevron boards
    v.rect(s * 0.3, 0.98, s * 0.85, 1.12, { c: "#e8a01c", rough: 0.4, glow: 0.05 });
    for (let k = 0; k < 4; k++) { const x = 0.33 + k * 0.135; v.poly([[s * x, 0.98], [s * (x + 0.06), 0.98], [s * (x + 0.12), 1.12], [s * (x + 0.06), 1.12]], { c: "#c0271c", rough: 0.4, glow: 0.05 }); }
    for (const [y, o] of [[1.5, AMBER], [1.3, RED], [1.1, { c: "#d9d4cc", rough: 0.2, glow: 0.15 }]]) { v.disc(s * 1.05, y, 0.082, TRIM); v.disc(s * 1.05, y, 0.068, o); }
  }
  v.rect(-0.2, 2.9, 0.2, 2.93, RED);
  v.rect(-0.27, 0.62, 0.27, 0.75, { c: "#0a0a0b", rough: 0.4 }, 0.012);
  v.text(e ? "IQR 604" : "IQR 77", 0, 0.683, 0.1, { c: "#e8e8e4", rough: 0.4 });
  v.fade(-2, base, 2, base + 0.7, { ...GRIME, a: 0.6 }, NONE);
  v.rect(-2, base - 0.4, 2, base + 0.06, BLACK);
}

let kit = null;
// { material, body: { um, ebus }, wheel: { 1: left, "-1": right } }
export function busKit() {
  if (kit) return kit;
  const at = new Atlas(), sw = L + 0.12, sh = 3.2, fw = 2.6, views = {};
  ["um", "ebus"].forEach((liv, i) => {
    const e = liv === "ebus", y = i * 2 * (sh * S + 2), V = (x, yy, w) => at.view(x, yy, w, sh, S, -w / 2);
    const v = (views[liv] = { left: V(0, y, sw), right: V(0, y + sh * S + 2, sw), front: V(sw * S + 2, y, fw), rear: V(sw * S + 2, y + sh * S + 2, fw) });
    drawSide(v.left, true, e); drawSide(v.right, false, e); drawFront(v.front, e); drawRear(v.rear, e);
  });
  drawWheel(at, 1970, 72, 66, true);
  const flat = (y, o) => { const v = at.view(1910, y, 0.4, 0.4, 100, 0); v.all(o); return v.uv(0.2, 0.2); };
  const black = flat(160, BLACK), trim = flat(210, { c: "#1a1c1f", rough: 0.4 }), roof = { um: flat(260, { c: "#d9a920", rough: 0.4 }), ebus: flat(310, { c: "#c9cdd0", rough: 0.4 }) }, pod = flat(360, { c: "#dcdcd6", rough: 0.5 });
  const tile = { u: 1970 / 2048, v: 72 / 2048, k: 66 / 2048, kv: 66 / 2048 };
  const body = {};
  for (const liv of ["um", "ebus"]) {
    const s = new Skin(), v = views[liv], rs = rows();
    const P = { l: (x, y, z) => v.left.uv(-z, y), r: (x, y, z) => v.right.uv(z, y), f: (x, y) => v.front.uv(x, y), b: (x, y) => v.rear.uv(-x, y), t: () => roof[liv] };
    Object.values(P).forEach((f, i) => (f.id = i));
    s.loft(rs, (nx, ny, nz) => (ny > 0.72 ? P.t : Math.abs(nx) > Math.abs(nz) ? (nx > 0 ? P.l : P.r) : nz > 0 ? P.f : P.b));
    s.under(rs, W / 2 - 0.42, base, black);
    // roof: air-con on the old fleet, battery pods on the e-bus
    const box = (w, h, l, y, z, uv, taper = 0.86) => {
      const g = new THREE.BoxGeometry(w, h, l), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * taper, p.getY(i), p.getZ(i) * (1 - (1 - taper) * 0.5));
      g.computeVertexNormals();
      s.add(g.translate(0, y, z), uv);
    };
    if (liv === "um") { box(1.7, 0.2, 2.6, H + 0.07, -0.6, pod); box(1.5, 0.16, 1.1, H + 0.05, 2.6, pod); }
    else { box(2.05, 0.26, 5.6, H + 0.08, -1.0, pod, 0.92); box(1.7, 0.2, 1.4, H + 0.06, 3.0, pod); }
    // "ear" mirrors that hang forward of the corners
    for (const sd of [1, -1]) {
      s.add(new THREE.CapsuleGeometry(0.04, 0.26, 3, 6).rotateX(Math.PI / 2 - 0.6).translate(sd * (W / 2 - 0.03), 2.66, F - 0.12), trim);
      s.add(new THREE.SphereGeometry(1, 8, 8).scale(0.11, 0.27, 0.09).translate(sd * (W / 2 + 0.02), 2.36, F + 0.05), trim);
    }
    body[liv] = s.geometry();
  }
  const wheel = {};
  for (const sd of [1, -1]) { const s = new Skin(); s.wheel(0, 0, 0, r, 0.3, sd, 20, tile, black); wheel[sd] = s.geometry(); }
  return (kit = { material: atlasMaterial(at.textures(), { cabin: true }), body, wheel });
}
