import assert from 'node:assert/strict';
import { Input } from '../src/input/Input.js';

// Run the same device arbitration as the browser without mounting its HUD.
const pad = { steer: 0, throttle: 0, brake: 0, lookX: 0, lookY: 0 };
const input = Object.assign(Object.create(Input.prototype), {
  drivingEnabled: true,
  activePad: pad,
  readGamepad: () => pad,
  heldActions: new Map(),
  pending: new Set(),
  touchPointers: new Map(),
  steerPointer: null,
  analogSteer: false,
  look: { x: 0, y: 0 },
});

Object.defineProperty(input, 'mouseLocked', { value: false });

function check(steer, analog) {
  const state = input.update();
  assert.equal(state.steer, steer);
  assert.equal(state.analogSteer, analog);
}

pad.steer = .65;
check(.65, true);
pad.steer = 0;
check(0, true);
input.heldActions.set('steerLeft', 1);
check(-1, false);
input.heldActions.clear();
check(0, false);
input.steerPointer = 1;
input.steerValue = -1;
check(-1, true);
input.steerPointer = null;
check(0, true);
input.touchPointers.set(2, 'steerRight');
check(1, false);
console.log('Keyboard, gamepad, slider and touch arrow steering sources passed.');
