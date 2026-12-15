import { smoothstep } from '../core/math.js';

// Metres per second. Keep the upper rush independent of the middle register.
export const middleWind = speed => smoothstep(110 / 3.6, 150 / 3.6, speed);

// Shared, instantaneous stage of tyre demand ahead of the sustained skid.
// Ignore longitudinal slip on a straight and leave ABS pulses to the brake cue.
export function scrubLevel(state, maxSlip, absActive, drifting) {
  if (absActive || drifting || state.airborne) return 0;
  const lateral = Math.abs(state.slipAngle || 0);
  return smoothstep(5, 14, state.speed || 0) * smoothstep(.02, .062, lateral)
    * smoothstep(.52, .87, maxSlip) * (1 - smoothstep(.93, 1.42, maxSlip));
}

// Reuse the race's road projection. No spatial search, loops or emitters to leave behind.
export class RoadPasses {
  constructor(roads, providers, tabs) {
    this.roads = roads;
    this.posts = new Map();
    for (const c of providers) {
      const groups = c.zones.map(zone => ({ s: zone.s, side: zone.side }));
      this.posts.set(c.road.id, groups);
    }
    if (tabs) {
      const groups = this.posts.get(0) || [];
      for (const tab of tabs) if (tab.tall || tab.board) groups.push({ s: tab.s, side: 0 });
      this.posts.set(0, groups);
    }
    this.reset();
  }

  reset() { this.previous = null; this.wait = 0; }

  update(state, loc, dt, audio) {
    if (!loc || !Number.isFinite(loc.s)) return;
    this.wait -= dt;
    const road = this.roads[loc.roadId];
    const s = loc.s;
    const prev = this.previous;
    this.previous = s;
    if (!road || this.id !== loc.roadId) { this.id = loc.roadId; return; }
    if (prev == null || this.wait > 0 || state.speed < 15 || state.airborne || loc.distance > loc.halfWidth + .5
        || Math.abs(loc.y - state.position.y) > 3 || Math.abs(s - prev) > state.speed * dt * 2 + 1) return;
    const lo = Math.min(prev, s), hi = Math.max(prev, s);
    const near = Math.sign(loc.lateral);
    if (!near) return;
    let range = Infinity;
    const groups = this.posts.get(this.id);
    if (groups) for (const group of groups) {
      if (group.s > lo && group.s <= hi && (!group.side || near === group.side)) {
        range = loc.halfWidth + .7 - loc.distance;
        break;
      }
    }
    if (Math.floor(lo / 28) !== Math.floor(hi / 28) && (near > 0 ? road.railRight : road.railLeft)?.[loc.index]) {
      range = Math.min(range, loc.halfWidth - loc.distance
        + (road.railInset ?? ((road.config?.shoulder ?? 1) + (road.config?.railOffset ?? .55))) + (road.escapeAt?.(loc) || 0));
    }
    if (range > 5 || range < -.5) return;
    const right = state.right;
    const pan = near * (right ? right.x * loc.rx + right.z * loc.rz : 1);
    const strength = smoothstep(15, 46, state.speed) * (1 - smoothstep(1, 5, range));
    if (strength <= .04) return;
    audio.passBy?.(pan, strength);
    this.wait = .4;
  }
}
