import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PALETTE_MAX, hexToOklab, paletteFor } from './palettes.js';

// Picsell's pixel-art frame (pixelcore's rules for the final image): the scene renders at about 270 rows into a small
// target, which is tone-mapped like the screen would be and snapped to the look's palette by Oklab nearest, still at
// that size; a last pass shows each art pixel as an exact k x k block (whole-number scale, never a fraction). A 4x4
// ordered dither runs only at the seam between two steps of one ramp, so gradients step cleanly and no unrelated hue
// is ever mixed in. Every per-pixel cost except the final block copy runs on the small target.

const TARGET_ROWS = 270;
const SEAM = 0.12; // half-width of the seam dither band (0 = hard steps)
// Palette LUT: per cell of display sRGB, the 8 entries nearest its centre (two RGBA texels). The shader measures the
// exact Oklab distance to just those 8, which matched a full 64-entry search on 400k random colours per look.
const LUT_SIZE = 32;
const LUT_PICKS = 8;
const luts = new WeakMap(); // palette -> Uint8Array

/** Screen pixels per art pixel for a drawing buffer this many pixels high. */
export function pixelScale(bufferHeight) {
  return Math.max(2, Math.round(bufferHeight / TARGET_ROWS));
}

/** Per LUT cell (r fastest, then g, then b), the indices of the 8 palette entries nearest the cell's centre. */
export function buildPaletteLut(palette, size = LUT_SIZE) {
  const n = palette.length;
  const lab = new Float64Array(n * 3);
  palette.forEach((entry, i) => lab.set(hexToOklab(entry.hex), i * 3));
  const centre = Array.from({ length: size }, (_, i) => Math.round(((i + 0.5) / size) * 255));
  const out = new Uint8Array(size ** 3 * LUT_PICKS);
  const dist = new Float64Array(LUT_PICKS);
  let o = 0;
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const c = hexToOklab((centre[r] << 16) | (centre[g] << 8) | centre[b]);
        dist.fill(Infinity);
        // Insertion into the cell's sorted picks, written straight into the output.
        for (let i = 0, j = 0; i < n; i += 1, j += 3) {
          const x = lab[j] - c[0], y = lab[j + 1] - c[1], z = lab[j + 2] - c[2];
          const d = x * x + y * y + z * z;
          let s = LUT_PICKS - 1;
          if (d >= dist[s]) continue;
          for (; s > 0 && d < dist[s - 1]; s -= 1) { dist[s] = dist[s - 1]; out[o + s] = out[o + s - 1]; }
          dist[s] = d;
          out[o + s] = i;
        }
        o += LUT_PICKS;
      }
    }
  }
  return out;
}

const lutFor = (palette) => luts.get(palette) || luts.set(palette, buildPaletteLut(palette)).get(palette);

const snapShader = /* glsl */ `
#include <tonemapping_pars_fragment>
uniform sampler2D tScene;
uniform highp sampler3D tLut;
uniform vec4 uLab[${PALETTE_MAX}]; // Oklab, ramp in w
uniform vec3 uRgb[${PALETTE_MAX}];
uniform float uSeam;

vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 oklab(vec3 c) {
  vec3 lms = vec3(
    0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b,
    0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b,
    0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
  lms = pow(max(lms, vec3(0.0)), vec3(1.0 / 3.0));
  return vec3(
    0.2104542553 * lms.x + 0.7936177850 * lms.y - 0.0040720468 * lms.z,
    1.9779984951 * lms.x - 2.4285922050 * lms.y + 0.4505937099 * lms.z,
    0.0259040371 * lms.x + 0.7827717662 * lms.y - 0.8086757660 * lms.z);
}
float bayer4(ivec2 p) {
  int i = (p.x & 3) + 4 * (p.y & 3);
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i]) + 0.5) / 16.0;
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  // shortcut: ACES like every map (Game.js, Atmosphere.js); follow renderer.toneMapping if another operator is used.
  vec3 srgb = clamp(sRGBTransferOETF(vec4(ACESFilmicToneMapping(texelFetch(tScene, texel, 0).rgb), 1.0)).rgb, 0.0, 1.0);
  ivec3 cell = ivec3(min(srgb * ${LUT_SIZE}.0, vec3(${LUT_SIZE - 1}.0))) * ivec3(2, 1, 1);
  ivec4 a = ivec4(texelFetch(tLut, cell, 0) * 255.0 + 0.5);
  ivec4 b = ivec4(texelFetch(tLut, cell + ivec3(1, 0, 0), 0) * 255.0 + 0.5);
  int cand[8] = int[8](a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w);
  vec3 lab = oklab(toLinear(srgb));
  int first = 0, second = 0;
  float d1 = 1e9, d2 = 1e9;
  for (int k = 0; k < 8; k++) {
    int i = cand[k];
    vec3 e = uLab[i].xyz - lab;
    float d = dot(e, e);
    if (d < d1) { d2 = d1; second = first; d1 = d; first = i; }
    else if (d < d2) { d2 = d; second = i; }
  }
  // Seam dither: only between two steps of the same ramp, only near the midpoint between them.
  float t = sqrt(d1) / max(sqrt(d1) + sqrt(d2), 1e-6);
  bool seam = uSeam > 0.0 && uLab[first].w == uLab[second].w && t > 0.5 - uSeam;
  int pick = seam && bayer4(texel) < (t - (0.5 - uSeam)) / (2.0 * uSeam) ? second : first;
  gl_FragColor = vec4(uRgb[pick], 1.0);
}`;

