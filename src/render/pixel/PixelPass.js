import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PALETTE_MAX, hexToOklab, paletteFor } from './palettes.js';

// Picsell's pixel-art frame (pixelcore's rules for the final image): the scene renders at about 480 rows into a small
// target, which is tone-mapped like the screen would be and snapped to the look's palette by Oklab nearest, still at
// that size; a last pass shows each art pixel as an exact k x k block (whole-number scale, never a fraction). No
// dither: a screen-anchored pattern crawls under a moving camera (pixelcore keeps it at 0-0.06, and 0 off the art's
// own plane), so gradients step in clean flat bands. A join pass then folds lone pixels into their neighbours
// (pixelcore: lone pixels under 1 %), keeping sparks brighter than their surround. Every per-pixel cost except the
// final block copy runs on the small target.
//
// The light is what makes pixel art read as a place (pixelcore's "lit, layered, living"), so before the snap the
// small frame also gets: glow halos from a quarter-size bright pass (the snap turns them into stepped rings around
// lamps, windows and mushrooms), a dark ink edge where a silhouette stands well clear of what is behind it (drawn two
// steps down its own ramp, never a foreign dark), and haze laid in flat depth bands like painted parallax planes.
// Cars are not art: they are hidden from the small frame (their shadows stay) and drawn afterwards at full
// resolution, depth-tested against the world.

const TARGET_ROWS = 480; // small cells: 2x2 screen pixels at 1080p, 3x3 at 1440p
// Palette LUT: per cell of display sRGB, the 8 entries nearest its centre (two RGBA texels). The shader measures the
// exact Oklab distance to just those 8, which matched a full 64-entry search on 400k random colours per look.
const LUT_SIZE = 32;
const LUT_PICKS = 8;
const luts = new WeakMap(); // palette -> Uint8Array
const CAR_LAYER = 7; // unused elsewhere: marks the full-resolution car pass
const GLOW_DOWN = 4; // the bright pass runs at a quarter of the art size
// Per look: glow threshold (scene-linear luminance, before exposure), glow gain, haze strength of the farthest band.
const LOOK_FX = Object.freeze({
  day: Object.freeze({ threshold: 3.5, glow: 0.45, haze: 0.32 }),
  sunset: Object.freeze({ threshold: 1.3, glow: 0.8, haze: 0.38 }),
  night: Object.freeze({ threshold: 0.42, glow: 1.5, haze: 0.28 }),
});
// Hides a car from the small frame but keeps it in the shadow pass (which uses its own depth material).
const HIDDEN = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });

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

const brightShader = /* glsl */ `
#include <packing>
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform float uThreshold;
uniform float uNear;
uniform float uFar;
void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * ${GLOW_DOWN};
  ivec2 last = textureSize(tScene, 0) - 1;
  vec3 sum = vec3(0.0);
  for (int y = 0; y < ${GLOW_DOWN}; y++) for (int x = 0; x < ${GLOW_DOWN}; x++) sum += texelFetch(tScene, min(base + ivec2(x, y), last), 0).rgb;
  vec3 c = sum / ${GLOW_DOWN * GLOW_DOWN}.0;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Nothing within ~20 m glows: the headlights' pool on the road would ring the car with a halo.
  float z = texelFetch(tDepth, min(base + ${GLOW_DOWN / 2}, last), 0).r;
  float near = smoothstep(12.0, 24.0, -perspectiveDepthToViewZ(z, uNear, uFar));
  gl_FragColor = vec4(c * near * max(l - uThreshold, 0.0) / max(l, 1e-4), 1.0);
}`;

