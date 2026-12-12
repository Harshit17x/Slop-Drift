// Picsell's sky, painted rather than simulated, after the reference pieces (docs/picsell.md): flat bands of the look's
// sky tones stacked by height and bowed up round the sun or moon, a disc in stepped halo rings, two cloud banks along
// the horizon whose tops wave in azimuth (the low one a dark silhouette, the high one lighter), and a broken deck
// overhead; the edges of the clouds that face the light catch a lit tone. Every tone is a palette entry run back
// through the tone map (sceneColor), so the snap lands on it exactly. It depends on the view direction alone, so it
// never crawls as the camera moves; the clouds drift in held steps. The stars hide behind the same clouds.
import * as THREE from 'three';
import { EMISSIVE_ALPHA, PIXEL_RAMPS, lookKey, sceneColor } from './palettes.js';

const R = PIXEL_RAMPS;
// Per look: the bands from the horizon up and their edges (degrees), how far they bow up round the light, the cloud
// tones (low bank, high bank, deck shade, deck body, lit edge, lit edge near the light), the disc and its two rings
// with their radii (degrees), the deck (coverage, scale, stretch, clearing round the light) and the banks' tops
// (degrees) and wave, and the haze the depth bands fade to.
const SKY_LOOKS = Object.freeze({
  day: {
    bands: [...R['day.sky']].reverse(), edges: [2.5, 6, 11, 19, 32], bulge: 8,
    clouds: [R['day.cloud'][0], R['day.cloud'][1], R['day.cloud'][0], R['day.cloud'][1], R['day.cloud'][1], R['day.stone'][5]],
    disc: [0xffffff, R.lantern[4], R['day.sky'][5]], discSize: [2, 3, 4.5],
    deck: [0.45, 0.3, 1.2, 0], banks: [5.5, 10, 4],
    haze: R['day.haze'][2],
  },
  sunset: {
    bands: [...R['sunset.sky']].reverse(), edges: [2, 5, 9, 15, 26], bulge: 14,
    clouds: [R['sunset.sky'][2], R['sunset.cloud'][1], R['sunset.cloud'][0], R['sunset.sky'][3], R['sunset.sky'][5], R.lantern[3]],
    disc: [R.lantern[4], R.lantern[3], R['sunset.sky'][5]], discSize: [2.6, 3.8, 6],
    deck: [0.5, 0.45, 3, 0.3], banks: [5, 10, 3],
    haze: R['sunset.stone'][2],
  },
  night: {
    bands: [R['night.stone'][3], R['night.cloud'][1], R['night.stone'][2], R['night.cloud'][0], R['night.stone'][1], R['night.stone'][0]],
    edges: [3, 7, 12, 20, 34], bulge: 10,
    clouds: [R['night.cloud'][0], R['night.cloud'][1], R['night.stone'][2], R['night.cloud'][1], R['night.cloud'][2], R['night.cloud'][3]],
    disc: [R['night.stone'][6], R['night.stone'][5], R['night.stone'][4]], discSize: [2.4, 3.4, 5.5],
    deck: [0.5, 0.3, 1.6, 0.6], banks: [5, 10, 4],
    haze: R['night.stone'][2],
  },
});

// Shared by the dome and the stars.
const CLOUDS = /* glsl */ `
uniform vec3 uSkyLight; // the sun or moon as drawn
uniform vec4 uDeck;     // coverage, scale, stretch, clearing round the light
uniform vec3 uBanks;    // top of the low bank, top of the high one (degrees), wave (degrees)
uniform float time;
float skyHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float skyNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x), mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float skyClock() { return floor(time * 4.0) / 4.0; } // pixel art holds its motion in steps
float skyHeight(vec3 dir) { return degrees(asin(clamp(dir.y, -1.0, 1.0))); }
// The deck seen from below (a plane overhead), so its patches thin into streaks toward the horizon.
vec2 deckUv(vec3 dir) { return dir.xz / (max(dir.y, 0.0) + 0.05) * uDeck.y * vec2(1.0, uDeck.z) + skyClock() * vec2(0.006, 0.002); }
float deckDensity(vec2 uv) { return 0.64 * skyNoise(uv) + 0.36 * skyNoise(uv * 2.7 + 7.3); }
// Where the deck is cut: a clearing round the light, and nothing below ~10 degrees, where its patches would shrink
// under an art pixel and fizz (the banks hold the horizon).
float deckCut(float h, float toLight) { return 1.0 - uDeck.x + uDeck.w * smoothstep(0.95, 0.996, toLight) + smoothstep(14.0, 9.0, h); }
// A bank's top along the horizon: a 1D noise in azimuth, steady at any distance.
float bankTop(float az, float base, float seed) {
  float a = az * 7.0 + skyClock() * 0.004 + seed;
  return base + uBanks.z * (0.62 * skyNoise(vec2(a, seed)) + 0.38 * skyNoise(vec2(a * 3.3, seed + 5.0)) - 0.5);
}
// 0 clear, 1 low bank, 2 high bank, 3 deck.
float cloudAt(vec3 dir, float toLight) {
  float h = skyHeight(dir), az = atan(dir.z, dir.x);
  if (h < bankTop(az, uBanks.x, 0.0)) return 1.0;
  if (h < bankTop(az, uBanks.y, 3.7) && h > bankTop(az, uBanks.y - 3.5, 9.1)) return 2.0;
  return 3.0 * step(deckCut(h, toLight), deckDensity(deckUv(dir)));
}
`;

