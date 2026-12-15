import { MULTIPLAYER_COMING_SOON, MODES, PAINT_OPTIONS, getMode, getNeon } from '../config.js';
import { createRandom } from '../world/noise.js';
import { CARS, getCar } from '../vehicle/cars.js';
import {
  UPGRADE_SLOTS, MAX_UPGRADE_STAGE, effectiveCarRatings, effectiveClassInfo,
  getUpgradeSlot, hasCarNitro, normalizeCarUpgrades, upgradeEffect,
} from '../vehicle/upgradeTuning.js';
import {
  ACHIEVEMENTS, AD_CREDIT_PACK, CAR_UNLOCKS, CONTRACT_REWARD, CONTRACT_TEMPLATES, CREDITS, DAILY_CHECKIN_REWARDS,
  MASTERY_STARS, MASTERY_STAR_CREDITS, masteryStars, LEGACY_GATES, legacyLevelForXp, v3LevelForXp, RIVALS, RIVAL_TIERS,
  DAILY_TEMPLATES, streakBoost, FEATURE_UNLOCKS, MAP_UNLOCKS, MEDAL_LABELS, MEDAL_TARGETS, MEDAL_TIERS,
  PRO_BONUS, RIM_OPTIONS, SMOKE_OPTIONS, UNLOCKS, XP, levelForXp, medalTargets, xpForLevel,
} from './catalog.js';
import { LEGACY_MAP, parseTrackKey, trackKey } from './trackKey.js';
import { MAPS } from '../world/maps.js';
import { track } from '../net/telemetry.js';
import { REGIONAL_GOALS, goalAtFinish } from './regionalGoals.js';
import { saveStore } from '../platform/saveStore.js';
import { isNameAllowed, NAME_PATTERN } from './nameFilter.js';

const STORAGE_KEY = 'slop-drift-profile-v1';
// 2: tougher level curve; v1 saves keep the cars and maps they had opened.
// 3: cars unlock with Chai Credits only; earlier saves keep every car their level had already opened.
// 4: steeper XP curve and maps require both level and Chai Credits; earlier saves keep maps their level had opened.
const PROFILE_VERSION = 4;
// In-race autosave. The save store batches SDK writes to one per 30 s during a race regardless.
const AUTOSAVE_SECONDS = 30;

/** @typedef {import('../core/contracts.js').Profile} Profile */
/** @typedef {import('../core/contracts.js').RewardSummary} RewardSummary */

function defaultStorage() {
  return saveStore;
}

function randomId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function utcDate(date) {
  return date.toISOString().slice(0, 10);
}

function previousUtcDate(dateString) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return utcDate(date);
}

