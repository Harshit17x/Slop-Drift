import * as T from 'three';
import { batch, gloveGeometry, sleeveGeometry, loft, tint } from './DriverGeometry.js';

const V = (x=0,y=0,z=0) => new T.Vector3(x,y,z);
const X = V(1,0,0), Y = V(0,1,0), Z = V(0,0,1);
const {clamp, smoothstep, damp} = T.MathUtils;
const shiftTime = .42;
const reachTime = .16;

// One timeline for both cameras, including during an in-progress shift.
export class DriverMotion {
  turn = 0;
  gear = null;
  direction = 1;
  timer = 0;
  brake = 0;
  pull = 0;
  shift = 0;
  flick = 0;

  // Faster racks on the two flat wheels keep crossed wrists out of the
  // instrument cluster. Only the visual steering column has this ratio.
  constructor(fixedGrips = false) {
    this.fixedGrips = fixedGrips;
  }

  setSteering(angle, dt) {
    const target = this.fixedGrips ? clamp(angle*2.85,-1.78,1.78) : clamp(angle*3.4,-2.7,2.7);
    const step = damp(this.turn,target,26,dt) - this.turn;
    this.turn += clamp(step,-10*dt,10*dt);
  }

  update(state, dt, sequential) {
    this.setSteering(state.steerAngle || 0,dt);
    const gear = state.gear ?? 'N';
    if (this.gear !== null && gear !== this.gear) {
      this.direction = Number(gear) < Number(this.gear) ? -1 : 1;
      // If another shift arrives during the reach, move on from the
      // current reach fraction instead of teleporting back to the rim.
      const progress = sequential ? Math.min(reachTime,this.timer,shiftTime-this.timer) : 0;
      this.timer = shiftTime - progress;
    }
    this.gear = gear;
    this.timer = Math.max(0,this.timer-dt);
    const elapsed = shiftTime - this.timer;
    this.flick = this.timer ? Math.sin(Math.PI*Math.min(1,elapsed/.18)) : 0;
    if (!sequential) return;

    const braking = Boolean(state.handbrake);
    this.brake = clamp(this.brake + (braking ? dt : -dt)/.18,0,1);
    // Close the hand on the lever before pulling it. Blend between targets
    // if a gear change and a handbrake input overlap.
    this.pull = damp(this.pull,braking && this.brake>.7 ? 1 : 0,24,dt);
    this.shift = smoothstep(Math.min(elapsed,this.timer),0,reachTime);
    const stroke = smoothstep(elapsed,reachTime,shiftTime-reachTime);
    this.stickAngle = -.12 + this.direction*.29*Math.sin(stroke*Math.PI)*(1-this.brake);
  }
}

const spin = new T.Quaternion(), leverRotation = new T.Quaternion();
const wrist = V(), axis = V(), bend = V(), elbow = V(), lateral = V();
const basis = new T.Matrix4();

function segment(mesh, from, to) {
  axis.subVectors(to,from);
  const length = axis.length();
  axis.normalize();
  // Keep the back of the cuff facing upwards, without a 180° flip near -Z.
  lateral.crossVectors(Y,axis).normalize();
  basis.makeBasis(lateral,bend.crossVectors(axis,lateral),axis);
  mesh.quaternion.setFromRotationMatrix(basis);
  mesh.position.copy(from);
  mesh.scale.z = length/.30;
}

function solveArm(arm) {
  const {shoulder,hand,side} = arm;
  wrist.set(side*.018,-.058,.068).applyQuaternion(hand.quaternion).add(hand.position);
  axis.subVectors(wrist,shoulder);
  const d = axis.length();
  axis.normalize();
  // Symmetric two-bone IK with a down-and-out elbow pole. Ease the last
  // few cm of extension instead of clamping the wrist short of its glove.
  bend.set(side*.39,-1,.08);
  bend.addScaledVector(axis,-bend.dot(axis)).normalize();
  const h2 = .312**2 - d*d*.25;
  const height = Math.sqrt((h2+Math.sqrt(h2*h2+.00005))*.5);
  elbow.lerpVectors(shoulder,wrist,.5).addScaledVector(bend,height);
  segment(arm.upper,shoulder,elbow);
  segment(arm.fore,elbow,wrist);
}

