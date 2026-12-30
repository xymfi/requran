// Extrudes every OSM building footprint into one merged mesh.
// - walls get horizontal "window bands" per floor via vertex colours
// - small rectangular buildings get terracotta hip roofs (typical Malaysian look)
// - landmarks (b.landmark) are skipped here and built by landmarks.js
import * as THREE from "three/webgpu";
import { COLORS, WORLD, QUALITY } from "../config.js";
import { area2, hash, obb, pointInRing } from "./geo.js";
import { groundRoads } from "./roadgrid.js";
import { ZONES, assignZones, decorate, roofKit, isScreenWall, buildAC, buildCodes, RoadIndex } from "./facades.js";
import { NIGHT } from "./sky.js";
import { attribute, positionWorld, normalWorld, cameraPosition, floor, fract, abs, smoothstep, hash as nhash, step, mix, color, float, vec2, vec3, vec4, max, min, select, texture, int, luminance, Fn, If, vertexStage, dFdx, dFdy } from "three/tsl";
import { surface, perturb, nearFade, noiseTexture } from "./surfaces.js";

// ?ao=0 turns the baked ambient occlusion off (wall feet here, ground halos in painter.js)
export const BAKED_AO = new URLSearchParams(location.search).get("ao") !== "0";

// Height above the terrain at every vertex (attribute "hy"). Linear along a wall, so the
// shader can darken the foot of every wall without splitting the quads.
export function bakeGroundHeight(geo, terrain) {
  const P = geo.attributes.position, hy = new Float32Array(P.count);
  for (let i = 0; i < P.count; i++) hy[i] = P.getY(i) - terrain.heightAt(P.getX(i), P.getZ(i));
  geo.setAttribute("hy", new THREE.BufferAttribute(hy, 1));
  return geo;
}
// colour multiplier: darker near the ground on walls (bounce light is blocked there), 1 on roofs
export const wallFootAO = () =>
  mix(smoothstep(-0.3, 3, attribute("hy", "float")).mul(0.5).add(0.5), float(1), step(0.7, normalWorld.y));

const WINDOW = new THREE.Color(0x6f8796);
const WINDOW_WARM = new THREE.Color(0x7d8a8f);

// Vertex buffers that several builders can append to, then turn into one mesh
// surf: the surface layer (surfaces.js) of what is added next, −1 for none; every vertex
// keeps it (attribute "surf") together with "qt", the top of its wall quad (weathering streaks
// run down from there, and window rooms stand on it).
// kind: the building's window style and age (attribute "bk", see kindOf()), for what is added next
export class MeshAcc {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.glow = []; this.pat = []; this.srf = []; this.qt = []; this.bk = []; this.surf = -1; this.kind = KIND.louvre + 0.6; }
  tri(a, b, c, color) {
    // flat normal from the triangle itself
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.pos.push(...a, ...b, ...c);
    const top = Math.max(a[1], b[1], c[1]);
    for (let i = 0; i < 3; i++) { this.nor.push(nx, ny, nz); this.col.push(color.r, color.g, color.b); this.glow.push(0); this.pat.push(0); this.srf.push(this.surf); this.qt.push(top); this.bk.push(this.kind); }
  }
  // vertical quad from (ax,az) to (bx,bz), y0..y1, facing (nx,nz); glow = 1 for windows lit at night,
  // pat = 1 for a honeycomb breeze-block screen (drawn in the shader)
  wall(ax, az, bx, bz, y0, y1, nx, nz, c, glow = 0, pat = 0) {
    this.pos.push(ax, y0, az, bx, y1, bz, bx, y0, bz, ax, y0, az, ax, y1, az, bx, y1, bz);
    for (let i = 0; i < 6; i++) { this.nor.push(nx, 0, nz); this.col.push(c.r, c.g, c.b); this.glow.push(glow); this.pat.push(pat); this.srf.push(this.surf); this.qt.push(y1); this.bk.push(this.kind); }
  }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    // the four per-face scalars share one interleaved buffer: WebGPU allows only 8 vertex
    // buffers per pipeline, and "hy" (bakeGroundHeight) still has to fit
    const n = this.glow.length, ib = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { ib[i * 4] = this.glow[i]; ib[i * 4 + 1] = this.pat[i]; ib[i * 4 + 2] = this.srf[i]; ib[i * 4 + 3] = this.bk[i]; }
    const il = new THREE.InterleavedBuffer(ib, 4);
    ["glow", "pat", "surf", "bk"].forEach((k, o) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(il, 1, o)));
    g.setAttribute("qt", new THREE.Float32BufferAttribute(this.qt, 1));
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
export function extrudeWalls(acc, ring, holes, yb, gMax, top, levels, wall, win, { bands = true, floorH = WORLD.floorHeight, screen = null } = {}) {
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
      if (screen?.(len)) {
        // breeze-block screen over the upper floors, plain wall below and a band on top
        acc.wall(px, pz, qx, qz, yb, gMax + 0.9, nx, nz, tmp);
        acc.wall(px, pz, qx, qz, gMax + 0.9, top - 0.7, nx, nz, tmp.clone().multiplyScalar(1.03), 0.6, 1);
        acc.wall(px, pz, qx, qz, top - 0.7, top, nx, nz, tmp.clone().multiplyScalar(0.9));
        continue;
      }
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
function canopy(acc, b, terrain, world) {
  const r = b.p;
  const [, gMax] = groundRange(r, terrain);
  const y = gMax + 3.4, metal = new THREE.Color(0x9aa1a6), post = new THREE.Color(0xd8d8d4);
  acc.surf = layer("metal");
  extrudeWalls(acc, r, null, y, y, y + 0.3, 1, metal, metal, { bands: false });
  flatRoof(acc, r, null, y + 0.3, metal);
  flatRoof(acc, r, null, y, metal.clone().multiplyScalar(0.75), true);
  // posts along the outline, every ~6 m; plain steel, and none on a road or inside a building
  const roads = groundRoads(world), solid = world.buildings.filter((o) => o !== b && !CANOPY.test(o.t || "") && Math.abs(o.p[0][0] - r[0][0]) < 150 && Math.abs(o.p[0][1] - r[0][1]) < 150);
  acc.surf = -1;
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 6));
    for (let k = 0; k < n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, g = terrain.heightAt(x, z), h = 0.12;
      if (roads.on(x, z, null, 0.3) || solid.some((o) => pointInRing(x, z, o.p))) continue;
      extrudeWalls(acc, [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]], null, g - 0.3, g, y, 1, post, post, { bands: false });
    }
  }
}

