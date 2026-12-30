// Draws students: the crowd, mission friends, study circles and the sister avatar.
// Bodies come from peoplemodel.js. A person is 32 numbers (place, joint angles, clothes); the
// vertex shader bends the joints, so a whole crowd is two draws and no per-limb matrices.
import * as THREE from "three/webgpu";
import { Fn, attribute, float, vec2, vec3, vec4, positionGeometry, normalGeometry, varying, varyingProperty, sin, cos, mix, clamp, smoothstep, step, select, floor, fract, mod, min, max, pow, abs, length, atan, texture, transformNormalToView, positionView, normalView, uv } from "three/tsl";
import { QUALITY } from "../config.js";
import { NIGHT } from "../world/sky.js";
import { peopleGeometry, faceTexture, JOINTS, WEAR } from "./peoplemodel.js";

const STRIDE = 32;
const ATTR = ["pA", "pLeg", "pArmL", "pArmR", "pTrunk", "pCol", "pCol2", "pLook"];
// pA: x, y, z, yaw · pLeg: hip L, hip R, knee L, knee R (forward = negative hip, bent = positive knee)
// pArm: pitch (forward = negative), roll outwards, elbow (bent = negative), twist inwards
// pTrunk: lean, turn, head turn, head nod · pCol: skin, top, bottom, head · pCol2: bag, shoe, accent, garments
// pLook: pattern + 10 × face, size + 2 × lamp light (0…20), knees apart, shin twist

