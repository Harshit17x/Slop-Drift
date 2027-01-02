import assert from 'node:assert/strict';
import { Scene } from 'three';
import { escHtml, tuneComparison } from '../src/ui/GarageUi.js';
import { Career } from '../src/meta/Career.js';
import { FEATURE_UNLOCKS, RIM_OPTIONS, SMOKE_OPTIONS, xpForLevel } from '../src/meta/catalog.js';
import { CARS, getCar } from '../src/vehicle/cars.js';
import { UPGRADE_SLOTS, applyCarUpgrades, computeDynoTelemetry, effectiveNitroStats, upgradeEffect } from '../src/vehicle/upgradeTuning.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { resolveTuning } from '../src/vehicle/tuning.js';
import { CONFIG, SURFACE } from '../src/config.js';
import { Effects } from '../src/render/Effects.js';
import { wheelFace } from '../src/render/FittedParts.js';

let count = 0;
for (const car of CARS) {
  for (let i = 0; i < 256; i++) {
    const u = Object.fromEntries(UPGRADE_SLOTS.map((s,j) => [s.id, (i >> (j*2)) & 3]));
    for (const {id} of UPGRADE_SLOTS) {
      const effect = upgradeEffect(car,u,id);
      const {now,next} = computeDynoTelemetry(car,u,id);
      const stock = resolveTuning(applyCarUpgrades(car,u));
      assert.equal(now.brakeForceN,stock.brakes.maxForce);
      if (u[id] === 3) {
        assert.equal(next,null);
        assert.equal(effect,'Maximum spec fitted');
        continue;
      }
      const after = {...u,[id]:u[id]+1};
      const t = resolveTuning(applyCarUpgrades(car,after));
      const nitro = effectiveNitroStats(CONFIG.nitro,after);
      assert.equal(next.grip,t.tire.mu);
      assert.equal(next.lockDeg,t.steering.maxLockDeg);
      assert.equal(next.brakeForceN,t.brakes.maxForce);
      assert.equal(next.massKg,t.mass);
      assert.equal(next.peakTorqueNm,t.drivetrain.peakTorque);
      assert.equal(next.redlineRpm,t.drivetrain.redlineRpm);
      if (id==='nitro') assert.deepEqual([next.nitroTank,next.nitroMultiplier,next.driftRefill],[nitro.capacity,nitro.forceMultiplier,nitro.driftRefill]);
      assert.doesNotMatch(effect,/NaN|undefined/);
      if (id==='chassis') assert.ok(effect.includes((t.mass-stock.mass)+' kg') && effect.includes('+'+(t.brakes.maxForce-stock.brakes.maxForce)+' N'));
      if (id==='tires') assert.ok(effect.includes((100*(t.tire.mu/stock.tire.mu-1)).toFixed(1)+'%'));
      count++;
    }
  }
  console.log(car.id,UPGRADE_SLOTS.map(s=>upgradeEffect(car,null,s.id)).join(' | '));
}
assert.equal(count,6144);
assert.match(upgradeEffect(getCar('hatch'),null,'tires'),/\+7.9%/);
assert.match(upgradeEffect(getCar('hatch'),null,'chassis'),/\+11.1%/);
assert.match(upgradeEffect(getCar('thar'),null,'tires'),/\+4°/);
console.log(count,'possible next purchases checked plus 2048 maxed slots');


