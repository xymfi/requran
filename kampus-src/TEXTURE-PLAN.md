# Texture plan: CC0 textures for a more photoreal, GTA-like look

Proposed 2026-12-16. Status: **Phase 2 done 2026-12-17**; Phase 3 built, waiting for review (over budget on high, see below). Phases 0–2 are committed. Decisions are at the end of this file.

**Since 2026-12-23, Phases 3–6 continue in [UPGRADE-PLAN.md](UPGRADE-PLAN.md)** (buildings, landscape, vehicles, NPCs, light), with the same rules.

Starting point: the DTC concrete and grass experiment from 14 Dec (`src/world/concrete.js`, `grass.js`, `detailtex.js`). It is not committed yet.

**Why lighting comes early:** textures alone won't make it look like GTA. PBR textures (roughness and bump detail) look flat without reflections, ambient occlusion and colour grading. So lighting is Phase 1, and post-processing has its own phase.

**Rules for every phase**
- Texture sources are CC0 only: ambientCG, Poly Haven, ShareTextures. Every texture goes in `public/textures/CREDITS.md`.
- Each phase may cost at most about 5% FPS on the high tier and about 3% on the low tier, measured at fixed camera spots. Anything over that gets trimmed.
- Each new effect has a URL switch so it can be turned off for comparison.
- I give a token estimate before starting each phase.

---

## Phase 0 — Pipeline and budget · size: small · ✅ done 2026-12-16
- [x] `npm run data:tex` (`tools/build-textures.mjs`, list in `tools/textures/sources.mjs`): downloads ambientCG / Poly Haven by ID, packs and resizes to 1024 px (high) and 512 px (low), and encodes KTX2. No WebP fallback was needed: KTX2 works on both WebGPU and WebGL2.
- [x] One shared shader helper, `src/world/surfaces.js`:
  - all surfaces of a group in one texture array (color: albedo × AO + roughness; normal: XY)
  - world-based mapping (`sample()`, `perturb()` for normal maps)
  - distance fade (`nearFade()`) and repeat-breaking (`rotate()` for a second sample)
  - `?tex=0` turns it off
- [x] The DTC concrete and the grass were moved onto it and calibrated to look as before. The old WebP files and `detailtex.js` were removed.
- [x] `npm run bench` (`tools/bench.mjs` + `?bench` mode): six fixed spots, both tiers, textures on and off.
- [x] `public/textures/CREDITS.md` (generated)

**Baseline (desktop, 1920×1080, WebGPU, average of six spots):**

| | textures off | textures on (DTC + grass) | cost |
|---|---|---|---|
| High | 75.3 FPS | 69.9 FPS | −7.2% |
| Low | 92.7 FPS | 87.8 FPS | −5.2% |

The 14 Dec experiment is already over the per-phase budget (5% / 3%). Most of the cost is the grass, which shades the whole ground; the open-grass spot costs −11.5% on high. Fix it in Phase 2 when the ground is rebuilt, for example by skipping the sample past the fade distance.
Download: 1.5 MB on high and 0.4 MB on low for the two surfaces, plus a one-time 0.6 MB for the Basis transcoder.

## Phase 1 — Lighting base · size: small · ✅ done 2026-12-17
- [x] Sky reflections, `src/world/skyenv.js` (`?env=0` off): the sky gradient is computed along the reflected ray from the sky's own uniforms, so it follows the day/night cycle with no cube map to re-render and no hitch. Specular only, because diffuse sky light already comes from the hemisphere light. Water keeps its own Fresnel sky.
- [x] Ambient occlusion, baked for both tiers (`?ao=0` off):
  - a soft dark halo round every building, painted into the ground
  - darker wall feet on buildings and landmarks (DTC concrete included)
  - **Screen-space GTAO was tried and dropped:** it cost −45% FPS on high at 1080p (35.5 vs 64.9 FPS), against a 5% budget.
- [x] Tone mapping and exposure: brightness is unchanged with the new lighting, so ACES stays. The GTA IV colour grade belongs to Phase 6.

**Cost** (desktop, 1920×1080, WebGPU, average of six spots, lighting on vs `?env=0&ao=0`):

| | off | on | cost |
|---|---|---|---|
| High | 68.3 FPS | 67.0 FPS | −2.0% |
| Low | 84.7 FPS | 83.0 FPS | −2.0% |

