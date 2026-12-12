# Bloodmoon Crimson: brief

The tenth map, id `pixel`. It is a fantasy realm drawn as real pixel art. The road, physics, cars, modes, HUD and
progression are the game's own; only the world and the final image are new.

The look follows the pixelcore skill (github.com/xikhar/pixelcore, MIT). pixelcore is a 2D engine, so none of its
code is used; its rules are ported to three.js:

- **One art pixel per physical pixel.** All presets render natively through 1080p. High supports native 1440p
  and Ultra supports native 4K. Above the preset's pixel budget, `PixelPass.resize` scales once in whole numbers,
  accounting for browser zoom and display density. Auto can lower the budget if Low still averages below 30 fps.
- **A small hue-shifted palette per look, in the colours its light makes.** Ramps run dark to light; darks drift cool
  toward one shared near-black and lights drift warm. Shared ramps keep each material's hue in every look; each look
  adds grass and stone as its own light and sky paint them (noon: yellow-green and warm grey over teal and slate;
  dusk: gold, peach and earth over violet; night: moonlit teal and lavender over navy), its sky and its clouds. A grade
  leans the darks toward the look's shade hue and the lights toward its light hue, at equal value, and the frame is
  snapped to the palette by Oklab nearest. No dither, except a uniform 50 % checker in the faint band of light shafts
  and lamp cones (a screen-locked pattern crawls under a moving camera; a uniform one does not); a join pass folds lone
  pixels into their neighbours.
- **A painted sky** (`PixelSky.js`, after the reference pieces): flat bands bowed up round the sun or moon, a disc in
  stepped rings, two cloud banks with waving tops along the horizon and a broken deck overhead, their edges lit where
  they face the light; the stars hide behind the clouds. Every tone is a palette entry run back through the tone map
  (`sceneColor`), it depends on the view direction only (it never crawls), and its clouds drift in held steps.
- **Three-step toon light on flat facets**, the ground included (its sun is stepped in thirds, no sheen).
- **Fine detail.** The village uses seeded textures for roof tiles, timber framing, stone, glass and cobbles.
  Tree crowns use layered branches with cutout leaves. Mipmaps soften distant texture detail before the palette
  pass to limit shimmer in motion. Three ridges and their distant treelines share one draw call.
- **Variation by patches, never per pixel.** Smoke, skid marks, beams, glow pools and fireflies are flat tones too.
- **One shared wind** for everything that sways, plus fireflies and mushroom glow after dark.
- **Light and glow.** Lamps, windows, flames, mushrooms and the visible sun or moon mark the frame's alpha for glow.
  Clouds cover the disc and clear its mark. Toon scenery softens each headlight before applying the material colour,
  so the arch's darker stone bases stay visible. The road keeps the full beam. Before tone mapping, a soft limit
  scales all three colour channels of bright surfaces together to preserve their hue.
- **Depth and outlines.** Silhouettes within 400 m get an ink edge two steps down their colour ramp on the side
  away from the key light and a rim one step up on the side facing it. Haze falls in flat bands of a palette tone.
  Far hills are darker than the horizon and paler ring by ring. Light beams slant through the wood and the glade.
  Short streaks of rain appear at night.
- **Cars keep their materials.** The player's car, ghosts and other players share the world's drawing buffer and
  depth, retain their shadows and bypass the palette pass.

## World

| | |
| --- | --- |
| Map id | `pixel` (track keys `pixel.sprint`, `pixel.circuit`, `pixel.drift`) |
| Label | Bloodmoon Crimson |
| Lap | About 2.8 km, closed, driven anticlockwise (south down the village straight): village straight, home bend tightening from 90 m to 40 m radius, meadow climb, mushroom glade, glade bend, falls straight, waterfall bend, rampart run, gatehouse chicane (30 m arcs), castle hairpin (25 m radius), castle descent, castle sweep tightening into the castle drop (50 m), castle road, the whispering esses, forest bend, an easy S home. The home bend and the chicane-hairpin-drop run are the two hard sections; the rest flows |
| Grades | Under 6 %; 18 to 53 m |
| Unlock | Level 1, free |
| Time of day | Each visit starts at Dusk. Switch between Dusk, Night and Day with `L`, the HUD sun button or the pause menu. Other maps keep their own time setting. |
| Medals | Calibrated against the scripted driver in `tests/pixel.test.mjs` |

## Files

- `src/world/Pixel.js`: the lap program, the ground (castle hill, falls ridge, pond bowl) and the landmarks.
- `src/render/PixelScene.js`: every piece of scenery, instanced.
- `src/render/pixel/PixelPass.js`: the pixel grid, palette, glow and outline passes.
- `src/render/pixel/Paints.js`, `PixelTrees.js` and `PixelHills.js`: surface textures, vegetation and distant ridges.
- `src/assets/maps/previews/pixel.png`: the 1920×1080 map-select still, captured at dusk from the chase camera
  at the start of free roam, with the HUD hidden.
- `src/render/pixel/palettes.js`: the palettes per look, with the Oklab math mirrored for the tests and the tone map's
  inverse (`sceneColor`).
- `src/render/pixel/PixelSky.js`: the painted sky, disc, clouds and stars, and each look's haze tone.
- Hooks:
  - `maps.js`, `World.js`, `Game.js`
  - `config.js`, `catalog.js`, `Career.js`
  - `Atmosphere.js` (`PIXEL_OVERRIDES`), `terrainMaterial.js` (`PIXEL_GROUND`), `RoadView.js` (`pixelRoad`)
  - `CameraRig.js` (Diorama Cam), `Hud.js` (shared look switch)
  - `server/src/routeGates.js`
