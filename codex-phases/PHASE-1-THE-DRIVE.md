# Slop Drift · Phase 1 · The Drive

> **Mission.** Make driving feel real and lovely. When the player touches a key, they should feel a heavy machine on four rubber tyres respond: the nose dips under braking, the body leans and settles, a tyre lets go and bites again.

You are the lead engineer. This is Phase 1 of 6, and it is about **how cars move**. New car models come in Phase 2, so do not change how any car looks here.

Use your own judgement. The **results** in this document are fixed. The **methods** are strong suggestions, and numbers marked *start* come from a working prototype, so you begin from something proven. If your reasoning or measurements lead somewhere better, go there and say why.

**Contents:** [1 The feel](#1-the-feel-we-want) · [2 Today](#2-what-exists-today) · [3 Setup](#3-setup) · [4 Team](#4-team) · [5 Build](#5-build-it-in-this-order) · [6 Traps](#6-traps-the-prototype-hit) · [7 Proof](#7-proof) · [8 Finish](#8-finish)

---

## 1. The feel we want

| Moment | What the player should notice |
|---|---|
| **Launch** | The tail squats, the view stretches back, the tyres scrabble and then hook up |
| **Lift off** | The car leans gently onto its nose and slows by itself |
| **Hard brake** | The nose dives, the view closes in, the car stays straight, then rocks back once and settles as it stops |
| **Turn in** | The front bites first, the body leans, then the rear follows. It is never instant and never lazy |
| **At the limit** | The tyres talk before they let go: sound first, then a light slide, then smoke |
| **Drift** | It starts because the rear tyres ran out of grip. It is held with throttle and steering, and it can be caught |
| **Lock-up** | With ABS off, a wheel visibly stops, screeches and smokes, and steering goes light |
| **Small A/D taps** | Tiny, precise corrections. Holding the key gives full lock. Flicking A to D is quick and smooth |

Each car must stay itself: the GT3 is flat and sharp, the hatch is playful, the sedan loves to slide, the Raijin is planted, the 4x4 is heavy and leans, the Strada is a precise supercar pulled along by its front motors, and the Supra is a rear-drive turbo car that rewards a careful right foot.

**The game must stay fun on a keyboard.** Realistic does not mean difficult. Default settings should flatter a beginner; turning assists off should reward an expert.

---

## 2. What exists today

Slop Drift is a Three.js 0.186 and Vite game in plain JavaScript. It has its own 6-DOF car physics at 120 Hz with no physics engine. This document matches commit `97fed38` on `main` of [Harshit17x/Slop-Drift](https://github.com/Harshit17x/Slop-Drift), and line numbers are from there. If your checkout is newer, find things by name and list what changed in `src/vehicle/` before you start. Skip `artifacts/`: it holds thousands of generated files.

| File | Role |
|---|---|
| `src/vehicle/Vehicle.js` | The physics step, `_fixedStep`. Drivetrain is at line 714, tyres and brakes at 742-911, the contact solver near 1019, wheel bookkeeping at 1091-1106 |
| `src/vehicle/Tire.js` | `lateralCurve(x, slideRatio, falloff)`, a grip curve that peaks at x = 1 |
| `src/vehicle/Drivetrain.js`, `tuning.js`, `cars.js` | Engine, turbos, front motors and gears; base car; per-car values |
| `src/render/CameraRig.js`, `bodyPose.js`, `CarVisual.js` | Camera, visible body lean, wheels |
| `src/render/Effects.js`, `src/audio/AudioEngine.js`, `src/input/ControllerHaptics.js` | Smoke and marks, sound, rumble. All three read `wheel.slip`. The early tyre scrub is in `src/audio/driveCues.js` |
| `src/core/contracts.js` | The shared `VehicleState` shape |

**Already good, so keep it:** springs, dampers, bump stops, anti-roll bars, roll centres, load transfer, tyre load sensitivity, the low-speed contact solver, collisions, determinism, the Supra's staged turbos, and the tyre temperature model.

**Why it feels lifeless:**

1. **The camera barely notices braking and acceleration.** A small pull-back, `launchOffset`, plays for one second after GO and never again. `state.gLong` is calculated, but only the debug overlay reads it. Half a second into a 1 g stop from 100 km/h, the chase camera moves just **0.07 m**.
2. **There is no lengthwise tyre slip.** Drive force is trimmed to fit, so spinning tyres keep full grip.
3. **All engine-driven wheels share one spin value**, `driveSpin`.
4. **Brakes push on the road, not on a wheel.** Lock-up is an on/off rule.
5. **The body leans, but has no life.** It is a smoothed copy of the springs, with no sense of mass settling.

| Drive | Cars |
|---|---|
| All-wheel drive | `hatch`, `thar`, `tokyo`, `raijin` |
| Rear-wheel drive | `gt`, `supra` |
| Hybrid: engine at the rear, one electric motor per front wheel | `strada` |

In the code, `w.driven` means any driven wheel and `w.geared` means a wheel connected to the gearbox. The Strada's front wheels are driven but not geared.

**Baseline** (stock cars, flat tarmac, default assists):

| Car | 0-100 s | 100-0 m | Top km/h | Lateral g | Roll | Dive | Held drift |
|---|---|---|---|---|---|---|---|
| hatch | 4.43 | 40.3 | 208 | 1.02 | 1.8° | 1.5° | 19° at 82 km/h |
| gt | 2.85 | 25.8 | 288 | 1.50 | 0.7° | 0.8° | grips |
| thar | 9.67 | 47.6 | 170 | 0.78 | 4.0° | 2.4° | grips |
| tokyo | 3.10 | 35.9 | 255 | 1.13 | 1.7° | 1.3° | 32° at 65 km/h |
| raijin | 3.02 | 34.5 | 325 | 1.20 | 2.2° | 1.4° | grips |
| strada | 2.50 | 27.1 | 342 | 1.40 | 1.6° | 1.5° | grips |
| supra | 5.31 | 40.9 | 278 | 0.99 | 2.2° | 2.0° | grips |

These speeds and distances are already believable. **Do not chase different numbers.** Change what happens inside them.

---

## 3. Setup

1. Use Node 22.12 or newer. On Windows, work in Git Bash or WSL, because `build:crazygames` uses Unix syntax. Check that the working tree is clean apart from this document, then create a local branch `phase-1-the-drive`, or carry on with it if it already exists.
2. **Check the unchanged game first, on your own.** Do not start any subagent until this is finished, because busy processors slow the tests. Run `npm ci`, `npm test` and `npm run build`. At `97fed38` all 41 test suites pass, in about a minute on a 4-core Linux machine.

   `npm test` stops at the first suite that fails, so one failure hides every suite after it. This runs them all, one at a time:

   ```bash
   for t in $(node -p "require('./package.json').scripts.test.match(/tests\/\S+/g).join(' ')"); do node "$t" > /dev/null 2>&1 || echo "FAIL $t"; done
   ```

   **One check depends on the speed of the computer.** `ground query is cheap` (`tests/world.test.mjs:216`) times map lookups and wants less than 6 µs. It has nothing to do with driving. The reference machine takes about 1 µs, on both Node 22 and Node 24. If it is the **only** thing that fails:

   - Close whatever else is running, then run `node tests/world.test.mjs` three times.
   - Write down the best time as this computer's own baseline. Leave the test and its 6 µs limit exactly as they are.
   - Run all the other suites with the loop above. If they pass, **carry on with Phase 1**.

   If anything else fails, stop and report it.
3. Install only these two skills, and read each `SKILL.md` before using it:

   ```bash
   npx -y skills add gamedev-skills/awesome-gamedev-agent-skills --skill web-game-playtest -a codex -y
   npx -y skills add majidmanzarpour/threejs-game-skills --skill threejs-debug-profiler -a codex -y
   ```

   - `$web-game-playtest` drives the real game with real key presses and takes screenshots.
   - `$threejs-debug-profiler` finds rendering faults and slow frames. Where it mentions `__THREE_GAME_DIAGNOSTICS__`, use this game's own `globalThis.__SLOP_DRIFT__`.

   Add `.agents/` and `skills-lock.json` to `.git/info/exclude`. **Install no other skills in this phase.** Generic physics skills are written for Godot and Unity, and will push this code in the wrong direction.
4. Save the block below as `AGENTS.md` in the repo root. It keeps every later phase consistent.

   ```markdown
   # Slop Drift: house rules

   - Plain JavaScript ES modules, 2-space indent, semicolons, single quotes, named exports.
   - Private methods start with `_`. Module constants are UPPER_SNAKE.
   - Units are SI. Angles in degrees end in `Deg`. The car faces -Z, right is +X, up is +Y.
   - Shared tuning lives in `src/vehicle/tuning.js`, per-car values in `src/vehicle/cars.js`. No magic numbers in logic.
   - Comments say why, in plain sentences.
   - The physics step is deterministic: no `Math.random`, no clock, no new objects per step.
   - Do not add runtime dependencies, upgrade Three.js or bring in a physics engine.
   - Do not change `server/`, saves, ads or analytics.
   - Never loosen, skip or delete a test just to make it pass.
   - Existing car models are not the visual standard for new ones. New cars aim for real-car realism.
   - No real manufacturer names, badges or logos.
   - Commit locally. Do not push, deploy or publish unless the owner asks.
   ```
5. Write `tools/physics/bench.mjs`. It runs every car through the baseline tests above plus the checks in section 7, prints a table and saves JSON, in under a minute. Commit the results from the **unchanged** game as `docs/physics/phase-1-before.json`. Your figures may differ slightly from the table above; compare your own before and after.

**Useful reading:** [apex-formula](https://github.com/bridge-mind/apex-formula) (MIT), files `src/physics/Tyres.ts` and `CarSim.ts`, shows combined slip and stable wheel speeds at 120 Hz in Three.js. Learn from it but keep this game's structure. If you adapt code, add its licence notice to `THIRD_PARTY_NOTICES.md`.

---

## 4. Team

Use subagents once the setup is done. Give each one its files, the relevant sections of this document and its checks.

| Agent | Owns | Files |
|---|---|---|
| **`tyre_engineer`** | Steps 1-4: wheels, tyres, brakes, steering, and the published `wheel.slip` | `src/vehicle/`, `tools/physics/`, vehicle tests |
| **`feel_designer`** | Steps 5-7: body, camera, smoke, sound, rumble | `src/render/{CameraRig,bodyPose,CarVisual,Effects}.js`, `src/audio/`, `src/input/ControllerHaptics.js`, matching tests |
| **`test_driver`** | Drives, measures and tries to break it. Reports with evidence | Edits nothing |

- You own every other file, including `Game.js`, `contracts.js` and `package.json`. An agent that needs a change outside its files asks you.
- Only one agent edits a file at a time.
- `feel_designer` can start on the camera and body straight away, but must wait for step 3 before tuning smoke and sound.
- `test_driver` checks the work after step 3, step 4 and step 7. Whoever wrote a change does not approve it.
- You own integration, commits and the final call on feel.

---

## 5. Build it in this order

Keep the game playable after every step. Run the vehicle tests, then commit.

### Step 1 · Four real wheels

Give each wheel its own spin speed, `omega`, driven by engine torque, brake torque and the push-back from the tyre. Replace the shared `driveSpin` with a value derived from the geared wheels, because tests still read it. Each of the Strada's front wheels turns on its own motor's torque, from `frontMotorForce`, and keeps pulling while the gearbox shifts.

### Step 2 · Tyres that share their grip

A tyre has one budget of grip. Braking, accelerating and cornering all spend from it.

```text
vRef   = max(|vLong|, 3)                          // m/s
kappa  = (omega*R - vLong) / vRef                 // lengthwise slip
sx     = kappa / kappaPeak                        // start: kappaPeak = 0.7 * tan(peak slip angle)
sy     = slipAngle / peakSlipAngle                // the existing per-surface peak
s      = hypot(sx, sy)
F      = mu * load * lateralCurve(s, slideRatio, falloff)
Fx, Fy =  F*sx/s, -F*sy/s                         // handle s = 0

K      = 2*mu*load/kappaPeak * clamp(1/s, 0.05, 1)
denom  = 1 + dt*K*R*R / (I*vRef)
omega += dt*(T - Fx*R) / I / denom                // stable at 120 Hz
omega += roadChange * (1 - 1/denom)               // roadChange = change in vLong/R since last step
```

- In the code, the peak slip angle is `tire.peakSlipDeg`, or `tire.gravelPeakDeg` on loose surfaces. `load` and `mu` are already combined as `w.muN`. Keep `w.vLong`, `w.vLat` and `w.blend` as they are.
- *Start:* wheel inertia is the existing 1.1 kg·m², plus about 30% of the engine inertia seen through the gears while it is connected.
- Lengthwise sliding should lose more grip than sideways sliding. *Start:* blend `slideRatio` toward the existing `lockedFriction` by `sx²/s²`.
- Keep the existing load sensitivity, tyre temperature, tyre relaxation, limited-slip share and `cancelCap`.
- Traction control now limits slip at each wheel. *Start:* a combined slip of 1.0 at `balanced` and 0.8 at `full`, relaxed during a deliberate drift. At `none` it stays off, except for the existing extra trim on upgraded engines (`spinTrim`). On the Strada's front wheels, compare against that motor's own torque, not the engine's.

### Step 3 · Brakes that grab a wheel

- Turn the current brake force into torque per wheel, keeping the front/rear bias. Brake torque may stop a wheel but never spin it backwards.
- ABS holds each wheel near its best slip. *Start:* `sx` of 0.7, or 0.9 for `gt`, leaving room for steering.
- With ABS off, wheels lock because the brakes beat the tyre.
- The handbrake locks the rear wheels with torque. *Start:* `2 * mu * static load * R` per wheel.
- At very low speed, hand over smoothly to the existing solver using `lowSpeedBlend` (2-4 m/s). Bound the **total** of tyre and solver force by `mu * load`.

### Step 4 · Steering with hands behind it

Keys are on/off, but hands are not. Shape keyboard steering so a short tap is a small correction, holding builds to full lock, letting go returns naturally, and a flick from A to D crosses the centre without a pause. Ease the rate at high speed. Tune it per car, keep analogue input direct with no added delay, and preserve the existing drift assist.

### Step 5 · A body with mass

The physics springs are based on real cars and guarded by tests, so leave them alone. Bring the **visible** body to life in `bodyPose.js`:

- For exterior views, add a lightly damped spring as a **new** function, so the body takes a set, overshoots slightly once and settles. It must not wobble, and it must stay stable at any frame time.
- Keep `smoothBodyPose` for interior views. A test requires that function never to overshoot.
- Tune pitch and roll separately. Put per-car values in `cars.js` and pass them through the existing `tuning` argument. Keep the added roll within `BODY_POSE.maxRollDeg`.
- *Start* for total visible lean at the limit: gt 1.2°, strada 2°, tokyo and raijin 3-3.5°, hatch and supra 3.5°, thar 6-7°. Visible dive under full braking: 2-3° for road cars, about 1° for the gt, about 1.5° for the strada.
- Tyres must never cut through the arches.

### Step 6 · A camera that feels weight

- Use smoothed `state.gLong`. Under power the car pulls away from the camera; under braking the camera closes in.
- *Start:* `extra distance = gLong * 0.7 m`, smoothed at 5 per second, clamped to -1.4 to +1.0 g. In a trial on this version the camera closed in by about 1 m under full braking, and all 58 camera tests still passed. Tune from there by eye.
- Keep `launchOffset` and its reset rules, because `tests/completion.test.mjs` checks them. Make sure the two pulls together do not feel exaggerated at GO.
- Add a slight tilt and a soft release when the car stops or the driver lifts. In hood and cockpit views, use a small head movement instead.
- Single bumps must not shake it. It must feel the same at 30, 60 and 144 fps.

### Step 7 · Tyres you can see and hear

`wheel.slip` must keep its meaning: 0 is full grip, 1 is the limit, above 1 is sliding. Raw combined slip runs much higher than the old value, so compress it before publishing:

```text
published = s <= 1 ? s : 1 + 1.2 * (1 - exp(-(s - 1) / 3))    // start, not yet tested by ear
```

- **Sound:** a soft scrub near the limit, a rising squeal past it and a harsher screech when locked. Engine revs rise with real wheelspin.
- **Smoke and marks:** each wheel makes its own, based on its own slip and load.
- **Wheels:** a locked wheel visibly stops while the others turn. A spinning wheel visibly outruns the car.
- **Rumble:** ABS, lock-up and slides stay distinct.

---

## 6. Traps the prototype hit

A throwaway prototype of steps 1-3 ran on this version of the game. It passed 189 of 192 checks in `vehicle.test.mjs`, and every other suite except `completion.test.mjs`. It was never played in a browser. These problems cost it time:

| Symptom | Cause | Fix |
|---|---|---|
| `gt` stuck at 94 km/h | Slipping wheels hit the rev limiter before the upshift point (`Drivetrain.js:117`) | Choose gears from road speed plus at most 12% overspeed |
| 0-100 slower by 0.3-0.8 s | The stable formula acts like extra mass | Keep the `roadChange` line in step 2. Raising `efficiency` from 0.88 to 0.95 recovered the rest |
| ABS stops 3-5% too long | It aimed at last step's road speed | Aim at the predicted speed for this step |
| Locked wheels stop **shorter** than ABS | Sliding rubber kept too much grip | The `lockedFriction` blend in step 2 |
| Handbrake turns spin too far | A sliding tyre's force did not oppose its real direction of travel | From `s` = 1 to 3, blend the force direction to oppose the true sliding velocity |
| Slow to settle after a jump | Free-spinning wheels kick the body on landing | Limit `Fx` to what the wheel's torque and momentum can really supply |
| Rolls away on a hill | The standstill solver was removed | Keep it |
| Too much smoke and squeal | Raw slip fed straight to effects | The compression in step 7 |

**Wheels falling out of sync.** Some code sets the car's velocity directly: traffic crashes (`Game.js:2587-2596`), practice starts (`Game.js:2493`) and many tests just after `teleport`. Reset wheel speeds to rolling speed after a jump like that, and also in `teleport`, `setTuning` and the invalid-number recovery (`Vehicle.js:1148`). Small shoves, such as `ApexGrid.js:138`, should reach the wheels through the tyres.

**The prototype did not solve these. You need to:**

1. With all assists off, `gt` and `supra` spin after a handbrake flick. The old model held the slide for 4.0 s and 7.5 s.
2. `hatch` and `tokyo` hold drifts 12-17 km/h faster than before.
3. Steering while braking changed. With ABS on and other assists off, a full stop from 100 km/h with 30% steering moves the hatch 25.6 m sideways, down from 33.9 m. With default assists and full steering it moves 30 m, up from 9 m. Choose the feel on purpose: the car should still steer under ABS, and never dart.
4. `thar` with ABS and assists off swings to 88° in that same stop. It used to reach 21°.
5. `supra` takes 5.64 s to 100 km/h, up from 5.31. `strada` stops in 28.6 m, up from 27.1. Both are outside the 5% limit in section 7.
6. Four checks fail:
   - `top speed 210-225 km/h from drag` reached 228.7. Revisit drag after changing `efficiency`.
   - `drives along the bank upright`.
   - `Strada front motors keep pulling through the first DCT shift`. The front motors do keep pulling, but the rear tyres still push with about 900 N because those wheels are slowing down from wheelspin. The test expects no push at all.
   - `completion.test.mjs` ends with `exit-mismatch` on Fujimi. It drives a hatch with scripted keys and expects a linked drift. Fix problem 2 first and run it again. Only if the drift is right and the script is not, adjust the script's timing. Never touch the scoring or `server/`.

---

## 7. Proof

**Numbers,** from `tools/physics/bench.mjs`:

- [ ] 0-100, 100-0 and top speed within 5% of your own "before" run, and lateral g within 3%
- [ ] ABS stops shorter than locked wheels on tarmac in every car
- [ ] With ABS off, wheels lock 0.1-0.3 s after a full brake, not instantly
- [ ] `tokyo` with `handling: 'none'` shows real wheelspin at launch and is at least 0.4 s slower to 100 than at `balanced`
- [ ] Total tyre force never exceeds `mu * load` by more than 0.5%
- [ ] No creep in 10 s on flat ground, or on a 15% slope with the brake or handbrake on
- [ ] `hatch` and `tokyo` hold their drift angle for 5 s, within 8 km/h of the old speed
- [ ] Problems 1-6 in section 6 are solved, or explained with numbers
- [ ] Two identical runs match exactly
- [ ] Stopping distance at 240 Hz within 0.5 m of 120 Hz
- [ ] The physics step costs at most 25% more than before
- [ ] The chase camera moves at least 0.6 m closer within half a second of full braking from 100 km/h, and at least 0.3 m back during a hard launch

**Tests:** `npm test`, `npm run build` and `npm run build:crazygames` pass. If the map timing check was already too slow in your baseline, run the other suites with the loop from section 3 and show that its time has not got worse. Add tests for wheel lock, wheelspin, the force limit, wheel re-sync and the camera. If a test fails because it describes behaviour this phase deliberately changes, explain it in the report before you update it.

**In the real game,** with default settings and a keyboard:

- [ ] Drive `hatch`, `gt`, `thar`, `strada` and `supra` on tarmac, and `hatch` and `thar` on gravel. Launch, brake hard, tap-steer, drift and jump
- [ ] Capture a frame sequence of a launch, a full stop and a drift from before and after. Compare them side by side and look at them critically
- [ ] Crash into traffic, respawn, pause and resume, switch cars, fit an engine upgrade and use nitro. Nothing jumps, spins or goes silent
- [ ] No console errors, and frame time no worse than before

You cannot feel the controls yourself, so do not claim that you did. Say what you saw and measured, and leave the final verdict to the owner.

---

## 8. Finish

**Stop at the end of Phase 1.** Do not start on new cars, clutch, turbo or rough roads.

**Ask before** adding a dependency, changing `server/` or saves, or giving up on any item in section 7.

Commit, tag the result `phase-1-done` locally, and report:

1. **Before and after** table for all seven cars
2. **What changed**, in plain language, with screenshots
3. **What is not right yet**, honestly, including anything unchecked
4. **Tests changed**, and why
5. **Five things for the owner to try**, each with the car, the track, the keys to press and what they should feel
6. **Effect on old times:** ghosts still play, but best times and leaderboards were set with the old physics. Say how much lap times moved. Do not reset anything

Now read the files in section 2, post a short plan, and begin.