const snapShader = /* glsl */ `
#include <tonemapping_pars_fragment>
#include <packing>
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tGlow;
uniform float uGlow;
uniform vec3 uHaze;
uniform float uHazeAmount;
uniform float uNear;
uniform float uFar;
uniform highp sampler3D tLut;
uniform vec4 uLab[${PALETTE_MAX}]; // Oklab, ramp in w
uniform vec3 uRgb[${PALETTE_MAX}];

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
float viewDistance(ivec2 p) {
  float z = texelFetch(tDepth, clamp(p, ivec2(0), textureSize(tDepth, 0) - 1), 0).r;
  return z >= 0.99999 ? 1e6 : -perspectiveDepthToViewZ(z, uNear, uFar);
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec3 colour = texelFetch(tScene, texel, 0).rgb;
  float d = viewDistance(texel);
  bool ink = false;
  if (d < 1e5) {
    // Haze in four flat bands (painted planes, not a smooth ramp); the sky already is the haze.
    float band = floor(clamp((d - 70.0) / 650.0, 0.0, 1.0) * 4.0) / 4.0;
    colour = mix(colour, uHaze, band * uHazeAmount);
    // Ink edge: on an axis, one neighbour on the same surface and the other well behind (background about 1.7x as
    // far). 1/distance is affine across a plane in screen space, so ground and walls at a grazing angle never
    // outline themselves, tufts against their own ground stay clean, and 1-pixel motes and tips (both neighbours
    // behind) keep their colour.
    float inv = 1.0 / d, e = 0.2 * inv;
    float iL = 1.0 / viewDistance(texel - ivec2(1, 0)), iR = 1.0 / viewDistance(texel + ivec2(1, 0));
    float iD = 1.0 / viewDistance(texel - ivec2(0, 1)), iU = 1.0 / viewDistance(texel + ivec2(0, 1));
    // Nothing past 400 m: the far hill rings are flat depth planes, and outlined they read as wire lines in the sky.
    ink = d < 400.0 && ((inv - 0.5 * (iL + iR) > e && min(inv - iL, inv - iR) < e)
       || (inv - 0.5 * (iD + iU) > e && min(inv - iD, inv - iU) < e));
  }
  // Glow: the quarter-size bright pass, spread over about ten art pixels; the snap steps it into rings.
  vec2 g = (vec2(texel) + 0.5) / vec2(textureSize(tScene, 0));
  vec2 gs = 1.5 / vec2(textureSize(tGlow, 0));
  vec3 glow = texture2D(tGlow, g).rgb * 0.25
    + (texture2D(tGlow, g + vec2(gs.x, 0.0)).rgb + texture2D(tGlow, g - vec2(gs.x, 0.0)).rgb
     + texture2D(tGlow, g + vec2(0.0, gs.y)).rgb + texture2D(tGlow, g - vec2(0.0, gs.y)).rgb) * 0.125
    + (texture2D(tGlow, g + gs).rgb + texture2D(tGlow, g - gs).rgb
     + texture2D(tGlow, g + vec2(gs.x, -gs.y)).rgb + texture2D(tGlow, g - vec2(gs.x, -gs.y)).rgb) * 0.0625;
  colour += glow * uGlow;
  // shortcut: ACES like every map (Game.js, Atmosphere.js); follow renderer.toneMapping if another operator is used.
  vec3 srgb = clamp(sRGBTransferOETF(vec4(ACESFilmicToneMapping(colour), 1.0)).rgb, 0.0, 1.0);
  ivec3 cell = ivec3(min(srgb * ${LUT_SIZE}.0, vec3(${LUT_SIZE - 1}.0))) * ivec3(2, 1, 1);
  ivec4 a = ivec4(texelFetch(tLut, cell, 0) * 255.0 + 0.5);
  ivec4 b = ivec4(texelFetch(tLut, cell + ivec3(1, 0, 0), 0) * 255.0 + 0.5);
  int cand[8] = int[8](a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w);
  vec3 lab = oklab(toLinear(srgb));
  int pick = 0;
  float best = 1e9;
  for (int k = 0; k < 8; k++) {
    int i = cand[k];
    vec3 e = uLab[i].xyz - lab;
    float d = dot(e, e);
    if (d < best) { best = d; pick = i; }
  }
  // Ink: two steps down the pixel's own ramp (ramps are stored dark to light, side by side).
  if (ink) for (int s = 0; s < 2; s++) if (pick > 0 && uLab[pick - 1].w == uLab[pick].w) pick--;
  gl_FragColor = vec4(uRgb[pick], 1.0);
}`;

