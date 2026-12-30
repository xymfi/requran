// Sky dome (TSL: gradient, haze band, drifting clouds, sun disc + halo, moon, stars), sun/moon
// light and hemisphere fill. The colours are uniforms driven by daynight.js.
// The light's shadow camera follows the player so shadows stay sharp everywhere.
import * as THREE from "three/webgpu";
import { uniform, positionWorld, cameraPosition, normalize, mix, pow, max, dot, smoothstep, step, hash, floor, fract, length, clamp, vec2, vec3, vec4, float, texture, output, positionView } from "three/tsl";
import { COLORS, Q, QUALITY } from "../config.js";

// 0 = full day, 1 = full night. Shared by every material that glows after dark.
const SKY_LAST = new URLSearchParams(location.search).get("skylast") !== "0";
export const NIGHT = uniform(0);

// ?haze=0: the old plain distance fog. ?clouds=0: the old low-poly clouds (scenery.js)
const qs = new URLSearchParams(location.search);
const HAZE = qs.get("haze") !== "0";
export const CLOUDS = qs.get("clouds") !== "0";

// tileable cloud noise: R = big shapes, G = fine detail
function cloudNoise() {
  const S = 256, d = new Uint8Array(S * S * 4);
  const rnd = (x, y, k) => { const v = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
  const value = (x, y, f, k) => { // value noise with f cells across the tile
    const u = (x / S) * f, v = (y / S) * f, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, sa = a * a * (3 - 2 * a), sb = b * b * (3 - 2 * b);
    const n = (p, q) => rnd(p % f, q % f, k);
    return (n(i, j) * (1 - sa) + n(i + 1, j) * sa) * (1 - sb) + (n(i, j + 1) * (1 - sa) + n(i + 1, j + 1) * sa) * sb;
  };
  const fbm = (x, y, f, k) => { let t = 0, w = 0; for (let o = 0, a = 1; o < 5; o++, a *= 0.52) { t += value(x, y, f << o, k + o) * a; w += a; } return t / w; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4, wide = (v) => Math.max(0, Math.min(255, ((v - 0.5) * 1.9 + 0.5) * 255));
    d[i] = wide(fbm(x, y, 4, 1)); d[i + 1] = wide(fbm(x, y, 7, 20)); d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export function buildSky(scene) {
  const U = {
    zenith: uniform(new THREE.Color(0x6fa6d6)),
    horizon: uniform(new THREE.Color(0xf3dcc0)),
    ground: uniform(new THREE.Color(COLORS.fog)),
    sunDir: uniform(new THREE.Vector3(-0.55, 0.62, 0.42).normalize()),
    sunGlow: uniform(new THREE.Color(0xfff0d0)),
    moonDir: uniform(new THREE.Vector3(0.5, 0.6, -0.4).normalize()),
    stars: uniform(0),
    haze: uniform(new THREE.Color(COLORS.fog)), // the fog colour
    cover: uniform(0.4), // clouds: 0 clear … 1 overcast
    drift: uniform(0),
    cloudLit: uniform(new THREE.Color(1, 1, 1)),
    cloudShade: uniform(new THREE.Color(0.6, 0.65, 0.7)),
  };
  const d = normalize(positionWorld.sub(cameraPosition));
  const h = d.y;
  const above = mix(U.horizon, U.zenith, pow(max(h, 0), 0.55));
  const below = mix(U.horizon, U.ground, clamp(h.negate().mul(4), 0, 1));
  const clear = mix(below, above, step(0, h));
  // the haze lies thickest along the horizon, so far hills melt into the sky
  const base = HAZE ? mix(clear, U.haze, max(h, 0).mul(-14).exp().mul(0.5)) : clear;
  const sd = max(dot(d, U.sunDir), 0);
  const sunGlow = U.sunGlow.mul(pow(sd, 1400).mul(6).add(pow(sd, 14).mul(0.32)));
  // stars: a sparse random point in some cells of a 3D grid around the camera
  const p = d.mul(120).add(130), cell = floor(p);
  const n = hash(cell.x.add(cell.y.mul(241)).add(cell.z.mul(58081)));
  const dotMask = smoothstep(0.28, 0.08, length(fract(p).sub(0.5)));
  const star = step(0.993, n).mul(dotMask).mul(smoothstep(0.02, 0.2, h)).mul(U.stars).mul(n.sub(0.993).mul(140).add(0.4));
  const md = dot(d, U.moonDir);
  const moon = smoothstep(0.99955, 0.9997, md).mul(0.9).add(pow(max(md, 0), 60).mul(0.12)).mul(U.stars);
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  let col = base.add(sunGlow).add(vec3(star)).add(vec3(0.85, 0.9, 1.0).mul(moon));
  if (CLOUDS) {
    // a flat cloud layer overhead, stretched a little along the wind
    const noise = cloudNoise(), at = d.xz.div(max(h, 0).add(0.11)).mul(vec2(0.052, 0.078)), wind = vec2(U.drift, U.drift.mul(0.35));
    // one read on low, a second one for finer edges on high
    const wide = texture(noise, at.add(wind)), n1 = wide.r, n2 = QUALITY === "low" ? wide.g : texture(noise, at.mul(3.1).add(wind.mul(1.6))).g;
    const thick = n1.mul(0.68).add(n2.mul(0.32));
    const edge = mix(float(0.8), float(0.12), U.cover);
    const amount = smoothstep(edge, edge.add(mix(float(0.34), float(0.42), U.cover)), thick).mul(smoothstep(0.015, 0.16, h)).mul(0.94);
    // thin parts let the light through, thick parts are grey underneath
    const body = mix(U.cloudLit, U.cloudShade, smoothstep(edge.add(0.12), edge.add(0.62), thick.add(n2.mul(0.12))));
    col = mix(col, body.add(U.sunGlow.mul(pow(sd, 10)).mul(0.25).mul(U.cover.oneMinus())), amount);
  }
  mat.colorNode = col;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(Q.far * (SKY_LAST ? 0.97 : 0.9), 32, 16), mat);
  // drawn after the other opaque meshes (UPGRADE-PLAN.md Phase B), so the depth test skips
  // every pixel already covered by the world instead of shading the whole screen first.
  // ?skylast=0 restores the old order (first).
  sky.renderOrder = SKY_LAST ? 9 : -1; // (radius 0.97 far: inside the far plane, behind the hills)
  sky.frustumCulled = false;
  scene.add(sky);

  scene.fog = new THREE.Fog(0xe6dccb, Q.far * 0.18, Q.far * 0.85);

  U.haze.value = scene.fog.color;
  if (HAZE) {
    // KL haze: thin at first, then everything beyond a kilometre or so turns blue-grey; brighter
    // and warmer towards a low sun (high tier). It is complete where the view distance ends (perfguard.js
    // may shorten that).
    const far = uniform(scene.fog.far).onRenderUpdate(() => scene.fog.far);
    const dist = length(positionView), d1 = dist.div(Q.far * 0.42);
    const thick = (QUALITY === "low" ? d1.mul(0.92) : pow(d1, 1.25)).negate().exp().oneMinus();
    const f = max(thick, smoothstep(far.mul(0.55), far, dist));
    const glow = U.sunGlow.mul(pow(max(dot(normalize(positionWorld.sub(cameraPosition)), U.sunDir), 0), 6)).mul(0.16);
    scene.fogNode = vec4(mix(output.rgb, QUALITY === "low" ? U.haze : U.haze.add(glow), f), output.a);
  }

  const hemi = new THREE.HemisphereLight(0xd6e8ff, 0x6b7a4a, 1.25);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffe2b8, 2.6); // also plays the moon at night
  sun.castShadow = Q.shadows > 0;
  sun.shadow.mapSize.set(Q.shadows, Q.shadows);
  const r = Q.shadowRange;
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 600 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);

  const texel = (2 * r) / Q.shadows;
  const lightDir = U.sunDir.value.clone();
  return {
    sky, sun, hemi, fog: scene.fog, U,
    lightDir, // direction the shadow-casting light comes from (sun or moon)
    follow(p, camPos) {
      sky.position.copy(camPos);
      // snap to shadow texels to stop shimmering while walking
      const x = Math.round(p.x / texel) * texel, z = Math.round(p.z / texel) * texel;
      sun.target.position.set(x, p.y, z);
      sun.position.set(x + lightDir.x * 300, p.y + lightDir.y * 300, z + lightDir.z * 300);
    },
  };
}
