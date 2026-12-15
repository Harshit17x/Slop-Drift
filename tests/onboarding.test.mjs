// Tests for the first-five-minutes pieces: challenge links (src/game/challenge.js) and the drift lesson
// (src/game/driftLesson.js). Run: node tests/onboarding.test.mjs   (exit code 1 on failure)

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}
globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();

const { parseChallenge, challengeParams, challengeUrl, compareChallenge, storeChallenge, storedChallenge, takeChallenge } = await import('../src/game/challenge.js');
const { DriftLesson, LESSON_STEPS, LESSON_MAX_RUNS } = await import('../src/game/driftLesson.js');

let passes = 0;
let failures = 0;
function check(name, condition, detail = '') {
  if (condition) { passes += 1; console.log(`  ok   ${name}`); }
  else { failures += 1; console.log(` FAIL  ${name}${detail ? `  (${detail})` : ''}`); }
}
const from = (query) => { const p = new URLSearchParams(query); return (key) => p.get(key); };

// --- challenge links
const sprint = parseChallenge(from('map=mussoorie&mode=sprint&t=149.754&by=Asha'));
check('time challenge parses', sprint && sprint.map === 'mussoorie' && sprint.mode === 'sprint' && sprint.time === 149.75 && sprint.score === null && sprint.by === 'Asha', JSON.stringify(sprint));
const drift = parseChallenge(from('map=alpine&mode=drift&s=2753.4'));
check('score challenge parses, no name is null', drift && drift.score === 2753 && drift.time === null && drift.by === null, JSON.stringify(drift));
check('unknown map is refused', parseChallenge(from('map=narnia&mode=sprint&t=10')) === null);
check('prototype keys are not maps', parseChallenge(from('map=__proto__&mode=sprint')) === null && parseChallenge(from('map=constructor&mode=sprint')) === null);
check('junk mode is refused', parseChallenge(from('map=mussoorie&mode=<script>')) === null && parseChallenge(from('map=mussoorie')) === null);
check('silly targets are dropped, the event still stands', (() => {
  const c = parseChallenge(from('map=mussoorie&mode=sprint&t=-5&s=1e12'));
  return c && c.time === null && c.score === null;
})());
check('a hostile name is cleaned', (() => {
  const c = parseChallenge(from(`map=mussoorie&mode=sprint&t=90&by=${encodeURIComponent('<img src=x onerror=1>')}`));
  return c && (c.by === null || /^[\w -]+$/.test(c.by));
})());
check('link round-trips a time', (() => {
  const url = challengeUrl('https://www.slopdrift.xyz/', { mapId: 'tokyo', modeId: 'circuit', time: 61.2, name: 'Ravi K' });
  const back = parseChallenge(from(new URL(url).search));
  return url.startsWith('https://www.slopdrift.xyz/?') && back.map === 'tokyo' && back.mode === 'circuit' && back.time === 61.2 && back.by === 'Ravi K';
})());
check('score link carries s, not t, and no name when none', (() => {
  const params = challengeParams({ mapId: 'mussoorie', modeId: 'drift', time: null, score: 2753 });
  return params.s === '2753' && !('t' in params) && !('by' in params);
})());
check('beat a time challenge', compareChallenge(sprint, { mapId: 'mussoorie', modeId: 'sprint', time: 149.2 })?.beat === true);
check('miss a time challenge, with the gap', (() => { const v = compareChallenge(sprint, { mapId: 'mussoorie', modeId: 'sprint', time: 151 }); return v && !v.beat && Math.abs(v.gap - 1.25) < 1e-9; })());
check('beat a score challenge', compareChallenge(drift, { mapId: 'alpine', modeId: 'drift', score: 3000 })?.beat === true);
check('another event is not compared', compareChallenge(sprint, { mapId: 'mussoorie', modeId: 'drift', time: 1 }) === null && compareChallenge(sprint, { mapId: 'alpine', modeId: 'sprint', time: 1 }) === null);
check('stored challenge survives a reload and clears', (() => {
  storeChallenge(sprint);
  const kept = storedChallenge();
  storeChallenge(null);
  return kept && kept.time === 149.75 && kept.by === 'Asha' && storedChallenge() === null;
})());
check('takeChallenge reads the address bar, stores it and cleans the URL', (() => {
  let replaced = null;
  globalThis.location = { href: 'https://www.slopdrift.xyz/?map=mussoorie&mode=sprint&t=88&by=Mo&party=ABCDE#x' };
  globalThis.history = { state: null, replaceState: (_s, _t, url) => { replaced = url; } };
  const taken = takeChallenge();
  const ok = taken?.time === 88 && storedChallenge()?.by === 'Mo' && replaced === '/?party=ABCDE#x';
  delete globalThis.location;
  delete globalThis.history;
  storeChallenge(null);
  return ok;
})());
check('takeChallenge prefers CrazyGames invite params', (() => {
  const platform = { getInviteParam: (key) => ({ map: 'fujimi', mode: 'drift', s: '900' })[key] ?? null };
  const taken = takeChallenge(platform);
  storeChallenge(null);
  return taken?.map === 'fujimi' && taken.score === 900;
})());

