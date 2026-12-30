// Paints the ground (grass, fields, parking, paths, roads with markings, water)
// into a canvas that is draped over the terrain. A second, smaller canvas with
// building footprints is used by the minimap and the full map.
import { COLORS } from "../config.js";
import { hash, pointInPoly } from "./geo.js";

export function paintGround(world, terrain, size, { buildings = false, markings = true, ao = false } = {}) {
  const W = terrain.width, D = terrain.depth;
  const cw = size, ch = Math.round((size * D) / W);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  // the map is read back to place the plants: drawn without the graphics card its edges are the
  // same on every load and device, otherwise one different pixel moves every tree after it
  const ctx = canvas.getContext("2d", { willReadFrequently: buildings });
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

  // base. The map keeps its fresh greens: vegetation.js reads the kind of ground from them
  const G = buildings ? COLORS : COLORS.ground;
  ctx.fillStyle = G.grassOutside;
  ctx.fillRect(terrain.x0, terrain.z0, W, D);
  for (const b of world.boundary) fillPoly({ p: b }, G.grass);

  // grass speckle for texture variety
  if (!buildings) {
    const n = Math.round((W * D) / 18);
    for (let i = 0; i < n; i++) {
      const x = terrain.x0 + hash(i * 3 + 1) * W, z = terrain.z0 + hash(i * 3 + 2) * D;
      const v = hash(i * 3 + 3);
      ctx.fillStyle = v < 0.5 ? "rgba(48,62,28,0.10)" : "rgba(196,196,128,0.09)";
      const s = 1.5 + v * 4;
      ctx.fillRect(x, z, s, s);
    }
  }

  const greenColor = { forest: G.forest, scrub: G.scrub, park: G.park, grass: G.park, pitch: G.pitch };
  const order = ["forest", "scrub", "grass", "park", "pitch"];
  for (const kind of order) for (const g of world.green) if (g.k === kind) fillPoly(g, greenColor[kind]);
  if (!buildings) patches(ctx, world, terrain);
  // car parks are asphalt; the map keeps them lighter than the roads
  for (const p of world.parking) fillPoly(p, buildings ? COLORS.parking : "#5a5d61");

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (!buildings) wear(ctx, world, line, ring);

  // wooded ravine slopes where a gorge is carved (clipped to the carved section)
  for (const s of world.streams) {
    if (!s.gorge) continue;
    const g = s.gorge;
    ctx.save();
    ctx.beginPath();
    ctx.rect(g.x0, g.z0, g.x1 - g.x0, g.z1 - g.z0);
    ctx.clip();
    line(s.p); ctx.lineWidth = g.halfW * 1.9; ctx.strokeStyle = G.forest; ctx.stroke();
    line(s.p); ctx.lineWidth = g.halfW * 0.7; ctx.strokeStyle = "#7c7562"; ctx.stroke();
    ctx.restore();
  }

  // streams
  // blue on the map; on the ground they are concrete drains (roads.js) with worn banks
  ctx.strokeStyle = buildings ? COLORS.water : "rgba(120,112,84,0.55)";
  for (const s of world.streams) { line(s.p); ctx.lineWidth = buildings ? s.w : Math.max(1.6, s.w) + 1; ctx.stroke(); }
  // a thin worn band along the shore, then the lake bed
  ctx.strokeStyle = buildings ? "#b7ad8e" : "#8c8a62";
  ctx.lineWidth = buildings ? 5 : 2.4;
  for (const w of world.water) { ctx.beginPath(); ring(w.p); ctx.stroke(); }
  for (const w of world.water) fillPoly(w, buildings ? COLORS.water : "#4d5638");

  // footpaths
  // footways are red pavers on campus (see roads.js), park paths plain
  for (const p of world.paths) {
    ctx.strokeStyle = /^(footway|pedestrian|cycleway)$/.test(p.k) ? "#b55e45" : "#b9b5ab";
    line(p.p); ctx.lineWidth = buildings ? p.w : p.w * 0.6; ctx.stroke();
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
  // the ground copy stays inside the road meshes, or its blurred edge shows as a dark halo
  strokeAll(COLORS.road, buildings ? -0.6 : 0.9);
  if (markings) {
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

  // on the ground a car park is one sheet of asphalt, its aisles included (roads.js)
  if (!buildings) { for (const p of world.parking) fillPoly(p, "#5a5d61"); drips(ctx, world); }

  if (ao && !buildings) contactShadows(ctx, world, terrain, cw, ch, k);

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

// Wear and tear (TEXTURE-PLAN.md, Phase 2), only on the ground texture, not the map. The
// terrain shader (ground.js) puts soil texture on these warm colours and asphalt texture on
// the grey aprons and car parks. Everything is seeded, so the campus looks the same each visit.
const SOIL = "150,98,66"; // red laterite, dulled by dust

const blobs = (ctx) => (x, z, rx, rz, rot, style) => {
  ctx.beginPath();
  ctx.ellipse(x, z, rx, rz, rot, 0, Math.PI * 2);
  ctx.fillStyle = style;
  ctx.fill();
};

// Uneven grass (UPGRADE-PLAN.md Phase C): big soft patches, dry yellow-brown or dark and lush.
// Fewer on the pitches, which are mown and watered.
function patches(ctx, world, terrain) {
  let seed = 4101;
  const rnd = () => hash(seed++), n = Math.round((terrain.width * terrain.depth) / 420);
  const pitches = world.green.filter((g) => g.k === "pitch");
  for (let i = 0; i < n; i++) {
    const x = terrain.x0 + rnd() * terrain.width, z = terrain.z0 + rnd() * terrain.depth, r = 4 + rnd() ** 2 * 20, k = rnd(), a = rnd();
    const c = k < 0.42 ? "156,138,74" : k < 0.5 ? SOIL : "52,68,30";
    const peak = (k < 0.5 ? 0.12 + a * 0.24 : 0.1 + a * 0.2) * (pitches.some((g) => pointInPoly(x, z, g)) ? 0.35 : 1);
    const g = ctx.createRadialGradient(x, z, 0, x, z, r);
    g.addColorStop(0, `rgba(${c},${peak})`);
    g.addColorStop(0.55, `rgba(${c},${peak * 0.6})`);
    g.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, z - r, r * 2, r * 2);
  }
}

// oil drips and tyre scuffs in the car parks, roughly where cars stand
function drips(ctx, world) {
  let seed = 7;
  const rnd = () => hash(seed++), blob = blobs(ctx);
  for (const p of world.parking) {
    let [ax, az, bx, bz] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, z] of p.p) { ax = Math.min(ax, x); az = Math.min(az, z); bx = Math.max(bx, x); bz = Math.max(bz, z); }
    const n = Math.min(400, ((bx - ax) * (bz - az)) / 12);
    for (let i = 0; i < n; i++) {
      const x = ax + rnd() * (bx - ax), z = az + rnd() * (bz - az);
      if (!pointInPoly(x, z, p)) continue;
      blob(x, z, 0.4 + rnd() * 0.7, 0.3 + rnd() * 0.4, rnd() * 3, `rgba(25,25,28,${0.12 + rnd() * 0.16})`);
    }
  }
}

