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
npm run data:tex   # CC0 textures in tools/textures/sources.mjs → public/textures/ (KTX2 arrays, surfaces.json, CREDITS.md) + public/basis/
node tools/build-bezza.mjs      # reference/car raw Bezza (708k tris, local only) → public/models/bezza.glb (25k tris, painted by src/player/bezzaskin.js, Wheel_FL/FR/RL/RR on their axles, Meshopt)
```

- The campus outline comes from OSM relation 4046604 ("Universiti Malaya"). The origin and bounding box are in `tools/geo-origin.mjs`.
- Credits are required and shown in the HUD: "© OpenStreetMap contributors" (ODbL) and Copernicus DEM (ESA/EU).
- Google Maps and Google Earth are **not** used as data. Their terms forbid extracting meshes or imagery. Use them only as visual reference.

## Textures and benchmark

The plan for CC0 textures is in [TEXTURE-PLAN.md](TEXTURE-PLAN.md); from Phase 3 on it continues in [UPGRADE-PLAN.md](UPGRADE-PLAN.md) (buildings, landscape, vehicles, NPCs, light). The sky is drawn after the opaque world (`?skylast=0` restores the old order).

- **Add a surface:** add a line to `tools/textures/sources.mjs` (ambientCG or Poly Haven id, CC0 only), run `npm run data:tex`, then `surface("name")` in a shader. The 2K downloads are cached in `tools/.cache/textures/`.
- **Ground wear** (`painter.js`): oil stains in car parks, concrete aprons round buildings, worn verges along roads and paths, desire lines where paths turn, all painted once at load. `ground.js` shows soil texture on the warm colours and asphalt on the grey ones.
- **Flat normals:** `normal: false` on a surface in `sources.mjs` stores its normal layer flat, for surfaces whose relief the shaders never use (it then compresses to almost nothing).
- **Baked ambient occlusion** (`?ao=0` turns it off): a soft dark halo round every building footprint is painted into the ground (`painter.js`), and the foot of every wall is darkened from a per-vertex height above the terrain (`bakeGroundHeight` / `wallFootAO` in `buildings.js`). Both cost nothing at run time. Screen-space GTAO was tried and cost 45% FPS at 1080p, so it is not used.
- **Packing:** one KTX2 array per group, kind and tier. `color` is albedo × AO with roughness in alpha; `normal` is X in RGB and Y in alpha. Both are ETC1S: about 380 KB per surface per kind at 1024 px (high tier) and 100 KB at 512 px (low tier).
- **Benchmark:** `npm run bench [label]` starts vite if needed, opens Chrome uncapped at 1920×1080, and visits six spots at 10:00. It runs high and low tiers with textures on and off and prints FPS, p95 frame time and the texture cost. `VARIANTS=`, `OFF=` (the suffix of the "feature off" run, default `&tex=0`) and `HOUR=` change the runs, and `?spots=x,z,lookX,lookZ;…` in a variant replaces the spots. A throwaway warm-up page runs first (`WARM=0` skips it), then each variant runs twice, the list forward and then backward (`ROUNDS=`), averaged so slow drift cancels out; the `rounds` row shows how far the rounds differ. A second table gives GPU ms per frame from WebGPU timestamp queries. A variant can be a full URL (`http://localhost:5198/?q=high`) to compare against another checkout served on another port; separate variants with `|` when they contain commas. Results go to `tools/.cache/bench/`. A single run of a variant can be off by up to about 10% (mostly on the low tier), so judge by the average over rounds.

## Layout

