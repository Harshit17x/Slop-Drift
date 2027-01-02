# Vortice V10 build record

The [approved shape](vortice-shape.md) uses the wing-off silhouette. The [source record](vortice-source.md) covers the licence and attribution. Back up the private `source-car/` directory with the original download. Git holds the game asset and export tooling.

## Full detail

The private `vortice_03_detail.blend` evaluates to 986,586 triangles with the wing hidden. The separate lamp optics include projectors, indicator guides and reversing lights. The ten intake runners under the shutters stay visible with the lid closed. Opening the lid reveals the lower block, cylinder banks, cam covers and wiring. The working model uses 21 materials and no source images.

The rear hinge moved up 11 mm to (0, 1.09441, 0.56404) m in game coordinates. The revised hatch and shutters cleared the fixed parts, engine, roof and optional wing at sampled angles through 75°. The game uses 58°. The front extractors received a softer transition into the crown after the stripe check.

The full-detail tyre envelopes cleared the body in a continuous sweep to ±52.3° of steering and 14 mm of compression with a 1 mm safety margin. The final tyres and upgrade profiles have a separate clearance check.

## Reduction

The private `vortice_04_game.blend` contains 192,966 triangles. The reduction preserved 32 full-resolution reference surfaces. The painted panels use reduced subdivision and custom normals interpolated from the source triangles. The script rejects painted parts before the decimation step. The grilles use narrow crossed strips, and the four wheels use 46,112 triangles together.

| Working group | Triangles |
|---|---:|
| Paint | 71,154 |
| Hinged cover | 7,416 |
| Wheels and calipers | 49,872 |
| Cabin | 16,258 |
| Engine below the induction hardware | 12,870 |
| Remaining hardware | 35,396 |

The delivery copy is `vortice_10_delivery.blend`. Its complete export, including the removable wing, uses 198,117 triangles. The final clearance audit sampled 59 lid angles and 336 wheel and caliper poses.