export class PixelPass {
  /** @param {THREE.WebGLRenderer} renderer */
  constructor(renderer) {
    this.renderer = renderer;
    this.size = new THREE.Vector2();
    this.scale = pixelScale(renderer.getDrawingBufferSize(this.size).y);
    // Half float keeps the sky and the lamps above 1.0 for the tone mapping done here; nearest, no MSAA: it is the art.
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true,
    });
    // The snapped frame, as the palette's own sRGB bytes (no colour conversion on the way to the screen).
    this.art = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
    });
    this.lut = new THREE.Data3DTexture(null, LUT_SIZE * 2, LUT_SIZE, LUT_SIZE);
    this.lut.minFilter = this.lut.magFilter = THREE.NearestFilter;
    this.snap = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.target.texture },
        tLut: { value: this.lut },
        uLab: { value: Array.from({ length: PALETTE_MAX }, () => new THREE.Vector4()) },
        uRgb: { value: Array.from({ length: PALETTE_MAX }, () => new THREE.Vector3()) },
        uSeam: { value: SEAM },
      },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: snapShader,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.blit = new THREE.ShaderMaterial({
      uniforms: { tArt: { value: this.art.texture }, uScale: { value: this.scale } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D tArt; uniform int uScale; void main() { gl_FragColor = texelFetch(tArt, ivec2(gl_FragCoord.xy) / uScale, 0); }',
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.snap);
    // ~50 ms a look on a desktop CPU: build all three while the map loads, so the in-race look switch never hitches.
    for (const look of ['day', 'sunset', 'night']) lutFor(paletteFor(look));
    this.look = null;
    this.setLook('day');
  }

  /** Load a look's palette ('day' | 'sunset' | 'night'; dawn shows as dusk). */
  setLook(name) {
    const palette = paletteFor(name);
    if (palette === this.look) return;
    this.look = palette;
    const u = this.snap.uniforms;
    palette.forEach((entry, i) => {
      const [L, a, b] = hexToOklab(entry.hex);
      u.uLab.value[i].set(L, a, b, entry.ramp);
      u.uRgb.value[i].set(((entry.hex >> 16) & 255) / 255, ((entry.hex >> 8) & 255) / 255, (entry.hex & 255) / 255);
    });
    this.lut.image.data = lutFor(palette);
    this.lut.needsUpdate = true;
  }

  /** Draw the scene as pixel art into the current render target, normally the screen (call instead of renderer.render). */
  render(scene, camera) {
    const renderer = this.renderer;
    const size = renderer.getDrawingBufferSize(this.size);
    const k = (this.scale = pixelScale(size.y));
    // The screen shows size/k art pixels; the target rounds up and the frustum grows to match, so art pixels stay square.
    const fullW = size.x / k;
    const fullH = size.y / k;
    const w = Math.max(1, Math.ceil(fullW));
    const h = Math.max(1, Math.ceil(fullH));
    if (this.target.width !== w || this.target.height !== h) {
      this.target.setSize(w, h);
      this.art.setSize(w, h);
    }
    this.blit.uniforms.uScale.value = k;
    const prior = renderer.getRenderTarget();
    const autoReset = renderer.info.autoReset;
    const offset = camera.isPerspectiveCamera && !camera.view?.enabled;
    const aspect = camera.aspect;
    // Several draws: keep renderer.info counting the scene too (the debug panel reads it), like LiveBloom.
    if (autoReset) renderer.info.reset();
    renderer.info.autoReset = false;
    try {
      // Screen rows run bottom-up from texel 0, so the padding is the target's right column and top row.
      if (offset) camera.setViewOffset(fullW, fullH, 0, fullH - h, w, h);
      renderer.setRenderTarget(this.target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(this.art);
      this.quad.material = this.snap;
      this.quad.render(renderer);
      renderer.setRenderTarget(prior);
      this.quad.material = this.blit;
      this.quad.render(renderer);
    } finally {
      renderer.info.autoReset = autoReset;
      if (offset) {
        camera.aspect = aspect; // setViewOffset set it from the buffer size
        camera.clearViewOffset();
      }
    }
  }

  dispose() {
    this.target.dispose();
    this.art.dispose();
    this.lut.dispose();
    this.snap.dispose();
    this.blit.dispose();
    this.quad.dispose();
  }
}
