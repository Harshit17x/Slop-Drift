import { Vehicle } from '../vehicle/Vehicle.js';
import { RaceSession } from './RaceSession.js';
import { STEER_TELEPORT } from '../ghost/ghostCodec.js';
import { formatSpeed } from '../ui/units.js';

const VORTICE_HOLD_SECONDS = .2;
const TIME_EPSILON = 1e-6;

export const TASKS = {
  hatch: 'Use power in the first half, then lift for 0.2 s. Compare road margin.',
  gt: 'Brake on approach. Release before turn-in and keep the body inside the edge.',
  thar: 'Coast for 0.3 s to settle the body, then add gas with 0.5 m to spare.',
  tokyo: 'Steer smoothly. Keep the exit to one correction or fewer.',
  raijin: 'Add power as you unwind. Hold gas with straight steering for 0.3 s.',
  strada: 'Finish braking before entry. Add power in the final third.',
  vortice: 'Coast for 0.2 s in the first half, then hold power for 0.2 s in the final third.',
  supra: 'Lift for 0.2 s near entry, then power out as you unwind.',
};

// Measure the player's commands, including short binary taps. A power sample
// counts only while moving forward. Steering comes from the filtered rack.
export class HandlingTask {
  constructor(car, width) {
    this.car = car;
    this.width = width;
    this.margin = Infinity;
    this.braked = this.lateBrake = this.early = this.lift = this.coast = 0;
    this.power = this.unwind = this.corrections = this.sign = 0;
    this.currentLift = this.currentCoast = this.currentPower = 0;
    this.exitHold = this.bestExitHold = 0;
  }
  sample(dt, progress, loc, state, controls) {
    if (progress < 0) {
      if (loc.s > 0 && controls.brake > .15 && Math.abs(state.steerAngle) < .12) this.braked += dt;
      return;
    }
    if (progress > 1) return;
    this.margin = Math.min(this.margin, loc.halfWidth - Math.abs(loc.lateral) - this.width / 2);
    const gas = controls.throttle > .25 && state.forwardSpeed > 3;
    const brake = controls.brake > .15 || controls.handbrake;
    if (brake) this.lateBrake += dt;
    if (progress <= .5 && gas) this.early += dt;
    const lifting = !gas && (this.car === 'hatch' ? this.early >= .1 && progress < .8 : progress <= .4);
    this.currentLift = lifting ? this.currentLift + dt : 0;
    this.lift = Math.max(this.lift, this.currentLift);
    const coasting = this.car === 'vortice'
      ? state.forwardSpeed > 3 && controls.throttle <= .05 && progress <= .5
      : !gas && progress < .6;
    this.currentCoast = coasting && !brake ? this.currentCoast + dt : 0;
    this.coast = Math.max(this.coast, this.currentCoast);
    if (progress < .6) return;
    const angle = state.steerAngle;
    if (Math.abs(angle) > .065) {
      if (this.sign && Math.sign(angle) !== this.sign) this.corrections++;
      this.sign = Math.sign(angle);
    }
    const poweringOut = gas && !brake && progress >= 2/3;
    if (poweringOut) this.power += dt;
    this.exitHold = poweringOut ? this.exitHold + dt : 0;
    this.bestExitHold = Math.max(this.bestExitHold, this.exitHold);
    this.currentPower = gas && !brake && Math.abs(angle) < .1 ? this.currentPower + dt : 0;
    this.unwind = Math.max(this.unwind, this.currentPower);
  }
  result() {
    const straight = this.braked >= .08 && this.lateBrake <= .05;
    const seconds = n => n.toFixed(2) + ' s';
    const [pass, detail] = {
      hatch: [this.lift >= .199, 'Lift after power ' + seconds(this.lift)],
      gt: [straight && this.margin >= 0, 'Straight braking ' + seconds(this.braked) + ' · Late ' + seconds(this.lateBrake)],
      thar: [this.coast >= .299 && this.power >= .1 && this.margin >= .5, 'Coasting ' + seconds(this.coast)],
      tokyo: [this.corrections <= 1 && this.margin >= 0, 'Exit corrections ' + this.corrections],
      raijin: [this.unwind >= .299, 'Straight power ' + seconds(this.unwind)],
      strada: [this.braked > 0 && this.lateBrake <= .05 && this.power >= .1, 'Late braking ' + seconds(this.lateBrake) + ' · Power ' + seconds(this.power)],
      vortice: [Math.min(this.coast, this.bestExitHold) + TIME_EPSILON >= VORTICE_HOLD_SECONDS,
        'Coast ' + seconds(this.coast) + ' · Exit power ' + seconds(this.bestExitHold)],
      supra: [this.lift >= .199 && this.unwind >= .1, 'Entry lift ' + seconds(this.lift) + ' · Straight power ' + seconds(this.unwind)],
    }[this.car];
    return { pass, detail, margin: this.margin };
  }
}

