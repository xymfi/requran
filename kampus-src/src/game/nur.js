// Nur ✦ collectibles: gold stars spread across campus (deterministic positions,
// so saved progress stays valid), collected by walking or riding through them.
import * as THREE from "three/webgpu";
import { pointInRing, hash } from "../world/geo.js";

const COUNT = 60, SPACING = 45, RADIUS = 1.9;

export class NurField {
  constructor(world, terrain, collected = []) {
    this.collected = new Set(collected);
    this.items = placeStars(world, terrain);
    this.total = this.items.length;
    const geo = starGeometry();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffb81a, emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.3 });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.total);
    this.mesh.name = "nur";
    this.mesh.frustumCulled = false;
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.t = 0;
    this.update(0, new THREE.Vector3(1e9, 0, 1e9));
  }

  get count() { return this.collected.size; }

  // animate, and return the ids collected this frame
  update(dt, p) {
    this.t += dt;
    const got = [];
    const up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3();
    this.items.forEach((it, i) => {
      if (this.collected.has(it.id)) {
        this.m4.makeScale(0, 0, 0);
      } else {
        if (Math.hypot(p.x - it.x, p.z - it.z) < RADIUS && Math.abs(p.y + 1 - it.y) < 2.5) {
          this.collected.add(it.id);
          got.push(it.id);
          this.m4.makeScale(0, 0, 0);
        } else {
          this.q.setFromAxisAngle(up, this.t * 1.6 + i);
          const bob = Math.sin(this.t * 2 + i) * 0.18;
          this.m4.compose(new THREE.Vector3(it.x, it.y + bob, it.z), this.q, s.setScalar(1));
        }
      }
      this.mesh.setMatrixAt(i, this.m4);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    return got;
  }

  // nearest uncollected star (for hints on the minimap)
  remaining() { return this.items.filter((it) => !this.collected.has(it.id)); }
}

function placeStars(world, terrain) {
  const main = world.boundary;
  const inCampus = (x, z) => main.some((r) => pointInRing(x, z, r));
  const cand = [];
  // in front of every named building and along campus roads and footpaths
  for (const r of [...world.roads, ...world.paths]) {
    if (r.elevated || r.b || /^(motorway|trunk)/.test(r.k)) continue;
    for (let i = 0; i < r.p.length; i += 2) {
      const [x, z] = r.p[i];
      if (inCampus(x, z)) cand.push([x, z]);
    }
  }
  // deterministic shuffle, then greedy spacing
  cand.sort((a, b) => hash(Math.round(a[0] * 7 + a[1] * 13)) - hash(Math.round(b[0] * 7 + b[1] * 13)));
  const out = [];
  for (const [x, z] of cand) {
    if (out.length >= COUNT) break;
    if (out.some((o) => Math.hypot(o.x - x, o.z - z) < SPACING)) continue;
    out.push({ id: `n${Math.round(x)}_${Math.round(z)}`, x, z, y: terrain.heightAt(x, z) + 1.3 });
  }
  return out;
}

// a chunky 4-point star with depth
function starGeometry() {
  const s = new THREE.Shape();
  const n = 5, R = 0.55, r = 0.24;
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2, rad = i % 2 ? r : R;
    const x = Math.cos(a) * rad, y = -Math.sin(a) * rad;
    i ? s.lineTo(x, y) : s.moveTo(x, y);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 1 });
  g.center();
  return g;
}
