// Students walking around campus: they follow footpaths and road verges (crossing
// now and then), stand chatting in small groups, wait at bus stops and board the
// bus, greet you when you walk up to them, and jump out of the way of riders.
//
// Rendering: see people.js. Each student is a look (clothes) and a pose, bent on the GPU.
import * as THREE from "three/webgpu";
import { QUALITY } from "../config.js";
import { Graph, Route, SpawnGrid } from "../world/roadgraph.js";
import { pointInRing } from "../world/geo.js";
import { footLift, groundRoads } from "../world/roadgrid.js";
import { Traffic } from "./traffic.js";
import { People, randomLook } from "./people.js";

export const PED_COUNT = QUALITY === "low" ? 16 : 36;
const RANGE = QUALITY === "low" ? 95 : 130;

const GREET = [
  "Assalamualaikum!", "Assalamualaikum, apa khabar?", "Assalamualaikum! Nak ke mana tu?", "Hai! Selamat datang ke UM.",
  "Jom datang Quran Story Night!", "Semoga dipermudahkan urusan hari ni.", "Kelas tadi penat betul…", "Jangan lupa minum air!",
  "Bas UM berhenti di setiap hentian — tunggu je kat situ.", "Assalamualaikum! Jumpa lagi.",
];
const DODGE = ["Opocot!", "Hati-hati!", "Perlahan sikit!", "Fuh, nasib sempat!"];

// Ikhtilat: a student of the other sex keeps a polite distance, steps back with a
// hand on the chest and says one of these (each heard once before any repeats).
const MODEST = {
  // a sister answering a brother
  f: [
    "Maaf ye, saya jaga jarak sikit. Kita sama-sama jaga ikhtilat.",
    "Waalaikumussalam. Maaf, tak dapat berbual lama — jaga batas, ya.",
    "Eh, dekat sangat tu. Jarak sedepa pun dah cukup, terima kasih!",
    "Kalau nak tanya arah, abang-abang kat sana boleh tolong. Maaf ye.",
    "Saya tunduk pandangan dulu ya. An-Nur ayat 31 — ingat sama-sama.",
    "Batas tu tanda hormat, bukan sombong. Saya minta diri dulu ye.",
    "Terima kasih sebab faham. Jaga ikhtilat, jaga keberkatan.",
    "Kalau urusan penting, cakap je dari situ. Kalau tak, saya gerak dulu.",
    "Maaf ye, saya tengah tunggu kawan. Assalamualaikum.",
    "Semoga Allah jaga hati kita. Maaf, saya undur sikit.",
  ],
  // a brother answering a sister
  m: [
    "Oh, maaf. Silakan lalu dulu.",
    "Waalaikumussalam. Maaf, saya jaga jarak sikit ye.",
    "Kalau perlukan bantuan, kakak-kakak kat sana boleh tolong. Maaf ye.",
    "Saya tunduk pandangan dulu — An-Nur ayat 30, untuk kami lelaki dulu sebenarnya.",
    "Maaf, kita jaga ikhtilat. Semoga urusan dipermudahkan!",
    "Eh, saya undur sikit. Hormat tu adab, kan?",
    "Silakan, silakan. Saya tak nak halang laluan.",
    "Jaga batas, jaga hati. Assalamualaikum!",
    "Maaf ye, saya minta diri dulu. Jumpa di program Re:Quran!",
  ],
};

const rnd = Math.random, pick = (a) => a[Math.floor(rnd() * a.length)];

export class Crowd {
  constructor(world, col, scene, busLine) {
    this.col = col;
    this.bus = busLine;
    this.g = buildWalkGraph(world, col);
    this.roads = groundRoads(world);
    const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
    this.inCampus = inCampus;
    this.spawns = new SpawnGrid(this.g, 9, 32);
    this.people = new People(scene, PED_COUNT);
    this.time = 0;
    this.peds = [];
    for (let i = 0; i < PED_COUNT; i++) this.peds.push({ id: i, active: false, kind: "ped" });
    this.uid = 0;
    this.on = { greet: () => {}, say: () => {}, modest: () => {} };
    this.started = false;
    this.waitT = 0;
    this.phrase = () => pick(GREET);
    this.modestBag = { f: [], m: [] };
  }

  modestPhrase(p) {
    const bag = this.modestBag[p.female ? "f" : "m"];
    if (!bag.length) bag.push(...MODEST[p.female ? "f" : "m"].slice().sort(() => rnd() - 0.5));
    return bag.pop();
  }

