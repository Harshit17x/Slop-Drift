import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// A pinch and a dent on each primitive. Continuous in local space so duplicated
// vertices along UV seams stay together. Materials become vertex paint at batching.
function press(geometry, color, x, y, z, amount) {
  const p = geometry.attributes.position;
  const seed = 3.1 * x + y * 1.7 + z;
  for (let i = 0; i < p.count; i++) {
    const a = p.getX(i), b = p.getY(i), c = p.getZ(i);
    const pinch = Math.sin(3 * a + 2 * b + seed) * Math.cos(4 * c - b)
      + 0.5 * Math.sin(5 * b + c - seed);
    const k = 1 + amount * pinch;
    p.setXYZ(i, a * k, b * k, c * k);
  }
  const part = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color }));
  part.position.set(x, y, z);
  return part;
}

export function blob(color, x, y, z, rx, ry, rz, segments = 10) {
  const geometry = new THREE.SphereGeometry(1, segments, Math.max(3, Math.round(segments * 0.65)));
  const part = press(geometry, color, x, y, z, 0.048);
  part.scale.set(rx, ry, rz);
  return part;
}

export function block(color, x, y, z, w, h, d, radius) {
  return press(new RoundedBoxGeometry(w, h, d, 1, radius), color, x, y, z, 0.018);
}
