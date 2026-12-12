// The trailer's beat grid, shared by the director (camera, text) and the music
// generator (tools/trailer/music.mjs) so cuts, slams and hits land together.
// Plain data, no imports: Node loads this file directly.
export const BPM = 96;
export const BEAT = 60 / BPM; // 0.625 s
export const BAR = BEAT * 4; // 2.5 s
export const DURATION = 57;
export const FPS = 30; // output frame rate
export const SUB = 4; // capture sub-frames per output frame, blended for motion blur

// sections (seconds)
export const S = { intro: 0, drop1: 10, brk: 25, drop2: 30, title: 45, end: 50, out: 55.5 };

// on-screen text. kind: tag (small, letter-spaced), caption (sentence), slam (big word + sub),
// beat (one big word per montage cut), title (game logo), end (end card)
export const TEXTS = [
  { t0: 1.0, t1: 3.5, kind: "tag", text: "Muassis.KL mempersembahkan" },
  { t0: 4.1, t1: 7.3, kind: "caption", text: "Universiti Malaya.", sub: "Kampus sebenar, dibina semula dalam 3D." },
  { t0: 7.8, t1: 9.85, kind: "caption", text: "Kali ini, misinya berbeza." },
  { t0: 10.0, t1: 12.4, kind: "slam", text: "TEROKAI", sub: "seluruh kampus UM" },
  { t0: 12.5, t1: 14.9, kind: "slam", text: "NAIK BAS UM", sub: "atau tunggang motosikal" },
  { t0: 15.0, t1: 17.4, kind: "slam", text: "KUMPUL NUR", sub: "60 bintang tersembunyi" },
  { t0: 17.5, t1: 19.9, kind: "slam", text: "SALAM UKHUWAH", sub: "sapa sahabat, eratkan silaturahim" },
  { t0: 20.0, t1: 22.4, kind: "slam", text: "SOLAT TEPAT WAKTU", sub: "ikut waktu solat zon Kuala Lumpur" },
  { t0: 22.5, t1: 24.9, kind: "slam", text: "10 MISI", sub: "dari Subuh hingga Isyak" },
  { t0: 25.5, t1: 27.6, kind: "caption", text: "Tapi ini bukan sekadar permainan." },
  { t0: 27.75, t1: 29.85, kind: "caption", text: "Setiap sudut kampus", sub: "menyimpan satu renungan Al-Quran." },
  { t0: 30.0, t1: 32.4, kind: "slam", text: "20 KAD KHOWATIR", sub: "renungan Al-Quran · Amru Khalid" },
  { t0: 32.5, t1: 34.9, kind: "slam", text: "KONGSI DI HALAQAH", sub: "bersama sahabat seiman" },
  { t0: 35.0, t1: 37.4, kind: "slam", text: "JAGA ADAB", sub: "tundukkan pandangan · jaga ikhtilat" },
  { t0: 37.5, t1: 39.9, kind: "slam", text: "NAMAMU DI CARTA", sub: "checkpoint Dewan Tunku Canselor" },
  { t0: 40.0, t1: 40.6, kind: "beat", text: "TEROKAI." },
  { t0: 40.625, t1: 41.225, kind: "beat", text: "RENUNGI." },
  { t0: 41.25, t1: 41.85, kind: "beat", text: "AMALKAN." },
  { t0: 41.875, t1: 42.475, kind: "beat", text: "KONGSIKAN." },
  { t0: 42.7, t1: 44.85, kind: "caption", text: "Mulakan hidup dengan petunjuk." },
  { t0: 45.0, t1: 50.0, kind: "title" },
  { t0: 50.0, t1: 57.0, kind: "end" },
];

// musical / visual accents. k: drop (big hit + white flash), slam (hit), boom (title),
// soft (end card), whoosh (cut swish). a = strength (camera shake, flash, loudness)
export const HITS = [
  { t: 10.0, k: "drop", a: 1 },
  { t: 12.5, k: "slam", a: 0.6 },
  { t: 15.0, k: "slam", a: 0.6 },
  { t: 17.5, k: "slam", a: 0.6 },
  { t: 20.0, k: "slam", a: 0.6 },
  { t: 22.5, k: "slam", a: 0.7 },
  { t: 25.0, k: "stop", a: 0.5 },
  { t: 30.0, k: "drop", a: 1 },
  { t: 32.5, k: "slam", a: 0.6 },
  { t: 35.0, k: "slam", a: 0.6 },
  { t: 37.5, k: "slam", a: 0.6 },
  { t: 40.0, k: "slam", a: 0.5 },
  { t: 40.625, k: "slam", a: 0.5 },
  { t: 41.25, k: "slam", a: 0.5 },
  { t: 41.875, k: "slam", a: 0.5 },
  { t: 45.0, k: "boom", a: 1.2 },
  { t: 50.0, k: "soft", a: 0.4 },
];

// black fades: opacity goes from `a` to `b` over [t0, t1]
export const FADES = [
  { t0: 0, t1: 1.4, a: 1, b: 0 },
  { t0: 24.85, t1: 25.0, a: 0, b: 1 },
  { t0: 25.0, t1: 25.6, a: 1, b: 0 },
  { t0: 44.85, t1: 45.0, a: 0, b: 1 },
  { t0: 45.0, t1: 45.5, a: 1, b: 0 },
  { t0: 55.6, t1: 57, a: 0, b: 1 },
];