function feedback(task, run, previous, units) {
  const { pass, detail, margin } = task.result();
  const distance = n => (units === 'mph' ? (n * 3.28084).toFixed(1) + ' ft' : n.toFixed(1) + ' m');
  let text = (pass ? 'Goal met' : 'Try again') + ' · ' + detail + '\nLeast road margin ' + distance(margin);
  if (previous) {
    const diff = run.time - previous.time;
    text += Math.abs(previous.entry - run.entry) <= 3
      ? '\nMatched entry · ' + (diff > 0 ? '+' : '') + diff.toFixed(2) + ' s · Prior margin ' + distance(previous.margin)
      : '\nMatch the last entry within ' + formatSpeed(3, units) + ' of ' + formatSpeed(previous.entry, units);
  }
  return text;
}

export function paperSectors(world) {
  const m = world.paper.marks;
  return [
    { id: 'mill', name: 'Mill Bend', start: -172, entry: m['mill bend.from'], exit: m['mill bend'] + 20 },
    { id: 'orchard', name: 'Orchard transitions', start: m['orchard run.from'] - 142, entry: m['esses a.from'], exit: m['esses c'] + 20 },
    { id: 'windmill', name: 'Windmill Hairpin', start: m['esses c'] - 173, entry: m['windmill hairpin.from'], exit: m['windmill hairpin'] + 20 },
  ];
}

export class SectorClock {
  constructor(sectors) {
    this.sectors = sectors;
    this.results = {};
    this.prev = null;
    this.invalid = false;
  }
  sample(s, time, kmh, valid = true) {
    const d = s - this.prev;
    if (this.prev !== null && this.index < this.sectors.length) {
      const sector = this.sectors[this.index];
      const step = time - this.time;
      if (!valid || d < -.05 || d > 105 * step + 1 || step <= 0 || step > .5) this.invalid = true;
      if (this.prev < sector.entry && s >= sector.entry) {
        const f = (sector.entry - this.prev) / d;
        this.entry = this.time + f * step;
        this.inSpeed = this.kmh + f * (kmh - this.kmh);
      }
      if (this.prev < sector.exit && s >= sector.exit) {
        const f = (sector.exit - this.prev) / d;
        if (this.entry != null && !this.invalid) this.results[sector.id] = {
          time: this.time + f * step - this.entry,
          entry: this.inSpeed, exit: this.kmh + f * (kmh - this.kmh),
        };
        this.entry = null;
        this.index++;
        this.invalid = false;
      }
    } else if (this.prev === null) this.index = 0;
    this.prev = s;
    this.time = time;
    this.kmh = kmh;
  }
}

// Both recordings are timed at identical road coordinates. Exclude respawns and off-road shortcuts.
export function measureGhost(world, data) {
  if (!data || data.count < 3 || !(data.rate > 0)) return {};
  const clock = new SectorClock(paperSectors(world));
  const p = data.positions;
  const loc = {};
  for (let i = 0; i < data.count; i++) {
    const j = i * 3;
    if (i && data.steer[i] === STEER_TELEPORT) return {};
    world.locate(p[j], p[j + 2], loc, 0, p[j + 1]);
    const speed = i ? 3.6 * data.rate * Math.hypot(p[j] - p[j-3], p[j+2] - p[j-1]) : 0;
    clock.sample(loc.s, i / data.rate, speed, loc.roadId === 0 && Math.abs(loc.lateral) <= loc.halfWidth);
    if (clock.index === clock.sectors.length) break;
  }
  return clock.results;
}

