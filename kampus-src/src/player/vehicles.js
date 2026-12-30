// Arcade vehicles: the motorcycle (summon anywhere with F) and the yellow UM bus
// (walk up to it and press F). Same collision as walking — buildings, lakes,
// fenced highways, ravines. The rider is the player model re-parented onto the seat.
import * as THREE from "three/webgpu";
import { uv, smoothstep, length, vec3, float, pow } from "three/tsl";
import { NIGHT } from "../world/sky.js";
import { roadLift } from "../world/roadgrid.js";
import { makeBezza } from "./bezza.js";
import { BUS, busKit } from "../game/busmodel.js";
import { AXLES, BIKE_R, bikeBody, bikeWheel, bikeMaterial } from "../game/bikemodel.js";
import { paintedCar, contactMaterial, contactPlane } from "../game/carmodels.js";

const GRAVITY = 18;

// Tyre grip (handling): the body keeps a sideways velocity (`slip`) that the tyres
// bleed off at `grip` per second. Holding Space (handbrake) drops it to `hbGrip`, so
// the tail lets go and the vehicle slides; `hbBrake` is how hard the locked wheels
// scrub speed, `driftSteer` how much faster it rotates while sliding.
const SPECS = {
  bike: {
    circles: [[0, 0.55]], // [offset along heading, radius]
    wheelbase: 1.25, top: 16, boost: 27, reverse: 4,
    accel: 8, boostAccel: 11, brake: 20, steer: 2.4, lean: 0.45, step: 0.8,
    grip: 16, hbGrip: 4, hbBrake: 4, driftSteer: 1.2,
    seat: [0, 0.86, -0.16], riderOffset: [0, -0.8, 0.02], showRider: true,
    camDist: 7.5, exitSide: 1.0,
  },
  bus: {
    circles: [[-3.4, 1.35], [0, 1.35], [3.4, 1.35]],
    wheelbase: 6.2, top: 12, boost: 16, reverse: 3,
    accel: 3.2, boostAccel: 4.2, brake: 9, steer: 1.1, lean: -0.05, step: 0.6,
    grip: 20, hbGrip: 9, hbBrake: 5, driftSteer: 1.0,
    seat: [-0.72, 1.05, 4.0], riderOffset: [0, -0.8, 0], showRider: true,
    camDist: 14, exitSide: 2.2, // the door is on the left (Malaysia drives on the left)
  },
  car: { // the Bezza VQC 3375 (player/bezza.js); the driver sits on the right, hidden inside
    circles: [[-1.35, 0.88], [0, 0.9], [1.35, 0.88]],
    wheelbase: 2.4, top: 15, boost: 21, reverse: 4,
    accel: 6, boostAccel: 8, brake: 14, steer: 1.8, lean: -0.03, step: 0.45,
    grip: 16, hbGrip: 1.6, hbBrake: 2.5, driftSteer: 1.45,
    seat: [-0.38, 0.9, -0.1], riderOffset: [0, -0.8, 0], showRider: false,
    camDist: 8.5, exitSide: 1.5,
  },
};

export class Vehicle {
  // livery (bus only): "um" = the older yellow and navy fleet, "ebus" = the 2024 silver e-bus
  constructor(kind, livery = "um") {
    this.kind = kind;
    this.livery = livery;
    this.spec = SPECS[kind];
    this.pos = new THREE.Vector3();
    this.yaw = 0; // forward = (sin yaw, cos yaw)
    this.speed = 0; // along the heading
    this.slip = 0; // sideways, + = to the left (drifting)
    this.grip = this.spec.grip;
    this.vy = 0;
    this.lean = 0;
    this.pitch = 0;
    this.rider = null;
    this.wheels = [];
    this.lights = []; // emissive materials that brighten at night
    this.object = new THREE.Group();
    this.object.name = kind;
    this.pitchG = new THREE.Group();
    this.leanG = new THREE.Group();
    this.object.add(this.pitchG);
    this.pitchG.add(this.leanG);
    (kind === "bike" ? buildBike : kind === "car" ? buildCar : buildBus)(this);
    this.seat = new THREE.Object3D();
    this.seat.position.set(...this.spec.seat);
    this.leanG.add(this.seat);
    const beam = headlightBeam(kind === "bus" ? 2.2 : kind === "car" ? 1.6 : 1.2, kind === "bus" ? 13 : kind === "car" ? 11 : 9);
    beam.position.z = kind === "bus" ? 5 : kind === "car" ? 2.1 : 0.7;
    this.pitchG.add(beam);
  }

