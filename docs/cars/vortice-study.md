# Vortice V10 · Rendering baseline

The earlier scratch-built body is archived in local commit `2f2a2f1`. Its dimensions and handling estimates are superseded. Match the downloaded model's wheelbase with one uniform scale and measure track and rolling radii after the redesign.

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
