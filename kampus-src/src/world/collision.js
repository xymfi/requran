// 2D collision against building footprints and lakes (spatial hash grid),
// plus walkable bridge decks and the camera line-of-sight test.
import { WORLD } from "../config.js";
import { pointInRing, pointInPoly, closestOnRing, bbox, centroid } from "./geo.js";

const CELL = 24;

export class Collision {
  // walls: no-go segments {ax, az, bx, bz, hw} (fenced highways) — pushed out like a capsule
  // circles: {x, z, r} solid posts (tree trunks)
  constructor(world, terrain, decks, walls = [], circles = []) {
    this.terrain = terrain;
    this.decks = decks;
    this.grid = new Map();
    this.boundary = world.boundary;
    // moving obstacles (traffic, buses, pedestrians), refilled every frame: {x, y, z, r}
    this.dynamic = [];
    for (const c of circles) this.insert({ kind: "c", c, box: [c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r] });
    for (const s of walls)
      this.insert({ kind: "s", seg: s, box: [Math.min(s.ax, s.bx) - s.hw, Math.min(s.az, s.bz) - s.hw, Math.max(s.ax, s.bx) + s.hw, Math.max(s.az, s.bz) + s.hw] });
    this.named = [];
    for (const b of world.buildings) {
      this.insert({ kind: "b", ring: b.p, holes: b.h, top: b.top, box: bbox(b.p) });
      if (b.n) this.named.push({ name: b.n, c: centroid(b.p), r: Math.max(...bbox(b.p).map((v, i, a) => (i < 2 ? 0 : v - a[i - 2]))) / 2 });
    }
    for (const w of world.water) this.insert({ kind: "w", ring: w.p, holes: w.h, poly: w, level: w.level, box: bbox(w.p) });
    for (const d of decks) this.insert({ kind: "d", deck: d, box: [Math.min(d.ax, d.bx) - d.hw, Math.min(d.az, d.bz) - d.hw, Math.max(d.ax, d.bx) + d.hw, Math.max(d.az, d.bz) + d.hw] });
  }

  insert(item) {
    const [a, b, c, d] = item.box;
    for (let i = Math.floor(a / CELL); i <= Math.floor(c / CELL); i++)
      for (let j = Math.floor(b / CELL); j <= Math.floor(d / CELL); j++) {
        const k = i * 100003 + j;
        let list = this.grid.get(k);
        if (!list) this.grid.set(k, (list = []));
        list.push(item);
      }
  }

