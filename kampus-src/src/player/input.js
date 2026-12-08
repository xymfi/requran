// Keyboard + mouse + touch input, merged into one per-frame state.
export class Input {
  constructor(canvas, touchRoot) {
    this.keys = new Set();
    this.look = { dx: 0, dy: 0 };
    this.zoom = 0;
    this.jumpQueued = false;
    this.runToggle = false;
    this.stick = { x: 0, y: 0, active: false };
    this.lastLookTime = -1e9;
    this.onKey = null; // (code) => void, for one-shot keys like M / H

    addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.keys.add(e.code);
      if (e.code === "Space") { this.jumpQueued = true; e.preventDefault(); }
      if (!e.repeat) this.onKey?.(e.code);
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.keys.clear());

    // Mouse: click to capture the pointer, or drag to look
    let dragging = false;
    canvas.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
        canvas.requestPointerLock()?.catch?.(() => {});
      }
      dragging = true;
    });
    addEventListener("mouseup", () => (dragging = false));
    addEventListener("mousemove", (e) => {
      if (document.pointerLockElement === canvas || dragging) {
        this.look.dx += e.movementX;
        this.look.dy += e.movementY;
        this.lastLookTime = performance.now();
      }
    });
    canvas.addEventListener("wheel", (e) => { this.zoom += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });

    this.setupTouch(canvas, touchRoot);
  }

  setupTouch(canvas, root) {
    const base = root.querySelector(".stick"), knob = root.querySelector(".knob");
    let stickId = null, lookId = null, sx = 0, sy = 0, lx = 0, ly = 0;
    const R = 55;
    canvas.addEventListener("touchstart", (e) => {
      for (const t of e.changedTouches) {
        if (t.clientX < innerWidth * 0.45 && stickId === null) {
          stickId = t.identifier; sx = t.clientX; sy = t.clientY;
          base.style.transform = `translate(${sx - 60}px, ${sy - 60}px)`;
          base.classList.add("on");
          this.stick.active = true;
        } else if (lookId === null) {
          lookId = t.identifier; lx = t.clientX; ly = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener("touchmove", (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === stickId) {
          let dx = t.clientX - sx, dy = t.clientY - sy;
          const d = Math.hypot(dx, dy);
          if (d > R) { dx *= R / d; dy *= R / d; }
          this.stick.x = dx / R; this.stick.y = dy / R;
          knob.style.transform = `translate(${dx}px, ${dy}px)`;
        } else if (t.identifier === lookId) {
          this.look.dx += (t.clientX - lx) * 1.6; this.look.dy += (t.clientY - ly) * 1.6;
          lx = t.clientX; ly = t.clientY;
          this.lastLookTime = performance.now();
        }
      }
      e.preventDefault();
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === stickId) {
          stickId = null; this.stick.x = this.stick.y = 0; this.stick.active = false;
          knob.style.transform = ""; base.classList.remove("on");
        }
        if (t.identifier === lookId) lookId = null;
      }
    };
    canvas.addEventListener("touchend", end);
    canvas.addEventListener("touchcancel", end);

    const btn = (sel, fn) => {
      const el = root.querySelector(sel);
      el.addEventListener("touchstart", (e) => { fn(el); e.preventDefault(); e.stopPropagation(); }, { passive: false });
      el.addEventListener("click", () => fn(el));
    };
    btn(".b-jump", () => (this.jumpQueued = true));
    btn(".b-run", (el) => { this.runToggle = !this.runToggle; el.classList.toggle("on", this.runToggle); });
    btn(".b-ride", () => this.onKey?.("KeyF"));
  }

  // Movement in camera space: x = right, y = forward (both -1..1)
  move() {
    const k = this.keys;
    let x = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
    let y = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
    if (this.stick.active) { x = this.stick.x; y = -this.stick.y; }
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    return { x, y };
  }

  running() {
    return this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.runToggle || Math.hypot(this.stick.x, this.stick.y) > 0.92;
  }

  consumeLook() {
    const l = { ...this.look };
    this.look.dx = this.look.dy = 0;
    return l;
  }
  consumeZoom() { const z = this.zoom; this.zoom = 0; return z; }
  consumeJump() { const j = this.jumpQueued; this.jumpQueued = false; return j; }
}
