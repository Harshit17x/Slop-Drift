// Run after bench.mjs with its output path. Using the tagged record prevents
// a fresh benchmark from accidentally replacing the comparison data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { CONFIG, SURFACE, SURFACE_PROPS } from '../../src/config.js';
import { Vehicle } from '../../src/vehicle/Vehicle.js';
import { getCar } from '../../src/vehicle/cars.js';

const DT = CONFIG.physics.fixedDt;
const HZ = Math.round(1 / DT);
const ENTRY_SPEED = 24;
const HUNDRED = 100 / 3.6;
const DEG = 180 / Math.PI;
const RAW = { abs: false, handling: 'none', driftAssist: false };
const STOCK = getCar('vortice').tuning;
const FLICK_TICKS = Math.round(.15 * HZ);
const REACTION_TICKS = Math.round(.35 * HZ);
const MEASURE_TICKS = 5 * HZ;

const reference = JSON.parse(execFileSync('git', ['show', 'phase-1-done:docs/physics/phase-1-after.json']));
const current = JSON.parse(readFileSync(process.argv[2]));
assert.equal(Object.keys(reference.results).length, 7);
assert.equal(current.hz, reference.hz);
for (const [id, result] of Object.entries(reference.results)) assert.deepEqual(current.results[id], result, id);
console.log('Seven original cars match every recorded Phase 1 measurement.');

function onRoad(surface, speed, assists) {
  const { grip, rolling, roughness } = SURFACE_PROPS[surface];
  const world = {
    waterLevel: -Infinity,
    sampleGround(x, z, out) {
      out.y = out.nx = out.nz = 0;
      out.ny = 1;
      out.surface = surface;
      out.grip = grip;
      out.rolling = rolling;
      out.roughness = roughness;
      return out;
    },
  };
  const v = new Vehicle({ world, tuning: STOCK, assists });
  v.velocity.copy(v.forward).multiplyScalar(speed);
  v.prevVelocity.copy(v.velocity);
  v.syncWheelSpeeds();
  return v;
}

function straight(surface) {
  const launch = onRoad(surface, 0);
  const stop = onRoad(surface, HUNDRED);
  const start = stop.position.z;
  const gas = { throttle: 1 };
  const brake = { brake: 1 };
  let zero100S, stopM;
  for (let i = 1; i <= 15 * HZ; i++) {
    if (!zero100S && launch.step(DT, gas).speed >= HUNDRED) zero100S = i * DT;
    if (!stopM && stop.step(DT, brake).speed < .05) stopM = start - stop.position.z;
    if (zero100S && stopM) break;
  }
  assert.ok(zero100S > 0 && stopM > 0 && Math.abs(stop.position.x) < .1);
  return { zero100S, stopM };
}

function slide(surface, direction, unassisted) {
  const v = onRoad(surface, ENTRY_SPEED, unassisted ? RAW : undefined);
  const input = unassisted ? { throttle: .85 } : { throttle: 1, analogSteer: false };
  let angle = 0, speed = 0, slip = 0, previous = 0, ticks = 0, longest = 0, peakDeg = 0;
  for (let i = 0; i < 9 * HZ; i++) {
    input.handbrake = i < FLICK_TICKS;
    input.steer = direction;
    if (unassisted && i >= REACTION_TICKS) {
      // The loose surface needs rotation feedback once the driver reacts.
      const rate = (slip - previous) / DT;
      const correction = surface === SURFACE.GRAVEL ? (.3 - slip) * 2 - .18 * rate : (.4 - slip) * 2;
      input.steer = direction * Math.max(-1, Math.min(1, correction));
    }
    previous = slip;
    const s = v.step(DT, input);
    slip = -direction * s.slipAngle;
    const slipDeg = slip * DEG;
    peakDeg = Math.max(peakDeg, Math.abs(slipDeg));
    ticks = slipDeg >= 10 && slipDeg < 60 && s.forwardSpeed > 5 ? ticks + 1 : 0;
    longest = Math.max(longest, ticks);
    if (i < 2 * HZ || i >= 2 * HZ + MEASURE_TICKS) continue;
    angle += slipDeg;
    speed += s.speedKmh;
    if (!unassisted) assert.ok(slipDeg >= 25 && slipDeg <= 35 && s.speedKmh >= 70 && s.speedKmh <= 100);
  }
  assert.ok(longest >= MEASURE_TICKS && peakDeg < 60, JSON.stringify({ surface, direction, longest, peakDeg }));
  return { meanDeg: angle / MEASURE_TICKS, meanKmh: speed / MEASURE_TICKS, heldS: longest * DT, peakDeg };
}

for (const surface of [SURFACE.ASPHALT, SURFACE.GRAVEL]) {
  console.log(SURFACE_PROPS[surface].name, straight(surface));
  for (const direction of [-1, 1]) {
    console.log(direction < 0 ? 'Left' : 'Right', {
      keyboard: slide(surface, direction, false),
      delayedCatch: slide(surface, direction, true),
    });
  }
}
