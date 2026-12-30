// Fixed-spot FPS benchmark (TEXTURE-PLAN.md, Phase 0). Opens the game in Chrome with ?bench,
// lets src/game/bench.js visit each spot, and prints FPS per spot and variant.
//
//   node tools/bench.mjs [label]        (npm run bench)
//
// Env:
//   VARIANTS  comma list of URL params per run (default: high and low, textures on and off)
//             e.g. VARIANTS="q=high,q=high&tex=0"; separate them with | when a variant holds
//             commas (?spots=). A variant may also be a full URL of another server, to
//             compare against another checkout: "http://localhost:5198/?q=high"
//   OFF       the suffix that marks the "feature off" run of a pair (default "&tex=0");
//             the table shows the cost of every variant whose variant+OFF is also listed
//   HOUR      game hour (default 10; 20 for night)
//   W, H      viewport (default 1920×1080, device pixel ratio 1)
//   URL       a running server to use (default: starts vite on port 5199 if nothing answers)
//   ROUNDS    how often the variant list runs, alternately forward and backward (default 2);
//             FPS is averaged over the rounds and the "rounds" row shows the spread
//   WARM      0 skips the throwaway first pass (the first page of a session measures slow)
//
// Chrome runs headed with vsync and the frame-rate limit off, so the numbers go past 60.
// Compare runs on the same machine only, with nothing heavy running in the background.
// Results are also saved in tools/.cache/bench/.
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const label = process.argv[2] || "run";
const OFF = process.env.OFF || "&tex=0";
const VARIANTS = (process.env.VARIANTS || ["q=high", `q=high${OFF}`, "q=low", `q=low${OFF}`].join(",")).split(process.env.VARIANTS?.includes("|") ? "|" : ",");
const HOUR = process.env.HOUR || 10;
// rounds: the variant list runs forward, then backward, and so on (A B B A …), and the FPS
// is averaged, so a slow drift (GPU clocks, heat) cancels out instead of favouring one side
const ROUNDS = Math.max(1, +(process.env.ROUNDS || 2));
const W = +(process.env.W || 1920), H = +(process.env.H || 1080);
let URL = process.env.URL || "http://localhost:5199/";

// a dev server, started here if none is running
let server = null;
const up = async () => { try { return (await fetch(URL)).ok; } catch { return false; } };
if (!(await up())) {
  console.log("starting vite on :5199");
  server = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--port", "5199", "--strictPort"], { cwd: root, stdio: "ignore" });
  URL = "http://localhost:5199/";
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: [
    `--window-size=${W + 40},${H + 160}`,
    "--disable-gpu-vsync",
    "--disable-frame-rate-limit",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
  ],
});

const runs = {}, rounds = {};
try {
  // warm-up: the first page of a session measures slow (GPU clocks still rising), so one
  // throwaway pass of the first variant runs first
  if (process.env.WARM !== "0") {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    process.stdout.write("warm-up … ");
    const v = VARIANTS[0];
    await page.goto(/^https?:/.test(v) ? `${v}&bench=${HOUR}` : `${URL}?bench=${HOUR}&${v}`);
    await page.waitForFunction(() => window.__bench?.done, null, { timeout: 300000, polling: 1000 });
    console.log("done");
    await page.close();
  }
  for (let round = 0; round < ROUNDS; round++)
  for (const v of round % 2 ? [...VARIANTS].reverse() : VARIANTS) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    page.on("pageerror", (e) => console.log("  [page error]", e.message));
    page.on("console", (m) => m.type() === "error" && console.log("  [page]", m.text()));
    process.stdout.write(`${v} … `);
    // a variant may start with its own server, e.g. "http://localhost:5198/?q=high" (another checkout)
    await page.goto(/^https?:/.test(v) ? `${v}&bench=${HOUR}` : `${URL}?bench=${HOUR}&${v}`);
    await page.waitForFunction(() => window.__bench?.done, null, { timeout: 300000, polling: 1000 });
    const backend = await page.evaluate(() => document.querySelector("#backend")?.textContent || "");
    const results = await page.evaluate(() => window.__bench.results);
    (rounds[v] ||= []).push(results);
    // mean over the rounds so far, per spot
    runs[v] = { backend, rounds: rounds[v], results: results.map((r, i) => {
      const all = rounds[v].map((x) => x[i]), m = (k) => +(all.reduce((a, x) => a + x[k], 0) / all.length).toFixed(1);
      return { ...r, fps: m("fps"), p95: m("p95"), gpu: all.every((x) => x.gpu != null) ? +(all.reduce((a, x) => a + x.gpu, 0) / all.length).toFixed(2) : null };
    }) };
    console.log(backend.replace(/\n/g, " "));
    await page.close();
  }
} finally {
  await browser.close();
  server?.kill();
}

// tables: one row per spot, a value per variant, then the % cost of each variant against
// variant+OFF. FPS (higher is better), then GPU ms per frame (lower is better; the steadier
// number, as it leaves out the CPU and the browser).
const spots = runs[VARIANTS[0]].results.map((r) => r.spot);
const pad = (s, n) => String(s).padEnd(n);
const pairs = VARIANTS.filter((v) => VARIANTS.includes(`${v}${OFF}`));
const pct = (on, off, lowerIsBetter) => `${((lowerIsBetter ? off / on - 1 : on / off - 1) * 100).toFixed(1)}%`;
function table(title, key, lowerIsBetter, cell) {
  console.log(`\n${title}`);
  console.log([pad("spot", 10), ...VARIANTS.map((v) => pad(v, 20)), ...pairs.map((v) => pad(`cost ${v}`, 18))].join(""));
  const avg = Object.fromEntries(VARIANTS.map((v) => [v, 0]));
  for (const [i, s] of spots.entries()) {
    const row = [pad(s, 10)];
    for (const v of VARIANTS) {
      const r = runs[v].results[i];
      avg[v] += r[key] / spots.length;
      row.push(pad(cell(r), 20));
    }
    for (const v of pairs) row.push(pad(pct(runs[v].results[i][key], runs[`${v}${OFF}`].results[i][key], lowerIsBetter), 18));
    console.log(row.join(""));
  }
  console.log([pad("average", 10), ...VARIANTS.map((v) => pad(avg[v].toFixed(key === "gpu" ? 2 : 1), 20)), ...pairs.map((v) => pad(pct(avg[v], avg[`${v}${OFF}`], lowerIsBetter), 18))].join(""));
  if (ROUNDS > 1) {
    // the same variant's average in each round: how much of a difference is noise
    const per = (v) => rounds[v].map((rs) => rs.reduce((a, r) => a + r[key], 0) / rs.length);
    console.log([pad("rounds", 10), ...VARIANTS.map((v) => pad(per(v).map((x) => x.toFixed(key === "gpu" ? 2 : 1)).join(" / "), 20))].join(""));
  }
}
table("FPS (p95 frame ms)", "fps", false, (r) => `${r.fps} (${r.p95})`);
if (VARIANTS.every((v) => runs[v].results.every((r) => r.gpu != null))) table("GPU ms per frame (cost = extra GPU time as a share of the frame)", "gpu", true, (r) => r.gpu);
else console.log("\n(no GPU timing: the browser has no WebGPU timestamp queries)");

const dir = join(here, ".cache", "bench");
mkdirSync(dir, { recursive: true });
const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${label}.json`);
writeFileSync(file, JSON.stringify({ label, hour: HOUR, viewport: [W, H], runs }, null, 1));
console.log("\nsaved", file);
