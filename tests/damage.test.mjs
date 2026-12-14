// Crash damage tests: `node tests/damage.test.mjs` (exit code 1 on failure).
// A hard hit dents the body near the contact, fills the right damage zone, throws debris that lands
// and settles on the ground, and repair puts every vertex back.
import * as THREE from 'three';
import { Effects } from '../src/render/Effects.js';
import { CarDamage } from '../src/render/CarDamage.js';

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  (${detail})` : ''}`);
}

const world = { sampleGround(x, z, out) { out.y = 0; out.normal.y = 1; return out; } };

function makeCar() {
  const model = new THREE.Group();
  model.chassis = new THREE.Group();
  model.color = new THREE.Color(0x3366cc);
  model.add(model.chassis);
  // A 1.9 x 1.2 x 4.4 m body, finely divided so it can dent.
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.2, 4.4, 8, 6, 20), new THREE.MeshBasicMaterial());
  body.position.y = 0.7;
  model.chassis.add(body);
  model.updateWorldMatrix(true, true);
  return { model, cockpit: null, body };
}

function state(impact, point, normal) {
  return {
    impact,
    impactPoint: point,
    impactNormal: normal,
    position: new THREE.Vector3(0, 0, 0),
    quaternion: new THREE.Quaternion(),
    velocity: new THREE.Vector3(0, 0, -14),
  };
}

const scene = new THREE.Scene();
const damage = new CarDamage({ scene, world });
const car = makeCar();
const shared = car.body.geometry;
const before = Float32Array.from(shared.attributes.position.array);
damage.attach(car);

// Small knock below the crush threshold: nothing happens.
damage.update(1 / 60, state(2, { x: 0, y: 0.7, z: -2.2 }, { x: 0, z: 1 }));
check('tiny knock leaves the body alone', car.body.geometry === shared && damage.level === 0);

// 50 km/h into a wall nose first (wall normal points back at the car, +z).
damage.update(1 / 60, state(14, { x: 0, y: 0.7, z: -2.2 }, { x: 0, z: 1 }));
const pos = car.body.geometry.attributes.position;
let maxMove = 0;
let farMove = 0;
for (let i = 0; i < pos.count; i++) {
  const d = Math.hypot(pos.getX(i) - before[i * 3], pos.getY(i) - before[i * 3 + 1], pos.getZ(i) - before[i * 3 + 2]);
  if (before[i * 3 + 2] < -1.6) maxMove = Math.max(maxMove, d);
  if (before[i * 3 + 2] > 1.5) farMove = Math.max(farMove, d);
}
check('nose crushes 0.25-0.6 m at 50 km/h', maxMove > 0.25 && maxMove <= 0.62, `${maxMove.toFixed(2)} m`);
check('the tail is untouched', farMove === 0, `${farMove}`);
check('shared template geometry is not modified', shared.attributes.position.array.every((v, i) => v === before[i]));
check('front zone takes the damage', damage.zones.front > 0.3 && damage.zones.rear === 0, JSON.stringify(damage.zones));
check('damage costs power', damage.powerFactor < 1 && damage.powerFactor >= 0.7, damage.powerFactor.toFixed(2));

const pieces = Object.values(damage.debris.pools).reduce((n, p) => n + p.items.length, 0);
check('the hit throws debris', pieces >= 8, `${pieces} pieces`);
check('a big nose hit drops the bumper', damage.lost.has('frontBumper'));

// Let the debris fly and settle.
for (let t = 0; t < 8; t += 1 / 60) damage.update(1 / 60, null);
let below = 0;
let moving = 0;
for (const pool of Object.values(damage.debris.pools)) {
  for (const it of pool.items) {
    if (it.pos.y < -0.01) below++;
    if (it.vel.length() > 0.5) moving++;
  }
}
check('debris stays on top of the ground', below === 0, `${below} below`);
check('debris comes to rest within 8 s', moving === 0, `${moving} still moving`);

// Side swipe on the left: the left zone and a mirror.
damage.update(1 / 60, state(9, { x: -0.95, y: 0.9, z: -0.3 }, { x: 1, z: 0 }));
check('side hit damages the left', damage.zones.left > 0, damage.zones.left.toFixed(2));
check('side hit knocks the mirror off', damage.lost.has('mirror-left'));
check('left damage pulls the steering left', damage.steerPull > 0, damage.steerPull.toFixed(3));

