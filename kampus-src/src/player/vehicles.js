// Arcade vehicles: the motorcycle (summon anywhere with F) and the yellow UM bus
// (walk up to it and press F). Same collision as walking — buildings, lakes,
// fenced highways, ravines. The rider is the player model re-parented onto the seat.
import * as THREE from "three/webgpu";
import { uv, smoothstep, length, vec3, float, pow } from "three/tsl";
import { NIGHT } from "../world/sky.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { makeBezza } from "./bezza.js";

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
    this.object.position.copy(this.pos);
    this.object.rotation.y = this.yaw;
    this.pitchG.rotation.x = this.pitch;
    this.leanG.rotation.z = this.lean;
  }

  // speed in game space (the campus itself is drawn at WORLD.scale)
  kmh() { return Math.round(Math.hypot(this.speed, this.slip) * 3.6); }
}

// ---------- models (forward = +z, left = +x) ----------
const mat = (c, r = 0.5, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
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

function buildBike(v) {
  const add = adder(v.leanG);
  const red = mat(0xd23a2a, 0.35, 0.2), dark = mat(0x222428, 0.6), chrome = mat(0xc9ccd1, 0.25, 0.8), tyre = mat(0x1a1a1a, 0.9);
  for (const z of [0.62, -0.63]) {
    const w = new THREE.Group();
    w.position.set(0, 0.36, z);
    w.userData.r = 0.37;
    v.leanG.add(w);
    add(new THREE.TorusGeometry(0.29, 0.085, 8, 18), tyre, 0, 0, 0, 0, Math.PI / 2, 0, w);
    add(new THREE.CylinderGeometry(0.17, 0.17, 0.07, 10), chrome, 0, 0, 0, 0, 0, Math.PI / 2, w);
    add(new THREE.BoxGeometry(0.06, 0.4, 0.04), chrome, 0, 0, 0, 0, 0, 0, w);
    v.wheels.push(w);
  }
  add(new THREE.BoxGeometry(0.34, 0.3, 0.95), red, 0, 0.62, -0.02); // body / tank
  add(new THREE.BoxGeometry(0.4, 0.5, 0.26), red, 0, 0.86, 0.5, -0.35); // front fairing
  add(new THREE.BoxGeometry(0.3, 0.1, 0.62), dark, 0, 0.84, -0.2); // seat
  add(new THREE.BoxGeometry(0.28, 0.12, 0.3), dark, 0, 0.72, -0.62); // rear rack
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.66, 6), chrome, 0, 1.08, 0.46, 0, 0, Math.PI / 2); // handlebar
  for (const x of [-0.09, 0.09]) add(new THREE.CylinderGeometry(0.03, 0.03, 0.78, 6), chrome, x, 0.72, 0.56, 0.32); // forks
  add(new THREE.SphereGeometry(0.09, 10, 8), lamp(v, 0xffe9a0, 0.6, 3), 0, 0.92, 0.66);
  add(new THREE.BoxGeometry(0.14, 0.06, 0.04), lamp(v, 0xff2a1a, 0.3, 2), 0, 0.8, -0.78); // tail light
  add(new THREE.CylinderGeometry(0.05, 0.06, 0.55, 8), chrome, -0.2, 0.42, -0.42, Math.PI / 2 - 0.15); // exhaust (right side)
}

// UM bus, from the photo study (reference/STUDY.md §3). Body parts are merged into one
// vertex-coloured mesh and the glass into another, so a bus is a handful of draw calls.
const busShared = {};
function busMaterials() {
  if (busShared.body) return busShared;
  busShared.body = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 });
  busShared.glass = mat(0x1e2a33, 0.12, 0.5);
  busShared.dark = mat(0x1d1f22, 0.8);
  busShared.hub = mat(0xc9ccd1, 0.35, 0.6);
  return busShared;
}

