// Career (progression) tests: node tests/career.test.mjs
import { Career, formatTarget, sanitizeName } from '../src/meta/Career.js';
import {
  ACHIEVEMENTS, AD_CREDIT_PACK, CAR_UNLOCKS, CONTRACT_REWARD, CREDITS, DAILY_CHECKIN_REWARDS, MASTERY_STARS, MASTERY_STAR_CREDITS, streakBoost, FEATURE_UNLOCKS, MAP_UNLOCKS, MEDAL_TARGETS,
  MUSSOORIE_MEDAL_TARGETS, TRACK_MEDAL_TARGETS, UNLOCKS, XP, levelForXp, medalTargets, xpForLevel,
} from '../src/meta/catalog.js';
import { trackKey, parseTrackKey, modeOfTrack } from '../src/meta/trackKey.js';
import { MAPS } from '../src/world/maps.js';
import { PAINT_OPTIONS, NEON_OPTIONS, MODES, getMode, modesForWorld } from '../src/config.js';
import { RIM_OPTIONS } from '../src/meta/catalog.js';
import { CARS, getCar } from '../src/vehicle/cars.js';
import { resolveTuning } from '../src/vehicle/tuning.js';
import { applyCarUpgrades, computeDynoTelemetry, effectiveCarRatings, effectiveClassInfo, hasCarNitro } from '../src/vehicle/upgradeTuning.js';
import { DriftScorer } from '../src/vehicle/DriftScorer.js';
import { RIVALS } from '../src/meta/catalog.js';
import { Road } from '../src/world/Road.js';
import { WORLD } from '../src/world/worldConfig.js';
import { buildPaceGhost } from '../src/ghost/paceGhost.js';
import { GhostPlayer } from '../src/ghost/GhostPlayer.js';
import * as THREE from 'three';

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  (${detail})` : ''}`);
}

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
}

let clock = new Date('2026-11-17T09:00:00Z');
const now = () => clock;
const state = (speed, wheels = 4) => ({ speed, speedKmh: speed * 3.6, wheelsOnGround: wheels });
const noDrift = { active: false, event: null, lastDriftScore: 0, multiplier: 1 };
const result = (modeId, extra) => ({ modeId, modeLabel: modeId, time: 999, bestTime: null, isRecord: false, score: 0, bestScore: null, topSpeedKmh: 120, respawns: 0, laps: [], ...extra });

// --- catalogue sanity
check('xp curve starts at level 1 with 0 xp', xpForLevel(1) === 0 && levelForXp(0) === 1);
check('xp curve is increasing', [2, 3, 4, 5, 10, 20].every((l) => xpForLevel(l + 1) > xpForLevel(l)));
check('levelForXp inverts xpForLevel', [2, 5, 9, 17].every((l) => levelForXp(xpForLevel(l)) === l && levelForXp(xpForLevel(l) - 1) === l - 1));
check('every paint unlock has a paint colour', UNLOCKS.filter((u) => u.slot === 'paint').every((u) => PAINT_OPTIONS.some((p) => p.id === u.value)));
check('every rim unlock has a rim option', UNLOCKS.filter((u) => u.slot === 'rim').every((u) => RIM_OPTIONS.some((r) => r.id === u.value)));
check('every neon unlock has a neon option', UNLOCKS.filter((u) => u.slot === 'neon').every((u) => NEON_OPTIONS.some((n) => n.id === u.value)));
check('every achievement unlock requirement exists', UNLOCKS.filter((u) => u.requires.achievement).every((u) => ACHIEVEMENTS.some((a) => a.id === u.requires.achievement)));
check('medal targets are ordered', Object.values(MEDAL_TARGETS).every((t) => (t.kind === 'time' ? t.bronze > t.silver && t.silver > t.gold && t.gold > t.author : t.bronze < t.silver && t.silver < t.gold && t.gold < t.author)));
check('achievement ids are unique', new Set(ACHIEVEMENTS.map((a) => a.id)).size === ACHIEVEMENTS.length);
check('every car and map has an unlock rule', CARS.every((c) => Boolean(CAR_UNLOCKS[c.id])) && Object.keys(MAPS).every((id) => Boolean(MAP_UNLOCKS[id])));

// --- names
check('sanitizeName keeps a valid name', sanitizeName('  Harsh  Drift ') === 'Harsh Drift');
check('sanitizeName rejects junk', sanitizeName('<script>') === null && sanitizeName('a') === null);
check('formatTarget', formatTarget('time', 168) === '2:48.0' && formatTarget('score', 8000) === '8,000');

// --- profile persistence & legacy migration
const storage = memoryStorage();
let career = new Career({ storage, now });
const id = career.profile.id;
check('new profile is saved with starter credits', storage.map.size === 1 && career.credits === CREDITS.starter);
check('new profile needs a name', career.needsName);
check('rename works', career.setName('Harsh') === 'Harsh' && !career.needsName);
career = new Career({ storage, now });
check('profile reloads with the same id and name', career.profile.id === id && career.profile.name === 'Harsh');
const damaged = memoryStorage();
damaged.setItem('slop-drift-profile-v1', '{"xp":-5,"medals":{"sprint":"platinum"},"name":"<b>"}');
const repaired = new Career({ storage: damaged, now });
check('damaged save is repaired', repaired.profile.xp === 0 && !repaired.profile.medals.sprint && repaired.profile.name.startsWith('Driver') && repaired.credits === CREDITS.starter);
damaged.setItem('slop-drift-profile-v1', 'not json');
check('garbage save starts fresh', new Career({ storage: damaged, now }).profile.xp === 0);
check('no storage still works', new Career({ storage: null, now }).level === 1);

const legacy = memoryStorage();
legacy.setItem('slop-drift-profile-v1', JSON.stringify({ xp: 1000, medals: { 'tokyo.sprint': 'silver' }, cosmetics: { car: 'tokyo' } }));
const migrated = new Career({ storage: legacy, now });
check('legacy save receives retroactive credits and keeps car/map access', migrated.credits > CREDITS.starter && migrated.isCarUnlocked('tokyo') && migrated.isMapUnlocked('tokyo'));

// --- distance xp/credits and level up mid-run
career = new Career({ storage: memoryStorage(), now });
career.beginRun({ modeId: 'roam' });
for (let i = 0; i < 60 * 60 * 30; i += 1) career.trackFrame(1 / 60, state(30), noDrift); // 30 min at 30 m/s = 54 km
const distanceXp = Math.round(54 * XP.perKm);
check('distance xp is paid while driving', Math.abs(career.run.lines.get('Distance') - distanceXp) <= 2, `${career.run.lines.get('Distance')} vs ${distanceXp}`);
check('distance credits are paid while driving', career.credits > CREDITS.starter);
const midRun = career.drainEvents();
check('level up announced mid-run', midRun.some((e) => e.type === 'levelUp'), midRun.map((e) => e.type).join(','));
check('level unlocks announced', midRun.some((e) => e.type === 'unlock'));
check('distance stat tracked', Math.abs(career.profile.stats.distanceKm - 54) < 0.01);
const roam = career.abandonRun();
check('abandoning keeps the xp and reports it', roam.xpGained === career.profile.xp && roam.lines.some((l) => l.label === 'Distance'));
career.drainEvents();
check('drainEvents empties the queue', career.drainEvents().length === 0);

// --- medals
career = new Career({ storage: memoryStorage(), now });
const t = MEDAL_TARGETS.climb;
check('no medal above bronze time', career.medalFor('climb', result('climb', { time: t.bronze + 1 })) === null);
check('bronze at the bronze time', career.medalFor('climb', result('climb', { time: t.bronze })) === 'bronze');
check('author medal', career.medalFor('climb', result('climb', { time: t.author - 1 })) === 'author');
check('drift medal by score', career.medalFor('drift', result('drift', { score: MEDAL_TARGETS.drift.gold + 1 })) === 'gold');
check('roam has no medal', career.medalFor('roam', result('roam', { time: 10 })) === null);

