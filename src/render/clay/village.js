// "An orchard village where a giant doughnut marks the bakery and a daisy turns the mill."
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { sd, op, sculpt, handmade, noise3 } from '../../vendor/claymation/claykit.js';
import { block, blob } from './model.js';

const cream = 0xffefc5, butter = 0xffcd75, berry = 0xd74740, plum = 0x7f3f39;
const teal = 0x368581, blue = 0x516499, pane = 0x284855, wood = 0x834429;
const turn = Math.PI * 2;

function mount(parent, child, x, y, z, yaw = 0) {
  child.position.set(x, y, z);
  child.rotation.y = yaw;
  parent.add(child);
  return child;
}

function pressed(geometry, color) {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const d = noise3(x * 0.8, y, z, 11);
    pos.setXYZ(i, x + d * 0.055, y - d * 0.085, z + d * 0.055);
  }
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color }));
}

function pot(color, profile) {
  return pressed(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24), color);
}

// Rounded gingerbread profiles pressed into a mould and sliced across the ridge.
function slab(color, outline, depth, bevel) {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3,
  });
  geometry.translate(0, 0, -depth / 2);
  geometry.deleteAttribute('normal');
  geometry.deleteAttribute('uv');
  return pressed(mergeVertices(geometry), color);
}

function windowFrame(round = false) {
  const frame = new THREE.Group();
  if (round) {
    frame.add(blob(wood, 0, 0, 0, 1.04, 1.04, 0.24, 12));
  } else {
    frame.add(block(wood, 0, 0, 0, 1.86, 2.05, 0.36, 0.17),
      block(berry, 0, -1, 0.08, 2.2, 0.24, 0.6, 0.1));
  }
  const glass = round ? blob(pane, 0, 0, 0.11, 0.84, 0.84, 0.22, 12)
    : block(pane, 0, 0, 0.16, 1.48, 1.69, 0.22, 0.1);
  glass.name = 'window';
  frame.add(glass, block(cream, 0, 0, 0.29, 1.69, 0.14, 0.18, 0.07),
    block(cream, 0, 0, 0.28, 0.14, 1.78, 0.18, 0.07));
  return frame;
}

function frontDoor(house, z, paint) {
  const arch = [[-0.99, -0.65], [-0.99, 2.13], [-0.8, 2.64], [-0.49, 2.91],
    [0.1, 3.04], [0.6, 2.85], [0.91, 2.47], [0.99, 2.04], [0.99, -0.65]];
  mount(house, slab(wood, arch, 0.18, 0.2), 0, 0, z);
  mount(house, slab(paint, arch, 0.19, 0.18), 0, 0, z + 0.24).scale.set(0.84, 0.93, 1);
  const glass = blob(pane, 0, 2.08, z + 0.49, 0.48, 0.48, 0.12);
  glass.name = 'window';
  house.add(glass,
    blob(butter, 0.59, 1.2, z + 0.54, 0.19, 0.19, 0.18),
    block(0xc6865b, 0, -0.15, z + 0.53, 2.99, 0.79, 1.4, 0.25));
}

function chimney(house, x, y) {
  const stack = mount(house, new THREE.Group(), x, y, -1.53);
  stack.rotation.z = -0.09;
  stack.add(block(plum, 0, -1.6, 0, 1.27, 3.8, 1.26, 0.25),
    block(berry, 0, 0, 0, 1.74, 0.62, 1.7, 0.25),
    blob(0x522f31, 0, 0.28, 0, 0.58, 0.09, 0.56));
}

