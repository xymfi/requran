// The campus bus line: yellow UM buses that drive one loop over the OSM bus stops,
// pull in at every stop for a few seconds and can be boarded (F) as a passenger.
// Shelters stand at each stop. Route planning lives in busplan.js.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { QUALITY } from "../config.js";
import { Route } from "../world/roadgraph.js";
import { Vehicle } from "../player/vehicles.js";
import { laneOf, gapAhead } from "./traffic.js";

const DWELL = 8, CRUISE = 8.5, DECEL = 2.2;

export class BusLine {
  constructor(graph, plan, terrain, col, scene) {
    this.g = graph;
    this.col = col;
    this.plan = plan;
    this.stops = plan.stops;
    this.loop = plan.loop;
    this.L = plan.length;
    this.cum = [0];
    for (const e of this.loop) this.cum.push(this.cum.at(-1) + e.len);
    this.stops.forEach((s, i) => {
      s.i = i;
      s.D = this.cum[s.li] + s.s - 2.8; // where the bus centre halts along the loop (door level with the shelter)
      const [x, z, dx, dz] = graph.at(s.e, s.s);
      const lane = laneOf(s.e);
      s.x = x + dz * lane; s.z = z - dx * lane; // where the bus stops
      s.kerb = s.e.w / 2 + 1.9;
      s.wx = x + dz * s.kerb; s.wz = z - dx * s.kerb; // where people wait
      s.dir = [dx, dz];
      s.name = s.n || (s.e.n ? `Hentian ${s.e.n}` : "Hentian bas"); // unnamed OSM stops take the road name
    });
    this.group = new THREE.Group();
    this.group.name = "bus-line";
    this.group.add(buildShelters(this.stops, terrain, col));
    scene.add(this.group);

    const count = Math.min(this.stops.length, QUALITY === "low" ? 2 : 3);
    this.buses = [];
    for (let b = 0; b < count; b++) {
      const k = Math.floor((b * this.stops.length) / count), st = this.stops[k];
      const v = new Vehicle("bus", b % 2 ? "ebus" : "um");
      scene.add(v.object);
      const bus = { kind: "bus", v, li: st.li, next: k, state: "dwell", dwell: 2 + b * 2.5, speed: 0, x: 0, z: 0, y: 0, yaw: 0, pitch: 0, stuckT: 0, ghostT: 0, id: b };
      let ni = st.li + 1;
      bus.route = new Route(graph, this.loop[st.li], Math.max(0, st.s - 2.8), () => this.loop[ni++ % this.loop.length]);
      const [x, z, dx, dz] = bus.route.ahead(0, laneOf);
      Object.assign(bus, { x, z, y: col.groundAt(x, z), yaw: Math.atan2(dx, dz) });
      this.sync(bus, 0);
      this.buses.push(bus);
    }
    this.on = { arrive: () => {}, depart: () => {} };
  }

  pos(bus) { return this.cum[bus.li] + bus.route.s; }
  distTo(bus, stop) { return (((stop.D - this.pos(bus)) % this.L) + this.L) % this.L; }
  nextStop(bus) { return this.stops[bus.next]; }

  obstacles(out) {
    for (const b of this.buses) {
      const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
      for (const k of [-3.4, 0, 3.4]) out.push({ x: b.x + fx * k, y: b.y, z: b.z + fz * k, r: 1.35, fx, fz, speed: b.speed, kind: "bus", owner: b });
    }
    return out;
  }

  update(dt, obstacles) {
    for (const bus of this.buses) {
      if (bus.state === "dwell") {
        bus.speed = 0;
        if ((bus.dwell -= dt) <= 0) {
          bus.state = "drive";
          const from = this.stops[bus.next];
          bus.next = (bus.next + 1) % this.stops.length;
          this.on.depart(bus, from);
        }
        this.sync(bus, dt);
        continue;
      }
      this.drive(bus, dt, obstacles);
    }
  }

