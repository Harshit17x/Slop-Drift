// First-session and retention helpers: `node tests/launch.test.mjs` (exit code 1 on failure).
// Next-event and next-unlock suggestions, the cloud/local progress merge, and the new-player ad delay.
import { Career } from '../src/meta/Career.js';
import { mergeLesson, mergeProfiles, mergeRecords, mergeSettings, profileXp } from '../src/platform/progressStorage.js';
import { CrazyGamesPlatform } from '../src/platform/CrazyGames.js';
import { ClipZones, findApexes } from '../src/render/ClipZones.js';
import { SpeedTraps, findSpeedTraps } from '../src/render/SpeedTraps.js';
import { Group } from 'three';
import { MAPS } from '../src/world/maps.js';
import { Traffic, judgePass, spawnTraffic, trafficPose } from '../src/game/Traffic.js';

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  (${detail})` : ''}`);
}
const memory = (init = {}) => {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
};

// ---- next event / next unlock
const career = new Career({ storage: memory(), mapId: 'mussoorie' });
const ranked = career.rankedModes();
check('the map ranks several events', ranked.length >= 3, ranked.join(','));
const first = career.nextEvent('roam');
check('after free roam, the first ranked event is suggested', first === ranked[0], first);
const afterFirst = career.nextEvent(ranked[0]);
check('after an event, the next one in order is suggested', afterFirst === ranked[1], afterFirst);
career.profile.medals[career.trackKey(ranked[1])] = 'bronze';
check('events already medalled are skipped', career.nextEvent(ranked[0]) === ranked[2], career.nextEvent(ranked[0]));
const drift = ranked.indexOf('drift');
check('after the first drift, a short event from the top of the list is next, not the long climb', career.nextEvent('drift') === ranked[0], career.nextEvent('drift'));
for (const id of ranked) career.profile.medals[career.trackKey(id)] = 'gold';
check('with every event medalled, the following event is suggested', career.nextEvent(ranked[drift]) === ranked[(drift + 1) % ranked.length]);
const unlock = career.nextUnlock();
check('a new driver sees the closest level unlock with XP to go', unlock && unlock.level >= 2 && unlock.xpToGo > 0, JSON.stringify(unlock));
career.profile.xp = 1e9;
check('nothing left to unlock by level at max XP', career.nextUnlock() === null);

// A saved preference or a shared event must never grant a locked region.
{
  const { Game } = await import('../src/core/Game.js');
  const { saveSettings, loadSettings } = await import('../src/config.js');
  const { resetSaveStoreForTests } = await import('../src/platform/saveStore.js');
  const previous = globalThis.location;
  resetSaveStoreForTests({ cloudOnly: true });
  try {
    const fresh = new Game(null);
    check('new game loads Mussoorie', fresh.settings.map === 'mussoorie');
    saveSettings({ map: 'paper', units: 'mph' });
    globalThis.location = { href: 'https://example.org/?map=tokyo&mode=sprint&t=125' };
    const game = new Game(null);
    check('locked challenge and stale map preference fall back without wiping settings',
      game.settings.map === 'mussoorie' && loadSettings().map === 'mussoorie' && game.settings.units === 'mph');
    game.state = 'menu';
    game.map = MAPS.mussoorie;
    game.hud = { toast() {} };
    check('direct travel cannot bypass a purchase', !game.selectMap('paper') && !await game.switchMap('tokyo'));
    game.applySettings({ ...game.settings, map: 'paper' });
    check('settings cannot grant a map trial', loadSettings().map === 'mussoorie' && !game.career.isMapUnlocked('paper'));
    const next = game.career.nextMap();
    game.career.addXp(next.xpToGo);
    game.career.addCredits(next.crToGo);
    check('the first region purchase succeeds at the required level', next.id === 'paper' && game.career.buyMap('paper').ok);
    saveSettings({ map: 'paper' });
    check('a locked link preserves an owned map preference', new Game(null).settings.map === 'paper');
    globalThis.location.href = 'https://example.org/?map=paper&mode=sprint&t=125';
    saveSettings({ map: 'mussoorie' });
    check('a challenge on an owned map can still load it', new Game(null).settings.map === 'paper');
  } finally {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
    resetSaveStoreForTests();
  }
}