// ---------- looks ----------
const TOPS = [0xc99632, 0x35608f, 0xe9e5da, 0x2f7f7a, 0x8d3535, 0x5b4680, 0x47703a, 0x2e333a, 0xb8733a, 0x86a9c4, 0xd9cab0, 0x1f2f4a, 0x7c8a94];
const PANTS = [0x2f4568, 0x26262b, 0x51443a, 0x39445a, 0x5f6064, 0x1f2c42, 0x8a7a60];
const MELAYU = [0x1f6f6a, 0x7a2f45, 0x24406e, 0xe6e0d0, 0x4a6b3a, 0x22242c, 0xc08a94, 0x7a6aa0];
const SAMPIN = [0x6b1f2a, 0x1c1c26, 0x5a4a1f, 0x20385a];
const KURUNG = [0x2f7f7a, 0xc07f92, 0x5b4680, 0x35608f, 0xd9cab0, 0x7c5270, 0x47703a, 0xb5936f, 0x1f2f4a, 0xe9e5da, 0x8d3f4a, 0x86a9c4, 0x9a86b8];
const HIJAB = [0xc78c9c, 0x1f1f24, 0xe8e0d2, 0x6683a6, 0x7c5270, 0x5c7558, 0xb8977a, 0x343860, 0xd0b8a4, 0x8f8f98, 0x5a2f3a];
const SKIN = [0xc08a68, 0xa87250, 0xd09a78, 0x935f42, 0xd8a888, 0x9f6a4a];
const BAGS = [0x3f444a, 0x26262b, 0x5e3527, 0x2a4260, 0x51523a, 0x6e2f36];
const SHOES = [0xd8d6d0, 0x26262a, 0x55504a, 0x3a4a60, 0xa8a49a];
const rnd = Math.random, pick = (a) => a[Math.floor(rnd() * a.length)];
const luma = (c) => (((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11) / 255;
const shift = (c, k) => [16, 8, 0].reduce((o, s) => o | (Math.max(0, Math.min(255, Math.round(((c >> s) & 255) * k))) << s), 0);
const bits = (...w) => w.reduce((s, b) => s + (b ? 2 ** b : 0), 0);
// patterns: 0 plain, 1 flowers, 2 checks, 3 small motif, 4 buttoned front, 5 chest stripe; +10 × face
// (0/1), +20 when the sleeves are short

export function randomLook(female) {
  const skin = pick(SKIN), size = 0.955 + rnd() * 0.09;
  if (female) {
    const top = pick(KURUNG), kurung = rnd() < 0.72, plain = rnd() < 0.42;
    let hijab = pick(HIJAB);
    if (hijab === top) hijab = 0x1f1f24;
    return {
      female, skin, size, top, bottom: kurung ? (rnd() < 0.75 ? top : shift(top, 0.6)) : pick([0x26262b, 0x39445a, 0x51443a, 0x1f2f4a, 0x6a5a4a]),
      head: hijab, bag: pick(BAGS), shoe: pick(SHOES), accent: luma(top) > 0.5 ? shift(top, 0.55) : pick([0xe8dcc0, 0xe0b0b8, 0xd8c070]),
      wear: bits(kurung && WEAR.kurung, rnd() < 0.68 ? WEAR.bawal : WEAR.labuh, [WEAR.backpack, WEAR.tote, WEAR.tote, 0][Math.floor(rnd() * 4)]),
      pattern: (plain ? 0 : rnd() < 0.7 ? 1 : 3) + (rnd() < 0.2 ? 10 : 0),
    };
  }
  const kind = rnd(), hair = rnd() < 0.55 ? WEAR.hair : WEAR.hair2, look = { female, skin, size, head: pick([0x17120f, 0x1f1713, 0x2a1d16]), bag: pick(BAGS), shoe: pick(SHOES) };
  const carry = [WEAR.backpack, WEAR.backpack, WEAR.sling, 0][Math.floor(rnd() * 4)], face = rnd() < 0.3 ? 10 : 0;
  if (kind < 0.2) { // baju Melayu with sampin
    const top = pick(MELAYU);
    return { ...look, top, bottom: top, accent: pick(SAMPIN), shoe: 0x26262a, wear: bits(WEAR.collar, WEAR.tunic, WEAR.sampin, WEAR.hair, rnd() < 0.6 && WEAR.kopiah), pattern: 4 + face };
  }
  const top = pick(TOPS), accent = luma(top) > 0.45 ? shift(top, 0.5) : 0xe6e2d8;
  if (kind < 0.55) return { ...look, top, bottom: pick(PANTS), accent, wear: bits(hair, carry), pattern: 20 + (rnd() < 0.35 ? 5 : 0) + face }; // T-shirt
  if (kind < 0.75) return { ...look, top, bottom: pick(PANTS), accent, wear: bits(WEAR.collar, hair, carry), pattern: 20 + 4 + face }; // polo
  const kopiah = rnd() < 0.3;
  return { ...look, top, bottom: pick(PANTS), accent: kopiah ? 0xf0ece2 : accent, wear: bits(WEAR.collar, kopiah ? WEAR.hair : hair, carry, kopiah && WEAR.kopiah), pattern: (!kopiah && rnd() < 0.45 ? 2 : 4) + face }; // shirt
}
// fixed looks for named characters
export const LOOKS = {
  lelaki: { female: false, skin: 0xc08a68, size: 1, top: 0xc99632, bottom: 0x2f4568, head: 0x1f1713, bag: 0x3f444a, shoe: 0xd8d6d0, accent: 0xe6e2d8, wear: bits(WEAR.collar, WEAR.hair2, WEAR.backpack), pattern: 24 },
  perempuan: { female: true, skin: 0xc08a68, size: 1.03, top: 0x2f7f7a, bottom: 0x2f7f7a, head: 0xc78c9c, bag: 0x3f444a, shoe: 0x55504a, accent: 0xe8dcc0, wear: bits(WEAR.kurung, WEAR.bawal, WEAR.backpack), pattern: 1 },
};

function writeLook(d, o, L, lamp) {
  d[o + 20] = L.skin; d[o + 21] = L.top; d[o + 22] = L.bottom; d[o + 23] = L.head;
  d[o + 24] = L.bag; d[o + 25] = L.shoe; d[o + 26] = L.accent; d[o + 27] = L.wear + 1; // bit 0 is always on
  d[o + 28] = L.pattern; d[o + 29] = L.size + 2 * Math.round((lamp || 0) * 20);
}

// ---------- poses ----------
// Every pose writes joint angles into d[o + 4 … o + 19], d[o + 30, 31] and returns how far the
// body drops (metres). a: { phase, swing 0…1, amp (stride angle), run, air, mode, t, seed, female }
export function writePose(d, o, a) {
  const { phase = 0, swing = 0, run = false, air = false, mode = "", t = 0, seed = 0 } = a;
  const J = a.female ? JOINTS.f : JOINTS.m, thigh = J.hip[1] - J.knee[1], shin = J.knee[1];
  const set = (i, ...v) => { for (let k = 0; k < v.length; k++) d[o + i + k] = v[k]; };
  d[o + 30] = 0; d[o + 31] = 0;
  if (mode === "ride") { // seated upright, hands on the bars
    set(4, -1.36, -1.36, 1.42, 1.42); set(8, -0.88, 0.06, -0.5, 0.12, -0.88, 0.06, -0.5, 0.12); set(16, 0.16, 0, 0, -0.08);
    d[o + 30] = 0.14;
    return J.hip[1] - 0.8;
  }
  const breathe = Math.sin(t * 1.3 + seed) * 0.5 + 0.5, look = Math.sin(t * 0.37 + seed * 2.1) * Math.sin(t * 0.21 + seed);
  if (mode === "sit") { // on the mat: brothers cross-legged, sisters kneeling back on their heels
    if (a.female) { set(4, -1.42, -1.42, 2.72, 2.72); d[o + 30] = 0.12; } else { set(4, -1.5, -1.42, 2.15, 2.25); d[o + 30] = 0.72; d[o + 31] = 1.25; }
    set(8, -0.55, 0.04, -0.75, 0.35, -0.55, 0.04, -0.75, 0.35);
    set(16, 0.1 + breathe * 0.02, 0, look * 0.35, 0.16);
    return J.hip[1] - (a.female ? 0.2 : 0.13);
  }
  const sw = Math.sin(phase) * swing; // > 0: left leg forward
  const amp = a.amp ?? (run ? 0.78 : 0.44), lift = air ? 0.5 : 0;
  const knee = (ph) => Math.max(0, Math.sin(ph + 0.9)) * swing * (run ? 1.45 : 0.95) + 0.04;
  set(4, -sw * amp - lift * 0.9, sw * amp - lift * 0.1, knee(phase + Math.PI / 2 - 0.9) * 0.55 + knee(phase - 0.55) * 0.45 + lift, knee(phase + Math.PI * 1.5 - 0.9) * 0.55 + knee(phase + Math.PI - 0.55) * 0.45 + lift * 0.4);
  const el = run ? -1.35 : -0.22 - 0.12 * swing, aw = run ? 0.75 : 0.42;
  set(8, sw * aw - lift * 0.5, 0.05 + lift * 0.3, el - Math.max(0, -sw) * 0.25, 0.1, -sw * aw - lift * 0.5, 0.05 + lift * 0.3, el - Math.max(0, sw) * 0.25, 0.1);
  set(16, (run ? 0.16 : 0.03) + breathe * 0.012, -sw * 0.14, sw * 0.1 + look * 0.4 * (1 - swing), 0.03);
  switch (mode) {
    case "talk": { // hands move while speaking, in turns
      const on = smooth(Math.sin(t * 0.55 + seed * 1.7) * 2), g = Math.sin(t * 2.3 + seed), h = Math.sin(t * 3.1 + seed * 2);
      set(12, -0.35 * on + g * 0.12 * on, 0.08, -0.25 - on * (1.15 + h * 0.2), 0.25 + g * 0.2 * on);
      set(8, -0.2 * on, 0.05, -0.25 - on * 0.7 * (0.5 + 0.5 * g), 0.3);
      d[o + 18] = look * 0.35; d[o + 19] = 0.04 + Math.max(0, Math.sin(t * 2.7 + seed)) * 0.09 * (1 - on);
      break;
    }
    case "phone": set(12, -0.42, 0.03, -1.6, 0.45); d[o + 18] = -0.08; d[o + 19] = 0.42 - Math.max(0, look) * 0.4; break;
    case "greet": // a raised hand beside the shoulder
      set(12, -0.75, 0.3, -1.95, -0.25 + Math.sin(t * 8) * 0.22); d[o + 18] = 0; d[o + 19] = 0.06; break;
    case "modest": // right hand on the chest, eyes lowered
      set(12, -0.32, 0.12, -2.0, 1.05); d[o + 16] = 0.09; d[o + 18] = 0; d[o + 19] = 0.34; break;
  }
  // the hips sink as the legs open, so the standing foot stays on the ground
  const open = Math.abs(sw) * amp;
  return (thigh + shin) * (1 - Math.cos(open)) * (run ? 0.55 : 0.85);
}
const smooth = (v) => { const t = Math.max(0, Math.min(1, v * 0.5 + 0.5)); return t * t * (3 - 2 * t); };

// ---------- shader ----------
const rgb = (h) => pow(vec3(floor(h.div(65536)), mod(floor(h.div(256)), 256), mod(h, 256)).div(255), vec3(2.2));
const rx = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c))); };
const ry = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))); };
const rz = (v, a) => { const c = cos(a), s = sin(a); return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z); };

