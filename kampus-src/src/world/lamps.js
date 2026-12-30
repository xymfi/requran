// Street lamps along the campus roads. After dark the heads glow and a warm pool
// of light is painted on the ground under each one (one draped, additive mesh).
// On the high tier a few real point lights follow the lamps nearest the camera.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { uv, length, smoothstep, pow, color, float, vec3, instancedBufferAttribute } from "three/tsl";
import { QUALITY } from "../config.js";
import { NIGHT } from "./sky.js";
import { pointInRing } from "./geo.js";
import { groundRoads } from "./roadgrid.js";

const SPACING = 30, POLE = 6.2, POOL = 6.5;
const key = (p) => p[0].toFixed(2) + "," + p[1].toFixed(2);

export function buildLamps(world, terrain, col) {
  const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
  const roads = world.roads.filter((r) => !r.elevated && !r.u && !r.b && r.w >= 3.8 && !/^(motorway|trunk)/.test(r.k));
  // stay clear of junctions
  const count = new Map();
  for (const r of roads) for (const p of r.p) count.set(key(p), (count.get(key(p)) || 0) + 1);
  const junctions = [];
  for (const r of roads) for (const p of r.p) if (count.get(key(p)) >= 2) junctions.push(p);
  const nearJunction = (x, z) => junctions.some((p) => Math.abs(p[0] - x) < 9 && Math.abs(p[1] - z) < 9);

  const lamps = [], onRoad = groundRoads(world);
  const taken = (x, z) => lamps.some((l) => Math.abs(l.x - x) < 12 && Math.abs(l.z - z) < 12);
  for (const r of roads) {
    const side = r.o ? 1 : r.p.length % 2 ? 1 : -1; // one side per road, like most campus roads
    let acc = SPACING / 2;
    for (let i = 1; i < r.p.length; i++) {
      const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (; acc < len; acc += SPACING) {
        const cx = ax + dx * acc, cz = az + dz * acc;
        const off = r.w / 2 + 0.9, x = cx + dz * side * off, z = cz - dx * side * off;
        if (!inCampus(x, z) || nearJunction(cx, cz) || onRoad.on(x, z, null, 0.3) || col.solidAt(x, z, 0.6) || taken(x, z)) continue;
        // arm points back over the road
        lamps.push({ x, z, y: terrain.heightAt(x, z), ax: -dz * side, az: dx * side, main: !!r.n && r.w >= 5.5 && r.k !== "service" });
      }
      acc -= len;
    }
  }

  const group = new THREE.Group();
  group.name = "lamps";
  if (!lamps.length) return { group, lamps, update() {} };

  // poles + arms (instanced), heads (instanced, glowing)
  const poleGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.07, 0.11, POLE, 6).translate(0, POLE / 2, 0),
    new THREE.CylinderGeometry(0.05, 0.05, 1.5, 5).rotateX(Math.PI / 2).translate(0, POLE - 0.1, 0.7),
  ]);
  const headGeo = new THREE.BoxGeometry(0.34, 0.14, 0.62).translate(0, POLE - 0.18, 1.35);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x5d6368, roughness: 0.6, metalness: 0.4 });
  const headMat = new THREE.MeshStandardNodeMaterial({ color: 0xe8e4da, roughness: 0.4 });
  headMat.emissiveNode = color(0xffd9a0).mul(NIGHT.mul(3.0));
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, lamps.length);
  const heads = new THREE.InstancedMesh(headGeo, headMat, lamps.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  lamps.forEach((l, i) => {
    q.setFromAxisAngle(up, Math.atan2(l.ax, l.az));
    m4.compose(new THREE.Vector3(l.x, l.y - 0.1, l.z), q, one);
    poles.setMatrixAt(i, m4);
    heads.setMatrixAt(i, m4);
    l.hx = l.x + l.ax * 1.35; l.hz = l.z + l.az * 1.35; l.hy = l.y + POLE - 0.3;
  });
  for (const m of [poles, heads]) { m.computeBoundingSphere(); m.castShadow = QUALITY !== "low"; }
  group.add(poles, heads);

  // light pools: a small grid draped on the terrain under each head
  const pos = [], uvs = [], idx = [], N = 4;
  for (const l of lamps) {
    const base = pos.length / 3;
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const x = l.hx + (i / N - 0.5) * POOL * 2, z = l.hz + (j / N - 0.5) * POOL * 2;
        pos.push(x, terrain.heightAt(x, z) + 0.22, z);
        uvs.push(i / N, j / N);
      }
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const a = base + j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  pg.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  pg.setIndex(idx);
  const poolMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -12 });
  const fall = pow(smoothstep(0.5, 0.0, length(uv().sub(0.5))), float(1.6));
  poolMat.colorNode = vec3(1.0, 0.72, 0.38).mul(fall.mul(NIGHT).mul(0.55));
  const pools = new THREE.Mesh(pg, poolMat);
  pools.name = "lamp-pools";
  pools.renderOrder = 2;
  group.add(pools);

  // a soft glow round each lamp head: camera-facing sprites, one draw (cheaper than a bloom pass)
  const spots = new THREE.InstancedBufferAttribute(new Float32Array(lamps.flatMap((l) => [l.hx, l.hy + 0.05, l.hz])), 3);
  const haloMat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  haloMat.positionNode = instancedBufferAttribute(spots);
  haloMat.scaleNode = float(3.4);
  const away = smoothstep(0.5, 0, length(uv().sub(0.5)));
  haloMat.colorNode = vec3(1.0, 0.74, 0.42).mul(pow(away, 3).mul(0.5).add(pow(away, 12).mul(1.4))).mul(NIGHT);
  const halos = new THREE.Sprite(haloMat);
  halos.count = lamps.length;
  halos.frustumCulled = false;
  halos.renderOrder = 11;
  halos.name = "lamp-halos";
  group.add(halos);

  // real lights near the camera (high tier only)
  const lights = [];
  if (QUALITY !== "low")
    for (let i = 0; i < 4; i++) {
      const L = new THREE.PointLight(0xffc98a, 0, 16, 2);
      group.add(L);
      lights.push(L);
    }
  let t = 0;
  return {
    group, lamps,
    // lamp light reaching (x, z), 0 … 1, for people on the low tier, which has no real lights
    lightAt(x, z) {
      let b = 0;
      for (const l of lamps) { const d = Math.abs(l.hx - x) + Math.abs(l.hz - z); if (d < 9) b = Math.max(b, 1 - Math.hypot(l.hx - x, l.hz - z) / 7); }
      return Math.max(0, b);
    },
    update(dt, focus, night) {
      pools.visible = halos.visible = night > 0.02;
      if (!lights.length) return;
      if ((t -= dt) <= 0) {
        t = 0.4;
        const near = lamps
          .map((l) => [Math.hypot(l.hx - focus.x, l.hz - focus.z), l])
          .filter((a) => a[0] < 70)
          .sort((a, b) => a[0] - b[0])
          .slice(0, lights.length);
        lights.forEach((L, i) => {
          const l = near[i]?.[1];
          L.userData.on = !!l;
          if (l) L.position.set(l.hx, l.hy, l.hz);
        });
      }
      // lights only exist after dusk: every light costs on every pixel, so by day they are removed
      // (the switch recompiles shaders once at dusk and once at dawn)
      for (const L of lights) { L.visible = night > 0.03; L.intensity = L.userData.on ? night * 18 : 0; }
    },
  };
}