export function buildBuildings(world, terrain) {
  const acc = new MeshAcc();
  const extra = { ac: [], codes: [], colliders: [], roads: new RoadIndex(world.roads) };
  assignZones(world);
  world.buildings.forEach((b, bi) => {
    if (b.landmark) return;
    if (CANOPY.test(b.t || "")) {
      b.top = -Infinity; // no collision: walk underneath
      if (!b.skip) canopy(acc, b, terrain, world);
      return;
    }
    const r = b.p;
    const [gMin, gMax] = groundRange(r, terrain);
    const levels = Math.max(1, Math.round(b.l));
    const yb = gMin - 0.8;
    const top = gMax + levels * WORLD.floorHeight + (levels > 1 ? 0.6 : 0.2);
    b.base = gMin;
    b.top = top;

    const zone = ZONES[b.zone] || null;
    const worship = b.a === "place_of_worship";
    const wall = new THREE.Color(worship ? 0xf6f3ec : zone ? zone.wall[Math.floor(hash(bi) * zone.wall.length)] : COLORS.walls[Math.floor(hash(bi) * COLORS.walls.length)]);
    const win = zone ? zone.win : hash(bi + 7) < 0.5 ? WINDOW : WINDOW_WARM;
    const small = b.t === "shed";
    acc.kind = kindOf(b, bi, zone);
    acc.surf = layer(wallSurface(b, bi));
    extrudeWalls(acc, r, b.h, yb, gMax, top, levels, wall, win, { bands: !small, screen: (len) => isScreenWall(zone, levels, len) });
    if (!worship) decorate(acc, b, bi, zone, { gMax, yb, top, levels, wall }, extra);

    // hip roof for small, nearly rectangular buildings; flat roof otherwise
    const box = !b.h && levels <= 3 && r.length <= 8 ? obb(r) : null;
    const rect = box && box.L * box.W < 1400 && Math.abs(area2(r)) / 2 / (box.L * box.W) > 0.82 && box.W > 3;
    if (rect && !small) {
      const base = zone?.hip != null && hash(bi + 3) < 0.7 ? zone.hip : COLORS.roofs[Math.floor(hash(bi + 5) * 2)];
      const tile = new THREE.Color(base).multiplyScalar(0.92 + hash(bi + 11) * 0.16);
      acc.surf = layer("rooftile");
      hipRoof(acc, box, top, tile);
      b.top = top + Math.min(4.5, Math.max(1.2, box.W * 0.36));
    } else {
      const roofC = zone?.roof && hash(bi + 9) < 0.6 ? zone.roof.clone() : new THREE.Color(COLORS.roofs[2 + Math.floor(hash(bi + 9) * 3)]);
      acc.surf = layer(small ? "metal" : "kerb");
      flatRoof(acc, r, b.h, top, roofC);
      if (!small && !worship) roofKit(acc, b, bi, { yb, top, levels, wall, surf: layer("plaster") });
    }
  });
  const group = new THREE.Group();
  const mesh = acc.mesh(nightWindowsMaterial({}, { ao: BAKED_AO }));
  if (BAKED_AO) bakeGroundHeight(mesh.geometry, terrain);
  mesh.name = "buildings";
  group.add(mesh, buildAC(extra.ac));
  const codes = buildCodes(extra.codes);
  if (codes) group.add(codes);
  group.userData.stats = { tris: acc.pos.length / 9, ac: extra.ac.length / 4, codes: extra.codes.length };
  group.userData.colliders = extra.colliders;
  group.userData.roads = extra.roads;
  return group;
}

