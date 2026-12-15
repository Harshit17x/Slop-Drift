// Mill Bend's outside hit pays normal drift points immediately. Its additional
// bank waits for a clean forward exit. Gate speed is interpolated at crossing.
export const EXIT_BONUS = 200;
export const EXIT_DISTANCE = 20;
export const CLEAN_EXIT_SECONDS = 0.5;

export function millKey(session, carId, upgrades, settings) {
  return ['mill', session.routeKey, session.dir, carId,
    upgrades.engine, upgrades.tires, upgrades.nitro, upgrades.chassis,
    settings.handling, Number(settings.driftAssist), Number(settings.abs), settings.transmission].join(':');
}

export class MillExit {
  constructor(world) {
    this.road = world.roads[0];
    const marks = world.paper.marks;
    this.entry = marks['mill bend.from'];
    this.end = marks['mill bend'];
    this.gate = this.end + EXIT_DISTANCE;
    this.loc = {};
    this.reset();
  }

  reset() {
    this.last = null;
    this.tracking = false;
    this.pending = false;
    this.clean = 0;
    this.crossing = null;
  }

  step(dt, state, drift, clip, session) {
    if (dt <= 0) return null;
    const { x, z, y } = state.position;
    const loc = this.loc;
    const valid = this.road.locate(x, z, loc, y) && session.dir === 1 && session.roadId === 0
      && !session.finished && !session.timedOut && !session.wrongWay && !session.offRoad
      && !state.airborne && !state.upsideDown && !(state.impact > 0 || state.scrape > 0.1)
      && drift.event !== 'wipeout' && drift.outcome !== 'expired' && Math.abs(drift.angleDeg) < 88
      && loc.distance <= loc.halfWidth && Math.abs(loc.y - y) < 2
      && state.velocity.x * loc.tx + state.velocity.z * loc.tz > 1;
    if (!valid) { this.reset(); return null; }
    const s = loc.s;
    const prev = this.last;
    const prevSpeed = this.speed;
    this.last = s;
    this.speed = state.speedKmh;
    if (prev === null) return null;
    const jump = s - prev;
    if (jump < -0.05 || jump > 1 + state.speed * dt * 1.6) { this.reset(); return null; }
    if (prev < this.entry && s >= this.entry) this.tracking = true;
    if (!this.tracking) return null;
    if (clip?.precise && clip.roadId === 0 && s <= this.end) this.pending = true;
    if (s >= this.end) {
      const aligned = !drift.active && Math.abs(drift.angleDeg) < 10
        && state.forward.x * loc.tx + state.forward.z * loc.tz > 0.89;
      this.clean = aligned ? this.clean + (prev < this.end ? dt * (s - this.end) / jump : dt) : 0;
      if (prev < this.gate && s >= this.gate) {
        if (!aligned) { this.reset(); return null; }
        this.crossing = prevSpeed + (this.speed - prevSpeed) * (this.gate - prev) / jump;
      }
      if (this.crossing !== null) {
        if (!aligned || s > this.gate + 35) { this.reset(); return null; }
        if (this.clean >= CLEAN_EXIT_SECONDS) {
          const event = { speedKmh: this.crossing, bonus: this.pending ? EXIT_BONUS : 0 };
          this.reset();
          return event;
        }
      }
    }
    return null;
  }
}
