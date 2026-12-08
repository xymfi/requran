// Checkpoint at Dewan Tunku Canselor: the player signs their name and their latest
// Nur score goes on the carta (leaderboard): time, name, points. One row per name,
// replaced by the newest save. Kept on this device only (no server).
import * as THREE from "three/webgpu";

const KEY = "rq_gta_carta";
const $ = (s) => document.querySelector(s);

export function readCarta() {
  try {
    const a = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

const fmt = (t) => {
  const d = new Date(t), MS = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogos", "Sep", "Okt", "Nov", "Dis"];
  const h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
  return `${d.getDate()} ${MS[d.getMonth()]} · ${((h + 11) % 12) + 1}.${m} ${h < 12 ? "pg" : h < 14 ? "tgh" : h < 19 ? "ptg" : "mlm"}`;
};

export class Carta {
  // `at`: [x, z] of the checkpoint (open ground beside DTC)
  constructor({ at, terrain, scene, score, name }) {
    const [x, z] = at, y = terrain.heightAt(x, z);
    this.x = x;
    this.z = z;
    this.name = "Checkpoint DTC";
    this.score = score;
    this.on = { sign: () => {}, open: () => {}, name: () => {} };

    const g = new THREE.Group();
    g.position.set(x, y, z);
    const purple = 0x7b4fd6;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.14, 8, 36), new THREE.MeshBasicMaterial({ color: purple }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.25;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.2, 1.2, 50, 18, 1, true),
      new THREE.MeshBasicMaterial({ color: purple, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    );
    beam.position.y = 25;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.4, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.4 }));
    pole.position.set(1.2, 1.7, 0);
    // chequered finish flag
    const cv = document.createElement("canvas");
    cv.width = 64; cv.height = 40;
    const c = cv.getContext("2d");
    for (let i = 0; i < 8; i++) for (let j = 0; j < 5; j++) { c.fillStyle = (i + j) % 2 ? "#111" : "#fff"; c.fillRect(i * 8, j * 8, 8, 8); }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.flag = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.7), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide }));
    this.flag.position.set(1.75, 3.0, 0);
    g.add(ring, beam, pole, this.flag);
    scene.add(g);

    $("#ct-form").addEventListener("submit", (e) => { e.preventDefault(); this.submit(); });
    $("#ct-close").addEventListener("click", () => this.close());
    $("#ct-name").value = name || "";
  }

  near(p) { return Math.hypot(this.x - p.x, this.z - p.z) < 3.2; }

  update() {
    this.flag.rotation.y = Math.sin(performance.now() / 500) * 0.25;
  }

  open() {
    $("#ct-score").textContent = this.score();
    $("#ct-msg").textContent = "";
    this.render();
    $("#carta").hidden = false;
    this.on.open();
    if (!matchMedia("(pointer: coarse)").matches) $("#ct-name").focus();
  }

  close() {
    $("#ct-name").blur();
    $("#carta").hidden = true;
  }

  submit() {
    const name = $("#ct-name").value.trim().replace(/\s+/g, " ").slice(0, 16);
    if (!name) return;
    this.on.sign();
    const pts = this.score(), t = Date.now();
    $("#ct-score").textContent = pts;
    const rows = readCarta().filter((r) => r.name.toLowerCase() !== name.toLowerCase());
    rows.push({ name, pts, t });
    rows.sort((a, b) => b.pts - a.pts || a.t - b.t);
    try {
      localStorage.setItem(KEY, JSON.stringify(rows.slice(0, 100)));
    } catch {
      /* private mode: the carta just isn't kept */
    }
    this.mine = name;
    this.render();
    const rank = rows.findIndex((r) => r.name === name) + 1;
    $("#ct-msg").textContent = `Disimpan: ${name} · ${pts} Nur · tempat ke-${rank}`;
    this.on.name(name);
  }

  render() {
    const body = $("#ct-list tbody");
    body.textContent = "";
    const rows = readCarta();
    $("#ct-empty").hidden = rows.length > 0;
    rows.slice(0, 10).forEach((r, i) => {
      const tr = document.createElement("tr");
      if (this.mine && r.name === this.mine) tr.className = "me";
      for (const v of [i + 1, fmt(r.t), r.name, r.pts]) {
        const td = document.createElement("td");
        td.textContent = v;
        tr.append(td);
      }
      body.append(tr);
    });
  }
}