// Measure motion with the same drivetrain, contact solver and fixed step used by a run.
// Each pass starts on level dry asphalt. Only the slot under test changes.
const world = {
  waterLevel: -Infinity,
  sampleGround: (_, __, o) => Object.assign(o, { y:0, nx:0, ny:1, nz:0,
    surface:SURFACE.ASPHALT, grip:1, rolling:.012, roughness:.02, roadId:0 }),
};
const roadDt = CONFIG.physics.fixedDt;
function measureDrive(car, stages, test) {
  const v = new Vehicle({ world });
  v.setTuning(applyCarUpgrades(car, stages));
  const launch = test === 'launch' || test === 'boosted launch';
  const turn = test === 'corner', stop = test === 'brake';
  v.setAssists({ handling:'balanced', abs:true, driftAssist:true, transmission:launch ? 'auto' : 'manual' });
  v.teleport({ position:{x:0,y:0,z:0}, quaternion:{x:0,y:0,z:0,w:1} });
  v.velocity.z = -(turn ? 50 : launch ? 0 : 100) / 3.6;
  v.drivetrain.gear = launch ? 1 : turn ? 2 : 4;
  const controls = {
    throttle: launch ? 1 : test === 'nitro' ? .7 : 0,
    brake: stop ? 1 : 0, steer: turn ? 1 : 0, handbrake: false, shift: 0,
    boost: test === 'nitro' || test === 'boosted launch',
  };
  const seconds = launch ? 6 : turn ? .75 : stop ? 8 : 1.5;
  for (let i=0; i<Math.round(seconds/roadDt); i++) {
    const state = v.step(roadDt, controls);
    if (stop && state.forwardSpeed < .2) return -state.position.z;
  }
  assert.ok(!stop, car.id + ' did not stop');
  if (controls.boost) assert.equal(v.boosting, Boolean(car.nitro || stages.nitro));
  return turn ? Math.abs(v.position.x) : -v.velocity.z * 3.6;
}
for (const car of CARS) {
  for (const [slot, test] of [['engine','launch'],['tires','corner'],['nitro','nitro'],
    ['chassis','brake'],['all','launch'],['all','boosted launch'],['all','brake']]) {
    const values = [0,1,2,3].map(stage => measureDrive(car,
      slot === 'all' ? {engine:stage, tires:stage, nitro:stage, chassis:stage} : {[slot]:stage}, test));
    for (let i=1; i<values.length; i++) {
      const improvement = (values[i]-values[i-1]) * (test === 'brake' ? -1 : 1);
      assert.ok(improvement > .01, car.id + ' ' + slot + ' ' + test + ' ' + values.join(', '));
    }
  }
}
console.log('Road tests passed for all cars and stages with individual and combined upgrades');

let saved;
const storage = { getItem:() => saved, setItem:(key,value) => { saved=value; } };
const career = new Career({storage});
career.profile.credits=600;
assert.equal(career.level,1);
assert.equal(career.buyUpgrade('hatch','engine').ok,true);
assert.ok(career.credits>=250 && career.credits<320); // First Wrench also grants credits
assert.equal(career.buyUpgrade('hatch','engine').level,6);
assert.equal(career.canBuyUpgrade('gt','engine').reason,'car-locked');
career.startTrialCar('gt');
assert.equal(career.canBuyUpgrade('gt','engine').reason,'car-locked');
career.clearTrialCar();
assert.doesNotMatch(career.nextUnlock().label,/engine|intake/i);
career.addXp(xpForLevel(2)-career.profile.xp);
const level2=FEATURE_UNLOCKS.find(f=>f.id==='tuning-1');
assert.doesNotMatch(level2.label+level2.summary,/engine|intake/i);
assert.ok(career.events.some(e=>e.title===level2.label));
assert.equal(career.canBuyUpgrade('hatch','tires').reason,'insufficient-credits');
career.profile.credits=50000;
for(const [stage,lv] of [[1,2],[2,6],[3,11]]) {
  if (lv===6) {
    career.addXp(xpForLevel(5)-career.profile.xp);
    assert.equal(career.setCosmetic('number','07'),false);
  }
  career.addXp(xpForLevel(lv)-career.profile.xp);
  for(const slot of UPGRADE_SLOTS) {
    if (slot.id==='engine' && lv===2) continue;
    const result = career.buyUpgrade('hatch',slot.id);
    assert.equal(result.stage.stage,stage);
    assert.equal(result.stage.level,lv);
  }
}
for (const val of ['0','07','27','99']) assert.equal(career.setCosmetic('number',val),true);
for (const val of ['','10a','177','1.','<7']) assert.equal(career.setCosmetic('number',val),false);
career.setCosmetic('number','07');
for (const neon of ['factory','off','cyan','magenta']) {
  assert.equal(career.setCosmetic('neon',neon),true);
  for (const s of SMOKE_OPTIONS) {
    assert.equal(career.setCosmetic('smoke',s.value),true);
    const copy = new Career({storage});
    assert.deepEqual([copy.profile.cosmetics.number,copy.profile.cosmetics.neon,copy.profile.cosmetics.smoke],['07',neon,s.value]);
    assert.deepEqual(copy.carUpgrades('hatch'),{engine:3,tires:3,nitro:3,chassis:3});
  }
}
for(const neon of ['off','cyan','magenta']) {
  const old = JSON.parse(saved);
  delete old.neonChoiceVersion;
  Object.assign(old.cosmetics,{smoke:'cyan',number:'8a',neon});
  saved=JSON.stringify(old);
  const c = new Career({storage}).profile.cosmetics;
  assert.deepEqual([c.smoke,c.number,c.neon],['stock','27',neon==='off'?'factory':neon]);
}
console.log('Passed intake, locked and trial vehicles, purchases, digit validation, migration and reload');

