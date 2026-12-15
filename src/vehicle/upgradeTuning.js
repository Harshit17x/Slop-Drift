// Per-car performance upgrade definitions and tuning overrides.
// Pure data + helpers: no DOM, no THREE, runs in Node tests and the browser.

import { CONFIG } from '../config.js';
import { CARS } from './cars.js';
import { resolveTuning } from './tuning.js';

export const UPGRADE_SLOTS = Object.freeze([
  Object.freeze({
    id: 'engine',
    label: 'Engine & Turbo',
    summary: 'Boosts peak torque, redline RPM, and shift speed.',
    stages: Object.freeze([
      Object.freeze({ stage: 1, level: 1, cost: 350, label: 'Stage 1 Intake', torqueMult: 1.08, rpmAdd: 250, shiftMult: 0.96 }),
      Object.freeze({ stage: 2, level: 6, cost: 950, label: 'Stage 2 Twin-Scroll', torqueMult: 1.17, rpmAdd: 500, shiftMult: 0.90 }),
      Object.freeze({ stage: 3, level: 11, cost: 2200, label: 'Stage 3 Forged Build', torqueMult: 1.28, rpmAdd: 800, shiftMult: 0.80 }),
    ]),
  }),
  Object.freeze({
    id: 'tires',
    label: 'Tires & Angle Kit',
    summary: 'Improves cornering grip, drift control, and steering lock.',
    stages: Object.freeze([
      Object.freeze({ stage: 1, level: 2, cost: 320, label: 'Semi-Slick Compound', muMult: 1.05, lockAdd: 2, slideAdd: 0.03 }),
      Object.freeze({ stage: 2, level: 6, cost: 880, label: 'Wide Drift Angle Kit', muMult: 1.11, lockAdd: 4, slideAdd: 0.05 }),
      Object.freeze({ stage: 3, level: 11, cost: 2000, label: 'Pro Spec Compounds', muMult: 1.18, lockAdd: 7, slideAdd: 0.07 }),
    ]),
  }),
  Object.freeze({
    id: 'nitro',
    label: 'Nitrous System',
    summary: 'Installs or upgrades N2O tank size, boost punch, and drift refill.',
    stages: Object.freeze([
      Object.freeze({ stage: 1, level: 2, cost: 450, label: 'Dry Shot N2O Kit', capMult: 1.15, forceMult: 1.08, refillMult: 1.15 }),
      Object.freeze({ stage: 2, level: 6, cost: 1100, label: 'Dual Purge Bottle', capMult: 1.35, forceMult: 1.16, refillMult: 1.30 }),
      Object.freeze({ stage: 3, level: 11, cost: 2500, label: 'Direct-Port Cryo N2O', capMult: 1.60, forceMult: 1.25, refillMult: 1.50 }),
    ]),
  }),
  Object.freeze({
    id: 'chassis',
    label: 'Weight & Brakes',
    summary: 'Strips chassis weight and fits larger multi-piston brake rotors.',
    stages: Object.freeze([
      Object.freeze({ stage: 1, level: 2, cost: 300, label: 'Sport Pads & Stripped Trim', massMult: 0.96, brakeMult: 1.08 }),
      Object.freeze({ stage: 2, level: 6, cost: 820, label: 'Carbon Hood & 6-Pot Calipers', massMult: 0.92, brakeMult: 1.16 }),
      Object.freeze({ stage: 3, level: 11, cost: 1850, label: 'Full Cage & Carbon Ceramic', massMult: 0.87, brakeMult: 1.25 }),
    ]),
  }),
]);

export const MAX_UPGRADE_STAGE = 3;

export function getUpgradeSlot(slotId) {
  return UPGRADE_SLOTS.find((slot) => slot.id === slotId) || null;
}

export function normalizeCarUpgrades(raw) {
  const out = { engine: 0, tires: 0, nitro: 0, chassis: 0 };
  if (!raw || typeof raw !== 'object') return out;
  for (const slot of UPGRADE_SLOTS) {
    const val = Math.floor(Number(raw[slot.id]) || 0);
    out[slot.id] = Math.max(0, Math.min(MAX_UPGRADE_STAGE, val));
  }
  return out;
}