// side decals (canvas, transparent): the swoosh and the "UNIVERSITI MALAYA" lettering.
// `flip` mirrors the art so the swoosh rises towards the front on both sides.
function busSideTexture(livery, flip) {
  const key = livery + (flip ? "-r" : "-l");
  if (busShared[key]) return busShared[key];
  const cv = document.createElement("canvas");
  cv.width = 1024; cv.height = 160;
  const g = cv.getContext("2d");
  if (livery === "ebus") {
    g.save();
    if (flip) { g.translate(1024, 0); g.scale(-1, 1); }
    // swoosh: thin at the rear bottom, sweeping up and widening to the front (front = left here)
    g.fillStyle = "#3fb0e6";
    g.beginPath();
    g.moveTo(1024, 150); g.bezierCurveTo(700, 150, 380, 120, 120, 10); g.lineTo(0, 10); g.lineTo(0, 150);
    g.bezierCurveTo(300, 150, 650, 160, 1024, 160); g.closePath(); g.fill();
    g.fillStyle = "#1f6fb0";
    g.beginPath();
    g.moveTo(1024, 160); g.bezierCurveTo(700, 160, 420, 150, 200, 70); g.lineTo(150, 70); g.bezierCurveTo(400, 160, 700, 160, 1024, 160); g.fill();
    g.restore();
    g.fillStyle = "#1c2a5e";
    g.font = "bold 46px 'DM Sans', Arial, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("UNIVERSITI MALAYA", flip ? 360 : 664, 52);
  } else {
    g.fillStyle = "#1c2a5e";
    g.font = "bold 92px 'DM Sans', Arial, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("UNIVERSITI MALAYA", 512, 84, 980);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  busShared[key] = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.3, roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  return busShared[key];
}

function busBoard(text) {
  const key = "board:" + text;
  if (busShared[key]) return busShared[key];
  const cv = document.createElement("canvas");
  cv.width = 512; cv.height = 96;
  const g = cv.getContext("2d");
  g.fillStyle = "#111"; g.fillRect(0, 0, 512, 96);
  g.fillStyle = "#ffb020"; g.font = "bold 62px 'DM Sans', Arial, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, 256, 50, 490);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return (busShared[key] = new THREE.MeshBasicMaterial({ map: tex }));
}

function buildBus(v) {
  const add = adder(v.leanG);
  const M = busMaterials();
  const L = 10, W = 2.5, H = 2.9, base = 0.55, e = v.livery === "ebus";
  const body = [], glass = [];
  const box = (list, w, h, d, x, y, z, hex) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.deleteAttribute("uv");
    g.translate(x, y, z);
    if (hex != null) {
      const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(a, 3));
    }
    list.push(g);
  };
  const Y = (a, b) => [b - a, base + (a + b) / 2]; // height and centre of a band a..b above the floor line
  const band = (a, b, hex, len = L, z = 0, wid = W + 0.02) => { const [h, y] = Y(a, b); box(body, wid, h, len + 0.02, 0, y, z, hex); };

  if (!e) {
    // older fleet: yellow, navy skirt, silver lower middle, thin navy stripe under the windows
    const YEL = 0xf2c12e, NAVY = 0x1c2a5e, SILVER = 0xb9bec4;
    band(0, H, YEL, L, 0, W);
    band(0, 0.42, NAVY);
    band(0.42, 0.82, SILVER);
    band(1.22, 1.3, NAVY);
    for (const s of [-1, 1]) {
      const [h, y] = Y(1.32, 2.38);
      box(glass, 0.04, h, L - 1.9, (s * W) / 2, y, -0.45);
      // window pillars
      for (let z = -L / 2 + 0.6; z < L / 2 - 1.3; z += 1.38) box(body, 0.08, h, 0.12, (s * (W + 0.04)) / 2, y, z, YEL);
    }
    box(body, W - 0.3, 0.2, L - 0.6, 0, base + H + 0.1, 0, 0xf4f1e8); // roof air-con
  } else {
    // 2024 e-bus: silver body, black glazing band all round, dark skirt, sky-blue swoosh decal
    const SIL = 0xc9ced3, BLACK = 0x15191d;
    band(0, H, SIL, L, 0, W);
    band(0, 0.24, 0x3a3f45);
    band(1.12, 2.48, BLACK, L - 0.2, -0.1);
    box(body, W - 0.2, 0.28, L - 1.4, 0, base + H + 0.14, -0.3, 0xdfe3e6); // battery pods
    box(body, W - 0.6, 0.12, 1.2, 0, base + H + 0.34, -0.3, 0xdfe3e6);
  }
  // front: windscreen, destination board, bumper; rear window
  { const [h, y] = Y(0.95, 2.38); box(glass, W - 0.22, h, 0.04, 0, y, L / 2 + 0.01); }
  box(glass, W - 0.4, 0.7, 0.04, 0, base + 2.0, -L / 2 - 0.01);
  box(body, W - 0.1, 0.32, 0.14, 0, base + 0.16, L / 2 + 0.05, 0x23262a);
  box(body, W - 0.1, 0.32, 0.14, 0, base + 0.16, -L / 2 - 0.05, 0x23262a);
  // door on the left (+x), ahead of the front wheels, with a dark frame
  box(body, 0.05, 2.15, 1.12, W / 2 + 0.01, base + 1.12, 4.1, 0x23262a);
  box(glass, 0.06, 1.95, 0.92, W / 2 + 0.015, base + 1.1, 4.1);
  // mirrors on stalks
  for (const s of [-1, 1]) {
    box(body, 0.32, 0.05, 0.05, s * (W / 2 + 0.14), base + 2.55, L / 2 - 0.05, 0x23262a);
    box(body, 0.08, 0.42, 0.16, s * (W / 2 + 0.3), base + 2.3, L / 2 - 0.05, 0x23262a);
  }
  const bodyGeo = mergeGeometries(body);
  bodyGeo.computeVertexNormals();
  add(bodyGeo, M.body, 0, 0, 0);
  add(mergeGeometries(glass), M.glass, 0, 0, 0);

  // side decals: lettering (and the swoosh on the e-bus); local +x of the plane runs to the rear on the left side
  for (const s of [-1, 1]) {
    const m = busSideTexture(v.livery, s < 0);
    const [h, y] = e ? Y(0.24, 1.1) : Y(0.84, 1.2);
    const len = e ? L - 0.4 : 5.4, z = e ? -0.1 : -0.9;
    add(new THREE.PlaneGeometry(len, h), m, s * (W / 2 + 0.02), y, z, 0, (s * Math.PI) / 2, 0).castShadow = false;
  }

  const head = lamp(v, 0xffe9a0, 0.5, 3), tail = lamp(v, 0xff2a1a, 0.3, 2);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.42, 0.16, 0.05), head, s * 0.88, base + 0.6, L / 2 + 0.03);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.22, 0.55, 0.05), tail, s * 1.05, base + 0.9, -L / 2 - 0.03);
  add(new THREE.PlaneGeometry(1.9, 0.36), busBoard(e ? "UM | AB" : "BAS UM · KAMPUS"), 0, base + 2.62, L / 2 + 0.03);
  for (const z of [3.1, -3.1]) for (const s of [-1, 1]) {
    const w = new THREE.Group();
    w.position.set((s * (W / 2 - 0.15)), 0.5, z);
    w.userData.r = 0.5;
    v.leanG.add(w);
    add(new THREE.CylinderGeometry(0.5, 0.5, 0.32, 14), M.dark, 0, 0, 0, 0, 0, Math.PI / 2, w);
    add(new THREE.CylinderGeometry(0.28, 0.28, 0.34, 8), M.hub, 0, 0, 0, 0, 0, Math.PI / 2, w);
    v.wheels.push(w);
  }
  add(new THREE.BoxGeometry(0.5, 0.12, 0.5), M.dark, -0.72, 1.0, 4.35); // steering wheel housing
}

function buildCar(v) {
  const b = makeBezza();
  v.leanG.add(b);
  v.wheels.push(...b.userData.wheels);
  v.steerWheels = b.userData.steer; // front axle pivots (detailed model only)
}
