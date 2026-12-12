import * as THREE from 'three';
import { resolveAtmospherePreset } from '../Atmosphere.js';

const LOOKS = {
  day: [0x359fdc, 0x2763b2, 0xffce4e, 1],
  sunset: [0xf48a85, 0x7859b4, 0xffba54, 1],
  night: [0x23396a, 0x110f35, 0xffefbc, 0],
};

// A curved painted backdrop behind the three-dimensional cloud banks.
// The disc and its hand-shaped rays sit just above the hills in chase view.
export function claySky() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false,
    uniforms: {
      horizon: { value: new THREE.Color() }, sky: { value: new THREE.Color() },
      zenith: { value: new THREE.Color() }, yolk: { value: new THREE.Color() },
      disc: { value: new THREE.Vector3() }, sunny: { value: 1 },
    },
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
      }`,
    fragmentShader: `
      varying vec3 ray;
      uniform vec3 horizon, sky, zenith, yolk, disc;
      uniform float sunny;
      void main() {
        vec3 d = normalize(ray);
        vec3 tint = mix(horizon, sky, smoothstep(-0.10, 0.36, d.y));
        tint = mix(tint, zenith, smoothstep(0.23, 0.66, d.y));
        vec3 delta = (d - disc) * 19.0;
        float r = length(delta);
        float a = atan(delta.y, dot(delta.xz, vec2(-disc.z, disc.x)));
        tint = mix(tint, yolk, exp(-r*r * 0.14) * 0.30);
        float rim = 1.0 + 0.02 * sin(5.0 * a) + 0.025 * cos(3.0 * a);
        float rays = abs(sin(a * 6.0)) * 0.72 + abs(r - 1.42);
        tint = mix(tint, yolk, sunny * (1.0 - smoothstep(0.23, 0.27, rays)));
        vec3 light = yolk * (1.0 + 0.17 * delta.y - 0.17 * delta.x - smoothstep(0.8, 1.0, r) * 0.18);
        tint = mix(tint, light, 1.0 - smoothstep(rim - 0.016, rim + 0.016, r));
        gl_FragColor = vec4(tint, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), material);
  sky.name = 'Painted sky';
  sky.frustumCulled = false;
  sky.renderOrder = 1000;
  return sky;
}

export function paintSky(sky, name) {
  const [low, top, disc, sunny] = LOOKS[name];
  const u = sky.material.uniforms;
  u.horizon.value.setHex(resolveAtmospherePreset(name, 'clay').fogColor);
  u.sky.value.setHex(low);
  u.zenith.value.setHex(top);
  u.yolk.value.setHex(disc);
  u.sunny.value = sunny;
  u.disc.value.set(name === 'sunset' ? -0.65 : 0.24, name === 'sunset' ? 0.20 : 0.348, -1).normalize();
}

// Animate only the props. The simulation, chase camera and steering always
// run on the game's regular clock.
export function makeFlock(geometries, material, site, index) {
  const flock = new THREE.Group();
  flock.name = 'Bluebirds';
  const birds = [];
  for (let k = 0; k < 3; k++) {
    const bird = new THREE.Mesh(geometries.bird, material);
    const wings = [];
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(geometries.wing, material);
      wing.position.set(0.35 * side, 0.06, 0.03);
      wing.scale.x = side;
      wings.push(wing);
      bird.add(wing);
    }
    bird.scale.setScalar(k ? 0.86 : 1.08);
    flock.add(bird);
    birds.push({ bird, wings });
  }
  flock.position.set(site.x, site.y, site.z);
  flock.rotation.y = site.yaw;
  const pose = (t) => {
    for (let k = 0; k < birds.length; k++) {
      const { bird, wings } = birds[k];
      const a = 0.31 * t + index * 2.6 - k * 0.24;
      const beat = 10 * t + k * 1.25;
      const dive = Math.sin(a * 2 + 0.7);
      bird.position.set(18 * Math.sin(a) + k * 2, k * 0.85 + dive * 2.9 + 0.13 * Math.sin(beat), 13 * Math.cos(a) - k * 1.8);
      bird.rotation.set(-0.17 * Math.cos(2 * a), Math.atan2(18 * Math.cos(a), -13 * Math.sin(a)), 0.28, 'YXZ');
      const flap = 0.22 + 0.94 * Math.sin(beat) * THREE.MathUtils.smoothstep(dive, -0.9, 0.05);
      wings[0].rotation.z = -flap;
      wings[1].rotation.z = flap;
    }
  };
  return { flock, pose };
}
