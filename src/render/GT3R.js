import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Model space, metres. The offsets follow the compressed 992 shell in gt3r.glb.
// Assemble once per GLB, sharing geometry across the garage, player and peers.
// ModelCar copies the materials so lamp and paint changes stay local.
const prepared = new WeakSet();
const V = (x, y, z) => new T.Vector3(x, y, z);
const TAU = Math.PI * 2;

function batch(parent) {
  const buckets = new Map();
  function add(material, geometry) {
    if (!buckets.has(material)) buckets.set(material, []);
    buckets.get(material).push(geometry.index ? geometry.toNonIndexed() : geometry);
  }
  function finish() {
    for (const [material, parts] of buckets) {
      const mesh = new T.Mesh(mergeGeometries(parts), material);
      mesh.name = material.name;
      parent.add(mesh);
    }
  }
  return { add, finish };
}

function box(w, h, d, x, y, z, radius = 0) {
  const g = radius ? new RoundedBoxGeometry(w, h, d, 1, radius) : new T.BoxGeometry(w, h, d);
  return g.translate(x, y, z);
}

function tube(points, radius, closed = false) {
  return new T.TubeGeometry(new T.CatmullRomCurve3(points, closed), points.length * 2, radius, 6, closed);
}

function metal(name, color, metalness, roughness) {
  const mat = new T.MeshStandardMaterial({ color, metalness, roughness });
  mat.name = 'GT3R_' + name;
  return mat;
}

function lamp(name, color, emissive, role) {
  const mat = metal(name, color, 0.18, 0.24);
  mat.emissive.setHex(emissive);
  mat.emissiveIntensity = 0;
  mat.userData = { gtLamp: name, role, lens: role === 'lens', idleEmissive: 0 };
  return mat;
}

// Normal of the sloping optical face points up, out and forward. Put every
// guide, bezel and projector in that plane, on top of a recessed dark bowl.
function headlamp(add, side, m) {
  const frame = new T.Matrix4().makeRotationFromEuler(new T.Euler(0.84, -side * 0.32, 0, 'YXZ'));
  frame.setPosition(side * 0.687, 0.706, -1.813);
  const mount = (mat, g) => {
    // Roll the outer edge into the fender instead of floating above it.
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      p.setZ(i, p.getZ(i) + 1.48 * x * x + 0.48 * y * y - 0.02);
    }
    g.computeVertexNormals();
    add(mat, g.applyMatrix4(frame));
  };
  const ellipse = (mat, rx, ry, z, r, y = 0) => mount(mat, new T.TorusGeometry(1, r / rx, 6, 48)
    .scale(rx, ry, rx).translate(0, y, z));
  mount(m.dark, new T.SphereGeometry(1, 36, 16).scale(0.157, 0.192, 0.082).translate(0, 0, 0.037));
  ellipse(m.alloy, 0.145, 0.177, -0.001, 0.004);
  ellipse(m.dark, 0.153, 0.187, 0.014, 0.008);
  mount(m.cover, new T.SphereGeometry(1, 32, 12, 0, TAU, 0, Math.PI / 2)
    .rotateX(-Math.PI / 2).scale(0.15, 0.183, 0.079));
  for (const x of [-0.077, 0.077]) {
    for (const y of [-0.089, 0.089]) {
      const tilt = Math.sign(x * y) * -0.18;
      mount(m.alloy, box(0.066, 0.036, 0.024, 0, 0, 0, 0.009).rotateZ(tilt).translate(x, y, -0.021));
      mount(m.Guide, box(0.054, 0.021, 0.014, 0, 0, 0, 0.006).rotateZ(tilt).translate(x, y, -0.036));
    }
  }
  for (const [y, r, mat] of [[0.023, 0.049, m.Projector], [-0.065, 0.026, m.Main]]) {
    ellipse(m.alloy, r + 0.006, r + 0.006, -0.046, 0.005, y);
    mount(mat, new T.SphereGeometry(r, 24, 12).scale(1, 1, 0.34).translate(0, y, -0.048));
  }
}

// Stations sampled along the lamp line, including the wrap onto the quarter panels.
const rear = [[0,2.27], [.15,2.268], [.32,2.249], [.48,2.215], [.54,2.195],
  [.6,2.166], [.65,2.125], [.70,2.076], [.75,2.021], [.8,1.956], [.85,1.886]];

function rearStrip(add, mat, side, from, to, y, radius, offset) {
  const points = rear.slice(from, to).map(([x,z]) => V(side * x, y, z + offset));
  add(mat, tube(points, radius));
}

// The original glazing includes the upper half of each door mirror. Cover it
// with a shaped pod and a rear-facing inset shared with the cockpit feed.
export function mirrorFace(side, depth = 0) {
  return new T.CircleGeometry(1, 32).scale(0.103, 0.042, 1)
    .translate(0, 0, depth).rotateY(-side * 0.51).translate(side * 0.9, 0.899, -0.181);
}

