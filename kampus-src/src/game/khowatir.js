// Jejak Khowatir: collect 20 reflection cards placed around campus by theme, then
// share them in a halaqah (same-sex friends), card by card, with a short check
// question. Text: src/data/khowatir.json (from "Khowatir Quraniyah", Amr Khaled).
import * as THREE from "three/webgpu";
import IDEAS from "../data/khowatir.json";
import { Player } from "../player/player.js";
import { pointInRing } from "../world/geo.js";
import { GTA_EVENT } from "../config.js";

// card id → [where (see Missions.resolve), place name shown to the player, night only?]
const SPOTS = {
  1: [{ building: "Pejabat Keselamatan" }, "Pejabat Keselamatan"],
  2: [{ building: "Balai Cerap Universiti Malaya" }, "Balai Cerap (malam)", true],
  3: [{ building: "Menara Kejuruteraan (Sayap Pentadbiran)" }, "Menara Kejuruteraan"],
  4: [{ building: "J22 - Geology" }, "Bangunan Geologi"],
  5: [{ building: "Rumah Kayak" }, "Rumah Kayak"],
  6: [{ building: "Kolam Renang Pusat Sukan (P02)" }, "Kolam renang"],
  7: [{ building: "UM Arena Stadium Sains Sukan Universiti Malaya" }, "UM Arena (malam)", true],
  8: [{ building: "Masjid Ar-Rahman" }, "Masjid Ar-Rahman"],
  9: [{ water: "Tasik Varsiti" }, "Tasik Varsiti"],
  10: [{ building: "Dewan Tunku Canselor" }, "Dewan Tunku Canselor"],
  11: [{ poi: /um kayak/i }, "UM Kayak"],
  12: [{ building: "UM KL Gate" }, "Pintu gerbang UM"],
  13: [{ building: "Bangunan Rimba Ilmu" }, "Rimba Ilmu"],
  14: [{ building: "Perpustakaan Utama" }, "Perpustakaan Utama"],
  15: [{ poi: /sudut pidato/i }, "Sudut Pidato"],
  16: [{ building: "Surau API" }, "Surau API"],
  17: [{ building: "Bangunan Pentadbiran & Kafeteria Rumah Universiti" }, "Kafeteria Rumah Universiti"],
  18: [{ building: "Surau KK5" }, "Surau KK5"],
  19: [{ building: "I13 - Menara Pendidikan (Blok G)" }, "Fakulti Pendidikan"],
  20: [{ building: "C01 - Bangunan Sultan Azlan Shah" }, "Fakulti Undang-Undang"],
};

// fields, masjid / surau grounds and college surroundings (`at` is in real metres)
const HALAQAH = [
  { place: { at: [354, 456] }, name: "Taman Tasik Varsiti" },
  { place: { at: [758, 353] }, name: "Padang C" },
  { place: { building: "Masjid Ar-Rahman" }, name: "Masjid Ar-Rahman" },
  { place: { building: "Surau API" }, name: "Surau API" },
  { place: { building: "Surau KK5" }, name: "Surau KK5" },
  { place: { building: "Blok A KK12" }, name: "Kolej Kediaman 12" },
];

export const CARD_NUR = 5, QUIZ_NUR = 2, ALL_NUR = 50;
const $ = (s) => document.querySelector(s);

export class Khowatir {
  constructor({ world, col, missions, terrain, scene, save, avatar }) {
    this.cards = new Set(save.cards);
    this.shared = new Set(save.shared);
    this.avatar = avatar;
    this.terrain = terrain;
    this.on = { toast: () => {}, change: () => {}, reward: () => {}, open: () => {} };
    this.items = [];
    this.halaqah = [];
    this.warnT = 0;
    this.group = new THREE.Group();
    scene.add(this.group);

    const geo = new THREE.BoxGeometry(0.55, 0.75, 0.06);
    const mat = new THREE.MeshStandardMaterial({ color: 0x45c4a0, emissive: 0x1f8f70, emissiveIntensity: 0.8 });
    for (const idea of IDEAS) {
      const [place, name, night] = SPOTS[idea.id];
      const t = missions.resolve(place);
      if (!t) { console.warn("Tiada lokasi untuk kad", idea.id, name); continue; }
      const [x, z] = openSpot(world, col, terrain, t, 1.5);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, terrain.heightAt(x, z) + 1.3, z);
      mesh.visible = !this.cards.has(idea.id);
      this.group.add(mesh);
      this.items.push({ idea, name, night, mesh });
    }

