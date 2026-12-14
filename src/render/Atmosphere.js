import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { DEG2RAD } from '../core/math.js';
import { PaperSky, displayFogColor, paperLookKey } from './PaperSky.js';
import { PixelSky } from './pixel/PixelSky.js';

// Sky, sun or moon, ambient light, haze and image-based lighting for each time of day.
// Azimuth is a compass bearing in degrees (0 = north = -Z, 90 = east = +X); elevation is above the horizon.

const PRESETS = Object.freeze({
  day: Object.freeze({
    skyElevation: 47, lightElevation: 47, azimuth: 148,
    // Toned down (Dec 2026): the old 0.56 exposure and white haze washed the horizon out at midday.
    turbidity: 2.2, rayleigh: 1.05, mie: 0.003, mieG: 0.78,
    exposure: 0.5, sun: 0xfff2dc, sunIntensity: 5.2,
    hemiSky: 0xcfe2ff, hemiGround: 0x6b6452, hemiIntensity: 1.08, envIntensity: 0.66,
    fogDensity: 0.00021, fogFloor: 0x000000, fogTint: 0xe8eef6, fogGain: 1,
    clouds: 0.36, cloudDensity: 0.42, stars: 0, moon: false,
  }),
  dawn: Object.freeze({
    skyElevation: 7.5, lightElevation: 11, azimuth: 82,
    turbidity: 4.2, rayleigh: 2.1, mie: 0.005, mieG: 0.82,
    exposure: 0.6, sun: 0xffc694, sunIntensity: 4.2,
    hemiSky: 0xd9cfe2, hemiGround: 0x4d4238, hemiIntensity: 0.95, envIntensity: 0.8,
    fogDensity: 0.00042, fogFloor: 0x000000, fogTint: 0xfff0e6, fogGain: 0.95,
    clouds: 0.42, cloudDensity: 0.36, stars: 0.06, moon: false,
  }),
  sunset: Object.freeze({
    skyElevation: 4.2, lightElevation: 8, azimuth: 262,
    turbidity: 6.5, rayleigh: 3.1, mie: 0.006, mieG: 0.84,
    exposure: 0.58, sun: 0xff8b4d, sunIntensity: 4.4,
    hemiSky: 0xc9a2c0, hemiGround: 0x3a2f35, hemiIntensity: 0.85, envIntensity: 0.85,
    fogDensity: 0.00038, fogFloor: 0x000000, fogTint: 0xffe9dc, fogGain: 0.9,
    clouds: 0.46, cloudDensity: 0.4, stars: 0.12, moon: false,
  }),
  night: Object.freeze({
    skyElevation: -14, lightElevation: 27, azimuth: 208,
    turbidity: 2, rayleigh: 0.9, mie: 0.003, mieG: 0.8,
    exposure: 0.62, sun: 0xc5d6f3, sunIntensity: 1.35,
    hemiSky: 0x657aa0, hemiGround: 0x252a35, hemiIntensity: 0.85, envIntensity: 1,
    fogDensity: 0.00046, fogFloor: 0x0b1424, fogTint: 0xffffff, fogGain: 1,
    clouds: 0.3, cloudDensity: 0.3, stars: 0.95, moon: true,
  }),
});

const MUSSOORIE_OVERRIDES = Object.freeze({
  day: Object.freeze({
    skyElevation: 26, lightElevation: 24, azimuth: 232,
    // Toned down (Dec 2026): driving toward the low sun, the haze and 0.59 exposure blew the sky and valley to white.
    turbidity: 2.4, rayleigh: 1.35, mie: 0.0032, mieG: 0.76,
    exposure: 0.5, sun: 0xffe4bd, sunIntensity: 5.2,
    hemiSky: 0xbfd9ff, hemiGround: 0x5c6248, hemiIntensity: 1.05, envIntensity: 0.76,
    fogDensity: 0.00022, fogTint: 0xdfe8f2,
    clouds: 0.44, cloudDensity: 0.45,
  }),
  dawn: Object.freeze({
    skyElevation: 8.5, lightElevation: 12, azimuth: 78,
    turbidity: 4.8, rayleigh: 2.35, mie: 0.0054,
    sun: 0xffba7a, sunIntensity: 4.5,
    hemiSky: 0xc8d4ee, hemiGround: 0x524c42, hemiIntensity: 1.0, envIntensity: 0.88,
    fogDensity: 0.00038, clouds: 0.46, cloudDensity: 0.42,
  }),
  sunset: Object.freeze({
    skyElevation: 4.8, lightElevation: 8.5, azimuth: 256,
    turbidity: 6.2, rayleigh: 3.35, mie: 0.0065,
    sun: 0xff9252, sunIntensity: 4.8,
    hemiSky: 0xd0a2c8, hemiGround: 0x45343c, hemiIntensity: 0.92, envIntensity: 0.92,
    fogDensity: 0.00036, fogTint: 0xffe6d6,
    clouds: 0.5, cloudDensity: 0.44,
  }),
  night: Object.freeze({
    lightElevation: 31, azimuth: 214,
    sunIntensity: 1.45, hemiSky: 0x6f84ac, hemiIntensity: 0.9, envIntensity: 1.05,
    fogDensity: 0.00032, clouds: 0.34, cloudDensity: 0.34,
  }),
});

