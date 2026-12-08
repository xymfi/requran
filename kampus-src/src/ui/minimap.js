// Circular minimap (rotates with the camera) and a full-screen campus map.
export class Minimap {
  constructor(el, fullEl, mapCanvas, pxPerMetre, terrain) {
    this.el = el;
    this.ctx = el.getContext("2d");
    this.map = mapCanvas;
    this.k = pxPerMetre;
    this.x0 = terrain.x0;
    this.z0 = terrain.z0;
    this.radiusM = 110; // metres shown from centre to edge
    this.fullEl = fullEl;
    this.fullCanvas = fullEl.querySelector("canvas");
  }

  toPx(x, z) { return [(x - this.x0) * this.k, (z - this.z0) * this.k]; }

  // Paint the bus route and stops onto the map once (it is shared by both maps)
  paintBusLine(line) {
    const c = this.map.getContext("2d"), k = this.k;
    c.save();
    c.lineJoin = c.lineCap = "round";
    c.strokeStyle = "rgba(242, 193, 46, 0.9)";
    c.lineWidth = Math.max(2, 2.2 * k);
    c.setLineDash([6 * k, 4 * k]);
    c.beginPath();
    for (const e of line.loop) e.pts.forEach(([x, z], i) => { const [px, pz] = this.toPx(x, z); i ? c.lineTo(px, pz) : c.moveTo(px, pz); });
    c.stroke();
    c.setLineDash([]);
    for (const s of line.stops) {
      const [px, pz] = this.toPx(s.wx, s.wz);
      c.fillStyle = "#2a5fb0"; c.strokeStyle = "#fff"; c.lineWidth = Math.max(1.5, 1.2 * k);
      c.beginPath(); c.arc(px, pz, Math.max(3, 3.2 * k), 0, Math.PI * 2); c.fill(); c.stroke();
    }
    c.restore();
  }

