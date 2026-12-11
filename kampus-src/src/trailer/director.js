// Trailer director: plays a scripted sequence of camera shots over the live game
// world (?trailer), with handheld shake, impact hits on the beat, letterbox, grade
// and the text cards from timeline.js. With ?trailer=capture it runs on a virtual
// clock that tools/trailer/capture.mjs steps one sub-frame at a time.
import * as THREE from "three/webgpu";
import { Route } from "../world/roadgraph.js";
import { laneOf } from "../game/traffic.js";
import { DURATION, FPS, SUB, TEXTS, HITS, FADES, S, BEAT } from "./timeline.js";
import reLogo from "./requran-logo.png";
import mklLogo from "./muassis-kl.png";
import "./trailer.css";

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => (x = clamp01(x), x * x * (3 - 2 * x));
const easeOut = (x) => 1 - (1 - clamp01(x)) ** 3;
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// A path along road (or footpath) edges that carries on as straight as it can.
class Rail {
  constructor(graph, x, z, hx, hz, lane = 0) {
    const hl = Math.hypot(hx, hz) || 1;
    hx /= hl; hz /= hl;
    let best = null;
    for (const e of graph.edges) {
      const p = e.pts;
      for (let i = 1; i < p.length; i++) {
        const [ax, az] = p[i - 1], [bx, bz] = p[i], ex = bx - ax, ez = bz - az, l = Math.hypot(ex, ez) || 1e-9;
        if ((ex * hx + ez * hz) / l < 0.5) continue; // runs the wrong way
        const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (l * l)));
        const d = Math.hypot(x - (ax + ex * t), z - (az + ez * t));
        if (!best || d < best.d) best = { e, s: e.cum[i - 1] + l * t, d };
      }
    }
    const straight = (last) => {
      const opts = last.to.out.filter((o) => o !== last.rev);
      if (!opts.length) return last.rev || last.to.out[0];
      return opts.reduce((a, o) => (last.dir[0] * o.dir0[0] + last.dir[1] * o.dir0[1] > last.dir[0] * a.dir0[0] + last.dir[1] * a.dir0[1] ? o : a));
    };
    this.route = new Route(graph, best.e, best.s, straight);
    this.lane = lane;
  }
  advance(ds) { this.route.advance(ds); }
  at(d = 0) { return this.route.ahead(d, this.lane); }
}

export class Trailer {
  constructor(g) {
    Object.assign(this, g);
    this.t = 0;
    this.vt = 0;
    this.fps = FPS * SUB;
    this.duration = DURATION;
    this.focus = new THREE.Vector3();
    this.cur = null;
    this.crowdR = Infinity;
    this.trafficR = Infinity;
    this.bike.object.visible = false;
    this.bus.object.visible = false;
    // let a shot pull the crowd and the traffic in close around its subject
    const near = (spawns, key) => {
      const pick = spawns.pick.bind(spawns);
      spawns.pick = (x, z, r0, r1, ok, rnd) => pick(x, z, Math.min(r0, this[key] * 0.2), Math.min(r1, this[key]), ok, rnd);
    };
    near(this.crowd.spawns, "crowdR");
    near(this.traffic.spawns, "trafficR");
    this.shots = buildShots(this);
    this.shots.forEach((s, i) => (s.t1 = this.shots[i + 1]?.t0 ?? DURATION));
    this.buildOverlay();
  }

  // ---------- clocks ----------
  clock(dt) {
    if (!this.patched) {
      this.patched = true;
      performance.now = () => this.vt;
      Date.now = () => 1797552000000 + this.vt; // 2026-12-18
    }
    this.vt += dt * 1000;
  }
  seek(t) { this.t = t; this.cur = null; }

