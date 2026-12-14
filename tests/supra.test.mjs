import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getCar } from '../src/vehicle/cars.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { createGLTFLoader } from '../src/render/gltf.js';
import { ModelCar } from '../src/render/ModelCar.js';
import { CarLights } from '../src/render/CarLights.js';
import { moveSupraStick } from '../src/render/SupraCockpit.js';

const car = getCar('supra');
const vehicle = new Vehicle({ tuning: car.tuning });
const d = vehicle.drivetrain;
const dt = 1 / 120;
const step = (rpm, throttle = 1, shift = 0) => d.update(dt, rpm / d.wheelRpm(1, d.gear), throttle, false, shift, 1);
const hold = (rpm, throttle, frames) => {
  for (let i = 0; i < frames; i++) step(rpm, throttle);
};

assert.equal(d.gearCount, 6);
assert.equal(d.t.frontDriveShare, 0);
assert.equal(d.t.shiftTime, car.sound.shiftCut);
assert.equal(d.t.idleRpm, car.sound.idleRpm);
assert.equal(d.torqueAt(4000), car.specs.peakTorqueNm);
assert.equal(Math.round(d.torqueAt(5600) * 5600 * Math.PI / 30000), car.specs.peakPowerKw);
assert.deepEqual(car.sound.synth.firing, [0, 120, 240, 360, 480, 600]);
assert.equal(car.sound.fires, 3);
assert.ok(step(0) > 0 && !d.clutchEngaged);
hold(3000, 1, 150);
assert.ok(d.primary > .99 && d.secondary === 0);
const initial = step(5000);
assert.ok(d.clutchEngaged);
hold(5000, 1, 200);
assert.ok(d.secondary > .99 && d.turboLoad > .99);
assert.ok(d.driveForce > initial * 1.12, 'second turbo restores the full-load curve');
assert.ok(step(5000, 0) < 0, 'engine braking on lift');
hold(5000, 0, 60);
assert.ok(d.turboLoad < .1);
assert.equal(step(5100, 1, 1), 0, 'shift cuts torque');
assert.ok(d.gear === 2 && d.shifted);
hold(5450, 1, 40);
step(5450, 1, -1);
assert.ok(d.gear === 2 && !d.shifted, 'prevent an over-rev on downshift');
assert.equal(step(7600), 0);
assert.ok(d.limiter && d.engineRpm === 6900);
step(2700, 1, -1);
assert.ok(d.gear === 1 && d.shifted);
d.reset();
assert.equal(d.turboLoad, 0);

const cabin = { shiftStick: { rotation: { x: 0, z: 0 } }, handbrakeLever: { rotation: {} } };
const gates = new Set();
for (const gear of ['R', 'N', 1, 2, 3, 4, 5, 6]) {
  for (let frame = 55; frame >= 0; frame--) moveSupraStick(cabin, { gear, timer: frame * dt, pull: 0 }, dt);
  const { x, z } = cabin.shiftStick.rotation;
  gates.add([Math.round(x * 100), Math.round(z * 100)].join(','));
}
assert.equal(gates.size, 8);

globalThis.self ??= globalThis;
const bytes = await readFile(new URL('../src/assets/cars/supra.glb', import.meta.url));
const { scene } = await createGLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
const build = () => new ModelCar({ template: scene, car });
const model = build(), peer = build();
assert.ok(model.paintable && model.bonnet && !model.engineBay.visible);
model.setBonnet(1);
assert.ok(model.engineBay.visible && model.bonnet.rotation.x > 1);
assert.ok(!peer.engineBay.visible && peer.bonnet.rotation.x === 0);
model.spinFan(dt, 4200);
assert.ok(model.coolingFan.rotation.z !== peer.coolingFan.rotation.z);
model.setBonnet(0);
assert.ok(!model.engineBay.visible && model.bonnet.rotation.x === 0);
for (const [i, key] of ['frontLeft', 'frontRight', 'rearLeft', 'rearRight'].entries()) {
  const pivot = model.wheelPivots.get(key);
  const caliper = model.getObjectByName('caliper_' + ['FL','FR','RL','RR'][i]);
  assert.equal(caliper.parent, pivot);
  for (const axis of ['x', 'y', 'z']) {
    assert.ok(Math.abs(pivot.position[axis] - vehicle.wheelLayout[i][axis]) < .001, key + ' ' + axis);
  }
}
const lamps = new CarLights(model, 'supra');
const { main, left, right } = model.auxLamps;
lamps.cycle();
assert.ok(lamps.lenses[0].emissiveIntensity > 0 && !main.emissiveIntensity);
lamps.cycle();
assert.ok(main.emissiveIntensity && !peer.auxLamps.main.emissiveIntensity);
lamps.toggleSignal(-1);
assert.ok(left.emissiveIntensity && !right.emissiveIntensity);
lamps.update({ night: true, braking: true, reversing: true }, .4);
assert.ok(!left.emissiveIntensity && lamps.highStop.emissiveIntensity && lamps.reverses[0].emissiveIntensity);
lamps.toggleSignal(2);
assert.ok(left.emissiveIntensity && right.emissiveIntensity);
lamps.dispose();
model.dispose();
peer.dispose();
console.log('Supra Mk4 drivetrain, shifter, GLB, bonnet, wheel placement and lights passed.');
