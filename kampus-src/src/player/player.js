// Student character + walking movement.
// Two avatars: "lelaki" and "perempuan". An avatar with a rigged GLB (see
// rigged.js) uses it; otherwise the low-poly body built here: shirt, trousers and
// backpack, or hijab and baju kurung with a long skirt.
import * as THREE from "three/webgpu";
import { PLAYER } from "../config.js";
import { RiggedBody, hasModel } from "./rigged.js";

export const AVATARS = {
  lelaki: { label: "Pelajar Lelaki", top: 0xe0a92f, bottom: 0x34507a },
  perempuan: { label: "Pelajar Perempuan", top: 0x2f8f8a, bottom: 0x2f8f8a, hijab: 0xd98ba0 },
};

export class Player {
  // `model: false` (friends, NPCs) always uses the plain body; the GLB is the player's alone
  constructor(avatar = "lelaki", { model = true } = {}) {
    this.model = model;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0; // facing; forward = (sin yaw, cos yaw)
    this.onGround = true;
    this.walkPhase = 0;
    this.speed = 0;
    this.pose = "walk";
    this.object = new THREE.Group();
    this.setAvatar(avatar);
  }

  setAvatar(avatar) {
    this.avatar = AVATARS[avatar] ? avatar : "lelaki";
    this.object.clear();
    this.rig = this.model && hasModel(this.avatar) ? new RiggedBody(this.avatar) : null;
    this.object.add(this.rig ? this.rig.root : this.buildBody(AVATARS[this.avatar]));
    if (this.pose === "ride") this.setPose("ride");
  }

