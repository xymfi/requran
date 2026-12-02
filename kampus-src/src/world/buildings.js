// Extrudes every OSM building footprint into one merged mesh.
// - walls get horizontal "window bands" per floor via vertex colours
// - small rectangular buildings get terracotta hip roofs (typical Malaysian look)
// - landmarks (b.landmark) are skipped here and built by landmarks.js
import * as THREE from "three/webgpu";
import { COLORS, WORLD } from "../config.js";
import { area2, hash, obb } from "./geo.js";
import { NIGHT } from "./sky.js";
import { attribute, positionWorld, normalWorld, floor, fract, abs, smoothstep, hash as nhash, step, mix, color, float } from "three/tsl";

const WINDOW = new THREE.Color(0x6f8796);
const WINDOW_WARM = new THREE.Color(0x7d8a8f);

// Vertex buffers that several builders can append to, then turn into one mesh
export class MeshAcc {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.glow = []; }
  tri(a, b, c, color) {
    // flat normal from the triangle itself
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) { this.nor.push(nx, ny, nz); this.col.push(color.r, color.g, color.b); this.glow.push(0); }
  }
  // vertical quad from (ax,az) to (bx,bz), y0..y1, facing (nx,nz); glow = 1 for windows lit at night
  wall(ax, az, bx, bz, y0, y1, nx, nz, c, glow = 0) {
    this.pos.push(ax, y0, az, bx, y1, bz, bx, y0, bz, ax, y0, az, ax, y1, az, bx, y1, bz);
    for (let i = 0; i < 6; i++) { this.nor.push(nx, 0, nz); this.col.push(c.r, c.g, c.b); this.glow.push(glow); }
  }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("glow", new THREE.Float32BufferAttribute(this.glow, 1));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material || new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }
}

// Ground heights under a footprint
export function groundRange(ring, terrain) {
  let lo = Infinity, hi = -Infinity;
  for (const [x, z] of ring) {
    const h = terrain.heightAt(x, z);
    lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  return [lo, hi];
}

// Walls of a footprint (outer ring + courtyards). bands: draw floor window bands.
export function extrudeWalls(acc, ring, holes, yb, gMax, top, levels, wall, win, { bands = true, floorH = WORLD.floorHeight } = {}) {
  const tmp = new THREE.Color();
  const walls = (r, isHole) => {
    const sgn = (area2(r) > 0) !== isHole ? 1 : -1;
    for (let i = 0; i < r.length; i++) {
      const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length];
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const nx = (dz / len) * sgn, nz = (-dx / len) * sgn;
      const [px, pz, qx, qz] = sgn > 0 ? [ax, az, bx, bz] : [bx, bz, ax, az];
      const shade = 0.92 + 0.08 * Math.abs(nx);
      tmp.copy(wall).multiplyScalar(shade);
      if (!bands || len < 2.2) { acc.wall(px, pz, qx, qz, yb, top, nx, nz, tmp); continue; }
      const winC = win.clone().multiplyScalar(shade);
      let y = yb;
      acc.wall(px, pz, qx, qz, y, gMax + 0.9, nx, nz, tmp);
      y = gMax + 0.9;
      for (let f = 0; f < levels; f++) {
        const fy = gMax + f * floorH;
        acc.wall(px, pz, qx, qz, y, fy + floorH * 0.74, nx, nz, winC, 1);
        const nextY = f === levels - 1 ? top : fy + floorH + 0.9;
        acc.wall(px, pz, qx, qz, fy + floorH * 0.74, nextY, nx, nz, tmp);
        y = nextY;
      }
    }
  };
  walls(ring, false);
  for (const h of holes || []) walls(h, true);
}

export function flatRoof(acc, ring, holes, y, color, down = false) {
  const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const hs = (holes || []).map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
  const all = contour.concat(...hs);
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, hs)) {
    let A = all[i], B = all[j], C = all[k];
    if (((C.x - A.x) * (B.y - A.y) - (B.x - A.x) * (C.y - A.y) < 0) !== down) [B, C] = [C, B];
    acc.tri([A.x, y, A.y], [B.x, y, B.y], [C.x, y, C.y], color);
  }
}