  setNight(n) {
    for (const m of this.lights) m.emissiveIntensity = m.userData.base + n * m.userData.boost;
  }

  // distance from a point to the vehicle body (for "press F to enter")
  distanceTo(p) {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let best = Infinity;
    for (const [o, r] of this.spec.circles) best = Math.min(best, Math.hypot(p.x - (this.pos.x + fx * o), p.z - (this.pos.z + fz * o)) - r);
    return best;
  }

  placeAt(x, z, yaw, col) {
    this.yaw = yaw;
    const p = { x, z };
    this.collide(p, col, 0);
    this.pos.set(p.x, col.groundAt(p.x, p.z), p.z);
    this.speed = this.slip = 0;
    this.vy = 0;
    this.sync();
  }

  // the bike pops up beside the player, facing the same way
  summon(player, col) {
    const fx = Math.sin(player.yaw), fz = Math.cos(player.yaw);
    const p = { x: player.pos.x - fz * 1.1 + fx * 0.6, z: player.pos.z + fx * 1.1 + fz * 0.6 };
    col.resolve(p, 0.55, player.pos.y);
    this.yaw = player.yaw;
    this.pos.set(p.x, col.groundAt(p.x, p.z, player.pos.y + 1), p.z);
    this.speed = this.slip = 0;
    this.vy = 0;
    this.object.visible = true;
    this.sync();
  }

  mount(player) {
    this.rider = player;
    this.seat.add(player.object);
    player.object.position.set(...this.spec.riderOffset);
    player.object.rotation.set(0, 0, 0);
    player.setPose("ride");
    player.object.visible = this.spec.showRider;
  }

