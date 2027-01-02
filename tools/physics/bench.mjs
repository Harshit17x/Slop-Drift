// node tools/physics/bench.mjs [--check] [output.json] [car ...]
// All test runs use stock tuning on the same plane. Leave the real 120 Hz
// accumulator intact and call its integrator directly for the 240 Hz comparison.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Vehicle } from '../../src/vehicle/Vehicle.js';
import { CARS } from '../../src/vehicle/cars.js';
import { CameraRig } from '../../src/render/CameraRig.js';

const HZ = 120;
const DT = 1 / HZ;
const DEG = 180 / Math.PI;
const HUNDRED = 100 / 3.6;
const GAS = { throttle: 1 };
const RAW = { abs: false, handling: 'none', driftAssist: false };
// Vortice joined after the Phase 1 comparison. Its reference uses the same dry road and stock assists.
const PHASE_2_REFERENCE = {
  vortice: { zero100: 3.2, stopM: 28.955, topKmh: 318.9434, g: 1.2704 },
};
const check = process.argv.includes('--check');
const [file, ...ids] = process.argv.slice(2).filter(arg => arg !== '--check');
const start = performance.now();
const round = n => Number(n.toFixed(4));
const clamp = v => Math.max(-1, Math.min(1, v));

function carOnPlane(car, speed = 0, assists, grade = 0) {
  const ny = 1 / Math.hypot(1, grade);
  const world = {
    heightAt: (x, z) => -grade * z,
    sampleGround(x, z, out) {
      out.y = -grade * z;
      out.nx = 0;
      out.ny = ny;
      out.nz = grade * ny;
      out.surface = 0;
      out.grip = 1;
      out.rolling = .012;
      out.roughness = .02;
      return out;
    },
  };
  const v = new Vehicle({ world, tuning: car.tuning, assists });
  v.velocity.copy(v.forward).multiplyScalar(speed);
  v.prevVelocity.copy(v.velocity);
  v.syncWheelSpeeds?.();
  v._writeState(1);
  return v;
}

// Include every constrained impulse in the force budget, including hill hold.
let maxUse;
function tick(v, input, dt = DT) {
  v._fixedStep(dt, input);
  for (const w of v.wheels) {
    if (!w.contact) continue;
    const force = Math.hypot(w.fx + w.accX / dt, w.fy + w.accY / dt);
    if (!Number.isFinite(force + w.muN) || (w.muN <= 0 && force > 1e-6)) {
      throw new Error('Invalid tyre force');
    }
    if (w.muN > 0) maxUse = Math.max(maxUse, force / w.muN);
  }
  return v.velocity.length();
}

function launch(car, handling) {
  const v = carOnPlane(car, 0, { handling });
  let time = null, top = 0, spin = 0, shiftN;
  for (let i = 1; i <= 70 * HZ; i++) {
    const speed = tick(v, GAS);
    if (i <= HZ * 2) {
      for (const w of v.wheels) spin = Math.max(spin, w.spinSpeed * w.radius - w.vLong);
    }
    if (!shiftN && v.drivetrain.gear === 2) shiftN = v.wheels.map(w => Math.round(w.fx));
    top = Math.max(top, speed);
    if (time === null && speed >= HUNDRED) time = i * DT;
    if (handling === 'none' && (time || i > HZ * 20)) break;
  }
  return { time: time && round(time), top: round(top * 3.6), spin: round(spin), shiftN };
}

