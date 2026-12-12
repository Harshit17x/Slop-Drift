// "Grow a little apple orchard under a sky full of drifting balloons and bluebirds."
import * as THREE from 'three';
import { handmade, op, sculpt, sd } from '../../vendor/claymation/claykit.js';
import { blob, block } from './model.js';

const cream = 0xffefce, honey = 0xffb42b, red = 0xe84c37, bark = 0x894a30;
const tau = 2 * Math.PI;

function mesh(geometry, color) {
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color }));
}

// Recalculate after pinching, keeping the coincident vertices at each pole smooth.
function smoothLathe(geometry) {
  geometry.computeVertexNormals();
  const { normal } = geometry.attributes;
  const { points, phiLength } = geometry.parameters;
  const n = points.length;
  for (let i = 0; i < normal.count; i += n) {
    normal.setXYZ(i, 0, -1, 0);
    normal.setXYZ(i + n - 1, 0, 1, 0);
  }
  if (phiLength < tau) return; // The balloon panels have deliberate creases.
  for (let i = 1; i < n - 1; i++) {
    const j = normal.count - n + i;
    const avg = new THREE.Vector3().fromBufferAttribute(normal, i)
      .add(new THREE.Vector3().fromBufferAttribute(normal, j)).normalize();
    normal.setXYZ(i, avg.x, avg.y, avg.z);
    normal.copyAt(j, normal, i);
  }
}

// A pinch of rolled clay, with the two ends sunk into the pieces it joins.
function stem(color, a, b, radius, sides = 7) {
  const start = new THREE.Vector3(...a);
  const axis = new THREE.Vector3(...b).sub(start);
  const part = mesh(new THREE.CapsuleGeometry(radius, axis.length(), 1, sides), color);
  part.position.copy(start).addScaledVector(axis, 0.5);
  part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
  return part;
}

function appleTree() {
  const tree = new THREE.Group();
  tree.add(
    stem(bark, [0, -0.35, 0], [-0.24, 3.1, 0], 0.51, 10),
    stem(bark, [-0.22, 2.45, 0], [1.8, 4, 0.3], 0.34),
    stem(bark, [-0.2, 2.95, 0], [-1.7, 4.25, -0.2], 0.36),
    blob(0x478648, 0.1, 4.54, -1.36, 2.64, 1.98, 1.94, 11),
    blob(0x78ae43, -1.56, 4.74, -0.12, 2.12, 2.21, 2.45, 12),
    blob(0x5da746, 1.68, 4.38, 0.36, 2.03, 1.97, 2.56, 12),
    blob(0x72b347, -0.24, 5.04, 1.41, 2.05, 1.99, 1.96, 12),
    blob(0x99c94c, 0.2, 6.48, -0.21, 2.31, 1.96, 2.31, 12),
  );
  // Set fruit into the canopy on all sides, including low on the branches.
  for (const [x, y, z] of [
    [0.68, 5.08, 3.06], [-1.12, 4.1, 2.91], [2.73, 4.39, 2.38],
    [-3.09, 4.5, 1.36], [-2.93, 5.6, -1.56], [-0.84, 4.47, -3.08],
    [1.86, 4.12, -2.6], [3.49, 5, -0.18], [1.05, 6.66, -2.24],
  ]) {
    const leaf = blob(0x33733a, x + 0.11, y + 0.39, z, 0.22, 0.1, 0.18, 5);
    leaf.rotation.z = 0.49;
    tree.add(blob(red, x, y, z, 0.39, 0.36, 0.38, 7), leaf);
  }
  return tree;
}

function poplarTree() {
  const tree = new THREE.Group();
  tree.add(
    stem(bark, [0, -0.35, 0], [0.08, 4.6, 0], 0.36, 10),
    stem(bark, [0, 2.1, 0], [-1.14, 3.53, 0.1], 0.21),
    stem(bark, [0.03, 2.83, 0], [1.17, 4.18, -0.12], 0.24),
    blob(0x769e3b, -0.72, 5.43, -0.18, 1.64, 2.96, 1.85, 12),
    blob(0x9fbe3e, 0.86, 5.53, 0.17, 1.45, 2.55, 1.87, 12),
    blob(0xacc94d, -0.22, 7.84, -0.11, 1.75, 3.68, 1.63, 15),
  );
  // Flatten little leaves into the crown like thumbprints.
  for (let i = 0; i < 10; i++) {
    const a = i * 2.4, r = 1.65 - (i > 7 ? 0.16 : 0);
    const leaf = blob(i % 2 ? 0xc3d859 : 0x8cb441, -0.22 + r * Math.sin(a),
      7 + 0.31 * i, (r - 0.14) * Math.cos(a) - 0.11, 0.28, 0.58, 0.19, 7);
    leaf.rotation.set(0, a, i % 2 ? 0.48 : -0.47, 'YXZ');
    tree.add(leaf);
  }
  return tree;
}

