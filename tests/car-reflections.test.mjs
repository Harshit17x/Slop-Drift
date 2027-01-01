import assert from 'node:assert/strict';
import * as THREE from 'three';
import { QUALITY_PRESETS } from '../src/config.js';
import { patchCarPaint, setCarPaintQuality } from '../src/render/carPaintShader.js';
import { CarReflections } from '../src/render/CarReflections.js';
import { patchUnderglow } from '../src/render/underglowLight.js';

function carModel() {
  const model = new THREE.Group();
  model.paintMaterials = [0, 1].map(mode => patchUnderglow(patchCarPaint(
    new THREE.MeshPhysicalMaterial({ clearcoat: 1, roughness: 0.15 }), { mode },
  )));
  return model;
}

const scene = new THREE.Scene();
const background = scene.background = new THREE.Color(0x445566);
const model = carModel();
const panel = model.paintMaterials[0];
const paint = panel.userData.carPaintUniforms;
const keys = new Set();
for (const quality of Object.values(QUALITY_PRESETS)) {
  setCarPaintQuality(model, quality, 'mussoorie');
  const version = panel.version;
  setCarPaintQuality(model, quality, 'mussoorie');
  assert.equal(panel.version, version, 'unchanged quality must reuse the program');
  const shader = { ...THREE.ShaderLib.physical, uniforms: {}, defines: {} };
  panel.onBeforeCompile(shader);
  keys.add(panel.customProgramCacheKey());
  assert.ok('USE_UNDERGLOW' in shader.defines);
  assert.equal('CAR_DEEP_FLAKES' in shader.defines, quality === QUALITY_PRESETS.Ultra);
  assert.equal(shader.fragmentShader.includes('uniform samplerCube uLive;'), quality.liveReflectionSize > 0);
  if (quality.liveReflectionSize) {
    const sample = shader.fragmentShader.indexOf('textureLod(uLive, R');
    assert.ok(sample > shader.fragmentShader.indexOf('#include <lights_fragment_maps>'));
    assert.ok(sample < shader.fragmentShader.indexOf('#include <lights_fragment_end>'));
  }
}
assert.equal(keys.size, 3);
const fallback = paint.uLive.value;
assert.ok(fallback.isCubeTexture && fallback.image.length === 6);

const probe = new CarReflections();
const camera = new THREE.PerspectiveCamera();
const state = { forward: new THREE.Vector3(0, 0, -1), position: new THREE.Vector3(), speed: 0 };
const sky = new THREE.Group();
const sun = new THREE.DirectionalLight();
sun.castShadow = true;
const hero = new THREE.Group();
const trees = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 101);
for (let i = 0; i < trees.count; i++) {
  trees.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i === 100 ? -90 : -8, 1, 0));
  trees.setColorAt(i, new THREE.Color(0x123456));
}
trees.visible = false;
const tile = { layer: 0, sphere: new THREE.Sphere(new THREE.Vector3(), 128), meshes: [trees], heroMeshes: [hero] };
scene.add(model, sky, sun, hero, trees);
const original = [...scene.children];
const previousTarget = {};
const faces = [];
const renderer = {
  coordinateSystem: THREE.WebGLCoordinateSystem,
  extensions: { has: name => name === 'EXT_color_buffer_float' },
  shadowMap: { enabled: true, autoUpdate: true, needsUpdate: true },
  xr: { enabled: true },
  color: background.clone(), alpha: 0.6, target: previousTarget, face: 1, mip: 2,
  getRenderTarget() { return this.target; },
  getActiveCubeFace() { return this.face; },
  getActiveMipmapLevel() { return this.mip; },
  getClearColor(out) { return out.copy(this.color); },
  getClearAlpha() { return this.alpha; },
  setClearColor(color, alpha) { this.color.set(color); this.alpha = alpha; },
  setRenderTarget(target, face, mip) { Object.assign(this, { target, face, mip }); },
  render(world, view) {
    assert.equal(world, scene);
    assert.equal(this.target, probe.target);
    assert.equal(this.alpha, 0);
    assert.equal(probe.target.texture.generateMipmaps, probe.ready || this.face === 5);
    assert.equal(scene.background, null);
    assert.ok(!this.xr.enabled && !this.shadowMap.autoUpdate && !this.shadowMap.needsUpdate);
    assert.ok(!hero.visible && !trees.visible && !sky.visible && !model.visible);
    assert.equal(game.terrain.last, view);
    if (this.face === 1 && !state.position.x) {
      const reflected = probe.batches.get(trees.geometry);
      assert.ok(reflected.visible);
      assert.equal(reflected.count, 100, 'exclude the distant instance even on a visible tile');
      assert.equal(reflected.instanceColor.getX(0), trees.instanceColor.getX(0));
    }
    faces.push(this.face);
    if (this.fail) throw new Error('injected capture failure');
  },
};
const game = {
  renderer, scene, car: { model }, state: 'running', map: { id: 'mussoorie' }, settings: { quality: 'High' },
  atmosphere: { sky, sun, timeOfDay: 'day' }, scenery: { tiles: [tile] },
  terrain: { update(view) { this.last = view; } },
};