damage.repair();
check('repair restores the original geometry', car.body.geometry === shared && damage.level === 0 && damage.lost.size === 0);
damage.reset();
check('reset sweeps the road', Object.values(damage.debris.pools).every((p) => p.items.length === 0));

// Strada-style ModelCar hierarchy: paint crushes, while glass/cabin/lens/tail/reverse/caliper stay intact.
{
  const strada = new THREE.Group();
  strada.chassis = new THREE.Group();
  strada.color = new THREE.Color(0xd62828);
  strada.add(strada.chassis);

  const body = new THREE.Group();
  body.name = 'body';
  strada.chassis.add(body);

  const paintMat = new THREE.MeshStandardMaterial({ name: 'Strada_Paint' });
  const paint = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.0, 4.2, 8, 6, 20), paintMat);
  paint.name = 'mesh_0';
  paint.position.set(0, 0.6, 0);

  const glassMat = new THREE.MeshPhysicalMaterial({ name: 'Strada_Glass', transparent: true, opacity: 0.4 });
  const glass = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.8, 2, 2, 2), glassMat);
  glass.name = 'mesh_0_2';
  glass.position.set(0, 0.75, -1.6);

  const lensMat = new THREE.MeshStandardMaterial({ name: 'Strada_Headlamp_Lens' });
  lensMat.userData.lens = true;
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.2, 2, 2, 2), lensMat);
  lens.name = 'mesh_0_5';
  lens.position.set(0.45, 0.65, -2.0);

  const tailMat = new THREE.MeshStandardMaterial({ name: 'Strada_Tail_Lamp' });
  tailMat.userData.role = 'tail';
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.2, 2, 2, 2), tailMat);
  tail.name = 'mesh_0_6';
  tail.position.set(0.45, 0.78, 2.0);

  const revMat = new THREE.MeshStandardMaterial({ name: 'Strada_Reverse_Lamp' });
  revMat.userData.role = 'reverse';
  const rev = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.1, 2, 2, 2), revMat);
  rev.name = 'mesh_0_7';
  rev.position.set(0.2, 0.76, 2.0);

  body.add(paint, glass, lens, tail, rev);

  const cabin = new THREE.Group();
  cabin.name = 'Strada_ExteriorCabin';
  const cabinAlcantara = new THREE.Mesh(
    new THREE.BoxGeometry(0.8, 0.4, 0.8, 2, 2, 2),
    new THREE.MeshStandardMaterial({ name: 'Strada_Alcantara' }),
  );
  cabinAlcantara.name = 'mesh_5_1';
  cabinAlcantara.position.set(0, 0.7, -1.5);
  const cabinEngine = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.3, 0.5, 2, 2, 2),
    new THREE.MeshStandardMaterial({ name: 'Strada_Engine' }),
  );
  cabinEngine.name = 'mesh_5_4';
  cabinEngine.position.set(0, 0.65, 1.5);
  cabin.add(cabinAlcantara, cabinEngine);
  strada.chassis.add(cabin);

  const caliper = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.15, 0.15, 2, 2, 2),
    new THREE.MeshStandardMaterial({ name: 'Strada_Caliper' }),
  );
  caliper.name = 'caliper_FL';
  caliper.position.set(-0.4, 0.55, -1.7);
  strada.chassis.add(caliper);

  strada.updateWorldMatrix(true, true);
  const snapshots = new Map([
    ['Strada_Glass', Float32Array.from(glass.geometry.attributes.position.array)],
    ['Strada_Alcantara', Float32Array.from(cabinAlcantara.geometry.attributes.position.array)],
    ['Strada_Engine', Float32Array.from(cabinEngine.geometry.attributes.position.array)],
    ['Strada_Headlamp_Lens', Float32Array.from(lens.geometry.attributes.position.array)],
    ['Strada_Tail_Lamp', Float32Array.from(tail.geometry.attributes.position.array)],
    ['Strada_Reverse_Lamp', Float32Array.from(rev.geometry.attributes.position.array)],
    ['Strada_Caliper', Float32Array.from(caliper.geometry.attributes.position.array)],
  ]);
  const paintBefore = Float32Array.from(paint.geometry.attributes.position.array);

  damage.attach({ model: strada, cockpit: null, body });
  damage.update(0.2, state(14, { x: 0, y: 0.7, z: -2.0 }, { x: 0, z: 1 }));
  damage.update(0.2, state(14, { x: 0, y: 0.75, z: 2.0 }, { x: 0, z: -1 }));

  let paintMoved = 0;
  const pPos = paint.geometry.attributes.position;
  for (let i = 0; i < pPos.count; i++) {
    paintMoved = Math.max(paintMoved, Math.hypot(
      pPos.getX(i) - paintBefore[i * 3],
      pPos.getY(i) - paintBefore[i * 3 + 1],
      pPos.getZ(i) - paintBefore[i * 3 + 2],
    ));
  }
  check('Strada_Paint crushes under 50 km/h impact', paintMoved > 0.25, `${paintMoved.toFixed(2)} m`);

  const intact = (label, mesh) => {
    const beforeArr = snapshots.get(label);
    const afterArr = mesh.geometry.attributes.position.array;
    const same = beforeArr.length === afterArr.length && beforeArr.every((v, i) => v === afterArr[i]);
    check(`${label} stays byte-identical under crash damage`, same);
  };
  intact('Strada_Glass', glass);
  intact('Strada_Alcantara', cabinAlcantara);
  intact('Strada_Engine', cabinEngine);
  intact('Strada_Headlamp_Lens', lens);
  intact('Strada_Tail_Lamp', tail);
  intact('Strada_Reverse_Lamp', rev);
  intact('Strada_Caliper', caliper);
  damage.reset();
}

