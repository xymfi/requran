// Third-person orbit camera with an over-the-shoulder offset, collision against
// buildings/terrain, and gentle auto-recentre behind the player while moving.
import * as THREE from "three/webgpu";
import { DEBUG } from "../config.js";

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0; // camera sits at target + (sin yaw, ·, cos yaw) * dist
    this.pitch = 0.32;
    this.dist = 5.2;
    this.distCur = 5.2;
    this.mode = "walk";
    this.target = new THREE.Vector3();
    this.sens = 0.0028;
  }

  // "walk" | "bike" | "bus" | "car": riding pulls the camera back and follows the heading more firmly
  setMode(mode, dist) {
    this.mode = mode;
    this.dist = dist ?? 5.2;
  }

  snap(player) {
    this.yaw = player.yaw + Math.PI;
    this.target.copy(player.pos).y += 1.5;
  }

  update(dt, input, player, col) {
    const look = input.consumeLook();
    this.yaw -= look.dx * this.sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch + look.dy * this.sens, -0.35, 1.25);
    const riding = this.mode === "bike" || this.mode === "bus" || this.mode === "car";
    this.dist = THREE.MathUtils.clamp(this.dist + input.consumeZoom() * (DEBUG ? 6 : 0.8), 2.5, DEBUG ? 160 : riding ? 26 : 14); // debug: aerial views

    // auto-recentre behind the player (firmly when riding) unless the user is steering the camera
    const idleLook = performance.now() - input.lastLookTime > (riding ? 700 : 1800);
    if (idleLook && player.speed > 1 && (riding || input.move().y > -0.3)) {
      let d = player.yaw + Math.PI - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * (1 - Math.exp(-(riding ? 3.5 : 1.2) * dt));
    }

    const want = new THREE.Vector3(player.pos.x, player.pos.y + 1.55, player.pos.z);
    this.target.lerp(want, 1 - Math.exp(-14 * dt));

    // shoulder offset to the right, like the reference video
    const sx = Math.cos(this.yaw) * 0.55, sz = -Math.sin(this.yaw) * 0.55;
    const t = this.target;
    const cp = Math.cos(this.pitch);
    const ox = Math.sin(this.yaw) * cp, oy = Math.sin(this.pitch), oz = Math.cos(this.yaw) * cp;
    const ax = t.x + sx, ay = t.y, az = t.z + sz;
    const frac = col.lineOfSight(ax, ay, az, ax + ox * this.dist, ay + oy * this.dist, az + oz * this.dist);
    const d = Math.max(0.8, this.dist * frac - 0.25);
    // pull in fast, ease out slowly
    this.distCur += (d - this.distCur) * (1 - Math.exp(-(d < this.distCur ? 20 : 4) * dt));
    const c = this.camera.position;
    c.set(ax + ox * this.distCur, ay + oy * this.distCur, az + oz * this.distCur);
    const floor = col.terrain.heightAt(c.x, c.z) + 0.35;
    if (c.y < floor) c.y = floor;
    this.camera.lookAt(ax, ay + 0.1, az);
  }
}