Both are within budget (5% high, 3% low). The visible gain is modest: sky sheen on glass and cars, and darker grass and wall bases where buildings meet the ground. The reflections show properly once windows get smooth glass in Phase 3, and wet roads come in Phase 6.

## Phase 2 — Ground and roads · size: medium · ✅ done 2026-12-17
New CC0 surfaces (ambientCG): Asphalt026A, Ground103 (soil), PavingStones071 (interlocking pavers), Concrete036 (kerbs, drains, park paths). Grass and soil store flat normal layers (`normal: false`), since nothing uses their relief.
- [x] Asphalt (`roads.js`): texture grain and roughness over our road colour, relief on high.
- [x] Darker, smoother tyre tracks in every lane, an oil line down each lane centre, lane-wide repair patches, resurfaced sections of slightly different tone, and dust along the edges. Cracks come from the texture.
- [x] Worn paint on the edge lines, centre dashes and the blue lines of Lingkungan Budi.
- [x] Concrete kerbs (grain and road grime at the foot), and monsoon drains (longkang) right behind the kerbs, except where a footpath runs there. The drains are flat strips shaded to look sunken.
- [x] Terrain (`ground.js`, replaces `grass.js`, `?groundtex=0`): the colour of the painted ground picks the texture per pixel: green → grass, grey → asphalt (car parks, aprons), warm → soil. One texture read per pixel; the borders are dithered.
- [x] Wear painted into the ground (`painter.js`): oil stains in car parks, concrete aprons round buildings, worn laterite verges along roads and footpaths, desire lines where paths turn sharply, trampled patches beside paths.
- [x] Pavers from a real texture (relief on high); park paths in weathered concrete. The procedural pavers stay as the `?tex=0` fallback.
- [x] **The Phase 0 over-budget grass is fixed:**
  - The terrain now draws after the other opaque meshes, so the depth test skips ground hidden behind buildings, trees and roads. This saves 1.0 ms per frame on high and 0.55 ms on low (1080p).
  - The second, rotated grass sample on high is replaced by a cheap brightness noise. It cost 0.3 ms.
- [x] Low tier: no normal maps are shipped any more (−275 KB), since nothing on low uses relief.
- [x] Benchmark (`npm run bench`):
  - runs every variant twice, forward then backward, after a throwaway warm-up page (the first page of a session always measured slow)
  - reports GPU ms per frame from WebGPU timestamp queries
  - a variant can be another checkout's server, for before/after runs

**Cost against Phase 1** (desktop, 1920×1080, WebGPU, six spots; Phase 1 checkout served side by side):

| | Phase 1 | Phase 2 | change |
|---|---|---|---|
| High | 82.9 FPS | 84.8 FPS | +2.3% (faster) |
| Low | 103.2 FPS | 107.1 FPS | +3.8% (faster) |

All textures together, on against `?tex=0` (low tier, three steady rounds): 0.74 ms per frame (−7.8% FPS). The terrain is 0.40 ms of that; roads, kerbs, drains, pavers and the DTC concrete are 0.34 ms. Drawing the terrain last more than pays for it, but it helps the plain ground too.
Download: high 2.3 MB colour + 1.1 MB normal; low 0.57 MB colour only. Plus the 0.6 MB Basis transcoder.
**Noise warning:** on this PC a single benchmark round can be 10–20% off. Judge only by the averages over rounds, and only when the "rounds" row agrees.

## Phase 3 — Buildings · size: large · built 2026-12-17, waiting for review
New CC0 surfaces (ambientCG): PaintedPlaster017 (flat normals), Bricks101, RoofingTiles012A, CorrugatedSteel005. The "main" array now has 10 layers. All of it is in `nightWindowsMaterial` (`buildings.js`), shared by the buildings and the landmarks.
- [x] Wall materials tinted with each faculty's colours, so the identity stays: painted plaster on most walls; face brick (its own colour) on 60% of law buildings, 25% of residential and 10% of the rest. Concrete walls were dropped because they looked like rough stone. High tier only.
- [x] Tropical weathering: dark, greenish mould streaks running down from every sill and roof edge in irregular columns; red laterite splash at the wall foot. Both tiers.
- [x] Roofs: clay tile on hip roofs, mapped along the eaves; metal deck on canopies and small flat roofs; weathered concrete with damp ponding stains on large flat roofs. A faint repeat still shows from the air.
- [x] Windows: smooth, partly mirrored glass that shows the sky (both tiers, landmark glass too). High only: a room behind every pane (interior mapping with walls, floor, ceiling and blinds), lit warm or cool at night.
- [~] Landmarks: plaster and the new glass on all of them; the DTC keeps its Phase 0 concrete. No landmark-specific materials (library, mosque) yet.
- [x] Cost work:
  - The weathering noise comes from a 128 px tiling noise texture (`noiseTexture()` in `surfaces.js`), read once per pixel. Hash noise had cost 1.3 ms.
  - The room behind the glass is computed only on glass pixels (a branch).
  - Normal maps are read only for brick, tile and metal within 60 m. Plaster and the flat roofs ship flat normals.
  - Per-face values (wall frame, surface pick) are worked out per vertex. three.js gives every `vertexStage` its own slot and WebGPU allows 16, so values are packed into vec4s.
  - Low tier: no building textures. They cost about 4% there; the weathering and the glass stay.

