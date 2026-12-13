# Strada V8 (Ferrari SF90) Overhaul Implementation Plan — Issue #42

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all five defect groups in GitHub issue #42 for the Strada V8 (`strada`): smear-free paintable bodywork and alloy rims with proper ORM/normal/vertex-AO detail, transparent glass revealing an exterior cabin and roof-cleared supercar cockpit, separated headlights/taillights/reverse/CHMSL optics, normalized symmetric wheels with drilled discs and stationary calipers plus meshopt GLB compression, and S-class physics/collision/underglow alignment backed by dedicated regression tests.

**Architecture:** Archive the raw photogrammetry scan in `cars/sf90_pink_glossy_clean_glass.glb` and replace the runtime model with a Blender 5.3 headless-built, canonical metric GLB at `src/assets/cars/strada.glb` (nodes `body`, `Strada_ExteriorCabin`, `wheel_FL/FR/RL/RR`, `caliper_FL/FR/RL/RR`, separated PBR slots `Strada_Paint`, `Strada_Carbon`, `Strada_DarkTrim`, `Strada_Glass`, `Strada_Headlamp_Lens`, `Strada_Tail_Lamp`, `Strada_Reverse_Lamp`, `Strada_Rim`, `Strada_Tyre`, `Strada_Disc`, `Strada_Caliper` with BVH `COLOR_0` vertex AO and carbon/tyre/rotor maps), compressed with `gltfpack` via `tools/compress_glb.mjs`. On the Three.js runtime side, remove per-car workarounds (`ModelCar` `chromaCoatMask` hack, `Game.applyCarReflections` `strada` branch, `CarLights` CHMSL skip), add general `role: 'reverse'` binding and non-spinning `caliper_*` pivot attachment in `ModelCar.js`, add a low-slung `supercar` preset in `Cockpit.js`, allow model-accurate underglow strip bounds in `ProceduralCar.js`, and align `strada` geometry, collisions, and 7-speed DCT powertrain tuning in `src/vehicle/cars.js`.

**Tech Stack:** Blender 5.3 (`C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`), Python 3.14 + NumPy/Pillow, Node.js 25 + `three` `^0.186.1`, `gltfpack` `^1.3.0`, headless Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) for visual sheet inspection, custom Node `.test.mjs` suites.

