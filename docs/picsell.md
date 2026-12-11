# Picsell: brief

The tenth map, id `pixel`. It is a fantasy realm drawn as real pixel art. The road, physics, cars, modes, HUD and
progression are the game's own; only the world and the final image are new.

The look follows the pixelcore skill (github.com/xikhar/pixelcore, MIT). pixelcore is a 2D engine, so none of its
code is used; its rules are ported to three.js:

- **Whole-number pixels.** The frame renders at about 480 rows (small cells: 2×2 at 1080p) and each art pixel is an
  exact k×k block of screen pixels. The browser also scales the canvas by a whole number (`Game.applyPixelRatio`), so
  1.25 and 1.5 Windows displays get even blocks too.
- **A small hue-shifted palette per look.** Ramps run dark to light; darks drift cool toward one shared near-black and
  lights drift warm. The lit frame is snapped to the palette by Oklab nearest. No dither (a screen-locked pattern
  crawls under a moving camera), and a join pass folds lone pixels into their neighbours.
- **Three-step toon light on flat facets**, the ground included (its sun is stepped in thirds, no sheen).
- **Variation by patches, never per pixel.** Smoke, skid marks, beams, glow pools and fireflies are flat tones too.
- **One shared wind** for everything that sways, plus fireflies and mushroom glow after dark.
- **Lit and layered**, after the pixelcore gallery: glow halos stepped into rings around every lamp, window and
  mushroom; ink edges two steps down their own ramp where a silhouette within 400 m stands clear of what is behind it;
  haze in flat depth bands (no scene fog); light beams slanting through the wood and the glade; rain at night.
- **Cars are not pixel art.** The player's car, ghosts and other players are drawn at full resolution over the pixel
  world, depth-tested against it, and they keep their shadows.

## World

| | |
| --- | --- |
| Map id | `pixel` (track keys `pixel.sprint`, `pixel.circuit`, `pixel.drift`) |
| Label | Picsell |
| Lap | About 2.76 km, closed: village straight, forest bend, the whispering esses, castle road and climb, castle hairpin (25 m radius), rampart run, waterfall bend, falls straight, glade bend, mushroom glade, descent, home bend |
| Grades | Under 7 %; 17 to 56 m |
| Unlock | Level 1, free |
| Time of day | Day, Dusk or Night. `L`, the HUD sun button and the pause menu switch it mid-race, as on PaperRazzi (`looks: true` in `maps.js`) |
| Medals | Calibrated against the scripted driver in `tests/pixel.test.mjs` |

## Files

- `src/world/Pixel.js`: the lap program, the ground (castle hill, falls ridge, pond bowl) and the landmarks.
- `src/render/PixelScene.js`: every piece of scenery, instanced.
- `src/render/pixel/PixelPass.js`: the pixel-art frame (low-res target and palette snap).
- `src/render/pixel/palettes.js`: the palettes per look, with the Oklab math mirrored for the tests.
- Hooks:
  - `maps.js`, `World.js`, `Game.js`
  - `config.js`, `catalog.js`, `Career.js`
  - `Atmosphere.js` (`PIXEL_OVERRIDES`), `terrainMaterial.js` (`PIXEL_GROUND`), `RoadView.js` (`pixelRoad`)
  - `CameraRig.js` (Diorama Cam), `Hud.js` (shared look switch)
  - `server/src/routeGates.js`