damage.dispose();

// Sparks start on the struck panel and skip along the local road surface.
const effects = new Effects(scene);
const scrape = state(1, { x: 3, y: .42, z: 4 }, { x: 1, z: 0 });
scrape.velocity.z = -40;
scrape.wheels = [
  { contact: true, contactPoint: { x: 3, y: 0, z: 4 }, contactNormal: { x: 0, y: 1, z: -.12 } },
  { contact: true, contactPoint: { x: 1, y: 1, z: 5 }, contactNormal: { x: 0, y: 1, z: 0 } },
];
effects.emitImpact(scrape);
check('gentle touch produces no sparks', effects.sparksAlive === 0);
scrape.impact = 14;
effects.emitImpact(scrape);
const count = effects.sparksAlive;
let local = count > 0;
for (let k = 0; k < count; k++) {
  const i = k * 3;
  const pos = effects.sparkPos, vel = effects.sparkVel;
  local &&= Math.hypot(pos[i] - 3, pos[i + 1] - .42, pos[i + 2] - 4) < .1 &&
    vel[i] > 0 && vel[i + 2] < 0 && Math.abs(effects.sparkSlopeZ[k] - .12) < .001;
}
check('glancing impact emits from the contact, along and away from the wall', local);
let aboveGround = true;
for (let frame = 0; frame < 120; frame++) {
  effects.updateSparks(1 / 120);
  for (let k = 0; k < count; k++) {
    if (effects.sparkLife[k] <= 0) continue;
    const i = k * 12;
    for (const points of [effects.sparkHead, effects.sparkTail]) {
      aboveGround &&= points[i + 1] >= .12 * (points[i + 2] - 4);
    }
  }
}
check('both ends of each hot trail follow the nearest tyre contact plane', aboveGround);
check('all fragments cool and disappear', !effects.sparksAlive && effects.sparkHeat.every(h => h === 0));
const index = effects.sparkCursor;
effects.spark(0, .025, 0, 3, -4, 0, .01);
effects.updateSparks(1 / 60);
check('a fragment bounces with reduced speed', effects.sparkVel[index * 3 + 1] > 0 &&
  effects.sparkVel[index * 3 + 1] < 4 && effects.sparkVel[index * 3] < 3);
effects.clear();
check('reset removes hot trails', !effects.sparksAlive && effects.sparkHeat.every(h => h === 0));
effects.dispose();

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
