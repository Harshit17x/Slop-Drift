# Vortice V10 in Slop Drift

See the [release report](vortice-release.md) for the final model, pictures and frame times. The [build record](vortice-build.md) describes the private modelling stages. The early playtest timings below are retained for comparison.

![The stock Vortice in Ember on Mussoorie](vortice-game.jpg)

In **My Garage**, select **Vortice V10**. The car costs 14,000 Chai Credits. **Engine** raises the rear cover through 58° and points the camera at the two banks of five cylinders. Choose **Close cover** to return to the car.

The thumbnail shows **Vortice Ember**, a metallic paint unlocked at level 14. The garage keeps the player's selected finish. Silver rims retain the model's forged wheels. Chassis stage 3 adds the wing. The stock car runs without it.

## Driving

The 5.2 L V10 drives the rear wheels through a seven-speed dual-clutch gearbox. Sixth is the speed gear and seventh is for cruising. In the Paper practice drill, coast for at least 0.2 seconds in the first half of the bend, then hold the throttle for at least 0.2 seconds in the final third.

The model sets the axle spacing at 2.70 m. The running mass of 1,520 kg, 40/60 front to rear weight split, torque curve between rated points, gearing, tyre forces, suspension and aero are simulation estimates.

| Flat-road test with stock parts | Result |
|---|---:|
| 0–100 km/h | 3.20 s |
| Speed after 70 seconds | 318.94 km/h |
| 100–0 km/h with ABS at 120 Hz | 29.00 m |
| 100–0 km/h with ABS at 240 Hz | 28.93 m |
| 100–0 km/h with locked wheels | 30.68 m |
| Mean assisted drift | 29.52° at 85.89 km/h |
| Longest continuous slide with a delayed correction and assists off | 8.12 s |

Run `node tools/physics/bench.mjs generated_images/vortice-bench.json --check` for the fleet comparison. The figures above use scripted inputs. The handling tests in `tests/vortice.test.mjs` also check lift-off rotation, both slide directions, underbody clearance under load, a one-metre drop, gravel braking and upgrades.

## Model and rendering

![The open rear cover and ten intake runners](vortice-engine.jpg)

The [body study](vortice-shape.md) had 1,027,294 evaluated triangles. The delivered model contains 198,117 triangles, 21 materials and 57 mesh primitives including the optional wing, detailed engine and exterior cabin. The 1,359,880-byte GLB uses Meshopt compression, floating-point positions for damage, 12-bit normals and vertex colours for ambient occlusion. The separate exterior cabin includes the windscreen and seal so they disappear when the animated cockpit takes over.

- A Blender sweep checked 59 positions of the cover from 0° through 58° and 336 wheel and caliper poses. No intersections were detected in those samples.
- The fitted tyre check swept both front wheels to ±52.32° and checked vertical movement from 80 mm of droop to 14 mm of front and 24 mm of rear compression. All three upgraded tyre profiles cleared the shell with a 1.5 mm safety margin.
- High and Ultra add one and two layers of metallic flakes respectively. Glossy paint can reflect nearby scenery at 128 and 256 pixels per cube face respectively. The garage doubles those dimensions. Low, Medium, Paper, Clay and Pixel omit the extra passes.
- After capturing all six faces, the probe updates up to one face per driving frame, skipping redundant captures at low speed. If a half-second sample drops below 40 FPS, it backs off to every second frame, then every fourth. Two seconds above 55 FPS restore one step. After stopping, the probe finishes all six faces and holds the result. A teleport or lighting change refreshes the whole cube.
- The driver test loads the actual GLB. It checks the wheels, independent calipers, signals, lid, wing, dashboard controls and clear forward sightlines in the cockpit.

## Production playtest

The garage worked at 1280 × 720, 1024 × 600, 390 × 844 and 844 × 390. The test opened the rear cover, entered free roam, accelerated, switched on the lights, reset the car, cycled the four cameras, paused and restarted. The final run recorded no browser or WebGL errors. The smaller sizes used desktop Chrome's viewport emulation. Physical mobile hardware remains untested.

### First export launch frame times

