import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { World } from '../src/world/World.js';
import { MAPS } from '../src/world/maps.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { CARS, getCar } from '../src/vehicle/cars.js';
import { getMode } from '../src/config.js';
import { RaceSession } from '../src/game/RaceSession.js';
import { HandlingTask, PaperPractice, PaperRival } from '../src/game/PaperPractice.js';
import { SpeedBlur } from '../src/render/SpeedBlur.js';
import { CameraRig } from '../src/render/CameraRig.js';
import { FoliageSightline } from '../src/render/paper/mill.js';
import { GhostRecorder } from '../src/ghost/GhostRecorder.js';
import { decodeGhost, encodeGhost } from '../src/ghost/ghostCodec.js';
import { loanerExit, weeklyEvent, WEEK } from '../src/net/loanerRules.js';
import { validateLoaner } from '../server/src/loaner.js';
import { Hud } from '../src/ui/Hud.js';

// A return through the menu between rounds must not cover race results with Daily Rewards.
{
  const hud = Object.assign(Object.create(Hud.prototype), {
    screen: 'menu', checkInCanAutoOpen: true, checkin: { claimable: true },
    renderParty() {}, openCheckIn() { this.checkinOpen = true; },
    closeCheckIn() { this.checkinOpen = false; }, applyScreen() {}, q() { return {}; },
  });
  for (const status of ['lobby', 'countdown', 'racing', 'results']) {
    hud.setParty({ status });
    hud.maybeAutoOpenCheckIn();
    assert.ok(!hud.checkinOpen && !hud.checkInAutoShown);
  }
  hud.openCheckIn();
  hud.setParty({ status: 'countdown' });
  assert.equal(hud.checkinOpen, false);
  hud.openCheckIn();
  hud.showPartyResults({ rows: [] }, { force: true });
  assert.equal(hud.checkinOpen, false);
  hud.setParty(null);
  hud.screen = 'menu';
  hud.maybeAutoOpenCheckIn();
  assert.equal(hud.checkinOpen, true);
  console.log('Daily Rewards deferred through rematch and results, available after leaving');
}

const paper = await new World(MAPS.paper.config).build();
const mode = getMode('sprint', 'paper');
const dt = 1/60;
const clamp = x => Math.max(-1, Math.min(1,x));

function driver(world, route, cap = 45, lat = 9) {
  const loc = {}, ahead = {}, probe = {};
  const road = world.roads[route.roadId];
  return state => {
    const p = state.position;
    world.locate(p.x, p.z, loc, route.roadId, p.y);
    const f = road.frameAt(loc.s + route.direction * (7 + state.speed*.45), ahead);
    const dx = f.x-p.x, dz = f.z-p.z;
    const lx = dx*state.right.x+dz*state.right.z, lz = dx*state.forward.x+dz*state.forward.z;
    let curvature = 0;
    for (let k=5; k<=25+state.speed*1.6; k+=5) {
      curvature = Math.max(curvature, Math.abs(road.frameAt(loc.s+route.direction*k,probe).curvature));
    }
    const target = Math.min(cap, Math.sqrt(lat / Math.max(curvature,.0001)));
    return { steer: clamp(2.4*lx / Math.max(2,lz)), throttle: +(state.speed < target), shift: 0,
      brake: state.speed > target + 1.5 ? Math.min(1,(state.speed-target)/5) : 0, s: loc.s };
  };
}

function drill(id, car, lift = true, previous = null) {
  const vehicle = new Vehicle({world:paper, tuning:car.tuning});
  const session = new RaceSession({world:paper,mode:{...mode,practice:true}});
  const practice = new PaperPractice(paper,mode,id);
  const guide = driver(paper,paper.routes.loop,42,car.id === 'thar' ? 5.8 : 8);
  practice.task = new HandlingTask(car.id,vehicle.tuning.inertiaBox.width);
  practice.previous = previous;
  let state = vehicle.teleport(paper.getSpawn('loop',practice.sector.start));
  vehicle.velocity.copy(state.forward).multiplyScalar(22);
  let detail = '';
  while (!detail && practice.age < 31) {
    const input = guide(state);
    const d = input.s - practice.sector.entry;
    if (id === 'mill' && d >= 0 && d < 106) {
      input.brake = 0;
      if (car.id === 'hatch') input.throttle = lift && d>12 && d<20 ? 0 : .36;
      if (['thar','supra','vortice'].includes(car.id) && d < 12) input.throttle = 0;
      if (d>70) input.throttle = 1;
    }
    state = vehicle.step(dt,input);
    session.update(dt,state);
    detail = practice.update(dt,state,session,'kmh',input);
  }
  console.log(id,car.id,practice.age.toFixed(2),detail.replaceAll('\n',' · '));
  return { practice, detail };
}
for (const car of CARS) {
  const {practice,detail} = drill('mill',car);
  assert.ok(practice.age>=20 && practice.age<=30);
  assert.match(detail,/Goal met/);
}
{
  const task = new HandlingTask('vortice', getCar('vortice').tuning.inertiaBox.width);
  const sample = (progress, throttle, speed, count) => {
    for (let i = 0; i < count; i++) task.sample(dt, progress, { halfWidth: 5, lateral: 0 },
      { forwardSpeed: speed, steerAngle: 0 }, { throttle, brake: 0 });
  };
  sample(.1, 0, 0, 20);
  assert.equal(task.coast, 0, 'waiting at rest is not coasting');
  sample(.25, 0, 20, 12);
  sample(.7, 1, 20, 6);
  sample(.75, 0, 20, 1);
  sample(.8, 1, 20, 6);
  assert.equal(task.result().pass, false, 'separate taps do not count as a hold');
  sample(.9, 1, 20, 6);
  assert.equal(task.result().pass, true);
}
for (const id of ['orchard','windmill']) {
  const {practice} = drill(id,getCar('hatch'));
  assert.ok(practice.attempt && practice.age>=20 && practice.age<=30);
}
const first = drill('mill',getCar('hatch'),false);
const second = drill('mill',getCar('hatch'),true,first.practice.attempt);
assert.match(second.detail,/Matched entry/);