career.beginRun({ modeId: 'climb' });
let summary = career.finishRun(result('climb', { time: t.gold - 0.5, isRecord: true }));
check('first run straight to gold pays bronze+silver+gold', summary.lines.find((l) => l.label === 'Gold medal')?.xp === XP.medal.bronze + XP.medal.silver + XP.medal.gold);
check('medal is new', summary.medal.tier === 'gold' && summary.medal.isNew);
check('next medal is author', summary.medal.next?.tier === 'author');
check('finish and pb xp and credits', summary.lines.some((l) => l.label === 'Finish') && summary.lines.some((l) => l.label === 'Personal best') && summary.creditsGained > 0);
check('achievements: finish, summit, underdog, first gold', ['first-finish', 'summit', 'first-gold', 'underdog'].every((a) => summary.achievements.some((x) => x.id === a)), summary.achievements.map((a) => a.id).join(','));
check('summary xp matches profile delta', summary.after.xp - summary.before.xp === summary.xpGained, `${summary.after.xp - summary.before.xp} vs ${summary.xpGained}`);
career.beginRun({ modeId: 'climb' });
summary = career.finishRun(result('climb', { time: t.gold - 0.2 }));
check('repeating a medal pays no medal xp', !summary.lines.some((l) => l.label.endsWith('medal')) && summary.medal && !summary.medal.isNew);
career.beginRun({ modeId: 'climb' });
summary = career.finishRun(result('climb', { time: t.silver - 1 }));
check('a worse run does not downgrade the medal', career.profile.medals.climb === 'gold');
check('medal board', career.medalBoard().climb.medal === 'gold' && career.medalBoard().sprint.next.tier === 'bronze');

// --- each unlock is announced exactly once, even when a medal causes a level-up
career = new Career({ storage: memoryStorage(), now });
career.beginRun({ modeId: 'climb' });
career.finishRun(result('climb', { time: MEDAL_TARGETS.climb.gold - 0.5, isRecord: true }));
const unlockTitles = career.drainEvents().filter((e) => e.type === 'unlock').map((e) => e.title);
check('no duplicate unlock notifications', unlockTitles.length === new Set(unlockTitles).size && unlockTitles.length > 0, unlockTitles.join(', '));

// --- medal-count unlocks and all-gold / alpine-silver / purist-gold
career = new Career({ storage: memoryStorage(), now });
const before = career.unlockedIds();
for (const modeId of ['sprint', 'circuit', 'climb']) {
  career.beginRun({ modeId });
  career.finishRun(result(modeId, { time: MEDAL_TARGETS[modeId].gold - 0.1 }));
}
check('3 golds unlock Sunburst', career.unlockedIds().has('paint:sunburst') && !before.has('paint:sunburst'));
for (const modeId of ['descent']) {
  career.beginRun({ modeId });
  career.finishRun(result(modeId, { time: MEDAL_TARGETS[modeId].gold - 0.1 }));
}
career.beginRun({ modeId: 'drift', settings: { handling: 'none', transmission: 'manual', abs: false, driftAssist: false } });
summary = career.finishRun(result('drift', { time: 120, score: MEDAL_TARGETS.drift.gold + 10 }));
check('gold everywhere unlocks Mountain Master and Alpine Specialist', Boolean(career.profile.achievements['all-gold']) && Boolean(career.profile.achievements['alpine-silver']));
check('Zero-Assist Purist achievement triggers on unassisted handling+Manual+NoABS+0 assist gold', Boolean(career.profile.achievements['purist-gold']));
check('Mountain Master unlocks Obsidian', career.unlockedIds().has('paint:obsidian'));
check('5 golds unlock gold rims', career.unlockedIds().has('rim:gold'));

// --- car/map/feature locks, early unlock, trial car, and upgrades
career = new Career({ storage: memoryStorage(), now });
check('only Rally Hatch and Mussoorie unlocked at Level 1', career.isCarUnlocked('hatch') && !career.isCarUnlocked('thar') && !career.isCarUnlocked('gt') && Object.keys(MAPS).filter(id => career.isMapUnlocked(id)).join() === 'mussoorie');
check('features locked at Level 1 and unlock as driver levels up', !career.isFeatureUnlocked('ghosts') && !career.isFeatureUnlocked('tuning-2') && FEATURE_UNLOCKS.length >= 5);
check('cannot pick locked car directly', career.setCosmetic('car', 'gt') === false && career.activeCarId() === 'hatch');
career.beginRun({ modeId: 'sprint' });
check('1-run trial car temporarily equips locked car and clears on finish', career.startTrialCar('gt') && career.activeCarId() === 'gt' && career.finishRun(result('sprint', { time: 200 })) && career.activeCarId() === 'hatch');

const freshEarly = new Career({ storage: memoryStorage(), now });
freshEarly.addCredits(CAR_UNLOCKS.thar.earlyCost, 'Test');
const early = freshEarly.buyCarEarly('thar');
check('early unlock buys locked car with credits', early.ok && freshEarly.isCarUnlocked('thar') && freshEarly.profile.cosmetics.car === 'thar');

career.addCredits(1500, 'Test');
const upg1 = career.buyUpgrade('hatch', 'engine');
check('stage 1 engine upgrade installs at Level 1 and unlocks First Wrench', upg1.ok && career.carUpgrades('hatch').engine === 1 && Boolean(career.profile.achievements['first-upgrade']));
check('stage 2 engine upgrade blocked below level 6', career.buyUpgrade('hatch', 'engine').reason === 'level-locked');
career.addXp(xpForLevel(15));
check('levels never open cars: level 15 still has only the Rally Hatch', career.isCarUnlocked('hatch') && CARS.filter((car) => car.id !== 'hatch').every((car) => !career.isCarUnlocked(car.id)));
career.addCredits(CARS.reduce((sum, car) => sum + (CAR_UNLOCKS[car.id]?.earlyCost || 0), 0));
for (const car of CARS) if (!career.isCarUnlocked(car.id)) career.buyCarEarly(car.id);
check('every car opens with Chai Credits', CARS.every((car) => career.isCarUnlocked(car.id) && career.setCosmetic('car', car.id)));
career.addCredits(20000);
for (const slot of ['engine', 'tires', 'nitro', 'chassis']) {
  while (career.canBuyUpgrade('gt', slot).ok) career.buyUpgrade('gt', slot);
}
check('maxing all slots unlocks Full Build and equips nitro on GT3', Boolean(career.profile.achievements['max-tune']) && hasCarNitro(getCar('gt'), career.carUpgrades('gt')));
const gtTuned = applyCarUpgrades(getCar('gt'), career.carUpgrades('gt'));
check('upgrades boost physics torque, grip, mass and ratings', gtTuned.drivetrain.peakTorque > getCar('gt').tuning.drivetrain.peakTorque
  && gtTuned.tire.mu > getCar('gt').tuning.tire.mu
  && gtTuned.mass < getCar('gt').tuning.mass
  && effectiveClassInfo(getCar('gt'), career.carUpgrades('gt')).rank > getCar('gt').classRank
  && effectiveCarRatings(getCar('gt'), career.carUpgrades('gt')).acceleration > getCar('gt').ratings.acceleration);

const baseTel = computeDynoTelemetry(getCar('hatch'), { engine: 0, tires: 0, nitro: 0, chassis: 0 }, 'engine');
const maxedTel = computeDynoTelemetry(getCar('hatch'), { engine: 3, tires: 3, nitro: 3, chassis: 3 }, 'engine');
const hatchTuning = resolveTuning(getCar('hatch').tuning);
const maxTuning = resolveTuning(applyCarUpgrades(getCar('hatch'), { engine: 3, tires: 3, nitro: 3, chassis: 3 }));
check('tuning telemetry reads the real physics: torque, redline, grip, lock and weight match the car',
  baseTel.curveNow.peakTorqueNm === Math.round(hatchTuning.drivetrain.peakTorque)
  && baseTel.curveNow.redlineRpm === hatchTuning.drivetrain.redlineRpm
  && Math.max(...baseTel.curveNow.torque) <= hatchTuning.drivetrain.peakTorque + 1
  && baseTel.now.grip === hatchTuning.tire.mu && baseTel.now.lockDeg === hatchTuning.steering.maxLockDeg
  && baseTel.now.massKg === Math.round(hatchTuning.mass)
  && maxedTel.now.peakTorqueNm === Math.round(maxTuning.drivetrain.peakTorque) && maxedTel.now.massKg === Math.round(maxTuning.mass));