const DOME = /* glsl */ `
varying vec3 vWorldPosition;
uniform vec3 uBand[6];   // horizon (0) to zenith (5)
uniform float uEdge[5];  // band edges, degrees
uniform float uBulge;    // degrees the bands bow up round the light
uniform vec3 uCloud[6];  // low bank, high bank, deck shade, deck body, lit edge, lit edge near the light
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
  float t = h - uBulge * near * near;
  int band = int(step(uEdge[0], t) + step(uEdge[1], t) + step(uEdge[2], t) + step(uEdge[3], t) + step(uEdge[4], t));
  vec3 colour = g < uDiscSize.x ? uDisc[0] : g < uDiscSize.y ? uDisc[1] : g < uDiscSize.z ? uDisc[2] : uBand[band];
  if (g < uDiscSize.x && uMaria > 0.5) {
    vec3 t1 = normalize(cross(uSkyLight, vec3(0.0, 1.0, 0.0))), t2 = cross(t1, uSkyLight);
    float r = radians(uDiscSize.x);
    if (dot(dir, normalize(uSkyLight + (t1 * 0.35 + t2 * 0.2) * r)) > cos(r * 0.38)
      || dot(dir, normalize(uSkyLight - (t1 * 0.25 + t2 * 0.4) * r)) > cos(r * 0.26)) colour = uDisc[1];
  }
  // The disc is a light source (it glows); the rest of the sky never does (alpha 0: its tones are exact).
  float alpha = g < uDiscSize.x ? ${EMISSIVE_ALPHA.toFixed(1)} : 0.0;
  vec3 lit = g < 28.0 ? uCloud[5] : uCloud[4];
  float cloud = cloudAt(dir, toLight);
  if (cloud > 2.5) {
    // The deck: a lit rim where a patch thins toward the light, a shade core, the body between.
    vec2 uv = deckUv(dir);
    vec2 away = deckUv(normalize(uSkyLight + vec3(0.0, 0.08, 0.0))) - uv;
    vec2 towards = away / max(length(away), 1e-4) * 0.1;
    float cut = deckCut(h, toLight);
    float n = deckDensity(uv);
    colour = deckDensity(uv + towards) < cut ? lit : n > cut + 0.12 ? uCloud[2] : uCloud[3];
    alpha = 0.0;
  } else if (cloud > 0.5) {
    // A bank, its waving top lit within ~60 degrees of the light's bearing.
    float az = atan(dir.z, dir.x);
    float top = cloud < 1.5 ? bankTop(az, uBanks.x, 0.0) : bankTop(az, uBanks.y, 3.7);
    float facing = dot(normalize(dir.xz + 1e-5), normalize(uSkyLight.xz + 1e-5));
    colour = h > top - 0.7 && facing > 0.5 ? lit : uCloud[cloud < 1.5 ? 0 : 1];
    alpha = 0.0;
  }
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
  float clear = step(cloudAt(dir, dot(dir, uSkyLight)), 0.5) * step(4.0, skyHeight(dir)) * step(0.5, bright) * uStars;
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
    const shared = {
      uSkyLight: { value: new THREE.Vector3(0, 1, 0) },
      uDeck: { value: new THREE.Vector4() },
      uBanks: { value: new THREE.Vector3() },
      time: sky.material.uniforms.time,
    };
    this.uniforms = Object.assign(sky.material.uniforms, shared, {
      uBand: { value: Array.from({ length: 6 }, () => new THREE.Color()) },
      uEdge: { value: [0, 0, 0, 0, 0] },
      uBulge: { value: 0 },
      uCloud: { value: Array.from({ length: 6 }, () => new THREE.Color()) },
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
    u.uBanks.value.fromArray(look.banks);
    direction(preset.azimuth, preset.discElevation ?? preset.skyElevation, u.uSkyLight.value);
    this.stars.material.uniforms.uStars.value = preset.stars > 0.5 ? 1 : 0;
    return paint(this.haze, look.haze);
  }
}
