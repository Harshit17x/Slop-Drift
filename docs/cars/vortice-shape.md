# Vortice V10 · Shape review

The low nose, rising shoulders and short tail are ready for owner review. **I recommend the wing off as standard.** It leaves a clean line between the rear shoulders and keeps the slats visible. The blade and supports are separate for the wing option.

![Six studio views of Vortice V10 without the wing](vortice-shape.png)

## Matched comparison

Both views use neutral grey materials and closed doors, the same 62 mm lens and the same lighting. The camera is at (5.41, 1.05, −7.20) in game metres, looking at (0, 0.53, −0.36). The [source inspection](vortice-source.md) shows the supplied pose, missing images and reflection tests.

![Original and Vortice V10 from the same low front three-quarter viewpoint](vortice-before-after.png)

## Wing choice

The blade spans 1.832 m. Its supports start at the shoulders and sweep back to leave room for the engine cover. Compare the view through to the slats and the space above the lamps.

![Matched rear three-quarter and rear views without and with the wing](vortice-wing.png)

## Independent reviews

**First review.** The critic liked the narrowed lamps and low roof. The rectangular vents competed with the lamps, the waist looked almost straight from above, and the tail looked heavy. The intake had too many small cuts. The wing dominated the front view. The next pass tapered the vents, smoothed the nose, narrowed and lowered the wing, slimmed the intake blade and raised the lower edge of the painted tail.

**Second review.** The critic still saw a weak transition from waist to shoulder, a stepped lower bumper and a separate notch in front of the rear tyre. The wing crossed the slats when viewed from behind. The last pass pulled in the belt and sill together, shaped the return ahead of the tyre, trimmed the bonnet outlets, joined the lower tail to the diffuser and exposed its six fins. Moving the blade back and the roof scoop forward also improved lid clearance. Some overlap between wing and slats remains in the straight rear view.

## Measurements

| Item | Working shape |
|---|---:|
| Wheelbase | 2.700 m |
| Track, front / rear | 1.730 / 1.750 m |
| Tyre radius, front / rear | 0.332333 / 0.353253 m |
| Body width excluding mirrors | 2.048 m |
| Mirror span | 2.294 m |
| Length, wing off / on | 4.735 / 4.788 m |
| Overall height including roof scoop | 1.186 m |
| Splitter extension past nose | 55.7 mm |
| Static ground clearance, splitter / side skirts | 88 / 84 mm |
| Rear lid pivot in game coordinates | (0, 1.08341, 0.56404) m |
| Active materials in the neutral study | 19 |

The editable shape has 514,505 base triangles and 1,027,294 evaluated viewport triangles with the wing. These are full-detail working counts before browser reduction. The 1440 × 810 studio frames use `source-car/vortice_02_shape.blend`. In the follow-up copy `source-car/vortice_02b_shape.blend`, both rear valves and caps sit 6 mm farther inboard. This puts the outermost caps inside the body width. Keep a separate backup of `source-car/` because Git excludes the working models.

The shape adapts [the source by SDC PERFORMANCE™️](https://sketchfab.com/3d-models/free-lamborghini-aventador-lp-700-4-df69d51ba10146f79c8c765810ca2132) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes include the rig, unbranded surfaces, front and rear bodywork, intake shapes, stance, lamps, wheels and aero parts. The [rendering baseline](vortice-study.md) records the Phase 1 tests and performance.

## Checks for the next stage

- The front wells now clear a continuous steering sweep to ±44° and 0–14 mm of visible compression using the measured tyre envelopes. A separate 2° sample grid gave minimum clearances of 2.18 mm front and 16.02 mm rear. The vertical gaps directly above the wheel centres are about 31 and 39 mm. These exceed the initial 15–20 mm target. Check the arch lips again with final steering, body roll and travel. Test the splitter under braking and landing loads.
- The lid was sampled from 0° to 75° in 3° steps. It cleared the wing, supports and scoop at all samples. It intersects the tail at 0°, the buttresses at 0° and 3°, and the roof from 63°. Rework the panel returns and hinge clearance, then repeat the sweep with the finished engine bay.
- Check the highlights over the front corners and the joins behind the rear arches under moving stripes. Finish the openings, lamp internals, cabin and engine after approval. The unpainted shape has no in-game performance or handling results yet.
