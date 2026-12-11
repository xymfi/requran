// Build public/models/bezza.glb from the raw Sketchfab Bezza (reference/car, kept out of git).
//   node tools/build-bezza.mjs [raw.glb] [out.glb]
// The raw file is ~708k triangles in 7 unnamed chunks with one plain material, so this script
// (1) bakes the transforms, joins the chunks and welds them on position only, (2) simplifies to
//     ~25k triangles and rebuilds smooth area-weighted normals,
// (3) turns it into game space (metres, y up, forward +z, wheels on y = 0, 4.15 m long),
// (4) sorts every triangle into a trim material by region (silver paint, matte black trim,
//     tinted glass, chrome, tyres, head / indicator / tail lamps),
// (5) cuts the four wheels out as Wheel_FL/FR/RL/RR, origins on their axles, and
// (6) writes one primitive per material per part, quantized + Meshopt-compressed.
import { NodeIO, Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMaterialsClearcoat } from "@gltf-transform/extensions";
import { flatten, join, weld, simplify, clearNodeTransform, meshopt } from "@gltf-transform/functions";
import { MeshoptSimplifier, MeshoptEncoder } from "meshoptimizer";

const RAW = process.argv[2] || "reference/car/bezza_perodua_sedan.glb";
const OUT = process.argv[3] || "public/models/bezza.glb";
const LEN = 4.15, TRIS = Number(process.env.TRIS) || 25000; // output triangle budget

// trim materials (colours are sRGB hex, stored linear)
const MATS = {
  paint: { hex: "#B8BEC4", metal: 0.85, rough: 0.25, coat: 0.8 }, // metallic silver: body, mirrors, handles, skirts
  trim: { hex: "#16171A", metal: 0.1, rough: 0.65 }, // matte black: grilles, intake, fog housings, pillars, wipers, arch liners
  glass: { hex: "#11161B", metal: 0.1, rough: 0.08 }, // dark tinted glass (opaque, glossy)
  chrome: { hex: "#D8DCE0", metal: 0.9, rough: 0.2 }, // alloy rims, grille bar + emblem
  tyre: { hex: "#1A1B1D", metal: 0, rough: 0.85 },
  head: { hex: "#FFF8E7", metal: 0, rough: 0.15, glow: "#FFF8E7" },
  amber: { hex: "#FF8C00", metal: 0, rough: 0.2, glow: "#FF8C00" },
  tail: { hex: "#D91E18", metal: 0, rough: 0.2, glow: "#D91E18" },
};
const lin = (hex) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const src = await io.read(RAW);
await src.transform(flatten());
for (const n of src.getRoot().listNodes()) if (n.getMesh()) clearNodeTransform(n);
// drop the raw normals/UVs (they split every crease into seams and leave lumpy shading);
// smooth normals are rebuilt at the end. Materials are sorted on the full-res mesh.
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
// the AI-made surface is noisy, so faces are sorted by smoothed normals: area-weighted vertex
// normals, blurred 12 times over each vertex's ring of faces (a few cm)
let VN = new Float32Array(nv * 3);
for (let t = 0; t < I0.length; t += 3) {
  const n = faceNormal(P, I0[t], I0[t + 1], I0[t + 2]);
  for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) VN[I0[t + k] * 3 + j] += n[j];
}
for (let pass = 0; pass < 12; pass++) {
  const out = new Float32Array(nv * 3);
  for (let t = 0; t < I0.length; t += 3) {
    const s = [0, 1, 2].map((j) => VN[I0[t] * 3 + j] + VN[I0[t + 1] * 3 + j] + VN[I0[t + 2] * 3 + j]);
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) out[I0[t + k] * 3 + j] += s[j];
  }
  for (let i = 0; i < nv; i++) {
    const l = Math.hypot(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]) || 1;
    for (let j = 0; j < 3; j++) out[i * 3 + j] /= l;
  }
  VN = out;
}
const FN = new Float32Array(I0.length);
for (let t = 0; t < I0.length; t += 3) {
  const n = [0, 1, 2].map((j) => VN[I0[t] * 3 + j] + VN[I0[t + 1] * 3 + j] + VN[I0[t + 2] * 3 + j]), l = Math.hypot(...n) || 1;
  for (let k = 0; k < 3; k++) FN[t + k] = n[k] / l;
}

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
const wheelOf = (x, y, z) => {
  for (let k = 0; k < 4; k++) {
    const w = wheels[k];
    if (Math.abs(x - w.x) < 0.16 && Math.hypot(y - w.y, z - w.z) < w.r * 1.04) return k;
  }
  return -1;
};
const nearArch = (x, y, z) => wheels.some((w) => Math.abs(x) < Math.abs(w.x) + 0.12 && Math.hypot(y - w.y, z - w.z) < w.r * 1.32 && Math.abs(x) > 0.35);