  drive(bus, dt, obstacles) {
    const r = bus.route;
    bus.ghostT -= dt;
    const look = 5 + bus.speed * 0.5;
    const [tx, tz] = r.ahead(look, laneOf);
    let want = Math.atan2(tx - bus.x, tz - bus.z) - bus.yaw;
    want = Math.atan2(Math.sin(want), Math.cos(want));
    bus.yaw += THREE.MathUtils.clamp(want * 3 * dt, -1.4 * dt, 1.4 * dt);

    const a0 = r.ahead(0), a1 = r.ahead(16);
    const turn = 1 - (a0[2] * a1[2] + a0[3] * a1[3]);
    let target = Math.max(2.8, CRUISE * (1 - turn * 0.95));
    // pull in at the next stop
    const stop = this.stops[bus.next];
    let d = this.distTo(bus, stop);
    if (d > this.L - 4) d = 0; // overshot by a hair
    target = Math.min(target, Math.sqrt(2 * DECEL * Math.max(0, d - 0.3)));
    // queue behind traffic
    const [cx, cz] = r.ahead(9, laneOf), ex = cx - bus.x, ez = cz - bus.z, el = Math.hypot(ex, ez) || 1;
    const ghost = bus.ghostT > 0;
    const { gap, who } = gapAhead(bus, bus.x, bus.z, ex / el, ez / el, 1.25, 16 + bus.speed * 1.6, obstacles, ghost ? (o) => o.kind === "car" : null);
    if (who) target = Math.min(target, Math.max(0, (gap - 5 - 2.5) * 1.0));
    if (who && bus.speed < 0.3) { if ((bus.stuckT += dt) > 9) { bus.ghostT = 3; bus.stuckT = 0; } } else bus.stuckT = 0;
    if (target > bus.speed) bus.speed = Math.min(target, bus.speed + 1.6 * dt);
    else bus.speed -= Math.min(bus.speed - target, 6 * dt);

    const fx = Math.sin(bus.yaw), fz = Math.cos(bus.yaw);
    bus.x += fx * bus.speed * dt;
    bus.z += fz * bus.speed * dt;
    bus.li = (bus.li + r.advance(bus.speed * dt)) % this.loop.length;
    const [px, pz] = r.ahead(0, laneOf);
    if (Math.hypot(px - bus.x, pz - bus.z) > 7) { bus.x = px; bus.z = pz; }

    if (d < 0.9 && bus.speed < 0.9) {
      bus.state = "dwell";
      bus.dwell = DWELL;
      bus.speed = 0;
      this.on.arrive(bus, stop);
    }
    this.sync(bus, dt);
  }

  sync(bus, dt) {
    const v = bus.v, fx = Math.sin(bus.yaw), fz = Math.cos(bus.yaw);
    const y = this.col.groundAt(bus.x, bus.z, bus.y + 1);
    bus.y += (y - bus.y) * Math.min(1, dt * 10 || 1);
    const hf = this.col.groundAt(bus.x + fx * 3.1, bus.z + fz * 3.1, bus.y + 1), hb = this.col.groundAt(bus.x - fx * 3.1, bus.z - fz * 3.1, bus.y + 1);
    v.pitch += (-Math.atan2(hf - hb, 6.2) - v.pitch) * Math.min(1, dt * 6 || 1);
    v.pos.set(bus.x, bus.y, bus.z);
    v.yaw = bus.yaw;
    v.speed = bus.speed;
    for (const w of v.wheels) w.rotation.x += (bus.speed / 0.5) * dt;
    v.sync();
  }

  // the bus door (left side, towards the front) in world space
  door(bus) {
    const fx = Math.sin(bus.yaw), fz = Math.cos(bus.yaw);
    return [bus.x + fz * 2.0 + fx * 2.8, bus.z - fx * 2.0 + fz * 2.8];
  }

  nearestStop(x, z) {
    let best = null;
    for (const s of this.stops) {
      const d = Math.hypot(s.wx - x, s.wz - z);
      if (!best || d < best.d) best = { stop: s, d };
    }
    return best;
  }

  // seconds until the next bus reaches this stop (rough)
  eta(stop) {
    let best = Infinity;
    for (const b of this.buses) {
      if (b.state === "dwell" && this.stops[b.next] === stop) return 0;
      const d = this.distTo(b, stop);
      const between = this.stops.filter((s) => s !== stop && ((((s.D - this.pos(b)) % this.L) + this.L) % this.L) < d).length;
      best = Math.min(best, d / (CRUISE * 0.75) + between * DWELL + (b.state === "dwell" ? b.dwell : 0));
    }
    return best;
  }

