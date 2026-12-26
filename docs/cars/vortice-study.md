# Vortice V10 · Proportion study

## Package

The published figures below come from the Phase 2 brief. All proposed dimensions beyond those figures are design estimates. The car faces −Z. The origin lies on the road halfway between the axles.

| Reference | Front | Rear |
|---|---:|---:|
| Track | 1.668 m | 1.620 m |
| Tyre | 245/35 R19 | 305/35 R19 |
| Nominal radius, rounded to 1 mm | 0.327 m | 0.348 m |
| Weight share | 40% | 60% |
| Axle position, Z | −1.310 m | +1.310 m |
| Wheel centre, absolute X | 0.834 m | 0.810 m |

The wheelbase is 2.620 m. A 19-inch bead seat gives a 0.2413 m rim radius. Adding 35% of each section width gives 0.32705 and 0.34805 m. At rest the tyre centres sit one nominal radius above the ground. The rear tyre envelope is 1.925 m across, so allow a little extra width over the rear shoulders.

The reference measures 4.459 × 1.924 × 1.165 m. Start with a 0.951 m nose overhang and 0.888 m behind the rear axle. These estimates leave the nose at Z = −2.261 m and the tail at +2.198 m. Keep the windscreen foot over the rear half of the front wheel, the roof peak just forward of centre and the side glass roughly 0.28–0.31 m deep. Check the driver's head and sightline before settling the crown.

## Construction observations

The local study set contains 35 images. Only observations are recorded here.

- The front, rear, profile, three-quarter and cabin views in the studio and road gallery show how the upper wheel arches carry the shoulder line. The cabin sits between them, with little empty bodywork above the front tyres.
- The overhead photograph shows how quickly the nose narrows in plan and how much width the body gains outside the seats. Use this open car for plan proportions only.
- The showroom detail series shows wheel-lip depth, sidewall curvature, reflections passing across door gaps, lens recesses, the shoulder intake, the cover and the bracing above the two cylinder banks.

For the Vortice, carry the central nose up into one long screen and roof arc. Pull the waist inward ahead of the rear wheels to feed the intakes. Keep the rear shoulders high around a lower central deck and give the tail a broad concave cross-section. Judge the outline without lamps, badges or trim.

## Powertrain reference

The naturally aspirated rear-drive V10 produces 540 Nm at 6,500 rpm and 426 kW (580 PS) at 8,000 rpm. The seven-speed dual-clutch reference reaches 100 km/h in 3.4 s and 320 km/h at maximum speed. Dry mass is 1,389 kg. The estimated driving mass is 1,520 kg and the estimated limiter is 8,500 rpm.

With the axle frame above, the 40/60 split places the centre of mass at Z = +0.262 m. Estimated total forward ratios are 13.97, 9.29, 6.75, 5.08, 4.00, 3.17 and 2.34, with 11.80 in reverse. Ignoring slip, sixth gives about 7,732 rpm at 320 km/h. The top speed still needs a driving test.

## Phase 1 baseline

The clean branch started at `phase-1-done` (`2a7e1c4`). Node 24.14.0 ran all 46 suites independently. All passed. The ground query took 4.43 µs against the 6 µs limit and Phase 1's 3.73 µs. Both Vite builds passed, with the CrazyGames environment set inside Node on Windows.

Blender MCP reported Blender 5.3.1 and add-on 2.11. A temporary cube was created and removed. The existing meshes, objects and selection matched the original scene afterwards. Blender and Chrome used Intel Graphics, Windows driver 32.0.101.7085.

### Repeatable views

Use the production preview at 1280 × 720, device pixel ratio 1, Ultra, stock parts, pearl finish, traffic off. Start each road view in free roam. The following vectors are in metres relative to the car's frame, before any suspension movement. Use the same lens for both cars. The garage uses the game's outdoor showcase on Mussoorie.

| View | Eye (X, Y, Z) | Target (X, Y, Z) | Vertical FOV |
|---|---|---|---:|
| Garage | 4.35, 1.62, −5.75 | 0, 0.58, −0.08 | 27° |
| Mussoorie, day | −4.40, 1.27, −5.60 | 0, 0.56, −0.10 | 28° |
| Tokyo, night | 4.45, 1.45, 5.45 | 0, 0.56, 0.10 | 28° |

### Launch frame time

Headless Chrome 159 used hardware acceleration through ANGLE D3D11. Each sample starts after 12 warm-up frames holding W in chase view. Values are mean / 95th percentile milliseconds between animation frames. A 60 Hz display limits how much this run can reveal about GPU cost.

| Course | Frames per car and tier | Car | High | Ultra |
|---|---:|---|---:|---:|
| Mussoorie | 120 | Supra | 16.66 / 17.1 | 16.94 / 17.1 |
| Mussoorie | 120 | Strada | 16.66 / 17.0 | 16.81 / 17.3 |
| Tokyo | 90 | Supra | 20.37 / 33.4 | 25.92 / 33.5 |
| Tokyo | 90 | Strada | 21.48 / 33.5 | 29.25 / 33.9 |

The first 120-frame Tokyo Ultra run ended with the Strada nearly stationary. For this comparison both cars repeated Tokyo on both settings over 90 intervals. Each finished at its peak speed. Tokyo varied considerably between runs. Repeat both builds back to back when measuring the paint cost.

Chrome logged WebGL texture format and sampler mismatches on startup on the original build. The cars rendered in all six views. Check these warnings separately from reflection feedback errors. The local test logs, screenshots, raw samples and capture scripts live in the ignored `generated_images/phase2-baseline/` folder. The second Tokyo run is under `replica/`.
