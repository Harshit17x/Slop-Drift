// What there is to play for: medals, driver levels, credits, locked cars/maps/features,
// unlockable cosmetics, achievements and the daily challenge rules. Pure data; the logic lives in Career.js.

import { UPGRADE_SLOTS } from '../vehicle/upgradeTuning.js';
import { trackKey } from './trackKey.js';

const HAS_RIM_URL = typeof import.meta.url === 'string';
const rimUrl = (file) => (HAS_RIM_URL ? new URL(`../assets/rims/${file}`, import.meta.url).href : null);

/** Medal tiers, worst to best. */
export const MEDAL_TIERS = Object.freeze(['bronze', 'silver', 'gold', 'author']);
export const MEDAL_LABELS = Object.freeze({ bronze: 'Bronze', silver: 'Silver', gold: 'Gold', author: 'Author' });

/**
 * Per-event medal targets on the Alpine map (keyed by mode id; see TRACK_MEDAL_TARGETS for every map). Timed events: seconds, lower is better. Drift: points, higher is better.
 * Calibrated against a scripted centreline driver (which cannot use racing lines): its fast clean run
 * sets roughly Gold, its at-the-limit run roughly sits between Gold and Author.
 *   loop 168 / 165 s, circuit 333 s, climb 110 / 107 s, descent 101 / 96 s.
 * Drift targets come from the scoring formula: a strong 120 s session is about 5-6k.
 */
export const MEDAL_TARGETS = Object.freeze({
  sprint: Object.freeze({ kind: 'time', bronze: 198, silver: 175, gold: 158, author: 149 }),
  circuit: Object.freeze({ kind: 'time', bronze: 396, silver: 350, gold: 316, author: 298 }),
  climb: Object.freeze({ kind: 'time', bronze: 129, silver: 114, gold: 103, author: 97 }),
  descent: Object.freeze({ kind: 'time', bronze: 118, silver: 104, gold: 95, author: 88 }),
  drift: Object.freeze({ kind: 'score', bronze: 2000, silver: 5000, gold: 10000, author: 16500 }),
});

/**
 * Mussoorie medal targets, tightened (~6-8% faster across timed modes) relative to the measured
 * Alpine baseline so Bronze/Silver/Gold/Author require cleaner corner speed and fewer mistakes.
 */
export const MUSSOORIE_MEDAL_TARGETS = Object.freeze({
  sprint: Object.freeze({ kind: 'time', bronze: 114, silver: 101, gold: 91, author: 86 }),
  circuit: Object.freeze({ kind: 'time', bronze: 228, silver: 202, gold: 182, author: 172 }),
  climb: Object.freeze({ kind: 'time', bronze: 75, silver: 66, gold: 60, author: 56 }),
  descent: Object.freeze({ kind: 'time', bronze: 68, silver: 60, gold: 54, author: 50 }),
  drift: MEDAL_TARGETS.drift,
  peak: Object.freeze({ kind: 'time', bronze: 151, silver: 133, gold: 121, author: 114 }),
  peakdown: Object.freeze({ kind: 'time', bronze: 138, silver: 122, gold: 111, author: 103 }),
});

function keyedByTrack(mapId, targets) {
  return Object.fromEntries(Object.entries(targets).map(([modeId, value]) => [trackKey(mapId, modeId), value]));
}

/**
 * Medal targets for every ranked track, by track key (src/meta/trackKey.js). Alpine keys are the
 * bare mode ids of MEDAL_TARGETS. Its keys are exactly the tracks with medals and leaderboards.
 */
export const TRACK_MEDAL_TARGETS = Object.freeze({
  ...keyedByTrack('apex', {
    ...Object.fromEntries(Object.entries({ sprint: 320, gp: 221, bowl: 96 })
      .map(([id, gold]) => [id, { kind: 'time', bronze: Math.round(gold * 1.28), silver: Math.round(gold * 1.13), gold, author: Math.round(gold * 0.87) }])),
  }),
  ...keyedByTrack('tokyo', {
    ...Object.fromEntries(Object.entries({ sprint: 230, circuit: 460, shibuya: 143, express: 326, bay: 184, parkade: 168, parkdown: 155, tour: 597, underground: 80 })
      .map(([id, gold]) => [id, { kind: 'time', bronze: Math.round(gold * 1.35), silver: Math.round(gold * 1.18), gold, author: Math.round(gold * 0.85) }])),
    drift: MEDAL_TARGETS.drift,
  }),
  ...keyedByTrack('fujimi', {
    sprint: { kind: 'time', bronze: 174, silver: 145, gold: 120, author: 106 },
    circuit: { kind: 'time', bronze: 348, silver: 290, gold: 240, author: 212 },
    drift: MEDAL_TARGETS.drift,
  }),
  ...keyedByTrack('sakura', {
    sprint: { kind: 'time', bronze: 290, silver: 245, gold: 210, author: 192 },
    circuit: { kind: 'time', bronze: 580, silver: 490, gold: 420, author: 384 },
    drift: MEDAL_TARGETS.drift,
  }),
  // Paper Vale: measured with the scripted centreline driver (tests/paper.test.mjs, a Node port of
  // tests/autopilot.js with a 45 m/s cap; the same driver gives Alpine 176 / 173 s against its 158 s gold).
  // Sprint: fast clean run 86.6 s (9 m/s^2 lateral), at-the-limit 85.6 s (10 m/s^2, clips the hairpin edge).
  // Circuit: 169.0 / 167.2 s. Gold ~ clean run, Author under the at-the-limit run, Silver 1.15x, Bronze 1.35x Gold.
  ...keyedByTrack('paper', {
    sprint: { kind: 'time', bronze: 119, silver: 101, gold: 88, author: 82 },
    circuit: { kind: 'time', bronze: 232, silver: 198, gold: 172, author: 164 },
    drift: MEDAL_TARGETS.drift,
  }),
  // Bloodmoon Crimson: calibrated against tests/pixel.test.mjs's scripted driver (clean sprint ~100 s, at the limit ~98 s).
  ...keyedByTrack('pixel', {
    sprint: { kind: 'time', bronze: 139, silver: 117, gold: 101, author: 92 },
    circuit: { kind: 'time', bronze: 269, silver: 228, gold: 197, author: 180 },
    drift: MEDAL_TARGETS.drift,
  }),
  ...keyedByTrack('lunar', {
    sprint: { kind: 'time', bronze: 220, silver: 188, gold: 163, author: 151 },
    farside: { kind: 'time', bronze: 122, silver: 104, gold: 90, author: 83 },
    tycho: { kind: 'time', bronze: 124, silver: 106, gold: 92, author: 85 },
    circuit: { kind: 'time', bronze: 432, silver: 368, gold: 320, author: 296 },
    drift: MEDAL_TARGETS.drift,
  }),
  ...keyedByTrack('clay', {
    sprint: { kind: 'time', bronze: 159, silver: 136, gold: 118, author: 110 },
    circuit: { kind: 'time', bronze: 313, silver: 267, gold: 232, author: 216 },
    drift: MEDAL_TARGETS.drift,
  }),
  ...keyedByTrack('hollow', {
    sprint: { kind: 'time', bronze: 254, silver: 218, gold: 193, author: 176 },
    circuit: { kind: 'time', bronze: 508, silver: 436, gold: 386, author: 352 },
    drift: MEDAL_TARGETS.drift,
    quarter: { kind: 'time', bronze: 162, silver: 140, gold: 125, author: 114 },
    vanishing: { kind: 'time', bronze: 354, silver: 313, gold: 274, author: 250 },
  }),
  ...keyedByTrack('jungle', {
    sprint: { kind: 'time', bronze: 285, silver: 251, gold: 221, author: 199 },
    circuit: { kind: 'time', bronze: 570, silver: 502, gold: 442, author: 398 },
    drift: MEDAL_TARGETS.drift,
  }),
  ...keyedByTrack('alpine', MEDAL_TARGETS),
  ...keyedByTrack('mussoorie', MUSSOORIE_MEDAL_TARGETS),
});

