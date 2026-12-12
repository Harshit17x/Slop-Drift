import * as THREE from 'three';
import { createRandom, Noise2D } from '../../world/noise.js';
import { sceneColor } from './palettes.js';

// Three continuous ridges beyond the playable ground. Each has its own distance, so they slide past one
// another on the road. The profiles wrap exactly and take 48 KiB for all three ranges including the forest.
const WIDTH = 4096;
const RANGES = [
  { height: 166, centre: 75, relief: 80, scale: 3.3 },
  { height: 280, centre: 163, relief: 138, scale: 4.1 },
  { height: 425, centre: 235, relief: 212, scale: 3.7 },
];

// Underpainting, face, sun-facing shoulder for each range, near to far. PixelPass adds the aerial haze.
const PAINT = {
  day: [0x163432, 0x23503a, 0x3a7438, 0x2c2e46, 0x484a64, 0x5c7a98, 0x5c7a98, 0x88a2bc, 0xc4d0ec],
  sunset: [0x1a1426, 0x1c1e36, 0x3c5634, 0x2a2a52, 0x463a5e, 0x6c5474, 0x6c5474, 0x9a7080, 0xecbe9e],
  night: [0x0c0a14, 0x0a1a22, 0x144238, 0x161a34, 0x242e4e, 0x36446a, 0x242e4e, 0x36446a, 0x7078ac],
};

// Overlapping evergreen crowns at two heights create a ragged skyline and a second, darker treeline.
function forest(random) {
  const tops = new Float32Array(WIDTH);
  for (let i = 0; i < WIDTH; i += 2 + Math.floor(random() * 4)) {
    const h = 6 + random() ** 2 * 17;
    const w = 1.4 + h * 0.1;
    for (let x = -Math.floor(w); x <= w; x++) {
      const index = (i + x + WIDTH) % WIDTH;
      tops[index] = Math.max(tops[index], h * (1 - Math.abs(x) / w));
    }
  }
  return tops;
}

function profiles(seed) {
  const data = new Uint8Array(WIDTH * RANGES.length * 4);
  const random = createRandom(seed);
  const trees = forest(random), verge = forest(random);
  RANGES.forEach(({ centre, height, relief, scale }, layer) => {
    const noise = new Noise2D(seed + 47 * layer);
    const ridge = new Float32Array(WIDTH);
    for (let i = 0; i < WIDTH; i++) {
      const a = i / WIDTH * Math.PI * 2;
      const x = Math.cos(a), z = Math.sin(a);
      const n = noise.fbm(x * scale, z * scale, 6, 2.2, 0.54);
      const crags = noise.ridged(x * 8, z * 8, 5) - 0.5;
      // The valley towards the west opens to the setting sun.
      const valley = THREE.MathUtils.smoothstep(-0.966 * x + 0.259 * z, 0.91, 1);
      const y = centre + relief * (n + crags * (layer ? 0.48 : 0.12));
      ridge[i] = Math.max(35, y * (1 - valley * 0.54));
      const j = (layer * WIDTH + i) * 4;
      const lower = ridge[i] - (layer ? 54 : 37) + 24 * noise.fbm(z * 9 + 3, x * 9, 4);
      data[j] = Math.min(255, (ridge[i] + (layer ? 0 : trees[i])) * 255 / height);
      data[j + 1] = THREE.MathUtils.clamp((lower + (layer ? 0 : verge[i])) * 255 / height, 0, 255);
      data[j + 2] = (0.5 + 0.5 * noise.fbm(x * 31, z * 31, 5)) * 255;
    }
    for (let i = 0; i < WIDTH; i++) {
      const slope = ridge[(i + 9) % WIDTH] - ridge[(i - 9 + WIDTH) % WIDTH];
      data[(layer * WIDTH + i) * 4 + 3] = THREE.MathUtils.clamp(128 + slope * 5, 0, 255);
    }
  });
  const texture = new THREE.DataTexture(data, WIDTH, RANGES.length);
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function makeHills(half, seed) {
  const position = [], coords = [], indices = [];
  const segments = 96;
  RANGES.forEach(({ height }, layer) => {
    const radius = half + 340 + layer * 310;
    for (let i = 0; i <= segments; i++) {
      const a = i / segments * 2 * Math.PI;
      const x = Math.cos(a) * radius, z = Math.sin(a) * radius;
      const index = position.length / 3;
      position.push(x, -60, z, x, height, z);
      coords.push(i / segments, -60 / height, layer, i / segments, 1, layer);
      if (i < segments) indices.push(index, index + 2, index + 1, index + 1, index + 2, index + 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aCoords', new THREE.Float32BufferAttribute(coords, 3));
  geometry.setIndex(indices);
  const texture = profiles(seed);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uProfiles: { value: texture },
      uPaint: { value: PAINT.day.map(() => new THREE.Color()) },
      uSun: { value: new THREE.Vector2() },
    },
    vertexShader: `attribute vec3 aCoords; uniform vec2 uSun; varying vec4 vRidge;
      void main() {
        vec2 tangent = normalize(vec2(-position.z, position.x));
        vRidge = vec4(aCoords, dot(tangent, uSun));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `uniform sampler2D uProfiles; uniform vec3 uPaint[9]; varying vec4 vRidge;
      void main() {
        int layer = int(vRidge.z + 0.5);
        vec2 uv = vec2(vRidge.x, (vRidge.z + 0.5) / 3.0);
        vec4 profile = texture2D(uProfiles, uv);
        float depth = profile.r - vRidge.y;
        if (depth < 0.0) discard;
        // Trace the slopes down from each peak. A broken edge of light reaches further down the lit side.
        float side = vRidge.w;
        vec4 face = texture2D(uProfiles, uv + vec2(side * depth * 0.025, 0.0));
        float sun = (0.5 - face.a) * side + 0.55 * (face.b - 0.5);
        int tone = vRidge.y < profile.g ? 0 : sun > 0.12 + depth * 0.85 ? 2 : 1;
        gl_FragColor = vec4(uPaint[3 * layer + tone], 1.0);
      }`,
    toneMapped: false,
  });
  material.addEventListener('dispose', () => texture.dispose());
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'pixel:hills';
  mesh.renderOrder = 900; // behind the scenery and in front of the sky
  return mesh;
}

export function paintHills(mesh, key, preset) {
  const u = mesh.material.uniforms;
  const az = THREE.MathUtils.degToRad(preset.azimuth);
  u.uSun.value.set(Math.sin(az), -Math.cos(az));
  PAINT[key].forEach((hex, i) => u.uPaint.value[i].setRGB(...sceneColor(hex, preset.exposure)));
}