check('tuning telemetry previews the next stage and stops at max',
  baseTel.previewSlot === 'engine'
  && baseTel.curveNext && baseTel.curveNext.peakHp > baseTel.curveNow.peakHp && baseTel.bars[0].deltaLabel.startsWith('+')
  && maxedTel.previewSlot === null && maxedTel.curveNext === null
  && maxedTel.switches.nitroOn === hasCarNitro(getCar('hatch'), { engine: 3, tires: 3, nitro: 3, chassis: 3 })
  && baseTel.bars.length === 4 && baseTel.bars.every((b) => b.now >= 0 && b.now <= 1));

for (const car of CARS) {
  const drive = resolveTuning(car.tuning).drivetrain;
  const telemetry = computeDynoTelemetry(car);
  let maxPower = 0;
  for (let rpm = drive.idleRpm; rpm <= drive.redlineRpm; rpm++) {
    const curve = drive.torqueCurve;
    const hi = curve.findIndex(([at]) => at >= rpm);
    let fraction = curve.at(-1)[1];
    if (hi > 0) {
      const [a, ta] = curve[hi - 1], [b, tb] = curve[hi];
      fraction = ta + (tb - ta) * (rpm - a) / (b - a);
    }
    maxPower = Math.max(maxPower, fraction * drive.peakTorque * rpm / 7121);
  }
  check(car.id + ' peak HP matches full RPM sweep', telemetry.now.peakHp === Math.round(maxPower));
}

// --- cosmetics & smoke
career = new Career({ storage: memoryStorage(), now });
check('cannot pick a locked paint', career.setCosmetic('paint', 'midnight') === false && career.profile.cosmetics.paint === 'pearl');
career.startTrialPaint('midnight');
check('can pick a free paint', career.setCosmetic('paint', 'ember') === true && career.profile.cosmetics.paint === 'ember');
check('an equipped paint replaces a trial wrap', career.activePaintId() === 'ember' && !career.trialPaint);
check('custom number locked at level 1', career.setCosmetic('number', '9') === false);
career.addXp(xpForLevel(6));
check('reject mixed or long numbers at level 6', !career.setCosmetic('number', '9x9') && !career.setCosmetic('number', '107'));
check('preserve leading zeros at level 6', career.setCosmetic('number', '07') && career.profile.cosmetics.number === '07');
check('stock smoke by default, two unlocked tints and stock selectable', career.profile.cosmetics.smoke === 'stock'
  && ['sea-mist', 'lilac', 'stock'].every(id => career.setCosmetic('smoke', id)));
check('retired smoke colours cannot be equipped', !career.setCosmetic('smoke', 'cyan'));
check('silver rims always allowed', career.setCosmetic('rim', 'silver'));
const garage = career.garage();
check('garage lists every unlock plus silver rims, factory, no neon and cars', garage.items.length === UNLOCKS.length + 3 + CARS.length
  && garage.items.some((i) => i.id === 'rim:silver') && garage.items.some((i) => i.id === 'neon:off') && garage.items.some((i) => i.slot === 'smoke'));
check('neon defaults to factory and can be switched off explicitly', garage.selected.neon === 'factory' && career.setCosmetic('neon', 'off'));
check('cyan neon fits at level 6', career.setCosmetic('neon', 'cyan') && career.profile.cosmetics.neon === 'cyan');
check('ice neon locked until level 14', career.setCosmetic('neon', 'ice') === false && career.profile.cosmetics.neon === 'cyan');
check('rainbow neon needs the night achievement', career.setCosmetic('neon', 'rainbow') === false);
check('unknown neon rejected', career.setCosmetic('neon', 'plaid') === false);
check('rally hatch is the default car', garage.selected.car === 'hatch');
check('unknown car rejected', career.setCosmetic('car', 'tank') === false);
check('favorite car toggles and persists', career.toggleFavoriteCar('gt') === true && career.garage().favorites.includes('gt') && career.toggleFavoriteCar('gt') === false && !career.garage().favorites.includes('gt'));
check('unknown favorite car rejected', career.toggleFavoriteCar('tank') === false);
check('garage locked items explain why', garage.items.filter((i) => !i.unlocked).every((i) => i.requirement.length > 0));

// --- drifting, style events and air
career = new Career({ storage: memoryStorage(), now });
career.beginRun({ modeId: 'drift' });
career.trackFrame(1 / 60, state(25), { active: true, event: null, lastDriftScore: 0, multiplier: 2, styleEvent: { kind: 'wallTap', label: 'WALL TAP', bonus: 180 } });
career.trackFrame(1 / 60, state(25), { active: true, event: null, lastDriftScore: 0, multiplier: 2, styleEvent: { kind: 'backward', label: 'REVERSE ENTRY', bonus: 120 } });
career.trackFrame(1 / 60, state(25), { active: false, event: 'drift_end', lastDriftScore: 1200, multiplier: 5 });
check('drift and style achievements', ['first-drift', 'combo-1k', 'multiplier-5', 'wall-tap', 'backward-entry'].every((a) => career.profile.achievements[a]));
check('drift xp', career.run.lines.get('Drifting') === Math.floor(1200 * XP.perDriftPoints));
for (let i = 0; i < 70; i += 1) career.trackFrame(1 / 60, state(25, 0), noDrift);
check('airtime achievement after a second airborne', Boolean(career.profile.achievements.air));

// PaperRazzi, 15 Dec UTC: a flip can bank a slide and a bonus behind one presentation event.
function driftRun() {
  const options = { mapId: 'paper', storage: memoryStorage(), now: () => new Date('2026-12-15T12:00:00Z') };
  const driver = new Career(options);
  const run = driver.beginRun({ modeId: 'drift', carId: 'hatch' });
  const scorer = new DriftScorer();
  const contract = (c = driver) => c.contracts().find((t) => t.id === 'drift-points');
  function drive(frames, degrees, impact = 0) {
    const angle = degrees * Math.PI / 180;
    const car = { ...state(45), handbrake: true, impact, velocity: { x: 45 * Math.sin(angle), z: -45 * Math.cos(angle) } };
    for (let i = 0; i < frames; i++) driver.trackFrame(1 / 60, car, scorer.update(1 / 60, car));
    return scorer.snapshot();
  }
  return { driver, run, scorer, drive, contract, reload: () => new Career(options) };
}

{
  const { driver, run, scorer, drive, contract, reload } = driftRun();
  const stats = driver.profile.stats;
  drive(372, 38);
  const flip = { ...drive(3, -38) };
  check('flip keeps the transition callout and both bank entries', flip.event === 'transition'
    && flip.lastDriftScore === 462 && flip.styleEvent?.bonus === 334 && flip.bank === 796);
  driver.trackFrame(1 / 60, state(0), scorer.snapshot());
  check('a repeated flip pays once, with one slide', stats.driftsBanked === 1 && stats.totalDriftPoints === 796
    && contract().progress === 796 && run.lines.get('Drifting') === 7 && run.creditLines.get('Drifting') === 10);
  drive(273, -38);
  const end = drive(14, 0);
  const paidXp = driver.profile.xp;
  const paidCredits = driver.credits;
  driver.trackFrame(1 / 60, state(0), end);
  drive(46, 0);
  driver.trackFrame(1 / 60, state(0), flip);
  check('both slides and the bonus reconcile after replaying an older snapshot', scorer.lastDriftScore === 623
    && scorer.bank === 1419 && stats.totalDriftPoints === 1419 && stats.driftsBanked === 2
    && contract().goal === 3000 && contract().progress === 1419 && !contract().done);
  check('drift payouts carry fractions between banks', run.lines.get('Drifting') === 14 && run.creditLines.get('Drifting') === 18);
  const saved = reload();
  check('the full 1,419 combo unlocks Linked Up once and persists', stats.bestCombo === 1419
    && run.achievements.filter((a) => a.id === 'combo-1k').length === 1
    && saved.profile.stats.bestCombo === 1419 && saved.profile.achievements['combo-1k']);
  check('immediate reload keeps points, contract and paid rewards', saved.profile.stats.totalDriftPoints === 1419
    && contract(saved).progress === 1419 && saved.profile.xp === paidXp && saved.credits === paidCredits);
}

