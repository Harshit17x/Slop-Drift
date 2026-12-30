import * as THREE from 'three';
import { cockpitEye, COCKPIT_REAR_LAYER } from './Cockpit.js';
import { CONFIG } from '../config.js';
import { clamp, damp, dampFactor, smoothstep, wrapAngle } from '../core/math.js';

export const CAMERA_MODES = Object.freeze(['chase', 'far', 'hood', 'cockpit']);
/** Maps that also offer the Diorama Cam: a high long-lens view that makes the world read as a model on a table. */
const DIORAMA_MAPS = Object.freeze(['paper', 'pixel', 'clay']);

/** The camera modes the C key cycles through on this world. */
export function cameraModesFor(world) {
  return DIORAMA_MAPS.includes(world?.config?.map) ? [...CAMERA_MODES, 'diorama'] : CAMERA_MODES;
}

// Look into the opening, above the fixed rear wing on the GT3.
const ENGINE_VIEWS = {
  gt:     { y: .92, z:  1.25, yaw: 2.77, elevation: 1.13, width: 1.85, height: 1.32 },
  strada: { y: .82, z:  1.23, yaw: 2.78, elevation: .88, width: 1.84, height: 1.34 },
  vortice: { y: .76, z: 1.29, yaw: 2.92, elevation: .98, width: 1.72, height: 1.25 },
  thar:   { y: 1.16,z: -1.37, yaw: .32, elevation: .86, width: 2.1, height: 1.48 },
  tokyo:  { y: .8,  z: -1.4,  yaw: .32, elevation: .8, width: 2.08, height: 1.5 },
  raijin: { y: .84, z: -1.51, yaw: .32, elevation: .81, width: 2.08, height: 1.5 },
  default:{ y: .87, z: -1.48, yaw: .32, elevation: .76, width: 2.23, height: 1.56 },
};

const MODE_LABELS = Object.freeze({ chase: 'CHASE', far: 'FAR', hood: 'HOOD', cockpit: 'COCKPIT', diorama: 'DIORAMA' });
const UP = new THREE.Vector3(0, 1, 0);
const ROLL_AXIS = new THREE.Vector3(0, 0, 1);
const PITCH_AXIS = new THREE.Vector3(1, 0, 0);

/**
 * Chase-camera tuning. Kept together so the whole feel reads as one unit:
 * `yaw*` controls how quickly the camera swings behind a slide, `*Rate` values are
 * exponential approach rates (1/s) and are frame-rate independent.
 */
const TUNING = Object.freeze({
  yawRateLow: 7.2,
  yawRateHigh: 5.2,
  yawMaxRateLow: 7.0,
  yawMaxRateHigh: 4.6,
  slopeRate: 3.8,
  distanceRate: 3.0,
  heightRate: 3.2,
  lateralRate: 4.6,
  rollRate: 5.2,
  driftAttack: 7.5,
  driftRelease: 2.4,
  boostAttack: 16,
  boostRelease: 3.4,
  gRate: 6.5,
  longitudinalRate: 5.5,
  // The short chase arm still needs room for the tail at the end of a slick-tyre stop.
  brakingLimit: 1.2,
  accelerationLimit: 1,
  distancePerG: .8,
  tiltPerG: .011,
  headTravelPerG: .035,
  fovAttack: 6.2,
  fovRelease: 2.7,
  // How much of the slide the camera keeps in frame: 0 = pure travel direction,
  // 1 = pure nose. A lower hold shows the car's angle without losing the nose.
  noseHold: 0.34,
  noseHoldDrift: 0.14,
  yawLook: 0.04,
  yawLookMax: 0.12,
  lateralG: 0.22,
  lateralSlip: 0.018,
  lateralMax: 0.55,
  rollG: 0.03,
  rollYaw: 0.012,
  rollMax: 0.06,
  anchorYRate: 16,
  speedFovStart: 6,
  speedFovEnd: 58,
  driftFov: 3.2,
  boostFov: 5.5,
  chaseDistance: 6.0,
  chaseDistanceGain: 1.8,
  chaseHeight: 2.12,
  chaseHeightGain: -0.2,
  farDistance: 11.4,
  farDistanceGain: 1.8,
  farHeight: 4.55,
  farHeightGain: 0.4,
  // Diorama Cam: about 40 degrees down from far back, through a long lens, like photographing a paper model.
  dioramaDistance: 30,
  dioramaDistanceGain: 6,
  dioramaHeight: 25,
  dioramaHeightGain: 3,
  dioramaFov: 27,
  driftPull: 0.55,
  driftLift: 0.1,
  boostPull: 0.35,
});

