import { defineConfig } from "vite";

// Builds the game into ../kampus so the static site serves it at /kampus/
export default defineConfig({
  base: "./",
  build: {
    outDir: "../kampus",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 1500,
  },
});