function house(barn, window, porthole) {
  const group = new THREE.Group();
  const ridge = barn
    ? [[-4.93, 4], [-3.47, 6.9], [0.58, 8.41], [3.53, 6.94], [4.93, 4]]
    : [[-4.93, 4.14], [-3.23, 5.13], [-0.51, 7.94], [0.03, 7.85], [2.73, 5.52], [4.93, 4.02]];
  const wall = [[-3.96, -1], [-3.96, 4.76], ...ridge.slice(1, -1), [3.96, 4.75], [3.96, -1]];
  group.add(slab(barn ? butter : cream, wall, 6.35, 0.34),
    block(barn ? plum : 0xc67650, 0, -0.4, 0, 8.81, 2.18, 7.2, 0.32));
  // The lower lip is visible underneath the overhang at driving height.
  const roof = [...ridge, ...ridge.slice().reverse().map(([x, y]) => [x, y + 0.38])];
  mount(group, slab(barn ? pane : plum, roof, 7.8, 0.21), 0, -0.24, 0);
  group.add(slab(barn ? teal : berry, roof, 8, 0.33));
  chimney(group, barn ? -2.93 : 2.56, barn ? 8.86 : 8.26);
  mount(group, porthole.clone(), barn ? 0.35 : -0.26, barn ? 5.67 : 5.38, 3.53);
  for (const side of [-1, 1]) {
    mount(group, window.clone(), side * 2.75, 2.51, 3.55);
    for (const z of [-1.59, 1.59]) {
      mount(group, window.clone(), side * 4.32, 2.31, z, side * Math.PI / 2);
    }
    // Raised rolls accent the change of pitch along the eaves.
    const [x, y] = ridge[side < 0 ? 1 : ridge.length - 2];
    group.add(block(barn ? 0x53a499 : 0xf2694b, x, y + 0.56, 0, 0.64, 0.54, 8.41, 0.26));
  }
  if (barn) {
    group.add(block(wood, 0, 1.55, 3.59, 3.27, 4.28, 0.37, 0.17),
      block(berry, 0, 1.54, 3.76, 2.92, 3.93, 0.34, 0.16));
    for (const sign of [-1, 1]) {
      const brace = block(cream, 0, 1.83, 3.95, 0.27, 4.07, 0.21, 0.1);
      brace.rotation.z = sign * 0.68;
      group.add(brace);
    }
  } else {
    frontDoor(group, 3.57, teal);
    for (const x of [-2.75, 2.75]) {
      group.add(block(teal, x, 1.23, 3.88, 2.14, 0.56, 0.75, 0.2));
      for (let i = -1; i <= 1; i++) {
        group.add(blob(0x619148, x + 0.58 * i, 1.61, 3.99, 0.44, 0.28, 0.37, 8),
          blob(i ? berry : butter, x + 0.61 * i, 1.87, 4.1, 0.22, 0.22, 0.21, 7));
      }
    }
  }
  return group;
}

function doughnut() {
  const sign = new THREE.Group();
  const base = sd.torus(0, 0, 0, 1.32, 0.62);
  const glaze = op.skin(base, (x, y, z) => 0.19 - y + 0.15 * Math.sin(9 * Math.atan2(z, x)), 0.1, 0.09);
  for (const [shape, color] of [[base, 0xe48a38], [glaze, 0xf4899a]]) {
    const geometry = sculpt(handmade(shape, { size: 0.64, amount: 0.045 }),
      [-2.3, -1, -2.3, 2.3, 1, 2.3], { detail: 4, aoReach: 0.35 });
    const ring = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, vertexColors: true }));
    ring.rotation.x = Math.PI / 2;
    sign.add(ring);
  }
  for (let i = 0; i < 15; i++) {
    const a = i * turn / 15;
    const r = 1.32 + 0.19 * Math.sin(9 * i);
    const sprinkle = blob([cream, butter, teal][i % 3], r * Math.cos(a), r * Math.sin(a), 0.69, 0.21, 0.082, 0.11, 6);
    sprinkle.rotation.z = i * 1.16;
    sign.add(sprinkle);
  }
  return sign;
}

