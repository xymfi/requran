// Builds the surface textures in public/textures/ from the CC0 sources in tools/textures/sources.mjs.
//
//   node tools/build-textures.mjs          (npm run data:tex)
//
// For every surface it downloads the 2K maps once (cached in tools/.cache/textures/, git-excluded),
// then for each quality tier packs them into two layers:
//   color  RGB = albedo × ambient occlusion (sRGB), A = roughness
//   normal RGB = normal X, A = normal Y (OpenGL, green up the image). ETC1S stores one colour per
//          block plus a separate alpha, so X and Y only survive cleanly in different slices.
// and encodes all layers of a group into one KTX2 texture array per kind and tier:
//   public/textures/<tier>/<group>-color.ktx2    ETC1S
//   public/textures/<tier>/<group>-normal.ktx2   ETC1S (UASTC was 4× the download for little gain); high tier only
// Height maps are not packed yet; add a third kind when a phase needs them (blending, parallax).
// plus public/textures/surfaces.json (layer index, tile size, albedo statistics), CREDITS.md,
// and copies three's Basis transcoder to public/basis/.
import sharp from "sharp";
import { mkdirSync, existsSync, readdirSync, writeFileSync, copyFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { SURFACES, SIZES } from "./textures/sources.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const CACHE = join(here, ".cache", "textures");
const OUT = join(root, "public", "textures");
const UA = { "User-Agent": "kampus-texture-build/1.0" };
const UASTC = process.env.UASTC === "1"; // ETC1S by default (about 4× smaller)

// ---------- download ----------
async function get(url) {
  const r = await fetch(url, { headers: UA, redirect: "follow" });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

// returns { color, normal, rough, ao?, height?, page } as file paths
async function fetchSurface(s) {
  const dir = join(CACHE, `${s.from}-${s.id}`);
  mkdirSync(dir, { recursive: true });
  const find = (re) => readdirSync(dir).map((f) => join(dir, f)).find((f) => re.test(f));
  if (s.from === "ambientcg") {
    const page = `https://ambientcg.com/view?id=${s.id}`;
    if (!find(/_Color\.jpg$/i)) {
      const zip = join(dir, "maps.zip");
      console.log("  download", s.id);
      writeFileSync(zip, await get(`https://ambientcg.com/get?file=${s.id}_2K-JPG.zip`));
      // Windows 10+ ships bsdtar, which reads zip; elsewhere tar is bsdtar or unzip exists
      const tar = process.platform === "win32" ? "C:/Windows/System32/tar.exe" : "tar";
      execFileSync(tar, ["-xf", zip, "-C", dir]);
    }
    return { page, color: find(/_Color\.jpg$/i), normal: find(/_NormalGL\.jpg$/i), rough: find(/_Roughness\.jpg$/i), ao: find(/_AmbientOcclusion\.jpg$/i), height: find(/_Displacement\.jpg$/i) };
  }
  if (s.from === "polyhaven") {
    const page = `https://polyhaven.com/a/${s.id}`;
    const want = { color: "Diffuse", normal: "nor_gl", rough: "Rough", ao: "AO", height: "Displacement" };
    if (!find(/^.*color\.jpg$/)) {
      console.log("  download", s.id);
      const files = JSON.parse((await get(`https://api.polyhaven.com/files/${encodeURIComponent(s.id)}`)).toString());
      for (const [k, key] of Object.entries(want)) {
        const url = files[key]?.["2k"]?.jpg?.url;
        if (url) writeFileSync(join(dir, `${k}.jpg`), await get(url));
      }
    }
    const out = { page };
    for (const k of Object.keys(want)) out[k] = find(new RegExp(`${k}\\.jpg$`));
    return out;
  }
  throw new Error(`unknown source ${s.from}`);
}

// ---------- packing ----------
// Resize a seamless texture to S×S without seams: pad it with wrapped copies, resize, crop.
async function wrapResize(file, S, channels) {
  const { width: w, height: h } = await sharp(file).metadata();
  const p = Math.round(w / 16), q = Math.round((p * S) / w);
  let img = sharp(file).extend({ top: p, bottom: p, left: p, right: p, extendWith: "repeat" });
  img = channels === 1 ? img.greyscale().extractChannel(0) : img.removeAlpha().toColourspace("srgb");
  const padded = await img.raw().toBuffer({ resolveWithObject: true });
  const r = await sharp(padded.data, { raw: padded.info })
    .resize(S + 2 * q, S + 2 * q, { fit: "fill", kernel: "lanczos3" })
    .extract({ left: q, top: q, width: S, height: S })
    .raw()
    .toBuffer();
  if (h !== w) console.warn("  not square:", file);
  return r; // S*S*channels
}

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

async function pack(maps, S, { flat = false } = {}) {
  const n = S * S;
  const [alb, nor, rough, ao] = await Promise.all([
    wrapResize(maps.color, S, 3),
    wrapResize(maps.normal, S, 3),
    maps.rough ? wrapResize(maps.rough, S, 1) : null,
    maps.ao ? wrapResize(maps.ao, S, 1) : null,
  ]);
  const color = new Uint8Array(n * 4), normal = new Uint8Array(n * 4);
  const lut = Float64Array.from({ length: 256 }, (_, i) => toLin(i / 255));
  const enc = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  let r = 0, g = 0, b = 0, l = 0, l2 = 0;
  for (let i = 0; i < n; i++) {
    const o = ao ? ao[i] / 255 : 1;
    const lr = lut[alb[i * 3]] * o, lg = lut[alb[i * 3 + 1]] * o, lb = lut[alb[i * 3 + 2]] * o, lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    color[i * 4] = enc(lr);
    color[i * 4 + 1] = enc(lg);
    color[i * 4 + 2] = enc(lb);
    color[i * 4 + 3] = rough ? rough[i] : 200;
    // flat layers (normal: false in sources.mjs) cost almost nothing once compressed
    normal[i * 4] = normal[i * 4 + 1] = normal[i * 4 + 2] = flat ? 128 : nor[i * 3];
    normal[i * 4 + 3] = flat ? 128 : nor[i * 3 + 1];
    r += lr; g += lg; b += lb; l += lum; l2 += lum * lum;
  }
  const lum = l / n, sd = Math.sqrt(Math.max(0, l2 / n - lum * lum));
  const f = (x) => +x.toFixed(4);
  return { color, normal, stats: { mean: [f(r / n), f(g / n), f(b / n)], lum: f(lum), lumStd: f(sd / lum) } };
}

// ---------- encoding ----------
const NM = join(root, "node_modules");
const encDir = join(NM, "ktx2-encoder", "dist", "basis");
const BASIS = (await import(pathToFileURL(join(encDir, "basis_encoder.js")).href)).default;
const basis = await BASIS({ print: () => {}, printErr: (m) => /error/i.test(m) && console.error(m) }); // the encoder is chatty
basis.initializeBasis();

function encodeArray(layers, S, { uastc, srgb, normalMap }) {
  if (layers.length === 1) layers = [layers[0], layers[0]]; // keep it an array texture
  const enc = new basis.BasisEncoder();
  try {
    enc.setDebug(false);
    enc.setCreateKTX2File(true);
    enc.setTexType(1); // cBASISTexType2DArray
    enc.setUASTC(uastc);
    enc.setMipGen(true);
    enc.setYFlip(false);
    (enc.setKTX2AndBasisSRGBTransferFunc || enc.setKTX2SRGBTransferFunc).call(enc, srgb);
    enc.setPerceptual(srgb);
    if (normalMap) (enc.setNormalMapPreset || enc.setNormalMap).call(enc);
    if (uastc) {
      enc.setKTX2UASTCSupercompression(true);
      enc.setRDOUASTC(true);
      enc.setRDOUASTCQualityScalar(1.0);
      enc.setPackUASTCFlags(2);
    } else {
      enc.setQualityLevel(200);
      (enc.setETC1SCompressionLevel || enc.setCompressionLevel).call(enc, 2);
    }
    layers.forEach((data, i) => {
      if (enc.setSliceSourceImage(i, data, S, S, 0) === false) throw new Error(`slice ${i} rejected`);
    });
    let cap = S * S * 4 * 2 * layers.length + 65536;
    for (let t = 0; t < 2; t++, cap *= 2) {
      const out = new Uint8Array(cap), len = enc.encode(out);
      if (len > 0) return out.slice(0, len);
    }
    throw new Error("encode failed");
  } finally {
    enc.delete();
  }
}

// ---------- main ----------
const kb = (f) => (statSync(f).size / 1024).toFixed(0) + " KB";
const groups = {};
for (const s of SURFACES) (groups[s.group || "main"] ||= []).push(s);

const manifest = { note: "generated by tools/build-textures.mjs, do not edit", sizes: SIZES, groups: {}, surfaces: {} };
const maps = {};
console.log("fetch");
for (const s of SURFACES) maps[s.name] = await fetchSurface(s);

for (const [group, list] of Object.entries(groups)) {
  manifest.groups[group] = { layers: Math.max(2, list.length), files: {} };
  for (const [tier, S] of Object.entries(SIZES)) {
    console.log(`pack ${group} · ${tier} ${S}px`);
    const packed = [];
    for (const s of list) packed.push(await pack(maps[s.name], S, { flat: s.normal === false }));
    mkdirSync(join(OUT, tier), { recursive: true });
    // the low tier has no relief (TEXTURE-PLAN.md decision 3), so no normal maps
    const files = { color: `${tier}/${group}-color.ktx2`, ...(tier === "low" ? {} : { normal: `${tier}/${group}-normal.ktx2` }) };
    writeFileSync(join(OUT, files.color), encodeArray(packed.map((p) => p.color), S, { uastc: UASTC, srgb: true }));
    if (files.normal) writeFileSync(join(OUT, files.normal), encodeArray(packed.map((p) => p.normal), S, { uastc: UASTC, srgb: false, normalMap: true }));
    console.log(`  ${files.color} ${kb(join(OUT, files.color))}` + (files.normal ? ` · ${files.normal} ${kb(join(OUT, files.normal))}` : ""));
    manifest.groups[group].files[tier] = files;
    if (tier === "high")
      list.forEach((s, i) => {
        manifest.surfaces[s.name] = { group, layer: i, tile: s.tile, ...packed[i].stats, source: { from: s.from, id: s.id, page: maps[s.name].page, license: "CC0 1.0" } };
      });
  }
}
writeFileSync(join(OUT, "surfaces.json"), JSON.stringify(manifest, null, 1));

const credits = [
  "# Texture credits",
  "",
  "Generated by `tools/build-textures.mjs` from `tools/textures/sources.mjs`. Every texture here is CC0 1.0 (public domain): no attribution is required, but we list the sources anyway.",
  "",
  "| Surface | Source | Asset | License |",
  "|---|---|---|---|",
  ...SURFACES.map((s) => `| ${s.name} | ${s.from === "ambientcg" ? "ambientCG" : "Poly Haven"} | [${s.id}](${maps[s.name].page}) | CC0 1.0 |`),
  "",
];
writeFileSync(join(OUT, "CREDITS.md"), credits.join("\n"));

// Basis transcoder for KTX2Loader (served from public/basis/)
const tdir = join(NM, "three", "examples", "jsm", "libs", "basis");
mkdirSync(join(root, "public", "basis"), { recursive: true });
for (const f of ["basis_transcoder.js", "basis_transcoder.wasm"]) if (existsSync(join(tdir, f))) copyFileSync(join(tdir, f), join(root, "public", "basis", f));
console.log("done → public/textures/surfaces.json, CREDITS.md, public/basis/");