function stop(car, assists, steer = 0, hz = HZ) {
  const v = carOnPlane(car, HUNDRED, assists);
  const input = { brake: 1, steer };
  const z = v.position.z;
  let lock = null, dive = 0, yaw = 0, slip = 0;
  for (let i = 1; i <= 12 * hz; i++) {
    const speed = tick(v, input, 1 / hz);
    if (!lock && v.wheels.some(w => w.locked && Math.abs(w.spinSpeed) < .01 && Math.abs(w.vLong) > 4)) lock = i / hz;
    dive = Math.max(dive, -Math.asin(v.forward.y) * DEG);
    if (speed > 1.5) slip = Math.max(slip, Math.abs(Math.atan2(v.velocity.dot(v.right), Math.abs(v.velocity.dot(v.forward)))) * DEG);
    yaw = Math.max(yaw, Math.abs(Math.atan2(v.forward.x, -v.forward.z)) * DEG);
    if (speed < .05) break;
  }
  return { metres: round(z - v.position.z), lock: lock && round(lock), dive: round(dive),
    sideways: round(Math.abs(v.position.x)), yaw: round(yaw), slip: round(slip) };
}

function hold(car, grade, input) {
  const v = carOnPlane(car, 0, undefined, grade);
  // A held brake after stopping must not request reverse.
  v.brakeLatch = true;
  const p = v.position.clone();
  let max = 0;
  for (let i = 0; i < 10 * HZ; i++) {
    tick(v, input);
    max = Math.max(max, v.position.distanceTo(p));
  }
  return round(max * 1000);
}

function corner(car) {
  const v = carOnPlane(car, HUNDRED);
  let g = 0, roll = 0;
  const input = { steer: 1, throttle: .25 };
  for (let i = 0; i < HZ * 2; i++) {
    tick(v, input);
    g = Math.max(g, Math.abs(v.gLat));
    roll = Math.max(roll, Math.abs(Math.asin(v.right.y)) * DEG);
  }
  return { g: round(g), roll: round(roll) };
}

// Additional rear-drive checks use the same entry, then compare a driver
// reacting to angle alone with one who anticipates the car's rate of rotation.
function slide(car, manual, probe = '') {
  const v = carOnPlane(car, 24, manual ? RAW : undefined);
  const input = { steer: manual ? 1 : .8, throttle: manual ? .85 : .8, handbrake: true };
  const gt = car.id === 'gt';
  const early = probe === 'early';
  const lockTicks = probe && gt ? 27 : 18;
  if (probe) input.throttle = gt ? .8 : early ? 1 : .65;
  let min = 180, max = -180, speed = 0, sum = 0, duration = 0, longest = 0, peak = 0;
  let previous = 0;
  for (let i = 0; i < 9 * HZ; i++) {
    input.handbrake = i < lockTicks;
    const slip = -Math.atan2(v.velocity.dot(v.right), Math.abs(v.velocity.dot(v.forward)));
    if (manual && i >= .35 * HZ) {
      const rate = (slip - previous) / DT;
      input.steer = early ? clamp((.3 - slip) * (gt ? 3 : 2) - rate * .18) : clamp((.4 - slip) * 2);
    }
    previous = slip;
    const ms = tick(v, input);
    const angle = slip * DEG;
    peak = Math.max(peak, Math.abs(angle));
    duration = angle >= 10 && angle < 60 && v.velocity.dot(v.forward) > 5 ? duration + 1 : 0;
    longest = Math.max(longest, duration);
    if (i < 2 * HZ || i >= 7 * HZ) continue;
    min = Math.min(min, angle);
    max = Math.max(max, angle);
    sum += angle;
    speed += ms;
  }
  return { angle: round(sum / (5 * HZ)), kmh: round(speed * 3.6 / (5 * HZ)), min: round(min),
    max: round(max), peak: round(peak), held: round(longest / HZ) };
}