  dismount(scene, col) {
    const player = this.rider;
    this.rider = null;
    scene.add(player.object);
    player.object.visible = true;
    player.setPose("walk");
    // step off on the left
    const lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw); // left of heading
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const along = this.kind === "bus" ? 2.8 : 0;
    const p = { x: this.pos.x + lx * this.spec.exitSide + fx * along, z: this.pos.z + lz * this.spec.exitSide + fz * along };
    col.resolve(p, 0.35, this.pos.y);
    player.pos.set(p.x, col.groundAt(p.x, p.z, this.pos.y + 1), p.z);
    player.vel.set(0, 0, 0);
    player.yaw = this.yaw;
    this.speed = this.slip = 0;
    this.lean = 0;
    this.sync();
  }

  // push every collision circle out of obstacles; returns how far the body was moved
  collide(p, col, y) {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let moved = 0;
    for (let iter = 0; iter < 2; iter++)
      for (const [o, r] of this.spec.circles) {
        const c = { x: p.x + fx * o, z: p.z + fz * o };
        const bx = c.x, bz = c.z;
        col.resolve(c, r, y);
        p.x += c.x - bx;
        p.z += c.z - bz;
        moved += Math.hypot(c.x - bx, c.z - bz);
      }
    return moved;
  }

  update(dt, input, col) {
    const s = this.spec, mv = input.move();
    const boost = input.running();
    const throttle = mv.y, steer = mv.x;
    const handbrake = input.keys.has("Space");

    // --- longitudinal (throttle still works on the handbrake, to hold a slide)
    if (throttle > 0) {
      const vmax = boost ? s.boost : s.top;
      if (this.speed < 0) this.speed += s.brake * dt;
      else if (this.speed < vmax) this.speed += (boost ? s.boostAccel : s.accel) * throttle * (1 - (this.speed / vmax) * 0.6) * dt;
      else this.speed -= 6 * dt;
    } else if (throttle < 0) {
      if (this.speed > 0.3) this.speed -= s.brake * -throttle * dt;
      else this.speed = Math.max(-s.reverse, this.speed - 3 * -throttle * dt);
    } else {
      this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), (2 + Math.abs(this.speed) * 0.15) * dt);
    }
    if (handbrake) {
      // locked rear wheels scrub speed; below walking pace it holds like a parking brake
      const hb = s.hbBrake + (Math.hypot(this.speed, this.slip) < 4 ? s.brake : 0);
      this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), hb * dt);
    }

    // --- grip: drops fast on the handbrake, comes back slowly so a slide carries on
    // for a moment after Space is let go. `sliding` is 0 (gripping) .. 1 (full drift).
    let v = Math.hypot(this.speed, this.slip);
    const gripTarget = handbrake && v > 4 ? s.hbGrip : s.grip;
    this.grip += (gripTarget - this.grip) * (1 - Math.exp(-(gripTarget < this.grip ? 12 : 2.5) * dt));
    const sliding = Math.min(1, Math.max(0, (s.grip - this.grip) / (s.grip - s.hbGrip)));

    // --- steering: tighter at low speed, no spinning on the spot, sharper in a slide
    const rate = Math.min(1, v / 3) * (s.steer / (1 + v * 0.07)) * (1 + (s.driftSteer - 1) * sliding);
    // turning rotates the body, not the momentum: re-split the same world velocity
    // along the new heading, and whatever ends up sideways is slip
    let fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const vx = fx * this.speed + fz * this.slip, vz = fz * this.speed - fx * this.slip;
    this.yaw -= steer * rate * Math.sign(this.speed || 1) * dt;
    fx = Math.sin(this.yaw); fz = Math.cos(this.yaw);
    this.speed = vx * fx + vz * fz;
    this.slip = vx * fz - vz * fx; // left of heading = (fz, -fx)

    // tyres bleed off the sideways motion; while they grip, most of it is turned back
    // into forward motion (a normal corner), while sliding it is lost (the drift scrubs)
    this.slip *= Math.exp(-this.grip * dt);
    const keep = (1 - sliding) * 0.9;
    const after = Math.hypot(this.speed, this.slip);
    if (keep > 0 && after > 1e-3 && Math.abs(this.speed) > 0.05) {
      const target = after + (v - after) * keep;
      this.speed = Math.sign(this.speed) * Math.sqrt(Math.max(0, target * target - this.slip * this.slip));
    }
    v = Math.hypot(this.speed, this.slip);
    this.sliding = sliding * Math.min(1, Math.abs(this.slip) / 2); // for skid marks / smoke / sound later

    // --- move with collision
    const next = {
      x: this.pos.x + (fx * this.speed + fz * this.slip) * dt,
      z: this.pos.z + (fz * this.speed - fx * this.slip) * dt,
    };
    const pushed = this.collide(next, col, this.pos.y);
    let ground = col.groundAt(next.x, next.z, this.pos.y);
    const onGround = this.pos.y - ground < 0.3;
    if (ground - this.pos.y > s.step && onGround) {
      next.x = this.pos.x; next.z = this.pos.z;
      ground = col.groundAt(next.x, next.z, this.pos.y);
    }
    if (pushed > 0.01) { // scrape / bump
      const k = Math.max(0.2, 1 - pushed * 4);
      this.speed *= k;
      this.slip *= k;
    }
    this.outside = col.keepInCampus(next);
    if (this.outside) { this.speed *= 0.9; this.slip *= 0.9; }
    this.pos.x = next.x;
    this.pos.z = next.z;

    // --- vertical: follow the ground, fall off ledges
    this.vy -= GRAVITY * dt;
    this.pos.y += this.vy * dt;
    if (this.pos.y <= ground || (onGround && this.pos.y - ground < 0.5 && this.vy <= 0)) {
      this.pos.y = ground;
      this.vy = 0;
    }

    // --- visuals: pitch from the slope, lean (bike) / body roll (bus), spin wheels
    const hf = col.groundAt(this.pos.x + fx * s.wheelbase / 2, this.pos.z + fz * s.wheelbase / 2, this.pos.y);
    const hb = col.groundAt(this.pos.x - fx * s.wheelbase / 2, this.pos.z - fz * s.wheelbase / 2, this.pos.y);
    this.pitch += (-Math.atan2(hf - hb, s.wheelbase) - this.pitch) * (1 - Math.exp(-10 * dt));
    const targetLean = steer * Math.min(1, v / 7) * s.lean * Math.sign(this.speed || 1);
    this.lean += (targetLean - this.lean) * (1 - Math.exp(-6 * dt));
    for (const w of this.wheels) w.rotation.x += (this.speed / (w.userData.r || 0.37)) * dt;
    if (this.steerWheels) for (const p of this.steerWheels) p.rotation.y += (-steer * 0.45 - p.rotation.y) * (1 - Math.exp(-10 * dt));
    this.sync();

    // keep the rider's logical state in step (camera, minimap, labels, missions)
    const p = this.rider;
    p.pos.copy(this.pos);
    p.yaw = this.yaw;
    p.speed = v;
    p.outside = this.outside;
  }

  sync() {
    // stand on the drawn road, which lies a little above the ground
    const up = roadLift(this.pos.x, this.pos.z, this.pos.y);
    this.lift = this.lift === undefined ? up : this.lift + (up - this.lift) * 0.3;
    this.object.position.copy(this.pos);
    this.object.position.y += this.lift;
    this.object.rotation.y = this.yaw;
    this.pitchG.rotation.x = this.pitch;
    this.leanG.rotation.z = this.lean;
  }

  // speed in game space (the campus itself is drawn at WORLD.scale)
  kmh() { return Math.round(Math.hypot(this.speed, this.slip) * 3.6); }
}

