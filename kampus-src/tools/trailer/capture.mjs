// Records the trailer frame by frame from a running dev server (npm run dev).
//
//   node tools/trailer/capture.mjs stills [t1,t2,...]   → out/stills/*.jpg (default: the middle of every shot)
//   node tools/trailer/capture.mjs full [from] [to]     → out/frames/%05d.jpg at FPS×SUB (motion-blur sub-frames)
//
// Options (env): URL (default http://localhost:5199/), W/H (default 1920×1080), Q (quality tier, default high)
// Then: node tools/trailer/music.mjs && node tools/trailer/encode.mjs
import { chromium } from "playwright-core";
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, "out");
const [mode = "stills", a, b] = process.argv.slice(2);
const URL = process.env.URL || "http://localhost:5199/";
const W = +(process.env.W || (mode === "full" ? 1920 : 960)), H = +(process.env.H || (mode === "full" ? 1080 : 540));

const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: [`--window-size=${W + 40},${H + 160}`, "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log("[page]", m.text()));
page.on("pageerror", (e) => console.log("[page error]", e.message));
await page.goto(`${URL}?trailer=capture&q=${process.env.Q || "high"}`);
await page.waitForFunction(() => window.__trailer, null, { timeout: 180000 });
await page.evaluate(async () => {
  await Promise.all(["40px 'Lilita One'", "600 40px Oswald", "500 40px Oswald", "700 40px 'DM Sans'", "500 40px 'DM Sans'"].map((f) => document.fonts.load(f)));
  await document.fonts.ready;
});
const { duration, fps } = await page.evaluate(() => ({ duration: window.__trailer.duration, fps: window.__trailer.fps }));
const dt = 1 / fps;
const step = () => page.evaluate((d) => window.__trailer.step(d), dt);

if (mode === "stills") {
  const dir = join(OUT, "stills");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const times = a ? a.split(",").map(Number) : await page.evaluate(() => null);
  const list = times || (await import("../../src/trailer/timeline.js")).TEXTS.map((x) => (x.t0 + x.t1) / 2);
  let i = 0;
  for (const t of list) {
    await page.evaluate((s) => window.__trailer.seek(s), t - 3 * dt);
    for (let k = 0; k < 3; k++) await step();
    const name = join(dir, `${String(i++).padStart(2, "0")}.jpg`);
    await page.screenshot({ path: name, type: "jpeg", quality: 85 });
    console.log(t.toFixed(2), "→", name);
  }
} else {
  const dir = join(OUT, "frames");
  const from = +(a || 0), to = +(b || duration);
  if (!from) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // warm up a second before the first frame so smoothing and spawns settle
  await page.evaluate((s) => window.__trailer.seek(s), Math.max(0, from - 1));
  for (let t = Math.max(0, from - 1); t < from - dt / 2; t += dt) await step();
  const n0 = Math.round(from * fps), n1 = Math.round(to * fps);
  const t0 = Date.now();
  for (let n = n0; n < n1; n++) {
    await step();
    await page.screenshot({ path: join(dir, `${String(n).padStart(5, "0")}.jpg`), type: "jpeg", quality: 93 });
    if (n % fps === 0) {
      const done = (n - n0 + 1) / (n1 - n0), el = (Date.now() - t0) / 1000;
      console.log(`${(n / fps).toFixed(1)} s · ${(done * 100).toFixed(0)}% · ~${Math.round(el / done - el)} s left`);
    }
  }
}
await browser.close();
