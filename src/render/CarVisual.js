import * as THREE from 'three';
import { nitrousDisplay } from './GarageParts.js';
import { FittedParts } from './FittedParts.js';
import { NitroJets } from './NitroJets.js';
import { Cockpit, cockpitEye } from './Cockpit.js';
import { createCarModel } from './ModelCar.js';
import { getCar } from '../vehicle/cars.js';
import { bodyPoseTarget, smoothBodyPose } from './bodyPose.js';
import { CarLights } from './CarLights.js';

const SPIN_AXIS = new THREE.Vector3(0, 1, 0);
const spinQuat = new THREE.Quaternion();

const WHEEL_KEYS = ['frontLeft', 'frontRight', 'rearLeft', 'rearRight'];

/**
 * The visible car: the procedural model plus headlights, driven straight from a VehicleState.
 * The physics owns all motion (body roll and pitch are in the chassis quaternion, wheel travel in each
 * wheel's compression); on top of that the body shell leans a little further the same way (bodyPose.js)
 * so the suspension reads from the chase camera.
 */
export class CarVisual {
  /**
   * @param {object} options
   * @param {number} options.color
   * @param {{x:number,y:number,z:number}[]} options.wheelLayout  Vehicle.wheelLayout (rest wheel centres).
   * @param {string} [options.carId]  An id from src/vehicle/cars.js.
   */
  constructor({ color = 0xe9eef5, wheelLayout, carId = 'hatch', deferCockpit = false }) {
    this.model = createCarModel(carId, { color, wheelLayout });
    this.group = this.model;
    this.carId = this.model.carDef ? carId : 'hatch';

    this.nitroJets = NitroJets.attachTo(this.model, getCar(this.carId).exhaustTips);
    // Headlights (off / low / high), tail, brake, high-mounted stop and reversing lamps, fitted to the model.
    this.lights = new CarLights(this.model, this.carId);
    this.night = false;

    // A soft contact patch keeps the car planted on asphalt and pavement.
    // It is cheaper than a second shadow-casting light and survives every quality tier.
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 256;
    const shadowCtx = shadowCanvas.getContext('2d');
    const shadowFade = shadowCtx.createRadialGradient(128, 128, 0, 128, 128, 126);
    shadowFade.addColorStop(0, 'rgba(0,0,0,.86)');
    shadowFade.addColorStop(.5, 'rgba(0,0,0,.58)');
    shadowFade.addColorStop(.8, 'rgba(0,0,0,.18)');
    shadowFade.addColorStop(1, 'rgba(0,0,0,0)');
    shadowCtx.fillStyle = shadowFade;
    shadowCtx.fillRect(0, 0, 256, 256);
    const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: shadowTexture, transparent: true, depthWrite: false, color: 0x000000,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      }),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.scale.set(2.55, 5.15, 1);
    this.contactShadow.position.y = 0.018;
    this.contactShadow.renderOrder = 1;
    this.model.add(this.contactShadow);

    // The drift-car interior for the cockpit camera. Built once, shown only in that view, when the
    // exterior shell (which would otherwise fill the windscreen from inside) is hidden.
    // Model cars keep their real body in view from inside (its panels face away from the driver and are
    // not drawn, so the bonnet and mirrors show through the glass); the hatch gets a modelled bonnet.
    const style = getCar(this.carId).cockpit;
    this.cockpit = null;
    if (!deferCockpit) this.ensureCockpit();
    this.interior = false;
    const eye = cockpitEye(style);
    /** Driver's eye in car space, for the cockpit camera. */
    this.cockpitEye = { ...eye, y: eye.y + this.model.chassisOffsetY };

    this.neonWanted = true;
    this.neonLevel = 0.2;

    // Visible suspension: geometry for turning wheel compressions into body attitude.
    const layout = wheelLayout?.length === 4 ? wheelLayout : null;
    this.poseGeometry = {
      trackFront: layout ? Math.abs(layout[1].x - layout[0].x) : 1.6,
      trackRear: layout ? Math.abs(layout[3].x - layout[2].x) : 1.6,
      wheelbase: layout ? Math.abs(layout[2].z - layout[0].z) : 2.6,
    };
    this.bodyPose = { roll: 0, pitch: 0, squat: 0 };
    this.bodyPoseTarget = { roll: 0, pitch: 0, squat: 0 };
  }

  /** Garage previews only need the exterior. Build the selected interior before driving. */
  ensureCockpit() {
    if (this.cockpit) return this.cockpit;
    const style = getCar(this.carId).cockpit;
    const procedural = !this.model.carDef;
    this.cockpit = new Cockpit({
      paint: procedural ? this.model.bodyMaterial : null,
      stripe: procedural ? this.model.stripeMaterial : null,
      style, stageKit: procedural, motion: this.model.driver.motion,
    });
    this.model.chassis.add(this.cockpit);
    return this.cockpit;
  }

  /** Switch between the exterior car and the interior seen from the driver's seat. */
  setInteriorView(on) {
    on = Boolean(on);
    if (on === this.interior) return;
    this.interior = on;
    this.ensureCockpit().visible = on;
    if (on) this.cockpit.rearView?.reset();
    for (const child of this.model.chassis.children) {
      if (child !== this.cockpit && child !== this.model.engineBay && child !== this.model.bodyMesh && child !== this.nitroJets && child !== this.parts?.cage) child.visible = !on;
    }
    for (const pivot of this.model.wheelPivots.values()) pivot.visible = !on;
  }

  setColor(color) {
    this.model.setColor(color);
  }

  setQuality(quality) {
    this.model.setQuality?.(quality);
  }

  /**
   * Apply the player's cosmetics.
   * @param {{paint?: {color:number, metalness?:number, roughness?:number}, rimColor?: number, number?: string, neon?: {color:(number|null), cycle?:boolean}}} look
   */
  setLook({ paint, rim, rimColor, number, neon, chassisStage } = {}) {
    if (paint) this.model.setPaint(paint);
    if (rim || rimColor !== undefined) {
      this.model.setRimColor(rim || rimColor);
      this.parts ??= new FittedParts(this.model, this.carId);
      this.parts.setRim(rim || { color: rimColor, spokeStyle: 'five-spoke' });
      this.parts.setNight(this.night);
      if (this.night) this.model.setNightFinish(true);
    }
    if (chassisStage !== undefined) this.parts?.setStage(chassisStage);
    if (number) this.model.setNumber(number);
    if (neon !== undefined) this.model.setUnderglow(neon);
  }

  /**
   * Underglow brightness for the time of day (see neonLevel in config.js), and the driver's own
   * on/off switch (G). The colour comes from setLook.
   */
  setNeon({ level = this.neonLevel, on = this.neonWanted } = {}) {
    this.neonLevel = level;
    this.neonWanted = Boolean(on);
    this.model.setUnderglowLevel(this.neonWanted ? level : 0);
  }

  /** True when an underglow colour is equipped (whether or not it is switched on). */
  get hasNeon() {
    return Boolean(this.model.underglow.option);
  }

  /** true / false, or a mode: 0 off, 1 low beam, 2 high beam. */
  setHeadlights(on) {
    this.lights.setHeadlights(on === true ? 1 : on === false ? 0 : on);
  }

  /** The lamp switch: off, low, high, off. Returns the new mode. */
  cycleHeadlights() {
    return this.lights.cycle();
  }

  get headlightsOn() {
    return this.lights.mode > 0;
  }

  get headlightMode() {
    return this.lights.mode;
  }

  /** Tail lamps stay lit at night even with the headlights switched off. */
  setNight(night) {
    this.night = Boolean(night);
    this.model.setNightFinish(this.night);
    this.parts?.setNight(this.night);
  }

  /**
   * @param {import('../core/contracts.js').VehicleState} state
   * @param {number} [dt]  Frame time, for the interior animation.
   */
  sync(state, dt = 1 / 60, chargeFraction = 1, wetness = 0, pitService = false) {
    this.model.position.copy(state.position);
    this.model.quaternion.copy(state.quaternion);
    this.model.setSteering(state.steerAngle, dt, state);
    const reversing = state.gear === 'R';
    // VehicleState.brake already follows the remapped pedal in reverse.
    const braking = state.brake > 0.05 && (!reversing || this.carId === 'gt');
    this.lights.update({ braking, reversing, night: this.night, wetness }, dt);
    for (let i = 0; i < 4; i += 1) {
      const wheel = state.wheels[i];
      this.model.setSuspension(WHEEL_KEYS[i], wheel.compression);
      this.model.setWheelSpin(WHEEL_KEYS[i], wheel.spinAngle);
      if (this.carId === 'hatch') this.model.setTyreSurface(WHEEL_KEYS[i], wheel, state.speed, dt);
    }
    // Extra body lean from the suspension; none from the driver's seat (the eye is fixed to the car).
    if (this.interior) this.bodyPoseTarget.roll = this.bodyPoseTarget.pitch = this.bodyPoseTarget.squat = 0;
    else bodyPoseTarget(state.wheels, this.poseGeometry, this.bodyPoseTarget);
    smoothBodyPose(this.bodyPose, this.bodyPoseTarget, dt);
    this.model.setBodyDynamics?.(this.bodyPose);
    this.nitroJets.update(dt, state.boosting, chargeFraction);
    if (this.interior) this.cockpit.update(state, dt, this.lights, pitService);

    let grounded = 0;
    // Mean contact height: the highest wheel (one tyre on a kerb) left the blob floating under the car.
    let groundY = 0;
    for (let i = 0; i < 4; i += 1) {
      const wheel = state.wheels[i];
      if (!wheel.contact) continue;
      grounded += 0.25;
      groundY += wheel.contactPoint.y;
    }
    if (grounded > 0) groundY /= grounded * 4;
    this.contactShadow.visible = grounded > 0;
    // The blob lives in car space, so pin it to the actual contact height
    // instead of the model origin. Sidewalk crowns and parkade ramps then
    // never push the shadow under the surface.
    if (grounded > 0) this.contactShadow.position.y = groundY - this.model.position.y + 0.02;
    this.model.updateUnderglow(dt, grounded);
  }

  /**
   * Home showcase: turn the synced car about its own up axis (call after sync). The road under a parked car
   * is usually sloped; spinning about its local up keeps all four wheels on that slope instead of wobbling.
   */
  spinInPlace(yaw) {
    spinQuat.setFromAxisAngle(SPIN_AXIS, yaw);
    this.model.quaternion.multiply(spinQuat);
  }

  inspectPart(slot) {
    if (this.inspectedPart === slot) return;
    this.inspectedPart = slot;
    this.parts?.inspectBrakes(slot === 'chassis');
    if (slot === 'nitro' && !this.nitrousStand) {
      this.nitrousStand = nitrousDisplay();
      const wheel = this.model.wheelPivots.get('rearRight').position;
      this.nitrousStand.position.set(wheel.x + .6, 0, wheel.z - .38);
      this.model.add(this.nitrousStand);
    }
    if (this.nitrousStand) this.nitrousStand.visible = slot === 'nitro';
  }

  dispose() {
    this.nitrousStand?.removeFromParent();
    this.nitrousStand?.traverse(node => {
      node.geometry.dispose();
      node.material.map?.dispose();
      node.material.dispose();
    });
    this.parts?.dispose();
    this.nitroJets.dispose();
    this.lights.dispose();
    this.cockpit?.dispose();
    this.contactShadow.geometry.dispose();
    this.contactShadow.material.map.dispose();
    this.contactShadow.material.dispose();
    this.model.parent?.remove(this.model);
    this.model.dispose();
  }
}