function firTree() {
  const tree = new THREE.Group();
  tree.add(stem(0x784131, [0, -0.4, 0], [0, 3.4, 0], 0.46, 10));
  const profile = [[0, 0.21], [0.69, 0.03], [0.9, 0.02], [1, 0.1], [0.96, 0.21],
    [0.69, 0.46], [0.41, 0.73], [0.22, 0.94], [0.12, 0.99], [0, 1]];
  for (const [y, radius, height, color] of [
    [1.36, 3.12, 4.38, 0x276954], [3.4, 2.69, 4.25, 0x318165],
    [5.25, 2.2, 4.06, 0x479765], [7.11, 1.53, 3.91, 0x62ae74],
  ]) {
    const tier = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), 20);
    const p = tier.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getX(i), p.getZ(i));
      const wave = 0.055 * Math.sin(5 * a + y) + 0.033 * Math.cos(3 * a - y);
      const r = Math.hypot(p.getX(i), p.getZ(i));
      p.setXYZ(i, p.getX(i) * (1 + wave) + 0.08 * p.getY(i) ** 2,
        p.getY(i) + wave * r * 0.54, p.getZ(i) * (1 + wave));
    }
    smoothLathe(tier);
    const crown = mesh(tier, color);
    crown.position.set(0, y, 0);
    crown.scale.set(radius, height, radius);
    tree.add(crown);
  }
  return tree;
}

function berryBush() {
  const bush = new THREE.Group();
  bush.add(
    blob(0x508741, -0.84, 0.39, 0.11, 0.97, 0.76, 0.91, 9),
    blob(0x609c40, 0.84, 0.47, -0.05, 0.87, 0.85, 1.06, 9),
    blob(0x86b545, -0.11, 0.6, 0, 1.01, 1.02, 1.17, 9),
  );
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4;
    bush.add(blob(i % 2 ? 0xf77c4b : red, Math.sin(a) * 0.84 - 0.11, 1.13,
      Math.cos(a) * 0.96, 0.18, 0.17, 0.19, 6));
  }
  return bush;
}

function flowerBed(sunflowers, petalsColor = cream) {
  const bed = new THREE.Group();
  const petals = sunflowers ? 8 : 6;
  for (const [x, z, height, angle] of [[-0.59, 0, 0.84, -0.9], [0, -0.12, 1.18, 0.16], [0.57, 0.15, 0.73, 1.04]]) {
    const y = height * (sunflowers ? 1.53 : 1);
    const head = new THREE.Group();
    head.position.set(x, y, z);
    head.rotation.set(sunflowers ? -0.26 : -0.54, angle, angle * 0.32, 'YXZ');
    head.scale.setScalar(sunflowers ? 1.29 : 1);
    for (let i = 0; i < petals; i++) {
      const a = tau * i / petals;
      const petal = blob(sunflowers ? (i % 2 ? honey : 0xffd543) : petalsColor,
        0.21 * Math.sin(a), 0.21 * Math.cos(a), 0, 0.11, 0.18, 0.084, 5);
      petal.rotation.z = -a;
      head.add(petal);
    }
    head.add(blob(sunflowers ? 0x81452a : honey, 0, 0, 0.056, 0.18, 0.17, 0.119, 6));
    const side = x < 0 ? -1 : 1;
    const leaf = blob(0x6aaa43, x * 0.9 + side * 0.15, y * 0.51, z + 0.054, 0.13, 0.29, 0.085, 5);
    leaf.rotation.z = -0.78 * side;
    if (!x) {
      const sprout = blob(0x549c47, -0.15, y * 0.36, z, 0.12, 0.25, 0.09, 5);
      sprout.rotation.z = 0.94;
      bed.add(sprout);
    }
    bed.add(head, leaf, stem(0x428042, [x * 0.78, -0.29, z], [x, y, z], 0.062, 5));
  }
  return bed;
}

function blades() {
  const tuft = new THREE.Group();
  for (let i = -1; i <= 1; i++) {
    const leaf = blob(i ? 0x77a93b : 0xaacb45, i * 0.19, 0.12, i * 0.073, 0.12, i ? 0.47 : 0.61, 0.15, 6);
    leaf.rotation.z = 0.08 - i * 0.54;
    tuft.add(leaf);
  }
  return tuft;
}

function cloudBank() {
  const shape = op.blend(1.8,
    sd.ellipsoid(-10.4, -1.3, 0, 8.5, 4.1, 6.5),
    sd.ellipsoid(-2, 1.9, -0.6, 7.9, 7.1, 8.2),
    sd.ellipsoid(6.5, 0.8, 0.9, 6.3, 5.4, 6.6),
    sd.ellipsoid(12.6, -2, 0, 6.5, 3.33, 4.44),
    sd.ellipsoid(0, -3, 1, 15, 3.8, 6.5));
  const bounds = [-23, -10, -12, 23, 12, 12];
  const surface = handmade(shape, { seed: 94, size: 5, amount: 0.53, dentSize: 3, dents: 5, bounds });
  return mesh(sculpt(surface, bounds, { detail: 0.47, aoReach: 4 }), 0xfff6e4);
}

