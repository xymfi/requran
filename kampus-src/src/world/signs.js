// Faculty and department signs with real UM names (from OSM), as in the photo study:
// - each faculty gets a stone plinth with its name by the road, three flagpoles behind it
// - each department/institute POI gets a navy board on two posts (white text)
// Every sign face and flag is drawn into one canvas atlas: 1 untextured + 2 textured meshes.
import * as THREE from "three/webgpu";
import { MeshAcc } from "./buildings.js";
import { box, ZONES } from "./facades.js";
import { centroid, pointInRing, area2 } from "./geo.js";

const FACULTIES = [
  ["sains", "FAKULTI SAINS"],
  ["sastera", "FAKULTI SASTERA DAN SAINS SOSIAL"],
  ["didik", "FAKULTI PENDIDIKAN"],
  ["eng", "FAKULTI KEJURUTERAAN"],
  ["fsktm", "FAKULTI SAINS KOMPUTER DAN TEKNOLOGI MAKLUMAT"],
  ["med", "FAKULTI PERUBATAN", /^Fakulti Perubatan$/],
  ["law", "FAKULTI UNDANG-UNDANG"],
  ["biz", "FAKULTI PERNIAGAAN DAN EKONOMI"],
  ["sport", "PUSAT SUKAN", /^Pusat Sukan/],
  ["api", "AKADEMI PENGAJIAN ISLAM"],
  ["asasi", "PUSAT ASASI SAINS"],
];
// POIs that get a faculty-style plinth of their own
const EXTRA_PLINTHS = /^(Akademi Pengajian Melayu|Fakulti Seni Kreatif|Fakulti Farmasi)$/;
const BOARDS = /^(Jabatan|Institut|Department) /;

const FLAGS = ["my", "um", "wp"];

