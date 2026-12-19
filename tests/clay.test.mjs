// Run with node tests/clay.test.mjs. Exercise the generated road and the actual car and race rules.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { World } from '../src/world/World.js';
import { MAPS } from '../src/world/maps.js';
import { modesForWorld, QUALITY_PRESETS } from '../src/config.js';
import { ClayScene } from '../src/render/ClayScene.js';
import { RoadView } from '../src/render/RoadView.js';
import { resolveAtmospherePreset } from '../src/render/Atmosphere.js';
import { RaceSession } from '../src/game/RaceSession.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { RIVALS, medalTargets, MAP_UNLOCKS } from '../src/meta/catalog.js';
import { trackKey } from '../src/meta/trackKey.js';
import { routeGatesFor } from '../server/scripts/route-gates.mjs';
import { ROUTE_GATES } from '../server/src/routeGates.js';

const world = new World(MAPS.clay.config);
await world.build();
const road = world.roads[0];
const { sectors, village } = world.clay;
assert.ok(world.built && road.closed && road.length > 2900 && road.length < 3100);
assert.ok(world.routes.loop.startS > village.from && world.routes.loop.startS < village.to);
assert.ok(Math.max(...road.grade.map(Math.abs)) < 0.075, 'gentle grades, including the join');
assert.ok(Math.max(...road.py) - Math.min(...road.py) > 40, 'a distinct crest above the valley');

// The 70/30 split is measured in metres, including the short links between tight bends.
// Check the actual curvature in each sector so changing labels alone cannot satisfy it.
let tough = 0;
let end = 0;
for (const { name, from, to, difficulty } of sectors) {
  assert.equal(from, end);
  assert.ok(to > from);
  end = to;
  let tightest = Infinity;
  let lastDirection = 0;
  let turns = 0;
  for (let s = from; s < to; s += 2) {
    const { curvature } = road.frameAt(s, {});
    const radius = 1 / Math.abs(curvature);
    tightest = Math.min(tightest, radius);
    if (radius < 55 && lastDirection !== Math.sign(curvature)) {
      turns++;
      lastDirection = Math.sign(curvature);
    }
  }
  if (difficulty === 'tough') {
    tough += to - from;
    assert.ok(tightest > 25 && tightest < 40 && turns >= 3, name + ' must link tight left and right turns');
  } else {
    assert.equal(difficulty, 'moderate');
    assert.ok(tightest > 65 && tightest < 140, name + ' should have flowing sweepers');
  }
}
assert.equal(end, road.length);
assert.ok(Math.abs(tough / road.length - 0.30) < 0.001);

// Check the rolling verges as well as clearance between separate arms of the road.
let closest = Infinity;
const gap = Math.ceil(150 / road.spacing);
for (let i = 0; i < road.count; i += 2) {
  for (let j = i + gap; j <= Math.min(road.count - 1, road.count + i - gap); j += 2) {
    closest = Math.min(closest, Math.hypot(road.px[i] - road.px[j], road.pz[i] - road.pz[j]));
  }
  for (const lateral of [-30, 30]) {
    const ground = world.grid.heightAt(road.px[i] + road.rx[i] * lateral, road.pz[i] + road.rz[i] * lateral);
    assert.ok(Math.abs(ground - road.py[i]) < 8, 'no cliff along a verge');
  }
}
assert.ok(closest > 60, 'no crossing or near-miss');
console.log(`Clay lap ${road.length.toFixed(1)} m, ${(road.length - tough).toFixed(1)} m moderate, ${tough.toFixed(1)} m tough`);

