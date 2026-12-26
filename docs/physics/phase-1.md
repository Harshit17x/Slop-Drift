# The Drive

The numbers below compare the same seven stock cars at `97fed38` and at the end of Phase 1. The main change is what happens between pressing a key and reaching a steady speed or angle. The game now tracks how quickly each tyre turns, how much it slides and how much grip it has left for steering.

## Performance on flat tarmac

Each cell reads **original → Phase 1**. Rounding is for display only. The [original data](phase-1-before.json) and [new data](phase-1-after.json) include measurements rounded to four decimal places.

| Car | 0–100 km/h, s | 100–0, m | Top, km/h | Lateral g | Chassis roll, ° | Chassis dive, ° | Sustained drift, ° at km/h |
|---|---:|---:|---:|---:|---:|---:|---|
| Hatch | 4.43 → 4.47 | 39.83 → 39.62 | 210.6 → 208.5 | 1.024 → 1.017 | 1.86 → 1.84 | 1.42 → 1.44 | 19.1 at 85.5 → 20.9 at 86.2 |
| GT | 2.85 → 2.86 | 25.37 → 24.78 | 288.5 → 292.7 | 1.532 → 1.527 | 0.76 → 0.76 | 0.75 → 0.78 | Grips in both |
| Thar | 9.67 → 9.30 | 47.34 → 47.84 | 170.5 → 173.9 | 0.800 → 0.799 | 4.35 → 4.35 | 2.24 → 2.29 | Grips in both |
| Tokyo | 3.10 → 3.23 | 35.63 → 35.51 | 256.6 → 253.1 | 1.152 → 1.141 | 1.74 → 1.72 | 1.09 → 1.10 | 32.5 at 62.9 → 34.1 at 69.6 |
| Raijin | 3.03 → 3.09 | 34.13 → 33.90 | 325.3 → 325.8 | 1.209 → 1.197 | 2.17 → 2.15 | 1.18 → 1.20 | Grips in both |
| Strada | 2.50 → 2.53 | 26.53 → 25.85 | 342.1 → 344.0 | 1.435 → 1.431 | 1.64 → 1.64 | 1.29 → 1.34 | Grips in both |
| Supra | 5.31 → 5.51 | 40.62 → 40.36 | 281.2 → 290.1 | 0.999 → 0.998 | 2.25 → 2.25 | 1.75 → 1.78 | Grips in both |

“Grips” describes the standard 80% input, where those five cars return below 10° of slip. Other entries can still put them sideways. The Hatch and Tokyo stayed in a continuous slide for the full five-second sample. Their mean speeds moved by +0.76 and +6.62 km/h respectively.

## How the controls respond

- **Launch and lift.** Each tyre now turns from drive torque, brake torque and road reaction. The geared wheels set engine overspeed. Automatic shift decisions accept up to 12% extra wheel speed so the GT can shift through the limiter. Tokyo with traction control off reached 23.55 m/s of excess tread speed against 2.58 m/s on Balanced. Its 0–100 took 3.86 s against 3.23 s, a 0.63 s penalty.
- **Strada.** Each front wheel receives torque from its own electric motor. A 16 ms unloading period inside the existing gear change lets the rear wheels shed excess speed. At first upshift the front wheels each supplied 2,331 N, the rears −81 N each. The existing test still requires no rear push on engagement.
- **Turning.** Taps start slowly. Holding the key builds steering rate. Reversing keys crosses centre quickly. An isolated opposite tap after a second of release now takes the same gentle path. Sticks and touch sliders go directly to the requested steering input.
- **Braking.** Acceleration, cornering and braking draw from the same friction limit. Sliding friction opposes the actual direction of slip. ABS predicts road speed, and the standstill solver uses the grip left after tyre forces. With ABS off a wheel must lose its angular momentum before it locks.
- **Body and camera.** Exterior roll and pitch use separate damped springs. The original springs, dampers and models are unchanged. The chase view uses 0.8 m per g and a 1.2 g braking cap to keep the GT tail in frame. A median filter discards isolated spikes. The existing GO effect fills in the initial pull. Interior views get up to 4.2 cm of head movement and a small tilt.
- **Tyre feedback.** The published slip value stays linear to the peak and compresses deep slides. Each tyre needs load to make sound, marks and smoke. In a 60 Hz Hatch turn, scrub began at 0.13 s, squeal at 0.23 s, marks at 0.25 s and smoke at 1.42 s. Straight assisted launches and ABS stops left no marks or smoke on any of the seven test cars. Locked rubber gives a stronger low-frequency rumble and a harsher sound. ABS pulses separately.

