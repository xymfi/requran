// Shared CC0 surface textures (TEXTURE-PLAN.md, Phase 0).
//
// tools/build-textures.mjs packs every surface listed in tools/textures/sources.mjs into
// two KTX2 texture arrays per group and tier (public/textures/<tier>/<group>-*.ktx2):
//   color   RGB = albedo × AO (sRGB), A = roughness
//   normal  RGB = normal X, A = normal Y (OpenGL convention)
// One array holds every surface of a group, so one merged mesh can pick its surface per
// vertex (a layer index) without extra draw calls. Compressed textures also stay compressed
// on the GPU (BC7 / ASTC / ETC2), about a quarter of the memory of a PNG or WebP.
//
// Our buildings and ground have no texture coordinates, so callers map in world metres
// (ground: xz; walls: metres along the wall and up, see concrete.js).
//
// ?tex=0 turns every surface texture off (each caller then keeps its plain material).
import * as THREE from "three/webgpu";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { texture, vec2, vec4, float, int, normalize, cameraViewMatrix, positionWorld, cameraPosition, smoothstep, luminance } from "three/tsl";
import { QUALITY } from "../config.js";

export const TEX_ON = new URLSearchParams(location.search).get("tex") !== "0";
const TIER = QUALITY === "low" ? "low" : "high";
const BASE = import.meta.env.BASE_URL;
let manifest = null;
const groups = {};

// Load the arrays of the given groups. Resolves to false (and logs) on any failure, so the
// game always starts with plain materials at worst. Call after renderer.init().
export async function loadSurfaces(renderer, names = ["main"]) {
  if (!TEX_ON) return false;
  try {
    manifest ??= await (await fetch(`${BASE}textures/surfaces.json`)).json();
    const loader = new KTX2Loader().setTranscoderPath(`${BASE}basis/`).detectSupport(renderer);
    await Promise.all(
      names.filter((g) => !groups[g]).map(async (g) => {
        // the low tier has no relief anywhere, so it ships no normal maps
        const f = manifest.groups[g].files[TIER];
        const [color, normal = null] = await Promise.all([f.color, f.normal].filter(Boolean).map((p) => loader.loadAsync(`${BASE}textures/${p}`)));
        for (const t of [color, normal]) {
          if (!t) continue;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = TIER === "low" ? 2 : 8;
        }
        if (normal) normal.colorSpace = THREE.NoColorSpace;
        groups[g] = { color, normal };
      }),
    );
    loader.dispose();
    return true;
  } catch (e) {
    console.warn("surface textures unavailable:", e);
    return false;
  }
}

// A loaded surface by name, or null (textures off, not loaded, or unknown name).
// Fields: layer, tile (metres per repeat), mean (linear RGB), lum (mean luminance),
// lumStd (relative luminance spread), color / normal (the array textures).
export function surface(name) {
  const s = manifest?.surfaces[name];
  const g = s && groups[s.group];
  return g ? { name, ...s, color: g.color, normal: g.normal } : null;
}

// Sample a surface at uv (in repeats; usually metres / tile). Returns TSL nodes:
//   albedo  linear RGB      rough  0..1
//   detail  luminance around 1: multiply it over our own palette to keep the colours ours
//   nxy     tangent-space normal XY, x along +u, y toward −v (image up); flat on the low
//           tier, which has no normal maps
export function sample(s, uv) {
  const c = texture(s.color, uv).depth(int(s.layer));
  return {
    albedo: c.rgb,
    rough: c.a,
    detail: luminance(c.rgb).div(s.lum),
    get nxy() {
      if (!s.normal) return vec2(0);
      const n = texture(s.normal, uv).depth(int(s.layer));
      return vec2(n.r, n.a).mul(2).sub(1);
    },
  };
}

// Detail with contrast k around 1: 1 + (detail − 1)·k
export const contrast = (detail, k) => detail.sub(1).mul(k).add(1);

// View-space normal for material.normalNode. n = world normal, t / b = world directions of
// +u and +v on the surface, nxy from sample(), strength scales the relief.
export function perturb(n, t, b, nxy, strength = 1) {
  const w = normalize(n.add(t.mul(nxy.x).sub(b.mul(nxy.y)).mul(strength)));
  return normalize(cameraViewMatrix.mul(vec4(w, 0)).xyz);
}

// 1 near the camera, 0 beyond far: hides tiling and shimmer in the distance
export const nearFade = (near, far) => float(1).sub(smoothstep(near, far, positionWorld.distance(cameraPosition)));

// uv rotated by angle (radians): a second, rotated sample breaks up visible repeats
export function rotate(uv, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return vec2(uv.x.mul(c).sub(uv.y.mul(s)), uv.x.mul(s).add(uv.y.mul(c)));
}

// A small tiling noise texture (128 px, built once): far cheaper in a shader than hashing.
// Smooth value noise per channel, with 8 (R), 32 (G), 8 (B) and 16 (A) cells across.
let noise = null;
export function noiseTexture() {
  if (noise) return noise;
  const N = 128, data = new Uint8Array(N * N * 4);
  const lattice = (cells, seed) => {
    const g = Float32Array.from({ length: cells * cells }, (_, i) => fract(Math.sin((i + seed * 1013) * 12.9898) * 43758.5453));
    return (x, y) => {
      const fx = (x / N) * cells, fy = (y / N) * cells, i = Math.floor(fx), j = Math.floor(fy);
      const u = fx - i, v = fy - j, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
      const at = (a, b) => g[((b + cells) % cells) * cells + ((a + cells) % cells)];
      return (at(i, j) * (1 - su) + at(i + 1, j) * su) * (1 - sv) + (at(i, j + 1) * (1 - su) + at(i + 1, j + 1) * su) * sv;
    };
  };
  const ch = [lattice(8, 1), lattice(32, 2), lattice(8, 3), lattice(16, 4)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < 4; c++) data[(y * N + x) * 4 + c] = Math.round(ch[c](x, y) * 255);
  noise = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.colorSpace = THREE.NoColorSpace;
  noise.needsUpdate = true;
  return noise;
}
const fract = (x) => x - Math.floor(x);
