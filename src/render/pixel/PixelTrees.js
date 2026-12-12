// Fixed, cupped boughs around a real trunk. The silhouettes, holes and clusters of leaves are painted once
// at load, in branch space. They turn with the tree, move with the breeze and cut the same holes in its shadow.
import * as THREE from 'three';
import { createRandom } from '../../world/noise.js';

const WIDTH = 96, HEIGHT = 224, VARIANTS = 4;
// Linear multipliers for the grove's colour. Deep leaves lean blue, outer sprays catch yellow light.
const TONES = [
  [16, 23, 37], [33, 54, 75], [56, 88, 100], [93, 131, 120], [153, 179, 139], [232, 232, 152],
];

/** Paint from the base up. A stamp is a group of leaves, with an uneven edge and a few broken tips. */
function paintBough(pixels, variant, pine) {
  const random = createRandom((pine ? 510 : 820) + variant);
  function dab(x, y, rx, ry, tone) {
    const [r, g, b] = TONES[tone];
    for (let row = Math.max(0, Math.ceil(y - ry)); row <= Math.min(HEIGHT - 1, y + ry); row++) {
      const span = rx * Math.sqrt(Math.max(0, 1 - ((row - y) / ry) ** 2));
      const right = Math.min(WIDTH - 1, x + span);
      for (let col = Math.max(0, Math.ceil(x - span)); col <= right; col++) {
        const i = 4 * ((row * VARIANTS + variant) * WIDTH + col);
        pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = 255;
      }
    }
  }
  function stroke(x, y, u, v, radius, tone) {
    const length = Math.ceil(Math.hypot(u - x, v - y));
    for (let i = 0; i <= length; i++) {
      const t = i / Math.max(1, length), r = Math.max(0.8, radius * (1 - t * 0.8));
      dab(x + (u - x) * t, y + (v - y) * t, r, r, tone);
    }
  }
  function leaves(x, y, w, h, tone) {
    dab(x, y, w * 0.86, h * 0.76, tone - 1);
    for (let i = 0; i < 18; i++) {
      const dx = random() * 2 - 1;
      const dy = (random() - 0.36) * Math.sqrt(1 - dx * dx) * 1.6;
      const px = x + dx * w, py = y + dy * h;
      const r = w * (0.17 + random() * 0.22);
      const shade = tone + (dy > 0.48 ? 1 : dy < -0.12 ? -1 : 0);
      dab(px, py, r, r * 0.68, shade);
      if (i % 2) dab(px + r + 1, py + 2, 1.8, 1.1, shade);
    }
  }

  if (pine) {
    // A crooked leader, sweeping limbs and drooping needles. Stagger the tiers on adjacent boughs.
    stroke(2, 0, 2, 217, 4, 0);
    for (let level = 0; level < 12; level++) {
      const t = level / 12, y = 33 + 174 * t + random() * 10;
      const reach = 8 + (69 + random() * 12) * (1 - t);
      const drop = 6 + (1 - t) * (12 + 11 * random());
      stroke(2, y, reach, y - drop, 2.6, 0);
      for (let i = 0; i <= reach; i += 3) {
        const k = i / reach;
        const top = y - drop * k * (1.55 - k * 0.55) + random() * 5;
        const size = (0.7 + random() * 0.5) * (1 - t * 0.45) * (1 - 0.38 * k);
        stroke(i, top, i + 7 * size, top - 18 * size, 5 * size, 1);
        stroke(i, top, i + 8 * size, top - 9 * size, 4 * size, k > 0.46 ? 3 : 2);
        stroke(i, top, i + 5 * size, top + 6 * size, 2 * size, random() < 0.28 ? 4 : 3);
      }
    }
    stroke(2, 202, 1, 222, 3, 3);
  } else {
    // Branches divide before reaching the crown. Each lobe has an undercut, body and small lit sprays.
    const lobes = [[57, 75], [29, 97], [65, 116], [12, 135], [52, 158], [21, 183]];
    stroke(2, 1, 5, 180, 6, 0);
    for (const [x, y] of lobes) {
      stroke(1, y - 68, x * 0.67, y - 36, 4, 0);
      stroke(x * 0.65, y - 37, x, y, 2.6, 0);
    }
    for (const [cx, cy] of lobes) {
      const x = cx + random() * 9 - 5, y = cy + random() * 15 - 6;
      dab(x, y, 21, 22, 1);
      for (let i = 0; i < 15; i++) {
        const dx = random() * 2 - 1, dy = i / 7 - 1;
        const px = x + dx * (19 - 6 * Math.abs(dy));
        const py = y + dy * 22 - dx * dx * 7;
        leaves(px, py, 8 + random() * 6, 8 + random() * 6, dy < -0.3 ? 2 : dy > 0.48 ? 4 : 3);
      }
    }
  }
}

