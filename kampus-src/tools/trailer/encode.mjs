// Turns the captured sub-frames into the finished trailer: blends every SUB sub-frames
// into one (motion blur), adds a touch of film grain, muxes the score at -14 LUFS.
//   node tools/trailer/encode.mjs            → out/gta-get-to-alquran-trailer.mp4
//   PERC=1 node tools/trailer/encode.mjs     → out/gta-get-to-alquran-trailer-perkusi.mp4
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { FPS, SUB, DURATION } from "../../src/trailer/timeline.js";

const out = join(dirname(fileURLToPath(import.meta.url)), "out");
const perc = process.env.PERC === "1";
const weights = Array(SUB).fill(1).join(" ");
const file = join(out, perc ? "gta-get-to-alquran-trailer-perkusi.mp4" : "gta-get-to-alquran-trailer.mp4");
execFileSync("ffmpeg", [
  "-y", "-hide_banner", "-loglevel", "warning", "-stats",
  "-framerate", String(FPS * SUB), "-i", join(out, "frames", "%05d.jpg"),
  "-i", join(out, perc ? "music-perc.wav" : "music.wav"),
  "-filter_complex",
  `[0:v]tmix=frames=${SUB}:weights='${weights}',select='eq(mod(n\\,${SUB})\\,${SUB - 1})',setpts=N/${FPS}/TB,noise=alls=2:allf=t,format=yuv420p[v];` +
  `[1:a]loudnorm=I=-14:TP=-1.0:LRA=11[a]`,
  "-map", "[v]", "-map", "[a]", "-r", String(FPS),
  "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-maxrate", "9M", "-bufsize", "18M", "-profile:v", "high", "-movflags", "+faststart",
  "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-t", String(DURATION), file,
], { stdio: "inherit" });
console.log("wrote", file);