function doorMirror(add, side, m) {
  const pod = new T.SphereGeometry(1, 32, 16, 0, TAU, 0, Math.PI / 2)
    .rotateX(-Math.PI / 2).scale(0.12, 0.057, 0.126)
    .rotateY(-side * 0.51).translate(side * 0.9, 0.899, -0.181);
  add(m.dark, pod);
  add(m.dark, new T.CircleGeometry(1, 32).scale(0.12, 0.057, 1)
    .rotateY(-side * 0.51).translate(side * 0.9, 0.899, -0.181));
  add(m.steel, mirrorFace(side, 0.002));
}

function rearBody(add, side, m) {
  rearStrip(add, m.dark, side, 0, 12, 0.625, 0.038, -0.006);
  rearStrip(add, m.Tail, side, 0, 12, 0.637, 0.01, 0.033);
  rearStrip(add, m.Stop, side, 4, 11, 0.613, 0.011, 0.034);
  rearStrip(add, m.Reverse, side, 2, 4, 0.61, 0.009, 0.032);
  const indicator = side < 0 ? m.Left : m.Right;
  rearStrip(add, indicator, side, 7, 12, 0.63, 0.009, 0.053);
  const brow = [V(side * 0.52, 0.47, -2.19), V(side * 0.6, 0.47, -2.13),
    V(side * 0.68, 0.47, -2.068), V(side * 0.76, 0.47, -2.008)];
  add(m.dark, tube(brow, 0.016));
  add(indicator, tube(brow.map(p => p.clone().add(V(0, 0, -0.013))), 0.007));
  const x = side * 0.124;
  // Twin stainless exhausts. Leave a rolled metal rim around the black bore.
  add(m.alloy, new T.CylinderGeometry(0.066, 0.061, 0.115, 32, 1, true)
    .rotateX(Math.PI / 2).translate(x, 0.35, 2.238));
  add(m.alloy, new T.TorusGeometry(0.063, 0.005, 6, 32).translate(x, 0.35, 2.294));
  add(m.dark, new T.CircleGeometry(0.06, 32).translate(x, 0.35, 2.287));
  for (let i = 0; i < 4; i++) {
    add(m.grille, box(0.296, 0.009, 0.037, 0, 0, 0).rotateY(side * 0.19)
      .translate(side * 0.418, 0.34 + i * 0.036, 2.208));
  }
}

function brakes(template, wheel, front, side, m) {
  // Measured from each wheel origin. Rotors, bells and slots turn with
  // the hub. The caliper follows the steering/suspension pivot only.
  const rotor = batch(wheel);
  const radius = front ? 0.195 : 0.185;
  const face = (g, offset) => g.rotateY(side * Math.PI / 2).translate(side * offset, 0, 0);
  rotor.add(m.steel, face(new T.RingGeometry(0.091, radius, 48), 0.070));
  rotor.add(m.dark, face(new T.CircleGeometry(0.094, 32), 0.073));
  for (let i = 0; i < 24; i++) {
    const angle = TAU * i / 24;
    rotor.add(m.dark, box(0.002, 0.05, 0.003, 0, 0, 0)
      .rotateX(0.36).translate(side * 0.071, radius - 0.034, 0).rotateX(angle));
    if (i % 2 === 0) rotor.add(m.alloy, face(new T.CircleGeometry(0.005, 6), 0.075)
      .translate(0, 0.082, 0).rotateX(angle));
  }
  rotor.finish();
  const fixed = new T.Group();
  fixed.name = wheel.name.replace('wheel_', 'caliper_');
  fixed.position.copy(wheel.position);
  template.add(fixed);
  const caliper = batch(fixed);
  const z = (front ? 1 : -1) * (radius - 0.036);
  caliper.add(m.caliper, box(0.04, front ? 0.182 : 0.15, 0.073, side * 0.076, 0, z, 0.018));
  for (const y of front ? [-0.05,0,0.05] : [-0.033,0.033]) {
    caliper.add(m.caliper, face(new T.CylinderGeometry(0.021, 0.022, 0.016, 12)
      .rotateX(Math.PI / 2), 0.093).translate(0, y, z));
  }
  caliper.finish();
}