let faces = null;
const mats = {};
function material(sex) {
  if (mats[sex]) return mats[sex];
  const J = JOINTS[sex], A = Object.fromEntries(ATTR.map((n) => [n, attribute(n, "vec4")]));
  const sk = attribute("sk", "vec4"), sk2 = attribute("sk2", "vec4"), fuv = attribute("fuv", "vec2");
  const nor = varyingProperty("vec3", "vPersonN"), rest = varying(positionGeometry, "vPersonP");
  const shortSleeve = step(19.5, A.pLook.x), faceNo = mod(floor(A.pLook.x.div(10)), 2);
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0 });

  m.positionNode = Fn(() => {
    const p = positionGeometry.toVar(), n = normalGeometry.toVar(), kind = sk.x;
    const left = p.x.greaterThan(0), sd = select(left, float(1), float(-1));
    const isArm = kind.greaterThan(0.5).and(kind.lessThan(1.5)), isLeg = kind.greaterThan(1.5), skirt = kind.greaterThan(2.5);
    // turn point and normal about a joint
    const about = (o, f) => { p.assign(f(p.sub(o)).add(o)); n.assign(f(n)); };

    // arms (sleeves stand a little off the skin)
    const arm = select(left, A.pArmL, A.pArmR);
    p.addAssign(n.mul(select(isArm.and(sk2.x.greaterThan(0.5)), step(sex === "m" ? 1.2 : 0, p.y).max(float(1).sub(shortSleeve)).mul(0.006), float(0))));
    const elbow = vec3(sd.mul(J.elbow[0]), J.elbow[1], 0), shoulder = vec3(sd.mul(J.shoulder[0]), J.shoulder[1], 0);
    const aw = select(isArm, float(1), float(0));
    about(elbow, (v) => rx(v, arm.z.mul(sk.z).mul(aw)));
    about(shoulder, (v) => rx(rz(ry(v, arm.w.mul(sd).mul(-1).mul(aw)), arm.y.mul(sd).mul(aw)), arm.x.mul(aw)));

    // legs; a skirt goes with both of them: its front with the leading leg, its back with the other
    const side = select(skirt, smoothstep(-0.11, 0.11, p.x), step(0, p.x)), sside = side.mul(2).sub(1);
    const f = select(skirt, clamp(p.z.div(0.11), -1, 1), float(0)), L = A.pLeg;
    const hipMix = mix(L.y, L.x, side), hip = mix(hipMix, select(f.greaterThan(0), min(L.x, L.y), max(L.x, L.y)), abs(f).mul(0.5)).toVar();
    // walking, cloth follows the legs only part of the way; seated, it lies flat over the thighs
    const seated = smoothstep(0.95, 1.25, max(L.x, L.y).negate());
    hip.mulAssign(select(skirt, mix(float(0.74), float(1), seated), float(1)));
    p.z.mulAssign(select(skirt, mix(float(1), float(0.55), seated.mul(sk.y)), float(1)));
    const kneeMix = mix(L.w, L.z, side), knee = mix(kneeMix, min(L.z, L.w), max(f, 0).mul(0.8).add(select(skirt, 0.2, 0)));
    const lw = select(isLeg, float(1), float(0)), hipJ = vec3(sside.mul(J.hip[0]), J.hip[1], 0), kneeJ = vec3(sside.mul(J.knee[0]), J.knee[1], 0);
    about(vec3(sside.mul(J.knee[0]), J.ankle, 0), (v) => rx(v, hip.add(knee).mul(-0.45).mul(select(isLeg.and(skirt.not()), sk2.z, float(0)))));
    about(kneeJ, (v) => rx(v, knee.mul(sk.z).mul(lw)));
    about(hipJ, (v) => ry(rx(ry(v, A.pLook.w.mul(sside).mul(lw).mul(sk.y)), hip.mul(sk.y).mul(lw)), A.pLook.z.mul(sside).mul(lw).mul(sk.y)));

    // head, then the spine
    const hw = select(isLeg, float(0), sk2.z), sw = sk.w;
    about(vec3(0, J.neck, -0.01), (v) => ry(rx(v, A.pTrunk.w.mul(hw)), A.pTrunk.z.mul(hw)));
    about(vec3(0, J.spine, 0), (v) => ry(rx(v, A.pTrunk.x.mul(sw)), A.pTrunk.y.mul(sw)));

    // garments that are not worn shrink to nothing
    const worn = step(0.5, mod(floor(A.pCol2.w.div(pow(2, sk2.y)).add(0.001)), 2));
    nor.assign(ry(n, A.pA.w));
    return ry(p.mul(mod(A.pLook.y, 2)).mul(worn), A.pA.w).add(A.pA.xyz);
  })();
  m.normalNode = transformNormalToView(nor).normalize();

  // colours, one per part
  const s = sk2.x, c = A.pCol, c2 = A.pCol2;
  const hex = select(s.lessThan(0.5), c.x, select(s.lessThan(1.5), c.y, select(s.lessThan(2.5), c.z, select(s.lessThan(3.5), c.w, select(s.lessThan(4.5), c2.x, select(s.lessThan(5.5), c2.y, c2.z))))));
  const col = varying(rgb(hex)), skin = varying(rgb(c.x)), accent = varying(rgb(c2.z)), slot = varying(s), kindV = varying(sk.x), shade = varying(sk2.w);
  const pattern = varying(mod(A.pLook.x, 10)), sleeve = varying(shortSleeve), fv = varying(vec3(fuv.x.add(faceNo.mul(0.25)), fuv.y, step(0, fuv.x)));
  const is = (v, k) => step(abs(v.sub(k)), 0.25), H = sex === "m";
  faces ??= faceTexture();
  m.colorNode = Fn(() => {
    const out = col.toVar(), P = rest, cloth = is(slot, 1).add(H ? 0 : is(slot, 2)), arm = is(kindV, 1), trunk = float(1).sub(arm);
    const near = smoothstep(26, 9, positionView.z.negate()); // fine drawing fades out with distance
    // printed cloth, laid along the body
    const ax = abs(P.x).sub(sex === "m" ? 0.205 : 0.175), u = mix(atan(P.x, P.z).mul(0.17), atan(ax, P.z).mul(0.055), arm), print = float(0).toVar();
    if (!H) {
      const g = vec2(u, P.y).mul(11), row = floor(g.y), q = fract(vec2(g.x.add(row.mul(0.5)), g.y)).sub(0.5), r = length(q);
      const petals = smoothstep(0.03, -0.03, r.sub(cos(atan(q.y, q.x).mul(5)).mul(0.09).add(0.2))).mul(smoothstep(0.05, 0.09, r));
      print.assign(mix(is(pattern, 1).mul(petals).mul(0.75), is(pattern, 3).mul(smoothstep(0.13, 0.08, r)).mul(0.65), is(pattern, 3)));
      const hem = smoothstep(0.006, 0.003, abs(P.y.sub(0.55))).add(smoothstep(0.004, 0.002, abs(P.y.sub(0.575)))).mul(is(slot, 1)).mul(trunk);
      print.assign(max(print.mul(near.mul(0.85).add(0.15)), hem.mul(step(0.5, pattern)).mul(0.7)).mul(cloth));
    } else {
      const g = fract(vec2(u, P.y).mul(13)), checks = step(g.x, 0.22).mul(0.5).add(step(g.y, 0.22).mul(0.5));
      const stripe = step(abs(P.y.sub(1.265)), 0.035).mul(is(pattern, 5));
      const front = step(0, P.z).mul(trunk), placket = smoothstep(0.004, 0.002, abs(abs(P.x).sub(0.014))).mul(0.45);
      const low = mix(float(0.75), float(1.27), sleeve); // a polo opens only at the neck
      const button = smoothstep(0.0055, 0.0035, length(vec2(P.x, fract(P.y.div(0.085)).sub(0.5).mul(0.085))));
      print.assign(is(pattern, 2).mul(checks).mul(0.55).add(stripe).mul(cloth));
      out.mulAssign(float(1).sub(is(pattern, 4).add(is(pattern, 2)).mul(cloth).mul(front).mul(step(low, P.y)).mul(max(placket, button.mul(0.6))).mul(near)));
    }
    out.assign(mix(out, accent, print));
    if (H) {
      // short sleeves end above the elbow; round neck of a T-shirt
      out.assign(mix(out, skin, is(slot, 1).mul(arm).mul(sleeve).mul(step(P.y, 1.2))));
      out.mulAssign(float(1).sub(is(slot, 1).mul(smoothstep(0.006, 0.003, abs(P.y.sub(mix(float(0.905), float(1.212), sleeve))))).mul(arm).mul(0.3).mul(near)));
      out.mulAssign(float(1).sub(is(slot, 2).mul(smoothstep(0.004, 0.002, abs(P.z))).mul(0.25).mul(near))); // trouser seam
      // songket thread on the sampin
      const w = fract(vec2(u.mul(16), P.y.mul(16))).sub(0.5), dia = step(abs(w.x).add(abs(w.y)), 0.26);
      out.assign(mix(out, vec3(0.5, 0.36, 0.1), is(slot, 6).mul(step(P.y, 1.1)).mul(dia).mul(near.mul(0.5).add(0.2))));
    }
    // light soles
    out.assign(mix(out, vec3(0.42, 0.41, 0.38), is(slot, 5).mul(step(P.y, 0.022))));
    const face = texture(faces, fv.xy).mul(fv.z).mul(step(0.012, P.z));
    out.assign(out.mul(shade).mul(float(1).sub(face.a)).add(face.rgb));
    return vec4(out, 1);
  })();
  m.roughnessNode = is(slot, 0).mul(-0.3).add(is(slot, 5).mul(-0.3)).add(0.88);
  // a faint sky rim, so people stand out from trees and walls
  const rim = pow(float(1).sub(clamp(normalView.dot(positionView.negate().normalize()), 0, 1)), 3);
  m.emissiveNode = col.mul(0.6).add(0.08).mul(rim).mul(0.22).mul(float(1).sub(NIGHT.mul(0.9)))
    // under a street lamp, from above (low tier)
    .add(col.mul(vec3(1.0, 0.72, 0.4)).mul(varying(floor(A.pLook.y.div(2)).div(20))).mul(nor.y.mul(0.5).add(0.6)).mul(NIGHT).mul(0.7));
  return (mats[sex] = m);
}

