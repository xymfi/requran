# Upgrade plan: buildings, landscape, vehicles and NPCs

Asked for on 2026-12-23: better modelling, lighting, shading and textures for NPCs, vehicles and buildings, one phase at a time, with the performance cost noted for each phase. Before that, study what the real UM looks like and use it in the game.

This plan takes in Phases 3–6 of [TEXTURE-PLAN.md](TEXTURE-PLAN.md): buildings, vehicles and props, vegetation, and light. That plan's pipeline (`surfaces.js`, KTX2 arrays, `npm run bench`) and its rules still apply. The study is in [reference/STUDY.md](reference/STUDY.md), Part 2 (§5–§8).

**Rules for every phase**
- Budget: at most about **5% FPS on high and 3% on low** per phase, measured with `npm run bench`. Each phase is measured against the previous phase's checkout, served side by side (ABBA rounds, judged on the average).
- A feature goes on the low tier only if its cost on low stays within 3%.
- Every new effect has a URL switch so it can be turned off and compared.
- Everything is procedural or a CC0 texture. No AI 3D, and no photos copied from the study. The player's GLB stays player-only.
- Each phase ends with screenshots next to the matching reference photos, a bench table here, and a stop for the user's review. Nothing is committed without approval.
- Token estimates are rough. They cover the build, the bench runs and one round of fixes.

---

## Phase A — Study · ✅ done 2026-12-23
- [x] Landscape, surfaces, light and people from the reference photos (STUDY.md §5–§7).
- [x] Game against reality, from screenshots at the bench spots and four faculty spots (§8).

The study found these gaps, biggest first:
1. **Landscape:** too few, too small trees. No shrubs at the wall feet. Lime-green, even grass. A cyan lake. No KL skyline.
2. **People:** capsule bodies.
3. **Walls:** they read as grey concrete instead of faded paint.
4. **Cars:** flat slabs with no wheel arches.
5. **Light:** too clear and saturated for KL.

## Phase B — Buildings · size: medium · built 2026-12-23, waiting for review
Builds on TEXTURE-PLAN Phase 3 (built, not committed), which was over budget on high.
- [~] Trim the Phase 3 cost. Measured on this PC, high tier, GPU ms per frame against Phase 2:
  - Building textures off (`notex`, a test switch) brings the GPU time back to Phase 2. So, as found before, the cost is the wall-texture block.
  - None of these lowered it: a coarser mip (bias 1.5), anisotropy 1 (−0.06 ms), skipping the normal maps (−0.07 ms), reading only within 70 m, skipping the read on plaster, on metal or on downward faces (real branches), no interiors, or the surface picks per pixel instead of per vertex. The cost is the shader as a whole, not the texture read.
  - A depth pre-pass for the merged building mesh did not help either (±1%), so it was removed.
  - **Kept:** the sky is now drawn after the world (`sky.js`, `?skylast=0` = old order), so the depth test skips every sky pixel already covered. It saves 0.1–0.35 ms on high, nothing measurable on low.
- [x] Weathering by building age (attribute `bk`: window style + age, `kindOf()` in `buildings.js`):
  - mould streaks scale with age; one streak column in five is rust
  - patchy repainting and green-grey algae at the wall foot (high tier)
  - new blocks (Canseleri, HIR, Alam Bina) stay clean; the hospital blocks and the mosque get light weathering
- [x] Windows by building age: louvred glass strips with dark blade edges (older blocks), light painted steel grilles (colleges), tinted glass (new blocks, hospital). Past ~45 m the thin lines fade to their average shade, so they don't shimmer. Lit rooms at night show through the grilles and blades.
- [x] Modelling on flat roofs (`roofKit()` in `facades.js`, in the merged mesh, `?detail=0` off):
  - a concrete coping proud of the wall along the roof edge (high only)
  - a stair/lift tower on blocks of 3+ floors, and a water-tank room on most blocks, only where they fit the footprint
  - dark drainpipes down up to four corners
- [x] Landmarks: gold-leaf metal on the domes and finials (sky reflections), clay tile on the mosque's maroon skirt roof, metal deck above.
- [ ] Not done, moved on: entrance railings (the porches already have steps). Walls still read grey in shade. That is most likely the light (the dark olive ground colour of the hemisphere light), so it goes to Phase F.
- Technical: WebGPU allows 8 vertex buffers per pipeline. The new attribute made 9, so `glow`, `pat`, `surf` and `bk` now share one interleaved buffer.

