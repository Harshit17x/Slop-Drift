// Run with node tests/lunar.test.mjs. Exercise the generated road and the actual car and race rules.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { World } from '../src/world/World.js';
import { MAPS } from '../src/world/maps.js';
import { CONFIG, modesForWorld, QUALITY_PRESETS } from '../src/config.js';
import { LunarScene } from '../src/render/LunarScene.js';
import { resolveAtmospherePreset } from '../src/render/Atmosphere.js';
import { Career } from '../src/meta/Career.js';
import { MetaLayer } from '../src/game/MetaLayer.js';
import { allTracksFinished, isRoamOpen, isTrackOpen, nextUnfinishedTrack, trackLadder } from '../src/meta/trackLock.js';
import { RaceSession } from '../src/game/RaceSession.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { RIVALS, medalTargets, MAP_UNLOCKS } from '../src/meta/catalog.js';
import { trackKey } from '../src/meta/trackKey.js';
import { routeGatesFor } from '../server/scripts/route-gates.mjs';
import { ROUTE_GATES } from '../server/src/routeGates.js';

const world = new World(MAPS.lunar.config);
await world.build();

const modes = modesForWorld(world);
const ladder = trackLadder(modes);
const map = world.getMapData();
assert.deepEqual(ladder.map(m => m.id), ['sprint', 'farside', 'tycho', 'circuit', 'drift']);
assert.ok(modes.some(m => m.id === 'roam'));
assert.deepEqual(Object.keys(world.routes), MAPS.lunar.routes);
assert.deepEqual(map.routeRoads, { loop: 0, farside: 1, tycho: 2 });
assert.deepEqual(world.roads.map(r => Math.round(r.length / 100) / 10), [5, 3.1, 2.6]);
assert.ok(Math.abs(world.roads[0].length - 5000) < 2);
assert.equal(world.lunar.loop.bowls.length, 3);
for (const road of world.roads) {
  const route = world.routes[road.name];
  assert.ok(road.closed && route.roadId === road.id && route.checkpoints.length >= 6);
  const marker = map.markers.find(m => m.kind === 'start' && m.roadId === road.id);
  const grid = road.frameAt(route.startS, {});
  assert.ok(Math.hypot(marker.x - grid.x, marker.z - grid.z) < 0.1, 'map flag matches starting line');
  for (const bowl of world.lunar[road.name].bowls) {
    const f = road.frameAt(bowl.s, {});
    assert.ok(world.grid.heightAt(bowl.x, bowl.z) + 10 < f.y, 'floor below road');
    const x = bowl.x + 1.5 * (f.x - bowl.x), z = bowl.z + 1.5 * (f.z - bowl.z);
    assert.ok(world.grid.heightAt(x, z) > f.y + 10, 'raised crater rim');
    assert.ok(Math.abs(f.bank) > 0.07 && f.bank * f.curvature < 0);
  }
}
assert.deepEqual(MAP_UNLOCKS.lunar, { level: 17, cost: 5200 });
const scene = new LunarScene({ world, quality: QUALITY_PRESETS.High });
const eye = new Vector3(0, 10, 0);
const start = scene.ship.position.clone();
scene.update(eye, 0);
assert.ok(scene.ship.position.equals(start), 'paused ship');
scene.update(eye, 4);
assert.ok(scene.ship.position.x < start.x - 80, 'fly across the grid');
scene.runStart();
assert.ok(scene.ship.position.equals(start), 'restart resets the flyover');
const rocks = scene.rocks.count;
const obstacles = world.obstacles.slice();
scene.setQuality(QUALITY_PRESETS.Low);
assert.ok(rocks > scene.rocks.count);
assert.deepEqual(obstacles, world.obstacles);
const at = {};
for (let i = 0; i < obstacles.length; i += 3) {
  for (const road of world.roads) if (road.locate(obstacles[i], obstacles[i + 1], at)) {
    assert.ok(at.distance - at.halfWidth - obstacles[i + 2] > 2, 'solid scenery clears shoulders');
  }
}
for (const preset of ['day', 'night', 'sunset']) {
  const light = resolveAtmospherePreset(preset, 'lunar');
  assert.ok(light.stars > 0 && !light.clouds && !light.moon);
}