// ---- cloud + local progress
check('profileXp reads XP and flags unreadable saves', profileXp(JSON.stringify({ xp: 42 })) === 42 && profileXp('{broken') === -1);

// ---- ads
const platform = new CrazyGamesPlatform();
let requested = 0;
platform.initialized = true;
platform.sdk = { ad: { requestAd: async (_type, cb) => { requested++; cb.adFinished(); } } };
let finished = 0;
await platform.requestMidgameAd({ onFinish: () => finished++ });
check('no mid-game ad in the first minutes of a session', requested === 0 && finished === 1);
platform.sessionStart -= platform.firstAdDelay + 1000;
await platform.requestMidgameAd({ onFinish: () => finished++ });
check('ads resume after the delay', requested === 1 && finished === 2);
await platform.requestMidgameAd({ onFinish: () => finished++ });
check('and keep the 3-minute gap', requested === 1 && finished === 3);
const sdkData = memory();
platform.sdk.data = sdkData;
check('the data module is offered as cloud storage', platform.dataStorage === sdkData);
platform.initialized = false;
check('but not before the SDK is ready', platform.dataStorage === null);

// ---- clipping zones on the mountain roads: a closed 1 km road with two hairpins (one right, one left)
const n = 1000;
const curv = new Float32Array(n).fill(0.001);
for (let i = 200; i < 220; i += 1) curv[i] = 1 / 20;
for (let i = 600; i < 610; i += 1) curv[i] = -1 / 15;
const fakeRoad = {
  count: n, spacing: 1, length: n, closed: true, curvature: curv,
  px: Float32Array.from({ length: n }, (_, i) => i), pz: new Float32Array(n), py: new Float32Array(n),
  rx: new Float32Array(n), rz: new Float32Array(n).fill(1), bank: new Float32Array(n), halfWidth: new Float32Array(n).fill(4),
};
const apexes = findApexes(fakeRoad);
check('one zone per hairpin, gentle road ignored', apexes.length === 2, apexes.map((a) => a.index).join(','));
check('zones sit inside their hairpins', apexes[0].index >= 200 && apexes[0].index < 220 && apexes[1].index >= 600 && apexes[1].index < 610);
check('posts go on the outside of each turn', apexes[0].side === -1 && apexes[1].side === 1);
const clips = new ClipZones(fakeRoad);
const at = (x, z = 0) => ({ position: { x, y: 0, z }, speed: 60 });
const z0 = clips.zones[0];
const cross = (x, z, active = true) => {
  clips.check(at(x - 3, z), { active });
  return clips.check(at(x + 3, z), { active });
};
check('a centre drift earns the modest bonus once', cross(z0.x, 0)?.bonus === 50 && !cross(z0.x, 0));
check('driving through without drifting pays nothing', !cross(clips.zones[1].x, 0, false));
check('reversing after a short loop cannot farm the zone', !cross(z0.x, -3));
cross(z0.rearm.x, 0, false);
check('a new lap can earn precision credit', cross(z0.x, -3)?.bonus === 250);

// ---- traffic: layout, motion and near-miss judging
const openRoute = { closed: false, direction: 1, startS: 100, finishS: 2100, length: 2000 };
const trafficMaps = new Set(['mussoorie', 'alpine', 'tokyo', 'hollow']);
for (const map of Object.values(MAPS)) {
  const scene = new Group();
  const traffic = Traffic.forMap(map, scene);
  check(map.id + ' follows the road traffic map list',
    Boolean(traffic) === trafficMaps.has(map.id) && scene.children.length === Number(trafficMaps.has(map.id)));
}
const cars = spawnTraffic(openRoute, 2300, 'mussoorie:climb');
check('traffic is dense and fixed per event', cars.length === 15 && JSON.stringify(cars) === JSON.stringify(spawnTraffic(openRoute, 2300, 'mussoorie:climb')));
check('no traffic car starts on the grid', cars.every((c) => c.s0 - openRoute.startS >= 180));
const openRoad = { closed: false, length: 2300 };
const toward = cars.find((c) => c.oncoming);
const ahead = cars.find((c) => !c.oncoming);
check('both oncoming cars and cars to overtake', toward && ahead);
check('oncoming cars drive at the player, the others away', trafficPose(openRoad, openRoute, toward, 5).s < trafficPose(openRoad, openRoute, toward, 0).s
  && trafficPose(openRoad, openRoute, ahead, 5).s > trafficPose(openRoad, openRoute, ahead, 0).s);
