import { validateSubmission } from './validate.js';
import { LOANER_ROADS } from './loanerRoads.js';
import { weeklyEvent, loanerExit } from '../../src/net/loanerRules.js';
import { decodeGhost, STEER_TELEPORT } from '../../src/ghost/ghostCodec.js';
import { trackKey } from '../../src/meta/trackKey.js';

// Each 10 Hz step can move at most a few 8 m segments. Follow the same
// ribbon through flyovers, checking the deck height and direction of travel.
export function onLoanerRoute(ghost, mapId) {
  const { start, direction, points } = LOANER_ROADS[mapId];
  const p = ghost.positions;
  if (Math.hypot(p[0]-start[0],p[1]-start[1],p[2]-start[2]) > 5) return false;
  const n = points.length - 1;
  let last = 0, backwards = 0;
  for (let j = 0; j < p.length; j += 3) {
    let nearest = Infinity, best = -1, dot = 0;
    const lo = j ? last - 4 : 0, hi = j ? last + 5 : n;
    for (let k = lo; k < hi; k++) {
      const i = (k + n) % n;
      const a = points[i], b = points[i+1];
      const dx = b[0]-a[0], dz = b[2]-a[2], len = dx*dx + dz*dz;
      const u = Math.max(0, Math.min(1, ((p[j]-a[0])*dx + (p[j+2]-a[2])*dz) / (len || 1)));
      const dy = p[j+1]-a[1]-u*(b[1]-a[1]);
      const d2 = (p[j]-a[0]-u*dx)**2 + (p[j+2]-a[2]-u*dz)**2;
      // Allow for the spline chord, tyre width and suspension travel.
      if (Math.abs(dy) > 4 || d2 > (Math.max(a[3], b[3])+1)**2 || d2+dy*dy >= nearest) continue;
      nearest = d2+dy*dy;
      best = i;
      if (j) dot = direction * ((p[j]-p[j-3])*dx + (p[j+2]-p[j-1])*dz) / (Math.sqrt(len) || 1);
    }
    if (best < 0) return false;
    backwards = dot < -.3 ? backwards + 1 : 0;
    if (backwards >= ghost.rate) return false;
    last = best;
  }
  return true;
}

export function validateLoaner(body, now = Date.now()) {
  const event = weeklyEvent(now);
  const fail = reason => ({ ok: false, reason });
  if (body?.key !== event.key || body.modeId !== trackKey(event.mapId, event.modeId)) return fail('wrong-event');
  if (body.setup?.car !== 'hatch' || body.setup.kit !== '0000' || body.rules !== 'stock-auto-v1'
    || body.respawns !== 0 || body.timeExtended !== false || body.invalid !== false) return fail('ineligible-run');
  const checked = validateSubmission(body);
  if (!checked.ok) return checked;
  const ghost = decodeGhost(body.ghost);
  if (ghost.rate !== 10 || ghost.steer.includes(STEER_TELEPORT)
    || Math.abs((ghost.count-1)/10 - ghost.time) > .11) return fail('invalid-replay');
  if (!onLoanerRoute(ghost, event.mapId)) return fail('outside-route');
  const timed = event.kind === 'time';
  if (!timed && ghost.time !== 120) return fail('invalid-duration');
  const exit = timed ? null : loanerExit(ghost, event.mapId);
  const value = timed ? Math.round(ghost.time * 100) / 100 : exit?.points;
  if (!value || value !== body[event.kind]) return fail(timed ? 'time-mismatch' : 'exit-mismatch');
  // Smaller sort keys win on both boards. Drift scores are stored negated.
  return { ...checked, event, sort: timed ? value : -value, exit };
}