  buildBody(a) {
    const g = new THREE.Group();
    const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });
    const add = (geo, m, x, y, z, parent = g) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const top = mat(a.top), bottom = mat(a.bottom), skin = mat(0xc89070), dark = mat(0x2c2c30), bag = mat(0x4a4f55);
    const female = !!a.hijab;

    add(new THREE.CapsuleGeometry(0.24, female ? 0.62 : 0.5, 4, 10), top, 0, female ? 1.08 : 1.12, 0); // torso (baju kurung is longer)
    add(new THREE.SphereGeometry(0.17, 14, 10), skin, 0, 1.62, 0.01); // head
    if (female) {
      const hijab = mat(a.hijab);
      // hood around the head leaving the face open, and a drape over the shoulders
      const hood = new THREE.SphereGeometry(0.195, 16, 12, Math.PI * 0.78, Math.PI * 1.44, 0, Math.PI * 0.8);
      add(hood, hijab, 0, 1.63, 0);
      const drape = new THREE.CylinderGeometry(0.2, 0.33, 0.34, 14, 1, true);
      add(drape, hijab, 0, 1.38, -0.01).material.side = THREE.DoubleSide;
      // long skirt flaring to the ankles
      add(new THREE.CylinderGeometry(0.23, 0.34, 0.72, 14), bottom, 0, 0.42, 0);
    } else {
      add(new THREE.SphereGeometry(0.175, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), dark, 0, 1.65, -0.01); // hair
    }
    add(new THREE.BoxGeometry(0.4, 0.5, 0.22), bag, 0, 1.18, -0.24); // backpack

    this.legL = new THREE.Group();
    this.legR = new THREE.Group();
    for (const [leg, x] of [[this.legL, -0.11], [this.legR, 0.11]]) {
      leg.position.set(x, 0.78, 0);
      const m = add(new THREE.CapsuleGeometry(0.09, 0.55, 3, 8), female ? top : bottom, 0, -0.38, 0, leg);
      if (female) m.scale.setScalar(0.85); // mostly hidden by the skirt
      add(new THREE.BoxGeometry(0.14, 0.1, 0.26), dark, 0, -0.74, 0.05, leg);
      g.add(leg);
    }
    this.armL = new THREE.Group();
    this.armR = new THREE.Group();
    for (const [arm, x] of [[this.armL, -0.31], [this.armR, 0.31]]) {
      arm.position.set(x, 1.36, 0);
      add(new THREE.CapsuleGeometry(0.07, 0.48, 3, 8), top, 0, -0.3, 0, arm);
      add(new THREE.SphereGeometry(0.065, 8, 6), skin, 0, -0.62, 0, arm); // hand
      g.add(arm);
    }
    this.body = g;
    return g;
  }

  // "walk" (free movement) or "ride" (seated on a vehicle, hands on the bars)
  setPose(p) {
    this.pose = p;
    if (this.rig) return this.rig.pose({ ride: p === "ride" });
    if (p === "ride") {
      this.legL.rotation.set(-1.35, 0, 0.12);
      this.legR.rotation.set(-1.35, 0, -0.12);
      this.armL.rotation.set(-1.15, 0, 0.15);
      this.armR.rotation.set(-1.15, 0, -0.15);
      this.body.position.set(0, 0, 0);
      this.body.rotation.x = 0.12;
    } else {
      for (const l of [this.legL, this.legR, this.armL, this.armR]) l.rotation.set(0, 0, 0);
      this.body.rotation.x = 0;
    }
  }

  update(dt, input, camYaw, col) {
    const mv = input.move();
    const running = input.running();
    const speed = running ? PLAYER.run : PLAYER.walk;
    // camera-relative direction: forward = away from camera
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
    const rx = -fz, rz = fx;
    const wx = (fx * mv.y + rx * mv.x) * speed, wz = (fz * mv.y + rz * mv.x) * speed;
    const accel = this.onGround ? 14 : 3;
    const t = 1 - Math.exp(-accel * dt);
    this.vel.x += (wx - this.vel.x) * t;
    this.vel.z += (wz - this.vel.z) * t;

    if (input.consumeJump() && this.onGround) {
      this.vel.y = PLAYER.jump;
      this.onGround = false;
    }
    this.vel.y -= PLAYER.gravity * dt;

    const prevX = this.pos.x, prevZ = this.pos.z;
    const next = { x: this.pos.x + this.vel.x * dt, z: this.pos.z + this.vel.z * dt };
    col.resolve(next, PLAYER.radius, this.pos.y);
    // too steep a step (e.g. a deck edge from below) acts like a wall
    let ground = col.groundAt(next.x, next.z, this.pos.y);
    if (ground - this.pos.y > 0.7 && this.onGround) {
      next.x = prevX; next.z = prevZ;
      ground = col.groundAt(prevX, prevZ, this.pos.y);
    }
    this.outside = col.keepInCampus(next);
    this.pos.x = next.x;
    this.pos.z = next.z;
    this.pos.y += this.vel.y * dt;
    if (this.pos.y <= ground) {
      this.pos.y = ground;
      this.vel.y = 0;
      this.onGround = true;
    } else if (this.onGround && this.pos.y - ground < 0.45 && this.vel.y <= 0) {
      this.pos.y = ground; // stick to slopes and step down kerbs
      this.vel.y = 0;
    } else {
      this.onGround = false;
    }

    // face the movement direction
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (hs > 0.3) {
      const target = Math.atan2(this.vel.x, this.vel.z);
      let d = target - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * (1 - Math.exp(-12 * dt));
    }

    // simple procedural walk cycle
    this.walkPhase += dt * hs * 2.2;
    const swing = Math.min(1, hs / PLAYER.walk) * (running ? 0.85 : 0.6);
    if (this.rig) this.rig.pose({ phase: this.walkPhase, swing: this.onGround ? swing : 0, run: running && hs > PLAYER.walk, air: !this.onGround });
    else {
      const s = this.onGround ? Math.sin(this.walkPhase) * swing : 0.5;
      this.legL.rotation.x = s;
      this.legR.rotation.x = -s;
      this.armL.rotation.x = -s * 0.8;
      this.armR.rotation.x = s * 0.8;
    }
    const bob = this.onGround ? Math.abs(Math.cos(this.walkPhase)) * 0.05 * swing : 0;

    this.object.position.set(this.pos.x, this.pos.y + bob, this.pos.z);
    this.object.rotation.y = this.yaw;
    this.speed = hs;
  }
}