/** Medal targets for a track key, or null for unranked tracks (free roam, maps without targets). */
export function medalTargets(key) {
  return Object.prototype.hasOwnProperty.call(TRACK_MEDAL_TARGETS, key) ? TRACK_MEDAL_TARGETS[key] : null;
}

/** XP awarded for things that happen while driving. */
export const XP = Object.freeze({
  perKm: 4,
  perCheckpoint: 1,
  perDriftPoints: 1 / 100, // banked drift points -> XP
  finish: 20,
  personalBest: 20,
  medal: Object.freeze({ bronze: 30, silver: 60, gold: 120, author: 240 }), // first time each tier per event
  dailyChallenge: 150,
  nearMiss: 5,
});

/** Chai Credits (CR) awarded alongside XP to buy car upgrades, map access, and new cars. */
export const CREDITS = Object.freeze({
  starter: 200,
  perKm: 5,
  perDriftPoints: 1 / 75,
  finish: 35,
  personalBest: 25,
  medal: Object.freeze({ bronze: 40, silver: 80, gold: 150, author: 300 }),
  dailyChallenge: 150,
  achievementFactor: 0.4,
  nearMiss: 6,
});

/** Difficulty bonus multipliers for unassisted handling and Manual transmission (+15% each). */
export const PRO_BONUS = Object.freeze({
  unassistedHandling: 0.15,
  manualGears: 0.15,
});

/**
 * Total XP needed to reach `level` (level 1 needs 0).
 *   L2 220, L3 766, L5 2,668, L7 5,533, L10 11,473, L12 16,499, L15 25,403
 */
export function xpForLevel(level) {
  if (level <= 1) return 0;
  return Math.round(220 * Math.pow(level - 1, 1.8));
}

/** The v1 curve before the economy was tightened; Career uses it once to migrate v1 saves. */
export function legacyLevelForXp(xp) {
  let level = 1;
  while (Math.round(100 * Math.pow(level, 1.55)) <= xp && level < 99) level += 1;
  return level;
}

/** The v2-v3 curve before maps gained higher levels & credit fees; Career uses it once to migrate v2/v3 saves. */
export function v3LevelForXp(xp) {
  let level = 1;
  while (Math.round(180 * Math.pow(level, 1.75)) <= xp && level < 99) level += 1;
  return level;
}

export function levelForXp(xp) {
  let level = 1;
  while (xpForLevel(level + 1) <= xp && level < 99) level += 1;
  return level;
}

/** Progression gates for cars. Players unlock cars by spending `earlyCost` CR (`level: 1` for starter). */
export const CAR_UNLOCKS = Object.freeze({
  hatch: Object.freeze({ level: 1, earlyCost: 0 }),
  thar: Object.freeze({ level: 3, earlyCost: 1200 }),
  supra: Object.freeze({ level: 5, earlyCost: 3000 }),
  tokyo: Object.freeze({ level: 7, earlyCost: 4500 }),
  raijin: Object.freeze({ level: 11, earlyCost: 9500 }),
  strada: Object.freeze({ level: 13, earlyCost: 12500 }),
  vortice: Object.freeze({ level: 14, earlyCost: 14000 }),
  gt: Object.freeze({ level: 15, earlyCost: 16000 }),
});

/** Mussoorie is the starting region. Other maps require both driver level and a one-time purchase. */
export const MAP_UNLOCKS = Object.freeze({
  mussoorie: Object.freeze({ level: 1, cost: 0 }),
  paper: Object.freeze({ level: 3, cost: 350 }),
  alpine: Object.freeze({ level: 5, cost: 750 }),
  clay: Object.freeze({ level: 7, cost: 1200 }),
  fujimi: Object.freeze({ level: 9, cost: 1800 }),
  sakura: Object.freeze({ level: 11, cost: 2500 }),
  tokyo: Object.freeze({ level: 13, cost: 3500 }),
  pixel: Object.freeze({ level: 15, cost: 4300 }),
  lunar: Object.freeze({ level: 17, cost: 5200 }),
  jungle: Object.freeze({ level: 19, cost: 6000 }),
  hollow: Object.freeze({ level: 21, cost: 9000 }),
  apex: Object.freeze({ level: 23, cost: 13500 }),
});

/** Gates from older save versions; Career keeps what earlier saves had already opened. */
export const LEGACY_GATES = Object.freeze({
  cars: Object.freeze({ thar: 2, tokyo: 5, raijin: 9, gt: 12 }),
  maps: Object.freeze({ alpine: 2, fujimi: 3, tokyo: 5, jungle: 7, hollow: 9, apex: 11 }),
  v2Cars: Object.freeze({ thar: 2, tokyo: 6, raijin: 10, gt: 14 }),
  v3Maps: Object.freeze({ alpine: 2, fujimi: 3, tokyo: 4, jungle: 6, hollow: 8, apex: 10 }),
});

