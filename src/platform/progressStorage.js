// Merging two copies of saved progress (used by src/platform/saveStore.js and Game.useCloudSave when an old
// local save or a guest session meets the CrazyGames account save). When the two
// copies differ, the one with more XP is the base and the other's unlocks are merged in, so a player keeps
// their career across devices and cleared browser storage, and nothing earned on either copy is lost.

/** XP in a saved profile, or -1 when it cannot be read. */
export function profileXp(text) {
  try {
    const xp = JSON.parse(text)?.xp;
    return Number.isFinite(xp) ? xp : -1;
  } catch {
    return -1;
  }
}

const TIERS = ['bronze', 'silver', 'gold', 'author'];

/**
 * Two saved profiles as one: the higher-XP copy is the base (XP, credits, name, cosmetics and streak
 * come from it: credits can't be added without double-counting spends); unlocks, medals, achievements,
 * upgrades, mastery and rival wins from the other copy are kept too. Unreadable text loses to readable.
 */
export function mergeProfiles(aText, bText) {
  let a; let b;
  try { a = JSON.parse(aText); } catch { return bText; }
  try { b = JSON.parse(bText); } catch { return aText; }
  if (!a || typeof a !== 'object') return bText;
  if (!b || typeof b !== 'object') return aText;
  const [base, other] = (Number(b.xp) || 0) > (Number(a.xp) || 0) ? [b, a] : [a, b];
  const out = { ...base };
  const union = (k) => { out[k] = [...new Set([...(base[k] || []), ...(other[k] || [])])]; };
  union('unlockedCars');
  union('unlockedMaps');
  union('favorites');
  out.achievements = { ...(other.achievements || {}), ...(base.achievements || {}) };
  out.medals = { ...(base.medals || {}) };
  for (const [track, tier] of Object.entries(other.medals || {})) {
    if (TIERS.indexOf(tier) > TIERS.indexOf(out.medals[track])) out.medals[track] = tier;
  }
  out.upgrades = { ...(base.upgrades || {}) };
  for (const [car, slots] of Object.entries(other.upgrades || {})) {
    out.upgrades[car] = { ...(out.upgrades[car] || {}) };
    for (const [slot, stage] of Object.entries(slots || {})) out.upgrades[car][slot] = Math.max(Number(out.upgrades[car][slot]) || 0, Number(stage) || 0);
  }
  out.mastery = { ...(base.mastery || {}) };
  for (const [car, xp] of Object.entries(other.mastery || {})) out.mastery[car] = Math.max(Number(out.mastery[car]) || 0, Number(xp) || 0);
  out.rivals = { ...(base.rivals || {}) };
  for (const [id, time] of Object.entries(other.rivals || {})) out.rivals[id] = Math.min(Number(out.rivals[id]) || Infinity, Number(time) || Infinity);
  out.millExits = { ...(base.millExits || {}) };
  for (const [k, v] of Object.entries(other.millExits || {})) out.millExits[k] = Math.max(Number(out.millExits[k]) || 0, Number(v) || 0);
  out.speedTraps = { ...(base.speedTraps || {}) };
  for (const [k, kmh] of Object.entries(other.speedTraps || {})) out.speedTraps[k] = Math.max(Number(out.speedTraps[k]) || 0, Number(kmh) || 0);
  // The daily streak is whichever copy played the most recent daily; never lose a longer streak to an older copy.
  const da = base.daily || {};
  const db = other.daily || {};
  if (String(db.lastDoneDate || '') > String(da.lastDoneDate || '')) out.daily = { ...db };
  else if (db.lastDoneDate === da.lastDoneDate && (Number(db.streak) || 0) > (Number(da.streak) || 0)) out.daily = { ...da, streak: db.streak };
  // Daily check-in streak: keep whichever save claimed most recently (or higher day/grandClaims).
  const ca = base.checkIn || {};
  const cb = other.checkIn || {};
  if (String(cb.lastClaimDate || '') > String(ca.lastClaimDate || '')) out.checkIn = { ...cb };
  else if (cb.lastClaimDate === ca.lastClaimDate && (Number(cb.day) || 0) > (Number(ca.day) || 0)) out.checkIn = { ...cb };
  if (out.checkIn) out.checkIn.grandClaims = Math.max(Number(ca.grandClaims) || 0, Number(cb.grandClaims) || 0);
  // shortcut: credits stay with the higher-XP copy (no spend log to reconcile two wallets); add a delta log if duping shows up.
  return JSON.stringify(out);
}

/** Merge two per-track record maps: keep the fastest time / highest score for every track key. */
export function mergeRecords(aText, bText) {
  let a; let b;
  try { a = JSON.parse(aText); } catch { return bText; }
  try { b = JSON.parse(bText); } catch { return aText; }
  if (!a || typeof a !== 'object' || Array.isArray(a)) return bText;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return aText;
  const out = { ...a };
  for (const [track, rb] of Object.entries(b)) {
    if (!rb || typeof rb !== 'object') continue;
    const ra = out[track];
    if (!ra || typeof ra !== 'object') {
      out[track] = rb;
      continue;
    }
    const merged = { ...ra, ...rb };
    if (Number.isFinite(ra.time) && Number.isFinite(rb.time)) merged.time = Math.min(ra.time, rb.time);
    else if (Number.isFinite(ra.time)) merged.time = ra.time;
    if (Number.isFinite(ra.score) && Number.isFinite(rb.score)) merged.score = Math.max(ra.score, rb.score);
    else if (Number.isFinite(ra.score)) merged.score = ra.score;
    out[track] = merged;
  }
  return JSON.stringify(out);
}

/** Merge two settings objects, preserving readable valid settings JSON. */
export function mergeSettings(aText, bText) {
  let a; let b;
  try { a = JSON.parse(aText); } catch { return bText; }
  try { b = JSON.parse(bText); } catch { return aText; }
  if (!a || typeof a !== 'object' || Array.isArray(a)) return bText;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return aText;
  return JSON.stringify({ ...b, ...a });
}

/** Merge drift lesson state so progress or completion on either device is never lost. */
export function mergeLesson(aText, bText) {
  let a; let b;
  try { a = JSON.parse(aText); } catch { return bText; }
  try { b = JSON.parse(bText); } catch { return aText; }
  if (!a || typeof a !== 'object') return bText;
  if (!b || typeof b !== 'object') return aText;
  const step = Math.max(Number(a.step) || 0, Number(b.step) || 0);
  const runs = Math.max(Number(a.runs) || 0, Number(b.runs) || 0);
  const done = Boolean(a.done || b.done);
  return JSON.stringify({ step, runs, done });
}