// --- drift lesson
{
  const store = memoryStorage();
  const lesson = new DriftLesson(store);
  check('a new player gets the lesson', lesson.startRun() === true && lesson.step === 0);
  check('nothing ticks while standing still', lesson.update({ speedKmh: 10 }, { active: false }) === null);
  check('step 1: build speed', lesson.update({ speedKmh: 60 }, {})?.step === 0 && lesson.step === 1);
  check('step 2: kick the back out', lesson.update({ speedKmh: 60 }, { active: true })?.step === 1 && lesson.step === 2);
  check('a wipeout does not count as banking', lesson.update({}, { event: 'wipeout', lastDriftScore: 0 }) === null);
  const road = { speedKmh: 161, onRoad: true, forward: true, straight: true, dt: .1 };
  const bank = { event: 'drift_end', lastDriftScore: 340 };
  check('wipeout cleared slide credit', lesson.step === 1);
  lesson.update(road, { active: true });
  lesson.update(road, bank);
  lesson.update({ ...road, offRoad: true, boosting: true }, {});
  check('a late slide into the field cannot complete the lesson', lesson.step === 1 && !lesson.done);
  lesson.update(road, { active: true });
  lesson.update(road, bank);
  lesson.update(road, {});
  check('step 3 requires time to recover', lesson.update({ ...road, boosting: true }, {})?.step === 2 && !lesson.done);
  check('early boost must be released', !lesson.update({ ...road, boosting: true }, {}));
  check('step 4 waits for the nitro to be fired', lesson.update(road, {}) === null);
  const last = lesson.update({ ...road, boosting: true }, {});
  check('step 4: fire the nitro, and the lesson is done', last?.step === 3 && last.done === true && lesson.done);
  const again = new DriftLesson(store);
  check('done is remembered across sessions', again.done && again.startRun() === false);
}
{
  const store = memoryStorage();
  const lesson = new DriftLesson(store);
  lesson.startRun();
  lesson.update({ speedKmh: 80 }, {});
  const resumed = new DriftLesson(store);
  check('progress resumes on the next run', resumed.step === 1 && resumed.startRun() === true);
  for (let i = 0; i < LESSON_MAX_RUNS; i += 1) resumed.startRun();
  check(`it stops nagging after ${LESSON_MAX_RUNS} runs`, resumed.done && resumed.startRun() === false);
}
check('players with finished races before the lesson skip it', new DriftLesson(memoryStorage(), { experienced: true }).startRun() === false);
check('four steps, each with keyboard and touch copy', LESSON_STEPS.length === 4 && LESSON_STEPS.every((s) => s.keys && s.touch));
{
  const lesson = new DriftLesson(memoryStorage());
  lesson.startRun();
  lesson.update({ speedKmh: 60 }, {});
  lesson.update({}, { active: true });
  const road = { speedKmh: 80, onRoad: true, forward: true, straight: true, dt: .1, noKit: true };
  lesson.update(road, { event: 'drift_end', lastDriftScore: 200 });
  lesson.update(road, {});
  lesson.update(road, {});
  check('no N2O kit: the clean exit succeeds without boost', lesson.update(road, {})?.done === true);
}
const { COACH_SCENES, COACH_TITLES } = await import('../src/ui/coachScenes.js');
check('every Drift School step has an animated scene and a title', COACH_SCENES.length === LESSON_STEPS.length && COACH_TITLES.length === LESSON_STEPS.length && COACH_SCENES.every((svg) => svg.startsWith('<svg') && svg.includes('<animate')));
check('Drift School step 3 holds throttle and corner steering (never opposite lock D/▶ on a left corner)',
  COACH_SCENES[2].includes('>W<') && COACH_SCENES[2].includes('>A<') && COACH_SCENES[2].includes('>◀<')
  && !COACH_SCENES[2].includes('>D<') && !COACH_SCENES[2].includes('>▶<'));
