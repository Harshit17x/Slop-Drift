import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, Vector3 } from 'three';
import { CONFIG, SURFACE, SURFACE_PROPS } from '../src/config.js';
import { synthWaves, unevenness } from '../src/audio/engineSynth.js';
import { BODY_POSE, bodyPoseTarget, springBodyPose } from '../src/render/bodyPose.js';
import { getCar } from '../src/vehicle/cars.js';
import { frontWheelAngle } from '../src/vehicle/steering.js';
import { applyCarUpgrades, MAX_UPGRADE_STAGE } from '../src/vehicle/upgradeTuning.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';

const CAR = getCar('vortice');
const DT = CONFIG.physics.fixedDt;
const HZ = Math.round(1 / DT);
const DEG = Math.PI / 180;
const HUNDRED = 100 / 3.6;
const ENTRY_SPEED = 24;
const MAX_KIT = { engine: MAX_UPGRADE_STAGE, tires: MAX_UPGRADE_STAGE, chassis: MAX_UPGRADE_STAGE };

function onRoad(speed = 0, { assists, upgrades, surface = SURFACE.ASPHALT, height = 0 } = {}) {
  const world = {
    waterLevel: -Infinity, height,
    sampleGround(x, z, out) {
      out.y = this.height;
      out.nx = out.nz = 0;
      out.ny = 1;
      out.surface = surface;
      const { grip, rolling, roughness } = SURFACE_PROPS[surface];
      out.grip = grip;
      out.rolling = rolling;
      out.roughness = roughness;
      return out;
    },
  };
  const spawn = { position: { x: 0, y: height, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } };
  const v = new Vehicle({ world, tuning: applyCarUpgrades(CAR, upgrades), assists, spawn });
  v.velocity.copy(v.forward).multiplyScalar(speed);
  v.syncWheelSpeeds();
  return v;
}

test('Vortice matches the measured wheel centres and stays inside the steering sweep', () => {
  const stock = onRoad();
  assert.equal(CAR.id, 'vortice');
  assert.equal(stock.mass, 1520);
  assert.equal(stock.wheelbase, 2.7);
  assert.ok(stock.wheels.every(w => w.driven === !w.front));
  const [fl, fr, rl, rr] = stock.wheelLayout;
  assert.equal(fr.x - fl.x, 1.73);
  assert.equal(rr.x - rl.x, 1.75);
  for (const w of stock.wheels) {
    assert.equal(w.radius, w.front ? .332333 : .353253);
    assert.ok(Math.abs(stock.wheelLayout[w.index].y - w.radius) < 1e-6);
    assert.ok(Math.abs(w.load - (w.front ? 2982.24 : 4473.36)) < 1);
  }
  for (let tires = 0; tires <= MAX_UPGRADE_STAGE; tires++) {
    const { steering } = applyCarUpgrades(CAR, { tires });
    const rack = steering.mechanicalLockDeg * DEG;
    const inside = frontWheelAngle(rack, fr.x, stock.wheelbase);
    const outside = frontWheelAngle(rack, fl.x, stock.wheelbase);
    assert.ok(outside < rack && rack < inside);
    assert.ok(inside / DEG <= (tires ? 52.32 : 44), `inside lock ${inside / DEG}°`);
  }
});

test('Vortice V10 power, shift cut and firing order agree with the sound profile', () => {
  const { sound, specs } = CAR;
  const d = onRoad().drivetrain;
  assert.equal(d.gearCount, 7);
  assert.equal(d.torqueAt(6500), 540);
  assert.equal(Math.round(d.torqueAt(8000) * 8000 * Math.PI / 30000), 426);
  assert.equal(d.t.limiterRpm, specs.redlineRpm);
  assert.ok(!d.t.hybrid && !d.t.sequentialTurbos);
  assert.equal(d.update(DT, 8000 / d.wheelRpm(1, 1), 1, false, 1, 1), 0);
  assert.ok(d.shifted && d.gear === 2 && d.t.shiftTime < .08);
  assert.equal(sound.idleRpm, d.t.idleRpm);
  assert.equal(sound.shiftCut, d.t.shiftTime);
  assert.ok(sound.cutGain < .25 && sound.crackle > 0 && sound.overrunBurst);
  assert.ok(!sound.turbo && !sound.bov && !sound.whine && !sound.whoosh);
  assert.equal(sound.fires, 5);
  assert.deepEqual(sound.synth.firing, Array.from({ length: 10 }, (_, i) => i * 72));
  const { low, high } = synthWaves(sound.synth);
  const spectrum = high.real.map((real, i) => Math.hypot(real, high.imag[i]));
  assert.equal(spectrum.indexOf(Math.max(...spectrum)), 10, 'five pulses per revolution');
  assert.ok(unevenness(low, 10) > .1 && unevenness(high, 10) < .05, 'rough idle, clean top end');
});

test('Vortice reaches top speed in sixth and can shift into seventh for cruising', () => {
  const v = onRoad();
  const gas = { throttle: 1 };
  const gears = new Set();
  let to200 = 0;
  for (let i = 1; i <= 70 * HZ; i++) {
    const s = v.step(DT, gas);
    gears.add(s.gear);
    if (!to200 && s.speedKmh >= 200) to200 = i * DT;
  }
  const { speedKmh, rpm } = v.getState();
  assert.deepEqual([...gears], [1, 2, 3, 4, 5, 6]);
  assert.ok(to200 > 8.5 && to200 < 10, `0–200 in ${to200} s`);
  assert.ok(speedKmh >= 310 && speedKmh <= 330, `${speedKmh} km/h`);
  v.setAssists({ transmission: 'manual' });
  v.step(DT, { shift: 1 });
  for (let i = 0; i < HZ / 2; i++) v.step(DT, gas);
  assert.equal(v.getState().gear, 7);
  assert.ok(v.getState().rpm < rpm * .8 && v.drivetrain.driveForce > 0);
});

