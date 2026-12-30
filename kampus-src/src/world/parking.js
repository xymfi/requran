// Car parks: bay lines and parked cars. Bays go along both sides of every mapped aisle
// (nose-in where there is room, parallel where there is not); lots without a mapped aisle get
// rows along their long side. Cars are the traffic's models. One instanced mesh per type and
// detail level (near, far) draws only the cars round the camera; the lists are refilled as it moves.
// The bays closest to a building in each lot are motorcycle bays.
import * as THREE from "three/webgpu";
import { QUALITY } from "../config.js";
import { hash, pointInPoly, obb, bbox, pointInRing } from "./geo.js";
import { RoadGrid, groundRoads } from "./roadgrid.js";
import { carMaterial, carTypes, carInstances, contactMaterial, contactPlane } from "../game/carmodels.js";

const LOW = QUALITY === "low";
const SEEN = LOW ? 190 : 340, NEAR = LOW ? 14 : 34; // metres: how far parked cars are drawn, and in detail
const STEP = 6; // metres the camera moves before the lists are refilled
const MAX_CARS = LOW ? 160 : 520, FULL = 0.62; // share of bays taken
const NOSE = { len: 4.7, wid: 2.4 }, SIDE = { len: 2.3, wid: 5.4 }; // depth from the aisle × along it
// white, silver, grey, black, then a few colours, like the real car parks
const PAINT = [0xe9e9e6, 0xe9e9e6, 0xb9bdc1, 0xb9bdc1, 0x7d8288, 0x2b2d31, 0x2b2d31, 0x8c1f23, 0x23406f, 0x6b5a4a];

