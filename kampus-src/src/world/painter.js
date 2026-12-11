// Paints the ground (grass, fields, parking, paths, roads with markings, water)
// into a canvas that is draped over the terrain. A second, smaller canvas with
// building footprints is used by the minimap and the full map.
import { COLORS } from "../config.js";
import { hash } from "./geo.js";

export function paintGround(world, terrain, size, { buildings = false, markings = true } = {}) {
  const W = terrain.width, D = terrain.depth;
  const cw = size, ch = Math.round((size * D) / W);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  const k = cw / W; // px per game metre
  ctx.setTransform(k, 0, 0, k, -terrain.x0 * k, -terrain.z0 * k);

  const ring = (r) => {
    ctx.moveTo(r[0][0], r[0][1]);
    for (let i = 1; i < r.length; i++) ctx.lineTo(r[i][0], r[i][1]);
    ctx.closePath();
  };
  const fillPoly = (p, color) => {
    ctx.beginPath();
    ring(p.p);
    if (p.h) for (const h of p.h) ring(h);
    ctx.fillStyle = color;
    ctx.fill("evenodd");
  };
  const line = (pts) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  };

  // base
  ctx.fillStyle = COLORS.grassOutside;
  ctx.fillRect(terrain.x0, terrain.z0, W, D);
  for (const b of world.boundary) fillPoly({ p: b }, COLORS.grass);

  // grass speckle for texture variety
  if (!buildings) {
    const n = Math.round((W * D) / 18);
    for (let i = 0; i < n; i++) {
      const x = terrain.x0 + hash(i * 3 + 1) * W, z = terrain.z0 + hash(i * 3 + 2) * D;
      const v = hash(i * 3 + 3);
      ctx.fillStyle = v < 0.5 ? "rgba(60,90,40,0.10)" : "rgba(200,220,150,0.10)";
      const s = 1.5 + v * 4;
      ctx.fillRect(x, z, s, s);
    }
  }

  const greenColor = { forest: COLORS.forest, scrub: COLORS.scrub, park: COLORS.park, grass: COLORS.park, pitch: COLORS.pitch };
  const order = ["forest", "scrub", "grass", "park", "pitch"];
  for (const kind of order) for (const g of world.green) if (g.k === kind) fillPoly(g, greenColor[kind]);
  for (const p of world.parking) fillPoly(p, COLORS.parking);

  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // wooded ravine slopes where a gorge is carved (clipped to the carved section)
  for (const s of world.streams) {
    if (!s.gorge) continue;
    const g = s.gorge;
    ctx.save();
    ctx.beginPath();
    ctx.rect(g.x0, g.z0, g.x1 - g.x0, g.z1 - g.z0);
    ctx.clip();
    line(s.p); ctx.lineWidth = g.halfW * 1.9; ctx.strokeStyle = COLORS.forest; ctx.stroke();
    line(s.p); ctx.lineWidth = g.halfW * 0.7; ctx.strokeStyle = "#7c7562"; ctx.stroke();
    ctx.restore();
  }

  // streams
  // streams/drains: narrow and muted on the ground (vivid only on the map)
  ctx.strokeStyle = buildings ? COLORS.water : "#5d8f8a";
  for (const s of world.streams) { line(s.p); ctx.lineWidth = buildings ? s.w : s.w * 0.6; ctx.stroke(); }
  // sandy/stony shore band, then the lake bed
  ctx.strokeStyle = "#b7ad8e";
  ctx.lineWidth = 5;
  for (const w of world.water) { ctx.beginPath(); ring(w.p); ctx.stroke(); }
  for (const w of world.water) fillPoly(w, buildings ? COLORS.water : "#5a8f86");

  // footpaths
  // footways are red pavers on campus (see roads.js), park paths plain
  for (const p of world.paths) {
    ctx.strokeStyle = /^(footway|pedestrian|cycleway)$/.test(p.k) ? "#b55e45" : "#b9b5ab";
    line(p.p); ctx.lineWidth = p.w; ctx.stroke();
  }

  // roads: asphalt → white edges → asphalt core (gives clean edge lines at junctions)
  const roads = world.roads.filter((r) => !r.elevated).sort((a, b) => a.w - b.w);
  const strokeAll = (color, inset) => {
    ctx.strokeStyle = color;
    for (const r of roads) {
      const w = r.w - inset;
      if (w <= 0) continue;
      line(r.p);
      ctx.lineWidth = w;
      ctx.stroke();
    }
  };
  strokeAll(COLORS.road, -0.6);
  if (markings) {
    strokeAll(COLORS.roadEdge, 0.5);
    strokeAll(COLORS.road, 1.2);
    // dashed centre line on two-way roads
    ctx.strokeStyle = COLORS.roadCentre;
    ctx.lineWidth = 0.35;
    ctx.setLineDash([3, 4.5]);
    for (const r of roads) {
      if (r.o || r.w < 5.5 || r.k === "service") continue;
      line(r.p);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  if (buildings) {
    // viaducts on the map: lighter grey with a dark outline, drawn over everything below
    const up = world.roads.filter((r) => r.elevated).sort((a, b) => (a.y || 1) - (b.y || 1));
    for (const r of up) {
      line(r.p); ctx.lineWidth = r.w + 2; ctx.strokeStyle = "#3a3d42"; ctx.stroke();
      line(r.p); ctx.lineWidth = r.w; ctx.strokeStyle = "#8a8e95"; ctx.stroke();
    }
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = "rgba(90,80,70,0.55)";
    for (const b of world.buildings) {
      ctx.beginPath();
      ring(b.p);
      ctx.fillStyle = b.a === "place_of_worship" ? "#f3f0e6" : "#e3d8c4";
      ctx.fill();
      ctx.stroke();
    }
  }

  return { canvas, pxPerMetre: k };
}
