import assert from 'node:assert/strict';
import { Scene } from 'three';
import { AudioEngine } from '../src/audio/AudioEngine.js';
import { ControllerHaptics } from '../src/input/ControllerHaptics.js';
import { Effects } from '../src/render/Effects.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { CARS, getCar } from '../src/vehicle/cars.js';

const DT = 1 / 60;
const fx = new Effects(new Scene());

function testState(slip, flags = {}) {
  const state = new Vehicle().getState();
  Object.assign(state, { speed: 20, steerAngle: .1, brake: flags.absActive || flags.locked ? 1 : 0 });
  state.wheels.forEach((wheel, i) => {
    Object.assign(wheel, { contact: true, slip, load: 3200, spinSpeed: flags.locked ? 0 : 60 }, flags);
    wheel.contactPoint.x = i * 10;
  });
  return state;
}

// Capture AudioParam targets without a browser, an audio device or any sample downloads.
function mix(state) {
  const audio = new AudioEngine();
  audio.ctx = { currentTime: 0 };
  audio._engine = audio._forced = audio._shot = () => {};
  const param = () => ({
    cancelScheduledValues() {},
    setTargetAtTime(value, time) { if (time === 0) this.target = value; },
  });
  const graph = audio._g = {};
  for (const key of ['nitro', 'scrub', 'skid', 'skidHeavy', 'gravel', 'road', 'grass', 'scrape', 'wind', 'buffet']) {
    graph[key + 'Gain'] = { gain: param() };
    graph[key + 'Filter'] = { frequency: param() };
  }
  graph.skidHeavySrc = { playbackRate: param() };
  for (let i = 0; i < 30; i++) audio._update(DT, state, {});
  return {
    scrub: graph.scrubGain.gain.target, squeal: graph.skidGain.gain.target,
    harsh: graph.skidHeavyGain.gain.target, pitch: graph.skidHeavySrc.playbackRate.target,
  };
}

const early = mix(testState(.85));
const slide = mix(testState(1.28));
const drift = mix(testState(1.8));
const lock = mix(testState(2.1, { locked: true }));
assert.ok(early.scrub > 0 && early.squeal === 0 && early.harsh === 0);
assert.ok(slide.squeal > 0 && drift.squeal > slide.squeal);
assert.ok(lock.harsh > drift.harsh && lock.pitch > drift.pitch);
assert.equal(mix(testState(.9, { absActive: true })).squeal, 0);
assert.equal(mix(testState(2, { load: 0 })).squeal, 0);
console.table({ early, slide, drift, lock });

// One wheel is locked. The opposite unloaded wheel and rolling rear wheels
// must stay clear even though the body is sideways.
const mixed = testState(.6);
mixed.slipAngle = .6;
Object.assign(mixed.wheels[0], { locked: true, spinSpeed: 0, slip: 2.1 });
Object.assign(mixed.wheels[1], { slip: 2.1, load: 0 });
let firstMark = 0;
let firstSmoke = 0;
for (let frame = 1; frame <= 60; frame++) {
  for (const wheel of mixed.wheels) wheel.contactPoint.z -= mixed.speed * DT;
  fx.emit(DT, mixed);
  if (fx.skidCursor) firstMark ||= frame;
  if (fx.particlesAlive) firstSmoke ||= frame;
}
assert.ok(firstMark > 0 && firstSmoke > firstMark && firstSmoke < 20);
assert.deepEqual(fx.trails.map(t => t.active), [true, false, false, false]);
for (let i = 0; i < fx.cursor; i++) assert.ok(Math.abs(fx.positions[3 * i]) < .5);
const marksBeforeReset = fx.skidCursor;
fx.resetTyres();
assert.equal(fx.skidCursor, marksBeforeReset, 'respawning preserves existing marks');
assert.ok(fx.trails.every(t => !t.active) && fx.tyreHeat.every(n => !n) && fx.emitClock.every(n => !n));
fx.clear();
assert.ok(fx.tyreHeat.every(n => !n) && fx.emitClock.every(n => !n));
console.log('First mark and first smoke frames at 60 Hz', firstMark, firstSmoke);

const startCursor = fx.skidCursor;
for (const car of CARS) {
  const v = new Vehicle({ tuning: car.tuning });
  for (let i = 0; i < 120; i++) fx.emit(DT, v.step(DT, { throttle: 1 }));
  assert.equal(fx.particlesAlive, 0, car.id + ' assisted launch');
  assert.equal(fx.skidCursor, startCursor, car.id + ' assisted launch leaves no new marks');
}
const raw = new Vehicle({ tuning: getCar('tokyo').tuning, assists: { handling: 'none' } });
for (let i = 0; i < 120; i++) fx.emit(DT, raw.step(DT, { throttle: 1 }));
assert.ok(fx.particlesAlive > 0 && fx.skidCursor > startCursor, 'unassisted wheelspin leaves a trail');
fx.dispose();

function rumble(state) {
  const h = new ControllerHaptics();
  const pad = { index: 0, vibrationActuator: { type: 'trigger-rumble', playEffect() {} } };
  const trace = [];
  for (let i = 0; i < 60; i++) trace.push({ ...h.update(DT, pad, true, state) });
  return trace;
}
const abs = rumble(testState(.8, { absActive: true }));
const locked = rumble(testState(2.1, { locked: true }));
const sliding = rumble(testState(1.8));
assert.ok(new Set(abs.map(t => t.lt)).size > 1, 'ABS pulses the brake trigger');
assert.ok(locked.every(t => t.lt === locked[0].lt && t.strong > t.weak), 'lock has a steady low motor');
assert.ok(sliding.every(t => t.lt === 0 && t.weak > t.strong), 'slide favours the high motor');
console.log('Independent tyre trails, assisted launches, wheelspin, ABS and lock rumble passed');