function wear(ctx, world, line, ring) {
  let seed = 7007;
  const rnd = () => hash(seed++), blob = blobs(ctx);
  const soil = (a) => `rgba(${SOIL},${a})`;

  // concrete aprons round the buildings (the monsoon drain path), under the contact shadow
  ctx.strokeStyle = "#9d9d98";
  ctx.lineWidth = 1.5;
  for (const b of world.buildings) { ctx.beginPath(); ring(b.p); ctx.stroke(); }

  // verges: tyres and feet wear the grass off along road edges and footpaths, in patches
  const verge = (pts, width, a) => {
    ctx.setLineDash([4 + rnd() * 10, 2 + rnd() * 8, 6 + rnd() * 14, 3 + rnd() * 6]);
    ctx.lineDashOffset = rnd() * 30;
    ctx.strokeStyle = soil(a);
    ctx.lineWidth = width;
    line(pts);
    ctx.stroke();
  };
  for (const r of world.roads) if (!r.elevated && r.w >= 4) verge(r.p, r.w + 1.6, 0.2);
  for (const p of world.paths) verge(p.p, p.w + 1, 0.14);
  ctx.setLineDash([]);

  for (const p of world.paths) {
    for (let i = 1; i < p.p.length - 1; i++) {
      const [ax, az] = p.p[i - 1], [bx, bz] = p.p[i], [cx, cz] = p.p[i + 1];
      const l1 = Math.hypot(bx - ax, bz - az), l2 = Math.hypot(cx - bx, cz - bz);
      // desire lines: people cut the corner where a path turns sharply
      const turn = Math.acos(Math.max(-1, Math.min(1, ((bx - ax) * (cx - bx) + (bz - az) * (cz - bz)) / (l1 * l2 || 1))));
      if (turn > 0.8 && l1 > 4 && l2 > 4) {
        const d = Math.min(7, l1 * 0.8, l2 * 0.8);
        ctx.strokeStyle = soil(0.4);
        ctx.lineWidth = 0.8;
        line([[bx - ((bx - ax) * d) / l1, bz - ((bz - az) * d) / l1], [bx + ((cx - bx) * d) / l2, bz + ((cz - bz) * d) / l2]]);
        ctx.stroke();
      }
      // trampled patches beside the path
      if (rnd() < 0.25) {
        const s = rnd() < 0.5 ? 1 : -1, off = p.w / 2 + 0.8 + rnd() * 1.5;
        blob(bx + (-(cz - bz) / (l2 || 1)) * off * s, bz + ((cx - bx) / (l2 || 1)) * off * s, 1 + rnd() * 2, 0.7 + rnd(), rnd() * 3, soil(0.15 + rnd() * 0.15));
      }
    }
  }
}