// Monsoon Run sits under a closed canopy: a high, humid sun, dense wet haze
// and a leaf-filtered hemisphere. Values stay close to the sky probe result so
// the fog reads as depth rather than a green wash over everything.
const JUNGLE_OVERRIDES = Object.freeze({
  day: Object.freeze({
    skyElevation: 54, lightElevation: 51, azimuth: 128,
    turbidity: 4.4, rayleigh: 1.7, mie: 0.0062, mieG: 0.84,
    exposure: 0.52, sun: 0xffe6b8, sunIntensity: 5.0,
    hemiSky: 0xb2cdb4, hemiGround: 0x3d452f, hemiIntensity: 0.9, envIntensity: 0.5,
    fogDensity: 0.004, fogTint: 0xc2d2b8, fogGain: 0.8,
    clouds: 0.5, cloudDensity: 0.52,
  }),
  dawn: Object.freeze({
    skyElevation: 7, lightElevation: 10, azimuth: 92,
    turbidity: 5.2, rayleigh: 2.4, mie: 0.007, mieG: 0.84,
    exposure: 0.55, sun: 0xffc78a, sunIntensity: 4.4,
    hemiSky: 0xafc3b8, hemiGround: 0x30382a, hemiIntensity: 0.92, envIntensity: 0.6,
    fogDensity: 0.005, fogTint: 0xd8d4b8, fogGain: 0.84,
    clouds: 0.52, cloudDensity: 0.48,
  }),
  sunset: Object.freeze({
    skyElevation: 5, lightElevation: 8, azimuth: 258,
    turbidity: 5.8, rayleigh: 3.0, mie: 0.0072, mieG: 0.85,
    exposure: 0.56, sun: 0xff9a5e, sunIntensity: 4.5,
    hemiSky: 0xc0a8b0, hemiGround: 0x3a2e2a, hemiIntensity: 0.9, envIntensity: 0.7,
    fogDensity: 0.0046, fogTint: 0xe6cdb4, fogGain: 0.84,
    clouds: 0.54, cloudDensity: 0.5,
  }),
  night: Object.freeze({
    lightElevation: 30, azimuth: 206,
    sunIntensity: 1.25,
    hemiSky: 0x5f7d8c, hemiGround: 0x1e2622, hemiIntensity: 0.78, envIntensity: 0.85,
    fogDensity: 0.0042, fogTint: 0x9fb3a8, fogGain: 0.9,
    clouds: 0.36, cloudDensity: 0.38,
  }),
});

// Fujimi Rally runs in clear morning light: the sun in the east-south-east lights the face of
// Mount Fuji seen from the course (build_fujimi.py bakes Fuji with the same sun), and the haze is thin.
const FUJIMI_OVERRIDES = Object.freeze({
  day: Object.freeze({
    skyElevation: 38, lightElevation: 38, azimuth: 115,
    turbidity: 1.8, rayleigh: 1.2, mie: 0.003, mieG: 0.8,
    fogDensity: 0.00016, clouds: 0.22, cloudDensity: 0.32,
  }),
});

// Sakura Touge runs at golden hour: the sun low in the west, warm haze in the valleys and long
// shadows across the hairpins. The preset is forced to sunset for this map (Game.applySettings).
const SAKURA_OVERRIDES = Object.freeze({
  sunset: Object.freeze({
    skyElevation: 8.5, lightElevation: 12, azimuth: 248,
    turbidity: 7.4, rayleigh: 3.7, mie: 0.0082, mieG: 0.86,
    exposure: 0.62, sun: 0xffa45c, sunIntensity: 4.6,
    hemiSky: 0xe2b8c6, hemiGround: 0x3a2b30, hemiIntensity: 0.95, envIntensity: 1.0,
    fogDensity: 0.00062, fogTint: 0xffd9c4, fogGain: 0.95,
    clouds: 0.55, cloudDensity: 0.5, stars: 0.08,
  }),
});