for (const road of world.roads) {
  scene.runStart(road.id);
  assert.deepEqual(scene.courses.map(c => c.lights.visible), world.roads.map(r => r === road));
  const p = new Vector3();
  for (let i = 0; i < 1000; i++) {
    scene.path.getPointAt(i / 1000, p);
    assert.ok(p.y - world.heightAt(p.x, p.z) > 9, road.name + ' flyover clears terrain at ' + i);
  }
}
scene.runStart(0, true);
assert.ok(scene.courses.every(c => c.lights.visible), 'all circuits lit in exploration');

// Switching circuits in free roam should change the reset point, even in reverse.
const roam = new RaceSession({ world, mode: modes.find(m => m.id === 'roam') });
const pose = () => ({ position: {}, quaternion: {} });
for (const road of world.roads) {
  const f = road.frameAt(210, {});
  const reverse = { x: -f.tx, z: -f.tz };
  roam.update(1.1, { position: f, forward: reverse, velocity: { x: -20 * f.tx, z: -20 * f.tz } });
  assert.equal(roam.roamRoadId, road.id);
  assert.equal(roam.hud.wrongWay, false);
  roam.update(0.1, { position: road.frameAt(225, {}), airborne: true });
  roam.update(0.1, { position: { x: 900, z: 900 } });
  const reset = roam.getRespawnPose(pose());
  const expected = world.roadSpawn(road.id, 210, -1, pose());
  assert.ok(Math.hypot(reset.position.x - f.x, reset.position.z - f.z) < 0.1);
  assert.ok(Math.abs(reset.quaternion.y - expected.quaternion.y) < 0.001);
}

// Every challenge must be achievable under the fixed sky and use the stage picker names.
let day = 1;
const career = new Career({ mapId: 'lunar', storage: null, now: () => new Date(Date.UTC(2026, 0, day)) });
const dailyModes = new Set();
for (; day <= 90; day++) {
  const daily = career.daily();
  dailyModes.add(daily.modeId);
  assert.equal(daily.modeLabel, modes.find(m => m.id === daily.modeId).label);
  assert.equal(daily.timeOfDay, null);
  assert.ok(career.dailyMet(daily, { modeId: daily.modeId, time: daily.target, score: daily.target }, { timeOfDay: 'day' }));
}
assert.deepEqual(dailyModes, new Set(ladder.map(m => m.id)));
assert.deepEqual(career.rivals().map(r => r.modeLabel), ladder.slice(0, 3).map(m => m.label));