check('each lane drives at one shared speed in range', cars.every((c) => c.speed >= 15 && c.speed <= 26) && new Set(cars.filter((c) => c.oncoming).map((c) => c.speed)).size === 1);
const late = trafficPose(openRoad, openRoute, cars[0], 1000);
check('a car that passes the start comes back from the far end', late.s >= 40 && late.s <= 2160);
check('side by side at speed with clear air is a near miss', judgePass(0, 3, 30) === 'nearMiss' && judgePass(1, -2.5, 25) === 'nearMiss');
check('too slow is not a near miss', judgePass(0, 3, 15) === null);
check('overlapping is a crash, far away is nothing', judgePass(0.5, 1, 30) === 'crash' && judgePass(0, 6, 30) === null && judgePass(8, 0.5, 30) === null);

// Bend-limited profile: deterministic, slows in a hairpin, and same-lane cars keep their headway.
{
  const n = 600; // 1 m samples, a hairpin (radius 12 m) around s 900-1000
  const curvature = Float32Array.from({ length: n * 4 }, (_, i) => (i >= 900 && i < 1000 ? 1 / 12 : 0));
  const road = { closed: false, length: n * 4, spacing: 1, curvature };
  const route = { closed: false, direction: 1, startS: 100, finishS: 2300 };
  const placed = spawnTraffic(route, road.length, 'mussoorie:climb', road);
  const again = spawnTraffic(route, road.length, 'mussoorie:climb', road);
  check('profiled traffic is deterministic', placed.length > 5 && placed.every((c, i) => trafficPose(road, route, c, 37.5).s === trafficPose(road, route, again[i], 37.5).s));
  const car = placed.find((c) => !c.oncoming);
  let bend = Infinity;
  let open = 0;
  for (let t = 0; t < 120; t += 0.5) {
    const a = trafficPose(road, route, car, t).s;
    const b = trafficPose(road, route, car, t + 0.5).s;
    const v = ((b - a + car.profile.span) % car.profile.span) / 0.5;
    if (a > 910 && a < 990) bend = Math.min(bend, v);
    else open = Math.max(open, v);
  }
  check('traffic slows in a hairpin', bend < 9 && open > car.speed - 1, `bend ${bend.toFixed(1)} open ${open.toFixed(1)}`);
  let minGap = Infinity;
  for (let t = 0; t < 400; t += 0.25) {
    for (const oncoming of [false, true]) {
      const lane = placed.filter((c) => c.oncoming === oncoming).map((c) => trafficPose(road, route, c, t).s).sort((x, y) => x - y);
      for (let i = 1; i < lane.length; i += 1) minGap = Math.min(minGap, lane[i] - lane[i - 1]);
    }
  }
  check('same-lane cars keep a minimum headway', minGap >= 25, `min gap ${minGap.toFixed(1)} m`);
}

// ---- speed traps on straight segments: placement, trigger once, and re-arm
{
  const m = 900;
  const sc = new Float32Array(m).fill(0);
  for (let i = 400; i < 460; i += 1) sc[i] = 1 / 25;
  const straightRoad = {
    count: m, spacing: 1, length: m, closed: false, curvature: sc, grade: new Float32Array(m),
    px: Float32Array.from({ length: m }, (_, i) => i), pz: new Float32Array(m), py: new Float32Array(m),
    rx: new Float32Array(m), rz: new Float32Array(m).fill(1), bank: new Float32Array(m), halfWidth: new Float32Array(m).fill(5),
  };
  const found = findSpeedTraps(straightRoad, { count: 2, gap: 200, prefix: 'test' });
  check('speed traps sit on straights, never in tight hairpins', found.length === 2 && found.every((t) => t.index < 380 || t.index > 500));
  const traps = new SpeedTraps(straightRoad, { count: 2, gap: 200, prefix: 'test' });
  const t0 = traps.traps[0];
  check('empty ClipZones does not fail on straight road', new ClipZones({ ...straightRoad, curvature: new Float32Array(m) }).mesh === null);
  check('speed trap fires once on crossing and re-arms after passing', traps.check({ position: { x: t0.x, z: 0 }, speedKmh: t0.targetKmh + 10 })?.speedKmh === t0.targetKmh + 10
    && traps.check({ position: { x: t0.x + 1, z: 0 }, speedKmh: t0.targetKmh + 10 }) === null
    && traps.check({ position: { x: t0.x + 45, z: 0 }, speedKmh: 90 }) === null
    && traps.check({ position: { x: t0.x, z: 0 }, speedKmh: 100 })?.speedKmh === 100);
}