  draw(player, camYaw, targets = [], extras = []) {
    const c = this.ctx, W = this.el.width, R = W / 2;
    // zoom out with speed so riders see further ahead
    const want = 110 + Math.min(1, (player.speed || 0) / 20) * 140;
    this.radiusM += (want - this.radiusM) * 0.05;
    c.save();
    c.clearRect(0, 0, W, W);
    c.beginPath();
    c.arc(R, R, R, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = "#6f9a52";
    c.fillRect(0, 0, W, W);
    c.translate(R, R);
    c.rotate(camYaw);
    const s = R / this.radiusM / this.k; // map px → minimap px
    c.scale(s, s);
    const [px, pz] = this.toPx(player.pos.x, player.pos.z);
    c.drawImage(this.map, -px, -pz);
    c.restore();

    // player arrow (map is rotated so the camera always looks "up")
    c.save();
    c.translate(R, R);
    c.rotate(camYaw - player.yaw + Math.PI);
    c.fillStyle = "#ffd23f";
    c.strokeStyle = "#1d1d1d";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, -9); c.lineTo(7, 7); c.lineTo(0, 3); c.lineTo(-7, 7); c.closePath();
    c.fill(); c.stroke();
    c.restore();

    // buses (yellow squares) and other live markers
    {
      const ca = Math.cos(camYaw), sa = Math.sin(camYaw), k = R / this.radiusM;
      for (const m of extras) {
        const dx = m.x - player.pos.x, dz = m.z - player.pos.z;
        const mx = (dx * ca - dz * sa) * k, my = (dx * sa + dz * ca) * k;
        if (Math.hypot(mx, my) > R - 6) continue;
        c.fillStyle = m.color || "#f2c12e"; c.strokeStyle = "#1d1d1d"; c.lineWidth = 1.5;
        c.fillRect(R + mx - 4, R + my - 4, 8, 8); c.strokeRect(R + mx - 4, R + my - 4, 8, 8);
      }
    }

    // halaqah mats: red "H" circles
    {
      const ca = Math.cos(camYaw), sa = Math.sin(camYaw), k = R / this.radiusM;
      for (const h of [...(this.halaqah || []), ...(this.checkpoint ? [this.checkpoint] : [])]) {
        const dx = h.x - player.pos.x, dz = h.z - player.pos.z;
        const mx = (dx * ca - dz * sa) * k, my = (dx * sa + dz * ca) * k;
        if (Math.hypot(mx, my) <= R - 9) this.pin(c, R + mx, R + my, h);
      }
    }

    // mission targets: gold diamonds, pinned to the rim when off the map
    for (const tg of targets) {
      const dx = tg.x - player.pos.x, dz = tg.z - player.pos.z;
      const ca = Math.cos(camYaw), sa = Math.sin(camYaw);
      let mx = (dx * ca - dz * sa) * (R / this.radiusM), my = (dx * sa + dz * ca) * (R / this.radiusM);
      const d = Math.hypot(mx, my), edge = R - 10;
      if (d > edge) { mx *= edge / d; my *= edge / d; }
      c.save();
      c.translate(R + mx, R + my);
      c.rotate(Math.PI / 4);
      c.fillStyle = "#ffd23f"; c.strokeStyle = "#1d1d1d"; c.lineWidth = 2;
      c.fillRect(-6, -6, 12, 12); c.strokeRect(-6, -6, 12, 12);
      c.restore();
    }

    // north marker on the rim
    const nx = R + Math.sin(camYaw) * (R - 12), ny = R - Math.cos(camYaw) * (R - 12);
    c.fillStyle = "#1d1d1d";
    c.beginPath(); c.arc(nx, ny, 9, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#fff";
    c.font = "bold 11px DM Sans, sans-serif";
    c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText("U", nx, ny + 0.5);
  }

  pin(c, x, y, h = {}) {
    c.fillStyle = h.color || "#a33b3b"; c.strokeStyle = "#fff"; c.lineWidth = 2;
    c.beginPath(); c.arc(x, y, 8, 0, Math.PI * 2); c.fill(); c.stroke();
    c.fillStyle = "#fff"; c.font = "bold 10px DM Sans, sans-serif";
    c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(h.letter || "H", x, y + 0.5);
  }

  toggleFull(player, extras = []) {
    const open = this.fullEl.hidden;
    this.fullEl.hidden = !open;
    if (open) this.drawFull(player, extras);
    return open;
  }

  drawFull(player, extras = []) {
    const cv = this.fullCanvas, c = cv.getContext("2d");
    const box = this.fullEl.getBoundingClientRect();
    const scale = Math.min((box.width - 32) / this.map.width, (box.height - 90) / this.map.height);
    cv.width = Math.round(this.map.width * scale);
    cv.height = Math.round(this.map.height * scale);
    c.drawImage(this.map, 0, 0, cv.width, cv.height);
    for (const m of extras) {
      const [mx, mz] = this.toPx(m.x, m.z);
      c.fillStyle = m.color || "#f2c12e"; c.strokeStyle = "#1d1d1d"; c.lineWidth = 1.5;
      c.fillRect(mx * scale - 5, mz * scale - 5, 10, 10); c.strokeRect(mx * scale - 5, mz * scale - 5, 10, 10);
    }
    const at = (m) => this.toPx(m.x, m.z).map((v) => v * scale);
    for (const m of this.cards?.() || []) {
      const [x, y] = at(m);
      c.fillStyle = "#45c4a0"; c.strokeStyle = "#1d1d1d"; c.lineWidth = 1.5;
      c.fillRect(x - 3, y - 4, 6, 8); c.strokeRect(x - 3, y - 4, 6, 8);
    }
    const labels = [];
    for (const h of [...(this.halaqah || []), ...(this.checkpoint ? [this.checkpoint] : [])]) {
      const [x, y] = at(h);
      this.pin(c, x, y, h);
      c.font = "bold 11px DM Sans, sans-serif";
      c.lineWidth = 3; c.strokeStyle = "#fff"; c.fillStyle = "#5c1f1f";
      // put the name under the pin if the space above is taken
      const w = c.measureText(h.name).width;
      const hit = (ly) => labels.some((l) => Math.abs(l.y - ly) < 13 && Math.abs(l.x - x) < (l.w + w) / 2);
      const ly = hit(y - 15) ? y + 17 : y - 15;
      labels.push({ x, y: ly, w });
      c.strokeText(h.name, x, ly); c.fillText(h.name, x, ly);
    }
    for (const m of this.goals?.() || []) {
      const [x, y] = at(m);
      c.strokeStyle = "#ffd23f"; c.lineWidth = 3;
      c.beginPath(); c.arc(x, y, 12, 0, Math.PI * 2); c.stroke();
    }
    const [px, pz] = this.toPx(player.pos.x, player.pos.z);
    c.fillStyle = "#ffd23f";
    c.strokeStyle = "#1d1d1d";
    c.lineWidth = 3;
    c.beginPath();
    c.arc(px * scale, pz * scale, 8, 0, Math.PI * 2);
    c.fill(); c.stroke();
  }
}
