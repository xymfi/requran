// Speech bubbles over NPC heads (DOM, projected from 3D each frame).
import * as THREE from "three/webgpu";

export class Bubbles {
  constructor(root, max = 4) {
    this.items = [];
    for (let i = 0; i < max; i++) {
      const el = document.createElement("div");
      el.className = "bubble";
      el.hidden = true;
      root.append(el);
      this.items.push({ el, t: 0, anchor: null });
    }
    this.v = new THREE.Vector3();
  }

  // anchor: () => [x, y, z] in world space (re-read every frame so it follows the speaker)
  show(anchor, text, secs = 2.6) {
    let it = this.items.find((b) => b.t <= 0) || this.items.reduce((a, b) => (a.t < b.t ? a : b));
    it.anchor = anchor;
    it.t = secs;
    it.el.textContent = text;
    it.el.hidden = false;
    it.el.classList.remove("pop");
    void it.el.offsetWidth;
    it.el.classList.add("pop");
  }

  update(dt, camera) {
    const W = innerWidth, H = innerHeight;
    for (const it of this.items) {
      if (it.t <= 0) continue;
      if ((it.t -= dt) <= 0) { it.el.hidden = true; continue; }
      const [x, y, z] = it.anchor();
      const d = camera.position.distanceTo(this.v.set(x, y, z));
      this.v.project(camera);
      const off = this.v.z > 1 || d > 40 || Math.abs(this.v.x) > 1.1 || Math.abs(this.v.y) > 1.1;
      it.el.style.visibility = off ? "hidden" : "visible";
      if (!off) it.el.style.transform = `translate(${((this.v.x + 1) / 2) * W}px, ${((1 - this.v.y) / 2) * H}px) translate(-50%, -100%)`;
      it.el.style.opacity = Math.min(1, it.t * 3);
    }
  }
}
