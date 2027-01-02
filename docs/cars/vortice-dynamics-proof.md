# Vortice V10 driving checks

The stock car reached 318.94 km/h in sixth gear in the 70-second tarmac run. The fleet benchmark's assisted drift averaged 29.52° at 85.89 km/h with 80% throttle and steering. The keyboard test below uses full throttle and full steering.

| Level surface | 0–100 km/h | ABS stop from 100 km/h | Keyboard drift, seconds 2–7 | Unassisted slide after delayed correction |
|---|---:|---:|---:|---:|
| Tarmac | 3.20 s | 29.00 m | 31.41° at 86.22 km/h | 8.125 s |
| Gravel | 3.70 s | 37.77 m | 32.06° at 82.73 km/h | 8.375 s |

Both left and right entries passed on both surfaces. The driver entered at 24 m/s, held the handbrake for 150 ms and waited 350 ms from entry before correcting in the unassisted runs. With ABS, handling and drift assistance off, the driver reacted to slip angle on tarmac and also used its rate of change on gravel. The continuous slide clock counts ticks with slip between 10° and 60° and forward speed over 5 m/s. This check reads slip after each simulation tick. The fleet benchmark reads slip before each tick, giving one fewer tick on tarmac.

All 22 moving jumps across 11 crests per surface left the ground and landed upright on four wheels. The lowest measured clearance under the rendered shell was 2.77 mm. The separate one-metre drop also passed with stock and fully upgraded parts.

These are scripted 120 Hz vehicle runs on controlled surfaces. The seven original cars matched every recorded per-car field in the tagged `phase-1-done` benchmark at its saved precision. Machine timing is checked separately by the benchmark.

Run from the repository root with the local Phase 1 tag available.

```sh
node tools/physics/bench.mjs generated_images/vortice-final-bench.json --check
node tools/physics/vortice-surfaces.mjs generated_images/vortice-final-bench.json
node tests/vortice.test.mjs
node tests/vortice-landing.test.mjs
```