// A second catch test uses only the keys a player has. The driver checks the
// car every four frames and chooses A, D or neither, with W down throughout.
function keyboardCatch(car) {
  const v = carOnPlane(car, 24, RAW);
  const gt = car.id === 'gt';
  const flickFrames = gt ? 13 : 9;
  const reactFrame = gt ? 15 : 22;
  const target = gt ? .48 : .54;
  const deadZone = gt ? .06 : .12;
  const input = { steer: 1, analogSteer: false, throttle: 1, handbrake: true };
  let previous = 0, duration = 0, longest = 0;
  for (let i = 0; i < 9 * 60; i++) {
    const speed = v.velocity.dot(v.forward);
    const slip = -Math.atan2(v.velocity.dot(v.right), Math.abs(speed));
    if (i >= reactFrame && (i - reactFrame) % 4 === 0) {
      const rate = (slip - previous) * 60;
      const request = target - slip - .32 * rate;
      input.steer = Math.abs(request) < deadZone ? 0 : Math.sign(request);
    }
    previous = slip;
    input.handbrake = i < flickFrames;
    duration = slip * DEG >= 10 && slip * DEG < 60 && speed > 5 ? duration + 1 : 0;
    longest = Math.max(longest, duration);
    v.step(1 / 60, input);
  }
  return round(longest / 60);
}

function camera(car, brake) {
  const v = carOnPlane(car, brake ? HUNDRED : 0);
  const rig = new CameraRig({ world: v.world });
  const s = v.getState();
  const distance = () => Math.hypot(rig.camera.position.x - s.position.x, rig.camera.position.z - s.position.z);
  for (let i = 0; i < HZ; i++) rig.follow(DT, s);
  const initial = distance();
  const input = brake ? { brake: 1 } : GAS;
  let back = 0;
  for (let i = 0; i < (brake ? HZ / 2 : HZ); i++) {
    rig.follow(DT, v.step(DT, input));
    back = Math.max(back, distance() - initial);
  }
  return round(brake ? initial - distance() : back);
}

// Compare full precision traces, including wheel speeds throughout a slide.
function trace(car) {
  const v = carOnPlane(car);
  const data = [];
  for (let i = 0; i < 6 * HZ; i++) {
    tick(v, { throttle: i < 600 ? 1 : 0, steer: i > 330 ? .75 : 0,
      handbrake: i > 350 && i < 385, brake: i >= 600 ? 1 : 0 });
    data.push(...v.position, ...v.quaternion, ...v.velocity, ...v.angularVelocity, v.drivetrain.rpm);
    for (const w of v.wheels) data.push(w.spinSpeed, w.slip, w.fx, w.fy);
  }
  return data;
}

function stepCost(cars) {
  const inputs = [GAS, { steer: .4, throttle: .8 }, { brake: 1 }, { steer: -.8, handbrake: true }, {}];
  const times = [];
  for (let i = 0; i < 9; i++) {
    const fleet = cars.map(car => carOnPlane(car, 20));
    const t0 = performance.now();
    for (const v of fleet) {
      for (let j = 0; j < 1500; j++) v._fixedStep(DT, inputs[Math.floor(j / 60) % inputs.length]);
    }
    times.push((performance.now() - t0) * 1000 / (1500 * fleet.length));
  }
  return round(times.slice(2).sort((a, b) => a - b)[3]);
}

