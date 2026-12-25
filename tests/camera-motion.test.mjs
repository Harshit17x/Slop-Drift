import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { CameraRig } from '../src/render/CameraRig.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { CARS } from '../src/vehicle/cars.js';

const WORLD = { heightAt: () => 0 };
const RATES = [30, 60, 144];
const DT = 1 / 60;

function drive(car, hz, braking) {
  const dt = 1 / hz;
  const v = new Vehicle({ tuning: car.tuning });
  if (braking) {
    v.velocity.copy(v.forward).multiplyScalar(100 / 3.6);
    v.syncWheelSpeeds();
    v._writeState(1);
  }
  const rig = new CameraRig({ world: WORLD });
  rig.resize(1280, 720);
  const s = v.getState();
  const camera = rig.camera;
  const arm = () => Math.hypot(camera.position.x - s.position.x, camera.position.z - s.position.z);
  const tail = new Vector3();
  const input = braking ? { brake: 1 } : { throttle: 1 };
  rig.follow(dt, s);
  const initial = arm();
  let travel = 0;
  for (let i = 1; i <= hz * (braking ? 5 : 1); i++) {
    rig.follow(dt, v.step(dt, input));
    if (!braking) travel = Math.max(travel, arm() - initial);
    if (braking && i === hz / 2) travel = initial - arm();
    if (braking) {
      // Check the lower edge of the rear bumper all the way to rest, as the lens narrows.
      camera.updateMatrixWorld();
      tail.set(0, .085, v.tuning.inertiaBox.length / 2).applyQuaternion(s.quaternion).add(s.position).project(camera);
      assert.ok(tail.y > -.95, car.id + ' tail stays in frame');
    }
  }
  return travel;
}

for (const car of CARS) {
  const braking = RATES.map(hz => drive(car, hz, true));
  const launch = RATES.map(hz => drive(car, hz, false));
  assert.ok(Math.min(...braking) >= .6, car.id + ' chase closes in half a second');
  assert.ok(Math.min(...launch) >= .3, car.id + ' chase pulls back under power');
  for (const samples of [braking, launch]) {
    assert.ok(Math.max(...samples) - Math.min(...samples) < .025, car.id + ' consistent across frame rates');
  }
  console.log(car.id, 'minimum brake and launch travel (m)', Math.min(...braking).toFixed(3), Math.min(...launch).toFixed(3));
}

for (const mode of ['hood', 'cockpit', 'chase', 'far']) {
  const rig = new CameraRig({ world: WORLD });
  const state = new Vehicle().getState();
  rig.setMode(mode);
  rig.follow(DT, state);
  const neutral = rig.camera.position.z;
  const level = rig.camera.quaternion.clone();
  const shift = () => rig.camera.position.z - neutral;
  state.gLong = -10;
  rig.follow(DT, state);
  state.gLong = 0;
  for (let i = 0; i < 30; i++) rig.follow(DT, state);
  assert.equal(shift(), 0, 'an isolated acceleration spike is rejected');
  state.gLong = -1;
  for (let i = 0; i < 30; i++) rig.follow(DT, state);
  const head = mode === 'cockpit' || mode === 'hood';
  assert.ok(head ? shift() < -.02 && shift() > -.05 : shift() < -.6, mode + ' braking travel');
  const tilt = level.angleTo(rig.camera.quaternion);
  assert.ok(tilt > .005 && tilt < .04, mode + ' gentle braking tilt');
  state.gLong = 0;
  let last = shift();
  for (let i = 0; i < 120; i++) {
    rig.follow(DT, state);
    if (i > 0) assert.ok(shift() >= last && shift() <= 0, mode + ' soft release');
    last = shift();
  }
  assert.ok(Math.abs(last) < .0001);
  rig.snap();
  rig.follow(DT, state);
  assert.equal(shift(), 0, 'respawn clears movement');
}

// The optional countdown offset may help a launch, but full acceleration already uses the arm.
const rig = new CameraRig({ world: WORLD });
const state = new Vehicle().getState();
rig.launchInertia = true;
rig.launch();
state.throttle = 1;
state.gLong = 1;
for (let i = 0; i < 60; i++) {
  state.velocity.z = -10 * i * DT;
  rig.follow(DT, state);
  assert.ok(rig.camera.position.z - rig.distance <= .801, 'GO and acceleration stay within the same travel');
}
