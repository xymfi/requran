// Campus traffic: low-poly cars that wander the road graph near the player, keep
// to the left lane, slow for bends, queue behind whatever is ahead (cars, buses,
// pedestrians, you), honk if you block them and overtake things that stay parked.
// No crashes or damage: this is a dakwah site, not a car-theft game.
//
// Each car type is one InstancedMesh (body colour per instance), so the whole
// fleet costs a handful of draw calls.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { attribute, float } from "three/tsl";
import { QUALITY } from "../config.js";
import { NIGHT } from "../world/sky.js";
import { pointInRing } from "../world/geo.js";
import { Route, SpawnGrid } from "../world/roadgraph.js";
import { headlightBeamMaterial } from "../player/vehicles.js";

export const CAR_COUNT = QUALITY === "low" ? 8 : 18;
const RANGE = QUALITY === "low" ? 170 : 240; // cars live within this distance of the player
const PALETTE = [0xc62f2f, 0xf2f2ee, 0x2f3a46, 0x9aa3ab, 0x2f5fa8, 0x1d1f22, 0xd9a52b, 0x3d7a4f, 0x7a2f3f, 0xb8b2a6, 0xe8e6df, 0x5b6a78];

// lane offset to the left of travel (Malaysia drives on the left)
export const laneOf = (e) => (e.oneway ? (e.w >= 6.5 ? e.w / 4 : 0) : Math.min(e.w / 4, 1.9));
export const roadSpeed = (e) => (e.w >= 7 ? 11 : e.k === "service" ? 6 : e.k === "residential" ? 7.5 : 9);

// Distance to the nearest obstacle in a corridor ahead. obstacles: [{x, z, r, fx, fz, speed, kind, owner}]
export function gapAhead(self, x, z, fx, fz, halfW, maxD, obstacles, ignore) {
  let gap = Infinity, who = null;
  for (const o of obstacles) {
    if (o.owner === self || (ignore && ignore(o))) continue;
    const dx = o.x - x, dz = o.z - z, along = dx * fx + dz * fz;
    if (along <= 0 || along > maxD + o.r) continue;
    const lat = Math.abs(dx * fz - dz * fx);
    if (lat > halfW + o.r) continue;
    // oncoming traffic in its own lane is not in the way
    if (o.fx !== undefined && o.fx * fx + o.fz * fz < -0.3 && lat > 0.7) continue;
    const g = along - o.r;
    if (g < gap) { gap = g; who = o; }
  }
  return { gap, who };
}

