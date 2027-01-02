import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CarReflections } from '../src/render/CarReflections.js';

// Six isolated strips exercise every facing. The seventh crosses the
// boundary between the left and forward views and must survive in both.
const STRIP_TRIANGLES = 128;
const STRIPS = [
  [12, 1, 0], [-12, 1, 0], [0, 12, 0], [0, -12, 0],
  [0, 1, 12], [0, 1, -12], [-12, 1, -12],
];
const scene = new THREE.Scene();
const geometry = new THREE.BufferGeometry();
const vertices = [];
for (const [x, y, z] of STRIPS) {
  for (let i = 0; i < STRIP_TRIANGLES; i++) {
    vertices.push(x - .1, y, z, x + .1, y, z, x, y + .2, z + .1);
  }
}
geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
const material = new THREE.MeshBasicMaterial();
const asphaltMesh = new THREE.Mesh(geometry, material);
const groups = geometry.groups;
const group = new THREE.Group();
const trees = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 2);
trees.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-12, 1, 0));
trees.setMatrixAt(1, new THREE.Matrix4().makeTranslation(12, 1, 0));
group.add(trees);
scene.add(group, asphaltMesh);
let reads = 0;
const getMatrixAt = trees.getMatrixAt.bind(trees);
trees.getMatrixAt = (index, matrix) => {
  reads++;
  return getMatrixAt(index, matrix);
};

const probe = new CarReflections();
let submitted = 0;
const renderer = {
  coordinateSystem: THREE.WebGLCoordinateSystem,
  extensions: { has: () => false },
  shadowMap: {}, xr: {},
  getRenderTarget() {}, getActiveCubeFace() {}, getActiveMipmapLevel() {},
  getClearColor() {}, getClearAlpha() {}, setClearColor() {},
  setRenderTarget(target, face) { this.face = face; },
  render(world, view) {
    assert.equal(world, scene);
    const face = this.face;
    const direction = view.getWorldDirection(new THREE.Vector3());
    const [x, , z] = STRIPS[face];
    if (x || z) {
      assert.ok(direction.dot(new THREE.Vector3(x, 0, z).normalize()) > .999);
      const top = new THREE.Vector3(x, 3, z).project(view);
      const bottom = new THREE.Vector3(x, 0, z).project(view);
      // WebGL cube cameras use a negative field of view for texture coordinates.
      assert.ok(top.y < bottom.y, 'upright on the WebGL cube face');
    }
    if (face < 2) {
      const batch = probe.batches.get(trees.geometry);
      const matrix = new THREE.Matrix4();
      assert.equal(batch.count, 1);
      batch.getMatrixAt(0, matrix);
      assert.equal(matrix.elements[12], x, 'trees stay on the matching world side');
    }
    assert.ok(geometry.groups.length <= 1, 'a contiguous strip run stays one draw at most');
    const covers = i => geometry.groups.some(({ start, count }) =>
      start <= i * STRIP_TRIANGLES * 3 && start + count >= (i + 1) * STRIP_TRIANGLES * 3);
    assert.ok(covers(face));
    if (face === 1 || face === 5) assert.ok(covers(6), 'shared edge remains visible from either side');
    for (const range of geometry.groups) submitted += range.count / 3;
  },
};
const game = {
  renderer, scene, atmosphere: {},
  roads: { group: new THREE.Group(), asphaltMesh },
  scenery: { group, tiles: [{ layer: 0, meshes: [trees], sphere: new THREE.Sphere(new THREE.Vector3(), 32) }] },
};
const camera = new THREE.PerspectiveCamera();
probe._allocate(renderer, 128);
probe._capture(game, new THREE.Vector3(0, 0, -1), camera);
const untrimmed = STRIPS.length * STRIP_TRIANGLES * 6;
assert.ok(submitted < untrimmed / 2);
assert.equal(reads, trees.count, 'read each static tree transform once across the six faces');
assert.equal(geometry.groups, groups);
assert.equal(asphaltMesh.material, material);
assert.ok(group.visible);
console.log('Six-face strip fixture, triangles before and after clipping', untrimmed, submitted);

probe.ready = true;
probe.stillFace = -1;
const heading = new THREE.Vector3(1, 0, 0);
for (let i = 0; i < 30; i++) probe._capture(game, heading, camera);
assert.equal(reads, trees.count, 'turning does not invalidate the stationary bounds');
probe.dispose();
assert.equal(probe.instancePool.length, 0);
assert.equal(probe.surfaces.length, 0);
assert.equal(probe.batches.size, 0);