export function prepareGT3R(template) {
  if (prepared.has(template)) return;
  const body = template.getObjectByName('body');
  if (!body) return;
  const old = [];
  body.traverse(node => {
    if (['GT3R_Lens', 'GT3R_LightGuide', 'GT3R_Iron'].includes(node.material?.name)) old.push(node);
  });
  for (const part of old) part.removeFromParent();
  const m = {
    Left: lamp('Left', 0x482807, 0xff6603),
    Right: lamp('Right', 0x482807, 0xff6603),
    cover: metal('OpticalCover', 0x88a9ba, 0.35, 0.12),
    dark: metal('Satin', 0x12171e, 0.19, 0.44),
    grille: metal('Louvre', 0x343b40, 0.48, 0.38),
    alloy: metal('Machined', 0xb6bec6, 0.78, 0.28),
    steel: metal('Rotor', 0x828183, 0.72, 0.49),
    caliper: metal('Caliper', 0xb82715, 0.37, 0.4),
    Guide: lamp('Guide', 0x9daeb4, 0xe6f4ff, 'lens'),
    Projector: lamp('Projector', 0x334851, 0xe5f2ff, 'lens'),
    Main: lamp('Main', 0x223746, 0xe4edff),
    Tail: lamp('Tail', 0x710617, 0xff0b0b, 'tail'),
    Stop: lamp('Stop', 0x500710, 0xff0905),
    Reverse: lamp('Reverse', 0x697077, 0xf4f7ff, 'reverse'),
    Rain: lamp('Rain', 0x620406, 0xff0c03),
  };
  m.dark.side = T.DoubleSide;
  Object.assign(m.cover, { transparent: true, opacity: 0.19, depthWrite: false });
  const { add, finish } = batch(body);
  // A ramp joins the six original strakes to the floor and closes the
  // open space under the rear bumper.
  add(m.dark, box(1.6, 0.052, 3.47, 0, 0.145, 0));
  add(m.dark, box(1.54, 0.049, 0.62, 0, 0, 0, 0.018).rotateX(-0.139).translate(0, 0.177, 1.947));
  add(m.dark, box(1.37, 0.096, 0.38, 0, 0.244, 2.02, 0.025));
  add(m.dark, box(0.159, 0.087, 0.053, 0, 0.47, 2.226, 0.009));
  for (const y of [0.449, 0.47, 0.491]) {
    for (let i = -3; i <= 3; i++) add(m.Rain, box(0.015, 0.015, 0.006, i * 0.019, y, 2.254));
  }
  // Follow the curvature of the engine lid between the two wing mounts.
  for (const [i, y] of [0.958, 0.946, 0.933, 0.922, 0.91, 0.9, 0.891, 0.887].entries()) {
    const z = 1.54 + i * 0.04;
    add(m.dark, tube([V(-0.31, y - 0.009, z), V(0, y + 0.005, z), V(0.31, y - 0.009, z)], 0.013));
  }
  for (const side of [-1, 1]) {
    headlamp(add, side, m);
    doorMirror(add, side, m);
    rearBody(add, side, m);
    // Front wheel arch pressure relief vents.
    for (const [z, a, b, c] of [[-1.42, .829, .813, .78], [-1.34, .836, .824, .793],
      [-1.26, .839, .829, .802], [-1.18, .841, .834, .806], [-1.1, .843, .836, .805]]) {
      add(m.dark, tube([V(side * .76, a, z), V(side * .81, b, z), V(side * .88, c, z)], .019));
    }
    // Carbon rocker, inner bumper returns, door pull and bonnet fasteners.
    add(m.dark, box(0.29, 0.32, 0.123, side * 0.746, 0.342, -1.743, 0.034));
    add(m.dark, box(0.25, 0.244, 0.11, side * 0.736, 0.397, 1.764, 0.03));
    add(m.dark, box(0.14, 0.077, 1.78, side * 0.892, 0.162, 0, 0.018));
    add(m.dark, box(0.028, 0.029, 0.148, side * 0.859, 0.683, 0.438, 0.011));
    add(m.alloy, new T.CylinderGeometry(0.021, 0.021, 0.012, 16)
      .rotateX(-0.21).translate(side * 0.465, 0.783, -1.59));
    for (const front of [true, false]) {
      const name = 'wheel_' + (front ? 'F' : 'R') + (side < 0 ? 'L' : 'R');
      const wheel = template.getObjectByName(name);
      if (!wheel) continue;
      // Discard the smaller baked rotor and slots now covered by the race disc.
      for (const part of [...wheel.children]) {
        if (['GT3R_Iron', 'GT3R_Vent'].includes(part.material?.name)) part.removeFromParent();
      }
      brakes(template, wheel, front, side, m);
      const { y, z } = wheel.position;
      add(m.dark, new T.CylinderGeometry(y + 0.032, y + 0.032, 0.345, 40, 1, true,
        -Math.PI * 0.17, Math.PI * 1.34).rotateZ(Math.PI / 2)
        .translate(side * 0.768, y, z));
      // Close the gap between the inner liner and the irregular scanned arch.
      add(m.dark, new T.RingGeometry(y + 0.015, y + 0.076, 48, 1, -0.42, Math.PI + 0.84)
        .rotateY(side * Math.PI / 2).translate(side * 0.935, y, z));
      add(m.dark, new T.CircleGeometry(y + 0.043, 40).rotateY(side * Math.PI / 2)
        .translate(side * 0.593, y + 0.039, z));
    }
  }
  add(m.dark, tube([V(-0.46,0.872,-0.615), V(-0.12,0.862,-0.734), V(0.29,0.867,-0.69)], 0.009));
  finish();
  prepared.add(template);
}
