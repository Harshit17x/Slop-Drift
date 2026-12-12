// Bloodmoon Crimson's painted sky. The broken banks, thinner high clouds, and the stars behind them all read the same
// angular field. The cloud edges drift in held steps and stay anchored to the horizon as the camera travels.
import * as THREE from 'three';
import { createRandom } from '../../world/noise.js';
import { EMISSIVE_ALPHA, PIXEL_RAMPS, lookKey, sceneColor } from './palettes.js';

const R = PIXEL_RAMPS;
// Per look: the bands from the horizon up and their edges (degrees), how far they bow up round the light, the cloud
// tones (shadow, midtone, lit face, thin edge, bright edge near the light), the disc and its two rings with their
// radii (degrees), the deck (coverage, offset, stretch, clearing round the light) and the haze the depth bands fade to.
const SKY_LOOKS = Object.freeze({
  day: {
    bands: [...R['day.sky']].reverse(), edges: [2.5, 6, 11, 19, 32], bulge: 8,
    clouds: [R['day.haze'][1], R['day.cloud'][0], R['day.cloud'][1], R['day.sky'][5], R['day.stone'][5]],
    disc: [0xffffff, R.lantern[4], R['day.sky'][5]], discSize: [2, 3, 4.5],
    deck: [0.41, 0.09, 3.1, 0.45],
    haze: R['day.haze'][2],
  },
  sunset: {
    bands: [...R['sunset.sky']].reverse(), edges: [2, 5, 9, 15, 26], bulge: 14,
    clouds: [R['sunset.cloud'][0], R['sunset.sky'][2], R['sunset.cloud'][1], R['sunset.sky'][4], R['sunset.sky'][5]],
    disc: [R.lantern[4], R.lantern[3], R['sunset.sky'][5]], discSize: [2.6, 3.8, 6],
    deck: [0.49, 0.26, 4.3, 0.36],
    haze: R['sunset.stone'][2],
  },
  night: {
    bands: [R['night.stone'][3], R['night.cloud'][1], R['night.stone'][2], R['night.cloud'][0], R['night.stone'][1], R['night.stone'][0]],
    edges: [3, 7, 12, 20, 34], bulge: 10,
    clouds: [R['night.stone'][1], R['night.cloud'][0], R['night.cloud'][1], R['night.cloud'][2], R['night.cloud'][3]],
    disc: [R['night.stone'][6], R['night.stone'][5], R['night.stone'][4]], discSize: [2.4, 3.4, 5.5],
    deck: [0.54, 0.57, 3.6, 0.44],
    haze: R['night.stone'][2],
  },
});

