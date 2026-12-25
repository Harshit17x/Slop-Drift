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
