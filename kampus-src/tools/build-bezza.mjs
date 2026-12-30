// Build public/models/bezza.glb from the raw Sketchfab Bezza (reference/car, kept out of git).
//   node tools/build-bezza.mjs [raw.glb] [out.glb]
// The raw file is ~708k triangles in 7 unnamed chunks with one plain material, so this script
// (1) bakes the transforms, joins the chunks and welds them on position only, (2) simplifies to
//     ~25k triangles and rebuilds smooth area-weighted normals,
// (3) turns it into game space (metres, y up, forward +z, wheels on y = 0, 4.15 m long),
// (4) cuts the four wheels out as Wheel_FL/FR/RL/RR, origins on their axles,
// (5) gives every vertex a widely smoothed direction (_PN), by which the game picks the side,
//     front, rear or top drawing for it (src/player/bezzaskin.js: paint, glass, lamps, grille), and
// (6) writes one primitive per part, quantized + Meshopt-compressed.
import { NodeIO, Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { flatten, join, weld, simplify, clearNodeTransform, meshopt } from "@gltf-transform/functions";
import { MeshoptSimplifier, MeshoptEncoder } from "meshoptimizer";

const RAW = process.argv[2] || "reference/car/bezza_perodua_sedan.glb";
const OUT = process.argv[3] || "public/models/bezza.glb";
const LEN = 4.15, TRIS = Number(process.env.TRIS) || 25000; // output triangle budget

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const src = await io.read(RAW);
await src.transform(flatten());
for (const n of src.getRoot().listNodes()) if (n.getMesh()) clearNodeTransform(n);
// drop the raw normals/UVs (they split every crease into seams and leave lumpy shading);
// smooth normals are rebuilt at the end. 
for (const m of src.getRoot().listMeshes()) for (const p of m.listPrimitives()) for (const s of p.listSemantics()) if (s !== "POSITION") p.setAttribute(s, null);
await src.transform(join({ keepNamed: false }), weld());
const prim = src.getRoot().listMeshes()[0].listPrimitives()[0];
const P0 = prim.getAttribute("POSITION").getArray();
const nv0 = P0.length / 3;

// --- to game space: model -x is the nose, so rotate +90 deg about y (x' = z, z' = -x)
const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
for (let i = 0; i < nv0; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], P0[i * 3 + k]); mx[k] = Math.max(mx[k], P0[i * 3 + k]); }
const s = LEN / (mx[0] - mn[0]);
const cx = (mn[0] + mx[0]) / 2, cz = (mn[2] + mx[2]) / 2;
const G = new Array(nv0 * 3);
for (let i = 0; i < nv0; i++) {
  G[i * 3] = (P0[i * 3 + 2] - cz) * s;
  G[i * 3 + 1] = (P0[i * 3 + 1] - mn[1]) * s;
  G[i * 3 + 2] = -(P0[i * 3] - cx) * s;
}
const F = LEN / 2;

// --- split long edges (the raw mesh has some long slivers; sorted by their centre, they'd
// leave spiky material borders). Each long edge gets one shared midpoint, so no cracks.
const [P, I0] = (() => {
  const pos = G, idx = Array.from(prim.getIndices().getArray());
  let faces = idx;
  for (let it = 0; it < 6; it++) {
    const mid = new Map(), out = [];
    const m = (a, b) => {
      const k = a < b ? a * 4194304 + b : b * 4194304 + a;
      let v = mid.get(k);
      if (v === undefined) {
        const l = Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
        v = l > 0.018 ? pos.length / 3 : -1;
        if (v >= 0) pos.push((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2);
        mid.set(k, v);
      }
      return v;
    };
    for (let t = 0; t < faces.length; t += 3) {
      let [a, b, c] = [faces[t], faces[t + 1], faces[t + 2]];
      let e = [m(a, b), m(b, c), m(c, a)];
      const n = e.filter((v) => v >= 0).length;
      if (n === 0) { out.push(a, b, c); continue; }
      if (n === 3) { out.push(a, e[0], e[2], e[0], b, e[1], e[2], e[1], c, e[0], e[1], e[2]); continue; }
      // rotate so that (n = 1) the split edge is a-b, or (n = 2) the unsplit edge is c-a
      const want = n === 1 ? (i) => e[i] >= 0 : (i) => e[(i + 2) % 3] < 0;
      const r = [0, 1, 2].find(want);
      [a, b, c] = [[a, b, c][r], [a, b, c][(r + 1) % 3], [a, b, c][(r + 2) % 3]];
      e = [e[r], e[(r + 1) % 3], e[(r + 2) % 3]];
      if (n === 1) out.push(a, e[0], c, e[0], b, c);
      else out.push(a, e[0], c, e[0], b, e[1], e[0], e[1], c);
    }
    if (out.length === faces.length) break;
    faces = out;
  }
  console.log("refined", idx.length / 3, "→", faces.length / 3, "faces");
  return [Float32Array.from(pos), Uint32Array.from(faces)];
})();
const nv = P.length / 3;

// --- face normals (area-weighted vectors) of a triangle list
const faceNormal = (Pa, a, b, c) => {
  const e1 = [0, 1, 2].map((k) => Pa[b * 3 + k] - Pa[a * 3 + k]), e2 = [0, 1, 2].map((k) => Pa[c * 3 + k] - Pa[a * 3 + k]);
  return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
};
// the surface is a little noisy, so shading normals are area-weighted vertex normals blurred a
// few times over each vertex's ring of faces; many more times gives the drawing direction
const blur = (N, passes) => {
  for (let pass = 0; pass < passes; pass++) {
    const out = new Float32Array(nv * 3);
    for (let t = 0; t < I0.length; t += 3) for (let j = 0; j < 3; j++) {
      const s = N[I0[t] * 3 + j] + N[I0[t + 1] * 3 + j] + N[I0[t + 2] * 3 + j];
      for (let k = 0; k < 3; k++) out[I0[t + k] * 3 + j] += s;
    }
    for (let i = 0; i < nv; i++) {
      const l = Math.hypot(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]) || 1;
      for (let j = 0; j < 3; j++) out[i * 3 + j] /= l;
    }
    N = out;
  }
  return N;
};
const raw = new Float32Array(nv * 3);
for (let t = 0; t < I0.length; t += 3) {
  const n = faceNormal(P, I0[t], I0[t + 1], I0[t + 2]);
  for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) raw[I0[t + k] * 3 + j] += n[j];
}
const VN = blur(raw, Number(process.env.SMOOTH) || 6), PN = blur(VN, 40);