// ---- merging two different saves keeps everything earned on either
const deviceA = JSON.stringify({ xp: 900, credits: 300, unlockedCars: ['thar'], medals: { 'mussoorie.sprint': 'silver' }, achievements: { 'first-finish': 1 }, upgrades: { hatch: { engine: 2, tires: 0 } }, mastery: { hatch: 400 }, rivals: { 'mus-bunty': 95 } });
const deviceB = JSON.stringify({ xp: 700, credits: 900, unlockedCars: ['tokyo'], medals: { 'mussoorie.sprint': 'gold', 'mussoorie.climb': 'bronze' }, achievements: { 'first-drift': 2 }, upgrades: { hatch: { engine: 1, tires: 3 } }, mastery: { hatch: 600 }, rivals: { 'mus-bunty': 99, 'mus-kavya': 60 } });
const merged = JSON.parse(mergeProfiles(deviceA, deviceB));
check('merge: higher-XP copy is the base (xp, credits)', merged.xp === 900 && merged.credits === 300);
check('merge: cars from both devices stay unlocked', merged.unlockedCars.includes('thar') && merged.unlockedCars.includes('tokyo'));
check('merge: best medal per event and medals from both', merged.medals['mussoorie.sprint'] === 'gold' && merged.medals['mussoorie.climb'] === 'bronze');
check('merge: achievements, upgrades, mastery and rival wins combine', merged.achievements['first-drift'] && merged.achievements['first-finish']
  && merged.upgrades.hatch.engine === 2 && merged.upgrades.hatch.tires === 3 && merged.mastery.hatch === 600
  && merged.rivals['mus-bunty'] === 95 && merged.rivals['mus-kavya'] === 60);
check('merge: an unreadable copy never wipes a good one', mergeProfiles('{broken', deviceA) === deviceA);

const recA = JSON.stringify({ sprint: { time: 112.4 }, 'mussoorie.drift': { score: 8500 } });
const recB = JSON.stringify({ sprint: { time: 109.1 }, 'tokyo.bay': { time: 210.5 }, 'mussoorie.drift': { score: 6200 } });
const mRec = JSON.parse(mergeRecords(recA, recB));
check('mergeRecords picks fastest times and highest drift scores across devices', mRec.sprint.time === 109.1 && mRec['mussoorie.drift'].score === 8500 && mRec['tokyo.bay'].time === 210.5);
check('mergeSettings prefers valid primary settings copy', JSON.parse(mergeSettings(JSON.stringify({ units: 'mph' }), JSON.stringify({ units: 'kmh', traffic: false }))).units === 'mph');
check('mergeLesson preserves completed status from either copy', JSON.parse(mergeLesson(JSON.stringify({ step: 1, runs: 2, done: false }), JSON.stringify({ step: 3, runs: 3, done: true }))).done === true);