| Car | ABS off, m | First lock, s | Camera in at 0.5 s, m | Camera out at launch, m | Visible roll / dive, ° |
|---|---:|---:|---:|---:|---:|
| Hatch | 47.05 | 0.200 | 0.83 | 0.56 | 3.59 / 2.54 |
| GT | 32.67 | 0.192 | 1.05 | 0.74 | 1.20 / 1.05 |
| Thar | 54.90 | 0.233 | 0.68 | 0.48 | 6.81 / 2.87 |
| Tokyo | 42.31 | 0.175 | 0.92 | 0.72 | 3.30 / 2.21 |
| Raijin | 40.38 | 0.183 | 0.96 | 0.80 | 3.28 / 2.26 |
| Strada | 33.74 | 0.233 | 1.04 | 0.81 | 2.04 / 1.53 |
| Supra | 48.00 | 0.250 | 0.80 | 0.49 | 3.61 / 2.48 |

The last column includes both chassis and exterior motion measured at 60 Hz. Camera travel remained within 2.5 cm across 30, 60 and 144 Hz. The biggest stopping-distance difference between 120 and 240 Hz was 6.8 cm. Maximum combined force, including the contact solver, fell from 125.62% of available friction to 100.00%. Flat-ground displacement was zero. The largest displacement in either ten-second hold on a 15% slope was 0.054 mm. Full-precision repeat traces matched for every car.

## Trade-offs and limits

- With only ABS on, the Hatch moved 15.36 m sideways in a full stop with 30% steering, down from 32.70 m. With default assists and full steering it moved 12.22 m, up from 8.71 m. These are continuous steering requests. Using the keyboard ramp with S+D gave 11.19 m and 4.61° peak slip. The aim was enough steering to avoid an obstacle without a sharp yaw response. The Thar's peak slip under 30% steering with everything off fell from 20.36° to 6.43°.
- **Expert rear-drive cars are less forgiving.** The old angle-only correction after a handbrake flick now spins the GT and Supra. Sustained time dropped from 5.71 to 0.85 s and from 8.13 to 1.08 s respectively. The same two cars held 8.53 and 8.46 s when the driver anticipated rotation rate and used car-specific throttle. That run uses proportional steering. On the Supra it also increases throttle from 65% to full.
- **A separate keys-only driver held the GT for 8.48 s and the Supra for 8.40 s.** With ABS, handling and drift help disabled, it kept W down, used Space for 217 or 150 ms, and chose A, D or neither every 67 ms from the angle and rotation rate. It made 16 and 12 steering changes respectively. Both cars kept automatic gears and all four tyres grounded. These scripted catches are precise. Human difficulty remains open.
- A full W+D Tokyo slide was asking the assist for about 45° and losing speed. Capping requested slip at 37° kept an average of 38.1° at 46.2 km/h for five seconds, against 39.7 km/h before. Easing steering allows a wider, faster line. The Hatch has less yaw damping during handbrake application, then returns to normal damping. The original Fujimi script linked both slides and scored 273 points against 266 before.
- The GT's rear tyre already sits inside the arch lip at rest. Dynamic clearance limits preserve that fit. In hard combined braking and turning the visible strut can show up to 34 mm less compression than the physical wheel. Ground contact and forces still use the full suspension travel.

## Before and after in the game

The left column is the original production build. The right column is Phase 1. Each row compares the same input time or stopping event. The screenshots come from a stock Hatch on Mussoorie's downhill straight, which explains the difference from flat-road speeds.

### Launch

At 0.25, 0.75 and 1.50 seconds on W the new view opens progressively. In the last pair, both cars are near 42 km/h. The updated camera is 6.79 m from the car horizontally, compared with 6.03 m before. The rear stays clear of the bottom edge and there is more road visible behind the car.

![Three launch frames per build, original left and updated right](launch.jpg)

### Stop

The rows show the first frame on S, half a second later, at rest and 0.42 s after release. The first two frames move from 6.99 m to 5.97 m compared with 6.61 m to 6.55 m before. Part of that distance comes from releasing the previous acceleration. At rest the updated car fills more of the frame, with both tail lights still visible. On release the body crosses neutral once and the view eases back out.

![Four braking frames per build, original left and updated right](stop.jpg)

### Drift

At about 78 km/h, W+D+Space for ten frames at 60 Hz, then W+D. The rows show 0.17, 0.50 and 0.85 s. The early rear marks are shorter. At the final comparison both cars are at 83 km/h with roughly 28° of slip. The new smoke leaves more of the rear quarter visible. The turn still runs out toward the edge of the road. The tutorial card advances sooner on the old build in this particular sequence.

