// Camera direction for run replays: which shot plays when, and where each shot's camera sits. Pure math on
// plain {x, y, z} objects, so it can be tested without Three.js; Game.js feeds it poses from GhostPlayer.
//
// Shots cycle so a replay never sits on one angle: a chase cam behind the car, a trackside camera planted
// beside the road ahead that pans as the car passes, a low camera near the apex, and a high wide shot.

export const SHOT_KINDS = Object.freeze(['chase', 'trackside', 'low', 'heli']);
const MIN_SHOT = 3.5;
const MAX_SHOT = 6.5;

/** Deterministic 0..1 noise for a shot index, so the same replay always cuts the same way. */
function noise(i, seed) {
  const x = Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Plan the cuts for a replay of `duration` seconds: [{ start, end, kind }], covering 0..duration with no gaps.
 * The first shot is always the chase cam (the start makes sense from behind); no kind plays twice in a row.
 */
export function planShots(duration, seed = 1) {
  const shots = [];
  if (!(duration > 0)) return shots;
  let t = 0;
  let i = 0;
  let last = null;
  while (t < duration) {
    let kind = i === 0 ? 'chase' : SHOT_KINDS[Math.floor(noise(i, seed) * SHOT_KINDS.length)];
    if (kind === last) kind = SHOT_KINDS[(SHOT_KINDS.indexOf(kind) + 1) % SHOT_KINDS.length];
    const length = MIN_SHOT + noise(i + 100, seed) * (MAX_SHOT - MIN_SHOT);
    // Never leave a sliver of a shot at the end: fold it into this one.
    const end = duration - (t + length) < MIN_SHOT ? duration : t + length;
    shots.push({ start: t, end, kind });
    last = kind;
    t = end;
    i += 1;
  }
  return shots;
}

/**
 * Which part of a run to replay after the finish: the best lap of a multi-lap event (lap times add up to the
 * run's clock, which is also the ghost's), the whole run otherwise. Null when there is nothing to show.
 * @param {number[]|undefined} laps  lap times in seconds (RaceSession result.laps)
 * @param {number} duration          the recording's length in seconds
 */
export function lapWindow(laps, duration) {
  if (!(duration > 0)) return null;
  const times = Array.isArray(laps) ? laps.filter((t) => Number.isFinite(t) && t > 0) : [];
  if (times.length < 2) return { start: 0, end: duration };
  let best = 0;
  for (let i = 1; i < times.length; i += 1) if (times[i] < times[best]) best = i;
  const start = times.slice(0, best).reduce((sum, t) => sum + t, 0);
  if (start >= duration) return { start: 0, end: duration };
  return { start, end: Math.min(duration, start + times[best]) };
}

/** The shot playing at `time` (clamped to the plan). */
export function shotAt(shots, time) {
  if (!shots.length) return null;
  for (let i = 0; i < shots.length; i += 1) if (time < shots[i].end) return shots[i];
  return shots[shots.length - 1];
}

/** Car heading as a unit vector on the ground, from its quaternion (the car faces -Z). */
export function headingOf(q) {
  const fx = -2 * (q.x * q.z + q.w * q.y);
  const fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
  const len = Math.hypot(fx, fz) || 1;
  return { x: fx / len, z: fz / len };
}

/**
 * Where the camera is and what it looks at for `shot` at `time`.
 * @param {{kind: string, start: number}} shot
 * @param {(t: number) => {position: {x,y,z}, quaternion: {x,y,z,w}}} poseAt  the replay's pose at any time
 * @param {number} time
 * @returns {{eye: {x,y,z}, target: {x,y,z}, fov: number}}
 */
export function shotCamera(shot, poseAt, time) {
  const now = poseAt(time);
  const p = now.position;
  const f = headingOf(now.quaternion);
  const side = { x: -f.z, z: f.x }; // to the car's right
  const target = { x: p.x, y: p.y + 0.8, z: p.z };
  switch (shot.kind) {
    case 'trackside': {
      // Planted where the car will be 2.5 s into the shot, 9 m off to the side: it comes at us, then away.
      const at = poseAt(shot.start + 2.5);
      const h = headingOf(at.quaternion);
      return { eye: { x: at.position.x - h.z * 9, y: at.position.y + 1.8, z: at.position.z + h.x * 9 }, target, fov: 48 };
    }
    case 'low': {
      // Close to the road at the shot's midpoint, just off the line: big wheels, big slide.
      const at = poseAt(shot.start + 1.6);
      const h = headingOf(at.quaternion);
      return { eye: { x: at.position.x + h.z * 4.5 + h.x * 3, y: at.position.y + 0.55, z: at.position.z - h.x * 4.5 + h.z * 3 }, target: { ...target, y: p.y + 0.5 }, fov: 56 };
    }
    case 'heli':
      return { eye: { x: p.x - f.x * 16 + side.x * 6, y: p.y + 13, z: p.z - f.z * 16 + side.z * 6 }, target, fov: 50 };
    case 'chase':
    default:
      return { eye: { x: p.x - f.x * 7.5, y: p.y + 2.6, z: p.z - f.z * 7.5 }, target: { x: p.x + f.x * 6, y: p.y + 0.9, z: p.z + f.z * 6 }, fov: 62 };
  }
}

// Ephemeral metadata only. Older ghosts still play in full without a bookmark.
export class DriftHighlight {
  constructor() {
    this.best = null;
    this.linked = null;
    this.reset(0);
  }

  reset(time) {
    this.cut = time;
    this.entry = this.chainStart = null;
    this.pending = null;
    this.transitions = 0;
  }

  sample(t, state, drift, hud) {
    if (!drift || !Number.isFinite(t)) return;
    if (hud?.wrongWay || hud?.offRoad || hud?.offRoadFor > 0 || state.impact > 4
      || state.airborne || state.upsideDown || drift.event === 'wipeout') {
      this.reset(t);
      return;
    }
    if (drift.active) {
      if (drift.event === 'drift_start') {
        this.entry = this.chainStart = t;
        this.transitions = 0;
      }
      if (drift.event === 'transition' && this.chainStart !== null) {
        this.entry = this.chainStart;
        this.transitions++;
      }
      this.pending = null;
      return;
    }
    if (drift.event === 'drift_end') {
      if (drift.outcome === 'bank' && drift.bankEvent?.slide > 0 && this.entry !== null) {
        this.pending = { start: Math.max(this.cut, this.entry - 1.6, t - 10), exit: t,
          points: drift.bankEvent.combo || drift.bankEvent.slide, transitions: this.transitions };
      }
      this.entry = null;
    }
    if (!this.pending) return;
    if (!(state.forwardSpeed > 3) || Math.abs(drift.angleDeg) > 16) {
      this.reset(t);
      return;
    }
    const p = this.pending;
    if (t - p.exit < 0.65) return;
    const candidate = { ...p, end: t };
    if (!this.best || p.points > this.best.points) this.best = candidate;
    if (p.transitions && (!this.linked || p.points > this.linked.points)) this.linked = candidate;
    this.pending = null;
  }

  window(ghost) {
    if (!this.best || !ghost?.count || !(ghost.rate > 0)) return null;
    const { start, end } = this.best;
    return end - start > 2 && end <= (ghost.count - 1) / ghost.rate ? { start, end } : null;
  }
}