// a body mesh for up to n people
function bodies(sex, n) {
  const src = peopleGeometry()[sex], g = new THREE.InstancedBufferGeometry(), d = new Float32Array(n * STRIDE);
  g.setIndex(src.index);
  for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a);
  const b = new THREE.InstancedInterleavedBuffer(d, STRIDE, 1);
  b.setUsage(THREE.DynamicDrawUsage);
  ATTR.forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(b, 4, i * 4)));
  g.instanceCount = n;
  const mesh = new THREE.Mesh(g, material(sex));
  mesh.castShadow = QUALITY !== "low";
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, d, b, g, n: 0, max: n };
}

// soft shade under the feet
let blobMat = null;
function blobs(n) {
  if (!blobMat) {
    blobMat = new THREE.MeshBasicNodeMaterial({ color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -12 });
    blobMat.opacityNode = smoothstep(1, 0.15, length(uv().sub(0.5)).mul(2)).mul(0.5);
  }
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2), blobMat, n);
  m.frustumCulled = false;
  m.renderOrder = 1;
  return m;
}
export function footShade() { const b = blobs(1); b.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0.03, 0)); return b; }

// ---------- the crowd ----------
export class People {
  constructor(scene, n) {
    this.sets = { m: bodies("m", n), f: bodies("f", n) };
    this.blob = blobs(n);
    scene.add(this.sets.m.mesh, this.sets.f.mesh, this.blob);
    this.mat = new THREE.Matrix4();
  }
  begin() { this.sets.m.n = this.sets.f.n = this.k = 0; }
  put(look, x, y, z, yaw, pose, lamp = 0) {
    const s = this.sets[look.female ? "f" : "m"], o = s.n++ * STRIDE, d = s.d;
    pose.female = look.female;
    writeLook(d, o, look, lamp);
    d[o] = x; d[o + 1] = y - writePose(d, o, pose) * look.size; d[o + 2] = z; d[o + 3] = yaw;
    this.blob.setMatrixAt(this.k++, this.mat.makeTranslation(x, y + 0.03, z));
  }
  end() {
    for (const s of Object.values(this.sets)) {
      s.g.instanceCount = s.n; s.mesh.visible = s.n > 0;
      s.b.needsUpdate = true;
    }
    this.blob.count = this.k; this.blob.visible = this.k > 0; this.blob.instanceMatrix.needsUpdate = true;
  }
}

// ---------- one person as an ordinary object (friends, the sister avatar) ----------
export class Person {
  constructor(look) {
    this.look = look;
    this.s = bodies(look.female ? "f" : "m", 1);
    this.root = new THREE.Group();
    this.s.g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.5);
    this.s.mesh.frustumCulled = true;
    this.root.add(this.s.mesh);
    writeLook(this.s.d, 0, look);
    this.pose({});
  }
  // up: raise the body (the mat a seated person is on)
  pose(a, up = 0) {
    a.female = this.look.female;
    this.s.d[1] = up - writePose(this.s.d, 0, a) * this.look.size;
    this.s.b.needsUpdate = true;
  }
}