export function buildSigns(world, terrain, roads, col) {
  const signs = []; // { kind: "plinth"|"board", text, x, z, yaw }
  const placed = [];
  const blocked = (x, z) =>
    world.buildings.some((b) => !b.skip && Math.abs(b.p[0][0] - x) < 120 && Math.abs(b.p[0][1] - z) < 120 && pointInRing(x, z, b.p));

  // stand the sign on the verge between the anchor and its nearest road, facing the road;
  // if a building is in the way, slide along the road until there is room
  const free = (x, z) => [[0, 0], [2.2, 0], [-2.2, 0], [0, 2.2], [0, -2.2]].every(([u, v]) => !blocked(x + u, z + v)) && !placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < 4.5);
  const place = (ax, az, kind, text) => {
    const rd = roads.nearest(ax, az, 110);
    if (!rd) return false;
    let dx = ax - rd.x, dz = az - rd.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.5) { dx = -rd.tz; dz = rd.tx; } else { dx /= l; dz /= l; }
    // perpendicular to the road, on the anchor's side
    const side = Math.sign(dx * -rd.tz + dz * rd.tx) || 1;
    const nx = -rd.tz * side, nz = rd.tx * side;
    const back = rd.w / 2 + (kind === "plinth" ? 3.2 : 2.4);
    for (const slide of [0, 5, -5, 10, -10, 15, -15, 20, -20, 28, -28]) {
      const x = rd.x + nx * back + rd.tx * slide, z = rd.z + nz * back + rd.tz * slide;
      if (!free(x, z)) continue;
      const r2 = roads.nearest(x, z, rd.w / 2 + 2);
      if (r2 && r2.d < r2.w / 2 + 1.2) continue; // would stand on another road
      placed.push([x, z]);
      signs.push({ kind, text, x, z, yaw: Math.atan2(-nx, -nz), ox: nx, oz: nz, tx: rd.tx * side, tz: rd.tz * side });
      return true;
    }
    return false;
  };

  // faculties: anchor on their POI if it exists, else their biggest named building
  for (const [key, text, poiRe] of FACULTIES) {
    if (!ZONES[key]) continue;
    const poi = poiRe && world.pois.find((p) => poiRe.test(p.n));
    const cands = poi ? [poi.p] : [];
    world.buildings
      .filter((b) => b.zone === key && b.n && !b.landmark)
      .map((b) => ({ c: centroid(b.p), s: Math.abs(area2(b.p)) * (b.l || 1) }))
      .sort((p, q) => q.s - p.s)
      .slice(0, 5)
      .forEach((b) => cands.push(b.c));
    if (!cands.some((c) => place(c[0], c[1], "plinth", text))) console.warn("no room for sign", text);
  }
  for (const p of world.pois) if (EXTRA_PLINTHS.test(p.n)) place(p.p[0], p.p[1], "plinth", p.n.toUpperCase());
  const seen = new Set();
  for (const p of world.pois) {
    if (!BOARDS.test(p.n) || seen.has(p.n)) continue;
    seen.add(p.n);
    place(p.p[0], p.p[1], "board", p.n.toUpperCase());
  }
  if (!signs.length) return null;

  // ---------- atlas: one 512×128 cell per sign face, plus the three flags ----------
  const CW = 512, CH = 128, COLS = 4;
  const cells = signs.length + FLAGS.length, rows = Math.ceil(cells / COLS);
  const cv = document.createElement("canvas");
  cv.width = CW * COLS;
  cv.height = CH * rows;
  const g = cv.getContext("2d");
  const cellUV = (i) => {
    const u0 = (i % COLS) / COLS, v1 = 1 - Math.floor(i / COLS) / rows;
    return [u0, v1 - 1 / rows, u0 + 1 / COLS, v1];
  };
  signs.forEach((s, i) => {
    const x = (i % COLS) * CW, y = Math.floor(i / COLS) * CH;
    const plinth = s.kind === "plinth";
    g.fillStyle = plinth ? "#d8d4cb" : "#1f3d7a";
    g.fillRect(x, y, CW, CH);
    if (!plinth) { g.strokeStyle = "#e9edf5"; g.lineWidth = 5; g.strokeRect(x + 6, y + 6, CW - 12, CH - 12); }
    g.fillStyle = plinth ? "#1d2c52" : "#ffffff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const lines = wrap(s.text, plinth ? 22 : 26);
    const fs = lines.length > 1 ? (plinth ? 40 : 36) : plinth ? 50 : 42;
    g.font = `bold ${fs}px Arial, Helvetica, sans-serif`;
    const sub = plinth ? 1 : 0;
    const total = lines.length + sub;
    lines.forEach((t, k) => g.fillText(t, x + CW / 2, y + CH / 2 + (k - (total - 1) / 2) * fs * 1.05, CW - 30));
    if (plinth) {
      g.font = "bold 22px Arial, Helvetica, sans-serif";
      g.fillStyle = "#6b5a2a";
      g.fillText("UNIVERSITI MALAYA", x + CW / 2, y + CH / 2 + ((total - 1) / 2) * fs * 1.05 - 2, CW - 30);
    }
  });
  FLAGS.forEach((f, j) => drawFlag(g, ((signs.length + j) % COLS) * CW, Math.floor((signs.length + j) / COLS) * CH, CW, CH, f));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  // ---------- geometry ----------
  const acc = new MeshAcc();
  const faces = new Quads(), flags = new Quads();
  const stone = new THREE.Color(0xcfcac0), dark = new THREE.Color(0x6d7075), navy = new THREE.Color(0x1f3d7a), pole = new THREE.Color(0xd9dcdf);
  signs.forEach((s, i) => {
    const y = terrain.heightAt(s.x, s.z);
    const uvr = cellUV(i);
    if (s.kind === "plinth") {
      // low base, the stone slab, the name on its road side
      box(acc, s.x, s.z, 2.1, 0.55, y - 0.5, y + 0.25, s.yaw, dark);
      box(acc, s.x, s.z, 1.9, 0.35, y + 0.25, y + 1.45, s.yaw, stone);
      faces.add(s.x - s.ox * 0.36, y + 0.85, s.z - s.oz * 0.36, -s.oz, s.ox, 3.7, 0.92, uvr);
      col?.addCircle({ x: s.x, z: s.z, r: 1.6 });
      // three flagpoles behind it
      for (let k = -1; k <= 1; k++) {
        const px = s.x + s.ox * 3 + s.tx * k * 2.2, pz = s.z + s.oz * 3 + s.tz * k * 2.2, py = terrain.heightAt(px, pz);
        box(acc, px, pz, 0.06, 0.06, py - 0.3, py + 8, 0, pole);
        const fu = cellUV(signs.length + (k + 1));
        // flag hangs from the top, flying along the road
        flags.add(px + s.tx * 0.95, py + 7.45, pz + s.tz * 0.95, s.tx, s.tz, 1.8, 0.95, fu);
        col?.addCircle({ x: px, z: pz, r: 0.15 });
      }
    } else {
      // navy board on two grey posts
      for (const k of [-1, 1]) box(acc, s.x + s.tx * k * 1.15, s.z + s.tz * k * 1.15, 0.06, 0.06, y - 0.3, y + 2.3, s.yaw, dark);
      box(acc, s.x, s.z, 1.3, 0.05, y + 1.35, y + 2.25, s.yaw, navy);
      faces.add(s.x - s.ox * 0.06, y + 1.8, s.z - s.oz * 0.06, -s.oz, s.ox, 2.56, 0.85, uvr);
      col?.addCircle({ x: s.x, z: s.z, r: 0.5 });
    }
  });

  const group = new THREE.Group();
  group.name = "signs";
  group.add(acc.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })));
  const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  group.add(faces.mesh(faceMat));
  const flagMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide });
  const fm = flags.mesh(flagMat);
  fm.castShadow = true;
  group.add(fm);
  group.userData.list = signs;
  return group;
}

