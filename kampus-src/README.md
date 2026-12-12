# Kampus UM 3D

An open-world walk around the University of Malaya campus, built with three.js (`three/webgpu`). It falls back to WebGL2 automatically. Served by the main site at `/kampus/`.

## Develop

```sh
cd kampus-src
npm install
npm run dev        # http://localhost:5173 (also on your LAN for phone testing)
npm run build      # writes ../kampus/ (commit this folder; it is what the site serves)
```

URL switches: `?q=low|high` sets the quality tier (and ignores the saved auto-downgrade level), `?webgl=1` forces WebGL2, `?scale=0.6` sets the campus compression, `?debug=1` puts real-metre coordinates in the FPS tooltip, `?at=x,z[,lookX,lookZ]` spawns at a spot (real metres, from `tools/geo-origin.mjs`), `?time=21` sets the starting game hour (default 17:00) and `?hour=120` sets how many real seconds a game hour lasts.

## Map data (already committed in `public/data/`)

```sh
npm run data:osm   # OpenStreetMap → public/data/campus.json (add --cached to reuse tools/.cache)
npm run data:dem   # Copernicus GLO-30 → public/data/terrain.json
node tools/fetch-barriers.mjs   # OSM gates, boom barriers, guardhouses → public/data/barriers.json (--cached too)
node tools/build-bezza.mjs      # reference/car raw Bezza (708k tris, local only) → public/models/bezza.glb (25k tris, trim materials by region, Wheel_FL/FR/RL/RR on their axles, Meshopt)
```

- The campus outline comes from OSM relation 4046604 ("Universiti Malaya"). The origin and bounding box are in `tools/geo-origin.mjs`.
- Credits are required and shown in the HUD: "© OpenStreetMap contributors" (ODbL) and Copernicus DEM (ESA/EU).
- Google Maps and Google Earth are **not** used as data. Their terms forbid extracting meshes or imagery. Use them only as visual reference.

## Layout

| Path | Purpose |
|---|---|
| `src/config.js` | Quality tiers, world scale, palette |
| `src/game/perfguard.js` | Auto-downgrade: if FPS stays under 24, steps down resolution → shadows → view distance → resolution, and remembers the level per device (`localStorage` `kampus-perf`) |
| `src/world/` | Data loading, terrain + lake carving, ground painter, collision |
| `src/world/roads.js` | Road and path meshes, markings, painted road names |
| `src/world/buildings.js` | Extruded buildings, window bands, hip roofs (shared kit for landmarks) |
| `src/world/facades.js` | Faculty palettes (zone from block code, name or nearest named building), sun-shade ledges, columns, porches, instanced air-con units, block-code decals, honeycomb screens (`?detail=0` turns the extra geometry off) |
| `src/world/signs.js` | Faculty name plinths with flagpoles and navy department boards, using the real names from OSM (one canvas atlas) |
| `src/world/street.js` | Zebra crossings (yellow and white) with rumble bars where footways cross roads, boom gates, guardhouses and gate pillars from `data/barriers.json`, the main "UNIVERSITI MALAYA" arch, state-flag banners on the lamp posts of named roads |
| `src/world/landmarks.js` | Procedural landmarks keyed by OSM name (DTC, Perpustakaan Utama, Masjid Ar-Rahman) |
| `src/world/vegetation.js` | Instanced rain trees, palms, conifers and shrubs with wind sway |
| `src/world/water*.js`, `gorges.js`, `highways.js` | Lakes + TSL water, bridges, ravines, viaducts and barriers |
| `src/world/sky.js`, `scenery.js` | Sky, sun and shadows, horizon hills, clouds |
| `src/player/` | Character, camera rig, keyboard/mouse/touch input |
| `src/ui/minimap.js` | Minimap + full map (mission markers, zooms out with speed) |
| `src/player/vehicles.js` | Motorcycle (F summons it anywhere) and the UM bus (F when beside it) in two liveries: the older yellow and navy fleet and the silver e-bus with a sky-blue swoosh. Arcade handling with sideways slip: Space is the handbrake (drift), tuned per vehicle by `grip`, `hbGrip`, `hbBrake`, `driftSteer` |
| `src/game/missions.js` | Missions tied to the Re:Quran events, data-driven (venues from posters, located via OSM) |
| `src/game/nur.js`, `save.js` | Nur ✦ collectibles; progress saved in localStorage (`rq_k3d`) |
| `src/world/roadgraph.js` | Directed road graph (oneway-aware, largest strongly connected part), routes, spawn sampling |
| `src/game/busplan.js`, `buses.js` | Bus line over the OSM bus stops (snapped, merged, ordered by driving distance), shelters, boarding |
| `src/player/bezza.js`, `src/game/carmodels.js` | Low-poly car kit shared by the traffic, and the silver Bezza VQC 3375: 5% of cars joining the traffic (one at a time, `?bezza=1` forces it), and one parked at the Faculty of Engineering that the player can drive (F). Up close the Bezza is `public/models/bezza.glb` (25k tris, Meshopt, 8 trim materials merged at load into one sky-reflecting physical material, 7 draw calls, wheels spin and steer); past 40 m, or if the file fails, it is the low-poly kit car |
| `src/game/traffic.js` | Instanced cars in local shapes (small and tall hatchbacks, a three-box sedan, an MPV, a white van; no badges): left lane, bends, queueing, honking at the player, overtaking parked things |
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

The campus-wide look study is in `reference/STUDY.md`. It is based on Wikimedia Commons photos kept locally in `reference/web/` (git-excluded, with attributions in `reference/web/SOURCES.md`).


Landmark photos go in `reference/buildings/<OSM building name>/`. **Never put them in `../kampus/`**: that folder is the build output and every `npm run build` wipes it. The builders live in `src/world/landmarks.js`, keyed by the OSM `name`. Each one builds on the real footprint, and its facade orientation comes from the site (for example, the DTC's lettered side faces Lingkungan Budi to the north).

## Trailer

`?trailer` plays a scripted ~57 s cinematic over the live world (no HUD): shots in
`src/trailer/director.js`, beat grid, text cards and hits in `src/trailer/timeline.js`.
To render the MP4 (needs Chrome and ffmpeg, with `npm run dev` on port 5199):

    node tools/trailer/capture.mjs stills        # contact-sheet stills to check shots
    node tools/trailer/capture.mjs full          # 1920×1080 sub-frames at 120 Hz (~8 min)
    node tools/trailer/music.mjs                 # synthesised score (PERC=1: percussion only)
    node tools/trailer/encode.mjs                # 4:1 blend = motion blur, grain, -14 LUFS

Output goes to `tools/trailer/out/` (git-ignored).