// Hip roof over an oriented rectangle {c, u, v, L, W} (u = long axis), base height y
export function hipRoof(acc, box, y, color, overhang = 0.5) {
  const L = box.L / 2 + overhang, W = box.W / 2 + overhang;
  const H = Math.min(4.5, Math.max(1.2, box.W * 0.36));
  const P = (a, b, h = 0) => [box.c[0] + box.u[0] * a + box.v[0] * b, y + h, box.c[1] + box.u[1] * a + box.v[1] * b];
  const r = Math.max(0, L - W);
  const A = P(-L, -W), B = P(L, -W), C = P(L, W), D = P(-L, W), R1 = P(-r, 0, H), R2 = P(r, 0, H);
  const facing = (a, b, c, wantUp, col) => {
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    const isUp = uz * vx - ux * vz > 0;
    isUp === wantUp ? acc.tri(a, b, c, col) : acc.tri(a, c, b, col);
  };
  const up = (a, b, c) => facing(a, b, c, true, color);
  const dark = color.clone().multiplyScalar(0.7);
  up(A, B, R2); up(A, R2, R1); // long sides
  up(C, D, R1); up(C, R1, R2);
  up(B, C, R2); // hips
  up(D, A, R1);
  // underside of the eaves so the overhang isn't see-through from below
  facing(A, B, C, false, dark); facing(A, C, D, false, dark);
}

// Covered walkways / carports (OSM building=roof|carport): a thin slab on posts you can walk under
const CANOPY = /^(roof|carport)$/;
function canopy(acc, b, terrain) {
  const r = b.p;
  const [, gMax] = groundRange(r, terrain);
  const y = gMax + 3.4, metal = new THREE.Color(0x9aa1a6), post = new THREE.Color(0xd8d8d4);
  extrudeWalls(acc, r, null, y, y, y + 0.3, 1, metal, metal, { bands: false });
  flatRoof(acc, r, null, y + 0.3, metal);
  flatRoof(acc, r, null, y, metal.clone().multiplyScalar(0.75), true);
  // posts along the outline, every ~6 m
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 6));
    for (let k = 0; k < n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, g = terrain.heightAt(x, z), h = 0.12;
      extrudeWalls(acc, [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]], null, g - 0.3, g, y, 1, post, post, { bands: false });
    }
  }
}

export function buildBuildings(world, terrain) {
  const acc = new MeshAcc();
  world.buildings.forEach((b, bi) => {
    if (b.landmark) return;
    if (CANOPY.test(b.t || "")) {
      b.top = -Infinity; // no collision: walk underneath
      if (!b.skip) canopy(acc, b, terrain);
      return;
    }
    const r = b.p;
    const [gMin, gMax] = groundRange(r, terrain);
    const levels = Math.max(1, Math.round(b.l));
    const yb = gMin - 0.8;
    const top = gMax + levels * WORLD.floorHeight + (levels > 1 ? 0.6 : 0.2);
    b.base = gMin;
    b.top = top;

    const worship = b.a === "place_of_worship";
    const wall = new THREE.Color(worship ? 0xf6f3ec : COLORS.walls[Math.floor(hash(bi) * COLORS.walls.length)]);
    const win = hash(bi + 7) < 0.5 ? WINDOW : WINDOW_WARM;
    const small = b.t === "shed";
    extrudeWalls(acc, r, b.h, yb, gMax, top, levels, wall, win, { bands: !small });

    // hip roof for small, nearly rectangular buildings; flat roof otherwise
    const box = !b.h && levels <= 3 && r.length <= 8 ? obb(r) : null;
    const rect = box && box.L * box.W < 1400 && Math.abs(area2(r)) / 2 / (box.L * box.W) > 0.82 && box.W > 3;
    if (rect && !small) {
      const tile = new THREE.Color(COLORS.roofs[Math.floor(hash(bi + 5) * 2)]).multiplyScalar(0.92 + hash(bi + 11) * 0.16);
      hipRoof(acc, box, top, tile);
      b.top = top + Math.min(4.5, Math.max(1.2, box.W * 0.36));
    } else {
      const roofC = new THREE.Color(COLORS.roofs[2 + Math.floor(hash(bi + 9) * 3)]);
      flatRoof(acc, r, b.h, top, roofC);
    }
  });
  const mesh = acc.mesh(nightWindowsMaterial());
  mesh.name = "buildings";
  return mesh;
}

// Window bands light up after dark: the band is cut into ~2.4 m "windows" in world
// space and about half of them are lit, mostly warm, some cool white.
export function nightWindowsMaterial(props = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, ...props });
  const p = positionWorld, n = normalWorld;
  // coordinate along the wall (x for walls facing ±z, z for walls facing ±x) and across it
  const facesZ = step(abs(n.x), abs(n.z));
  const along = mix(p.z, p.x, facesZ).div(2.6), across = mix(p.x, p.z, facesZ);
  const cell = floor(along).add(floor(across.div(6)).mul(173)).add(floor(p.y.div(WORLD.floorHeight)).mul(7919)).add(100000);
  const r = nhash(cell), lit = step(0.55, r);
  const pane = smoothstep(0.08, 0.16, fract(along)).mul(smoothstep(0.92, 0.84, fract(along))); // dark mullions between windows
  const tint = mix(color(0xffc77a), color(0xe6eeff), step(0.8, r));
  m.emissiveNode = tint.mul(attribute("glow", "float").mul(lit).mul(pane).mul(NIGHT).mul(float(0.75)));
  return m;
}
