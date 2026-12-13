import * as THREE from 'three';
import { MeshBuffer } from '../road/MeshBuffer.js';

// Bake the components of an assembly into a lit mesh and an unlit light mesh.
// Local coordinates also let the spacecraft bank and turn as one object.
class Model {
  constructor() {
    this.shell = new MeshBuffer({ colors: true });
    this.lamps = new MeshBuffer({ colors: true });
  }

  part(geometry, tint, x, y, z, rx = 0, ry = 0, rz = 0, luminous = false) {
    const mesh = luminous ? this.lamps : this.shell;
    const color = new THREE.Color(tint);
    geometry.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    const pos = geometry.attributes.position;
    const start = mesh.vertexCount;
    for (let i = 0; i < pos.count; i++) {
      mesh.vertex(pos.getX(i), pos.getY(i), pos.getZ(i), 0, 0, color.r, color.g, color.b);
    }
    if (geometry.index) for (const i of geometry.index.array) mesh.indices.push(start + i);
    else for (let i = 0; i < pos.count; i++) mesh.indices.push(start + i);
    geometry.dispose();
  }

  box(color, x, y, z, w, h, d, tilt = 0, glow = false) {
    this.part(new THREE.BoxGeometry(w, h, d), color, x, y, z, tilt, 0, 0, glow);
  }

  tube(color, x, y, z, upper, lower, length, angle = 0, glow = false) {
    this.part(new THREE.CylinderGeometry(upper, lower, length, 16), color, x, y, z, angle, 0, 0, glow);
  }

  finish(name) {
    const group = new THREE.Group();
    group.name = name;
    const solid = new THREE.Mesh(this.shell.build(), new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.57, metalness: 0.16, side: THREE.DoubleSide,
    }));
    solid.userData.shadow = true;
    const lights = new THREE.Mesh(this.lamps.build(), new THREE.MeshBasicMaterial({
      vertexColors: true, toneMapped: false, side: THREE.DoubleSide,
    }));
    group.add(solid, lights);
    return group;
  }
}

const WHITE = 0xe4e7e9, EDGE = 0x949eae, DARK = 0x222937, GLASS = 0x0b2138;
const GOLD = 0xfa7324, ICE = 0x86edff;
const AXIS = Math.PI * 0.5;

// The nose points down -Z. Each cross section is [z, half-width, height, centre y].
function fuselage(model, tint, rings) {
  const mesh = model.shell;
  const c = new THREE.Color(tint);
  const profile = [[-0.6, 1], [0.6, 1], [1, 0.1], [0.65, -1], [-0.65, -1], [-1, 0.1]];
  const point = (i, k) => {
    const [z, w, h, y] = rings[i];
    const [u, v] = profile[k % 6];
    return mesh.vertex(w * u, y + v * h, z, 0, 0, c.r, c.g, c.b);
  };
  for (let i = 1; i < rings.length; i++) {
    for (let k = 0; k < 6; k++) mesh.quad(point(i - 1, k), point(i, k), point(i, k + 1), point(i - 1, k + 1));
  }
}

// Swept wings and raked vertical stabilisers.
function foil(model, color, points, offset) {
  const c = new THREE.Color(color);
  const v = (i, t) => {
    const p = points[i % 4];
    return model.shell.vertex(p[0] + offset[0] * t, p[1] + offset[1] * t, p[2], 0, 0, c.r, c.g, c.b);
  };
  model.shell.quad(v(0, 0), v(1, 0), v(2, 0), v(3, 0));
  model.shell.quad(v(3, 1), v(2, 1), v(1, 1), v(0, 1));
  for (let i = 0; i < 4; i++) model.shell.quad(v(i, 0), v(i, 1), v(i + 1, 1), v(i + 1, 0));
}

