// Sky reflections for every standard material (TEXTURE-PLAN.md, Phase 1). ?env=0 turns them off.
//
// Instead of rendering the sky into a cube map and blurring it (PMREM) every few game minutes,
// the sky is evaluated analytically along the reflected ray, from the same uniforms the sky
// dome uses (sky.js, driven by daynight.js). It follows the day/night cycle for free, costs a
// few ALU per pixel, and never hitches.
//
// Only the specular part (reflections) comes from here. Diffuse sky light stays with the
// hemisphere light, which daynight.js already tunes per hour; doubling it would wash the
// scene out. Materials with their own envNode (the Bezza, water) keep theirs.
import * as THREE from "three/webgpu";
import { normalWorld, float, vec3, mix, pow, max, clamp, smoothstep } from "three/tsl";

export const ENV_ON = new URLSearchParams(location.search).get("env") !== "0";

class SkyEnvNode extends THREE.Node {
  static get type() {
    return "SkyEnvNode";
  }

  constructor(U) {
    super("vec3");
    this.U = U;
  }

  // EnvironmentNode evaluates this node inside a context that gives the lookup direction
  // (getUV) and the roughness (getTextureLevel), as it would for a PMREM texture
  setup(builder) {
    const ctx = builder.context;
    const dir = ctx.getUV?.(this, builder);
    // the irradiance (diffuse) lookup uses the world normal: leave diffuse to the hemisphere light
    if (!dir || dir === normalWorld) return vec3(0);
    const rough = ctx.getTextureLevel?.(this) ?? float(0.5);
    const { zenith, horizon, ground } = this.U;
    const y = dir.y;
    const above = mix(horizon, zenith, pow(max(y, 0), 0.55));
    const below = mix(horizon.mul(0.8), ground.mul(0.4), clamp(y.negate().mul(2), 0, 1));
    // a wide soft horizon, so small dents don't flip between bright sky and dark ground
    const sharp = mix(below, above, smoothstep(-0.3, 0.35, y));
    // rough surfaces see the sky averaged over a wide lobe
    const soft = mix(ground.mul(0.4), zenith.add(horizon).mul(0.5), smoothstep(-0.8, 0.8, y));
    return mix(sharp, soft, rough.clamp(0, 1));
  }
}

// call once after buildSky(); U = env.U from sky.js
export function useSkyEnvironment(scene, U) {
  if (ENV_ON) scene.environmentNode = new SkyEnvNode(U);
}