// Track the rendered shell as well as the chassis. Additional dive and heave use some of the available clearance.
function clearanceProbe(v) {
  const pivots = v.wheelLayout;
  const geometry = {
    pivots, wheelbase: v.wheelbase,
    trackFront: pivots[1].x - pivots[0].x, trackRear: pivots[3].x - pivots[2].x,
  };
  const tuning = { ...BODY_POSE, ...v.tuning.bodyPose };
  const pose = { roll: 0, pitch: 0, squat: 0 };
  const target = { ...pose }, velocity = { ...pose };
  const local = new Vector3(), rotation = new Euler();
  let minimum = Infinity;
  return (s) => {
    bodyPoseTarget(s.wheels, geometry, target, tuning);
    springBodyPose(pose, target, velocity, DT, tuning);
    rotation.set(pose.pitch, 0, pose.roll);
    for (const p of v.bodyPoints) {
      minimum = Math.min(minimum, v._toWorld(p, local).y);
      local.copy(p).applyEuler(rotation);
      local.y += pose.squat;
      minimum = Math.min(minimum, local.applyQuaternion(s.quaternion).y + s.position.y);
    }
    return minimum;
  };
}

test('Vortice clears the road under braking and on landing, stock and fully upgraded', () => {
  function stop(options) {
    const v = onRoad(HUNDRED, options);
    const clearance = clearanceProbe(v);
    const start = v.position.z;
    for (let i = 0; i < 6 * HZ; i++) {
      const s = v.step(DT, { brake: 1 });
      assert.ok(clearance(s) > .025 && Math.abs(v.position.x) < .1);
      if (s.speed < .05) return start - v.position.z;
    }
    assert.fail('failed to stop');
  }
  const dry = stop();
  assert.ok(dry > 25 && dry < 36, `100–0 in ${dry} m`);
  assert.ok(stop({ assists: { abs: false } }) > dry);
  assert.ok(stop({ surface: SURFACE.GRAVEL }) > dry * 1.15);
  assert.ok(stop({ upgrades: MAX_KIT }) < dry);
  for (const upgrades of [null, MAX_KIT]) {
    const v = onRoad(0, { height: 1, upgrades });
    const clearance = clearanceProbe(v);
    v.world.height = 0;
    let airborne = false;
    for (let i = 0; i < 2 * HZ; i++) {
      const s = v.step(DT);
      airborne ||= s.wheelsOnGround === 0;
      assert.ok(clearance(s) > .008, 'splitter and sills clear a 1 m drop');
    }
    assert.ok(airborne && v.getState().wheelsOnGround === 4 && v.velocity.length() < .02);
  }
});

test('Vortice tightens its line after the driver lifts in a bend', () => {
  function bend(lift) {
    const v = onRoad(ENTRY_SPEED);
    let heading = 0, radius;
    for (let i = 0; i < 1.75 * HZ; i++) {
      const s = v.step(DT, { throttle: lift && i >= 1.25 * HZ ? 0 : .25, steer: .5 });
      const direction = Math.atan2(s.velocity.x, -s.velocity.z);
      radius = s.speed * DT / (direction - heading);
      heading = direction;
    }
    return { radius, yaw: -v.getState().yawRate, slipDeg: -v.getState().slipAngle / DEG };
  }
  const lifted = bend(true), steady = bend(false);
  assert.ok(lifted.radius > 0 && lifted.radius < .95 * steady.radius);
  assert.ok(lifted.yaw > steady.yaw && lifted.slipDeg > 0 && lifted.slipDeg < 8);
});

test('Vortice holds a handbrake entry in either direction and allows a late unassisted catch', () => {
  for (const direction of [-1, 1]) {
    for (const keyboard of [false, true]) {
      const v = onRoad(ENTRY_SPEED);
      const controls = { steer: direction * (keyboard ? 1 : .8), throttle: keyboard ? 1 : .8 };
      if (keyboard) controls.analogSteer = false;
      for (let i = 0; i < 7 * HZ; i++) {
        controls.handbrake = i < .15 * HZ;
        const s = v.step(DT, controls);
        if (i < 2 * HZ) continue;
        const slipDeg = -direction * s.slipAngle / DEG;
        assert.ok(slipDeg >= 25 && slipDeg <= 35 && s.forwardSpeed > 0, `slide ${slipDeg}°`);
        assert.ok(s.speedKmh >= 70 && s.speedKmh <= 100, `slide ${s.speedKmh} km/h`);
      }
    }
    // The late driver waits 350 ms and reacts to slip alone, without predicting yaw.
    const v = onRoad(ENTRY_SPEED, { assists: { handling: 'none', abs: false, driftAssist: false } });
    let slip = 0, peakDeg = 0, held = 0, longest = 0;
    for (let i = 0; i < 9 * HZ; i++) {
      const steer = i < .35 * HZ ? 1 : Math.max(-1, Math.min(1, (.4 - slip) * 2));
      const s = v.step(DT, { steer: direction * steer, throttle: .85, handbrake: i < .15 * HZ });
      slip = -direction * s.slipAngle;
      peakDeg = Math.max(peakDeg, Math.abs(slip / DEG));
      held = slip / DEG >= 10 && s.forwardSpeed > 5 ? held + 1 : 0;
      longest = Math.max(longest, held);
    }
    assert.ok(longest >= 5 * HZ && peakDeg >= 25 && peakDeg < 60, `late correction peaked at ${peakDeg}°`);
  }
});
