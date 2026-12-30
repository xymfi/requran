// Lakes (flat water surfaces at their carved level) and the bridges that cross them.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { COLORS } from "../config.js";
import { waterMaterial } from "./waterMaterial.js";
import { pointInPoly, dilate } from "./geo.js";
import { groundRoads } from "./roadgrid.js";

export function buildWater(world, terrain) {
  const geos = [];
  for (const w of world.water) {
    const shape = new THREE.Shape(dilate(w.p, 0.2).map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    g.translate(0, w.level, 0);
    geos.push(g);
  }
  const mat = waterMaterial();
  const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
  mesh.receiveShadow = true;
  mesh.name = "water";
  const lip = lakeLip(world);
  if (lip) mesh.add(lip);
  return mesh;
}

// The low concrete edge round Tasik Varsiti and the ponds (reference/STUDY.md §5)
function lakeLip(world) {
  const W = 0.4, UP = 0.32, roads = groundRoads(world), pos = [], idx = [];
  for (const w of world.water) {
    const outer = dilate(w.p, W), n = w.p.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, [ax, az] = w.p[i], [bx, bz] = w.p[j], [cx, cz] = outer[j], [dx, dz] = outer[i];
      if (roads.on((ax + bx) / 2, (az + bz) / 2)) continue;
      const t = w.level + UP, lo = w.level - 0.5;
      // water face, top, land face: four vertices each, so the edges stay sharp
      for (const q of [[ax, lo, az, bx, lo, bz, bx, t, bz, ax, t, az], [ax, t, az, bx, t, bz, cx, t, cz, dx, t, dz], [dx, t, dz, cx, t, cz, cx, lo, cz, dx, lo, dz]]) {
        const k = pos.length / 3;
        pos.push(...q);
        idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xa8a598, roughness: 0.9, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  m.name = "lake-lip";
  return m;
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
