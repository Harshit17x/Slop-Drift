// Dynamic resolution: render at a fraction of the preset's pixel ratio when frames run slow, and
// creep back up once they are steady. Most of this game's frame time is GPU fill (pixels x shadowed,
// fogged, physical materials), so resolution is the cheapest knob that keeps motion smooth.

export const RENDER_SCALE = Object.freeze({
  min: 0.6,          // never below 60% of the preset's pixel ratio
  max: 1,
  slowMs: 20,        // a one-second window averaging over 20 ms (under 50 fps) steps down
  fastMs: 17.5,      // windows under 17.5 ms (vsync-bound at 60 Hz or better) count as calm
  window: 1,         // seconds per measurement window
  calmStart: 4,      // calm windows needed before stepping back up
  calmMax: 32,
});

/**
 * Sharpness floor for dynamic resolution, in render pixels per CSS pixel. CrazyGames QA found the game "blurry and
 * pixelated" on Chromebooks and phones: a slow frame dropped a 1077x606 frame to 0.6x (646x364, stretched back up),
 * and phones were already at one render pixel per CSS pixel on 2-3x screens. Now the render never drops under 0.85
 * of a CSS pixel on a standard screen or one full CSS pixel on a dense one (1.2x and up: most Chromebook panels at
 * 1.25-1.6x, every phone); Auto quality cuts shadows, trees and effects before resolution goes lower.
 */
export const PIXEL_FLOOR = Object.freeze({ standard: 0.85, dense: 1, denseFrom: 1.2 });
/** Phones and tablets on Auto: render pixels per CSS pixel at most (their screens are 2-3x; full density costs 4-9x). */
export const TOUCH_PIXEL_CAP = 1.5;

/**
 * The full render pixel ratio for a screen and a preset cap, the floor dynamic resolution stops at, and that floor as
 * a render scale (what stepRenderScale may go down to).
 * @param {number} device window.devicePixelRatio (any value: ChromeOS display size and browser zoom make it fractional)
 * @param {number} cap the preset's pixel ratio (already reduced for touch screens on Auto)
 */
export function pixelRatioBounds(device, cap) {
  const screen = device > 0 ? device : 1;
  const full = Math.max(0.5, Math.min(screen, cap));
  const floor = Math.min(full, screen >= PIXEL_FLOOR.denseFrom ? PIXEL_FLOOR.dense : PIXEL_FLOOR.standard);
  return { full, floor, minScale: Math.min(RENDER_SCALE.max, Math.max(RENDER_SCALE.min, floor / full)) };
}

export function createRenderScale() {
  return { scale: 1, time: 0, frames: 0, sum: 0, calm: 0, calmNeeded: RENDER_SCALE.calmStart, sinceUp: Infinity };
}

/**
 * Feed one frame's duration. Returns true when `state.scale` changed and the renderer should be resized.
 * Stalls over 250 ms (tab switches, loading hitches) are ignored. `minScale` is the lowest scale allowed
 * (pixelRatioBounds().minScale: the sharpness floor), never under RENDER_SCALE.min.
 */
export function stepRenderScale(state, dtMs, minScale = RENDER_SCALE.min) {
  const min = Math.min(RENDER_SCALE.max, Math.max(RENDER_SCALE.min, minScale));
  if (!(dtMs > 0) || dtMs > 250) return false;
  state.time += dtMs / 1000;
  state.sinceUp += dtMs / 1000;
  state.frames += 1;
  state.sum += dtMs;
  if (state.time < RENDER_SCALE.window) return false;
  const avg = state.sum / state.frames;
  state.time = 0;
  state.frames = 0;
  state.sum = 0;
  if (avg > RENDER_SCALE.slowMs) {
    state.calm = 0;
    if (state.scale <= min) return false;
    // Stepping straight back down after a step up: wait twice as long before trying again.
    if (state.sinceUp < 3) state.calmNeeded = Math.min(RENDER_SCALE.calmMax, state.calmNeeded * 2);
    state.scale = Math.max(min, Math.round(state.scale * 0.85 * 100) / 100);
    return true;
  }
  if (avg >= RENDER_SCALE.fastMs || state.scale >= RENDER_SCALE.max) {
    state.calm = 0;
    return false;
  }
  state.calm += 1;
  if (state.calm < state.calmNeeded) return false;
  state.calm = 0;
  state.sinceUp = 0;
  state.scale = Math.min(RENDER_SCALE.max, Math.round((state.scale + 0.1) * 100) / 100);
  return true;
}