// Follow the racing line using real steering, brakes, suspension and checkpoint logic.
function drive(mode, records, raceTimeLimit = null) {
  const race = new RaceSession({ world, mode, records, raceTimeLimit });
  const road = world.roads[race.roadId];
  const { crests } = world.lunar[road.name];
  const dt = CONFIG.physics.fixedDt;
  const flights = [];
  let air = 0;
  const car = new Vehicle({ world });
  car.setAssists({ driftAssist: true, abs: true, transmission: 'auto' });
  let state = car.teleport(race.getStartPose({ position: {}, quaternion: {} }));
  const input = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, shift: 0 };
  const loc = {}, target = {}, probe = {};

  let frames = 0;
  while (!race.finished && frames < 360 / dt) {
    world.locate(state.position.x, state.position.z, loc, race.roadId, state.position.y);
    assert.ok(loc.roadId === road.id && Math.abs(loc.lateral) <= loc.halfWidth, 'car stays on the road');
    assert.ok(state.up.y > 0.95, 'car stays upright');
    if (state.wheelsOnGround === 0) air++;
    else if (air) {
      flights.push({ s: Math.round(loc.s), duration: air * dt });
      air = 0;
    }
    road.frameAt(loc.s + 7 + state.speed * 0.45, target);
    const dx = target.x - state.position.x;
    const dz = target.z - state.position.z;
    const right = dx * state.right.x + dz * state.right.z;
    const ahead = dx * state.forward.x + dz * state.forward.z;
    let maxCurvature = 0;
    for (let d = 5; d <= 25 + state.speed * 1.6; d += 5) {
      maxCurvature = Math.max(maxCurvature, Math.abs(road.frameAt(loc.s + d, probe).curvature));
    }
    const speed = Math.min(45, Math.sqrt(9 / maxCurvature));
    input.steer = Math.max(-1, Math.min(1, 2.4 * right / Math.max(2, ahead)));
    input.throttle = state.speed < speed ? 1 : 0;
    input.brake = state.speed > speed + 1.5 ? Math.min(1, (state.speed - speed) / 5) : 0;
    state = car.step(dt, input);
    race.update(dt, state);
    if (race.timedOut) assert.ok(race.extendTime(50), 'extra time available once');
    frames++;
  }
  assert.ok(race.finished && race.result.laps.length === mode.laps, mode.id + ' passed all gates');
  assert.equal(flights.length, mode.laps * crests.length, mode.id + ' jumps');
  for (const [i, flight] of flights.entries()) {
    const distance = flight.s - crests[i % crests.length];
    assert.ok(distance > 0 && distance < 55 && flight.duration > 0.2 && flight.duration < 1.1, 'brief hop over a crest');
  }
  return race.result;
}

const gates = await routeGatesFor('lunar');
const records = {};
const meta = {
  mapId: 'lunar', game: { modes, records },
  career: { daily: () => null, nextUnlock: () => null, nextEvent: () => 'sprint' },
  testDriveOffer: () => null,
};
assert.equal(nextUnfinishedTrack(modes, records), ladder[0]);
for (const [i, mode] of ladder.entries()) {
  const next = ladder[i + 1];
  assert.ok(isTrackOpen(modes, records, mode.id));
  if (next) assert.ok(!isTrackOpen(modes, records, next.id), 'future stage is locked');
  if (mode.laps) {
    const result = drive(mode, records);
    const key = trackKey('lunar', mode.id);
    const medals = medalTargets(key);
    assert.ok(medals.author < result.time && Math.abs(medals.gold - result.time) < 2, key + ' gold pace');
    assert.equal(gates[key].laps, mode.laps);
    assert.deepEqual(gates[key], ROUTE_GATES[key], key + ' server gates match the race');
    console.log(mode.label, result.time.toFixed(2), 's');
  } else {
    const race = new RaceSession({ world, mode, records });
    race.update(mode.timeLimit, race.getStartPose({ position: {}, quaternion: {} }), { score: 0 });
    assert.ok(race.finished && records.drift.score === 0, 'finishing drift counts even without a medal');
  }
  if (next) {
    const offer = MetaLayer.prototype.upNext.call(meta, mode.id);
    assert.equal(offer.modeId, next.id, 'Continue goes forward regardless of medal status');
    assert.equal(offer.modeLabel, next.label);
    assert.equal(nextUnfinishedTrack(modes, JSON.parse(JSON.stringify(records))), next, 'resume after reload');
    assert.ok(!isRoamOpen(modes, records, true));
  }
}
assert.ok(allTracksFinished(modes, records) && isRoamOpen(modes, records, true));
const extended = {};
const result = drive(ladder[0], extended, 150);
assert.ok(result.timeExtended && !extended.sprint.time && isTrackOpen(modes, extended, 'farside'));
assert.ok(!isTrackOpen(modes, { sprint: { bestLap: 160 } }, 'farside'), 'partial run cannot unlock');
const tiers = RIVALS.filter(rival => rival.mapId === 'lunar').map(rival => rival.tier);
assert.deepEqual(tiers.sort(), ['boss', 'challenger', 'rookie']);
scene.dispose();
assert.equal(scene.group.children.length, 0);
