import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Integrate the flame inside a small box per outlet. It keeps its volume from the rear
// chase camera as well as in profile. All outlets share one material and draw call.
const vertexShader = /* glsl */ `
  attribute vec4 outlet;
  varying vec3 entry, eye;
  varying float seed;
  void main() {
    entry = position - outlet.xyz;
    eye = (inverse(modelViewMatrix) * vec4(0., 0., 0., 1.)).xyz - outlet.xyz;
    seed = outlet.w;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;

const fragmentShader = /* glsl */ `
  uniform float age, duration, strength, phase, kitStage;
  varying vec3 entry, eye;
  varying float seed;
  void main() {
    // Separate pipes catch a few milliseconds apart, as the exhaust gases arrive.
    float t = (age - seed * min(.018, duration * .12)) / duration;
    if (t <= 0. || t >= 1.) discard;
    float power = smoothstep(0., .18, t) * (1. - smoothstep(.47, 1., t)) * strength;
    float wave = age * 57. + phase + seed * 6.;
    float reach = (.75 + kitStage * .12) * (.32 + .68 * power) * (1. + .065 * sin(wave));
    vec3 ray = normalize(entry - eye);
    vec3 direction = mix(vec3(-1.), vec3(1.), step(vec3(0.), ray));
    vec3 exitFace = mix(vec3(-.15, -.14, 0.), vec3(.15, .16, reach), step(vec3(0.), ray));
    // The box extends past the tip. Start at the boundary of the active flame.
    vec3 p = entry + ray * max(0., (entry.z - reach) / max(-ray.z, .0001));
    if (p.z > reach + .0001) discard;
    vec3 d = (exitFace - p) / (direction * max(abs(ray), vec3(.0001)));
    float stepSize = max(0., min(d.x, min(d.y, d.z))) / 12.;
    vec3 radiance = vec3(0.);
    float opacity = 0.;
    for (int i = 0; i < 12; i++) {
      vec3 s = p + ray * ((float(i) + .5) * stepSize);
      float z = clamp(s.z / reach, 0., 1.);
      // A neck near the nozzle, an expanding middle and a torn, cooling tip.
      vec2 bend = vec2(sin(wave - z * 8.), cos(wave * .76 - z * 10.))
                * (.004 + .026 * z * z);
      bend.y += .017 * z * z;
      vec2 xy = s.xy - bend;
      float radius = (.044 + kitStage * .007 + .041 * sin(3.14159 * z)) * (1. - .82 * z * z);
      float ripple = sin(z * 21. - wave * 1.7 + xy.x * 47.)
                   * cos(z * 13. - wave + xy.y * 64.);
      float radial = length(xy) / radius + ripple * (.07 + .24 * z);
      float density = (1. - smoothstep(.40, 1.25, radial)) * (1. - smoothstep(.65, 1., z));
      float hot = (1. - smoothstep(.2, .9, radial)) * (1. - smoothstep(.22, .82, z));
      float bands = pow(.5 + .5 * cos(z * 39. - .4 * sin(wave)), 3.)
                  * hot * (1. - smoothstep(.08, .60, z));
      vec3 gas = mix(vec3(1.65, .19, .018), vec3(3.6, 2.45, .92), hot);
      gas = mix(gas, vec3(.40, .43, 2.2), (1. - smoothstep(.015, .24, z)) * (.54 + .34 * clamp(radial, 0., 1.)));
      // Fitted nitrous hardware gives the hot core a progressively cooler blue-white tint.
      gas = mix(gas, vec3(.31, 1.15, 2.7) + hot * vec3(2.3, 1.7, .8), kitStage * .24);
      gas += bands * vec3(.85, .95, 1.35);
      float alpha = 1. - exp(-density * power * stepSize * 28.);
      radiance += (1. - opacity) * alpha * gas;
      opacity += (1. - opacity) * alpha;
    }
    if (opacity < .005) discard;
    gl_FragColor = vec4(radiance / opacity, opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class NitroJets extends THREE.Mesh {
  static attachTo(car, tips) {
    const jets = new NitroJets(tips);
    // Outlets are specified relative to the car at rest. Follow the moving chassis.
    jets.position.y = -car.chassisOffsetY;
    car.chassis.add(jets);
    return jets;
  }

  constructor(tips, random = Math.random) {
    const pipes = tips.map(([x, y, z], i) => {
      const pipe = new THREE.BoxGeometry(.32, .32, 1.20);
      pipe.translate(x, y + .01, z + .60);
      const outlets = new THREE.Float32BufferAttribute(new Float32Array(pipe.attributes.position.count * 4), 4);
      for (let v = 0; v < outlets.count; v++) outlets.setXYZW(v, x, y, z, i / Math.max(1, tips.length - 1));
      pipe.setAttribute('outlet', outlets);
      return pipe;
    });
    const geometry = mergeGeometries(pipes);
    pipes.forEach(pipe => pipe.dispose());
    const material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      uniforms: { kitStage: {value: 0}, age: { value: 0 }, duration: { value: .22 }, strength: { value: 1 }, phase: { value: 0 } },
    });
    super(geometry, material);
    this.name = 'NitroJets';
    this.random = random;
    this.visible = false;
    this.held = false;
    this.nextPulse = 0;
    this.echoPending = false;
  }

  ignite(lowCharge, echo) {
    const u = this.material.uniforms;
    u.age.value = 0;
    u.phase.value = this.random() * Math.PI * 2;
    if (lowCharge) {
      u.duration.value = echo ? .09 + this.random() * .05 : .16 + this.random() * .07;
      u.strength.value = echo ? .48 + this.random() * .15 : .68 + this.random() * .17;
      this.echoPending = !echo && this.random() < .48;
      const gap = this.echoPending ? .09 + this.random() * .05 : .38 + this.random() * .29;
      this.nextPulse = u.duration.value + gap;
    } else {
      u.duration.value = .095 + this.random() * .035;
      u.strength.value = .84 + this.random() * .16;
      this.echoPending = false;
      this.nextPulse = u.duration.value + .012 + this.random() * .016;
    }
  }

  update(dt, boosting, chargeFraction = 1) {
    if (dt <= 0) return;
    const u = this.material.uniforms;
    const lowCharge = chargeFraction <= .18;
    if (boosting && !this.held) this.ignite(lowCharge, false);
    this.held = Boolean(boosting);
    if (!this.held && !this.visible) return;
    // Carry overshoot to the next pulse so its onset is independent of the frame rate.
    let elapsed = u.age.value + dt;
    while (this.held && elapsed >= this.nextPulse) {
      elapsed -= this.nextPulse;
      this.ignite(lowCharge, this.echoPending);
    }
    u.age.value = this.held ? elapsed : Math.max(elapsed, u.duration.value * .76);
    this.visible = u.age.value < u.duration.value + Math.min(.018, u.duration.value * .12);
  }

  dispose() {
    this.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
