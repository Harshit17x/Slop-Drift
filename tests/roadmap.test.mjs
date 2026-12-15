import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { World } from '../src/world/World.js';
import { MAPS, parseMapData } from '../src/world/maps.js';
import { getMode, modesForWorld, normalizeSettings } from '../src/config.js';
import { Career } from '../src/meta/Career.js';
import { REGIONAL_GOALS } from '../src/meta/regionalGoals.js';
import { isTrackOpen, isRoamOpen, nextUnfinishedTrack } from '../src/meta/trackLock.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { Game } from '../src/core/Game.js';
import { RaceSession } from '../src/game/RaceSession.js';
import { MetaLayer } from '../src/game/MetaLayer.js';
import { CameraRig } from '../src/render/CameraRig.js';
import { speedStreaks } from '../src/ui/speedStreaks.js';
import { formatSpeed, distanceLabel } from '../src/ui/units.js';
import { rewardAccess } from '../src/platform/rewardAccess.js';
import { CrazyGamesPlatform } from '../src/platform/CrazyGames.js';
import { PaperRival, SectorClock, costlySector, describeSector, paperSectors, TASKS } from '../src/game/PaperPractice.js';
import { CARS } from '../src/vehicle/cars.js';
import { bendAhead, drivingCue } from '../src/game/roadCoach.js';

const memory = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v) };
};
const career = (mapId, storage = memory()) => new Career({ mapId, storage, now: () => new Date('2026-12-15T00:00Z') });
const finish = (c, modeId, respawns = 0, time = 95) => {
  c.beginRun({ modeId });
  return c.finishRun({ modeId, respawns, score: 0, laps: [time], time, isRecord: false });
};
for (const map of ['alpine', 'paper']) {
  const c = career(map);
  finish(c, 'sprint', 1);
  finish(c, 'circuit');
  assert.ok(!c.profile.achievements['clean-lap']);
  finish(c, 'sprint');
  assert.ok(c.profile.achievements['clean-lap']);
  const again = finish(c, 'sprint');
  assert.ok(!again.achievements.some(a => a.id === 'clean-lap'));
}
console.log('06 Clean Sheet requires sprint and zero resets, both regions, no repeat award');

assert.equal(rewardAccess(null, false), 'free');
assert.equal(rewardAccess(null, true), 'unavailable');
assert.equal(rewardAccess({ initialized: true, rewardedAvailable: false }), 'unavailable');
for (const outcome of ['success','failed','declined']) {
  let paid = 0, ended = 0;
  const platform = new CrazyGamesPlatform();
  platform.sdk = { ad: { requestAd: async (type, events) => {
    events.adStarted();
    if (outcome === 'success') events.adFinished();
    else events.adError({ code: outcome });
    events.adFinished();
  } } };
  await platform._runAdRequest('rewarded', { onReward: () => paid++, onFinish: () => ended++ });
  assert.equal(paid, Number(outcome === 'success'));
  assert.equal(ended, 1);
  assert.ok(!platform.adActive);
}
for (const outcome of ['success','offline','decline','free']) {
  let paid=0, done=0;
  const g={platform: outcome==='free'?null:{initialized:true,rewardedAvailable:outcome!=='offline',
    requestRewardedAd(callbacks) {
      callbacks.onBeforeRequest();
      callbacks.onStart();
      if(outcome==='success')callbacks.onReward();
      else callbacks.onUnavailable();
      callbacks.onFinish();
      callbacks.onReward();
    }},
    adBlocking:false,setAdBlocking(v){this.adBlocking=v;},onAdStarted(){}};
  Game.prototype.runRewardedAd.call(g,{onReward(){paid++;},onFinish(){done++;}});
  assert.equal(paid,Number(['free','success'].includes(outcome)));
  assert.equal(done,1);
  assert.equal(g.adBlocking,false);
}
assert.equal(formatSpeed(160,'mph'),'99 mph');
assert.equal(formatSpeed(-10,'mph',true),'-6 mph');
assert.equal(distanceLabel(1609.344,'mph'),'1.0 mi');
console.log('09–10 Guest, unavailable and duplicate ad callbacks, signed units and distances');

