// Engine, gearbox and optional electric assist. Pure numbers, no allocation.
// Gear index: -1 reverse, 0 neutral, 1..N forward.

const RPM_PER_RADS = 60 / (Math.PI * 2);

function ramp(rpm, [lo, hi]) {
  return Math.min(1, Math.max(0, (rpm - lo) / (hi - lo)));
}

function spool(dt, speed, goal, rise, decay) {
  return speed + (goal - speed) * -Math.expm1(-dt / (goal > speed ? rise : decay));
}

export class Drivetrain {
  constructor(tuning) {
    this.configure(tuning);
    this.reset();
  }

  configure(tuning) {
    this.pendingGear = 0;
    this.t = tuning.drivetrain;
    this.wheelRadius = tuning.geometry.wheelRadius;
    this.gearCount = this.t.gearRatios.length;
  }

  reset() {
    this.pendingGear = 0;
    this.gear = 1;
    this.rpm = this.t.idleRpm;
    this.engineRpm = this.t.idleRpm;
    this.shiftTimer = 0;
    this.shifted = false;
    this.limiter = false;
    this.clutchEngaged = false;
    this.driveForce = 0;
    this.frontMotorDemand = 0;
    this.primary = this.secondary = this.turboLoad = 0;
  }

  ratio(gear) {
    if (gear === -1) return this.t.reverseRatio;
    if (gear <= 0) return 0;
    return this.t.gearRatios[Math.min(gear, this.gearCount) - 1];
  }

  setGear(gear) {
    const g = Math.max(-1, Math.min(this.gearCount, gear | 0));
    if (g === this.gear) return;
    this.pendingGear = 0;
    this.gear = g;
    this.shiftTimer = this.t.shiftTime;
    this.shifted = true;
  }

  torqueAt(rpm) {
    const curve = this.t.torqueCurve;
    if (rpm <= curve[0][0]) return curve[0][1] * this.t.peakTorque;
    for (let i = 1; i < curve.length; i++) {
      if (rpm <= curve[i][0]) {
        const a = curve[i - 1];
        const b = curve[i];
        const f = (rpm - a[0]) / (b[0] - a[0] || 1);
        return (a[1] + (b[1] - a[1]) * f) * this.t.peakTorque;
      }
    }
    return curve[curve.length - 1][1] * this.t.peakTorque;
  }

  wheelRpm(wheelOmega, gear) {
    // Signed against the gear: rolling backwards in a forward gear must not spin the engine up to the limiter.
    const along = gear === -1 ? -wheelOmega : wheelOmega;
    return Math.max(0, along) * this.ratio(gear) * this.t.finalDrive * RPM_PER_RADS;
  }

  // The published torque curve already includes full boost. Subtract only the
  // transient shortfall while the first turbo spools and the second joins it.
  updateTurbos(dt, throttle) {
    const t = this.t.sequentialTurbos;
    const rpm = this.engineRpm;
    const first = ramp(rpm, t.primary), second = ramp(rpm, t.secondary);
    const load = this.shiftTimer > 0 || this.limiter || !this.gear ? 0 : throttle;
    this.primary = spool(dt, this.primary, first * load, t.rise[0], t.decay);
    this.secondary = spool(dt, this.secondary, second * load, t.rise[1], t.decay);
    this.turboLoad = .62 * this.primary + .38 * this.secondary;
    return 1 - .27 * Math.max(0, first - this.primary) - .145 * Math.max(0, second - this.secondary);
  }

  // One direct-drive motor per front wheel. Each has its own low-speed force
  // limit and constant-power region, independent of the rear clutch and gears.
  frontMotorForce(speed) {
    const h = this.t.hybrid;
    if (!h) return 0;
    return this.frontMotorDemand * Math.min(h.frontMotorForce, h.frontMotorW / Math.max(1, Math.abs(speed)));
  }

  /**
   * @param {number} dt
   * @param {number} wheelOmega  Driven-wheel rolling speed, rad/s, + forward.
   * @param {number} throttle    0..1 drive demand (already mapped for reverse).
   * @param {boolean} auto
   * @param {number} shiftRequest -1, 0, +1 (manual only)
   * @param {number} boostMultiplier
   * @param {number} [spinOmega] Wheelspin on top of rolling speed, rad/s, along the selected gear (>= 0).
   *   Revs and the limiter follow it; gear choice follows road speed, so a burnout does not upshift.
   * @returns {number} Gearbox output at the tyres, N (+ forward). Excludes independent front motors.
   */
  update(dt, wheelOmega, throttle, auto, shiftRequest, boostMultiplier, spinOmega = 0) {
    const t = this.t;
    this.shifted = false;
    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);

    if (this.pendingGear && this.shiftTimer <= t.shiftTime - t.hybrid.unloadTime) {
      this.gear = this.pendingGear;
      this.pendingGear = 0;
      this.shifted = true;
    }