export function buildParking(world, terrain, col) {
  const roads = groundRoads(world), walks = new RoadGrid(world.paths.filter((p) => !p.b && !p.u));
  const bays = [], taken = new Map();
  const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
  const cellOf = (x, z) => Math.floor(x / 6) * 100003 + Math.floor(z / 6);
  // place a bay whose mouth centre is (x, z), going `len` along (nx, nz)
  const tryBay = (lot, x, z, nx, nz, { len, wid }, mode) => {
    const cx = x + (nx * len) / 2, cz = z + (nz * len) / 2;
    const at = (a, b) => [cx + nx * a - nz * b, cz + nz * a + nx * b];
    for (const a of [-0.48, 0, 0.48]) for (const b of [-0.46, 0, 0.46]) {
      const [px, pz] = at(a * len, b * wid);
      if (!pointInPoly(px, pz, lot) || roads.on(px, pz, null, -0.1) || walks.on(px, pz, null, 0.1)) return false;
    }
    if (col.solidAt(cx, cz, 1.2) || col.solidAt(...at(len * 0.4, 0), 0.9) || col.solidAt(...at(-len * 0.4, 0), 0.9)) return false;
    const box = { cx, cz, nx, nz, hl: len / 2, hw: wid / 2 };
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const o of taken.get(cellOf(cx + i * 6, cz + j * 6)) || []) if (overlap(box, o)) return false;
    const k = cellOf(cx, cz);
    if (!taken.has(k)) taken.set(k, []);
    taken.get(k).push(box);
    bays.push({ ...box, mode, lot });
    return true;
  };

  for (const lot of world.parking) {
    const [x0, z0, x1, z1] = bbox(lot.p);
    if (!inCampus((x0 + x1) / 2, (z0 + z1) / 2)) continue;
    const before = bays.length;
    const aisles = world.roads.filter((r) => r.k === "service" && !r.elevated && !r.b && !r.u && r.p.some(([x, z]) => x > x0 - 2 && x < x1 + 2 && z > z0 - 2 && z < z1 + 2));
    for (const shape of [NOSE, SIDE])
      for (const r of aisles)
        for (let i = 1; i < r.p.length; i++) {
          const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i], l = Math.hypot(bx - ax, bz - az);
          if (l < shape.wid) continue;
          const tx = (bx - ax) / l, tz = (bz - az) / l;
          for (const sd of [-1, 1])
            for (let s = shape.wid / 2 + 0.4; s < l - shape.wid / 2; ) {
              const off = r.w / 2 + 0.15;
              s += tryBay(lot, ax + tx * s - tz * off * sd, az + tz * s + tx * off * sd, -tz * sd, tx * sd, shape, shape === SIDE ? 1 : 0) ? shape.wid : 0.8;
            }
        }
    if (bays.length - before >= 3) continue;
    // no usable aisle on the map: rows along the long side, a driving lane between them
    const { c, u, v, L, W } = obb(lot.p);
    if (W < 8) continue;
    const rows = W >= 14 ? [[-W / 2 + 0.3, 1], [W / 2 - 0.3, -1]] : [[-W / 2 + 0.3, 1]];
    if (W >= 2 * NOSE.len * 2 + 11) rows.push([0, 1], [0, -1]);
    // d: from the back of the bay towards its mouth, so the mouth is len further along d
    for (const [b, d] of rows)
      for (let s = -L / 2 + NOSE.wid; s < L / 2 - NOSE.wid; s += NOSE.wid) {
        const m = b + d * NOSE.len;
        tryBay(lot, c[0] + u[0] * s + v[0] * m, c[1] + u[1] * s + v[1] * m, -v[0] * d, -v[1] * d, NOSE, 0);
      }
  }

  // motorcycle bays: up to three per lot, those nearest to a building
  for (const l of new Set(bays.map((b) => b.lot))) {
    const near = bays.filter((b) => b.lot === l && !b.mode && col.solidAt(b.cx, b.cz, 9));
    if (near.length < 4) continue;
    const a = near[Math.floor(hash(near.length * 7) * near.length)];
    near.sort((p, q) => Math.hypot(p.cx - a.cx, p.cz - a.cz) - Math.hypot(q.cx - a.cx, q.cz - a.cz));
    for (const b of near.slice(0, near.length > 9 ? 3 : 2)) b.bikes = true;
  }

  const group = new THREE.Group();
  group.name = "parking";
  group.userData.bikeBays = bays.filter((b) => b.bikes);
  if (!bays.length) { group.userData.stats = { bays: 0, cars: 0 }; return group; }

  // bay lines: two sides and, for parallel bays, the kerb side is left open
  const pos = [], idx = [], T = 0.055;
  for (const b of bays) {
    const P = (a, w) => [b.cx + b.nx * a - b.nz * w, b.cz + b.nz * a + b.nx * w];
    for (const sd of [-1, 1]) {
      const k = pos.length / 3;
      for (const [x, z] of [P(-b.hl, sd * b.hw - T), P(-b.hl, sd * b.hw + T), P(0, sd * b.hw - T), P(0, sd * b.hw + T), P(b.hl, sd * b.hw - T), P(b.hl, sd * b.hw + T)]) pos.push(x, terrain.heightAt(x, z) + 0.05, z);
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2, k + 2, k + 3, k + 4, k + 3, k + 5, k + 4);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  const lines = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xd9d8d0, roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 }));
  lines.receiveShadow = true;
  lines.name = "bay-lines";
  group.add(lines);

  // parked cars
  const types = carTypes(), share = Math.min(FULL, MAX_CARS / bays.length);
  const cars = [], c = new THREE.Color(), dust = new THREE.Color(0x8d8272);
  const m4 = new THREE.Matrix4(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  bays.forEach((b, i) => {
    if (b.bikes || hash(i * 7 + 11) > share) return;
    const t = [0, 0, 1, 1, 1, 2, 2, 3, 4, 5][Math.floor(hash(i * 13 + 5) * 10)];
    // nose-in (most) or reversed in; parallel bays along the aisle
    let yaw = Math.atan2(b.nx, b.nz) + (b.mode ? Math.PI / 2 : 0) + (hash(i + 77) < 0.35 ? Math.PI : 0);
    yaw += (hash(i + 191) - 0.5) * 0.07;
    const x = b.cx + (hash(i + 5) - 0.5) * 0.2, z = b.cz + (hash(i + 6) - 0.5) * 0.2;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (const o of [-1.25, 0, 1.25]) col.addCircle({ x: x + fx * o, z: z + fz * o, r: 0.85 });
    // stand on the slope: heights under the axles and the sides
    const h = (a, b) => terrain.heightAt(x + fx * a + fz * b, z + fz * a - fx * b);
    Z.set(fx * 2.6, h(1.3, 0) - h(-1.3, 0), fz * 2.6).normalize();
    X.set(fz * 1.6, h(0, 0.8) - h(0, -0.8), -fx * 1.6).normalize();
    Y.crossVectors(Z, X).normalize();
    X.crossVectors(Y, Z);
    const y = (h(1.3, 0) + h(-1.3, 0)) / 2 + 0.03;
    c.set(types[t].white ? 0xf2f2ef : PAINT[Math.floor(hash(i * 3 + 1) * PAINT.length)]).lerp(dust, 0.04 + 0.2 * hash(i * 5 + 3) ** 2); // some stood there for weeks
    cars.push({ x, y, z, t, m: m4.makeBasis(X, Y, Z).setPosition(x, y, z).clone(), rgb: [c.r, c.g, c.b] });
  });
  const mesh = (geo, mat, n, name) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    m.frustumCulled = false; // the lists already hold only what is near
    m.count = 0;
    m.name = name;
    group.add(m);
    return m;
  };
  const lists = types.flatMap((t, k) => [t.near, t.far].map((shape) => {
    const n = cars.filter((o) => o.t === k).length, { geo, carc } = carInstances(shape, Math.max(1, n));
    const m = mesh(geo, carMaterial(), n, "parked");
    m.castShadow = !LOW;
    m.receiveShadow = true;
    return { m, carc };
  }));
  const shade = mesh(contactPlane(1, 1), contactMaterial(), cars.length, "parked-shade");
  shade.renderOrder = 1;
  const last = new THREE.Vector3(Infinity, 0, 0), size = new THREE.Vector3();
  const update = (group.userData.update = (cam) => {
    if (last.distanceTo(cam) < STEP) return;
    last.copy(cam);
    for (const l of [...lists, { m: shade }]) l.m.count = 0;
    for (const o of cars) {
      const d = Math.hypot(o.x - cam.x, o.y - cam.y, o.z - cam.z);
      if (d > SEEN) continue;
      const { m, carc } = lists[o.t * 2 + (d < NEAR ? 0 : 1)], t = types[o.t];
      carc.setXYZW(m.count, ...o.rgb, -1);
      m.setMatrixAt(m.count++, o.m);
      if (d < 120) shade.setMatrixAt(shade.count++, m4.copy(o.m).scale(size.set(t.wid, 1, t.len)));
    }
    for (const { m, carc } of lists) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = carc.needsUpdate = true; }
    shade.visible = shade.count > 0;
    shade.instanceMatrix.needsUpdate = true;
  });
  update(new THREE.Vector3());
  last.set(Infinity, 0, 0);
  group.userData.cars = cars;
  group.userData.stats = { bays: bays.length, cars: cars.length };
  return group;
}

// separating-axis test for two oriented boxes, with 3 cm of slack so neighbours may touch
function overlap(a, b) {
  const dx = b.cx - a.cx, dz = b.cz - a.cz;
  for (const [p, q] of [[a, b], [b, a]])
    for (const [ux, uz, half] of [[p.nx, p.nz, p.hl], [-p.nz, p.nx, p.hw]]) {
      const r = Math.abs(q.nx * ux + q.nz * uz) * q.hl + Math.abs(-q.nz * ux + q.nx * uz) * q.hw;
      if (Math.abs(dx * ux + dz * uz) > half + r - 0.03) return false;
    }
  return true;
}
