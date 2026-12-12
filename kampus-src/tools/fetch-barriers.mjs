// Fetches gates, boom barriers and guard posts from OpenStreetMap (ODbL) into
// public/data/barriers.json — kept apart from campus.json so the rest of the map data
// doesn't change when these are refreshed.
//
// Usage: node tools/fetch-barriers.mjs [--cached]
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { BBOX, project } from "./geo-origin.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const cacheFile = path.join(here, ".cache", "osm-barriers.json");
const outFile = path.join(here, "..", "public", "data", "barriers.json");
const b = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;
const QUERY = `[out:json][timeout:90];
(
  node["barrier"~"^(gate|lift_gate|swing_gate|sliding_gate|entrance|bollard|toll_booth|guard_rail)$"](${b});
  node["building"="guardhouse"](${b});
  node["amenity"="security_booth"](${b});
);
out;`;

let raw;
if (process.argv.includes("--cached") && existsSync(cacheFile)) raw = JSON.parse(await readFile(cacheFile, "utf8"));
else {
  for (const url of ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "campus-game-builder/0.1" }, body: "data=" + encodeURIComponent(QUERY), signal: AbortSignal.timeout(120000) });
      const text = await res.text();
      if (!res.ok || text[0] !== "{") throw new Error(res.status + " " + text.slice(0, 120));
      await mkdir(path.dirname(cacheFile), { recursive: true });
      await writeFile(cacheFile, text);
      raw = JSON.parse(text);
      break;
    } catch (e) {
      console.warn("failed:", url, e.message);
    }
  }
}
if (!raw) throw new Error("no data");
const r1 = (v) => Math.round(v * 10) / 10;
const out = raw.elements.map((e) => {
  const t = e.tags || {};
  const [x, z] = project(e.lat, e.lon);
  const k = t.barrier || (t.building === "guardhouse" || t.amenity === "security_booth" ? "guard" : "other");
  const o = { p: [r1(x), r1(z)], k };
  if (t.name) o.n = t.name;
  return o;
});
await writeFile(outFile, JSON.stringify({ attribution: "© OpenStreetMap contributors (ODbL)", barriers: out }));
const count = {};
for (const o of out) count[o.k] = (count[o.k] || 0) + 1;
console.log(out.length, "barriers", count, "→", outFile);
