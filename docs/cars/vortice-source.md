# Vortice V10 · Source inspection

**Usable.** Keep the original subdivision surfaces and repair the bonnet centreline, door returns and rear corners. The body, cabin, brakes and separate wheels are a practical starting point. The dense grilles and wheels account for more than half a million triangles before counting the brakes.

## Attribution and provenance

[( FREE ) Lamborghini Aventador LP 700-4](https://sketchfab.com/3d-models/free-lamborghini-aventador-lp-700-4-df69d51ba10146f79c8c765810ca2132) by [SDC PERFORMANCE™️](https://sketchfab.com/Lambo_SC04) depicts the Aventador LP 700-4. The [Sketchfab record](https://api.sketchfab.com/v3/models/df69d51ba10146f79c8c765810ca2132) identifies the licence as [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It permits commercial adaptation with attribution. Retain the author, source link, licence link and a description of changes wherever the adaptation is distributed, including the garage credit. The licence covers the creator's work and does not grant trademark rights.

The download archive name matches the listing slug. The author initials occur in the source file and an image reference. The published triangle count matches the evaluated viewport count to the triangle. The editable panel cages, rig and object names show no obvious game-specific identifiers or sets of prebuilt detail levels. The inspection cannot independently establish ownership.

The original remains in the ignored `CARSs/` directory. Its size is 30,939,744 bytes. SHA-256 before and after inspection was `547429f73dd8e80d97b8ef3670a01bb7444f69ee9d120f6f7036fd99aec65af8`. Blender 5.3.1 opened the file with automatic script execution disabled and `use_scripts=False`, then saved a separate `source-car/vortice_00_inspection.blend`. There are no embedded text blocks or linked libraries. Back up `source-car/` separately. Git excludes both directories.

## Geometry

| Measurement | Source |
|---|---:|
| Objects | 57, including one rig and one light |
| Mesh objects | 55, including one empty mesh |
| Triangles with modifiers off | 477,611 |
| Triangles at viewport settings | 1,452,574 |
| Triangles at render settings | 3,173,206 |
| Modifiers | 44 subdivision, 20 mirror, 4 edge split, 4 lattice |
| Materials | 37 in slots, 35 assigned to faces |
| Image textures | 5 external JPEG references, 4 used, 0 packed |

The [technical sheet, dimensions section](https://okfl-static-files.s3.eu-north-1.amazonaws.com/automobil/public/documents/2011/02/lamborghini_aventador_lp_700-4_-_eng.pdf#page=27) gives a 2.700 m wheelbase. The axle midpoint separation in the file is 6.205597 units, projected onto the fore-aft axis. One multiplier of 0.4350910931 gives a body envelope of 4.746 × 2.026 × 1.139 m, or 2.279 m wide including mirrors. The initial track is 1.699 m front and 1.735 m rear. These measurements precede any stance changes. The source nose points nearly along Blender −Y.

| Group | Base triangles | Viewport triangles |
|---|---:|---:|
| Main shell including both lids | 18,910 | 75,180 |
| Front lamp assembly | 2,795 | 88,688 |
| Grilles | 113,894 | 227,788 |
| Four rims | 61,072 | 243,088 |
| Four tyres | 149,600 | 149,600 |
| Steering wheel, before insert | 6,083 | 95,704 |
| Largest interior object | 17,295 | 138,404 |

The doors and windows are rigged separately. Each corner has an independent rim, tyre, disc and caliper. The engine bay has a liner, engine, pipes and separate glass. The black rear lid is an 814-vertex island within the main shell. Its opening hinge needs to move with the glass and slats. The cabin includes a wheel which would duplicate the game's animated wheel.

There is genuine depth inside the lamps. Sampled median distances from the cover are 51 mm to the front light, 131 mm to the projector and 20 mm to the rear emitter. The forward door seam measures about 3–3.5 mm on the right at mid-height. The trailing gaps run to 5.5–6 mm with a recess about 30 mm deep. The glass nearly disappears in the source render. The underside is mostly a single body-coloured panel.

For the later browser version, start with the non-visible parts, subdivision settings, grille repeats, replacement wheels and cabin. Keep the body cage editable. Compare garage-distance highlights and transfer normals from the full-detail copy before considering reductions to less visible geometry.

## External images

The missing files have no packed data or recoverable pixel dimensions. Blender's render result is a transient image and is excluded. The adjacent archive's ground occlusion JPEG is unused by the car.

| Source reference | Use | Available bytes | Pixel size |
|---|---|---:|---|
| `abb.jpg` | Brake hubs | 0 | Unknown |
| `68-2012-lamborghini-aventador-fd.jpg` | Body lettering | 0 | Unknown |
| `lamborghini_logo.jpg` | Nose crest | 0 | Unknown |
| `LAMBORGHINIAventadorLP700-4-4511_10.jpg` | Steering insert | 0 | Unknown |
| `Logo SDC.jpg` | No material connection | 0 | Unknown |

A comparison GLB was absent locally. [The download endpoint](https://sketchfab.com/developers/download-api) required an authenticated session. The listing's geometry count was checked instead. The missing maps supply no body surface geometry. The rebuild can replace the hub material and remove the branding and steering insert.

## Six source views

The first sheet keeps the supplied open doors and turned wheels. The inspection uses studio lighting, viewport subdivision and a neutral fallback for missing image inputs. The source file retains its original materials and pose.

![Left, right, front, rear, top and underside views of the supplied model](vortice-source.png)

## Reflection test

The second sheet uses the closed rest pose with the door's local yaw corrected for the render. The stripes come from reflection directions on the body. The final two views include the dark roof and deck. The roof and broad panels have stable bands. The bonnet centreline splits a band, the door flattens before its trailing seam, and the stripes bunch up where the rear arch turns into the shoulder. Repair those transitions locally and check them again after the shape changes.

![Six diagnostic views of reflection flow across the original surface](vortice-source-stripes.png)

## Editable geometry checkpoint

The working file is `source-car/vortice_01_clean.blend`. The shell keeps its subdivision cages. The headlights, rear lights, roof, doors, fenders, liners, nose, engine deck and tail can be edited independently. The source rig, studio, image references, steering wheel, badges and lettering have been removed. All objects have unit scale and zero local rotation. The nose points along Blender +Y. The coordinate conversion to the game is (X, Z, −Y).

The saved file contains 74 objects, 62 meshes, 22 neutral study materials and 52 subdivision modifiers. It has 631,519 base triangles after applying the mirrors and 1,372,404 triangles at viewport subdivision. The orientation check corrected 18 faces and found no remaining inconsistent windings across manifold edges. The original interior and calipers still have 52 non-manifold junctions. There are also 310 tiny support faces across the model. Recheck open boundaries, backfaces and supports when finishing the surfaces.

The artist's symmetry plane was 3.33 mm away from the axle centreline at true scale. A lateral translation centres the body. Both axles now straddle X = 0. The tyre bottoms are at zero. The lid and its glazing turn about the forward hinge at (0, 1.10041, 0.56404) in game metres. The engine stays under the fixed body. The cabin is separate.

| Measured before restyling | Front | Rear |
|---|---:|---:|
| Wheel pivot X, left / right (m) | −0.849697 / +0.849697 | −0.867704 / +0.867704 |
| Wheel pivot Z in game (m) | −1.350000 | +1.350000 |
| Track (m) | 1.699394 | 1.735408 |
| Rolling radius and pivot height (m) | 0.332333 | 0.353253 |
| Tyre section width (m) | 0.2821 | 0.2881 |
| Vertical clearance above tyre centre (mm) | 37.1 | 32.8 |
| Minimum sampled gap at rest, straight (mm) | 23.36 | 26.73 |
| Minimum sampled gap at 14 mm jounce, straight (mm) | 18.48 | 16.84 |

### Clearance before reshaping

The offline check revolves the tyre profile around its axle, then compares the convex envelope to samples spaced at most 3 mm apart on the evaluated shell triangles around the arches. It covers both steering directions in 2° steps to a provisional 44° lock, at rest and with 14 mm visible upward travel. These settings are estimates for design review. Final suspension travel, roll and steering require a separate check in the game.

The front tyres first intersect the vertical inner walls at 8°. The largest sampled intrusion at 44° is 109.26 mm near |X| = 0.672 m. The outboard front arch has about 6.6 mm to spare at the tightest sampled angle with the wheel raised. At the source track, each front tyre can reach inward to |X| = 0.533 m. Move the inner walls inward and keep the outer arch high enough for the tyre shoulders. Recheck both axles after modifying the stance.