const fx = new Effects(new Scene());
for(const effects of [.3,1]) {
  fx.setQuality({effects});
  for (const kind of ['smoke','wisp','grit','dust','mud','debris']) {
    const particle = s => {
      fx.setSmokeColor(s.color);
      const offset=4*fx.cursor;
      fx.spawn(kind,0,0,0,0,0,0);
      return fx.colors.slice(offset,offset+3);
    };
    const [base,a,b]=SMOKE_OPTIONS.map(particle);
    if (kind==='smoke'||kind==='wisp') {
      assert.notDeepEqual(base,a);
      assert.notDeepEqual(a,b);
    } else {assert.deepEqual(base,a); assert.deepEqual(base,b);}
  }
}
fx.dispose();
for (const r of RIM_OPTIONS) {
  const geometry=wheelFace(r.spokeStyle,r.centerLock);
  assert.ok(geometry.attributes.position.count>0 && geometry.userData.alloy.length>0);
  geometry.computeBoundingBox();
  assert.ok(geometry.boundingBox.max.x<.11);
  geometry.dispose();
}
console.log('Passed particle isolation at two intensities and 12 wheel builds');

// Run identical, seeded handbrake slides through the real Vehicle, scorer and tyre FX.
const {DriftScorer} = await import('../src/vehicle/DriftScorer.js');
const {MetaLayer} = await import('../src/game/MetaLayer.js');
for(const id of CARS.map(c=>c.id)) {
  for (const neon of ['factory','off','magenta']) {
    assert.ok(career.setCosmetic('neon',neon));
    let look;
    const car={setLook:v=>{look=v;}};
    MetaLayer.prototype.paintCar.call({career:{profile:career.profile,activeCarId:()=>id},game:{car}},car);
    assert.equal(look.neon.id,neon==='factory'?(id==='raijin'?'cyan':'off'):neon);
  }
}
console.log('Passed Factory, explicit Off and custom neon on all eight cars through MetaLayer');
const dt=1/60;
for (const intensity of [1,.3]) {
  let reference;
  const colors=[];
  for(const s of SMOKE_OPTIONS) {
    const v=new Vehicle({world,tuning:getCar('hatch').tuning,assists:{handling:'balanced',driftAssist:true,abs:true,transmission:'auto'}});
    const scorer=new DriftScorer();
    const cloud=new Effects(new Scene());
    cloud.setQuality({effects:intensity});
    cloud.setSmokeColor(s.color);
    const original=Math.random;
    try {
      let seed=9823;
      Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
      let st=v.getState();
      for(let f=0;f<1200&&st.speed<22;f++) st=v.step(dt,{throttle:1,steer:0,brake:0});
      let active=false,angle=0;
      for(let f=0;f<57;f++){
        const input=f<36?{handbrake:true,steer:1,throttle:.3,brake:0}:{steer:Math.max(-1,Math.min(1,st.slipAngle*2.5)),throttle:.6,brake:0,handbrake:false};
        st=v.step(dt,input);
        active=scorer.update(dt,st,input).active||active;
        angle=Math.max(angle,Math.abs(st.slipAngle)*180/Math.PI);
        cloud.emit(dt,st);
        cloud.update(dt);
      }
      assert.ok(active && cloud.particlesAlive>0);
      const shape=[angle,cloud.particlesAlive,cloud.skidCursor,...cloud.positions.slice(0,60)];
      reference??=shape;
      assert.deepEqual(shape,reference);
      const rgb=Array.from(cloud.colors.slice(0,3),c=>c.toFixed(3)).join('/');
      console.log(intensity,s.value,angle.toFixed(1)+'°',cloud.particlesAlive,'particles',cloud.skidCursor,'skids','linear RGB',rgb);
      colors.push(rgb);
    } finally { Math.random=original; cloud.dispose(); }
  }
  assert.equal(new Set(colors).size,3);
}