**Cost against Phase 2** (desktop, 1920×1080, WebGPU, six spots, three steady rounds; Phase 2 checkout on port 5198). This is Phase 3 and Phase B together:

| | Phase 2 | Phase B | change |
|---|---|---|---|
| High | 90.9 FPS · 2.93 ms GPU | 90.2 FPS · 3.38 ms GPU | −0.8% FPS, +0.45 ms GPU (+15%) |
| Low | 109.7 FPS · 2.04 ms GPU | 105.9 FPS · 2.22 ms GPU | −3.5% FPS, +0.18 ms GPU (+9%) |

Draw calls are unchanged (503 high, 399 low). Triangles: +96k on high (2.67M → 2.76M, shadows included), +17k on low.

- **Read this carefully:** on this PC the game is now CPU-bound. The GPU needs 3.4 ms of an 11 ms frame. So the FPS barely moves on high, but the GPU time is over the 5% budget on both tiers. It would show as lost FPS on a GPU-bound machine: a weak laptop, or a phone on the low tier.
- The machine has changed since the 17 Dec runs. GPU time per frame was 10.6 ms then and is about 3 ms now, for the same Phase 2 build. Absolute numbers from before 23 Dec are not comparable.
- Low tier: no building textures, as before. It keeps the weathering and the glass, and adds the window styles and the roof kit (without the coping).

## Phase B2 — Infrastructure fixes · built 2026-12-24, waiting for review
Asked for by the user on 24 Dec: fix what looks odd or incorrect. Found with aerial shots and a conflict count.
- [x] Roads run level across slopes (`Terrain.gradeRoads`): tilted road sections 153 → 3 of 1,608 on high, 8 on low. The road mesh follows the ground in between, so grass rarely shows through.
- [x] `roadgrid.js`: one shared "is this on a road" test. Lamps on roads 9 → 0. Canopy posts are skipped on roads (164 of 1,699 stood on one) and inside buildings. Guardhouses, booms and gate pillars keep off every road; where no free spot exists there is none.
- [x] Viaducts: parapets, barriers and edge lines open where ways merge; pillars avoid roads and lower decks; asphalt grain.
- [x] Lake: olive water with no repeating pattern, low concrete lip, even bank on the mapped outline.
- [x] Streams are open concrete drains instead of blurred blue paint.
- [x] Car parks (`parking.js`): one asphalt sheet, kerb, 740 bays, parked cars (458 high, 159 low), solid to walk into.
- [x] Crossings: at least ~40 real metres apart, off junctions and road names; rumble bars on named roads only.
- [ ] Left: 24 mapped roads run through buildings (some are real covered passages, some may be map errors; needs local knowledge). A few small kerb gaps at Y-junctions. Bays follow the mapped aisles, so some lots look loose.

| | before | after |
|---|---|---|
| High, 6 spots | 70.3 FPS · 12.20 ms GPU | 69.6 FPS · 13.13 ms GPU (−1% FPS, +8% GPU) |
| Low, 3 spots, after merging and hiding far cars | 101.3 FPS · 9.30 ms GPU | 102.7 FPS · 9.16 ms GPU (level, spots vary −7% to +19%) |

"Before" is Phase B as built, not Phase 2. High was measured before far cars were hidden, so it should be no worse now. Two rounds each. The GPU ran much slower than on 23 Dec (12 ms against 3 ms for the same scene), so compare only within a table.

## Phase C — Landscape · ✅ done, committed 2026-12-25
- [x] Trees (`plants.js`, `vegetation.js`): rain trees, tall forked trees, forest trees, bamboo, coconut, royal and areca palms. Avenues along the campus roads, rows along longer paths, groups on the lawns, closed forest on the hills. Leaf cards near the camera on high only. Bark is a noise pattern, not a CC0 texture.
- [x] Shrubs: hedge, ixora, cordyline or bush beds along the campus buildings, with gaps for doors. No planters.
- [x] Grass: olive tones, dry and dark patches, darker grass and laterite on banks; grass tufts near the camera on high.
- [x] Blue railings along the streams (`banks.js`). **Retaining walls are not built:** a wall set on today's terrain stands free of the bank, so the terrain would have to be cut first.
- [x] Lake: a dark treeline in the reflection (painted in the shader, not a true mirror).
- [x] KL skyline (`skyline.js`) at the real bearings, drawn behind everything in one call. Hills to the east and north-east lowered; all hills now wooded, not faceted.
- **Switches:** `?leaves=0`, `?tufts=0`, `?beds=0`, `?banks=0`, `?skyline=0`.
- **Plants:** about 17,000 trees and 5,400 shrubs on high; about 7,000 and 3,200 on low.

