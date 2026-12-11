// Picsell's palettes, one per look, after pixelcore's palette rules (github.com/xikhar/pixelcore, MIT; ideas only):
// every material is a ramp of 3-7 steps from dark to light, darks drift cool (toward one shared violet near-black) and
// lights drift warm, and the whole frame is snapped to the look's palette by Oklab nearest (PixelPass). The common
// ramps also cover the primary hues so the player's car keeps its paint; each look adds the ramps its own light makes
// (its sky, and at night the moonlit tones). Glows are entries too: ACES pales and darkens a lamp, so the lantern and
// signal ramps hold the colours tone-mapped windows, lanterns and tail lights come out as, not the raw emissives.
// The Oklab math below mirrors PixelPass's GLSL (tests/pixel.test.mjs checks it); keep the two in step.

const COMMON = Object.freeze({
  ink: [0x0c0a14, 0x1a1426, 0x2b2238],
  foliage: [0x1e3a2c, 0x2e5a34, 0x3f7a3a, 0x5e9a3e, 0x8cbc4a, 0xc4dc6a],
  bark: [0x3a2420, 0x5e3a2a, 0x8a5a36, 0xb8844a, 0xdcb478],
  stone: [0x2e2e40, 0x4a4a5e, 0x6e6e80, 0x9a98a4, 0xc8c4c4, 0xeceae0, 0xffffff],
  roof: [0x4a1e2a, 0x7a2a30, 0xb03c38, 0xd8644a, 0xf09a6a],
  water: [0x1c2a4e, 0x24427a, 0x2e64a4, 0x4a90c8, 0x7cc0e0, 0xbce8f4],
  dirt: [0x4a3226, 0x6e4c34, 0x9a7048, 0xc49a64, 0xe6c896],
  magic: [0x5a1e5a, 0xa02c8a, 0xe056c0, 0xffa0f0],
  spirit: [0x1e5a6a, 0x2ab0c0, 0x8af0f0],
  lantern: [0x8a4a10, 0xc87c18, 0xe0b440, 0xffd860, 0xfff4b0],
  signal: [0xb4141c, 0xf03a2a, 0xff7a48], // tail and brake lights, embers
});

// Per look, the ramps only its light makes.
const LOOK_RAMPS = Object.freeze({
  day: { sky: [0x3c72c8, 0x5c8ed8, 0x86b0e8, 0xaccdf0, 0xd6e8f6], haze: [0x4e7c76, 0x7aa4a0, 0xa6c8c8] },
  sunset: {
    glow: [0x4a2a4e, 0x8a3a5a, 0xd0605a, 0xf0946a, 0xffc890],
    dusk: [0x1c1a34, 0x262c4a, 0x384464, 0x566488, 0x8a8ab4],
  },
  night: {
    sky: [0x0e0e22, 0x1a1c40, 0x262e60, 0x36427e, 0x4e5ca0, 0x7080c0, 0x9eaadc],
    moonleaf: [0x0e2c30, 0x124438, 0x1c5e48, 0x36805e],
  },
});

/** Up to this many entries per look (PixelPass's uniform arrays). */
export const PALETTE_MAX = 64;

/** Each look's palette as [{ hex, ramp }], ramp an index shared by the steps of one ramp. */
export const PIXEL_PALETTES = Object.freeze(Object.fromEntries(Object.entries(LOOK_RAMPS).map(([look, own]) => {
  const ramps = [...Object.values(COMMON), ...Object.values(own)];
  const entries = ramps.flatMap((ramp, index) => ramp.map((hex) => Object.freeze({ hex, ramp: index })));
  return [look, Object.freeze(entries)];
})));

/** The ramps by name (tests check they run dark to light). */
export const PIXEL_RAMPS = Object.freeze({ ...COMMON,
  ...Object.fromEntries(Object.entries(LOOK_RAMPS).flatMap(([look, own]) => Object.entries(own).map(([name, ramp]) => [`${look}.${name}`, ramp]))) });

/** A look's palette, any time-of-day name (dawn shows the dusk look). */
export function paletteFor(name) {
  return PIXEL_PALETTES[name === 'night' ? 'night' : name === 'sunset' || name === 'dawn' ? 'sunset' : 'day'];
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

/** The palette entry nearest an sRGB hex in Oklab (what PixelPass picks before any seam dither). */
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