// --- wheels: centre each on its contact patch
const wheels = [];
for (const sz of [1, -1]) for (const sx of [1, -1]) {
  let ax = 0, az = 0, c = 0;
  for (let i = 0; i < nv; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (y < 0.03 && Math.sign(x) === sx && Math.sign(z) === sz) { ax += x; az += z; c++; }
  }
  // +x is the car's left (forward +z, y up)
  wheels.push({ name: `Wheel_${sz > 0 ? "F" : "R"}${sx > 0 ? "L" : "R"}`, x: ax / c, z: az / c, front: sz > 0, r: 0.27, y: 0.27 });
}
// tyre radius: the circle (centre R above the contact patch) that the most tread vertices sit on
{
  let best = 0, bestR = 0.29;
  for (let R = 0.24; R <= 0.34; R += 0.005) {
    let n = 0;
    for (const w of wheels) for (let i = 0; i < nv; i++) {
      if (Math.abs(P[i * 3] - w.x) > 0.1) continue;
      const d = Math.hypot(P[i * 3 + 1] - R, P[i * 3 + 2] - w.z);
      if (d > R - 0.012 && d < R + 0.004) n++;
    }
    if (n > best) { best = n; bestR = R; }
  }
  for (const w of wheels) { w.r = bestR; w.y = bestR; }
  console.log("tyre radius", bestR.toFixed(3), "fit", best);
}
console.log("wheels", wheels.map((w) => `${w.name} x${w.x.toFixed(2)} z${w.z.toFixed(2)}`).join(", "));
if (process.env.DEPTH) for (const w of wheels.slice(0, 1)) for (let r = 0.02; r < w.r; r += 0.02) {
  const d = [];
  for (let i = 0; i < nv; i++) { const q = Math.hypot(P[i * 3 + 1] - w.y, P[i * 3 + 2] - w.z); if (q > r - 0.01 && q < r + 0.01 && Math.abs(P[i * 3] - w.x) < 0.16) d.push((P[i * 3] - w.x) * Math.sign(w.x)); }
  d.sort((a, b) => a - b); console.log(r.toFixed(2), [0.02, 0.25, 0.5, 0.75, 0.9, 0.98].map((k) => d[Math.floor(d.length * k)]?.toFixed(3)).join(" "));
}
const wheelOf = (x, y, z) => {
  for (let k = 0; k < 4; k++) {
    const w = wheels[k];
    if (Math.abs(x - w.x) < 0.16 && Math.hypot(y - w.y, z - w.z) < w.r * 1.04) return k;
  }
  return -1;
};

// --- which part each full-res face belongs to: 0 = body, 1-4 = wheels
const nf = I0.length / 3;
const faceId = new Uint8Array(nf);
for (let f = 0; f < nf; f++) {
  const c = [0, 1, 2].map((k) => (P[I0[f * 3] * 3 + k] + P[I0[f * 3 + 1] * 3 + k] + P[I0[f * 3 + 2] * 3 + k]) / 3);
  faceId[f] = wheelOf(...c) + 1;
}

