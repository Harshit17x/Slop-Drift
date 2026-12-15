// The first-drives coach: four steps that tick off as the player does them (build speed, kick the back out,
// hold the slide and bank it, then fire the nitro the drifting earned). Finished once, it never shows again; after a few runs without finishing it
// stops too, so it never nags someone who simply drives clean. Progress lives in the save store.


export const LESSON_STEPS = Object.freeze([
  Object.freeze({ id: 'speed', keys: 'Hold <kbd>W</kbd> to build speed', touch: 'Hold the gas pedal on the right to build speed' }),
  Object.freeze({ id: 'slide', keys: 'Turning into a corner, tap <kbd>Space</kbd> to kick the back out', touch: 'Turning into a corner, tap DRIFT to kick the back out' }),
  Object.freeze({ id: 'hold', keys: 'Hold <kbd>W</kbd> and steer through the bend, then straighten up to bank the points', touch: 'Hold gas and steer through the bend, then straighten up to bank the points' }),
  // Cars without the N2O kit learn where nitro comes from and pass on their next banked drift (noKit copy).
  Object.freeze({
    id: 'nitro',
    keys: 'Drifting fills your nitro. On a straight, hold <kbd>Shift</kbd> to fire it',
    touch: 'Drifting fills your nitro. On a straight, hold N2O to fire it',
    noKit: 'Drifting fills nitro. Fit the N2O kit in Garage · Tuning to fire it',
  }),
]);
export const LESSON_MAX_RUNS = 6;
const KEY = 'slopdrift.lesson';
const SPEED_KMH = 45;

export class DriftLesson {
  /**
   * @param {Storage|null} [store]
   * @param {{experienced?: boolean}} [options] experienced: a save from before the lesson existed with races
   *   already finished; those players skip it.
   */
  constructor(store = null, { experienced = false } = {}) {
    this.store = store;
    let saved = null;
    try { saved = JSON.parse(store?.getItem(KEY) || 'null'); } catch { saved = null; }
    this.step = Math.min(LESSON_STEPS.length, Math.max(0, Math.floor(Number(saved?.step) || 0)));
    this.runs = Math.max(0, Math.floor(Number(saved?.runs) || 0));
    this.done = Boolean(saved?.done) || this.step >= LESSON_STEPS.length || (!saved && experienced);
    this.showing = false;
  }

  save() {
    try { this.store?.setItem(KEY, JSON.stringify({ step: this.step, runs: this.runs, done: this.done })); } catch { /* storage blocked */ }
  }

  /** Re-read the lesson from its store (the account save arrived after this was built). */
  reload() {
    let saved = null;
    try { saved = JSON.parse(this.store?.getItem(KEY) || 'null'); } catch { saved = null; }
    if (saved) {
      this.step = Math.min(LESSON_STEPS.length, Math.max(0, Math.floor(Number(saved.step) || 0)));
      this.runs = Math.max(0, Math.floor(Number(saved.runs) || 0));
      this.done = Boolean(saved.done) || this.step >= LESSON_STEPS.length;
    }
  }

  /** A run starts (not free roam's menu idle). Returns whether the coach shows on this run. */
  startRun() {
    if (this.done) { this.showing = false; return false; }
    this.resetAttempt();
    this.runs += 1;
    if (this.runs > LESSON_MAX_RUNS) {
      this.done = true;
      this.save();
      this.showing = false;
      return false;
    }
    this.save();
    this.showing = true;
    return true;
  }

  resetAttempt() {
    this.awaitingExit = false;
    this.awaitRelease = false;
    this.cleanTime = 0;
    if (!this.done && this.step > 1) {
      this.step = 1;
      this.save();
    }
  }

  stopRun() {
    this.showing = false;
  }

  /**
   * Per frame while driving. Returns null (nothing changed), {step} when a step completes, or {step, done}
   * when it was the last one.
   * @param {{speedKmh?: number, boosting?: boolean, noKit?: boolean}} state  noKit: the car has no nitrous fitted
   * @param {{active?: boolean, event?: string|null, lastDriftScore?: number}} drift
   */
  update(state, drift) {
    if (!this.showing || this.done) return null;
    if (state.reset || state.offRoad || state.wrongWay || state.upsideDown || Math.abs(drift?.angleDeg || 0) >= 90 || drift?.event === 'wipeout') {
      this.resetAttempt();
      return null;
    }
    const aligned = state.onRoad === true && state.forward === true && Math.abs(drift?.angleDeg || 0) < 8
      && !drift?.active && !state.airborne && (state.speedKmh || 0) > 15;
    if (this.step === 0 && !(state.speedKmh >= SPEED_KMH)) return null;
    if (this.step === 1 && !drift?.active) return null;
    if (this.step === 2) {
      if (drift?.active) this.awaitingExit = false;
      if (drift?.event === 'drift_end' && drift.lastDriftScore > 0 && aligned && (!drift.outcome || drift.outcome === 'bank')) this.awaitingExit = true;
      this.cleanTime = this.awaitingExit && aligned ? this.cleanTime + Math.min(0.1, state.dt || 0) : 0;
      if (this.cleanTime < 0.25) return null;
      this.awaitRelease = Boolean(state.boosting || state.boostHeld);
    } else if (this.step === 3) {
      if (!state.straight && (state.boosting || state.boostHeld)) this.awaitRelease = true;
      if (this.awaitRelease && !state.boosting && !state.boostHeld) this.awaitRelease = false;
      if (!aligned || !state.straight || (!state.noKit && (this.awaitRelease || !state.boosting))) return null;
    }
    const step = this.step;
    this.step += 1;
    if (this.step >= LESSON_STEPS.length) this.done = true;
    this.save();
    return { step, done: this.done };
  }
}