// --- sort a body triangle into a material (u = metres back from the nose, ax = |x|)
function bodyMaterial(x, y, z, nx, ny, nz) {
  const ax = Math.abs(x), u = F - z, anx = Math.abs(nx);
  if (ny < -0.6 && y < 0.35) return "trim"; // underbody
  if (nearArch(x, y, z) && y < 0.62) return "trim"; // wheel-arch liners
  // front face
  if (u < 0.4 && y > 0.6 && y < 0.84 && ax > 0.36 && nz > 0.3 && ny < 0.75) return ax > 0.66 ? "amber" : "head"; // headlamps (facing forward), indicator at the corner
  // (front-face boxes cut on height and width, not depth: the bumper is lumpy in depth, so a
  // depth cut wobbles into spikes; "faces forward" keeps them off the bonnet and the underside)
  if (u < 0.3 && y > 0.6 && y < 0.8 && ax <= 0.36 && nz > 0.35) {
    if (ax < 0.07 && y > 0.64 && y < 0.76) return "chrome"; // emblem
    if (y > 0.71 && y < 0.75) return "chrome"; // grille bar
    return "trim"; // upper grille
  }
  if (u < 0.4 && y > 0.22 && y < 0.52 && ax < 0.48 && nz > 0.35) return "trim"; // wide lower intake
  if (u < 0.45 && y > 0.24 && y < 0.48 && ax >= 0.48 && ax < 0.74 && nz > 0.3) return "trim"; // fog-lamp housings
  // glasshouse
  if (u > 0.95 && u < 1.12 && y > 0.98 && y < 1.12 && ny > 0.3) return "trim"; // wipers / scuttle
  if (u > 0.95 && u < 1.97 && y > 1.07 && ny > 0.25 && ax < 0.66) return "glass"; // windscreen
  if (u > 2.98 && u < 3.72 && y > 1.13 && ny > 0.2 && ax < 0.68) return "glass"; // rear glass
  if (u > 1.0 && u < 3.62 && y > 1.04 && y < 1.43 && anx > 0.45 && ax < 0.8) {
    if (u > 2.3 && u < 2.44) return "trim"; // B-pillar
    if (u > 3.3) return "trim"; // C-pillar quarter
    return "glass"; // side windows
  }
  // rear
  if (u > 3.88 && y > 0.84 && y < 1.1 && ax > 0.4) return "tail";
  if (u > 3.95 && y > 0.2 && y < 0.36 && nz < -0.3) return "trim"; // rear diffuser
  return "paint";
}

// --- sort every full-res face: id = part * 8 + material (part 0 = body, 1-4 = wheels)
const MNAMES = Object.keys(MATS);
const nf = I0.length / 3;
const faceId = new Uint8Array(nf);
for (let t = 0; t < I0.length; t += 3) {
  const a = I0[t], b = I0[t + 1], c = I0[t + 2];
  const x = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, y = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, z = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
  const wk = wheelOf(x, y, z);
  let m;
  if (wk >= 0) {
    const w = wheels[wk];
    m = Math.hypot(y - w.y, z - w.z) < w.r * 0.62 && Math.abs(x) > Math.abs(w.x) - 0.03 ? "chrome" : "tyre";
  } else m = bodyMaterial(x, y, z, FN[t], FN[t + 1], FN[t + 2]);
  faceId[t / 3] = (wk + 1) * 8 + MNAMES.indexOf(m);
}
// tidy the body's material borders: a few passes of a mode filter (each face takes the most
// common material around its corners), which removes thin spikes and specks
for (let pass = 0; pass < 8; pass++) {
  const cnt = new Uint16Array(nv * 8);
  for (let f = 0; f < nf; f++) if (faceId[f] < 8) for (let k = 0; k < 3; k++) cnt[I0[f * 3 + k] * 8 + faceId[f]]++;
  const next = faceId.slice();
  for (let f = 0; f < nf; f++) {
    if (faceId[f] >= 8) continue;
    let best = faceId[f], bestN = 0;
    for (let m = 0; m < 8; m++) {
      const n = cnt[I0[f * 3] * 8 + m] + cnt[I0[f * 3 + 1] * 8 + m] + cnt[I0[f * 3 + 2] * 8 + m];
      if (n > bestN) { bestN = n; best = m; }
    }
    next[f] = best;
  }
  faceId.set(next);
}

