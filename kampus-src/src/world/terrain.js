// Heightfield built from the Copernicus DEM grid, carved for lakes,
// rendered as one mesh that uses the painted ground texture.
import * as THREE from "three/webgpu";
import { WORLD } from "../config.js";
import { pointInPoly, closestOnRing, bbox } from "./geo.js";

export class Terrain {
  constructor(dem, cell) {
    const S = WORLD.scale;
    this.dem = dem;
    this.cell = cell;
    this.x0 = dem.x0 * S;
    this.z0 = dem.z0 * S;
    this.width = (dem.nx - 1) * dem.cell * S;
    this.depth = (dem.nz - 1) * dem.cell * S;
    this.nx = Math.floor(this.width / cell) + 1;
    this.nz = Math.floor(this.depth / cell) + 1;
    this.H = new Float32Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++)
      for (let i = 0; i < this.nx; i++) this.H[j * this.nx + i] = this.rawHeight(this.x0 + i * cell, this.z0 + j * cell);
  }

  // Smooth DEM height at game-space (x, z), before carving
  rawHeight(x, z) {
    const d = this.dem, S = WORLD.scale;
    const fx = (x / S - d.x0) / d.cell, fz = (z / S - d.z0) / d.cell;
    const i = Math.max(0, Math.min(d.nx - 2, Math.floor(fx))), j = Math.max(0, Math.min(d.nz - 2, Math.floor(fz)));
    const tx = Math.min(1, Math.max(0, fx - i)), tz = Math.min(1, Math.max(0, fz - j));
    const h = d.h, n = d.nx;
    const a = h[j * n + i], b = h[j * n + i + 1], c = h[(j + 1) * n + i], e = h[(j + 1) * n + i + 1];
    return (((a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + e * tx) * tz) / 10) * WORLD.vscale;
  }

  // Height of the rendered mesh at (x, z) — same triangle split as the geometry
  heightAt(x, z) {
    const fx = (x - this.x0) / this.cell, fz = (z - this.z0) / this.cell;
    const i = Math.max(0, Math.min(this.nx - 2, Math.floor(fx))), j = Math.max(0, Math.min(this.nz - 2, Math.floor(fz)));
    const tx = Math.min(1, Math.max(0, fx - i)), tz = Math.min(1, Math.max(0, fz - j));
    const H = this.H, n = this.nx;
    if (this.moved?.has(j * n + i)) { const y = this.movedHeight(x, z, j * n + i); if (y !== null) return y; }
    const a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
    // quad split along a–d diagonal
    return tx > tz ? a + (b - a) * tx + (d - b) * tz : a + (d - c) * tx + (c - a) * tz;
  }

  // Level the ground across each road, so roads run along slopes like cut-and-fill ones and
  // do not tilt sideways. The road keeps the height of its own centre line; the verge blends
  // back into the hill. Bridges and tunnels are left out.
  gradeRoads(roads) {
    const c = this.cell, n = this.H.length;
    const sw = new Float32Array(n), sh = new Float32Array(n), top = new Float32Array(n);
    for (const r of roads) {
      const inner = r.w / 2 + c * 0.7, reach = inner + c * 1.5;
      const near = new Map(); // vertex → [distance, height of the nearest centre-line point]
      for (let i = 1; i < r.p.length; i++) {
        const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1e-9;
        const i0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.floor((Math.max(ax, bx) + reach - this.x0) / c));
        const j0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach - this.z0) / c)), j1 = Math.min(this.nz - 1, Math.floor((Math.max(az, bz) + reach - this.z0) / c));
        for (let j = j0; j <= j1; j++)
          for (let k = i0; k <= i1; k++) {
            const x = this.x0 + k * c, z = this.z0 + j * c;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
            const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz);
            const v = j * this.nx + k;
            if (d < reach && d < (near.get(v)?.[0] ?? Infinity)) near.set(v, [d, px, pz]);
          }
      }
      for (const [v, [d, px, pz]] of near) {
        const f = Math.max(0, Math.min(1, (reach - d) / (reach - inner))), w = f * f * (3 - 2 * f);
        const g = (w * w) / (0.3 + d); // where roads meet, the nearest one decides
        sw[v] += g; sh[v] += g * this.rawHeight(px, pz); top[v] = Math.max(top[v], w);
      }
    }
    for (let v = 0; v < n; v++) if (sw[v] > 0) this.H[v] += (sh[v] / sw[v] - this.H[v]) * top[v];
  }

  // Lower the ground inside lakes; returns the water level of each polygon. Grid vertices next
  // to the shore are moved onto it, so the bank follows the mapped outline and not the grid.
  carveWater(waterPolys) {
    const c = this.cell;
    this.snap = new Map(); // vertex → [x, z]
    for (const w of waterPolys) {
      let level = Infinity;
      for (const [x, z] of w.p) level = Math.min(level, this.rawHeight(x, z));
      level -= 0.4;
      w.level = level;
      const [ax, az, bx, bz] = bbox(w.p);
      const m = Math.max(12, c * 2);
      const i0 = Math.max(0, Math.floor((ax - m - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((bx + m - this.x0) / c));
      const j0 = Math.max(0, Math.floor((az - m - this.z0) / c)), j1 = Math.min(this.nz - 1, Math.ceil((bz + m - this.z0) / c));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const x = this.x0 + i * c, z = this.z0 + j * c, k = j * this.nx + i;
          const [sx, sz, d] = closestOnRing(x, z, w.p);
          if (d < c * 0.5) {
            this.snap.set(k, [sx, sz]);
            this.H[k] = level + 0.06;
          } else if (pointInPoly(x, z, w)) {
            this.H[k] = Math.min(this.H[k], level - 0.6 - Math.min(2.4, d * 0.25));
          } else if (d < m) {
            // an even bank: height by distance from the shore, or the grid shows as ripples
            this.H[k] = Math.min(this.H[k], level + 0.25 + d * 0.42);
            if (d < c * 1.5) this.H[k] = Math.max(this.H[k], level + 0.25);
          }
        }
    }
    // sharp corners of the outline get a grid vertex of their own
    for (const w of waterPolys)
      w.p.forEach((q, i) => {
        const o = w.p[(i + w.p.length - 1) % w.p.length], r = w.p[(i + 1) % w.p.length];
        const a = Math.atan2(q[1] - o[1], q[0] - o[0]), b = Math.atan2(r[1] - q[1], r[0] - q[0]);
        if (Math.cos(a - b) > 0.87) return;
        const k = Math.round((q[1] - this.z0) / c) * this.nx + Math.round((q[0] - this.x0) / c);
        this.snap.set(k, [q[0], q[1]]);
        this.H[k] = w.level + 0.06;
      });
    // cells whose corners moved: heightAt() searches their triangles
    this.moved = new Set();
    for (const k of this.snap.keys()) for (const a of [0, 1, 2]) for (const b of [0, 1, 2]) this.moved.add(k + (a - 1) - 1 + (b - 1) * this.nx).add(k + (a - 1) + (b - 1) * this.nx);
  }

  // Height inside the triangles around cell k, with the moved shore vertices (or null)
  movedHeight(x, z, k) {
    const n = this.nx, P = (v) => this.snap.get(v) || [this.x0 + (v % n) * this.cell, this.z0 + Math.floor(v / n) * this.cell];
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const a = k + di + dj * n;
        if (a < 0 || a + n + 1 >= this.H.length) continue;
        for (const [p, q, r] of [[a, a + n, a + n + 1], [a, a + n + 1, a + 1]]) {
          const A = P(p), B = P(q), C = P(r);
          const den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
          if (Math.abs(den) < 1e-6) continue;
          const u = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (z - C[1])) / den, v = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (z - C[1])) / den;
          if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) return u * this.H[p] + v * this.H[q] + (1 - u - v) * this.H[r];
        }
      }
    return null;
  }

  buildMesh(groundTexture, material = null) {
    const { nx, nz, cell, x0, z0 } = this;
    const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
    for (let j = 0, k = 0; j < nz; j++)
      for (let i = 0; i < nx; i++, k++) {
        const s = this.snap?.get(k), x = s ? s[0] : x0 + i * cell, z = s ? s[1] : z0 + j * cell;
        pos[k * 3] = x;
        pos[k * 3 + 1] = this.H[k];
        pos[k * 3 + 2] = z;
        uv[k * 2] = (x - x0) / this.width;
        uv[k * 2 + 1] = (z - z0) / this.depth;
      }
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
    for (let j = 0, t = 0; j < nz - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        // triangles (a, c, d) and (a, d, b) — counter-clockwise seen from above
        idx[t++] = a; idx[t++] = c; idx[t++] = d;
        idx[t++] = a; idx[t++] = d; idx[t++] = b;
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    const mat = material || new THREE.MeshStandardMaterial({ map: groundTexture, roughness: 0.95, metalness: 0 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.name = "terrain";
    // drawn after the other opaque meshes: the depth test then skips the ground hidden behind
    // buildings, trees and roads instead of shading it first (−1 ms a frame on high at 1080p)
    mesh.renderOrder = 1;
    return mesh;
  }
}
