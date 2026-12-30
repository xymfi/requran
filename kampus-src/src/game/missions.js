// Missions tied to the Re:Quran programme. Data-driven: each step is one of
//   goto    — reach a place            { goto: Place, text }
//   collect — pick up props nearby      { collect: Place, count, prop, text }
//   meet    — talk to friends (NPCs)    { meet: [Place…], lines: [...], text }
//   visit   — reach all places          { visit: [Place…], text }
//   nur     — hold N Nur stars          { nur: N, text }
//   cards   — hold N Khowatir cards                           { cards: N, text }
//   share   — share N cards at any halaqah                    { share: N, text }
//   carta   — sign the carta at the DTC checkpoint           { carta: true, text }
//   greet   — greet N different students (walk up to them)   { greet: N, text }
//   board   — get on a campus bus at any stop                 { board: true, text }
//   alight  — get off at the stop whose name matches          { alight: /regex/, text }
// A goto step may carry `after: hour` — it only counts from that game time until Subuh.
// A Place is { poi: /regex/ } (OSM point), { building: "Name" }, or { at: [x, z] } in REAL metres
// (see tools/geo-origin.mjs). Venue facts come from the event posters.
import * as THREE from "three/webgpu";
import { WORLD, GTA_EVENT } from "../config.js";
import { centroid, pointInRing } from "../world/geo.js";
import { Player } from "../player/player.js";

export const MISSIONS = [
  {
    id: "qsn",
    title: "Quran Story Night",
    when: "Jumaat, 13 Nov 2026 · 8.45–10.00 mlm",
    where: "Kona Mokapot Coffee UM",
    steps: [{ goto: { poi: /kona mokapot/i, at: [554, 372] }, text: "Pergi ke Kona Mokapot Coffee UM" }],
    outro: "Jumpa di sana! Datang awal — 30 orang terawal dapat baucar RM2.",
    reward: 10,
  },
  {
    id: "frizbee",
    title: "Spin the Frizbee",
    when: "Sabtu, 14 Nov 2026 · 8.30 pagi",
    where: "Court KK5",
    steps: [
      { goto: { at: [663, -440] }, text: "Pergi ke Court KK5" },
      { collect: { at: [663, -440] }, count: 3, prop: "frisbee", text: "Kutip 3 frisbee di sekitar gelanggang" },
    ],
    outro: "Program Weekenjoy — main sama-sama, eratkan ukhuwah.",
    reward: 10,
  },
  {
    id: "qiam",
    title: "Qiam Pemuda",
    when: "20–21 Nov 2026 · 8.00 mlm – 9.30 pagi",
    where: "Masjid Jamek Sultan Abdul Aziz, Petaling Jaya (luar kampus)",
    steps: [
      {
        meet: [{ building: "Perpustakaan Utama" }, { building: "Bangunan Pentadbiran & Kafeteria Rumah Universiti" }, { building: "Masjid Ar-Rahman" }],
        lines: ["InsyaAllah, saya ikut!", "Jom, kita pergi sama-sama.", "Terima kasih ajak. Saya datang!"],
        text: "Ajak 3 kawan sejantina ke Qiam Pemuda",
      },
    ],
    outro: "Qiam Pemuda diadakan di luar kampus. Ajak kawan dan pergi bersama.",
    reward: 15,
  },
  {
    id: "gta",
    title: "GTA: Get to Al-Quran",
    when: "18–19 Dis 2026",
    where: "Tempat terhad · rujuk poster program",
    steps: [
      { cards: 1, text: "Kumpul 1 kad Khowatir" },
      { share: 1, text: "Kongsi kad itu di mana-mana halaqah (F)" },
      { carta: true, text: "Ke checkpoint DTC dan simpan skor dalam carta (F)" },
    ],
    outro: "Jumpa di program GTA: Get to Al-Quran, 18–19 Disember 2026. Tempat terhad — daftar awal!",
    link: GTA_EVENT.url,
    reward: 25,
  },
  {
    id: "mercu",
    title: "Jelajah Mercu Tanda",
    when: "Bila-bila masa",
    where: "Sekitar kampus",
    steps: [
      {
        visit: [{ building: "Dewan Tunku Canselor" }, { building: "Perpustakaan Utama" }, { building: "Masjid Ar-Rahman" }, { water: "Tasik Varsiti" }],
        text: "Lawati 4 mercu tanda kampus",
      },
    ],
    outro: "Anda sudah kenal kampus! Naik motosikal (F) untuk jelajah lebih jauh.",
    reward: 10,
  },
  {
    id: "salam",
    title: "Salam Ukhuwah",
    when: "Bila-bila masa",
    where: "Sekitar kampus",
    steps: [{ greet: 5, text: "Beri salam kepada 5 pelajar sejantina (dekati mereka)" }],
    outro: "Senyuman dan salam — sedekah yang paling mudah.",
    reward: 10,
  },
  {
    id: "bas",
    title: "Naik Bas UM",
    when: "Bila-bila masa",
    where: "Hentian bas kampus",
    steps: [
      { board: true, text: "Tunggu di hentian bas dan naik bas UM (F)" },
      { alight: /perpustakaan/i, text: "Turun di hentian Perpustakaan UM" },
    ],
    outro: "Bas kampus berhenti di setiap hentian — guna untuk ke kelas, ke masjid dan ke program Re:Quran.",
    reward: 10,
  },
  {
    id: "isyak",
    title: "Isyak di Masjid",
    when: "Setiap malam · dari 8.15 mlm (masa permainan)",
    where: "Masjid Ar-Rahman",
    steps: [{ goto: { building: "Masjid Ar-Rahman" }, after: 20.25, early: "Belum masuk waktu Isyak (8.15 mlm) — tekan T untuk cepatkan masa", text: "Pergi ke Masjid Ar-Rahman untuk solat Isyak" }],
    outro: "Solat berjemaah 27 darjat lebih utama daripada solat bersendirian (HR Bukhari & Muslim).",
    reward: 15,
  },
  {
    id: "halaqah",
    title: "Halaqah Khowatir",
    when: "Bila-bila masa",
    where: "Padang, masjid, surau & kolej",
    steps: [
      { cards: 3, text: "Kumpul 3 kad Khowatir" },
      { share: 1, text: "Duduk di halaqah dan kongsi 1 kad (F)" },
    ],
    outro: "Ilmu yang dikongsi tidak berkurang — teruskan jejak 20 kad Khowatir.",
    reward: 20,
  },
  {
    id: "nur20",
    title: "Pemburu Nur",
    when: "Bila-bila masa",
    where: "Seluruh kampus",
    steps: [{ nur: 20, text: "Kumpul 20 Nur ✦" }],
    outro: "Cahaya kecil, bila dikumpul, menerangi jalan.",
    reward: 20,
  },
];