// A periodic field baked once (256 KiB). Red holds the large billows, green the finer curls at their edges.
// Sampling it with different integer wraps gives a full panorama without an azimuth seam or a repeated skyline.
function cloudTexture() {
  const w = 512, h = 256;
  const random = createRandom(7847);
  const field = new Float32Array(w * h * 2);
  const amplitudes = [0.63, 0.35, 0.21, 0.13, 0.08, 0.045, 0.025];
  amplitudes.forEach((amplitude, octave) => {
    const cols = 4 << octave, rows = 2 << octave;
    const lattice = new Float32Array(cols * rows);
    for (let i = 0; i < lattice.length; i++) lattice[i] = random() - 0.5;
    const channel = octave < 3 ? 0 : 1;
    for (let y = 0; y < h; y++) {
      const v = y * rows / h, iy = Math.floor(v), dy = v - iy;
      const a = iy * cols, b = ((iy + 1) % rows) * cols;
      const fy = dy * dy * (3 - 2 * dy);
      for (let x = 0; x < w; x++) {
        const u = x * cols / w, ix = Math.floor(u), dx = u - ix, j = (ix + 1) % cols;
        const fx = dx * dx * (3 - 2 * dx);
        const top = lattice[a + ix] * (1 - fx) + lattice[a + j] * fx;
        const bottom = lattice[b + ix] * (1 - fx) + lattice[b + j] * fx;
        field[(y * w + x) * 2 + channel] += (top * (1 - fy) + bottom * fy) * amplitude;
      }
    }
  });
  const data = new Uint8Array(field.length);
  for (let i = 0; i < field.length; i += 2) {
    data[i] = THREE.MathUtils.clamp(128 + field[i] * 255, 0, 255);
    data[i + 1] = THREE.MathUtils.clamp(128 + field[i + 1] * 1024, 0, 255);
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Shared by the dome and the stars. Only the density calculation is needed at each star.
const CLOUDS = /* glsl */ `
uniform vec3 uSkyLight; // the sun or moon as drawn
uniform vec4 uDeck;
uniform sampler2D uField;
uniform float time;
float skyHeight(vec3 dir) { return degrees(asin(clamp(dir.y, -1.0, 1.0))); }
vec3 cloudAt(vec3 dir, float h, float toLight) {
  float az = atan(dir.z, dir.x) * 0.159154943;
  float drift = floor(time * 4.0) * 0.00014;
  vec2 uv = vec2(az * 4.0 + drift + uDeck.y, dir.y * uDeck.z);
  vec2 bank = texture2D(uField, uv).rg - 0.5;
  vec2 veil = texture2D(uField, vec2(az * 7.0 + drift * 1.45, dir.y * 7.5 + 0.4)).rg - 0.5;
  float folds = bank.r + bank.g * 0.24 + veil.r * 0.32 + veil.g * 0.09;
  // The low bank breaks into wisps along its base, with a narrow window of light before the high deck.
  float low = 0.12 - abs(h - 10.5 - veil.r * 6.0) * 0.041 + folds * 0.65;
  float high = folds + uDeck.x - 0.5 - 0.36 * (1.0 - smoothstep(10.0, 17.0, h));
  float density = max(low, high) - uDeck.w * smoothstep(0.956, 0.997, toLight) - smoothstep(58.0, 88.0, h);
  // Probe towards the light to pick out the silver lining, broken by the ridges in the finer layer.
  float side = dot(vec2(-dir.z, dir.x), uSkyLight.xz);
  vec2 toward = vec2(0.017 * side, 0.052 * (uSkyLight.y - dir.y));
  float face = bank.r - (texture2D(uField, uv + toward).r - 0.5) + veil.g * 0.16;
  return vec3(density, face, veil.r + bank.g * 0.25);
}
`;

const DOME = /* glsl */ `
varying vec3 vWorldPosition;
uniform vec3 uBand[6];   // horizon (0) to zenith (5)
uniform float uEdge[5];  // band edges, degrees
uniform float uBulge;    // degrees the bands bow up round the light
uniform vec3 uCloud[5];
uniform vec3 uDisc[3];   // disc, inner ring, outer ring
uniform vec3 uDiscSize;  // their radii, degrees
uniform float uMaria;    // 1: the disc is the moon, with two darker seas
${CLOUDS}
void main() {
  vec3 dir = normalize(vWorldPosition - cameraPosition);
  float toLight = dot(dir, uSkyLight);
  float g = degrees(acos(clamp(toLight, -1.0, 1.0)));
  float h = skyHeight(dir);
  float near = max(0.0, 1.0 - g / 70.0);
  vec3 cloud = cloudAt(dir, h, toLight);
  float t = h - uBulge * near * near + 4.5 * cloud.z;
  int band = int(step(uEdge[0], t) + step(uEdge[1], t) + step(uEdge[2], t) + step(uEdge[3], t) + step(uEdge[4], t));
  vec3 colour = g < uDiscSize.x ? uDisc[0] : g < uDiscSize.y ? uDisc[1] : g < uDiscSize.z ? uDisc[2] : uBand[band];
  if (g < uDiscSize.x && uMaria > 0.5) {
    vec3 t1 = normalize(cross(uSkyLight, vec3(0.0, 1.0, 0.0))), t2 = cross(t1, uSkyLight);
    float r = radians(uDiscSize.x);
    if (dot(dir, normalize(uSkyLight + (t1 * 0.35 + t2 * 0.2) * r)) > cos(r * 0.38)
      || dot(dir, normalize(uSkyLight - (t1 * 0.25 + t2 * 0.4) * r)) > cos(r * 0.26)) colour = uDisc[1];
  }
  if (cloud.x > 0.0) {
    float shade = cloud.x - cloud.y * 1.8 - 0.06 * near;
    colour = shade > 0.21 ? uCloud[0] : shade > 0.088 ? uCloud[1] : uCloud[2];
    if (cloud.x < 0.025 + near * 0.04 && cloud.y > 0.012 - near * 0.025)
      colour = g < 32.0 ? uCloud[4] : uCloud[3];
  }
  // Even the brightest cloud clears the disc's light mark.
  float alpha = g < uDiscSize.x && cloud.x <= 0.0 ? ${EMISSIVE_ALPHA.toFixed(1)} : 0.0;
  gl_FragColor = vec4(colour, alpha);
}`;

const STARS = /* glsl */ `
${CLOUDS}
uniform float uStars;
uniform float uSize;
varying vec3 vStar;
void main() {
  vec3 dir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float bright = max(color.r, max(color.g, color.b));
  float h = skyHeight(dir);
  float clear = step(cloudAt(dir, h, dot(dir, uSkyLight)).x, 0.0) * step(4.0, h) * step(0.5, bright) * uStars;
  vStar = color * 2.2;
  gl_PointSize = clear * (bright > 0.75 ? 2.0 : 1.0) * uSize; // whole art pixels
  if (clear < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const direction = (azimuth, elevation, target) => {
  const a = THREE.MathUtils.degToRad(azimuth), e = THREE.MathUtils.degToRad(elevation);
  return target.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
};

export class PixelSky {
  /** Repaints Atmosphere's dome and stars (they keep their meshes, draw order and clock). */
  constructor(sky, stars) {
    this.sky = sky;
    const texture = cloudTexture();
    sky.material.addEventListener('dispose', () => texture.dispose());
    const shared = {
      uSkyLight: { value: new THREE.Vector3(0, 1, 0) },
      uDeck: { value: new THREE.Vector4() },
      uField: { value: texture },
      time: sky.material.uniforms.time,
    };
    this.uniforms = Object.assign(sky.material.uniforms, shared, {
      uBand: { value: Array.from({ length: 6 }, () => new THREE.Color()) },
      uEdge: { value: [0, 0, 0, 0, 0] },
      uBulge: { value: 0 },
      uCloud: { value: Array.from({ length: 5 }, () => new THREE.Color()) },
      uDisc: { value: Array.from({ length: 3 }, () => new THREE.Color()) },
      uDiscSize: { value: new THREE.Vector3() },
      uMaria: { value: 0 },
    });
    sky.material.fragmentShader = DOME;
    sky.material.needsUpdate = true;
    stars.material.dispose();
    stars.material = new THREE.ShaderMaterial({
      uniforms: { ...shared, uStars: { value: 0 }, uSize: { value: 1 } },
      vertexShader: STARS,
      fragmentShader: 'varying vec3 vStar; void main() { gl_FragColor = vec4(vStar, 1.0); }',
      vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
    });
    this.stars = stars;
    this.haze = new THREE.Color();
  }

  /** Paint a look; `preset` is Atmosphere's (azimuth, discElevation, exposure). Returns the haze colour. */
  setLook(name, preset) {
    const look = SKY_LOOKS[lookKey(name)];
    const u = this.uniforms;
    const paint = (color, hex) => color.setRGB(...sceneColor(hex, preset.exposure));
    look.bands.forEach((hex, i) => paint(u.uBand.value[i], hex));
    look.clouds.forEach((hex, i) => paint(u.uCloud.value[i], hex));
    look.disc.forEach((hex, i) => paint(u.uDisc.value[i], hex));
    u.uEdge.value = look.edges;
    u.uBulge.value = look.bulge;
    u.uDiscSize.value.fromArray(look.discSize);
    u.uMaria.value = preset.moon ? 1 : 0;
    u.uDeck.value.fromArray(look.deck);
    direction(preset.azimuth, preset.discElevation ?? preset.skyElevation, u.uSkyLight.value);
    this.stars.material.uniforms.uStars.value = preset.stars > 0.5 ? 1 : 0;
    return paint(this.haze, look.haze);
  }
}
