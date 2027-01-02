# Vortice V10 · Phase 2

[Daylight](vortice-day.jpg) · [Sunset](vortice-sunset.jpg) · [Night](vortice-night.jpg) · [Paint, projector and wheel](vortice-details.jpg) · [Sunset turntable](vortice-turntable.webm)

The comparison uses Mussoorie, Ember paint, stock bodywork and the same cameras on the Vortice, Supra and Strada. Each [review round](vortice-review.md) used ten angles in each light. The last independent review preferred the Vortice silhouette but found sharper panel seams and more convincing lamp housings on the Supra. The final pass addressed the five details in that review.

The final comparison and 15-second orbit used High. The grille border looks cleaner, but the tail is still faint from an angle at night. A kink in the shoulder reflection and a faceted wheel arch remain visible up close. Blender flagged 20 possible coplanar overlaps, so these views cannot guarantee every angle is free of flicker.

Two direct Ultra starts and one High start lost the Intel GPU process in headless Chrome. Those captures were discarded. Starting on Low and switching to High produced 99 stills and 360 orbit frames with zero recorded browser or WebGL errors. The cause of the cold-start failures is unresolved.

## Model and handling

The game loads 198,117 triangles in 57 primitives with 21 materials. The complete 1,359,880-byte asset includes the optional wing. Blender 5.3.1 reproduced the compressed file byte for byte from `source-car/vortice_10_delivery.blend`. Keep a separate backup of that directory and the original download. The [rebuild instructions and attribution](vortice-integration.md#source-and-rebuild) explain what lives outside Git.

The stock car reached 100 km/h in 3.20 s, stopped from 100 km/h in 29.00 m with ABS and reached 318.94 km/h in sixth. Assisted drift averaged 29.52° at 85.89 km/h. Both surfaces passed delayed corrections in both directions. See the [driving measurements](vortice-dynamics-proof.md) for gravel, keyboard inputs, moving landings and the comparison to all seven original cars.

## Paint cost on Mussoorie

The final export ran on Intel Graphics via ANGLE Direct3D 11 in headless Chrome 159 at 1280 × 720. After startup on Low, the benchmark switched to the selected tier and waited for shaders and bloom. Each tier used four launches with effects off and four with both effects on, in the order off/on/on/off/on/off/off/on. Each launch held **W** for 36 warm-up frames and 96 measured frames. Traffic was off. The start and end positions matched across all eight launches within each tier.

| Quality | Mean off | Mean on | Added | Target | 95th percentile off → on | CPU submission off → on |
|---|---:|---:|---:|---:|---:|---:|
| High | 23.30 ms | 27.17 ms | 3.86 ms | 1.50 ms | 34.0 → 34.4 ms | 14.13 → 20.70 ms |
| Ultra | 17.44 ms | 21.70 ms | 4.26 ms | 3.00 ms | 17.6 → 33.5 ms | 12.40 → 19.10 ms |

**Both tiers missed the target.** Differences use unrounded means. Each enabled pass refreshed 71 faces in 96 frames. The [benchmark](../../tools/render/vortice-frames.mjs) advances the simulation at 60 Hz to match the route, so the usual reduction below 40 FPS cannot engage. These numbers measure wall-clock frame intervals under that fixed workload. They do not establish adaptive performance during a longer drive.

Timing varied substantially. High included a 400.7 ms control stall. An earlier session with 448 fewer triangles, the same shaders and the same culling measured 16.71 → 16.75 ms on High and 17.49 → 16.88 ms on Ultra. Its Ultra control included a 299.9 ms stall. The sessions cannot establish a speedup or isolate the cost of the small model change.

The six-face road test submitted 1,536 triangles instead of 5,376. Each static tree transform was read once across all six views. The test includes a strip visible from two faces, which must survive both cuts.

## Verification

All 50 suites passed in one `npm test` run. Both the standard Vite build and the CrazyGames build passed. The isolated fleet benchmark took 24.08 μs per physics step. An earlier run alongside the graphics workload exceeded the CPU limit and one local BroadcastChannel test timed out. Both passed again without changing their thresholds.

The garage sweep exercised 29 paint options, 12 rims, 18 neon options, numbers 00–99 and all 256 upgrade combinations. It checked the rear cover and wing, dipped and main beams, indicators, brakes and reversing lamps, seven simulated peers, a front impact and dent reset. This covers local rendering of remote cars. It does not establish behaviour across eight networked machines.

In the production playtest, cycling three cars three times returned to 301 geometries and 62 textures. The last two Paper and Mussoorie cycles settled at 318/104 and 279/56 geometries/textures respectively. Shader program counts also stabilised at 82 and 95. These renderer counters cover a short session. Physical phone performance and long sessions remain unmeasured.

The moving paint study on the earlier review build compared 480 pairs of frames on High and Ultra. The nearby scenery contribution fell from 42% at 60 km/h to 17% at 120 and 9% at 200. The chase-camera flake comparisons matched the control in every sampled frame. A narrow highlight still moved in steps under frame-by-frame inspection at 60 km/h. The [motion study](../../generated_images/phase2-shader/reflection-proof/MOTION.md) and clips are local evidence outside Git.

New tests cover the Vortice handling envelope, moving landings, reflection cadence, cube orientation, shared strip edges and tree bounds. Existing fleet, wheel, suspension, driver, garage, UI and completion checks include the eighth car. The performance suite also checks that a map switch waits for pending shader compilation, including a rejected preview.

## Five drives to try

1. **Mussoorie, daylight, High.** In the garage select Ember, drag slowly past the front fender, then enter free roam and hold **W**. Look for fine glints up close and a smooth finish from chase view.
2. **Mussoorie, daylight.** Approach a broad bend at about 85 km/h. Hold **W** and **A** or **D**, tap **Space**, then unwind the steering. The rear should slide progressively and come back as you straighten.
3. **Tokyo, night.** Cycle **H**, tap **Z** and **X**, then brake with **S**. Check the separate beam settings, turn signals and brighter brake lights.
4. **Mussoorie, sunset.** Cycle **C** into the cockpit and steer with **A** and **D**. Check the hands on the wheel and the mirrors. Press **R** to reset and check that the reflection follows the new location.
5. **Paper, daytime.** Hold **W**, lift before a bend and feed the throttle back in as you exit. Check the change in rear grip and the simpler paint treatment on the paper map.
