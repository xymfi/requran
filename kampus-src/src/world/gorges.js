// Carves ravines along named streams (config GORGES): a V/U-shaped cut in the
// terrain, a creek at the bottom, a fence on the rim and an invisible stop so
// the player looks down into it but can't climb in. The cut is kept away from
// expressways so roads never sink into the ravine.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GORGES, WORLD } from "../config.js";
import { waterMaterial } from "./waterMaterial.js";

const FENCED = /^(motorway|trunk)(_link)?$/;

export function carveGorges(world, terrain) {
  const S = WORLD.scale;
  const gorges = [];
  const roads = world.roads.filter((r) => FENCED.test(r.k) && !r.b);

  for (const cfg of GORGES) {
    const [x0, z0, x1, z1] = cfg.clip.map((v) => v * S);
    // coarse terrain grids (low quality) need a wider cut or the ravine falls between vertices
    const halfW = Math.max((cfg.width * S) / 2, terrain.cell * 1.6), depth = cfg.depth * WORLD.vscale;
    // stream pieces inside the clip box, resampled
    const pts = [];
    for (const s of world.streams) {
      if (s.n !== cfg.stream) continue;
      for (const p of resample(s.p, 2)) if (p[0] >= x0 && p[0] <= x1 && p[1] >= z0 && p[1] <= z1) pts.push(p);
    }
    if (pts.length < 2) continue;
    // order along the stream (it runs mostly in one direction) and taper the ends
    const horiz = x1 - x0 > z1 - z0;
    pts.sort((a, b) => (horiz ? a[0] - b[0] : a[1] - b[1]));
    let acc = 0;
    const arc = pts.map((p, i) => (acc += i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0));
    const L = acc, taper = Math.min(40, L / 4);
    const strength = arc.map((a) => smooth(Math.min(1, a / taper, (L - a) / taper)));

    // carve terrain vertices
    const c = terrain.cell, pad = halfW + c;
    const i0 = Math.max(0, Math.floor((Math.min(...pts.map((p) => p[0])) - pad - terrain.x0) / c));
    const i1 = Math.min(terrain.nx - 1, Math.ceil((Math.max(...pts.map((p) => p[0])) + pad - terrain.x0) / c));
    const j0 = Math.max(0, Math.floor((Math.min(...pts.map((p) => p[1])) - pad - terrain.z0) / c));
    const j1 = Math.min(terrain.nz - 1, Math.ceil((Math.max(...pts.map((p) => p[1])) + pad - terrain.z0) / c));
    const nearRoads = roads.filter((r) => r.p.some(([x, z]) => x > x0 - 60 && x < x1 + 60 && z > z0 - 60 && z < z1 + 60));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = terrain.x0 + i * c, z = terrain.z0 + j * c;
        let d = Infinity, st = 0;
        for (let k = 0; k < pts.length; k++) {
          const dd = Math.hypot(pts[k][0] - x, pts[k][1] - z);
          if (dd < d) { d = dd; st = strength[k]; }
        }
        if (d >= halfW) continue;
        const f = 1 - smooth(Math.max(0, (d / halfW - 0.2) / 0.8));
        let keep = 1; // protect expressway corridors
        for (const r of nearRoads) keep = Math.min(keep, clamp01((distToLine(x, z, r.p) - r.w / 2 - 1.5) / 6));
        terrain.H[j * terrain.nx + i] -= depth * f * st * keep;
      }

    // walking stop just inside the rim, and the fence line itself
    const stop = [], fence = [];
    for (let k = 1; k < pts.length; k++) {
      if (Math.min(strength[k], strength[k - 1]) < 0.35) continue;
      const [ax, az] = pts[k - 1], [bx, bz] = pts[k];
      stop.push({ ax, az, bx, bz, hw: halfW * 0.72 });
      fence.push([ax, az, bx, bz]);
    }
    gorges.push({ cfg, pts, halfW, stop, fence, nearRoads });
    for (const s of world.streams) if (s.n === cfg.stream) s.gorge = { x0, z0, x1, z1, halfW };
  }
  return gorges;
}

export function buildGorges(gorges, terrain) {
  const group = new THREE.Group();
  group.name = "gorges";
  const walls = [];
  const posts = [], rails = [];
  for (const g of gorges) {
    walls.push(...g.stop);

    // creek ribbon following the carved bed
    const pos = [], idx = [];
    const n = g.pts.length;
    for (let k = 0; k < n; k++) {
      const p = g.pts[k], q = g.pts[Math.min(n - 1, k + 1)], o = g.pts[Math.max(0, k - 1)];
      const dx = q[0] - o[0], dz = q[1] - o[1], l = Math.hypot(dx, dz) || 1;
      const sx = (dz / l) * 1.4, sz = (-dx / l) * 1.4;
      const y = terrain.heightAt(p[0], p[1]) + 0.3;
      pos.push(p[0] - sx, y, p[1] - sz, p[0] + sx, y, p[1] + sz);
      if (k) { const a = (k - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // make sure the ribbon faces up whichever way the stream was drawn
    if (geo.attributes.normal.getY(0) < 0) { idx.reverse(); geo.setIndex(idx); geo.computeVertexNormals(); }
    group.add(new THREE.Mesh(geo, waterMaterial()));

    // rim fence (posts + two rails) on both sides, skipped where an expressway already has barriers
    for (const [ax, az, bx, bz] of g.fence) {
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz);
      if (l < 0.01) continue;
      const sx = dz / l, sz = -dx / l, yaw = Math.atan2(dx, dz), off = g.halfW * 0.8;
      for (const s of [-1, 1]) {
        const x0 = ax + sx * s * off, z0 = az + sz * s * off, x1 = bx + sx * s * off, z1 = bz + sz * s * off;
        if (g.nearRoads.some((r) => distToLine(x0, z0, r.p) < r.w / 2 + 3)) continue;
        const h0 = terrain.heightAt(x0, z0), h1 = terrain.heightAt(x1, z1);
        const len = Math.hypot(l, h1 - h0), pitch = Math.atan2(h1 - h0, l), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, my = (h0 + h1) / 2;
        for (const ry of [0.55, 1.05]) rails.push(boxAt(0.06, 0.06, len + 0.05, mx, my + ry, mz, yaw, pitch));
        posts.push(boxAt(0.1, 1.15, 0.1, x0, h0 + 0.55, z0, yaw, 0));
      }
    }
  }
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x3d5a46, roughness: 0.7, metalness: 0.3 });
  if (posts.length) group.add(new THREE.Mesh(mergeGeometries([...posts, ...rails]), fenceMat));
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { group, walls };
}

// ---------- helpers ----------
function boxAt(w, h, len, x, y, z, yaw, pitch) {
  const g = new THREE.BoxGeometry(w, h, len);
  if (pitch) g.rotateX(-pitch);
  g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}
function resample(p, step) {
  const out = [p[0]];
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}
function distToLine(x, z, p) {
  let best = Infinity;
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], ex = p[i][0] - ax, ez = p[i][1] - az, l2 = ex * ex + ez * ez || 1e-9;
    const t = clamp01(((x - ax) * ex + (z - az) * ez) / l2);
    best = Math.min(best, Math.hypot(x - ax - ex * t, z - az - ez * t));
  }
  return best;
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => t * t * (3 - 2 * t);
