import assert from 'node:assert/strict';
import { CARS } from '../src/vehicle/cars.js';
import { resolveTuning } from '../src/vehicle/tuning.js';
import { BODY_POSE, bodyPoseTarget, smoothBodyPose, springBodyPose, visibleCompression } from '../src/render/bodyPose.js';

const DEG = Math.PI / 180;
const rest = () => ({ roll: 0, pitch: 0, squat: 0 });
const target = { roll: .02, pitch: -.02, squat: -.01 };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, `${a} vs ${b}`);

// Compare identical physical instants, including the state of both springs on release.
function run(hz, tuning) {
  const pose = rest();
  const velocity = rest();
  let peak = 0;
  let rebound = 0;
  const trace = [];
  const flat = rest();
  for (let i = 1; i <= 3 * hz; i++) {
    springBodyPose(pose, i <= hz ? target : flat, velocity, 1 / hz, tuning);
    peak = Math.max(peak, pose.roll / target.roll);
    rebound = Math.max(rebound, -pose.pitch / target.pitch);
    if (i % (hz / 6) === 0) trace.push(pose.roll, pose.pitch, pose.squat, velocity.roll, velocity.pitch);
    if (i >= 2 * hz) assert.ok(Math.abs(pose.roll) + Math.abs(pose.pitch) < .0001, 'body settles after release');
  }
  assert.ok(peak > 1.03 && peak < 1.06, 'one small roll overshoot');
  assert.ok(rebound > .03 && rebound < .06, 'one small rebound after braking');
  return trace;
}

for (const car of CARS) {
  const tuning = { ...BODY_POSE, ...car.tuning.bodyPose };
  const reference = run(144, tuning);
  for (const hz of [30, 60]) run(hz, tuning).forEach((value, i) => close(value, reference[i]));

  const { geometry: g, suspension } = resolveTuning(car.tuning);
  const front = g.frontHalfTrack ?? g.halfTrack;
  const pivots = [
    { x: -front, z: g.frontAxleZ }, { x: front, z: g.frontAxleZ },
    { x: -g.halfTrack, z: g.rearAxleZ }, { x: g.halfTrack, z: g.rearAxleZ },
  ];
  const geometry = { pivots, trackFront: 2 * front, trackRear: 2 * g.halfTrack, wheelbase: g.rearAxleZ - g.frontAxleZ };
  const pose = rest();
  const velocity = rest();
  // Switch diagonally loaded corners across a pause, a hitch and a full tab suspension.
  for (const dt of [1 / 60, .11, 0, .5, 1 / 144, 2, 300]) {
    const wheels = pivots.map(({ x, z }) => ({ contact: true, compression: Math.sign((dt > .1 ? x : -x) - z / 2) * suspension.travel }));
    const demand = bodyPoseTarget(wheels, geometry, rest(), tuning);
    springBodyPose(pose, demand, velocity, dt, tuning);
    assert.ok(Math.abs(pose.roll) <= BODY_POSE.maxRollDeg * DEG);
    assert.ok(Math.abs(pose.pitch) <= BODY_POSE.maxPitchDeg * DEG);
    assert.ok(Math.abs(pose.squat) <= BODY_POSE.maxHeave);
    for (const [i, pivot] of pivots.entries()) {
      const room = i < 2 ? tuning.archFront : tuning.archRear;
      const shown = visibleCompression(wheels[i].compression, pivot, pose, room);
      const local = shown - pose.squat - pivot.x * pose.roll + pivot.z * pose.pitch;
      assert.ok(local <= room + 1e-10 && shown <= wheels[i].compression, car.id + ' moving arch');
      close(visibleCompression(-suspension.travel, pivot, rest(), room), -suspension.travel);
    }
  }
}

const inside = { ...target };
const exterior = rest();
springBodyPose(exterior, target, rest(), .05);
assert.ok(exterior.roll < -exterior.pitch, 'dive takes a set before roll');
for (const dt of [0, .5, .02, 1, .1, 1]) {
  const prior = inside.roll;
  smoothBodyPose(inside, rest(), dt);
  assert.ok(inside.roll >= 0 && inside.roll <= prior && inside.pitch <= 0);
}
console.log('Exterior settling at 30, 60 and 144 Hz, moving arch limits and monotone interior motion passed');
