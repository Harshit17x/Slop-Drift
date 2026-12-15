// Drift School animations: one looping top-down SVG scene per lesson step (src/game/driftLesson.js).
// SMIL keeps the car and its keys on one clock inside each <svg>, so a key lights up exactly when the
// car needs it. Keycaps carry keyboard and touch labels; hud.css shows the right one (.cc-k / .cc-t).

/** Top-down car pointing +x (animateMotion rotate="auto" turns it along the road). */
const CAR = `
  <rect x="-10" y="-5.5" width="20" height="11" rx="2.6" class="cc-body"/>
  <rect x="-2" y="-5.5" width="3.2" height="11" class="cc-stripe"/>
  <rect x="3.6" y="-4.4" width="3.6" height="8.8" rx="1.1" class="cc-glass"/>
  <rect x="-8.6" y="-4.4" width="2.4" height="8.8" rx="0.8" class="cc-glass"/>`;

/**
 * A keycap that lights on cue. `values`/`times` drive the light's opacity on the scene's clock.
 * @param {{x:number, y:number, w?:number, k:string, t:string, values:string, times:string, dur:string}} o
 */
function key({ x, y, w = 26, k, t, values, times, dur }) {
  const anim = `<animate attributeName="opacity" values="${values}" keyTimes="${times}" dur="${dur}" repeatCount="indefinite"/>`;
  return `
    <g class="cc-key${k === 'A' ? ' cc-steer' : ''}" transform="translate(${x} ${y})">
      <rect width="${w}" height="22" rx="3" class="cc-cap"/>
      <g opacity="0">${anim}<rect width="${w}" height="22" rx="3" class="cc-cap-on"/></g>
      <text x="${w / 2}" y="15" class="cc-k">${k}</text><text x="${w / 2}" y="15" class="cc-t">${t}</text>
      <g opacity="0">${anim}<text x="${w / 2}" y="15" class="cc-k cc-on">${k}</text><text x="${w / 2}" y="15" class="cc-t cc-on">${t}</text></g>
    </g>`;
}

/** A car driving `path` once per `dur`, with an extra drift angle (degrees) on the same clock. */
function car(path, dur, { angles = '0;0', times = '0;1' } = {}) {
  return `
    <g>
      <animateMotion path="${path}" dur="${dur}" rotate="auto" calcMode="linear" keyPoints="0;1" keyTimes="0;1" repeatCount="indefinite"/>
      <g><animateTransform attributeName="transform" type="rotate" values="${angles}" keyTimes="${times}" dur="${dur}" repeatCount="indefinite"/>${CAR}</g>
    </g>`;
}

/** Tyre marks drawn along `path` while the car slides (from `from` to `to` of the loop). */
function marks(path, dur, from, to) {
  return `<path d="${path}" class="cc-marks" pathLength="100" stroke-dasharray="100 100" stroke-dashoffset="100">
    <animate attributeName="stroke-dashoffset" values="100;100;${100 - to * 100};${100 - to * 100};100" keyTimes="0;${from};${to};0.97;1" dur="${dur}" repeatCount="indefinite"/>
  </path>`;
}

const svg = (body) => `<svg class="cc-scene" viewBox="0 0 240 100" aria-hidden="true">${body}</svg>`;

// Step 1: hold the throttle. Lane dashes stream past, the car leans forward, W stays lit.
const SPEED = svg(`
  <rect x="0" y="34" width="168" height="32" class="cc-road"/>
  <line x1="0" y1="50" x2="168" y2="50" class="cc-lane"><animate attributeName="stroke-dashoffset" values="0;20" dur="0.35s" repeatCount="indefinite"/></line>
  <g class="cc-streaks">
    <line x1="18" y1="43" x2="40" y2="43"/><line x1="10" y1="50" x2="42" y2="50"/><line x1="18" y1="57" x2="40" y2="57"/>
    <animate attributeName="opacity" values="0.2;0.9;0.2" dur="0.5s" repeatCount="indefinite"/>
  </g>
  <g transform="translate(84 50)"><g>${CAR}<animateTransform attributeName="transform" type="translate" values="0 0;3 0;0 0" dur="0.7s" repeatCount="indefinite"/></g></g>
  ${key({ x: 197, y: 24, k: 'W', t: 'GAS', values: '1;0.55;1', times: '0;0.5;1', dur: '1s' })}
  <text x="210" y="66" class="cc-cue">HOLD</text>`);