// Include the real roadside colliders in the driving test. Foliage LOD and
// time of day can change during a run without moving collision boundaries.
assert.deepEqual(MAP_UNLOCKS.clay, { level: 7, cost: 1200 });
const scenery = new ClayScene({ world, quality: QUALITY_PRESETS.High });
const roads = new RoadView({ world, quality: QUALITY_PRESETS.High });
const start = road.frameAt(world.routes.loop.startS, {});
const camera = new Vector3(start.x, start.y + 3, start.z);
const obstacles = world.obstacles.slice();
assert.ok(obstacles.length > 300 && obstacles.length % 3 === 0);
for (let i = 0; i < obstacles.length; i += 3) {
  const at = {};
  if (road.locate(obstacles[i], obstacles[i + 1], at)) {
    assert.ok(at.distance - at.halfWidth - obstacles[i + 2] > 1.2, 'solid scenery clears both lanes and shoulders');
  }
}
const children = scenery.group.children;
for (const name of ['cottage', 'bakery', 'apple', 'sunflowers', 'mill', 'cloud', 'Bluebirds', 'left', 'right']) {
  assert.ok(children.some(child => child.name === name), 'missing ' + name);
}
for (const geometry of Object.values(scenery.geometry)) {
  assert.ok(geometry.index.count > 0 && Number.isFinite(geometry.boundingSphere.radius));
  for (const attr of Object.values(geometry.attributes)) assert.ok(attr.array.every(Number.isFinite));
}
assert.ok(roads.asphaltMesh.material.userData.clay);
const sails = children.find(child => child.name === 'Daisy sails');
const rest = sails.quaternion.clone();
scenery.update(camera, 1 / 24);
assert.ok(sails.quaternion.equals(rest), 'hold the first pose');
scenery.update(camera, 1 / 24);
assert.ok(!sails.quaternion.equals(rest), 'move on the next twelfth of a second');
for (const look of ['day', 'sunset', 'night']) {
  scenery.setTimeOfDay(look);
  const atmosphere = resolveAtmospherePreset(look, 'clay');
  assert.equal(scenery.sky.material.uniforms.horizon.value.getHex(), atmosphere.fogColor);
  assert.equal(scenery.glow.value > 0, look !== 'day');
}
scenery.setQuality(QUALITY_PRESETS.Low);
scenery.update(camera, 0);
assert.deepEqual(world.obstacles, obstacles);
assert.ok(!children.some(child => child.castShadow));

const modes = modesForWorld(world);
for (const id of ['sprint', 'circuit', 'drift', 'roam']) assert.ok(modes.some(mode => mode.id === id));
const circuit = modes.find(mode => mode.id === 'circuit');
const race = new RaceSession({ world, mode: circuit });
assert.equal(race.totalLaps, 2);
assert.ok(race.cpCount >= 6);

// Follow the centreline with the same steering and curvature limits as the PaperRazzi driver.
// The first lap includes a standing start, so one circuit also supplies the sprint benchmark.
const car = new Vehicle({ world });
car.setAssists({ driftAssist: true, abs: true, transmission: 'auto' });
let state = car.teleport(race.getStartPose({ position: {}, quaternion: {} }));
const input = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, shift: 0 };
const loc = {}, target = {}, probe = {};
let toughFrames = 0;
let frames = 0;
while (!race.finished && frames < 360 * 60) {
  world.locate(state.position.x, state.position.z, loc, race.roadId, state.position.y);
  assert.ok(loc.roadId === road.id && Math.abs(loc.lateral) <= loc.halfWidth, 'car stays on the road');
  assert.ok(state.up.y > 0.95, 'car stays upright');
  if (sectors.some(s => s.difficulty === 'tough' && loc.s >= s.from && loc.s < s.to)) toughFrames++;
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
  state = car.step(1 / 60, input);
  race.update(1 / 60, state);
  frames++;
}
assert.ok(race.finished && race.result.laps.length === 2, 'driver passed all gates twice');
assert.ok(toughFrames / frames > 0.35, 'tough 30% takes longer per metre than the rest of the lap');
console.log(`Clean first lap ${race.result.laps[0].toFixed(2)} s, circuit ${race.result.time.toFixed(2)} s`);

const gates = await routeGatesFor('clay');
for (const [id, time] of [['sprint', race.result.laps[0]], ['circuit', race.result.time]]) {
  const key = trackKey('clay', id);
  const medals = medalTargets(key);
  assert.ok(medals.author < time && Math.abs(medals.gold / time - 1) < 0.1, id + ' medal calibration');
  assert.equal(gates[key].laps, id === 'sprint' ? 1 : 2);
  assert.deepEqual(gates[key], ROUTE_GATES[key], id + ' server gates match the road');
}
const tiers = RIVALS.filter(rival => rival.mapId === 'clay').map(rival => rival.tier);
assert.deepEqual(tiers.sort(), ['boss', 'challenger', 'rookie']);
roads.dispose();
scenery.dispose();
assert.equal(scenery.group.children.length, 0);