| Against B2 (1080p, 2 rounds) | FPS | GPU ms |
|---|---|---|
| high, 6 spots | 74.4 → 74.7 (level) | 12.54 → 12.45 |
| low, 3 spots | 115.4 → 121.8 (+6%, about the size of the noise) | 8.00 → 7.76 |

The first version cost 16% FPS on high. It became level by drawing each kind of plant in one call for the whole map (the list is refilled when the tiles in view change) and using a plain matte material. In three 0.187, partial instance uploads (`addUpdateRange`) showed wrong plants on WebGPU, so whole lists are uploaded.

Checked: no plant on a road, path, in a building or in water, and none in the study circles; start point clear; WebGL2, night, driving-height views and the build are fine. Not tested: a real phone, playing through the missions. After the bench, a clear zone at the start point and bus stops and a new shape for one tower were added.

## Phase D — Vehicles · ✅ done, committed 2026-12-28
- [x] Cars (`carshape.js`, `caratlas.js`, `carmodels.js`): bodies are lofted from cross-sections, with real wheel arches. Windows, pillars, lamps, grilles, door lines, handles and plates are drawn on one shared canvas atlas in real proportions. A small SUV joins the fleet, so there are 6 types plus the Bezza stand-in. Rims turn in the shader.
- [x] Paint: smoother paint, dark reflective glass, dust along the sills, a dusty tint that varies between parked cars.
- [x] Buses (`busmodel.js`): both liveries redrawn from the photos, with rounded corners, arches, two doors, seats, route card, destination board and cabin light at night.
- [x] Motorbikes (`bikemodel.js`, `world/bikes.js`): an underbone shape for the player's bike and parked rows, in car-park bays beside buildings and on concrete stands by the blocks. `?bikes=0` turns the rows off.
- [x] Contact shadow under every vehicle, both tiers.
- [x] Fix: vehicles stood 10 cm inside the drawn road surface; they now stand on it (`roadLift` in `roadgrid.js`).
- **Triangles:** car about 1,900 near and 650 far (400 before); bike 3,200 and 1,300. Parked cars and bikes are instanced round the camera, near and far lists.
- **Bench against Phase C** (2 rounds, FPS / GPU ms): high, 4 spots, 70.3 → 70.3 / 12.99 → 13.17; low, 2 spots, 94.8 → 98.2 / 8.57 → 8.46. Level on both.
- **Left out:** the double-decker, the box lorry, and front wheels that steer on traffic cars. Paint has no separate clear-coat layer.
- [x] **The Bezza VQC 3375** (2026-12-28, at the user's request): same model, but its lamps, grille, glass and shut lines are now drawn crisply (`player/bezzaskin.js`, traced from the raw model) instead of being coloured per triangle, which left ragged edges. The rear plate moved from the bumper to its recess in the boot. Still 25k triangles and 5 draws; the file is 149 KB (162 before). Its cost was not benched on its own.

## Phase E — NPCs (students) · ✅ done, committed 2026-12-28
- [x] Sculpted bodies (`game/peoplemodel.js`), one mesh per sex holding every garment, switched per person.
  - Brothers: T-shirt (some striped), polo, plain or checked shirt; baju Melayu with sampin; kopiah; two hair styles; backpack or sling bag.
  - Sisters: baju kurung (plain, flowers, small motif) or blouse with a long skirt; tudung bawal or a longer round one; backpack or tote. Some wear glasses.
- [x] Animation in the vertex shader (`game/people.js`): walk and run with bending knees and elbows, skirts that follow the legs, talking, looking at a phone, greeting, hand on the chest, riding, sitting (cross-legged or kneeling). A person is 32 numbers.
- [x] Shading: matte cloth, baked shade in the folds, a faint sky rim, a soft shadow at the feet on both tiers.
- [x] The same body is used by the sister avatar, mission friends and the study circles.
- [x] Fix: feet no longer sink into drawn roads and paths (`footLift`).
- [x] Fix: chat groups formed on roads at junctions (about 1 in 5 samples); now none in 1,773 samples.
- **Triangles:** about 3,200 per person, all garments included (the plan said 800–1,200); unworn garments shrink to nothing.
- **Bench against Phase D** (2 rounds, 3 spots, FPS / GPU ms): high 74.1 → 75.3 / 12.63 → 12.70; low 111.1 → 112.8 / 8.21 → 7.91. Level on both, not faster as the plan hoped.
- **Left out:** lanyards, sandals, jubah. Raised arms can pass through a tudung. Not tested: a real phone, playing through the missions.

## Phase F — Light, haze and the final check · committed 2026-12-28
- [x] KL haze (`sky.js`, `?haze=0`): thin near by, blue-grey beyond about a kilometre, warmer towards a low sun on high. The sky's horizon band takes the same colour.
- [x] Sky: soft drifting clouds drawn in the sky shader (`?clouds=0` brings the low-poly ones back). Every second game day clouds over between about 13:00 and 19:00 (`?overcast=1` always, `?overcast=0` never); the first day stays fair.
- [x] Light (`daynight.js`): softer midday, brighter mornings, dusk and nights, so people and trees no longer go black.
- [x] Colour grade (`grade.js`, `?grade=0`): slightly less colour, warm lights, cool shadows, vignette on high. A formula inside the existing tone-mapping step, not a lookup table or an extra pass.
- [x] Bloom tested and dropped: −16% FPS (61.5 → 51.5) for almost no visible change next to the new glow sprites on the lamp heads.
- [x] Night: lamp glow; on low, students near a lamp are lit by it (high has real lights). Windows, car and bus lights checked.
- [x] Fix: trees could stand in different places from one load to the next, because the painted map was read back from the graphics card. It is now drawn without it (`painter.js`).
- [x] The build into `kampus/` (2026-12-28, not pushed).
- [ ] A check on a real phone.
- **Left out:** rain, storm mode and wet roads (from TEXTURE-PLAN Phase 6).

| 3 spots, 2 rounds, FPS · GPU ms | before the upgrade (Phase 2) | Phase E | Phase F |
|---|---|---|---|
| High | 89.1 · 10.21 | 77.9 · 12.58 | 78.0 · 12.57 |
| Low | 108.1 · 8.30 | 104.1 · 8.36 | 103.2 · 8.39 |

- Phase F is level with Phase E. The whole upgrade (Phase 3 to F) costs −12% FPS / +23% GPU on high and −5% / +1% on low.
- On low, haze, clouds and grade together cost about 6% FPS against the same build with them off, over the 3% rule. Alone, haze is about 0% and clouds and grade about 3% each (measured before a last trim).
- The first spot of a bench run holds a stall of 2–3 s that normal play does not have, so these runs start with a throwaway spot.

---

## Decisions (2026-12-23)
1. **Order:** B → C → D → E → F (buildings, landscape, vehicles, NPCs, light).
2. **Phase 3:** keep the uncommitted TEXTURE-PLAN Phase 3 work and trim it to budget as the first step of Phase B.
3. **Crowd:** keep Malay dress only, with more variety in the clothes.

## Log
| Date | Phase | Note |
|---|---|---|
| 2026-12-23 | A | Study Part 2 (landscape, surfaces, light, people, game against reality); plan written |
| 2026-12-23 | B | Buildings: weathering by age, window styles, roof kit, gold domes, sky drawn last. With Phase 3: high −0.8% FPS / +15% GPU, low −3.5% FPS / +9% GPU against Phase 2. Committed 2026-12-24 |
| 2026-12-24 | B2 | Infrastructure: level roads, props off roads, viaduct merges, lake, drains, car parks, crossings. High −1% FPS / +8% GPU, low level. Committed 2026-12-24 |
| 2026-12-25 | C | Landscape: trees, beds, grass, railings, skyline. Level on high and low. Committed 2026-12-25 |
| 2026-12-25 | D | Vehicles: lofted cars with an atlas, buses, motorbike rows, contact shadows. Level on high and low. Committed 2026-12-28 |
| 2026-12-28 | D | Bezza VQC 3375: drawn paintwork, plate in its recess. Committed 2026-12-28 |
| 2026-12-28 | E | Students: sculpted bodies, clothes, shader animation, seated poses. Level on high and low. Committed 2026-12-28 |
| 2026-12-28 | F | Haze, drawn sky with overcast afternoons, brighter palette, colour grade, lamp glow. Level with E on both tiers. Committed 2026-12-28 |