// Paper Vale is a pop-up book lit by one key light, in three looks the player picks with the Time of day setting
// (dawn shows the dusk look; Game passes the player's own choice, stages never override it). Shadows leak the
// world's colour instead of going grey (a warm ground bounce by day, indigo at night), the reflections carry little
// sky, and the haze (fogColor, art-directed, not measured from a sky) softens the paper hills at ~900-1400 m without
// eating the foreground. The sky is PaperSky (render/PaperSky.js): skyElevation places its sun or moon disc, which
// sits lower than the light itself so it shows in the chase view. `fill` is the map's one extra light, a soft frontal
// fill from the camera side so camera-facing cards never go grey. No Preetham clouds: the clouds are cards.
const PAPER_OVERRIDES = Object.freeze({
  // Warm late morning: a high warm key from the west-south-west and a thin, light haze (distant fields keep colour).
  day: Object.freeze({
    skyElevation: 27, lightElevation: 35, azimuth: 247,
    turbidity: 12, rayleigh: 3, mie: 0.007, mieG: 0.84,
    exposure: 0.54, sun: 0xffd9a8, sunIntensity: 5,
    hemiSky: 0xfbe8cc, hemiGround: 0x9c7444, hemiIntensity: 1.0, envIntensity: 0.1,
    fogDensity: 0.0004, fogTint: 0xeee4cf, fogColor: 0xeee4cf, fogGain: 1,
    fill: 0xf2e0ca, fillIntensity: 1.1, sunDisc: false,
    clouds: 0, cloudDensity: 0.2, stars: 0, moon: false,
  }),
  // Dusk: a low amber-rose sun in the west raking long shadows across the page; cool lilac sky fill and shadows so
  // the page is not one orange tone, a rose haze.
  sunset: Object.freeze({
    skyElevation: 13, lightElevation: 10, azimuth: 258,
    turbidity: 12, rayleigh: 3, mie: 0.007, mieG: 0.84,
    exposure: 0.62, sun: 0xffa066, sunIntensity: 4.8,
    hemiSky: 0xb8acd8, hemiGround: 0x5e4a66, hemiIntensity: 1.1, envIntensity: 0.16,
    fogDensity: 0.0005, fogTint: 0xe8a898, fogColor: 0xe8a898, fogGain: 1,
    fill: 0xc8b4e0, fillIntensity: 1.25, sunDisc: false,
    clouds: 0, cloudDensity: 0.2, stars: 0, moon: false,
  }),
  // Night: a cool blue moon key from high in the south-south-west so the cards still cast shadows, an indigo sky
  // fill strong enough that the road and the pieces stay readable, a cool frontal fill and lifted ground bounce that
  // rim the card silhouettes against the indigo sky, indigo haze.
  night: Object.freeze({
    skyElevation: 24, lightElevation: 42, azimuth: 205,
    turbidity: 2, rayleigh: 0.9, mie: 0.003, mieG: 0.8,
    exposure: 0.66, sun: 0x9eaaee, sunIntensity: 1.6,
    hemiSky: 0x4a5898, hemiGround: 0x34345e, hemiIntensity: 0.9, envIntensity: 0.25,
    fogDensity: 0.00052, fogTint: 0x1e2350, fogColor: 0x1e2350, fogGain: 1, fogFloor: 0x000000,
    fill: 0x8090d8, fillIntensity: 0.6, sunDisc: false,
    clouds: 0, cloudDensity: 0.2, stars: 0, moon: true,
  }),
});
// Bloodmoon Crimson: three looks (dawn shows as dusk) lit like the reference pieces (docs/picsell.md): one warm or cool key, a
// fill in the opposite hue so shade keeps a colour (warm sun over cool shade by day and dusk), lit-to-shadow about 2:1
// in lightness. The visible sky is painted (render/pixel/PixelSky.js, its disc at `discElevation`, which may sit lower
// than the key so it shows in the chase view); the Preetham values here only feed the probe dome behind the terrain's
// small image-based light (envIntensity stays low: only the terrain is PBR). No scene fog: PixelPass lays the haze in
// flat bands of a palette tone PixelSky picks (pixelcore: depth planes or fog, never both).
const PIXEL_OVERRIDES = Object.freeze({
  // Crisp fantasy noon: a warm key at 40 degrees for long-ish shadow shapes, a cool sky fill, white cumulus.
  day: Object.freeze({
    skyElevation: 40, lightElevation: 40, azimuth: 215,
    turbidity: 2.6, rayleigh: 1.4, mie: 0.004, mieG: 0.8,
    exposure: 0.52, sun: 0xffecc8, sunIntensity: 5.2,
    hemiSky: 0xb4c0e0, hemiGround: 0x4f6a3a, hemiIntensity: 2, envIntensity: 0.12,
    fogDensity: 0, fogTint: 0xcfe2f4, fogGain: 1,
    clouds: 0.4, cloudDensity: 0.45, stars: 0, moon: false,
  }),
  // Golden hour: the painted sun sits just over the western hills in peach and rose bands, while the key stays higher to
  // rake long amber light across the road; violet fill, so lit faces go gold and peach and shade goes plum.
  sunset: Object.freeze({
    skyElevation: 2.5, discElevation: 6, lightElevation: 18, azimuth: 255,
    turbidity: 6, rayleigh: 3.2, mie: 0.006, mieG: 0.84,
    exposure: 1.1, sun: 0xffa050, sunIntensity: 8,
    hemiSky: 0xa08ee0, hemiGround: 0x6a4058, hemiIntensity: 2.1, envIntensity: 0.1,
    fogDensity: 0,
    clouds: 0.5, cloudDensity: 0.45, stars: 0.1, moon: false,
  }),
  // Moonlit: a cool key high in the south-south-west casts real shadows, a strong blue sky fill keeps the shadows a
  // readable dark teal and indigo (not black); the painted moon hangs lower, in a clearing of lit cloud, over a
  // blue-violet dome lighter than the land so trees and roofs stand as silhouettes. Exposure stays up so lamps pop.
  night: Object.freeze({
    skyElevation: 1, discElevation: 24, lightElevation: 42, azimuth: 208,
    turbidity: 1, rayleigh: 0.6, mie: 0.0005, mieG: 0.6,
    exposure: 0.7, sun: 0xb0b8f0, sunIntensity: 5.5,
    hemiSky: 0x6a78b8, hemiGround: 0x2a3060, hemiIntensity: 4, envIntensity: 0.15,
    fogDensity: 0,
    clouds: 0.1, cloudDensity: 0.25, stars: 0.95, moon: true,
  }),
});

// Softbox key and a warm bounce for a miniature set. ClayScene supplies
// the painted cyclorama, rolled clouds and sun. Keep the probe for reflections.
const CLAY_OVERRIDES = {
  day: {
    lightElevation: 41, azimuth: 118, exposure: 0.46, sun: 0xffe3b4, sunIntensity: 4.65,
    hemiSky: 0xbadfff, hemiGround: 0xfbaa7b, hemiIntensity: 1.05, envIntensity: 0.18,
    fill: 0xffeadb, fillIntensity: 0.36, fogColor: 0xb5dce7, fogDensity: 0.0021,
  },
  sunset: {
    lightElevation: 21, azimuth: 284, exposure: 0.56, sun: 0xff9142, sunIntensity: 5.6,
    hemiSky: 0xe4b1ed, hemiGround: 0xff9966, hemiIntensity: 1.35, envIntensity: 0.24,
    fill: 0xffd9c3, fillIntensity: 0.49, fogColor: 0xf8ada2, fogDensity: 0.0024,
  },
  night: {
    lightElevation: 40, azimuth: 214, exposure: 0.60, sun: 0xa2bbff, sunIntensity: 2.1,
    hemiSky: 0x889ee6, hemiGround: 0x8d699d, hemiIntensity: 1.2, envIntensity: 0.22,
    fill: 0xbec8ff, fillIntensity: 0.25, fogColor: 0x425688, fogDensity: 0.0033,
  },
};

// The paper sun sets in the west before night; the moon waits where the night look puts it.
const PAPER_SET_SUN = Object.freeze({ azimuth: 262, elevation: -12 });

