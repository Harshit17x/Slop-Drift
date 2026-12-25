// Controller haptic feedback & rumble synthesizer for the Web Gamepad API.
// Combines continuous physical telemetry (surface roughness, kerbs, tyre slip/drift, ABS/lockup,
// wheelspin/TC, nitrous, rev limiter, wall scrapes) with crisp transient impulses (impacts,
// landings, gear shifts, drift milestones, race countdown/checkpoints/finish).
//
// Safe in headless/Node environments and across Chromium (dual-rumble + trigger-rumble),
// Firefox/Safari (hapticActuators pulse), and unsupported controllers.

import { scrubLevel, tyreLoadScale } from '../audio/driveCues.js';
import { SURFACE, SURFACE_PROPS } from '../config.js';
import { clamp, saturate, smoothstep } from '../core/math.js';

const TAU = Math.PI * 2;
const RAD2DEG = 180 / Math.PI;
const EMPTY = Object.freeze([]);
const REFRESH_MS = 34; // ~29 Hz continuous motor refresh
const KEEP_ALIVE_MS = 95; // refresh before 140 ms duration expires even at steady state
const EFFECT_DURATION_MS = 140;
const NOISE_GATE = 0.015;
const ABS_HZ = 9; // Below half the gamepad refresh frequency so the pulses survive sampling.