**Spec / Issue:** [Harshit17x/Slop-Drift#42](https://github.com/Harshit17x/Slop-Drift/issues/42)

**Global Constraints:**
- Base commit: `origin/main` at `3cb3e25` in `c:\Users\RIYAN\Desktop\Ex\GamEX\Slop-drift`.
- All Three.js runtime changes must pass Node unit/integration tests without a WebGL context (graceful fallback paths and CPU-only geometry checks).
- Every 3D asset export must preserve `+X right, +Y up, -Z forward` metric chassis space, bottom of static tires at `Y = 0.0`, symmetrical L/R track (`|FL.x + FR.x| < 1e-4`), and pass `gltfpack` compression without stripping node or material names (`-kn -km`).
- Preserve all existing public exports and non-`strada` vehicle specs (`hatch`, `gt`, `thar`, `tokyo`, `raijin`).
- Follow `.agents/rules/local-skills-policy.md`: do not modify any global skill directories.

**Review Focus:**
- Convex-pane glass clipping boundaries along windshield A-pillars, side windows, and rear engine cover so no floating transparent fragments or jagged opaque triangles remain, and `Strada_Glass` uses `FrontSide` (`use_backface_culling = True`) so cockpit camera view stays clear.
- Wheel/caliper hierarchy in `ModelCar.js`: discs rotate inside `wheel` (`wheel_FL/FR/RL/RR`) while `caliper_*` mounts on `pivot` (`wheelPivots`) so front calipers turn with steering and travel with suspension without rotating with `wheel.rotation.x`.
- `Strada_Paint` and `Strada_Rim` compatibility with every garage finish (`GLOSS`, `SATIN`, `CARBON`, `BRUSHED`), custom skins (`carPaintShader.js` `sampleCarSkin`), and `rim` metallic swatches with zero baked pink tint bleed.
- `Cockpit.js` `'supercar'` ceiling clearance (`maxY < 1.14 m`) under SF90's `1.161–1.165 m` roof crown, and `CarLights.js` `rearSurface` raycast landing the CHMSL cleanly on the opaque rear deck spoiler rather than engine glass.
- `strada` drivetrain balance: `0–100 km/h` in `2.4–3.0 s` (beating `raijin`'s `3.03 s` and matching `gt`'s `2.77 s`), `7th` gear reaching `>= 7500 rpm` at `Vmax` (~`335–345 km/h`) while preserving realistic RWD traction/stability on dry asphalt.

---

## Pre-Execution Tooling & Baseline Check

Before starting Task 1, install missing devDependencies (`gltfpack` added in PR #43) and confirm clean baseline tests:

```powershell
cd c:\Users\RIYAN\Desktop\Ex\GamEX\Slop-drift
npm ci
npx gltfpack -v
npm test
```

Expected: `gltfpack` prints `1.3` (or `gltfpack 1.3`), and all existing `.test.mjs` suites exit `0`.

---

## Task 1: Archive Raw Scan, Bake Surface Maps & Inspect Cut Zones (`gamedev-orchestrator` Stage 1)

**Stage Brief:**
- **DELIVERABLE:** `cars/sf90_pink_glossy_clean_glass.glb` (archived source input), `tools/blender/cars/strada_textures.py`, generated PBR maps in `tools/blender/cars/strada_maps/` (`twill.png`, `twill-normal.png`, `tyre.png`, `tyre-normal.png`, `tyre-rough.png`, `disc-normal.png`, `disc-rough.png`), and measured source cut zones JSON/report.
- **RUNTIME / STACK:** Python 3.14 + NumPy + Pillow.
- **SCOPE-IN:** Relocating raw photogrammetry GLB to `cars/` (matching `gt` and `thar` raw source scans), extracting/measuring exact normalized mesh bounds & glass/lamp/bump coordinates, generating tileable woven carbon, Pirelli-style sport tire, and cross-drilled ceramic disc PBR maps (no runtime pink `car_baked_texture` PNG shipped in `strada.glb`).
- **SCOPE-OUT:** Modifying `src/` files or exporting `strada.glb` yet.
- **ACCEPT:** Generator runs deterministically headlessly, all output textures are power-of-two PNGs (`<= 512x512` for tileable carbon/tyre/rotor detail), and exact glass pane clip planes + lamp cluster coordinates + roof bump bounds are verified against `cars/sf90_pink_glossy_clean_glass.glb`.

**Files:**
- Move: `src/assets/cars/sf90_pink_glossy_clean_glass.glb` -> `cars/sf90_pink_glossy_clean_glass.glb` (defer removing old path until Task 4 updates `src/vehicle/cars.js` so `vite build` never sees a dangling import mid-plan, OR copy to `cars/` in Task 1 and remove `src/assets/cars/sf90_pink_glossy_clean_glass.glb` in Task 4).
- Create: `tools/blender/cars/strada_textures.py`

**Interfaces:**
- Consumes: `cars/sf90_pink_glossy_clean_glass.glb`
- Produces: `tools/blender/cars/strada_textures.py` -> CLI `python tools/blender/cars/strada_textures.py tools/blender/cars/strada_maps` generating tileable maps:
  - `carbon-albedo.png` (`256x256` dark neutral woven carbon `#22252a`–`#3a3e46`)
  - `carbon-normal.png` (`256x256` 2x2 twill normal map)
  - `tyre-albedo.png`, `tyre-normal.png`, `tyre-rough.png` (`512x256` circumferential sport tread grooves, shoulder ribs, sidewall lettering band)
  - `disc-albedo.png`, `disc-normal.png`, `disc-rough.png` (`256x256` swept radial carbon-ceramic grain + drilled hole pattern)

- [ ] **Step 1: Copy raw SF90 scan to `cars/` and inspect exact triangle zones**

  Copy `src/assets/cars/sf90_pink_glossy_clean_glass.glb` to `cars/sf90_pink_glossy_clean_glass.glb` (keep the old file in place until Task 4 swaps `cars.js` so tests/builds remain green). Run a read-only Python geometry probe on `cars/sf90_pink_glossy_clean_glass.glb` to dump exact cut coordinates in normalized game meters (`scale = 4.50`, `yaw = PI`, wheelbase centered around `Z = 0`):
  - Windshield bounding box and A-pillar rake angles
  - Left/right side door & quarter window polygons
  - Rear engine deck glass louvers bounding box
  - Front headlamp DRL/projector cavities (`z < -1.90 m`)
  - Rear quad squircle taillight pockets (`z > +2.05 m`) and center high-mount decklip (`z ≈ +1.95 m..+2.20 m, x ∈ [-0.25, 0.25]`)
  - Roof photogrammetry bump vertices (`x ∈ [-0.06, 0.06], y > 1.168, z ∈ [0.40, 0.76]`)
  - Front & rear wheel-arch inner lip X/Y/Z centers for symmetric wheel placement

- [ ] **Step 2: Author and verify `tools/blender/cars/strada_textures.py`**

  Implement `tools/blender/cars/strada_textures.py` following the texture-synthesis helpers (`font()`, Sobel `normal()`, tiled weave & tire rubber synthesis) in [`tools/blender/cars/gt3r_textures.py`](tools/blender/cars/gt3r_textures.py). Ensure zero baked pink pixels anywhere in output maps; all textures must use clean sRGB or linear roughness/normal encoding.

- [ ] **Step 3: Run generator and validate generated textures**

  ```powershell
  python tools/blender/cars/strada_textures.py tools/blender/cars/strada_maps
  ```
  Verify all 8 PNGs exist in `tools/blender/cars/strada_maps/`, dimensions match `256x256` / `512x256`, and total map payload stays under `250 KB` so final compressed `strada.glb` fits well under budget.

---

## Task 2: Blender 5.3 Headless Rebuild & `gltfpack` Optimization (`build_strada.py` + `compress_glb.mjs`)

**Stage Brief:**
- **DELIVERABLE:** `tools/blender/cars/build_strada.py`, editable `tools/blender/cars/strada.blend`, exported & meshopt-compressed `src/assets/cars/strada.glb`, and updated `tools/compress_glb.mjs` (`DEFAULT` list).
- **RUNTIME / STACK:** Blender `5.3.0` headless (`blender --background --python ...`), `gltfpack` `^1.3.0` (`npm run compress:glb`).
- **SCOPE-IN:**
  1. Import `cars/sf90_pink_glossy_clean_glass.glb` cleanly into Blender 5.3, bake parent transforms onto body, transform `4.50x` + `180°` yaw to `+X right, +Y up, -Z forward` metric frame, strip out all 4 asymmetric Luma scan wheels (`Tire_*`, `Rim_*`), center X symmetrically and center axle midpoint at `Z = 0` (using `build_gt3r.py`'s piecewise longitudinal warp if aligning to real `2.650 m` SF90 wheelbase `±1.325 m` or measured symmetrical arch centers — lock exact choice from Task 1 arch probe), and ground tires at `Y = 0`.
  2. Smooth out the roof photogrammetry/antenna spike (`z ≈ +0.58 m`, `y = 1.23–1.27 m`) down to the clean roof crown (`≤ 1.166 m`) and weld split scan vertices (`bmesh.ops.remove_doubles`) where seams fracture smooth normals while preserving crease sharp edges.
  3. Convex-plane clip & split glass panes (windscreen, L/R side windows, rear engine bay glass) from opaque body using [`tools/blender/cars/build_gt3r.py`](tools/blender/cars/build_gt3r.py) `distance()`/`split()` algorithm so narrow A-pillars & window gaskets stay opaque `Strada_DarkTrim` while panes get `Strada_Glass` (`Alpha = 0.40`, `use_backface_culling = True` so cockpit camera sees cleanly outward).
  4. Separate and sharpen exterior dark/aero trim (`Strada_Carbon` on front splitter, side skirts, rear diffuser strakes, active rear spoiler lip; `Strada_DarkTrim` on window surrounds/grilles/vents; `Strada_Exhaust_Tip` & `Strada_Exhaust_Bore` matched to SF90's twin upper-diffuser outlets at measured rear fascia X/Y/Z).
  5. Separate/build optics & housings: `Strada_LampHousing` gloss black buckets, crisp `Strada_Headlamp_Lens` (`role: 'lens'` C-DRL blades & dual LED projectors flush with nose), `Strada_Tail_Lamp` (`role: 'tail'` twin SF90 squircle LED rings + upper decklip CHMSL bar at `x = 0`), and `Strada_Reverse_Lamp` (`role: 'reverse'` white reversing elements inboard/beside tails).
  6. Build `Strada_ExteriorCabin` (separate root object parallel to `body`, following `build_raijin_gt.py` `build_cabin()`): dark Alcantara dash cowl, carbon center bridge, paddle-shift F1-style wheel, twin sculpted sport seats with contrast bolsters, rear firewall bulkhead + mid-engine twin-turbo V8 intake plenum/valve covers visible through the rear glass hatch!
  7. Build 4 symmetric wheels (`wheel_FL`, `wheel_FR`, `wheel_RL`, `wheel_RR`) with origins at exact symmetric axle coordinates `(±frontHalfTrack, frontRadius, frontAxleZ)` and `(±rearHalfTrack, rearRadius, rearAxleZ)`: staggered sport tires (`Strada_Tyre`), 5-twin-spoke SF90 forged alloy rims (`Strada_Rim`), and cross-drilled carbon-ceramic discs (`Strada_Disc`). Print exact measured `WHEEL_LAYOUT` JSON to stdout for `src/vehicle/cars.js`.
  8. Build 4 stationary brake calipers (`caliper_FL`, `caliper_FR`, `caliper_RL`, `caliper_RR`, origin matching each wheel's axle center so `ModelCar` attaches them directly to `pivot`) with painted `Strada_Caliper` monobloc bodies straddling the rotor inside the spokes.
  9. Bake BVH raytraced ambient occlusion into `COLOR_0` (`Color`, byte color per loop) on `body`, `Strada_ExteriorCabin`, `wheel_*`, and `caliper_*` using `bake_vertex_ao()` from [`tools/blender/cars/split_export.py`](tools/blender/cars/split_export.py) so `carPaintShader.js` `uVertexAoStrength` shades shutlines, grilles, diffusers, and wheel spokes naturally without baked pink shadows.
  10. Remove ALL embedded `car_baked_texture` references, pack only the crisp `strada_maps/` textures, export `src/assets/cars/strada.glb` (`export_vertex_color='NAME'`, `export_vertex_color_name='Color'`), add `'src/assets/cars/strada.glb'` to `tools/compress_glb.mjs` `DEFAULT`, and run `npm run compress:glb -- src/assets/cars/strada.glb`.
- **SCOPE-OUT:** Modifying `ModelCar.js`, `Cockpit.js`, `cars.js`, or `CarLights.js`.
- **ACCEPT / BUDGET:**
  - `src/assets/cars/strada.glb` compresses cleanly (`<= 550 KB` on disk, `<= 35` draw calls, `EXT_meshopt_compression` + `KHR_mesh_quantization` present).
  - Exact node hierarchy: `body`, `Strada_ExteriorCabin`, `wheel_FL`, `wheel_FR`, `wheel_RL`, `wheel_RR`, `caliper_FL`, `caliper_FR`, `caliper_RL`, `caliper_RR`.
  - Wheel symmetry verified computationally: `|FL.x + FR.x| < 1e-4`, `|RL.x + RR.x| < 1e-4`, uniform L/R tire width & outer radius, zero rim poking past tire sidewall, and bottom of tires at `Y = 0.000 ± 0.002 m`.
  - Roof crown `maxY <= 1.168 m` (spike gone); 6-view headless Chrome render (`<screenshot>`) shows clear cabin through tinted glass, zero dark pink texture splotches, crisp DRL/tail optics, and discs/calipers behind spokes.

**Files:**
- Create: `tools/blender/cars/build_strada.py`
- Create: `tools/blender/cars/strada.blend` (regenerated artifact of build script; confirm git status policy before committing large binary blends or omit `.blend` if repo tracks only lightweight blends — check `ls tools/blender/cars/*.blend` in execution)
- Create: `src/assets/cars/strada.glb`
- Modify: `tools/compress_glb.mjs` (add `'src/assets/cars/strada.glb'` to `DEFAULT` array, lines 21–33)

**Interfaces:**
- Consumes: `cars/sf90_pink_glossy_clean_glass.glb`, `tools/blender/cars/strada_maps/*`, `bake_vertex_ao()` / `compact_materials()` helpers from `tools/blender/cars/split_export.py`, `Panels`/`MeshBuilder` or pane splitter from `tools/blender/cars/build_gt3r.py`.
- Produces: `src/assets/cars/strada.glb` adhering to `ModelCar` node & material contract:
  - Paint slot: `Strada_Paint` (`Paint_SOLID` target)
  - Trim slots: `Strada_Carbon`, `Strada_DarkTrim`, `Strada_LampHousing`, `Strada_Exhaust_Tip`, `Strada_Exhaust_Bore`, `Strada_Glass` (`transparent`), `Strada_Interior`, `Strada_Alcantara`, `Strada_Engine`, `Strada_Disc`, `Strada_Caliper`
  - Rim & Tire slots: `Strada_Rim` (`role: 'rim'`), `Strada_Tyre`
  - Lamp slots: `Strada_Headlamp_Lens` (`role: 'lens'`), `Strada_Tail_Lamp` (`role: 'tail'`), `Strada_Reverse_Lamp` (`role: 'reverse'`)

- [ ] **Step 1: Add `'src/assets/cars/strada.glb'` to `tools/compress_glb.mjs` `DEFAULT`**

  Update the `DEFAULT` list in [`tools/compress_glb.mjs`](tools/compress_glb.mjs#L21-L33) to include `'src/assets/cars/strada.glb'`.

- [ ] **Step 2: Author `tools/blender/cars/build_strada.py`**

  Support both CLI execution (`& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python tools/blender/cars/build_strada.py -- tools/blender/cars/strada_maps src/assets/cars/strada.glb`) and relative path resolution (no hardcoded macOS `/Users/...` path unlike `normalize.py`, using `Path(__file__).resolve().parent` as `build_gt3r.py` does).
  Include modular helper functions:
  - `load_and_normalize_body(src_glb)`: imports GLB, transforms baked body mesh by `scale=4.50`, `yaw=180°`, drops old wheel nodes, welds scan vertices carefully while marking sharp crease edges, flattens the `z ≈ +0.58 m` roof scan bump smoothly into the surrounding roof curvature, centers X symmetrically, aligns axles symmetrically around `Z = 0`.
  - `split_glass_and_trim(body, mats)`: convex-pane triangle splitting (`distance`/`split`) for windshield, L/R windows, and rear engine cover glass; strips any occluded inner backing faces facing inward toward cockpit; classifies splitter/diffuser/rocker strakes (`Strada_Carbon`) and grilles/window surrounds (`Strada_DarkTrim`); detaches painted panels cleanly to `Strada_Paint`.
  - `build_optics_and_exhaust(body, mats)`: constructs `Strada_LampHousing` + `Strada_Headlamp_Lens` (DRL blades & projectors), `Strada_Tail_Lamp` (SF90 twin squircle rings + rear deck CHMSL lip), `Strada_Reverse_Lamp` lenses, and rear upper-diffuser `Strada_Exhaust_Tip`/`Strada_Exhaust_Bore` at measured rear coordinates.
  - `build_exterior_cabin(mats)`: creates `Strada_ExteriorCabin` (sport bucket seats, supercar dashboard/digital cowl, center console bridge, paddle wheel, mid-engine V8 intake manifold visible under rear engine glass).
  - `build_wheels_and_calipers(mats)`: builds `wheel_FL/FR/RL/RR` (`Strada_Tyre`, 5-twin-spoke `Strada_Rim`, `Strada_Disc`) + `caliper_FL/FR/RL/RR` (`Strada_Caliper`), all symmetrically placed at measured arch centers with tire bottoms at `Y = 0`.
  - `bake_ao_and_export(objs, out_glb)`: runs `bake_vertex_ao()`, packs textures, exports binary glTF (`export_yup=True`, `export_vertex_color='NAME'`, `export_vertex_color_name='Color'`), strips unnecessary `alphaMode` on opaque slots, and prints JSON summary `{ layout, bounds, tris, materials }`.

- [ ] **Step 3: Execute Blender build + `gltfpack` compression**

  ```powershell
  & "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python tools/blender/cars/build_strada.py -- tools/blender/cars/strada_maps src/assets/cars/strada.glb
  npm run compress:glb -- src/assets/cars/strada.glb
  ```
  Record the exact printed `WHEEL_LAYOUT` (`frontAxleZ`, `rearAxleZ`, `frontHalfTrack`, `halfTrack`, `frontWheelRadius`, `wheelRadius`, `wheelCenterY`), body bounds `(min, max)`, and exhaust/tail coordinates so Tasks 4 & 5 use exact measured constants.

- [ ] **Step 4: Gate verification — Inspect GLB metadata & render 6-view headless preview**

  Run a Node/Python GLB structural inspection verifying:
  - `EXT_meshopt_compression` & `KHR_mesh_quantization` active, size `<= 550 KB`.
  - Zero `car_baked_texture` images; only crisp `strada_maps/` textures remain.
  - All 10 expected nodes (`body`, `Strada_ExteriorCabin`, `wheel_FL/FR/RL/RR`, `caliper_FL/FR/RL/RR`) and all `Strada_*` material names survived `gltfpack -kn -km`.
  - `maxY` of `body` `<= 1.168 m`; left/right wheel bounds symmetric to `< 1 mm`; `minY` of wheels `0.000 ± 0.002 m`.
  Visual check: start local Vite dev server (`npm run dev -- --port 4173`) and capture 6 exterior/interior angles of `strada` in headless Chrome (via WebGL screenshot script in `scratch/` or `.agents/skills/threejs-model-inspect`) to verify glass transparency, interior cabin visibility, rim/disc/caliper separation, and roof bump removal before proceeding.

---

## Task 3: Runtime Rendering Integration (`ModelCar`, `Cockpit`, `CarDamage`, `CarLights`, `Game`, `ProceduralCar`)

**Files:**
- Modify: `src/render/ModelCar.js`
- Modify: `src/render/ProceduralCar.js`
- Modify: `src/render/Cockpit.js`
- Modify: `src/render/CarLights.js`
- Modify: `src/render/CarDamage.js`
- Modify: `src/core/Game.js`

**Interfaces:**
- **`ModelCar.js`**:
  - `WHEEL_NODES`: support optional `caliper_<corner>` (`caliper_FL`, `caliper_FR`, `caliper_RL`, `caliper_RR`) mounted directly onto `pivot` (NOT inside `wheel` Spin Group), plus center X alongside Y/Z in `RIG_WHEEL_NODES`.
  - `exteriorCabin` lookup (line ~301): add `template.getObjectByName('Strada_ExteriorCabin')`.
  - `makeFinish` / constructor material registration: handle `finish.role === 'reverse'` -> assign `this.reverseLampMaterial = copy`.
  - Remove dead `finish.chromaCoatMask` custom shader branch (`scan-chroma-coat-v1`) once `Strada_Paint` uses canonical `paintMode: 'solid'`.
- **`ProceduralCar.js` (`buildUnderglow`)**:
  - Allow optional `this.options.underglow` (`{ sideX, runStartZ, runEndZ, frontZ, rearZ, frontHalfWidth, rearHalfWidth }`) to override the hardcoded `width / 2 - 0.17` and `frontAxleZ - 0.62` / `rearAxleZ + 0.56` formulas while preserving exact defaults for every existing car (`hatch`, `gt`, `thar`, `tokyo`, `raijin`).
- **`Cockpit.js`**:
  - Export new `STYLES.supercar` preset tuned for mid-engine low-roof proportions (`scale: 0.84, y: 0.055, z: 0.04, eye: { x: DRIVER_X, y: 1.075, z: 0.29 }, headPitch: -0.075, cage: null, cageLayout: null, strip: false, extinguisher: false, seatType: 'race', wheelType: 'gt', shifter: 'paddles', handbrake: 'button', cluster: 'race', aux: null` with dark Alcantara `#1a1c20` + Rosso `#c81e1e` accents). Verify `maxY = 1.252 * 0.84 + 0.055 = 1.107 m < 1.161 m` roof height (5.4 cm margin).
- **`CarDamage.js`**:
  - Ensure `/glass|lens|lamp|light|underglow|cabin|caliper/i` excludes calipers if any caliper shares `chassis` or sits in model traversal. (Verify `Strada_Glass`, `Strada_Headlamp_Lens`, `Strada_Tail_Lamp`, `Strada_Reverse_Lamp`, and `Strada_ExteriorCabin` are all skipped cleanly!)
- **`CarLights.js`**:
  - Remove the `carId === 'strada'` CHMSL skip at line 185 (`const highZ = carId === 'thar' ? null : rearSurface(model, 0, highY, raycaster);`) once `strada.glb` has solid opaque rear deck/spoiler geometry behind the sloped rear glass (`rearSurface` hits the opaque rear lip; fallback if needed via `lamps.highStop` override).
- **`Game.js` (`applyCarReflections`)**:
  - Remove the `carVisual?.carId !== 'strada'` and `CarPaint`/`Rim` special-case loop (lines 1299–1312) while retaining `ensureCarReflectionEnv()` fallback when `!this.scene.environment`, so all clearcoated GLB models receive unified scene PMREM lighting cleanly.

- [ ] **Step 1: Write failing runtime unit tests covering new rendering hooks first (TDD RED)**

  Add focused unit assertions before implementation edits:
  - In `tests/damage.test.mjs`: build a fixture `ModelCar`-like hierarchy with `Strada_Glass` (`transparent: true`), `Strada_ExteriorCabin` mesh, `Strada_Headlamp_Lens` mesh, and `Strada_Caliper` mesh alongside a bendable `Strada_Paint` body mesh; impact at 50 km/h and assert `Strada_Paint` crushes while glass/cabin/lens/caliper vertex positions remain byte-identical!
  - In `tests/carlights.test.mjs`: assert `new CarLights(stradaMockModel, 'strada')` populates `lights.highStop` (`highStop !== null`), drives `reverseLampMaterial` emissive without generating fallback reverse boxes when `hasMeshWith(reverses)` is true, and lights `lensMaterials` / `tailMaterial`.
  - In `tests/camera.test.mjs`: assert `STYLES.supercar` exists, `cockpitEye('supercar').x < 0` (left-hand drive), and instantiate `new Cockpit({ style: 'supercar' })` computing transformed world/car-space `Box3` confirming `box.max.y <= 1.14` (zero protrusion through SF90's `1.161 m` roof!).

- [ ] **Step 2: Run targeted tests to confirm RED failure**

  ```powershell
  node tests/damage.test.mjs
  node tests/carlights.test.mjs
  node tests/camera.test.mjs
  ```
  Expected: Fail on missing `STYLES.supercar`, skipped `strada` `highStop`, and/or `caliper` dent exclusion.

- [ ] **Step 3: Implement minimal rendering changes across `ModelCar.js`, `ProceduralCar.js`, `Cockpit.js`, `CarLights.js`, `CarDamage.js`, and `Game.js`**

  1. In [`src/render/ModelCar.js`](src/render/ModelCar.js):
     - Add `if (copy.userData.role === 'reverse') this.reverseLampMaterial = copy;` in material registration.
     - Remove unused `chromaCoatMask` special-case branch cleanly (`Strada_Paint` uses standard `paintMode: 'solid'`).
     - Update `exteriorCabin` lookup to include `template.getObjectByName('Strada_ExteriorCabin')`.
     - In `WHEEL_NODES`, check for matching `caliper_${nodeName.slice('wheel_'.length)}` (`caliper_FL/FR/RL/RR`) and mount cloned caliper onto `pivot` (NOT `wheel`), centered in `x` identically with `wheel` pivot frame.
     - In `RIG_WHEEL_NODES`, center `wheel.position.set(centre.x, -centre.y, -centre.z)`? Careful — preserve axis alignment: `wheelNode` recentering keeps `wheel` origin at hub center `(0, 0, 0)` relative to `pivot` (`wheel.position.set(0, centre.y, centre.z)` if `mesh` isn't shifted, or shift `pivot.position.x += centre.x` / center `mesh` in X via `-centre.x`? Specifically shift `pivot.position.x += Math.abs(centre.x) > 0.005 ? centre.x : 0` and offset mesh `-centre.x` so spin & steer hinge strictly on tire midline!).
     - Pass `underglow: car.underglow` in constructor options to `super(...)`.
  2. In [`src/render/ProceduralCar.js`](src/render/ProceduralCar.js#L553-L589):
     - In `buildUnderglow()`, read `const ug = this.options.underglow;` and support `ug?.sideX ?? (width / 2 - 0.17)`, `ug?.runStartZ ?? (frontAxleZ + 0.47)`, `ug?.runEndZ ?? (rearAxleZ - 0.47)`, `ug?.frontZ ?? (frontAxleZ - 0.62)`, `ug?.rearZ ?? (rearAxleZ + 0.56)`, `ug?.frontHalfWidth ?? 0.5`, `ug?.rearHalfWidth ?? 0.5`.
  3. In [`src/render/Cockpit.js`](src/render/Cockpit.js#L79-L119):
     - Add `supercar` entry to `STYLES` (`scale: 0.84, y: 0.055, z: 0.04`, `cage: null, cageLayout: null, strip: false, extinguisher: false, seatType: 'race', wheelType: 'gt', shifter: 'paddles', handbrake: 'button', cluster: 'race', aux: null`).
  4. In [`src/render/CarLights.js`](src/render/CarLights.js#L181-L195):
     - Remove `|| carId === 'strada'` from the `highZ` bypass so `rearSurface(model, 0, highY, raycaster)` places `highStop` cleanly onto `strada`'s opaque rear decklip/spoiler.
  5. In [`src/render/CarDamage.js`](src/render/CarDamage.js#L200):
     - Include `caliper` in rigid/non-dentable regex `/glass|lens|lamp|light|underglow|cabin|caliper/i`.
  6. In [`src/core/Game.js`](src/core/Game.js#L1290-L1313):
     - Simplify `applyCarReflections()` to retain `ensureCarReflectionEnv()` fallback for scenes lacking an environment map, removing the `carId !== 'strada'` `CarPaint`/`Rim` special-case loop.

- [ ] **Step 4: Run targeted tests (TDD GREEN)**

  ```powershell
  node tests/damage.test.mjs
  node tests/carlights.test.mjs
  node tests/camera.test.mjs
  ```
  Expected: All assertions pass cleanly.

---

## Task 4: Wire `strada.glb`, Materials, Collisions, Underglow & Powertrain Tuning in `src/vehicle/cars.js`

**Files:**
- Modify: `src/vehicle/cars.js` (`strada` config lines 564–687)
- Remove: `src/assets/cars/sf90_pink_glossy_clean_glass.glb` (after swapping `cars.js` import cleanly, leaving raw source preserved in `cars/sf90_pink_glossy_clean_glass.glb`)

**Interfaces:**
- Consumes: Task 2 `build_strada.py` stdout measurements (`WHEEL_LAYOUT`, body bbox `[minX, minY, minZ] .. [maxX, maxY, maxZ]`, exhaust tip coords) and `src/assets/cars/strada.glb`.
- Updates in `strada` (`CARS` entry in [`src/vehicle/cars.js`](src/vehicle/cars.js#L565-L687)):
  - `model`: `new URL('../assets/cars/strada.glb', import.meta.url).href`; remove `modelScale: 4.50` and `modelYaw: Math.PI` (now native metric `+Y/-Z` chassis coordinates!).
  - `cockpit`: `'supercar'` (replacing `'gt'`).
  - `exhaustTips`: update to exact measured upper-diffuser tailpipe coordinates on `strada.glb`.
  - `underglow`: `{ sideX: 0.94, frontZ: -2.06, rearZ: 2.04, runStartZ: <frontAxleZ + 0.50>, runEndZ: <rearAxleZ - 0.50>, frontHalfWidth: 0.56, rearHalfWidth: 0.54 }` (calibrated directly to `build_strada.py` rocker/splitter/diffuser bounds).
  - `finish`: clean separated PBR finish table matching `thar`/`tokyo`/`raijin`:
    - `Strada_Paint`: `{ role: 'paint', paintMode: 'solid', color: 0xffffff, metalness: 0.38, roughness: 0.16, clearcoat: 0.94, clearcoatRoughness: 0.05, envMapIntensity: 1.35, vertexAoStrength: 0.48, flake: 0.22, blend: 0.66 }`
    - `Strada_Carbon`: `{ metalness: 0.16, roughness: 0.34, clearcoat: 0.48, envMapIntensity: 1.05, vertexAoStrength: 0.45 }`
    - `Strada_DarkTrim`: `{ color: 0x16181c, metalness: 0.06, roughness: 0.72, envMapIntensity: 0.72, vertexAoStrength: 0.50, grainStrength: 0.06 }`
    - `Strada_LampHousing`: `{ color: 0x0f1115, metalness: 0.55, roughness: 0.12, envMapIntensity: 1.05 }`
    - `Strada_Exhaust_Tip`: `{ metalness: 0.94, roughness: 0.16, clearcoat: 0.35, envMapIntensity: 1.55 }`
    - `Strada_Exhaust_Bore`: `{ color: 0x0c090a, metalness: 0.05, roughness: 0.95 }`
    - `Strada_Tyre`: `{ metalness: 0.0, roughness: 0.86, envMapIntensity: 0.52, vertexAoStrength: 0.50, grainStrength: 0.08 }`
    - `Strada_Rim`: `{ role: 'rim', color: 0xd8dde4, metalness: 0.90, roughness: 0.18, clearcoat: 0.42, clearcoatRoughness: 0.10, envMapIntensity: 1.35, vertexAoStrength: 0.35 }`
    - `Strada_Disc`: `{ metalness: 0.88, roughness: 0.32, envMapIntensity: 1.20, vertexAoStrength: 0.30 }`
    - `Strada_Caliper`: `{ color: 0xd6a61e, metalness: 0.30, roughness: 0.32, clearcoat: 0.65, clearcoatRoughness: 0.12, envMapIntensity: 1.15 }` (classic Modena Giallo calipers, or Rosso Corsa)
    - `Strada_Glass`: `{ color: 0x16222a, metalness: 0.14, roughness: 0.04, clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.45, transparent: true, opacity: 0.40, vertexAoStrength: 0.0 }`
    - `Strada_Headlamp_Lens`: `{ role: 'lens', color: 0xf4f8ff, emissive: 0xe6f0ff, emissiveIntensity: 0.85, roughness: 0.12, clearcoat: 0.85, envMapIntensity: 1.25 }`
    - `Strada_Tail_Lamp`: `{ role: 'tail', color: 0x7c080c, emissive: 0xff1618, emissiveIntensity: 0.68, roughness: 0.18, clearcoat: 0.80 }`
    - `Strada_Reverse_Lamp`: `{ role: 'reverse', color: 0xdbe2ec, emissive: 0xf4f6ff, emissiveIntensity: 0.0, roughness: 0.14, clearcoat: 0.75 }`
    - `Strada_Interior` / `Strada_Alcantara` / `Strada_Engine`: matte charcoal interior + metallic manifold accents inside `Strada_ExteriorCabin`.
  - `tuning.geometry`: exact `frontAxleZ`, `rearAxleZ`, `halfTrack`, `frontHalfTrack`, `wheelRadius`, `frontWheelRadius`, `wheelCenterY` printed by `build_strada.py`.
  - `tuning.inertiaBox` & `tuning.body` (`contactPoints` + `collisionSpheres`): scaled/explicitly defined to match full normalized `strada.glb` bounds (~`2.18–2.21 m` body width -> `contactPoints` outer rockers `±1.04 m`, `collisionSpheres` outer centers `±0.78 m` with radius `0.32 m` covering `±1.10 m`, roof corners `y = 1.16 m`).
  - `tuning.tire` & `tuning.drivetrain`: calibrate RWD twin-turbo V8 supercar launch and gearing (`peakTorque: ~740–780 Nm`, high-RPM V8 curve reaching `~565–580 kW` (`~768–788 PS`), `tire.mu: ~1.54`, `rearGrip: 1.04`, `launchRpm: 5100`, close-ratio 7-speed DCT `gearRatios` + `finalDrive` sized so 7th gear reaches `7700–7900 rpm` near `338 km/h` `Vmax`, and `0–100 km/h` achieves `2.55–2.85 s`). Verify `specs.peakTorqueNm` stays synced with `tuning.drivetrain.peakTorque`!

- [ ] **Step 1: Add failing performance & spec assertions for `strada` in `tests/vehicle.test.mjs`, `tests/vehicle-suspension.test.mjs`, and `tests/session.test.mjs` (TDD RED)**

  1. In [`tests/vehicle.test.mjs`](tests/vehicle.test.mjs#L846-L881):
     - Tighten `target.strada` `0-100 km/h` window from `[100, 2.4, 4.0]` to `[100, 2.4, 3.0]` (faster than `raijin`'s `3.03 s`).
     - Add an `if (car.id === 'strada')` block checking:
       - Normalized `strada.glb` contract: `!car.modelScale && !car.modelYaw`, `car.cockpit === 'supercar'`.
       - Symmetric track (`Math.abs(v.wheelLayout[0].x + v.wheelLayout[1].x) < 1e-4` and `Math.abs(v.wheelLayout[2].x + v.wheelLayout[3].x) < 1e-4`).
       - Collision bounds span full body width (`halfWidth >= 1.02` across `contactPoints` and `collisionSpheres`).
       - `7`-speed DCT reaches `>= 7500 rpm` in 7th gear near Vmax and delivers `> 520 kW` peak V8 power.
       - Dry 100-to-0 km/h ABS braking stop `< 36 m`.
  2. In [`tests/vehicle-suspension.test.mjs`](tests/vehicle-suspension.test.mjs#L74-L80):
     - Add `strada: { ride: [2.0, 3.2], roll: [0.6, 1.4] }` to `BANDS`, plus ordering assertions verifying `strada` sits between street sedans (`tokyo`) and full GT3 race car (`gt`) in roll gradient / dive.
  3. In [`tests/session.test.mjs`](tests/session.test.mjs#L707-L805):
     - Add `'strada'` to `ids` (`['hatch', 'gt', 'thar', 'tokyo', 'raijin', 'strada']`) and verify `strada` V8 `fires === 4`, 8-pulse firing cycle, twin-turbo spool, and `8000 rpm` redline audio stability.

- [ ] **Step 2: Run targeted tests to confirm RED failure**

  ```powershell
  node tests/vehicle.test.mjs
  node tests/vehicle-suspension.test.mjs
  node tests/session.test.mjs
  ```
  Expected: `vehicle.test.mjs` fails on `strada` `0-100 km/h` (`3.60 s > 3.0 s`), collision half-width (`0.933 < 1.02`), `cockpit !== 'supercar'`, and 7th gear RPM (`6642 < 7500`).

- [ ] **Step 3: Update `src/vehicle/cars.js` (`strada`) and remove legacy `src/assets/cars/sf90_pink_glossy_clean_glass.glb`**

  Apply the new `strada.glb` path, remove `modelScale`/`modelYaw`, set `cockpit: 'supercar'`, add `finish`, `underglow`, symmetric `geometry`, full-width `inertiaBox` / `contactPoints` / `collisionSpheres`, calibrated `tire` + `drivetrain` 7-speed DCT ratios/torque, and calibrated `suspension` (`~2.4 Hz` front/rear ride frequency, `~0.9 deg/g` roll gradient). Remove the redundant uncompressed `src/assets/cars/sf90_pink_glossy_clean_glass.glb` (raw scan remains in `cars/sf90_pink_glossy_clean_glass.glb`).

- [ ] **Step 4: Benchmark & verify physics numbers (TDD GREEN)**

  Run `tests/vehicle.test.mjs`, `tests/vehicle-suspension.test.mjs`, `tests/session.test.mjs`, plus the S-class longitudinal acceleration benchmark across `gt`, `raijin`, and `strada` confirming `0-100` `2.4–3.0 s`, `7th` gear `>= 7500 rpm`, and zero suspension/kerb regressions.

---

## Task 5: End-to-End GLB Contract Test, Full Test Suite, Visual QA & Production Build

**Files:**
- Modify / Create: GLB structural & ModelCar contract assertions in `tests/carlights.test.mjs` (or new `tests/strada.test.mjs` registered in `package.json` `"test"` — prefer adding focused assertions to existing `tests/vehicle.test.mjs` / `tests/carlights.test.mjs` / `tests/damage.test.mjs` OR adding `tests/strada.test.mjs` wired into `package.json` `"test"`!)

- [ ] **Step 1: Add automated `strada.glb` binary/runtime contract test**

  Verify programmatically in Node without WebGL:
  - Parse `src/assets/cars/strada.glb` JSON header:
    - Confirm `EXT_meshopt_compression` & `KHR_mesh_quantization` extensions used.
    - Confirm zero `car_baked_texture` images; compressed file size `< 550 KB`.
    - Confirm required node names: `body`, `Strada_ExteriorCabin`, `wheel_FL`, `wheel_FR`, `wheel_RL`, `wheel_RR`, `caliper_FL`, `caliper_FR`, `caliper_RL`, `caliper_RR`.
    - Confirm all `Strada_*` material slots match every key in `getCar('strada').finish`.
    - Confirm `cars/sf90_pink_glossy_clean_glass.glb` is the only raw copy and `src/assets/cars/sf90_pink_glossy_clean_glass.glb` is removed.
  - Also verify `ModelCar` instantiation via `createCarModel('strada', ...)` or Node mock glTF template checks `paintMaterials.length > 0`, `rimMaterials.length > 0`, `lensMaterials.length > 0`, `tailMaterial`, `reverseLampMaterial`, `caliper` attachment to `wheelPivots` (NOT inside `wheels`), and `underglowStrips` matching wide splitter/rocker bounds.

- [ ] **Step 2: Run full test suite & Vite production build**

  ```powershell
  npm test
  npm run build
  ```
  Expected: 100% pass across all test scripts in `package.json` `"test"` (0 failures, 0 skipped assertions) and clean `vite build` output in `dist/` with no missing asset errors.

- [ ] **Step 3: Live browser & 6-view visual verification gate (`gamedev-verification` / `webapp-testing`)**

  Launch `npm run dev` (or `npm run preview`) and inspect `strada` in the Garage & in-game (Day + Night + Cockpit + Chase cams) using headless Chrome / Playwright or browser screenshot capture:
  1. Cycle 3+ paint colors, matte/carbon finishes, and alloy rim finishes — confirm vivid uniform coat, metallic flake, and tire blackness (zero pink bleed or dark scan blotches).
  2. Inspect windows closely — confirm transparent glass reveals `Strada_ExteriorCabin` seats, wheel, and mid-engine V8 bay; toggle Cockpit camera (`C`) — confirm zero cage/header protrusion through the roof and unobstructed forward windshield view.
  3. Toggle headlights (`L`: off/low/high), brake (`Space`/`S`), reverse (`S`), and neon underglow (`G`) at night — confirm DRL/projector glow, quad SF90 tails + CHMSL stop bar on decklip, white reverse lenses, and underglow strips flush under splitters & rockers.
  4. Turn steering lock & drive forward at low speed — confirm front `caliper_FL/FR` steer with knuckles without spinning while `Strada_Disc` + `wheel_*` rotate symmetrically.
  5. Confirm zero browser console errors or shader compilation warnings.

---

## Self-Review Checklist

1. **Issue #42 completeness:**
   - [x] `Strada_Paint` & `Strada_Rim` paintability + removal of `car_baked_texture` & `Game.js` / `ModelCar.js` `chromaCoatMask` hacks (Tasks 1–4)
   - [x] Transparent `Strada_Glass` (`FrontSide` culling), `Strada_ExteriorCabin`, damage exclusions, and low-roof `supercar` `Cockpit.js` preset (Tasks 2–3)
   - [x] Separated `Strada_Headlamp_Lens`, `Strada_Tail_Lamp`, `Strada_Reverse_Lamp`, `ModelCar` `role: 'reverse'`, and `CarLights.js` CHMSL fix (Tasks 2–3)
   - [x] Normalized metric `strada.glb`, symmetric L/R wheels, drilled discs + stationary calipers mounted on `pivot`, roof scan spike removal, and `compress_glb.mjs` `gltfpack` compression (Tasks 2–4)
   - [x] Aligned wheel geometry, full-width `inertiaBox` / `contactPoints` / `collisionSpheres`, calibrated underglow strips, `2.4–3.0 s` `0–100` + `~7800 rpm` 7th gear V8 tuning, and dedicated tests (Tasks 3–5)
2. **Placeholder scan:** No `TBD` / `TODO` placeholders; exact target ranges, file paths, symbol names, and verification commands specified; exact measured Blender coordinates intentionally flow from Task 2 stdout into Task 4 `cars.js`.
3. **Consistency:** `strada.glb` path (`src/assets/cars/strada.glb`), material names (`Strada_*`), node names (`body`, `Strada_ExteriorCabin`, `wheel_*`, `caliper_*`), and cockpit style (`'supercar'`) match identically across `build_strada.py`, `ModelCar.js`, `Cockpit.js`, `cars.js`, `compress_glb.mjs`, and tests.
4. **No premature edits:** Only this plan document was authored; product code and GLB edits begin only upon execution approval.

---

**Execution Handoff:**
Plan complete and saved to `docs/superpowers/plans/2026-12-13-strada-v8-issue-42.md`. Two execution options:

1. **Subagent-Driven (recommended)** — Dispatch a fresh subagent per task, review against interfaces & stage gates between tasks, fast parallel triage where independent.
2. **Inline Execution** — Execute tasks sequentially in this session with verification checkpoints after each task.

Which approach would you like to use?