// Announce the level-gated subset. The intake is purchasable from the start.
function tuningUnlock(stage) {
  const names = { engine: 'Engine', tires: 'Tyres', nitro: 'Nitrous', chassis: 'Chassis' };
  const slots = UPGRADE_SLOTS.filter(s => s.stages[stage - 1].level > 1);
  const parts = slots.map(s => s.stages[stage - 1]);
  return Object.freeze({
    id: `tuning-${stage}`, level: parts[0].level,
    label: `Stage ${stage} · ${slots.map(s => names[s.id]).join(', ')}`,
    summary: parts.map(p => p.label).join(' · '),
  });
}

/** Gameplay features unlocked while leveling up. */
export const FEATURE_UNLOCKS = Object.freeze([
  Object.freeze({ id: 'ghosts', label: 'Ghost Rivals & Live Split Delta', level: 3, summary: 'Race your Personal Best and global leaderboard ghosts.' }),
  tuningUnlock(1),
  tuningUnlock(2),
  Object.freeze({ id: 'pro-bonus', label: 'Pro Difficulty Bonus (+30%)', level: 8, summary: 'Earn +15% XP & CR each for unassisted handling and Manual gears.' }),
  tuningUnlock(3),
]);

/**
 * Cosmetics. `paint` entries extend PAINT_OPTIONS in src/config.js by id, `neon` ones NEON_OPTIONS,
 * `rim` and `number` are extra slots.
 */
export const SMOKE_OPTIONS = Object.freeze([
  { value: 'stock', label: 'Stock smoke', color: null, level: 1 },
  { value: 'sea-mist', label: 'Sea mist', color: 0x8ddfe9, level: 2 },
  { value: 'lilac', label: 'Lilac haze', color: 0xe4a6eb, level: 4 },
]);

export const UNLOCKS = Object.freeze([
  ...SMOKE_OPTIONS.map(({ value, label, level }) => ({
    id: 'smoke:' + value, slot: 'smoke', value, label, requires: { level },
  })),
  { id: 'paint:pearl', slot: 'paint', value: 'pearl', label: 'Himalayan Topo', requires: { level: 1 } },
  { id: 'paint:chameleon', slot: 'paint', value: 'chameleon', label: 'Oil-Slick Chameleon', requires: { level: 1 } },
  { id: 'paint:violet', slot: 'paint', value: 'violet', label: 'Midnight Sakura', requires: { level: 1 } },
  { id: 'paint:bayside', slot: 'paint', value: 'bayside', label: 'Bayside Flip Pearl', requires: { level: 3 } },
  { id: 'paint:ruby-carbon', slot: 'paint', value: 'ruby-carbon', label: 'Ruby Exposed Carbon', requires: { level: 5 } },
  { id: 'paint:stealth-gunmetal', slot: 'paint', value: 'stealth-gunmetal', label: 'Stealth Gunmetal Hex', requires: { level: 7 } },
  { id: 'paint:tiffany-ice', slot: 'paint', value: 'tiffany-ice', label: 'Tiffany Liquid Pearl', requires: { level: 9 } },
  { id: 'paint:ember', slot: 'paint', value: 'ember', label: 'Tokyo Touge', requires: { level: 1 } },
  { id: 'paint:glacier', slot: 'paint', value: 'glacier', label: 'Alpine Glacier', requires: { level: 1 } },
  { id: 'paint:acid', slot: 'paint', value: 'acid', label: 'Acid Splinter', requires: { level: 1 } },
  { id: 'paint:racing-green', slot: 'paint', value: 'racing-green', label: 'Monsoon Emerald', requires: { level: 1 } },
  { id: 'paint:kitsune', slot: 'paint', value: 'kitsune', label: 'Neon Cyber Kitsune', requires: { level: 3 } },
  { id: 'paint:papaya-gp', slot: 'paint', value: 'papaya-gp', label: 'Papaya Motorsport GP', requires: { level: 1 } },
  { id: 'paint:ronin-crimson', slot: 'paint', value: 'ronin-crimson', label: 'Ronin Ink Pearl', requires: { level: 3 } },
  { id: 'paint:emerald-carbon', slot: 'paint', value: 'emerald-carbon', label: 'Emerald Twill Carbon', requires: { level: 4 } },
  { id: 'paint:forged-bronze', slot: 'paint', value: 'forged-bronze', label: 'Forged Copper Carbon', requires: { level: 9 } },
  { id: 'paint:prism-holo', slot: 'paint', value: 'prism-holo', label: 'Prismatic Holo Flip', requires: { medalCount: { tier: 'gold', count: 2 } } },
  { id: 'rim:obsidian', slot: 'rim', value: 'obsidian', label: 'Stealth Black rims', requires: { level: 1 } },
  { id: 'rim:graphite', slot: 'rim', value: 'graphite', label: 'Graphite rims', requires: { level: 4 } },
  { id: 'rim:cobalt', slot: 'rim', value: 'cobalt', label: 'Anodized Cobalt rims', requires: { level: 5 } },
  { id: 'rim:white-rally', slot: 'rim', value: 'white-rally', label: 'Turbofan Rally rims', requires: { level: 6 } },
  { id: 'rim:crimson', slot: 'rim', value: 'crimson', label: 'Redline Beadlock rims', requires: { level: 7 } },
  { id: 'paint:gold-rush', slot: 'paint', value: 'gold-rush', label: '24K Brushed Gold', requires: { level: 6 } },
  { id: 'number:custom', slot: 'number', value: 'custom', label: 'Custom door number', requires: { level: 6 } },
  { id: 'paint:damascus', slot: 'paint', value: 'damascus', label: 'Damascus Titanium', requires: { level: 8 } },
  { id: 'rim:bronze', slot: 'rim', value: 'bronze', label: 'Bronze rims', requires: { level: 9 } },
  { id: 'rim:rose-gold', slot: 'rim', value: 'rose-gold', label: 'Copper Rose rims', requires: { level: 11 } },
  { id: 'rim:emerald', slot: 'rim', value: 'emerald', label: 'Verdant Mag rims', requires: { level: 13 } },
  { id: 'paint:midnight', slot: 'paint', value: 'midnight', label: 'Forged Carbon', requires: { level: 11 } },
  { id: 'paint:arctic-splinter', slot: 'paint', value: 'arctic-splinter', label: 'Arctic Stealth Camo', requires: { medalCount: { tier: 'silver', count: 1 } } },
  { id: 'rim:chrome', slot: 'rim', value: 'chrome', label: 'Mirror Chrome rims', requires: { medalCount: { tier: 'silver', count: 3 } } },
  { id: 'paint:sunset-fade', slot: 'paint', value: 'sunset-fade', label: 'Supernova Fade', requires: { medalCount: { tier: 'gold', count: 1 } } },
  { id: 'rim:titanium', slot: 'rim', value: 'titanium', label: 'Burnt Titanium rims', requires: { medalCount: { tier: 'gold', count: 2 } } },
  { id: 'paint:sunburst', slot: 'paint', value: 'sunburst', label: 'Sunburst Drift', requires: { medalCount: { tier: 'gold', count: 3 } } },
  { id: 'rim:gold', slot: 'rim', value: 'gold', label: 'Gold rims', requires: { medalCount: { tier: 'gold', count: 5 } } },
  { id: 'paint:summit', slot: 'paint', value: 'summit', label: 'Liquid Chrome', requires: { medalCount: { tier: 'author', count: 1 } } },
  { id: 'neon:cyan', slot: 'neon', value: 'cyan', label: 'Cyan neon', requires: { level: 1 } },
  { id: 'neon:hyper-blue', slot: 'neon', value: 'hyper-blue', label: 'Hyper Cobalt neon', requires: { level: 1 } },
  { id: 'neon:magenta', slot: 'neon', value: 'magenta', label: 'Magenta neon', requires: { level: 3 } },
  { id: 'neon:lime', slot: 'neon', value: 'lime', label: 'Lime neon', requires: { level: 4 } },
  { id: 'neon:emerald', slot: 'neon', value: 'emerald', label: 'Venom Emerald neon', requires: { level: 5 } },
  { id: 'neon:red', slot: 'neon', value: 'red', label: 'Red neon', requires: { level: 6 } },
  { id: 'neon:hot-pink', slot: 'neon', value: 'hot-pink', label: 'Tokyo Pink neon', requires: { level: 7 } },
  { id: 'neon:amber', slot: 'neon', value: 'amber', label: 'Amber neon', requires: { level: 8 } },
  { id: 'neon:solar', slot: 'neon', value: 'solar', label: 'Solar Gold neon', requires: { level: 9 } },
  { id: 'neon:crimson', slot: 'neon', value: 'crimson', label: 'Infrared Ruby neon', requires: { level: 10 } },
  { id: 'neon:violet', slot: 'neon', value: 'violet', label: 'Violet neon', requires: { level: 11 } },
  { id: 'neon:mint', slot: 'neon', value: 'mint', label: 'Cryo Mint neon', requires: { level: 12 } },
  { id: 'neon:cyber-dual', slot: 'neon', value: 'cyber-dual', label: 'Cyber Dual neon', requires: { level: 13 } },
  { id: 'neon:ice', slot: 'neon', value: 'ice', label: 'Ice White neon', requires: { level: 14 } },
  { id: 'neon:sunset-pulse', slot: 'neon', value: 'sunset-pulse', label: 'Sunset Shift neon', requires: { medalCount: { tier: 'silver', count: 2 } } },
  { id: 'neon:pursuit', slot: 'neon', value: 'pursuit', label: 'Interceptor neon', requires: { achievement: 'speed-traps-5' } },
  { id: 'neon:rainbow', slot: 'neon', value: 'rainbow', label: 'Rainbow neon', requires: { achievement: 'night-run' } },
  { id: 'paint:minato-gold', slot: 'paint', value: 'minato-gold', label: 'Minato Gold', requires: { achievement: 'tokyo-tower' } },
  { id: 'paint:vortice-ember', slot: 'paint', value: 'vortice-ember', label: 'Vortice Ember', requires: { level: 14 } },
  { id: 'paint:saltline', slot: 'paint', value: 'saltline', label: 'Saltline Service', requires: { achievement: 'hollow-pumps' } },
  { id: 'paint:obsidian', slot: 'paint', value: 'obsidian', label: 'Obsidian Oni', requires: { achievement: 'all-gold' } },
  { id: 'paint:legend-7', slot: 'paint', value: 'legend-7', label: '7-Day Legend', requires: { checkIn: 7 } },
]);