**Cost against Phase 2** (desktop, 1920×1080, WebGPU, six spots, three rounds; Phase 2 checkout served side by side):

| | Phase 2 | Phase 3 | change |
|---|---|---|---|
| High | 86.3 FPS · 10.56 ms GPU | 80.1 FPS · 11.48 ms GPU | −7% FPS, +0.9 ms (budget 5%) |
| Low, normal loads | 8.4–8.6 ms GPU | 8.6–8.9 ms GPU | +0.1 to +0.3 ms (about 2–3%) |

- **High:** over budget. Nearly all of the extra time comes from reading the wall texture. It does not come from the shader maths, the anisotropic filtering, the room interiors or the normal maps. Fetching only within 150 m did not help either.
- **Low, slow loads:** in about half of the page loads, every spot from the DTC onwards runs ~30% slower, with the same draw calls and triangles. That looks like a GPU speed change, not extra work. It happens with textures off, weathering off and glass off too. Phase 2 showed none of it in 8 loads.

Download: high 3.8 MB colour + 1.9 MB normal; low 0.95 MB colour. Plus the 0.6 MB transcoder, so high is 6.3 MB and low 1.5 MB in all (budget 6–8 MB / 2–3 MB).

## Phase 4 — Vehicles and street props · size: small
- [ ] Car paint with a clear-coat shine and some dirt, real tyre and rim materials.
- [ ] UM bus livery with grime.
- [ ] Lamp posts, bus shelters, guardhouses and signboards with metal, paint and rust.

## Phase 5 — Vegetation · size: large (heaviest)
- [ ] Bark textures.
- [ ] Alpha leaf cards (flat, cut-out leaf images) for the rain trees.
- [ ] The low tier probably keeps the current trees.

## Phase 6 — Post-processing and weather · size: medium
- [ ] Bloom, a warm GTA-like colour grade (a colour lookup table), light haze.
- [ ] An afternoon-storm mode with wet roads and puddle reflections.
- [ ] Better night lighting on textured surfaces.

## Phase 7 — Mobile polish · size: medium
- [ ] Trim texture sizes by tier.
- [ ] Stream textures so loading doesn't freeze the game.
- [ ] Test on a real phone.
- [ ] Commit, and build into `kampus/`.

---

## Decisions (2026-12-16)
1. **Realism:** GTA IV level first (textured, still low-poly geometry). GTA V can come later.
2. **Download budget:** OK, about 6–8 MB of textures on high and 2–3 MB on low.
3. **Low tier (phones):** whatever performs well. Rule: every feature is built for high, and goes on low only if the benchmark cost on low stays within 3%. Expected result:
   - low gets ground and building textures at 512 px, a single sample each, no normal maps (relief)
   - low skips the fake interiors, the leaf cards (Phase 5), the wet-road reflections and the heavier post effects
4. **The DTC/grass experiment:** committed as the starting point, together with Phase 0.

## Log
| Date | Phase | Note |
|---|---|---|
| 2026-12-16 | — | Plan proposed |
| 2026-12-16 | 0 | Pipeline, surfaces.js, benchmark built; baseline above. Committed with the DTC/grass experiment (not built into kampus/) |
| 2026-12-17 | 1 | Sky reflections + baked AO (−2.0% high, −2.0% low); GTAO dropped (−45%). Committed f24548f |
| 2026-12-17 | 2 | Ground and roads, terrain drawn last, low tier without normal maps; benchmark: rounds, warm-up, GPU timing. Committed |
| 2026-12-17 | 3 | Buildings: plaster, brick, tile, metal, mould, glass, interiors (high). High −7% (over budget), low ~2–3% except unexplained slow loads. Not committed, waiting for review |