const far = {position:{x:1e6,z:1e6},speed:0};
for (const side of [-1,1]) {
  const cpu = new PaperRival(paper,mode);
  const pose = paper.getSpawn('loop',180);
  const f = paper.roads[0].frameAt(180,{});
  pose.position.x += f.rx*side*1.2;
  pose.position.z += f.rz*side*1.2;
  let clearance = Infinity;
  const start = performance.now();
  for (let i=0;i<60*120 && !cpu.result;i++) {
    const other = {position:pose.position,speed:0};
    cpu.step(dt,other);
    const p = cpu.state.position;
    const dist = Math.hypot(p.x-pose.position.x,p.z-pose.position.z);
    clearance = Math.min(clearance,dist);
  }
  assert.ok(clearance > 2.5 && cpu.result?.time<110);
  console.log('pass',side,clearance,cpu.result?.time,'ms total',performance.now()-start);
}
const spun = new PaperRival(paper,mode);
for (let i=0;i<60*130 && !spun.result;i++) {
  if (i === 300) {
    const before = spun.state.quaternion.clone();
    spun.vehicle.quaternion.setFromAxisAngle(spun.state.up,Math.PI).multiply(before);
    spun.vehicle.velocity.set(0,0,0);
  }
  spun.step(dt,far);
}
assert.ok(!spun.dnf && spun.result?.time < 120);
console.log('180 degree spin recovered, finished in',spun.result.time);
const stuck = new PaperRival(paper,mode);
for (let i=0;i<92;i++) stuck.drive(dt,far);
assert.ok(stuck.recoveryCount===1 && stuck.controls.brake>0);
for (let i=0;i<720;i++) stuck.drive(dt,far);
assert.ok(stuck.dnf);

for (const hz of [30,60,120]) {
  const rig = new CameraRig({world:paper});
  const vehicle = new Vehicle({world:paper});
  const s = vehicle.teleport(paper.getSpawn('loop',90));
  const view = new FoliageSightline();
  rig.launchInertia = true;
  for (const cancel of ['lift','brake','handbrake']) {
    rig.snap(); rig.launch();
    s.velocity.copy(s.forward).multiplyScalar(8);
    s.throttle = 1; s.brake = 0; s.handbrake = false;
    for (let i=0;i<hz/4;i++) rig.follow(1/hz,s);
    if (cancel === 'lift') s.throttle = 0;
    else s[cancel] = 1;
    rig.follow(1/hz,s);
    let offset = rig.launchOffset;
    s.throttle = 1; s.brake = 0; s.handbrake = false; s.boosting = true;
    for (let i=0;i<hz;i++) {
      rig.follow(1/hz,s);
      assert.ok(rig.launchOffset <= offset);
      offset = rig.launchOffset;
    }
    assert.ok(offset < .001);
  }
  view.update(rig.camera.position,s.position,.05);
  view.update(rig.camera.position,s.position,.05);
  assert.ok(view.eyes.value.some(e=>e.w>0));
  view.update(rig.camera.position,s.position,.2);
  assert.ok(view.eyes.value.every(e=>!e.w));
  view.update(s.position,s.position,.1);
  assert.ok(view.car.value.x>1e5);
  rig.launch(); rig.cycle();
  assert.equal(rig.launchTime,0);
  console.log('launch, lift, brake, boost, handbrake, switch and foliage reset',hz);
}