/** Rim styles, metallic finishes, SVG spoke silhouettes, and Gemini-rendered showcase images. */
export const RIM_OPTIONS = Object.freeze([
  { id: 'silver', label: 'Silver', color: 0xbfc4ca, metalness: 0.88, roughness: 0.20, spokeStyle: 'five-spoke', finishTag: 'ALLOY', imageUrl: rimUrl('silver.webp') },
  { id: 'obsidian', label: 'Stealth Black', color: 0x1c1f26, metalness: 0.64, roughness: 0.42, spokeStyle: 'y-spoke', finishTag: 'SATIN' },
  { id: 'graphite', label: 'Graphite', color: 0x454b54, metalness: 0.84, roughness: 0.28, spokeStyle: 'six-spoke', finishTag: 'FORGED', imageUrl: rimUrl('graphite.webp') },
  { id: 'cobalt', label: 'Anodized Cobalt', color: 0x2675ff, metalness: 0.88, roughness: 0.16, spokeStyle: 'twin-six', finishTag: 'ANODIZED', imageUrl: rimUrl('cobalt.webp') },
  { id: 'white-rally', label: 'Turbofan White', color: 0xf0f2f5, metalness: 0.26, roughness: 0.24, spokeStyle: 'turbofan', finishTag: 'AERO' },
  { id: 'crimson', label: 'Redline Beadlock', color: 0xb82430, metalness: 0.68, roughness: 0.36, spokeStyle: 'beadlock', finishTag: 'BEADLOCK', imageUrl: rimUrl('crimson.webp') },
  { id: 'bronze', label: 'Bronze', color: 0xa77a3c, metalness: 0.82, roughness: 0.26, spokeStyle: 'six-spoke', finishTag: 'FORGED', imageUrl: rimUrl('bronze.webp') },
  { id: 'rose-gold', label: 'Copper Rose', color: 0xd6896b, metalness: 0.92, roughness: 0.15, spokeStyle: 'y-spoke', finishTag: 'MONOBLOCK', imageUrl: rimUrl('rose-gold.webp') },
  { id: 'chrome', label: 'Mirror Chrome', color: 0xeef3fa, metalness: 0.98, roughness: 0.06, spokeStyle: 'turbine', finishTag: 'CHROME', imageUrl: rimUrl('chrome.webp') },
  { id: 'titanium', label: 'Burnt Titanium', color: 0x8798ad, metalness: 0.94, roughness: 0.14, spokeStyle: 'split-ten', finishTag: 'TI-SPEC', centerLock: true },
  { id: 'emerald', label: 'Verdant Mag', color: 0x14824f, metalness: 0.80, roughness: 0.22, spokeStyle: 'split-ten', finishTag: 'MAG', centerLock: true },
  { id: 'gold', label: 'Gold', color: 0xe0b23a, metalness: 0.90, roughness: 0.18, spokeStyle: 'mesh', finishTag: 'MESH', centerLock: true, imageUrl: rimUrl('gold.webp') },
]);

