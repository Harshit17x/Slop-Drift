// Simplified peaked tyre curve (Pacejka-like shape without the trig).

/**
 * Normalised lateral force for a slip angle expressed in units of the peak slip angle.
 * Rises as x(2 - x) to 1 at x = 1, then decays exponentially toward `slideRatio`.
 * @param {number} x           |slip angle| / peak slip angle (>= 0)
 * @param {number} slideRatio  force fraction when fully sliding (0..1)
 * @param {number} falloff     decay rate beyond the peak, per peak-slip unit
 */
export function lateralCurve(x, slideRatio, falloff) {
  if (!(x > 0)) return 0;
  if (x <= 1) return x * (2 - x);
  return slideRatio + (1 - slideRatio) * Math.exp(-(x - 1) * falloff);
}

// The tread is stiffer lengthwise. As the tyre loses static grip, the
// sliding velocity itself sets the direction of friction (especially when
// the wheel stops turning). The force magnitude is shared by both axes.
export function combinedGrip(w, tire, loose, peak, kappaPeak, vRef, dt) {
  const tread = w.omega * w.radius - w.vLong;
  const sx = tread / (vRef * kappaPeak);
  const sy = w.slipAngle / peak;
  const s = Math.sqrt(sx * sx + sy * sy);
  w.slip = s > 1 ? 1 - tire.slipRange * Math.expm1((1 - s) / tire.slipScale) : s;
  let x = sx;
  let y = sy;
  let length = s;
  const slide = loose ? tire.gravelSlideRatio : tire.slideRatio;
  let ratio = slide;
  if (s > 1) {
    ratio += (tire.lockedFriction - ratio) * (sx * sx / (s * s));
    const mix = Math.min(1, (s - 1) / (tire.slideDirection - 1));
    x += (tread / (vRef * peak) - x) * mix;
    y += (w.vLat / (vRef * peak) - y) * mix;
    length = Math.sqrt(x * x + y * y);
  }
  const scale = length > 0 ? w.muN * lateralCurve(s, ratio, tire.falloff) / length : 0;
  const cap = w.meffY * Math.abs(w.vLat) * tire.cancelCap / dt;
  w.fx = scale * x;
  w.fy = Math.max(-cap, Math.min(cap, -scale * y));
  return s;
}