  lane(p) {
    return (e) => (e.way.road ? p.side * (e.w / 2 + 0.55) : p.side * 0.35);
  }

  dress(p, female = rnd() < 0.55) {
    p.female = female;
    p.uid = ++this.uid;
    p.talk = false;
    p.look = randomLook(female);
    p.lift = undefined;
    p.speedBase = (p.female ? 1.1 : 1.2) + rnd() * 0.35; // an unhurried campus stroll, 1.1–1.55 m/s
    p.phase = rnd() * 6;
    p.greetT = 0;
    p.noticeT = 0;
    p.say = null;
  }

  // place a pedestrian walking from a graph sample
  startWalk(p, s, x, z) {
    p.side = rnd() < 0.5 ? 1 : -1;
    p.route = new Route(this.g, rnd() < 0.5 || !s.e.rev ? s.e : s.e.rev, rnd() < 0.5 || !s.e.rev ? s.s : s.e.len - s.s, (last) => this.g.next(last, rnd));
    const [px, pz, dx, dz] = p.route.ahead(0, this.lane(p));
    Object.assign(p, { x: x ?? px, z: z ?? pz, yaw: Math.atan2(dx, dz), state: "walk", speed: 0, t: 0, vis: 0, stuck: 0, face: undefined, active: true });
    this.watch(p);
    p.y = this.col.groundAt(p.x, p.z);
  }

  spawn(p, focus, cam, first) {
    const s = this.spawns.pick(focus.x, focus.z, first ? 6 : 45, RANGE * 0.9, (q) => this.inCampus(q.x, q.z) && (first || !Traffic.seen(cam, q.x, q.z, RANGE * 1.6)));
    if (!s) { p.active = false; return; }
    this.dress(p);
    this.startWalk(p, s);
    // some stand chatting in small groups by the path (brothers with brothers, sisters with sisters)
    const spot = rnd() < 0.22 && this.chatSpot(p);
    if (spot) {
      const mates = this.peds.filter((o) => !o.active && o !== p).slice(0, rnd() < 0.5 ? 1 : 2);
      const group = [p, ...mates], [cx, cz] = spot, dur = 15 + rnd() * 25;
      group.forEach((m, i) => {
        if (m !== p) { this.dress(m, p.female); this.startWalk(m, s); }
        const a = (i / group.length) * Math.PI * 2 + rnd();
        m.x = cx + Math.cos(a) * 0.75; m.z = cz + Math.sin(a) * 0.75;
        m.yaw = Math.atan2(cx - m.x, cz - m.z);
        m.y = this.col.groundAt(m.x, m.z);
        m.state = "idle"; m.t = dur + i; m.talk = true;
      });
    }
  }