  // ---------- per frame: returns the world dt (slow motion scales it) ----------
  update(dt) {
    this.t += dt;
    const t = this.t;
    let shot = this.shots[0];
    for (const s of this.shots) if (t >= s.t0) shot = s;
    const fresh = shot !== this.cur;
    if (fresh) this.enter(shot);
    const local = t - shot.t0, u = clamp01(local / (shot.t1 - shot.t0));
    const wdt = dt * (shot.slow ?? 1);
    this.dn.hour = shot.hour + (shot.hourTo != null ? (shot.hourTo - shot.hour) * u : 0);
    this.dn.apply();
    this.renderer.toneMappingExposure = 1.05 + this.dn.night * 0.95;
    if (fresh && local > 0.05) shot.tick?.(local * (shot.slow ?? 1), u); // seeking into the middle of a shot
    shot.tick?.(wdt, u);
    const c = shot.cam(u, local);
    this.place(c, shot.shake ?? 0.3, t);
    const f = shot.focus ? shot.focus() : c.l;
    this.focus.set(f[0], 0, f[2]);
    this.grade(shot.grade || "day");
    return wdt;
  }

  enter(shot) {
    this.cur = shot;
    // reset the cast
    this.dismount();
    this.player.object.visible = false;
    this.bike.object.visible = false;
    this.bus.object.visible = false;
    this.player.setPose("walk");
    this.crowdR = shot.crowdR ?? Infinity;
    this.trafficR = shot.trafficR ?? Infinity;
    this.carta.flag.parent.visible = !!shot.carta;
    // repopulate students and cars around the new camera (they normally only appear out of sight)
    for (const p of this.crowd.peds) { p.active = false; p.stop = null; }
    this.crowd.started = false;
    for (const car of this.traffic.cars) car.active = false;
    this.traffic.started = false;
    shot.enter?.();
    const c = shot.cam(0, 0);
    this.camera.position.set(...c.p);
    this.camera.lookAt(...c.l);
  }

  // ---------- camera ----------
  place(c, shake, t) {
    const cam = this.camera;
    let imp = 0;
    for (const h of HITS) if (t >= h.t && t - h.t < 1.2) imp += h.a * Math.exp(-(t - h.t) * 6);
    cam.position.set(...c.p);
    cam.up.set(0, 1, 0);
    cam.lookAt(...c.l);
    const n = (f, s) => Math.sin(t * f + s);
    const hand = shake * 0.012, kick = imp * 0.022;
    cam.rotateY(hand * (n(1.3, 1) * 0.6 + n(2.9, 2) * 0.3 + n(6.7, 3) * 0.1) + kick * n(37, 4));
    cam.rotateX(hand * (n(1.1, 5) * 0.6 + n(3.7, 6) * 0.3 + n(7.9, 7) * 0.1) + kick * n(43, 8));
    cam.rotateZ((c.roll || 0) + hand * 0.6 * n(0.9, 9) + kick * 0.6 * n(29, 10));
    cam.fov = (c.fov || 50) * (1 - Math.min(0.08, imp * 0.05));
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  }

  // ---------- the cast ----------
  h(x, z) { return this.terrain.heightAt(x, z); }
  g(x, z, y) { return this.col.groundAt(x, z, y); }

  rail(x, z, hx, hz, walk = false) {
    return walk ? new Rail(this.crowd.g, x, z, hx, hz, 0) : new Rail(this.roadGraph, x, z, hx, hz, laneOf);
  }