// Window style and weathering of a building, from the photo study (STUDY.md §6): attribute
// "bk" = style + age, style 0 tinted glass (new blocks, the hospital), 4 louvred glass strips
// in dark frames (most older blocks), 8 steel grilles (colleges); age 0..0.95 scales the mould,
// algae, rust and patchy repaint (new blocks stay clean).
export const KIND = { glass: 0, louvre: 4, grille: 8 };
function kindOf(b, bi, zone) {
  const h = hash(bi + 57);
  if (zone === ZONES.modern) return KIND.glass + 0.08 + h * 0.15;
  if (zone === ZONES.med) return KIND.glass + 0.4 + h * 0.3;
  if (b.a === "place_of_worship") return KIND.glass + 0.25;
  if (zone === ZONES.res) return KIND.grille + 0.5 + h * 0.4;
  return KIND.louvre + 0.5 + h * 0.45;
}

// layer index of a surface, −1 when textures are off
export const layer = (name) => surface(name)?.layer ?? -1;

// Wall surface of a building: painted render, or face brick for some law, college and
// generic blocks. (Weathered concrete walls were tried: they read as rough stone.)
function wallSurface(b, bi) {
  const r = hash(bi + 41);
  if (b.a === "place_of_worship") return "plaster";
  if (b.zone === "law") return r < 0.6 ? "brick" : "plaster";
  if (b.zone === "res") return r < 0.25 ? "brick" : "plaster";
  return b.zone ? "plaster" : r < 0.1 ? "brick" : "plaster";
}

// Building material (buildings.js, landmarks.js), TEXTURE-PLAN.md Phase 3.
// - Surfaces: the "surf" layer's texture over the vertex colours (so faculty colours stay);
//   face brick shows its own colour. Walls map along the wall and up, roofs along the eave and
//   down the slope, with relief. High tier only.
// - Weathering: dark mould streaks running down from every sill and the roof edge, red-earth
//   splash at the wall foot.
// - Windows (the "glow" bands): smooth glass that reflects the sky. High tier: a room behind
//   every pane (interior mapping: walls, floor, ceiling, blinds; lit at night), low tier:
//   the old lit panes.
// - Night: about half of the windows light up, mostly warm.
// ao: the geometry has "hy" (bakeGroundHeight): wall feet darkened.
const LOW = QUALITY === "low";
const ROOM = { w: 2.6, d: 4.5 }; // metres: room width along the wall, depth into the building