![Three drift frames per build, original left and updated right](drift.jpg)

### Other runs

The [browser measurements](phase-1-browser.json) cover real Chrome key events on production previews. A disposable offline browser profile provided test credits and unlocked maps. The harness used the game's own diagnostics for start positions, car selection and frame stepping. It skipped intermediate draws between screenshot targets. The timing runs rendered every measured frame.

- On Mussoorie tarmac the Hatch, GT, Thar, Strada and Supra launched, braked from 100 km/h, tapped A for 50 ms and reversed to D. Peak road-wheel angles on the tap ranged from 0.71° to 2.40°. With default assists, the Hatch slid to 24.2°. Lifting off W during a longer 0.53 s handbrake entry produced 21.7°, 17.4°, 22.3° and 18.6° in the other four cars respectively. On Fujimi gravel the Hatch and Thar reached 27.7° and 14.9°.
- All five road cars landed on four wheels across Flood Cut on Monsoon Run, at approach speeds of roughly 112–126 km/h. On initial straight-line attempts the Thar and Supra missed the approach and the GT and Strada struck the edge on landing. Following the road with A/D corrections and adjusting the run-up solved those attempts.
- After an actual traffic hit all four tread speeds matched the new velocity. R reset the car, P held 30.63 km/h unchanged over 50 paused frames and P resumed. Shift activated nitro for 14 frames. A Stage 1 Intake purchase in the test profile took effect and the Hatch reached 91.3 km/h in 3.17 s. Reverse wheel speeds switched sign correctly on driving forward.
- With ABS disabled, the four wheel angles stayed fixed as the Hatch slowed from 91.1 to 83.4 km/h. Side views of all seven cars during braking showed no obvious tyre protrusion. This sampling cannot prove clearance for every steering angle and bump.
- Starting a Tokyo parkade job during a slide reset body lean, angular spring velocity, camera surge, wheel spin and all four tyre heat accumulators. The Web Audio engine and output buses carried signal while driving after the job start, pause, reset and a switch to the GT. The tyre bus rose during the handbrake slide. No browser console errors were recorded. Audio was muted at the browser output. Rumble checks used the motor signals. Loudness, physical rumble and subjective handling remain for the owner to assess.

### Locked wheels

This extra run used the Stage 1 Hatch after the upgrade purchase. Read left to right across each row. At 98 km/h the wheels are still turning. From 91 down to 83 km/h the spokes stay in place and the smoke thickens behind the car. The four wheel angles in the browser trace are identical across those last three frames.

![Phase 1 Hatch braking without ABS, four consecutive side views](lock.jpg)

### Frame time

The two builds ran in the same browser at 1262 × 568 with the same graphics settings, in original / updated / updated / original order. The normal animation-frame comparison used two passes per build with 120 launch, 180 brake and 55 slide frames per pass. This measures time between frames in headless Chrome on this PC.

| Measure | Original | Phase 1 |
|---|---:|---:|
| Median of 710 intervals | 16.8 ms | 16.7 ms |
| Mean | 18.26 ms | 17.35 ms |
| 95th percentile | 29.8 ms | 23.3 ms |
| Median launch / brake / slide | 16.7 / 16.7 / 26.5 ms | 16.7 / 16.7 / 17.2 ms |
| Median time submitting a frame | 9.9 ms | 10.1 ms |

There is a separate slowdown when forcing the GPU to finish and return pixels after every draw. The initial 22-frame sample was 24.2 → 26.3 ms. The repeated 240-frame launch comparison was 26.7 → 29.8 ms, with the same final 314 draw calls and 1,234,537 triangles. That diagnostic stalls the render pipeline. Normal gameplay frame pacing is the main comparison. The results are specific to this hardware and scene.

## Times and ghosts

The old recorder and codec at `97fed38` produced a ten-second ghost for each of the seven cars. Replaying each recording in both versions at 60 Hz gave identical positions, rotations and steering at all 4,207 sampled instants. Ghosts still play. Existing best times and leaderboards were set under the old physics. Nothing was reset or migrated.

These are clean laps from the same scripted GT driver with a 37 m/s speed cap on APEX Grand Prix. They show how much that driver moved. They cannot predict a player's new personal best.

