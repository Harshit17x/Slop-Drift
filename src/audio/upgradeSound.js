import { getUpgradeSlot, normalizeCarUpgrades } from '../vehicle/upgradeTuning.js';

// Intake harmonic (relative to firing rate), pipe resonance for each sleeve (Hz),
// and the full-boost compressor note (Hz) after fitting the Stage 2 turbo.
// The GT's peak is the upper exhaust rasp. The diesel keeps a much lower, rounder note.
const voices = {
  hatch:  { order: 7, pipe: [216, 152, 290], compressor: 5900 },
  gt:     { order: 6, pipe: [2050, 1260, 2360], compressor: 7200 },
  thar:   { order: 5, pipe: [110, 79, 136], compressor: 4700 },
  tokyo:  { order: 6, pipe: [154, 105, 192], compressor: 5100 },
  raijin: { order: 5, pipe: [325, 217, 410], compressor: 5750 },
  strada: { order: 4, pipe: [255, 172, 335], compressor: 4420 },
  vortice: { order: 3, pipe: [374, 241, 502], compressor: 6230 },
  supra:  { order: 5, pipe: [278, 169, 358], compressor: 4210 },
};

// Cumulative intake, twin-scroll and forged builds. Keep the actual firing sequence,
// bank balance, unequal headers, transmission and electric motor of the donor car.
function engineProfile(car, stage) {
  const base = car.sound;
  const voice = voices[car.id];
  if (!stage || !voice) return base;
  const s = base.synth;
  const turbo = stage >= 2;
  const race = stage === 3;
  const diesel = Boolean(base.clatter);
  const kit = getUpgradeSlot('engine').stages[stage-1];
  const [idle, high] = s.pulse;
  const [, q, db] = s.exhaust;
  const [lo, hi] = s.lowpass;
  const pipeHz = voice.pipe[stage-1];
  // Split collectors expose more of the alternating pulse strengths. Keep
  // the cylinder timing and header stagger intact, including the boxer.
  const split = race ? .32 : turbo ? .17 : .07;
  const profile = {
    ...base,
    intake: base.intake + (diesel ? .65 : 1.35) + (race ? .55 : 0),
    intakeOrder: voice.order,
    intakeAir: race ? .61 : turbo ? .48 : .88,
    idleRpm: car.tuning.drivetrain.idleRpm,
    afterfire: race && !diesel,
    tone: base.tone * (race ? 1.24 : turbo ? 1.04 : 1.13),
    body: base.body * (turbo ? 1.35 : 1.12),
    drive: base.drive * (race ? 1.32 : turbo ? 1.18 : 1.05),
    shiftCut: (base.shiftCut ?? car.tuning.drivetrain.shiftTime) * kit.shiftMult,
    crackle: base.crackle * (race ? 1.35 : turbo ? 1.15 : 1),
    cracklePitch: (base.cracklePitch ?? 1) * (race ? 1.08 : turbo ? .86 : .97),
    overrunBurst: !diesel && (turbo || base.overrunBurst),
    synth: {
      ...s,
      amps: s.amps.map((amp, i) => i % 2 ? amp * (1 - split) : amp),
      // A shorter pulse exposes the upper orders. Keep the diesel's filtered top end.
      pulse: [idle * (1 - stage*.08), high * (1 - stage*(diesel ? .09 : .14))],
      exhaust: [pipeHz, q + (turbo ? .32 : .12), db + (race ? 1.6 : turbo ? 2 : .9)],
      lowpass: [lo * (1 + .12*stage), Math.min(16000, hi * (1 + .09*stage))],
      drive: s.drive + stage*(diesel ? .06 : .13),
      sample: s.sample * (1 - .11*stage),
      level: s.level * (1 + .055*stage),
    },
  };
  if (turbo) {
    // Stage 2 adds forced induction to the naturally aspirated flat-six.
    // The Supra still feeds the whistle from its simulated sequential turbos.
    const full = voice.compressor * (race ? 1.16 : 1);
    profile.turbo = (base.turbo ?? .8) * (race ? 1.23 : 1.08);
    profile.turboFreq = [Math.round(full*.32), Math.round(full)];
    profile.spoolRpm = base.spoolRpm ?? [3300, 6200];
    profile.spoolLag = (base.spoolLag ?? .35) * (race ? .68 : .86);
    profile.whoosh = (base.whoosh ?? .7) * (race ? 1.36 : 1.55);
    profile.bov = base.bov ?? 'valve';
    profile.ventPitch = full / 6100;
    profile.ventHold = race ? .074 : .115;
  }
  return profile;
}

// Reuse the same synth object across nitrous changes so its cached waveforms
// survive garage comparisons. Neither tyres nor brakes change the engine note.
const profiles = new WeakMap();
export function upgradeSound(car, upgrades) {
  const { engine, nitro } = normalizeCarUpgrades(upgrades);
  if (!car.sound || (!engine && !nitro)) return car.sound;
  if (!profiles.has(car)) profiles.set(car, []);
  const engines = profiles.get(car);
  const variants = engines[engine] ??= [engineProfile(car, engine)];
  if (!variants[nitro]) {
    const base = variants[0];
    const stock = base.n2o;
    variants[nitro] = {
      ...base,
      n2o: {
        hiss: (stock?.hiss ?? 1) * (1 + .12*nitro),
        roar: (stock?.roar ?? 1.4) + .12*nitro,
        wet: nitro === 3,
        dual: nitro >= 2,
      },
    };
  }
  return variants[nitro];
}