/** Keep the edge crisp up close. Filter a precomputed mip level at distance to quiet sub-pixel needles. */
export function foliageMap(pine) {
  const pixels = new Uint8Array(WIDTH * HEIGHT * VARIANTS * 4);
  for (let i = 0; i < VARIANTS; i++) paintBough(pixels, i, pine);
  const map = new THREE.DataTexture(pixels, WIDTH * VARIANTS, HEIGHT);
  map.generateMipmaps = true;
  map.magFilter = THREE.NearestFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

/** The outer halves curve round the tree to give it volume even from above. Fewer boughs on lower
 * settings cut down overlapping fragments while retaining every tree and its collision. */
export function crownGeometry(kind, low) {
  const pine = kind === 'pine', bush = kind === 'bush';
  const position = [], normal = [], uv = [], index = [];
  const random = createRandom(pine ? 741 : 142);
  const n = bush || low ? 5 : 7;
  for (let i = 0; i < n; i++) {
    const a = i * 2 * Math.PI / n;
    const radius = (bush ? 1.45 : pine ? 2.85 : 3.35) * (0.82 + random() * 0.22);
    const height = (bush ? 2 : pine ? 7.5 : 5.75) * (0.87 + random() * 0.16);
    const base = bush ? -0.38 : pine ? -0.25 : -1.55;
    const start = position.length / 3;
    for (let j = 0; j < 3; j++) {
      const t = j / 2, r = (t - 0.03) * radius;
      for (let k = 0; k < 2; k++) {
        const angle = a + t * (k ? 0.54 : -0.26);
        const u = Math.cos(angle), v = Math.sin(angle);
        position.push(u * r, base + height * k, v * r);
        normal.push(u * (t + 0.5), k ? 1.1 : -0.56, v * (t + 0.5));
        uv.push((i % VARIANTS + 0.02 + 0.96 * t) / VARIANTS, k);
      }
      if (j) {
        const p = start + (j - 1) * 2;
        index.push(p, p + 1, p + 2, p + 2, p + 1, p + 3);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Normals follow the crown, so each bough keeps the same light when the driver passes its edge. */
export function shadeCrown(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
    '#include <normal_fragment_begin>\nnormal *= faceDirection;');
}

/** Flared roots, tapering bark and a bend into the first fork. */
export function trunkGeometry() {
  const rings = [[0.13, 4.55, -0.07], [0.22, 2.45, 0.08], [0.33, 0.44, -0.04], [0.61, -0.08, 0]];
  const trunk = new THREE.CylinderGeometry(1, 1, 1, 6, rings.length - 1, true);
  const p = trunk.attributes.position;
  const color = [];
  for (let i = 0; i < p.count; i++) {
    const [r, y, bend] = rings[Math.floor(i / 7)];
    const ridge = i % 2 ? 0.8 : 1;
    p.setXYZ(i, bend + p.getX(i) * r * ridge, y, p.getZ(i) * r * ridge);
    color.push(ridge, ridge ** 2, ridge ** 2);
  }
  trunk.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  trunk.computeVertexNormals();
  return trunk;
}
