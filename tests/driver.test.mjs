import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as T from 'three';
import { getPaint } from '../src/config.js';
import { CARS } from '../src/vehicle/cars.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { CarVisual } from '../src/render/CarVisual.js';
import { CarDamage } from '../src/render/CarDamage.js';
import { loadCarModels } from '../src/render/ModelCar.js';

// Exercise the real GLB layouts without a browser or a network connection.
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
globalThis.ProgressEvent ??= class {};
const originalFetch = globalThis.fetch;
globalThis.fetch = async request => {
  const url = new URL(request.url ?? request);
  if (url.protocol === 'blob:') return originalFetch(request);
  assert.equal(url.protocol, 'file:');
  return new Response(await readFile(url));
};
await loadCarModels(CARS.filter(car => car.model).map(car => car.id));
globalThis.fetch = originalFetch;
const ctx = new Proxy({}, { get: () => () => ctx });
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };

const dt = 1/60;
for (const car of CARS) {
  const vehicle = new Vehicle({ tuning: car.tuning });
  const visual = new CarVisual({ carId: car.id, deferCockpit: true, wheelLayout: vehicle.wheelLayout });
  assert.equal(visual.carId,car.id);
  const driver = visual.model.driver;
  assert.equal(visual.cockpit,null);
  assert.equal(driver.parent,visual.model.chassis);
  assert.equal(Math.sign(driver.head.position.x), car.id === 'thar' ? 1 : -1);
  const damage = new CarDamage({ scene: new T.Scene() });
  damage.attach(visual);
  assert.ok(!damage.meshes.some(({mesh}) => driver.getObjectById(mesh.id)));

  // Use the actual compressed shell. Small triangles used to quantize
  // accumulated normals to zero all over the car on the first hit.
  visual.setLook({ paint: getPaint('ember') });
  const paint = visual.model.bodyMaterial;
  const u = paint.userData.carPaintUniforms;
  visual.setNight(true);
  assert.equal(u.uNightFill.value, 1);
  visual.setHeadlights(false);
  assert.equal(u.uNightFill.value, 1);
  const shell = damage.meshes.find(({ mesh }) => mesh.material === paint && mesh.geometry.attributes.position.count > 1000);
  assert.ok(shell, car.id);
  const original = shell.mesh.geometry;
  visual.model.updateWorldMatrix(true, true);
  const point = new T.Vector3().fromBufferAttribute(original.attributes.position, 0).applyMatrix4(shell.mesh.matrixWorld);
  for (let hit = 0; hit < 2; hit++) {
    damage.hit({ impact: 9, impactPoint: point, impactNormal: new T.Vector3(0, 0, 1), velocity: new T.Vector3() });
    assert.ok(Number.isFinite(shell.mesh.geometry.boundingSphere.radius));
    assert.ok(shell.offsets.some(x => x > 0));
    assert.equal(shell.original, original);
    const n = shell.mesh.geometry.attributes.normal;
    const originalN = original.attributes.normal;
    const v = new T.Vector3();
    for (let i = 0; i < n.count; i++) {
      if (shell.offsets[i]) continue;
      v.fromBufferAttribute(n, i);
      assert.ok(Math.abs(v.x - originalN.getX(i)) < 1e-6 && Math.abs(v.y - originalN.getY(i)) < 1e-6
        && Math.abs(v.z - originalN.getZ(i)) < 1e-6, car.id + ' untouched panel normal ' + i);
    }
    assert.equal(shell.mesh.material, paint);
    assert.equal(u._wantedSkinUrl, getPaint('ember').skinUrl);
  }
  damage.repair();
  assert.equal(shell.mesh.geometry, original);
  damage.dispose();
  visual.setNight(false);
  assert.equal(u.uNightFill.value, 0);

  const state = { ...vehicle.getState(), steerAngle:.15, gear:2 };
  const step = n => { for (let i=0;i<n;i++) visual.sync(state,dt); };
  step(20);
  const {motion} = driver;
  assert.ok(driver.arms[0].hand.position.y > driver.arms[1].hand.position.y);
  assert.ok(driver.head.rotation.y < 0);
  const initialTurn = motion.turn;
  visual.setInteriorView(true);
  const cockpit = visual.cockpit;
  assert.ok(cockpit.visible && !driver.visible);
  assert.equal(cockpit.motion,motion);
  step(1);
  assert.ok(Math.abs(-cockpit.wheel.rotation.z-initialTurn)<.001);
  assert.equal(motion.timer,0,'camera change does not trigger a shift');

  // Sweep both locks, checking contact in the plane of the tilted rim and
  // continuous shoulder-to-wrist reach even when the other hand is sliding.
  const held = new T.Vector3();
  for (const angle of [-1,1,0]) {
    state.steerAngle = angle;
    for (let i=0;i<48;i++) {
      step(1);
      let contacts = 0;
      for (const {hand,fore,side} of cockpit.arms) {
        const wrist = new T.Vector3(side*.018,-.058,.068).applyQuaternion(hand.quaternion).add(hand.position);
        const end = new T.Vector3(0,0,.30*fore.scale.z).applyQuaternion(fore.quaternion).add(fore.position);
        assert.ok(wrist.distanceTo(end)<1e-6);
        held.copy(hand.position).sub(cockpit.wheelMount.position)
          .applyQuaternion(cockpit.wheelMount.quaternion.clone().invert());
        if (Math.abs(held.z)<1e-5 && Math.abs(held.length()-.172)<.002) contacts++;
        assert.ok(hand.morphTargetInfluences.every(x=>x>=0 && x<=1));
      }
      assert.ok(contacts >= (motion.fixedGrips ? 2 : 1),car.id);
    }
  }

  state.gear = 3;
  step(5);
  if (cockpit.paddles) {
    assert.ok(cockpit.arms[1].hand.morphTargetInfluences[1]>.9);
    assert.ok(cockpit.paddles[1].rotation.x<0 && cockpit.paddles[0].rotation.x===0);
  }
  step(7);
  if (driver.sequential) {
    const knob = cockpit.knobLocal.clone().applyQuaternion(cockpit.shiftStick.quaternion).add(cockpit.shifter.position);
    assert.ok(cockpit.arms[1].hand.position.distanceTo(knob)<1e-6);
  } else assert.equal(motion.shift,0);
  state.handbrake = true;
  step(25);
  assert.equal(motion.brake,driver.sequential ? 1 : 0);
  if (driver.sequential) {
    const lever = cockpit.leverTopLocal.clone().applyQuaternion(cockpit.handbrakeLever.quaternion).add(cockpit.handbrake.position);
    assert.ok(cockpit.arms[1].hand.position.distanceTo(lever)<1e-6);
  }
  visual.setInteriorView(false);
  assert.ok(!cockpit.visible && driver.visible);
  state.handbrake = false;
  step(25);
  assert.equal(motion.brake,0);
  assert.equal(driver.arms[1].hand.position.x,driver.mount.position.x+driver.radius);
  visual.dispose();
  console.log(car.label, 'driver and control poses passed');
}