{
  const { driver, run, scorer, drive, contract } = driftRun();
  const stats = driver.profile.stats;
  drive(120, 38);
  drive(120, -38);
  drive(120, 38);
  const bank = scorer.bank;
  check('multiple flips pay each completed slide and transition', scorer.transitionCount === 2 && stats.driftsBanked === 2
    && stats.totalDriftPoints === bank && contract().progress === bank && scorer.score > 0);
  const wipe = drive(1, 38, 12);
  check('wipeout loses only the live portion', wipe.event === 'wipeout' && !wipe.score && wipe.bank === bank
    && stats.totalDriftPoints === bank && stats.driftsBanked === 2);
  driver.trackFrame(1 / 60, state(0), scorer.reset({ preserveBank: true }));
  check('respawn does not repay the bank', scorer.bank === bank && stats.totalDriftPoints === bank);
  drive(120, 38);
  drive(30, 0);
  const slides = stats.driftsBanked;
  const subtotal = scorer.bank;
  drive(30, -38);
  check('a later transition pays only its bonus', scorer.bank > subtotal && stats.driftsBanked === slides
    && stats.totalDriftPoints === scorer.bank && run.lines.get('Drifting') === Math.floor(scorer.bank * XP.perDriftPoints));
  const previous = scorer.bank;
  driver.trackFrame(1 / 60, state(0), scorer.reset());
  drive(30, 38);
  drive(30, -38);
  check('a short flip after reset pays its slide without a bonus', scorer.bank > 0 && !scorer.transitionCount
    && stats.totalDriftPoints === previous + scorer.bank && stats.driftsBanked === slides + 1);
}

{
  const { run, scorer, drive, contract, reload } = driftRun();
  for (let i = 0; i < 9; i++) drive(90, i % 2 ? -38 : 38);
  check('eight flips pay whole XP at the exact boundary', scorer.bank === 5900
    && run.lines.get('Drifting') === 59 && run.creditLines.get('Drifting') === 78);
  check('crossing 3,000 pays one contract reward and stays complete on reload', contract(reload()).done
    && run.lines.get('Contracts') === CONTRACT_REWARD.xp && run.creditLines.get('Contracts') === CONTRACT_REWARD.credits);
}

// At 60 Hz the first bank happens 14 steps into the gap. Re-entry needs 6 steps.
// Confirm on either side of the 96-step link window, with identical slide inputs.
for (const gap of [103, 105]) {
  const { driver, scorer, drive } = driftRun();
  const linked = gap === 103;
  drive(372, 38);
  drive(gap, 0);
  const entry = drive(6, -38);
  check(`second entry ${linked ? 'before' : 'after'} expiry follows the scorer timer`,
    entry.event === (linked ? 'transition' : 'drift_start'));
  drive(270, -38);
  drive(120, 0);
  const { stats, achievements } = driver.profile;
  check(`only the connected pair qualifies (gap ${gap})`, stats.bestCombo === (linked ? 1592 : 466)
    && Boolean(achievements['combo-1k']) === linked && stats.totalDriftPoints === scorer.bank);
}

// Fix only the live value just before recovery to exercise exact point boundaries.
function bankSlide({ drive, scorer }, points) {
  drive(60, 38);
  drive(13, 0);
  scorer.score = points;
  const end = drive(1, 0);
  if (end.event !== 'drift_end' || end.bankEvent?.slide !== points) throw new Error(`Expected a ${points}-point bank`);
}

{
  const fixture = driftRun();
  const { driver, run, reload } = fixture;
  for (const [points, total] of [[600, 600], [399, 999], [1, 1000], [3999, 4999], [1, 5000]]) {
    bankSlide(fixture, points);
    const { stats, achievements } = driver.profile;
    check(`combo awards at ${total}`, stats.bestCombo === total && stats.totalDriftPoints === total
      && Boolean(achievements['combo-1k']) === (total >= 1000)
      && Boolean(achievements['combo-5k']) === (total >= 5000));
  }
  const saved = reload();
  check('both awards survive reload with one grant each', ['combo-1k', 'combo-5k'].every((id) =>
    saved.profile.achievements[id] && run.achievements.filter((a) => a.id === id).length === 1));
  driver.finishRun(result('drift', { score: 5000 }));
  check('finishing pays no combo points twice', driver.profile.stats.totalDriftPoints === 5000
    && reload().profile.stats.bestCombo === 5000);
}

for (const stop of ['linked', 'expiry', 'wipeout', 'respawn', 'finish']) {
  const fixture = driftRun();
  const { driver, scorer, drive } = fixture;
  bankSlide(fixture, 600);
  if (stop === 'expiry') drive(180, 0);
  if (stop === 'wipeout') {
    drive(60, 38);
    scorer.score = 5000;
    drive(1, 38, 12);
  }
  if (stop === 'finish') {
    driver.finishRun(result('drift', { score: 600 }));
    driver.beginRun({ modeId: 'drift', carId: 'hatch' });
    scorer.reset();
  }
  if (stop === 'respawn') scorer.reset({ preserveBank: true });
  bankSlide(fixture, 600);
  const { stats, achievements } = driver.profile;
  const linked = stop === 'linked';
  check(`two 600s with ${stop} keep both deposits and the correct best`, stats.bestCombo === (linked ? 1200 : 600)
    && stats.totalDriftPoints === 1200 && Boolean(achievements['combo-1k']) === linked && !achievements['combo-5k']);
}

{
  const fixture = driftRun();
  const { driver, drive, scorer, run } = fixture;
  bankSlide(fixture, 850);
  const transition = drive(6, -38);
  const bank = scorer.bank;
  check('a transition alone can carry a chain past 1,000', transition.event === 'transition'
    && bank >= 1000 && driver.profile.stats.bestCombo === bank && driver.profile.achievements['combo-1k']);
  drive(30, -38);
  drive(1, -38, 12);
  check('wipeout retains a linked record and its single payout', driver.profile.stats.bestCombo === bank
    && driver.profile.stats.totalDriftPoints === bank && run.achievements.filter((a) => a.id === 'combo-1k').length === 1);
}

// --- DriftScorer wall tap & reverse entry detection
{
  const scorer = new DriftScorer();
  const s = (angDeg, speed = 26, scrape = 0) => {
    const r = (angDeg * Math.PI) / 180;
    return {
      velocity: { x: Math.sin(r) * speed, z: -Math.cos(r) * speed },
      forward: { x: 0, z: -1 },
      right: { x: 1, z: 0 },
      steerAngle: -0.35,
      handbrake: true,
      surface: 0,
      airborne: false,
      upsideDown: false,
      impact: 0,
      scrape,
    };
  };
  for (let i = 0; i < 15; i += 1) scorer.update(1 / 60, s(32, 26), { handbrake: true, steer: -0.5 });
  let backwardStyle = null;
  for (let i = 0; i < 8; i += 1) {
    const snap = scorer.update(1 / 60, s(58, 26), { handbrake: true, steer: -0.5 });
    if (snap.styleEvent?.kind === 'backward') backwardStyle = snap.styleEvent;
  }
  check('DriftScorer fires Reverse Entry on deep high-speed slip', backwardStyle?.kind === 'backward');
  const tap = scorer.update(1 / 60, s(35, 24, 4.5), { handbrake: true, steer: -0.5 });
  check('DriftScorer fires Wall Tap on gentle barrier scrape', tap.styleEvent?.kind === 'wallTap');
}

// --- daily challenge & 2x rewarded bonus
career = new Career({ storage: memoryStorage(), now });
const daily = career.daily();
check('daily is deterministic for a date', JSON.stringify(daily) === JSON.stringify(new Career({ storage: memoryStorage(), now }).daily()));
check('daily has a target and text', Number.isFinite(daily.target) && daily.text.includes(daily.modeLabel));
const passing = daily.kind === 'score' ? { score: daily.target + 1, time: 120 } : { time: daily.target - 0.1 };
career.beginRun({ modeId: daily.modeId, timeOfDay: daily.timeOfDay || 'day' });
summary = career.finishRun(result(daily.modeId, passing));
check('completing the daily pays out and starts a streak', summary.daily?.completed && summary.daily.streak === 1 && career.daily().done);
const beforeDbl = career.credits;
const dbl = career.claimAdDoubleBonus();
// The doubled XP also feeds car mastery, so a mastery star can add its own credits on top.
check('2x reward bonus pays once per finished run', dbl && dbl.crBonus === summary.creditsGained && career.credits >= beforeDbl + summary.creditsGained && career.claimAdDoubleBonus() === null);
career.beginRun({ modeId: daily.modeId, timeOfDay: daily.timeOfDay || 'day' });
summary = career.finishRun(result(daily.modeId, passing));
check('daily pays only once a day', summary.daily === null);
clock = new Date('2026-11-18T09:00:00Z');
const tomorrow = career.daily();
check('streak carries into the next day', tomorrow.streak === 1 && !tomorrow.done);
const passTomorrow = tomorrow.kind === 'score' ? { score: tomorrow.target + 1, time: 120 } : { time: tomorrow.target - 0.1 };
career.beginRun({ modeId: tomorrow.modeId, timeOfDay: tomorrow.timeOfDay || 'day' });
summary = career.finishRun(result(tomorrow.modeId, passTomorrow));
check('two days in a row is a 2-day streak', summary.daily?.streak === 2);
clock = new Date('2026-11-21T09:00:00Z');
check('missing a day breaks the streak', career.daily().streak === 0);
const dates = new Set();
for (let d = 1; d <= 28; d += 1) {
  clock = new Date(Date.UTC(2026, 11, d, 12));
  dates.add(career.daily().modeId);
}
check('dailies rotate through several events', dates.size >= 3, [...dates].join(','));
clock = new Date('2026-11-17T09:00:00Z');