// ---- CrazyGames rules: focus loss sends no gameplayStop; sound mutes when the ad starts, not when requested
{
  const { Game } = await import('../src/core/Game.js');
  const calls = [];
  const fake = {
    state: 'running', mode: { id: 'sprint' }, settings: { musicVolume: 0.59, drivingMusicVolume: 0 },
    platform: { gameplayStop: () => calls.push('stop'), gameplayStart: () => calls.push('start'), clearAllBanners() {} },
    input: { setTouchStaged() {}, setDrivingEnabled() {} },
    audio: { silence() {}, unlock() {}, setMusicVolume(value) { this.music = value; }, setAdMuted: (m) => calls.push(m ? 'mute' : 'unmute') },
    hud: { showPause() {}, showRace() {}, setAdBlocking() {} },
  };
  fake.setAdBlocking = Game.prototype.setAdBlocking;
  Game.prototype.pause.call(fake, { focusLoss: true });
  check('tab switch or blur pauses the game without a gameplayStop', fake.state === 'paused' && !calls.includes('stop'));
  fake.state = 'running';
  Game.prototype.pause.call(fake);
  check('a real pause (P, pause button) still sends gameplayStop', calls.includes('stop'));
  check('pause uses the saved menu music level even when driving music is off', fake.audio.music === 0.59);
  Game.prototype.resume.call(fake);
  check('resuming driving honors a saved zero', fake.audio.music === 0);
  fake.state = 'countdown';
  Game.prototype.pause.call(fake);
  Game.prototype.resume.call(fake);
  check('resuming the countdown keeps the menu music level until GO', fake.state === 'countdown' && fake.audio.music === 0.59);
  calls.length = 0; fake.state = 'menu'; fake.adBlocking = false;
  Game.prototype.setAdBlocking.call(fake, true);
  check('requesting an ad blocks the UI but does not mute yet', fake.adBlocking && !calls.includes('mute'));
  Game.prototype.onAdStarted.call(fake);
  check('the ad starting mutes the game', calls.includes('mute'));
  Game.prototype.setAdBlocking.call(fake, false);
  check('the ad ending unmutes it', calls.at(-1) === 'unmute');

  // Calling useCloudSave / applySettings before buildMapViews (no atmosphere/car built yet) must not throw.
  const { resetSaveStoreForTests } = await import('../src/platform/saveStore.js');
  resetSaveStoreForTests({ cloudOnly: true });
  const cloudStore = memory({
    'slop-drift-settings-v2': JSON.stringify({ units: 'mph', timeOfDay: 'sunset', quality: 'Medium' }),
  });
  const bootFake = {
    disposed: false,
    _cloudAttached: false,
    state: 'loading',
    map: { id: 'mussoorie' },
    settings: { map: 'mussoorie', quality: 'Auto', timeOfDay: 'day', units: 'kmh' },
    autoQuality: 'High',
    platform: { dataStorage: cloudStore },
    lesson: { reload() {} },
    career: {
      profile: { xp: 0, stats: {} },
      run: null,
      save() {},
      load() {},
      progressionUnlockedIds: () => [],
    },
    hud: { setRecords() {}, setSettings(s) { this.lastSettings = s; }, syncGarageLightsButton() {} },
    meta: { refreshProfile() {}, refreshAll() {}, applyLook() {} },
    applyQuality: Game.prototype.applyQuality,
    usesDynamicResolution: Game.prototype.usesDynamicResolution,
    applyPixelRatio: Game.prototype.applyPixelRatio,
    setLiveBloom() {},
    applySettings: Game.prototype.applySettings,
    onResize: Game.prototype.onResize,
  };
  let bootErr = null;
  try {
    Game.prototype.useCloudSave.call(bootFake);
  } catch (err) {
    bootErr = err;
  } finally {
    resetSaveStoreForTests();
  }
  check('useCloudSave applies synced settings safely before atmosphere/car are built', !bootErr && bootFake.settings.units === 'mph' && bootFake.settings.timeOfDay === 'sunset', bootErr?.message || '');

  // A saved hour belongs to the other maps. Bloodmoon Crimson opens at dusk on every visit, with the look switch still live.
  const { loadSettings } = await import('../src/config.js');
  const visit = Object.assign(Object.create(Game.prototype), {
    settings: { map: 'pixel', timeOfDay: 'night' },
    hud: { setModes() {}, toast() {} },
    atmosphere: { setTimeOfDay(name) { this.timeOfDay = name; } },
    applyQuality() {}, onResize() {}, switchMap() {},
  });
  resetSaveStoreForTests({ cloudOnly: true });
  try {
    await visit.loadWorld('pixel', () => {});
    visit.applySettings(visit.settings, { save: false });
    check('Bloodmoon Crimson starts at Dusk despite a saved Night setting', visit.atmosphere.timeOfDay === 'sunset');
    visit.cyclePaperTimeOfDay();
    visit.cyclePaperTimeOfDay();
    visit.applySettings({ ...visit.settings, muted: true });
    check('a manual Day selection stays active in Bloodmoon Crimson', visit.atmosphere.timeOfDay === 'day');
    check('Bloodmoon Crimson keeps the shared hour out of its look switch', loadSettings().timeOfDay === 'night');
    visit.applySettings({ ...visit.settings, map: 'paper' });
    check('leaving Bloodmoon Crimson restores the previous hour', visit.settings.timeOfDay === 'night');
  } finally {
    resetSaveStoreForTests();
  }
}


