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

  draw(player, camYaw, targets = []) {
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

  toggleFull(player) {
    const open = this.fullEl.hidden;
    this.fullEl.hidden = !open;
    if (open) this.drawFull(player);
    return open;
  }

  drawFull(player) {
    const cv = this.fullCanvas, c = cv.getContext("2d");
    const box = this.fullEl.getBoundingClientRect();
    const scale = Math.min((box.width - 32) / this.map.width, (box.height - 90) / this.map.height);
    cv.width = Math.round(this.map.width * scale);
    cv.height = Math.round(this.map.height * scale);
    c.drawImage(this.map, 0, 0, cv.width, cv.height);
    const [px, pz] = this.toPx(player.pos.x, player.pos.z);
    c.fillStyle = "#ffd23f";
    c.strokeStyle = "#1d1d1d";
    c.lineWidth = 3;
    c.beginPath();
    c.arc(px * scale, pz * scale, 8, 0, Math.PI * 2);
    c.fill(); c.stroke();
  }
}