// Render the real card markup before purchase and after a fresh Career loads the saved stage.
const { Hud } = await import('../src/ui/Hud.js');
for (const id of ['hatch','thar']) {
  let raw;
  const store={getItem:()=>raw,setItem:(key,value)=>{raw=value;}};
  const before=new Career({storage:store});
  before.addXp(xpForLevel(6));
  before.profile.unlockedCars.push('thar');
  before.profile.credits=5000;
  const cards=c=>{
    const list={};
    const hud={garage:c.garage(),q:s=>s==='[data-g="upgradesList"]'?list:null,el:{querySelectorAll:()=>[]}};
    Hud.prototype.renderGarageUpgrades.call(hud,getCar(id),c.carUpgrades(id),true);
    const effects=Array.from(list.innerHTML.matchAll(/aria-pressed="(?:true|false)" title="([^"]+)"/g),m=>m[1]);
    assert.equal((list.innerHTML.match(/class="sdh-part-svg"/g) || []).length, 4);
    assert.equal((list.innerHTML.match(/data-act="buy-upgrade"/g) || []).length, 1);
    assert.doesNotMatch(list.innerHTML, /VS FITTED|NaN|undefined/);
    assert.deepEqual(effects,UPGRADE_SLOTS.map(slot=>upgradeEffect(getCar(id),c.carUpgrades(id),slot.id)));
    return effects.join(' | ');
  };
  console.log(id,'cards vs fitted before',cards(before));
  for (const s of UPGRADE_SLOTS) assert.ok(before.buyUpgrade(id,s.id).ok);
  console.log(id,'cards vs fitted after reload',cards(new Career({storage:store})));
}

for (const car of CARS) {
  for (const slot of UPGRADE_SLOTS) {
    for (const stage of [0, 1, 2, 3]) {
      const data = computeDynoTelemetry(car, {[slot.id]:stage}, slot.id);
      const panel = tuneComparison(slot, data, car);
      assert.match(panel, /<svg/);
      if (slot.id === 'engine') assert.ok(car.engineLabel && panel.includes(car.engineLabel));
      if (slot.id !== 'engine' || stage < 3) assert.match(panel, /Fitted/);
      assert.doesNotMatch(panel, /NaN|undefined|Stage 4/);
      assert.ok(panel.includes(stage === 3 ? 'Fully upgraded' : 'Stage ' + (stage+1)));
      const rows = panel.split('<tbody>')[1].split('</tbody>')[0].match(/<tr>.*?<\/tr>/g);
      assert.ok(rows.length >= 2);
      for (const row of rows) assert.equal(row.split('<td>').length, stage === 3 ? 2 : 3);
      if (slot.id === 'nitro' && !car.nitro && !stage) assert.match(panel, /None/);
      if (stage < 3) {
        assert.match(panel, /data-stage="0" aria-pressed="true"/);
        const preview = tuneComparison(slot, data, car, stage+1);
        assert.ok(preview.includes(`data-slot="${slot.id}" data-stage="${stage+1}" aria-pressed="true"`));
        assert.ok(preview.includes(`aria-label="Preview ${escHtml(slot.stages[stage].label)}"`));
        assert.doesNotMatch(preview, /buy-upgrade/);
      } else assert.doesNotMatch(panel, /tune-compare/);
      if (slot.id === 'engine') {
        assert.ok(panel.includes(data.now.peakHp + ' hp'));
        if (stage < 3) assert.ok(panel.includes(data.next.peakHp + ' hp'));
      }
    }
  }
}
