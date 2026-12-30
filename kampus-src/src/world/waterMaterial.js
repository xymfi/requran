// Lake water (TSL): slow soft ripples as a normal perturbation, and a Fresnel blend from
// olive green (looking down) to pale sky (grazing angles).
import * as THREE from "three/webgpu";
import { positionWorld, cameraPosition, time, texture, vec2, vec3, normalize, dot, pow, max, mix, float, color, transformNormalToView, saturate, uniform, smoothstep } from "three/tsl";
import { noiseTexture } from "./surfaces.js";

// colour reflected at grazing angles; daynight follows the sky horizon with it
export const WATER_SKY = uniform(new THREE.Color(0xcfe2ea));

let shared = null;

export function waterMaterial() {
  if (shared) return shared;
  const p = positionWorld.xz;
  // still, silty campus water: two layers of soft noise drift across each other. Different
  // sizes and angles, so no grid shows; the slopes stay small
  const N = noiseTexture();
  const a = texture(N, p.div(31).add(vec2(time.mul(0.006), time.mul(0.004)))).rb.sub(0.5);
  const b = texture(N, vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))).div(11.7).sub(vec2(time.mul(0.011), time.mul(0.007)))).rb.sub(0.5);
  const s = a.mul(0.09).add(b.mul(0.07));
  const nW = normalize(vec3(s.x, float(1), s.y));

  const view = normalize(cameraPosition.sub(positionWorld));
  const fres = pow(float(1).sub(saturate(dot(nW, view))), float(4));
  // the trees round the shore, mirrored: rays that leave the water low meet a dark treeline
  const away = normalize(positionWorld.sub(cameraPosition)), low = away.y.negate();
  const crest = texture(N, vec2(away.x.div(away.z.abs().add(0.35)).mul(0.6), float(0.3))).g.mul(0.12).add(0.05).add(s.x.mul(0.5));
  const trees = smoothstep(crest, crest.add(0.05), low).oneMinus().mul(0.72);
  const deep = color(0x365334), silt = color(0x47663a), sky = WATER_SKY;

  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.06, metalness: 0.0, transparent: true });
  m.colorNode = mix(mix(deep, silt, saturate(a.x.mul(0.5).add(0.5))), mix(sky.mul(vec3(0.7, 0.86, 0.84)), color(0x2c3d22).mul(sky.g.add(0.15)), trees), fres.mul(0.7));
  m.normalNode = transformNormalToView(nW);
  m.opacityNode = max(float(0.93), fres);
  m.envNode = vec3(0); // the Fresnel sky blend above is its reflection; skip skyenv.js
  shared = m;
  return m;
}
