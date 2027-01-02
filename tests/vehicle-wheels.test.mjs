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

function stop(car, abs, dt = DT) {
  const v = new Vehicle({ tuning: car.tuning, assists: { abs } });
  v.velocity.z = -100 / 3.6;
  v.syncWheelSpeeds();
  const start = v.position.z;
  let first = 0;
  let modulated = false;
  for (let i = 1; i < 8 / dt; i++) {
    v._fixedStep(dt, { brake: 1 });
    for (const w of v.wheels) {
      assert.ok(w.omega >= 0, car.id + ' spun backwards under braking');
      if (w.vLong < 4) continue;
      modulated ||= w.absActive;
      if (w.locked) {
        assert.equal(Math.abs(w.omega), 0);
        if (!first) first = i * dt;
      }
    }
    if (v.velocity.length() < .05) {
      assert.equal(modulated, abs);
      if (abs) assert.equal(first, 0);
      else assert.ok(first >= .1 && first <= .3, car.id + ' lock time ' + first);
      return start - v.position.z;
    }
  }
  assert.fail(car.id + ' failed to stop');
}

for (const car of CARS) {
  const distance = stop(car, true);
  assert.ok(stop(car, false) > distance, car.id + ' must stop sooner with ABS');
  assert.ok(Math.abs(stop(car, true, DT / 2) - distance) < .5);
}

const hatch = new Vehicle({ tuning: getCar('hatch').tuning });
hatch.velocity.z = -20;
for (let i = 0; i < 24; i++) hatch.step(DT, { handbrake: true });
for (const w of hatch.wheels) {
  assert.equal(w.locked, !w.front);
  const angle = w.spinAngle;
  hatch.step(DT, { handbrake: true });
  assert.equal(w.spinAngle === angle, !w.front);
}
console.log('Lock timing, ABS, 240 Hz and independent handbrake checks passed.');

// Feed the same steer-source flag used by the keyboard and touch arrows.
// Inspect the fixed-step rack input so render interpolation cannot mask a delay.
function key(v, steer, ticks, steerPull = 0) {
  for (let i = 0; i < ticks; i++) v.step(DT, { steer, steerPull, analogSteer: false });
  return v.steerInput;
}

for (const pull of [-.03, .03]) {
  const gt = new Vehicle({ tuning: getCar('gt').tuning });
  const tap = key(gt, 1, 6);
  gt.teleport();
  for (const direction of [1, -1]) {
    assert.equal(key(gt, 0, 120, pull), 0);
    assert.equal(gt.keyTime, 0);
    const bias = gt.steerAngle;
    assert.ok(bias * pull > 0, 'damage still pulls the wheels with keys released');
    assert.equal(key(gt, direction, 6, pull), direction * tap, 'damage preserves 50 ms tap easing');
    assert.ok(Math.abs(gt.steerAngle - bias - direction * tap * bias / pull) < 1e-6);
  }
}

for (const car of CARS) {
  const v = new Vehicle({ tuning: car.tuning });
  const tap = key(v, -1, 6);
  assert.ok(tap < 0 && tap > -.1, car.id + ' 50 ms correction');
  assert.ok(key(v, -1, 6) < 2 * tap, car.id + ' builds lock progressively');
  assert.ok(key(v, -1, 60) < -.99, car.id + ' reaches lock');
  let previous = v.steerInput;
  for (let i = 0; i < 24; i++) {
    const next = key(v, 1, 1);
    assert.ok(next - previous > .015 && next - previous < .09, car.id + ' seamless reversal');
    previous = next;
  }
  assert.ok(previous > 0, car.id + ' crosses centre within 200 ms');
  const releasing = key(v, 0, 1);
  assert.ok(releasing > 0 && releasing < previous);
  assert.ok(key(v, 0, 36) < .002);
  v.teleport();
  v.velocity.z = -30;
  assert.ok(key(v, -1, 6) > tap, car.id + ' smaller correction at speed');

  for (const direction of [-1, 1]) {
    v.teleport();
    v.velocity.z = -100 / 3.6;
    const first = key(v, direction, 4);
    assert.equal(key(v, 0, 120), 0, car.id + ' released keys settle at centre');
    const opposite = key(v, -direction, 4);
    assert.ok(Math.abs(first + opposite) < .05 * Math.abs(first), car.id + ' separated taps stay symmetric');
  }

  for (const steer of [1, -.6, 0]) {
    v.step(DT, { steer, analogSteer: true });
    const target = Math.sign(steer) * Math.abs(steer) ** v.tuning.steering.inputExponent;
    assert.equal(v.steerInput, target, car.id + ' direct analogue rack input');
  }
}

hatch.teleport();
hatch.velocity.z = -100 / 3.6;
let peakSlipDeg = 0;
for (let i = 0; i < 600; i++) {
  const state = hatch.step(DT, { brake: 1, steer: 1, analogSteer: false });
  peakSlipDeg = Math.max(peakSlipDeg, Math.abs(state.slipAngle) * 180 / Math.PI);
  if (state.speed < .05) break;
}
assert.ok(hatch.velocity.length() < .05 && hatch.position.x > 6 && hatch.position.x < 16);
assert.ok(peakSlipDeg < 8, 'Full braking should leave steering authority without a spin');
console.log('Keyboard response, analogue input and emergency steering passed for', CARS.length, 'cars.');

// A full W+D hold spends more grip than a partial steering input. Measure
// five seconds after turn-in to catch a slide that runs out of road speed.
const tokyo = new Vehicle({ tuning: getCar('tokyo').tuning });
tokyo.velocity.z = -24;
let slideSpeed = 0;
let slideAngleDeg = 0;
for (let i = 0; i < 7 / DT; i++) {
  const state = tokyo.step(DT, { throttle: 1, steer: 1, analogSteer: false, handbrake: i < .15 / DT });
  if (i < 2 / DT) continue;
  const angleDeg = -state.slipAngle * 180 / Math.PI;
  assert.ok(angleDeg > 20 && angleDeg < 50 && state.forwardSpeed > 0, 'Tokyo must keep sliding forward');
  slideSpeed += state.speedKmh * DT / 5;
  slideAngleDeg += angleDeg * DT / 5;
}
assert.ok(Math.abs(slideSpeed - 39.67) <= 8, 'Tokyo W+D speed vs the original keyboard run');
console.log(`Tokyo W+D held ${slideAngleDeg.toFixed(1)}° at ${slideSpeed.toFixed(1)} km/h over five seconds.`);
