// The silver Bezza "VQC 3375": now and then one turns up in traffic (5%), and one is parked at
// the Faculty of Engineering for the player to drive.
// Up close it is the detailed model (public/models/bezza.glb, 25k triangles, Meshopt, built by
// tools/build-bezza.mjs): body + four wheels that spin and steer. Its paint, glass, lamps and
// shut lines are drawn (player/bezzaskin.js) and it reflects the live sky. Past LOD_FAR it swaps
// to the low-poly kit car (game/carmodels.js, the traffic's shared shape kit and material).
// If the model fails to load, the low-poly car is used everywhere.
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { attribute, float, vec2, vec3, select, texture, positionGeometry, reflect, normalize, positionWorld, cameraPosition, normalWorld, mix, pow, max, clamp, smoothstep, step, length, dot } from "three/tsl";
import { carType, carMaterial, paintedCar, contactMaterial, contactPlane } from "../game/carmodels.js";
import { NIGHT } from "../world/sky.js";
import { bezzaTextures, VIEWS } from "./bezzaskin.js";

export const BEZZA = { plate: "VQC 3375", len: 4.15, halfW: 0.84 };
const SILVER = [0.48, 0.515, 0.552]; // linear #B8BEC4
const LOD_FAR = 40; // metres from the camera where the detailed model gives way
let shared = null;
let detail = null; // { body: { geo }, wheels: [{ geo, x, y, z, r, front }], plates }

// Fetch the detailed model; call early and await before makeBezza().
// The GLB has one mesh per part: 5 draws.
export async function loadBezza(url = "models/bezza.glb") {
  try {
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
    let root = gltf.scene;
    gltf.scene.traverse((o) => { if (o.userData.wheels) root = o; });
    gltf.scene.updateMatrixWorld(true);
    const info = root.userData;
    const d = { body: null, wheels: [], plates: info.plates };
    for (const node of root.children) {
      const w = info.wheels.find((w) => w.name === node.name);
      if (!w && node.name !== "Body") continue;
      const off = w ? new THREE.Matrix4().makeTranslation(-w.x, -w.y, -w.z) : new THREE.Matrix4();
      let geo = null;
      node.traverse((o) => { if (o.isMesh) geo = bake(o, new THREE.Matrix4().multiplyMatrices(off, o.matrixWorld)); });
      geo.computeBoundingSphere();
      if (w) d.wheels.push({ ...w, geo });
      else d.body = { geo };
    }
    if (d.body && d.wheels.length === 4) detail = d;
  } catch (e) {
    console.warn("Model Bezza gagal dimuatkan — guna kereta ringkas", e);
  }
}