  // move a vehicle (and its rider) along a rail
  drive(v, rail, speed, dt) {
    rail.advance(speed * dt);
    const [x, z, dx, dz] = rail.at(0);
    const yaw = Math.atan2(dx, dz);
    if (!v._on || dt > 0.3) { v.yaw = yaw; v.lean = 0; v._on = true; v.pos.y = this.g(x, z); }
    const dy = wrap(yaw - v.yaw), k = 1 - Math.exp(-10 * dt);
    v.yaw += dy * k;
    const rate = dt > 0 ? (dy * k) / dt : 0;
    const lean = v.kind === "bike" ? THREE.MathUtils.clamp(-rate * 0.6, -0.45, 0.45) : 0;
    v.lean += (lean - v.lean) * (1 - Math.exp(-6 * dt));
    v.pos.set(x, this.g(x, z, v.pos.y + 1), z);
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), wb = v.spec.wheelbase / 2;
    v.pitch = -Math.atan2(this.g(x + fx * wb, z + fz * wb, v.pos.y + 1) - this.g(x - fx * wb, z - fz * wb, v.pos.y + 1), wb * 2);
    for (const w of v.wheels) w.rotation.x += (speed / (w.userData.r || 0.37)) * dt;
    v.speed = speed;
    v.sync();
    v.object.visible = true;
  }

  rideBike() {
    this.bike.object.visible = true;
    this.player.object.visible = true;
    this.bike.mount(this.player);
    this.bike._on = false;
  }
  dismount() {
    if (!this.bike.rider) return;
    this.bike.rider = null;
    this.scene.add(this.player.object);
  }

  // walk the player along a rail (or a straight line when `rail` is [from, to])
  walk(rail, speed, dt) {
    const P = this.player;
    let x, z, yaw;
    if (Array.isArray(rail)) {
      const [a, b] = rail, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      P._s = Math.min(L, (P._s || 0) + speed * dt);
      x = mix(a[0], b[0], P._s / L); z = mix(a[1], b[1], P._s / L);
      yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    } else {
      rail.advance(speed * dt);
      const r = rail.at(0);
      x = r[0]; z = r[1]; yaw = Math.atan2(r[2], r[3]);
    }
    if (!P._on || dt > 0.3) { P.yaw = yaw; P._on = true; P.pos.y = this.g(x, z); }
    P.yaw += wrap(yaw - P.yaw) * (1 - Math.exp(-8 * dt));
    P.pos.set(x, this.g(x, z, P.pos.y + 1), z);
    P.walkPhase += dt * speed * 2.2;
    const run = speed > 4, swing = Math.min(1, speed / 3.4) * (run ? 0.85 : 0.6);
    if (P.rig) P.rig.pose({ phase: P.walkPhase, swing, run, air: false });
    else {
      const s = Math.sin(P.walkPhase) * swing;
      P.legL.rotation.x = s; P.legR.rotation.x = -s; P.armL.rotation.x = -s * 0.8; P.armR.rotation.x = s * 0.8;
    }
    P.object.position.set(x, P.pos.y + Math.abs(Math.cos(P.walkPhase)) * 0.05 * swing, z);
    P.object.rotation.y = P.yaw;
    P.object.visible = true;
    P.speed = speed;
  }
  startWalk() { this.player._s = 0; this.player._on = false; }

  // a few students standing together and chatting (brothers with brothers, sisters with sisters)
  group(x, z, n, female) {
    const c = this.crowd, s = c.g.nearest(x, z);
    if (!s) return;
    c.peds.filter((p) => !p.active).slice(0, n).forEach((p, i) => {
      c.dress(p, female);
      c.startWalk(p, s);
      const a = (i / n) * Math.PI * 2 + 0.3;
      p.x = x + Math.cos(a) * 0.7; p.z = z + Math.sin(a) * 0.7;
      p.yaw = Math.atan2(x - p.x, z - p.z);
      p.y = this.col.groundAt(p.x, p.z);
      p.state = "idle"; p.t = 60; p.talk = true;
    });
  }

  // sit the player on a halaqah mat with the three friends spaced around them
  sitAt(h, a0 = 0) {
    const P = this.player;
    P.setPose("ride");
    const y = this.h(h.x, h.z);
    const at = (a) => [Math.cos(a) * 1.4, Math.sin(a) * 1.4];
    const [px, pz] = at(a0);
    P.object.position.set(h.x + px, y + 0.06 - 0.55, h.z + pz);
    P.object.rotation.set(0, Math.atan2(-px, -pz), 0);
    P.object.visible = true;
    h.friends.children.forEach((f, i) => {
      const [fx, fz] = at(a0 + ((i + 1) * Math.PI) / 2);
      f.position.set(fx, -0.55, fz);
      f.rotation.y = Math.atan2(-fx, -fz);
    });
    return y;
  }

  // ---------- look: grade, letterbox, text ----------
  buildOverlay() {
    const fonts = document.createElement("link");
    fonts.rel = "stylesheet";
    fonts.href = "https://fonts.googleapis.com/css2?family=Lilita+One&family=Oswald:wght@500;600&display=block";
    document.head.append(fonts);
    const el = (cls, html = "", parent = root) => {
      const d = document.createElement("div");
      d.className = cls;
      d.innerHTML = html;
      parent.append(d);
      return d;
    };
    const root = document.createElement("div");
    root.id = "trl";
    document.body.append(root);
    this.gradeEl = el("grade");
    el("vig");
    this.bars = [el("lbox top"), el("lbox bot")];
    this.items = TEXTS.map((x) => {
      let html;
      if (x.kind === "title")
        html = `<div class="logo"><span class="l1">GTA:</span><span class="l2">get to</span><span class="l3">AL-Quran</span><i class="swoosh"></i></div><div class="tsub">Permainan 3D Kampus UM · main percuma di pelayar</div>`;
      else if (x.kind === "end")
        html = `<img class="re" src="${reLogo}" alt=""><div class="prog"><b>GTA: Get to Al-Quran</b> · 18–19 Disember 2026</div><div class="play">Main sekarang di laman Re:Quran UM</div><div class="pow"><span>Powered by</span><img src="${mklLogo}" alt=""></div>`;
      else html = `<div class="main">${x.text}</div>${x.sub ? `<div class="sub">${x.sub}</div>` : ""}`;
      return { ...x, el: el("tx " + x.kind, html) };
    });
    this.flash = el("flash");
    this.black = el("black");
  }

  grade(kind) {
    if (this.gradeKind === kind) return;
    this.gradeKind = kind;
    this.gradeEl.className = "grade " + kind;
  }

  overlay() {
    const t = this.t;
    const bars = t < S.end ? 1 : 0;
    for (const b of this.bars) b.style.opacity = bars;
    for (const it of this.items) {
      const on = t >= it.t0 && t < it.t1;
      it.el.style.display = on ? "" : "none";
      if (!on) continue;
      const a = t - it.t0, b = it.t1 - t, s = it.el.style;
      const main = it.el.firstElementChild, sub = it.el.children[1];
      if (it.kind === "slam" || it.kind === "beat") {
        const k = easeOut(a / 0.16);
        main.style.transform = `scale(${mix(1.5, 1, k)}) skewX(-6deg)`;
        main.style.filter = `blur(${mix(10, 0, k)}px)`;
        main.style.opacity = k;
        if (sub) { const q = easeOut((a - 0.12) / 0.3); sub.style.opacity = q; sub.style.transform = `translateX(${mix(-40, 0, q)}px)`; }
        const out = clamp01(b / 0.18);
        s.opacity = out;
        s.transform = `translateY(${mix(-14, 0, out)}px)`;
        s.letterSpacing = "";
      } else if (it.kind === "caption" || it.kind === "tag") {
        const k = ease(a / 0.5) * ease(b / 0.45);
        s.opacity = k;
        s.transform = `translateY(${mix(14, 0, ease(a / 0.6))}px)`;
        if (it.kind === "tag") s.letterSpacing = `${mix(0.3, 0.5, clamp01(a / (it.t1 - it.t0)))}em`;
        if (sub) sub.style.opacity = ease((a - 0.35) / 0.5);
      } else if (it.kind === "title") {
        const k = easeOut(a / 0.22);
        main.style.transform = `scale(${mix(1.6, 1, k) * mix(1, 1.06, clamp01(a / 5))})`;
        main.style.filter = `blur(${mix(14, 0, k)}px)`;
        main.style.opacity = k;
        sub.style.opacity = ease((a - 0.8) / 0.6);
        s.opacity = ease(b / 0.25);
      } else if (it.kind === "end") {
        s.opacity = ease(a / 0.35);
        const kids = [...it.el.children];
        kids.forEach((c, i) => {
          const q = easeOut((a - 0.15 - i * 0.22) / 0.6);
          c.style.opacity = q;
          c.style.transform = `translateY(${mix(18, 0, q)}px)`;
        });
      }
    }
    let fl = 0;
    for (const h of HITS) if ((h.k === "drop" || h.k === "boom") && t >= h.t) fl = Math.max(fl, (h.k === "boom" ? 0.9 : 0.75) * Math.exp(-(t - h.t) * 7));
    this.flash.style.opacity = fl;
    let bl = 0;
    for (const f of FADES) if (t >= f.t0 && t <= f.t1) bl = mix(f.a, f.b, ease((t - f.t0) / (f.t1 - f.t0)));
    this.black.style.opacity = bl;
  }
}