| Path | Purpose |
|---|---|
| `src/config.js` | Quality tiers, world scale, palette |
| `src/game/bench.js` | `?bench` mode for `tools/bench.mjs`: fixed spots, fixed hour, seeded traffic, no auto-downgrade |
| `src/game/perfguard.js` | Auto-downgrade: if FPS stays under 24, steps down resolution → shadows → view distance → resolution, and remembers the level per device (`localStorage` `kampus-perf`) |
| `src/world/` | Data loading, terrain + lake carving, ground painter, collision |
| `src/world/roads.js` | Road and path meshes, markings, painted road names, kerbs and monsoon drains. Textured asphalt (tyre tracks, patches, dusty edges), worn paint, concrete kerbs and pavers |
| `src/world/buildings.js` | Extruded buildings, window bands, hip roofs (shared kit for landmarks). Building material: wall and roof textures (high only) picked per vertex (`surf` attribute) over the faculty colours, mould and rust streaks, patchy paint and algae scaled by building age, window styles (louvres, grilles, tinted glass; `bk` attribute, `kindOf()`), glass that reflects the sky, rooms behind the windows on high (interior mapping) |
| `src/world/facades.js` | Faculty palettes (zone from block code, name or nearest named building), sun-shade ledges, columns, porches, roof copings, stair towers, water tanks and drainpipes (`roofKit()`), instanced air-con units, block-code decals, honeycomb screens (`?detail=0` turns the extra geometry off) |
| `src/world/signs.js` | Faculty name plinths with flagpoles and navy department boards, using the real names from OSM (one canvas atlas) |
| `src/world/street.js` | Zebra crossings (yellow and white) with rumble bars where footways cross roads, boom gates, guardhouses and gate pillars from `data/barriers.json`, the main "UNIVERSITI MALAYA" arch, state-flag banners on the lamp posts of named roads |
| `src/world/parking.js` | Car-park bay lines and parked cars, along the mapped aisles |
| `src/world/bikes.js`, `src/game/bikemodel.js` | Rows of parked motorcycles (`?bikes=0` hides them); the motorcycle shape, also used by the player's bike |
| `src/game/carshape.js`, `caratlas.js`, `busmodel.js` | Vehicle bodies (loft, wheels), the drawn atlas of windows, lamps and door lines, and the two UM buses |
| `src/world/roadgrid.js` | The shared "is this point on a road" test, used before placing anything near roads |
| `src/world/landmarks.js` | Procedural landmarks keyed by OSM name (DTC, Perpustakaan Utama, Masjid Ar-Rahman) |
| `src/world/concrete.js` | Board-marked concrete on the DTC: surface "concrete" over the vertex colours, panel joints and rain streaks in the shader (`?dtctex=0` turns it off) |
| `src/world/ground.js` | Terrain material: grass, soil or asphalt texture per pixel, picked from the colour of the painted ground (`?groundtex=0` turns it off) |
| `src/world/skyenv.js` | Sky reflections on every standard material: the sky gradient evaluated along the reflected ray (no cube map), so it follows the day/night cycle. Specular only; diffuse sky light stays with the hemisphere light. `?env=0` turns it off |
| `src/world/surfaces.js` | CC0 surface textures: loads the KTX2 texture arrays from `public/textures/` and gives shaders `sample()`, `perturb()` (normal maps), `nearFade()` and `rotate()`. `?tex=0` turns every texture off |
| `src/world/plants.js`, `vegetation.js` | Plant shapes and materials; where trees, beds and grass tufts stand |
| `src/world/banks.js`, `skyline.js` | Blue railings along the streams; the KL towers on the horizon |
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
| `src/game/people.js`, `src/game/peoplemodel.js` | The students' bodies, clothes and poses, animated in the vertex shader; also the sister avatar and mission friends |
| `src/game/crowd.js` | Students on footpaths and road verges: chat groups, bus-stop waiters, greetings, dodging |
| `src/world/sky.js`, `daynight.js` | TSL sky (sun, moon, stars, drifting clouds), KL haze, game clock, real KL sun path, palettes, overcast afternoons on every second day, prayer times. `?haze=0`, `?clouds=0`, `?overcast=0\|1` |
| `src/world/grade.js` | Colour grade inside the tone-mapping step, no extra pass. `?grade=0` turns it off |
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