const S = () => WORLD.scale;

export class Missions {
  constructor(world, terrain, scene, saved) {
    this.world = world;
    this.terrain = terrain;
    this.scene = scene;
    this.done = new Set(saved.done || []);
    this.active = null; // { m, step, state }
    this.group = new THREE.Group();
    this.group.name = "missions";
    scene.add(this.group);
    this.beams = [];
    this.props = [];
    this.npcs = [];
    this.on = { toast: () => {}, complete: () => {}, change: () => {} };
    // hooks into the living world, set by main: game hour and the bus stops
    this.env = { hour: () => 12, avatar: () => "lelaki", stops: [], cards: () => 0, cardTargets: () => [], mats: [], checkpoint: null };
    this.waitT = 0;
  }

  step() { return this.active ? this.active.m.steps[this.active.step] : null; }

  nearestStop(p) {
    let best = null;
    for (const s of this.env.stops) {
      const d = Math.hypot(s.wx - p.x, s.wz - p.z);
      if (!best || d < best.d) best = { x: s.wx, z: s.wz, d };
    }
    return best;
  }

  greeted(uid) {
    const st = this.step();
    if (!st?.greet) return;
    const a = this.active;
    a.greetedSet.add(uid);
    a.reached = a.reached.map((_, i) => i < a.greetedSet.size);
    if (a.greetedSet.size >= st.greet) this.advance();
    else this.on.change();
  }

  shared() {
    const st = this.step();
    if (st?.share && ++this.active.count >= st.share) this.advance();
  }

  signed() { if (this.step()?.carta) this.advance(); }

  boarded() { if (this.step()?.board) this.advance(); }

  alighted(stop) {
    const st = this.step();
    if (!st?.alight) return;
    if (st.alight.test(stop.name)) this.advance();
    else this.on.toast("Bukan hentian ini — teruskan perjalanan");
  }