export class Traffic {
  constructor(graph, world, col, scene) {
    this.g = graph;
    this.col = col;
    const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
    this.spawns = new SpawnGrid(graph, 14, 40, (e) => !/^(motorway|trunk)/.test(e.k));
    this.inCampus = inCampus;
    this.types = carTypes();
    this.cars = [];
    const perType = Math.ceil(CAR_COUNT / this.types.length);
    this.meshes = this.types.map((t) => {
      const m = new THREE.InstancedMesh(t.geo, carMaterial(), perType);
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = "cars-" + t.name;
      scene.add(m);
      return m;
    });
    this.beams = null;
    if (QUALITY !== "low") {
      const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).scale(2.9, 1, 10).translate(0, 0.1, 7);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
      this.beams = new THREE.InstancedMesh(g, headlightBeamMaterial(), CAR_COUNT);
      this.beams.frustumCulled = false;
      this.beams.renderOrder = 3;
      scene.add(this.beams);
    }
    const c = new THREE.Color();
    for (let i = 0; i < CAR_COUNT; i++) {
      const type = i % this.types.length, slot = Math.floor(i / this.types.length);
      const car = { id: i, kind: "car", type, slot, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, active: false, len: this.types[type].len, halfW: 0.95 };
      this.meshes[type].setColorAt(slot, c.setHex(PALETTE[(i * 7 + 3) % PALETTE.length]));
      this.cars.push(car);
    }
    for (const m of this.meshes) {
      for (let s = 0; s < m.count; s++) m.setMatrixAt(s, ZERO);
      m.instanceColor.needsUpdate = true;
    }
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler(0, 0, 0, "YXZ");
    this.v = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
    this.on = { horn: () => {} };
    this.started = false;
  }

  // visible from the camera? (used to spawn and despawn out of sight)
  static seen(cam, x, z, near = 150) {
    const dx = x - cam.position.x, dz = z - cam.position.z, d = Math.hypot(dx, dz);
    if (d > near) return false;
    if (d < 10) return true;
    const f = cam.getWorldDirection(_dir);
    return (dx * f.x + dz * f.z) / (d * Math.hypot(f.x, f.z) || 1) > 0.55;
  }

  spawn(car, focus, cam, first) {
    const others = this.obstaclesCache || [];
    const p = this.spawns.pick(focus.x, focus.z, first ? 18 : 70, RANGE * 0.92, (s) =>
      this.inCampus(s.x, s.z) &&
      (first || !Traffic.seen(cam, s.x, s.z)) &&
      !this.cars.some((o) => o.active && o !== car && Math.hypot(o.x - s.x, o.z - s.z) < 14) &&
      !others.some((o) => o.kind !== "car" && Math.hypot(o.x - s.x, o.z - s.z) < 10),
    );
    if (!p) { car.active = false; return; }
    car.route = new Route(this.g, p.e, p.s, (last) => this.g.next(last));
    const [x, z, dx, dz] = car.route.ahead(0, laneOf);
    Object.assign(car, { x, z, y: this.col.groundAt(x, z), yaw: Math.atan2(dx, dz), speed: roadSpeed(p.e) * 0.6, active: true, stuckT: 0, overT: 0, ghostT: 0, honkT: 0, base: 0.85 + ((car.id * 37) % 10) / 40 });
  }

  // obstacle circles for other agents and the collision system
  obstacles(out) {
    for (const c of this.cars) {
      if (!c.active) continue;
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), o = c.len / 2 - 1.0;
      for (const k of [o, -o]) out.push({ x: c.x + fx * k, y: c.y, z: c.z + fz * k, r: 1.0, fx, fz, speed: c.speed, kind: "car", owner: c });
    }
    return out;
  }

  update(dt, focus, cam, obstacles) {
    this.obstaclesCache = obstacles;
    if (!this.started) { this.started = true; for (const c of this.cars) this.spawn(c, focus, cam, true); }
    for (const car of this.cars) {
      if (!car.active) { if (Math.random() < dt * 2) this.spawn(car, focus, cam, false); continue; }
      const d = Math.hypot(car.x - focus.x, car.z - focus.z);
      if ((d > RANGE && !Traffic.seen(cam, car.x, car.z, 200)) || d > RANGE * 1.5) { this.spawn(car, focus, cam, false); continue; }
      this.drive(car, dt, obstacles);
    }
    this.render();
  }

  drive(car, dt, obstacles) {
    const r = car.route;
    car.overT -= dt; car.ghostT -= dt; car.honkT -= dt;
    const flip = car.overT > 0;
    const lane = (e) => (flip ? -(laneOf(e) || 1.7) : laneOf(e));
    const e = r.edge;

    // steer towards a point ahead on the lane (pure pursuit)
    const look = 3 + car.speed * 0.45;
    const [tx, tz] = r.ahead(look, lane);
    let want = Math.atan2(tx - car.x, tz - car.z) - car.yaw;
    want = Math.atan2(Math.sin(want), Math.cos(want));
    car.yaw += THREE.MathUtils.clamp(want * 4 * dt, -2.2 * dt, 2.2 * dt);

    // target speed: road type, bends ahead, then whatever is in front
    const vmax = roadSpeed(e) * car.base;
    const a0 = r.ahead(0), a1 = r.ahead(14);
    const turn = 1 - (a0[2] * a1[2] + a0[3] * a1[3]);
    let target = Math.min(vmax, Math.max(3.2, vmax * (1 - turn * 0.9)));
    const [cx, cz] = r.ahead(7, lane), ex = cx - car.x, ez = cz - car.z, el = Math.hypot(ex, ez) || 1;
    const ghost = car.ghostT > 0;
    const { gap, who } = gapAhead(car, car.x, car.z, ex / el, ez / el, car.halfW, 12 + car.speed * 1.6, obstacles, ghost ? (o) => o.kind === "car" || o.kind === "bus" : null);
    const front = car.len / 2;
    if (who) target = Math.min(target, Math.max(0, (gap - front - 2.2) * 1.2));
    if (target > car.speed) car.speed = Math.min(target, car.speed + 2.8 * dt);
    else car.speed -= Math.min(car.speed - target, 9 * dt);

    // blocked: honk at the player, overtake anything that stays put, ghost through gridlock
    if (who && car.speed < 0.3) {
      car.stuckT = (car.stuckT || 0) + dt;
      if (car.stuckT > 1.2 && car.honkT <= 0 && who.kind === "player") { car.honkT = 7; this.on.horn(car.x, car.z); }
      if (car.stuckT > 3 && car.overT <= -1 && (who.speed || 0) < 0.3 && who.kind !== "ped") car.overT = 5;
      if (car.stuckT > 8) { car.ghostT = 3; car.stuckT = 0; }
    } else car.stuckT = Math.max(0, (car.stuckT || 0) - dt * 2);

    // move
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    car.x += fx * car.speed * dt;
    car.z += fz * car.speed * dt;
    r.advance(car.speed * dt);
    // recover if the car ever drifts off its lane (very sharp junctions)
    const [px, pz] = r.ahead(0, lane);
    if (Math.hypot(px - car.x, pz - car.z) > 6) { car.x = px; car.z = pz; car.yaw = Math.atan2(r.ahead(1)[2], r.ahead(1)[3]); }
    const y = this.col.groundAt(car.x, car.z, car.y + 1);
    car.y += (y - car.y) * Math.min(1, dt * 12);
    const hf = this.col.groundAt(car.x + fx * 1.4, car.z + fz * 1.4, car.y + 1), hb = this.col.groundAt(car.x - fx * 1.4, car.z - fz * 1.4, car.y + 1);
    car.pitch += (-Math.atan2(hf - hb, 2.8) - car.pitch) * Math.min(1, dt * 8);
  }

  render() {
    const { m4, q, e, v, one } = this;
    for (const car of this.cars) {
      const mesh = this.meshes[car.type];
      if (!car.active) { mesh.setMatrixAt(car.slot, ZERO); if (this.beams) this.beams.setMatrixAt(car.id, ZERO); continue; }
      e.set(car.pitch, car.yaw, 0);
      q.setFromEuler(e);
      m4.compose(v.set(car.x, car.y, car.z), q, one);
      mesh.setMatrixAt(car.slot, m4);
      if (this.beams) this.beams.setMatrixAt(car.id, m4);
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
    if (this.beams) { this.beams.instanceMatrix.needsUpdate = true; this.beams.visible = NIGHT.value > 0.05; }
  }

  // nearest few active cars (for engine sounds)
  nearest(x, z, n = 3) {
    return this.cars.filter((c) => c.active).map((c) => ({ c, d: Math.hypot(c.x - x, c.z - z) })).sort((a, b) => a.d - b.d).slice(0, n);
  }
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _dir = new THREE.Vector3();

// ---------- models (forward = +z) ----------
let carMat = null;
function carMaterial() {
  if (carMat) return carMat;
  carMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.2 });
  carMat.emissiveNode = attribute("glowc", "vec3").mul(NIGHT.mul(2.6).add(float(0.12)));
  return carMat;
}

