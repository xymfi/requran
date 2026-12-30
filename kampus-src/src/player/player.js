// Student character + walking movement.
// Two avatars: "lelaki" and "perempuan". An avatar with a rigged GLB (see
// rigged.js) uses it; otherwise the students' body from game/people.js.
import * as THREE from "three/webgpu";
import { PLAYER } from "../config.js";
import { RiggedBody, hasModel } from "./rigged.js";
import { Person, LOOKS, randomLook, footShade } from "../game/people.js";
import { footLift } from "../world/roadgrid.js";

export const AVATARS = {
  lelaki: { label: "Pelajar Lelaki" },
  perempuan: { label: "Pelajar Perempuan" },
};

export class Player {
  // `model: false` (friends, NPCs) always uses the students' body, in clothes of
  // their own; the GLB is the player's alone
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
    this.body = this.rig ? null : new Person(this.model ? LOOKS[this.avatar] : randomLook(this.avatar === "perempuan"));
    this.object.add(this.rig ? this.rig.root : this.body.root, (this.shade = footShade()));
    this.seed = Math.random() * 9;
    if (this.pose !== "walk") this.setPose(this.pose);
  }

  // "walk" (free movement), "ride" (seated on a vehicle, hands on the bars) or "sit" (on a mat)
  setPose(p) {
    this.pose = p;
    this.shade.visible = p === "walk";
    if (this.rig) return this.rig.pose({ ride: p !== "walk" });
    this.idle(0);
  }

  // standing or sitting still: breathing, looking around (the object's origin is 55 cm below a
  // seated person's ground, as for the GLB, and the mat is 6 cm thick)
  idle(t) {
    if (this.body) this.body.pose({ mode: this.pose === "walk" ? "" : this.pose, t, seed: this.seed }, this.pose === "sit" ? 0.61 : 0);
  }

  // legs and arms for a pace; `swing` 0 to 1
  stride(swing, run, air = false) {
    if (this.rig) this.rig.pose({ phase: this.walkPhase, swing: swing * (run ? 0.85 : 0.6), run, air });
    else this.body.pose({ phase: this.walkPhase * 1.3, swing, amp: run ? 0.82 : 0.6, run, air, t: performance.now() / 1000, seed: this.seed });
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
    const swing = this.onGround ? Math.min(1, hs / PLAYER.walk) : 0, run = running && hs > PLAYER.walk;
    this.stride(swing, run, !this.onGround);
    const bob = this.rig ? Math.abs(Math.cos(this.walkPhase)) * 0.05 * swing * (run ? 0.85 : 0.6) : 0;
    // onto the drawn road or path, which stands a little above the ground
    this.lift = (this.lift || 0) + (footLift(this.pos.x, this.pos.z, this.pos.y) - (this.lift || 0)) * Math.min(1, dt * 16);
    this.shade.visible = this.onGround;

    this.object.position.set(this.pos.x, this.pos.y + this.lift + bob, this.pos.z);
    this.object.rotation.y = this.yaw;
    this.speed = hs;
  }
}