function check(count, garage = false, dt = 1 / 60) {
  faces.length = 0;
  setCarPaintQuality(game.car.model, QUALITY_PRESETS[game.settings.quality], game.map.id);
  try {
    probe.update(game, state, camera, garage, dt);
    if (faces.length) game.terrain.update(camera);
  } finally {
    assert.deepEqual(scene.children, original);
    assert.equal(scene.background, background);
    assert.ok(scene.matrixWorldAutoUpdate && sky.visible && hero.visible && !trees.visible && model.visible);
    assert.equal(renderer.target, previousTarget);
    assert.ok(renderer.color.equals(background) && renderer.alpha === 0.6 && renderer.face === 1 && renderer.mip === 2);
    assert.ok(renderer.xr.enabled && renderer.shadowMap.autoUpdate && renderer.shadowMap.needsUpdate);
    if (faces.length) assert.equal(game.terrain.last, camera);
  }
  assert.equal(faces.length, count);
  if (count === 6) assert.deepEqual(faces, [0, 1, 2, 3, 4, 5]);
}

check(0);
sun.shadow.map = {};
check(6);
assert.equal(probe.target.width, 128);
assert.equal(probe.target.texture.type, THREE.HalfFloatType);
for (const material of model.paintMaterials) assert.equal(material.userData.carPaintUniforms.uLive.value, probe.target.texture);
check(0);
const visits = new Array(6).fill(0);
const stationary = paint.uLiveMix.value;
state.speed = 50;
for (let i = 0; i < 120; i++) {
  check(1);
  visits[faces[0]]++;
}
assert.ok(visits.every(Boolean) && visits[5] > visits[4]);
assert.ok(paint.uLiveMix.value > 0 && paint.uLiveMix.value < stationary);
const fastMix = paint.uLiveMix.value;
state.speed = 1;
check(0);
assert.ok(paint.uLiveMix.value > fastMix, 'braking to a crawl restores reflections between captures');
state.speed = 16.8;
probe.invalidate();
check(6);
assert.ok(Math.abs(paint.uLiveMix.value - stationary / 2) < 1e-6);
probe.invalidate();
check(6, false, 1 / 30);
assert.ok(Math.abs(paint.uLiveMix.value - stationary / 5) < 1e-6,
  'the same speed at half the frame rate doubles the distance between updates');
state.speed = 50;
probe.invalidate();
check(6);
// At 32 fps the probe first halves its cadence, then quarters it.
for (let i = 0; i < 15; i++) check(1, false, 1 / 32);
check(1, false, 1 / 32);
const reduced = paint.uLiveMix.value;
check(0, false, 1 / 32);
assert.ok(paint.uLiveMix.value < reduced && paint.uLiveMix.value > fastMix / 2);
for (let i = 2; i < 16; i++) check(i % 2 === 0 ? 1 : 0, false, 1 / 32);
for (let i = 0; i < 8; i++) check(i % 4 === 0 ? 1 : 0, false, 1 / 32);
assert.equal(probe.stride, 4);
check(1, false, 1 / 32);
// A teleport must refresh all faces even if the next one was deferred.
state.position.x = 15;
check(6);
assert.equal(probe.stride, 1);
check(1);
state.speed = 0;
for (let face = 0; face < 6; face++) {
  check(1);
  assert.equal(faces[0], face);
}
check(0);
for (let i = 0; i < 60; i++) check(0);
assert.equal(paint.uLiveMix.value, stationary);
state.speed = 50;
// A short burst of fast frames must not immediately undo the reduction.
probe.invalidate();
check(6);
for (let i = 0; i < 16; i++) check(1, false, 1 / 32);
assert.equal(probe.stride, 2);
for (let i = 1; i <= 128; i++) check(i % 2 === 0 ? 1 : 0, false, 1 / 64);
assert.equal(probe.stride, 1);
check(1);
game.state = 'paused';
check(0);
game.state = 'menu';
check(6, true);
assert.equal(paint.uLiveMix.value, stationary, 'garage ignores the previous driving speed');
assert.equal(probe.target.width, 256);
check(0, true);
game.atmosphere.timeOfDay = 'night';
check(6, true);
game.settings.quality = 'Ultra';
check(6, true);
assert.equal(probe.target.width, 512);
game.state = 'running';
renderer.fail = true;
assert.throws(() => check(6), /injected capture failure/);
renderer.fail = false;
check(6);
paint.uSkinFinish.value = 1;
check(0);
assert.equal(probe.target, null);
paint.uSkinFinish.value = 0;
renderer.extensions.has = () => false;
check(6);
assert.equal(probe.target.texture.type, THREE.UnsignedByteType);
let released = 0;
probe.target.addEventListener('dispose', () => released++);
probe.batches.get(trees.geometry).addEventListener('dispose', () => released++);
for (const id of ['paper', 'clay', 'pixel']) {
  game.map.id = id;
  check(0);
  assert.equal(paint.uLive.value, fallback);
  assert.equal(probe.target, null);
}
assert.equal(released, 2);
game.map.id = 'tokyo';
for (const quality of ['Low', 'Medium']) {
  game.settings.quality = quality;
  check(0);
}
probe.dispose();
console.log('Car paint quality, probe capture, visibility and resource lifetime passed');
