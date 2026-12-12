// Bloodmoon Crimson's palettes, one per look, after pixelcore's palette rules (github.com/xikhar/pixelcore, MIT; ideas only):
// every material is a ramp of 3-7 steps from dark to light, darks drift cool (toward one shared violet near-black) and
// lights drift warm, and the whole frame is snapped to the look's palette by Oklab nearest (PixelPass). The common
// ramps keep each material's own hue in every look and cover the primary hues so the player's car keeps its paint.
// Each look adds the colours its own light makes, as the reference pieces do (docs/picsell.md): grass and stone lit by
// that light and shaded by its sky (noon: yellow-green and warm grey over teal and slate; dusk: gold and peach over
// violet; night: moonlit teal and lavender over navy), its sky and its clouds. Glows are entries too: ACES pales and
// darkens a lamp, so the lantern and signal ramps hold the colours tone-mapped windows, lanterns and tail lights come
// out as, not the raw emissives.
// The Oklab math below mirrors PixelPass's GLSL (tests/pixel.test.mjs checks it); keep the two in step.

const COMMON = Object.freeze({
  ink: [0x0c0a14, 0x1a1426, 0x2b2238],
  bark: [0x3a2420, 0x5e3a2a, 0x8a5a36, 0xb8844a, 0xdcb478],
  roof: [0x4a1e2a, 0x7a2a30, 0xb03c38, 0xd8644a, 0xf09a6a],
  water: [0x1c2a4e, 0x24427a, 0x2e64a4, 0x4a90c8, 0x7cc0e0, 0xbce8f4],
  dirt: [0x4a3226, 0x6e4c34, 0x9a7048, 0xc49a64, 0xe6c896],
  magic: [0x5a1e5a, 0xa02c8a, 0xe056c0, 0xffa0f0],
  spirit: [0x1e5a6a, 0x2ab0c0, 0x8af0f0],
  lantern: [0x8a4a10, 0xc87c18, 0xe0b440, 0xffd860, 0xfff4b0],
  signal: [0xb4141c, 0xf03a2a, 0xff7a48], // tail and brake lights, embers
});

// Per look, the ramps only its light makes (PixelSky paints the sky from them: see SKY_TONES there).
const LOOK_RAMPS = Object.freeze({
  day: {
    foliage: [0x163432, 0x23503a, 0x3a7438, 0x5e9a3e, 0x8cbc4a, 0xc8e070],
    stone: [0x2c2e46, 0x484a64, 0x6c6e84, 0x9a98a2, 0xc8c2bc, 0xeae6e0, 0xffffff],
    sky: [0x3462b8, 0x4878cc, 0x6494dc, 0x86b2e8, 0xaccef0, 0xd2e6f6],
    cloud: [0x98a4d0, 0xc4d0ec],
    haze: [0x5c7a98, 0x88a2bc, 0xb4c8dc],
  },
  sunset: {
    foliage: [0x1c1e36, 0x2a3a3c, 0x3c5634, 0x667a30, 0x9c9a3a],
    stone: [0x463a5e, 0x6c5474, 0x9a7080, 0xc8948a, 0xecbe9e, 0xfff0e2],
    earth: [0x6a3a34, 0xa05a3c, 0xd08a58],
    sky: [0x2a2a52, 0x4a3a6e, 0x7a4a78, 0xb45e74, 0xe48a6e, 0xffc48a],
    cloud: [0x5a3a66, 0xc06a6a],
  },
  night: {
    foliage: [0x0a1a22, 0x0e2c30, 0x144238, 0x1e5a48, 0x347a5c],
    stone: [0x161a34, 0x242e4e, 0x36446a, 0x4e5c88, 0x7078ac, 0x9ca2d4, 0xeef0fa],
    cloud: [0x2c3658, 0x46527a, 0x8a88c0, 0xc4b8ec],
  },
});

/** Up to this many entries per look (PixelPass's uniform arrays). */
export const PALETTE_MAX = 64;

/** Alpha a light source writes into PixelPass's frame (it glows from the low threshold); additive light adds 1. */
export const EMISSIVE_ALPHA = 4;

/** Each look's palette as [{ hex, ramp }], ramp an index shared by the steps of one ramp. */
export const PIXEL_PALETTES = Object.freeze(Object.fromEntries(Object.entries(LOOK_RAMPS).map(([look, own]) => {
  const ramps = [...Object.values(COMMON), ...Object.values(own)];
  const entries = ramps.flatMap((ramp, index) => ramp.map((hex) => Object.freeze({ hex, ramp: index })));
  return [look, Object.freeze(entries)];
})));

/** The ramps by name (tests check they run dark to light). */
export const PIXEL_RAMPS = Object.freeze({ ...COMMON,
  ...Object.fromEntries(Object.entries(LOOK_RAMPS).flatMap(([look, own]) => Object.entries(own).map(([name, ramp]) => [`${look}.${name}`, ramp]))) });

/** A look's key: any time-of-day name (dawn shows the dusk look). */
export const lookKey = (name) => (name === 'night' ? 'night' : name === 'sunset' || name === 'dawn' ? 'sunset' : 'day');

/** A look's palette, any time-of-day name. */
export function paletteFor(name) {
  return PIXEL_PALETTES[lookKey(name)];
}

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** sRGB hex → Oklab [L, a, b] (Björn Ottosson's matrices, as in the shader). */
export function hexToOklab(hex) {
  const r = toLinear(((hex >> 16) & 255) / 255);
  const g = toLinear(((hex >> 8) & 255) / 255);
  const b = toLinear((hex & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** The palette entry nearest an sRGB hex in Oklab (what PixelPass picks). */
export function nearestEntry(hex, palette) {
  const [L, A, B] = hexToOklab(hex);
  let best = palette[0];
  let bestD = Infinity;
  for (const entry of palette) {
    const [l, a, b] = hexToOklab(entry.hex);
    const d = (L - l) ** 2 + (A - a) ** 2 + (B - b) ** 2;
    if (d < bestD) { bestD = d; best = entry; }
  }
  return best;
}

// three's ACES filmic (tonemapping_pars_fragment), inverted: the linear scene colour that PixelPass's tone map turns
// into a given sRGB hex at an exposure. The painted sky and the haze use it so they land on their palette entries.
const ACES_IN_INV = [[1.76474, -0.67578, -0.08896], [-0.14703, 1.16025, -0.01322], [-0.03634, -0.16244, 1.19877]];
const ACES_OUT_INV = [[0.64304, 0.31119, 0.04578], [0.05927, 0.93144, 0.00929], [0.00596, 0.06393, 0.93012]];
const unfit = (y) => { // the root of RRTAndODTFit(v) = y
  const a = 1 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, c = -(0.000090537 + 0.238081 * y);
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
};
/** sRGB hex → [r, g, b] in linear scene units that ACES at `exposure` displays as that hex (in-gamut hexes). */
export function sceneColor(hex, exposure) {
  const lin = [16, 8, 0].map((s) => toLinear(((hex >> s) & 255) / 255));
  const fit = ACES_OUT_INV.map((row) => unfit(Math.min(0.999, Math.max(0, row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2]))));
  return ACES_IN_INV.map((row) => Math.max(0, row[0] * fit[0] + row[1] * fit[1] + row[2] * fit[2]) * (0.6 / exposure));
}
