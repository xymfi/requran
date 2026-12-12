// Cuts the finished trailer(s) into 10-second clips (re-encoded, so every cut is frame-exact).
//   node tools/trailer/split.mjs   → out/potongan-10s/<version>/bahagian-01.mp4 …
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { DURATION } from "../../src/trailer/timeline.js";

const out = join(dirname(fileURLToPath(import.meta.url)), "out");
const LEN = 10;
const root = join(out, "potongan-10s");
rmSync(root, { recursive: true, force: true });
for (const [name, file] of [["utama", "gta-get-to-alquran-trailer.mp4"], ["perkusi", "gta-get-to-alquran-trailer-perkusi.mp4"]]) {
  const src = join(out, file);
  if (!existsSync(src)) continue;
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (let i = 0, t = 0; t < DURATION - 0.05; i++, t += LEN) {
    const dst = join(dir, `bahagian-${String(i + 1).padStart(2, "0")}_${t}s-${Math.min(DURATION, t + LEN)}s.mp4`);
    execFileSync("ffmpeg", [
      "-y", "-hide_banner", "-loglevel", "error", "-ss", String(t), "-i", src, "-t", String(Math.min(LEN, DURATION - t)),
      "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      "-c:a", "aac", "-b:a", "256k", dst,
    ]);
    console.log(dst);
  }
}
