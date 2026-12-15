// "Beat this run" links. A shared result links to ?map=mussoorie&mode=sprint&t=149.75&by=Asha (s=2753 instead
// of t for score events). The link is read once at boot, kept in sessionStorage so a map reload (and retries)
// keep it, and removed from the address bar. On CrazyGames the same keys arrive as invite params.
import { CARS } from '../vehicle/cars.js';
import { medalTargets } from '../meta/catalog.js';
import { trackKey } from '../meta/trackKey.js';
import { MAPS } from '../world/maps.js';
import { sanitizeName } from '../meta/Career.js';

const KEY = 'slop-drift-challenge';
const PARAMS = ['map', 'mode', 't', 's', 'by', 'car', 'kit', 'until'];

export function challengeSetup(carId, upgrades) {
  return { car: carId, kit: ['engine','tires','nitro','chassis'].map(id => upgrades?.[id] || 0).join('') };
}

/** Read and validate a challenge; get(key) returns a string or null. Anything malformed -> null. */
export function parseChallenge(get) {
  const map = get('map');
  const mode = get('mode');
  if (!Object.hasOwn(MAPS, map || '') || !/^[a-z][a-z0-9_]{1,23}$/.test(mode || '')) return null;
  const kind = medalTargets(trackKey(map, mode))?.kind;
  if (!kind) return null;
  const until = get('until');
  if (until != null && (!/^\d{13}$/.test(until) || Number(until) <= Date.now())) return null;
  const car = get('car');
  const kit = get('kit');
  const setup = CARS.some(c => c.id === car) && /^[0-3]{4}$/.test(kit) ? { car, kit } : null;
  const t = Number(get('t'));
  const s = Number(get('s'));
  const time = get('t') != null && Number.isFinite(t) && t > 1 && t < 3600 ? Math.round(t * 100) / 100 : null;
  const score = time == null && get('s') != null && Number.isFinite(s) && s > 0 && s < 10_000_000 ? Math.round(s) : null;
  if ((kind === 'score' && time != null) || (kind === 'time' && score != null)) return null;
  return { map, mode, time, score, setup, until, by: sanitizeName(get('by') || '') || null };
}

/** Params for a result: shared by the web link and the CrazyGames invite link. */
export function challengeParams({ mapId, modeId, time = null, score = null, name = null, setup = null }) {
  const params = { map: mapId, mode: modeId };
  if (Number.isFinite(time)) params.t = time.toFixed(2);
  else if (Number.isFinite(score)) params.s = String(Math.round(score));
  if (name) params.by = sanitizeName(name);
  if (setup && CARS.some(c => c.id === setup.car) && /^[0-3]{4}$/.test(setup.kit)) {
    params.car = setup.car;
    params.kit = setup.kit;
  }
  return params;
}

export function challengeUrl(base, result) {
  const url = new URL(base);
  for (const key of PARAMS) url.searchParams.delete(key);
  for (const [key, value] of Object.entries(challengeParams(result))) url.searchParams.set(key, value);
  return url.href;
}

function session() {
  try { return globalThis.sessionStorage || null; } catch { return null; }
}

export function storedChallenge() {
  try {
    const raw = JSON.parse(session()?.getItem(KEY) || 'null');
    return raw ? parseChallenge((key) => (raw[key] == null ? null : String(raw[key]))) : null;
  } catch {
    return null;
  }
}

export function storeChallenge(challenge) {
  try {
    if (!challenge) { session()?.removeItem(KEY); return; }
    session()?.setItem(KEY, JSON.stringify({ map: challenge.map, mode: challenge.mode, t: challenge.time, s: challenge.score, by: challenge.by, ...challenge.setup, until: challenge.until }));
  } catch { /* storage blocked: the challenge lasts for this page only */ }
}

/**
 * Take a challenge from the address bar (web) or the CrazyGames invite params, store it and clean the URL.
 * Returns the newly linked challenge, or null when the page was not opened from one.
 */
export function takeChallenge(platform = null) {
  let challenge = null;
  try {
    const invite = (key) => platform?.getInviteParam?.(key) ?? null;
    if (invite('map')) challenge = parseChallenge(invite);
    const url = new URL(globalThis.location.href);
    if (!challenge && url.searchParams.has('map')) challenge = parseChallenge((key) => url.searchParams.get(key));
    if (PARAMS.some((key) => url.searchParams.has(key))) {
      for (const key of PARAMS) url.searchParams.delete(key);
      globalThis.history?.replaceState(globalThis.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch { /* no location (tests) */ }
  if (challenge) storeChallenge(challenge);
  return challenge;
}

/** Did this result beat the challenge? null when it is for another event or has no target. */
export function compareChallenge(challenge, { mapId, modeId, time, score }) {
  if (!challenge || challenge.map !== mapId || challenge.mode !== modeId) return null;
  if (challenge.time != null && Number.isFinite(time)) return { beat: time < challenge.time, gap: time - challenge.time };
  if (challenge.score != null && Number.isFinite(score)) return { beat: score > challenge.score, gap: score - challenge.score };
  return null;
}