export function nightWindowsMaterial(props = {}, { ao = false } = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, ...props });
  const p = positionWorld, n = normalWorld, FH = WORLD.floorHeight;
  // wall frame: t along the wall (horizontal), across = metres across it. Faces are flat, so
  // everything that depends only on the normal or the vertex attributes is worked out per
  // vertex (vertexStage) and not per pixel.
  // (three gives every vertexStage its own slot and WebGPU allows 16: scalars go in vec4s)
  const hz = vec2(n.x, n.z), hzl = max(hz.length(), 1e-4);
  const fr = vertexStage(vec4(hz.div(hzl), hzl, n.y.clamp(0.05, 1))); // h, |h|, slope cosine
  const h = fr.xy, hl = fr.z;
  const srf = attribute("surf", "float");
  const relief = RELIEF.map((k) => surface(k)).filter(Boolean).reduce((a, x) => a.add(srf.equal(x.layer).select(float(1), float(0))), float(0));
  // wall, flat roof, has relief, building kind ("bk": window style + age)
  const fc = vertexStage(vec4(float(1).sub(step(0.3, abs(n.y))), step(0.97, n.y), relief, attribute("bk", "float")));
  const style = floor(fc.w.div(4)), age = fc.w.sub(style.mul(4));
  const isLouvre = step(0.5, style).mul(step(style, 1.5)), isGrille = step(1.5, style);
  const t3 = vec3(h.y.negate(), 0, h.x);
  const alongM = p.x.mul(t3.x).add(p.z.mul(t3.z));
  const along = alongM.div(ROOM.w);
  const across = p.x.mul(h.x).add(p.z.mul(h.y));
  const cell = floor(along).add(floor(across.div(6)).mul(173)).add(floor(p.y.div(FH)).mul(7919)).add(100000);
  const r = nhash(cell), lit = step(0.55, r);
  const pane = smoothstep(0.08, 0.16, fract(along)).mul(smoothstep(0.92, 0.84, fract(along))); // dark mullions between windows
  const tint = mix(color(0xffc77a), color(0xe6eeff), step(0.8, r));
  // honeycomb breeze-block screen: a deep square grid, the holes in shadow
  const pat = attribute("pat", "float");
  const cu = fract(alongM.div(0.55)), cv = fract(p.y.div(0.55));
  const hole = smoothstep(0.16, 0.22, cu).mul(smoothstep(0.84, 0.78, cu)).mul(smoothstep(0.16, 0.22, cv)).mul(smoothstep(0.84, 0.78, cv));
  // window frames in daylight: light mullions every 1.3 m across the window bands
  const glow = attribute("glow", "float");
  const win = glow.greaterThan(0.9).select(float(1), float(0)).mul(float(1).sub(pat));
  const fu = fract(along.mul(2));
  const mullion = float(1).sub(smoothstep(0.03, 0.07, fu).mul(smoothstep(0.97, 0.93, fu)));
  let shade = mix(float(1), mix(float(1), float(0.38), hole), pat).mul(mix(float(1), float(1.9), mullion.mul(win)));
  let base = vec3(1); // multiplies the vertex colour
  let rough = float(0.85);

  // ---- surfaces ----
  const names = ["plaster", "brick", "rooftile", "metal", "kerb"].filter((k) => surface(k));
  const wall = fc.x, flat = fc.y;
  // low tier: no surface textures on buildings (measured at ~4% there; the weathering and
  // the glass stay)
  if (names.length && !LOW) {
    const S = surface(names[0]);
    const pick = (f) => names.reduce((acc, k) => select(srf.equal(surface(k).layer), float(f(surface(k), k)), acc), float(f(S, names[0])));
    const brick = surface("brick") ? srf.equal(surface("brick").layer).select(float(1), float(0)) : float(0);
    const sp = vertexStage(vec4(pick((x) => x.tile), pick((x) => x.lum), pick((x, name) => CONTRAST[name] ?? 0.7), brick));
    const tile = sp.x, lum = sp.y, k = sp.z, isBrick = sp.w;
    // 1.15 / vertex colour (face brick shows its own colour), w: has a surface
    const bc = vertexStage(vec4(vec3(1.15).div(max(attribute("color", "vec3"), 0.05)), step(-0.5, srf)));
    // roofs: u along the eave, v down the slope; flat roofs: world xz
    const c = fr.w, sl = hl;
    const slope = vec2(p.x.mul(t3.x).add(p.z.mul(t3.z)), across.div(c));
    // flat roofs at 2.5× the scale: the big expanses showed the repeat as a grid
    const q = select(wall.greaterThan(0.5), vec2(alongM, p.y), select(flat.greaterThan(0.5), p.xz.div(2.5), slope)).div(tile);
    const on = bc.w.mul(float(1).sub(win));
    const tex = texture(S.color, q).depth(int(max(srf, 0)));
    const detail = luminance(tex.rgb).div(lum).sub(1).mul(k).add(1);
    // face brick: its own colour (vertex colour ignored), other surfaces: detail over our colour
    base = mix(vec3(1), mix(vec3(detail), tex.rgb.mul(bc.xyz), isBrick), on);
    rough = mix(rough, tex.a.mul(0.5).add(0.45), on);
    {
      // relief: walls (+u along, +v up), roofs (+u along the eave, +v down the slope), flat roofs (x, z)
      const down = vec3(h.x.mul(c), sl.negate(), h.y.mul(c));
      const tb = select(wall.greaterThan(0.5), vec3(0, -1, 0), select(flat.greaterThan(0.5), vec3(0, 0, 1), down));
      const tt = select(flat.greaterThan(0.5), vec3(1, 0, 0), t3);
      // the normal map is read only where it shows: surfaces with relief (not plaster or the
      // flat-roof concrete, which ship flat normals), within 60 m. Inside a branch a texture
      // needs its gradients given, worked out before the branch.
      const fade = on.mul(nearFade(5, 60)).mul(fc.z);
      const nxy = Fn(() => {
        const gx = dFdx(q).toVar(), gy = dFdy(q).toVar(), v = vec2(0).toVar();
        If(fade.greaterThan(0.001), () => {
          const nm = texture(S.normal, q).depth(int(max(srf, 0))).grad(gx, gy);
          v.assign(vec2(nm.r, nm.a).mul(2).sub(1));
        });
        return v;
      })();
      m.normalNode = perturb(n, tt, tb, nxy, fade);
    }
  }

  // ---- weathering ----
  // mould streaks under sills and the roof edge: dark, greenish, in irregular columns
  const below = attribute("qt", "float").sub(p.y);
  // one read of the small noise texture serves both: walls read a row of it (R = columns
  // ~0.6 m wide, G = 4× finer), flat roofs read it in plan (B: 9 m cells, A: 4.5 m cells)
  const nz = texture(noiseTexture(), select(flat.greaterThan(0.5), p.xz.div(72), vec2(alongM.mul(0.21), 0.37)));
  const col1 = nz.r, col2 = nz.g;
  const reach = col1.mul(2.2).add(0.2);
  const streak = smoothstep(0.0, 0.12, below).mul(float(1).sub(smoothstep(reach.mul(0.4), reach, below))).mul(smoothstep(0.35, 0.75, col1.mul(0.6).add(col2.mul(0.4))));
  const mould = streak.mul(wall).mul(float(1).sub(win)).mul(float(1).sub(pat)).mul(age.mul(0.6).add(0.15));
  // one streak column in five is rust (steel frames, railings) instead of black mould
  base = base.mul(mix(vec3(1), mix(vec3(0.42, 0.45, 0.38), vec3(0.66, 0.47, 0.33), step(0.8, col2)), mould));
  // high tier: a second noise read across the wall (5 m and 1.25 m cells) for patchy
  // repainting and algae on older blocks
  const nw = LOW ? null : texture(noiseTexture(), vec2(alongM, p.y).div(40));
  const plain = wall.mul(float(1).sub(win));
  if (nw) base = base.mul(nw.r.sub(0.5).mul(age).mul(0.18).mul(plain).add(1));
  // flat roofs: damp patches and dark mould where the rain ponds
  const pond = smoothstep(0.45, 0.85, nz.b).mul(0.5).add(smoothstep(0.6, 0.9, nz.a).mul(0.3));
  base = base.mul(mix(vec3(1), vec3(0.55, 0.58, 0.5), pond.mul(flat)));
  if (ao) {
    // red laterite splashed up the wall foot by the rain
    const hy = attribute("hy", "float");
    const splash = float(1).sub(smoothstep(0.05, 0.8, hy)).mul(wall).mul(0.5);
    base = base.mul(mix(vec3(1), vec3(0.86, 0.72, 0.6), splash));
    // green-grey algae creeping up the wall foot on older blocks, in irregular patches
    if (nw) {
    const algae = float(1).sub(smoothstep(0.2, nw.g.mul(1.4).add(0.5), hy)).mul(smoothstep(0.35, 0.7, nw.a)).mul(age).mul(plain).mul(0.55);
    base = base.mul(mix(vec3(1), vec3(0.6, 0.68, 0.5), algae));
    }
  }

  // ---- windows ----
  // glass: smooth and mostly mirror (metalness tints the reflection with the glass colour), so
  // the sky shows in daylight and the room behind stays dim
  base = mix(base, vec3(GLASS.tint), win);
  rough = mix(rough, float(0.06), win);
  // older blocks: louvred glass strips, dark aluminium blade edges every 13 cm; colleges: light
  // painted steel grilles (bars every 14 cm, a rail every 70 cm). Thin lines shimmer far
  // away, so past ~45 m they fade to their average shade.
  const near = nearFade(15, 45);
  const blade = mix(float(0.3), smoothstep(0.55, 0.8, fract(p.y.div(0.13))), near).mul(isLouvre).mul(win);
  const gu = fract(alongM.div(0.14)), gv = fract(p.y.div(0.7));
  const bar = mix(float(0.28), max(float(1).sub(step(0.13, gu)), float(1).sub(step(0.07, gv))), near).mul(isGrille).mul(win);
  base = base.mul(mix(vec3(1), vec3(0.3), blade));
  base = mix(base, vec3(1.45), bar); // × the window band colour: a light blue-grey paint
  rough = mix(rough, float(0.5), bar);
  m.metalnessNode = win.mul(GLASS.metal).mul(float(1).sub(bar));
  m.roughnessNode = rough;
  const screenL = float(1).sub(bar.mul(0.8)).mul(float(1).sub(blade.mul(0.5)));
  let lights = tint.mul(glow.mul(lit).mul(mix(pane, hole, pat)).mul(NIGHT).mul(float(0.75))).mul(screenL);
  if (!LOW) {
    // the room is worked out only on glass pixels (a branch; walls skip it)
    const room = Fn(() => {
      const c = vec3(0).toVar();
      If(win.mul(pane).greaterThan(0.001), () => { c.assign(interior(p, n, t3, along, r, lit, FH)); });
      return c;
    })();
    // day: the room shows dimly through the glass; night: lit rooms glow, dark ones stay dim
    const dim = float(1).sub(NIGHT).mul(GLASS.room);
    lights = mix(lights, room.mul(lit.mul(NIGHT).mul(tint).mul(1.1).add(dim)).mul(screenL), win.mul(pane));
  }
  m.colorNode = shade.mul(base);
  if (ao) m.colorNode = m.colorNode.mul(wallFootAO());
  m.emissiveNode = lights;
  return m;
}