// --- simplify with the parts kept apart: each face gets its own vertices tagged with its part,
// and weld merges equal (position, part) pairs. Kept vertices stay where they were, so their
// normals come straight from the full-res mesh.
let SP, SN, SD, SI, SID;
{
  const pos = new Float32Array(nf * 9), ids = new Float32Array(nf * 3);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) {
    const v = I0[f * 3 + k];
    pos.set([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], (f * 3 + k) * 3);
    ids[f * 3 + k] = faceId[f];
  }
  const tmp = new Document(), tb = tmp.createBuffer();
  const tp = tmp.createPrimitive()
    .setAttribute("POSITION", tmp.createAccessor().setType("VEC3").setArray(pos).setBuffer(tb))
    .setAttribute("_ID", tmp.createAccessor().setType("SCALAR").setArray(ids).setBuffer(tb));
  tmp.createScene().addChild(tmp.createNode().setMesh(tmp.createMesh().addPrimitive(tp)));
  await tmp.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: TRIS / nf, error: 0.01 }));
  const sp = tmp.getRoot().listMeshes()[0].listPrimitives()[0];
  SP = sp.getAttribute("POSITION").getArray();
  SID = sp.getAttribute("_ID").getArray();
  SI = sp.getIndices().getArray();
  const key = (A, i) => `${A[i * 3]},${A[i * 3 + 1]},${A[i * 3 + 2]}`, at = new Map();
  for (let i = 0; i < nv; i++) at.set(key(P, i), i);
  const n = SP.length / 3;
  SN = new Float32Array(n * 3); SD = new Float32Array(n * 3);
  let lost = 0;
  for (let i = 0; i < n; i++) {
    const o = at.get(key(SP, i));
    if (o === undefined) { lost++; continue; }
    SN.set(VN.subarray(o * 3, o * 3 + 3), i * 3); SD.set(PN.subarray(o * 3, o * 3 + 3), i * 3);
  }
  if (lost) console.warn("vertices without a normal:", lost);
}

// --- split: body + four wheels
const parts = [{ name: "Body", list: [] }, ...wheels.map((w) => ({ name: w.name, list: [], w }))];
for (let t = 0; t < SI.length; t += 3) parts[Math.round(SID[SI[t]])].list.push(SI[t], SI[t + 1], SI[t + 2]);
console.log("triangles", parts.map((p) => `${p.name} ${p.list.length / 3}`).join(", "));

// --- plates: in their recesses (front bumper, boot lid)
const surface = (y0, front) => {
  let best = front ? -9 : 9;
  for (let i = 0; i < nv; i++) {
    if (Math.abs(P[i * 3]) < 0.25 && Math.abs(P[i * 3 + 1] - y0) < 0.07) best = front ? Math.max(best, P[i * 3 + 2]) : Math.min(best, P[i * 3 + 2]);
  }
  return best;
};
const plates = { front: [0.525, surface(0.525, true) + 0.008], rear: [0.875, surface(0.875, false) - 0.008] };

// --- write the game asset
const doc = new Document();
const buf = doc.createBuffer();
const root = doc.createNode("Bezza").setExtras({ plates, wheels: wheels.map(({ name, x, y, z, r, front }) => ({ name, x, y, z, r, front })) });
doc.createScene("Bezza").addChild(root);
let tris = 0;
const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
for (const part of parts) {
  const o = part.w ? [part.w.x, part.w.y, part.w.z] : [0, 0, 0];
  const map = new Map(), pos = [], nor = [], dir = [], idx = [];
  for (const v of part.list) {
    if (!map.has(v)) {
      map.set(v, pos.length / 3);
      pos.push(SP[v * 3] - o[0], SP[v * 3 + 1] - o[1], SP[v * 3 + 2] - o[2]);
      nor.push(...SN.subarray(v * 3, v * 3 + 3));
      dir.push(...Array.from(SD.subarray(v * 3, v * 3 + 3), (c) => Math.round(c * 127)));
    }
    idx.push(map.get(v));
  }
  tris += idx.length / 3;
  const prim = doc.createPrimitive()
    .setAttribute("POSITION", acc("VEC3", new Float32Array(pos)))
    .setAttribute("NORMAL", acc("VEC3", new Float32Array(nor)))
    .setIndices(acc("SCALAR", pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx)));
  if (!part.w) prim.setAttribute("_PN", acc("VEC3", new Int8Array(dir)).setNormalized(true));
  const mesh = doc.createMesh(part.name).addPrimitive(prim);
  root.addChild(doc.createNode(part.name).setMesh(mesh).setTranslation(o));
}
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
await io.write(OUT, doc);
console.log(`total ${tris} tris, plates`, plates, "→", OUT);