// Step 2: turn in, tap Space at the corner, the rear kicks out and lays rubber.
const KICK_PATH = 'M-12 80 H96 Q148 80 148 30 V-14';
const SLIDE = svg(`
  <g class="cc-turn"><path d="${KICK_PATH}" class="cc-road-line"/>
  ${marks(KICK_PATH, '3.2s', 0.42, 0.68)}
  ${car(KICK_PATH, '3.2s', { angles: '0;0;-38;-30;0;0', times: '0;0.38;0.46;0.62;0.74;1' })}</g>
  ${key({ x: 180, y: 14, k: 'A', t: '◀', values: '0;0;1;1;0;0', times: '0;0.3;0.34;0.6;0.64;1', dur: '3.2s' })}
  ${key({ x: 180, y: 50, w: 54, k: 'SPACE', t: 'DRIFT', values: '0;0;1;0;0', times: '0;0.38;0.41;0.47;1', dur: '3.2s' })}
  <text x="207" y="90" class="cc-cue">TAP<animate attributeName="opacity" values="0.3;0.3;1;0.3;0.3" keyTimes="0;0.38;0.41;0.5;1" dur="3.2s" repeatCount="indefinite"/></text>`);

// Step 3: hold gas and steer smoothly around the corner, then straighten onto the exit to bank the points.
const HOLD_PATH = 'M-12 84 C64 84 142 74 142 10 L142 -14';
const HOLD = svg(`
  <g class="cc-turn"><path d="${HOLD_PATH}" class="cc-road-line"/>
  ${marks(HOLD_PATH, '3.4s', 0.18, 0.72)}
  ${car(HOLD_PATH, '3.4s', { angles: '0;-32;-38;-28;0;0', times: '0;0.18;0.45;0.68;0.8;1' })}</g>
  <text x="68" y="42" class="cc-points">+1,200<animate attributeName="opacity" values="0;0;1;1;0" keyTimes="0;0.78;0.82;0.96;1" dur="3.4s" repeatCount="indefinite"/><animateTransform attributeName="transform" type="translate" values="0 6;0 6;0 0;0 -4;0 -4" keyTimes="0;0.78;0.84;0.96;1" dur="3.4s" repeatCount="indefinite"/></text>
  ${key({ x: 192, y: 12, w: 30, k: 'W', t: 'GAS', values: '0;1;1;0;0', times: '0;0.14;0.88;0.92;1', dur: '3.4s' })}
  ${key({ x: 192, y: 42, w: 30, k: 'A', t: '◀', values: '0;1;1;0;0', times: '0;0.18;0.68;0.74;1', dur: '3.4s' })}
  <text x="207" y="82" class="cc-cue">HOLD<animate attributeName="opacity" values="0.3;1;1;0.3;0.3" keyTimes="0;0.18;0.68;0.74;1" dur="3.4s" repeatCount="indefinite"/></text>`);

// Step 4: the slide through the bend fills the nitro bar; on the straight Shift fires it and the car flames away.
const NITRO_PATH = 'M-12 84 C42 84 58 30 112 30 L262 30';
const NITRO_DUR = '3.6s';
const NITRO = svg(`
  <path d="${NITRO_PATH}" class="cc-road-line"/>
  ${marks(NITRO_PATH, NITRO_DUR, 0.06, 0.4)}
  <g>
    <animateMotion path="${NITRO_PATH}" dur="${NITRO_DUR}" rotate="auto" calcMode="linear" keyPoints="0;0.42;1" keyTimes="0;0.6;1" repeatCount="indefinite"/>
    <g><animateTransform attributeName="transform" type="rotate" values="0;-32;-36;-10;0;0" keyTimes="0;0.15;0.4;0.55;0.6;1" dur="${NITRO_DUR}" repeatCount="indefinite"/>
      <path d="M-10 -3.5 L-24 0 L-10 3.5 Z" class="cc-flame" opacity="0"><animate attributeName="opacity" values="0;0;1;0.6;1;0.7;1;0" keyTimes="0;0.62;0.66;0.72;0.78;0.84;0.92;0.97" dur="${NITRO_DUR}" repeatCount="indefinite"/></path>
      ${CAR}
    </g>
  </g>
  <text x="8" y="12" class="cc-label">NITRO</text>
  <rect x="8" y="16" width="62" height="5" rx="2.5" class="cc-bar"/>
  <rect x="8" y="16" width="0" height="5" rx="2.5" class="cc-bar-fill"><animate attributeName="width" values="0;0;62;62;0;0" keyTimes="0;0.1;0.58;0.62;0.95;1" dur="${NITRO_DUR}" repeatCount="indefinite"/></rect>
  ${key({ x: 180, y: 56, w: 50, k: 'SHIFT', t: 'N2O', values: '0;0;1;1;0;0', times: '0;0.61;0.63;0.94;0.96;1', dur: NITRO_DUR })}
  <text x="205" y="90" class="cc-cue">HOLD<animate attributeName="opacity" values="0.3;0.3;1;1;0.3" keyTimes="0;0.61;0.63;0.94;1" dur="${NITRO_DUR}" repeatCount="indefinite"/></text>`);

/** One scene per LESSON_STEPS entry, in order. */
export const COACH_SCENES = Object.freeze([SPEED, SLIDE, HOLD, NITRO]);
/** Short headline per step, shown above the step's full instruction. */
export const COACH_TITLES = Object.freeze(['BUILD SPEED', 'KICK THE BACK OUT', 'HOLD IT, THEN BANK IT', 'DRIFT FOR NITRO']);
