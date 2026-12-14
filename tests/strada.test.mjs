import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { getCar } from '../src/vehicle/cars.js';
import { ModelCar } from '../src/render/ModelCar.js';
import { CarLights } from '../src/render/CarLights.js';
import { CarDamage } from '../src/render/CarDamage.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as THREE from 'three';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('Strada GLB structural contract & ModelCar runtime verification', async () => {
  // 1. Verify raw GLB file and cleanup
  const stradaGlbPath = path.join(rootDir, 'src/assets/cars/strada.glb');
  const oldRawPath = path.join(rootDir, 'src/assets/cars/sf90_pink_glossy_clean_glass.glb');
  const rootSf90Path = path.join(rootDir, 'cars/sf90_pink_glossy_clean_glass.glb');
  
  assert.strictEqual(fs.existsSync(oldRawPath), false, 'Raw unprocessed sf90 copy should not exist in src/assets/cars/');
  assert.strictEqual(fs.existsSync(rootSf90Path), true, 'cars/sf90_pink_glossy_clean_glass.glb must exist at project root');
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

  // No baked scan images. Check the tiling surface maps embedded in the model.
  const images = jsonChunk.images || [];
  for (const img of images) {
    assert.ok(!img.name || !img.name.includes('car_baked_texture'), `Found baked texture image: ${img.name}`);
  }
  const expectedImageNames = [
    'carbon-albedo', 'carbon-normal', 'tyre-albedo', 'tyre-normal',
    'tyre-rough', 'disc-albedo', 'disc-normal', 'disc-rough', 'grille'
  ];
  const actualImageNames = images.map(img => img.name).filter(Boolean);
  for (const exp of expectedImageNames) {
    assert.ok(actualImageNames.includes(exp), `Missing Strada texture image: ${exp}`);
  }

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

  // Verify materials match getCar('strada').finish keys symmetrically
  const stradaCar = getCar('strada');
  const finishKeys = Object.keys(stradaCar.finish);
  const jsonMaterials = (jsonChunk.materials || []).map(m => m.name).filter(Boolean);
  assert.strictEqual(jsonMaterials.length, finishKeys.length, `Material count mismatch: json ${jsonMaterials.length}, finish ${finishKeys.length}`);
  for (const key of finishKeys) {
    assert.ok(jsonMaterials.includes(key), `Material ${key} from strada finish must exist in GLB`);
  }
  for (const mat of jsonMaterials) {
    assert.ok(finishKeys.includes(mat), `Material ${mat} in GLB must be present in finish keys`);
  }

  // Verify Strada_Glass alphaMode and side
  const glassMatJson = (jsonChunk.materials || []).find(m => m.name === 'Strada_Glass');
  assert.ok(glassMatJson, 'Strada_Glass material must exist in JSON');
  assert.strictEqual(glassMatJson.alphaMode, 'BLEND', 'Strada_Glass must have BLEND alphaMode');
  assert.strictEqual(glassMatJson.doubleSided, undefined, 'Strada_Glass should not be doubleSided');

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
  for (const name of ['Strada_Carbon', 'Strada_Tyre', 'Strada_Disc']) {
    assert.ok(modelCar.materials.find(m => m.name === name)?.normalMap, name + ' keeps its normal map');
  }
  assert.ok(modelCar.materials.find(m => m.name === 'Strada_Grille')?.map, 'Grille keeps the honeycomb texture');
  assert.ok(modelCar.chassis.getObjectByName('Strada_ExteriorCabin'), 'ModelCar should have Strada_ExteriorCabin');
  assert.strictEqual(modelCar.glowStrips.length > 0, true, 'ModelCar should have underglow strips');

  // Verify glass material on runtime model
  let glassMeshFound = false;
  modelCar.chassis.traverse(o => {
    if (o.isMesh && o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m.name === 'Strada_Glass') {
          glassMeshFound = true;
          assert.strictEqual(m.side, THREE.FrontSide, 'Strada_Glass must have FrontSide culling');
          assert.strictEqual(m.transparent, true, 'Strada_Glass must be transparent');
        }
      }
    }
  });
  assert.ok(glassMeshFound, 'Strada_Glass mesh found in runtime model');

  // Verify underglow strips match strada.underglow bounds
  assert.strictEqual(modelCar.glowStrips.length, 4, 'ModelCar should have 4 underglow strips');
  const [leftStrip, rightStrip, frontStrip, rearStrip] = modelCar.glowStrips;
  assert.ok(Math.abs(leftStrip[0].x + 0.94) < 1e-4 && Math.abs(rightStrip[0].x - 0.94) < 1e-4, 'Underglow sideX matches 0.94 m');
  assert.ok(Math.abs(frontStrip[0].z + 2.14) < 1e-4 && Math.abs(rearStrip[0].z - 1.98) < 1e-4, 'Underglow frontZ=-2.14 and rearZ=1.98');

  // Verify calipers mounted on modelCar wheelPivots, NOT inside spinning wheels, and left/right X symmetry
  const corners = [
    ['frontLeft', 'FL'], ['frontRight', 'FR'], ['rearLeft', 'RL'], ['rearRight', 'RR'],
  ];
  for (const [side, tag] of corners) {
    const pivot = modelCar.wheelPivots.get(side);
    const wheel = modelCar.wheels.get(side);
    assert.ok(pivot, `wheelPivot_${side} exists on modelCar`);
    assert.ok(wheel, `wheel_${side} exists on modelCar`);
    assert.strictEqual(Boolean(wheel.getObjectByName(`caliper_${tag}`)), false, `caliper_${tag} must NOT be inside spinning wheel_${side}`);

    let foundCaliper = false;
    pivot.traverse(child => {
      if (child.isMesh && child.name && child.name.toLowerCase().includes('caliper')) {
        foundCaliper = true;
      }
    });
    assert.strictEqual(foundCaliper, true, `caliper_${tag} mesh must be attached directly to wheelPivot_${side}`);
  }

  const flPivot = modelCar.wheelPivots.get('frontLeft');
  const frPivot = modelCar.wheelPivots.get('frontRight');
  const rlPivot = modelCar.wheelPivots.get('rearLeft');
  const rrPivot = modelCar.wheelPivots.get('rearRight');
  assert.ok(Math.abs(flPivot.position.x + frPivot.position.x) < 1e-4, 'Front wheel pivots X must be symmetric');
  assert.ok(Math.abs(rlPivot.position.x + rrPivot.position.x) < 1e-4, 'Rear wheel pivots X must be symmetric');

  // Verify CarLights passing modelCar
  const lights = new CarLights(modelCar, 'strada');
  assert.ok(lights.highStop, 'CarLights should have highStop (CHMSL)');
  assert.strictEqual(lights.hasMeshWith(lights.reverses), true, 'CarLights must have reverse meshes');
  assert.strictEqual(modelCar.chassis.getObjectByName('ReverseLamp'), undefined, 'Zero fallback ReverseLamp plane created');

  lights.setHeadlights(2);
  for (let i = 0; i < 30; i += 1) lights.update({ braking: true, reversing: true, night: true }, 1 / 60);
  assert.ok(lights.highStop.emissiveIntensity > 3, `CHMSL lights under braking (${lights.highStop.emissiveIntensity.toFixed(2)})`);
  assert.ok(modelCar.reverseLampMaterial.emissiveIntensity > 2, `Reverse lamp GLB material lights in reverse (${modelCar.reverseLampMaterial.emissiveIntensity.toFixed(2)})`);

  // Verify CarDamage skips non-paint meshes while genuinely denting Strada_Paint
  const damageScene = new THREE.Scene();
  damageScene.add(modelCar);
  const carVisual = { model: modelCar, cockpit: null };
  const damage = new CarDamage({ scene: damageScene, world: { sampleGround: () => {} } });
  damage.attach(carVisual);

  assert.ok(damage.meshes.length > 0, 'CarDamage should track meshes');
  const nonPaintKeywords = ['glass', 'alcantara', 'engine', 'headlamp', 'tail', 'reverse', 'caliper'];
  let paintEntry = null;
  for (const part of damage.meshes) {
    const meshName = part.mesh.name.toLowerCase();
    const matName = (Array.isArray(part.mesh.material) ? part.mesh.material[0]?.name : part.mesh.material?.name || '').toLowerCase();
    if (matName.includes('strada_paint')) paintEntry = part;
    for (const kw of nonPaintKeywords) {
      assert.strictEqual(meshName.includes(kw), false, `Damage mesh name ${meshName} must not contain ${kw}`);
      assert.strictEqual(matName.includes(kw), false, `Damage material name ${matName} must not contain ${kw}`);
    }
  }
  assert.ok(paintEntry, 'CarDamage must track Strada_Paint mesh');

  let glassMesh = null;
  modelCar.chassis.traverse(o => {
    if (o.isMesh && !Array.isArray(o.material) && o.material?.name === 'Strada_Glass') glassMesh = o;
  });
  assert.ok(glassMesh, 'Glass mesh located');
  const paintBefore = Float32Array.from(paintEntry.mesh.geometry.attributes.position.array);
  const glassBefore = Float32Array.from(glassMesh.geometry.attributes.position.array);

  modelCar.updateMatrixWorld(true);
  damage.update(0.2, {
    impact: 14,
    impactPoint: { x: 0, y: 0.45, z: -2.35 },
    impactNormal: { x: 0, y: 0, z: 1 },
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    velocity: new THREE.Vector3(0, 0, -14),
  });

  const paintAfter = paintEntry.mesh.geometry.attributes.position.array;
  const glassAfter = glassMesh.geometry.attributes.position.array;
  let maxPaintMove = 0;
  for (let i = 0; i < paintBefore.length; i += 1) {
    maxPaintMove = Math.max(maxPaintMove, Math.abs(paintAfter[i] - paintBefore[i]));
  }
  assert.ok(maxPaintMove > 0.05 && damage.level > 0, `Strada_Paint must deform on impact (moved ${maxPaintMove.toFixed(3)} m)`);
  assert.ok(glassAfter.every((v, i) => v === glassBefore[i]), 'Strada_Glass must stay byte-identical on impact');

  // Clean disposal
  damage.dispose();
  lights.dispose();
  modelCar.dispose();

  console.log('All upgraded Strada GLB and ModelCar contract assertions passed successfully.');
});
