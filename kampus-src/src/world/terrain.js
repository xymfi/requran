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
    const a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
    // quad split along a–d diagonal
    return tx > tz ? a + (b - a) * tx + (d - b) * tz : a + (d - c) * tx + (c - a) * tz;
  }

  // Lower the ground inside lakes; returns the water level of each polygon
  carveWater(waterPolys) {
    const c = this.cell;
    for (const w of waterPolys) {
      let level = Infinity;
      for (const [x, z] of w.p) level = Math.min(level, this.rawHeight(x, z));
      level -= 0.4;
      w.level = level;
      const [ax, az, bx, bz] = bbox(w.p);
      const m = c * 2;
      const i0 = Math.max(0, Math.floor((ax - m - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((bx + m - this.x0) / c));
      const j0 = Math.max(0, Math.floor((az - m - this.z0) / c)), j1 = Math.min(this.nz - 1, Math.ceil((bz + m - this.z0) / c));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const x = this.x0 + i * c, z = this.z0 + j * c, k = j * this.nx + i;
          if (pointInPoly(x, z, w)) {
            const d = closestOnRing(x, z, w.p)[2];
            this.H[k] = Math.min(this.H[k], level - 0.6 - Math.min(2.4, d * 0.25));
          } else if (closestOnRing(x, z, w.p)[2] < c * 1.5) {
            this.H[k] = Math.max(this.H[k], level + 0.25);
          }
        }
    }
  }

  buildMesh(groundTexture) {
    const { nx, nz, cell, x0, z0 } = this;
    const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
    for (let j = 0, k = 0; j < nz; j++)
      for (let i = 0; i < nx; i++, k++) {
        pos[k * 3] = x0 + i * cell;
        pos[k * 3 + 1] = this.H[k];
        pos[k * 3 + 2] = z0 + j * cell;
        uv[k * 2] = (i * cell) / this.width;
        uv[k * 2 + 1] = (j * cell) / this.depth;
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
    const mat = new THREE.MeshStandardMaterial({ map: groundTexture, roughness: 0.95, metalness: 0 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.name = "terrain";
    return mesh;
  }
}