// --- clean / night / respawn rules
career = new Career({ storage: memoryStorage(), now });
career.beginRun({ modeId: 'sprint', timeOfDay: 'night' });
career.onRespawn();
summary = career.finishRun(result('sprint', { time: 300, respawns: 1 }));
check('respawn denies the clean-lap achievement', !career.profile.achievements['clean-lap']);
check('night finish achievement', Boolean(career.profile.achievements['night-run']));
check('respawn stat', career.profile.stats.respawns === 1);

// --- track keys
check('alpine track key is the bare mode id', trackKey('alpine', 'climb') === 'climb' && trackKey(undefined, 'climb') === 'climb');
check('other maps are namespaced', trackKey('mussoorie', 'climb') === 'mussoorie.climb');
check('parseTrackKey inverts trackKey', ['alpine', 'mussoorie'].every((mapId) => MODES.every((m) => {
  const parsed = parseTrackKey(trackKey(mapId, m.id));
  return parsed.mapId === mapId && parsed.modeId === m.id;
})));
check('modeOfTrack', modeOfTrack('mussoorie.drift') === 'drift' && modeOfTrack('drift') === 'drift');
check('mussoorie targets are ordered', Object.values(MUSSOORIE_MEDAL_TARGETS).every((t) => (t.kind === 'time' ? t.bronze > t.silver && t.silver > t.gold && t.gold > t.author : t.bronze < t.silver && t.silver < t.gold && t.gold < t.author)));
check('mussoorie timed targets are quicker than alpine', ['sprint', 'circuit', 'climb', 'descent'].every((m) => MUSSOORIE_MEDAL_TARGETS[m].gold < MEDAL_TARGETS[m].gold));
check('track targets resolve through the track key', medalTargets('sprint') === MEDAL_TARGETS.sprint && medalTargets('mussoorie.sprint') === MUSSOORIE_MEDAL_TARGETS.sprint);
check('unranked tracks have no targets', medalTargets('roam') === null && medalTargets('mussoorie.roam') === null && medalTargets('toString') === null);
const expectedTracks = [];
for (const map of Object.values(MAPS)) {
  const routes = Object.fromEntries(map.routes.map(id => [id, true]));
  const modes = modesForWorld({ config: map.config, routes });
  const labels = new Map(modes.map(mode => [mode.id, mode.label]));
  for (const mode of modes) {
    if (mode.id !== 'roam') expectedTracks.push(trackKey(map.id, mode.id));
  }
  const local = new Career({ storage: memoryStorage(), now, mapId: map.id });
  const events = [local.daily(), ...local.rivals()];
  check(`${map.label} event names match the stage picker before loading the map`,
    modes.every(mode => getMode(mode.id, map.id).label === mode.label)
    && events.every(event => event.modeLabel === labels.get(event.modeId)));
  local.beginRun({ modeId: 'sprint' });
  local.finishRun(result('sprint', { time: local.targetsFor('sprint').bronze }));
  check(`${map.label} sprint medal names the event just finished`,
    local.events.some(event => event.type === 'medal' && event.detail === labels.get('sprint')));
}
check('every map ranks its own events', expectedTracks.length === Object.keys(TRACK_MEDAL_TARGETS).length
  && expectedTracks.every(key => medalTargets(key)));
check('Nag Tibba is ranked on Mussoorie only', medalTargets('mussoorie.peak') && medalTargets('mussoorie.peakdown') && medalTargets('peak') === null && medalTargets('peakdown') === null);
check('Nag Tibba targets are longer than the Lal Tibba climb', MUSSOORIE_MEDAL_TARGETS.peak.gold > MUSSOORIE_MEDAL_TARGETS.climb.gold && MUSSOORIE_MEDAL_TARGETS.peakdown.gold > MUSSOORIE_MEDAL_TARGETS.descent.gold);

const mapStorage = memoryStorage();
const alpine = new Career({ storage: mapStorage, now });
alpine.beginRun({ modeId: 'climb' });
alpine.finishRun(result('climb', { time: MEDAL_TARGETS.climb.gold - 0.5 }));
check('alpine medal is stored under the bare mode id', alpine.profile.medals.climb === 'gold' && !alpine.profile.medals['mussoorie.climb']);
const hills = new Career({ storage: mapStorage, now, mapId: 'mussoorie' });
check('alpine medals do not show on mussoorie', hills.medalBoard().climb.medal === null);
check('mussoorie next medal uses mussoorie targets', hills.nextMedal('climb').target === MUSSOORIE_MEDAL_TARGETS.climb.bronze);
check('an alpine-gold time is no medal on mussoorie', hills.medalFor('climb', result('climb', { time: MEDAL_TARGETS.climb.gold - 0.5 })) === null);
hills.beginRun({ modeId: 'climb' });
summary = hills.finishRun(result('climb', { time: MUSSOORIE_MEDAL_TARGETS.climb.silver - 0.1 }));
check('mussoorie medal is keyed by track', hills.profile.medals['mussoorie.climb'] === 'silver' && hills.profile.medals.climb === 'gold' && summary.medal?.tier === 'silver');
check('achievements still use plain mode ids on any map', Boolean(hills.profile.achievements.summit));
hills.beginRun({ modeId: 'peak' });
summary = hills.finishRun(result('peak', { time: MUSSOORIE_MEDAL_TARGETS.peak.bronze - 0.1 }));
check('finishing the Nag Tibba climb earns its achievement and a medal', Boolean(hills.profile.achievements['nag-tibba']) && hills.profile.medals['mussoorie.peak'] === 'bronze');
hills.setMap('alpine');
check('setMap switches the board back to alpine', hills.medalBoard().climb.medal === 'gold');

// --- daily challenge follows the map
const dailyAlpine = new Career({ storage: memoryStorage(), now }).daily();
const dailyHills = new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' }).daily();
check('same event on every map that has it, keyed per map', (dailyAlpine.modeId === dailyHills.modeId || !new Career({ storage: memoryStorage(), now }).rankedModes().includes(dailyHills.modeId))
  && dailyAlpine.trackKey === dailyAlpine.modeId && dailyHills.trackKey === `mussoorie.${dailyHills.modeId}`);
{
  const alpineDays = new Career({ storage: memoryStorage(), now: () => clock });
  const hillDays = new Career({ storage: memoryStorage(), now: () => clock, mapId: 'mussoorie' });
  const alpineModes = new Set();
  const hillModes = new Set();
  let agree = true;
  for (let d = 0; d < 366; d += 1) {
    clock = new Date(Date.UTC(2026, 0, 1 + d, 12));
    const a = alpineDays.daily();
    const h = hillDays.daily();
    alpineModes.add(a.modeId);
    hillModes.add(h.modeId);
    if (alpineDays.rankedModes().includes(h.modeId) && a.modeId !== h.modeId) agree = false;
  }
  clock = new Date('2026-11-17T09:00:00Z');
  check('alpine never rolls a Nag Tibba daily', !alpineModes.has('peak') && !alpineModes.has('peakdown'), [...alpineModes].join(','));
  check('mussoorie dailies can be Nag Tibba events', hillModes.has('peak') && hillModes.has('peakdown'), [...hillModes].join(','));
  check('maps agree on the daily whenever both have the event', agree);
  check('ranked modes follow the map', alpineDays.rankedModes().join() === 'sprint,circuit,climb,descent,drift'
    && hillDays.rankedModes().join() === 'sprint,circuit,climb,descent,drift,peak,peakdown');
  check('mussoorie medal board lists the Nag Tibba events', 'peak' in hillDays.medalBoard() && !('peak' in alpineDays.medalBoard()));
}
check('daily label stays friendly', dailyHills.modeLabel === MODES.find((m) => m.id === dailyHills.modeId).label);
const passFor = (d) => (d.kind === 'score' ? { score: d.target + 1, time: 120 } : { time: d.target - 0.1 });
const wrongMap = new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' });
const challengeAlpine = { ...dailyAlpine, target: dailyAlpine.kind === 'score' ? 0 : 1e9 };
check('a run on another map does not complete the daily', !wrongMap.dailyMet(challengeAlpine, result(dailyAlpine.modeId, passFor(challengeAlpine)), { timeOfDay: challengeAlpine.timeOfDay || 'day' }));
const onMap = new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' });
onMap.beginRun({ modeId: dailyHills.modeId, timeOfDay: dailyHills.timeOfDay || 'day' });
summary = onMap.finishRun(result(dailyHills.modeId, passFor(dailyHills)));
check('a run on the daily\'s map completes it', summary.daily?.completed === true);
if (dailyHills.kind === 'time') check('mussoorie daily target comes from mussoorie medals', dailyHills.target < dailyAlpine.target);