// The two flattened wheels keep their hands on the actual side handles.
// Round rims permit a staggered shuffle, one hand at a time, at high lock.
export function poseArms(arms, motion, mount, radius, paddles, knob, lever) {
  const turn = motion.turn;
  const brake = smoothstep(motion.brake,0,1);
  const reach = motion.shift + brake*(1-motion.shift);
  for (const arm of arms) {
    const {hand,side} = arm;
    const descending = side*turn > 0;
    const start = descending ? .83 : 1.77;
    const reset = motion.fixedGrips ? 0 : smoothstep(Math.abs(turn),start,start+.93);
    const angle = turn - Math.sign(turn)*reset*(descending ? 1.72 : 1.95);
    const release = Math.sin(reset*Math.PI)*(side<0 ? 1-reach : 1);
    spin.setFromAxisAngle(Z,-angle);
    hand.position.set(side*(radius+.016*release),0,.032*release)
      .applyQuaternion(spin).applyQuaternion(mount.quaternion).add(mount.position);
    hand.quaternion.copy(mount.quaternion).multiply(spin);
    let open = release;
    if (side>0 && reach>0 && knob && lever) {
      const lift = Math.sin(reach*Math.PI);
      hand.position.lerp(knob,motion.shift).lerp(lever,brake);
      hand.position.z += lift*.075;
      hand.position.y += lift*.044;
      leverRotation.setFromAxisAngle(X,.25*brake).multiply(spin.setFromAxisAngle(Y,.52));
      hand.quaternion.slerp(leverRotation,reach);
      open = Math.max(release*(1-reach),lift);
    }
    if (hand.morphTargetInfluences) {
      hand.morphTargetInfluences[0] = open;
      hand.morphTargetInfluences[1] = paddles && motion.direction===side ? motion.flick : 0;
    }
    solveArm(arm);
  }
}

export function buildArms(parent, centre, material, style) {
  // The exterior is seen at a fraction of the size, through glass. Use a
  // simpler silhouette there and keep the animated fingertips for the cockpit.
  const simple = !style;
  const glove = simple ? batch([tint(loft([
    [-.033,.005,.027],[-.019,.035,.046],[.014,.037,.047],[.045,.032,.041,.009,-.013],
    [.074,.032,.037,.018,-.053],[.087,.007,.01,.018,-.06],
  ],10),0x333840),
    tint(new T.SphereGeometry(1,8,6).scale(.017,.04,.02).rotateZ(.59).translate(-.018,.014,.026),0x3e444c),
    tint(new T.SphereGeometry(1,8,6).scale(.016,.049,.023).translate(.025,0,.002),0x4c5359),
  ]) : gloveGeometry();
  const sleeve = upper => simple ? batch([tint(loft([
    [-.042,.008,.008],[0,.059,.058],[.14,.055,.052],[.27,.043,.045],
    [.30,.046,.045],[.332,.008,.008],
  ],10),0x30343c),
    ...(upper ? [] : [
      tint(new T.CylinderGeometry(.048,.047,.037,12).rotateX(Math.PI/2).translate(0,0,.263),0x1e2027),
      tint(new T.BoxGeometry(.025,.006,.025).translate(0,.047,.263),0xe43127),
    ]),
  ]) : sleeveGeometry(upper,style.sleeve,style.gloveAccent);
  const upper = sleeve(true), fore = sleeve(false);
  function part(geometry) {
    const mesh = new T.Mesh(geometry,material);
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  return [-1,1].map(side => {
    const shoulder = centre.clone();
    shoulder.x += .187*side;
    const hand = part(glove);
    hand.scale.x = side;
    return {side, shoulder, hand, upper:part(upper), fore:part(fore)};
  });
}