  resolve(place) {
    const w = this.world;
    if (place.poi) {
      const p = (w.pois || []).find((q) => place.poi.test(q.n));
      if (p) return p.p.slice();
    }
    if (place.building) {
      const b = w.buildings.find((q) => q.n === place.building);
      if (b) {
        const c = centroid(b.p);
        // stand-off point: step from the centre towards the nearest road
        return this.nearOutside(b, c);
      }
    }
    if (place.water) {
      const l = w.water.find((q) => q.n === place.water);
      if (l) return this.nearOutside({ p: l.p }, centroid(l.p), 6);
    }
    if (place.at) return [place.at[0] * S(), place.at[1] * S()];
    return null;
  }

  // a point just outside a footprint, on the side facing the closest road
  nearOutside(b, c, pad = 4) {
    let best = null;
    for (const r of this.world.roads) for (const p of r.p) {
      const d = Math.hypot(p[0] - c[0], p[1] - c[1]);
      if (r.w >= 4 && !r.elevated && (!best || d < best[0])) best = [d, p];
    }
    if (!best) return c;
    const dx = best[1][0] - c[0], dz = best[1][1] - c[1], l = Math.hypot(dx, dz) || 1;
    for (let t = 0; t < 200; t += 1) {
      const x = c[0] + (dx / l) * t, z = c[1] + (dz / l) * t;
      if (!pointInRing(x, z, b.p)) return [x + (dx / l) * pad, z + (dz / l) * pad];
    }
    return c;
  }

  start(id) {
    const m = MISSIONS.find((q) => q.id === id);
    if (!m) return;
    this.clear();
    this.active = { m, step: 0 };
    this.enterStep();
    this.on.change();
  }

  stop() {
    this.clear();
    this.active = null;
    this.on.change();
  }

  clear() {
    this.group.clear();
    this.beams = [];
    this.props = [];
    this.npcs = [];
  }

  enterStep() {
    const a = this.active, st = a.m.steps[a.step];
    this.clear();
    a.targets = [];
    a.count = 0;
    if (st.carta) a.targets = [this.env.checkpoint && [this.env.checkpoint.x, this.env.checkpoint.z]];
    if (st.share) a.targets = this.env.mats.map((h) => [h.x, h.z]);
    if (st.goto) a.targets = [this.resolve(st.goto)];
    if (st.greet) { a.greetedSet = new Set(); a.targets = new Array(st.greet).fill(null); }
    if (st.alight) {
      const s = this.env.stops.find((q) => st.alight.test(q.name));
      a.targets = [s ? [s.wx, s.wz] : null];
    }
    if (st.visit) a.targets = st.visit.map((p) => this.resolve(p));
    if (st.meet) {
      a.targets = st.meet.map((p) => this.resolve(p));
      a.targets.forEach((t, i) => t && this.addNpc(t, i));
    }
    if (st.collect) {
      const c = this.resolve(st.collect);
      a.targets = [];
      for (let i = 0; i < st.count; i++) {
        const ang = (i / st.count) * Math.PI * 2 + 0.6, d = 7 + i * 2.5;
        a.targets.push([c[0] + Math.cos(ang) * d, c[1] + Math.sin(ang) * d]);
      }
      a.targets.forEach((t) => this.addProp(t));
    }
    a.reached = a.targets.map((t) => !t && !st.greet);
    a.targets.forEach((t, i) => t && !st.collect && this.addBeam(t, i));
  }