/**
 * Achievements. `stat` achievements unlock when profile.stats[stat] >= value; `event` ones are
 * awarded by Career when the named moment happens. `xp` (and proportional CR) is granted once on unlock.
 */
// Achievements pay 40% of their listed weight in XP (rounded to 5), so milestones mark progress without skipping levels.
const ACHIEVEMENT_XP_SCALE = 0.4;
export const ACHIEVEMENTS = Object.freeze([
  { id: 'tokyo-tower', title: 'Tower Photographer', description: 'Photograph Minato, the rooftop and the expressway.', xp: 85 },
  { id: 'tokyo-explorer', title: 'Night Passport', description: 'Discover every Tokyo district.', xp: 120 },
  { id: 'tokyo-parkade', title: 'Deck Champion', description: 'Master all eight lower decks in Midnight Parkade.', xp: 180 },
  { id: 'hollow-pumps', title: 'Saltline Service', description: 'Find the abandoned fuel station in Hollow Creek.', xp: 55 },
  { id: 'hollow-cartographer', title: 'Town Archivist', description: 'Discover every Hollow Creek landmark.', xp: 150 },
  { id: 'fujimi-clips', title: 'Apex Clipper', description: 'Clip all 8 glowing drift zones in a single Fujimi Rally run.', event: 'fujimi:all-clips', xp: 180 },
  { id: 'jungle-finish', title: 'Monsoon Survivor', description: 'Finish a Monsoon Run stage.', event: 'map:jungle:finish', xp: 150 },
  { id: 'alpine-silver', title: 'Alpine Specialist', description: 'Earn Silver or better in every Alpine Peak event.', event: 'alpine:all-silver', xp: 220 },
  { id: 'first-finish', title: 'Off the Line', description: 'Finish any timed event.', event: 'finish', xp: 50 },
  { id: 'first-drift', title: 'Sideways', description: 'Bank your first drift.', event: 'drift', xp: 30 },
  { id: 'summit', title: 'Top of the World', description: 'Finish the Summit Climb.', event: 'finish:climb', xp: 100 },
  { id: 'descent', title: 'Gravity Assisted', description: 'Finish the Touge Descent.', event: 'finish:descent', xp: 100 },
  { id: 'nag-tibba', title: 'Nag Tibba Summit', description: 'Finish the Nag Tibba Hill Climb.', event: 'finish:peak', xp: 150 },
  { id: 'clean-lap', title: 'Clean Sheet', description: 'Finish any sprint without a reset.', event: 'clean:sprint', xp: 120 },
  { id: 'wall-tap', title: 'Paint Swapper', description: 'Score a drift Wall Tap near a guardrail without crashing.', event: 'style:wallTap', xp: 120 },
  { id: 'backward-entry', title: 'Reverse Entry', description: 'Hold a 52°+ drift angle above 80 km/h.', event: 'style:backward', xp: 140 },
  { id: 'combo-1k', title: 'Linked Up', description: 'Bank a single drift combo worth 1,000 points.', event: 'combo:1000', xp: 100 },
  { id: 'combo-5k', title: 'Tandem Dreams', description: 'Bank a single drift combo worth 5,000 points.', event: 'combo:5000', xp: 300 },
  { id: 'multiplier-5', title: 'Maxed Out', description: 'Reach a x5 drift multiplier.', event: 'multiplier:5', xp: 150 },
  { id: 'drift-total-50k', title: 'Tire Shredder', description: 'Bank 50,000 lifetime drift points.', stat: 'totalDriftPoints', value: 50000, xp: 250 },
  { id: 'drift-total-250k', title: 'Smoke Legend', description: 'Bank 250,000 lifetime drift points.', stat: 'totalDriftPoints', value: 250000, xp: 600 },
  { id: 'speed-200', title: 'Two Hundred', description: 'Reach 200 km/h.', stat: 'topSpeedKmh', value: 200, xp: 150 },
  { id: 'speed-traps-5', title: 'Radar Breaker', description: 'Beat 5 Speed Trap target speeds across any maps.', stat: 'speedTrapsCleared', value: 5, xp: 200 },
  { id: 'distance-25', title: 'Mountain Regular', description: 'Drive 25 km in total.', stat: 'distanceKm', value: 25, xp: 150 },
  { id: 'distance-100', title: 'High Mileage', description: 'Drive 100 km in total.', stat: 'distanceKm', value: 100, xp: 400 },
  { id: 'distance-500', title: 'Highway Nomad', description: 'Drive 500 km in total.', stat: 'distanceKm', value: 500, xp: 750 },
  { id: 'air', title: 'Airtime', description: 'Get all four wheels off the ground for a full second.', event: 'air:1', xp: 120 },
  { id: 'night-run', title: 'Night Shift', description: 'Finish an event at night.', event: 'finish:night', xp: 80 },
  { id: 'needle-threader', title: 'Needle Threader', description: 'Score 5 near misses in one run.', event: 'near-miss:5', xp: 250 },
  { id: 'first-rival', title: 'Called Out', description: 'Beat your first rival in a duel.', event: 'rival:any', xp: 100 },
  { id: 'boss-rival', title: 'Boss Fight', description: 'Beat a regional boss rival.', event: 'rival:boss', xp: 400 },
  { id: 'touge-royalty', title: 'Touge Royalty', description: 'Beat every regional boss rival.', event: 'rival:all-bosses', xp: 2000 },
  { id: 'mastery-5', title: 'One-Car Specialist', description: 'Earn all five mastery stars on one car.', event: 'mastery:5', xp: 500 },
  { id: 'mastery-all', title: 'Apex Collector', description: 'Earn all five mastery stars on every car.', event: 'mastery:all', xp: 1500 },
  { id: 'first-upgrade', title: 'First Wrench', description: 'Install your first performance upgrade in the Garage.', stat: 'upgradesBought', value: 1, xp: 80 },
  { id: 'max-tune', title: 'Full Build', description: 'Max out all four upgrade slots on any single car.', event: 'max-tune', xp: 400 },
  { id: 'first-gold', title: 'Gold Standard', description: 'Earn a gold medal.', event: 'medal:gold', xp: 150 },
  { id: 'first-author', title: 'Beat the Author', description: 'Earn an author medal.', event: 'medal:author', xp: 500 },
  { id: 'medals-10', title: 'Trophy Shelf', description: 'Earn 10 medals across any events.', event: 'medals:10', xp: 250 },
  { id: 'medals-25', title: 'Podium Collector', description: 'Earn 25 medals across any events.', event: 'medals:25', xp: 600 },
  { id: 'all-gold', title: 'Mountain Master', description: 'Earn gold or better in every event on a map.', event: 'all-gold', xp: 1000 },
  { id: 'purist-gold', title: 'Zero-Assist Purist', description: 'Earn Gold with unassisted handling, Manual gears, ABS off, and Drift Assist off.', event: 'purist-gold', xp: 500 },
  { id: 'underdog', title: 'Underdog Run', description: 'Earn Gold in the Hill 4x4 or an un-upgraded Rally Hatch.', event: 'underdog', xp: 250 },
  { id: 'daily-1', title: 'Daily Driver', description: 'Complete a daily challenge.', event: 'daily', xp: 50 },
  { id: 'streak-7', title: 'Week Streak', description: 'Complete the daily challenge 7 days in a row.', stat: 'dailyStreakBest', value: 7, xp: 500 },
  { id: 'ghostbuster', title: 'Ghostbuster', description: 'Beat a leaderboard ghost.', event: 'beat-ghost', xp: 200 },
  { id: 'multiplayer', title: 'Company on the Mountain', description: 'Drive with another player online.', event: 'multiplayer', xp: 80 },
].map((a) => Object.freeze({ ...a, xp: Math.max(5, Math.round((a.xp * ACHIEVEMENT_XP_SCALE) / 5) * 5) })));