    for (const h of HALAQAH) {
      const t = missions.resolve(h.place);
      if (!t) continue;
      const [x, z] = openSpot(world, col, terrain, t, 2.6), y = terrain.heightAt(x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const mat2 = new THREE.Mesh(new THREE.CircleGeometry(2.1, 28), new THREE.MeshStandardMaterial({ color: 0x7a3b3b }));
      mat2.rotation.x = -Math.PI / 2;
      mat2.position.y = 0.06;
      g.add(mat2);
      this.group.add(g);
      this.halaqah.push({ x, z, name: h.name, g, friends: new THREE.Group() });
      g.add(this.halaqah.at(-1).friends);
    }
    this.seatFriends();

    $("#kw-next").addEventListener("click", () => this.next());
    $("#kw-close").addEventListener("click", () => this.close());
  }

  // friends are always the player's own sex
  seatFriends() {
    for (const h of this.halaqah) {
      h.friends.clear();
      h.people = [];
      for (let i = 0; i < 3; i++) {
        const f = new Player(this.avatar(), { model: false });
        const a = (i / 3) * Math.PI * 2 + 0.5;
        f.object.position.set(Math.cos(a) * 1.4, -0.55, Math.sin(a) * 1.4);
        f.object.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
        f.setPose("sit");
        h.people.push(f);
        h.friends.add(f.object);
      }
    }
  }

  get unshared() { return this.items.filter((it) => this.cards.has(it.idea.id) && !this.shared.has(it.idea.id)); }

  // the halaqah mat the player is standing on, if any
  near(p) { return this.halaqah.find((h) => Math.hypot(h.x - p.x, h.z - p.z) < 3.2) || null; }

  prompt(p) {
    if (!this.near(p)) return null;
    if (!this.cards.size) return "Kumpul kad Khowatir dahulu";
    return this.unshared.length ? "Mula halaqah" : "Ulang halaqah";
  }

  update(dt, p, night) {
    this.warnT -= dt;
    for (const h of this.halaqah) if (Math.hypot(h.x - p.x, h.z - p.z) < 40) for (const f of h.people) f.idle(performance.now() / 1000);
    for (const it of this.items) {
      if (this.cards.has(it.idea.id)) continue;
      it.mesh.rotation.y += dt * 2;
      if (Math.hypot(it.mesh.position.x - p.x, it.mesh.position.z - p.z) > 4) continue;
      if (it.night && night < 0.6) {
        if (this.warnT <= 0) { this.warnT = 8; this.on.toast("Kad ini hanya muncul cahayanya waktu malam (T cepatkan masa)"); }
        continue;
      }
      this.cards.add(it.idea.id);
      it.mesh.visible = false;
      this.on.toast(`📜 Kad ${this.cards.size}/20: ${it.idea.title}`);
      this.on.change();
    }
  }

