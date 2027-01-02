// Visible suspension: the extra body roll, pitch and heave the car model shows on top of the physics.
//
// The chassis quaternion already includes the physical lean. Follow changes in wheel compression
// with a separate, small motion of the shell so it takes a set without changing the contact forces.

export const BODY_POSE = Object.freeze({
  /** Extra attitude as a fraction of the suspension's own (0 = physics only). */
  gain: 0.5,
  rollHz: 2.5,
  pitchHz: 3,
  dampingRatio: 0.7,
  /** Extra heave as a fraction of the mean wheel compression. */
  heaveGain: 0.35,
  maxRollDeg: 3.5,
  maxPitchDeg: 2.5,
  /** Metres of jounce visible below the front and rear arch lips. */
  archFront: 0.06,
  archRear: 0.06,
  clearanceLift: 0.55,
  maxHeave: 0.035,
  /** Low-pass rate (1/s): ~0.12 s time constant. */
  rate: 8,
});

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Target extra pose from the four wheel states (order FL, FR, RL, RR, as VehicleState.wheels).
 * Only wheels in contact count; an axle with a wheel in the air adds no roll, and a car in the air
 * gets none at all (its wheels just hang at full droop).
 * @param {{contact:boolean, compression:number}[]} wheels
 * @param {{trackFront:number, trackRear:number, wheelbase:number, pivots?:{x:number,z:number}[]}} geometry
 * @param {{roll:number, pitch:number, squat:number}} out  roll/pitch in radians (ProceduralCar.setBodyDynamics
 *   convention: +roll lowers the left side, +pitch raises the nose), squat in metres (+ = up).
 */
export function bodyPoseTarget(wheels, geometry, out = { roll: 0, pitch: 0, squat: 0 }, tuning = BODY_POSE) {
  out.roll = 0;
  out.pitch = 0;
  out.squat = 0;
  if (!wheels || wheels.length < 4) return out;
  let roll = 0;
  let axles = 0;
  for (let axle = 0; axle < 2; axle++) {
    const track = axle === 0 ? geometry.trackFront : geometry.trackRear;
    const l = wheels[axle * 2];
    const r = wheels[axle * 2 + 1];
    if (!l.contact || !r.contact || !(track > 0.1)) continue;
    roll += (l.compression - r.compression) / track;
    axles++;
  }
  let front = 0;
  let nf = 0;
  let rear = 0;
  let nr = 0;
  for (let i = 0; i < 4; i++) {
    const w = wheels[i];
    if (!w.contact) continue;
    if (i < 2) { front += w.compression; nf++; } else { rear += w.compression; nr++; }
  }
  const n = nf + nr;
  if (axles > 0) out.roll = clamp((tuning.rollGain ?? tuning.gain) * roll / axles, -tuning.maxRollDeg * DEG, tuning.maxRollDeg * DEG);
  if (nf > 0 && nr > 0 && geometry.wheelbase > 0.5) {
    const slope = (rear / nr - front / nf) / geometry.wheelbase;
    out.pitch = clamp((tuning.pitchGain ?? tuning.gain) * slope, -tuning.maxPitchDeg * DEG, tuning.maxPitchDeg * DEG);
  }
  if (n > 0) out.squat = clamp(-tuning.heaveGain * (front + rear) / n, -tuning.maxHeave, tuning.maxHeave);
  // Let the shell pivot a little nearer the loaded side when an arch runs out of room.
  // Only the extra tilt can lift it. A single kerb strike must not jack up the entire car.
  if (geometry.pivots) {
    let lift = 0;
    for (let i = 0; i < 4; i++) {
      if (!wheels[i].contact) continue;
      const pivot = geometry.pivots[i];
      const drop = pivot.z * out.pitch - pivot.x * out.roll;
      const room = i < 2 ? tuning.archFront : tuning.archRear;
      const excess = wheels[i].compression - room - out.squat + drop;
      lift = Math.max(lift, Math.min(drop, excess));
    }
    out.squat = Math.min(tuning.maxHeave, out.squat + tuning.clearanceLift * lift);
  }
  return out;
}

/** Step the smoothed pose `pose` toward `target` over dt seconds. */
export function smoothBodyPose(pose, target, dt, tuning = BODY_POSE) {
  const k = 1 - Math.exp(-tuning.rate * Math.max(0, Math.min(0.1, dt)));
  pose.roll += (target.roll - pose.roll) * k;
  pose.pitch += (target.pitch - pose.pitch) * k;
  pose.squat += (target.squat - pose.squat) * k;
  return pose;
}

// Exact response of an underdamped spring to a fixed target over one frame. This also
// handles a paused tab returning with a long frame, without substeps or hidden energy.
function springAxis(pose, target, velocity, axis, hz, dampingRatio, limit, dt) {
  const omega = 2 * Math.PI * hz;
  const decay = dampingRatio * omega;
  const frequency = omega * Math.sqrt(1 - dampingRatio * dampingRatio);
  const envelope = Math.exp(-decay * dt);
  const cosine = envelope * Math.cos(frequency * dt);
  const sine = envelope * Math.sin(frequency * dt) / frequency;
  const error = pose[axis] - target[axis];
  const speed = velocity[axis];
  const next = target[axis] + error * cosine + (speed + decay * error) * sine;
  pose[axis] = clamp(next, -limit, limit);
  velocity[axis] = next === pose[axis] ? speed * cosine - (decay * speed + omega * omega * error) * sine : 0;
}

/** Exterior roll and dive settle independently. Heave stays monotone over bumps. */
export function springBodyPose(pose, target, velocity, dt, tuning = BODY_POSE) {
  if (!(dt > 0)) return pose;
  springAxis(pose, target, velocity, 'roll', tuning.rollHz, tuning.dampingRatio, tuning.maxRollDeg * DEG, dt);
  springAxis(pose, target, velocity, 'pitch', tuning.pitchHz, tuning.dampingRatio, tuning.maxPitchDeg * DEG, dt);
  pose.squat += (target.squat - pose.squat) * -Math.expm1(-tuning.rate * dt);
  return pose;
}

/** Limit the drawing of each strut to the space left under its moving arch. */
export function visibleCompression(compression, pivot, pose, clearance) {
  // In the shell's local frame, +X rises with roll and -Z rises with pitch.
  const arch = clearance + pose.squat + pivot.x * pose.roll - pivot.z * pose.pitch;
  return Math.min(compression, arch);
}

/** Resolve a nose strike around the rear axle without feeding it back into the suspension spring. */
export function clearSplitter(pose, state, world, splitter, point, result) {
  if (!splitter || !world) return pose;
  // Recorded poses have a quaternion but no separate up vector.
  const q = state.quaternion;
  const up = state.up?.y ?? 1 - 2 * (q.x * q.x + q.z * q.z);
  if (up < splitter.minUp) return pose;
  const { y, z, pivotZ, clearance, travel } = splitter;
  const c = Math.cos(pose.pitch), s = Math.sin(pose.pitch);
  const height = y * Math.cos(pose.roll);
  point.set(-y * Math.sin(pose.roll), height * c - z * s + pose.squat, height * s + z * c);
  point.applyQuaternion(state.quaternion).add(state.position);
  const gap = point.y - world.heightAt(point.x, point.z, point.y);
  if (gap >= clearance) return pose;
  const correction = Math.min(travel, (clearance - gap) / up);
  const pitch = correction / (pivotZ - z);
  result.pitch = pose.pitch + pitch;
  result.roll = pose.roll;
  result.squat = pose.squat + pivotZ * pitch;
  return result;
}