/**
 * Daily contracts: two small goals a day on top of the daily challenge, progress summed across runs
 * on any map. `stat` is what Career.bumpContract counts.
 */
export const CONTRACT_TEMPLATES = Object.freeze([
  { id: 'drift-points', stat: 'driftPoints', goal: 3000, text: 'Bank 3,000 drift points' },
  { id: 'distance', stat: 'km', goal: 5, text: 'Drive 5 km' },
  { id: 'finishes', stat: 'finishes', goal: 3, text: 'Finish 3 events' },
  { id: 'clean', stat: 'cleanFinishes', goal: 2, text: 'Finish 2 events without a reset' },
  { id: 'clips', stat: 'clips', goal: 4, text: 'Hit 4 clipping zones' },
  { id: 'style', stat: 'styleMoves', goal: 3, text: 'Land 3 wall taps or reverse entries' },
  { id: 'traps', stat: 'traps', goal: 2, text: 'Beat 2 speed traps' },
]);
/**
 * Rivals: three named drivers per region, raced one at a time (rookie, then challenger, then boss).
 * A rival's time is the faster of `pace` x gold and `vsBest` x your best on that event, so they always
 * push you; their car is a generated pace ghost (src/ghost/paceGhost.js) that also speeds up when you lead.
 */
export const RIVAL_TIERS = Object.freeze({
  // pace: x gold time with no personal best. vsBest: x your best on that event (whichever is faster wins).
  // catchUp: how hard they push when you get ahead; easeOff: how much they wait when far ahead (0 = never).
  rookie: Object.freeze({ label: 'Rookie', pace: 0.99, vsBest: 0.985, catchUp: 0.15, easeOff: 0.04, xp: 120, credits: 150 }),
  challenger: Object.freeze({ label: 'Challenger', pace: 0.92, vsBest: 0.96, catchUp: 0.2, easeOff: 0.01, xp: 240, credits: 300 }),
  boss: Object.freeze({ label: 'Boss', pace: 0.87, vsBest: 0.94, catchUp: 0.25, easeOff: 0, xp: 450, credits: 600 }),
});

