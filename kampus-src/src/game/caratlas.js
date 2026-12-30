// The vehicle atlas: every car type drawn once from the side, front, rear and top, plus wheels
// and a few flat colours, on two canvases in real proportions. No photos, badges or logos.
//   colour: what the thing looks like without paint
//   mask:   R = how much body paint shows (cabin light on the bus), G = roughness, B = glow
// final colour = colour + paint × R, so one picture serves cars of any colour.
import * as THREE from "three/webgpu";
import { QUALITY } from "../config.js";

const SIZE = 2048;
export const K = QUALITY === "low" ? 0.5 : 1; // the low tier draws the same atlas at half size

export class Atlas {
  constructor() {
    const mk = () => { const c = document.createElement("canvas"); c.width = c.height = SIZE * K; return c.getContext("2d"); };
    this.c = mk(); this.m = mk();
    for (const [g, f] of [[this.c, "#000"], [this.m, "rgb(0,200,0)"]]) { g.setTransform(K, 0, 0, K, 0, 0); g.fillStyle = f; g.fillRect(0, 0, SIZE, SIZE); }
  }

  // A view: metres → atlas. (ax, ay) runs right and up; the box starts at pixel (x, y), w × h metres.
  view(x, y, w, h, S, ax0, ay0 = 0) {
    const a = this, X = (u) => x + (u - ax0) * S, Y = (v) => y + (h - (v - ay0)) * S;
    const both = (f) => { for (const g of [a.c, a.m]) { g.save(); g.beginPath(); g.rect(x, y, w * S, h * S); g.clip(); f(g, g === a.m); g.restore(); } };
    const maskOf = (o) => `rgba(${Math.round((o.paint || 0) * 255)},${Math.round((o.rough ?? 0.5) * 255)},${Math.round((o.glow || 0) * 255)},${o.a ?? 1})`;
    const colOf = (o) => (o.a != null ? hexa(o.c || "#000000", o.a) : o.c || "#000");
    const trace = (g, pts) => { g.beginPath(); pts.forEach(([u, v], i) => (i ? g.lineTo(X(u), Y(v)) : g.moveTo(X(u), Y(v)))); };
    return {
      X, Y, S, w, h, ax0, ay0,
      uv: (u, v) => [X(u) / SIZE, Y(v) / SIZE],
      all: (o) => both((g, m) => { g.fillStyle = m ? maskOf(o) : colOf(o); g.fillRect(x, y, w * S, h * S); }),
      poly: (pts, o) => both((g, m) => { trace(g, pts); g.closePath(); g.fillStyle = m ? maskOf(o) : colOf(o); g.fill(); if (o.round) { g.lineJoin = "round"; g.lineWidth = o.round * S; g.strokeStyle = g.fillStyle; g.stroke(); } }),
      line: (pts, wid, o) => both((g, m) => { trace(g, pts); g.lineJoin = g.lineCap = "round"; g.lineWidth = wid * S; g.strokeStyle = m ? maskOf(o) : colOf(o); g.stroke(); }),
      rect: (u0, v0, u1, v1, o, r = 0) => both((g, m) => { g.beginPath(); g.roundRect(X(Math.min(u0, u1)), Y(Math.max(v0, v1)), Math.abs(u1 - u0) * S, Math.abs(v1 - v0) * S, r * S); g.fillStyle = m ? maskOf(o) : colOf(o); g.fill(); }),
      disc: (u, v, r, o, r2 = r) => both((g, m) => { g.beginPath(); g.ellipse(X(u), Y(v), r * S, r2 * S, 0, 0, Math.PI * 2); g.fillStyle = m ? maskOf(o) : colOf(o); g.fill(); }),
      ring: (u, v, r, wid, o, a0 = 0, a1 = Math.PI * 2) => both((g, m) => { g.beginPath(); g.arc(X(u), Y(v), r * S, a0, a1); g.lineWidth = wid * S; g.strokeStyle = m ? maskOf(o) : colOf(o); g.stroke(); }),
      // vertical fade between two looks (a and b must have alpha)
      fade: (u0, v0, u1, v1, a, b) => both((g, m) => { const gr = g.createLinearGradient(0, Y(v0), 0, Y(v1)); gr.addColorStop(0, m ? maskOf(a) : colOf(a)); gr.addColorStop(1, m ? maskOf(b) : colOf(b)); g.fillStyle = gr; g.fillRect(X(Math.min(u0, u1)), Y(Math.max(v0, v1)), Math.abs(u1 - u0) * S, Math.abs(v1 - v0) * S); }),
      text: (t, u, v, size, o, maxW, font = "bold") => both((g, m) => { g.font = `${font} ${size * S}px 'DM Sans', Arial, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = m ? maskOf(o) : colOf(o); g.fillText(t, X(u), Y(v), maxW ? maxW * S : undefined); }),
    };
  }

  textures() {
    const t = (g, srgb) => {
      const x = new THREE.CanvasTexture(g.canvas);
      x.flipY = false;
      x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      x.anisotropy = QUALITY === "low" ? 2 : 8;
      return x;
    };
    return { map: t(this.c, true), mask: t(this.m, false) };
  }
}
const hexa = (h, a) => `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;

// ---------- looks ----------
export const GLASS = { c: "#141b20", rough: 0.07 }, TRIM = { c: "#0d0e10", rough: 0.6 }, BLACK = { c: "#060607", rough: 0.85 };
const PAINT = { c: "#000000", paint: 1, rough: 0.27 }, GAP = { c: "#020202", paint: 0.12, rough: 0.6 }, SHADE = { c: "#000000", paint: 0.72, rough: 0.3 };
const CHROME = { c: "#b9bec4", rough: 0.2 }, LENS = { c: "#6f7a82", rough: 0.08, glow: 0.9 }, BULB = { c: "#fff3d6", rough: 0.1, glow: 1 }, RED = { c: "#8e0f12", rough: 0.15, glow: 0.8 }, REDHOT = { c: "#d8261f", rough: 0.15, glow: 1 }, AMBER = { c: "#c9701a", rough: 0.2 };
const DUST = { c: "#5a4c3a", paint: 0.45, rough: 0.8 }, CLEAN = (o) => ({ ...o, a: 0 });

const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
const mir = (pts) => pts.map(([x, y]) => [-x, y]);

// Draws one car (c = carLines(...)) into a row of the atlas and returns its four views
export function drawCar(at, c, px, py, S) {
  const pad = 0.06, w = c.L + pad * 2, h = c.H + 0.08, wx = c.W + 0.2;
  const side = at.view(px, py, w, h, S, c.R - pad);
  const front = at.view(px + w * S, py, wx, h, S, -wx / 2);
  const rear = at.view(px + (w + wx) * S, py, wx, h, S, -wx / 2);
  const top = at.view(px + (w + wx * 2) * S, py, w, c.W / 2 + 0.04, S, c.R - pad); // half: it is mirrored
  for (const v of [side, front, rear, top]) v.all(PAINT);
  const { F, R, base, H } = c;

  // --- side
  {
    const v = side, A = c.zf - (c.ws < 0.5 ? 0.02 : 0.16), Z = c.roofR - c.rs * (c.tail ? 0.62 : 0.15), mid = c.doorB ?? (c.roofF + c.roofR) / 2 + 0.12;
    const hi = (z) => c.edgeY(z) - 0.055, lo = (z) => c.beltAt(z) + 0.045;
    const outline = (z0, z1, g = 0) => {
      const zs = steps(z0, z1, 24).filter((z) => hi(z) - lo(z) > 0.03);
      return [...zs.map((z) => [z, hi(z) + g]), ...zs.reverse().map((z) => [z, lo(z) - g])];
    };
    v.poly(outline(A, Z), { ...TRIM, round: 0.03 });
    const wins = c.cargo ? [[A, mid + 0.06], [mid - 0.06, (mid + Z) / 2 + 0.04], [(mid + Z) / 2 - 0.04, Z]] : [[A, mid + 0.045], [mid - 0.045, c.quarter + 0.02], [c.quarter - 0.03, Z]];
    for (const [a, b] of wins) if (a - b > 0.1) {
      v.poly(outline(a, b, -0.004), GLASS);
      v.poly(outline(a, b, -0.004).map(([z, y], i, l) => (i < l.length / 2 ? [z, y] : [z, y + (hi(z) - y) * 0.45])), { c: "#20303a", rough: 0.07 }); // lighter upper glass
    }
    // doors
    const sill = base + 0.13, rearW = c.wheels[1];
    const gap = (pts) => v.line(pts, 0.012, GAP);
    const dA = Math.min(A - 0.02, c.wheels[0] - c.ra - 0.05);
    gap([[A - 0.03, lo(A)], [dA, lo(dA) - 0.14], [dA, sill + 0.06], [dA - 0.05, sill]]);
    gap([[mid, lo(mid)], [mid, sill]]);
    gap([[dA - 0.05, sill], [Math.max(mid - 0.3, rearW + c.ra + 0.02), sill]]);
    if (c.cargo) { // sliding door and its rail
      const d = mid - 1.05;
      gap([[d, lo(d)], [d, sill], [mid, sill]]);
      gap([[d, 1.0], [R + 0.35, 1.0]]);
    } else {
      const d = c.quarter - 0.03, k = rearW + c.ra + 0.03;
      gap([[d, lo(d)], [d, 0.78], [Math.max(k, d - 0.02), 0.6], [k, sill + 0.03], [k + 0.05, sill]]);
    }
    for (const z of c.cargo ? [mid + 0.2, mid - 0.2] : [mid + 0.2, c.quarter + 0.2]) { v.rect(z - 0.1, 0.79 * c.belt + 0.02, z + 0.1, 0.79 * c.belt + 0.075, SHADE, 0.03); v.rect(z - 0.085, 0.79 * c.belt + 0.035, z + 0.085, 0.79 * c.belt + 0.066, { c: "#101010", paint: 0.95, rough: 0.2 }, 0.015); }
    v.line([[F - 0.35, c.belt - 0.13], [0, c.belt - 0.1], [R + 0.35, c.belt - 0.06]], 0.018, { c: "#000000", paint: 0.8, rough: 0.27 }); // crease
    v.line([[dA, base + 0.3], [rearW + c.ra, base + 0.24]], 0.03, { c: "#000000", paint: 0.82, rough: 0.27 });
    v.line([[F - 0.1, c.top(F - 0.1) - 0.06], [c.zf + 0.02, c.cowl - 0.06]], 0.012, GAP); // bonnet shut line
    if (!c.cargo) v.ring(rearW - 0.02, c.belt - 0.14, 0.075, 0.009, GAP);
    v.line([[F - 0.42, 0.56], [F - 0.36, 0.36], [F - 0.36, base]], 0.01, GAP); // bumper joints
    v.line([[R + 0.34, 0.6], [R + 0.3, 0.4], [R + 0.3, base]], 0.01, GAP);
    v.rect(F - 0.5, 0.6, F - 0.42, 0.63, AMBER, 0.01);
    // lamps that wrap round the corners
    v.poly([[F + 0.05, c.nose - 0.17], [F + 0.05, c.nose - 0.0], [F - 0.42, c.nose + 0.1], [F - 0.3, c.nose - 0.05]], TRIM);
    v.poly([[F + 0.05, c.nose - 0.145], [F + 0.05, c.nose - 0.02], [F - 0.38, c.nose + 0.083], [F - 0.28, c.nose - 0.035]], LENS);
    const tl = c.belt - 0.03;
    if (c.cargo) v.rect(R - 0.05, 0.72, R + 0.09, 1.25, RED, 0.02);
    else v.poly([[R - 0.05, tl - 0.24], [R - 0.05, tl], [R + 0.26, tl - 0.02], [R + 0.16, tl - 0.2]], RED);
    if (c.stripe) { v.poly([[0.9, base], [1.15, 1.0], [0.8, 1.0], [0.55, base]], { c: c.stripe, rough: 0.3 }); v.poly([[0.4, base], [0.65, 1.0], [0.55, 1.0], [0.3, base]], { c: c.stripe, rough: 0.3 }); }
    // black sill, dust along the bottom, dark arches
    v.fade(R - pad, base, F + pad, base + 0.42, { ...DUST, a: 0.5 }, CLEAN(DUST));
    v.rect(R - pad, base - 0.3, F + pad, base + 0.055, TRIM);
    for (const z of c.wheels) { v.disc(z, c.r, c.ra + (c.clad ? 0.07 : 0.018), c.clad ? { ...TRIM, c: "#17181a" } : BLACK); v.disc(z, c.r, c.ra, BLACK); }
    if (c.clad) v.rect(R - pad, base - 0.3, F + pad, base + 0.14, { ...TRIM, c: "#17181a" });
  }

  // screens: the same outline in the front, rear and top views
  const pane = (z0, z1, inset) => steps(z0, z1, 12).map((z) => [z, c.edgeX(z) - inset]);
  const inView = (z) => c.top(z) - 0.015;
  const wsPane = pane(c.zf - 0.05, c.roofF + 0.05, 0.05), wsTrim = pane(c.zf + 0.05, c.roofF + 0.03, 0.025);
  const rsPane = pane(c.roofR - 0.06, c.zr + (c.tail ? 0.07 : 0.05), 0.07);
  for (const [v, to] of [[front, (z, x) => [x, inView(z)]], [top, null]]) {
    const draw = (p, o) => v.poly(to ? [...p.map(([z, x]) => to(z, x)), ...p.slice().reverse().map(([z, x]) => to(z, -x))] : [...p, [p.at(-1)[0], -0.1], [p[0][0], -0.1]], o);
    draw(wsTrim, TRIM);
    draw(wsPane, GLASS);
    draw(wsPane.slice(8), { c: "#22343f", rough: 0.07 });
  }
  { // wipers and bonnet lines on top
    top.line([[c.zf - 0.06, 0.1], [c.zf - 0.12, 0.55]], 0.014, BLACK);
    top.line([[c.zf + 0.02, 0.62 * c.W / 1.7], [F - 0.12, 0.5]], 0.014, { c: "#000000", paint: 0.78, rough: 0.27 });
    if (c.roofRails) top.line([[c.roofF - 0.1, c.edgeX(0) - 0.05], [c.roofR + 0.1, c.edgeX(0) - 0.05]], 0.035, TRIM);
  }
  for (const v of [rear, top]) {
    const p = rsPane, t = v === rear;
    const draw = (q, o) => v.poly(t ? [...q.map(([z, x]) => [x, inView(z)]), ...q.slice().reverse().map(([z, x]) => [-x, inView(z)])] : [...q, [q.at(-1)[0], -0.1], [q[0][0], -0.1]], { ...o, round: 0.02 });
    draw(p, TRIM); draw(p, GLASS);
  }

  // --- front face
  {
    const v = front, n = c.nose, hw = c.half(F);
    v.line([[-hw * 1.05, n + 0.015], [0, n + 0.035], [hw * 1.05, n + 0.015]], 0.014, GAP);
    const lampIn = hw * 0.52;
    v.poly([[-lampIn - 0.02, n - 0.03], [lampIn + 0.02, n - 0.03], [lampIn, n - 0.15], [-lampIn, n - 0.15]], TRIM); // grille
    for (const y of [n - 0.065, n - 0.11]) v.line([[-lampIn, y], [lampIn, y]], 0.012, { c: "#4a4f55", rough: 0.3 });
    v.line([[-lampIn, n - 0.16], [lampIn, n - 0.16]], 0.014, CHROME);
    const lo = base + 0.06, hi = Math.min(0.5, Math.max(0.42, n - 0.33));
    v.poly([[-hw * 0.62, hi], [hw * 0.62, hi], [hw * 0.78, lo], [-hw * 0.78, lo]], { ...TRIM, round: 0.03 }); // lower intake
    for (const y of steps(lo + 0.05, hi - 0.04, 3)) v.line([[-hw * 0.6, y], [hw * 0.6, y]], 0.008, { c: "#33373b", rough: 0.5 });
    for (const s of [mir, (p) => p]) {
      v.poly(s([[lampIn + 0.0, n - 0.165], [lampIn - 0.02, n - 0.045], [hw + 0.2, n + 0.085], [hw + 0.2, n - 0.14]]), TRIM);
      v.poly(s([[lampIn + 0.02, n - 0.15], [lampIn + 0.0, n - 0.06], [hw + 0.2, n + 0.06], [hw + 0.2, n - 0.12]]), LENS);
      const [[lx]] = s([[lampIn + 0.12, 0]]), [[l2]] = s([[lampIn + 0.25, 0]]);
      v.disc(lx, n - 0.093, 0.045, TRIM); v.disc(lx, n - 0.093, 0.036, BULB); v.disc(l2, n - 0.06, 0.042, BULB);
      v.poly(s([[hw * 0.82, 0.32], [hw * 0.8, 0.46], [hw * 0.98, 0.5], [hw * 0.98, 0.3]]), { ...TRIM, round: 0.02 }); // fog lamp
      const [[fx]] = s([[hw * 0.88, 0]]);
      v.disc(fx, 0.39, 0.035, LENS);
    }
    v.fade(-1.2, base, 1.2, base + 0.3, { ...DUST, a: 0.35 }, CLEAN(DUST));
    v.rect(-1.2, 0, 1.2, base + 0.03, TRIM);
    plate(v, c, (hi + n - 0.17) / 2 - 0.03);
  }
  // --- rear face
  {
    const v = rear, b = c.belt, hw = c.half(R);
    if (c.cargo) {
      for (const s of [-1, 1]) { v.rect(s * (hw - 0.13), 0.7, s * (hw + 0.2), 1.27, RED, 0.02); v.rect(s * (hw - 0.115), 0.98, s * (hw + 0.2), 1.09, { c: "#d9d4cc", rough: 0.2, glow: 0.2 }); }
      v.line([[-hw + 0.17, H - 0.1], [-hw + 0.17, 0.5], [hw - 0.17, 0.5], [hw - 0.17, H - 0.1]], 0.012, GAP);
      v.rect(-0.35, 0.92, 0.35, 0.96, CHROME, 0.01);
      plate(v, c, 0.78);
    } else {
      const t = b - 0.03;
      for (const s of [mir, (p) => p]) {
        v.poly(s([[hw * 0.5, t - 0.17], [hw * 0.46, t - 0.04], [hw + 0.2, t + 0.01], [hw + 0.2, t - 0.25], [hw * 0.72, t - 0.23]]), TRIM);
        v.poly(s([[hw * 0.52, t - 0.155], [hw * 0.49, t - 0.055], [hw + 0.2, t - 0.005], [hw + 0.2, t - 0.235], [hw * 0.73, t - 0.215]]), RED);
        v.poly(s([[hw * 0.52, t - 0.15], [hw * 0.51, t - 0.115], [hw * 0.8, t - 0.12], [hw * 0.8, t - 0.16]]), { c: "#d9d4cc", rough: 0.2, glow: 0.15 });
        v.line(s([[hw * 0.78, t - 0.06], [hw * 0.95, t - 0.09], [hw * 0.93, t - 0.19]]), 0.03, REDHOT);
        const [[rx]] = s([[hw * 0.8, 0]]);
        v.rect(rx - 0.08, 0.37, rx + 0.08, 0.41, REDHOT, 0.01);
      }
      v.line([[-hw * 0.72, t - 0.24], [-hw * 0.68, 0.55], [hw * 0.68, 0.55], [hw * 0.72, t - 0.24]], 0.012, GAP); // tailgate
      v.line([[-hw * 0.4, t - 0.13], [hw * 0.4, t - 0.13]], 0.03, c.tail ? CHROME : SHADE);
      if (!c.tail) v.rect(-0.16, H - 0.06, 0.16, H - 0.035, REDHOT, 0.01);
      plate(v, c, c.tail ? t - 0.26 : t - 0.27);
    }
    v.fade(-1.2, base, 1.2, base + 0.35, { ...DUST, a: 0.4 }, CLEAN(DUST));
    v.rect(-1.2, 0, 1.2, base + 0.09, TRIM);
  }
  return { side, front, rear, top };
}

// black Malaysian-style plate; the letter I is never used on real ones, so these belong to nobody
function plate(v, c, y) {
  c.plateY = c.plateY || [];
  c.plateY.push(y);
  v.rect(-0.26, y - 0.065, 0.26, y + 0.065, { c: "#0a0a0b", rough: 0.4 }, 0.012);
  if (c.plate) v.text(c.plate, 0, y - 0.004, 0.105, { c: "#e8e8e4", rough: 0.4 }, 0.47);
}

// a wheel face: tyre wall, then the rim. u, v = centre in pixels, R = tyre radius in pixels
export function drawWheel(at, u, v, R, bus = false) {
  const w = at.view(u - R - 4, v - R - 4, 2 + 8 / R, 2 + 8 / R, R, -1 - 4 / R, -1 - 4 / R);
  w.all({ c: "#0c0c0d", rough: 0.92 });
  w.disc(0, 0, 1.0, { c: "#141415", rough: 0.92 });
  w.ring(0, 0, 0.84, 0.02, { c: "#232324", rough: 0.9 });
  w.ring(0, 0, 0.72, 0.03, { c: "#0a0a0b", rough: 0.9 });
  const silver = { c: "#aeb3b8", rough: 0.3 }, dark = { c: "#1a1b1d", rough: 0.6 };
  if (bus) {
    w.disc(0, 0, 0.64, { c: "#8f9499", rough: 0.4 });
    w.disc(0, 0, 0.54, { c: "#6d7277", rough: 0.5 });
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; w.disc(Math.cos(a) * 0.45, Math.sin(a) * 0.45, 0.055, dark); }
    w.disc(0, 0, 0.33, silver);
    for (let i = 0; i < 10; i++) { const a = ((i + 0.5) / 10) * Math.PI * 2; w.disc(Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0.026, { c: "#3a3d40", rough: 0.4 }); }
    w.disc(0, 0, 0.16, { c: "#5b5f63", rough: 0.4 });
    return;
  }
  w.disc(0, 0, 0.66, silver);
  w.disc(0, 0, 0.6, dark);
  w.disc(0, 0, 0.36, { c: "#4a4543", rough: 0.4 }); // brake disc
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2, p = (r, o) => [Math.cos(a + o) * r, Math.sin(a + o) * r];
    w.poly([p(0.1, -1), p(0.62, -0.23), p(0.62, -0.07), p(0.2, 0), p(0.62, 0.07), p(0.62, 0.23), p(0.1, 1)], silver);
    w.line([p(0.18, 0), p(0.6, -0.15)], 0.02, { c: "#d5d9dc", rough: 0.25 });
  }
  w.disc(0, 0, 0.17, silver);
  w.disc(0, 0, 0.1, { c: "#5b5f63", rough: 0.4 });
}