export function formatTarget(kind, value) {
  if (kind === 'score') return Math.round(value).toLocaleString('en-US');
  const minutes = Math.floor(value / 60);
  const seconds = value - minutes * 60;
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`;
}

/** Clean a requested display name; returns null when nothing usable is left. */
export function sanitizeName(name) {
  const trimmed = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return NAME_PATTERN.test(trimmed) && isNameAllowed(trimmed) ? trimmed : null;
}

const MODE_IDS = Object.freeze(MODES.map((mode) => mode.id));
// Earthrise has a fixed sky. Use its two shorter circuits for clean runs.
const LUNAR_DAILIES = DAILY_TEMPLATES.filter(t => !t.timeOfDay).map(t =>
  t.id === 'clean-gold' ? { ...t, modes: ['farside', 'tycho'] } : t);
// Maps whose time of day the daily challenge can set (Tokyo is always night, Fujimi and APEX always day,
// Hollow Creek is built around its night). PaperRazzi has three looks and no dawn of its own (dawn shows its dusk),
// so its dailies only ask for dusk or night (DAILY_TOD_POOLS).
const DAILY_TOD_MAPS = new Set(['mussoorie', 'alpine', 'jungle', 'paper', 'pixel', 'clay']);
const LOOK_POOL = Object.freeze(['day', 'day', 'sunset', 'night']);
const DAILY_TOD_POOLS = Object.freeze({ paper: LOOK_POOL, pixel: LOOK_POOL, clay: LOOK_POOL });
const DAILY_TOD_WORDS = Object.freeze({ dawn: 'at dawn', sunset: 'at sunset', night: 'at night' });


/** Awards screen groups, from what the achievement is about. */
export function achievementGroup(def) {
  const id = def.id;
  if (/rival|royalty|ghost|multiplayer|daily|streak|needle/.test(id)) return 'rivals';
  if (/drift|combo|multiplier|wall|backward|clips/.test(id)) return 'drifting';
  if (/upgrade|tune|mastery/.test(id)) return 'garage';
  if (/distance|speed|trap|air|tokyo-(tower|explorer)|hollow/.test(id)) return 'explorer';
  return 'racing';
}

function tierIndex(tier) {
  return tier ? MEDAL_TIERS.indexOf(tier) : -1;
}

/** A random default name. CrazyGames guests are 'Guest 1234' (names can't be edited there); elsewhere 'Driver 1234'. */
export function randomGuestName(prefix = 'Driver') {
  return `${prefix} ${Math.floor(1000 + Math.random() * 9000)}`;
}

/**
 * A CrazyGames username as a display name. CrazyGames names are 6-20 letters, digits, '.' and '_'; ours are
 * 2-16 letters, digits, space, - and _. The name filter is skipped as a last resort: the account name is
 * CrazyGames-moderated and must be shown as is.
 */
export function accountDisplayName(username) {
  const shaped = String(username ?? '').replace(/^[\s._-]+/, '').replace(/\./g, '_').replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 16).trim();
  if (shaped.length < 2) return null;
  return sanitizeName(shaped) || shaped;
}

function newProfile(now) {
  return {
    version: PROFILE_VERSION,
    id: randomId(),
    name: `Driver ${Math.floor(1000 + Math.random() * 9000)}`,
    named: false,
    createdAt: now,
    xp: 0,
    credits: CREDITS.starter,
    unlockedCars: [],
    unlockedMaps: [],
    upgrades: {},
    stats: {
      distanceKm: 0, driveSeconds: 0, runs: 0, finishes: 0, driftsBanked: 0, bestCombo: 0,
      totalDriftPoints: 0, wallTaps: 0, cleanRuns: 0, upgradesBought: 0,
      topSpeedKmh: 0, bestTrapKmh: 0, speedTrapsCleared: 0,
      respawns: 0, dailyStreak: 0, dailyStreakBest: 0, dailyCompleted: 0,
    },
    medals: {},
    achievements: {},
    neonChoiceVersion: 1,
    cosmetics: { paint: 'pearl', rim: 'silver', number: '27', neon: 'factory', smoke: 'stock', car: 'hatch' },
    favorites: [],
    daily: { date: '', done: false, lastDoneDate: null, streak: 0 },
    checkIn: { lastClaimDate: null, day: 0, cycle: 1, grandClaims: 0 },
    adRewards: { date: '', crCount: 0 },
    contracts: { date: '', progress: {}, done: {} },
    mastery: {},
    regionalGoals: {},
    rivals: {},
    speedTraps: {},
    lastRanks: {},
    /** Maps whose one free free-roam run has been used (meta/trackLock.js isRoamOpen). */
    freeRoamUsed: {},
  };
}

/** Fill in anything an older or damaged save is missing, so the rest of the code can trust the shape. */
function normalizeProfile(raw, now) {
  const base = newProfile(now);
  if (!raw || typeof raw !== 'object') return base;
  const profile = { ...base, ...raw };
  profile.regionalGoals = {};
  for (const key of Object.keys(REGIONAL_GOALS)) if (raw.regionalGoals?.[key] === true) profile.regionalGoals[key] = true;
  profile.stats = { ...base.stats, ...(raw.stats || {}) };
  profile.cosmetics = { ...base.cosmetics, ...(raw.cosmetics || {}) };
  if (!CARS.some((car) => car.id === profile.cosmetics.car)) profile.cosmetics.car = base.cosmetics.car;
  // Until explicit Off existed, 'off' actually rendered the factory lights, even on Raijin.
  const look = profile.cosmetics;
  if ((!raw.neonChoiceVersion && look.neon === 'off') || getNeon(look.neon).id !== look.neon) look.neon = 'factory';
  profile.neonChoiceVersion = 1;
  if (!/^[0-9]{1,2}$/.test(String(look.number))) look.number = base.cosmetics.number;
  else look.number = String(look.number);
  if (!SMOKE_OPTIONS.some(s => s.value === look.smoke && s.level <= levelForXp(profile.xp))) look.smoke = 'stock';
  profile.favorites = Array.isArray(raw.favorites)
    ? [...new Set(raw.favorites.filter((id) => CARS.some((car) => car.id === id)))]
    : [];
  profile.unlockedCars = Array.isArray(raw.unlockedCars)
    ? [...new Set(raw.unlockedCars.filter((id) => CARS.some((car) => car.id === id)))]
    : [];
  profile.unlockedMaps = Array.isArray(raw.unlockedMaps)
    ? [...new Set(raw.unlockedMaps.filter((id) => Boolean(MAPS[id])))]
    : [];
  profile.upgrades = {};
  profile.freeRoamUsed = raw.freeRoamUsed && typeof raw.freeRoamUsed === 'object' ? { ...raw.freeRoamUsed } : {};
  if (raw.upgrades && typeof raw.upgrades === 'object') {
    for (const car of CARS) {
      if (raw.upgrades[car.id]) profile.upgrades[car.id] = normalizeCarUpgrades(raw.upgrades[car.id]);
    }
  }
  profile.daily = { ...base.daily, ...(raw.daily || {}) };
  const rawCheck = raw.checkIn && typeof raw.checkIn === 'object' ? raw.checkIn : {};
  profile.checkIn = {
    lastClaimDate: typeof rawCheck.lastClaimDate === 'string' ? rawCheck.lastClaimDate : null,
    day: Math.min(7, Math.max(0, Math.floor(Number(rawCheck.day) || 0))),
    cycle: Math.max(1, Math.floor(Number(rawCheck.cycle) || 1)),
    grandClaims: Math.max(0, Math.floor(Number(rawCheck.grandClaims) || 0)),
  };
  const rawAd = raw.adRewards && typeof raw.adRewards === 'object' ? raw.adRewards : {};
  profile.adRewards = {
    date: typeof rawAd.date === 'string' ? rawAd.date : '',
    crCount: Math.max(0, Math.floor(Number(rawAd.crCount) || 0)),
  };
  profile.mastery = {};
  for (const car of CARS) {
    const xp = Number(raw.mastery?.[car.id]);
    if (Number.isFinite(xp) && xp > 0) profile.mastery[car.id] = Math.floor(xp);
  }
  profile.rivals = {};
  for (const rival of RIVALS) {
    const best = Number(raw.rivals?.[rival.id]);
    if (Number.isFinite(best) && best > 0) profile.rivals[rival.id] = best;
  }
  profile.speedTraps = {};
  if (raw.speedTraps && typeof raw.speedTraps === 'object') {
    for (const [k, v] of Object.entries(raw.speedTraps)) {
      const kmh = Number(v);
      if (typeof k === 'string' && Number.isFinite(kmh) && kmh > 0) profile.speedTraps[k] = Math.round(kmh);
    }
  }
  profile.millExits = {};
  for (const [key, value] of Object.entries(raw.millExits || {})) {
    if (key.startsWith('mill:') && Number.isFinite(value) && value > 0) profile.millExits[key] = value;
  }
  const rc = raw.contracts;
  profile.contracts = rc && typeof rc === 'object' && typeof rc.date === 'string'
    ? { date: rc.date, progress: { ...(rc.progress || {}) }, done: { ...(rc.done || {}) } }
    : base.contracts;
  profile.medals = raw.medals && typeof raw.medals === 'object' ? { ...raw.medals } : {};
  profile.achievements = raw.achievements && typeof raw.achievements === 'object' ? { ...raw.achievements } : {};
  profile.lastRanks = raw.lastRanks && typeof raw.lastRanks === 'object' ? { ...raw.lastRanks } : {};
  profile.xp = Number.isFinite(raw.xp) && raw.xp >= 0 ? raw.xp : 0;
  for (const key of Object.keys(profile.medals)) if (!MEDAL_TIERS.includes(profile.medals[key])) delete profile.medals[key];

  // Legacy migration: saves created before Credits/Locks keep earned access & get fair starter CR.
  const isLegacySave = raw.credits === undefined && (profile.xp > 0 || Object.keys(profile.medals).length > 0);
  if (Number.isFinite(raw.credits) && raw.credits >= 0) {
    profile.credits = Math.floor(raw.credits);
  } else if (isLegacySave) {
    const medalBonus = Object.keys(profile.medals).length * 100;
    profile.credits = CREDITS.starter + Math.floor(profile.xp * 0.4) + medalBonus;
    if (profile.cosmetics.car && profile.cosmetics.car !== 'hatch' && !profile.unlockedCars.includes(profile.cosmetics.car)) {
      profile.unlockedCars.push(profile.cosmetics.car);
    }
    for (const track of Object.keys(profile.medals)) {
      const { mapId } = parseTrackKey(track);
      if (MAPS[mapId] && !profile.unlockedMaps.includes(mapId)) profile.unlockedMaps.push(mapId);
    }
  } else {
    profile.credits = CREDITS.starter;
  }

  // v1 saves: the steeper curve lowers their level, so keep every car and map the old curve had opened.
  if ((raw.version || 1) < 2 && profile.xp > 0) {
    const oldLevel = legacyLevelForXp(profile.xp);
    for (const [carId, level] of Object.entries(LEGACY_GATES.cars)) {
      if (oldLevel >= level && !profile.unlockedCars.includes(carId)) profile.unlockedCars.push(carId);
    }
    for (const [mapId, level] of Object.entries(LEGACY_GATES.maps)) {
      if (oldLevel >= level && MAPS[mapId] && !profile.unlockedMaps.includes(mapId)) profile.unlockedMaps.push(mapId);
    }
  }

  // v2 saves: cars used to open by level. Keep the ones this driver's level had opened; from now on only credits.
  const version = raw.version || 1;
  if (version < 3 && profile.xp > 0) {
    const oldCarLevel = version < 2 ? legacyLevelForXp(profile.xp) : v3LevelForXp(profile.xp);
    for (const [carId, gateLevel] of Object.entries(LEGACY_GATES.v2Cars)) {
      if (oldCarLevel >= gateLevel && !profile.unlockedCars.includes(carId)) profile.unlockedCars.push(carId);
    }
  }

  // v2-v3 saves: maps used to open by level alone. Keep maps those gates had opened; from now on level + credits.
  if (version >= 2 && version < 4 && profile.xp > 0) {
    const oldMapLevel = v3LevelForXp(profile.xp);
    for (const [mapId, gateLevel] of Object.entries(LEGACY_GATES.v3Maps)) {
      if (oldMapLevel >= gateLevel && MAPS[mapId] && !profile.unlockedMaps.includes(mapId)) profile.unlockedMaps.push(mapId);
    }
  }

  // A CrazyGames username (already shaped by accountDisplayName) is the player's real name there: keep it.
  profile.name = (raw.accountName && typeof raw.name === 'string' && /^[A-Za-z0-9_ -]{1,16}$/.test(raw.name) ? raw.name : sanitizeName(raw.name)) || base.name;
  if (typeof profile.id !== 'string' || profile.id.length < 8) profile.id = base.id;
  profile.version = PROFILE_VERSION;
  return profile;
}

/**
 * The meta game: everything the player earns across runs. It watches runs (trackFrame, session
 * events, finishRun), awards XP, Chai Credits, upgrades, medals, achievements, unlocks and the
 * daily challenge, persists the profile, and queues CareerEvents for the HUD.
 */
export class Career {
  constructor({ storage = defaultStorage(), now = () => new Date(), mapId = LEGACY_MAP, multiplayer = !MULTIPLAYER_COMING_SOON } = {}) {
    this.multiplayer = multiplayer;
    this.storage = storage;
    this.now = now;
    this.mapId = mapId;
    this.events = [];
    this.run = null;
    this.trialCar = null;
    this.trialPaint = null;
    this.lastReward = null;
    this.saveClock = 0;
    this.profile = this.load();
    this.knownUnlocks = this.progressionUnlockedIds();
  }

  // ------------------------------------------------------------------ map

  setMap(mapId) {
    this.mapId = mapId || LEGACY_MAP;
    this.clipRoute = null;
  }

  trackKey(modeId) {
    return trackKey(this.mapId, modeId);
  }

  targetsFor(modeId) {
    return medalTargets(this.trackKey(modeId));
  }

  rankedModes() {
    return MODE_IDS.filter((modeId) => this.targetsFor(modeId) !== null);
  }

  // ------------------------------------------------------------------ persistence

  load() {
    let raw = null;
    try {
      const text = this.storage?.getItem(STORAGE_KEY);
      raw = text ? JSON.parse(text) : null;
    } catch {
      raw = null;
    }
    const profile = normalizeProfile(raw, this.now().getTime());
    this.profile = profile;
    if (!raw) this.save();
    return profile;
  }

  save() {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.profile));
      return true;
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------------ identity and level

  get needsName() {
    return !this.profile.named;
  }

  setName(name) {
    const clean = sanitizeName(name);
    if (!clean) return null;
    this.profile.name = clean;
    this.profile.named = true;
    this.save();
    return clean;
  }

  keepName() {
    this.profile.named = true;
    this.save();
  }

  /**
   * CrazyGames identity: the account's username while logged in, a random guest name while logged out (the
   * same guest name every time on this save). Players can't edit either. Returns whether the name changed.
   * @param {string|null} username  The CrazyGames username, or null for a guest.
   */
  useAccountName(username) {
    const p = this.profile;
    if (!/^Guest \d{4}$/.test(p.guestName || '')) p.guestName = randomGuestName('Guest');
    const name = (username && accountDisplayName(username)) || p.guestName;
    const changed = p.name !== name || !p.named || p.accountName !== Boolean(username);
    p.name = name;
    p.named = true;
    p.accountName = Boolean(username); // a CrazyGames username is kept as-is on load (normalizeProfile)
    if (changed) this.save();
    return changed;
  }

  rollPlayerId() {
    this.profile.id = randomId();
    this.save();
    return this.profile.id;
  }

  levelInfo(xp = this.profile.xp) {
    const level = levelForXp(xp);
    const start = xpForLevel(level);
    const span = xpForLevel(level + 1) - start;
    const into = xp - start;
    return { level, xp, into, span, fraction: span > 0 ? Math.min(1, into / span) : 1 };
  }

  get level() {
    return levelForXp(this.profile.xp);
  }

  get credits() {
    return this.profile.credits || 0;
  }

  addXp(amount, line = null) {
    const gained = Math.max(0, Math.round(amount));
    if (!gained) return 0;
    const before = this.level;
    this.profile.xp += gained;
    if (line && this.run) this.run.lines.set(line, (this.run.lines.get(line) || 0) + gained);
    if (this.run) this.run.carXp = (this.run.carXp || 0) + gained;
    const after = this.level;
    if (after > before) {
      this.events.push({ type: 'levelUp', title: `Level ${after}`, detail: 'Driver level up' });
      this.announceUnlocks();
    }
    return gained;
  }

  addCredits(amount, line = null) {
    const gained = Math.max(0, Math.round(amount));
    if (!gained) return 0;
    this.profile.credits = (this.profile.credits || 0) + gained;
    if (line && this.run) this.run.creditLines.set(line, (this.run.creditLines.get(line) || 0) + gained);
    return gained;
  }

  /** Weekend Flash event active Friday-Sunday UTC (+25% XP & CR bonus). */
  isWeekendEvent() {
    const day = this.now().getUTCDay();
    return day === 5 || day === 6 || day === 0;
  }

  /** Remember online rank per track and signal when the player drops below a prior rank. */
  recordLeaderboardRank(key, rank) {
    if (!key || !Number.isFinite(rank) || rank < 1) return { prevRank: null, dropped: false };
    const ranks = (this.profile.lastRanks ||= {});
    const prevRank = Number.isFinite(ranks[key]) ? ranks[key] : null;
    const dropped = prevRank !== null && rank > prevRank;
    if (ranks[key] !== rank) {
      ranks[key] = rank;
      this.save();
    }
    return { prevRank, dropped };
  }

  // ------------------------------------------------------------------ car, map & feature locks

  /** Cars are bought with Chai Credits (CAR_UNLOCKS earlyCost); levels no longer open them. The starter car is free. */
  isCarUnlocked(carId) {
    const gate = CAR_UNLOCKS[carId];
    if (!gate) return CARS.some((c) => c.id === carId);
    if (!gate.earlyCost) return true;
    return this.profile.unlockedCars.includes(carId);
  }

  /** Take a map's one free free-roam run (meta/trackLock.js). */
  useFreeRoam(mapId) {
    if (this.profile.freeRoamUsed[mapId]) return;
    this.profile.freeRoamUsed[mapId] = true;
    this.save();
  }

  carRequirementText(carId) {
    if (this.isCarUnlocked(carId)) return '';
    const gate = CAR_UNLOCKS[carId];
    if (!gate) return '';
    return `${gate.earlyCost.toLocaleString('en-US')} CR`;
  }

  buyCarEarly(carId) {
    const car = CARS.find((c) => c.id === carId);
    const gate = CAR_UNLOCKS[carId];
    if (!car || !gate) return { ok: false, reason: 'unknown-car' };
    if (this.isCarUnlocked(carId)) return { ok: false, reason: 'already-unlocked' };
    if (!gate.earlyCost || this.credits < gate.earlyCost) return { ok: false, reason: 'insufficient-credits' };
    this.profile.credits -= gate.earlyCost;
    this.profile.unlockedCars.push(carId);
    this.profile.cosmetics.car = carId;
    this.trialCar = null;
    this.announceUnlocks();
    this.save();
    return { ok: true, credits: this.profile.credits };
  }

  /** Temporarily unlocks one locked car for the next run (Test Drive / Rewarded Ad). */
  startTrialCar(carId) {
    if (!CARS.some((c) => c.id === carId)) return false;
    this.trialCar = carId;
    return true;
  }

  clearTrialCar() {
    const had = Boolean(this.trialCar);
    this.trialCar = null;
    return had;
  }

  /** Temporarily equips one locked paint wrap for the next run (Rewarded Ad). */
  startTrialPaint(paintId) {
    if (!PAINT_OPTIONS.some((p) => p.id === paintId)) return false;
    this.trialPaint = paintId;
    return true;
  }

  clearTrialPaint() {
    const had = Boolean(this.trialPaint);
    this.trialPaint = null;
    return had;
  }

  activePaintId() {
    if (this.trialPaint && PAINT_OPTIONS.some((p) => p.id === this.trialPaint)) return this.trialPaint;
    return this.profile.cosmetics.paint;
  }

  activeCarId() {
    if (this.weeklyLoaner) return 'hatch';
    if (this.trialCar && CARS.some((c) => c.id === this.trialCar)) return this.trialCar;
    const picked = this.profile.cosmetics.car;
    if (this.isCarUnlocked(picked)) return picked;
    return 'hatch';
  }

  isMapOwned(mapId) {
    const gate = MAP_UNLOCKS[mapId];
    if (!gate) return Boolean(MAPS[mapId]);
    if (gate.level <= 1 && !gate.cost) return true;
    return this.profile.unlockedMaps.includes(mapId);
  }

  isMapUnlocked(mapId) {
    if (this.trialMap === mapId) return true; // one visit on a test drive (Game.selectMap)
    return this.isMapOwned(mapId);
  }

  mapRequirementText(mapId) {
    if (this.isMapOwned(mapId)) return '';
    const gate = MAP_UNLOCKS[mapId];
    if (!gate) return '';
    const parts = [];
    if (this.level < gate.level) parts.push(`Level ${gate.level}`);
    if (gate.cost) parts.push(`${gate.cost.toLocaleString('en-US')} CR`);
    return parts.join(' + ') || `Level ${gate.level}`;
  }

  canBuyMap(mapId) {
    const map = MAPS[mapId];
    const gate = MAP_UNLOCKS[mapId];
    if (!map || !gate) return { ok: false, reason: 'unknown-map', level: 1, cost: 0 };
    if (this.isMapOwned(mapId)) return { ok: false, reason: 'already-unlocked', level: gate.level, cost: gate.cost || 0 };
    if (this.level < gate.level) return { ok: false, reason: 'level-too-low', level: gate.level, cost: gate.cost || 0 };
    if (this.credits < (gate.cost || 0)) return { ok: false, reason: 'insufficient-credits', level: gate.level, cost: gate.cost || 0 };
    return { ok: true, level: gate.level, cost: gate.cost || 0 };
  }

  buyMap(mapId) {
    const check = this.canBuyMap(mapId);
    if (!check.ok) return check;
    const cost = check.cost || 0;
    if (cost > 0) this.profile.credits -= cost;
    this.profile.unlockedMaps.push(mapId);
    if (this.trialMap === mapId) this.trialMap = null;
    this.announceUnlocks();
    this.save();
    return { ok: true, credits: this.profile.credits, cost };
  }

  /** Unlock a map on career when joining via a friend's party link or legacy record. */
  grantMapAccess(mapId) {
    if (!MAPS[mapId] || this.isMapOwned(mapId)) return false;
    this.profile.unlockedMaps.push(mapId);
    this.knownUnlocks.add(`map:${mapId}`);
    this.save();
    return true;
  }

  isFeatureUnlocked(featureId) {
    const def = FEATURE_UNLOCKS.find((f) => f.id === featureId);
    if (!def) return true;
    return this.level >= def.level;
  }

  featureRequirementText(featureId) {
    const def = FEATURE_UNLOCKS.find((f) => f.id === featureId);
    if (!def || this.level >= def.level) return '';
    return `Level ${def.level}`;
  }

  // ------------------------------------------------------------------ rivals

  /** The current map's rivals in order, each with its time, bounty and state (locked / open / beaten). */
  rivals(mapId = this.mapId, bests = {}) {
    let open = true;
    return RIVALS.filter((r) => r.mapId === mapId).map((r) => {
      const targets = medalTargets(trackKey(mapId, r.modeId));
      const tier = RIVAL_TIERS[r.tier];
      const beatenTime = this.profile.rivals[r.id] || null;
      const state = beatenTime ? 'beaten' : open ? 'open' : 'locked';
      if (!beatenTime) open = false;
      return {
        ...r, tierLabel: tier.label, modeLabel: getMode(r.modeId, mapId).label,
        time: targets ? Math.round(Math.min(targets.gold * tier.pace, (bests[r.modeId]?.time || Infinity) * tier.vsBest) * 10) / 10 : null,
        catchUp: tier.catchUp, easeOff: tier.easeOff,
        xp: tier.xp, credits: tier.credits, state, beatenTime,
      };
    }).filter((r) => r.time);
  }

  /**
   * Settle a duel: pays the bounty the first time the rival is beaten. `rivalFinish` is when the rival
   * actually crossed the line (rubber-banding moves it off their nominal time). Returns the results-screen line.
   */
  resolveRival(rivalId, result, rivalFinish) {
    const rival = this.rivals().find((r) => r.id === rivalId);
    if (!rival || result.modeId !== rival.modeId || !Number.isFinite(result.time)) return null;
    const finish = Number.isFinite(rivalFinish) ? rivalFinish : rival.time;
    const won = result.time < finish;
    const first = won && !rival.beatenTime;
    if (won) this.profile.rivals[rival.id] = Math.min(rival.beatenTime || Infinity, result.time);
    if (first) {
      this.events.push({ type: 'medal', title: `Beat ${rival.name}`, detail: `${rival.tierLabel} rival · ${rival.modeLabel}`, xp: rival.xp, credits: rival.credits });
      this.addXp(rival.xp, 'Rival bounty');
      this.addCredits(rival.credits, 'Rival bounty');
      this.trigger('rival:any');
      if (rival.tier === 'boss') this.trigger('rival:boss');
      if (RIVALS.filter((r) => r.tier === 'boss').every((r) => this.profile.rivals[r.id])) this.trigger('rival:all-bosses');
    }
    const next = this.rivals().find((r) => r.state === 'open') || null;
    return { id: rival.id, name: rival.name, tierLabel: rival.tierLabel, won, first, gap: result.time - finish, xp: rival.xp, credits: rival.credits, next: next && { id: next.id, name: next.name, tierLabel: next.tierLabel } };
  }

  // ------------------------------------------------------------------ car mastery

  masteryInfo(carId) {
    const xp = this.profile.mastery[carId] || 0;
    const stars = masteryStars(xp);
    return { xp, stars, next: MASTERY_STARS[stars] ?? null };
  }

  /** Bank the run's XP into its car's mastery; new stars pay credits. Called before the run summary. */
  applyMastery(run) {
    const carId = run.carId;
    if (!CARS.some((car) => car.id === carId) || !(run.carXp > 0)) return null;
    const before = this.masteryInfo(carId).stars;
    this.profile.mastery[carId] = (this.profile.mastery[carId] || 0) + run.carXp;
    run.carXp = 0;
    const info = this.masteryInfo(carId);
    const label = getCar(carId).label;
    for (let star = before + 1; star <= info.stars; star += 1) {
      this.events.push({ type: 'unlock', title: `${label} mastery ${star}/5`, detail: 'Mastery star earned', credits: star * MASTERY_STAR_CREDITS });
      this.addCredits(star * MASTERY_STAR_CREDITS, 'Mastery star');
    }
    if (info.stars >= 5) this.trigger('mastery:5');
    if (CARS.every((car) => this.masteryInfo(car.id).stars >= 5)) this.trigger('mastery:all');
    return { carId, label, ...info, newStars: info.stars - before };
  }

  // ------------------------------------------------------------------ upgrades

  carUpgrades(carId) {
    if (this.weeklyLoaner && carId === 'hatch') return normalizeCarUpgrades({});
    return normalizeCarUpgrades(this.profile.upgrades?.[carId]);
  }

  canBuyUpgrade(carId, slotId) {
    if (!CARS.some((c) => c.id === carId)) return { ok: false, reason: 'unknown-car' };
    if (!this.isCarUnlocked(carId)) return { ok: false, reason: 'car-locked' };
    const slot = getUpgradeSlot(slotId);
    if (!slot) return { ok: false, reason: 'unknown-slot' };
    const current = this.carUpgrades(carId)[slotId] || 0;
    if (current >= MAX_UPGRADE_STAGE) return { ok: false, reason: 'maxed' };
    const next = slot.stages[current];
    if (this.level < next.level) return { ok: false, reason: 'level-locked', level: next.level };
    if (this.credits < next.cost) return { ok: false, reason: 'insufficient-credits', cost: next.cost };
    return { ok: true, stage: next };
  }

  buyUpgrade(carId, slotId) {
    const check = this.canBuyUpgrade(carId, slotId);
    if (!check.ok) return check;
    const next = check.stage;
    const current = this.carUpgrades(carId);
    const detail = upgradeEffect(getCar(carId), current, slotId);
    current[slotId] = next.stage;
    this.profile.upgrades[carId] = current;
    this.profile.credits -= next.cost;
    this.profile.stats.upgradesBought = (this.profile.stats.upgradesBought || 0) + 1;
    this.events.push({ type: 'unlock', title: `${getCar(carId).label}: ${next.label}`, detail });
    this.checkStatAchievements();
    if (UPGRADE_SLOTS.every((s) => current[s.id] >= MAX_UPGRADE_STAGE)) this.trigger('max-tune');
    this.save();
    return { ok: true, stage: next, upgrades: current, credits: this.profile.credits };
  }

  // ------------------------------------------------------------------ medals

  medalFor(modeId, result) {
    const targets = this.targetsFor(modeId);
    if (!targets || !result) return null;
    const value = targets.kind === 'score' ? result.score : result.time;
    if (!Number.isFinite(value)) return null;
    for (let i = MEDAL_TIERS.length - 1; i >= 0; i -= 1) {
      const tier = MEDAL_TIERS[i];
      const met = targets.kind === 'score' ? value >= targets[tier] : value <= targets[tier];
      if (met) return tier;
    }
    return null;
  }

  nextMedal(modeId) {
    const targets = this.targetsFor(modeId);
    if (!targets) return null;
    const index = tierIndex(this.profile.medals[this.trackKey(modeId)]) + 1;
    if (index >= MEDAL_TIERS.length) return null;
    const tier = MEDAL_TIERS[index];
    return { tier, target: targets[tier], kind: targets.kind, text: `${MEDAL_LABELS[tier]} ${formatTarget(targets.kind, targets[tier])}` };
  }

  /** Closest locked level milestone across features, cars, maps, and cosmetics. */
  /** The next map to open: { id, label, level, xpToGo, cost, crToGo, ready }, or null when all are owned. */
  nextMap() {
    const next = Object.entries(MAP_UNLOCKS)
      .filter(([id]) => MAPS[id] && !this.isMapOwned(id))
      .sort((a, b) => a[1].level - b[1].level)[0];
    if (!next) return null;
    const [id, gate] = next;
    const cost = gate.cost || 0;
    return {
      id,
      label: MAPS[id].label,
      level: gate.level,
      xpToGo: Math.max(0, xpForLevel(gate.level) - this.profile.xp),
      cost,
      crToGo: Math.max(0, cost - this.credits),
      ready: this.level >= gate.level && this.credits >= cost,
    };
  }

  nextUnlock() {
    const candidates = [];
    for (const f of FEATURE_UNLOCKS) {
      if (this.level < f.level) candidates.push({ label: f.label, slot: 'feature', level: f.level });
    }
    for (const map of Object.values(MAPS)) {
      const gate = MAP_UNLOCKS[map.id];
      if (gate && this.level < gate.level && !this.isMapOwned(map.id)) {
        candidates.push({ label: `${map.label} map`, slot: 'map', level: gate.level, cost: gate.cost || 0 });
      }
    }
    for (const def of UNLOCKS) {
      if (def.requires?.level && !this.isUnlocked(def)) candidates.push({ label: def.label, slot: def.slot, level: def.requires.level });
    }
    candidates.sort((a, b) => a.level - b.level);
    const next = candidates[0];
    if (!next) return null;
    return {
      label: next.label,
      slot: next.slot,
      level: next.level,
      cost: next.cost || 0,
      xpToGo: Math.max(0, Math.ceil(xpForLevel(next.level) - this.profile.xp)),
    };
  }

  nextEvent(modeId) {
    const ranked = this.rankedModes();
    const fresh = ranked.find((id) => id !== modeId && !this.profile.medals[this.trackKey(id)]);
    if (fresh) return fresh;
    const i = ranked.indexOf(modeId);
    return ranked.length > 1 ? ranked[(i + 1) % ranked.length] : null;
  }

  medalBoard() {
    const board = {};
    for (const modeId of this.rankedModes()) board[modeId] = { medal: this.profile.medals[this.trackKey(modeId)] || null, next: this.nextMedal(modeId) };
    return board;
  }

  countMedals(minTier = 'bronze') {
    const floor = tierIndex(minTier);
    return Object.values(this.profile.medals).filter((tier) => tierIndex(tier) >= floor).length;
  }

  // ------------------------------------------------------------------ unlocks and cosmetics

  isUnlocked(def) {
    const requires = def.requires || {};
    if (requires.level && this.level < requires.level) return false;
    if (requires.medalCount && this.countMedals(requires.medalCount.tier) < requires.medalCount.count) return false;
    if (requires.achievement && !this.profile.achievements[requires.achievement]) return false;
    if (requires.checkIn && (this.profile.checkIn?.grandClaims || 0) < 1) return false;
    return true;
  }

  /** Unlocked cosmetic UNLOCKS ids. */
  unlockedIds() {
    return new Set(UNLOCKS.filter((def) => this.isUnlocked(def)).map((def) => def.id));
  }

  /** All progression unlock ids including cars, maps, and features for notification deduping. */
  progressionUnlockedIds() {
    const set = this.unlockedIds();
    for (const car of CARS) if (this.isCarUnlocked(car.id)) set.add(`car:${car.id}`);
    for (const map of Object.values(MAPS)) if (this.isMapOwned(map.id)) set.add(`map:${map.id}`);
    for (const f of FEATURE_UNLOCKS) if (this.isFeatureUnlocked(f.id)) set.add(`feature:${f.id}`);
    return set;
  }

  /** Report every unlock (cosmetic, car, map, feature) that became available since the last call. */
  announceUnlocks() {
    const fresh = [];
    for (const car of CARS) {
      const id = `car:${car.id}`;
      if (this.knownUnlocks.has(id) || !this.isCarUnlocked(car.id)) continue;
      this.knownUnlocks.add(id);
      const entry = { id, label: car.label, slot: 'car' };
      fresh.push(entry);
      this.events.push({ type: 'unlock', title: car.label, detail: 'New car unlocked in Garage' });
      if (this.run) this.run.unlocks.push(entry);
    }
    for (const map of Object.values(MAPS)) {
      const id = `map:${map.id}`;
      if (this.knownUnlocks.has(id) || !this.isMapOwned(map.id)) continue;
      this.knownUnlocks.add(id);
      const entry = { id, label: `${map.label} map`, slot: 'map' };
      track('map_unlock', { map: map.id, level: this.levelInfo().level });
      fresh.push(entry);
      this.events.push({ type: 'unlock', title: map.label, detail: 'New region unlocked on Map' });
      if (this.run) this.run.unlocks.push(entry);
    }
    for (const f of FEATURE_UNLOCKS) {
      const id = `feature:${f.id}`;
      if (this.knownUnlocks.has(id) || !this.isFeatureUnlocked(f.id)) continue;
      this.knownUnlocks.add(id);
      const entry = { id, label: f.label, slot: 'feature' };
      fresh.push(entry);
      this.events.push({ type: 'unlock', title: f.label, detail: f.summary });
      if (this.run) this.run.unlocks.push(entry);
    }
    for (const def of UNLOCKS) {
      if (this.knownUnlocks.has(def.id) || !this.isUnlocked(def)) continue;
      this.knownUnlocks.add(def.id);
      fresh.push(def);
      this.events.push({ type: 'unlock', title: def.label, detail: 'Unlocked in the garage' });
      if (this.run) this.run.unlocks.push({ id: def.id, label: def.label, slot: def.slot });
    }
    return fresh;
  }

  requirementText(def) {
    const requires = def.requires || {};
    if (requires.checkIn) return `Day ${requires.checkIn} Check-In`;
    if (requires.level) return `Level ${requires.level}`;
    if (requires.medalCount) {
      const { tier, count } = requires.medalCount;
      return `Earn ${count} ${MEDAL_LABELS[tier].toLowerCase()} medal${count > 1 ? 's' : ''}`;
    }
    if (requires.achievement) {
      const achievement = ACHIEVEMENTS.find((entry) => entry.id === requires.achievement);
      return achievement ? `Achievement: ${achievement.title}` : 'Achievement';
    }
    return '';
  }

  /** Items, upgrades, locks and economy snapshot for the garage panel. */
  garage() {
    const items = UNLOCKS.map((def) => {
      let color = null;
      let skinUrl = null;
      let rimUrl = null;
      let spokeStyle = null;
      let centerLock = false;
      let rimMetalness = null;
      let rimRoughness = null;
      let altColor = null;
      let pulse = false;
      let strobe = false;
      let finishTag = null;
      let flopColor = null;
      let creviceColor = null;
      if (def.slot === 'paint') {
        const entry = PAINT_OPTIONS.find((paint) => paint.id === def.value);
        color = entry?.color ?? null;
        skinUrl = entry?.skinUrl ?? null;
        finishTag = entry?.finishTag ?? null;
        flopColor = entry?.flopColor ?? null;
        creviceColor = entry?.creviceColor ?? null;
      }
      if (def.slot === 'rim') {
        const rim = RIM_OPTIONS.find((r) => r.id === def.value);
        color = rim?.color ?? null;
        rimUrl = rim?.imageUrl ?? null;
        spokeStyle = rim?.spokeStyle ?? null;
        centerLock = Boolean(rim?.centerLock);
        rimMetalness = rim?.metalness ?? null;
        rimRoughness = rim?.roughness ?? null;
        finishTag = rim?.finishTag ?? null;
      }
      if (def.slot === 'smoke') color = SMOKE_OPTIONS.find(s => s.value === def.value)?.color ?? 0xe5e5e5;
      if (def.slot === 'neon') {
        const neonDef = getNeon(def.value);
        color = neonDef.color;
        altColor = neonDef.altColor ?? null;
        pulse = Boolean(neonDef.pulse);
        strobe = Boolean(neonDef.strobe);
      }
      return {
        id: def.id, slot: def.slot, value: def.value, label: def.label, color, skinUrl,
        rimUrl, spokeStyle, centerLock, rimMetalness, rimRoughness, altColor, pulse, strobe,
        finishTag, flopColor, creviceColor, unlocked: this.isUnlocked(def), requirement: this.requirementText(def),
      };
    });
    const baseRim = RIM_OPTIONS[0];
    items.splice(items.findIndex((item) => item.slot === 'rim'), 0, {
      id: 'rim:silver', slot: 'rim', value: 'silver', label: 'Silver rims', color: baseRim.color,
      rimUrl: baseRim.imageUrl ?? null, spokeStyle: baseRim.spokeStyle ?? null, centerLock: Boolean(baseRim.centerLock),
      rimMetalness: baseRim.metalness ?? null, rimRoughness: baseRim.roughness ?? null, finishTag: baseRim.finishTag ?? null,
      unlocked: true, requirement: '',
    });
    items.splice(items.findIndex((item) => item.slot === 'neon'), 0, {
      id: 'neon:factory', slot: 'neon', value: 'factory', label: 'Factory', color: 0xa7afb4, unlocked: true, requirement: '',
    }, {
      id: 'neon:off', slot: 'neon', value: 'off', label: 'No neon', color: null, unlocked: true, requirement: '',
    });
    items.unshift(...CARS.map((car) => {
      const upgrades = this.carUpgrades(car.id);
      const unlocked = this.isCarUnlocked(car.id);
      const gate = CAR_UNLOCKS[car.id] || { level: 1, earlyCost: 0 };
      const cls = effectiveClassInfo(car, upgrades);
      return {
        id: `car:${car.id}`,
        slot: 'car',
        value: car.id,
        label: car.label,
        detail: car.blurb,
        color: null,
        unlocked,
        unlockLevel: gate.level,
        earlyCost: gate.earlyCost || 0,
        requirement: this.carRequirementText(car.id),
        upgrades,
        effectiveRatings: effectiveCarRatings(car, upgrades),
        classCode: cls.code,
        classBand: cls.band,
        nitroAvailable: hasCarNitro(car, upgrades),
        mastery: this.masteryInfo(car.id),
      };
    }));
    const carUpgrades = {};
    for (const car of CARS) carUpgrades[car.id] = this.carUpgrades(car.id);
    const maps = {};
    for (const id of Object.keys(MAPS)) {
      const gate = MAP_UNLOCKS[id] || { level: 1, cost: 0 };
      maps[id] = {
        unlocked: this.isMapOwned(id),
        onTrial: this.trialMap === id,
        requirement: this.mapRequirementText(id),
        level: gate.level,
        cost: gate.cost || 0,
        canBuy: this.canBuyMap(id).ok,
      };
    }
    const features = {};
    for (const f of FEATURE_UNLOCKS) features[f.id] = { unlocked: this.isFeatureUnlocked(f.id), level: f.level, label: f.label, summary: f.summary };
    return {
      items,
      selected: { ...this.profile.cosmetics },
      favorites: [...(this.profile.favorites || [])],
      credits: this.credits,
      level: this.level,
      carUpgrades,
      maps,
      features,
      trialCar: this.trialCar,
      trialPaint: this.trialPaint,
      adCredits: this.adCreditOffer(),
    };
  }

  toggleFavoriteCar(carId) {
    if (!CARS.some((car) => car.id === carId)) return false;
    const favs = Array.isArray(this.profile.favorites) ? this.profile.favorites : [];
    const idx = favs.indexOf(carId);
    const next = idx < 0;
    if (next) favs.push(carId);
    else favs.splice(idx, 1);
    this.profile.favorites = favs;
    this.save();
    return next;
  }

  setCosmetic(slot, value) {
    if (slot === 'number') {
      const custom = UNLOCKS.find((def) => def.id === 'number:custom');
      const digits = String(value ?? '');
      if (!/^[0-9]{1,2}$/.test(digits) || !this.isUnlocked(custom)) return false;
      this.profile.cosmetics.number = digits;
    } else if (slot === 'rim' && value === 'silver') {
      this.profile.cosmetics.rim = 'silver';
    } else if (slot === 'car') {
      if (!CARS.some((car) => car.id === value) || !this.isCarUnlocked(value)) return false;
      this.profile.cosmetics.car = value;
      this.trialCar = null;
    } else if (slot === 'neon' && (value === 'off' || value === 'factory')) {
      this.profile.cosmetics.neon = value;
    } else {
      const def = UNLOCKS.find((entry) => entry.slot === slot && entry.value === value);
      if (!def || !this.isUnlocked(def)) return false;
      if (slot === 'paint') this.clearTrialPaint();
      this.profile.cosmetics[slot] = value;
    }
    this.save();
    return true;
  }

  // ------------------------------------------------------------------ achievements

  unlockAchievement(id) {
    if (id === 'multiplayer' && !this.multiplayer) return false;
    if (this.profile.achievements[id]) return false;
    const def = ACHIEVEMENTS.find((entry) => entry.id === id);
    if (!def) return false;
    this.profile.achievements[id] = this.now().getTime();
    const cr = Math.round(def.xp * CREDITS.achievementFactor);
    this.events.push({ type: 'achievement', title: def.title, detail: def.description, xp: def.xp, credits: cr });
    if (this.run) this.run.achievements.push({ id: def.id, title: def.title, description: def.description, xp: def.xp, credits: cr });
    this.addXp(def.xp, 'Achievements');
    this.addCredits(cr, 'Achievements');
    this.announceUnlocks();
    return true;
  }

  trigger(eventName) {
    for (const def of ACHIEVEMENTS) if (def.event === eventName) this.unlockAchievement(def.id);
  }

  checkStatAchievements() {
    for (const def of ACHIEVEMENTS) {
      if (def.stat && (this.profile.stats[def.stat] || 0) >= def.value) this.unlockAchievement(def.id);
    }
  }

  /** Every achievement with its group, and how far along it is when that can be counted. */
  achievements() {
    const stats = this.profile.stats;
    const medals = this.countMedals('bronze');
    return ACHIEVEMENTS.filter((def) => this.multiplayer || def.id !== 'multiplayer').map((def) => {
      const unlocked = Boolean(this.profile.achievements[def.id]);
      let progress = null;
      if (def.stat) progress = { value: stats[def.stat] || 0, target: def.value };
      else if (def.event === 'medals:10') progress = { value: medals, target: 10 };
      else if (def.event === 'medals:25') progress = { value: medals, target: 25 };
      else if (def.event === 'mastery:5') progress = { value: Math.max(0, ...CARS.map((c) => this.masteryInfo(c.id).stars)), target: 5 };
      if (progress) progress.value = Math.min(progress.target, progress.value);
      return {
        id: def.id, title: def.title, description: def.description, xp: def.xp,
        credits: Math.round(def.xp * CREDITS.achievementFactor),
        group: achievementGroup(def), progress,
        unlocked, at: this.profile.achievements[def.id] || null,
      };
    });
  }

  // ------------------------------------------------------------------ daily challenge

  daily() {
    const date = utcDate(this.now());
    const random = createRandom(`daily:${date}`);
    const ranked = this.rankedModes();
    const templates = this.mapId === 'lunar' ? LUNAR_DAILIES : DAILY_TEMPLATES;
    let template = templates[0];
    let modeId = null;
    for (let attempt = 0; attempt < 8 && !modeId; attempt += 1) {
      template = templates[Math.floor(random() * templates.length)];
      const pick = template.modes[Math.floor(random() * template.modes.length)];
      if (ranked.includes(pick)) modeId = pick;
      else {
        const available = template.modes.filter((id) => ranked.includes(id));
        if (available.length) modeId = available[Math.floor(random() * available.length)];
      }
    }
    if (!modeId) {
      template = templates[0];
      modeId = template.modes.find((id) => ranked.includes(id)) || template.modes[0];
    }
    const targets = this.targetsFor(modeId) || MEDAL_TARGETS[modeId];
    let target = template.target(targets);
    target = template.kind === 'score' ? Math.round(target / 50) * 50 : Math.round(target * 10) / 10;
    // Daily modifier: most days on a map with a changeable sky, the challenge runs at dawn, sunset or night. A separate
    // seed, so the event and target picked above stay exactly what they were before modifiers existed.
    let timeOfDay = template.timeOfDay || null;
    if (!timeOfDay && DAILY_TOD_MAPS.has(this.mapId)) {
      const pool = DAILY_TOD_POOLS[this.mapId] || ['day', 'dawn', 'sunset', 'night'];
      timeOfDay = pool[Math.floor(createRandom(`daily-mod:${date}`)() * pool.length)];
      if (timeOfDay === 'day') timeOfDay = null;
    }
    const words = DAILY_TOD_POOLS[this.mapId] && timeOfDay === 'sunset' ? 'at dusk' : DAILY_TOD_WORDS[timeOfDay];
    const modifier = timeOfDay && !template.timeOfDay ? ` ${words}` : '';
    const modeLabel = getMode(modeId, this.mapId).label;
    const state = this.profile.daily;
    const done = state.lastDoneDate === date;
    const alive = state.lastDoneDate === date || state.lastDoneDate === previousUtcDate(date);
    const streak = alive ? state.streak : 0;
    const boost = streakBoost(done ? streak : streak + 1);
    return {
      date,
      modeId,
      trackKey: this.trackKey(modeId),
      modeLabel,
      text: `${modeLabel}: ${template.text(formatTarget(template.kind, target))}${modifier}`,
      kind: template.kind,
      target,
      timeOfDay,
      clean: Boolean(template.clean),
      done,
      streak,
      boost,
      xp: Math.round(XP.dailyChallenge * boost),
      credits: Math.round(CREDITS.dailyChallenge * boost),
      contracts: this.contracts(date),
      regional: this.regionalGoal(),
    };
  }

  regionalGoal() {
    const goal = REGIONAL_GOALS[this.mapId];
    if (!goal || !this.isMapUnlocked(this.mapId) || !this.targetsFor(goal.mode)) return null;
    const done = Boolean(this.profile.regionalGoals[this.mapId]);
    return { id: this.mapId, text: 'Mastery · ' + goal.text, progress: Number(done), goal: 1, done, ...CONTRACT_REWARD };
  }

  completeMastery(mapId) {
    if (!this.run || this.mapId !== mapId || this.weeklyLoaner || this.run.modeId !== REGIONAL_GOALS[mapId]?.mode) return false;
    const goal = this.regionalGoal();
    if (!goal || goal.done) return false;
    this.profile.regionalGoals[mapId] = true;
    this.addXp(goal.xp, 'Regional mastery');
    this.addCredits(goal.credits, 'Regional mastery');
    this.events.push({ type: 'daily', title: 'Regional mastery', detail: goal.text, xp: goal.xp, credits: goal.credits });
    this.save();
    return true;
  }

  /** Today's two contracts with progress. Seeded by date so everyone gets the same pair. */
  contracts(date = utcDate(this.now())) {
    const random = createRandom(`contracts:${date}`);
    // One global draw prevents switching regions to reroll the pair or the payout.
    // The installed zone provider supplies a playable route or a PaperRazzi redirect.
    const pool = MAPS[this.mapId] ? CONTRACT_TEMPLATES : CONTRACT_TEMPLATES.filter(t => t.stat !== 'clips');
    const first = pool[Math.floor(random() * pool.length)];
    const rest = pool.filter((t) => t !== first && t.stat !== first.stat);
    const second = rest[Math.floor(random() * rest.length)];
    const state = this.profile.contracts;
    const today = state.date === date;
    return [first, second].map((t) => ({
      id: t.id, goal: t.goal,
      text: t.stat === 'clips' ? `4 outside clips · ${this.clipRoute || 'PaperRazzi'} · laps & maps count` : t.text,
      progress: Math.min(t.goal, today ? state.progress[t.id] || 0 : 0),
      done: Boolean(today && state.done[t.id]),
      xp: CONTRACT_REWARD.xp, credits: CONTRACT_REWARD.credits,
    }));
  }

  /** Count `amount` towards today's contracts that track `stat`; pays each one once when it fills. */
  bumpContract(stat, amount = 1) {
    if (!(amount > 0)) return;
    const date = utcDate(this.now());
    const state = this.profile.contracts;
    if (state.date !== date) this.profile.contracts = { date, progress: {}, done: {} };
    const { progress, done } = this.profile.contracts;
    for (const c of this.contracts(date)) {
      const def = CONTRACT_TEMPLATES.find((t) => t.id === c.id);
      if (def.stat !== stat || done[c.id]) continue;
      progress[c.id] = (progress[c.id] || 0) + amount;
      if (progress[c.id] < def.goal) continue;
      done[c.id] = true;
      this.events.push({ type: 'daily', title: 'Contract complete', detail: def.text, xp: CONTRACT_REWARD.xp, credits: CONTRACT_REWARD.credits });
      this.addXp(CONTRACT_REWARD.xp, 'Contracts');
      this.addCredits(CONTRACT_REWARD.credits, 'Contracts');
      this.save();
    }
  }

  dailyMet(challenge, result, run) {
    if (!result || this.trackKey(result.modeId) !== (challenge.trackKey ?? challenge.modeId)) return false;
    if (challenge.clean && (result.respawns || 0) > 0) return false;
    if (challenge.timeOfDay && run?.timeOfDay !== challenge.timeOfDay) return false;
    return challenge.kind === 'score' ? result.score >= challenge.target : result.time <= challenge.target;
  }

  completeDaily(challenge) {
    const state = this.profile.daily;
    const continued = state.lastDoneDate === previousUtcDate(challenge.date);
    state.streak = continued ? state.streak + 1 : 1;
    state.lastDoneDate = challenge.date;
    state.date = challenge.date;
    state.done = true;
    const stats = this.profile.stats;
    stats.dailyCompleted += 1;
    stats.dailyStreak = state.streak;
    stats.dailyStreakBest = Math.max(stats.dailyStreakBest, state.streak);
    const boost = streakBoost(state.streak);
    const xp = Math.round(XP.dailyChallenge * boost);
    const credits = Math.round(CREDITS.dailyChallenge * boost);
    this.events.push({ type: 'daily', title: 'Daily challenge complete', detail: `${state.streak}-day streak · x${boost} payout`, xp, credits });
    this.addXp(xp, 'Daily challenge');
    this.addCredits(credits, 'Daily challenge');
    this.trigger('daily');
    this.checkStatAchievements();
    return { completed: true, streak: state.streak, boost };
  }

  // ------------------------------------------------------------------ runs

  beginRun({ modeId, timeOfDay = 'day', carId = null, settings = null }) {
    this.lastReward = null;
    this.run = {
      modeId,
      timeOfDay,
      carId: carId || this.activeCarId(),
      settings: settings || null,
      startXp: this.profile.xp,
      startCredits: this.credits,
      lines: new Map(),
      creditLines: new Map(),
      distance: 0,
      pendingDistanceXp: 0,
      pendingDistanceCr: 0,
      lastDriftBankId: 0,
      banks: 0,
      driftPoints: 0,
      airTime: 0,
      statClock: 0,
      respawns: 0,
      achievements: [],
      unlocks: [],
    };
    this.profile.stats.runs += 1;
    return this.run;
  }

  trackFrame(dt, state, drift) {
    const run = this.run;
    if (!run || !(dt > 0)) return;
    const stats = this.profile.stats;
    if (state.impact > 6) run.hardHit = true;
    const metres = state.speed * dt;
    run.distance += metres;
    run.contractKm = (run.contractKm || 0) + metres / 1000;
    if (run.contractKm >= 0.1) {
      this.bumpContract('km', run.contractKm);
      run.contractKm = 0;
    }
    stats.distanceKm += metres / 1000;
    stats.driveSeconds += dt;
    if (state.speedKmh > stats.topSpeedKmh) stats.topSpeedKmh = state.speedKmh;

    run.pendingDistanceXp += (metres / 1000) * XP.perKm;
    if (run.pendingDistanceXp >= 1) {
      const whole = Math.floor(run.pendingDistanceXp);
      run.pendingDistanceXp -= whole;
      this.addXp(whole, 'Distance');
    }

    run.pendingDistanceCr += (metres / 1000) * CREDITS.perKm;
    if (run.pendingDistanceCr >= 1) {
      const whole = Math.floor(run.pendingDistanceCr);
      run.pendingDistanceCr -= whole;
      this.addCredits(whole, 'Distance');
    }

    if (state.wheelsOnGround === 0) {
      run.airTime += dt;
      if (run.airTime >= 1) this.trigger('air:1');
    } else {
      run.airTime = 0;
    }

    if (drift) {
      if (drift.styleEvent?.kind === 'wallTap') {
        stats.wallTaps = (stats.wallTaps || 0) + 1;
        this.trigger('style:wallTap');
        this.bumpContract('styleMoves');
      } else if (drift.styleEvent?.kind === 'backward') {
        this.trigger('style:backward');
        this.bumpContract('styleMoves');
      }
      if (drift.bankEvent) this.creditDriftBank(drift.bankEvent);
      else if (drift.event === 'drift_end' && drift.lastDriftScore > 0) {
        // Older snapshots only report a single completed slide.
        this.creditDriftBank({ slide: drift.lastDriftScore });
      }
      if (drift.multiplier >= 5) this.trigger('multiplier:5');
    }

    run.statClock += dt;
    if (run.statClock >= 1) {
      run.statClock = 0;
      this.checkStatAchievements();
    }
    this.saveClock += dt;
    if (this.saveClock >= AUTOSAVE_SECONDS) {
      this.saveClock = 0;
      this.save();
    }
  }

  creditDriftBank({ id, slide, transition = 0, exit = 0, combo = slide + transition + exit }) {
    const run = this.run;
    const points = slide + transition + exit;
    if (!run || !(points > 0) || (id != null && id <= run.lastDriftBankId)) return;
    if (id != null) run.lastDriftBankId = id;
    if (slide > 0) {
      run.banks++;
      if (run.banks === 3) this.completeMastery('sakura');
    }
    if (transition > 0) this.completeMastery('fujimi');

    const stats = this.profile.stats;
    stats.totalDriftPoints = (stats.totalDriftPoints || 0) + points;
    this.bumpContract('driftPoints', points);
    if (slide > 0) {
      stats.driftsBanked += 1;
      this.trigger('drift');
    }
    // Only the new deposit pays out. The whole linked bank counts towards combo awards.
    stats.bestCombo = Math.max(stats.bestCombo, combo);
    if (combo >= 1000) this.trigger('combo:1000');
    if (combo >= 5000) this.trigger('combo:5000');

    // Carry fractions as integer points. Adding fractional XP can round just below a whole payout.
    const previous = run.driftPoints;
    run.driftPoints += points;
    const xp = Math.floor(run.driftPoints * XP.perDriftPoints) - Math.floor(previous * XP.perDriftPoints);
    const credits = Math.floor(run.driftPoints * CREDITS.perDriftPoints) - Math.floor(previous * CREDITS.perDriftPoints);
    this.addXp(xp, 'Drifting');
    this.addCredits(credits, 'Drifting');
    this.save(); // A reload before the periodic autosave must keep the entire bank.
  }

  onSessionEvent(event) {
    if (this.run && event.type === 'apexLimit') this.run.limits = true;
    if (this.run && event.type === 'offRoad' && event.active) this.run.outside = true;
    if (event.type === 'checkpoint' || event.type === 'lap') this.addXp(XP.perCheckpoint, 'Checkpoints');
  }

  onRespawn() {
    if (this.run) this.run.respawns += 1;
    this.profile.stats.respawns += 1;
  }

  onMultiplayer() {
    if (this.run && this.unlockAchievement('multiplayer')) this.save();
  }

  onBeatGhost() {
    this.trigger('beat-ghost');
  }

  onNearMiss() {
    this.addXp(XP.nearMiss, 'Near misses');
    this.addCredits(CREDITS.nearMiss, 'Near misses');
    if (this.run) {
      this.run.nearMisses = (this.run.nearMisses || 0) + 1;
      if (this.run.nearMisses >= 5) this.trigger('near-miss:5');
    }
  }

  onClip() {
    const before = this.profile.contracts.progress?.clips;
    this.bumpContract('clips');
    if (before !== this.profile.contracts.progress.clips && !this.profile.contracts.done.clips) this.save();
  }

  recordMillExit(key, speedKmh) {
    if (!Number.isFinite(speedKmh) || speedKmh <= 0) return null;
    const bests = this.profile.millExits ||= {};
    const prior = bests[key];
    if (!Number.isFinite(prior) || speedKmh > prior) {
      bests[key] = speedKmh;
      this.save();
    }
    return Number.isFinite(prior) ? speedKmh - prior : null;
  }

  /** Record a Speed Trap crossing; rewards target clears and new trap speed records. */
  recordSpeedTrap({ key, name, speedKmh, targetKmh = 140, launch = false } = {}) {
    if (!key || !Number.isFinite(speedKmh) || speedKmh < 40) return null;
    const rounded = Math.round(speedKmh);
    const prev = this.profile.speedTraps[key] || 0;
    const isPb = rounded > prev;
    const clearedNow = !launch && prev < targetKmh && rounded >= targetKmh;
    if (isPb) this.profile.speedTraps[key] = rounded;
    if (rounded > (this.profile.stats.bestTrapKmh || 0)) this.profile.stats.bestTrapKmh = rounded;
    if (!launch && rounded >= targetKmh) this.bumpContract('traps');

    let xp = 0;
    let credits = 0;
    if (clearedNow) {
      this.profile.stats.speedTrapsCleared = (this.profile.stats.speedTrapsCleared || 0) + 1;
      xp = 20;
      credits = 30;
    } else if (!launch && isPb && prev > 0) {
      xp = 8;
      credits = 10;
    }
    if (xp > 0) this.addXp(xp, 'Speed traps');
    if (credits > 0) this.addCredits(credits, 'Speed traps');
    if (clearedNow || isPb) {
      this.checkStatAchievements();
      this.save();
    }
    return {
      key,
      name: name || 'Speed Trap',
      speedKmh: rounded,
      prevKmh: prev,
      targetKmh,
      isPb,
      clearedNow,
      alreadyCleared: prev >= targetKmh,
      xp,
      credits,
    };
  }

  onFujimiAllClips() {
    this.trigger('fujimi:all-clips');
  }

  finishRun(result, options = {}) {
    const run = this.run || this.beginRun({ modeId: result.modeId });
    const before = this.levelInfo(run.startXp);
    if (goalAtFinish(REGIONAL_GOALS[this.mapId], run, result, this.targetsFor(result.modeId))) this.completeMastery(this.mapId);
    const stats = this.profile.stats;
    stats.finishes += 1;
    if ((result.respawns || 0) === 0) stats.cleanRuns = (stats.cleanRuns || 0) + 1;
    this.bumpContract('finishes');
    if ((result.respawns || 0) === 0) this.bumpContract('cleanFinishes');

    this.addXp(XP.finish, 'Finish');
    this.addCredits(CREDITS.finish, 'Finish');
    if (result.isRecord && !result.timeExtended) {
      this.addXp(XP.personalBest, 'Personal best');
      this.addCredits(CREDITS.personalBest, 'Personal best');
    }

    // Pro difficulty bonus when unlocked (unassisted handling / Manual transmission).
    const settings = options.settings || run.settings;
    let proPct = 0;
    if (settings && this.isFeatureUnlocked('pro-bonus')) {
      if (settings.handling === 'none') proPct += PRO_BONUS.unassistedHandling;
      if (settings.transmission === 'manual') proPct += PRO_BONUS.manualGears;
    }
    if (proPct > 0) {
      const baseXp = [...run.lines.values()].reduce((s, v) => s + v, 0);
      const baseCr = [...run.creditLines.values()].reduce((s, v) => s + v, 0);
      this.addXp(Math.round(baseXp * proPct), 'Pro bonus');
      this.addCredits(Math.round(baseCr * proPct), 'Pro bonus');
    }

    let medal = null;
    let earned = this.medalFor(result.modeId, result);
    if (earned && result.timeExtended && tierIndex(earned) > 0) earned = 'bronze';
    const medalKey = this.trackKey(result.modeId);
    if (earned) {
      const prior = this.profile.medals[medalKey] || null;
      const isNew = tierIndex(earned) > tierIndex(prior);
      if (isNew) {
        let medalXp = 0;
        let medalCr = 0;
        for (let i = tierIndex(prior) + 1; i <= tierIndex(earned); i += 1) {
          const tier = MEDAL_TIERS[i];
          medalXp += XP.medal[tier];
          medalCr += CREDITS.medal[tier];
        }
        this.profile.medals[medalKey] = earned;
        this.events.push({ type: 'medal', title: `${MEDAL_LABELS[earned]} medal`, detail: getMode(result.modeId, this.mapId).label, xp: medalXp, credits: medalCr });
        this.addXp(medalXp, `${MEDAL_LABELS[earned]} medal`);
        this.addCredits(medalCr, `${MEDAL_LABELS[earned]} medal`);
        this.announceUnlocks();
      }
      medal = { tier: earned, isNew, next: this.nextMedal(result.modeId) };
      if (tierIndex(earned) >= tierIndex('gold')) {
        this.trigger('medal:gold');
        const usedCar = options.carId || run.carId || this.activeCarId();
        const upgrades = this.carUpgrades(usedCar);
        const totalStages = UPGRADE_SLOTS.reduce((s, slot) => s + (upgrades[slot.id] || 0), 0);
        if (usedCar === 'thar' || (usedCar === 'hatch' && totalStages === 0)) this.trigger('underdog');
        if (settings && settings.handling === 'none' && settings.transmission === 'manual' && !settings.abs && settings.driftAssist === false) {
          this.trigger('purist-gold');
        }
      }
      if (earned === 'author') this.trigger('medal:author');
      if (this.rankedModes().every((modeId) => tierIndex(this.profile.medals[this.trackKey(modeId)]) >= tierIndex('gold'))) this.trigger('all-gold');
      if (this.mapId === 'alpine' && this.rankedModes().every((modeId) => tierIndex(this.profile.medals[this.trackKey(modeId)]) >= tierIndex('silver'))) {
        this.trigger('alpine:all-silver');
      }
      const totalMedals = this.countMedals('bronze');
      if (totalMedals >= 10) this.trigger('medals:10');
      if (totalMedals >= 25) this.trigger('medals:25');
    }

    const modeId = result.modeId;
    if (modeId !== 'drift') this.trigger('finish');
    this.trigger(`finish:${modeId}`);
    if (this.mapId === 'jungle' && modeId !== 'roam') this.trigger('map:jungle:finish');
    if ((result.respawns || 0) === 0) this.trigger(`clean:${modeId}`);
    if (run.timeOfDay === 'night') this.trigger('finish:night');

    const rival = !result.timeExtended && run.rivalId ? this.resolveRival(run.rivalId, result, run.rivalFinish) : null;

    let daily = null;
    const challenge = this.daily();
    if (!challenge.done && this.dailyMet(challenge, result, run)) daily = this.completeDaily(challenge);

    this.checkStatAchievements();
    const mastery = this.applyMastery(run);
    if (this.isWeekendEvent()) {
      const baseXp = [...run.lines.values()].reduce((s, v) => s + v, 0);
      const baseCr = [...run.creditLines.values()].reduce((s, v) => s + v, 0);
      if (baseXp > 0) this.addXp(Math.round(baseXp * 0.25), 'Weekend Flash (+25%)');
      if (baseCr > 0) this.addCredits(Math.round(baseCr * 0.25), 'Weekend Flash (+25%)');
    }
    const trialEnded = this.clearTrialCar();
    const trialPaintEnded = this.clearTrialPaint();
    const summary = this.summarize(run, before, medal, daily);
    summary.mastery = mastery;
    summary.rival = rival;
    summary.trialEnded = trialEnded;
    summary.trialPaintEnded = trialPaintEnded;
    summary.timeExtended = Boolean(result.timeExtended);
    this.lastReward = { xpGained: summary.xpGained, creditsGained: summary.creditsGained, carId: run.carId, claimed: false };
    this.run = null;
    this.save();
    return summary;
  }

  /** Grants a 2x bonus match on the most recent finished run (for opt-in Rewarded Ad). */
  claimAdDoubleBonus() {
    if (!this.lastReward || this.lastReward.claimed) return null;
    const xpBonus = Math.max(0, Math.round(this.lastReward.xpGained || 0));
    const crBonus = Math.max(0, Math.round(this.lastReward.creditsGained || 0));
    this.lastReward.claimed = true;
    this.addXp(xpBonus);
    this.addCredits(crBonus);
    // The doubled XP counts toward car mastery too, as the run's own XP did.
    const mastery = this.lastReward.carId ? this.applyMastery({ carId: this.lastReward.carId, carXp: xpBonus }) : null;
    this.save();
    return { xpBonus, crBonus, mastery, credits: this.credits, level: this.levelInfo() };
  }

  /** Small daily pack of rewarded-ad Chai Credits for garage upgrades & unlocks. */
  adCreditOffer() {
    const today = utcDate(this.now());
    const state = this.profile.adRewards || { date: '', crCount: 0 };
    const count = state.date === today ? (state.crCount || 0) : 0;
    const remaining = Math.max(0, AD_CREDIT_PACK.dailyCap - count);
    return { amount: AD_CREDIT_PACK.amount, remaining, ready: remaining > 0 };
  }

  claimAdCredits() {
    const offer = this.adCreditOffer();
    if (!offer.ready) return null;
    const today = utcDate(this.now());
    const state = this.profile.adRewards || { date: '', crCount: 0 };
    const nextCount = (state.date === today ? (state.crCount || 0) : 0) + 1;
    this.profile.adRewards = { date: today, crCount: nextCount };
    this.addCredits(offer.amount);
    this.save();
    return { amount: offer.amount, credits: this.credits, remaining: Math.max(0, AD_CREDIT_PACK.dailyCap - nextCount) };
  }

  /** 7-Day Daily Check-In streak state and reward table (UTC calendar). */
  checkInStatus() {
    const today = utcDate(this.now());
    const yesterday = previousUtcDate(today);
    const state = this.profile.checkIn || { lastClaimDate: null, day: 0, cycle: 1, grandClaims: 0 };
    const baseCycle = Math.max(1, state.cycle || 1);
    let claimedToday = false;
    let claimable = true;
    let currentDay = 1;
    let cycle = baseCycle;
    let streakBroken = false;
    let lostDay = null;

    if (!state.lastClaimDate) {
      currentDay = 1;
      cycle = 1;
    } else if (state.lastClaimDate === today) {
      claimedToday = true;
      claimable = false;
      currentDay = Math.max(1, Math.min(7, state.day || 1));
      cycle = baseCycle;
    } else if (state.lastClaimDate === yesterday) {
      if ((state.day || 0) >= 7) {
        currentDay = 1;
        cycle = baseCycle + 1;
      } else {
        currentDay = (state.day || 0) + 1;
        cycle = baseCycle;
      }
    } else if ((state.day || 0) > 0 && (state.day || 0) < 7) {
      streakBroken = true;
      lostDay = state.day + 1;
      currentDay = 1;
      cycle = baseCycle + 1;
    } else {
      currentDay = 1;
      cycle = (state.day || 0) >= 7 ? baseCycle + 1 : baseCycle;
    }

    const mult = cycle >= 2 ? 1.5 : 1;
    const days = DAILY_CHECKIN_REWARDS.map((def) => {
      const credits = Math.round((def.credits * mult) / 10) * 10;
      const xp = def.xp || 0;
      const claimed = claimedToday ? def.day <= currentDay : def.day < currentDay;
      const active = claimable && def.day === currentDay;
      return { ...def, credits, xp, claimed, active };
    });

    return {
      today,
      claimable,
      claimedToday,
      currentDay,
      cycle,
      grandClaims: state.grandClaims || 0,
      streakBroken,
      lostDay,
      canRescue: streakBroken,
      days,
    };
  }

  /** Restore a missed check-in streak right up to the lost day (for Rewarded Ad). */
  rescueCheckInStreak() {
    const status = this.checkInStatus();
    if (!status.streakBroken) return null;
    const yesterday = previousUtcDate(status.today);
    this.profile.checkIn = {
      ...(this.profile.checkIn || {}),
      lastClaimDate: yesterday,
    };
    this.save();
    return this.checkInStatus();
  }

  /** Claim today's Daily Check-In reward (1x free or 2x via Rewarded Ad). */
  claimCheckIn({ doubled = false } = {}) {
    const status = this.checkInStatus();
    if (!status.claimable) return null;
    const def = status.days[status.currentDay - 1];
    if (!def) return null;
    const mult = doubled ? 2 : 1;
    let creditsGained = def.credits * mult;
    const xpGained = (def.xp || 0) * mult;

    const prevGrand = this.profile.checkIn?.grandClaims || 0;
    this.profile.checkIn = {
      lastClaimDate: status.today,
      day: status.currentDay,
      cycle: status.cycle,
      grandClaims: prevGrand + (status.currentDay === 7 ? 1 : 0),
    };

    let carUnlocked = null;
    if (def.carVoucher) {
      const locked = CARS
        .filter((car) => !this.isCarUnlocked(car.id))
        .sort((a, b) => (CAR_UNLOCKS[a.id]?.earlyCost || 1e9) - (CAR_UNLOCKS[b.id]?.earlyCost || 1e9))[0];
      if (locked) {
        this.profile.unlockedCars.push(locked.id);
        this.knownUnlocks.add(`car:${locked.id}`);
        carUnlocked = { id: locked.id, label: locked.label };
        this.events.push({ type: 'unlock', title: locked.label, detail: 'Day 7 Grand Prize Car Unlock' });
      } else {
        creditsGained += def.fallbackCredits || 1000;
      }
    }

    this.addCredits(creditsGained);
    if (xpGained > 0) this.addXp(xpGained);
    const cosmeticUnlocked = def.cosmeticId
      ? (PAINT_OPTIONS.find((p) => `paint:${p.id}` === def.cosmeticId)?.label || '7-Day Legend')
      : null;
    this.announceUnlocks();
    this.save();
    return {
      day: status.currentDay,
      cycle: status.cycle,
      creditsGained,
      xpGained,
      doubled: Boolean(doubled),
      carUnlocked,
      cosmeticUnlocked,
      credits: this.credits,
      level: this.levelInfo(),
    };
  }

  abandonRun() {
    if (!this.run) return null;
    const run = this.run;
    const mastery = this.applyMastery(run);
    const trialEnded = this.clearTrialCar();
    this.clearTrialPaint();
    const summary = this.summarize(run, this.levelInfo(run.startXp), null, null);
    summary.mastery = mastery;
    summary.trialEnded = trialEnded;
    this.run = null;
    this.save();
    return summary;
  }

  summarize(run, before, medal, daily) {
    const lines = [...run.lines.entries()].filter(([, xp]) => xp > 0).map(([label, xp]) => ({ label, xp }));
    const creditLines = [...run.creditLines.entries()].filter(([, cr]) => cr > 0).map(([label, credits]) => ({ label, credits }));
    return {
      lines,
      xpGained: lines.reduce((sum, line) => sum + line.xp, 0),
      creditLines,
      creditsGained: creditLines.reduce((sum, line) => sum + line.credits, 0),
      creditsTotal: this.credits,
      before,
      after: this.levelInfo(),
      medal,
      achievements: run.achievements.slice(),
      unlocks: run.unlocks.slice(),
      daily,
    };
  }

  drainEvents() {
    if (!this.events.length) return EMPTY;
    const events = this.events;
    this.events = [];
    return events;
  }
}

const EMPTY = Object.freeze([]);
