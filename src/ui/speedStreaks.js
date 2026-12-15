export function speedStreaks(kmh, pulseAgeMs = Infinity, reduced = false) {
  if (reduced) return 0;
  const t = Math.max(0, Math.min(1, (kmh - 130) / 60));
  const pulse = Math.max(0, 1 - pulseAgeMs / 200);
  return Math.min(.6, .4 * t * t * (3 - 2 * t) + .3 * pulse * pulse);
}