// ---------- the shot list (times in seconds, positions in game metres) ----------
function buildShots(T) {
  const H = (x, z) => T.h(x, z);
  const dtc = [207, 135], lake = [263, 284], masjid = [622, 370], lib = [32, 208];
  const hq = T.khowatir.halaqah;
  const hqLake = hq.find((h) => /Tasik/.test(h.name)) || hq[0];
  const hqMasjid = hq.find((h) => /Masjid/.test(h.name)) || hq[2];
  const hqPadang = hq.find((h) => /Padang/.test(h.name)) || hq[1];
  const nearest = (arr, x, z, get) => arr.reduce((a, o) => { const [ox, oz] = get(o); const d = Math.hypot(ox - x, oz - z); return d < a.d ? { o, d } : a; }, { o: null, d: Infinity }).o;
  const starA = nearest(T.nur.items, 300, 300, (s) => [s.x, s.z]);
  const starB = nearest(T.nur.items, 120, 160, (s) => [s.x, s.z]);
  const card = nearest(T.khowatir.items, 240, 260, (c) => [c.mesh.position.x, c.mesh.position.z]);
  cardFace(card);
  const P = T.player, B = T.bike, V = T.bus;
  // the masjid's front faces its halaqah mat
  const mf = (() => { const dx = hqMasjid.x - masjid[0], dz = hqMasjid.z - masjid[1], L = Math.hypot(dx, dz); return [dx / L, dz / L]; })();
  const around = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
  const pp = () => [P.pos.x, P.pos.y, P.pos.z];
  let r; // the current shot's rail

  return [
    // ---- intro: dawn over the lake, the DTC, a student on his way ----
    {
      t0: 0, hour: 7.0, hourTo: 7.15, grade: "dawn", shake: 0.15,
      cam: (u) => ({ p: mix3([440, 95, 450], [385, 72, 395], ease(u)), l: [lake[0] - 20, 6, lake[1] - 30], fov: 46 }),
    },
    {
      t0: 3.75, hour: 7.5, hourTo: 7.6, grade: "dawn", shake: 0.2, trafficR: 120,
      cam: (u) => { const y = H(dtc[0], dtc[1] - 55); return { p: [mix(150, 235, ease(u)), y + 3.5, dtc[1] - 58], l: [dtc[0] + mix(-10, 10, u), y + 9, dtc[1]], fov: 42 }; },
    },
    {
      t0: 7.5, hour: 8.1, grade: "day", shake: 0.35, crowdR: 40,
      enter: () => { r = T.rail(70, 185, -1, 0, true); T.startWalk(); },
      tick: (dt) => T.walk(r, 1.9, dt),
      cam: () => { const [x, y, z] = pp(), f = [Math.sin(P.yaw), Math.cos(P.yaw)]; return { p: [x + f[0] * 1.2 - f[1] * 3.4, y + 1.5, z + f[1] * 1.2 + f[0] * 3.4], l: [x + f[0] * 0.6, y + 1.35, z + f[1] * 0.6], fov: 38 }; },
      focus: pp,
    },

    // ---- drop 1 ----
    {
      t0: S.drop1, hour: 9.5, grade: "day", shake: 0.5, trafficR: 140,
      enter: () => {
        r = T.rail(220, 108, 1, 0);
        T.rideBike();
        const [x, z, dx, dz] = r.at(30);
        T.anchor = [x + dz * 3.2, 0, z - dx * 3.2];
        T.anchor[1] = H(T.anchor[0], T.anchor[2]) + 0.5;
      },
      tick: (dt) => T.drive(B, r, 22, dt),
      cam: () => { const p = T.anchor || [0, 0, 0]; return { p, l: [B.pos.x, B.pos.y + 0.9, B.pos.z], fov: 52 }; },
      focus: () => [B.pos.x, 0, B.pos.z],
    },
    {
      t0: 12.5, hour: 10.2, grade: "day", shake: 0.4, trafficR: 140,
      enter: () => { r = T.rail(370, 352, -1, 0); V._on = false; },
      tick: (dt) => T.drive(V, r, 9, dt),
      cam: (u) => {
        const f = [Math.sin(V.yaw), Math.cos(V.yaw)], l = [f[1], -f[0]], side = mix(7, 4, ease(u)), ahead = mix(16, 11, ease(u));
        return { p: [V.pos.x + f[0] * ahead + l[0] * side, V.pos.y + 1.3, V.pos.z + f[1] * ahead + l[1] * side], l: [V.pos.x + f[0] * 1.5, V.pos.y + 2.2, V.pos.z + f[1] * 1.5], fov: 46 };
      },
      focus: () => [V.pos.x, 0, V.pos.z],
    },
    {
      t0: 15.0, hour: 11.0, grade: "day", shake: 0.3, crowdR: 50,
      enter: () => { T.startWalk(); },
      tick: (dt) => { const a = 2.4 + Math.PI; T.walk([[starA.x + Math.sin(a) * 16, starA.z + Math.cos(a) * 16], [starA.x, starA.z]], 3.6, dt); },
      cam: (u) => { const a = 2.4 + mix(-0.5, 0.45, ease(u)), R = mix(3.4, 2.6, u); return { p: [starA.x + Math.sin(a) * R, starA.y + 0.35, starA.z + Math.cos(a) * R], l: [starA.x, starA.y + 0.1, starA.z], fov: 44 }; },
      focus: () => [starA.x, 0, starA.z],
    },
    {
      t0: 17.5, hour: 12.6, grade: "day", shake: 0.35, crowdR: 32,
      enter: () => { r = T.rail(25, 150, 0, -1, true); T.startWalk(); const [x, z, dx, dz] = r.at(7); T.group(x + dz * 2.2, z - dx * 2.2, 3, false); },
      tick: (dt) => T.walk(r, 1.6, dt),
      cam: () => { const [x, y, z] = pp(), f = [Math.sin(P.yaw), Math.cos(P.yaw)]; return { p: [x + f[0] * 4.5 + f[1] * 1.2, y + 1.6, z + f[1] * 4.5 - f[0] * 1.2], l: [x, y + 1.3, z], fov: 42 }; },
      focus: pp,
    },
    {
      t0: 20.0, hour: 16.5, grade: "day", shake: 0.2,
      cam: (u) => { const d = around(mf, mix(-0.35, 0.1, ease(u))), y = H(...masjid), R = mix(62, 52, u); return { p: [masjid[0] + d[0] * R, y + mix(14, 9, u), masjid[1] + d[1] * R], l: [masjid[0], y + 9, masjid[1]], fov: 40 }; },
    },
    {
      t0: 22.5, hour: 18.75, grade: "sunset", shake: 0.6, trafficR: 140,
      enter: () => { r = T.rail(336, 334, -0.54, -0.84); T.rideBike(); },
      tick: (dt) => T.drive(B, r, 25, dt),
      cam: () => { const f = [Math.sin(B.yaw), Math.cos(B.yaw)]; return { p: [B.pos.x - f[0] * 3.6 + f[1] * 0.8, B.pos.y + 1.2, B.pos.z - f[1] * 3.6 - f[0] * 0.8], l: [B.pos.x + f[0] * 6, B.pos.y + 0.9, B.pos.z + f[1] * 6], fov: 58, roll: -B.lean * 0.3 }; },
      focus: () => [B.pos.x, 0, B.pos.z],
    },

    // ---- break: maghrib halaqah by the lake ----
    {
      t0: S.brk, hour: 18.95, hourTo: 19.08, grade: "sunset", shake: 0.15,
      enter: () => { T.sitAt(hqLake, 0.4); },
      cam: (u) => { const a = mix(-0.2, 0.55, ease(u)), R = mix(7.5, 5.2, u), y = H(hqLake.x, hqLake.z); return { p: [hqLake.x + Math.sin(a) * R, y + mix(2.6, 1.7, u), hqLake.z + Math.cos(a) * R], l: [hqLake.x, y + 0.6, hqLake.z], fov: 40 }; },
      focus: () => [hqLake.x, 0, hqLake.z],
    },

    // ---- drop 2: dusk into night ----
    {
      t0: S.drop2, hour: 19.2, grade: "dusk", shake: 0.3,
      enter: () => { T.startWalk(); },
      tick: (dt) => { const p = card.mesh.position; card.mesh.rotation.y = -1.1 + Math.sin(T.t * 1.3) * 0.25; T.walk([[p.x + 7.5, p.z + 3], [p.x + 1.4, p.z + 0.55]], 2.2, dt); },
      cam: (u) => { const p = card.mesh.position, a = mix(-2.15, -1.85, ease(u)), R = mix(1.9, 1.6, u); return { p: [p.x + Math.sin(a) * R, p.y - 0.1, p.z + Math.cos(a) * R], l: [p.x + 1.6, p.y - 0.25, p.z + 0.6], fov: 50 }; },
      focus: () => [card.mesh.position.x, 0, card.mesh.position.z],
    },
    {
      t0: 32.5, hour: 19.3, grade: "dusk", shake: 0.15,
      enter: () => { T.sitAt(hqPadang, 0.9); },
      cam: (u) => { const y = H(hqPadang.x, hqPadang.z), a = mix(0.2, 1.0, ease(u)), R = mix(4.2, 6.5, ease(u)); return { p: [hqPadang.x + Math.sin(a) * R, y + mix(1.6, 6.5, ease(u)), hqPadang.z + Math.cos(a) * R], l: [hqPadang.x, y + 0.5, hqPadang.z], fov: 46 }; },
      focus: () => [hqPadang.x, 0, hqPadang.z],
    },
    {
      t0: 35.0, hour: 19.45, grade: "dusk", shake: 0.3, crowdR: 30,
      enter: () => { r = T.rail(60, 188, -1, 0, true); T.startWalk(); const [x, z, dx, dz] = r.at(8); T.group(x - dz * 6, z + dx * 6, 3, true); },
      tick: (dt) => T.walk(r, 1.5, dt),
      cam: (u) => { const [x, y, z] = pp(), [mx, mz, dx, dz] = r.at(1), c = [mx + dz * 8, mz - dx * 8]; return { p: [c[0] - dx * mix(3, 1, u), y + 1.7, c[1] - dz * mix(3, 1, u)], l: [mix(mx, x, 0.6) - dz * 1.5, y + 1.2, mix(mz, z, 0.6) + dx * 1.5], fov: 44 }; },
      focus: pp,
    },
    {
      t0: 37.5, hour: 19.6, grade: "night", shake: 0.25, carta: true,
      enter: () => { T.startWalk(); },
      tick: (dt) => { const c = T.carta; T.walk([[c.x - 6, c.z - 3], [c.x - 1.6, c.z - 0.4]], 1.7, dt); },
      cam: (u) => { const c = T.carta, y = H(c.x, c.z), d = mix(15, 7.5, easeOut(u)); return { p: [c.x + 3, y + mix(1.0, 1.6, u), c.z - d], l: [c.x, y + 3.2, c.z], fov: 50 }; },
      focus: () => [T.carta.x, 0, T.carta.z],
    },

    // ---- montage, one cut per beat ----
    {
      t0: 40.0, hour: 20, grade: "night", shake: 0.5,
      enter: () => { r = T.rail(220, 108, 1, 0); V._on = false; },
      tick: (dt) => T.drive(V, r, 9, dt),
      cam: (u) => { const [x, z, dx, dz] = r.at(mix(9, 7, u)); return { p: [x + dz * 1.2, V.pos.y + 0.6, z - dx * 1.2], l: [V.pos.x, V.pos.y + 2.2, V.pos.z], fov: 50 }; },
      focus: () => [V.pos.x, 0, V.pos.z],
    },
    {
      t0: 40.0 + BEAT, hour: 20, grade: "night", shake: 0.4,
      cam: (u) => { const a = mix(0, 1.2, u); return { p: [starB.x + Math.sin(a) * 2.2, starB.y + 0.2, starB.z + Math.cos(a) * 2.2], l: [starB.x, starB.y, starB.z], fov: 42 }; },
      focus: () => [starB.x, 0, starB.z],
    },
    {
      t0: 40.0 + BEAT * 2, hour: 20, grade: "night", shake: 0.3,
      cam: (u) => { const y = H(...masjid), d = around(mf, mix(-0.2, -0.1, u)), R = mix(40, 36, u); return { p: [masjid[0] + d[0] * R, y + 3, masjid[1] + d[1] * R], l: [masjid[0], y + 15, masjid[1]], fov: 40 }; },
    },
    {
      t0: 40.0 + BEAT * 3, hour: 20, grade: "night", shake: 0.6,
      enter: () => { r = T.rail(14, 140, 0, 1); T.rideBike(); },
      tick: (dt) => T.drive(B, r, 24, dt),
      cam: () => { const f = [Math.sin(B.yaw), Math.cos(B.yaw)]; return { p: [B.pos.x + f[1] * 1.8 + f[0] * 0.3, B.pos.y + 0.35, B.pos.z - f[0] * 1.8 + f[1] * 0.3], l: [B.pos.x, B.pos.y + 0.6, B.pos.z], fov: 70 }; },
      focus: () => [B.pos.x, 0, B.pos.z],
    },
    // ---- hero: slow motion, he rides at the camera ----
    {
      t0: 42.5, hour: 20.2, grade: "night", shake: 0.35, slow: 0.4, trafficR: 120,
      enter: () => { r = T.rail(336, 334, -0.54, -0.84); T.rideBike(); T.drive(B, r, 0, 0); T.camS = 8; },
      tick: (dt) => { T.drive(B, r, 20, dt); T.camS -= 4.5 * dt; },
      cam: () => { const [x, z, dx, dz] = r.at(Math.max(3, T.camS || 0)); return { p: [x - dz * 0.5, B.pos.y + 0.55, z + dx * 0.5], l: [B.pos.x, B.pos.y + 1.0, B.pos.z], fov: 50 }; },
      focus: () => [B.pos.x, 0, B.pos.z],
    },
    // ---- title and end card ----
    {
      t0: S.title, hour: 20.4, grade: "night", shake: 0.12,
      cam: (u) => { const y = H(...dtc); return { p: mix3([dtc[0] + 25, y + 28, dtc[1] - 95], [dtc[0] + 55, y + 62, dtc[1] - 160], easeOut(u)), l: [dtc[0], y + 6, dtc[1]], fov: 44 }; },
    },
  ];
}

