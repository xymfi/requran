// Fetches the UM campus from OpenStreetMap (ODbL, © OpenStreetMap contributors)
// and writes a compact, game-ready file: public/data/campus.json
//
// Usage:  node tools/fetch-osm.mjs            (downloads, caches raw to tools/.cache)
//         node tools/fetch-osm.mjs --cached   (reprocess the cached download only)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ORIGIN, BBOX, UM_RELATION, project } from "./geo-origin.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const cacheFile = path.join(here, ".cache", "osm-raw.json");
const outFile = path.join(here, "..", "public", "data", "campus.json");

const SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const b = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;
const QUERY = `[out:json][timeout:180];
(
  rel(${UM_RELATION});
  way["building"](${b}); rel["building"](${b});
  way["highway"](${b});
  way["natural"~"^(water|wood|scrub|grassland)$"](${b}); rel["natural"="water"](${b});
  way["water"](${b}); way["waterway"~"^(river|stream|canal|drain)$"](${b});
  way["landuse"](${b}); rel["landuse"](${b});
  way["leisure"](${b}); rel["leisure"](${b});
  way["amenity"="parking"](${b});
  node["amenity"](${b}); node["shop"](${b}); node["highway"="bus_stop"](${b}); node["leisure"](${b}); node["tourism"](${b});
);
out geom;`;

async function download() {
  for (const url of SERVERS) {
    try {
      console.log("Overpass:", url);
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "campus-game-builder/0.1",
        },
        body: "data=" + encodeURIComponent(QUERY),
        signal: AbortSignal.timeout(240000),
      });
      const text = await res.text();
      if (!res.ok || text[0] !== "{") throw new Error(res.status + " " + text.slice(0, 200));
      await mkdir(path.dirname(cacheFile), { recursive: true });
      await writeFile(cacheFile, text);
      return JSON.parse(text);
    } catch (e) {
      console.warn("  failed:", e.message);
    }
  }
  throw new Error("All Overpass servers failed");
}

// ---------- geometry helpers ----------
const r1 = (v) => Math.round(v * 10) / 10;
const toXZ = (g) => g.map((p) => project(p.lat, p.lon));

function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
}
function centroid(r) {
  let x = 0, z = 0;
  for (const p of r) { x += p[0]; z += p[1]; }
  return [x / r.length, z / r.length];
}
function pointInRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
// Join member ways of a multipolygon into closed rings
function joinRings(ways) {
  const segs = ways.map((w) => w.slice());
  const rings = [];
  while (segs.length) {
    let ring = segs.shift();
    let guard = 0;
    while (!same(ring[0], ring[ring.length - 1]) && guard++ < 1000) {
      const end = ring[ring.length - 1];
      const i = segs.findIndex((s) => same(s[0], end) || same(s[s.length - 1], end));
      if (i < 0) break;
      const s = segs.splice(i, 1)[0];
      ring = ring.concat(same(s[0], end) ? s.slice(1) : s.reverse().slice(1));
    }
    if (ring.length > 3) rings.push(ring);
  }
  return rings;
}
const same = (a, b) => a.lat === b.lat && a.lon === b.lon;

// Remove closing duplicate, near-duplicate points and collinear points
function cleanRing(r) {
  const out = [];
  for (const p of r) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.3) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out.at(-1)[0], out[0][1] - out.at(-1)[1]) < 0.3) out.pop();
  return out.map((p) => [r1(p[0]), r1(p[1])]);
}
function ccw(r) { return ringArea(r) < 0 ? r.slice().reverse() : r; }

// ---------- classification ----------
const ROAD_W = {
  motorway: 14, trunk: 13, primary: 12, secondary: 10, tertiary: 8,
  unclassified: 7, residential: 7, living_street: 6, service: 5,
  motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 6.5, tertiary_link: 6,
};
const PATH_W = { footway: 2.5, path: 2.2, pedestrian: 5, steps: 2.5, cycleway: 2.5, track: 3 };