// --- daily contracts & streak-boosted payout
check('streak boost: x1 on day 1, x2.5 from day 7', streakBoost(1) === 1 && streakBoost(2) === 1.25 && streakBoost(7) === 2.5 && streakBoost(30) === 2.5);
clock = new Date('2026-12-02T09:00:00Z');
const cc = new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' });
const pair = cc.contracts();
check('two different contracts a day, same for everyone', pair.length === 2 && pair[0].id !== pair[1].id
  && JSON.stringify(pair) === JSON.stringify(new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' }).contracts()));
check('all maps carry clipping-zone contracts, unknown map ids omit them', [...Array(30).keys()].some((d) => {
  clock = new Date(Date.UTC(2027, 0, d + 1, 9));
  return new Career({ storage: memoryStorage(), now, mapId: 'tokyo' }).contracts().some((c) => c.id === 'clips');
}) && [...Array(30).keys()].every((d) => {
  clock = new Date(Date.UTC(2027, 0, d + 1, 9));
  return new Career({ storage: memoryStorage(), now, mapId: 'unknown-map' }).contracts().every((c) => c.id !== 'clips');
}));
clock = new Date('2026-12-02T09:00:00Z');
const statOf = { 'drift-points': 'driftPoints', distance: 'km', finishes: 'finishes', clean: 'cleanFinishes', clips: 'clips', style: 'styleMoves', traps: 'traps' };
const c0 = pair[0];
const xpBefore = cc.profile.xp;
const crBefore = cc.credits;
cc.bumpContract(statOf[c0.id], c0.goal - 0.5);
check('partial progress is kept, nothing paid yet', cc.contracts()[0].progress === c0.goal - 0.5 && !cc.contracts()[0].done && cc.profile.xp === xpBefore);
cc.bumpContract(statOf[c0.id], 1);
cc.bumpContract(statOf[c0.id], 50);
check('a filled contract pays once', cc.contracts()[0].done && cc.profile.xp === xpBefore + CONTRACT_REWARD.xp && cc.credits === crBefore + CONTRACT_REWARD.credits);
check('the daily card carries the contracts', cc.daily().contracts.length === 2);
clock = new Date('2026-12-03T09:00:00Z');
check('contracts reset the next day', cc.contracts().every((c) => !c.done && c.progress === 0));
const reloaded = new Career({ storage: cc.storage, now, mapId: 'mussoorie' });
reloaded.load?.();
clock = new Date('2026-12-02T09:00:00Z');
check('contract progress survives a reload', reloaded.contracts()[0].done);
const streaky = new Career({ storage: memoryStorage(), now });
streaky.profile.daily = { date: '2026-12-01', done: true, lastDoneDate: '2026-12-01', streak: 6 };
const d7 = streaky.daily();
check('day 7 of a streak pays x2.5', d7.boost === 2.5 && d7.xp === Math.round(XP.dailyChallenge * 2.5));

// --- car mastery
const mc = new Career({ storage: memoryStorage(), now });
mc.beginRun({ modeId: 'sprint', carId: 'hatch' });
mc.addXp(MASTERY_STARS[1] + 10, 'test');
const crMid = mc.credits;
const ms = mc.abandonRun();
check('run XP fills the car it was earned in', mc.masteryInfo('hatch').xp >= MASTERY_STARS[1] + 10 && mc.masteryInfo('thar').xp === 0);
check('two stars at once pay 150 + 300 CR', ms.mastery?.stars === 2 && ms.mastery.newStars === 2 && mc.credits === crMid + 3 * MASTERY_STAR_CREDITS);
mc.beginRun({ modeId: 'sprint', carId: 'hatch' });
mc.addXp(10, 'test');
check('no star, no pay', mc.abandonRun().mastery.newStars === 0);
mc.beginRun({ modeId: 'sprint', carId: 'hatch' });
mc.addXp(MASTERY_STARS[4], 'test');
mc.abandonRun();
check('five stars award One-Car Specialist', mc.masteryInfo('hatch').stars === 5 && Boolean(mc.profile.achievements['mastery-5']));
check('the garage lists each car\'s stars', mc.garage().items.find((i) => i.value === 'hatch')?.mastery?.stars === 5);
mc.save();
check('mastery survives a reload', new Career({ storage: mc.storage, now }).masteryInfo('hatch').stars === 5);

// --- rivals
const rc = new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' });
let list = rc.rivals();
check('three rivals per region, only the first open', list.length === 3 && list.map((r) => r.state).join() === 'open,locked,locked');
check('every map has three rivals with valid events and times', Object.keys(MAPS).every((mapId) => {
  const mapRivals = new Career({ storage: memoryStorage(), now, mapId }).rivals();
  return mapRivals.length === 3 && mapRivals.every((x) => x.time > 0);
}));
check('every rival has a real event and time on its map', RIVALS.every((r) => new Career({ storage: memoryStorage(), now, mapId: r.mapId }).rivals().some((x) => x.id === r.id && x.time > 0)));
check('rookie is slower than challenger is slower than the boss, relative to gold', list[0].time / rc.targetsFor(list[0].modeId).gold > list[2].time / rc.targetsFor(list[2].modeId).gold);
check('a rival is always quicker than your best on their event', (() => {
  const fast = rc.rivals('mussoorie', { [list[0].modeId]: { time: list[0].time * 0.8 } })[0];
  return fast.time < list[0].time * 0.8 && fast.time >= list[0].time * 0.8 * 0.95;
})());
check('bosses push harder against your best than rookies', RIVALS.length && rc.rivals('mussoorie', { sprint: { time: 40 }, descent: { time: 40 }, peak: { time: 40 } }).map((r) => r.time).every((t, i, a) => i === 0 || t < a[i - 1]));
const rk = list[0];
rc.beginRun({ modeId: rk.modeId });
rc.run.rivalId = rk.id;
let rs = rc.finishRun(result(rk.modeId, { time: rk.time + 2 }));
check('losing a duel pays no bounty and keeps the rival open', rs.rival && !rs.rival.won && rs.rival.gap > 1.9 && rc.rivals()[0].state === 'open');
rc.beginRun({ modeId: rk.modeId });
rc.run.rivalId = rk.id;
const xpDuel = rc.profile.xp;
rs = rc.finishRun(result(rk.modeId, { time: rk.time - 1 }));
check('winning pays the bounty and opens the next rival', rs.rival.won && rs.rival.first && rc.profile.xp - xpDuel >= rk.xp && rc.rivals()[1].state === 'open' && rs.rival.next?.id === list[1].id);
check('first rival win awards Called Out', Boolean(rc.profile.achievements['first-rival']));
rc.beginRun({ modeId: rk.modeId });
rc.run.rivalId = rk.id;
rs = rc.finishRun(result(rk.modeId, { time: rk.time - 2 }));
check('a rematch win pays nothing new', rs.rival.won && !rs.rival.first && !rs.creditLines.some((l) => l.label === 'Rival bounty'));
rc.beginRun({ modeId: list[1].modeId });
rc.run.rivalId = list[1].id;
rc.run.rivalFinish = list[1].time - 5; // rubber-banded rival came home early
rs = rc.finishRun(result(list[1].modeId, { time: list[1].time - 3 }));
check('the duel is judged against when the rival actually finished', rs.rival && !rs.rival.won && Math.abs(rs.rival.gap - 2) < 1e-6);
rc.save();
check('beaten rivals survive a reload', new Career({ storage: rc.storage, now, mapId: 'mussoorie' }).rivals()[0].state === 'beaten');

// --- pace ghost: a 600 m loop (two straights joined by tight turns) driven in exactly the target time
const pts = [];
for (let i = 0; i < 600; i += 1) {
  const a = (i / 600) * Math.PI * 2;
  pts.push([Math.cos(a) * 160, Math.sin(a) * 40]);
}
const ring = new Road({ id: 0, name: 'loop', closed: true, points: pts, heights: pts.map(() => 0), config: WORLD.road });
const ringRoute = { roadId: 0, closed: true, direction: 1, startS: 10, finishS: 10, length: ring.length };
const pace = buildPaceGhost({ roads: [ring] }, ringRoute, 2, 70, { name: 'Test', paint: 'ember' });
check('pace ghost lasts exactly the target time', pace && Math.abs((pace.count - 1) / pace.rate - 70) < 0.11 && pace.time === 70);
const player = new GhostPlayer(pace);
const pos = new THREE.Vector3();
const q = new THREE.Quaternion();
const speeds = [];
let prev = null;
for (let t = 0; t <= 70; t += 0.5) {
  player.poseAt(t, pos, q);
  if (prev) speeds.push(pos.distanceTo(prev) / 0.5);
  prev = pos.clone();
}
const startPos = new THREE.Vector3();
player.poseAt(0, startPos, q);
const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
const tangent = {}; ring.frameAt(10, tangent);
check('it starts slow and is faster on the straights than in the turns', speeds[0] < speeds[10] && Math.max(...speeds) > Math.min(...speeds.slice(5)) * 1.3);
check('it faces along the road', fwd.x * tangent.tx + fwd.z * tangent.tz > 0.95);
check('two laps end back at the start line', pos.distanceTo(startPos) < 6, pos.distanceTo(startPos).toFixed(1));

// --- tougher economy: maps require level + CR, a race does not skip levels, old saves keep their unlocks
const eco = new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' });
eco.beginRun({ modeId: 'sprint' });
for (let i = 0; i < 60 * 110; i += 1) eco.trackFrame(1 / 60, state(27), noDrift); // a ~2 min, 3 km race
const ecoSummary = eco.finishRun(result('sprint', { time: 110, isRecord: true }));
check('one race earns well under two levels', ecoSummary.xpGained < xpForLevel(3), `${ecoSummary.xpGained} XP`);
check('maps open in level order', Object.entries(MAP_UNLOCKS).sort((a, b) => a[1].level - b[1].level)[0][1].level === 1
  && (() => { const gated = Object.values(MAP_UNLOCKS).map((g) => g.level).filter((level) => level > 1); return new Set(gated).size === gated.length; })());
const fresh = new Career({ storage: memoryStorage(), now, mapId: 'mussoorie' });
{
  const { UPGRADE_SLOTS } = await import('../src/vehicle/upgradeTuning.js');
  const cheapestStage1 = Math.min(...UPGRADE_SLOTS.map((slot) => slot.stages[0].cost));
  check('a new career must earn credits before buying its first Stage 1 upgrade', fresh.credits < cheapestStage1, `${fresh.credits} CR vs ${cheapestStage1}`);
  check('one ordinary race pays meaningful credits without granting a full Stage 1 upgrade at once', ecoSummary.creditsGained >= CREDITS.finish && ecoSummary.creditsGained < cheapestStage1, `${ecoSummary.creditsGained} CR vs ${cheapestStage1}`);
}
check('Alpine requires Level 5 and CR before opening', (() => {
  if (fresh.isMapUnlocked('alpine')) return false;
  fresh.addXp(xpForLevel(4));
  if (fresh.isMapUnlocked('alpine') || fresh.canBuyMap('alpine').reason !== 'level-too-low') return false;
  fresh.addXp(xpForLevel(5) - fresh.profile.xp);
  if (fresh.isMapUnlocked('alpine') || fresh.canBuyMap('alpine').reason !== 'insufficient-credits') return false;
  fresh.addCredits(MAP_UNLOCKS.alpine.cost, 'Test');
  const crBefore = fresh.credits;
  const bought = fresh.buyMap('alpine');
  return bought.ok && fresh.isMapUnlocked('alpine') && fresh.credits === crBefore - MAP_UNLOCKS.alpine.cost;
})());
check('finishing the first race does not bypass a region purchase', !eco.isMapUnlocked('paper'));
{
  const storage = memoryStorage();
  const driver = new Career({ storage, now, mapId: 'mussoorie' });
  const order = ['mussoorie', 'paper', 'alpine', 'clay', 'fujimi', 'sakura', 'tokyo', 'pixel', 'lunar', 'jungle', 'hollow', 'apex'];
  check('a new region is available to buy every two levels from Mussoorie to APEX', order.length === Object.keys(MAPS).length &&
    order.every((id, i) => MAP_UNLOCKS[id].level === 1 + 2 * i) &&
    order.every((id, i) => i === 0 || MAP_UNLOCKS[id].cost > MAP_UNLOCKS[order[i - 1]].cost));
  for (const id of order.slice(1)) {
    const { level, cost } = MAP_UNLOCKS[id];
    driver.profile.xp = xpForLevel(level) - 1;
    driver.profile.credits = cost;
    check(id + ' requires the full level even with enough credits',
      driver.nextMap().id === id && driver.nextMap().xpToGo === 1 && driver.buyMap(id).reason === 'level-too-low');
    driver.profile.xp++;
    driver.profile.credits--;
    check(id + ' requires credits after leveling up',
      !driver.isMapUnlocked(id) && driver.buyMap(id).reason === 'insufficient-credits');
    driver.profile.credits++;
    check(id + ' costs exactly one purchase and stays open after reload',
      driver.garage().maps[id].canBuy && driver.buyMap(id).ok && driver.credits === 0 &&
      driver.buyMap(id).reason === 'already-unlocked' && new Career({ storage, now }).isMapUnlocked(id));
  }
  check('every region purchased clears the next-map prompt', driver.nextMap() === null);
}
{
  const storage = memoryStorage();
  storage.setItem('slop-drift-profile-v1', JSON.stringify({ version: 4, xp: xpForLevel(2), credits: 750, unlockedMaps: ['paper'] }));
  const returning = new Career({ storage, now });
  check('a level 2 driver keeps a past PaperRazzi purchase while the new Alpine level applies',
    returning.isMapUnlocked('paper') && returning.nextMap().level === 5 && returning.buyMap('alpine').reason === 'level-too-low');
}
const v1 = memoryStorage();
v1.setItem('slop-drift-profile-v1', JSON.stringify({ version: 1, xp: 900, credits: 500, medals: {} }));
const v1c = new Career({ storage: v1, now });
check('a v1 save keeps maps and cars its old level had opened', v1c.level < 5 && v1c.isMapUnlocked('fujimi') && v1c.isCarUnlocked('tokyo'));
const v2 = memoryStorage();
v2.setItem('slop-drift-profile-v1', JSON.stringify({ version: 2, xp: Math.round(180 * Math.pow(5, 1.75)), credits: 0, medals: {} }));
const v2c = new Career({ storage: v2, now });
check('a v2 save keeps the cars its level had opened before cars went credits-only', v2c.isCarUnlocked('thar') && v2c.isCarUnlocked('tokyo') && !v2c.isCarUnlocked('raijin'));
const v3 = memoryStorage();
v3.setItem('slop-drift-profile-v1', JSON.stringify({ version: 3, xp: Math.round(180 * Math.pow(3, 1.75)), credits: 0, medals: {} }));
const v3c = new Career({ storage: v3, now });
check('a v3 save keeps maps its old level had opened without charging credits retroactively', v3c.isMapUnlocked('alpine') && v3c.isMapUnlocked('fujimi') && v3c.isMapUnlocked('tokyo') && !v3c.isMapUnlocked('jungle'));

// --- speed traps: PBs, target clears, Radar Breaker achievement & persistence
const st = new Career({ storage: memoryStorage(), now });
st.beginRun({ modeId: 'sprint' });
const missTrap = st.recordSpeedTrap({ key: 'mussoorie:r0:trap:1', name: 'Trap 1', speedKmh: 118, targetKmh: 140 });
check('first slow trap crossing saves best without clearing target', missTrap.isPb && !missTrap.clearedNow && st.profile.speedTraps['mussoorie:r0:trap:1'] === 118);
const hitTrap = st.recordSpeedTrap({ key: 'mussoorie:r0:trap:1', name: 'Trap 1', speedKmh: 152, targetKmh: 140 });
check('beating target pays CR/XP once and increments cleared count', hitTrap.clearedNow && hitTrap.credits > 0 && st.profile.stats.speedTrapsCleared === 1);
const repeatTrap = st.recordSpeedTrap({ key: 'mussoorie:r0:trap:1', name: 'Trap 1', speedKmh: 145, targetKmh: 140 });
check('slower repeat does not re-pay or overwrite PB', !repeatTrap.clearedNow && !repeatTrap.isPb && st.profile.speedTraps['mussoorie:r0:trap:1'] === 152);
for (let k = 2; k <= 5; k += 1) st.recordSpeedTrap({ key: `mussoorie:r0:trap:${k}`, name: `Trap ${k}`, speedKmh: 160, targetKmh: 140 });
check('clearing 5 speed traps awards Radar Breaker and persists', Boolean(st.profile.achievements['speed-traps-5']) && new Career({ storage: st.storage, now }).profile.speedTraps['mussoorie:r0:trap:5'] === 160);

// --- 7-day check-in rewards, streak rescue, ad credits, time-extended medal cap & rank tracking
{
  const { raceTimeLimitFor, extraTimeSecondsFor } = await import('../src/meta/catalog.js');
  check('raceTimeLimitFor computes per-map cutoff for timed tracks and null for roam',
    raceTimeLimitFor(trackKey('alpine', 'sprint')) > 0
    && raceTimeLimitFor(trackKey('mussoorie', 'sprint')) > 0
    && raceTimeLimitFor(trackKey('alpine', 'roam')) === null
    && extraTimeSecondsFor(trackKey('apex', 'gp')) === 10);
  const key = trackKey('mussoorie', 'sprint');
  check('time limits scale with the car: slower cars get more time, faster ones less, within bounds',
    raceTimeLimitFor(key, getCar('thar').classRank) > raceTimeLimitFor(key, getCar('hatch').classRank)
    && raceTimeLimitFor(key, getCar('gt').classRank) < raceTimeLimitFor(key, getCar('hatch').classRank)
    && raceTimeLimitFor(key, getCar('hatch').classRank) === raceTimeLimitFor(key));
  const { firstTrack, isTrackOpen, isRoamOpen, allTracksFinished } = await import('../src/meta/trackLock.js');
  const modes = MODES.filter((m) => ['sprint', 'circuit', 'drift', 'roam'].includes(m.id));
  check('tracks open one at a time: each needs the one before it finished (free roam is not on the ladder)',
    firstTrack(modes).id === 'sprint' && isTrackOpen(modes, {}, 'sprint') && !isTrackOpen(modes, {}, 'circuit') && isTrackOpen(modes, {}, 'roam')
    && isTrackOpen(modes, { sprint: { time: 120 } }, 'circuit') && !isTrackOpen(modes, { sprint: { time: 120 } }, 'drift')
    && isTrackOpen(modes, { sprint: { time: 120 }, circuit: { time: 240 } }, 'drift'));
  const allDone = { sprint: { time: 120 }, circuit: { time: 240 }, drift: { score: 3000 } };
  check('free roam: one free run per map, then locked until every track is finished, then open for good',
    isRoamOpen(modes, {}, false) && !isRoamOpen(modes, { sprint: { time: 120 } }, true)
    && !allTracksFinished(modes, { sprint: { time: 120 } }) && allTracksFinished(modes, allDone) && isRoamOpen(modes, allDone, true));
  const roamer = new Career({ storage: memoryStorage(), now });
  roamer.useFreeRoam('mussoorie');
  check('the used free run is saved per map', new Career({ storage: roamer.storage, now }).profile.freeRoamUsed.mussoorie === true && !roamer.profile.freeRoamUsed.alpine);

  let dClock = new Date('2026-12-01T10:00:00Z'); // Tuesday
  const ci = new Career({ storage: memoryStorage(), now: () => dClock });
  for (let d = 1; d <= 6; d += 1) {
    const s = ci.checkInStatus();
    check(`check-in day ${d} is claimable`, s.claimable && s.currentDay === d);
    const res = ci.claimCheckIn();
    check(`check-in day ${d} pays credits and locks same-day duplicate`, res && res.day === d && res.creditsGained > 0 && ci.claimCheckIn() === null);
    dClock = new Date(dClock.getTime() + 86400000);
  }
  const day7 = ci.claimCheckIn();
  check('check-in day 7 grants Grand Prize wrap, XP, credits and car unlock',
    day7 && day7.day === 7 && day7.creditsGained >= DAILY_CHECKIN_REWARDS[6].credits && day7.xpGained === DAILY_CHECKIN_REWARDS[6].xp
    && ci.isUnlocked(UNLOCKS.find((u) => u.id === 'paint:legend-7'))
    && Boolean(day7.carUnlocked));

  // Cycle 2 scaling & missed day streak rescue
  dClock = new Date(dClock.getTime() + 86400000);
  const c2 = ci.checkInStatus();
  check('after day 7, cycle 2 starts at day 1 with scaled rewards', c2.cycle === 2 && c2.currentDay === 1 && c2.days[0].credits > DAILY_CHECKIN_REWARDS[0].credits);
  ci.claimCheckIn(); // Cycle 2 Day 1
  dClock = new Date(dClock.getTime() + 3 * 86400000); // miss 2 days
  check('missing days marks streak broken and rescue restores it',
    ci.checkInStatus().streakBroken === true && ci.rescueCheckInStreak()?.currentDay === 2);

  // Ad credit daily pack cap
  let packs = 0;
  while (ci.claimAdCredits()) packs += 1;
  check('ad credit pack caps at configured daily limit', packs === AD_CREDIT_PACK.dailyCap && !ci.adCreditOffer().ready);

  // Time-extended run caps medal at Bronze and skips PB bonus
  const extCareer = new Career({ storage: memoryStorage(), now: () => new Date('2026-12-02T10:00:00Z') }); // Wednesday (non-weekend)
  extCareer.beginRun({ modeId: 'sprint' });
  const extSum = extCareer.finishRun(result('sprint', { time: 45, isRecord: false, timeExtended: true }));
  check('time-extended finish caps gold-pace time at bronze and skips PB bonus',
    extSum.medal?.tier === 'bronze' && !extSum.lines.some((l) => l.label === 'Personal best'));

  // Rank drop & weekend detection
  const firstRank = extCareer.recordLeaderboardRank('sprint', 4);
  const dropped = extCareer.recordLeaderboardRank('sprint', 7);
  check('leaderboard rank drop is detected once', !firstRank.dropped && dropped.dropped && dropped.prevRank === 4);
  const satCareer = new Career({ storage: memoryStorage(), now: () => new Date('2026-12-05T10:00:00Z') }); // Saturday
  check('weekend flash event activates Fri-Sun UTC', satCareer.isWeekendEvent() === true && extCareer.isWeekendEvent() === false);
}

{
  // PaperRazzi dailies: some run at dusk or night (its three looks), never at dawn; the wording says dusk.
  const seen = new Set();
  let wordsOk = true;
  for (let day = 0; day < 120; day += 1) {
    const at = new Date(Date.UTC(2026, 10, 1 + day, 9));
    const daily = new Career({ storage: memoryStorage(), now: () => at, mapId: 'paper' }).daily();
    seen.add(daily.timeOfDay || 'day');
    if (daily.timeOfDay === 'sunset' && !daily.text.endsWith('at dusk')) wordsOk = false;
  }
  check('paper dailies use day, dusk and night but never dawn', seen.has('day') && seen.has('sunset') && seen.has('night') && !seen.has('dawn'), [...seen].join(','));
  check('a paper dusk daily says "at dusk"', wordsOk);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