// the trailer's close-up card wears its idea's title
function cardFace(it) {
  const cv = document.createElement("canvas");
  cv.width = 300; cv.height = 410;
  const c = cv.getContext("2d");
  const g = c.createLinearGradient(0, 0, 0, 410);
  g.addColorStop(0, "#1f8f70"); g.addColorStop(1, "#0f4f52");
  c.fillStyle = g; c.fillRect(0, 0, 300, 410);
  c.strokeStyle = "#ffd23f"; c.lineWidth = 10; c.strokeRect(14, 14, 272, 382);
  c.fillStyle = "#ffd23f"; c.textAlign = "center";
  c.font = "700 22px Oswald, sans-serif"; c.fillText("JEJAK KHOWATIR", 150, 62);
  c.font = "64px serif"; c.fillText("۞", 150, 150);
  c.fillStyle = "#fff"; c.font = "700 30px 'DM Sans', sans-serif";
  const words = (it.idea.title || "").split(" "), lines = [];
  for (const w of words) { const l = lines.at(-1); if (l && c.measureText(l + " " + w).width < 240) lines[lines.length - 1] = l + " " + w; else lines.push(w); }
  lines.slice(0, 5).forEach((l, i) => c.fillText(l, 150, 220 + i * 36));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  it.mesh.material = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.5 });
}