| Layout | Original, s | Phase 1, s | Change, s |
|---|---:|---:|---:|
| Endurance | 332.99 | 332.84 | −0.15 |
| Grand Prix | 237.10 | 236.79 | −0.31 |
| Mountain | 182.33 | 182.15 | −0.18 |
| International Sprint | 148.73 | 148.58 | −0.15 |
| Stadium | 112.81 | 112.69 | −0.12 |
| Motorsport Academy | 69.90 | 69.81 | −0.09 |

Other routes moved in the opposite direction. The scripted Bloodmoon Crimson sprint went from 100.2 to 100.6 s. The first Doughnut Meadows lap went from 116.21 to 116.55 s.

## Five drives to try

1. **Hatch on Mussoorie.** Hold W to 100 km/h, lift briefly, then hold S. Watch for the initial squat, a small nod on lift, a deeper dive and one settling movement at rest.
2. **GT on APEX Grand Prix, Motorsport Academy.** Tap A, let go, then flick A to D. Try a second stop with ABS disabled. Look for small corrections, little body roll and reduced steering once the wheels lock.
3. **Thar on Fujimi Rally gravel.** Reach about 55 km/h, lift W, hold D and Space for half a second, then release Space and reapply W. Look for a slower set, pronounced lean and dust from the loaded wheels.
4. **Tokyo on Mussoorie, Nag Tibba.** With default assists, drive into open space at 80–85 km/h. Hold W+D, tap Space briefly and then ease D in short pulses. Look for a sustained slide that opens out as steering eases. Release D and tap A to catch it.
5. **Strada on Mussoorie's long straight.** Use W through the first gear change, then C to compare chase and interior views on another run. Watch for continued front pull through the shift and a smaller movement from the driver's seat.

## Tests and reproduction

No existing test was changed, removed or skipped. Five new files join the original 41 scripts in `npm test`.

- `vehicle-wheels` checks wheel synchronisation, invalid-state recovery, wheelspin, force bounds, lock delay, ABS, handbrake, rate sensitivity and digital steering.
- `steering-input` checks input source selection and a direct return to centre for analogue controls.
- `body-motion` checks settling, frame-rate independence, interior monotonicity and arch travel limits.
- `camera-motion` checks the launch and braking distances on all cars, framing, single-frame shock rejection, interior travel and release.
- `tyre-feedback` checks staged audio levels, individual marks and smoke, reset behaviour and distinguishable haptic signals.

The original drag test reached 223.5 km/h and the banked drive stayed upright with a minimum up-vector Y of 0.993. Balancing wheel inertia against the extra work of the tyres led to 0.95 drivetrain efficiency, 0.985 for the Supra, and 0.96 m² base drag area. The original GT transmission, Strada motor and Fujimi completion checks passed. Both the normal Vite build and the Windows-compatible CrazyGames build passed. No dependencies, car meshes, server code, scoring, ads, analytics or save formats changed.

Run `node tools/physics/bench.mjs --check` to write and check the full after table. The original benchmark recorded 26.91 µs per physics step. The final seven-car benchmark took 6.49 s and measured 12.88 µs per step. Timings varied substantially with machine load. A back-to-back run of the same final harness on the original and updated sources gave 7.89 → 7.01 µs per step. All shared non-timing fields reproduced exactly. The digital catch test was added after the first baseline. On the original code its precise key pattern held 2.23 s on the GT and 2.03 s on the Supra.

## Baseline on Windows

The clean checkout was at `97fed38`. Node 24.14.0 and npm 11.21.1 ran the locked install in Git Bash. The first ground lookup timing of 10.91 µs passed at 4.30 µs in isolation. Windows CRLF conversion then broke a literal newline check in UI tests. After verifying the tree was clean, we disabled automatic CRLF conversion locally and restored the index and checkout from HEAD. The unchanged suite passed all 41 scripts, including the 6 µs limit at 3.73 µs. The production build passed. The locked install reported one critical audit finding. Dependency versions were left intact. No thresholds or tests changed for setup.

Run `node tools/physics/bench.mjs` for the after file, or supply another output path and optional car IDs. The 70 s acceleration run uses full throttle. The straight stop starts at 100 km/h on settled suspension. Lateral g and chassis roll are peak values during two seconds of full steering at quarter throttle starting at 100 km/h. Dive is peak chassis pitch under braking. The drift starts at 24 m/s, with 0.15 s of handbrake and 80% steer and throttle. The reported angle and speed average seconds 2–7. The unassisted probe uses full steering on entry and proportional countersteer from 0.35 s at 85% throttle. It counts the longest continuous slide from 10° to 60° with forward speed above 5 m/s. Camera distances use horizontal separation in chase view, without the GO animation. Physics cost is the median of seven timed runs after two warmups.