let world;
assert.deepEqual(Object.keys(REGIONAL_GOALS).sort(),Object.keys(MAPS).sort());
for (const [mapId, map] of Object.entries(MAPS)) {
  let data = map.assets?.json ? JSON.parse(readFileSync(new URL(map.assets.json))) : null;
  if (map.assets?.terrain) {
    const b = readFileSync(new URL(map.assets.terrain));
    data = parseMapData(data, b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  }
  const w = await new World(map.config,data).build();
  if (mapId === 'paper') world = w;
  const def = REGIONAL_GOALS[mapId];
  const m = modesForWorld(w).find(m => m.id === def.mode);
  assert.ok(m, mapId + ' ' + def.mode);
  const road = w.roads[w.routes[m.route].roadId];
  const store = memory(), c = career(mapId, store);
  assert.ok(c.targetsFor(m.id), mapId);
  if (!c.isMapOwned(mapId)) {
    assert.equal(c.regionalGoal(),null);
    c.profile.unlockedMaps.push(mapId);
  }
  const daily = c.contracts().map(d=>d.id);
  const goal = c.regionalGoal();
  assert.ok(goal && !goal.done,mapId);
  const run = c.beginRun({ modeId: m.id });
  const t = c.targetsFor(m.id).silver || 100;
  if (def.rule === 'mill') assert.equal(c.completeMastery('paper'), true);
  if (def.rule === 'link') c.creditDriftBank({id:1,slide:120,transition:150});
  if (def.rule === 'banks' || def.rule === 'bankFinish') for(let i=1;i<=3;i++)c.creditDriftBank({id:i,slide:150});
  c.finishRun({modeId:m.id, time:t, laps:[t/2,t/2], isRecord:false, respawns:0, score:2000});
  assert.equal(run.lines.get('Regional mastery'),goal.xp,mapId);
  assert.equal(run.creditLines.get('Regional mastery'),goal.credits,mapId);
  const saved=career(mapId,store);
  assert.equal(saved.regionalGoal()?.done,true,mapId);
  saved.beginRun({modeId:m.id});
  assert.equal(saved.completeMastery(mapId),false);
  assert.deepEqual(saved.contracts().map(d=>d.id),daily);
  console.log('45',mapId,m.id,m.route,Math.round(road.length),'m ribbon',w.routes[m.route].checkpoints?.length,'checkpoints',goal.xp,'XP',goal.credits,'CR');
}
const modes = modesForWorld(world);
for (const records of [{sprint:{time:95}},{sprint:{finished:true}}]) {
  for(const id of ['circuit','drift']) assert.ok(isTrackOpen(modes,records,id));
  assert.equal(isRoamOpen(modes,records,true),false);
  assert.equal(nextUnfinishedTrack(modes,{...records,drift:{score:40}},'drift').id,'circuit');
  assert.equal(nextUnfinishedTrack(modes,{...records,circuit:{time:230}},'circuit').id,'drift');
}
assert.equal(isTrackOpen(modes,{},'drift'),false);
assert.equal(isTrackOpen(['sprint','circuit','drift'].map(id=>getMode(id,'clay')),{sprint:{time:89}},'drift'),false);
const road=world.roads[0];
for(const kmh of [100,130,160]){
  const s=world.paper.marks['mill bend.from']-kmh/3.6*2.6;
  const bend=bendAhead(road,s,1,kmh/3.6);
  assert.ok(bend?.right && bend.seconds>2.1 && bend.seconds<=2.9);
  console.log('21 Mill approach',kmh,bend.seconds,drivingCue(1,bend,'keyboard'));
}
assert.equal(bendAhead(road,465,-1,30).right,false);
assert.match(drivingCue(1,{right:false,seconds:.3},'pad'),/LEFT.*Cross/);
assert.match(drivingCue(1,{right:true,seconds:.3},'touch'),/RIGHT.*Drift/);
const session = new RaceSession({world,mode:getMode('sprint'),raceTimeLimit:135});
assert.equal(session.raceTimeLimit,135);
const v = new Vehicle({world});
const state = v.teleport(session.getStartPose(world.getSpawn('loop',40)));
const rig = new CameraRig({world});
rig.shakeEnabled=false;
for (const kmh of [0,100,130,150,160]) {
  state.velocity.copy(state.forward).multiplyScalar(kmh/3.6);
  for (const strength of [0,1]){
    rig.speedFovStrength=strength;
    rig.snap();rig.follow(1/60,state);
    console.log('33–34',kmh,'strength',strength,'distance',rig.distance.toFixed(3),'vertical FOV',rig.fov.toFixed(3));
    if(!strength)assert.equal(rig.fov,62);
    if(kmh===150&&strength)assert.ok(Math.abs(rig.fov-76)<.35);
  }
}
assert.equal(normalizeSettings({speedFovStrength:0}).speedFovStrength,0);
assert.equal(normalizeSettings({speedFovStrength:3}).speedFovStrength,1);
for (const hz of [30,60,120]){
  rig.snap();rig.launchInertia=true;rig.launch();let peak=0;
  for(let i=0;i<hz*2;i++){
    state.velocity.copy(state.forward).multiplyScalar(9*i/hz); state.throttle=1;
    rig.follow(1/hz,state);peak=Math.max(peak,rig.launchOffset);
  }
  assert.ok(peak>.1&&peak<.24&&rig.launchOffset<.001);
  console.log('35 launch',hz,'Hz peak metres',peak.toFixed(4));
}
rig.shiftKick(1);
assert.equal(rig.kickVel,0);
rig.shakeEnabled=true;for(let n=0;n<20;n++)rig.shiftKick(1);
assert.equal(rig.kickVel,.72);
rig.addShake(.7);rig.addShake(.7);assert.equal(rig.shake,.7);
rig.snap();assert.equal(rig.kickVel+rig.launchOffset+rig.shake,0);
assert.deepEqual([100,129,130,145,160,200].map(k=>speedStreaks(k)),[0,0,0,.0625,.2,.4]);
assert.equal(speedStreaks(160,200),.2);
assert.equal(speedStreaks(160,0,true),0);

for (const car of CARS) assert.ok(TASKS[car.id]);
const [mill]=paperSectors(world),clock=new SectorClock([mill]);
for(let s=350;s<540;s++) clock.sample(s,(s-350)/30,108);
assert.ok(Math.abs(clock.results.mill.time-(mill.exit-mill.entry)/30)<1e-6);
assert.equal(costlySector({mill:{time:10}},clock.results).id,'mill');
assert.equal(costlySector({mill:{time:2}},clock.results),null);
assert.match(describeSector({entry:110,exit:105,time:4},{entry:95,exit:100,time:5},'mph'),/-1.00 s/);
for (const quick of [false,true]) {
  const cpu = new PaperRival(world,getMode('sprint'),quick);
  const far={position:{x:1e5,z:1e5},speed:10};
  for(let i=0;i<60*160&&!cpu.result;i++)cpu.step(1/60,far);
  assert.ok(cpu.result?.time>80&&cpu.result?.time<105);
  console.log('48 CPU finish',quick?'Quick':'Club',cpu.result.time,'s');
}
const rival=new PaperRival(world,getMode('sprint'));
const far={position:{x:1e4,z:1e4},speed:5};
for(let i=0;i<130;i++)rival.step(1/60,far);
const s=rival.state,clear={...rival.drive(1/60,far)};
const blocked={...rival.drive(1/60,{position:s.position.clone().addScaledVector(s.forward,6),speed:1})};
assert.ok(blocked.brake>clear.brake && blocked.steer!==clear.steer);
s.forward.negate();
rival.drive(1/60,far);
assert.ok(rival.recovering);
console.log('48 clear / blocked',clear,blocked,'wrong-way recovery',rival.recovering);
const rivalClock=MetaLayer.prototype.stepRival;
for(const lead of [-1,1]) {
  const fake={duel:{ghost:{time:90},clock:90+lead,finishedAt:null,lastElapsed:89,catchUp:.1,easeOff:.1},ghostSplitTable:null};
  rivalClock.call(fake,1,90,{progress:1});
  assert.equal(fake.duel.finishedAt,90);
}
console.log('Roadmap checks passed');