export function costlySector(current, reference) {
  let worst = null;
  for (const [id, run] of Object.entries(current || {})) {
    const loss = run.time - reference?.[id]?.time;
    if (loss > (worst?.loss ?? .005)) worst = { id, loss };
  }
  return worst;
}
export function describeSector(sample, reference, units) {
  if (!sample) return 'Missed line · Keep the whole turn on the road and drive forward.';
  const speeds = 'In ' + formatSpeed(sample.entry, units) + ' · Out ' + formatSpeed(sample.exit, units);
  const raw = sample.time - reference?.time;
  const delta = Math.abs(raw) < .005 ? 0 : raw;
  const comparison = reference ? ' (' + (delta > 0 ? '+' : '') + delta.toFixed(2) + ' s vs best lap)\n'
    + 'Best lap · ' + formatSpeed(reference.entry, units) + ' → ' + formatSpeed(reference.exit, units) : '';
  return speeds + '\nGate time ' + sample.time.toFixed(2) + ' s' + comparison;
}

const clamp = v => Math.max(-1, Math.min(1, v));
// Independent local driver. No sampled poses, speed bonuses or corrections to position.
export class PaperRival {
  constructor(world, mode, quick = false) {
    this.world = world;
    this.road = world.roads[0];
    this.session = new RaceSession({ world, mode, records: {} });
    this.vehicle = new Vehicle({ world });
    this.vehicle.setAssists({ transmission: 'auto', driftAssist: true, abs: true });
    const spawn = this.session.getStartPose(world.getSpawn('loop', 40));
    const f = this.road.frameAt(world.routes.loop.startS, {});
    spawn.position.x -= 2.65 * f.rx;
    spawn.position.z -= 2.65 * f.rz;
    this.state = this.vehicle.teleport(spawn);
    this.quick = quick;
    this.loc = {}; this.target = {}; this.probe = {};
    this.controls = { handbrake: false, shift: 0, boost: false };
    this.line = this.passSide = this.stalled = this.blocked = this.reverse = 0;
    this.recoveryCount = 0;
  }
  drive(dt, other) {
    const s = this.state, v = s.speed, p = s.position;
    const loc = this.world.locate(p.x, p.z, this.loc, 0, p.y);
    const f = this.road.frameAt(loc.s + 7 + v * .45, this.target);
    let curvature = 0;
    for (let k = 5; k <= 25 + v * 1.6; k += 5) {
      curvature = Math.max(curvature, Math.abs(this.road.frameAt(loc.s + k, this.probe).curvature));
    }
    const ox = other.position.x - p.x, oz = other.position.z - p.z;
    const ahead = ox * loc.tx + oz * loc.tz;
    const side = ox * -loc.tz + oz * loc.tx;
    const near = ahead > -6 && ahead < Math.min(66, 22 + Math.max(0, v - other.speed) * 1.2) && Math.abs(side) < 7;
    const heading = s.forward.x * loc.tx + s.forward.z * loc.tz;
    const recover = Math.abs(loc.lateral) > loc.halfWidth - .5 || heading < .35;
    const room = Math.max(0, Math.min(3.1, loc.halfWidth - 1.35));
    const otherLine = loc.lateral + side;
    // Commit to one side until clear. If a defender closes it, yield before switching.
    if (!near || recover) this.passSide = 0;
    else if (!this.passSide || (ahead > 6 && room - otherLine * this.passSide < 2.5)) {
      this.passSide = Math.abs(otherLine) < .3 ? (side >= 0 ? -1 : 1) : -Math.sign(otherLine);
    }
    const goal = recover ? 0 : near ? this.passSide * room : clamp(f.curvature * 45) * .85;
    this.line += (goal - this.line) * -Math.expm1(-dt * 3.5);
    const dx = f.x + f.rx * this.line - p.x, dz = f.z + f.rz * this.line - p.z;
    const lx = dx * s.right.x + dz * s.right.z;
    const lz = dx * s.forward.x + dz * s.forward.z;
    let target = Math.min(this.quick ? 45 : 37, Math.sqrt((this.quick ? 9 : 7) / Math.max(curvature, .0001)));
    if (recover) target = 8;
    else if (near && ahead > 0 && ahead < Math.max(10, (v - other.speed) * .8) && Math.abs(side) < 2.5) {
      target = Math.min(target, Math.max(ahead > 5 ? 4 : 0, other.speed - 1));
    }
    const c = this.controls;
    c.steer = lz < 0 ? (lx < 0 ? -1 : 1) : clamp(2.4 * lx / Math.max(2, lz));
    c.throttle = v < target ? 1 : 0;
    c.brake = v > target + 1.5 ? Math.min(1, (v - target) / 5) : 0;
    // A stuck car must release the brake latch before automatic reverse engages.
    this.stalled = v < 1 && target > 0 && !this.reverse ? this.stalled + dt : 0;
    this.blocked = v < 1 ? this.blocked + dt : 0;
    if (this.stalled > 1.25 && !s.upsideDown) {
      this.reverse = 1.65;
      this.turn = c.steer < 0 ? 1 : -1;
      this.recoveryCount++;
    }
    if (this.reverse > 0) {
      c.throttle = 0;
      c.brake = this.reverse > 1.53 ? 0 : .7;
      c.steer = this.turn;
      this.reverse = Math.max(0, this.reverse - dt);
    }
    if (this.blocked > 12 || this.recoveryCount > 7) this.dnf = true;
    this.recovering = recover || this.reverse > 0;
    return c;
  }
  step(dt, other) {
    if (this.result || this.dnf) return;
    this.state = this.vehicle.step(dt, this.drive(dt, other));
    for (const event of this.session.update(dt, this.state)) if (event.type === 'finish') this.result = event.result;
  }
}

