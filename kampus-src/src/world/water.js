// Lakes (flat water surfaces at their carved level) and the bridges that cross them.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { COLORS } from "../config.js";
import { waterMaterial } from "./waterMaterial.js";
import { pointInPoly, dilate } from "./geo.js";

export function buildWater(world, terrain) {
  const geos = [];
  for (const w of world.water) {
    const shape = new THREE.Shape(dilate(w.p, terrain.cell * 1.2).map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    g.translate(0, w.level, 0);
    geos.push(g);
  }
  const mat = waterMaterial();
  const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
  mesh.receiveShadow = true;
  mesh.name = "water";
  return mesh;
}

// Roads/paths tagged bridge=yes that cross a lake get a deck, rails and pillars.
// Returns { mesh, decks } where decks are segments used for walking height.
export function buildBridges(world, terrain) {
  const decks = [];
  const geos = [];
  const box = (len, w, h, x, y, z, ang) => {
    const g = new THREE.BoxGeometry(w, h, len);
    g.rotateY(ang);
    g.translate(x, y, z);
    geos.push(g);
  };
  const overWater = (x, z) => world.water.find((w) => pointInPoly(x, z, w));

  for (const r of [...world.roads, ...world.paths]) {
    if (!r.b) continue;
    let lake = null;
    for (let i = 0; i < r.p.length && !lake; i++) {
      lake = overWater(r.p[i][0], r.p[i][1]);
      if (!lake && i > 0) lake = overWater((r.p[i][0] + r.p[i - 1][0]) / 2, (r.p[i][1] + r.p[i - 1][1]) / 2);
    }
    if (!lake) continue;
    const first = r.p[0], last = r.p[r.p.length - 1];
    const y = Math.max(terrain.heightAt(first[0], first[1]), terrain.heightAt(last[0], last[1]), lake.level + 1.0) + 0.15;
    const w = Math.max(r.w, 2.6);
    for (let i = 1; i < r.p.length; i++) {
      const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i];
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len < 0.1) continue;
      const ang = Math.atan2(dx, dz), mx = (ax + bx) / 2, mz = (az + bz) / 2;
      const nx = dz / len, nz = -dx / len; // side direction
      box(len + w * 0.5, w, 0.4, mx, y - 0.2, mz, ang);
      for (const s of [-1, 1]) {
        const ox = (nx * (w / 2 - 0.1)) * s, oz = (nz * (w / 2 - 0.1)) * s;
        box(len + 0.1, 0.14, 0.12, mx + ox, y + 0.95, mz + oz, ang);
        box(len + 0.1, 0.1, 0.08, mx + ox, y + 0.5, mz + oz, ang);
      }
      // posts + pillar
      for (const s of [-1, 1]) box(0.14, 0.14, 1.0, ax + nx * (w / 2 - 0.1) * s, y + 0.5, az + nz * (w / 2 - 0.1) * s, ang);
      const ground = terrain.heightAt(ax, az);
      const ph = y - ground + 1;
      if (ph > 0.6) box(0.5, 0.5, ph, ax, ground + ph / 2 - 1, az, ang);
      decks.push({ ax, az, bx, bz, hw: w / 2, y });
    }
  }
  if (!geos.length) return { mesh: null, decks };
  const mesh = new THREE.Mesh(
    mergeGeometries(geos),
    new THREE.MeshStandardMaterial({ color: COLORS.bridge, roughness: 0.8 }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "bridges";
  return { mesh, decks };
}