function stageSpec(slotId, stage) {
  if (!stage || stage <= 0) return null;
  const slot = getUpgradeSlot(slotId);
  return slot?.stages?.find((s) => s.stage === stage) || null;
}

/** True when the car has nitrous either from factory or from Stage 1+ Nitrous upgrade. */
export function hasCarNitro(car, upgrades = null) {
  const u = normalizeCarUpgrades(upgrades);
  return Boolean(car?.nitro || u.nitro > 0);
}

/** Nitro multipliers derived from the installed Nitrous stage. */
export function effectiveNitroStats(baseNitro, upgrades = null) {
  const u = normalizeCarUpgrades(upgrades);
  const spec = stageSpec('nitro', u.nitro);
  const capMult = spec?.capMult ?? 1;
  const forceMult = spec?.forceMult ?? 1;
  const refillMult = spec?.refillMult ?? 1;
  return {
    capacity: Math.round((baseNitro?.capacity ?? 100) * capMult),
    drainPerSecond: baseNitro?.drainPerSecond ?? CONFIG.nitro.drainPerSecond,
    refillPerSecond: (baseNitro?.refillPerSecond ?? 6) * refillMult,
    driftRefill: (baseNitro?.driftRefill ?? 9) * refillMult,
    forceMultiplier: (baseNitro?.forceMultiplier ?? 1.35) * forceMult,
  };
}

/**
 * Returns a fresh tuning override object merging the car's stock tuning with installed upgrades.
 * Safe to pass directly into Vehicle.setTuning(overrides).
 */
export function applyCarUpgrades(car, upgrades = null) {
  const base = car?.tuning || {};
  const u = normalizeCarUpgrades(upgrades);
  if (!u.engine && !u.tires && !u.chassis) return base;

  const engine = stageSpec('engine', u.engine);
  const tires = stageSpec('tires', u.tires);
  const chassis = stageSpec('chassis', u.chassis);

  const out = {
    ...base,
    drivetrain: base.drivetrain ? { ...base.drivetrain } : {},
    tire: base.tire ? { ...base.tire } : {},
    steering: base.steering ? { ...base.steering } : {},
    brakes: base.brakes ? { ...base.brakes } : {},
  };

  if (engine) {
    const baseTorque = out.drivetrain.peakTorque ?? 360;
    const baseRedline = out.drivetrain.redlineRpm ?? 7000;
    const baseLimiter = out.drivetrain.limiterRpm ?? (baseRedline + 200);
    const baseUpshift = out.drivetrain.upshiftRpm ?? (baseRedline - 250);
    const baseShift = out.drivetrain.shiftTime ?? 0.12;
    out.drivetrain.peakTorque = Math.round(baseTorque * engine.torqueMult);
    out.drivetrain.redlineRpm = baseRedline + engine.rpmAdd;
    out.drivetrain.limiterRpm = baseLimiter + engine.rpmAdd;
    out.drivetrain.upshiftRpm = baseUpshift + engine.rpmAdd;
    out.drivetrain.shiftTime = Math.max(0.03, Number((baseShift * engine.shiftMult).toFixed(3)));
  }

  if (tires) {
    const baseMu = out.tire.mu ?? 1.15;
    const baseSlide = out.tire.slideRatio ?? 0.86;
    const baseMaxLock = out.steering.maxLockDeg ?? 36;
    const baseMechLock = out.steering.mechanicalLockDeg ?? (baseMaxLock + 6);
    out.tire.mu = Number((baseMu * tires.muMult).toFixed(3));
    out.tire.slideRatio = Math.min(0.98, Number((baseSlide + tires.slideAdd).toFixed(3)));
    out.steering.maxLockDeg = baseMaxLock + tires.lockAdd;
    out.steering.mechanicalLockDeg = baseMechLock + tires.lockAdd;
  }

  if (chassis) {
    const baseMass = out.mass ?? car?.specs?.massKg ?? 1350;
    const baseBrake = out.brakes.maxForce ?? 18000;
    out.mass = Math.round(baseMass * chassis.massMult);
    out.brakes.maxForce = Math.round(baseBrake * chassis.brakeMult);
  }

  return out;
}