check('storage blocked: the lesson still works for the session', (() => {
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  const lesson = new DriftLesson(broken);
  return lesson.startRun() && lesson.update({ speedKmh: 99 }, {})?.step === 0;
})());

// A road cue must not dismiss the illustrated lesson after GO.
{
  const { Hud } = await import('../src/ui/Hud.js');
  const classes = new Set(), cue = {};
  const classList = {
    toggle(key, on) { if (on) classes.add(key); else classes.delete(key); },
    remove(key) { classes.delete(key); },
    add(key) { classes.add(key); },
  };
  const hud = Object.assign(Object.create(Hud.prototype), {
    raceEl: { classList }, q: selector => selector === '.sdh-driving-cue' ? cue : { classList },
    syncCoachScenes() {},
  });
  hud.showHowTo(true);
  hud.drivingCue('S · Brake for RIGHT');
  check('a turn reminder keeps the Drift School card on screen', hud.howToOn && classes.has('is-on') && classes.has('is-coaching'));
  hud.drivingCue('');
  check('clearing the reminder leaves the illustrated step visible', classes.has('is-on') && !classes.has('is-coaching'));
  hud.showHowTo(false);
  hud.drivingCue('Practice');
  check('a practice prompt works without Drift School', !classes.has('is-on') && classes.has('is-coaching'));
}

