// Colour grade (UPGRADE-PLAN.md Phase F), ?grade=0 turns it off. The renderer already copies
// every frame to the screen through one tone-mapping step; the grade joins that step, so it
// needs no pass of its own: ACES as before, then a little less colour (KL paint and leaves are
// dusty, never vivid), warm lights, cool shadows, lifted blacks and a faint vignette.
// Bloom was tried on 2026-12-28 and dropped: -16% FPS for almost no visible change next to the
// glow sprites on the street lamps (lamps.js).
import * as THREE from "three/webgpu";
import { acesFilmicToneMapping, screenUV, vec3, mix, dot, smoothstep, length } from "three/tsl";
import { QUALITY } from "../config.js";

export const GRADE_ON = new URLSearchParams(location.search).get("grade") !== "0";

export function useGrade(renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  if (!GRADE_ON) return;
  renderer.library.addToneMapping((color, exposure) => {
    const c = acesFilmicToneMapping(color, exposure), l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    const soft = mix(vec3(l), c, 0.92);
    const tint = mix(vec3(0.95, 1.0, 1.07), vec3(1.035, 1.0, 0.945), smoothstep(0.0, 0.55, l));
    const out = soft.mul(tint).add(vec3(0.0022, 0.0028, 0.004));
    if (QUALITY === "low") return out.clamp(0, 1); // no vignette
    const edge = smoothstep(0.45, 0.95, length(screenUV.sub(0.5).mul(1.25))).mul(0.2).oneMinus();
    return out.mul(edge).clamp(0, 1);
  }, THREE.CustomToneMapping);
  renderer.toneMapping = THREE.CustomToneMapping;
}
