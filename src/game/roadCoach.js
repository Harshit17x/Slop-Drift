// Signed route curvature, sampled over distance so the cue follows approach speed.
export function bendAhead(road, s, dir, speed) {
  if (!road?.curvature || !Number.isFinite(s)) return null;
  const spacing = road.spacing || 1;
  const limit = Math.max(8, speed * 2.9);
  for (let d = 0; d <= limit; d += 3) {
    let i = Math.round((s + d * dir) / spacing);
    if (road.closed) i = (i % road.count + road.count) % road.count;
    const turn = road.curvature[i] * dir;
    if (Math.abs(turn) > 1 / 125) return { right: turn > 0, seconds: d / Math.max(1, speed), metres: d };
  }
  return null;
}

export function drivingCue(step, bend, input, recovering, noKit) {
  const [gas, brake, drift, boost] = CONTROLS[input] || CONTROLS.keyboard;
  if (recovering) return 'Return to the road and straighten';
  if (step === 0) return gas + ' · Build speed';
  if (step === 2) return 'Straighten on the road to bank';
  if (step === 3) return bend ? 'Straighten on the next straight' : noKit ? 'Clean exit · Fit nitro in Tuning' : boost + ' · Boost on the straight';
  if (!bend) return 'Look ahead for the next bend';
  const side = bend.right ? 'RIGHT' : 'LEFT';
  return bend.seconds > 0.65 ? brake + ' · Brake for ' + side : side + ' · Tap ' + drift;
}
const CONTROLS = {
  keyboard: ['W', 'S', 'Space', 'Shift'], pad: ['RT', 'LT', 'A / Cross', 'B / Circle'],
  touch: ['Gas', 'Brake', 'Drift', 'N₂O'],
};