const RELIEF = ["brick", "rooftile", "metal"]; // surfaces whose normal map is not flat
const CONTRAST = { plaster: 0.55, rooftile: 0.9, metal: 0.8, kerb: 0.45, brick: 1 };
// window glass: colour multiplier, metalness (share of mirror), brightness of the room by day
export const GLASS = { tint: 2.2, metal: 0.65, room: 0.1 };

// Interior mapping: the room behind a window pane, a box ROOM.w wide, one floor high and
// ROOM.d deep. The view ray is followed from the glass into the box and the first wall it
// meets gives the colour. Rooms stand on the floor line under the window band ("qt" is the
// band's top, at 0.74 of a floor).
function interior(p, n, t3, along, r, lit, FH) {
  const v = p.sub(cameraPosition).normalize();
  const dx = v.dot(t3), dy = v.y, dz = v.dot(vec3(n.x, 0, n.z).normalize().negate()).max(0.05);
  const x0 = fract(along).mul(ROOM.w);
  const y0 = p.y.sub(attribute("qt", "float").sub(FH * 0.74)).clamp(0.05, FH - 0.05);
  const eps = (a) => select(abs(a).lessThan(1e-4), float(1e-4), a);
  const tx = select(dx.greaterThan(0), float(ROOM.w).sub(x0), x0.negate()).div(eps(dx));
  const ty = select(dy.greaterThan(0), float(FH).sub(y0), y0.negate()).div(eps(dy));
  const tz = float(ROOM.d).div(dz);
  const tm = min(min(tx, ty), tz);
  const depth = tm.mul(dz).div(ROOM.d); // 0 at the glass, 1 at the back wall
  const r2 = nhash(r.mul(911).add(7)), r3 = nhash(r.mul(353).add(3));
  const wallC = mix(color(0xd8cfbe), color(0xbfcbd2), r2);
  const floorC = mix(color(0x5e5046), color(0x7a7f80), r3);
  const ceilC = color(0xe9e8e2);
  const hitSide = step(tx, min(ty, tz)), hitY = step(ty, min(tx, tz)).mul(float(1).sub(hitSide));
  const hitBack = float(1).sub(hitSide).sub(hitY).max(0);
  let c = wallC.mul(hitSide.mul(0.85)).add(wallC.mul(hitBack)).add(select(dy.greaterThan(0), ceilC, floorC).mul(hitY));
  c = c.mul(float(1).sub(depth.mul(0.45)));
  // blinds: some rooms have them part way down, seen on the glass itself
  const blind = step(0.55, r3).mul(step(float(FH * 0.74).sub(r2.mul(1.4)), y0));
  return mix(c, color(0xe6e1d3), blind);
}