const position = new THREE.Vector3();
const target = new THREE.Vector3();
const offset = new THREE.Vector3();
const lookMatrix = new THREE.Matrix4();
const desiredQuaternion = new THREE.Quaternion();
const lookQuaternion = new THREE.Quaternion();
const euler = new THREE.Euler();
const showcaseFwd = new THREE.Vector3();
const showcaseRight = new THREE.Vector3();
const showcaseUp = new THREE.Vector3();
const showcaseLook = new THREE.Vector3();

/**
 * Follows the car. Exterior views trail the direction of travel rather than the nose, so in a
 * drift you see the car rotate inside the frame while the camera keeps looking where it is
 * actually going. Lateral acceleration shifts and banks the camera, and speed pulls it back
 * and opens the field of view. Interior views are bolted to the chassis with a little
 * smoothing. The same rig orbits a point for the menu and the finish screen.
 */
export class CameraRig {
  constructor({ world }) {
    this.world = world;
    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fovBase, 1, 0.12, 9000);
    this.mode = 'chase';
    this.yaw = 0; // smoothed heading the exterior camera sits behind
    this.slope = 0; // smoothed road pitch
    this.anchorY = 0; // suspension-smoothed car height
    this.distance = TUNING.chaseDistance;
    this.height = TUNING.chaseHeight;
    this.lateral = 0; // smoothed sideways offset through a corner
    this.roll = 0; // smoothed camera bank
    this.drift = 0; // smoothed 0..1 slide strength
    this.boost = 0; // smoothed 0..1 nitro
    this.gLat = 0; // smoothed lateral acceleration (g)
    this.gLong = 0;
    this.lastG = 0;
    this.previousG = 0;
    this.latSpeed = 0; // smoothed sideways velocity (m/s)
    this.yawRate = 0; // smoothed chassis yaw rate (rad/s)
    this.fov = CONFIG.camera.fovBase;
    /** Driver's eye in car space (set from CarVisual.cockpitEye when the car changes). */
    this.cockpitEye = (({ x, y, z }) => ({ x, y: y + 0.13, z }))(cockpitEye('drift'));
    this.shake = 0;
    this.shakeEnabled = true;
    this.compactChase = true;
    this.speedFovStrength = 1;
    this.launchInertia = false;
    this.launchTime = 0;
    this.launchOffset = 0;
    this.kick = 0; // redline-shift tilt, decays to 0
    this.kickVel = 0;
    this.orbitAngle = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.blendTime = 1;
    this.blendFromPosition = new THREE.Vector3();
    this.lastCarPosition = new THREE.Vector3();
    this.blendFromQuaternion = new THREE.Quaternion();
    this.interiorQuaternion = new THREE.Quaternion();
    this.needsSnap = true;
    this.clock = 0;
  }

  get label() {
    return MODE_LABELS[this.mode];
  }

  setMode(mode) {
    if (!cameraModesFor(this.world).includes(mode) || mode === this.mode) return;
    this.mode = mode;
    this.startBlend(true);
  }

  cycle() {
    const modes = cameraModesFor(this.world);
    this.setMode(modes[(modes.indexOf(this.mode) + 1) % modes.length]);
  }

  /** Ease from wherever the camera is now into whatever it is asked to show next. */
  startBlend(followCar = false) {
    this.blendFollowsCar = followCar;
    this.resetMotion();
    this.blendFromPosition.copy(this.camera.position);
    this.blendFromQuaternion.copy(this.camera.quaternion);
    this.blendTime = 0;
  }

  /** Drop all smoothing on the next update (after a teleport or respawn). */
  resetMotion() {
    this.kickVel = this.kick = this.shake = 0;
    this.launchTime = this.launchOffset = 0;
    this.gLong = this.lastG = this.previousG = 0;
  }

  launch() {
    if (this.launchInertia && this.mode === 'chase') this.launchTime = 1;
  }

  snap() {
    this.resetMotion();
    this.needsSnap = true;
  }

  addShake(amount) {
    if (this.shakeEnabled) this.shake = Math.min(0.9, Math.max(this.shake, amount));
  }

  /** A redline upshift jolts the camera: a quick nose-up tilt that springs back. */
  shiftKick(amount = 1) {
    if (this.shakeEnabled && this.mode === 'chase' && this.shake < 0.3) {
      this.kickVel = Math.min(0.72, this.kickVel + 0.72 * amount);
    }
  }

  resize(width, height) {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  setQuality(quality) {
    const farClip = THREE.MathUtils.clamp(Number(quality?.farClip ?? 9000), 3200, 9000);
    if (this.camera.far !== farClip) {
      this.camera.far = farClip;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * @param {number} dt
   * @param {import('../core/contracts.js').VehicleState} state
   * @param {{freeLook?: {x:number,y:number,active:boolean}, lookBack?: boolean}} input
   */
  follow(dt, state, input = null) {
    this.clock += dt;
    const planarSpeed = Math.hypot(state.velocity.x, state.velocity.z);
    const forward = state.forward;
    const lookBack = Boolean(input?.lookBack);
    const freeLook = input?.freeLook?.active ? input.freeLook : null;
    const snap = this.needsSnap;
    // Carry the start of a driving camera transition with the car. At 100 km/h
    // a fixed world-space blend would leave the eye metres behind the seat.
    if (!snap && this.blendFollowsCar && this.blendTime < 1) {
      this.blendFromPosition.sub(this.lastCarPosition).add(state.position);
    }
    this.lastCarPosition.copy(state.position);
    // Ease back along the orbit after release, including when looking behind the car.
    const recenter = snap ? 0 : Math.exp(-9 * dt);
    this.lookYaw = freeLook ? freeLook.x : this.lookYaw * recenter;
    this.lookPitch = freeLook ? freeLook.y : this.lookPitch * recenter;
    const speedT = smoothstep(TUNING.speedFovStart, TUNING.speedFovEnd, planarSpeed);

    // ---- slide detection: the angle between where the nose points and where the car is going
    const noseYaw = Math.atan2(forward.x, -forward.z);
    let wantedYaw = noseYaw;
    let travelYaw = noseYaw;
    let slipYaw = 0;
    let driftTarget = 0;
    const sliding = planarSpeed > 1.8 && state.forwardSpeed > 0.4;
    if (sliding) {
      travelYaw = Math.atan2(state.velocity.x, -state.velocity.z);
      slipYaw = wrapAngle(noseYaw - travelYaw);
      driftTarget = smoothstep(0.1, 0.6, Math.abs(slipYaw)) * smoothstep(4, 16, planarSpeed);
    }
    this.drift = snap
      ? driftTarget
      : damp(this.drift, driftTarget, driftTarget > this.drift ? TUNING.driftAttack : TUNING.driftRelease, dt);
    if (sliding) {
      // Keep a slice of the nose so the front wheels stay in shot at big angles.
      const noseHold = TUNING.noseHold - TUNING.noseHoldDrift * this.drift;
      const travelWeight = smoothstep(2, 9, planarSpeed);
      wantedYaw = noseYaw + wrapAngle(travelYaw + slipYaw * noseHold - noseYaw) * travelWeight;
    }

    // Smooth the forces that move the camera so a single bump or curb cannot kick it.
    const boostTarget = state.boosting && state.wheelsOnGround > 0 ? 1 : 0;
    this.boost = snap
      ? boostTarget
      : damp(this.boost, boostTarget, boostTarget > this.boost ? TUNING.boostAttack : TUNING.boostRelease, dt);
    this.gLat = snap ? clamp(state.gLat, -2.2, 2.2) : damp(this.gLat, clamp(state.gLat, -2.2, 2.2), TUNING.gRate, dt);
    if (dt > 0) {
      // A median of three rejects a one-frame kerb strike before it can move the view.
      const sample = state.airborne ? 0 : clamp(state.gLong || 0, -TUNING.brakingLimit, TUNING.accelerationLimit);
      const median = clamp(this.lastG, Math.min(this.previousG, sample), Math.max(this.previousG, sample));
      this.previousG = this.lastG;
      this.lastG = sample;
      this.gLong = damp(this.gLong, median, TUNING.longitudinalRate, dt);
    }
    this.latSpeed = snap
      ? clamp(state.lateralSpeed, -18, 18)
      : damp(this.latSpeed, clamp(state.lateralSpeed, -18, 18), TUNING.gRate, dt);
    this.yawRate = snap
      ? clamp(state.yawRate, -3.5, 3.5)
      : damp(this.yawRate, clamp(state.yawRate, -3.5, 3.5), TUNING.gRate, dt);

    // Look a little into the corner; lateral acceleration points at the corner's centre,
    // so this is what makes a turn-in feel deliberate without guessing from yaw rate.
    const look = clamp(this.gLat * TUNING.yawLook, -TUNING.yawLookMax, TUNING.yawLookMax)
      * smoothstep(2, 10, planarSpeed);
    wantedYaw = wrapAngle(wantedYaw + look);

    const wantedSlope = clamp(forward.y, -0.45, 0.45);
    if (snap) {
      this.yaw = wantedYaw;
      this.slope = wantedSlope;
      this.anchorY = state.position.y;
      this.blendTime = 1;
      this.interiorQuaternion.copy(state.quaternion);
    } else {
      // Faster at low speed so parking and hairpins stay connected, calmer at top speed.
      const yawRate = TUNING.yawRateHigh + (TUNING.yawRateLow - TUNING.yawRateHigh) * (1 - speedT);
      const maxYaw = TUNING.yawMaxRateHigh + (TUNING.yawMaxRateLow - TUNING.yawMaxRateHigh) * (1 - speedT);
      const step = clamp(wrapAngle(wantedYaw - this.yaw) * dampFactor(yawRate, dt), -maxYaw * dt, maxYaw * dt);
      this.yaw = wrapAngle(this.yaw + step);
      this.slope = damp(this.slope, wantedSlope, TUNING.slopeRate, dt);
      // A fast spring on height soaks up suspension chatter and crests without letting the car
      // leave the frame; the small velocity term keeps big jumps from lagging behind.
      this.anchorY = damp(this.anchorY, state.position.y + state.velocity.y * 0.03, TUNING.anchorYRate, dt);
    }

    // ---- framing
    const far = this.mode === 'far';
    const diorama = this.mode === 'diorama';
    const surge = lookBack || diorama ? 0 : this.gLong;
    if (!this.shakeEnabled || this.shake >= 0.3) this.kick = this.kickVel = 0;
    // Only the first second after GO can excite this longitudinal damper.
    if (!this.launchInertia || state.brake || state.handbrake || (this.launchOffset > .01 && !state.throttle)) {
      this.launchTime = 0; // A lift or braking ends the launch. Reapplying power cannot retrigger it.
    }
    this.launchTime = Math.max(0, this.launchTime - dt);
    const pull = this.launchTime
      ? 0.32 * smoothstep(0, 4, planarSpeed) * this.launchTime * (state.throttle || 0) : 0;
    this.launchOffset = damp(this.launchOffset, pull, 10, dt);
    const chaseGain = this.compactChase ? TUNING.chaseDistanceGain : 2.8;
    const distanceTarget = diorama
      ? TUNING.dioramaDistance + TUNING.dioramaDistanceGain * speedT
      : (far ? TUNING.farDistance : TUNING.chaseDistance)
        + (far ? TUNING.farDistanceGain : chaseGain) * speedT
        + TUNING.driftPull * this.drift + TUNING.boostPull * this.boost;
    const heightTarget = diorama
      ? TUNING.dioramaHeight + TUNING.dioramaHeightGain * speedT
      : (far ? TUNING.farHeight : TUNING.chaseHeight)
        + (far ? TUNING.farHeightGain : TUNING.chaseHeightGain) * speedT
        + TUNING.driftLift * this.drift;
    const lateralTarget = lookBack ? 0 : clamp(
      -this.gLat * TUNING.lateralG - this.latSpeed * TUNING.lateralSlip,
      -TUNING.lateralMax,
      TUNING.lateralMax,
    ) * smoothstep(5, 22, planarSpeed);
    // The physics yaw rate is positive for a left turn, so negate it to bank with gLat.
    const rollTarget = lookBack ? 0 : clamp(
      this.gLat * TUNING.rollG - this.yawRate * TUNING.rollYaw,
      -TUNING.rollMax,
      TUNING.rollMax,
    ) * smoothstep(4, 18, planarSpeed);

    if (snap) {
      this.distance = distanceTarget;
      this.height = heightTarget;
      this.lateral = lateralTarget;
      this.roll = 0;
      this.shake = 0;
    } else {
      this.distance = damp(this.distance, distanceTarget, TUNING.distanceRate, dt);
      this.height = damp(this.height, heightTarget, TUNING.heightRate, dt);
      this.lateral = damp(this.lateral, lateralTarget, TUNING.lateralRate, dt);
      this.roll = damp(this.roll, rollTarget, TUNING.rollRate, dt);
    }

    const speedFov = CONFIG.camera.fovSpeedGain * this.speedFovStrength
      * (this.mode === 'chase' ? smoothstep(TUNING.speedFovStart, 51, planarSpeed) : speedT);
    let fovTarget;
    if (this.mode === 'hood' || this.mode === 'cockpit') {
      const cockpit = this.mode === 'cockpit';
      const interiorSpeedFov = speedFov * (cockpit ? 0.55 : 0.8);
      this.interiorQuaternion.slerp(state.quaternion, 1 - Math.exp(-22 * dt));
      // Bonnet camera follows each car's own seat height (a fixed point floated over the GT3 R's roof
      // and sat inside the 4x4's cowl); for the hatch this is the old (0, 1.3, -0.6).
      if (this.mode === 'hood') offset.set(0, this.cockpitEye.y + 0.09, this.cockpitEye.z - 0.84);
      // Driver's eye in the seat (chassis space plus the chassis' 0.13 m ride height).
      else offset.set(this.cockpitEye.x, this.cockpitEye.y, this.cockpitEye.z);
      offset.z += surge * TUNING.headTravelPerG;
      position.copy(offset).applyQuaternion(state.quaternion).add(state.position);
      // In the seat the head tips a little down, so the dash, the wheel and the hands sit in view.
      const headTilt = cockpit && !lookBack ? (this.cockpitEye.pitch ?? -0.1) : 0;
      euler.set(this.lookPitch + headTilt + surge * TUNING.tiltPerG, this.lookYaw + (lookBack ? Math.PI : 0), 0, 'YXZ');
      desiredQuaternion.copy(this.interiorQuaternion).multiply(lookQuaternion.setFromEuler(euler));
      fovTarget = CONFIG.camera.fovBase + interiorSpeedFov + (cockpit ? 7 : 3) + 4.5 * this.boost;
    } else {
      const yaw = this.yaw + (lookBack ? Math.PI : 0) - this.lookYaw;
      // At GO the optional launch pull fills only the part the tyres have yet to supply.
      const launch = this.mode === 'chase' && !lookBack ? this.launchOffset * (1 - Math.max(0, surge)) : 0;
      const distance = this.distance + surge * TUNING.distancePerG + launch;
      const pitchLift = -this.lookPitch * distance;
      const dirX = Math.sin(yaw);
      const dirZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = Math.sin(yaw);
      const lateral = this.lateral * (lookBack ? 0.35 : 1);
      // Behind a climbing car the road is lower, so the camera drops with the slope to keep the
      // horizon in view. Nitro and slides pull it back a touch for a wider, faster frame.
      position.set(
        state.position.x - dirX * distance + rightX * lateral,
        this.anchorY + this.height - this.slope * distance * (lookBack ? -0.7 : 0.7) + pitchLift,
        state.position.z - dirZ * distance + rightZ * lateral,
      );
      const floor = this.world.heightAt(position.x, position.z, state.position.y) + 0.85;
      if (position.y < floor) position.y = floor;
      if (this.world.cave) {
        const cave = this.world.cave;
        const loc = this.caveLoc || (this.caveLoc = {});
        if (this.world.roads[cave.roadId].locate(position.x, position.z, loc) && !loc.beyondEnd
          && loc.s >= cave.s0 - 2 && loc.s <= cave.s1 + 2 && loc.distance <= cave.shellHalf + 6) {
          const ceil = loc.y + cave.shellHeight - 1.6;
          if (position.y > ceil) position.y = ceil;
        }
      }
      // Tokyo: keep the chase camera under the Parkade deck above (beams ~4.2 m) and tunnel trusses (4.24 m).
      if (this.world.tokyoObstacleHash) {
        const ground = state.position.y - 0.45;
        const pk = this.world.parkade;
        let roof = null;
        if (pk?.rise) {
          const px = state.position.x - pk.cx;
          const pz = state.position.z - pk.cz;
          const inside = ((px * pk.ax + pz * pk.az) / 67) ** 2 + ((px * pk.bx + pz * pk.bz) / 41) ** 2 < 1;
          if (inside && ground < 6 * pk.rise - 0.8) roof = ground + 3.9; // the top deck (7F) is open sky
        }
        if (roof === null && ground < -2) roof = ground + 3.7; // below the city fill: a tunnel
        if (roof !== null && position.y > roof) position.y = roof;
      }

      const lead = diorama ? 6 + Math.min(10, planarSpeed * 0.2) : 4.2 + Math.min(8, planarSpeed * 0.12) + this.drift * 1.2;
      target.set(
        state.position.x + dirX * lead,
        this.anchorY + 1.02 + this.slope * lead * (lookBack ? -1 : 1) + this.drift * 0.12,
        state.position.z + dirZ * lead,
      );
      lookMatrix.lookAt(position, target, UP);
      desiredQuaternion.setFromRotationMatrix(lookMatrix);
      if (surge !== 0) {
        desiredQuaternion.multiply(lookQuaternion.setFromAxisAngle(PITCH_AXIS, surge * TUNING.tiltPerG));
      }
      if (this.roll !== 0) {
        desiredQuaternion.multiply(lookQuaternion.setFromAxisAngle(ROLL_AXIS, this.roll));
      }
      // Damped spring for the shift kick (about a quarter of a second).
      this.kickVel += (-this.kick * 220 - this.kickVel * 22) * dt;
      this.kick += this.kickVel * dt;
      if (Math.abs(this.kick) > 1e-4) {
        desiredQuaternion.multiply(lookQuaternion.setFromAxisAngle(PITCH_AXIS, this.kick * 0.9));
        desiredQuaternion.multiply(lookQuaternion.setFromAxisAngle(ROLL_AXIS, this.kick * 0.5));
      }
      fovTarget = diorama
        ? TUNING.dioramaFov + 0.25 * speedFov
        : CONFIG.camera.fovBase + speedFov + TUNING.driftFov * this.drift + TUNING.boostFov * this.boost;
    }

    // Looking back from the seat: the headrest, seat and cage would fill the view, so drop their layer.
    if (this.mode === 'cockpit' && lookBack) this.camera.layers.disable(COCKPIT_REAR_LAYER);
    else this.camera.layers.enable(COCKPIT_REAR_LAYER);
    this.applyShake(dt, state);
    this.finish(dt, fovTarget);
    // Shorten the blended chase arm when reversing along a wall or drifting
    // around a shop corner. Start at cabin height to ignore the road deck.
    if(this.mode==='far'||this.mode==='chase'){
      const w=this.world,focus=state.position,eye=this.camera.position;
      const dx=eye.x-focus.x,dy=eye.y-focus.y-.9,dz=eye.z-focus.z;
      const steps=Math.ceil(Math.hypot(dx,dy,dz)/.45);
      const hit=this.wallContact||={};
      let safe=1;
      // Static obstacles (every map; Tokyo solids are height-aware, trees and rocks elsewhere are 2D).
      if(w.collideObstacle)for(let i=1;i<=steps;i++){
        const t=i/steps;
        if(w.collideObstacle(focus.x+dx*t,focus.y+.9+dy*t,focus.z+dz*t,.24,hit).hit){safe=(i-1)/steps;break;}
      }
      // Terrain: a few samples along the arm, so a hillside or cave wall never swallows the camera.
      // (Skipped when the car itself reads as under the terrain, e.g. a tunnel or bad height data.)
      const open=focus.y+.9>=w.heightAt(focus.x,focus.z,focus.y)+.2;
      for(let k=1;open&&k<=5;k++){
        const t=k/5;if(t>=safe)break;
        const x=focus.x+dx*t,z=focus.z+dz*t;
        if(focus.y+.9+dy*t<w.heightAt(x,z,focus.y)+.2){safe=(k-1)/5;break;}
      }
      if(safe<1)eye.set(focus.x+dx*safe,focus.y+.9+dy*safe,focus.z+dz*safe);
    }
  }

  /** Slow orbit around a point (menu backdrop, finish screen). */
  orbit(dt, focus, { radius = 9, height = 3.2, speed = 0.12 } = {}) {
    this.clock += dt;
    this.orbitAngle += speed * dt;
    position.set(focus.x + Math.cos(this.orbitAngle) * radius, focus.y + height, focus.z + Math.sin(this.orbitAngle) * radius);
    const floor = this.world.heightAt(position.x, position.z, focus.y) + 1.2;
    if (position.y < floor) position.y = floor;
    target.set(focus.x, focus.y + 0.9, focus.z);
    lookMatrix.lookAt(position, target, UP);
    desiredQuaternion.setFromRotationMatrix(lookMatrix);
    this.shake = 0;
    this.finish(dt, CONFIG.camera.fovBase - 8);
  }

  /** Keep the camera on the road while the Home car turns in place. */
  home(dt, { position, forward }) {
    const { aspect } = this.camera;
    const portrait = aspect <= 1;
    this.showcase(dt, position, {
      baseYaw: Math.atan2(forward.x, -forward.z),
      yawOffset: -0.68,
      pitchOffset: 0.05,
      // Back up on narrower screens to fit the full turn, including the GT3 wing.
      radius: portrait ? Math.max(13, 6.5 / aspect) : Math.max(11, 19.5 / aspect),
      shiftRight: portrait ? 0 : 3.1,
      shiftUp: portrait ? 1.1 : 0.1,
      fov: portrait ? 52 : 38,
    });
  }

  /** Aim at the real part in model space. The stage is the clear rectangle between the UI controls. */
  inspectPart(dt, car, slot, orbit, frame) {
    const { model, carId } = car;
    const point = showcaseLook;
    let yaw, elevation, width, height;
    if (slot === 'engine') {
      const view = ENGINE_VIEWS[carId] || ENGINE_VIEWS.default;
      point.set(0, view.y, view.z);
      ({ yaw, elevation, width, height } = view);
    } else if (slot === 'nitro') {
      point.copy(car.nitrousStand.position);
      point.y += .44;
      yaw = 1.8;
      elevation = .18;
      width = 1.07;
      height = 1.06;
    } else {
      const wheel = model.wheelPivots.get('frontRight');
      const brake = slot === 'chassis';
      point.copy(wheel.position).add(model.wheels.get('frontRight').position);
      point.x += .1;
      yaw = brake ? 1.55 : 1.02;
      elevation = brake ? .08 : .21;
      width = brake ? .88 : 1.3;
      height = brake ? .74 : 1.02;
    }
    model.localToWorld(point);
    const angle = yaw + orbit.yaw;
    const pitch = clamp(elevation + orbit.pitch, .06, 1.13);
    // Stay near the car on small screens so trackside props can't obscure the part.
    const span = Math.min(6.8, Math.max(width / frame.width, height / frame.height));
    const radius = Math.min(4.8, span / (2 * Math.tan(39 * Math.PI / 360)));
    const fov = 2 * Math.atan(span / (2 * radius)) * 180 / Math.PI;
    // Offset the aim as well as the eye, keeping the part centred regardless of the tray height.
    const flat = Math.cos(pitch);
    position.set(Math.sin(angle) * flat, Math.sin(pitch), -Math.cos(angle) * flat)
      .applyQuaternion(model.quaternion).multiplyScalar(radius).add(point);
    showcaseFwd.subVectors(point, position).normalize();
    showcaseRight.crossVectors(showcaseFwd, UP).normalize();
    showcaseUp.crossVectors(showcaseRight, showcaseFwd);
    const shift = showcaseRight.multiplyScalar(-frame.x * span).addScaledVector(showcaseUp, frame.y * span);
    position.add(shift);
    target.copy(point).add(shift);
    // The tray can move the optical centre downwards on short screens.
    const clearance = this.world.heightAt(position.x, position.z, point.y) + .25 - position.y;
    if (clearance > 0) position.y += clearance;
    lookMatrix.lookAt(position, target, UP);
    desiredQuaternion.setFromRotationMatrix(lookMatrix);
    this.shake = 0;
    this.finish(dt, fov);
  }

  /** Hero 3/4 garage framing: keeps the car cleanly on the right-center stage clear of left stats & bottom cards. */
  showcase(dt, focus, {
    baseYaw = 0, yawOffset = 0, pitchOffset = 0.08, radius = 5.5,
    shiftRight = 0.92, shiftUp = -0.18, fov = 44, maxElevation = .68,
  } = {}) {
    this.clock += dt;
    // Start 3/4 ahead and slightly to the right of the car's nose (-Z in chassis space).
    const angle = baseYaw + 0.68 + yawOffset;
    const elev = clamp(0.16 + pitchOffset, 0.04, maxElevation);
    const horiz = Math.cos(elev) * radius;
    position.set(
      focus.x + Math.sin(angle) * horiz,
      focus.y + 0.72 + Math.sin(elev) * radius,
      focus.z - Math.cos(angle) * horiz,
    );
    const floor = this.world.heightAt(position.x, position.z, focus.y) + 0.55;
    if (position.y < floor) position.y = floor;
    target.set(focus.x, focus.y + 0.68, focus.z);
    showcaseFwd.subVectors(target, position).normalize();
    showcaseRight.crossVectors(showcaseFwd, UP).normalize();
    showcaseUp.crossVectors(showcaseRight, showcaseFwd).normalize();
    // Looking slightly screen-left and screen-down puts the car in the center-right showcase spotlight.
    target.addScaledVector(showcaseRight, -shiftRight);
    target.addScaledVector(showcaseUp, shiftUp);
    lookMatrix.lookAt(position, target, UP);
    desiredQuaternion.setFromRotationMatrix(lookMatrix);
    this.shake = 0;
    this.finish(dt, fov);
  }

  /**
   * Replay camera: sit at `eye` looking at `target`. `cut` jumps there (a new shot); otherwise the eye eases in,
   * so a moving chase cam stays smooth between the ghost's 10 Hz samples.
   */
  aim(dt, eye, target, fov, cut = false, shiftRight = 0) {
    this.clock += dt;
    if (cut || this.needsSnap) {
      position.set(eye.x, eye.y, eye.z);
      this.blendTime = 1;
    } else {
      const k = 1 - Math.exp(-6 * dt);
      position.set(
        this.camera.position.x + (eye.x - this.camera.position.x) * k,
        this.camera.position.y + (eye.y - this.camera.position.y) * k,
        this.camera.position.z + (eye.z - this.camera.position.z) * k,
      );
    }
    const floor = this.world.heightAt(position.x, position.z, target.y) + 0.4;
    if (position.y < floor) position.y = floor;
    let look = target;
    if (shiftRight) {
      // Aim left of the car by a share of the distance, so it sits right of centre on screen.
      showcaseFwd.set(target.x - position.x, target.y - position.y, target.z - position.z);
      const distance = showcaseFwd.length();
      showcaseRight.crossVectors(showcaseFwd.normalize(), UP).normalize();
      look = showcaseLook.set(target.x, target.y, target.z).addScaledVector(showcaseRight, -shiftRight * distance);
    }
    lookMatrix.lookAt(position, look, UP);
    desiredQuaternion.setFromRotationMatrix(lookMatrix);
    this.shake = 0;
    if (cut) this.needsSnap = true;
    this.finish(dt, fov);
  }

  applyShake(dt, state) {
    if (!this.shakeEnabled) {
      this.shake = 0;
      return;
    }
    if (state.impact > 1.5) this.addShake(Math.min(0.9, state.impact * 0.07));
    if (state.landing > 2) this.addShake(Math.min(0.6, state.landing * 0.06));
    // Squaring the trauma makes big hits dramatic and small scrapes almost imperceptible.
    const trauma = this.shake * this.shake * 0.09;
    const rough = state.wheelsOnGround > 0 && state.surface !== 0 ? 0.018 : 0.002;
    const amount = trauma + rough * smoothstep(8, 55, state.speed);
    if (amount > 0) {
      const t = this.clock;
      position.x += (Math.sin(t * 61.3) + Math.sin(t * 97.1 + 1.3)) * 0.5 * amount;
      position.y += (Math.sin(t * 71.9 + 0.7) + Math.sin(t * 113.3)) * 0.5 * amount;
    }
    this.shake = Math.max(0, this.shake - dt * 2.6);
  }

  finish(dt, fovTarget) {
    const camera = this.camera;
    // The steering wheel and hands are a few tens of centimetres from the eye.
    const near = this.mode === 'cockpit' ? 0.06 : 0.12;
    if (camera.near !== near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    if (this.blendTime < 1) {
      this.blendTime = Math.min(1, this.blendTime + dt / CONFIG.camera.blendSeconds);
      const t = this.blendTime * this.blendTime * (3 - 2 * this.blendTime);
      camera.position.lerpVectors(this.blendFromPosition, position, t);
      camera.quaternion.slerpQuaternions(this.blendFromQuaternion, desiredQuaternion, t);
    } else {
      camera.position.copy(position);
      camera.quaternion.copy(desiredQuaternion);
    }
    this.fov = this.needsSnap
      ? fovTarget
      : damp(this.fov, fovTarget, fovTarget > this.fov ? TUNING.fovAttack : TUNING.fovRelease, dt);
    if (Math.abs(camera.fov - this.fov) > 0.01) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
    this.needsSnap = false;
  }
}