  // room for a small group beside a walker: clear of every road, wall and drop, or null
  chatSpot(p) {
    const [x, z, dx, dz] = p.route.ahead(0, this.lane(p));
    for (const off of [0.4, 1.4, 2.4]) {
      const cx = x + dz * off * p.side, cz = z - dx * off * p.side, y = this.col.groundAt(cx, cz);
      if (this.roads.on(cx, cz, null, 1.2) || !this.inCampus(cx, cz)) continue;
      if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([i, j]) => !this.col.solidAt(cx + i, cz + j) && Math.abs(this.col.groundAt(cx + i, cz + j) - y) < 0.4)) return [cx, cz];
    }
    return null;
  }

  obstacles(out) {
    for (const p of this.peds) if (p.active && p.state !== "gone") out.push({ x: p.x, y: p.y, z: p.z, r: 0.35, fx: Math.sin(p.yaw), fz: Math.cos(p.yaw), speed: p.speed, kind: "ped", owner: p });
    return out;
  }

  // circles the walking player bumps into
  colliders(out, focus) {
    for (const p of this.peds) if (p.active && Math.abs(p.x - focus.x) < 15 && Math.abs(p.z - focus.z) < 15) out.push({ x: p.x, y: p.y, z: p.z, r: 0.3, owner: p });
  }

  // a bus pulled in: waiters get on, a few passengers get off
  busArrived(bus, stop) {
    const [dx, dz] = this.bus.door(bus);
    for (const p of this.peds) if (p.active && p.stop === stop && p.state === "wait") { p.state = "board"; p.tx = dx; p.tz = dz; p.t = 6; }
    if (!this.focus || Math.hypot(stop.wx - this.focus.x, stop.wz - this.focus.z) > RANGE * 0.8) return;
    const n = Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      const p = this.peds.find((o) => !o.active);
      if (!p) break;
      const s = this.g.nearest(dx, dz);
      if (!s || s.d > 25) break;
      this.dress(p);
      this.startWalk(p, s, dx - Math.cos(bus.yaw) * i * 0.6, dz + Math.sin(bus.yaw) * i * 0.6);
      p.state = "idle"; p.t = 0.6 + i * 0.9; p.talk = false; // step off, then walk
    }
  }

  keepWaiters(focus, cam) {
    const near = this.bus?.nearestStop(focus.x, focus.z);
    if (!near || near.d > 90) return;
    const st = near.stop, want = 1 + (st.i % 3);
    if (Traffic.seen(cam, st.wx, st.wz, 120)) return; // never pop up in view
    const have = this.peds.filter((p) => p.active && p.stop === st && (p.state === "wait" || p.state === "board")).length;
    if (have >= want || this.bus.buses.some((b) => b.state === "dwell" && b.next === st.i)) return;
    const p = this.peds.find((o) => !o.active) || this.peds.find((o) => o.active && o.state === "walk" && Math.hypot(o.x - focus.x, o.z - focus.z) > 60 && !Traffic.seen(cam, o.x, o.z, 120));
    if (!p) return;
    const s = this.g.nearest(st.wx, st.wz);
    if (!s) return;
    this.dress(p);
    this.startWalk(p, s);
    const along = (have - (want - 1) / 2) * 0.9;
    p.x = st.wx + st.dir[0] * along; p.z = st.wz + st.dir[1] * along;
    p.y = this.col.groundAt(p.x, p.z);
    p.yaw = Math.atan2(-st.dir[1], st.dir[0]) + (rnd() - 0.5) * 0.6; // face the road
    p.state = "wait"; p.stop = st; p.talk = false;
  }

  update(dt, { focus, cam, onFoot, rider, female = false }) {
    if (this.focus && dt > 0) { this.fvx = (focus.x - this.fx0) / dt; this.fvz = (focus.z - this.fz0) / dt; }
    this.fx0 = focus.x; this.fz0 = focus.z;
    this.focus = focus;
    this.cam = cam;
    if (!this.started) { this.started = true; for (const p of this.peds) if (!p.active) this.spawn(p, focus, cam, true); }
    if ((this.waitT -= dt) <= 0) { this.waitT = 1; this.keepWaiters(focus, cam); }
    for (const p of this.peds) {
      if (!p.active) { if (rnd() < dt * 1.5) this.spawn(p, focus, cam, false); continue; }
      const d = Math.hypot(p.x - focus.x, p.z - focus.z);
      if (p.state !== "wait" && ((d > RANGE && !Traffic.seen(cam, p.x, p.z, RANGE * 1.6)) || d > RANGE * 1.5)) { p.stop = null; this.spawn(p, focus, cam, false); continue; }
      if (p.state === "wait" && d > 160) { p.active = false; p.stop = null; continue; }
      p.greetT -= dt;
      p.noticeT -= dt;
      this.react(p, focus, d, onFoot, rider, female);
      this.step(p, dt);
    }
    this.time += dt;
    this.render();
  }

  render() {
    const P = this.people, a = {};
    P.begin();
    for (const p of this.peds) {
      if (!p.active) continue;
      const up = footLift(p.x, p.z, p.y);
      p.lift = p.lift === undefined ? up : p.lift + (up - p.lift) * 0.25;
      a.phase = p.phase; a.swing = p.swing || 0; a.t = this.time; a.seed = p.uid * 1.37;
      // people waiting alone may look at their phone
      a.mode = p.state === "greet" || p.state === "modest" ? p.state : a.swing > 0.25 ? "" : p.talk ? "talk" : p.state === "wait" && p.uid % 3 === 0 ? "phone" : "";
      P.put(p.look, p.x, p.y + p.lift, p.z, p.yaw, a, this.lamp ? this.lamp(p.x, p.z) : 0);
    }
    P.end();
  }

  // greetings, ikhtilat and dodging
  react(p, focus, d, onFoot, rider, female) {
    if (rider && rider.speed > 3 && p.state !== "dodge" && p.state !== "board") {
      const dx = p.x - rider.x, dz = p.z - rider.z, along = dx * rider.fx + dz * rider.fz, lat = dx * rider.fz - dz * rider.fx;
      if (along > 0 && along < 3 + rider.speed * 0.5 && Math.abs(lat) < 1.6) {
        const s = lat >= 0 ? 1 : -1; // jump away from the vehicle's path
        p.state = "dodge"; p.t = 0.7; p.dx = rider.fz * s; p.dz = -rider.fx * s;
        p.face = Math.atan2(p.dx, p.dz);
        if (rnd() < 0.6) this.on.say(p, pick(DODGE));
        return;
      }
    }
    // a student of your own sex sees you coming, stops and waits for your salam
    if (onFoot && d < 5 && d > 2.8 && p.female === female && p.greetT <= 0 && p.noticeT <= 0 && p.state === "walk") {
      const vx = this.fvx || 0, vz = this.fvz || 0, v = Math.hypot(vx, vz);
      if (v > 0.8 && ((p.x - focus.x) * vx + (p.z - focus.z) * vz) / (v * d) > 0.6) {
        p.noticeT = 12;
        p.state = "idle"; p.t = 2.5; p.talk = false;
        p.face = Math.atan2(focus.x - p.x, focus.z - p.z);
        return;
      }
    }
    if (onFoot && d < 2.8 && p.greetT <= 0 && (p.state === "walk" || p.state === "idle" || p.state === "wait")) {
      p.prev = { state: p.state, t: p.t, yaw: p.yaw };
      p.greetT = 45;
      if (p.female !== female) {
        // other sex: step back, half turn away with a hand on the chest
        const ax = p.x - focus.x, az = p.z - focus.z, l = Math.hypot(ax, az) || 1;
        p.state = "modest"; p.t = 2.8; p.dx = ax / l; p.dz = az / l;
        p.face = Math.atan2(-p.dx, -p.dz) + (rnd() < 0.5 ? 1 : -1) * 0.8;
        this.on.say(p, this.modestPhrase(p));
        this.on.modest(p);
        return;
      }
      p.state = "greet"; p.t = 2.6;
      p.face = Math.atan2(focus.x - p.x, focus.z - p.z);
      this.on.say(p, this.phrase(p));
      this.on.greet(p);
    }
  }

  seen(p) { return !this.cam || Traffic.seen(this.cam, p.x, p.z, 120); }

  // start a new headway check from where the walker stands now
  watch(p) { p.wx = p.x; p.wz = p.z; p.watchT = 0; }

  // walk back the way they came, from the same spot
  turnBack(p) {
    const r = p.route, e = r.edge;
    p.route = new Route(this.g, e.rev || e, e.rev ? e.len - r.s : r.s, (last) => this.g.next(last, rnd));
  }

  step(p, dt) {
    let moving = 0;
    switch (p.state) {
      case "walk": {
        const r = p.route, lane = this.lane(p);
        const [lx, lz, ldx, ldz] = r.ahead(0, lane);
        const lag = Math.hypot(lx - p.x, lz - p.z);
        const [tx, tz] = r.ahead(1.3, lane);
        let want = Math.atan2(tx - p.x, tz - p.z) - p.yaw;
        want = Math.atan2(Math.sin(want), Math.cos(want));
        p.yaw += THREE.MathUtils.clamp(want * 6 * dt, -5 * dt, 5 * dt);
        // slow right down to turn when the way on is behind, instead of circling round it
        const pace = p.speedBase * Math.max(0.15, Math.cos(Math.min(Math.abs(want), Math.PI / 2)));
        p.speed += (pace - p.speed) * Math.min(1, dt * 4);
        const bx = p.x, bz = p.z;
        p.x += Math.sin(p.yaw) * p.speed * dt;
        p.z += Math.cos(p.yaw) * p.speed * dt;
        const pos = { x: p.x, z: p.z };
        this.col.resolve(pos, 0.3, p.y, p);
        p.x = pos.x; p.z = pos.z;
        // the route only moves on while its walker keeps up, so a blocked walker
        // can't be left behind treading on the spot
        const ahead = (p.x - lx) * ldx + (p.z - lz) * ldz; // > 0: cut a corner and got in front
        const ds = (lag < 1.5 ? p.speed * dt : 0) + Math.max(0, ahead);
        if (ds > 0 && r.advance(ds) && rnd() < 0.15) p.side = -p.side; // cross over now and then
        // stuck (wall, fence, tight corner): measured as real headway, not steps taken
        if ((p.watchT += dt) > 1.5) {
          if (Math.hypot(p.x - p.wx, p.z - p.wz) < p.speedBase * 0.4) {
            if (++p.stuck === 1) this.turnBack(p);
            else if (!this.seen(p)) { r.advance(3); const [sx, sz] = r.ahead(0, lane); p.x = sx; p.z = sz; p.stuck = 0; }
            else { this.turnBack(p); p.stuck = 1; } // in view: keep trying to walk out
          } else p.stuck = 0;
          this.watch(p);
        }
        if (lag > 6 && !this.seen(p)) { p.x = lx; p.z = lz; } // knocked far off, fixed out of sight
        // legs follow real headway, never faster than a stride (collision nudges aren't steps)
        moving = Math.min(Math.hypot(p.x - bx, p.z - bz) / Math.max(dt, 1e-3), p.speedBase * 1.1);
        break;
      }
      case "idle":
      case "wait":
        p.speed = 0;
        if (p.state === "idle" && (p.t -= dt) <= 0) { p.state = "walk"; p.talk = false; p.t = 0; }
        break;
      case "greet":
        p.speed = 0;
        if ((p.t -= dt) <= 0) {
          const prev = p.prev || { state: "walk", t: 0 };
          p.state = prev.state; p.t = prev.t;
        }
        break;
      case "dodge": {
        const v = 3.4 * (p.t / 0.7); // quick first step, then slowing: about 1.2 m aside
        const pos = { x: p.x + p.dx * v * dt, z: p.z + p.dz * v * dt };
        this.col.resolve(pos, 0.3, p.y, p);
        moving = Math.hypot(pos.x - p.x, pos.z - p.z) / Math.max(dt, 1e-3);
        p.x = pos.x; p.z = pos.z;
        if ((p.t -= dt) <= 0) { p.state = "idle"; p.t = 1.2; p.talk = false; }
        break;
      }
      case "modest": {
        p.speed = 0;
        if (p.t > 2.3) { // a short step back first
          const pos = { x: p.x + p.dx * 1.1 * dt, z: p.z + p.dz * 1.1 * dt };
          this.col.resolve(pos, 0.3, p.y, p);
          p.x = pos.x; p.z = pos.z;
          moving = 1.1;
        }
        if ((p.t -= dt) <= 0) {
          const prev = p.prev || { state: "walk", t: 0 };
          p.state = prev.state; p.t = prev.t;
          if (p.state === "wait") p.face = prev.yaw;
        }
        break;
      }
      case "board": {
        const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz);
        p.face = Math.atan2(dx, dz);
        p.speed = 1.4;
        if (d > 0.4) { p.x += (dx / d) * p.speed * dt; p.z += (dz / d) * p.speed * dt; moving = p.speed; }
        if (d < 0.6 || (p.t -= dt) <= 0) { p.active = false; p.stop = null; }
        break;
      }
    }
    if (p.state !== "walk") this.watch(p);
    const gy = this.col.groundAt(p.x, p.z, p.y + 0.6);
    p.y += (gy - p.y) * Math.min(1, dt * 14);
    // legs keep pace with the ground really covered (smoothed)
    p.vis += (moving - p.vis) * Math.min(1, dt * 8);
    moving = p.vis;
    p.phase += dt * moving * 4.2;
    p.swing = Math.min(1, moving / 1.3);
    // standing states turn to face someone smoothly rather than snapping round
    if (p.state !== "walk" && p.face !== undefined) {
      const dy = Math.atan2(Math.sin(p.face - p.yaw), Math.cos(p.face - p.yaw));
      p.yaw += THREE.MathUtils.clamp(dy * 8 * dt, -7 * dt, 7 * dt);
    }
  }
}

// Walkable graph: footpaths that stay outdoors, plus the verges of ordinary roads
function buildWalkGraph(world, col) {
  const ways = [];
  for (const w of world.paths) {
    if (w.u) continue;
    let bad = 0, n = 0;
    for (let i = 1; i < w.p.length; i++) {
      const [ax, az] = w.p[i - 1], [bx, bz] = w.p[i], len = Math.hypot(bx - ax, bz - az);
      for (let s = 0; s < len; s += 3) { n++; if (col.solidAt(ax + ((bx - ax) * s) / len, az + ((bz - az) * s) / len)) bad++; }
    }
    if (bad > Math.max(1, n * 0.05)) continue;
    ways.push(w);
  }
  for (const r of world.roads) {
    if (r.elevated || r.u || /^(motorway|trunk)/.test(r.k)) continue;
    ways.push({ ...r, road: true });
  }
  return new Graph(ways, { twoWay: true });
}