const monday = Date.UTC(2026,11,14);
async function loanerRun(index, pulse = 30, gap = 0) {
  const t = monday + index * WEEK;
  const event = weeklyEvent(t);
  const {mapId,modeId} = event;
  const map = MAPS[mapId];
  const data = map.assets?.json ? JSON.parse(readFileSync(new URL(map.assets.json))) : null;
  const world = index === 0 ? paper : await new World(map.config,data).build();
  const m = getMode(modeId,mapId);
  const session = new RaceSession({world,mode:m});
  const vehicle = new Vehicle({world,tuning:getCar('hatch').tuning});
  const guide = driver(world,world.routes[m.route],index===0 ? 32 : index===1 ? 22 : 39,8);
  const rec = new GhostRecorder({rate:10});
  rec.start(mapId+'.'+modeId,'Asha','pearl');
  let s = vehicle.teleport(session.getStartPose(world.getSpawn(m.route,0)));
  let start = null, outside = 0;
  for (let i=0;i<9600 && !session.finished;i++) {
    const input = guide(s);
    if (start === null && (index === 0 ? input.s >= 420 : index === 1 && i>210)) start = i;
    if (start !== null) {
      const a = i - start;
      if (a < pulse || (index === 1 && a >= pulse+gap && a < pulse+gap+32)) {
        input.handbrake = true;
        input.steer = a < pulse ? 1 : -1;
        input.throttle = .32;
        input.brake = 0;
      }
    }
    s = vehicle.step(dt,input);
    session.update(dt,s);
    if (session.offRoad || session.wrongWay) outside++;
    if (!session.finished) rec.sample(session.elapsed,s);
  }
  const text = encodeGhost(rec.finish(session.elapsed,0));
  const ghost = decodeGhost(text);
  const best = index < 2 ? loanerExit(ghost,mapId) : null;
  const body = { name:'Asha', playerId:'practice1', key:event.key, modeId:mapId+'.'+modeId, ghost:text, level:1,
    setup:{car:'hatch',kit:'0000'}, respawns:0, timeExtended:false, invalid:false, rules:'stock-auto-v1',
    [event.kind]: index < 2 ? best?.points || 1 : Math.round(session.elapsed*100)/100 };
  const checked = validateLoaner(body,t);
  console.log(mapId, 'time', session.elapsed, 'outside',outside,'exit',best,'check',checked.reason || checked.ok);
  return {body,t,checked};
}
for (const i of [0,1,2]) {
  const {body,t,checked} = await loanerRun(i,i===1 ? 33 : 30);
  assert.equal(checked.ok, true, checked.reason);
  assert.ok(!validateLoaner({...body,invalid:true},t).ok);
  assert.ok(!validateLoaner({...body,timeExtended:true},t).ok);
  assert.ok(!validateLoaner({...body,setup:{car:'hatch',kit:'0100'}},t).ok);
  assert.ok(!validateLoaner({...body,respawns:1},t).ok);
  assert.ok(!validateLoaner(body,t+WEEK).ok);
  assert.ok(!validateLoaner({...body,[i===2?'time':'score']:9999},t).ok);
}

// Sample a fixed brake command at the 100 m board. Compare the same line
// with each camera setting. The simulated driver does not judge visibility.
const board = paper.paper.marks['mill bend.from'] - 100;
for (const kmh of [100,130,160,180]) {
  let baseline;
  for (const compact of [true,false]) for (const blur of ['off','full','half']) {
    const rig = new CameraRig({world:paper});
    rig.compactChase = compact;
    rig.shakeEnabled = false;
    const effect = new SpeedBlur();
    const renderer = {
      info: {}, getDrawingBufferSize: out => out.set(960,540),
      copyFramebufferToTexture() {}, render() {},
    };
    const v = new Vehicle({world:paper,tuning:getCar('hatch').tuning});
    let state = v.teleport(paper.getSpawn('loop',board-30));
    v.velocity.copy(state.forward).multiplyScalar(kmh/3.6);
    const guide = driver(paper,paper.routes.loop,kmh/3.6,9);
    let delta, speed, stop;
    for(let i=0; i<600; i++) {
      const input = guide(state);
      if (input.s >= board && delta === undefined) {
        delta = input.s - board;
        speed = state.speedKmh;
      }
      input.boost = kmh===180 && delta===undefined;
      input.throttle = +(delta===undefined && (state.speedKmh < kmh || input.boost));
      input.brake = delta===undefined ? 0 : 1;
      state = v.step(dt,input);
      rig.follow(dt,state,input);
      if (blur !== 'off') effect.render(renderer,rig.camera,state,false,dt,blur==='half');
      if (state.speed<.5 && delta!==undefined) {
        stop = input.s - board;
        break;
      }
    }
    if (blur !== 'off') assert.ok(effect.uniforms.strength.value>0);
    effect.dispose();
    assert.ok(delta < 1 && stop > 0);
    const result = [delta,speed,stop];
    if (!baseline) baseline = result;
    assert.deepEqual(result,baseline);
  }
  console.log('100 m board · initial km/h, command overshoot m, actual km/h, stop m',kmh,baseline.map(v=>v.toFixed(3)));
}
