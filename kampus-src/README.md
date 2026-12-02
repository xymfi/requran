# Kampus UM 3D

An open-world walk around the University of Malaya campus, built with three.js (`three/webgpu`). It falls back to WebGL2 automatically. Served by the main site at `/kampus/`.

## Develop

```sh
cd kampus-src
npm install
npm run dev        # http://localhost:5173 (also on your LAN for phone testing)
npm run build      # writes ../kampus/ (commit this folder; it is what the site serves)
```

URL switches: `?q=low|high` sets the quality tier, `?webgl=1` forces WebGL2, `?scale=0.6` sets the campus compression, `?debug=1` puts real-metre coordinates in the FPS tooltip, `?at=x,z[,lookX,lookZ]` spawns at a spot (real metres, from `tools/geo-origin.mjs`), `?time=21` sets the starting game hour (default 17:00) and `?hour=120` sets how many real seconds a game hour lasts.

## Map data (already committed in `public/data/`)

```sh
npm run data:osm   # OpenStreetMap → public/data/campus.json (add --cached to reuse tools/.cache)
npm run data:dem   # Copernicus GLO-30 → public/data/terrain.json
```

- The campus outline comes from OSM relation 4046604 ("Universiti Malaya"). The origin and bounding box are in `tools/geo-origin.mjs`.
- Credits are required and shown in the HUD: "© OpenStreetMap contributors" (ODbL) and Copernicus DEM (ESA/EU).
- Google Maps and Google Earth are **not** used as data. Their terms forbid extracting meshes or imagery. Use them only as visual reference.

## Layout

| Path | Purpose |
|---|---|
| `src/config.js` | Quality tiers, world scale, palette |
| `src/world/` | Data loading, terrain + lake carving, ground painter, collision |
| `src/world/roads.js` | Road and path meshes, markings, painted road names |
| `src/world/buildings.js` | Extruded buildings, window bands, hip roofs (shared kit for landmarks) |
| `src/world/landmarks.js` | Procedural landmarks keyed by OSM name (DTC, Perpustakaan Utama, Masjid Ar-Rahman) |
| `src/world/vegetation.js` | Instanced rain trees, palms, conifers and shrubs with wind sway |
| `src/world/water*.js`, `gorges.js`, `highways.js` | Lakes + TSL water, bridges, ravines, viaducts and barriers |
| `src/world/sky.js`, `scenery.js` | Sky, sun and shadows, horizon hills, clouds |
| `src/player/` | Character, camera rig, keyboard/mouse/touch input |
| `src/ui/minimap.js` | Minimap + full map (mission markers, zooms out with speed) |
| `src/player/vehicles.js` | Motorcycle (F summons it anywhere) and the UM bus (F when beside it) |
| `src/game/missions.js` | Missions tied to the Re:Quran events, data-driven (venues from posters, located via OSM) |
| `src/game/nur.js`, `save.js` | Nur ✦ collectibles; progress saved in localStorage (`rq_k3d`) |
| `src/world/roadgraph.js` | Directed road graph (oneway-aware, largest strongly connected part), routes, spawn sampling |
| `src/game/busplan.js`, `buses.js` | Bus line over the OSM bus stops (snapped, merged, ordered by driving distance), shelters, boarding |
| `src/game/traffic.js` | Instanced cars: left lane, bends, queueing, honking at the player, overtaking parked things |
| `src/game/crowd.js` | Instanced students on footpaths and road verges: chat groups, bus-stop waiters, greetings, dodging |
| `src/world/sky.js`, `daynight.js` | TSL sky (sun, moon, stars), game clock, real KL sun path, palettes, prayer times |
| `src/world/lamps.js` | Street lamps, light pools on the ground, a few real lights near the camera (high tier) |
| `src/audio/sound.js` | Everything you hear, synthesised with Web Audio (no audio files) |

## Local knowledge the open data misses

- **Ravines:** the 30 m elevation data can't resolve narrow ravines, so they are carved along named OSM streams using `GORGES` in `src/config.js` (depth/width in real metres). The ravine between KK11/KK12 and the Sprint (Kerinchi Link) follows Sungai Anak Air Batu.
- **Highways:** OSM `bridge=yes` roads that don't cross a lake become viaducts stacked by `layer`. Expressways (motorway/trunk) are fenced off, so no highway can be reached on foot. See `src/world/highways.js`.

## Living campus (phase 4)

- **Day and night:** a game hour lasts 2 real minutes and the game starts at 17:00. The sun follows the real path over Kuala Lumpur in late November. **T** skips an hour. Prayer times are approximate for the Kuala Lumpur zone and shown under the clock. A toast and a soft bell mark each one (no azan recording is bundled).
- **Bus line:** one loop over the in-campus OSM stops. Stops closer than 16 m are merged, and each stop is served from the side of the road it stands on. Wait at a stop and press **F** when the bus pulls in to board; press **F** at another stop to get off.
- **Traffic and students** only exist near the player and respawn out of sight, so the cost doesn't grow with the campus. Counts are in `CAR_COUNT` (`traffic.js`) and `PED_COUNT` (`crowd.js`), lower on the low tier.

## Photo references

Landmark photos go in `reference/buildings/<OSM building name>/`. **Never put them in `../kampus/`**: that folder is the build output and every `npm run build` wipes it. The builders live in `src/world/landmarks.js`, keyed by the OSM `name`. Each one builds on the real footprint, and its facade orientation comes from the site (for example, the DTC's lettered side faces Lingkungan Budi to the north).