/** Resolve sky and lighting preset for a time of day and map id (Mussoorie gets Himalayan Winterline lighting). */
export function resolveAtmospherePreset(name, mapId = null) {
  const key = ['paper', 'pixel', 'clay'].includes(mapId) ? paperLookKey(name) : PRESETS[name] ? name : 'day';
  if (mapId === 'lunar') return {
    ...PRESETS.day, azimuth: 294, skyElevation: 20, lightElevation: 20, exposure: 0.57,
    sun: 0xfff1df, sunIntensity: 7.3, hemiSky: 0xaccaff, hemiGround: 0x636881,
    hemiIntensity: 1.05, envIntensity: 0.26, fogColor: 0x252f44, fogDensity: 0.00051,
    stars: 0.83, clouds: 0, sunDisc: false,
  };
  const base = PRESETS[key];
  const overrides = mapId === 'mussoorie' ? MUSSOORIE_OVERRIDES
    : mapId === 'jungle' ? JUNGLE_OVERRIDES
    : mapId === 'fujimi' ? FUJIMI_OVERRIDES
    : mapId === 'sakura' ? SAKURA_OVERRIDES
    : mapId === 'paper' ? PAPER_OVERRIDES
    : mapId === 'pixel' ? PIXEL_OVERRIDES
    : mapId === 'clay' ? CLAY_OVERRIDES
    : null;
  // Tokyo's masked facade emissive leaves the unlit walls darker than the old
  // whole-albedo glow, so night exposure is lifted a touch to keep the street
  // readable. This is a Tokyo-only override; every other map keeps the shared
  // night preset untouched.
  if (mapId === 'tokyo' && key === 'night') return Object.freeze({ ...base, exposure: 0.66 });
  if(mapId==='apex')return {...base,exposure:base.exposure*.83,sunIntensity:base.sunIntensity*.81,envIntensity:base.envIntensity*.51,hemiIntensity:base.hemiIntensity*.83,lightElevation:key==='day'?36:base.lightElevation,skyElevation:key==='day'?36:base.skyElevation};
  if (!overrides) return base;
  return Object.freeze({ ...base, ...(overrides[key] || {}) });
}

const SHADOW_EXTENT = 72; // half-size of the shadow frustum around the focus, metres
const SHADOW_DISTANCE = 320; // how far back along the sun direction the shadow camera sits
const HORIZON_PROBES = 8;

const scratchRight = new THREE.Vector3();
const scratchUp = new THREE.Vector3();
const scratchFocus = new THREE.Vector3();
const worldUp = new THREE.Vector3(0, 1, 0);

const scratchSunBlend = new THREE.Color(0xffe2a8);
const scratchFloorColor = new THREE.Color();
const scratchTintColor = new THREE.Color();

function lerpNumber(a, b, k) {
  return a + (b - a) * k;
}

/** PaperRazzi: the key light's direction in a look ('day' | 'sunset' | 'night'; dawn reads as dusk), into target. */
export function paperSunDirection(name, target) {
  const preset = resolveAtmospherePreset(name, 'paper');
  return directionFrom(preset.azimuth, preset.lightElevation, target);
}

function directionFrom(azimuth, elevation, target) {
  const a = azimuth * DEG2RAD;
  const e = elevation * DEG2RAD;
  return target.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
}

export class Atmosphere {
  /**
   * @param {object} options
   * @param {THREE.Scene} options.scene
   * @param {THREE.WebGLRenderer} options.renderer
   * @param {object} [options.world]  Used only for the map size (shadow depth range).
   * @param {object} [options.quality]  Entry of QUALITY_PRESETS.
   * @param {string} [options.timeOfDay]
   */
  constructor({ scene, renderer, world = null, quality = null, timeOfDay = 'day',cityPanorama=null }) {
    this.scene = scene;
    this.renderer = renderer;
    this.world = world;
    this.sunDirection = new THREE.Vector3(0, 1, 0);
    this.sunColor = new THREE.Color();
    this.ambientColor = new THREE.Color();
    this.fogColor = new THREE.Color();
    this.isNight = false;
    this.timeOfDay = '';
    this.preset = PRESETS.day;
    this.cloudsEnabled = true;
    this.shadowMapSize = 2048;
    this.time = 0;

    if (renderer.toneMapping !== THREE.ACESFilmicToneMapping) renderer.toneMapping = THREE.ACESFilmicToneMapping;
    if (renderer.outputColorSpace !== THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.previousBackground = scene.background;
    scene.background = null;

    // The dome sits on the far plane (Sky sets z = w) and draws after every opaque object with the depth
    // test on, so its 4-octave cloud shader only runs on pixels nothing else covered (early-Z).
    // Moon and stars are transparent and still draw over it. Tokyo and Hollow hide this dome.
    this.sky = new Sky();
    this.sky.name = 'AtmosphereSky';
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 1000;
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.name = 'AtmosphereSun';
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.08;
    const shadowCamera = this.sun.shadow.camera;
    shadowCamera.left = -SHADOW_EXTENT;
    shadowCamera.right = SHADOW_EXTENT;
    shadowCamera.top = SHADOW_EXTENT;
    shadowCamera.bottom = -SHADOW_EXTENT;
    shadowCamera.near = 1;
    shadowCamera.far = SHADOW_DISTANCE * 2;
    shadowCamera.updateProjectionMatrix();
    scene.add(this.sun, this.sun.target);
    if (world?.config?.map === 'pixel') {
      // three's PCF spins its taps by per-pixel screen noise: at art size every penumbra pixel snaps differently and
      // the edge fizzes and crawls. Radius 0 collapses the taps to one hardware-filtered lookup: a clean edge.
      this.sun.shadow.radius = 0;
      // The low dusk key grazes walls and roofs: a deeper normal offset keeps acne stripes off them.
      this.sun.shadow.normalBias = 0.22;
    }

    if (world?.config?.map === 'clay') this.sun.shadow.radius = 2.1;

    this.hemisphere = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    this.hemisphere.name = 'AtmosphereHemisphere';
    scene.add(this.hemisphere);

    // A soft frontal fill from the camera side keeps faces in the shade readable.
    this.fill = null;
    if (world?.config?.map === 'paper' || world?.config?.map === 'clay') {
      this.fill = new THREE.DirectionalLight(0xffffff, 0);
      this.fill.name = 'AtmosphereFill';
      this.fill.castShadow = false;
      scene.add(this.fill, this.fill.target);
    }
    // Paper Vale only: the paper sky replaces the Preetham dome, its stars and its moon (render/PaperSky.js), and the
    // lights crossfade with it when the look changes (paperFade*).
    this.paperSky = null;
    if (world?.config?.map === 'paper') {
      this.paperSky = new PaperSky();
      scene.add(this.paperSky.mesh);
      this.paperEnvironments = new Map();
      this.paperProbeScene = new THREE.Scene();
      this.paperFadeFrom = { sun: new THREE.Color(), hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), fill: new THREE.Color(), fog: new THREE.Color() };
      this.paperFadeTo = { sun: new THREE.Color(), hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), fill: new THREE.Color(), fog: new THREE.Color() };
      this.paperFading = false;
      this.paperSunDir = new THREE.Vector3();
      this.paperMoonDir = new THREE.Vector3();
      this.paperFogDisplay = new THREE.Color();
    }