// Baked contact shadow (TEXTURE-PLAN.md, Phase 1): a soft dark halo round every building
// footprint, multiplied over the painted ground. Drawn at a quarter of the ground resolution
// and blurred once, so it costs nothing at run time. Roads and paths are separate meshes and
// do not show it.
const HALO = { reach: 2.4, blur: 3, strength: 0.62 }; // metres, metres, 0..1

function contactShadows(ctx, world, terrain, cw, ch, k) {
  const s = 4, lw = Math.ceil(cw / s), lh = Math.ceil(ch / s), ks = k / s;
  const mk = () => Object.assign(document.createElement("canvas"), { width: lw, height: lh });
  const shape = mk(), h = shape.getContext("2d");
  h.fillStyle = "#fff";
  h.fillRect(0, 0, lw, lh);
  h.setTransform(ks, 0, 0, ks, -terrain.x0 * ks, -terrain.z0 * ks);
  h.fillStyle = h.strokeStyle = "#000";
  h.lineWidth = HALO.reach;
  h.lineJoin = "round";
  for (const b of world.buildings) {
    h.beginPath();
    h.moveTo(b.p[0][0], b.p[0][1]);
    for (let i = 1; i < b.p.length; i++) h.lineTo(b.p[i][0], b.p[i][1]);
    h.closePath();
    h.fill();
    h.stroke();
  }
  const soft = mk(), sc = soft.getContext("2d");
  if ("filter" in sc) {
    sc.filter = `blur(${(HALO.blur * ks).toFixed(1)}px)`;
    sc.drawImage(shape, 0, 0);
  } else {
    // no canvas filter (older Safari): blur by shrinking and stretching back
    const tiny = Object.assign(document.createElement("canvas"), { width: Math.ceil(lw / 4), height: Math.ceil(lh / 4) });
    tiny.getContext("2d").drawImage(shape, 0, 0, tiny.width, tiny.height);
    sc.drawImage(tiny, 0, 0, lw, lh);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = HALO.strength; // ground × (1 − a + a·halo)
  ctx.drawImage(soft, 0, 0, cw, ch);
  ctx.restore();
}
