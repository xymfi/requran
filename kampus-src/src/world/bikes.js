// Rows of parked motorcycles: in the car-park bays next to a building (parking.js picks them)
// and on small concrete stands along the walls of campus blocks. Drawn like the parked cars:
// a near and a far version, lists refilled as the camera moves. ?bikes=0 leaves them out.
import * as THREE from "three/webgpu";
import { QUALITY } from "../config.js";
import { hash, bbox, pointInRing } from "./geo.js";
import { RoadGrid, groundRoads } from "./roadgrid.js";
import { bikeMaterial, parkedBike } from "../game/bikemodel.js";
import { carInstances, contactMaterial, contactPlane } from "../game/carmodels.js";

const LOW = QUALITY === "low", ON = new URLSearchParams(location.search).get("bikes") !== "0";
const SEEN = LOW ? 60 : 130, NEAR = LOW ? 7 : 16, STEP = 4;
const GAP = 0.72, MAX_ROWS = LOW ? 30 : 60;
const PAINT = [0x9c1c1c, 0x1f2023, 0x1f2023, 0x1c3d7a, 0xd9d9d4, 0x2b2d31, 0x7a1f24, 0x1f5d46, 0xc25a14, 0x8a8f95];

// open: tests (x, z) → true where nothing may stand
export function buildBikes(world, terrain, col, bays, open = []) {
  const group = new THREE.Group(), bikes = [], pads = [];
  group.name = "bikes";
  group.userData = { stats: { bikes: 0, stands: 0 }, spots: [], update() {} };
  if (!ON) return group;
  const h = (x, z) => terrain.heightAt(x, z);
  const add = (x, z, nx, nz, lift) => { // nose towards (nx, nz)
    const k = bikes.length * 5 + 17, yaw = Math.atan2(nx, nz) + (hash(k) - 0.5) * 0.16;
    if (hash(k + 1) < 0.2) return void bikes.push(null); // an empty place
    x += nx * (hash(k + 2) - 0.5) * 0.2; z += nz * (hash(k + 2) - 0.5) * 0.2;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), y = (h(x + fx * 0.6, z + fz * 0.6) + h(x - fx * 0.6, z - fz * 0.6)) / 2 + lift;
    const pitch = -Math.atan2(h(x + fx * 0.6, z + fz * 0.6) - h(x - fx * 0.6, z - fz * 0.6), 1.2);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, -0.13, "YXZ")).setPosition(x, y, z); // on its side stand
    const c = new THREE.Color(PAINT[Math.floor(hash(k + 3) * PAINT.length)]);
    bikes.push({ x, y, z, m, flat: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, "YXZ")).setPosition(x, y, z), rgb: [c.r, c.g, c.b] });
    for (const o of [-0.45, 0.45]) col.addCircle({ x: x + fx * o, z: z + fz * o, r: 0.26 });
  };

  for (const b of bays) for (const o of [-1, 0, 1]) add(b.cx + b.nx * (b.hl - 1.2) - b.nz * o * GAP, b.cz + b.nz * (b.hl - 1.2) + b.nx * o * GAP, b.nx, b.nz, 0.03);

  // stands along the walls: level ground beside a road, clear of everything else
  const roads = groundRoads(world), walks = new RoadGrid(world.paths.filter((p) => !p.b && !p.u));
  const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
  const stands = [];
  for (const [bi, b] of world.buildings.entries()) {
    if (stands.length >= MAX_ROWS) break;
    const [x0, z0, x1, z1] = bbox(b.p);
    if (!b.n || Math.max(x1 - x0, z1 - z0) < 14 || !inCampus((x0 + x1) / 2, (z0 + z1) / 2) || /masjid|surau|dewan tunku/i.test(b.n)) continue;
    let best = null;
    for (let i = 0; i < b.p.length; i++) {
      const [ax, az] = b.p[i], [bx, bz] = b.p[(i + 1) % b.p.length], l = Math.hypot(bx - ax, bz - az);
      if (l < 8) continue;
      const tx = (bx - ax) / l, tz = (bz - az) / l;
      let nx = tz, nz = -tx;
      if (pointInRing((ax + bx) / 2 + nx * 0.5, (az + bz) / 2 + nz * 0.5, b.p)) { nx = -nx; nz = -nz; }
      for (const f of [0.22, 0.78]) {
        const n = Math.min(8, Math.floor((l * 0.4) / GAP)), half = (n * GAP) / 2 + 0.15;
        if (n < 5) continue;
        const cx = ax + tx * l * f + nx * 2.2, cz = az + tz * l * f + nz * 2.2;
        const at = (a, d) => [cx + tx * a + nx * d, cz + tz * a + nz * d];
        const pts = [-1, -0.5, 0, 0.5, 1].flatMap((a) => [-1.05, 0, 1.05].map((d) => at(a * half, d)));
        if (pts.some(([x, z]) => roads.on(x, z, null, 0.5) || walks.on(x, z, null, 0.6) || col.solidAt(x, z, 0.35) || open.some((t) => t(x, z)) || world.water.some((w) => pointInRing(x, z, w.p)))) continue;
        const ys = pts.map(([x, z]) => h(x, z));
        if (Math.max(...ys) - Math.min(...ys) > 0.35) continue;
        // a road within reach, or nobody could ride here
        let reach = 0;
        for (let d = 2; d < 13 && !reach; d++) for (const a of [-4, 0, 4]) if (roads.on(...at(a, d), null, 0)) { reach = d; break; }
        if (!reach || (best && best.reach <= reach)) continue;
        best = { reach, cx, cz, tx, tz, nx, nz, n, half };
      }
    }
    if (best && !stands.some((s) => Math.hypot(s.cx - best.cx, s.cz - best.cz) < 25)) stands.push({ ...best, bi });
  }
  for (const s of stands) {
    for (let i = 0; i < s.n; i++) { const a = (i - (s.n - 1) / 2) * GAP; add(s.cx + s.tx * a, s.cz + s.tz * a, -s.nx, -s.nz, 0.05); }
    pads.push(s);
    group.userData.spots.push([s.cx, s.cz, s.half + 0.9]);
  }

  // concrete pads, draped on the ground
  if (pads.length) {
    const pos = [], idx = [];
    for (const s of pads) {
      const o = pos.length / 3, N = 6;
      for (let i = 0; i <= N; i++) for (const d of [-1.1, 0, 1.1]) { const a = (i / N - 0.5) * 2 * s.half, x = s.cx + s.tx * a + s.nx * d, z = s.cz + s.tz * a + s.nz * d; pos.push(x, h(x, z) + 0.05, z); }
      for (let i = 0; i < N; i++) for (const j of [0, 1]) { const a = o + i * 3 + j; idx.push(...(s.tz * s.nx - s.tx * s.nz > 0 ? [a, a + 3, a + 1, a + 1, a + 3, a + 4] : [a, a + 1, a + 3, a + 1, a + 4, a + 3])); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8f8c85, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 }));
    m.receiveShadow = true;
    m.name = "bike-pads";
    group.add(m);
  }

  const list = bikes.filter(Boolean);
  if (!list.length) return group;
  const mesh = (geo, mat, name) => {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    m.frustumCulled = false; m.count = 0; m.name = name; m.visible = false;
    group.add(m);
    return m;
  };
  const kinds = [true, false].map((fine) => { const { geo, carc } = carInstances(parkedBike(fine), list.length, ["position", "normal", "bk"]); const m = mesh(geo, bikeMaterial(), "parked-bikes"); m.castShadow = !LOW; m.receiveShadow = true; return { m, carc }; });
  const shade = mesh(contactPlane(0.55, 1.5), contactMaterial(), "bike-shade");
  shade.renderOrder = 1;
  const last = new THREE.Vector3(Infinity, 0, 0);
  group.userData.update = (cam) => {
    if (last.distanceTo(cam) < STEP) return;
    last.copy(cam);
    for (const m of [kinds[0].m, kinds[1].m, shade]) m.count = 0;
    for (const o of list) {
      const d = Math.hypot(o.x - cam.x, o.y - cam.y, o.z - cam.z);
      if (d > SEEN) continue;
      const { m, carc } = kinds[d < NEAR ? 0 : 1];
      carc.setXYZW(m.count, ...o.rgb, -1);
      m.setMatrixAt(m.count++, o.m);
      if (d < 60) shade.setMatrixAt(shade.count++, o.flat);
    }
    for (const { m, carc } of kinds) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = carc.needsUpdate = true; }
    shade.visible = shade.count > 0;
    shade.instanceMatrix.needsUpdate = true;
  };
  group.userData.bikes = list;
  group.userData.stands = stands;
  group.userData.stats = { bikes: list.length, stands: stands.length, bays: bays.length };
  return group;
}