// float copy of a (possibly quantized) mesh, moved by m
function bake(mesh, m) {
  const src = mesh.geometry, n = src.attributes.position.count;
  const g = new THREE.BufferGeometry();
  const f3 = (a) => { const out = new Float32Array(n * 3); for (let i = 0; i < n; i++) { out[i * 3] = a.getX(i); out[i * 3 + 1] = a.getY(i); out[i * 3 + 2] = a.getZ(i); } return new THREE.BufferAttribute(out, 3); };
  g.setAttribute("position", f3(src.attributes.position));
  g.setAttribute("normal", f3(src.attributes.normal));
  if (src.attributes._pn) g.setAttribute("facing", f3(src.attributes._pn)); // which drawing it takes
  g.setIndex(Array.from(src.index.array));
  g.applyMatrix4(m);
  const P = g.attributes.position, N = g.attributes.normal, W = g.attributes.facing;
  if (!W) return g;
  // glass and large panels take the widely smoothed direction, so reflections run clean over them
  const ramp = (a, b, v) => Math.max(0, Math.min(1, (v - a) / (b - a)));
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const x = Math.abs(P.getX(i)), y = P.getY(i), z = P.getZ(i);
    if (x > 0.73 && y > 0.94 && z > 0.45 && z < 0.95) continue; // door mirrors
    v.fromBufferAttribute(N, i); w.fromBufferAttribute(W, i).normalize();
    const flat = ramp(0.75, 0.97, v.dot(w)), k = Math.max(ramp(0.98, 1.06, y), 0.8 * ramp(0.7, 0.9, Math.max(Math.abs(w.x), w.y))) * flat;
    v.lerp(w, k).normalize();
    N.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

// The game's live sky (env.U from buildSky): the Bezza reflects it, so it follows day and night
let skyU = null;
export function bezzaSky(U) { skyU = U; }

// what the surface is made of: { col, paint, rough, glow }
function bodyLook() {
  const tex = bezzaTextures(), p = positionGeometry, n = attribute("facing", "vec3"), a = n.abs();
  const at = ([x, y, left, h], u, v) => vec2(u.sub(left).mul(VIEWS.S).add(x), float(h).sub(v).mul(VIEWS.S).add(y)).div(VIEWS.size);
  const uvs = [at(VIEWS.side, p.z, p.y), at(VIEWS.front, p.x, p.y), at(VIEWS.rear, p.x, p.y), at(VIEWS.top, p.z, p.x.abs())];
  // the gradients are taken before choosing, so the borders between drawings leave no thin lines
  // the bumpers' vents and grille are deep: all their inner faces take the front or rear drawing
  const ax = p.x.abs(), face = p.z.greaterThan(1.72).and(p.y.lessThan(0.66).or(ax.lessThan(0.39).and(p.y.lessThan(0.775))));
  const tail = p.z.lessThan(-1.88).and(p.y.lessThan(0.66)), end = face.or(tail);
  const isTop = n.y.greaterThan(max(a.x, a.z).mul(1.05)).and(end.not()), isSide = a.x.greaterThan(a.z).and(end.not()), isFront = p.z.greaterThan(0);
  const pick = (f) => select(isTop, f(uvs[3]), select(isSide, f(uvs[0]), select(isFront, f(uvs[1]), f(uvs[2]))));
  const at2 = pick((v) => v), dx = pick((v) => v.dFdx()), dy = pick((v) => v.dFdy());
  const col = texture(tex.map, at2).grad(dx, dy), msk = texture(tex.mask, at2).grad(dx, dy);
  // the door mirrors stick out in front of the windows: painted, with a glass at the back
  const mirror = step(0.735, p.x.abs()).mul(step(1.0, p.y.add(step(0.79, p.x.abs()).mul(0.06)))).mul(step(0.45, p.z)).mul(step(p.z, 0.95));
  const glass = mirror.mul(step(attribute("normal", "vec3").z, -0.8));
  // underside and wheel wells
  const well = (z, y) => step(length(p.yz.sub(vec2(y, z))), 0.346).max(step(p.z.sub(z).abs(), 0.43).mul(step(p.y, 0.7)).mul(step(ax, 0.67)));
  // … and whatever else near a wheel faces it: the arch lining out to the edge of the wing
  const lining = (z, y) => { const c = vec2(y, z).sub(p.yz), r = length(c); return step(r, 0.52).mul(step(0.3, dot(n.yz, c.div(r.max(0.01))))).mul(step(p.y, 0.78)); };
  const under = step(n.y, -0.6).mul(step(p.y, 0.5)).max(well(1.2, 0.32)).max(well(-1.115, 0.295)).max(lining(1.2, 0.32)).max(lining(-1.115, 0.295));
  const plain = mirror.max(under);
  return {
    col: mix(col.rgb, mix(vec3(0.004), vec3(0.05, 0.06, 0.07), glass), plain),
    paint: mix(msk.r, mirror.mul(float(1).sub(glass)), plain),
    rough: mix(msk.g, mix(float(0.27), float(0.05), glass).max(under.mul(0.85)), plain),
    glow: msk.b.mul(float(1).sub(plain)),
  };
}
function wheelLook() {
  const p = positionGeometry, r = length(p.yz), d = p.x.abs();
  // alloy: the lip and the spokes that stand proud; behind them it is dark
  const rim = step(r, 0.216), spoke = max(smoothstep(0.018, 0.034, d), step(0.196, r)).mul(rim);
  return {
    col: mix(mix(vec3(0.0075), vec3(0.012), rim), vec3(0.27, 0.285, 0.3), spoke),
    paint: float(0), rough: mix(float(0.88), float(0.3), spoke), metal: spoke.mul(0.8), glow: float(0),
  };
}
const mats = {};
function bezzaMaterial(part) {
  if (mats[part]) return mats[part];
  const m = new THREE.MeshPhysicalNodeMaterial(), k = part === "body" ? bodyLook() : wheelLook();
  m.colorNode = k.col.add(vec3(...SILVER).mul(k.paint));
  m.metalnessNode = k.metal ?? k.paint.mul(0.75).add(0.08);
  m.roughnessNode = k.rough;
  m.clearcoatNode = k.paint.mul(0.8);
  m.clearcoatRoughnessNode = float(0.08);
  m.emissiveNode = k.col.mul(k.glow).mul(NIGHT.mul(2.6).add(0.12));
  if (skyU) {
    // sky above, darker ground below, along the reflected view ray; a wide soft horizon so
    // small dents in the surface don't flip between bright sky and dark ground
    const r = reflect(normalize(positionWorld.sub(cameraPosition)), normalWorld);
    const above = mix(skyU.horizon, skyU.zenith, pow(max(r.y, 0), 0.55));
    const below = mix(skyU.horizon.mul(0.8), skyU.ground.mul(0.45), clamp(r.y.negate().mul(2), 0, 1));
    m.envNode = mix(below, above, smoothstep(-0.3, 0.35, r.y)).mul(0.8);
  }
  return (mats[part] = m);
}

function parts() {
  if (shared) return shared;
  // the stand-in: the same small three-box sedan shape from the traffic's kit
  const t = carType("bezza");
  const m = { geo: paintedCar(t.near, [...SILVER, 0]), plates: t.plates };
  const cv = document.createElement("canvas");
  cv.width = 256; cv.height = 64;
  const g = cv.getContext("2d");
  g.fillStyle = "#0b0b0c"; g.fillRect(0, 0, 256, 64);
  g.fillStyle = "#f4f4f4"; g.font = "bold 46px 'DM Sans', Arial, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(BEZZA.plate, 128, 35, 240);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  shared = { m, plate: new THREE.MeshBasicMaterial({ map: tex }), plateGeo: new THREE.PlaneGeometry(0.5, 0.125) };
  return shared;
}

function addPlates(group, front, rear) {
  const { plate, plateGeo } = parts();
  const fp = new THREE.Mesh(plateGeo, plate);
  fp.position.set(0, front[0], front[1]);
  const rp = new THREE.Mesh(plateGeo, plate);
  rp.position.set(0, rear[0], rear[1]);
  rp.rotation.y = Math.PI;
  group.add(fp, rp);
}

function simpleBezza() {
  const { m } = parts();
  const group = new THREE.Group();
  const body = new THREE.Mesh(m.geo, carMaterial());
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  addPlates(group, m.plates.front, m.plates.rear);
  return group;
}

// The detailed model: body plus axle pivots (steer about y) holding spinners (roll about x)
function detailedBezza(frustumCulled = true) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(detail.body.geo, bezzaMaterial("body"));
  body.castShadow = true;
  body.receiveShadow = true;
  body.frustumCulled = frustumCulled;
  group.add(body);
  const wheels = [], steer = [];
  for (const w of detail.wheels) {
    const pivot = new THREE.Group();
    pivot.position.set(w.x, w.y, w.z);
    const spin = new THREE.Group();
    spin.userData.r = w.r;
    const mesh = new THREE.Mesh(w.geo, bezzaMaterial("wheel"));
    mesh.castShadow = false; // small parts: skip the shadow pass
    mesh.frustumCulled = frustumCulled;
    spin.add(mesh);
    pivot.add(spin);
    group.add(pivot);
    wheels.push(spin);
    if (w.front) steer.push(pivot);
  }
  addPlates(group, detail.plates.front, detail.plates.rear);
  group.userData = { wheels, steer };
  return group;
}

// A ready-to-place Bezza (forward = +z). userData.wheels: spinners (rotation.x, userData.r);
// userData.steer: front pivots (rotation.y).
export function makeBezza() {
  const group = new THREE.Group();
  group.name = "bezza";
  const shade = new THREE.Mesh(contactPlane(1.67, BEZZA.len), contactMaterial());
  shade.renderOrder = 1;
  group.add(shade);
  if (!detail) {
    group.add(simpleBezza());
    group.userData = { wheels: [], steer: [] };
    return group;
  }
  const near = detailedBezza();
  const lod = new THREE.LOD();
  lod.addLevel(near, 0);
  lod.addLevel(simpleBezza(), LOD_FAR);
  group.add(lod);
  group.userData = near.userData;
  return group;
}

// Roll the wheels by a distance travelled (metres)
export function rollBezza(obj, dist) {
  for (const w of obj.userData.wheels) w.rotation.x += dist / w.userData.r;
}

// Unculled copy of the detailed model, to compile its shaders during loading
export function bezzaWarmup() {
  return detail ? detailedBezza(false) : null;
}