// --- title intent (Game.titleIntent): challenge, first race, daily, next event, free roam
{
  const { Game } = await import('../src/core/Game.js');
  const intent = (over) => Game.prototype.titleIntent.call({
    challenge: null,
    map: { id: 'mussoorie', label: 'Mussoorie' },
    modes: [{ id: 'sprint', label: 'Mountain Loop' }, { id: 'drift', label: 'Drift Session' }, { id: 'climb', label: 'Summit Climb' }],
    challengeTarget: () => '2:05.80',
    career: {
      profile: { stats: { finishes: 4 }, medals: {} },
      daily: () => ({ done: false, modeId: 'drift', text: 'Drift Session: score 2,000', xp: 220, streak: 3 }),
      nextEvent: () => 'climb',
      nextMedal: () => ({ text: 'Bronze 1:21.0' }),
      trackKey: (id) => `mussoorie.${id}`,
    },
    ...over,
  });
  check('a friend’s challenge wins', intent({ challenge: { mode: 'sprint', by: 'Asha', time: 125.8 } }).id === 'challenge');
  check('a new player gets the first race', intent({ career: { profile: { stats: { finishes: 0 }, medals: {} }, daily: () => null } }).id === 'first');
  const daily = intent({});
  check('a returning player with an open daily gets it, with the streak', daily.id === 'daily' && daily.modeId === 'drift' && daily.hint.startsWith('Day 4 streak') && daily.hint.includes('+220 XP'), JSON.stringify(daily));
  const chips = intent({ career: { profile: { stats: { finishes: 4 }, medals: {} }, daily: () => ({ done: false, modeId: 'climb', modeLabel: 'Summit Climb', text: 'long text', kind: 'time', target: 60.3, clean: true, timeOfDay: 'sunset', xp: 200, streak: 0 }), nextEvent: () => null, nextMedal: () => null, trackKey: (id) => id } });
  check('the daily card gets a short title, goal chips and the reward instead of a sentence', chips.title === 'SUMMIT CLIMB' && chips.goals.join('|') === 'UNDER 1:00.3|NO RESETS|DUSK' && chips.reward === '+200 XP' && chips.streak === 1, JSON.stringify(chips));
  const next = intent({ career: { profile: { stats: { finishes: 4 }, medals: {} }, daily: () => ({ done: true }), nextEvent: () => 'climb', nextMedal: () => ({ text: 'Bronze 1:21.0' }), trackKey: (id) => `mussoorie.${id}` } });
  check('daily done: the next unmedalled event', next.id === 'next' && next.modeId === 'climb' && next.hint === 'Summit Climb · Bronze 1:21.0 for your first medal', JSON.stringify(next));
  const roam = intent({ career: { profile: { stats: { finishes: 4 }, medals: { 'mussoorie.climb': 'gold' } }, daily: () => ({ done: true }), nextEvent: () => 'climb', nextMedal: () => null, trackKey: (id) => `mussoorie.${id}` } });
  check('everything medalled and daily done: free roam', roam.id === 'roam', JSON.stringify(roam));
  const otherMap = intent({ career: { profile: { stats: { finishes: 4 }, medals: {} }, daily: () => ({ done: false, modeId: 'peak', text: 'x', xp: 1, streak: 0 }), nextEvent: () => null, nextMedal: () => null, trackKey: (id) => id } });
  check('a daily this map cannot run is skipped', otherMap.id === 'roam', JSON.stringify(otherMap));
}