  addBeam([x, z]) {
    const y = this.terrain.heightAt(x, z);
    const g = new THREE.Group();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 1.4, 70, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    );
    beam.position.y = 35;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.12, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffd23f }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.3;
    g.add(beam, ring);
    g.position.set(x, y, z);
    this.group.add(g);
    this.beams.push(g);
  }

  addProp([x, z]) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.06, 20), new THREE.MeshStandardMaterial({ color: 0x45c4a0, emissive: 0x1f8f70, emissiveIntensity: 0.5 }));
    disc.position.set(x, this.terrain.heightAt(x, z) + 1.0, z);
    disc.rotation.z = 0.3;
    disc.castShadow = true;
    this.group.add(disc);
    this.props.push(disc);
  }

  addNpc([x, z], i) {
    // friends you invite are always your own sex
    const npc = new Player(this.env.avatar(), { model: false });
    npc.object.position.set(x, this.terrain.heightAt(x, z), z);
    npc.object.rotation.y = i * 1.7;
    // a speech-bubble marker above the friend
    const tag = new THREE.Mesh(new THREE.OctahedronGeometry(0.28), new THREE.MeshBasicMaterial({ color: 0xffd23f }));
    tag.position.y = 2.3;
    npc.object.add(tag);
    this.group.add(npc.object);
    this.npcs.push({ npc, tag });
  }

  // the next unreached target (for the HUD distance and the minimap)
  nextTarget(p) {
    const a = this.active;
    if (!a) return null;
    let best = null;
    a.targets.forEach((t, i) => {
      if (!t || a.reached[i]) return;
      const d = Math.hypot(t[0] - p.x, t[1] - p.z);
      if (!best || d < best.d) best = { x: t[0], z: t[1], d };
    });
    return best;
  }

  objective(p, nurCount) {
    const a = this.active;
    if (!a) return null;
    const st = a.m.steps[a.step];
    let text = st.text;
    const left = a.reached.filter((r) => !r).length, n = a.reached.length;
    if (st.visit || st.meet || st.collect || st.greet) text += ` (${n - left}/${n})`;
    if (st.nur) text += ` (${Math.min(nurCount, st.nur)}/${st.nur})`;
    if (st.cards) text += ` (${Math.min(this.env.cards(), st.cards)}/${st.cards})`;
    const t = st.board ? this.nearestStop(p) : st.cards ? this.cardTarget(p) : this.nextTarget(p);
    if (t) text += ` · ${Math.round(t.d / S())} m`;
    return text;
  }

  cardTarget(p) {
    const c = this.env.cardTargets(p)[0];
    return c && { ...c, d: Math.hypot(c.x - p.x, c.z - p.z) };
  }

  targetsForMap(p) {
    const a = this.active;
    if (!a) return [];
    if (a.m.steps[a.step].board) { const s = p && this.nearestStop(p); return s ? [s] : []; }
    if (a.m.steps[a.step].cards) return p ? this.env.cardTargets(p) : [];
    return a.targets.filter((t, i) => t && !a.reached[i]).map(([x, z]) => ({ x, z }));
  }

  // a goto step with `after` only counts from that hour until Subuh
  inTime(st) {
    if (st.after === undefined) return true;
    const h = this.env.hour();
    return h >= st.after || h < 5.8;
  }

  update(dt, p, nurCount) {
    const t = performance.now() / 1000;
    for (const b of this.beams) b.children[1].scale.setScalar(1 + Math.sin(t * 3) * 0.08);
    for (const d of this.props) { d.rotation.y += dt * 3; d.position.y += Math.sin(t * 2.5) * 0.004; }
    for (const { npc, tag } of this.npcs) { tag.rotation.y += dt * 2; npc.idle(t); }
    const a = this.active;
    if (!a) return;
    const st = a.m.steps[a.step];
    if (st.nur) {
      if (nurCount >= st.nur) this.advance();
      return;
    }
    if (st.cards) {
      if (this.env.cards() >= st.cards) this.advance();
      return;
    }
    if (st.greet || st.board || st.alight || st.share || st.carta) return; // completed by events
    this.waitT -= dt;
    a.targets.forEach((tg, i) => {
      if (!tg || a.reached[i]) return;
      const r = st.collect ? 1.8 : st.meet ? 3.5 : 7;
      if (Math.hypot(tg[0] - p.x, tg[1] - p.z) < r) {
        if (!this.inTime(st)) {
          if (this.waitT <= 0) { this.waitT = 8; this.on.toast(st.early || "Belum masanya — tekan T untuk cepatkan masa"); }
          return;
        }
        a.reached[i] = true;
        if (st.collect) this.props[i].visible = false;
        if (st.meet) {
          this.npcs[i].tag.visible = false;
          this.npcs[i].npc.object.lookAt(p.x, this.npcs[i].npc.object.position.y, p.z);
          this.on.toast(`"${st.lines[i % st.lines.length]}"`);
        } else if (st.visit) this.on.toast("✓ Dilawati");
        else if (st.collect) this.on.toast("✓ Dapat!");
        const beam = this.beams[i];
        if (beam && !st.goto) beam.visible = false;
      }
    });
    if (a.reached.every(Boolean)) this.advance();
  }

  advance() {
    const a = this.active;
    a.step++;
    if (a.step < a.m.steps.length) {
      this.on.toast("✓ " + a.m.steps[a.step - 1].text);
      this.enterStep();
      this.on.change();
      return;
    }
    const m = a.m, first = !this.done.has(m.id);
    this.done.add(m.id);
    this.clear();
    this.active = null;
    this.on.complete(m, first ? m.reward : 0);
    this.on.change();
  }
}