function levelsFor(tags, area) {
  if (tags.height) return Math.max(1, parseFloat(tags.height) / 3.6);
  if (tags["building:levels"]) return Math.max(1, parseFloat(tags["building:levels"]));
  const t = tags.building;
  if (t === "roof" || t === "carport" || t === "shed" || t === "kiosk") return 1;
  if (t === "dormitory" || t === "apartments") return 5;
  if (t === "hospital") return 6;
  if (area > 4000) return 4;
  if (area > 1200) return 3;
  if (area > 300) return 2;
  return 1;
}

function greenKind(t) {
  if (t.leisure === "pitch" || t.leisure === "track" || t.leisure === "stadium") return "pitch";
  if (t.natural === "wood" || t.landuse === "forest") return "forest";
  if (t.natural === "scrub") return "scrub";
  if (["park", "garden", "golf_course", "recreation_ground", "nature_reserve"].includes(t.leisure)) return "park";
  if (["grass", "meadow", "recreation_ground", "village_green", "cemetery", "orchard"].includes(t.landuse) || t.natural === "grassland") return "grass";
  return null;
}

// ---------- main ----------
const raw = process.argv.includes("--cached") && existsSync(cacheFile)
  ? JSON.parse(await readFile(cacheFile, "utf8"))
  : await download();
console.log("elements:", raw.elements.length);

// Campus boundary
const umRel = raw.elements.find((e) => e.type === "relation" && e.id === UM_RELATION);
const boundaryRings = joinRings(umRel.members.filter((m) => m.type === "way" && m.role !== "inner" && m.geometry).map((m) => m.geometry))
  .map((r) => ccw(cleanRing(toXZ(r))));
// UM is several separate parcels (main campus, Kolej Kediaman Ke-13, ...). Keep all ≥ 0.5 ha, largest first.
const boundary = boundaryRings
  .filter((r) => Math.abs(ringArea(r)) > 5000)
  .sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
const inAny = (x, z) => boundary.some((r) => pointInRing(x, z, r));
const inCampus = (x, z, margin = 0) => {
  if (inAny(x, z)) return true;
  if (!margin) return false;
  for (const [dx, dz] of [[margin, 0], [-margin, 0], [0, margin], [0, -margin]]) if (inAny(x + dx, z + dz)) return true;
  return false;
};

// Collect polygons (ways + multipolygon relations)
function polygonsOf(e) {
  if (e.type === "way" && e.geometry && e.geometry.length > 3 && same(e.geometry[0], e.geometry.at(-1))) {
    return [{ outer: toXZ(e.geometry), holes: [] }];
  }
  if (e.type === "relation" && e.members) {
    const outer = joinRings(e.members.filter((m) => m.type === "way" && m.role === "outer" && m.geometry).map((m) => m.geometry));
    const inner = joinRings(e.members.filter((m) => m.type === "way" && m.role === "inner" && m.geometry).map((m) => m.geometry));
    return outer.map((o) => {
      const oxz = toXZ(o);
      const holes = inner.map(toXZ).filter((h) => pointInRing(...centroid(h), oxz));
      return { outer: oxz, holes };
    });
  }
  return [];
}

const out = {
  attribution: "© OpenStreetMap contributors (ODbL)",
  origin: ORIGIN,
  boundary,
  buildings: [], roads: [], paths: [], water: [], streams: [], green: [], parking: [],
  pois: [], // named points: cafés, bus stops, shops… { p:[x,z], n, k }
};
let seenNames = new Set();