  // uncollected cards, nearest first, for the maps
  targets(p, n = 3) {
    return this.items
      .filter((it) => !this.cards.has(it.idea.id))
      .map((it) => ({ x: it.mesh.position.x, z: it.mesh.position.z }))
      .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))
      .slice(0, n);
  }

  // ---------- the card panel ----------
  open(halaqah) {
    if (!this.cards.size) return this.on.toast("Belum ada kad. Cari kad hijau di sekitar kampus.");
    this.where = halaqah.name;
    const list = this.items.filter((it) => this.cards.has(it.idea.id));
    this.show("Pilih satu untuk dikongsi", `Halaqah di ${halaqah.name}`, "");
    for (const it of list) this.choice(`${this.shared.has(it.idea.id) ? "✓ " : ""}${it.idea.id}. ${it.idea.title}`, () => { this.card = it.idea; this.i = 0; this.slide(); });
    $("#kw-next").hidden = true;
    this.on.open();
  }

  show(title, kicker, body) {
    $("#kw").hidden = false;
    $("#kw-kicker").textContent = kicker;
    $("#kw-title").textContent = title;
    $("#kw-body").textContent = body;
    $("#kw-choices").innerHTML = "";
    $("#kw-next").hidden = false;
  }

  choice(text, fn) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.addEventListener("click", fn);
    $("#kw-choices").append(b);
  }

  slide() {
    const c = this.card, [title, body] = c.slides[this.i];
    this.show(title, `${c.surah} · ${this.i + 1}/${c.slides.length}`, body);
    $("#kw-next").textContent = this.i === c.slides.length - 1 ? "Soalan semak" : "Seterusnya";
  }

  next() {
    if (!this.card) return this.close();
    if (++this.i < this.card.slides.length) return this.slide();
    this.quiz();
  }

  quiz() {
    const c = this.card, [q, right, ...wrong] = c.quiz;
    this.show(q, "Soalan semak", "");
    $("#kw-next").hidden = true;
    for (const a of [right, ...wrong].sort(() => Math.random() - 0.5)) this.choice(a, () => this.finish(a === right, right));
  }

  finish(correct, right) {
    const c = this.card, first = !this.shared.has(c.id);
    this.shared.add(c.id);
    let nur = first ? CARD_NUR + (correct ? QUIZ_NUR : 0) : 0;
    const all = first && this.shared.size === this.items.length;
    if (all) nur += ALL_NUR;
    this.card = null;
    this.show(
      correct ? "Betul! Jazakallahu khairan." : "Hampir!",
      all ? "Anda kini Murabbi Kampus" : "Perkongsian selesai",
      `${correct ? "" : `Jawapannya: ${right}. `}${nur ? `+${nur} Nur` : "Kad ini sudah dikongsi — tiada Nur tambahan."}\nSumber: Khowatir Quraniyah (Amr Khaled), hlm. ${c.pages}.`,
    );
    // after every card: where to learn more
    const promo = document.createElement("div");
    promo.className = "kw-promo";
    promo.innerHTML = `<p>Nak tahu lebih? Hayati Al-Quran bersama-sama di program <b></b>, <span></span>.</p><a target="_blank" rel="noopener">Daftar sekarang →</a>`;
    promo.querySelector("b").textContent = GTA_EVENT.name;
    promo.querySelector("span").textContent = GTA_EVENT.when;
    promo.querySelector("a").href = GTA_EVENT.url;
    $("#kw-choices").append(promo);
    $("#kw-next").textContent = "Selesai";
    this.on.reward(nur);
  }

  close() {
    this.card = null;
    $("#kw").hidden = true;
  }
}

// Nearest spot to `t` with `r` metres of open, fairly level ground: no road,
// footpath, car park, building or water under it.
export function openSpot(world, col, terrain, [tx, tz], r) {
  const near = (way, x, z, pad) => way.p.some(([bx, bz], i) => {
    if (!i) return false;
    const [ax, az] = way.p[i - 1], ex = bx - ax, ez = bz - az;
    const k = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
    return Math.hypot(x - ax - ex * k, z - az - ez * k) < (way.w || 2) / 2 + pad;
  });
  const ring = [[0, 0], ...Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)])];
  const free = (x, z) =>
    !world.roads.some((w) => near(w, x, z, r + 1.5)) &&
    !world.paths.some((w) => near(w, x, z, r)) &&
    ring.every(([dx, dz]) => {
      const px = x + dx * r, pz = z + dz * r;
      return !col.solidAt(px, pz, 0.5) &&
        !world.water.some((w) => pointInRing(px, pz, w.p)) &&
        !(world.parking || []).some((a) => pointInRing(px, pz, a.p || a)) &&
        Math.abs(terrain.heightAt(px, pz) - terrain.heightAt(x, z)) < 0.6;
    });
  for (let d = 0; d <= 90; d += 2)
    for (let i = 0; i < (d ? 24 : 1); i++) {
      const a = (i / 24) * Math.PI * 2, x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d;
      if (free(x, z)) return [x, z];
    }
  console.warn("Tiada kawasan lapang berdekatan", tx, tz);
  return [tx, tz];
}