// ---- CrazyGames save: the SDK data module only, batched writes, old local saves moved in and deleted
{
  const { saveStore, attachCloudSave, setRacing, flushSaves, reloadCloudSave, resetSaveStoreForTests, saveFlushCount, RACE_FLUSH_MS } = await import('../src/platform/saveStore.js');
  const realNow = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  const writes = [];
  const sdk = { data: {}, getItem(k) { return k in this.data ? this.data[k] : null; }, setItem(k, v) { writes.push(k); this.data[k] = String(v); }, removeItem(k) { writes.push(k); delete this.data[k]; } };
  const local = {
    data: { 'slop-drift-profile-v1': JSON.stringify({ xp: 500, unlockedCars: ['gt'] }), 'slop-drift-local-board-v1': '{}', 'other-site': 'x' },
    get length() { return Object.keys(this.data).length; },
    key(i) { return Object.keys(this.data)[i] ?? null; },
    getItem(k) { return this.data[k] ?? null; },
    setItem(k, v) { this.data[k] = String(v); },
    removeItem(k) { delete this.data[k]; },
  };
  globalThis.localStorage = local;
  sdk.data['slop-drift-profile-v1'] = JSON.stringify({ xp: 100, unlockedCars: ['rally'] });
  resetSaveStoreForTests({ cloudOnly: true });
  saveStore.setItem('slop-drift-settings-v2', '{"units":"mph"}');
  check('nothing reaches localStorage on CrazyGames', !('slop-drift-settings-v2' in local.data));
  attachCloudSave(sdk);
  const migrated = JSON.parse(sdk.data['slop-drift-profile-v1']);
  check('an old local career is merged into the account save', migrated.xp === 500 && migrated.unlockedCars.includes('rally') && migrated.unlockedCars.includes('gt'));
  check('and the game’s local save files are deleted', !Object.keys(local.data).some((k) => k.startsWith('slop')) && local.data['other-site'] === 'x');
  check('the offline leaderboard is not copied into the account', !('slop-drift-local-board-v1' in sdk.data));
  check('settings written before the SDK was ready are uploaded', sdk.data['slop-drift-settings-v2'] === '{"units":"mph"}');
  writes.length = 0;
  setRacing(true);
  const raceStart = saveFlushCount();
  for (let t = 0; t < 120; t += 1) { clock += 1000; saveStore.setItem('slop-drift-profile-v1', JSON.stringify({ xp: 500 + t })); }
  // Timers don't run in this loop; flushes due are what the 30 s throttle would allow: none until the timer fires.
  check('during a race, writes wait for the 30 s batch', saveFlushCount() === raceStart && writes.length === 0);
  check('the race batch interval is 30 s', RACE_FLUSH_MS === 30000);
  setRacing(false);
  check('the race end writes once', writes.length === 1 && JSON.parse(sdk.data['slop-drift-profile-v1']).xp === 619);
  saveStore.setItem('slop-drift-records-v1', JSON.stringify({ sprint: { time: 80 } }));
  sdk.data['slop-drift-records-v1'] = JSON.stringify({ sprint: { time: 70 }, climb: { time: 50 } }); // a login swaps the account
  reloadCloudSave();
  const recs = JSON.parse(saveStore.getItem('slop-drift-records-v1'));
  check('a login merges this session’s records into the account’s', recs.sprint.time === 70 && recs.climb.time === 50);
  flushSaves();
  delete globalThis.localStorage;
  Date.now = realNow;
  resetSaveStoreForTests();
}

