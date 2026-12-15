import { weeklyEvent, WEEK } from './loanerRules.js';
export { weeklyEvent } from './loanerRules.js';
import { rankEntries } from './Leaderboard.js';
import { ensureToken, fallbackStorage, fetchWithTimeout } from './identity.js';

export function readLoaner(profile, now = Date.now(), storage = fallbackStorage()) {
  const event = weeklyEvent(now);
  let rows;
  try { rows = JSON.parse(storage.getItem(event.key) || '[]'); } catch { rows = []; }
  const valid = Array.isArray(rows) ? rows.filter(r => r && typeof r.playerId === 'string'
    && typeof r.name === 'string' && Number.isFinite(r.at) && r.at >= Date.parse(event.week)
    && r.at < Date.parse(event.week) + WEEK && Number.isFinite(r[event.kind]) && r[event.kind] > 0) : [];
  const entries = rankEntries(valid,event.kind,profile.id).slice(0,50);
  const me = entries.findIndex(r => r.isMe);
  const rival = me > 0 ? entries[me-1] : entries[me === 0 ? 1 : 0];
  return { status: 'loaner', entries, event, rival };
}

export function recordLoaner(profile, run, now = Date.now(), storage = fallbackStorage()) {
  const { event, entries } = readLoaner(profile, now, storage);
  const { result, setup, highlight } = run;
  if (run.key !== event.key || run.mapId !== event.mapId || result.modeId !== event.modeId
    || setup?.car !== 'hatch' || setup.kit !== '0000' || result.timeExtended || result.respawns
    || !Number.isFinite(result.time) || result.time <= 0 || run.invalid) return { error: 'Run ineligible · Check route, reset and week' };
  const exit = event.mapId === 'fujimi' ? highlight?.linked : highlight?.best;
  const timed = event.kind === 'time';
  if (!timed && (!Number.isSafeInteger(exit?.points) || exit.points <= 0 || exit.end > result.time
    || (event.mapId === 'fujimi' && !(exit.transitions >= 1)))) return { error: 'Finish a clean exit to qualify' };
  const value = timed ? Math.round(result.time * 100) / 100 : exit.points;
  const row = { playerId: profile.id, name: profile.name, at: now, [event.kind]: value };
  const ranked = rankEntries([...entries, row], event.kind, profile.id).slice(0,50);
  try {
    if (storage.setItem(event.key, JSON.stringify(ranked)) === false) throw new Error();
  } catch { return { error: 'Local board storage unavailable' }; }
  return { value, rank: ranked.find(e => e.isMe)?.rank || null };
}

export const LOANER_ASSISTS = Object.freeze({ handling: 'balanced', transmission: 'auto', abs: true, driftAssist: true });

// The shared board is an explicit development opt-in. Never merge local and
// server standings, even when the connection drops during the run.
export async function loanerBoard(board, profile) {
  const local = readLoaner(profile);
  if (!board?.host) return local;
  const { event } = local;
  try {
    const response = await fetchWithTimeout(board.host + '/api/loaner?key=' + encodeURIComponent(event.key));
    const data = await response.json();
    if (!response.ok || data.key !== event.key || !Array.isArray(data.entries) || weeklyEvent().key !== event.key) throw new Error();
    const entries = rankEntries(data.entries, event.kind, profile.id);
    const i = entries.findIndex(row => row.isMe);
    return { event, status: 'loaner', shared: true, entries, rival: entries[i > 0 ? i - 1 : i === 0 ? 1 : 0] };
  } catch { return { ...readLoaner(profile), offline: true }; }
}

export async function submitLoaner(board, event, setup, result, value, ghost) {
  try {
    const { id, name } = board.profile;
    const { token } = await ensureToken(board.host, id, name);
    if (!token) return 'Local only · Profile unavailable';
    const response = await fetchWithTimeout(board.host + '/api/loaner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: id, name, token, level: board.level, ghost,
        key: event.key, modeId: event.mapId + '.' + event.modeId, setup, rules: 'stock-auto-v1',
        invalid: !!event.invalid, respawns: result.respawns, timeExtended: !!result.timeExtended,
        [event.kind]: value }),
    }, 10000);
    const data = await response.json();
    if (data.accepted && data.key === event.key && Number.isInteger(data.rank)) return 'Shared board · Best rank #' + data.rank;
    return 'Local only · ' + (data.reason || 'Run declined');
  } catch { return 'Local only · Shared board offline'; }
}

export async function loanerReplay(board, event, playerId) {
  if (!board?.host || event.key !== weeklyEvent().key) return null;
  try {
    const query = new URLSearchParams({ key: event.key, player: playerId });
    const response = await fetchWithTimeout(board.host + '/api/loaner?' + query);
    const data = await response.json();
    return response.ok && data.key === event.key && data.key === weeklyEvent().key ? data.ghost : null;
  } catch { return null; }
}