// --- CrazyGames ad rules and username (src/platform/CrazyGames.js)
{
  const { CrazyGamesPlatform } = await import('../src/platform/CrazyGames.js');
  const make = () => {
    const p = new CrazyGamesPlatform();
    const calls = [];
    p.initialized = true;
    p.sessionStart = 0; // past the first-ad delay
    p.sdk = { ad: { requestAd: async (type, cb) => { calls.push(type); cb.adStarted?.(); cb.adFinished?.(); } }, user: { isUserAccountAvailable: true, getUser: async () => ({ username: 'pahadi.racer_99' }) } };
    return { p, calls };
  };
  {
    const { p, calls } = make();
    let finished = 0;
    for (let i = 0; i < 10; i += 1) { p.lastAdTime = 0; await p.requestMidgameAd({ onFinish: () => { finished += 1; } }); }
    check('at most 8 interstitials a session', calls.length === 8 && finished === 10, `${calls.length} ads, ${finished} continues`);
  }
  {
    const { p } = make();
    let before = 0;
    let cleared = 0;
    p.sdk.banner = { clearAllBanners: () => { cleared += 1; } };
    await p.requestMidgameAd({ onBeforeRequest: () => { before += 1; } });
    check('onBeforeRequest and clearAllBanners run before ad dispatch', before === 1 && cleared === 1 && !p.adActive);
  }
  {
    const prevWindow = globalThis.window;
    let authCb = null;
    globalThis.window = {
      CrazyGames: {
        SDK: {
          environment: 'crazygames',
          init: async () => {},
          user: {
            isUserAccountAvailable: true,
            getUser: async () => ({ username: 'cg_driver', profilePictureUrl: 'https://img.example/u.png' }),
            addAuthListener: (cb) => { authCb = cb; },
            showAuthPrompt: async () => ({ username: 'cg_login', profilePictureUrl: 'https://img.example/login.png' }),
          },
        },
      },
    };
    const p = new CrazyGamesPlatform();
    const seenAuth = [];
    p.addAuthListener((u) => seenAuth.push(u));
    await p.init();
    const details = await p.getUserDetails();
    authCb?.({ username: 'cg_mid_login', profilePictureUrl: 'https://img.example/mid.png' });
    const prompted = await p.showAuthPrompt();
    check('SDK user details, auth listener and showAuthPrompt work cleanly',
      details?.username === 'cg_driver' && details?.profilePictureUrl === 'https://img.example/u.png'
      && seenAuth.length === 2 && seenAuth[0].username === 'cg_mid_login' && prompted?.username === 'cg_login');
    globalThis.window.CrazyGames.SDK.environment = 'disabled';
    const disabledPlatform = new CrazyGamesPlatform();
    await disabledPlatform.init();
    check('disabled SDK environment isolates safely', !disabledPlatform.initialized && disabledPlatform.adsBlocked && !disabledPlatform.rewardedAvailable);

    // SDK v3 async isUserAccountAvailable() and game.isInstantMultiplayer handling
    let asyncAuthCalls = 0;
    globalThis.window.CrazyGames.SDK = {
      environment: 'crazygames',
      init: async () => {},
      game: { isInstantMultiplayer: true },
      user: {
        isUserAccountAvailable: async () => false,
        addAuthListener: () => { asyncAuthCalls += 1; },
      },
    };
    const noAccountPlatform = new CrazyGamesPlatform();
    await noAccountPlatform.init();
    noAccountPlatform.addAuthListener(() => {});
    check('async isUserAccountAvailable() returning false disables account actions and reads isInstantMultiplayer',
      noAccountPlatform.userAvailable === false && asyncAuthCalls === 0 && noAccountPlatform.isInstantMultiplayer === true);

    globalThis.window.CrazyGames.SDK.user.isUserAccountAvailable = async () => true;
    const yesAccountPlatform = new CrazyGamesPlatform();
    await yesAccountPlatform.init();
    yesAccountPlatform.addAuthListener(() => {});
    check('async isUserAccountAvailable() returning true enables auth listener',
      yesAccountPlatform.userAvailable === true && asyncAuthCalls === 1);

    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
  {
    const { p, calls } = make();
    p.suppressNextAd();
    await p.requestMidgameAd({});
    p.lastAdTime = 0;
    await p.requestMidgameAd({});
    check('no interstitial right after a record, the one after that is fine', calls.length === 1);
  }
  {
    const { p } = make();
    check('rewarded ads offered when nothing blocks them', p.rewardedAvailable === true);
    p.adsBlocked = true;
    let unavailable = null;
    let finished = false;
    await p.requestRewardedAd({ onUnavailable: (code) => { unavailable = code; }, onFinish: () => { finished = true; } });
    check('with an ad blocker the rewarded ad reports why instead of failing silently', p.rewardedAvailable === false && unavailable === 'unavailable' && finished);
  }
  {
    const { p, calls } = make();
    p.lastAdTime = 0;
    let rewarded = 0;
    await p.requestRewardedAd({ onReward: () => { rewarded += 1; } });
    await p.requestMidgameAd({});
    check('rewarded ad updates cooldown so midgame never fires immediately after', rewarded === 1 && calls.length === 1 && p.lastAdTime > 0);
  }
  {
    const { p } = make();
    check('the logged-in CrazyGames username is read', (await p.username()) === 'pahadi.racer_99');
    p.sdk.user.getUser = async () => null;
    check('logged out: no username', (await p.username()) === null);
    p.initialized = false;
    check('off CrazyGames: no username', (await p.username()) === null);
  }
}

// --- daily modifiers (Career.daily) and the banner refresh rule
{
  const { Career } = await import('../src/meta/Career.js');
  const day = (mapId, date) => new Career({ storage: memoryStorage(), now: () => new Date(`${date}T12:00:00Z`), mapId }).daily();
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
  const hills = dates.map((d) => day('mussoorie', d));
  check('Mussoorie dailies get dawn, sunset or night modifiers on some days', hills.some((d) => ['dawn', 'sunset', 'night'].includes(d.timeOfDay)));
  check('a modifier is part of the challenge text', hills.every((d) => !d.timeOfDay || / at (dawn|sunset|night)$/.test(d.text)), hills.map((d) => d.text).join(' | '));
  check('the same day gives everyone the same daily', JSON.stringify(day('mussoorie', '2026-12-03')) === JSON.stringify(day('mussoorie', '2026-12-03')));
  const fujimi = dates.map((d) => day('fujimi', d));
  check('fixed-sky maps get no time-of-day modifier', fujimi.every((d) => d.timeOfDay === null || d.text.endsWith('at night')), fujimi.map((d) => d.timeOfDay).join());
  check('only valid time-of-day settings are used', hills.every((d) => d.timeOfDay === null || ['dawn', 'sunset', 'night'].includes(d.timeOfDay)));
}
{
  const { CrazyGamesPlatform } = await import('../src/platform/CrazyGames.js');
  const p = new CrazyGamesPlatform();
  const asked = [];
  const cleared = [];
  p.initialized = true;
  p.sdk = { banner: { requestResponsiveBanner: async (id) => { asked.push(id); }, clearBanner: (id) => cleared.push(id) } };
  p.showBanner('slot');
  p.hideBanner('slot');
  p.showBanner('slot');
  check('a banner shows, clears, and a quick re-show waits out the 20 s refresh limit', asked.length === 1 && cleared.length === 1 && Boolean(p.bannerTimer));
  p.hideBanner('slot');
  check('hiding cancels the pending re-show', p.bannerWanted === null);
}
{
  // CrazyGames QA: "don't show the banner outline if there's no banner rendered". The slot is only opened
  // (is-live) for a request and is collapsed again when no banner comes.
  const { CrazyGamesPlatform } = await import('../src/platform/CrazyGames.js');
  const slot = (id) => ({ id, classes: new Set(), classList: { toggle(c, on) { on ? slot.map[id].classes.add(c) : slot.map[id].classes.delete(c); } } });
  slot.map = { a: slot('a'), b: slot('b') };
  const hadDocument = 'document' in globalThis;
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: (id) => slot.map[id] || null, querySelectorAll: () => Object.values(slot.map) };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    const p = new CrazyGamesPlatform();
    p.initialized = true;
    p.sdk = { banner: { requestResponsiveBanner: async () => { throw Object.assign(new Error('unfilled'), { code: 'unfilled' }); }, clearBanner() {}, clearAllBanners() {} } };
    p.showBanner('a');
    check('a requested slot opens before the SDK fills it', slot.map.a.classes.has('is-live'));
    await tick(); await tick();
    check('an unfilled banner collapses its slot (no empty outline)', !slot.map.a.classes.has('is-live'));
    const q = new CrazyGamesPlatform();
    q.initialized = true;
    q.sdk = { banner: { requestResponsiveBanner: async () => {}, clearBanner() {}, clearAllBanners() {} } };
    q.showBanner('b');
    await tick(); await tick();
    check('a rendered banner keeps its slot open', slot.map.b.classes.has('is-live'));
    q.hideBanner('b');
    check('hiding a banner collapses its slot', !slot.map.b.classes.has('is-live'));
    q.showBanner('a');
    slot.map.a.classes.add('is-live');
    q.clearAllBanners();
    check('clearing all banners collapses every slot', Object.values(slot.map).every((s) => !s.classes.has('is-live')));
    const off = new CrazyGamesPlatform();
    off.showBanner('a');
    check('no SDK (standalone build): the slot never opens', !slot.map.a.classes.has('is-live'));
  } finally {
    if (hadDocument) globalThis.document = oldDocument; else delete globalThis.document;
  }
}

