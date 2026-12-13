// The sky follows the eye but never the car's heading. The Earth stays
// north of the track, in front of the shared star field and behind the hills.
import * as THREE from 'three';
import { resolveAtmospherePreset } from '../Atmosphere.js';

export function lunarSky() {
  const sky = new THREE.Group();
  sky.name = 'Lunar sky';
  const preset = resolveAtmospherePreset('day', 'lunar');
  const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - preset.lightElevation),
    THREE.MathUtils.degToRad(180 - preset.azimuth));
  const direction = new THREE.Vector3(-0.24, 0.19, -1).normalize();
  const space = new THREE.Mesh(new THREE.SphereGeometry(0.92, 32, 18), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    uniforms: { sun: { value: sun }, earth: { value: direction } },
    vertexShader: `
      varying vec3 dir;
      void main() {
        dir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_Position.z = gl_Position.w;
      }`,
    fragmentShader: `
      varying vec3 dir;
      uniform vec3 sun, earth;
      void main() {
        vec3 v = normalize(dir);
        float d = length(v - sun);
        float halo = max(0., length(v - earth) - .188);
        vec3 light = vec3(.001, .002, .006) + vec3(.003, .007, .015) * exp(-abs(v.y) * 8.);
        light += vec3(.013, .083, .18) * exp(-halo * 29.);
        light += vec3(1., .76, .49) * (.004 / (.002 + d*d*4.) + .24 * exp(-d*10.));
        light += 2. * (1. - smoothstep(.012, .015, d));
        gl_FragColor = vec4(light, 1.);
        #include <colorspace_fragment>
      }`,
  }));
  space.frustumCulled = false;
  space.renderOrder = 1000;
  sky.add(space);

  const material = new THREE.MeshBasicMaterial({
    transparent: true, fog: false, depthWrite: false, toneMapped: false,
  });
  const earth = new THREE.Mesh(new THREE.PlaneGeometry(0.287, 0.287), material);
  earth.name = 'Earth';
  earth.position.copy(direction).multiplyScalar(0.7);
  earth.lookAt(0, 0, 0);
  earth.renderOrder = -995;
  earth.visible = false;
  sky.add(earth);
  // TextureLoader needs a DOM. Leave the scene constructible in the Node race tests.
  if (typeof document !== 'undefined') {
    material.map = new THREE.TextureLoader().load(new URL('../../assets/maps/lunar/earth.webp', import.meta.url).href,
      () => { earth.visible = true; });
    material.map.colorSpace = THREE.SRGBColorSpace;
  }
  return sky;
}
