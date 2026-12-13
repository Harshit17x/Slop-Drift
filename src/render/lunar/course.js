import * as THREE from 'three';
import { MeshBuffer } from '../road/MeshBuffer.js';
import { createRandom } from '../../world/noise.js';

// Race light guides are inset in the road and follow the exact banking.
// The two dimmer bands make the line readable without post-processing bloom.
function edgeStrips(road) {
  const strips = new MeshBuffer({ colors: true });
  const tint = road.name === 'farside' ? [0.3, 1, 0.55] : road.name === 'tycho' ? [0.65, 0.36, 1] : [0.12, 0.78, 1];
  for (const side of [-1, 1]) {
    const base = strips.vertexCount;
    for (let i = 0; i < road.count; i++) {
      const point = (offset, r, g, b) => {
        const w = (road.halfWidth[i] - offset) * side;
        strips.vertex(road.px[i] + road.rx[i] * w, road.py[i] + road.bank[i] * w + 0.016,
          road.pz[i] + road.rz[i] * w, 0, 0, r, g, b);
      };
      const [r, g, b] = tint;
      point(0, r * 0.15, g * 0.15, b * 0.15);
      point(0.06, r, g, b);
      point(0.18, r * 0.6 + 0.4, g * 0.6 + 0.4, b * 0.6 + 0.4);
      point(0.26, r * 0.15, g * 0.15, b * 0.15);
    }
    for (let i = 0; i < road.count; i++) {
      const a = base + i * 4, b = base + ((i + 1) % road.count) * 4;
      for (let k = 0; k < 3; k++) strips.quad(a + k, b + k, b + k + 1, a + k + 1);
    }
  }
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, toneMapped: false });
  const edges = new THREE.Mesh(strips.build(), material);
  edges.name = road.name + ' edge lights';
  return edges;
}

// Two batches for all the beacons and arrows, one dark casing and one luminous inlay.
export function guideLights(group, road) {
  group.add(edgeStrips(road));
  const panels = new MeshBuffer(), lights = new MeshBuffer();
  const f = {};
  let nextSign = 0;
  for (let s = 0; s < road.length; s += 12) {
    road.frameAt(s, f);
    const turn = Math.sign(f.curvature);
    for (const side of [-1, 1]) {
      const sign = side === -turn && Math.abs(f.curvature) > 1 / 130 && s >= nextSign;
      const w = side * (f.halfWidth + (sign ? 2.5 : 1.55));
      const x = f.x + w * f.rx, z = f.z + w * f.rz, y = f.y + w * f.ry;
      const box = (buf, height, width, halfH, depth) => buf.box(x, y + height, z,
        f.rx * width, 0, f.rz * width, 0, halfH, 0, f.tx * depth, 0, f.tz * depth);
      box(panels, 0.27, 0.16, 0.46, 0.16);
      box(lights, 0.53, 0.107, 0.25, 0.17);
      box(lights, 0.82, 0.14, 0.05, 0.14);
      if (!sign) continue;
      nextSign = s + 40;
      // Turn the board inward so the arrows face the approaching driver.
      const rx = f.rx * 0.92 + turn * f.tx * 0.39;
      const rz = f.rz * 0.92 + turn * f.tz * 0.39;
      const tx = rz, tz = -rx;
      panels.box(x, y + 1.61, z, rx * 1.74, 0, rz * 1.74, 0, 0.88, 0, tx * 0.09, 0, tz * 0.09);
      for (let k = -1; k <= 1; k++) {
        const vertex = (u, h) => lights.vertex(x + rx * (k + turn * u) - tx * 0.11,
          y + 1.61 + h, z + rz * (k + turn * u) - tz * 0.11);
        for (const dy of [-0.65, 0.65]) lights.quad(vertex(-0.46, dy), vertex(-0.04, dy), vertex(0.47, 0), vertex(0.05, 0));
      }
    }
  }
  const cases = new THREE.Mesh(panels.build(), new THREE.MeshStandardMaterial({ color: 0x242935 }));
  cases.name = 'Beacon cases';
  cases.userData.shadow = true;
  const amber = new THREE.Mesh(lights.build(), new THREE.MeshBasicMaterial({
    color: 0xffad36, side: THREE.DoubleSide, toneMapped: false,
  }));
  amber.name = 'Amber chevrons';
  group.add(cases, amber);
}

// Reuse the same jagged basalt geometry across the lap. Near-verge fragments
// are decorative. Large boulders remain physical at every quality setting.
export function basalt(world, obstacles) {
  const random = createRandom(world.config.seed + 12);
  const rock = new THREE.DodecahedronGeometry(1, 0);
  const pos = rock.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const radius = 0.94 + 0.29 * Math.sin(13 * x + 7 * z + 17 * y);
    pos.setXYZ(i, x * radius, y * radius, z * radius);
  }
  rock.computeVertexNormals();
  const count = 3800;
  const mesh = new THREE.InstancedMesh(rock, new THREE.MeshStandardMaterial({ roughness: 1 }), count);
  const roads = world.roads;
  const obj = new THREE.Object3D(), tint = new THREE.Color(), f = {}, nearest = {};
  mesh.name = 'Basalt';
  mesh.userData.shadow = true;
  let placed = 0;
  for (let i = 0; i < count; i++) {
    const road = roads[i % roads.length];
    road.frameAt(random() * road.length, f);
    const size = i < 900 ? 0.65 + random() ** 3 * 6.4 : 0.1 + random() ** 3 * 0.7;
    const w = (random() < 0.5 ? -1 : 1) * (f.halfWidth + 3.4 + size * 2 + random() ** 2 * (i < 900 ? 120 : 28));
    const x = f.x + f.rx * w, z = f.z + f.rz * w;
    world.locate(x, z, nearest);
    if (nearest.roadId >= 0 && nearest.distance < nearest.halfWidth + 3 + size * 1.5) continue;
    const y = world.grid.heightAt(x, z);
    obj.position.set(x, y - size * 0.14, z);
    obj.rotation.set(random() * 0.65, random() * 6.28, random() * 0.95);
    obj.scale.set(size, size * (0.52 + random() * 0.46), size * (0.64 + random() * 0.5));
    obj.updateMatrix();
    mesh.setMatrixAt(placed, obj.matrix);
    mesh.setColorAt(placed++, tint.setHex(0x898993).multiplyScalar(0.22 + random() * 0.84));
    if (size > 0.85) obstacles.push(x, z, size * 0.88);
  }
  mesh.count = placed;
  mesh.computeBoundingSphere();
  return mesh;
}
