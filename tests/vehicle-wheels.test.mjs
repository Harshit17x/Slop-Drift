import assert from 'node:assert/strict';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { CARS, getCar } from '../src/vehicle/cars.js';

const DT = 1 / 120;

// A new velocity can come from traffic, a rolling practice start, test
// fixtures, or a tuning change. Check both staggered and equal tyre radii.
for (const car of CARS) {
  const v = new Vehicle({ tuning: car.tuning });
  v.velocity.set(0, 0, -20);
  v.syncWheelSpeeds();
  for (const w of v.wheels) assert.ok(Math.abs(w.omega * w.radius - 20) < .01);
  v.velocity.set(0, 0, -10);
  v.step(DT, {});
  for (const w of v.wheels) assert.ok(Math.abs(w.spinSpeed * w.radius - 10) < .1);
  v.setTuning(getCar('gt').tuning);
  for (const w of v.wheels) assert.ok(Math.abs(w.omega * w.radius - 10) < .1);
  v.teleport();
  for (const w of v.wheels) assert.ok(Math.abs(w.omega) < 1e-6);
  assert.equal(v.driveSpin, 0);
}
console.log('Wheel speed synchronisation passed.');

for (const field of ['chassis', 'tread']) {
  const v = new Vehicle({ tuning: getCar('gt').tuning });
  v.velocity.z = -20;
  v.step(DT, {});
  if (field === 'chassis') v.velocity.z = NaN;
  else v.wheels[0].omega = NaN;
  for (let i = 0; i < 60; i++) v.step(DT, { throttle: 1 });
  const state = v.getState();
  assert.ok(state.forwardSpeed > 1 && Number.isFinite(state.rpm));
  for (const w of state.wheels) assert.ok(Number.isFinite(w.spinAngle + w.spinSpeed + w.temperature));
}

function launch(handling) {
  const v = new Vehicle({ tuning: getCar('tokyo').tuning, assists: { handling } });
  let spin = 0;
  for (let i = 1; i < 10 / DT; i++) {
    const state = v.step(DT, { throttle: 1 });
    for (const w of v.wheels) {
      spin = Math.max(spin, w.omega * w.radius - w.vLong);
      assert.ok(w.slip >= 0 && w.slip <= 2.2);
      if (handling === 'none') assert.ok(!w.tcActive);
    }
    if (state.speedKmh >= 100) return { time: i * DT, spin };
  }
  assert.fail('Sedan failed to reach 100 km/h');
}
const assisted = launch('balanced');
const manual = launch('none');
assert.ok(manual.time - assisted.time >= .4);
assert.ok(manual.spin > 5 && manual.spin > assisted.spin * 2);

for (const car of CARS) {
  const v = new Vehicle({ tuning: car.tuning });
  for (let i = 0; i < 960; i++) {
    v.step(DT, { throttle: i < 600 ? 1 : 0, brake: i > 600 ? 1 : 0, steer: i > 420 ? .6 : 0,
      handbrake: i > 480 && i < 520 });
    for (const w of v.wheels) {
      if (!w.contact) continue;
      const force = Math.hypot(w.fx + w.accX / DT, w.fy + w.accY / DT);
      assert.ok(force <= w.muN * 1.005 + 1e-6, car.id + ' exceeded the tyre and solver force budget');
    }
  }
}
console.log('Invalid motion recovery, wheelspin and total friction checks passed.');
