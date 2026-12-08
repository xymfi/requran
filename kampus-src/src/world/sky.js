// Sky dome (TSL: gradient, sun disc + halo, moon, procedural stars), sun/moon
// light and hemisphere fill. The colours are uniforms driven by daynight.js.
// The light's shadow camera follows the player so shadows stay sharp everywhere.
import * as THREE from "three/webgpu";
import { uniform, positionWorld, cameraPosition, normalize, mix, pow, max, dot, smoothstep, step, hash, floor, fract, length, clamp, vec3, float } from "three/tsl";
import { COLORS, Q } from "../config.js";

// 0 = full day, 1 = full night. Shared by every material that glows after dark.
export const NIGHT = uniform(0);

export function buildSky(scene) {
  const U = {
    zenith: uniform(new THREE.Color(0x6fa6d6)),
    horizon: uniform(new THREE.Color(0xf3dcc0)),
    ground: uniform(new THREE.Color(COLORS.fog)),
    sunDir: uniform(new THREE.Vector3(-0.55, 0.62, 0.42).normalize()),
    sunGlow: uniform(new THREE.Color(0xfff0d0)),
    moonDir: uniform(new THREE.Vector3(0.5, 0.6, -0.4).normalize()),
    stars: uniform(0),
  };
  const d = normalize(positionWorld.sub(cameraPosition));
  const h = d.y;
  const above = mix(U.horizon, U.zenith, pow(max(h, 0), 0.55));
  const below = mix(U.horizon, U.ground, clamp(h.negate().mul(4), 0, 1));
  const base = mix(below, above, step(0, h));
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
  mat.colorNode = base.add(sunGlow).add(vec3(star)).add(vec3(0.85, 0.9, 1.0).mul(moon));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(Q.far * 0.9, 32, 16), mat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);

  scene.fog = new THREE.Fog(0xe6dccb, Q.far * 0.18, Q.far * 0.85);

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
