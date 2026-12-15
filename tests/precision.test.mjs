// Reproducible local scoring and audio fixtures. No browser save or clock changes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { World } from '../src/world/World.js';
import { MAPS, parseMapData } from '../src/world/maps.js';
import { CONFIG, modesForWorld } from '../src/config.js';
import { DriftScorer } from '../src/vehicle/DriftScorer.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { applyCarUpgrades } from '../src/vehicle/upgradeTuning.js';
import { getCar } from '../src/vehicle/cars.js';
import { Career } from '../src/meta/Career.js';
import { Game } from '../src/core/Game.js';
import { RaceSession } from '../src/game/RaceSession.js';
import { ClipPasses, ClipZones } from '../src/render/ClipZones.js';
import { SpeedTraps } from '../src/render/SpeedTraps.js';
import { MillExit, millKey } from '../src/game/MillExit.js';
import { buildMill, sightlineFade } from '../src/render/paper/mill.js';
import { formatSpeed } from '../src/ui/units.js';
import { AudioEngine } from '../src/audio/AudioEngine.js';
import { RoadPasses, scrubLevel, middleWind } from '../src/audio/driveCues.js';

function sequence(moves) {
  const scorer = new DriftScorer(), outcomes = [];
  for (const [angle, count, impact = 0] of moves) {
    const a = angle * Math.PI / 180;
    for (let n = 0; n < count; n++) {
      const d = scorer.update(1/60, { velocity: { x: 45*Math.sin(a), z: -45*Math.cos(a) }, handbrake: true, impact });
      if (d.outcome) outcomes.push(d.outcome);
      if (d.styleEvent?.kind === 'transition') outcomes.push('flip');
      assert(!(d.outcome && d.styleEvent?.kind === 'transition'));
    }
  }
  return outcomes;
}
const slide = [38,60];
assert.deepEqual(sequence([slide,[0,150]]), ['bank','expired']);
assert.deepEqual(sequence([slide,[-38,30]]), ['flip']);
assert.deepEqual(sequence([slide,[38,1,18]]), ['impact']);
assert.deepEqual(sequence([slide,[120,25]]), ['spin']);
const tones = [];
const mixer = { _canPlay:()=>true, _cooldown:()=>true, _safe:fn=>fn(), _tone:n=>tones.push(n) };
for (const reason of ['bank','spin']) AudioEngine.prototype.driftOutcome.call(mixer, reason);
mixer._canPlay = () => false;
AudioEngine.prototype.driftOutcome.call(mixer, 'impact');
assert.equal(tones.length, 2);
assert(tones[0].freqEnd > tones[0].freq && tones[1].freqEnd < tones[1].freq);
console.log('04  clean bank, linked flip, expiry, impact and spin each once. Tone envelopes', tones);

function pass(provider, zone, offset, { dir = 1, scrape = 0, backward = false, body = 0, gate = zone.gate } = {}) {
  const g = gate;
  const lateral = offset * zone.side;
  const state = t => ({
    position: { x: g.x + g.rx*lateral + g.rz*t, y: g.y+.5, z: g.z + g.rz*lateral - g.rx*t },
    speed: 65, scrape, forward: { x: g.rz*Math.cos(body)+g.rx*Math.sin(body), z: -g.rx*Math.cos(body)+g.rz*Math.sin(body) },
  });
  const sign = backward ? -dir : dir;
  const run = t => provider.check(state(t), { active: true }, { roadId: provider.road.id, dir }, {length:4.3,width:1.8}, .1);
  run(-3*sign);
  return run(3*sign);
}

const store = new Map();
const storage = { getItem:k=>store.get(k), setItem:(k,v)=>store.set(k,v) };
const options = { storage, now:()=>new Date('2026-12-18T12:00:00Z'), mapId:'hollow' };
let career = new Career(options);
const pair = () => career.contracts().map(c => c.id);
const goals = pair();
assert(goals.includes('clips'));
const clips = () => career.contracts().find(c=>c.id==='clips');

