// 6-DOF rigid-body raycast vehicle. No physics engine.
//
// Per fixed step (1/120 s):
//   1. Ray-cast each wheel along chassis-down against the analytic height field, spring + damper +
//      bump stop + anti-roll bar -> load, applied along the ground normal at the contact point.
//   2. Combined tyre forces oppose tread slip. Each wheel integrates its own
//      drive and brake torques and the reaction from the road.
//   3. Aero, gravity, chassis-ground penalty contacts, assist yaw damping. Integrate velocities.
//   4. Below walking pace the solver cancels tread motion under braking and
//      sideways drift at the same contact points and inside the same friction circle.
//   5. Integrate the pose, resolve barrier / obstacle contacts, guard against NaN.

import * as THREE from 'three';
import { CONFIG, DEFAULT_SETTINGS, HANDLING_ASSISTS, SURFACE, SURFACE_PROPS } from '../config.js';
import { clamp, saturate, smoothstep, lerp, DEG2RAD } from '../core/math.js';
import { resolveTuning } from './tuning.js';
import { Drivetrain } from './Drivetrain.js';
import { combinedGrip } from './Tire.js';
import { frontWheelAngle } from './steering.js';

const GRAVITY = 9.81;
const FIXED_DT = CONFIG.physics.fixedDt;
const MAX_SUB_STEPS = CONFIG.physics.maxSubSteps;
const SOLVER_ITERATIONS = 10;

// Scratch objects (module scope: the step never allocates).
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _rxa = new THREE.Vector3();
const _iw = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _sample = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0, grip: 1, rolling: 0.012, roughness: 0, roadId: -1 };
const _probe = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0, grip: 1, rolling: 0.012, roughness: 0, roadId: -1 };
const _hit = { hit: false, nx: 0, nz: 0, depth: 0 };
/** Half baseline (m) of the local slope probe used to recognise cut faces as walls. */
const WALL_PROBE = 0.5;

function makeSample() {
  return { y: 0, nx: 0, ny: 1, nz: 0, surface: SURFACE.ASPHALT, grip: 1, rolling: 0.012, roughness: 0, roadId: -1 };
}