function bakery(window) {
  const shop = new THREE.Group();
  shop.add(pot(butter, [[4, -1.28], [4.28, 0.3], [4.1, 4.3], [3.7, 4.8], [0, 4.8]]),
    pot(blue, [[0, 4.05], [4.76, 4.05], [5.12, 4.27], [5.08, 4.67],
      [4.29, 5.76], [3.02, 6.59], [1.5, 7.04], [0, 7.17]]));
  frontDoor(shop, 4.18, berry);
  for (let i = 0; i < 24; i++) {
    const a = i * turn / 24;
    mount(shop, blob(i % 2 ? cream : berry, 0, 0, 0, 0.77, 0.56, 0.58, 9),
      4.62 * Math.sin(a), 4.05, 4.62 * Math.cos(a), a);
    if (i && i % 3 === 0) mount(shop, window.clone(), 4.18 * Math.sin(a), 2.04, 4.18 * Math.cos(a), a);
  }
  mount(shop, doughnut(), -0.24, 8.31, 0.9, -0.18);
  return shop;
}

function windmill(window, porthole) {
  const mill = new THREE.Group();
  mill.userData.pivot = [0, 14.4, 6.4];
  mill.add(pot(cream, [[5.5, -1.3], [5.4, 0.5], [4.3, 8], [3.36, 15.3], [0, 15.4]]),
    pot(berry, [[0, 15], [4.25, 15], [4.61, 15.34], [4.45, 16.05],
      [3.44, 17.24], [1.34, 18.63], [0.31, 20.13], [0, 20.29]]),
    pot(wood, [[0, 6.3], [5.67, 6.3], [5.85, 6.62], [5.81, 7.08], [0, 7.08]]),
    blob(butter, 0, 20.34, 0, 0.73, 0.81, 0.73),
    block(wood, 0, 14.4, 4.68, 1.22, 1.25, 3.7, 0.53));
  frontDoor(mill, 5.24, berry);
  for (let i = 0; i < 8; i++) {
    const a = turn * i / 8;
    const x = Math.sin(a), z = Math.cos(a);
    mount(mill, porthole.clone(), 3.95 * x, 10.6, 3.95 * z, a);
    if (i) mount(mill, window.clone(), 5.09 * x, 3.01, 5.09 * z, a);
  }
  return mill;
}

function blades() {
  const rotor = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Group();
    blade.rotation.z = Math.PI * i / 2;
    blade.add(block(wood, 0, 5.13, 0, 0.57, 10.78, 0.59, 0.26),
      block(cream, 1, 6.84, 0, 2.25, 7.53, 0.42, 0.2),
      block(berry, 1, 9.7, 0, 2.37, 0.78, 0.49, 0.19),
      block(butter, 1, 8.74, 0, 2.39, 0.43, 0.49, 0.19));
    rotor.add(blade);
  }
  for (let i = 0; i < 8; i++) {
    const a = turn * i / 8;
    const petal = blob(cream, 1.13 * Math.sin(a), 1.13 * Math.cos(a), 0.48, 0.49, 0.91, 0.35);
    petal.rotation.z = -a;
    rotor.add(petal);
  }
  rotor.add(blob(butter, 0, 0, 0.76, 0.96, 0.96, 0.63, 15));
  return rotor;
}

function fence() {
  const group = new THREE.Group();
  const picket = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 1.42, 2, 6), new THREE.MeshBasicMaterial({ color: cream }));
  picket.scale.z = 0.71;
  for (let i = -3; i <= 3; i++) {
    const slat = mount(group, picket.clone(), i * 5 / 7, 0.47 + 0.068 * Math.sin(i * 5), 0.12);
    slat.rotation.z = 0.038 * Math.sin(i * 2);
  }
  for (const y of [0.27, 0.94]) group.add(block(0xf4ce91, 0, y, 0, 5.1, 0.21, 0.16, 0.07));
  return group;
}

export function villageModels() {
  const window = windowFrame(), porthole = windowFrame(true);
  return {
    cottage: house(false, window, porthole), bakery: bakery(window), farmhouse: house(true, window, porthole),
    mill: windmill(window, porthole), sails: blades(), fence: fence(),
  };
}