export function surveyShip() {
  const ship = new Model();
  fuselage(ship, WHITE, [[-17, 0.08, 0.06, -0.25], [-10, 2.1, 1, 0], [-1, 4.5, 2, 0],
    [7.5, 4.8, 1.8, 0], [10, 3.4, 1, 0], [10.1, 0.01, 0.01, 0]]);
  fuselage(ship, GLASS, [[-12, 0.25, 0.1, 0.55], [-6, 2, 1.05, 1.3], [-3, 1.8, 0.8, 1.4], [-1, 1, 0.2, 1.7]]);
  ship.box(DARK, 0, -1.68, 3.5, 4.8, 0.55, 10);
  for (const side of [-1, 1]) {
    const x = side * 5;
    foil(ship, WHITE, [[side * 2, 0, -8], [side * 16, 0.55, 8], [side * 16, 0.55, 10],
      [side * 2, 0, 7]], [0, -0.65]);
    foil(ship, GOLD, [[side * 12, 0.34, 3.3], [side * 13.2, 0.4, 4.7], [side * 13.2, 0.4, 9.52],
      [side * 12, 0.34, 9.3]], [0, -0.75]);
    foil(ship, WHITE, [[x, 1, 2], [x * 1.43, 6.6, 10], [x * 1.43, 6.6, 12],
      [x, 1, 9]], [side * 0.46, 0]);
    ship.tube(EDGE, x, 0, 0, 2.18, 1.45, 8, AXIS);
    ship.tube(GLASS, x, 0, -4, 1.48, 1.15, 0.8, AXIS);
    ship.tube(WHITE, x, 0, 5, 2.1, 2.28, 7.2, AXIS);
    ship.tube(GOLD, x, 0, 5.8, 2.27, 2.27, 0.76, AXIS);
    ship.tube(DARK, x, 0, 9.2, 1.7, 2.18, 2.7, AXIS);
    ship.tube(ICE, x, 0, 10.6, 1.43, 1.42, 0.32, AXIS, true);
    ship.tube(0xf0ffff, x, 0, 11.5, 0.7, 1, 1.8, AXIS, true);
    ship.box(ICE, side * 15.8, 0.2, 9, 0.4, 0.8, 2.3, 0, true);
    ship.box(ICE, side * 1.6, -2, 3.5, 0.25, 0.15, 7, 0, true);
  }
  const craft = ship.finish('Survey shuttle');
  const jet = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying float t;
      void main() {
        t = uv.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `varying float t;
      void main() { gl_FragColor = vec4(.08, .68, 1., .67 * (1. - t) * (1. - t)); }`,
  });
  const cone = new THREE.CylinderGeometry(0.03, 1.45, 17, 16, 1, true).rotateX(AXIS);
  for (const side of [-1, 1]) {
    const flame = new THREE.Mesh(cone, jet);
    flame.position.set(side * 5, 0, 19.2);
    craft.add(flame);
  }
  return craft;
}

export function outpost() {
  const base = new Model();
  // Geodesic observation dome with a band of lit windows.
  base.tube(DARK, 0, -1, 0, 8, 10, 7);
  base.tube(WHITE, 0, 2.5, 0, 8, 8.5, 2.6);
  base.tube(ICE, 0, 4.2, 0, 7.6, 7.6, 0.9, 0, true);
  base.tube(DARK, 0, 4.9, 0, 7.9, 7.9, 0.7);
  base.part(new THREE.IcosahedronGeometry(7.6, 2).scale(1, 0.88, 1), WHITE, 0, 4.9, 0);
  for (let i = 0; i < 14; i++) {
    const a = i * Math.PI / 7;
    base.box(EDGE, Math.cos(a) * 7.6, 4, Math.sin(a) * 7.6, 0.5, 2, 0.5);
  }
  for (const side of [-1, 1]) {
    base.box(EDGE, 0, 2, side * 11, 5.6, 5.2, 10);
    base.box(DARK, 0, -1.3, side * 16, 10.2, 6, 9.6);
    base.box(WHITE, 0, 3.1, side * 16, 9.7, 4.2, 9.2);
    base.box(GOLD, 0, 4.8, side * 16, 9.85, 0.6, 9.3);
    for (const x of [-4.9, 4.9]) {
      base.box(GLASS, x, 3.1, side * 16, 0.2, 1.4, 8.3);
      for (let i = -3; i <= 3; i++) base.box(ICE, x * 1.03, 3.1, side * 16 + i, 0.1, 0.63, 0.75, 0, true);
    }
  }
  // Deep-space dish and feed tripod on the roof.
  base.tube(DARK, 0, 8, -16, 0.66, 2, 6);
  const tilt = -0.92;
  const dish = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(2.6, 0.4),
    new THREE.Vector2(5.5, 2.3), new THREE.Vector2(5.6, 2.45)], 24);
  base.part(dish, WHITE, 0, 10, -16, tilt);
  base.tube(EDGE, 0, 11.6, -18, 0.13, 0.24, 5.7, tilt);
  base.tube(GOLD, 0, 13.2, -20.15, 0.55, 0.5, 1.4, tilt);
  base.tube(EDGE, 0, 13.2, 16, 0.14, 0.55, 17);
  for (let i = 0; i < 3; i++) base.box(WHITE, 0, 13 + i * 2.5, 16, 4.8 - i, 0.27, 0.3);
  base.tube(0xff7332, 0, 22, 16, 0.34, 0.34, 0.98, 0, true);
  return base.finish('Relay station');
}

export function solarArray() {
  const panel = new Model();
  panel.tube(EDGE, 0, 0.5, 0, 0.28, 0.48, 5.6);
  panel.box(WHITE, 0, 3.4, 0, 12.4, 0.23, 6.3, 0.45);
  for (let i = 0; i < 6; i++) {
    for (const side of [-1, 1]) panel.box(0x183065, i * 2 - 5, 3.58 - side * 0.655, side * 1.27, 1.92, 0.19, 2.92, 0.45);
  }
  panel.box(ICE, 0, 2, -0.3, 0.45, 0.15, 0.15, 0, true);
  return panel.finish('Solar array');
}
