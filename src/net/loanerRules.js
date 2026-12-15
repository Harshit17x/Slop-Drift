import { weekKey } from '../../server/src/validate.js';
import { DriftScorer } from '../vehicle/DriftScorer.js';
import { DriftHighlight } from '../game/replayDirector.js';
import { STEER_TELEPORT } from '../ghost/ghostCodec.js';

const EVENTS = [
  { mapId: 'paper', modeId: 'drift', label: 'PaperRazzi · Drift', rule: 'Best combo with a clean exit' },
  { mapId: 'fujimi', modeId: 'drift', label: 'Fujimi · Drift', rule: 'Best linked combo with a clean exit' },
  { mapId: 'tokyo', modeId: 'underground', label: 'Tokyo · Underground Echo', rule: 'Fastest tunnel sprint' },
];
export const WEEK = 7 * 86400000;
export function weeklyEvent(now = Date.now()) {
  const week = weekKey(now);
  const index = Math.floor((Date.parse(week) - Date.UTC(2026,11,14)) / WEEK);
  const event = EVENTS[(index % 3 + 3) % 3];
  return { ...event, week, kind: event.modeId === 'drift' ? 'score' : 'time',
    key: ['loaner-v2',week,event.mapId,event.modeId].join(':') };
}

// Both sides score the same quantized poses. The standard scorer gets the same
// surface and entry rule for everyone. No uploaded points or input bonuses.
export function loanerExit(ghost, mapId) {
  if (ghost?.rate !== 10) return null;
  const { count, positions: p, rotations: q, steer, rate } = ghost;
  const scorer = new DriftScorer({ steerEntryAngleDeg: 12, confirmTime: .1 });
  const highlights = new DriftHighlight();
  const velocity = {}, forward = {}, right = {};
  const state = { velocity, forward, right };
  for (let i = 1; i < count - 1; i++) {
    if (steer[i] === STEER_TELEPORT) return null;
    const j = i * 3, k = i * 4;
    const x = q[k]/32767, y = q[k+1]/32767, z = q[k+2]/32767, w = q[k+3]/32767;
    forward.x = -2 * (x*z + w*y);
    forward.z = 2 * (x*x + y*y) - 1;
    right.x = 1 - 2 * (y*y + z*z);
    right.z = 2 * (x*z - w*y);
    velocity.x = (p[j+3] - p[j-3]) * rate / 2;
    velocity.z = (p[j+5] - p[j-1]) * rate / 2;
    state.forwardSpeed = velocity.x * forward.x + velocity.z * forward.z;
    state.upsideDown = 1 - 2 * (x*x + z*z) <= 0;
    state.impact = Math.max(0, (state.lastSpeed || 0) - Math.hypot(velocity.x, velocity.z));
    state.lastSpeed = Math.hypot(velocity.x, velocity.z);
    const drift = scorer.update(1 / rate, state, { steer: 1 });
    highlights.sample(i / rate, state, drift);
  }
  return mapId === 'fujimi' ? highlights.linked : highlights.best;
}