const fleet = CARS.filter(car => !ids.length || ids.includes(car.id));
if (!fleet.length || ids.some(id => !fleet.some(car => car.id === id))) throw new Error('Unknown car ID');
const results = {};
for (const car of fleet) {
  maxUse = 0;
  const balanced = launch(car, 'balanced');
  const raw = launch(car, 'none');
  const brake = stop(car);
  const locked = stop(car, { abs: false });
  const fast = stop(car, {}, 0, 240);
  const a = trace(car), b = trace(car);
  const rearDrive = car.id === 'gt' || car.id === 'supra' || car.id === 'vortice';
  results[car.id] = {
    zero100: balanced.time, stopM: brake.metres, topKmh: balanced.top, ...corner(car), dive: brake.dive,
    drift: slide(car, false), manual: slide(car, true), shiftN: balanced.shiftN,
    flick: rearDrive ? slide(car, true, 'angle') : undefined,
    catch: rearDrive ? slide(car, true, 'early') : undefined,
    keyboardCatchS: rearDrive ? keyboardCatch(car) : undefined,
    unaided100: raw.time, spinMps: balanced.spin, unaidedSpinMps: raw.spin,
    lockedM: locked.metres, lockS: locked.lock, stop240M: fast.metres,
    absTurn: stop(car, { ...RAW, abs: true }, .3), unassistedTurn: stop(car, RAW, .3), fullTurn: stop(car, {}, 1),
    flatMm: hold(car, 0, {}), brakeMm: hold(car, .15, { brake: 1 }), handbrakeMm: hold(car, .15, { handbrake: true }),
    brakeCameraM: camera(car, true), launchCameraM: camera(car, false),
    deterministic: a.every((x, i) => Number.isFinite(x) && Object.is(x, b[i])), maxUse: round(maxUse),
  };
}
const physicsUs = stepCost(fleet);
console.table(Object.entries(results).map(([car, r]) => ({
  car, '0–100': r.zero100, '100–0': r.stopM, top: r.topKmh, g: r.g, roll: r.roll, dive: r.dive,
  drift: r.drift.angle, kmh: r.drift.kmh, lock: r.lockS, locked: r.lockedM, force: r.maxUse,
  raw: r.unaided100, camera: r.brakeCameraM, launch: r.launchCameraM, delta240: round(r.stop240M - r.stopM),
})));
const seconds = round((performance.now() - start) / 1000);
if (file) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ hz: HZ, physicsUs, seconds, results }, null, 2) + '\n');
}
console.log({ physicsUs, seconds });

if (check) {
  // Only retain the measurements from 97fed38 used by the checks below.
  const before = JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url)));
  const failures = [];
  for (const [id, r] of Object.entries(results)) {
    const stock = before.results[id] ?? PHASE_2_REFERENCE[id];
    if (!stock) throw new Error('Missing physics benchmark reference for ' + id);
    for (const key of ['zero100', 'stopM', 'topKmh', 'g']) {
      const tolerance = key === 'g' ? .03 : .05;
      if (!(Math.abs(r[key] / stock[key] - 1) <= tolerance)) failures.push(id + ' ' + key);
    }
    if (!(r.stopM < r.lockedM && r.lockS >= .1 && r.lockS <= .3)) failures.push(id + ' lock');
    if (!(Math.abs(r.stop240M - r.stopM) <= .5)) failures.push(id + ' 240 Hz');
    if (!r.deterministic || r.maxUse > 1.005) failures.push(id + ' repeatability or force');
    if (Math.max(r.flatMm, r.brakeMm, r.handbrakeMm) >= 1) failures.push(id + ' creep');
    if (r.brakeCameraM < .6 || r.launchCameraM < .3) failures.push(id + ' framing');
    if (id === 'gt' || id === 'supra' || id === 'vortice') {
      const sustained = id === 'gt' ? 4 : 7.5;
      if (!(r.keyboardCatchS >= sustained && r.catch.held >= sustained)) failures.push(id + ' recovery');
    }
    if (id === 'vortice' && !(r.drift.min >= 25 && r.drift.max <= 35 && r.drift.kmh >= 70 && r.drift.kmh <= 100
      && r.manual.held >= 5 && r.manual.peak < 60)) failures.push(id + ' sustained slide');
    if (id === 'tokyo' && !(r.unaided100 - r.zero100 >= .4 && r.unaidedSpinMps > r.spinMps)) {
      failures.push(id + ' wheelspin');
    }
    if (id === 'hatch' || id === 'tokyo') {
      if (r.drift.held < 5 || r.drift.min < 10 || r.drift.max >= 60 || Math.abs(r.drift.kmh - stock.drift.kmh) > 8) {
        failures.push(id + ' sustained slide');
      }
    }
  }
  if (seconds >= 60) failures.push('benchmark duration');
  if (fleet.length === CARS.length && physicsUs > before.physicsUs * 1.25) failures.push('physics cost');
  if (failures.length) {
    console.error('Outside target', failures);
    process.exitCode = 1;
  } else console.log('Numerical checks passed for', fleet.length, 'cars.');
}
