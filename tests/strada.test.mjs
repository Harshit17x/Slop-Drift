import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'path';
import { getCar, CARS } from '../src/vehicle/cars.js';
import { ModelCar } from '../src/render/ModelCar.js';
import { CarLights } from '../src/render/CarLights.js';
import { CarDamage } from '../src/render/CarDamage.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as THREE from 'three';

test('Strada GLB structural contract & ModelCar runtime verification', async () => {
  // 1. Verify raw GLB file and cleanup
  const stradaGlbPath = path.resolve('src/assets/cars/strada.glb');
  const oldRawPath = path.resolve('src/assets/cars/sf90_pink_glossy_clean_glass.glb');
  
  assert.strictEqual(fs.existsSync(oldRawPath), false, 'Raw unprocessed sf90 copy should not exist in src/assets/cars/');
  assert.strictEqual(fs.existsSync(stradaGlbPath), true, 'strada.glb must exist');
  
  const glbStat = fs.statSync(stradaGlbPath);
  assert.ok(glbStat.size < 560000, `strada.glb size ${glbStat.size} B must be < 560 KB`);

  // Parse GLB binary header & JSON chunk
  const buf = fs.readFileSync(stradaGlbPath);
  assert.strictEqual(buf.readUInt32LE(0), 0x46546C67, 'GLB magic header');
  const jsonLen = buf.readUInt32LE(12);
  const jsonChunk = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  
  const extensionsUsed = jsonChunk.extensionsUsed || [];
  assert.ok(extensionsUsed.includes('EXT_meshopt_compression'), 'Must use EXT_meshopt_compression');
  assert.ok(extensionsUsed.includes('KHR_mesh_quantization'), 'Must use KHR_mesh_quantization');

  // Verify zero car_baked_texture images
  const images = jsonChunk.images || [];
  for (const img of images) {
    assert.ok(!img.name || !img.name.includes('car_baked_texture'), `Found baked texture image: ${img.name}`);
  }

  // Verify textures/images embedded in glb
  const texturesDir = path.resolve('src/assets/cars/strada_maps');
  // Textures are packed into GLB
  assert.ok(jsonChunk.textures.length >= 8, `Expected at least 8 textures in glb, found ${jsonChunk.textures.length}`);

  // Verify required nodes
  const nodeNames = (jsonChunk.nodes || []).map(n => n.name).filter(Boolean);
  const requiredNodes = [
    'body', 'Strada_ExteriorCabin',
    'wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR',
    'caliper_FL', 'caliper_FR', 'caliper_RL', 'caliper_RR'
  ];
  for (const req of requiredNodes) {
    assert.ok(nodeNames.includes(req), `Missing required GLB node: ${req}`);
  }

  // Verify materials match getCar('strada').finish keys
  const stradaCar = getCar('strada');
  const finishKeys = Object.keys(stradaCar.finish);
  const jsonMaterials = (jsonChunk.materials || []).map(m => m.name).filter(Boolean);
  for (const key of finishKeys) {
    assert.ok(jsonMaterials.includes(key), `Material ${key} from strada finish must exist in GLB`);
  }

  // Verify Strada_Glass alphaMode and side
  const glassMat = (jsonChunk.materials || []).find(m => m.name === 'Strada_Glass');
  assert.ok(glassMat, 'Strada_Glass material must exist');
  assert.strictEqual(glassMat.alphaMode, 'BLEND', 'Strada_Glass must have BLEND alphaMode');
  assert.strictEqual(glassMat.doubleSided, undefined, 'Strada_Glass should not be doubleSided');

  // 2. Real Three.js runtime contract check
  globalThis.self ??= globalThis;
  globalThis.createImageBitmap ??= async () => ({ width: 2, height: 2, close() {} });

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  
  const gltf = await new Promise((resolve, reject) => {
    loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', resolve, reject);
  });

  const carDef = getCar('strada');
  const modelCar = new ModelCar({ template: gltf.scene, car: carDef, ...carDef });
  
  assert.ok(modelCar.paintMaterials.length > 0, 'ModelCar should have paint materials');
  assert.ok(modelCar.rimMaterials.length > 0, 'ModelCar should have rim materials');
  assert.ok(modelCar.lensMaterials.length > 0, 'ModelCar should have lens materials');
  assert.ok(modelCar.tailMaterial, 'ModelCar should have tail material');
  assert.ok(modelCar.reverseLampMaterial, 'ModelCar should have reverse lamp material');
  assert.ok(modelCar.chassis.getObjectByName('Strada_ExteriorCabin'), 'ModelCar should have Strada_ExteriorCabin');
  assert.strictEqual(modelCar.glowStrips.length > 0, true, 'ModelCar should have underglow strips');

  // Verify calipers mounted on pivots, not wheels
  for (const side of ['FL', 'FR', 'RL', 'RR']) {
    const wheel = gltf.scene.getObjectByName(`wheel_${side}`);
    const caliper = gltf.scene.getObjectByName(`caliper_${side}`);
    assert.ok(wheel, `wheel_${side} exists`);
    assert.ok(caliper, `caliper_${side} exists`);
    assert.notStrictEqual(wheel.children.includes(caliper), true, `caliper_${side} must not be a child of wheel_${side}`);
  }

  // Verify CarLights
  const lights = new CarLights(gltf.scene, 'strada');
  assert.ok(lights.highStop, 'CarLights should have highStop (CHMSL)');

  // Verify CarDamage skips glass/cabin/optics/calipers while denting paint
  const damageScene = new THREE.Scene();
  damageScene.add(modelCar);
  const carVisual = { model: modelCar, cockpit: null };
  const damage = new CarDamage({ scene: damageScene, world: { sampleGround: () => {} } });
  damage.attach(carVisual);
  assert.ok(damage.meshes.length > 0, 'CarDamage should track meshes');
  for (const part of damage.meshes) {
    const name = part.mesh.name.toLowerCase();
    assert.strictEqual(name.includes('glass'), false, 'Damage must skip glass');
    assert.strictEqual(name.includes('cabin'), false, 'Damage must skip cabin');
    assert.strictEqual(name.includes('lamp'), false, 'Damage must skip lamps');
    assert.strictEqual(name.includes('lens'), false, 'Damage must skip lenses');
    assert.strictEqual(name.includes('caliper'), false, 'Damage must skip calipers');
  }
  
  console.log('All Strada GLB and ModelCar contract assertions passed successfully.');
});