export const RIVALS = Object.freeze([
  { id: 'mus-bunty', mapId: 'mussoorie', modeId: 'sprint', tier: 'rookie', name: 'Bunty "Maggi Point"', paint: 'ember', bio: 'Runs the Mall Road loop between chai orders. Brakes for monkeys, never for corners.' },
  { id: 'mus-kavya', mapId: 'mussoorie', modeId: 'descent', tier: 'challenger', name: 'Kavya "Mist Runner" Rawat', paint: 'glacier', bio: 'Learned the Camel\'s Back hairpins in the fog. Drives them faster when she cannot see.' },
  { id: 'mus-thapa', mapId: 'mussoorie', modeId: 'peak', tier: 'boss', name: 'Major Thapa, "The Ridge Ghost"', paint: 'racing-green', bio: 'Retired convoy driver. Owns the Nag Tibba switchbacks and every record on them.' },
  { id: 'alp-lena', mapId: 'alpine', modeId: 'sprint', tier: 'rookie', name: 'Lena Vogt', paint: 'arctic-splinter', bio: 'Ski instructor by day. Treats the mountain loop like a slalom course.' },
  { id: 'alp-matteo', mapId: 'alpine', modeId: 'climb', tier: 'challenger', name: 'Matteo "Switchback" Ferri', paint: 'ruby-carbon', bio: 'Hill-climb lifer who counts hairpins in his sleep.' },
  { id: 'alp-ingrid', mapId: 'alpine', modeId: 'descent', tier: 'boss', name: 'Ingrid "Ice Line" Haug', paint: 'tiffany-ice', bio: 'Never touches the brakes above the tree line. Nobody knows how.' },
  { id: 'fuj-daichi', mapId: 'fujimi', modeId: 'sprint', tier: 'rookie', name: 'Daichi Mori', paint: 'bayside', bio: 'Harbour mechanic with a borrowed car and something to prove.' },
  { id: 'fuj-aya', mapId: 'fujimi', modeId: 'sprint', tier: 'challenger', name: 'Aya "Clip Queen" Sato', paint: 'kitsune', bio: 'Has clipped every zone on the bay course with a door mirror to spare.' },
  { id: 'fuj-kenji', mapId: 'fujimi', modeId: 'circuit', tier: 'boss', name: 'Kenji "Oni" Kuroda', paint: 'obsidian', bio: 'Two laps, no mistakes, no conversation afterwards.' },
  { id: 'tok-ren', mapId: 'tokyo', modeId: 'underground', tier: 'rookie', name: 'Ren "Delivery" Ishida', paint: 'acid', bio: 'Night courier who knows every tunnel shortcut under the city.' },
  { id: 'tok-mika', mapId: 'tokyo', modeId: 'bay', tier: 'challenger', name: 'Mika "Bayline" Hoshino', paint: 'violet', bio: 'Runs the bay at 3 a.m. while the city sleeps.' },
  { id: 'tok-ryo', mapId: 'tokyo', modeId: 'express', tier: 'boss', name: 'Ryo Takeda, Akatsuki crew', paint: 'midnight', bio: 'Leader of the Akatsuki crew. The expressway is his, until someone takes it.' },
  { id: 'sak-naoko', mapId: 'sakura', modeId: 'sprint', tier: 'rookie', name: 'Naoko "Petal Line" Ito', paint: 'violet', bio: 'Learned to drift on the torii straight before she could legally drive it.' },
  { id: 'sak-yuki', mapId: 'sakura', modeId: 'circuit', tier: 'challenger', name: 'Yuki "Gravel Ghost" Sano', paint: 'bayside', bio: 'Takes the canopy cut sideways in the loose stuff and never lifts.' },
  { id: 'sak-genjiro', mapId: 'sakura', modeId: 'sprint', tier: 'boss', name: 'Genjiro Kurogane, "The Pagoda"', paint: 'ronin-crimson', bio: 'Older than the pagoda he parks under. Knows every hairpin by its camber.' },
  { id: 'pap-wren', mapId: 'paper', modeId: 'sprint', tier: 'rookie', name: 'Wren "Paper Plane" Holloway', paint: 'summit', bio: 'Delivers the parish newsletter by car, flat out, folded in thirds.' },
  { id: 'pap-tobias', mapId: 'paper', modeId: 'circuit', tier: 'challenger', name: 'Tobias "Crease" Marlow', paint: 'bayside', bio: 'Takes the orchard esses so neatly you could fold along his tyre marks.' },
  { id: 'pap-millicent', mapId: 'paper', modeId: 'sprint', tier: 'boss', name: 'Millicent Thatch, "The Miller"', paint: 'gold-rush', bio: 'Has lived under the windmill for sixty years. The hairpin was her idea.' },
  { id: 'pix-pip', mapId: 'pixel', modeId: 'sprint', tier: 'rookie', name: 'Pip "Two Frames" Lumen', paint: 'racing-green', bio: 'Village courier. Swears the road is only sixteen pixels wide and drives it like it.' },
  { id: 'pix-rowan', mapId: 'pixel', modeId: 'circuit', tier: 'challenger', name: 'Rowan "Spellbound" Vale', paint: 'violet', bio: 'Takes the whispering esses on one breath and the waterfall bend on the next.' },
  { id: 'pix-morwen', mapId: 'pixel', modeId: 'sprint', tier: 'boss', name: 'Queen Morwen, "The Last Boss"', paint: 'obsidian', bio: 'Owns the castle, the hill and the hairpin. Has never been seen in daylight.' },
  { id: 'luna-isha', mapId: 'lunar', modeId: 'sprint', tier: 'rookie', name: 'Isha “Dust” Rao', paint: 'summit', bio: 'Drove the first survey rover down into Kepler Bowl.' },
  { id: 'luna-sol', mapId: 'lunar', modeId: 'farside', tier: 'challenger', name: 'Sol Vega', paint: 'bayside', bio: 'Flies over the Far Side jump before the morning relay check.' },
  { id: 'luna-nox', mapId: 'lunar', modeId: 'tycho', tier: 'boss', name: 'Commander Nox', paint: 'obsidian', bio: 'Brakes late into the first Tycho hairpin and still hits the apex.' },
  { id: 'clay-bea', mapId: 'clay', modeId: 'sprint', tier: 'rookie', name: 'Bea Buttercup', paint: 'gold-rush', bio: 'Delivers warm pastries up the ridge. The faster she drives, the better they taste.' },
  { id: 'clay-fin', mapId: 'clay', modeId: 'circuit', tier: 'challenger', name: 'Finch Bell', paint: 'bayside', bio: 'Learned the switchbacks in an orchard truck with a loose crate of apples.' },
  { id: 'clay-rue', mapId: 'clay', modeId: 'sprint', tier: 'boss', name: 'Rue “The Potter” Clay', paint: 'racing-green', bio: 'Shaped Ribbon Bends by hand. Knows where every thumbprint is.' },
  { id: 'hol-pete', mapId: 'hollow', modeId: 'quarter', tier: 'rookie', name: 'Pete Calloway', paint: 'saltline', bio: 'Last man still pumping gas in Hollow Creek. Drives like he has nowhere to be.' },
  { id: 'hol-june', mapId: 'hollow', modeId: 'sprint', tier: 'challenger', name: 'June "Lantern" Ash', paint: 'sunset-fade', bio: 'Drives the fog with one headlight and perfect memory.' },
  { id: 'hol-drifter', mapId: 'hollow', modeId: 'vanishing', tier: 'boss', name: 'The Drifter', paint: 'stealth-gunmetal', bio: 'Nobody has seen the driver. Everyone has seen the tail lights disappear.' },
  { id: 'jun-arjun', mapId: 'jungle', modeId: 'sprint', tier: 'rookie', name: 'Arjun "Mudguard" Nair', paint: 'summit', bio: 'Tea-estate runner who thinks puddles are a racing line.' },
  { id: 'jun-leela', mapId: 'jungle', modeId: 'circuit', tier: 'challenger', name: 'Leela "Monsoon" Varghese', paint: 'chameleon', bio: 'Waits for the heaviest rain to set her best times.' },
  { id: 'jun-bose', mapId: 'jungle', modeId: 'sprint', tier: 'boss', name: 'Captain Bose, "Flood King"', paint: 'gold-rush', bio: 'Crossed the Flood Cut before the bridge was built. Still drives like it is not there.' },
  { id: 'apx-nico', mapId: 'apex', modeId: 'bowl', tier: 'rookie', name: 'Nico "Kerbstone" Bellini', paint: 'bayside', bio: 'Clips every painted apex inside Thunder Bowl before stepping onto the GP loop.' },
  { id: 'apx-claire', mapId: 'apex', modeId: 'gp', tier: 'challenger', name: 'Claire "Late Brake" Moreau', paint: 'arctic-splinter', bio: 'Out-brakes everyone into the crossover hairpin and holds slick temperature all lap.' },
  { id: 'apx-viktor', mapId: 'apex', modeId: 'sprint', tier: 'boss', name: 'Viktor "Apex" Lindqvist', paint: 'gold-rush', bio: 'Endurance loop benchmark driver. Never leaves the white lines or loses a tenth.' },
]);