function carTypes() {
  const part = (w, h, l, x, y, z, rgb, glow = [0, 0, 0]) => {
    const g = new THREE.BoxGeometry(w, h, l).toNonIndexed();
    g.translate(x, y, z);
    const n = g.attributes.position.count, col = new Float32Array(n * 3), gl = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col.set(rgb, i * 3); gl.set(glow, i * 3); }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("glowc", new THREE.BufferAttribute(gl, 3));
    g.deleteAttribute("uv");
    return g;
  };
  const wheel = (x, z, r) => {
    const g = new THREE.CylinderGeometry(r, r, 0.24, 10).toNonIndexed();
    g.rotateZ(Math.PI / 2);
    g.translate(x, r, z);
    const n = g.attributes.position.count, col = new Float32Array(n * 3).fill(0.05);
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("glowc", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.deleteAttribute("uv");
    return g;
  };
  const BODY = [1, 1, 1], GLASS = [0.12, 0.14, 0.17], DARK = [0.08, 0.08, 0.09], LENS = [0.95, 0.93, 0.88];
  const HEAD = [1, 0.9, 0.65], TAIL = [1, 0.08, 0.04];
  const build = (name, L, W, H, cabin) => {
    const r = 0.32, base = 0.28, lowerH = H * 0.48;
    const parts = [
      part(W, lowerH, L, 0, base + lowerH / 2, 0, BODY),
      part(W - 0.14, H - lowerH - base, cabin.len, 0, base + lowerH + (H - lowerH - base) / 2, cabin.z, GLASS),
      part(W - 0.12, 0.07, cabin.len - 0.2, 0, H + 0.02, cabin.z, BODY), // roof
      part(W + 0.02, 0.16, 0.12, 0, base + 0.12, L / 2, DARK), // bumpers
      part(W + 0.02, 0.16, 0.12, 0, base + 0.12, -L / 2, DARK),
    ];
    for (const s of [-1, 1]) {
      parts.push(part(0.34, 0.13, 0.06, s * (W / 2 - 0.26), base + lowerH - 0.12, L / 2 + 0.01, LENS, HEAD));
      parts.push(part(0.3, 0.12, 0.06, s * (W / 2 - 0.22), base + lowerH - 0.1, -L / 2 - 0.01, [0.6, 0.1, 0.08], TAIL));
      for (const z of [L / 2 - 0.8, -L / 2 + 0.75]) parts.push(wheel(s * (W / 2 - 0.12), z, r));
    }
    const geo = mergeGeometries(parts);
    geo.computeVertexNormals();
    return { name, geo, len: L };
  };
  return [
    build("hatch", 3.9, 1.7, 1.52, { len: 2.0, z: -0.25 }),
    build("sedan", 4.5, 1.76, 1.42, { len: 2.1, z: -0.2 }),
    build("mpv", 4.6, 1.8, 1.72, { len: 3.0, z: -0.35 }),
  ];
}
