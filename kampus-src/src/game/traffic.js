// Campus traffic: low-poly cars that wander the road graph near the player, keep
// to the left lane, slow for bends, queue behind whatever is ahead (cars, buses,
// pedestrians, you), honk if you block them and overtake things that stay parked.
// No crashes or damage: this is a dakwah site, not a car-theft game.
//
// Each car type is one InstancedMesh (colour and wheel turn per car, see carmodels.js), so the
// whole fleet costs a handful of draw calls; one more draws the soft shadow under each car.
import * as THREE from "three/webgpu";
import { QUALITY } from "../config.js";
import { NIGHT } from "../world/sky.js";
import { pointInRing } from "../world/geo.js";
import { roadLift } from "../world/roadgrid.js";
import { Route, SpawnGrid } from "../world/roadgraph.js";
import { headlightBeamMaterial } from "../player/vehicles.js";
import { carMaterial, carTypes, carInstances, contactMaterial, contactPlane } from "./carmodels.js";

// chance that a car joining the traffic is the silver Bezza VQC 3375 (only one at a time);
// ?bezza=1 forces it for testing
const BEZZA_RATE = new URLSearchParams(location.search).has("bezza") ? 1 : 0.05;
export const CAR_COUNT = QUALITY === "low" ? 8 : 18;
const RANGE = QUALITY === "low" ? 170 : 240; // cars live within this distance of the player
// Malaysian streets are mostly white, silver, grey and black, with the odd red, blue or maroon
const PALETTE = [0xf2f2ee, 0xb9bec4, 0xc62f2f, 0x2b2e33, 0xe9e8e2, 0x8a9096, 0x24427a, 0xf4f3ef, 0x6b2430, 0xa8a196, 0x5b6a78, 0xd2d4d6];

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
      const { geo, carc } = carInstances(t.near, perType);
      const m = new THREE.InstancedMesh(geo, carMaterial(), perType);
      m.userData.carc = carc;
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = "cars-" + t.name;
      scene.add(m);
      return m;
    });
    this.shade = new THREE.InstancedMesh(contactPlane(1, 1), contactMaterial(), CAR_COUNT);
    this.shade.frustumCulled = false;
    this.shade.renderOrder = 1;
    this.shade.name = "car-shade";
    scene.add(this.shade);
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
      c.setHex(this.types[type].white ? 0xf4f4f0 : PALETTE[(i * 7 + 3) % PALETTE.length]);
      this.meshes[type].userData.carc.setXYZW(slot, c.r, c.g, c.b, 0);
      car.wid = this.types[type].wid;
      car.roll = car.lift = 0;
      this.cars.push(car);
    }
    for (const m of this.meshes) for (let s = 0; s < m.count; s++) m.setMatrixAt(s, ZERO);
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler(0, 0, 0, "YXZ");
    this.v = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
    this.on = { horn: () => {} };
    this.started = false;
    this.special = null; // { obj, len }: the Bezza, driven by whichever car draws it
    this.specialCar = null;
  }

  addSpecial(obj, len, onMove = null) {
    if (!obj) return;
    obj.visible = false;
    obj.rotation.order = "YXZ";
    this.special = { obj, len, onMove }; // onMove(metres): roll its wheels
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
    if (car === this.specialCar) { this.specialCar = null; car.special = false; car.len = this.types[car.type].len; }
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
    if (this.special && !this.specialCar && Math.random() < BEZZA_RATE) {
      this.specialCar = car;
      car.special = true;
      car.len = this.special.len;
    }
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
    car.roll = (car.roll + (car.speed * dt) / 0.32) % (Math.PI * 2);
    if (car.special) this.special.onMove?.(car.speed * dt);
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
      if (!car.active) { mesh.setMatrixAt(car.slot, ZERO); this.shade.setMatrixAt(car.id, ZERO); if (this.beams) this.beams.setMatrixAt(car.id, ZERO); continue; }
      e.set(car.pitch, car.yaw, 0);
      q.setFromEuler(e);
      car.lift += (roadLift(car.x, car.z, car.y) - car.lift) * 0.3; // onto the drawn road surface
      m4.compose(v.set(car.x, car.y + car.lift, car.z), q, one);
      if (car.special) {
        mesh.setMatrixAt(car.slot, ZERO);
        this.special.obj.position.set(car.x, car.y + car.lift, car.z);
        this.special.obj.rotation.set(car.pitch, car.yaw, 0);
      } else mesh.setMatrixAt(car.slot, m4);
      if (this.beams) this.beams.setMatrixAt(car.id, m4);
      mesh.userData.carc.setW(car.slot, car.roll);
      this.shade.setMatrixAt(car.id, m4.scale(v.set(car.wid, 1, car.len)));
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = m.userData.carc.needsUpdate = true;
    this.shade.instanceMatrix.needsUpdate = true;
    if (this.special) this.special.obj.visible = !!this.specialCar?.active;
    if (this.beams) { this.beams.instanceMatrix.needsUpdate = true; this.beams.visible = NIGHT.value > 0.05; }
  }

  // nearest few active cars (for engine sounds)
  nearest(x, z, n = 3) {
    return this.cars.filter((c) => c.active).map((c) => ({ c, d: Math.hypot(c.x - x, c.z - z) })).sort((a, b) => a.d - b.d).slice(0, n);
  }
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _dir = new THREE.Vector3();