let paper;
for (const map of Object.values(MAPS)) {
  let data = map.assets?.json ? JSON.parse(readFileSync(new URL(map.assets.json))) : null;
  if (map.assets?.terrain) {
    const b = readFileSync(new URL(map.assets.terrain));
    data = parseMapData(data,b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  }
  const world = new World(map.config,data);
  await world.build();
  if (map.id === 'paper') paper = world;
  career.setMap(map.id);
  assert.deepEqual(pair(),goals);
  const scenery = {};
  if (map.id === 'fujimi') {
    scenery.clipZone = true;
    scenery.clipPasses = new ClipPasses(world.roads[0],world.driftZones.map(z=>({...z})));
  }
  if (map.id === 'mussoorie' || map.id === 'alpine') {
    scenery.clipZone = true;
    scenery.clips = world.roads.filter(r=>r.curvature).map(r=>new ClipZones(r));
  }
  const game = {world, map, scene:new THREE.Group(), scenery, career, modes:modesForWorld(world), records:{}};
  Game.prototype.buildCourseProps.call(game);
  const counts = game.clipProviders.map(p=>p.road.id+'='+p.zones.length);
  console.log('07  ' + map.id, counts.join('  '), clips().text);
  if (map.id === 'lunar') assert(game.clipProviders[2].zones.length);
  if (['hollow','fujimi'].includes(map.id)) {
    const p = game.clipProviders[0], accepted = new Set();
    for (const zone of p.zones) {
      const hw = zone.gate.halfWidth;
      for (const [offset,opts,expected] of [[0,{},50],[-hw+1,{},50],[hw-.8,{scrape:2},50],
        [hw-2.4,{body:.58},250],[hw-.8,{dir:-1},250]]) {
        p.reset();
        assert.equal(pass(p,zone,offset,opts)?.bonus,expected,zone.name);
      }
      p.reset();
      assert.equal(pass(p,zone,hw-.8,{backward:true}),null);
      const hit = pass(p,zone,hw-.8);
      assert(hit?.precise);
      accepted.add(hit.name);
      assert.equal(pass(p,zone,hw-.8),null);
      p.reset(true);
      assert.equal(pass(p,zone,hw-.8),null);
      pass(p,zone,0,{gate:zone.rearm});
      assert(pass(p,zone,hw-.8)?.precise);
    }
    assert.equal(accepted.size,map.id === 'hollow' ? 4 : 8);
    console.log('08/27 ',map.id,accepted.size,'swept passes, both directions, centre and inside 50, scrape 50, outside 250, loop and respawn protected');
  }
  for (const c of [...game.clipProviders,...game.courseTraps]) c.dispose?.();
}
career.setMap('hollow');
career.onClip();
career.onClip();
career = new Career(options);
assert.equal(clips().progress,2);
career.setMap('paper');
career.onClip();
const before = career.profile.credits;
career.onClip();
const reward = career.profile.credits - before;
assert.equal(reward,clips().credits);
career.setMap('hollow');
career.onClip();
assert.equal(career.profile.credits,before+reward);
assert(clips().done);
console.log('07/08  UTC 18 Dec 2026', goals, 'persisted 0→2→4, payout once',reward);

const road = paper.roads[0], traps = new SpeedTraps(road, {prefix:'paper:r0'});
const first = traps.traps[0], gateS = first.index*road.spacing;
const mode = id => modesForWorld(paper).find(m=>m.id===id);
function stateAt(s, kmh = 160) {
  const f = road.frameAt(s,{}), speed = kmh/3.6;
  return {speed, speedKmh:kmh, position:{x:f.x,y:f.y+.45,z:f.z},
    forward:{x:f.tx,z:f.tz},velocity:{x:speed*f.tx,z:speed*f.tz}};
}
for (const id of ['hatch','supra','gt']) {
  const session = new RaceSession({world:paper,mode:mode('sprint')});
  const car = new Vehicle({world:paper});
  car.setTuning(applyCarUpgrades(getCar(id),{}));
  car.setAssists({driftAssist:true,abs:true,transmission:'auto'});
  car.teleport(session.getStartPose({position:{},quaternion:{}}));
  traps.reset();
  let hit, old;
  for(let n=0; n<1200 && !hit; n++) {
    const st = car.step(CONFIG.physics.fixedDt,{throttle:1,brake:0,steer:0,handbrake:false,boost:false,shift:0});
    if (!old && Math.hypot(st.position.x-first.x,st.position.z-first.z)<12) old = Math.round(st.speedKmh);
    hit = traps.check(st,session);
  }
  assert(hit?.launch && hit.speedKmh < first.targetKmh);
  console.log('23 ',id,'old radius',old,'at marker',hit.speedKmh,'old target',first.targetKmh);
}
for (const id of ['drift','circuit','sprint']) {
  traps.reset();
  const session = { mode:mode(id),lapsDone:0 };
  const preview = [];
  const check = s=>traps.check(stateAt(s,170),session,target=>preview.push(target));
  check(gateS-35);check(gateS-1);
  const hit = check(gateS+1);
  assert(hit.launch);
  assert(!career.recordSpeedTrap(hit).clearedNow);
  check(gateS-50);check(gateS-1);
  assert(!check(gateS+1));
  if (id === 'sprint') continue;
  if (id === 'circuit') session.lapsDone = 1;
  else check(gateS + road.length / 2);
  check(gateS-60);check(gateS-1);
  const rolling = check(gateS+1);
  assert.equal(rolling.targetKmh,160);
  assert.deepEqual(preview,[null,160]);
  assert.equal(career.recordSpeedTrap(rolling).clearedNow, id === 'drift');
}
console.log('23  Sprint, Drift Attack, Circuit launch only. Flying challenge after lap, separate PB and one clear.');

const race = {dir:1,roadId:0,routeKey:'loop'};
const mill = new MillExit(paper);
function drive(fault,kmh=160) {
  mill.reset();
  const dt = 1/60, output = [];
  let sabotaged = false;
  for(let s=415; s<555; s+=kmh/3.6*dt) {
    const state = stateAt(s,kmh), drift = {active:s<500,angleDeg:s<500?34:0};
    const clip = s>460 && s<462 && fault !== 'miss' ? {precise:true,roadId:0}:null;
    if (s >= 495 && !sabotaged) {
      sabotaged = true;
      if (fault==='cut') state.position.x += 35;
      if (fault==='reverse') { state.velocity.x*=-1;state.velocity.z*=-1; }
      if (fault==='reset') mill.reset();
      if (fault==='spin') drift.event='wipeout';
      if (fault==='expiry') drift.outcome='expired';
      if (fault==='pause') assert.equal(mill.step(0,state,drift,clip,race),null);
    }
    const result = mill.step(dt,state,drift,clip,race);
    if (result) output.push({...result, s});
  }
  return output;
}
const clean = drive('pause');
assert.equal(clean.length,1);
assert(clean[0].s > mill.gate && clean[0].bonus===200);
assert.equal(drive('miss')[0].bonus,0);
for(const fault of ['cut','reverse','reset','spin','expiry']) assert.equal(drive(fault).length,0,fault);
const scorer = new DriftScorer();
scorer.bankDrift('slide',267);
scorer.bankDrift('exit',200);
career.beginRun({ modeId:'drift' });
for(let i=0;i<2;i++) career.creditDriftBank(scorer.bankEvent);
assert.equal(career.run.driftPoints,467);
const key = millKey(race,'hatch',{engine:0},{});
assert.notEqual(key,millKey(race,'hatch',{engine:1},{}));
assert.notEqual(key,millKey({...race,routeKey:'other'},'hatch',{engine:0},{}));
for (const [kmh,delta] of [[150,null],[162,12],[148,-14],[162,0]]) assert.equal(career.recordMillExit(key,kmh),delta);
assert.equal(new Career(options).recordMillExit(key,160),-2);
assert.equal(formatSpeed(12,'mph',true),'+7 mph');
assert.equal(formatSpeed(-14,'kmh',true),'-14 km/h');
console.log('28/30  gate',mill.gate,'confirmation',clean,'normal 267 + exit 200 = 467, repeated delivery safe. Baseline, +12, -14 and tie');

const art = buildMill(road,paper.paper.marks);
assert(!art.fan.visible);
art.unfold(false);
art.update(.35);
assert(art.fan.visible && art.fan.scale.y===1);
art.reset();
assert(!art.fan.visible);
art.unfold(true);
assert(art.fan.visible && art.fan.scale.y===1);
art.update(5);
assert(!art.fan.visible);
assert.deepEqual(art.tabs.filter(t=>t.board).map(t=>Math.round(mill.entry-t.s)),[100,50]);
for (const kmh of [100,130,160]) console.log('29/31 ',kmh,'km/h, village tabs per second',(kmh/36).toFixed(2),'descent',(kmh/28.8).toFixed(2));
const mat = new THREE.MeshStandardMaterial(), uniform = {value:new THREE.Vector3()};
sightlineFade(mat,uniform);
const shader = {...THREE.ShaderLib.standard, uniforms:{}};
mat.onBeforeCompile(shader);
assert(shader.vertexShader.includes('instanceMatrix') && shader.fragmentShader.includes('mask) discard'));
assert.equal(shader.uniforms.uPaperCar,uniform);
assert.equal(mat.transparent,false);
console.log('32  per-fragment sightline mask installed in standard material, depth writes retained.');
mat.dispose();
art.dispose();
traps.dispose();

const wind = [90,110,130,150,160].map(kmh=>middleWind(kmh/3.6));
assert(wind[0]===0 && Math.abs(wind[2]-.5)<1e-6 && wind[4]===1);
const slip = {slipAngle:.08,speed:26};
const levels = [scrubLevel(slip,.3),scrubLevel(slip,.87),scrubLevel(slip,1.65),scrubLevel(slip,.87,true),scrubLevel(slip,.87,false,true)];
assert.deepEqual(levels,[0,1,0,0,0]);
const passes = new RoadPasses([road],[],[{s:40,tall:true}]);
const sides = [];
for (const sign of [-1,1]) {
  passes.reset();
  for(const s of [39,41,39,41]) {
    const state = stateAt(s);
    const f = road.frameAt(s,{});
    state.right = {x:f.rx,z:f.rz};
    const loc = {...f,s,roadId:0,lateral:sign*4,distance:4};
    passes.update(state,loc,.05,{ passBy:pan=>sides.push(Math.sign(pan)) });
  }
}
assert.deepEqual(sides,[-1,1]);
console.log('39/40/41  middle wind',wind,'scrub grip/onset/full skid/ABS/drift',levels,'post sides with cooldown',sides);