const clampRating = (v) => Math.max(1, Math.min(10, Number(v.toFixed(1))));

/** Computes live garage rating bars (1..10) reflecting installed upgrades. */
export function effectiveCarRatings(car, upgrades = null) {
  const base = car?.ratings || { acceleration: 6.5, topSpeed: 6.5, handling: 7.0, control: 7.5 };
  const u = normalizeCarUpgrades(upgrades);
  return {
    acceleration: clampRating(base.acceleration + u.engine * 0.42 + u.nitro * 0.25 + u.chassis * 0.18),
    topSpeed: clampRating(base.topSpeed + u.engine * 0.38 + u.nitro * 0.28 + u.chassis * 0.08),
    handling: clampRating(base.handling + u.tires * 0.40 + u.chassis * 0.26),
    control: clampRating(base.control + u.tires * 0.32 + u.chassis * 0.18),
  };
}

/** Computes dynamic class rank & badge code (e.g. B185 -> A232 -> S290). */
export function effectiveClassInfo(car, upgrades = null) {
  const u = normalizeCarUpgrades(upgrades);
  const delta = u.engine * 18 + u.tires * 14 + u.nitro * 10 + u.chassis * 12;
  const rank = (car?.classRank || 180) + delta;
  let band = 'c';
  let prefix = 'C';
  if (rank >= 285) {
    band = 's';
    prefix = 'S';
  } else if (rank >= 225) {
    band = 'a';
    prefix = 'A';
  } else if (rank >= 175) {
    band = 'b';
    prefix = 'B';
  }
  return { rank, band, code: `${prefix}${rank}` };
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const round1 = (v) => Math.round(v * 10) / 10;
const GRAVITY = 9.81;
/** Mechanical horsepower from N·m and rpm: kW = T·rpm / 9549, hp = kW · 1.341. */
const toHp = (nm, rpm) => (nm * rpm) / 7121;

/** The engine's torque (N·m) at `rpm`, from the car's own curve (same lookup as Drivetrain.torqueAt). */
function torqueAt(dt, rpm) {
  const curve = dt.torqueCurve;
  if (rpm <= curve[0][0]) return curve[0][1] * dt.peakTorque;
  for (let i = 1; i < curve.length; i += 1) {
    if (rpm <= curve[i][0]) {
      const a = curve[i - 1];
      const b = curve[i];
      return (a[1] + (b[1] - a[1]) * ((rpm - a[0]) / (b[0] - a[0] || 1))) * dt.peakTorque;
    }
  }
  return curve[curve.length - 1][1] * dt.peakTorque;
}

/** Everything the tuning screen shows, read from the physics the car actually drives with. */
function measure(car, upgrades) {
  const t = resolveTuning(applyCarUpgrades(car, upgrades));
  const dt = t.drivetrain;
  // Torque is linear between knots so power is quadratic. Include its
  // interior peaks instead of estimating peak HP from ten display samples.
  const rpms = [dt.idleRpm];
  for (const [end] of dt.torqueCurve) {
    const a = rpms.at(-1);
    const b = Math.min(end, dt.redlineRpm);
    if (b <= a) continue;
    const startTorque = torqueAt(dt, a);
    const slope = (torqueAt(dt, b) - startTorque) / (b - a);
    if (slope < 0) {
      const peak = Math.round((a - startTorque / slope) / 2);
      if (peak > a && peak < b) rpms.push(peak);
    }
    rpms.push(b);
  }
  if (rpms.at(-1) < dt.redlineRpm) rpms.push(dt.redlineRpm);
  const torque = rpms.map(rpm => Math.round(torqueAt(dt, rpm)));
  const hp = rpms.map(rpm => Math.round(toHp(torqueAt(dt, rpm), rpm)));
  const nitroFitted = hasCarNitro(car, upgrades);
  const nitro = effectiveNitroStats(CONFIG.nitro, upgrades);
  const peakHp = Math.max(...hp);
  return {
    rpms, torque, hp,
    peakHp,
    peakTorqueNm: Math.round(dt.peakTorque),
    redlineRpm: dt.redlineRpm,
    massKg: Math.round(t.mass),
    hpPerTonne: Math.round(peakHp / (t.mass / 1000)),
    grip: t.tire.mu,
    lockDeg: t.steering.maxLockDeg,
    brakeForceN: t.brakes.maxForce,
    brakeG: round1(t.brakes.maxForce / (t.mass * GRAVITY)),
    awd: Boolean(dt.awd),
    nitroFitted,
    nitroTank: nitroFitted ? nitro.capacity : 0,
    nitroMultiplier: nitroFitted ? nitro.forceMultiplier : 1,
    driftRefill: nitroFitted ? nitro.driftRefill : 0,
    nitroThrustPct: nitroFitted ? Math.round((nitro.forceMultiplier - 1) * 100) : 0,
  };
}

const signed = (value, places = 0) => {
  const n = Number(value.toFixed(places));
  return (n > 0 ? '+' : '') + n.toFixed(places);
};

/** Signed changes against the currently installed parts, including any car-specific defaults. */
export function upgradeEffect(car, upgrades, slotId) {
  const u = normalizeCarUpgrades(upgrades);
  if (!getUpgradeSlot(slotId) || u[slotId] >= MAX_UPGRADE_STAGE) return 'Maximum spec fitted';
  const a = measure(car, u);
  const b = measure(car, { ...u, [slotId]: u[slotId] + 1 });
  const diff = (key, digits) => signed(b[key] - a[key], digits);
  const percent = key => signed(100 * (b[key] / a[key] - 1), 1) + '%';
  switch (slotId) {
    case 'engine': return `${diff('peakTorqueNm')} Nm · ${diff('redlineRpm')} RPM`;
    case 'tires': return `${percent('grip')} friction · ${diff('lockDeg')}° lock`;
    case 'chassis': return `${diff('massKg')} kg · ${diff('brakeForceN')} N (${percent('brakeForceN')})`;
    case 'nitro': return `${diff('nitroTank')} tank · ${diff('nitroMultiplier', 3)}× boost · ${diff('driftRefill', 1)}/s drift`;
  }
}

let fleetRange = null;
/** Lowest and highest of each stat across every car, stock and fully upgraded, so the bars compare fairly. */
function fleet() {
  if (fleetRange) return fleetRange;
  const max = Object.fromEntries(UPGRADE_SLOTS.map((s) => [s.id, MAX_UPGRADE_STAGE]));
  const all = CARS.flatMap((car) => [measure(car, null), measure(car, max)]);
  const span = (key) => {
    const values = all.map((m) => m[key]);
    return [Math.min(...values), Math.max(...values)];
  };
  fleetRange = {
    peakHp: span('peakHp'), grip: span('grip'), lockDeg: span('lockDeg'), brakeForceN: span('brakeForceN'),
    hpPerTonne: span('hpPerTonne'), nitro: [0, Math.max(...all.map((m) => m.nitroTank * (1 + m.nitroThrustPct / 100)))],
  };
  return fleetRange;
}
const norm = (value, [lo, hi]) => (hi > lo ? clamp01(0.08 + 0.92 * ((value - lo) / (hi - lo))) : 0.5);

/**
 * The Garage // Tuning inspector from real physics: the engine's torque and power curves (car tuning +
 * installed parts), grip and steering lock, nitrous tank and thrust, weight and braking. With `previewSlot`
 * set, the same numbers for that part one stage up, so the screen can show what the next purchase buys.
 */
export function computeDynoTelemetry(car, upgrades = null, previewSlot = null) {
  const u = normalizeCarUpgrades(upgrades);
  const slotId = UPGRADE_SLOTS.some((s) => s.id === previewSlot) ? previewSlot : null;
  const canPreview = Boolean(slotId && u[slotId] < MAX_UPGRADE_STAGE);
  const nextU = canPreview ? { ...u, [slotId]: u[slotId] + 1 } : null;
  const now = measure(car, u);
  const next = nextU ? measure(car, nextU) : null;
  const f = fleet();
  const nitroScore = (m) => m.nitroTank * (1 + m.nitroThrustPct / 100);
  const gain = (a, b, unit = '', digits = 0) => a === b ? '' : `${signed(b - a, digits)}${unit}`;

  const bars = [
    {
      id: 'engine', label: 'EST. POWER',
      now: norm(now.peakHp, f.peakHp), next: next ? norm(next.peakHp, f.peakHp) : null,
      display: `${now.peakHp} HP`, deltaLabel: next ? gain(now.peakHp, next.peakHp, ' HP') : '',
    },
    {
      id: 'tires', label: 'GRIP · LOCK',
      now: norm(now.grip, f.grip), next: next ? norm(next.grip, f.grip) : null,
      display: `${now.grip.toFixed(2)}μ · ${now.lockDeg}°`,
      deltaLabel: next ? [gain(now.grip, next.grip, 'μ', 2), gain(now.lockDeg, next.lockDeg, '°')].filter(Boolean).join(' ') : '',
    },
    {
      id: 'nitro', label: 'NITROUS',
      now: norm(nitroScore(now), f.nitro), next: next ? norm(nitroScore(next), f.nitro) : null,
      display: now.nitroFitted ? `${now.nitroTank} TANK · +${now.nitroThrustPct}%` : 'NOT FITTED',
      deltaLabel: next ? (next.nitroFitted && !now.nitroFitted ? 'FITTED' : gain(now.nitroTank, next.nitroTank, ' TANK')) : '',
    },
    {
      id: 'chassis', label: 'WEIGHT · BRAKES',
      now: norm(now.brakeForceN, f.brakeForceN), next: next ? norm(next.brakeForceN, f.brakeForceN) : null,
      display: `${now.massKg} KG · ${now.brakeForceN} N`,
      deltaLabel: next && next.massKg < now.massKg ? `${next.massKg - now.massKg} KG` : '',
    },
  ].map((bar) => ({ ...bar, next: bar.next ?? bar.now }));

  return {
    upgrades: u,
    previewSlot: canPreview ? slotId : null,
    maxDynoVal: Math.max(200, Math.ceil(Math.max(...(next || now).torque, ...(next || now).hp) / 100) * 100),
    curveNow: { torque: now.torque, hp: now.hp, rpms: now.rpms, peakTorqueNm: now.peakTorqueNm, peakHp: now.peakHp, redlineRpm: now.redlineRpm },
    curveNext: next ? { torque: next.torque, hp: next.hp, rpms: next.rpms, peakTorqueNm: next.peakTorqueNm, peakHp: next.peakHp, redlineRpm: next.redlineRpm } : null,
    now,
    next,
    /** The two pins on the car: tyres (grip and lock) on the left, engine (power and torque) on the right. */
    callouts: {
      grip: now.grip, nextGrip: next ? next.grip : now.grip,
      lockDeg: now.lockDeg, nextLockDeg: next ? next.lockDeg : now.lockDeg,
      peakHp: now.peakHp, nextPeakHp: next ? next.peakHp : now.peakHp,
      peakTorqueNm: now.peakTorqueNm, nextPeakTorqueNm: next ? next.peakTorqueNm : now.peakTorqueNm,
      redlineRpm: now.redlineRpm,
    },
    /** The three plates under the dyno: drive layout, nitrous, power-to-weight. */
    switches: {
      drive: now.awd ? 'AWD' : 'RWD',
      driveOn: now.awd,
      nitroLabel: now.nitroFitted ? `ARMED · ${now.nitroTank}` : 'NOT FITTED',
      nitroOn: now.nitroFitted,
      hpPerTonne: now.hpPerTonne,
      dialNorm: norm(now.hpPerTonne, f.hpPerTonne),
    },
    bars,
  };
}