Headless Chrome 159 used Intel Graphics through ANGLE Direct3D 11 at 1280 × 720, device pixel ratio 1. Both cars used stock parts, pearl paint and chase view with traffic off. Each launch held W for 12 warm-up frames and 90 measured intervals. Entries give the mean and 95th percentile in milliseconds. Lower is better.

| Scene | Car | High | Ultra |
|---|---|---:|---:|
| Mussoorie, day | Vortice | 23.70 / 33.5 | 34.62 / 50.2 |
| Mussoorie, day | Strada | 24.63 / 49.9 | 37.03 / 50.6 |
| Tokyo, night | Vortice | 22.77 / 33.5 | 24.63 / 33.8 |
| Tokyo, night | Strada | 25.92 / 33.7 | 26.30 / 33.7 |

In these short runs the Vortice averaged 34 and 29 FPS on Mussoorie, and 44 and 41 FPS in Tokyo. Both cars fell below 60 FPS. The two cars also reach different speeds during each sample. Compare them within a scene and tier. The [earlier baseline](vortice-study.md) ran in a separate session.

### Cost of live reflections

Four more Vortice launches on Mussoorie High kept the paint shader and main view unchanged. The middle two runs disabled the live cube capture and used the environment lighting alone.

| Launch order | Reflection setting | Mean frame time | 95th percentile |
|---|---|---:|---:|
| 1 | Adaptive | 22.59 ms | 33.7 ms |
| 2 | Static | 16.67 ms | 17.1 ms |
| 3 | Static | 22.96 ms | 33.7 ms |
| 4 | Adaptive | 28.89 ms | 50.1 ms |

The two adaptive runs averaged 25.74 ms per frame against 19.82 ms for static reflections. The initial version refreshed one face every driving frame and averaged 38.33 and 60.55 ms in a separate pair of runs. Performance varied substantially across launches. Headless Chrome also lost its GPU process on a cold start before the successful run. That attempt produced no valid driving sample.

## Review and verification

The first blind review compared the same ten views of all three cars in daylight, at sunset and at night. The five priorities were the arch and shoulder joins, tail visibility at night, projector depth, intake mesh edges and wheel finish. The first material pass softened the spokes, shaded the barrels, added sidewall bands, adjusted the lenses and strengthened the rear running lights and reflected sky on metal and trim. The [review log](vortice-review.md) covers all three rounds.

All seven original cars matched their Phase 1 benchmark records field for field. A moving jump exposed a splitter strike that the stationary drop test missed. The visible shell now limits its nose travel around the rear axle at contact. The driving forces are unchanged. All 22 moving landings passed with a minimum clearance of 2.77 mm. The gravel test held a 32.06° slide at 82.73 km/h on the keyboard. An unassisted gravel catch succeeded in both directions when the steering correction accounted for rotation rate.

The earlier frame times above predate the nearby-geometry optimization. An intermediate launch comparison with both effects enabled and disabled measured an average increase of 1.85 ms on High and 2.96 ms on Ultra. High exceeded the 1.5 ms target. A subsequent change reduced repeat captures at low speed. See the release report for the repeat comparison.

## Source and rebuild

The model adapts [work by SDC PERFORMANCE™️](https://sketchfab.com/models/df69d51ba10146f79c8c765810ca2132) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes include the unbranded body, intakes, lights, wheels, engine, cabin, materials, rig and geometry reduction. Attribution also appears in the garage and the GLB. See the [source inspection](vortice-source.md) for provenance.

The editable Blender files and original archive stay in the ignored `source-car/` and `CARSs/` directories. Back them up separately. The local exporter reads `source-car/vortice_10_delivery.blend`. From the project root on Windows, with Blender 5.3 on the path, run each command after the previous one succeeds.

```powershell
blender --background --factory-startup --disable-autoexec -t 5 --python-exit-code 1 -P tools/blender/cars/export_vortice.py -- source-car/vortice_10_delivery.blend --output source-car/rebuild-check/vortice.glb --compare src/assets/cars/vortice.glb
node tests/driver.test.mjs
node tests/vortice-landing.test.mjs
npm test
npm run build
```
