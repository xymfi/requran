// Fetches elevation for the campus from the Copernicus GLO-30 DEM (free, 30 m),
// hosted as Cloud-Optimised GeoTIFFs on AWS Open Data. Only the campus window is
// read (HTTP range requests), not the whole 1°×1° tile.
//
// GLO-30 is a surface model (includes buildings and tree canopy), so we approximate
// bare ground with a min-filter followed by a blur, then resample to a local grid.
//
// Output: public/data/terrain.json  { x0, z0, cell, nx, nz, base, h: [decimetres above base] }
// Attribution: "Copernicus DEM © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018,
//               provided under COPERNICUS by the European Union and ESA"
import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { fromUrl } from "geotiff";
import { BBOX, project, unproject } from "./geo-origin.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, "..", "public", "data", "terrain.json");
const TILE = "Copernicus_DSM_COG_10_N03_00_E101_00_DEM";
const URL_ = `https://copernicus-dem-30m.s3.amazonaws.com/${TILE}/${TILE}.tif`;

const CELL = 20; // output grid spacing in metres (before game compression)

const tiff = await fromUrl(URL_);
const img = await tiff.getImage();
const [ox, oy] = img.getOrigin(); // lon, lat of top-left corner
const [rx, ry] = img.getResolution(); // ry is negative
const W = img.getWidth(), H = img.getHeight();
console.log("tile", W, "x", H, "origin", ox, oy, "res", rx, ry);

const pad = 0.003; // degrees (~330 m) padding so the edge of the world has terrain
const px0 = Math.max(0, Math.floor((BBOX.w - pad - ox) / rx));
const px1 = Math.min(W, Math.ceil((BBOX.e + pad - ox) / rx));
const py0 = Math.max(0, Math.floor((BBOX.n + pad - oy) / ry));
const py1 = Math.min(H, Math.ceil((BBOX.s - pad - oy) / ry));
const [ras] = await img.readRasters({ window: [px0, py0, px1, py1] });
const rw = px1 - px0, rh = py1 - py0;
console.log("window", rw, "x", rh, "px");

// --- approximate bare earth: min filter (removes buildings/trees), then box blur x3
function filter(src, w, h, r, fn, init) {
  const dst = new Float32Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let acc = init, n = 0;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx)), yy = Math.min(h - 1, Math.max(0, y + dy));
          acc = fn(acc, src[yy * w + xx]); n++;
        }
      dst[y * w + x] = fn === Math.min ? acc : acc / n;
    }
  return dst;
}
const add = (a, b) => a + b;
let g = Float32Array.from(ras);
g = filter(g, rw, rh, 2, Math.min, Infinity);
for (let i = 0; i < 3; i++) g = filter(g, rw, rh, 1, add, 0);

function sample(lat, lon) {
  const fx = (lon - ox) / rx - px0 - 0.5, fy = (lat - oy) / ry - py0 - 0.5;
  const x0 = Math.max(0, Math.min(rw - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(rh - 2, Math.floor(fy)));
  const tx = Math.min(1, Math.max(0, fx - x0)), ty = Math.min(1, Math.max(0, fy - y0));
  const a = g[y0 * rw + x0], b = g[y0 * rw + x0 + 1], c = g[(y0 + 1) * rw + x0], d = g[(y0 + 1) * rw + x0 + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

// --- resample to the local metric grid
const [xa, za] = project(BBOX.n + pad, BBOX.w - pad);
const [xb, zb] = project(BBOX.s - pad, BBOX.e + pad);
const x0 = Math.floor(xa / CELL) * CELL, z0 = Math.floor(za / CELL) * CELL;
const nx = Math.ceil((xb - x0) / CELL) + 1, nz = Math.ceil((zb - z0) / CELL) + 1;
const vals = new Float32Array(nx * nz);
let base = Infinity;
for (let j = 0; j < nz; j++)
  for (let i = 0; i < nx; i++) {
    const { lat, lon } = unproject(x0 + i * CELL, z0 + j * CELL);
    const v = sample(lat, lon);
    vals[j * nx + i] = v;
    base = Math.min(base, v);
  }
base = Math.floor(base);
const h = Array.from(vals, (v) => Math.round((v - base) * 10));
const out = { x0, z0, cell: CELL, nx, nz, base, h, attribution: "Copernicus DEM GLO-30 © DLR e.V. / Airbus, provided under COPERNICUS by the EU and ESA" };
await mkdir(path.dirname(outFile), { recursive: true });
const json = JSON.stringify(out);
await writeFile(outFile, json);
console.log(`wrote terrain ${nx}x${nz} @${CELL}m, base ${base} m, range ${Math.min(...h) / 10}..${Math.max(...h) / 10} m (${(json.length / 1024).toFixed(0)} KB)`);