// ---------- models (forward = +z, left = +x) ----------
// a light lens: emissive by day at `base`, + `boost` at full night
function lamp(v, hex, base, boost) {
  const m = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: hex, emissiveIntensity: base, roughness: 0.3 });
  m.userData = { base, boost };
  v.lights.push(m);
  return m;
}

// Soft additive patch of light on the road ahead, visible after dark (shared material)
let beamMat = null;
export function headlightBeamMaterial() {
  if (beamMat) return beamMat;
  beamMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -14 });
  const p = uv(); // x across, y along the beam (0 at the car)
  const across = smoothstep(0.5, 0.15, p.x.sub(0.5).abs().div(p.y.mul(0.7).add(0.3)));
  const along = smoothstep(0.0, 0.12, p.y).mul(smoothstep(1.0, 0.35, p.y));
  beamMat.colorNode = vec3(1.0, 0.86, 0.6).mul(across.mul(along).mul(NIGHT).mul(0.5));
  return beamMat;
}
export function headlightBeam(width, len) {
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2); // lies flat; local +z after rotation = uv.y 0 → 1 is towards -z, flip below
  g.scale(width * 2.4, 1, len);
  g.translate(0, 0.15, len / 2);
  // uv.y must grow away from the car: PlaneGeometry's v runs +y → after rotateX(-90°) that is -z
  const uvA = g.attributes.uv;
  for (let i = 0; i < uvA.count; i++) uvA.setY(i, 1 - uvA.getY(i));
  const m = new THREE.Mesh(g, headlightBeamMaterial());
  m.renderOrder = 3;
  m.frustumCulled = false;
  return m;
}
function adder(parent) {
  return (geo, m, x, y, z, rx = 0, ry = 0, rz = 0, p = parent) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    p.add(mesh);
    return mesh;
  };
}

// The player's motorcycle: the campus "kapcai" shape (game/bikemodel.js) in red, with wheels that
// turn and working lamps
function buildBike(v) {
  const add = adder(v.leanG), paint = [0.55, 0.03, 0.02, 0], m = bikeMaterial();
  add(paintedCar(bikeBody(true), paint), m, 0, 0, 0);
  const wheel = paintedCar(bikeWheel(true), paint);
  for (const z of AXLES) {
    const w = new THREE.Group();
    w.position.set(0, BIKE_R, z);
    w.userData.r = BIKE_R;
    v.leanG.add(w);
    add(wheel, m, 0, 0, 0, 0, 0, 0, w);
    v.wheels.push(w);
  }
  add(new THREE.SphereGeometry(1, 10, 8).scale(0.07, 0.05, 0.03), lamp(v, 0xffe9a0, 0.6, 3), 0, 1.04, 0.552).castShadow = false;
  add(new THREE.BoxGeometry(0.15, 0.06, 0.03), lamp(v, 0xff2a1a, 0.3, 2), 0, 0.82, -0.89).castShadow = false; // tail light
  shadeUnder(v, 0.55, 1.6);
}

function shadeUnder(v, w, l) {
  const m = new THREE.Mesh(contactPlane(w, l), contactMaterial());
  m.renderOrder = 1;
  v.pitchG.add(m);
}

// UM bus (game/busmodel.js): one mesh for the body, one per wheel; its lamps, destination
// board and cabin light follow the night by themselves
function buildBus(v) {
  const add = adder(v.leanG), k = busKit();
  add(k.body[v.livery], k.material, 0, 0, 0).receiveShadow = true;
  for (const z of BUS.axles) for (const s of [1, -1]) {
    const w = new THREE.Group();
    w.position.set(s * (BUS.W / 2 - 0.18), BUS.r, z);
    w.userData.r = BUS.r;
    v.leanG.add(w);
    add(k.wheel[s], k.material, 0, 0, 0, 0, 0, 0, w).castShadow = false;
    v.wheels.push(w);
  }
  shadeUnder(v, BUS.W, BUS.L);
}

function buildCar(v) {
  const b = makeBezza();
  v.leanG.add(b);
  v.wheels.push(...b.userData.wheels);
  v.steerWheels = b.userData.steer; // front axle pivots (detailed model only)
}