  // dwelling bus whose door (or whose stop's shelter) is within reach of (x, z)
  boardable(x, z, reach = 5) {
    for (const b of this.buses) {
      if (b.state !== "dwell") continue;
      const [dx, dz] = this.door(b), s = this.stops[b.next];
      if (Math.hypot(dx - x, dz - z) < reach || Math.hypot(s.wx - x, s.wz - z) < reach + 1) return b;
    }
    return null;
  }
}

// ---------- shelters ----------
function buildShelters(stops, terrain, col) {
  const parts = [];
  const box = (w, h, d, x, y, z, rot, rgb, tilt = 0) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.deleteAttribute("uv");
    if (tilt) g.rotateX(tilt);
    g.translate(x, y, z);
    g.rotateY(rot.a);
    g.translate(rot.x, rot.y, rot.z);
    const n = g.attributes.position.count, c = new Float32Array(n * 3);
    const col3 = new THREE.Color(rgb);
    for (let i = 0; i < n; i++) c.set([col3.r, col3.g, col3.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    parts.push(g);
  };
  for (const s of stops) {
    // shelter faces the road: local +z = towards the road, local +x = along the road
    let off = s.kerb;
    let cx = s.wx, cz = s.wz;
    if (col.solidAt(cx, cz, 1.2)) { off = s.e.w / 2 + 1.1; const [x, z] = [s.x - s.dir[1] * laneOf(s.e), s.z + s.dir[0] * laneOf(s.e)]; cx = x + s.dir[1] * off; cz = z - s.dir[0] * off; }
    s.wx = cx; s.wz = cz;
    const y = terrain.heightAt(cx, cz);
    const rot = { a: Math.atan2(-s.dir[1], s.dir[0]), x: cx, y, z: cz };
    // rotateY(a) turns local +x to the road direction and local +z towards the road
    // UM shelter (reference/STUDY.md): blue steel posts at the back, yellow diagonal struts holding
    // a cantilevered maroon roof, a blue fascia, a concrete bench and a yellow tactile strip at the kerb
    const steel = 0x2e8bd0, strut = 0xf2b51c, roof = 0x8a2a2a, panel = 0x5b7896, concrete = 0xb8b4ac, timber = 0x8a5a33, white = 0xf4f4f0, tactile = 0xf2c21b;
    box(3.9, 0.1, 2.1, 0, 2.72, 0.15, rot, roof);
    box(3.9, 0.24, 0.06, 0, 2.6, 1.2, rot, steel);
    for (const x of [-1.7, 0, 1.7]) {
      box(0.12, 2.8, 0.12, x, 1.4, -0.8, rot, steel);
      box(0.08, 0.08, 1.76, x, 2.16, -0.05, rot, strut, -0.55);
    }
    box(3.4, 1.35, 0.05, 0, 1.25, -0.86, rot, panel);
    box(2.6, 0.1, 0.42, 0, 0.46, -0.5, rot, concrete);
    for (const x of [-1.1, 1.1]) box(0.14, 0.42, 0.36, x, 0.21, -0.5, rot, concrete);
    box(3.8, 0.04, 0.4, 0, 0.02, 1.15, rot, tactile);
    // stop sign on a timber post by the kerb
    box(0.1, 2.9, 0.1, 2.3, 1.45, 0.9, rot, timber);
    box(0.62, 0.46, 0.05, 2.3, 2.65, 0.9, rot, white);
    box(0.62, 0.12, 0.06, 2.3, 2.82, 0.9, rot, 0x2a5fb0);
    // posts are solid
    const ca = Math.cos(rot.a), sa = Math.sin(rot.a);
    for (const [lx, lz] of [[-1.7, -0.8], [0, -0.8], [1.7, -0.8], [2.3, 0.9], [-0.6, -0.5], [0.6, -0.5]])
      col.addCircle({ x: cx + lx * ca + lz * sa, z: cz - lx * sa + lz * ca, r: lx === -0.6 || lx === 0.6 ? 0.3 : 0.12 });
  }
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }));
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = "bus-shelters";
  return m;
}