export class PaperPractice {
  constructor(world, mode, id, reference) {
    this.id = id;
    this.length = world.roads[0].length;
    this.sector = paperSectors(world).find(sec => sec.id === id);
    this.reference = reference?.[id];
    this.clock = this.sector ? new SectorClock([this.sector]) : null;
    this.rival = this.sector ? null : new PaperRival(world, mode, id === 'quick');
    this.name = this.sector?.name || (id === 'quick' ? 'Quick rival' : 'Club rival');
    this.age = 0;
  }
  update(dt, state, session, units, controls) {
    this.age += dt;
    if (this.rival) {
      this.rival.step(dt, state);
      if (session.finished) {
        const cpu = this.rival.result;
        const time = session.result?.time ?? session.elapsed;
        const winner = !cpu || time < cpu.time ? 'You win' : time === cpu.time ? 'Tie' : 'Rival wins';
        return winner + ' · ' + time.toFixed(2) + ' s' + (cpu ? '\nRival · ' + cpu.time.toFixed(2) + ' s' : this.rival.dnf ? '\nRival · DNF' : '\nRival still on course');
      }
      return this.age > 240 ? 'Time limit · ' + (this.rival.result ? 'Rival finished' : 'No finish') : '';
    }
    const loc = session._loc;
    const valid = loc.roadId === 0 && Math.abs(loc.lateral) <= loc.halfWidth && !session.wrongWay && !state.upsideDown;
    const { start, entry, exit } = this.sector;
    // The Mill approach begins on the closing straight, before the road's zero.
    const s = start < 0 && loc.s > this.length / 2 ? loc.s - this.length : loc.s;
    this.clock.sample(s, this.age, state.speedKmh, valid);
    if (s >= entry - 120) this.task?.sample(dt, (s - entry) / (exit - entry), loc, state, controls);
    if (this.clock.index) {
      const run = this.clock.results[this.id];
      let detail = describeSector(run, this.reference, units);
      if (run && this.task) {
        detail += '\n' + feedback(this.task, run, this.previous, units);
        this.attempt = { ...run, margin: this.task.margin };
      }
      return detail;
    }
    return this.age > 30 ? 'Time limit · Try the same approach again.' : '';
  }
}
