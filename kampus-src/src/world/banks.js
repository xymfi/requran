// The blue railings along the open drains and streams (UPGRADE-PLAN.md Phase C,
// reference/STUDY.md §5). One merged mesh. ?banks=0 turns them off.
import * as THREE from "three/webgpu";
import { groundRoads, RoadGrid } from "./roadgrid.js";
import { pointInRing, pointInPoly, bbox } from "./geo.js";

export function buildBanks(world, terrain) {
  const group = new THREE.Group(), stats = { rails: 0 };
  group.name = "banks";
  group.userData.stats = stats;
  if (new URLSearchParams(location.search).get("banks") === "0") return group;
  const roads = groundRoads(world), paths = new RoadGrid(world.paths.filter((p) => !p.u));
  const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
  const blds = world.buildings.map((b) => ({ r: b.p, b: bbox(b.p) })), lots = world.parking.map((p) => ({ p, b: bbox(p.p) }));
  const inB = (x, z, b, m = 0) => x > b[0] - m && x < b[2] + m && z > b[1] - m && z < b[3] + m;
  const blocked = (x, z) => blds.some(({ r, b }) => inB(x, z, b, 1) && pointInRing(x, z, r)) || lots.some(({ p, b }) => inB(x, z, b) && pointInPoly(x, z, p)) || world.water.some((w) => pointInPoly(x, z, w));
  const H = (x, z) => terrain.heightAt(x, z);

  const mk = () => ({ pos: [], idx: [] });
  const rail = mk();
  const box = (o, a, b, w, y0a, y1a, y0b, y1b) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = (dz / l) * w, nz = (-dx / l) * w;
    const v = [[a[0] + nx, y0a, a[1] + nz], [a[0] - nx, y0a, a[1] - nz], [b[0] - nx, y0b, b[1] - nz], [b[0] + nx, y0b, b[1] + nz], [a[0] + nx, y1a, a[1] + nz], [a[0] - nx, y1a, a[1] - nz], [b[0] - nx, y1b, b[1] - nz], [b[0] + nx, y1b, b[1] + nz]];
    for (const f of [[0, 3, 7, 4], [2, 1, 5, 6], [4, 7, 6, 5], [1, 0, 4, 5], [3, 2, 6, 7]]) {
      const k = o.pos.length / 3;
      for (const i of f) o.pos.push(...v[i]);
      o.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
  };

  // ---------- blue railings along the streams ----------
  for (const s of world.streams) {
    if (s.u) continue;
    const pts = resample(s.p, 2.4), g = s.gorge;
    for (const sd of [1, -1]) {
      let run = [];
      const flush = () => {
        // a few metres of railing on their own look like a leftover
        if (run.length >= 6) run.forEach((cur, k) => {
          const [x, z] = cur.p, prev = run[k - 1];
          box(rail, [x - 0.03, z], [x + 0.03, z], 0.03, cur.y - 0.2, cur.y + 1, cur.y - 0.2, cur.y + 1);
          if (!prev) return;
          stats.rails++;
          for (const h of [0.94, 0.52, 0.16]) box(rail, prev.p, cur.p, 0.02, prev.y + h, prev.y + h + 0.05, cur.y + h, cur.y + h + 0.05);
        });
        run = [];
      };
      for (let i = 0; i < pts.length; i++) {
        const o = pts[Math.max(0, i - 1)], q = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1;
        const off = Math.max(1.6, s.w) / 2 + 0.45, x = pts[i][0] + ((q[1] - o[1]) / l) * sd * off, z = pts[i][1] - ((q[0] - o[0]) / l) * sd * off;
        const ok = inCampus(x, z) && !(g && x > g.x0 && x < g.x1 && z > g.z0 && z < g.z1) && !roads.on(x, z, null, 0.6) && !paths.on(x, z, null, 0.4) && !blocked(x, z);
        if (ok) run.push({ p: [x, z], y: H(x, z) });
        else flush();
      }
      flush();
    }
  }
  const mesh = (o, mat, name) => {
    if (!o.idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(o.pos, 3));
    g.setIndex(o.idx);
    g.computeVertexNormals();
    group.add(Object.assign(new THREE.Mesh(g, mat), { name, receiveShadow: true }));
  };
  mesh(rail, new THREE.MeshStandardMaterial({ color: 0x3673b5, roughness: 0.55, side: THREE.DoubleSide }), "railings");
  return group;
}

function resample(p, step) {
  const out = [p[0]];
  let left = step;
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i], len = Math.hypot(bx - ax, bz - az);
    let s = left;
    for (; s < len; s += step) out.push([ax + ((bx - ax) * s) / len, az + ((bz - az) * s) / len]);
    left = s - len;
  }
  out.push(p.at(-1));
  return out;
}