function balloon() {
  const airship = new THREE.Group();
  // Bulge each stripe away from its seams. A shared profile keeps the joints sealed.
  const profile = [[0, 3.62], [1.4, 3.67], [1.61, 4.46], [3.3, 6.6], [4.98, 8.87],
    [5.86, 10.89], [5.99, 12.46], [5.56, 14.43], [4.33, 16.13],
    [2.55, 17.28], [1.31, 17.72], [0, 17.86]].map(([r, h]) => new THREE.Vector2(r, h));
  const arc = tau / 12;
  const panel = new THREE.LatheGeometry(profile, 6, 0, arc);
  const p = panel.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const pinch = 1 + 0.053 * Math.sin(Math.PI * panel.attributes.uv.getX(i));
    p.setXYZ(i, p.getX(i) * pinch, p.getY(i), p.getZ(i) * pinch);
  }
  smoothLathe(panel);
  for (let i = 0; i < 12; i++) {
    const stripe = mesh(panel, i % 2 ? cream : red);
    stripe.rotation.y = arc * i;
    airship.add(stripe);
  }
  airship.add(
    blob(honey, 0, 17.78, 0, 1.08, 0.33, 1.08),
    blob(0xc23e2a, 0, 3.84, 0, 1.71, 0.51, 1.71, 16),
    block(0xc67b3d, 0, 0.72, 0, 2.31, 1.44, 2.31, 0.3),
    block(0x884322, 0, 1.36, 0, 2.58, 0.38, 2.58, 0.18),
  );
  for (const x of [-0.89, 0.89]) {
    for (const z of [-0.89, 0.89]) airship.add(stem(bark, [x, 1.2, z], [x, 3.91, z], 0.103));
  }
  return airship;
}

// Local forward is +Z. The separate wing pivots at (±0.35, 0.06, 0.03).
function bluebird() {
  const bird = new THREE.Group();
  const shape = op.blend(0.13, sd.ellipsoid(0, -0.02, -0.1, 0.49, 0.46, 0.67),
    sd.ellipsoid(0, 0.19, 0.34, 0.47, 0.47, 0.45));
  const bounds = [-0.69, -0.71, -0.94, 0.69, 0.84, 0.99];
  const surface = handmade(shape, { seed: 33, size: 0.23, amount: 0.02, dents: 4, bounds });
  bird.add(
    mesh(sculpt(surface, bounds, { detail: 10 }), 0x357fbe),
    blob(cream, 0, -0.162, 0.25, 0.42, 0.34, 0.41),
    blob(0xf3951d, 0, 0.076, 0.804, 0.21, 0.103, 0.193),
    blob(0xffc137, 0, 0.14, 0.813, 0.224, 0.109, 0.226),
  );
  for (const s of [-1, 1]) {
    const tail = blob(0x275789, s * 0.14, 0.076, -0.808, 0.155, 0.091, 0.407, 8);
    tail.rotation.set(0.29, -0.25 * s, 0);
    bird.add(tail,
      blob(cream, 0.23 * s, 0.334, 0.65, 0.167, 0.18, 0.163),
      blob(0x162034, 0.237 * s, 0.325, 0.765, 0.099, 0.112, 0.085),
      blob(0xffffff, 0.237 * s - 0.025, 0.374, 0.838, 0.03, 0.031, 0.02, 6),
    );
  }
  const wing = new THREE.Group();
  wing.add(
    blob(0x2867aa, 0.34, 0, -0.05, 0.54, 0.15, 0.43),
    blob(0x224e87, 0.62, -0.04, -0.27, 0.46, 0.112, 0.175, 8),
    blob(0x2867aa, 0.76, 0, -0.05, 0.49, 0.115, 0.18, 8),
    blob(0x3f91d1, 0.78, 0.034, 0.16, 0.58, 0.12, 0.168, 8),
  );
  return { bird, wing };
}

// Background silhouettes keep their proportions and colours while the
// small modelling details fall below a pixel at driving distance.
function distantTree(name) {
  const g = new THREE.Group();
  g.add(block(bark, 0, 1.5, 0, 0.74, 4, 0.73, 0.18));
  if (name === 'fir') {
    for (const [y, r, paint] of [[3.6, 3.1, 0x276954], [5.8, 2.62, 0x318165], [8.2, 1.98, 0x479765]]) {
      const cone = mesh(new THREE.ConeGeometry(r, 5.4, 8), paint);
      cone.position.y = y;
      g.add(cone);
    }
  } else if (name === 'apple') {
    g.add(blob(0x69a746, 0, 4.95, 0, 3.84, 2.53, 3.32, 8), blob(0x99c94c, 0, 6.59, 0, 2.4, 1.99, 2.36, 7));
  } else g.add(blob(0x94b841, 0, 6.9, 0, 2.26, 4.71, 1.98, 8));
  return g;
}

export function natureModels() {
  return {
    apple: appleTree(), poplar: poplarTree(), fir: firTree(), bush: berryBush(),
    appleFar: distantTree('apple'), poplarFar: distantTree('poplar'), firFar: distantTree('fir'),
    poppies: flowerBed(false, 0xee513f),
    flowers: flowerBed(false), sunflowers: flowerBed(true), tuft: blades(),
    cloud: cloudBank(), balloon: balloon(), ...bluebird(),
  };
}