// --- simplify with the material borders kept as seams: each face gets its own vertices tagged
// with its id, weld merges equal (position, id) pairs, so every border becomes a seam that the
// simplifier keeps intact instead of cutting zigzags through big triangles
let SP, SN, SI, SID;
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
  // smooth normals, shared across seams (vertices at the same position) so borders don't crease
  const n = SP.length / 3, key = (i) => `${SP[i * 3]},${SP[i * 3 + 1]},${SP[i * 3 + 2]}`;
  const acc = new Map();
  for (let t = 0; t < SI.length; t += 3) {
    const fn = faceNormal(SP, SI[t], SI[t + 1], SI[t + 2]);
    for (let k = 0; k < 3; k++) {
      const kk = key(SI[t + k]), s = acc.get(kk) || [0, 0, 0];
      acc.set(kk, [s[0] + fn[0], s[1] + fn[1], s[2] + fn[2]]);
    }
  }
  SN = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const s = acc.get(key(i)) || [0, 1, 0], l = Math.hypot(...s) || 1;
    SN.set([s[0] / l, s[1] / l, s[2] / l], i * 3);
  }
}

// --- split: body + four wheels, one triangle list per material
const parts = [{ name: "Body", mats: {} }, ...wheels.map((w) => ({ name: w.name, mats: {}, w }))];
const count = {};
for (let t = 0; t < SI.length; t += 3) {
  const id = Math.round(SID[SI[t]]), m = MNAMES[id % 8];
  ((parts[Math.floor(id / 8)].mats[m] ||= [])).push(SI[t], SI[t + 1], SI[t + 2]);
  count[m] = (count[m] || 0) + 1;
}
console.log("triangles per material", count);

// --- plates: on the surface at the centre line
const surface = (y0, front) => {
  let best = front ? -9 : 9;
  for (let i = 0; i < nv; i++) {
    if (Math.abs(P[i * 3]) < 0.25 && Math.abs(P[i * 3 + 1] - y0) < 0.07) best = front ? Math.max(best, P[i * 3 + 2]) : Math.min(best, P[i * 3 + 2]);
  }
  return best;
};
const plates = { front: [0.42, surface(0.42, true) + 0.015], rear: [0.62, surface(0.62, false) - 0.015] };

// --- write the game asset
const doc = new Document();
const buf = doc.createBuffer();
const coat = doc.createExtension(KHRMaterialsClearcoat);
const mats = {};
for (const [name, d] of Object.entries(MATS)) {
  const m = doc.createMaterial(name).setBaseColorFactor([...lin(d.hex), 1]).setMetallicFactor(d.metal).setRoughnessFactor(d.rough);
  if (d.glow) m.setEmissiveFactor(lin(d.glow));
  if (d.coat) m.setExtension("KHR_materials_clearcoat", coat.createClearcoat().setClearcoatFactor(d.coat).setClearcoatRoughnessFactor(0.08));
  mats[name] = m;
}
const root = doc.createNode("Bezza").setExtras({ plates, wheels: wheels.map(({ name, x, y, z, r, front }) => ({ name, x, y, z, r, front })) });
doc.createScene("Bezza").addChild(root);
let tris = 0;
const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
for (const part of parts) {
  const o = part.w ? [part.w.x, part.w.y, part.w.z] : [0, 0, 0];
  const mesh = doc.createMesh(part.name);
  for (const [mname, list] of Object.entries(part.mats)) {
    const map = new Map(), pos = [], nor = [], idx = [];
    for (const v of list) {
      if (!map.has(v)) {
        map.set(v, pos.length / 3);
        pos.push(SP[v * 3] - o[0], SP[v * 3 + 1] - o[1], SP[v * 3 + 2] - o[2]);
        nor.push(SN[v * 3], SN[v * 3 + 1], SN[v * 3 + 2]);
      }
      idx.push(map.get(v));
    }
    tris += idx.length / 3;
    mesh.addPrimitive(doc.createPrimitive()
      .setAttribute("POSITION", acc("VEC3", new Float32Array(pos)))
      .setAttribute("NORMAL", acc("VEC3", new Float32Array(nor)))
      .setIndices(acc("SCALAR", pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx)))
      .setMaterial(mats[mname]));
  }
  root.addChild(doc.createNode(part.name).setMesh(mesh).setTranslation(o));
}
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
await io.write(OUT, doc);
console.log(`total ${tris} tris, plates`, plates, "→", OUT);