// ---- CrazyGames names: account username when logged in, a fixed guest name otherwise, never edited
{
  const { accountDisplayName } = await import('../src/meta/Career.js');
  const c = new Career({ storage: memory(), mapId: 'mussoorie' });
  c.useAccountName(null);
  const guest = c.profile.name;
  check('a guest gets a random guest name', /^Guest \d{4}$/.test(guest) && !c.needsName);
  c.useAccountName('cool.racer_99');
  check('a logged-in player is shown with their CrazyGames username', c.profile.name === 'cool_racer_99');
  c.useAccountName(null);
  check('logging out reverts to the same guest name', c.profile.name === guest);
  check('long usernames fit the 16-character name', accountDisplayName('averyveryverylongname_1') === 'averyveryverylon');
}


// ---- CrazyGames account name survives a reload even when the plain name filter would reject it
{
  const store = memory();
  const c = new Career({ storage: store, mapId: 'mussoorie' });
  c.useAccountName('xX_Drifter_Xx');
  const again = new Career({ storage: store, mapId: 'mussoorie' });
  check('the CrazyGames username is kept on reload', again.profile.name === c.profile.name && again.profile.accountName === true, again.profile.name);
}

// ---- 1 MB limit, write order, account switch and safe migration
{
  const { saveStore, attachCloudSave, flushSaves, onSaveFull, suspendForAccountChange, resetSaveStoreForTests } = await import('../src/platform/saveStore.js');
  resetSaveStoreForTests({ cloudOnly: true });
  let room = 2;
  const order = [];
  const sdk = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) {
    if (k !== 'slop-drift-probe' && !(k in this.data) && room <= 0) throw new Error('dataLimitExcedeed');
    if (!(k in this.data)) room -= 1;
    order.push(k); this.data[k] = v;
  }, removeItem(k) { if (k in this.data) { delete this.data[k]; room += 1; } } };
  attachCloudSave(sdk);
  saveStore.setItem('slop-drift-ghost-v1:a', 'g');
  saveStore.setItem('slop-drift-profile-v1', JSON.stringify({ xp: 5 }));
  saveStore.setItem('slop-drift-records-v1', '{}');
  let freed = 0;
  onSaveFull(() => { freed += 1; room += 1; return true; });
  flushSaves();
  check('the career is written first in a batch', order[0] === 'slop-drift-profile-v1', order.join());
  check('a full save frees room and the pending write lands', freed === 1 && sdk.data['slop-drift-records-v1'] === '{}' && sdk.data['slop-drift-ghost-v1:a'] === 'g');
  onSaveFull(null);
  suspendForAccountChange();
  saveStore.setItem('slop-drift-profile-v1', JSON.stringify({ xp: 999 }));
  flushSaves();
  check('after a logout nothing more is written to the old account', JSON.parse(sdk.data['slop-drift-profile-v1']).xp === 5);
  resetSaveStoreForTests({ cloudOnly: true });

  const local = { data: { 'slop-drift-profile-v1': JSON.stringify({ xp: 70 }), 'slop-drift-local-board': '[]' },
    get length() { return Object.keys(this.data).length; }, key(i) { return Object.keys(this.data)[i] ?? null; },
    getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; }, removeItem(k) { delete this.data[k]; } };
  globalThis.localStorage = local;
  const disabled = { getItem: () => null, setItem: () => { throw new Error('dataModuleDisabled'); } };
  attachCloudSave(disabled);
  check('a disabled data module never costs the old local save', local.data['slop-drift-profile-v1'] != null);
  resetSaveStoreForTests({ cloudOnly: true });
  const good = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; }, removeItem(k) { delete this.data[k]; } };
  attachCloudSave(good);
  check('a working data module takes the old save and the local copy is deleted', JSON.parse(good.data['slop-drift-profile-v1']).xp === 70 && !local.length);
  check('the offline leaderboard is not copied into the account', !('slop-drift-local-board' in good.data));
  delete globalThis.localStorage;
  resetSaveStoreForTests();
}

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
