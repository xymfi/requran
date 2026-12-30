// The CC0 surfaces the game uses. tools/build-textures.mjs downloads them, packs them and
// encodes them into public/textures/. To add a surface, add an entry here and run
//   npm run data:tex
//
//   name    used in code: surface("concrete")
//   from    "ambientcg" or "polyhaven"; id is the asset id on that site
//   tile    metres covered by one repeat (a hint for the shader; code may override it)
//   group   textures are loaded per group, so a later phase can load its own set separately
//   normal  false: the shader never uses this surface's relief, so its normal layer is
//           stored flat (it then compresses to almost nothing)
//
// Only CC0 sources. Every entry ends up in public/textures/CREDITS.md.
export const SURFACES = [
  // Board-marked concrete for the Dewan Tunku Canselor (the 14 Dec experiment)
  { name: "concrete", from: "ambientcg", id: "Concrete029", tile: 2.4, group: "main" },
  // Grass detail over the green parts of the painted ground (the 14 Dec experiment)
  { name: "grass", from: "ambientcg", id: "Grass005", tile: 2.6, group: "main", normal: false },
  // Phase 2, ground and roads
  { name: "asphalt", from: "ambientcg", id: "Asphalt026A", tile: 2.6, group: "main" }, // roads, car parks
  { name: "soil", from: "ambientcg", id: "Ground103", tile: 2.6, group: "main", normal: false }, // laterite, worn grass
  { name: "pavers", from: "ambientcg", id: "PavingStones071", tile: 0.9, group: "main" }, // interlocking footways
  { name: "kerb", from: "ambientcg", id: "Concrete036", tile: 2, group: "main", normal: false }, // kerbs, drains, park paths, flat roofs
  // Phase 3, buildings
  { name: "plaster", from: "ambientcg", id: "PaintedPlaster017", tile: 2.5, group: "main", normal: false }, // painted rendered walls
  { name: "brick", from: "ambientcg", id: "Bricks101", tile: 1.8, group: "main" }, // face-brick walls
  { name: "rooftile", from: "ambientcg", id: "RoofingTiles012A", tile: 3, group: "main" }, // clay tile hip roofs
  { name: "metal", from: "ambientcg", id: "CorrugatedSteel005", tile: 2, group: "main" }, // metal-deck roofs, canopies
];

// Texture size per quality tier (square, power of two)
export const SIZES = { high: 1024, low: 512 };