for (const e of raw.elements) {
  const t = e.tags || {};
  if (e.type === "relation" && e.id === UM_RELATION) continue;
  if (e.type === "node") {
    const k = t.highway === "bus_stop" ? "bus_stop" : t.amenity || t.shop || t.leisure || t.tourism;
    const [x, z] = project(e.lat, e.lon);
    if ((t.name || k === "bus_stop") && inCampus(x, z, 60)) out.pois.push({ p: [r1(x), r1(z)], n: t.name || "", k });
    continue;
  }

  if (t.building && t.building !== "no") {
    for (const poly of polygonsOf(e)) {
      const ring = ccw(cleanRing(poly.outer));
      if (ring.length < 3) continue;
      const area = Math.abs(ringArea(ring));
      if (area < 12) continue;
      const [cx, cz] = centroid(ring);
      if (!inCampus(cx, cz, 120)) continue;
      const bld = { p: ring, l: r1(levelsFor(t, area)) };
      if (t.name) bld.n = t.name;
      if (t.amenity) bld.a = t.amenity;
      if (t.building !== "yes") bld.t = t.building;
      if (t["roof:shape"]) bld.r = t["roof:shape"];
      if (poly.holes.length) bld.h = poly.holes.map((h) => cleanRing(h));
      out.buildings.push(bld);
    }
    continue;
  }

  if (t.highway && e.type === "way" && e.geometry) {
    const hw = t.highway;
    const line = toXZ(e.geometry);
    if (!line.some(([x, z]) => inCampus(x, z, 150))) continue;
    const pts = line.map(([x, z]) => [r1(x), r1(z)]);
    if (ROAD_W[hw]) {
      const lanes = parseFloat(t.lanes);
      const w = t.width ? parseFloat(t.width) : lanes ? Math.max(ROAD_W[hw] * 0.6, lanes * 3.4) : ROAD_W[hw];
      const r = { p: pts, w: r1(w), k: hw };
      if (t.oneway === "yes") r.o = 1;
      if (t.name) r.n = t.name;
      if (t.bridge === "yes") r.b = 1;
      if (t.tunnel === "yes") r.u = 1;
      if (t.layer) r.y = +t.layer;
      out.roads.push(r);
    } else if (PATH_W[hw] && t.area !== "yes") {
      const r = { p: pts, w: PATH_W[hw], k: hw };
      if (t.bridge === "yes") r.b = 1;
      out.paths.push(r);
    }
    continue;
  }

  if (t.waterway && e.type === "way" && e.geometry && !same(e.geometry[0], e.geometry.at(-1))) {
    const line = toXZ(e.geometry);
    if (!line.some(([x, z]) => inCampus(x, z, 100))) continue;
    if (t.tunnel || t.layer < 0) continue;
    const st = { p: line.map(([x, z]) => [r1(x), r1(z)]), w: t.waterway === "river" ? 12 : t.waterway === "canal" ? 6 : 3 };
    if (t.name) st.n = t.name;
    out.streams.push(st);
    continue;
  }

  const isWater = t.natural === "water" || t.water || t.landuse === "reservoir" || t.landuse === "basin";
  const gk = greenKind(t);
  const isPark = t.amenity === "parking" && t.parking !== "underground" && t.parking !== "multi-storey";
  if (!isWater && !gk && !isPark) continue;
  for (const poly of polygonsOf(e)) {
    const ring = ccw(cleanRing(poly.outer));
    if (ring.length < 3) continue;
    const area = Math.abs(ringArea(ring));
    const [cx, cz] = centroid(ring);
    if (!inCampus(cx, cz, 200) && !ring.some(([x, z]) => inCampus(x, z))) continue;
    const item = { p: ring };
    if (poly.holes.length) item.h = poly.holes.map((h) => cleanRing(h));
    if (t.name && !seenNames.has(t.name + area)) { item.n = t.name; seenNames.add(t.name + area); }
    if (isWater) { if (area > 40) out.water.push(item); }
    else if (gk) { item.k = gk; if (area > 60) out.green.push(item); }
    else out.parking.push(item);
  }
}

// Bounds of everything (meters, unscaled)
let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
for (const [x, z] of boundary.flat()) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
out.bounds = [r1(minX), r1(minZ), r1(maxX), r1(maxZ)];

await mkdir(path.dirname(outFile), { recursive: true });
const json = JSON.stringify(out);
await writeFile(outFile, json);
console.log(
  `wrote ${path.relative(process.cwd(), outFile)} (${(json.length / 1024).toFixed(0)} KB):`,
  `${out.buildings.length} buildings, ${out.roads.length} roads, ${out.paths.length} paths,`,
  `${out.water.length} water, ${out.streams.length} streams, ${out.green.length} green, ${out.parking.length} parking, ${out.pois.length} pois`,
  `bounds ${out.bounds}`,
);