  near(x, z, r = 0) {
    const out = new Set();
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const list = this.grid.get(i * 100003 + j);
        if (list) for (const it of list) out.add(it);
      }
    return out;
  }

  // Bridge deck height under (x, z), or -Infinity
  deckAt(x, z, maxY = Infinity) {
    let best = -Infinity;
    for (const it of this.near(x, z)) {
      if (it.kind !== "d") continue;
      const d = it.deck;
      const ex = d.bx - d.ax, ez = d.bz - d.az, len2 = ex * ex + ez * ez;
      let t = ((x - d.ax) * ex + (z - d.az) * ez) / len2;
      if (t < -0.05 || t > 1.05) continue;
      t = Math.max(0, Math.min(1, t));
      const dist = Math.hypot(x - (d.ax + ex * t), z - (d.az + ez * t));
      if (dist <= d.hw && d.y <= maxY && d.y > best) best = d.y;
    }
    return best;
  }

  groundAt(x, z, fromY = Infinity) {
    return Math.max(this.terrain.heightAt(x, z), this.deckAt(x, z, fromY + 0.6));
  }

  // Push a circle (x, z, r) out of buildings and lakes. Mutates and returns pos.
  // `self`: a moving body resolving itself skips its own entry in `dynamic`
  resolve(pos, r, y, self = null) {
    const onDeck = this.deckAt(pos.x, pos.z, y + 0.6) > -Infinity;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const it of this.near(pos.x, pos.z, r)) {
        if (it.kind === "d") continue;
        if (it.kind === "c") {
          const dx = pos.x - it.c.x, dz = pos.z - it.c.z, d0 = Math.hypot(dx, dz), rr = it.c.r + r;
          if (d0 < rr && d0 > 1e-4) { pos.x = it.c.x + (dx / d0) * rr; pos.z = it.c.z + (dz / d0) * rr; moved = true; }
          continue;
        }
        if (it.kind === "s") {
          const s = it.seg, ex = s.bx - s.ax, ez = s.bz - s.az, len2 = ex * ex + ez * ez || 1e-9;
          const t = Math.max(0, Math.min(1, ((pos.x - s.ax) * ex + (pos.z - s.az) * ez) / len2));
          const cx = s.ax + ex * t, cz = s.az + ez * t, dx = pos.x - cx, dz = pos.z - cz;
          const d0 = Math.hypot(dx, dz), rr = s.hw + r;
          if (d0 < rr) {
            // push to the side the player came from (perpendicular to the road)
            let nx = dx, nz = dz, nl = d0;
            if (nl < 1e-4) { nx = -ez; nz = ex; nl = Math.hypot(nx, nz); }
            pos.x = cx + (nx / nl) * rr;
            pos.z = cz + (nz / nl) * rr;
            moved = true;
          }
          continue;
        }
        if (it.kind === "w" && onDeck) continue;
        if (it.kind === "b" && y > it.top - 0.1) continue;
        const [a, b, c, d] = it.box;
        if (pos.x < a - r || pos.x > c + r || pos.z < b - r || pos.z > d + r) continue;
        const rings = [it.ring, ...(it.holes || [])];
        const inside = it.kind === "w" ? pointInPoly(pos.x, pos.z, it.poly) : pointInRing(pos.x, pos.z, it.ring) && !(it.holes || []).some((h) => pointInRing(pos.x, pos.z, h));
        let best = null;
        for (const ring of rings) {
          const cp = closestOnRing(pos.x, pos.z, ring);
          if (!best || cp[2] < best[2]) best = cp;
        }
        // lakes: keep a little shoreline so you stop at the water's edge
        const rr = it.kind === "w" ? r + 0.2 : r;
        if (inside) {
          const dx = best[0] - pos.x, dz = best[1] - pos.z, d0 = best[2] || 1e-6;
          pos.x = best[0] + (dx / d0) * rr;
          pos.z = best[1] + (dz / d0) * rr;
          moved = true;
        } else if (best[2] < rr) {
          const dx = pos.x - best[0], dz = pos.z - best[1], d0 = best[2] || 1e-6;
          pos.x = best[0] + (dx / d0) * rr;
          pos.z = best[1] + (dz / d0) * rr;
          moved = true;
        }
      }
      for (const c of this.dynamic) {
        if (Math.abs(c.y - y) > 2.5 || (self && c.owner === self)) continue;
        const dx = pos.x - c.x, dz = pos.z - c.z, rr = c.r + r, d2 = dx * dx + dz * dz;
        if (d2 < rr * rr && d2 > 1e-8) {
          const d0 = Math.sqrt(d2);
          pos.x = c.x + (dx / d0) * rr;
          pos.z = c.z + (dz / d0) * rr;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return pos;
  }

  // Is (x, z) inside a solid building, a lake or a post? (for placing props and NPC paths)
  solidAt(x, z, pad = 0) {
    for (const it of this.near(x, z, pad)) {
      if (it.kind === "c") { if (Math.hypot(x - it.c.x, z - it.c.z) < it.c.r + pad) return true; continue; }
      if (it.kind === "s") {
        const s = it.seg, ex = s.bx - s.ax, ez = s.bz - s.az, len2 = ex * ex + ez * ez || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - s.ax) * ex + (z - s.az) * ez) / len2));
        if (Math.hypot(x - s.ax - ex * t, z - s.az - ez * t) < s.hw + pad) return true;
        continue;
      }
      if (it.kind === "d" || (it.kind === "b" && it.top === -Infinity)) continue;
      const [a, b, c, d] = it.box;
      if (x < a - pad || x > c + pad || z < b - pad || z > d + pad) continue;
      const inside = it.kind === "w" ? pointInPoly(x, z, it.poly) : pointInRing(x, z, it.ring) && !(it.holes || []).some((h) => pointInRing(x, z, h));
      if (inside) return it.kind === "w" ? this.deckAt(x, z) === -Infinity : true;
      if (pad && closestOnRing(x, z, it.ring)[2] < pad) return true;
    }
    return false;
  }

  addCircle(c) { this.insert({ kind: "c", c, box: [c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r] }); }

  // Keep the player within the campus outline (+ margin). Returns true if pushed back.
  keepInCampus(pos) {
    if (this.boundary.some((r) => pointInRing(pos.x, pos.z, r))) return false;
    let cx = 0, cz = 0, d = Infinity;
    for (const r of this.boundary) {
      const c = closestOnRing(pos.x, pos.z, r);
      if (c[2] < d) [cx, cz, d] = c;
    }
    const m = WORLD.campusMargin;
    if (d <= m) return d > m * 0.5;
    pos.x = cx + ((pos.x - cx) / d) * m;
    pos.z = cz + ((pos.z - cz) / d) * m;
    return true;
  }

  // Fraction (0..1) along a→b before the line of sight hits a building or the ground
  lineOfSight(ax, ay, az, bx, by, bz) {
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    const steps = Math.max(4, Math.ceil(len / 0.4));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
      if (y < this.terrain.heightAt(x, z) + 0.3) return Math.max(0, (s - 1) / steps);
      for (const it of this.near(x, z)) {
        if (it.kind !== "b" || y > it.top) continue;
        const [a, b, c, d] = it.box;
        if (x < a || x > c || z < b || z > d) continue;
        if (pointInRing(x, z, it.ring)) return Math.max(0, (s - 1) / steps);
      }
    }
    return 1;
  }

  // Name of the closest named building within reach (for the location label)
  placeName(x, z) {
    let best = null, bd = Infinity;
    for (const n of this.named) {
      const d = Math.hypot(n.c[0] - x, n.c[1] - z) - n.r;
      if (d < bd) { bd = d; best = n; }
    }
    return bd < 25 ? best.name : null;
  }
}