    const coupled = t.raceSequential || t.manualClutch;
    // Protect the gearbox against a downshift that would mechanically
    // over-rev the engine, including when the driven tyres are spinning.
    const lowerSafe = !coupled || this.gear <= 1 ||
      this.wheelRpm(wheelOmega + spinOmega, this.gear - 1) < t.limiterRpm;
    if (auto) {
      if (this.gear >= 1 && this.shiftTimer <= 0) {
        // The limiter can arrive before the shift point under traction.
        // Count normal driven slip, but ignore the excess of a burnout.
        const rpm = this.wheelRpm(wheelOmega + Math.min(spinOmega, wheelOmega * t.shiftSlip), this.gear);
        const movingForward = wheelOmega > 0;
        if (movingForward && rpm > t.upshiftRpm && this.gear < this.gearCount) {
          if (t.hybrid?.unloadTime) {
            // Cut torque in the outgoing gear so the loaded tyres can unwind
            // before the incoming clutch takes up the rest of the shift.
            this.shiftTimer = t.shiftTime;
            this.pendingGear = this.gear + 1;
          } else this.setGear(this.gear + 1);
        } else if (this.gear > 1) {
          const down = t.downshiftRpmCoast + (t.downshiftRpmPower - t.downshiftRpmCoast) * throttle;
          const lower = this.wheelRpm(wheelOmega, this.gear - 1);
          if (lowerSafe && rpm < down && lower < t.upshiftRpm - 500) this.setGear(this.gear - 1);
        }
      }
    } else if (shiftRequest !== 0 && this.shiftTimer <= 0) {
      if (shiftRequest > 0) {
        // Reverse to 1st only once the car has nearly stopped rolling back.
        if (this.gear >= 1) this.setGear(this.gear + 1);
        else if (wheelOmega * this.wheelRadius > -3) this.setGear(1);
      }
      else if (this.gear > 1 && lowerSafe) this.setGear(this.gear - 1);
    }

    const gear = this.gear;
    const ratio = this.ratio(gear);
    // Fade the front axle over the last 10% of its speed range. The rear
    // motor can use the released power without exceeding the shared budget.
    const h = t.hybrid;
    let rearW = 0;
    if (h) {
      const limit = gear === -1 ? h.reverseLimit : h.frontCutoff;
      const speed = Math.abs(wheelOmega * this.wheelRadius);
      const fade = Math.max(0, Math.min(1, (limit - speed) / (limit * 0.1)));
      this.frontMotorDemand = Math.sign(gear) * throttle * fade;
      rearW = h.powerW - 2 * h.frontMotorW * fade;
    }
    let force = 0;
    if (!gear && t.sequentialTurbos) this.updateTurbos(dt, 0);
    if (gear === -1 && h) {
      this.clutchEngaged = false;
      this.limiter = false;
      this.engineRpm = t.idleRpm;
    } else if (gear === 0) {
      this.limiter = false;
      this.clutchEngaged = false;
      this.engineRpm = t.idleRpm + throttle * (t.redlineRpm - t.idleRpm) * 0.8;
    } else {
      const wheelRpm = this.wheelRpm(wheelOmega + (gear === -1 ? -spinOmega : spinOmega), gear);
      const launch = t.idleRpm + throttle * (t.launchRpm - t.idleRpm);
      // Slip the clutch up to the requested launch speed in first or
      // reverse. Locking at idle used to drop almost 3,500 rpm on take-off.
      const coupling = coupled && Math.abs(gear) === 1 ? launch : t.idleRpm * 1.05;
      this.clutchEngaged = wheelRpm >= Math.max(t.idleRpm * 1.05, coupling);
      this.engineRpm = Math.max(wheelRpm, this.clutchEngaged ? t.idleRpm : launch);
      if (coupled) this.engineRpm = Math.min(t.limiterRpm, this.engineRpm);
      if (this.engineRpm > t.limiterRpm || (coupled && this.engineRpm === t.limiterRpm)) this.limiter = true;
      else if (this.engineRpm < t.limiterRpm - 250) this.limiter = false;

      const k = ratio * t.finalDrive / this.wheelRadius;
      const shifting = this.shiftTimer > 0;
      const direction = gear === -1 ? -1 : 1;
      const spool = t.sequentialTurbos ? this.updateTurbos(dt, throttle) : 1;
      if (!shifting && throttle > 0 && !this.limiter) {
        const engineTorque = this.torqueAt(this.engineRpm) * (t.torqueByGear?.[gear - 1] ?? 1);
        // Ramp transmitted torque as the slipping clutch takes up.
        const bite = coupled && !this.clutchEngaged ? 0.6 + 0.4 * Math.min(1, wheelRpm / coupling) : 1;
        force += engineTorque * spool * bite * throttle * k * t.efficiency * direction * boostMultiplier;
        if (h) force += Math.min(h.rearMotorTorque, rearW * RPM_PER_RADS / this.engineRpm) * throttle * k * t.efficiency;
      }
      if (!shifting && this.clutchEngaged) {
        const brakeTorque = (t.engineBrakeBase + t.engineBrakePerRpm * this.engineRpm) * (1 - throttle);
        force -= Math.sign(wheelOmega) * brakeTorque * k;
      }
    }
    const blend = 1 - Math.exp(-t.rpmSmoothing * dt);
    this.rpm += (this.engineRpm - this.rpm) * blend;
    this.driveForce = force;
    return force;
  }
}