function finiteVec(v) {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export class Vehicle {
  constructor(options = {}) {
    this.world = options.world || null;
    this.assists = { handling: DEFAULT_SETTINGS.handling, driftAssist: DEFAULT_SETTINGS.driftAssist, abs: true, transmission: 'auto' };

    // Rigid body (position is the centre of mass).
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.velocity = new THREE.Vector3();
    this.angularVelocity = new THREE.Vector3();
    this.force = new THREE.Vector3();
    this.torque = new THREE.Vector3();
    this.invInertia = new THREE.Matrix3();
    this.invInertiaLocal = new THREE.Vector3();
    this.right = new THREE.Vector3(1, 0, 0);
    this.up = new THREE.Vector3(0, 1, 0);
    this.forward = new THREE.Vector3(0, 0, -1);
    this.comLocal = new THREE.Vector3();

    // Render interpolation and recovery.
    this.prevOrigin = new THREE.Vector3();
    this.currOrigin = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    this.goodPosition = new THREE.Vector3();
    this.goodQuaternion = new THREE.Quaternion();
    this.prevVelocity = new THREE.Vector3();
    this.accumulator = 0;

    // Driver-facing dynamic state.
    this.steerInput = 0;
    this.slideIntent = 0;
    this.handbrakeRelease = 0;
    this.steerAngle = 0;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;
    this.boosting = false;
    this.reverseTimer = 0;
    this.brakeLatch = false;
    this.airTime = 0;
    this.wasAirborne = false;
    this.gLong = 0;
    this.gLat = 0;
    this.frameImpact = 0;
    this.frameLanding = 0;
    this.frameScrape = 0;
    this.frameContact = { x: 0, y: 0, z: 0, nx: 0, nz: 0, strength: -1 };
    this.frameShifted = false;
    this.pendingShift = 0;
    this.hillHold = false;
    this.steps = 0;

    this.wheels = [];
    this.wheelLayout = [];
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const left = i % 2 === 0;
      this.wheels.push({
        index: i, front, left, driven: !front, geared: !front,
        mount: new THREE.Vector3(),
        k: 0, bump: 0, rebound: 0, freeLength: 0, nominalLoad: 1, rollCentre: null,
        sample: makeSample(),
        contact: false, length: 0, rawLength: 0, compression: 0, travel: 0,
        point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0),
        pushNormal: new THREE.Vector3(0, 1, 0), wall: 0, bumpStop: 0,
        r: new THREE.Vector3(), rLat: new THREE.Vector3(),
        fwd: new THREE.Vector3(), axle: new THREE.Vector3(),
        load: 0, tyreLoad: 0, latForce: 0, hrc: 0, mu: 1, muN: 0, vLong: 0, vLat: 0, blend: 0,
        fx: 0, fy: 0, locked: false,
        boundX: 0, boundY: 0, bound: 0, meffX: 0, meffY: 0, accX: 0, accY: 0,
        steer: 0, spinAngle: 0, spinSpeed: 0, slip: 0, omega: 0, driveTorque: 0, brakeTorque: 0,
        state: {
          contact: false, compression: 0, steerAngle: 0, spinAngle: 0, spinSpeed: 0, slip: 0, load: 0,
          absActive: false, tcActive: false, locked: false,
          surface: SURFACE.ASPHALT, contactPoint: { x: 0, y: 0, z: 0 }, contactNormal: { x: 0, y: 1, z: 0 },
        },
      });
      this.wheelLayout.push({ x: 0, y: 0, z: 0 });
    }
    this.bodyPoints = [];

    this.state = {
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      velocity: new THREE.Vector3(),
      angularVelocity: new THREE.Vector3(),
      forward: new THREE.Vector3(0, 0, -1),
      right: new THREE.Vector3(1, 0, 0),
      up: new THREE.Vector3(0, 1, 0),
      speed: 0, speedKmh: 0, forwardSpeed: 0, lateralSpeed: 0, slipAngle: 0, yawRate: 0,
      steerAngle: 0, throttle: 0, brake: 0, handbrake: false, boosting: false,
      rpm: 0, rpmMax: 7200, gear: 1, shifted: false,
      wheelsOnGround: 0, airborne: false, surface: SURFACE.ASPHALT,
      gLong: 0, gLat: 0, impact: 0, landing: 0, scrape: 0, upsideDown: false,
      impactPoint: { x: 0, y: 0, z: 0 }, impactNormal: { x: 0, z: 0 },
      wheels: this.wheels.map((w) => w.state),
    };

    this.drivetrain = null;
    this.setTuning(options.tuning);
    if (options.assists) this.setAssists(options.assists);
    this.teleport(options.spawn || { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } });
  }

  // ---------------------------------------------------------------- configuration

  setTuning(overrides = null) {
    const t = resolveTuning(overrides);
    this.tuning = t;
    this.keyTime = this.brakeSteering = 0;
    this.slideIntent = 0;
    this.handbrakeRelease = 0;
    this.driveSpin = 0; // driven-wheel spin over rolling speed, rad/s along the gear (burnouts, air)
    this.roadTemperature = 28;
    const g = t.geometry;
    const s = t.suspension;
    this.mass = t.mass;
    this.invMass = 1 / t.mass;
    this.comLocal.set(t.com.x, t.com.y, t.com.z);
    this.state.comHeight = t.com.y;

    const box = t.inertiaBox;
    const m = t.mass;
    const ix = (m / 12) * (box.height * box.height + box.length * box.length) * t.inertiaScale.x;
    const iy = (m / 12) * (box.width * box.width + box.length * box.length) * t.inertiaScale.y;
    const iz = (m / 12) * (box.width * box.width + box.height * box.height) * t.inertiaScale.z;
    this.inertiaY = iy;
    this.invInertiaLocal.set(1 / ix, 1 / iy, 1 / iz);

    const wheelbase = g.rearAxleZ - g.frontAxleZ;
    this.wheelbase = wheelbase;
    const frontFraction = (g.rearAxleZ - t.com.z) / wheelbase;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      const halfTrack = w.front ? g.frontHalfTrack ?? g.halfTrack : g.halfTrack;
      const x = w.left ? -halfTrack : halfTrack;
      w.slipAngle = 0;
      w.tcActive = false;
      w.temperature = t.tire.slickThermal?.initial ?? this.roadTemperature;
      w.radius = w.front ? g.frontWheelRadius ?? g.wheelRadius : g.wheelRadius;
      const centreY = g.wheelCenterY + (w.radius - g.wheelRadius);
      const z = w.front ? g.frontAxleZ : g.rearAxleZ;
      w.mount.set(x, centreY + s.staticLength, z);
      w.driven = !w.front || Boolean(t.drivetrain.awd);
      // Only wheels connected to the gearbox can spin up the combustion engine.
      w.geared = w.driven && !(w.front && t.drivetrain.hybrid);
      w.k = w.front ? s.springFront : s.springRear;
      w.bump = w.front ? s.bumpFront : s.bumpRear;
      w.rebound = w.front ? s.reboundFront : s.reboundRear;
      const staticLoad = (m * GRAVITY * (w.front ? frontFraction : 1 - frontFraction)) / 2;
      w.freeLength = s.staticLength + staticLoad / w.k;
      w.nominalLoad = staticLoad;
      w.rollCentre = w.front ? s.rollCentreFront ?? null : s.rollCentreRear ?? null;
      const layout = this.wheelLayout[w.index];
      layout.x = x;
      layout.y = centreY;
      layout.z = z;
    }
    this.bodyPoints = t.body.contactPoints.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this.collisionSpheres = t.body.collisionSpheres.map((p) => ({ local: new THREE.Vector3(p[0], p[1], p[2]), radius: p[3] }));
    if (this.drivetrain) this.drivetrain.configure(t);
    else this.drivetrain = new Drivetrain(t);
    this.peakSlip = t.tire.peakSlipDeg * DEG2RAD;
    this.gravelPeak = (t.tire.gravelPeakDeg ?? t.tire.peakSlipDeg) * DEG2RAD;
    this.kappaPeak = t.tire.longitudinalPeak * Math.tan(this.peakSlip);
    this.gravelKappaPeak = t.tire.longitudinalPeak * Math.tan(this.gravelPeak);
    this.state.rpmMax = t.drivetrain.redlineRpm;
    this.syncWheelSpeeds();
  }

  // Teleports, rolling starts and traffic hits replace chassis velocity without
  // a tyre impulse. Smaller contact shoves should work through the rubber.
  syncWheelSpeeds() {
    this.prevVelocity.copy(this.velocity);
    this.driveSpin = 0;
    for (const w of this.wheels) {
      const v = w.contact ? this._pointVelocity(w.r, _b).dot(w.fwd) : this.velocity.dot(this.forward);
      w.vLong = v;
      w.state.spinSpeed = w.spinSpeed = w.omega = v / w.radius;
      w.slipAngle = w.state.slip = w.slip = 0;
      w.state.locked = w.locked = false;
      w.state.absActive = w.absActive = w.state.tcActive = w.tcActive = false;
    }
  }

  setAssists(assists = {}) {
    if (Object.hasOwn(HANDLING_ASSISTS, assists.handling)) this.assists.handling = assists.handling;
    if (assists.driftAssist !== undefined) {
      this.assists.driftAssist = Boolean(assists.driftAssist);
      if (!this.assists.driftAssist) this.slideIntent = 0;
    }
    if (assists.abs !== undefined) this.assists.abs = Boolean(assists.abs);
    if (assists.transmission !== undefined) this.assists.transmission = assists.transmission === 'manual' ? 'manual' : 'auto';
  }

  // ---------------------------------------------------------------- pose helpers

  _updateFrame() {
    const q = this.quaternion;
    this.right.set(1, 0, 0).applyQuaternion(q);
    this.up.set(0, 1, 0).applyQuaternion(q);
    this.forward.set(0, 0, -1).applyQuaternion(q);
    // I_world^-1 = R diag(1/I) R^T, columns of R are right, up, back(-forward).
    const r = this.right;
    const u = this.up;
    const bx = -this.forward.x;
    const by = -this.forward.y;
    const bz = -this.forward.z;
    const ix = this.invInertiaLocal.x;
    const iy = this.invInertiaLocal.y;
    const iz = this.invInertiaLocal.z;
    this.invInertia.set(
      ix * r.x * r.x + iy * u.x * u.x + iz * bx * bx,
      ix * r.x * r.y + iy * u.x * u.y + iz * bx * by,
      ix * r.x * r.z + iy * u.x * u.z + iz * bx * bz,
      ix * r.y * r.x + iy * u.y * u.x + iz * by * bx,
      ix * r.y * r.y + iy * u.y * u.y + iz * by * by,
      ix * r.y * r.z + iy * u.y * u.z + iz * by * bz,
      ix * r.z * r.x + iy * u.z * u.x + iz * bz * bx,
      ix * r.z * r.y + iy * u.z * u.y + iz * bz * by,
      ix * r.z * r.z + iy * u.z * u.z + iz * bz * bz,
    );
  }

  /** World position of a chassis-space point (relative to the chassis origin). */
  _toWorld(local, out) {
    return out.copy(local).sub(this.comLocal).applyQuaternion(this.quaternion).add(this.position);
  }

  _originOf(position, quaternion, out) {
    return out.copy(this.comLocal).applyQuaternion(quaternion).negate().add(position);
  }

  _pointVelocity(r, out) {
    return out.crossVectors(this.angularVelocity, r).add(this.velocity);
  }

  _addForceAt(fx, fy, fz, r) {
    this.force.x += fx;
    this.force.y += fy;
    this.force.z += fz;
    this.torque.x += r.y * fz - r.z * fy;
    this.torque.y += r.z * fx - r.x * fz;
    this.torque.z += r.x * fy - r.y * fx;
  }

  _applyImpulse(jx, jy, jz, r) {
    this.velocity.x += jx * this.invMass;
    this.velocity.y += jy * this.invMass;
    this.velocity.z += jz * this.invMass;
    _iw.set(r.y * jz - r.z * jy, r.z * jx - r.x * jz, r.x * jy - r.y * jx).applyMatrix3(this.invInertia);
    this.angularVelocity.add(_iw);
  }

  _effectiveMass(r, axis) {
    _rxa.crossVectors(r, axis);
    _iw.copy(_rxa).applyMatrix3(this.invInertia);
    const k = this.invMass + _rxa.dot(_iw);
    return k > 1e-9 ? 1 / k : 0;
  }

  /**
   * Ground steeper than body.wallSlopeDeg[0] is treated more and more like a wall, fully at [1]:
   * contacts there push horizontally (away from the face) instead of along the surface normal, so a
   * car that runs into a mountainside is stopped by it instead of being ramped up it and thrown.
   * Writes the push direction to `out` (may alias `n`) and returns the wall fraction 0..1.
   */
  _wallNormal(n, out, x, z) {
    const ws = this.tuning.body.wallSlopeDeg;
    let gx = n.x;
    let gy = n.y;
    let gz = n.z;
    // The terrain's normal is smoothed over a few metres, which reads a short cut face or a bank
    // between two road beds as a gentle slope. On anything sloped, measure the local slope too
    // (central differences over WALL_PROBE) and go by the steeper of the two.
    if (gy < 0.97) {
      const sx = (this._sampleGround(x + WALL_PROBE, z, _probe).y - this._sampleGround(x - WALL_PROBE, z, _probe).y) / (2 * WALL_PROBE);
      const sz = (this._sampleGround(x, z + WALL_PROBE, _probe).y - this._sampleGround(x, z - WALL_PROBE, _probe).y) / (2 * WALL_PROBE);
      const inv = 1 / Math.sqrt(sx * sx + sz * sz + 1);
      if (inv < gy) { gx = -sx * inv; gy = inv; gz = -sz * inv; }
    }
    const wall = smoothstep(Math.cos(ws[0] * DEG2RAD), Math.cos(ws[1] * DEG2RAD), gy);
    const h = Math.hypot(gx, gz);
    if (!(wall > 0) || h < 1e-6) {
      out.copy(n);
      return 0;
    }
    const k = wall / h;
    out.set(n.x * (1 - wall) + gx * k, n.y * (1 - wall), n.z * (1 - wall) + gz * k).normalize();
    return wall;
  }

  /** Record a penetration contact (lever arm r from the CoM, unit normal n, this step's normal impulse). */
  _addPenetration(count, r, n, impulse) {
    const list = this._penetrations || (this._penetrations = []);
    if (count === list.length) list.push({ r: new THREE.Vector3(), n: new THREE.Vector3(), budget: 0 });
    const c = list[count];
    c.r.copy(r);
    c.n.copy(n);
    c.budget = impulse;
    return count + 1;
  }

  // Deck selection compares against a fixed 0.45 m CoM so a tall 4x4 picks the same deck as a hatch.
  _sampleGround(x, z, out, referenceY = this.position.y - this.comLocal.y + 0.45) {
    const w = this.world;
    if (w && typeof w.sampleGround === 'function') {
      w.sampleGround(x, z, out, referenceY);
      if (!Number.isFinite(out.y)) out.y = -1e9;
      // Most sampled normals are already unit length.
      const len = Math.sqrt(out.nx * out.nx + out.ny * out.ny + out.nz * out.nz);
      if (!(len > 1e-6) || !Number.isFinite(len)) {
        out.nx = 0; out.ny = 1; out.nz = 0;
      } else if (len !== 1) {
        out.nx /= len; out.ny /= len; out.nz /= len;
      }
      if (!Number.isFinite(out.grip)) out.grip = 1;
      if (!Number.isFinite(out.rolling)) out.rolling = 0.012;
      return out;
    }
    out.y = 0; out.nx = 0; out.ny = 1; out.nz = 0;
    out.surface = SURFACE.ASPHALT; out.grip = 1; out.rolling = 0.012; out.roughness = 0; out.roadId = -1;
    return out;
  }

  /**
   * Ray from a wheel mount M along the unit strut direction d against the height field.
   * Returns the distance to the ground in [0, reach], or Infinity when there is no ground within reach
   * or the mount itself is below the surface (the chassis is in the ground: that is a body contact,
   * and a wheel ray that starts underground would only find a phantom hit). `out` holds the sample at the hit.
   */
  _castWheel(M, dx, dy, dz, reach, out) {
    // Fixed-point iteration: exact on flat ground and converges in a step or two on drivable slopes.
    let t = 0;
    let prev = 0;
    for (let it = 0; it < 4; it++) {
      this._sampleGround(M.x + t * dx, M.z + t * dz, out);
      prev = t;
      t = (M.y - out.y) / -dy;
      if (it === 0 && !(t > 0)) return Infinity;
      // An exact fixed point cannot change on another query.
      if (t === prev) break;
    }
    if (Math.abs(t - prev) < 0.005) return t >= 0 && t <= reach ? t : Infinity;
    // It diverges where the ground rises along the ray faster than the ray descends (a steep face, or
    // a strongly tilted chassis): bisect instead, so a wheel never reports a hit above its own mount.
    let lo = 0;
    let hi = reach;
    this._sampleGround(M.x + hi * dx, M.z + hi * dz, out);
    if (M.y + hi * dy > out.y) return Infinity;
    for (let it = 0; it < 12; it++) {
      const mid = 0.5 * (lo + hi);
      this._sampleGround(M.x + mid * dx, M.z + mid * dz, out);
      if (M.y + mid * dy > out.y) lo = mid;
      else hi = mid;
    }
    this._sampleGround(M.x + hi * dx, M.z + hi * dz, out);
    return hi;
  }

  // ---------------------------------------------------------------- public API

  teleport(spawn) {
    const p = spawn?.position || { x: 0, y: 0, z: 0 };
    const q = spawn?.quaternion || { x: 0, y: 0, z: 0, w: 1 };
    this.quaternion.set(num(q.x), num(q.y), num(q.z), num(q.w, 1));
    if (this.quaternion.lengthSq() < 1e-8) this.quaternion.set(0, 0, 0, 1);
    this.quaternion.normalize();
    // Tilt (keeping heading) so chassis-up matches the ground normal under the car.
    const px = num(p.x);
    const pz = num(p.z);
    if (this.world && typeof this.world.sampleGround === 'function') {
      this._sampleGround(px, pz, _sample, p.y);
      _b.set(0, 1, 0).applyQuaternion(this.quaternion);
      _c.set(_sample.nx, _sample.ny, _sample.nz);
      if (_c.y > 0.3 && _b.y > 0.3) {
        _q.setFromUnitVectors(_b, _c);
        this.quaternion.premultiply(_q).normalize();
      }
    }
    // Chassis origin on the spawn point, centre of mass above it.
    this.position.copy(this.comLocal).applyQuaternion(this.quaternion).add(_a.set(px, num(p.y), pz));
    this._resetMotion();
    this.drivetrain.reset();
    this.throttle = 0;
    this.steerInput = 0;
    this.slideIntent = 0;
    this.handbrakeRelease = 0;
    this.steerAngle = 0;
    this.reverseTimer = 0;
    this.brakeLatch = false;
    this.airTime = 0;
    this.wasAirborne = false;
    this.accumulator = 0;
    this.driveSpin = 0;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      w.accX = 0; w.accY = 0; w.spinAngle = 0; w.spinSpeed = 0; w.slip = 0; w.slipAngle = 0; w.tcActive = false; w.absActive = false; w.locked = false; w.latForce = 0;
    }
    // Settle on the springs (hill hold keeps it in place), then drop all motion again.
    const neutral = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, shift: 0 };
    for (let i = 0; i < 360; i++) {
      this._fixedStep(FIXED_DT, neutral);
      if (i > 30 && this.velocity.lengthSq() < 1e-8 && this.angularVelocity.lengthSq() < 1e-8) break;
    }
    this._resetMotion();
    this.accumulator = 0;
    this._writeState(0);
    return this.state;
  }

  _resetMotion() {
    this.keyTime = this.brakeSteering = 0;
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.prevVelocity.set(0, 0, 0);
    this.gLong = 0;
    this.gLat = 0;
    this._updateFrame();
    this.syncWheelSpeeds();
    this._originOf(this.position, this.quaternion, this.currOrigin);
    this.goodPosition.copy(this.position);
    this.goodQuaternion.copy(this.quaternion);
    this._capturePreviousPose();
  }

  _capturePreviousPose() {
    this.prevOrigin.copy(this.currOrigin);
    this.prevQuat.copy(this.quaternion);
    this.prevSteer = this.steerAngle;
    for (const w of this.wheels) {
      w.prevCompression = w.contact ? w.compression : -this.tuning.suspension.travel;
      w.prevSpin = w.spinAngle;
    }
  }

  step(frameDt, controls = {}) {
    const dt = clamp(num(frameDt), 0, 0.25);
    this.accumulator += dt;
    this.frameImpact = 0;
    this.frameLanding = 0;
    this.frameScrape = 0;
    this.frameContact.strength = -1;
    this.frameShifted = false;
    // Latch the shift edge: a render frame too short for a physics substep (>120 Hz displays) must not drop it.
    const shiftEdge = Math.sign(num(controls?.shift));
    if (shiftEdge) this.pendingShift = shiftEdge;
    let n = 0;
    while (this.accumulator >= FIXED_DT && n < MAX_SUB_STEPS) {
      this._capturePreviousPose();
      this._fixedStep(FIXED_DT, controls || {});
      this._originOf(this.position, this.quaternion, this.currOrigin);
      this.accumulator -= FIXED_DT;
      n++;
    }
    if (this.accumulator >= FIXED_DT) this.accumulator -= Math.floor(this.accumulator / FIXED_DT) * FIXED_DT;
    this._writeState(this.accumulator / FIXED_DT);
    return this.state;
  }

  getState() {
    return this.state;
  }

  // ---------------------------------------------------------------- the fixed step

  _fixedStep(dt, controls) {
    const t = this.tuning;
    this.steps++;
    if (!finiteVec(this.velocity) || !finiteVec(this.position) || !finiteVec(this.angularVelocity)
      || !Number.isFinite(this.quaternion.lengthSq())) {
      this._recoverMotion();
      return;
    }
    this._updateFrame();

    const throttleIn = saturate(num(controls.throttle));
    const brakeIn = saturate(num(controls.brake));
    const steerIn = clamp(num(controls.steer), -1, 1);
    const handbrake = Boolean(controls.handbrake);
    const boost = Boolean(controls.boost);

    const vel = this.velocity;
    const diff = t.drivetrain;
    if (vel.distanceToSquared(this.prevVelocity) > diff.resyncSpeed ** 2) this.syncWheelSpeeds();
    const fwdSpeed = vel.dot(this.forward);
    const latSpeed = vel.dot(this.right);
    const speed = vel.length();

    // ---- gear selection / pedals
    const dtr = this.drivetrain;
    const b = t.brakes;
    if (brakeIn > 0.1 && fwdSpeed > 1.0) this.brakeLatch = true;
    if (brakeIn < 0.05) this.brakeLatch = false;
    if (dtr.gear >= 0) {
      if (brakeIn > 0.1 && throttleIn < 0.1 && fwdSpeed < b.reverseSpeed && !this.brakeLatch) {
        this.reverseTimer += dt;
        if (this.reverseTimer >= b.reverseDelay) { dtr.setGear(-1); this.reverseTimer = 0; }
      } else this.reverseTimer = 0;
    } else {
      if (throttleIn > 0.1 && brakeIn < 0.1 && fwdSpeed > -b.reverseSpeed) {
        this.reverseTimer += dt;
        if (this.reverseTimer >= b.reverseDelay * 0.5) { dtr.setGear(1); this.reverseTimer = 0; }
      } else this.reverseTimer = 0;
    }
    const reverse = dtr.gear === -1;
    const demand = reverse ? brakeIn : throttleIn;
    const brakePedal = reverse ? throttleIn : brakeIn;
    // Smooth torque take-up. Releasing the pedal is quicker, and braking cuts torque immediately.
    const pedalRate = demand > this.throttle ? 15 : 32;
    this.throttle += (demand - this.throttle) * -Math.expm1(-pedalRate * dt);
    if (demand === 0 && (brakePedal > 0.05 || this.throttle < 0.001)) this.throttle = 0;
    const drive = this.throttle;
    this.brake = brakePedal;
    this.handbrake = handbrake;
    this.hillHold = speed < b.hillHoldSpeed && drive < 0.02 && brakePedal < 0.02 && !handbrake;

    // ---- steering
    const st = t.steering;
    const target = st.inputExponent === 1 ? steerIn : Math.sign(steerIn) * Math.abs(steerIn) ** st.inputExponent;
    const absFwd = Math.abs(fwdSpeed);
    if (controls.analogSteer === true) {
      this.keyTime = 0;
      this.steerInput = target;
    } else {
      const growing = Math.abs(target) > Math.abs(this.steerInput) && this.steerInput * target >= 0;
      let rate = growing ? st.rate : st.returnRate;
      const error = target - this.steerInput;
      if (controls.analogSteer === false) {
        // Start gently from centre. Reversing direction keeps the hands
        // moving at speed through centre rather than starting another tap.
        if (!target) this.keyTime = 0;
        else if (this.steerInput * target < 0) this.keyTime = st.keyRamp;
        else this.keyTime = Math.min(st.keyRamp, this.keyTime + dt);
        if (growing) {
          const ramp = smoothstep(0, st.keyRamp, this.keyTime);
          const ease = smoothstep(st.keySpeedBand[0], st.keySpeedBand[1], absFwd);
          rate *= lerp(st.keyInitial, 1, ramp) * (1 - st.highSpeedEase * ease);
        }
      }
      // Keep the rack's existing response for autonomous and replay drivers.
      this.steerInput += clamp(error * -Math.expm1(-st.response * dt), -rate * dt, rate * dt);
      // An exponential return never quite reaches zero. Clear its tail so
      // the next isolated tap cannot be mistaken for a rapid reversal.
      if (controls.analogSteer === false && !target && Math.abs(this.steerInput) < st.keyCentreTolerance) {
        this.steerInput = 0;
      }
    }
    const mech = st.mechanicalLockDeg * DEG2RAD;
    let lock = Math.max(st.minLockDeg, st.maxLockDeg / (1 + absFwd / st.lockSpeedRef)) * DEG2RAD;
    // Direction of travel of the front axle, relative to the chassis (+ = to the right).
    let frontTravel = 0;
    if (fwdSpeed > 2) {
      _a.copy(this.forward).multiplyScalar(-t.geometry.frontAxleZ + t.com.z); // front axle offset from CoM
      _b.crossVectors(this.angularVelocity, _a).add(vel);
      frontTravel = Math.atan2(_b.dot(this.right), Math.max(0.5, _b.dot(this.forward)));
    }
    // The speed-sensitive lock is measured from the direction of travel when steering into a slide,
    // so a full countersteer can always point the wheels past the travel direction (as a real rack can).
    if (this.steerInput * frontTravel > 0) lock = Math.min(mech, lock + Math.abs(frontTravel) * st.countersteerRange);
    const handling = HANDLING_ASSISTS[this.assists.handling];
    // Avoid winding the wheel all the way to parking lock as a hard stop
    // runs out of road speed. Release progressively for countersteering.
    const trail = handling && this.assists.abs && !handbrake && this.steerInput * frontTravel <= this.peakSlip
      ? smoothstep(.5, 1, brakePedal) * smoothstep(0, b.reverseSpeed, absFwd) : 0;
    this.brakeSteering += (trail - this.brakeSteering) * -Math.expm1(-st.brakeRate * dt);
    const brakeLock = this.peakSlip * st.brakeLock;
    lock = lerp(lock, Math.min(lock, brakeLock), this.brakeSteering);
    // Damage deflects the wheels without holding a key or signalling drift intent.
    const rack = clamp(this.steerInput + num(controls.steerPull), -1, 1);
    let steer = rack * lock;
    const bodySlip = speed > 1.5 ? Math.atan2(latSpeed, Math.abs(fwdSpeed)) : 0;
    // A handbrake tap requests a slide. Keep that intent while the driver powers through it,
    // then progressively restore normal traction when they lift or straighten the car.
    const as = t.assist;
    const driftBuild = as.carryAngleDeg > 0 && this.assists.driftAssist;
    const powerSlide = drive > .72 && Math.abs(bodySlip) > as.slipFullDeg * DEG2RAD
      && this.steerInput * Math.sign(bodySlip) < -.35;
    if (driftBuild && (handbrake || powerSlide) && fwdSpeed > 5) this.slideIntent = 1;
    else if (!driftBuild) this.slideIntent = 0;
    else {
      const carrying = drive > as.holdThrottle && fwdSpeed > 5
        && (Math.abs(this.steerInput) > 0.25 || Math.abs(bodySlip) > 10 * DEG2RAD);
      this.slideIntent = Math.max(0, this.slideIntent - dt * (carrying ? 0 : as.releaseRate));
    }
    // Give the player room to catch an established slide even with the drift aid off.
    // Ordinary high-speed turns retain the full steering and traction intervention.
    const catching = this.steerInput * bodySlip > 0 && fwdSpeed > 5
      ? smoothstep(8 * DEG2RAD, 24 * DEG2RAD, Math.abs(bodySlip)) * Math.abs(this.steerInput) : 0;
    // Rear wheels take a moment to hook up after unlocking. Bring traction and
    // stability assistance back progressively so a short tap can start a manual slide.
    this.handbrakeRelease = handbrake && fwdSpeed > 5 ? 1 : Math.max(0, this.handbrakeRelease - 2.8 * dt);
    const driftWindow = Math.max(this.handbrakeRelease, this.slideIntent, catching);
    // At speed, pushing the front tyres well beyond peak slip gives *less* turning force.
    // Ease excess steering lock while leaving fine inputs and deliberate countersteer intact.
    const steerHelp = handling * smoothstep(12, 30, fwdSpeed) * (1 - driftWindow);
    const peakLock = t.tire.peakSlipDeg * DEG2RAD;
    const usefulLock = Math.max(peakLock * 0.45, peakLock + Math.sign(steer) * frontTravel);
    steer = lerp(steer, clamp(steer, -usefulLock, usefulLock), steerHelp);

    // Drift assist: blend the front wheels toward the front axle's direction of travel.
    const assist = this.assists.driftAssist && fwdSpeed > 2 ? 1 : 0;
    const slipFactor = smoothstep(as.slipStartDeg * DEG2RAD, as.slipFullDeg * DEG2RAD, Math.abs(bodySlip)) * smoothstep(as.minSpeed * 0.6, as.minSpeed, speed);
    const assistAmount = assist * slipFactor;
    if (assistAmount > 0 && fwdSpeed > 2) {
      const assisted = frontTravel + rack * Math.min(lock, st.maxLockDeg * DEG2RAD) * as.driverAuthority;
      // A committed steering command takes priority when catching or releasing a slide.
      const driverOverride = smoothstep(0.25, 0.95, Math.abs(this.steerInput));
      const catchAuthority = lerp(.8, 1, handling);
      steer = lerp(steer, assisted, assistAmount * catchAuthority * as.steerBlend * (1 - 0.65 * driverOverride));
    }
    this.steerAngle = clamp(steer, -mech, mech);

    // ---- forces
    this.force.set(0, -this.mass * GRAVITY, 0);
    this.torque.set(0, 0, 0);

    const s = t.suspension;
    const radius = t.geometry.wheelRadius;
    const minLen = s.staticLength - s.travel;
    const maxLen = s.staticLength + s.travel;
    let contacts = 0;
    const dx = -this.up.x;
    const dy = -this.up.y;
    const dz = -this.up.z;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      const M = this._toWorld(w.mount, _a);
      w.contact = false;
      w.load = 0;
      if (dy < -0.25) {
        const tRay = this._castWheel(M, dx, dy, dz, maxLen + w.radius, w.sample);
        const rawLength = tRay - w.radius;
        if (rawLength <= maxLen) {
          w.contact = true;
          w.rawLength = rawLength;
          w.length = clamp(rawLength, minLen, maxLen);
          w.point.set(M.x + tRay * dx, M.y + tRay * dy, M.z + tRay * dz);
          w.normal.set(w.sample.nx, w.sample.ny, w.sample.nz);
          w.wall = this._wallNormal(w.normal, w.pushNormal, w.point.x, w.point.z);
          w.r.subVectors(w.point, this.position);
          contacts++;
        }
      }
      if (!w.contact) {
        w.length = maxLen;
        w.rawLength = maxLen;
      }
      w.compression = s.staticLength - w.length;
      w.travel = maxLen - w.length;
    }

    // Spring, damper, bump stop.
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      if (!w.contact) continue;
      const n = w.normal;
      const cosA = -(n.x * dx + n.y * dy + n.z * dz);
      const invCos = cosA > 1 / s.maxInvCos ? 1 / cosA : s.maxInvCos;
      const spring = w.k * (w.freeLength - w.length) * invCos;
      const vn = this._pointVelocity(w.r, _b).dot(n);
      // Digressive damper: the full (low-speed) rate controls body roll, pitch and heave; past the knee
      // the slope drops, so kerbs, potholes and landings are not passed straight into the body.
      const av = Math.abs(vn);
      const knee = s.damperKnee;
      const stroke = av <= knee ? av : knee + (av - knee) * (vn < 0 ? s.bumpHighSpeedRatio : s.reboundHighSpeedRatio);
      const damper = -Math.sign(vn) * stroke * (vn < 0 ? w.bump : w.rebound);
      let bumpStop = 0;
      const bumpStart = minLen + s.bumpStopLength;
      if (w.rawLength < bumpStart) {
        const pen = bumpStart - w.rawLength;
        bumpStop = s.bumpStopStiffness * pen * (1 + pen / s.bumpStopLength) - vn * s.bumpStopDamping * Math.min(1, pen / s.bumpStopLength);
      }
      w.bumpStop = Math.max(0, bumpStop);
      w.load = spring + damper + w.bumpStop;
    }
    // Anti-roll bars.
    for (let axle = 0; axle < 2; axle++) {
      const l = this.wheels[axle * 2];
      const r = this.wheels[axle * 2 + 1];
      const k = axle === 0 ? s.antiRollFront : s.antiRollRear;
      const diff = (l.contact ? l.compression : -s.travel) - (r.contact ? r.compression : -s.travel);
      const f = k * diff;
      if (l.contact) l.load += f;
      if (r.contact) r.load -= f;
    }
    let penetrations = 0;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      if (!w.contact) continue;
      w.load = clamp(w.load, 0, s.maxForce);
      // On a rock face the strut pushes the car back off it rather than up it (see _wallNormal).
      const n = w.pushNormal;
      this._addForceAt(n.x * w.load, n.y * w.load, n.z * w.load, w.r);
      // The bump stop is a penetration penalty: remember its impulse so it cannot throw the car.
      const bumpImpulse = Math.min(w.load, w.bumpStop) * dt;
      if (bumpImpulse > 0) penetrations = this._addPenetration(penetrations, w.r, n, bumpImpulse);
    }

    // Roll centres. Each axle's lateral tyre force acts on the body at its roll-centre height, so only
    // the arm from there up to the centre of mass rolls the body against the springs and bars. The rest
    // of the moment goes through the links: it rolls nothing, but still moves load from the inside tyre
    // to the outside one. Add that geometric share (from the previous step's lateral force) to the tyre
    // loads, so the total lateral load transfer is the rigid-body m*ay*h/track.
    const rollScale = s.rollMomentScale ?? 1;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      w.tyreLoad = w.load;
      if (!w.contact) { w.hrc = 0; continue; }
      const H = Math.max(0, -w.r.dot(this.up)); // centre of mass above the contact, along chassis-up
      const arm = w.rollCentre === null ? H * t.tire.rollInfluence : (H - w.rollCentre) * rollScale;
      w.hrc = clamp(H - arm, 0, H);
    }
    for (let axle = 0; axle < 2; axle++) {
      const l = this.wheels[axle * 2];
      const r = this.wheels[axle * 2 + 1];
      if (!l.contact || !r.contact) continue;
      const track = Math.abs(r.mount.x - l.mount.x);
      // + moves load onto the right wheel (lateral force pointing left: a left-hand corner).
      const d = clamp(-(l.latForce + r.latForce) * 0.5 * (l.hrc + r.hrc) / track, -r.load, l.load);
      l.tyreLoad = l.load - d;
      r.tyreLoad = r.load + d;
    }

    // ---- drivetrain
    let wheelOmega = 0;
    {
      let sum = 0;
      let cnt = 0;
      for (const w of this.wheels) {
        if (w.geared && w.contact) { sum += this._pointVelocity(w.r, _b).dot(this.forward); cnt++; }
      }
      wheelOmega = (cnt > 0 ? sum / cnt : fwdSpeed) / radius;
    }
    this.boosting = boost && drive > 0 && dtr.gear !== 0 && t.nitro?.enabled !== false;
    const boostMult = this.boosting ? (t.nitro?.forceMultiplier ?? CONFIG.nitro.forceMultiplier) : 1;
    const auto = this.assists.transmission !== 'manual';
    // A manual shift asked for mid-shift waits for the gearbox instead of being dropped.
    const shiftReq = auto || dtr.shiftTimer > dt ? 0 : this.pendingShift;
    if (auto || shiftReq) this.pendingShift = 0;
    const driveForce = dtr.update(dt, wheelOmega, drive, auto, auto ? 0 : shiftReq, boostMult, this.driveSpin);
    if (dtr.shifted) this.frameShifted = true;
    // A tuned motor can spin the tyres straight into the rev cut between shifts.
    // With assists on, trim excess drive as slip grows. Leave intentional slides alone.
    const tuned = t.upgrades?.engine || (this.boosting && t.upgrades?.nitro);
    const tire = t.tire;
    const spinTrim = tuned && !handbrake ? smoothstep(1, 3, this.driveSpin * radius) * (1 - driftWindow) : 0;
    const traction = Math.max(handling, spinTrim);
    const openRear = !diff.awd && !diff.axleTorqueBias;
    const targetSlip = lerp(tire.balancedSlip, tire.fullSlip, Math.max(0, traction * 2 - 1))
      * (openRear ? tire.openDiffScale : 1);
    let drivenInContact = 0;
    // Only a mechanical AWD split can redirect rear drive under handbrake.
    for (const w of this.wheels) if (w.geared && w.contact && !(handbrake && !w.front)) drivenInContact += 1;

    // ---- tyres, force level
    const gearedCount = diff.awd && !diff.hybrid ? 4 : 2;
    const gearing = dtr.ratio(dtr.gear) * diff.finalDrive;
    const inertiaShare = openRear ? diff.openAxleInertia : diff.coupledInertia;
    const reflected = dtr.shiftTimer > 0 ? 0 : inertiaShare * diff.engineInertia * gearing * gearing / gearedCount;
    let solveContacts = false;
    const peakSlip = this.peakSlip;
    const abs = this.assists.abs;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      w.fx = 0; w.fy = 0; w.tcActive = false; w.absActive = false; w.boundX = 0; w.boundY = 0; w.bound = 0;
      w.locked = false;
      w.accX = w.accY = 0;
      w.steer = w.front ? frontWheelAngle(this.steerAngle, w.mount.x, this.wheelbase) : 0;
      const parking = handbrake && !w.front;
      const inertia = diff.wheelInertia + (w.geared && !parking && !brakePedal ? reflected : 0);
      w.brakeTorque = brakePedal * b.maxForce * (w.front ? b.frontBias : 1 - b.frontBias) * .5 * w.radius;
      if (parking) w.brakeTorque += b.handbrakeRatio * tire.mu * w.nominalLoad * w.radius;
      w.driveTorque = 0;
      if (!Number.isFinite(w.omega)) w.omega = w.vLong / w.radius;
      if (!w.contact) {
        w.slipAngle = 0; w.accX = 0; w.accY = 0; w.slip = 0;
        w.vLong = fwdSpeed;
        if (w.geared && !drivenInContact) w.driveTorque = driveForce * w.radius / gearedCount;
        if (w.driven && !w.geared) w.driveTorque = dtr.frontMotorForce(w.omega * w.radius) * w.radius;
        const free = w.omega + dt * w.driveTorque / inertia;
        w.omega = Math.sign(free) * Math.max(0, Math.abs(free) - dt * w.brakeTorque / inertia);
        continue;
      }
      const n = w.normal;
      // Rolling axis: steered wheel-right projected on the ground plane; forward = n x axle.
      const cs = Math.cos(w.steer);
      const sn = Math.sin(w.steer);
      w.axle.copy(this.right).multiplyScalar(cs).addScaledVector(this.forward, -sn);
      w.axle.addScaledVector(n, -w.axle.dot(n));
      if (w.axle.lengthSq() < 1e-6) w.axle.copy(this.right);
      w.axle.normalize();
      w.fwd.crossVectors(n, w.axle).normalize();
      // Lateral force acts on the body at the roll centre (see above).
      w.rLat.copy(w.r).addScaledVector(this.up, w.hrc);

      const roadOmega = w.vLong / w.radius;
      const vc = this._pointVelocity(w.r, _b);
      w.vLong = vc.dot(w.fwd);
      w.vLat = this._pointVelocity(w.rLat, _c).dot(w.axle);
      w.mu = tire.mu * (w.front ? tire.frontGrip : tire.rearGrip) * clamp(w.sample.grip, 0, 2);
      w.mu *= tire.surfaceGrip?.[w.sample.surface] ?? 1;
      // No traction on a face too steep to drive: throttle must not drive the car up a cliff.
      w.mu *= 1 - w.wall;
      // Load sensitivity: the friction coefficient falls as the load on the tyre rises above its static
      // corner weight (and rises a little on an unloaded tyre), so weight transfer costs grip and the
      // anti-roll bar split sets the balance (more roll stiffness at one end = less grip there).
      if (tire.loadSensitivity > 0) {
        w.mu *= clamp(1 - tire.loadSensitivity * (w.tyreLoad / w.nominalLoad - 1), tire.loadSensitivityRange[0], tire.loadSensitivityRange[1]);
      }
      if (tire.slickThermal) {
        const delta = w.temperature - tire.slickThermal.optimum;
        w.mu *= clamp(1 - 0.000045 * delta * delta, 0.72, 1);
      }
      w.muN = w.mu * w.tyreLoad;
      w.meffY = this._effectiveMass(w.rLat, w.axle);
      const contactSpeed = Math.sqrt(w.vLong * w.vLong + w.vLat * w.vLat);
      w.blend = smoothstep(tire.lowSpeedBlend[0], tire.lowSpeedBlend[1], contactSpeed);

      let brakeForce = w.brakeTorque / w.radius;
      if (brakeForce && !parking && handling) {
        const cornerLoad = smoothstep(0, peakSlip, Math.atan2(Math.abs(w.vLat), Math.max(1, Math.abs(w.vLong))));
        brakeForce *= 1 - handling * cornerLoad * smoothstep(4, 14, fwdSpeed) * (w.front ? .28 : .58);
      }

      // Longitudinal: drive / engine braking (driven wheels) + rolling resistance.
      let fx = 0;
      const electric = w.driven && !w.geared;
      if (electric) {
        fx = dtr.frontMotorForce(w.omega * w.radius);
      } else if (w.geared && !parking && drivenInContact > 0) {
        if (diff.axleTorqueBias) {
          // Fixed axle split; a limited-slip approximation biases torque toward the loaded wheel.
          const mate = this.wheels[wi ^ 1];
          const available = w.tyreLoad * w.sample.grip;
          const opposite = mate.contact ? mate.tyreLoad * mate.sample.grip : 0;
          const limit = 1 / (1 + diff.axleTorqueBias);
          const share = clamp(available / Math.max(1, available + opposite), limit, 1 - limit);
          const frontShare = handbrake && diff.frontDriveShare > 0 ? 1 : diff.frontDriveShare ?? 0;
          fx += driveForce * (w.front ? frontShare : 1 - frontShare) * share;
        } else {
          fx += driveForce / drivenInContact;
        }
      }
      const driven = fx;
      const rolling = w.sample.rolling * w.load * clamp(w.vLong / .3, -1, 1);
      const loose = tire.gravelPeakDeg && (w.sample.surface === SURFACE.GRAVEL ||
        w.sample.surface === SURFACE.DIRT || w.sample.surface === SURFACE.MUD);
      const peak = loose ? this.gravelPeak : peakSlip;
      const kappaPeak = loose ? this.gravelKappaPeak : this.kappaPeak;
      const vRef = Math.max(Math.abs(w.vLong), tire.minSlipSpeed);
      if (!w.blend) w.slipAngle = 0;
      else {
        const targetAngle = Math.atan2(w.vLat, Math.max(Math.abs(w.vLong), .5));
        const response = tire.relaxationLength ? -Math.expm1(-contactSpeed * dt / tire.relaxationLength) : 1;
        w.slipAngle += (targetAngle - w.slipAngle) * response;
      }

      const slip = combinedGrip(w, tire, loose, peak, kappaPeak, vRef, dt);
      const rollingOmega = w.vLong / w.radius;
      const direction = reverse ? -1 : 1;
      const step = dt * w.radius / inertia;
      const stiffness = 2 * w.muN / kappaPeak * clamp(1 / slip, tire.minStiffness, 1);
      const coupling = 1 / (1 + step * stiffness * w.radius / vRef);
      // Follow changes in road speed without the artificial inertia of an
      // implicit tyre spring. The remaining torque changes tread slip.
      const roadChange = rollingOmega - roadOmega;
      let free = w.omega + roadChange * (1 - coupling);
      if (traction && w.driven && drive > 0 && direction * driven > 0) {
        const sy = w.slipAngle / peak;
        const sxMax = Math.sqrt(Math.max(0, targetSlip * targetSlip - sy * sy));
        const limit = lerp(sxMax, tire.driftSlip, driftWindow) * kappaPeak * vRef / w.radius;
        const available = direction * (rollingOmega - free) + limit;
        const allowed = Math.max(0, direction * (w.fx + rolling) + available / (step * coupling));
        if (direction * fx > allowed) {
          w.tcActive = true;
          fx = direction * allowed;
        }
      }
      w.driveTorque = fx * w.radius;
      const applied = fx - rolling;
      let force = w.fx;
      // A fast wheel touching down can only deliver its stored momentum.
      const reserve = (w.omega - rollingOmega) / step;
      force = clamp(force, Math.min(0, applied + reserve - brakeForce), Math.max(0, applied + reserve + brakeForce));
      // The hybrid can open its outgoing clutch before the gear changes.
      // At the momentum bound the unloaded wheel has spent its remaining slip.
      if (w.geared && dtr.pendingGear && force !== w.fx && force !== 0) free = rollingOmega;
      else free += step * coupling * (applied - force);
      if (brakeForce) {
        // Predict where this tyre's patch will be next tick, so the ABS
        // controller does not keep releasing pressure as the chassis slows.
        const perNewton = step * coupling;
        if (abs && !parking && w.blend && free * w.vLong > 0) {
          const target = Math.max(0, Math.abs(rollingOmega + roadChange)
            - b.absSlip * kappaPeak * vRef / w.radius);
          const allowed = Math.max(0, Math.abs(free) - target) / perNewton;
          if (brakeForce > allowed) {
            w.absActive = true;
            brakeForce = lerp(brakeForce, allowed, w.blend);
          }
        }
        // A friction brake can arrest rotation but never reverse it.
        w.brakeTorque = Math.min(brakeForce, Math.abs(free) / perNewton) * w.radius;
        free = Math.sign(free) * Math.max(0, Math.abs(free) - brakeForce * perNewton);
        w.locked = free === 0 && contactSpeed > b.hillHoldSpeed;
      }
      w.omega = free;
      fx = lerp(clamp(applied, -w.muN, w.muN), force, w.blend);
      const fy = w.fy * w.blend;
      w.fx = fx;
      w.fy = fy;
      this._addForceAt(w.fwd.x * fx, w.fwd.y * fx, w.fwd.z * fx, w.r);
      this._addForceAt(w.axle.x * fy, w.axle.y * fy, w.axle.z * fy, w.rLat);

      // Constraint budgets (used by the velocity solver after integration).
      w.bound = w.muN;
      w.boundY = (1 - w.blend) * w.muN;
      w.boundX = (1 - w.blend) * brakeForce;
      if (this.hillHold) w.boundX = Math.max(w.boundX, b.hillHoldForce);
      if (w.boundX > 0) w.meffX = this._effectiveMass(w.r, w.fwd);
      if (w.boundX > 0 || w.boundY > 0) solveContacts = true;
    }

    // ---- aero
    const a = t.aero;
    const q = 0.5 * a.airDensity;
    if (speed > 0.01) {
      const drag = q * a.dragArea * speed;
      this.force.addScaledVector(vel, -drag);
    }
    if (contacts > 0 || a.airborneWingShare) {
      const airflow = a.airborneWingShare ? Math.max(0, fwdSpeed) : fwdSpeed;
      const down = q * a.liftArea * airflow ** 2 * (contacts > 0 ? 1 : a.airborneWingShare);
      const g = t.geometry;
      _a.copy(this.forward).multiplyScalar(-g.frontAxleZ + t.com.z);
      this._addForceAt(-this.up.x * down * a.downforceFront, -this.up.y * down * a.downforceFront, -this.up.z * down * a.downforceFront, _a);
      _a.copy(this.forward).multiplyScalar(-g.rearAxleZ + t.com.z);
      const dr = down * (1 - a.downforceFront);
      this._addForceAt(-this.up.x * dr, -this.up.y * dr, -this.up.z * dr, _a);
    }

    // ---- chassis-ground contact (penalty)
    const bd = t.body;
    for (let pi = 0; pi < this.bodyPoints.length; pi++) {
      const p = this.bodyPoints[pi];
      const P = this._toWorld(p, _a);
      this._sampleGround(P.x, P.z, _sample);
      const depth = (_sample.y - P.y) * _sample.ny;
      if (depth <= 0) continue;
      _d.set(_sample.nx, _sample.ny, _sample.nz);
      this._wallNormal(_d, _d, P.x, P.z);
      _e.subVectors(P, this.position);
      const vc = this._pointVelocity(_e, _b);
      const vn = vc.dot(_d);
      let fn = bd.contactStiffness * depth - bd.contactDamping * vn;
      fn = clamp(fn, 0, bd.contactMaxForce);
      if (fn <= 0) continue;
      // A hard body strike (nose-first landing, cliff face) reports like a wall hit: damage, sparks, crash.
      if (-vn > 3) {
        this.frameImpact = Math.max(this.frameImpact, -vn);
        if (-vn > this.frameContact.strength) {
          const fc = this.frameContact;
          fc.x = P.x; fc.y = P.y; fc.z = P.z; fc.nx = _d.x; fc.nz = _d.z; fc.strength = -vn;
        }
      }
      this._addForceAt(_d.x * fn, _d.y * fn, _d.z * fn, _e);
      penetrations = this._addPenetration(penetrations, _e, _d, fn * dt);
      _c.copy(vc).addScaledVector(_d, -vn);
      const vt = _c.length();
      if (vt > 1e-4) {
        const ff = Math.min(bd.contactFriction * fn, (this.mass * 0.25 * vt) / dt * 0.5) / vt;
        this._addForceAt(-_c.x * ff, -_c.y * ff, -_c.z * ff, _e);
      }
    }

    // ---- water
    const waterLevel = this.world?.waterLevel;
    if (Number.isFinite(waterLevel) && this.position.y < waterLevel + 0.3) {
      const sub = saturate((waterLevel + 0.3 - this.position.y) / 1.0);
      this.force.addScaledVector(vel, -t.water.drag * this.mass * sub);
      this.force.y += this.mass * GRAVITY * t.water.buoyancy * sub;
      this.torque.addScaledVector(this.angularVelocity, -this.inertiaY * 2 * sub);
    }

    // While carrying a requested drift, follow the heading of the moving car with a
    // throttle- and steer-selected slip angle. Only rotate the chassis: the tyres
    // still have to supply the cornering force and determine the path through the bend.
    const stability = handling * (1 - driftWindow) * smoothstep(5, 20, fwdSpeed)
      * smoothstep(1.5 * DEG2RAD, 8 * DEG2RAD, Math.abs(bodySlip));
    const driftEntry = assist * this.slideIntent * drive * Math.abs(this.steerInput) * smoothstep(6, 12, fwdSpeed);
    const driftControl = Math.max(assistAmount, driftEntry);
    if (contacts > 0 && (driftControl > 0 || stability > 0)) {
      const yawRate = this.angularVelocity.dot(this.up);
      const carry = handbrake ? 0 : this.slideIntent * drive;
      // The accelerator sets how far the tail hangs out. A partial lift tightens
      // the line before grip returns, while full power opens the drift angle.
      const angleScale = lerp(.60, 1.1, smoothstep(as.holdThrottle, 1, drive));
      let targetSlip = -this.steerInput * as.carryAngleDeg * DEG2RAD * angleScale;
      // Limit the angle requested by the assist so held keys leave enough
      // traction to sustain a slide. Tyres still determine the actual angle.
      if (as.maxCarryAngleDeg) {
        const limit = as.maxCarryAngleDeg * DEG2RAD;
        targetSlip = clamp(targetSlip, -limit, limit);
      }
      // Steering against the current slide means "straighten up": assist toward zero slip, never
      // swing the car through to an opposite-lock slide.
      if (targetSlip * bodySlip < 0) targetSlip = 0;
      const pathYaw = -(this.force.dot(this.right) * Math.cos(bodySlip)
        - this.force.dot(this.forward) * Math.sin(bodySlip)) * this.invMass / Math.max(speed, 5);
      const targetYaw = pathYaw + lerp(2.6, 3.4, handling) * (targetSlip - bodySlip);
      // Let a rally car pivot on its rear brake. Restore full damping
      // when the driver lets go to catch the slide.
      const yawDamping = handbrake ? as.handbrakeYawDamping ?? as.yawDamping : as.yawDamping;
      const driftCorrection = lerp(-yawDamping * yawRate, 5 * (targetYaw - yawRate), carry);
      // In a normal bend, damp excess rotation around the path the tyres are actually
      // following. Small slip angles are useful for cornering and need no correction.
      const excessSlip = bodySlip - clamp(bodySlip, -2 * DEG2RAD, 2 * DEG2RAD);
      const stabilityCorrection = 7 * (pathYaw - 4 * excessSlip - yawRate);
      const correction = driftCorrection * driftControl + stabilityCorrection * stability;
      // Scale authority to the loaded contact patches, including surface and tyre grip.
      let availableMoment = 0;
      for (const w of this.wheels) if (w.contact) availableMoment += w.muN * this.wheelbase * 0.35;
      const moment = clamp(correction * this.inertiaY, -availableMoment, availableMoment);
      this.torque.addScaledVector(this.up, moment);
    }

    // ---- integrate velocities (semi-implicit Euler)
    vel.addScaledVector(this.force, this.invMass * dt);
    _iw.copy(this.torque).applyMatrix3(this.invInertia);
    this.angularVelocity.addScaledVector(_iw, dt);

    // ---- friction constraints: hold, low-speed braking and lateral grip
    for (let it = 0; solveContacts && it < SOLVER_ITERATIONS; it++) {
      for (let wi = 0; wi < 4; wi++) {
        const w = this.wheels[wi];
        if (!w.contact) continue;
        const bx = w.boundX * dt;
        const by = w.boundY * dt;
        if (bx <= 0 && by <= 0) continue;
        let nx = w.accX;
        let ny = w.accY;
        if (bx > 0) nx -= this._pointVelocity(w.r, _b).dot(w.fwd) * w.meffX;
        if (by > 0) ny -= this._pointVelocity(w.rLat, _b).dot(w.axle) * w.meffY;
        if (nx > bx) nx = bx; else if (nx < -bx) nx = -bx;
        if (ny > by) ny = by; else if (ny < -by) ny = -by;
        const tx = nx + w.fx * dt;
        const ty = ny + w.fy * dt;
        const bound = w.bound * dt;
        const totalSq = tx * tx + ty * ty;
        if (totalSq > bound * bound) {
          const k = bound / Math.sqrt(totalSq);
          nx = tx * k - w.fx * dt;
          ny = ty * k - w.fy * dt;
        }
        const jx = nx - w.accX;
        const jy = ny - w.accY;
        w.accX = nx;
        w.accY = ny;
        if (jx !== 0) this._applyImpulse(w.fwd.x * jx, w.fwd.y * jx, w.fwd.z * jx, w.r);
        if (jy !== 0) this._applyImpulse(w.axle.x * jy, w.axle.y * jy, w.axle.z * jy, w.rLat);
      }
    }

    // ---- penetration contacts may push the body out, never throw it
    // Bump stops and chassis contacts are stiff penalty springs. Where the ground rises faster than the
    // car can follow (a bank, a cut face, a step between road beds) they compress a long way in a step or
    // two and hand all that energy back as separation speed. Take back the part of this step's penalty
    // impulse that would separate a contact point faster than maxSeparationSpeed (a max depenetration
    // velocity): the body still comes out of the ground, but no faster than that.
    if (penetrations > 0) {
      const vSep = bd.maxSeparationSpeed;
      for (let it = 0; it < 4; it++) {
        for (let pi = 0; pi < penetrations; pi++) {
          const c = this._penetrations[pi];
          if (c.budget <= 0) continue;
          const excess = this._pointVelocity(c.r, _b).dot(c.n) - vSep;
          if (excess <= 0) continue;
          const j = Math.min(c.budget, excess * this._effectiveMass(c.r, c.n));
          c.budget -= j;
          this._applyImpulse(-c.n.x * j, -c.n.y * j, -c.n.z * j, c.r);
        }
      }
    }

    // ---- clamp spin, integrate pose
    const maxW = t.limits.maxAngularSpeed;
    const wl = this.angularVelocity.length();
    if (wl > maxW) this.angularVelocity.multiplyScalar(maxW / wl);
    this.position.addScaledVector(vel, dt);
    {
      const qq = this.quaternion;
      const wv = this.angularVelocity;
      const h = 0.5 * dt;
      const qx = qq.x; const qy = qq.y; const qz = qq.z; const qw = qq.w;
      qq.set(
        qx + h * (wv.x * qw + wv.y * qz - wv.z * qy),
        qy + h * (wv.y * qw + wv.z * qx - wv.x * qz),
        qz + h * (wv.z * qw + wv.x * qy - wv.y * qx),
        qw + h * (-wv.x * qx - wv.y * qy - wv.z * qz),
      ).normalize();
    }
    this._updateFrame();

    // ---- barriers and obstacles
    this._collide(dt);

    // ---- wheel bookkeeping
    let onGround = 0;
    const spinAlong = dtr.gear === -1 ? -1 : 1;
    let totalSpin = 0;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      if (w.contact) onGround++;
      // Lateral tyre force this step (force model + friction impulses), along chassis-right: next step's
      // geometric load transfer.
      w.latForce = w.contact ? (w.fy + w.accY / dt) * w.axle.dot(this.right) : 0;
      w.spinSpeed = w.omega;
      if (w.geared) totalSpin += Math.max(0, (w.omega - w.vLong / w.radius) * spinAlong);
      if (tire.slickThermal) {
        // Lumped tread temperature: slip work and casing flex heat the contact patch.
        // Airflow and the road draw heat away even on a straight.
        let heating = 0;
        if (w.contact) {
          const longitudinal = w.fx + w.accX / dt;
          const slipSpeed = Math.abs(w.spinSpeed * w.radius - w.vLong);
          heating = 0.45 * (Math.abs(w.latForce * w.vLat) + Math.abs(longitudinal) * slipSpeed)
            + 0.009 * w.tyreLoad * Math.abs(w.vLong);
        }
        const cooling = (15 + 0.38 * speed) * (w.temperature - this.roadTemperature);
        w.temperature = clamp(w.temperature + dt * (heating - cooling) / tire.slickThermal.heatCapacity, -20, 160);
      }
      w.spinAngle += w.spinSpeed * dt;
      if (Math.abs(w.spinAngle) > 1e4) {
        const turns = w.spinAngle - w.spinAngle % (Math.PI * 2);
        w.spinAngle -= turns;
        w.prevSpin -= turns;
      }
    }
    this.driveSpin = totalSpin / gearedCount;
    if (onGround === 0) this.airTime += dt;
    else {
      if (this.wasAirborne) {
        let vn = 0;
        for (let wi = 0; wi < 4; wi++) { const w = this.wheels[wi]; if (w.contact) vn = Math.max(vn, -this._pointVelocity(w.r, _b).dot(w.normal)); }
        this.frameLanding = Math.max(this.frameLanding, vn, this.landingSpeed || 0);
      }
      this.airTime = 0;
    }
    this.landingSpeed = onGround === 0 ? Math.max(0, -vel.y) : 0;
    this.wasAirborne = this.airTime > 0.15;
    this.onGround = onGround;

    // ---- g-forces
    _a.subVectors(vel, this.prevVelocity).divideScalar(dt);
    const blend = 1 - Math.exp(-12 * dt);
    this.gLong += (_a.dot(this.forward) / GRAVITY - this.gLong) * blend;
    this.gLat += (_a.dot(this.right) / GRAVITY - this.gLat) * blend;
    this.prevVelocity.copy(vel);

    // ---- robustness
    if (!finiteVec(this.position) || !finiteVec(vel) || !finiteVec(this.angularVelocity)
      || !Number.isFinite(this.quaternion.x + this.quaternion.y + this.quaternion.z + this.quaternion.w)) {
      this._recoverMotion();
    } else {
      this.goodPosition.copy(this.position);
      this.goodQuaternion.copy(this.quaternion);
    }
  }

  _recoverMotion() {
    this.position.copy(this.goodPosition);
    this.quaternion.copy(this.goodQuaternion);
    this.drivetrain.reset();
    this.throttle = this.steerAngle = this.steerInput = 0;
    for (const w of this.wheels) {
      w.accX = w.accY = w.latForce = w.spinAngle = 0;
      w.contact = false;
      w.compression = 0;
      w.temperature = this.tuning.tire.slickThermal?.initial ?? this.roadTemperature;
    }
    this._resetMotion();
  }

  _collide() {
    const world = this.world;
    const barrier = typeof world?.collideBarrier === 'function';
    const obstacle = typeof world?.collideObstacle === 'function';
    if (!barrier && !obstacle) return;
    for (let pass = 0; pass < 2; pass++) {
      const useBarrier = pass === 0;
      if (useBarrier ? !barrier : !obstacle) continue;
      const count = this.collisionSpheres.length + (useBarrier ? 0 : 1);
      for (let i = 0; i < count; i++) {
        let radius;
        if (i < this.collisionSpheres.length) {
          const sph = this.collisionSpheres[i];
          this._toWorld(sph.local, _a);
          radius = sph.radius;
        } else {
          _a.copy(this.position);
          radius = this.tuning.body.obstacleCentreRadius;
        }
        _hit.hit = false; _hit.depth = 0; _hit.nx = 0; _hit.nz = 0;
        if (useBarrier) world.collideBarrier(_a.x, _a.y, _a.z, radius, _hit);
        else world.collideObstacle(_a.x, _a.y, _a.z, radius, _hit);
        if (!_hit.hit || !(_hit.depth > 0)) continue;
        this._resolveWallHit(_a, radius, _hit);
      }
    }
  }

  _resolveWallHit(centre, radius, hit) {
    const nl = Math.hypot(hit.nx, hit.nz);
    if (!(nl > 1e-6)) return;
    const nx = hit.nx / nl;
    const nz = hit.nz / nl;
    const depth = Math.min(hit.depth, 1.0);
    // Positional push-out.
    this.position.x += nx * depth;
    this.position.z += nz * depth;
    // Contact point at the sphere surface, relative to the CoM (after push-out).
    _e.set(centre.x + nx * depth - nx * radius, centre.y, centre.z + nz * depth - nz * radius).sub(this.position);
    _d.set(nx, 0, nz);
    const vc = this._pointVelocity(_e, _b);
    const vn = vc.dot(_d);
    if (vn >= 0) return;
    const bd = this.tuning.body;
    const mn = this._effectiveMass(_e, _d);
    const jn = -(1 + bd.restitution) * vn * mn;
    this._applyImpulse(_d.x * jn, 0, _d.z * jn, _e);
    this.frameImpact = Math.max(this.frameImpact, -vn);
    // Friction along the wall (horizontal tangent and vertical).
    const vc2 = this._pointVelocity(_e, _b);
    _c.copy(vc2).addScaledVector(_d, -vc2.dot(_d));
    const vt = _c.length();
    // Remember where the body touched (world space) for sparks, and how fast it slides along the wall for scrape audio.
    // Scrape speed: how fast the car's body travels along the wall (horizontal), steadier than the
    // contact-point velocity, which spikes with the spin an impact imparts.
    const vel = this.velocity;
    const along = Math.hypot(vel.x - nx * (vel.x * nx + vel.z * nz), vel.z - nz * (vel.x * nx + vel.z * nz));
    this.frameScrape = Math.max(this.frameScrape, along);
    const contactStrength = -vn + vt * 0.25;
    if (contactStrength > this.frameContact.strength) {
      const fc = this.frameContact;
      fc.x = this.position.x + _e.x; fc.y = this.position.y + _e.y; fc.z = this.position.z + _e.z;
      fc.nx = nx; fc.nz = nz; fc.strength = contactStrength;
    }
    if (vt > 1e-5) {
      _c.multiplyScalar(1 / vt);
      const mt = this._effectiveMass(_e, _c);
      const jt = Math.min(vt * mt, bd.wallFriction * jn);
      this._applyImpulse(-_c.x * jt, -_c.y * jt, -_c.z * jt, _e);
    }
  }

  // ---------------------------------------------------------------- output

  _writeState(alpha) {
    const s = this.state;
    s.position.lerpVectors(this.prevOrigin, this.currOrigin, alpha);
    s.quaternion.slerpQuaternions(this.prevQuat, this.quaternion, alpha);
    s.velocity.copy(this.velocity);
    s.angularVelocity.copy(this.angularVelocity);
    s.forward.copy(this.forward);
    s.right.copy(this.right);
    s.up.copy(this.up);
    const speed = this.velocity.length();
    s.speed = speed;
    s.speedKmh = speed * 3.6;
    s.forwardSpeed = this.velocity.dot(this.forward);
    s.lateralSpeed = this.velocity.dot(this.right);
    s.slipAngle = speed > 1.5 ? Math.atan2(s.lateralSpeed, Math.abs(s.forwardSpeed)) : 0;
    s.yawRate = this.angularVelocity.dot(this.up);
    s.steerAngle = lerp(this.prevSteer, this.steerAngle, alpha);
    s.throttle = this.throttle;
    s.brake = this.brake;
    s.handbrake = this.handbrake;
    s.boosting = this.boosting;
    const dtr = this.drivetrain;
    s.rpm = dtr.rpm;
    s.turboLoad = dtr.t.sequentialTurbos ? dtr.turboLoad : undefined;
    s.revLimit = dtr.t.raceSequential || dtr.t.manualClutch ? dtr.limiter : undefined;
    s.shiftRpm = dtr.t.upshiftRpm;
    s.rpmMax = this.tuning.drivetrain.redlineRpm;
    s.gear = dtr.gear === -1 ? 'R' : dtr.gear === 0 ? 'N' : dtr.gear;
    s.shifted = this.frameShifted;
    let onGround = 0;
    const counts = this._surfaceCounts || (this._surfaceCounts = new Array(SURFACE_PROPS.length).fill(0));
    counts.fill(0);
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi];
      const ws = w.state;
      ws.contact = w.contact;
      ws.compression = lerp(w.prevCompression, w.contact ? w.compression : -this.tuning.suspension.travel, alpha);
      ws.steerAngle = w.front ? frontWheelAngle(s.steerAngle, w.mount.x, this.wheelbase) : 0;
      ws.spinAngle = lerp(w.prevSpin, w.spinAngle, alpha);
      ws.spinSpeed = w.spinSpeed;
      ws.slip = w.slip;
      ws.load = w.load;
      ws.temperature = w.temperature;
      ws.absActive = Boolean(w.absActive);
      ws.tcActive = Boolean(w.tcActive);
      ws.locked = Boolean(w.locked);
      ws.surface = w.sample.surface;
      ws.contactPoint.x = w.point.x; ws.contactPoint.y = w.point.y; ws.contactPoint.z = w.point.z;
      ws.contactNormal.x = w.normal.x; ws.contactNormal.y = w.normal.y; ws.contactNormal.z = w.normal.z;
      if (w.contact) {
        onGround++;
        if (w.sample.surface >= 0 && w.sample.surface < counts.length) counts[w.sample.surface]++;
      }
    }
    s.wheelsOnGround = onGround;
    s.airborne = this.airTime > 0.15;
    if (onGround > 0) {
      let best = 0;
      for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
      s.surface = best;
    }
    s.gLong = this.gLong;
    s.gLat = this.gLat;
    s.impact = this.frameImpact;
    s.landing = this.frameLanding;
    s.scrape = this.frameContact.strength >= 0 ? this.frameScrape : 0;
    if (this.frameContact.strength >= 0) {
      const fc = this.frameContact;
      s.impactPoint.x = fc.x; s.impactPoint.y = fc.y; s.impactPoint.z = fc.z;
      s.impactNormal.x = fc.nx; s.impactNormal.z = fc.nz;
    }
    s.upsideDown = this.up.y < 0;
    return s;
  }
}

export default Vehicle;
