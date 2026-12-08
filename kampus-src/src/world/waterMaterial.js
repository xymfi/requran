// Stylised water (TSL): layered moving ripples as a normal perturbation, and a
// Fresnel blend from deep teal (looking down) to pale sky (grazing angles).
import * as THREE from "three/webgpu";
import { positionWorld, cameraPosition, time, sin, cos, vec3, normalize, dot, pow, max, mix, float, color, transformNormalToView, saturate, uniform } from "three/tsl";

// colour reflected at grazing angles; daynight follows the sky horizon with it
export const WATER_SKY = uniform(new THREE.Color(0xcfe2ea));

let shared = null;

export function waterMaterial() {
  if (shared) return shared;
  const p = positionWorld.xz;
  const t = time;
  // a few directional sine waves → slope in x and z
  const sx = sin(p.x.mul(0.45).add(p.y.mul(0.2)).add(t.mul(1.3))).mul(0.07)
    .add(sin(p.x.mul(1.3).sub(p.y.mul(0.7)).add(t.mul(2.1))).mul(0.035))
    .add(sin(p.x.mul(3.1).add(p.y.mul(2.3)).sub(t.mul(2.9))).mul(0.015));
  const sz = cos(p.y.mul(0.5).sub(p.x.mul(0.15)).add(t.mul(1.1))).mul(0.07)
    .add(cos(p.y.mul(1.5).add(p.x.mul(0.6)).sub(t.mul(1.8))).mul(0.035))
    .add(cos(p.y.mul(2.7).sub(p.x.mul(3.3)).add(t.mul(3.2))).mul(0.015));
  const nW = normalize(vec3(sx.negate(), float(1), sz.negate()));

  const view = normalize(cameraPosition.sub(positionWorld));
  const fres = pow(float(1).sub(saturate(dot(nW, view))), float(4));
  const deep = color(0x2f7f8f), shallow = color(0x5fa9b0), sky = WATER_SKY;
  const sparkle = pow(saturate(sx.add(sz).mul(6)), float(8)).mul(0.25);

  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.06, metalness: 0.0, transparent: true });
  m.colorNode = mix(mix(deep, shallow, saturate(sx.mul(4).add(0.5))), sky, fres.mul(0.85)).add(sparkle);
  m.normalNode = transformNormalToView(nW);
  m.opacityNode = max(float(0.82), fres);
  shared = m;
  return m;
}
