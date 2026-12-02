// Backdrop: a skirt that continues the terrain to the horizon, a ring of soft
// low-poly hills (KL is ringed by hills) and drifting low-poly clouds.
import * as THREE from "three/webgpu";
import { COLORS, Q } from "../config.js";
import { hash } from "./geo.js";

export function buildScenery(terrain) {
  const group = new THREE.Group();
  group.name = "scenery";
  const cx = terrain.x0 + terrain.width / 2, cz = terrain.z0 + terrain.depth / 2;

  // --- skirt: every border vertex of the terrain is extended outward and eased to a common level
  const border = [];
  const { nx, nz, cell, x0, z0, H } = terrain;
  for (let i = 0; i < nx; i++) border.push([i, 0]);
  for (let j = 1; j < nz; j++) border.push([nx - 1, j]);
  for (let i = nx - 2; i >= 0; i--) border.push([i, nz - 1]);
  for (let j = nz - 2; j > 0; j--) border.push([0, j]);
  let avg = 0;
  for (const [i, j] of border) avg += H[j * nx + i];
  avg /= border.length;
  const R = Q.far * 1.2;
  const pos = [];
  for (const [i, j] of border) {
    const x = x0 + i * cell, z = z0 + j * cell, y = H[j * nx + i];
    const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz);
    pos.push([x, y, z], [x + (dx / l) * 60, y * 0.7 + avg * 0.3 - 1, z + (dz / l) * 60], [cx + (dx / l) * R, avg - 6, cz + (dz / l) * R]);
  }
  const verts = [], idx = [];
  for (const p of pos) verts.push(...p);
  const n = border.length;
  for (let k = 0; k < n; k++) {
    const a = k * 3, b = ((k + 1) % n) * 3;
    for (let r = 0; r < 2; r++) idx.push(a + r, b + r, a + r + 1, b + r, b + r + 1, a + r + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.attributes.normal.getY(1) < 0) { g.setIndex(idx.reverse()); g.computeVertexNormals(); }
  const skirt = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: COLORS.grassOutside, roughness: 1 }));
  skirt.receiveShadow = true;
  group.add(skirt);

  // --- hills ring
  const ringR = Math.max(terrain.width, terrain.depth) / 2 + 250;
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x6f9a55, roughness: 1, flatShading: true });
  const hills = [];
  for (let k = 0; k < 26; k++) {
    const a = (k / 26) * Math.PI * 2 + hash(k) * 0.2;
    const d = ringR + hash(k + 50) * Math.min(500, Q.far * 0.35);
    const r = 220 + hash(k + 10) * 260, h = 50 + hash(k + 20) * 150;
    const geo = new THREE.IcosahedronGeometry(1, 1);
    geo.scale(r, h, r * (0.7 + hash(k + 30) * 0.5));
    geo.rotateY(a);
    geo.translate(cx + Math.cos(a) * d, avg - h * 0.35, cz + Math.sin(a) * d);
    hills.push(geo);
  }
  for (const geo of hills) group.add(new THREE.Mesh(geo, hillMat));

  // --- clouds: puffs of flattened icosahedrons, no fog so they stay white
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4ece0, emissiveIntensity: 0.55, roughness: 1, flatShading: true, fog: false });
  const clouds = new THREE.Group();
  for (let k = 0; k < 22; k++) {
    const c = new THREE.Group();
    const puffs = 3 + Math.floor(hash(k + 70) * 4);
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(30 + hash(k * 9 + p) * 40, 0), cloudMat);
      m.position.set((p - puffs / 2) * 45 + hash(k * 5 + p) * 20, hash(k * 3 + p) * 18, hash(k * 7 + p) * 40 - 20);
      m.scale.y = 0.55;
      c.add(m);
    }
    const a = hash(k + 90) * Math.PI * 2, d = 500 + hash(k + 91) * Q.far * 0.45;
    c.position.set(cx + Math.cos(a) * d, 260 + hash(k + 92) * 160, cz + Math.sin(a) * d);
    c.rotation.y = hash(k + 93) * 3;
    clouds.add(c);
  }
  group.add(clouds);
  return {
    group,
    cloudMat,
    update(dt) {
      for (const c of clouds.children) {
        c.position.x += dt * 3;
        if (c.position.x > cx + Q.far * 0.7) c.position.x = cx - Q.far * 0.7;
      }
    },
  };
}