function finite(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function softCap(value, knee = 0.65, max = 0.8) {
  if (value <= 0) return 0;
  if (value <= knee) return value;
  return Math.min(max, knee + (value - knee) * 0.35);
}

function gate(value) {
  const clamped = clamp(value, 0, 1);
  return clamped < NOISE_GATE ? 0 : clamped;
}

function getActuatorMode(pad) {
  const actuator = pad?.vibrationActuator;
  if (actuator && typeof actuator.playEffect === 'function') {
    const effects = Array.isArray(actuator.effects) ? actuator.effects : null;
    if (effects?.includes('trigger-rumble') || actuator.type === 'trigger-rumble') {
      return 'trigger-rumble';
    }
    if (effects ? effects.includes('dual-rumble') : (actuator.type === 'dual-rumble' || actuator.type === undefined)) {
      return 'dual-rumble';
    }
  }
  const haptics = pad?.hapticActuators;
  if (Array.isArray(haptics) && haptics.length > 0 && typeof haptics[0]?.pulse === 'function') {
    return 'pulse';
  }
  return null;
}

function playActuator(pad, { strong, weak, lt, rt }, duration = EFFECT_DURATION_MS) {
  const mode = getActuatorMode(pad);
  if (!mode) return false;
  try {
    if (mode === 'trigger-rumble') {
      const res = pad.vibrationActuator.playEffect('trigger-rumble', {
        startDelay: 0,
        duration,
        strongMagnitude: strong,
        weakMagnitude: weak,
        leftTrigger: lt,
        rightTrigger: rt,
      });
      if (res && typeof res.catch === 'function') res.catch(() => {});
      return true;
    }
    if (mode === 'dual-rumble') {
      const res = pad.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration,
        strongMagnitude: strong,
        weakMagnitude: weak,
      });
      if (res && typeof res.catch === 'function') res.catch(() => {});
      return true;
    }
    const haptics = pad.hapticActuators;
    if (haptics.length >= 2 && typeof haptics[1]?.pulse === 'function') {
      const r0 = haptics[0].pulse(strong, duration);
      const r1 = haptics[1].pulse(weak, duration);
      if (r0 && typeof r0.catch === 'function') r0.catch(() => {});
      if (r1 && typeof r1.catch === 'function') r1.catch(() => {});
    } else {
      const combined = clamp(Math.max(strong, weak * 0.85), 0, 1);
      const r0 = haptics[0].pulse(combined, duration);
      if (r0 && typeof r0.catch === 'function') r0.catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

function resetActuator(pad) {
  if (!pad) return;
  try {
    const actuator = pad.vibrationActuator;
    if (actuator) {
      if (typeof actuator.reset === 'function') {
        const res = actuator.reset();
        if (res && typeof res.catch === 'function') res.catch(() => {});
        return;
      }
      const mode = getActuatorMode(pad);
      if (mode === 'trigger-rumble' || mode === 'dual-rumble') {
        const res = actuator.playEffect(mode, {
          startDelay: 0,
          duration: 0,
          strongMagnitude: 0,
          weakMagnitude: 0,
          ...(mode === 'trigger-rumble' ? { leftTrigger: 0, rightTrigger: 0 } : null),
        });
        if (res && typeof res.catch === 'function') res.catch(() => {});
        return;
      }
    }
    const haptics = pad.hapticActuators;
    if (Array.isArray(haptics)) {
      for (const h of haptics) {
        if (typeof h?.pulse === 'function') {
          const res = h.pulse(0, 0);
          if (res && typeof res.catch === 'function') res.catch(() => {});
        }
      }
    }
  } catch {
    // Ignore disconnected or unsupported controllers.
  }
}

export class ControllerHaptics {
  /**
   * @param {{enabled?: boolean, intensity?: number, clock?: ()=>number}} [options]
   */
  constructor({ enabled = true, intensity = 1, clock } = {}) {
    this.enabled = Boolean(enabled);
    this.intensity = clamp(finite(intensity, 1), 0, 1);
    this._clock = typeof clock === 'function' ? clock : () => (globalThis.performance?.now?.() ?? Date.now());
    this._time = 0;
    this._kerbPhase = 0;
    this._wasBoosting = false;
    this._dirty = false;
    this._rumbling = false;
    this._lastPad = null;
    this._lastPadIndex = -1;
    this._lastSentAt = -Infinity;
    this._lastSent = { strong: 0, weak: 0, lt: 0, rt: 0 };
    this._bed = { strong: 0, weak: 0, lt: 0, rt: 0 };
    this._out = { strong: 0, weak: 0, lt: 0, rt: 0 };
    this._pulse = {
      strong: { value: 0, decay: 8, fresh: false },
      weak: { value: 0, decay: 8, fresh: false },
      lt: { value: 0, decay: 8, fresh: false },
      rt: { value: 0, decay: 8, fresh: false },
    };
    this._cool = Object.create(null);
    this._pendingThunder = [];
    this._previewUntil = -Infinity;
  }

  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (next === this.enabled) return;
    this.enabled = next;
    if (!next) this.silence();
  }

  setIntensity(intensity) {
    const next = clamp(finite(intensity, 1), 0, 1);
    this.intensity = next;
    if (next <= 0) this.silence();
    else this._dirty = true;
  }

  /** Immediately stop all motors and clear transient envelopes (menus, pause, blur, disconnect). */
  silence(pad = this._lastPad) {
    this._resetPulses();
    this._pendingThunder.length = 0;
    this._wasBoosting = false;
    this._previewUntil = -Infinity;
    this._dirty = false;
    this._bed.strong = this._bed.weak = this._bed.lt = this._bed.rt = 0;
    if (this._rumbling) {
      resetActuator(pad || this._lastPad);
      this._rumbling = false;
      this._lastSent.strong = this._lastSent.weak = this._lastSent.lt = this._lastSent.rt = 0;
    }
  }

  /** Notify that a pad disconnected or switched so the stale pad stops cleanly. */
  onPadDisconnected(pad) {
    if (this._rumbling && pad) resetActuator(pad);
    if (!pad || pad.index === this._lastPadIndex) {
      this._lastPad = null;
      this._lastPadIndex = -1;
      this._rumbling = false;
      this._lastSent.strong = this._lastSent.weak = this._lastSent.lt = this._lastSent.rt = 0;
    }
  }

  _resetPulses() {
    this._pulse.strong.value = 0; this._pulse.strong.fresh = false;
    this._pulse.weak.value = 0; this._pulse.weak.fresh = false;
    this._pulse.lt.value = 0; this._pulse.lt.fresh = false;
    this._pulse.rt.value = 0; this._pulse.rt.fresh = false;
  }

  _canFire(key, cooldownMs) {
    const now = this._clock();
    const last = this._cool[key] ?? -Infinity;
    if (now - last < cooldownMs) return false;
    this._cool[key] = now;
    return true;
  }

  _pushPulse(strong = 0, weak = 0, lt = 0, rt = 0, decay = 8) {
    if (!this.enabled || !(this.intensity > 0)) return;
    const apply = (ch, v) => {
      if (!(v > 0)) return;
      if (v >= ch.value) {
        ch.value = Math.min(1, v);
        ch.decay = decay;
        ch.fresh = true;
      } else {
        ch.value = Math.min(1, ch.value + v * 0.25);
        ch.decay = Math.min(ch.decay, decay);
        ch.fresh = true;
      }
    };
    apply(this._pulse.strong, strong);
    apply(this._pulse.weak, weak);
    apply(this._pulse.lt, lt);
    apply(this._pulse.rt, rt);
    this._dirty = true;
  }

  // ---------------------------------------------------------------- discrete event impulses

  /** Wall, barrier, obstacle or traffic impact in m/s (VehicleState.impact > 1.5). */
  impact(strength) {
    const s = finite(strength, 0);
    if (!(s > 1.5)) return;
    const n = clamp((s - 1.5) / 18, 0.1, 1);
    if (n <= this._pulse.strong.value * 0.9 && !this._canFire('impact', 70)) return;
    this._cool.impact = this._clock();
    const strong = 0.26 + 0.74 * Math.pow(n, 0.72);
    const weak = 0.30 + 0.70 * Math.pow(n, 0.85);
    const trig = 0.14 + 0.52 * n;
    this._pushPulse(strong, weak, trig, trig, 5.2 - 1.2 * n);
  }

  /** Jump touchdown vertical speed in m/s (VehicleState.landing > 2). */
  landing(speed) {
    const s = finite(speed, 0);
    if (!(s > 2)) return;
    if (!this._canFire('landing', 90)) return;
    const n = clamp((s - 2) / 11, 0.14, 1);
    const strong = 0.28 + 0.68 * Math.pow(n, 0.8);
    const weak = 0.14 + 0.42 * n;
    const trig = 0.12 * n;
    this._pushPulse(strong, weak, trig, trig, 8.5 - 2.5 * n);
  }

  /** Gearbox shift thump (direction > 0 upshift, < 0 downshift). */
  shift(direction = 1, redline = false) {
    if (!this._canFire('shift', 65)) return;
    if (direction > 0) {
      this._pushPulse(redline ? 0.24 : 0.15, redline ? 0.28 : 0.20, 0, redline ? 0.22 : 0.12, 18);
    } else if (direction < 0) {
      this._pushPulse(0.12, 0.18, 0.10, 0, 18);
    } else {
      this._pushPulse(0.10, 0.14, 0, 0, 20);
    }
  }

  /** Drift scorer events and style callouts (transitions, wall taps, reverse entries, wipeouts). */
  driftEvent(event, styleEvent = null) {
    const kind = styleEvent?.kind || event;
    if (!kind) return;
    if (kind === 'wallTap') {
      if (this._canFire('wallTap', 120)) this._pushPulse(0.32, 0.54, 0.10, 0.18, 10);
      return;
    }
    if (kind === 'transition') {
      if (this._canFire('transition', 110)) this._pushPulse(0.22, 0.34, 0, 0.16, 13);
      return;
    }
    if (kind === 'backward') {
      if (this._canFire('backward', 140)) this._pushPulse(0.26, 0.38, 0, 0.18, 11);
      return;
    }
    if (kind === 'drift_start') {
      if (this._canFire('driftStart', 140)) this._pushPulse(0.08, 0.15, 0, 0, 18);
      return;
    }
    if (kind === 'wipeout') {
      if (this._canFire('wipeout', 160)) this._pushPulse(0.32, 0.12, 0.12, 0, 8.5);
    }
  }

  /** Nitrous solenoid engagement kick. */
  boostIgnite() {
    if (!this._canFire('boostIgnite', 180)) return;
    this._pushPulse(0.38, 0.32, 0, 0.34, 9);
  }

  /** Named race and world cues. */
  cue(kind, intensity = 1) {
    const k = clamp(finite(intensity, 1), 0.1, 1.5);
    switch (kind) {
      case 'countdown':
        if (this._canFire('countdown', 200)) this._pushPulse(0.14, 0.20, 0, 0, 16);
        break;
      case 'go':
        this._pushPulse(0.40, 0.46, 0, 0.32, 8);
        break;
      case 'checkpoint':
      case 'lap':
        if (this._canFire('checkpoint', 120)) this._pushPulse(0.14, 0.22, 0, 0, 15);
        break;
      case 'clip':
        if (this._canFire('clip', 100)) this._pushPulse(0.12, 0.24, 0, 0.14, 16);
        break;
      case 'nearMiss':
        if (this._canFire('nearMiss', 120)) this._pushPulse(0.18, 0.30, 0, 0.15, 14);
        break;
      case 'finish':
        this._pushPulse(0.48, 0.42, 0.18, 0.18, 5.5);
        break;
      case 'bridgeSnap':
        this._pushPulse(0.58, 0.64, 0.25, 0.25, 5.5);
        break;
      case 'thunder':
        this._pushPulse(clamp(0.40 * k, 0.1, 0.56), clamp(0.12 * k, 0, 0.22), 0, 0, 4.5);
        break;
      case 'test':
        if (this._canFire('test', 110)) this._pushPulse(0.28, 0.36, 0.20, 0.20, 9);
        break;
      default:
        break;
    }
  }

  /** Schedule a thunder rumble after sound propagation delay (ticks down inside update). */
  thunder(delay = 0, gain = 1, muffle = false) {
    if (!this.enabled || !(this.intensity > 0)) return;
    const d = Math.max(0, finite(delay, 0));
    const g = clamp(finite(gain, 1) * (muffle ? 0.55 : 1), 0.1, 1);
    if (d <= 0.02) {
      this.cue('thunder', g);
      return;
    }
    if (this._pendingThunder.length >= 2) this._pendingThunder.shift();
    this._pendingThunder.push({ delay: d, gain: g });
  }

  /** Trigger a short preview pulse immediately (used from Settings UI while a controller is connected). */
  preview(pad) {
    if (!pad || !this.enabled || !(this.intensity > 0)) return false;
    this._previewUntil = this._clock() + 220;
    this.cue('test');
    this._syncPad(pad);
    return this._flush(pad, true);
  }

  // ---------------------------------------------------------------- per-frame update

  /**
   * Advance pulse envelopes, compute continuous driving beds from `state`, and dispatch to `pad`.
   * Pass `state = null` when in menus, countdown, or finish screen so only transient cues decay out.
   */
  update(dt, pad, padActive, state = null, context = null) {
    const h = clamp(finite(dt, 0), 0, 0.25);
    this._time += h;

    // Delayed thunder ticks down only while the game loop runs.
    if (this._pendingThunder.length > 0 && h > 0) {
      for (let i = this._pendingThunder.length - 1; i >= 0; i -= 1) {
        const item = this._pendingThunder[i];
        item.delay -= h;
        if (item.delay <= 0) {
          this._pendingThunder.splice(i, 1);
          if (state) this.cue('thunder', item.gain);
        }
      }
    }

    // Decay transient impulse channels (skip channels triggered this frame so slow frame rates don't swallow pulses).
    if (h > 0) {
      for (const key of ['strong', 'weak', 'lt', 'rt']) {
        const ch = this._pulse[key];
        if (ch.fresh) {
          ch.fresh = false;
          continue;
        }
        if (ch.value > 0) {
          ch.value = Math.max(0, ch.value - ch.decay * h);
        }
      }
    }

    const now = this._clock();
    const active = Boolean(pad) && (Boolean(padActive) || now < this._previewUntil);

    if (!this.enabled || !(this.intensity > 0) || !active) {
      this._wasBoosting = false;
      this._bed.strong = this._bed.weak = this._bed.lt = this._bed.rt = 0;
      if (!active || !this.enabled || !(this.intensity > 0)) {
        this._resetPulses();
        this._pendingThunder.length = 0;
      }
      if (this._rumbling) {
        resetActuator(pad || this._lastPad);
        this._rumbling = false;
        this._lastSent.strong = this._lastSent.weak = this._lastSent.lt = this._lastSent.rt = 0;
      }
      this._syncPad(pad);
      return null;
    }

    this._syncPad(pad);

    if (state) {
      const boosting = Boolean(context?.boosting ?? state.boosting);
      if (boosting && !this._wasBoosting) this.boostIgnite();
      this._wasBoosting = boosting;
      this._computeBed(h, state, context);
    } else {
      this._wasBoosting = false;
      this._bed.strong = this._bed.weak = this._bed.lt = this._bed.rt = 0;
    }

    return this._flush(pad, false);
  }

  _syncPad(pad) {
    const idx = pad ? finite(pad.index, 0) : -1;
    if (this._lastPad && (!pad || idx !== this._lastPadIndex)) {
      if (this._rumbling) resetActuator(this._lastPad);
      this._rumbling = false;
      this._lastSent.strong = this._lastSent.weak = this._lastSent.lt = this._lastSent.rt = 0;
    }
    this._lastPad = pad || null;
    this._lastPadIndex = idx;
  }

  _computeBed(dt, state, context) {
    const speed = Math.max(0, finite(state.speed, 0));
    const wheels = Array.isArray(state.wheels) ? state.wheels : EMPTY;
    let grounded = 0;
    let roughSum = 0;
    let kerbCount = 0;
    let cobbleCount = 0;
    let woodCount = 0;
    let waterCount = 0;
    let maxSlip = 0;
    let asphaltSlip = 0;
    let looseSlip = 0;
    let absCount = 0;
    let tcCount = 0;
    let lockedLoad = 0;

    for (let i = 0; i < wheels.length; i += 1) {
      const w = wheels[i];
      if (!w || !w.contact || w.load <= 0) continue;
      grounded += 1;
      const surf = finite(w.surface, SURFACE.ASPHALT) | 0;
      const props = SURFACE_PROPS[surf] || SURFACE_PROPS[SURFACE.ASPHALT];
      roughSum += finite(props.roughness, 0.02);
      if (surf === SURFACE.KERB) kerbCount += 1;
      else if (surf === SURFACE.COBBLE) cobbleCount += 1;
      else if (surf === SURFACE.WOOD) woodCount += 1;
      else if (surf === SURFACE.WATER) waterCount += 1;
      // A stopped wheel gets a steady low motor instead of the rolling slide buzz.
      if (w.locked) lockedLoad += tyreLoadScale(w);
      const slip = w.locked ? 0 : Math.max(0, finite(w.slip, 0));
      if (slip > maxSlip) maxSlip = slip;
      if (surf === SURFACE.ASPHALT || surf === SURFACE.CONCRETE || surf === SURFACE.KERB || surf === SURFACE.COBBLE) {
        if (slip > asphaltSlip) asphaltSlip = slip;
      } else if (slip > looseSlip) {
        looseSlip = slip;
      }
      if (w.absActive) absCount += 1;
      if (w.tcActive) tcCount += 1;
    }

    let strong = 0;
    let weak = 0;
    let lt = 0;
    let rt = 0;

    const speedLow = smoothstep(0.8, 8, speed);
    const speedMove = smoothstep(1.5, 16, speed);

    // ---- Surface textures, kerbs, planks and water
    if (grounded > 0) {
      this._kerbPhase = (this._kerbPhase + clamp(speed * 1.4, 14, 52) * dt) % TAU;
      if (kerbCount > 0 && speed > 1.5) {
        const k = (kerbCount / 4) * smoothstep(1.5, 14, speed);
        const pulse = 0.45 + 0.55 * Math.sin(this._kerbPhase);
        strong += k * (0.18 + 0.24 * pulse);
        weak += k * (0.16 + 0.20 * pulse);
      }
      if (cobbleCount > 0 && speed > 1.5) {
        const c = (cobbleCount / 4) * speedMove;
        const pulse = 0.55 + 0.45 * Math.sin(this._kerbPhase * 1.35);
        strong += c * 0.16 * pulse;
        weak += c * 0.20 * pulse;
      }
      if (woodCount > 0 && speed > 1.5) {
        const wd = (woodCount / 4) * speedMove;
        const pulse = 0.4 + 0.6 * Math.abs(Math.sin(this._kerbPhase * 0.65));
        strong += wd * 0.18 * pulse;
        weak += wd * 0.14 * pulse;
      }
      if (waterCount > 0 && speed > 1.2) {
        const wt = (waterCount / 4) * smoothstep(1.2, 18, speed);
        strong += wt * 0.36;
        weak += wt * 0.16;
      }
      const avgRough = roughSum / grounded;
      const roughAmt = clamp((avgRough - 0.10) / 0.65, 0, 1) * speedMove;
      if (roughAmt > 0) {
        const jitter = 0.72 + 0.28 * Math.sin(this._time * 39) * Math.sin(this._time * 67);
        strong += roughAmt * 0.36 * jitter;
        weak += roughAmt * 0.28 * jitter;
      }
      // Subtle high-speed road texture above ~115 km/h.
      weak += smoothstep(32, 72, speed) * 0.055;
    }

    // ---- Tyre slip & drifting
    const throttle = saturate(finite(state.throttle, 0));
    const driftActive = Boolean(context?.drift?.active);
    const slipDeg = Math.abs(finite(state.slipAngle, 0)) * RAD2DEG;
    if (grounded > 0) weak += scrubLevel(state, maxSlip, absCount > 0, driftActive) * .14;
    const slideAmt = clamp((slipDeg - 7) / 28, 0, 1) * smoothstep(4, 15, speed);
    const slipOver = clamp((maxSlip - 0.95) / 1.15, 0, 1) * speedLow;
    const driftFeel = Math.max(slipOver * 0.78, driftActive ? Math.max(0.24, slideAmt) : slideAmt * 0.75);
    if (grounded > 0 && driftFeel > 0) {
      weak += driftFeel * 0.32;
      strong += driftFeel * (looseSlip > asphaltSlip ? 0.16 : 0.09);
      rt += driftFeel * throttle * 0.16;
    }

    // ---- Braking, ABS pulse and lock-up on either axle
    const brake = saturate(finite(state.brake, 0));
    if (grounded > 0 && speed > 2) {
      if (lockedLoad > 0) {
        const drag = speedMove * Math.min(1, Math.sqrt(lockedLoad / 2));
        strong += .32 * drag;
        weak += .09 * drag;
        lt += .4 * drag * brake;
      } else if (absCount > 0 && brake > 0.1) {
        const absPulse = Math.sin(this._time * TAU * ABS_HZ) > -0.15 ? 1 : 0.15;
        lt += 0.52 * absPulse;
        weak += 0.16 * absPulse;
        strong += 0.09 * absPulse;
      } else if (brake > 0.08) {
        lt += brake * smoothstep(4, 28, speed) * 0.12;
      }
    }

    // ---- Nitrous sustain, TC & rev limiter
    const boosting = Boolean(context?.boosting ?? state.boosting);
    if (boosting) {
      strong += 0.20;
      weak += 0.14;
      rt += 0.28;
    }
    if (grounded > 0 && tcCount > 0 && throttle > 0.1) {
      const tcPulse = 0.55 + 0.45 * Math.sin(this._time * 74);
      rt += 0.24 * throttle * tcPulse;
      weak += 0.10 * throttle * tcPulse;
    }
    const rpmMax = finite(state.rpmMax, 0);
    const rpm = finite(state.rpm, 0);
    if (rpmMax > 1000 && rpm >= rpmMax * 1.005 && throttle > 0.5) {
      const revPulse = Math.sin(this._time * 88) > 0 ? 1 : 0;
      weak += 0.20 * revPulse;
      rt += 0.30 * revPulse;
    }

    // ---- Wall scrape
    const scrape = Math.max(0, finite(state.scrape, 0));
    if (scrape > 1.0) {
      const sc = clamp(scrape / 18, 0.15, 1);
      const grind = 0.68 + 0.32 * Math.sin(this._time * 97);
      weak += sc * 0.56 * grind;
      strong += sc * 0.30;
    }

    this._bed.strong = softCap(strong);
    this._bed.weak = softCap(weak);
    this._bed.lt = softCap(lt);
    this._bed.rt = softCap(rt);
  }

  _flush(pad, force) {
    const scale = this.enabled ? this.intensity : 0;
    const combine = (bed, pulse) => gate((Math.max(bed, pulse) + Math.min(bed, pulse) * 0.25) * scale);
    const strong = combine(this._bed.strong, this._pulse.strong.value);
    const weak = combine(this._bed.weak, this._pulse.weak.value);
    const lt = combine(this._bed.lt, this._pulse.lt.value);
    const rt = combine(this._bed.rt, this._pulse.rt.value);

    const out = this._out;
    out.strong = strong;
    out.weak = weak;
    out.lt = lt;
    out.rt = rt;

    const zero = strong === 0 && weak === 0 && lt === 0 && rt === 0;
    if (zero) {
      if (this._rumbling) {
        resetActuator(pad);
        this._rumbling = false;
        this._lastSent.strong = this._lastSent.weak = this._lastSent.lt = this._lastSent.rt = 0;
      }
      this._dirty = false;
      return out;
    }

    const now = this._clock();
    const elapsed = now - this._lastSentAt;
    const delta = Math.max(
      Math.abs(strong - this._lastSent.strong),
      Math.abs(weak - this._lastSent.weak),
      Math.abs(lt - this._lastSent.lt),
      Math.abs(rt - this._lastSent.rt),
    );
    if (!force && !this._dirty && elapsed < REFRESH_MS) return out;
    if (!force && !this._dirty && elapsed < KEEP_ALIVE_MS && delta < 0.02 && this._rumbling) return out;

    if (playActuator(pad, out, EFFECT_DURATION_MS)) {
      this._lastSentAt = now;
      this._lastSent.strong = strong;
      this._lastSent.weak = weak;
      this._lastSent.lt = lt;
      this._lastSent.rt = rt;
      this._rumbling = true;
    }
    this._dirty = false;
    return out;
  }

  dispose() {
    this.silence();
    this._lastPad = null;
    this._lastPadIndex = -1;
  }
}

export default ControllerHaptics;