// --- replay camera direction (src/game/replayDirector.js)
{
  const { planShots, shotAt, shotCamera, headingOf, SHOT_KINDS } = await import('../src/game/replayDirector.js');
  for (const duration of [9, 47.3, 125.8]) {
    const shots = planShots(duration, 7);
    const covered = shots.every((s, i) => (i === 0 ? s.start === 0 : Math.abs(s.start - shots[i - 1].end) < 1e-9)) && Math.abs(shots.at(-1).end - duration) < 1e-9;
    check(`shots cover a ${duration} s replay with no gaps`, covered, JSON.stringify(shots));
    check(`a ${duration} s replay opens on the chase cam and never repeats a shot back to back`, shots[0].kind === 'chase' && shots.every((s, i) => i === 0 || s.kind !== shots[i - 1].kind));
    check(`no sliver shots in a ${duration} s replay`, shots.every((s) => s.end - s.start >= 3.5 - 1e-9 || shots.length === 1));
  }
  check('the same ghost always cuts the same way', JSON.stringify(planShots(60, 3)) === JSON.stringify(planShots(60, 3)));
  check('a long replay uses more than one angle', new Set(planShots(120, 11).map((s) => s.kind)).size >= 3);
  check('all shot kinds are known', planShots(200, 5).every((s) => SHOT_KINDS.includes(s.kind)));
  check('shotAt finds the shot playing, and clamps past the end', (() => { const sh = planShots(30, 2); return shotAt(sh, 0) === sh[0] && shotAt(sh, 999) === sh.at(-1); })());
  const { lapWindow } = await import('../src/game/replayDirector.js');
  check('a one-lap run replays whole', JSON.stringify(lapWindow([125.8], 125.9)) === JSON.stringify({ start: 0, end: 125.9 }));
  check('no lap times: the whole run', JSON.stringify(lapWindow(undefined, 60)) === JSON.stringify({ start: 0, end: 60 }));
  check('a two-lap run replays its faster lap', (() => { const w = lapWindow([126.4, 121.2], 247.7); return Math.abs(w.start - 126.4) < 1e-9 && Math.abs(w.end - 247.6) < 1e-9; })(), JSON.stringify(lapWindow([126.4, 121.2], 247.7)));
  check('when the first lap is best, it starts at zero', JSON.stringify(lapWindow([60, 64, 66], 190)) === JSON.stringify({ start: 0, end: 60 }));
  check('lap times longer than the recording fall back to the whole run', JSON.stringify(lapWindow([50, 40], 30)) === JSON.stringify({ start: 0, end: 30 }));
  check('nothing to replay without a recording', lapWindow([60], 0) === null);
  const identity = { x: 0, y: 0, z: 0, w: 1 };
  const h = headingOf(identity);
  check('an unrotated car faces -Z', Math.abs(h.x) < 1e-9 && Math.abs(h.z + 1) < 1e-9);
  // A car driving down -Z at 20 m/s.
  const poseAt = (t) => ({ position: { x: 0, y: 5, z: -20 * t }, quaternion: identity });
  const chase = shotCamera({ kind: 'chase', start: 0 }, poseAt, 2);
  check('the chase cam sits behind and above the car, looking ahead of it', chase.eye.z > -40 && chase.eye.y > 5 && chase.target.z < -40, JSON.stringify(chase));
  const side = shotCamera({ kind: 'trackside', start: 0 }, poseAt, 1);
  check('the trackside cam is planted beside the road ahead of the car', Math.abs(side.eye.x) > 5 && side.eye.z < -20 * 1, JSON.stringify(side));
  const sideLater = shotCamera({ kind: 'trackside', start: 0 }, poseAt, 4);
  check('the trackside cam stays put while the car drives past', JSON.stringify(side.eye) === JSON.stringify(sideLater.eye));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