// textured quads: centre, "right" direction (rx,rz) along the face; the front faces (−rz, rx)
class Quads {
  constructor() { this.pos = []; this.nor = []; this.uv = []; }
  add(cx, cy, cz, rx, rz, w, h, [u0, v0, u1, v1]) {
    const hw = w / 2, hh = h / 2;
    const P = (sx, sy) => [cx + rx * hw * sx, cy + hh * sy, cz + rz * hw * sx];
    const A = P(-1, -1), B = P(1, -1), C = P(1, 1), D = P(-1, 1);
    this.pos.push(...A, ...B, ...C, ...A, ...C, ...D);
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    for (let k = 0; k < 6; k++) this.nor.push(-rz, 0, rx);
  }
  mesh(mat) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  }
}

function wrap(text, max) {
  if (text.length <= max) return [text];
  const words = text.split(" ");
  let best = [text], bestD = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    const d = Math.max(a.length, b.length);
    if (d < bestD) { bestD = d; best = [a, b]; }
  }
  return best;
}

// simplified flags (no emblems): Malaysia, a plain UM-colours flag, Wilayah Persekutuan
function drawFlag(g, x, y, w, h, kind) {
  if (kind === "my") {
    for (let i = 0; i < 14; i++) { g.fillStyle = i % 2 ? "#ffffff" : "#cc0001"; g.fillRect(x, y + (i * h) / 14, w, h / 14 + 1); }
    g.fillStyle = "#010066";
    g.fillRect(x, y, w / 2, (h * 8) / 14);
    g.fillStyle = "#ffcc00";
    const cx = x + w * 0.19, cy = y + (h * 4) / 14, r = h * 0.2;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#010066";
    g.beginPath(); g.arc(cx + r * 0.25, cy, r * 0.82, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#ffcc00";
    star(g, x + w * 0.33, cy, r * 0.75, 14);
  } else if (kind === "um") {
    g.fillStyle = "#1f3d7a"; g.fillRect(x, y, w, h);
    g.fillStyle = "#f2c21b"; g.fillRect(x, y + h * 0.42, w, h * 0.16);
  } else {
    g.fillStyle = "#0033a0"; g.fillRect(x, y, w, h / 3 + 1);
    g.fillStyle = "#d50000"; g.fillRect(x, y + h / 3, w, h / 3 + 1);
    g.fillStyle = "#ffffff"; g.fillRect(x, y + (2 * h) / 3, w, h / 3);
    g.fillStyle = "#ffd100"; star(g, x + w * 0.5, y + h / 3, h * 0.12, 5);
  }
}
function star(g, cx, cy, r, n) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n - Math.PI / 2, rr = i % 2 ? r * 0.45 : r;
    g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath();
  g.fill();
}
