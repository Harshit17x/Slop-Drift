// Quantize only at presentation time. All records and eligibility use metric values.
export const speedValue = (kmh, units) => Math.round(kmh * (units === 'mph' ? 0.621371 : 1));
export function formatSpeed(kmh, units, signed = false) {
  const n = speedValue(kmh, units);
  return `${signed && n > 0 ? '+' : ''}${n} ${units === 'mph' ? 'mph' : 'km/h'}`;
}
export function distanceLabel(metres, units) {
  if (units === 'mph') return metres >= 1609.344 ? `${(metres / 1609.344).toFixed(1)} mi` : `${Math.round(metres * 3.28084)} ft`;
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
}
export function localizeUnits(text, units) {
  if (units !== 'mph' || !text) return text;
  return text.replace(/(\d+(?:\.\d+)?) km(\/h)?\b/g, (_, n, speed) =>
    speed ? formatSpeed(+n, units) : distanceLabel(+n * 1000, units));
}