    this.fog = new THREE.FogExp2(0xffffff, 0.0003);
    scene.fog = this.fog;

    this.stars = this.createStars();
    scene.add(this.stars);
    // Bloodmoon Crimson paints its dome, disc and stars (render/pixel/PixelSky.js); the probe dome stays Preetham for the IBL.
    this.pixelSky = world?.config?.map === 'pixel' ? new PixelSky(this.sky, this.stars) : null;
    this.moon = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, toneMapped: false,
        vertexShader: `
          varying vec2 disc;
          void main() {
            disc = (uv - 0.5) * 3.2;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying vec2 disc;
          void main() {
            float r = length(disc);
            float edge = max(fwidth(r), 0.002);
            float surface = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, r);
            vec3 normal = vec3(disc, sqrt(max(0.0, 1.0 - r*r)));
            float phase = max(dot(normal, normalize(vec3(-0.32, 0.22, 0.92))), 0.0);
            float maria = smoothstep(0.1, 0.8, sin(7.0*disc.x + 1.4*sin(5.0*disc.y)) * cos(6.0*disc.y));
            vec3 face = vec3(0.82, 0.87, 0.95) * (0.16 + 0.84*sqrt(phase)) * (1.0 - 0.17*maria);
            float halo = 0.14 * pow(1.0 - smoothstep(1.0, 1.56, r), 3.0);
            gl_FragColor = vec4(mix(vec3(0.28, 0.38, 0.56), face, surface), surface + (1.0 - surface)*halo);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.moon.name = 'AtmosphereMoon';
    this.moon.frustumCulled = false;
    this.moon.renderOrder = -998;
    scene.add(this.moon);

    // A second dome, never shown, is rendered into small targets to measure the horizon colour
    // (so the haze matches the sky exactly) and to build the reflection/ambient environment.
    this.probeSky = new Sky();
    this.probeSky.scale.setScalar(1000);
    this.probeScene = new THREE.Scene();
    this.probeScene.add(this.probeSky);
    this.probeCamera = new THREE.PerspectiveCamera(16, 1, 1, 2000);
    this.probeTarget = new THREE.WebGLRenderTarget(4, 4 * HORIZON_PROBES, { type: THREE.FloatType, depthBuffer: false });
    this.probeTarget.scissorTest = true;
    this.probePixels = new Float32Array(4 * 4 * 4 * HORIZON_PROBES);
    this.horizonColors = new Map();
    this.environments = new Map();
    // Bake fewer sky texels on Low/Medium. Keep the same probe resolution for
    // this map's lifetime so changing the preset never rebakes cached skies.
    this.probeOptions = { size: quality?.shadowMapSize === 0 ? 64 : quality?.shadowMapSize <= 1024 ? 128 : 256 };
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.environmentTarget = null;
    this.cityPanorama=cityPanorama;

    if (quality) this.setQuality(quality);
    this.setTimeOfDay(timeOfDay);
  }

  createStars() {
    const count = this.world?.lunar ? 6300 : 1500;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    // Fixed pseudo-random sequence so the sky is the same every run.
    let state = 0x2f6e2b1;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    for (let i = 0; i < count; i += 1) {
      const y = random() * 1.05 - 0.05;
      const angle = random() * Math.PI * 2;
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      positions[i * 3] = Math.cos(angle) * ring;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * ring;
      const brightness = 0.35 + 0.65 * Math.pow(random(), 3);
      const warmth = random();
      colors[i * 3] = brightness * (0.85 + 0.15 * warmth);
      colors[i * 3 + 1] = brightness * 0.92;
      colors[i * 3 + 2] = brightness * (1 - 0.18 * warmth);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
      size: this.world?.lunar ? 1.25 : 1.8, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0,
      fog: false, depthWrite: false, toneMapped: false,
    });
    const stars = new THREE.Points(geometry, material);
    stars.name = 'AtmosphereStars';
    stars.frustumCulled = false;
    stars.renderOrder = -999;
    stars.visible = false;
    return stars;
  }

  setQuality(quality) {
    const requested = quality?.shadowMapSize ?? 2048;
    const maxTex = Number(this.renderer?.capabilities?.maxTextureSize) || 0;
    const size = requested > 0 && maxTex > 0 && maxTex <= 4096 ? Math.min(requested, 2048) : requested;
    this.cloudsEnabled = quality?.clouds !== false;
    const shadow = this.sun.shadow;
    this.sun.castShadow = size > 0;
    // Throttle the shadow pass where it is costly: APEX at 1024, and every map's 4096 Ultra map (30 Hz).
    this.shadowInterval=this.world?.apex && size===1024?1/25:size>=4096?1/30:0;
    this.shadowClock=0;shadow.autoUpdate=size>0&&!this.shadowInterval;
    shadow.needsUpdate=size>0;
    if (size > 0 && (shadow.mapSize.x !== size || !this.shadowMapSize)) {
      shadow.mapSize.set(size, size);
      shadow.map?.dispose();
      shadow.map = null;
    } else if (size === 0 && shadow.map) {
      shadow.map.dispose();
      shadow.map = null;
    }
    this.shadowMapSize = size;
    this.applyClouds();
  }

  applyClouds() {
    const uniforms = this.sky.material.uniforms;
    if(this.world?.apex)uniforms.cloudScale.value=.00065;
    uniforms.cloudCoverage.value = this.cloudsEnabled && !this.world?.apex ? this.preset.clouds : 0;
    uniforms.cloudDensity.value = this.preset.cloudDensity;
  }

  setTimeOfDay(name, force = false) {
    if (this.world?.lunar) name = 'day';
    const key = ['paper', 'pixel', 'clay'].includes(this.world?.config?.map) ? paperLookKey(name) : PRESETS[name] ? name : 'day';
    // Same preset again (boot, every settings apply): skip the rebuild and its horizon read-backs (GPU stalls).
    if (!force && key === this.timeOfDay) return;
    const preset = resolveAtmospherePreset(key, this.world?.config?.map);
    if (this.paperSky) this.snapshotPaperLights();
    this.timeOfDay = key;
    this.preset = preset;
    this.isNight = preset.moon;

    directionFrom(preset.azimuth, preset.lightElevation, this.sunDirection);
    for (const sky of [this.sky, this.probeSky]) {
      const uniforms = sky.material.uniforms;
      uniforms.turbidity.value = preset.turbidity;
      uniforms.rayleigh.value = preset.rayleigh;
      uniforms.mieCoefficient.value = preset.mie;
      uniforms.mieDirectionalG.value = preset.mieG;
      // The sky's own sun can sit below the horizon (night) while the light comes from the moon.
      directionFrom(preset.moon ? preset.azimuth + 180 : preset.azimuth, preset.skyElevation, uniforms.sunPosition.value);
    }
    this.sky.material.uniforms.showSunDisc.value = preset.moon || preset.sunDisc === false ? 0 : 1;
    this.probeSky.material.uniforms.showSunDisc.value = 0;
    this.probeSky.material.uniforms.cloudCoverage.value = 0;
    this.applyClouds();

    this.renderer.toneMappingExposure = preset.exposure;
    this.sunColor.setHex(preset.sun);
    this.sun.color.copy(this.sunColor);
    this.sun.intensity = preset.sunIntensity;
    this.hemisphere.color.setHex(preset.hemiSky);
    this.hemisphere.groundColor.setHex(preset.hemiGround);
    this.hemisphere.intensity = preset.hemiIntensity;
    this.ambientColor.setHex(preset.hemiSky).multiplyScalar(preset.hemiIntensity * 0.5);

    this.stars.material.opacity = preset.stars;
    this.stars.visible = preset.stars > 0.01;
    this.moon.visible = preset.moon;

    if (this.pixelSky) {
      this.moon.visible = false; // the painted dome draws its own
      this.fogColor.copy(this.pixelSky.setLook(key, preset)); // the haze is a palette tone too: no read-back
    } else if (this.world?.lunar || this.world?.config?.map === 'clay') {
      this.sky.visible = false;
      this.moon.visible = false;
    } else if (!this.paperSky && preset.fogColor === undefined && !['hollow', 'tokyo'].includes(this.world?.config?.map)) {
      this.measureHorizon();
    }
    if (preset.fogColor !== undefined) this.fogColor.setHex(preset.fogColor); // an art-directed haze, not the sky's
    this.fog.color.copy(this.fogColor);
    this.fog.density = preset.fogDensity;
    if (this.fill) {
      this.fill.color.setHex(preset.fill ?? preset.sun);
      this.fill.intensity = preset.fillIntensity ?? 0;
    }
    if (this.world?.config.map === 'tokyo') {
      this.sky.visible=false;
      this.scene.background=new THREE.Color(0x030816);
      this.fog.color.setHex(0x172139); this.fog.density=.0011;
      this.fogColor.copy(this.fog.color);
      this.hemisphere.intensity=1.45; this.sun.intensity=1.1;
      this.stars.visible=false;
    }
    if (this.world?.config.map === 'hollow') {
      this.sky.visible=false;
      this.moon.visible=false;
      this.fog.color.setHex(preset.moon ? 0x15222d : 0x6f939f);
      this.scene.background=this.fog.color.clone();
      this.fogColor.copy(this.fog.color);
      this.fog.density=preset.moon ? .0030 : .0064;
      this.sun.color.setHex(preset.moon ? 0xaacae0 : 0xadcddc);
      this.hollowSunIntensity=preset.moon ? .98 : 2.4;
      this.sun.intensity=this.hollowSunIntensity;
      this.hemisphere.color.setHex(preset.moon ? 0x8ea8c2 : 0xa2c2cc);
      this.hemisphere.groundColor.setHex(preset.moon ? 0x33414c : 0x34454a);
      this.hollowHemiIntensity=preset.moon ? 1.12 : 1.2;
      this.hemisphere.intensity=this.hollowHemiIntensity;
      this.stars.visible=false;
    }
    if (this.world?.bridge) {
      // A little extra leaf-green bounce; the presets already carry the haze.
      this.sun.color.lerp(scratchSunBlend, preset.moon ? 0 : 0.22);
      this.hemisphere.groundColor.setHex(0x3c4327);
      this.hemisphere.intensity *= 0.86;
    }
    if (this.paperSky) this.applyPaperLook(key, preset);
    this.buildEnvironment();
  }

  /** Paper Vale: remember where the lights are now, so a new look can fade in from there. */
  snapshotPaperLights() {
    const from = this.paperFadeFrom;
    from.exposure = this.renderer.toneMappingExposure;
    from.sun.copy(this.sun.color);
    from.sunIntensity = this.sun.intensity;
    from.hemiSky.copy(this.hemisphere.color);
    from.hemiGround.copy(this.hemisphere.groundColor);
    from.hemiIntensity = this.hemisphere.intensity;
    from.fill.copy(this.fill.color);
    from.fillIntensity = this.fill.intensity;
    from.fog.copy(this.fog.color);
    from.fogDensity = this.fog.density;
    from.env = this.scene.environmentIntensity ?? 1;
  }

  /** Paper Vale: hide the shared sky, point the paper sky at the new look and start the ~0.6 s crossfade. */
  applyPaperLook(key, preset) {
    this.sky.visible = false;
    this.stars.visible = false;
    this.moon.visible = false;
    const night = PAPER_OVERRIDES.night;
    if (preset.moon) directionFrom(PAPER_SET_SUN.azimuth, PAPER_SET_SUN.elevation, this.paperSunDir);
    else directionFrom(preset.azimuth, preset.skyElevation, this.paperSunDir);
    directionFrom(night.azimuth, night.skyElevation, this.paperMoonDir);
    displayFogColor(this.fogColor, preset.exposure, this.paperFogDisplay);
    const instant = !this.paperSky.shown;
    this.paperSky.setLook(key, { fogDisplay: this.paperFogDisplay, sunDir: this.paperSunDir, moonDir: this.paperMoonDir, instant });
    const to = this.paperFadeTo;
    to.exposure = preset.exposure;
    to.sun.copy(this.sun.color);
    to.sunIntensity = this.sun.intensity;
    to.hemiSky.copy(this.hemisphere.color);
    to.hemiGround.copy(this.hemisphere.groundColor);
    to.hemiIntensity = this.hemisphere.intensity;
    to.fill.copy(this.fill.color);
    to.fillIntensity = this.fill.intensity;
    to.fog.copy(this.fog.color);
    to.fogDensity = this.fog.density;
    to.env = preset.envIntensity;
    this.paperFading = !instant;
    if (this.paperFading) this.blendPaperLights(0);
  }

  /** Paper Vale: lights, haze and exposure at crossfade weight k (0 = the old look, 1 = the new one). */
  blendPaperLights(k) {
    const from = this.paperFadeFrom;
    const to = this.paperFadeTo;
    this.renderer.toneMappingExposure = lerpNumber(from.exposure, to.exposure, k);
    this.sun.color.copy(from.sun).lerp(to.sun, k);
    this.sun.intensity = lerpNumber(from.sunIntensity, to.sunIntensity, k);
    this.hemisphere.color.copy(from.hemiSky).lerp(to.hemiSky, k);
    this.hemisphere.groundColor.copy(from.hemiGround).lerp(to.hemiGround, k);
    this.hemisphere.intensity = lerpNumber(from.hemiIntensity, to.hemiIntensity, k);
    this.fill.color.copy(from.fill).lerp(to.fill, k);
    this.fill.intensity = lerpNumber(from.fillIntensity, to.fillIntensity, k);
    this.fog.color.copy(from.fog).lerp(to.fog, k);
    this.fog.density = lerpNumber(from.fogDensity, to.fogDensity, k);
    if (this.scene.environment) this.scene.environmentIntensity = lerpNumber(from.env, to.env, k);
  }

  /** Average sky colour just above the horizon, ignoring the glare around the sun. */
  measureHorizon() {
    // The probe excludes clouds, so each hour has a fixed haze for this map.
    const cached = this.horizonColors.get(this.timeOfDay);
    if (cached) return this.fogColor.copy(cached);
    const preset = this.preset;
    const floor = scratchFloorColor.setHex(preset.fogFloor);
    const renderer = this.renderer;
    const previousTarget = renderer.getRenderTarget();
    const samples = [];
    try {
      for (let k = 0; k < HORIZON_PROBES; k += 1) {
        const azimuth = (k / HORIZON_PROBES) * 360 + 11;
        directionFrom(azimuth, 2.5, scratchFocus);
        this.probeCamera.position.set(0, 0, 0);
        this.probeCamera.lookAt(scratchFocus);
        // Pack directions into one strip, synchronizing the GPU only once.
        this.probeTarget.viewport.set(0, k * 4, 4, 4);
        this.probeTarget.scissor.copy(this.probeTarget.viewport);
        renderer.setRenderTarget(this.probeTarget);
        renderer.render(this.probeScene, this.probeCamera);
      }
      renderer.readRenderTargetPixels(this.probeTarget, 0, 0, 4, 4 * HORIZON_PROBES, this.probePixels);
      for (let k = 0; k < HORIZON_PROBES; k += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let i = k * 16; i < (k + 1) * 16; i += 1) {
          r += this.probePixels[i * 4];
          g += this.probePixels[i * 4 + 1];
          b += this.probePixels[i * 4 + 2];
        }
        if (Number.isFinite(r + g + b)) samples.push({ r: r / 16, g: g / 16, b: b / 16, sum: r + g + b });
      }
    } catch {
      samples.length = 0;
    }
    renderer.setRenderTarget(previousTarget);

    if (samples.length >= 4) {
      // Drop the two brightest directions (toward the sun) so the haze takes the calmer sky colour.
      samples.sort((a, b) => a.sum - b.sum);
      const kept = samples.slice(0, samples.length - 2);
      let r = 0;
      let g = 0;
      let b = 0;
      for (const sample of kept) {
        r += sample.r;
        g += sample.g;
        b += sample.b;
      }
      this.fogColor.setRGB(r / kept.length, g / kept.length, b / kept.length);
    } else {
      // Reading float targets is unsupported here: fall back to the ambient sky tint.
      this.fogColor.setHex(preset.hemiSky).multiplyScalar(0.9);
    }
    const tint = scratchTintColor.setHex(preset.fogTint);
    this.fogColor.multiply(tint).multiplyScalar(preset.fogGain);
    this.fogColor.r = Math.max(this.fogColor.r, floor.r);
    this.fogColor.g = Math.max(this.fogColor.g, floor.g);
    this.fogColor.b = Math.max(this.fogColor.b, floor.b);
    this.horizonColors.set(this.timeOfDay, this.fogColor.clone());
  }

  /** Prefiltered sky for reflections and ambient light on physically based materials. */
  buildEnvironment() {
    if (this.paperSky) {
      this.buildPaperEnvironment();
      return;
    }
    // Reuse the last two skies for day/night previews. Each target belongs to
    // this map and is released on eviction or teardown.
    const key = this.cityPanorama?.image ? 'panorama' : this.timeOfDay;
    try {
      const cached = this.environments.get(key);
      this.environmentTarget = cached || (key === 'panorama'
        ? this.pmrem.fromEquirectangular(this.cityPanorama)
        : this.pmrem.fromScene(this.probeScene, 0, 1, 2000, this.probeOptions));
      this.environments.delete(key);
      this.environments.set(key, this.environmentTarget);
      if (this.environments.size > 2) {
        const oldest = this.environments.keys().next().value;
        this.environments.get(oldest).dispose();
        this.environments.delete(oldest);
      }
      this.scene.environment = this.environmentTarget.texture;
      this.baseEnvIntensity = this.cityPanorama ? 1.75 : this.preset.envIntensity * (this.world?.config.map === 'hollow' ? .46 : this.world?.bridge ? .48 : 1);
      this.scene.environmentIntensity = this.baseEnvIntensity;
    } catch {
      this.environmentTarget = null;
      this.scene.environment = null;
    }
  }

  /** Bake a paper sky without changing the lighting on the active scene. The
   * garage can prepare the other hours independently, one per idle turn. */
  paperEnvironment(key) {
    const cached = this.paperEnvironments.get(key);
    if (cached) return cached;
    const preset = resolveAtmospherePreset(key, 'paper');
    const sun = preset.moon ? PAPER_SET_SUN : preset;
    const sunDir = directionFrom(sun.azimuth, preset.moon ? sun.elevation : sun.skyElevation, new THREE.Vector3());
    const fogDisplay = new THREE.Color();
    displayFogColor(new THREE.Color(preset.fogColor), preset.exposure, fogDisplay);
    try {
      const probe = this.paperSky.probeFor(key, { fogDisplay, sunDir, moonDir: this.paperMoonDir });
      this.paperProbeScene.add(probe);
      const target = this.pmrem.fromScene(this.paperProbeScene, 0, 1, 2000, this.probeOptions);
      this.paperEnvironments.set(key, target);
      return target;
    } catch {
      return null;
    }
  }

  buildPaperEnvironment() {
    const target = this.paperEnvironment(this.timeOfDay);
    this.environmentTarget = target;
    this.scene.environment = target ? target.texture : null;
    this.baseEnvIntensity = this.preset.envIntensity;
    if (!this.paperFading) this.scene.environmentIntensity = this.baseEnvIntensity;
  }

  /** Smoothly attenuates sky/moonlight inside deep enclosed caves (0 = open sky, 1 = pitch-dark bore). */
  setCaveDimming(amount = 0) {
    const k = Math.max(0, Math.min(1, amount));
    if (this.hollowSunIntensity !== undefined) {
      this.sun.intensity = this.hollowSunIntensity * (1 - k * 0.96);
    }
    if (this.hollowHemiIntensity !== undefined) {
      this.hemisphere.intensity = this.hollowHemiIntensity * (1 - k * 0.94);
    }
    if (this.baseEnvIntensity !== undefined && this.scene.environment) {
      this.scene.environmentIntensity = this.baseEnvIntensity * (1 - k * 0.92);
    }
    // Fogged surfaces would otherwise glow in the open-air fog colour inside the unfogged black rock.
    this.fog.color.copy(this.fogColor).multiplyScalar(1 - k * 0.95);
  }

  /**
   * @param {number} dt
   * @param {THREE.Camera} camera
   * @param {THREE.Vector3} [focusPosition]  Where shadows should be sharpest (the car). Defaults to the camera.
   */
  update(dt, camera, focusPosition = null, realDt = dt) {
    this.time += dt;
    if (this.paperSky) {
      this.paperSky.update(camera, realDt);
      if (this.paperFading) {
        this.blendPaperLights(this.paperSky.blend);
        if (this.paperSky.settled) this.paperFading = false;
      }
    }
    this.sky.material.uniforms.time.value = this.time;

    const far = camera.far || 6000;
    this.sky.position.copy(camera.position);
    this.sky.scale.setScalar(far);
    if (this.stars.visible) {
      this.stars.position.copy(camera.position);
      this.stars.scale.setScalar(far * 0.82);
    }
    if (this.moon.visible) {
      const distance = far * 0.8;
      this.moon.position.copy(camera.position).addScaledVector(this.sunDirection, distance);
      this.moon.scale.setScalar(distance * 0.022);
      this.moon.lookAt(camera.position);
    }

    // Centre the shadow frustum on the focus, moving it in whole shadow texels so edges do not crawl.
    const focus = scratchFocus.copy(focusPosition || camera.position);
    if (this.sun.castShadow) {
      scratchRight.crossVectors(worldUp, this.sunDirection).normalize();
      scratchUp.crossVectors(this.sunDirection, scratchRight);
      const texel = (SHADOW_EXTENT * 2) / this.shadowMapSize;
      const alongRight = focus.dot(scratchRight);
      const alongUp = focus.dot(scratchUp);
      focus.addScaledVector(scratchRight, Math.round(alongRight / texel) * texel - alongRight);
      focus.addScaledVector(scratchUp, Math.round(alongUp / texel) * texel - alongUp);
    }
    if(this.shadowInterval && this.sun.castShadow){
      this.shadowClock+=dt;
      if(this.shadowClock>=this.shadowInterval || !dt){
        this.sun.shadow.needsUpdate=true;this.shadowClock=0;
      }
    }
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDirection, SHADOW_DISTANCE);
    this.sun.target.updateMatrixWorld();
    if (this.fill) {
      // From just above and behind the camera, toward the focus.
      const target = focusPosition || camera.position;
      this.fill.target.position.copy(target);
      this.fill.position.copy(camera.position).sub(target).setY(0);
      if (this.fill.position.lengthSq() < 1e-6) this.fill.position.set(0, 0, 1);
      this.fill.position.normalize().multiplyScalar(40).add(target);
      this.fill.position.y += 22;
      this.fill.target.updateMatrixWorld();
    }
  }

  dispose() {
    const scene = this.scene;
    scene.remove(this.sky, this.sun, this.sun.target, this.hemisphere, this.stars, this.moon);
    if (this.fill) scene.remove(this.fill, this.fill.target);
    if (scene.fog === this.fog) scene.fog = null;
    if (this.environmentTarget && scene.environment === this.environmentTarget.texture) scene.environment = null;
    scene.background = this.previousBackground;
    if (this.paperSky) {
      for (const target of this.paperEnvironments.values()) target.dispose();
      this.paperEnvironments.clear();
      this.paperSky.dispose();
      this.paperSky = null;
    }
    for (const target of this.environments.values()) target.dispose();
    this.environments.clear();
    this.environmentTarget = null;
    this.pmrem.dispose();
    this.probeTarget.dispose();
    this.sun.shadow.map?.dispose();
    for (const object of [this.sky, this.probeSky, this.stars, this.moon]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
}

export const ATMOSPHERE_PRESETS = PRESETS;