// pixelcore's join: a pixel with no equal 4-neighbour that is not a link of a 45-degree line takes its neighbours'
// colour, unless it is brighter than all of them (stars, fireflies, lamp specks stay).
const joinShader = /* glsl */ `
uniform sampler2D tArt;
const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
bool same(vec3 a, vec3 b) { return all(lessThan(abs(a - b), vec3(0.002))); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tArt, 0) - 1;
  #define AT(x, y) texelFetch(tArt, clamp(p + ivec2(x, y), ivec2(0), hi), 0).rgb
  vec3 c = AT(0, 0), l = AT(-1, 0), r = AT(1, 0), u = AT(0, 1), d = AT(0, -1);
  bool lone = !same(c, l) && !same(c, r) && !same(c, u) && !same(c, d)
    && !(same(c, AT(-1, 1)) && same(c, AT(1, -1))) && !(same(c, AT(1, 1)) && same(c, AT(-1, -1)));
  bool spark = dot(c, Y) > max(max(dot(l, Y), dot(r, Y)), max(dot(u, Y), dot(d, Y))) + 0.1;
  vec3 m = same(l, r) || same(l, u) || same(l, d) ? l : same(r, u) || same(r, d) ? r : same(u, d) ? u
    : ((p.x ^ p.y) & 1) == 1 ? l : r;
  gl_FragColor = vec4(lone && !spark ? m : c, 1.0);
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
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.glow = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.bright = new THREE.ShaderMaterial({
      uniforms: { tScene: { value: this.target.texture }, tDepth: { value: this.target.depthTexture }, uThreshold: { value: 1 },
        uNear: { value: 0.1 }, uFar: { value: 1000 } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: brightShader,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.fx = LOOK_FX.day;
    this.hidden = []; // [object, its material, ...] for the frame being drawn
    // The snapped frame, as the palette's own sRGB bytes (no colour conversion on the way to the screen).
    this.art = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
    });
    this.lut = new THREE.Data3DTexture(null, LUT_SIZE * 2, LUT_SIZE, LUT_SIZE);
    this.lut.minFilter = this.lut.magFilter = THREE.NearestFilter;
    this.snap = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        tGlow: { value: this.glow.texture },
        uGlow: { value: 0 },
        uHaze: { value: new THREE.Color() },
        uHazeAmount: { value: 0 },
        uNear: { value: 0.1 },
        uFar: { value: 1000 },
        tLut: { value: this.lut },
        uLab: { value: Array.from({ length: PALETTE_MAX }, () => new THREE.Vector4()) },
        uRgb: { value: Array.from({ length: PALETTE_MAX }, () => new THREE.Vector3()) },
      },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: snapShader,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.joined = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
    });
    this.join = new THREE.ShaderMaterial({
      uniforms: { tArt: { value: this.art.texture } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: joinShader,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.blit = new THREE.ShaderMaterial({
      uniforms: { tArt: { value: this.joined.texture }, tDepth: { value: this.target.depthTexture }, uScale: { value: this.scale } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      // The world's depth goes to the screen with its colour, so the full-resolution cars are hidden behind it.
      fragmentShader: `uniform sampler2D tArt; uniform sampler2D tDepth; uniform int uScale;
        void main() {
          ivec2 p = ivec2(gl_FragCoord.xy) / uScale;
          gl_FragColor = texelFetch(tArt, p, 0);
          gl_FragDepth = texelFetch(tDepth, p, 0).r;
        }`,
      depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth, toneMapped: false,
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
    this.fx = LOOK_FX[name === 'night' ? 'night' : name === 'sunset' || name === 'dawn' ? 'sunset' : 'day'];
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

  /**
   * Draw the scene as pixel art into the current render target, normally the screen (call instead of renderer.render).
   * `cars`: roots drawn at full resolution over the art instead of in it; `haze`: the fog colour the bands fade to.
   */
  render(scene, camera, cars = [], haze = null) {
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
      this.joined.setSize(w, h);
      this.glow.setSize(Math.ceil(w / GLOW_DOWN), Math.ceil(h / GLOW_DOWN));
    }
    const u = this.snap.uniforms;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uGlow.value = this.fx.glow;
    u.uHazeAmount.value = haze ? this.fx.haze : 0;
    if (haze) u.uHaze.value.copy(haze);
    this.bright.uniforms.uThreshold.value = this.fx.threshold;
    this.bright.uniforms.uNear.value = camera.near;
    this.bright.uniforms.uFar.value = camera.far;
    const hidden = this.hidden;
    hidden.length = 0;
    for (const root of cars) {
      root?.traverseVisible((node) => {
        if (!node.material || !node.layers.test(camera.layers)) return;
        hidden.push(node, node.material);
        node.material = Array.isArray(node.material) ? node.material.map(() => HIDDEN) : HIDDEN;
        node.layers.enable(CAR_LAYER);
      });
    }
    this.blit.uniforms.uScale.value = k;
    const prior = renderer.getRenderTarget();
    const autoReset = renderer.info.autoReset;
    let offset = camera.isPerspectiveCamera && !camera.view?.enabled;
    const aspect = camera.aspect;
    // Several draws: keep renderer.info counting the scene too (the debug panel reads it), like LiveBloom.
    if (autoReset) renderer.info.reset();
    renderer.info.autoReset = false;
    try {
      // Screen rows run bottom-up from texel 0, so the padding is the target's right column and top row.
      if (offset) camera.setViewOffset(fullW, fullH, 0, fullH - h, w, h);
      renderer.setRenderTarget(this.target);
      renderer.render(scene, camera);
      for (let i = 0; i < hidden.length; i += 2) hidden[i].material = hidden[i + 1];
      renderer.setRenderTarget(this.glow);
      this.quad.material = this.bright;
      this.quad.render(renderer);
      renderer.setRenderTarget(this.art);
      this.quad.material = this.snap;
      this.quad.render(renderer);
      renderer.setRenderTarget(this.joined);
      this.quad.material = this.join;
      this.quad.render(renderer);
      renderer.setRenderTarget(prior);
      this.quad.material = this.blit;
      this.quad.render(renderer);
      if (offset) {
        camera.aspect = aspect; // setViewOffset set it from the buffer size
        camera.clearViewOffset();
        offset = false;
      }
      if (hidden.length) this.renderCars(scene, camera);
    } finally {
      for (let i = 0; i < hidden.length; i += 2) {
        hidden[i].material = hidden[i + 1];
        hidden[i].layers.disable(CAR_LAYER);
      }
      hidden.length = 0;
      renderer.info.autoReset = autoReset;
      if (offset) {
        camera.aspect = aspect; // setViewOffset set it from the buffer size
        camera.clearViewOffset();
      }
    }
  }

  /** The cars at full resolution over the art: only the car layer, the world's lights, the shadow map as it stands. */
  renderCars(scene, camera) {
    const renderer = this.renderer;
    const shadows = renderer.shadowMap;
    const { autoClear } = renderer;
    const { autoUpdate, needsUpdate } = shadows;
    const mask = camera.layers.mask;
    for (const child of scene.children) if (child.isLight) child.layers.enable(CAR_LAYER);
    renderer.autoClear = false;
    shadows.autoUpdate = false; // a car-only shadow map would wipe the world's shadows off the car
    shadows.needsUpdate = false;
    camera.layers.set(CAR_LAYER);
    try {
      renderer.render(scene, camera);
    } finally {
      camera.layers.mask = mask;
      renderer.autoClear = autoClear;
      shadows.autoUpdate = autoUpdate;
      shadows.needsUpdate = needsUpdate;
    }
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.art.dispose();
    this.joined.dispose();
    this.join.dispose();
    this.glow.dispose();
    this.bright.dispose();
    this.lut.dispose();
    this.snap.dispose();
    this.blit.dispose();
    this.quad.dispose();
  }
}
