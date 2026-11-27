// Gradient sky dome + golden-hour sun and fill light. The sun's shadow
// camera follows the player so shadows stay sharp everywhere on campus.
import * as THREE from "three/webgpu";
import { COLORS, Q } from "../config.js";

export function buildSky(scene) {
  const geo = new THREE.SphereGeometry(Q.far * 0.9, 32, 16);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const zenith = new THREE.Color(0x6fa6d6), horizon = new THREE.Color(0xf3dcc0), low = new THREE.Color(COLORS.fog);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / (Q.far * 0.9);
    if (h > 0) c.copy(horizon).lerp(zenith, Math.pow(h, 0.55));
    else c.copy(horizon).lerp(low, Math.min(1, -h * 4));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const sky = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);

  scene.fog = new THREE.Fog(0xe6dccb, Q.far * 0.18, Q.far * 0.85);

  const hemi = new THREE.HemisphereLight(0xd6e8ff, 0x6b7a4a, 1.25);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffe2b8, 2.6);
  const sunDir = new THREE.Vector3(-0.55, 0.62, 0.42).normalize(); // late-afternoon, from the west
  sun.castShadow = Q.shadows > 0;
  sun.shadow.mapSize.set(Q.shadows, Q.shadows);
  const r = Q.shadowRange;
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 600 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);

  const texel = (2 * r) / Q.shadows;
  return {
    sky,
    sun,
    follow(p, camPos) {
      sky.position.copy(camPos);
      // snap to shadow texels to stop shimmering while walking
      const x = Math.round(p.x / texel) * texel, z = Math.round(p.z / texel) * texel;
      sun.target.position.set(x, p.y, z);
      sun.position.set(x + sunDir.x * 300, p.y + sunDir.y * 300, z + sunDir.z * 300);
    },
  };
}
