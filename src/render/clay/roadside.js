import * as THREE from 'three';
import { blob, block } from './model.js';

const cream = 0xffefc3, red = 0xd94737, honey = 0xffbd30;

function chevron(turn) {
  const model = new THREE.Group();
  model.add(block(0x6a3c2f, 0, 0.77, 0, 0.31, 2.34, 0.34, 0.14),
    block(0x563142, 0, 1.99, 0, 2.08, 1.77, 0.31, 0.15),
    block(honey, 0, 1.99, 0.15, 1.88, 1.57, 0.18, 0.08));
  for (const k of [-1, 1]) {
    const half = block(0x462833, -turn * 0.035, 1.99 + k * 0.238, 0.255, 0.97, 0.32, 0.16, 0.07);
    half.rotation.z = -turn * k * 0.67;
    model.add(half);
  }
  return model;
}

function bunting() {
  const model = new THREE.Group();
  const cord = x => 6.95 + 0.023 * x * x;
  const points = [];
  for (let x = -9; x <= 9; x++) points.push(new THREE.Vector3(x, cord(x), 0));
  model.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 24, 0.066, 6),
    new THREE.MeshBasicMaterial({ color: 0x6f3e31 })));
  for (const x of [-9, 9]) {
    model.add(block(0x8f5138, x, 3.62, 0, 0.37, 10.65, 0.4, 0.14),
      blob(honey, x, 8.95, 0, 0.45, 0.53, 0.45));
  }
  const paints = [red, honey, 0x4da7af, cream];
  for (let i = 0; i < 15; i++) {
    const x = (i - 7) * 1.14;
    const flag = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.08, 1.24, 8),
      new THREE.MeshBasicMaterial({ color: paints[i % paints.length] }));
    flag.scale.z = 0.19;
    flag.rotation.set(0.19 + 0.14 * Math.sin(i), 0, 0.043 * x);
    flag.position.set(x, cord(x) - 0.56, -0.09);
    model.add(flag);
    const bulb = blob(honey, x + 0.55, cord(x + 0.55) - 0.11, 0.06, 0.15, 0.2, 0.15, 7);
    bulb.name = 'window';
    model.add(bulb);
  }
  return model;
}

export function roadsideModels() {
  return {
    dash: block(cream, 0, 0, 0, 2.65, 0.085, 0.26, 0.042),
    kerb: block(cream, 0, 0, 0, 1.99, 0.18, 0.49, 0.089),
    redKerb: block(red, 0, 0, 0, 1.99, 0.18, 0.49, 0.089),
    left: chevron(-1), right: chevron(1), bunting: bunting(),
    hill: blob(0xffffff, 0, 0, 0, 1, 1, 1, 22),
  };
}

// The clay strips are pressed nearly flush. Place each on the actual banked
// cross-section, with shorter blocks on the inside of a corner.
export function markRoad(road, sectors, add) {
  const matrix = new THREE.Object3D();
  const count = Math.round(road.length / 8) * 4;
  let lastBoard = -100;
  for (let i = 0; i < count; i++) {
    const s = i * road.length / count;
    const f = road.frameAt(s, {});
    const yaw = Math.atan2(f.rx, f.rz);
    const grade = Math.atan(f.grade);
    const tough = sectors.some(p => p.difficulty === 'tough' && s >= p.from && s < p.to);
    const strip = (name, lateral) => {
      matrix.position.set(f.x + f.rx * lateral, f.y + f.ry * lateral + 0.006, f.z + f.rz * lateral);
      matrix.rotation.set(-Math.atan(f.bank), yaw, grade, 'YZX');
      matrix.scale.x = 1 - lateral * f.curvature;
      matrix.updateMatrix();
      add(name, matrix.matrix.clone());
    };
    if (i % 4 === 0) strip('dash', 0);
    if (!tough && i % 4 !== 0) continue;
    for (const side of [-1, 1]) strip(tough && i % 2 ? 'redKerb' : 'kerb', (f.halfWidth + 0.17) * side);
    if (!tough || Math.abs(f.curvature) < 1 / 57 || s - lastBoard < 13) continue;
    lastBoard = s;
    const turn = Math.sign(f.curvature);
    const lateral = -(f.halfWidth + 2.1) * turn;
    matrix.position.set(f.x + f.rx * lateral, f.y + f.ry * lateral - 0.09, f.z + f.rz * lateral);
    matrix.rotation.set(0, yaw - Math.PI / 2 + turn * 0.39, 0);
    matrix.scale.x = 1;
    matrix.updateMatrix();
    add(turn > 0 ? 'right' : 'left', matrix.matrix.clone());
  }
}
