// Tunables. Most can be overridden from the URL for quick experiments:
//   ?q=low|high   quality tier
//   ?webgl=1      force the WebGL2 backend
//   ?scale=0.6    horizontal compression of the real campus
//   ?debug=1      extra info in the HUD
const qs = new URLSearchParams(location.search);
const num = (k, d) => (qs.has(k) && !isNaN(+qs.get(k)) ? +qs.get(k) : d);

const isMobile =
  matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const weak = (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 8) <= 4;

export const QUALITY = qs.get("q") || (isMobile || weak ? "low" : "high");
export const IS_MOBILE = isMobile;
export const FORCE_WEBGL = qs.get("webgl") === "1";
export const DEBUG = qs.get("debug") === "1";

export const WORLD = {
  scale: num("scale", 0.6), // real metres → game metres (horizontal)
  vscale: num("vscale", 0.8), // terrain relief multiplier
  roadScale: 0.85, // road widths shrink less than the campus so cars still fit
  floorHeight: 3.4,
  campusMargin: 45, // how far (game m) you may wander outside the campus outline
};

export const Q =
  QUALITY === "low"
    ? { pixelRatio: Math.min(devicePixelRatio, 1.25), shadows: 1024, shadowRange: 70, terrainCell: 8, groundTex: 2048, far: 1400 }
    : { pixelRatio: Math.min(devicePixelRatio, 2), shadows: 2048, shadowRange: 110, terrainCell: 4, groundTex: 4096, far: 2600 };

export const PLAYER = {
  radius: 0.35,
  height: 1.75,
  walk: 3.4,
  run: 7.5,
  jump: 5.2,
  gravity: 18,
};

// Ground / building palette (stylized, warm — matches the reference video)
export const COLORS = {
  sky: 0xbfd9ec,
  fog: 0xd8e4e6,
  grass: "#7fae5a",
  grassOutside: "#6f9a52",
  park: "#86b55e",
  forest: "#4f7f3c",
  scrub: "#6e9a4a",
  pitch: "#79b956",
  parking: "#8d8f91",
  road: "#4a4d52",
  roadEdge: "#e9e6dc",
  roadCentre: "#f2f0e6",
  path: "#cfc2a3",
  water: "#4f9fb8",
  waterDeep: 0x3d8aa6,
  walls: [0xefe9dc, 0xf4efe4, 0xe6dccb, 0xdfd8cc, 0xf1e6d2, 0xe9e2d6],
  // the ground itself (not the map): olive and dusty, as in the photos (reference/STUDY.md §5)
  ground: { grass: "#6a7a40", grassOutside: "#5d6b37", park: "#6f7f42", forest: "#47562c", scrub: "#66733a", pitch: "#70863f" },
  roofs: [0xa9553e, 0x9c4a36, 0x8c8f93, 0xb06446, 0x7f8387],
  mosqueDome: 0x3f6fb5,
  bridge: 0x9a6b45,
};

// Ravines that the 30 m elevation data can't resolve, carved along an OSM stream.
// Local knowledge — tune by eye. Units are REAL metres (scaled at load).
//   clip: [xMin, zMin, xMax, zMax] section of the stream to carve (see tools/geo-origin.mjs)
export const GORGES = [
  {
    // between KK11 / KK12 and the Sprint (Kerinchi Link) — the campus has no access to the highway here
    stream: "Sungai Anak Air Batu",
    clip: [850, -800, 980, -60],
    depth: 12,
    width: 30, // rim to rim
  },
];

// registration for the Re:Quran programme the game is named after (18–19 Dis 2026)
export const GTA_EVENT = { name: "GTA: Get to Al-Quran", when: "18–19 Disember 2026", url: "https://forms.gle/yTcJGneZkVnQRCYT9" };