/**
 * Car mastery: XP earned while driving a car fills its own five stars. Star n pays n x 75 CR once.
 * Stars 1-5 at 250 / 700 / 1,500 / 3,000 / 6,000 XP in that car.
 */
export const MASTERY_STARS = Object.freeze([250, 700, 1500, 3000, 6000]);
export const MASTERY_STAR_CREDITS = 75;

export function masteryStars(xp) {
  return MASTERY_STARS.filter((need) => xp >= need).length;
}

export const CONTRACT_REWARD = Object.freeze({ xp: 50, credits: 60 });

/** Daily challenge payout grows with the streak: x1 on day 1, +25% a day, capped at x2.5 from day 7. */
export function streakBoost(day) {
  return 1 + 0.25 * (Math.min(7, Math.max(1, day)) - 1);
}

/**
 * Daily challenge templates. One is picked per UTC day from a seeded random, together with an event.
 */
export const DAILY_TEMPLATES = Object.freeze([
  { id: 'beat-silver', modes: ['sprint', 'climb', 'descent', 'peak', 'peakdown'], text: (t) => `Finish under ${t}`, target: (m) => m.silver * 0.99, kind: 'time' },
  { id: 'clean-gold', modes: ['climb', 'descent', 'peak', 'peakdown'], text: (t) => `Finish under ${t} with no resets`, target: (m) => m.gold * 1.04, kind: 'time', clean: true },
  { id: 'drift-score', modes: ['drift'], text: (t) => `Score ${t} drift points`, target: (m) => m.silver * 1.1, kind: 'score' },
  { id: 'drift-night', modes: ['drift'], text: (t) => `Score ${t} drift points at night`, target: (m) => m.bronze * 1.6, kind: 'score', timeOfDay: 'night' },
  { id: 'circuit', modes: ['circuit'], text: (t) => `Finish both laps under ${t}`, target: (m) => m.silver, kind: 'time' },
]);

/** 7-day daily login check-in rewards (Cycle 2+ increases CR payouts by +50% and keeps XP + Grand Prize). */
export const DAILY_CHECKIN_REWARDS = Object.freeze([
  Object.freeze({ day: 1, credits: 75, xp: 0, label: 'Day 1', detail: '75 CR' }),
  Object.freeze({ day: 2, credits: 125, xp: 0, label: 'Day 2', detail: '125 CR' }),
  Object.freeze({ day: 3, credits: 200, xp: 0, label: 'Day 3', detail: '200 CR' }),
  Object.freeze({ day: 4, credits: 300, xp: 0, label: 'Day 4', detail: '300 CR' }),
  Object.freeze({ day: 5, credits: 450, xp: 0, label: 'Day 5', detail: '450 CR' }),
  Object.freeze({ day: 6, credits: 650, xp: 0, label: 'Day 6', detail: '650 CR' }),
  Object.freeze({ day: 7, credits: 1200, xp: 250, cosmeticId: 'paint:legend-7', carVoucher: true, fallbackCredits: 600, label: 'Day 7 Grand Prize', detail: '1,200 CR · +250 XP · Legend Wrap · Free Car' }),
]);

export const AD_CREDIT_PACK = Object.freeze({ amount: 100, dailyCap: 3 });

/**
 * Per-map race cutoff in seconds for solo timed races (`bronze * 1.12` rounded up to 5s), or null if untimed.
 * Drift/free roam are excluded because score events have their own clock and roam is open-ended.
 */
export function raceTimeLimitFor(track, carRank = null) {
  const targets = medalTargets(track);
  if (!targets || targets.kind !== 'time' || !Number.isFinite(targets.bronze)) return null;
  return Math.ceil((targets.bronze * 1.12 * carTimeFactor(carRank)) / 5) * 5;
}

/** The class rank the medal times were set with (Rally Hatch, B185). */
export const REFERENCE_CAR_RANK = 185;

/**
 * Time-limit scale for the car on the grid (effectiveClassInfo rank): a slower car gets more time, a faster one
 * less, by the square root of the rank ratio, kept within 0.78-1.15 so no car makes a track trivial or impossible.
 */
export function carTimeFactor(carRank) {
  if (!Number.isFinite(carRank) || carRank <= 0) return 1;
  return Math.min(1.15, Math.max(0.78, Math.sqrt(REFERENCE_CAR_RANK / carRank)));
}

/** Extra seconds granted when continuing an expired solo race via rewarded ad: a short push to the line. */
export const EXTRA_TIME_SECONDS = 10;
export function extraTimeSecondsFor() {
  return EXTRA_TIME_SECONDS;
}

/**
 * Each track runs at its own hour, so the events feel different: the loop in daylight, the circuit into dusk,
 * the climbs at dawn, the descent and the drift session under the lights. Maps with a fixed sky (Tokyo nights,
 * Fujimi and APEX days, Hollow Creek's own clock) and free roam keep theirs (Game.applyRunTimeOfDay).
 */
export const TRACK_TIME_OF_DAY = Object.freeze({
  sprint: 'day',
  circuit: 'sunset',
  climb: 'dawn',
  descent: 'night',
  drift: 'night',
  peak: 'dawn',
  peakdown: 'sunset',
});
export function trackTimeOfDay(modeId) {
  return TRACK_TIME_OF_DAY[modeId] || null;
}
