// The silver Bezza "VQC 3375": now and then one turns up in traffic (5%), and one is parked at
// the Faculty of Engineering for the player to drive.
// Up close it is the detailed model (public/models/bezza.glb, ~25k triangles, Meshopt, built by
// tools/build-bezza.mjs): body + four wheels that spin and steer, metallic silver with matte
// black trim, tinted glass, chrome rims and lamps, reflecting the live sky. Past LOD_FAR it swaps
// to the low-poly kit car (game/carmodels.js, ~400 triangles, the traffic's shared material).
// If the model fails to load, the low-poly car is used everywhere.
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { attribute, float, reflect, normalize, positionWorld, cameraPosition, normalWorld, mix, pow, max, clamp, smoothstep } from "three/tsl";
import { carModel, carMaterial } from "../game/carmodels.js";
import { NIGHT } from "../world/sky.js";

export const BEZZA = { plate: "VQC 3375", len: 4.15, halfW: 0.84 };
const SILVER = [0.5, 0.53, 0.56];
const LOD_FAR = 40; // metres from the camera where the detailed model gives way
let shared = null;
let detail = null; // { body: { geo }, wheels: [{ geo, x, y, z, r, front }], plates }

// Fetch the detailed model; call early and await before makeBezza().
// The GLB has one primitive per trim material (paint, trim, glass, chrome, tyre, lamps). Each
// part's primitives are merged here into one geometry whose vertices carry their material's
// colour, metalness/roughness/clearcoat and glow, so the whole car is one material and 5 draws.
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
      const geos = [];
      node.traverse((o) => { if (o.isMesh) geos.push(bake(o, new THREE.Matrix4().multiplyMatrices(off, o.matrixWorld))); });
      const geo = mergeGeometries(geos);
      geo.computeBoundingSphere();
      if (w) d.wheels.push({ ...w, geo });
      else d.body = { geo };
    }
    if (d.body && d.wheels.length === 4) detail = d;
  } catch (e) {
    console.warn("Model Bezza gagal dimuatkan — guna kereta ringkas", e);
  }
}

// float copy of a (possibly quantized) mesh, moved by m, with its material baked per vertex
function bake(mesh, m) {
  const src = mesh.geometry, n = src.attributes.position.count, mat = mesh.material;
  const g = new THREE.BufferGeometry();
  const f3 = (a) => { const out = new Float32Array(n * 3); for (let i = 0; i < n; i++) { out[i * 3] = a.getX(i); out[i * 3 + 1] = a.getY(i); out[i * 3 + 2] = a.getZ(i); } return new THREE.BufferAttribute(out, 3); };
  const fill = (v) => { const out = new Float32Array(n * 3); for (let i = 0; i < n; i++) out.set(v, i * 3); return new THREE.BufferAttribute(out, 3); };
  g.setAttribute("position", f3(src.attributes.position));
  g.setAttribute("normal", f3(src.attributes.normal));
  g.setIndex(Array.from(src.index.array));
  g.applyMatrix4(m);
  const glow = mat.emissive ? mat.emissive.clone().multiplyScalar(mat.emissiveIntensity ?? 1) : new THREE.Color(0, 0, 0);
  g.setAttribute("color", fill(mat.color.toArray()));
  g.setAttribute("pbr", fill([mat.metalness ?? 0, mat.roughness ?? 1, mat.clearcoat ?? 0]));
  g.setAttribute("glowc", fill(glow.toArray()));
  return g;
}

// The game's live sky (env.U from buildSky): the Bezza reflects it, so it follows day and night
let skyU = null;
export function bezzaSky(U) { skyU = U; }

let bzMat = null;
function bezzaMaterial() {
  if (bzMat) return bzMat;
  const m = new THREE.MeshPhysicalNodeMaterial({ vertexColors: true });
  const pbr = attribute("pbr", "vec3");
  m.metalnessNode = pbr.x;
  m.roughnessNode = pbr.y;
  m.clearcoatNode = pbr.z;
  m.clearcoatRoughnessNode = float(0.08);
  m.emissiveNode = attribute("glowc", "vec3").mul(NIGHT.mul(2.6).add(float(0.12)));
  if (skyU) {
    // sky above, darker ground below, along the reflected view ray; a wide soft horizon so
    // small dents in the surface don't flip between bright sky and dark ground
    const r = reflect(normalize(positionWorld.sub(cameraPosition)), normalWorld);
    const above = mix(skyU.horizon, skyU.zenith, pow(max(r.y, 0), 0.55));
    const below = mix(skyU.horizon.mul(0.8), skyU.ground.mul(0.45), clamp(r.y.negate().mul(2), 0, 1));
    m.envNode = mix(below, above, smoothstep(-0.3, 0.35, r.y)).mul(0.8);
  }
  bzMat = m;
  return m;
}

function parts() {
  if (shared) return shared;
  // the low-poly stand-in: a small three-box sedan, short bonnet, tall cabin, short boot
  const m = carModel("bezza", { L: BEZZA.len, W: 1.67, H: 1.5, belt: 0.93, nose: 0.68, hood: 0.95, ws: 0.78, rs: 0.6, tail: 0.62, paintRGB: SILVER });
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
  const mat = bezzaMaterial();
  const group = new THREE.Group();
  const body = new THREE.Mesh(detail.body.geo, mat);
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
    const mesh = new THREE.Mesh(w.geo, mat);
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
