import { renderInset } from './cockpitPass.js';
import { speedValue } from '../ui/units.js';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mirrorFace } from './GT3R.js';

// The 10.3-inch display, illuminated controls, two nets and separate pit/night
// illumination follow the MY23 customer racer. Graphics are original to the game.
export function fitRaceCell(cabin, materials, canvasTexture) {
  const { dash, trim, metal, pad, red, suede, seat, cage } = materials;
  const cover = (url, list, u, v) => {
    if (!globalThis.document?.createElementNS) return;
    const map = new T.TextureLoader().load(url);
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.repeat.set(u, v);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    cabin.textures.push(map);
    for (const mat of list) {
      mat.map = map;
      mat.color.setHex(0xe2e6ed);
    }
  };
  // No dependency on whether the hatchback was loaded first.
  cover(new URL('../assets/cars/strada/twill.webp', import.meta.url).href, [trim, materials.seatShell], 3, 2);
  cover(new URL('../assets/cars/strada/suede.webp', import.meta.url).href, [dash, suede, seat], 4, 3);
  trim.roughness = 0.35;
  trim.metalness = 0.24;
  cabin.raceTrim = [trim, dash, suede, cage, red, seat];
  const add = (mat, ...args) => cabin.add_(cabin.boxGeo(...args), mat);
  // Recessed round ventilation nozzles, carbon brow and scuttle.
  add(dash, 1.68, 0.055, 0.22, 0, 0.818, -0.812, 0.12, 0, 0, 0.014);
  add(dash, 0.48, 0.38, 0.065, -0.325, 0.565, -0.39, 0, 0, 0, 0.025);
  add(trim, 1.49, 0.09, 0.048, 0, 0.804, -0.341, -0.13, 0, 0, 0.014);
  add(red, 1.44, 0.004, 0.009, 0, 0.842, -0.317);
  for (const x of [-0.62, -0.089, 0.56]) {
    cabin.add_(new T.CircleGeometry(0.048, 28).translate(x, 0.812, -0.309), pad);
    cabin.add_(new T.TorusGeometry(0.048, 0.004, 6, 32).translate(x, 0.812, -0.305), metal);
    for (let j = -2; j <= 2; j++) {
      add(trim, 0.088 - 0.007 * j*j, 0.005, 0.013, x, 0.812 + j * 0.016, -0.302, -0.24);
    }
  }
  // Anchor below the sightlines from the driver's eye to the door mirrors.
  for (const x of [-0.687, 0.207]) {
    const mountY = 0.816;
    for (const angle of [-0.22, 0, 0.22]) {
      add(pad, 0.007, 0.023, 0.93, x, mountY - 0.45 * angle, 0.163, angle);
    }
    for (let i = 0; i < 5; i++) add(pad, 0.008, 0.107 + 0.064 * i, 0.022, x, mountY, -0.064 + 0.15 * i);
    add(red, 0.023, 0.048, 0.065, x, mountY, -0.268, 0, 0, 0, 0.006);
    add(metal, 0.02, 0.1, 0.02, x, mountY - 0.036, -0.297);
  }
  // Angle the telemetry panel towards the seat.
  const face = canvasTexture(512, 320);
  cabin.textures.push(face.texture);
  cabin.racePanel = face;
  add(trim, 0.277, 0.183, 0.032, 0.066, 0.725, -0.203, -0.31, -0.32, 0, 0.01);
  const panel = cabin.mat({ map: face.texture, toneMapped: false }, true);
  cabin.mesh(new T.PlaneGeometry(0.253, 0.157).translate(0, 0, 0.017)
    .rotateX(-0.31).rotateY(-0.32).translate(0.066, 0.725, -0.203), panel);
  cabin.racePanelMaterial = panel;
  cabin.raceButtons = [0x00d8b6, 0xf23d31, 0x499fff, 0xffbe18, 0x44d07c, 0xe1ebff]
    .map(color => cabin.mat({ color, emissive: color, emissiveIntensity: 0.14, roughness: 0.36 }));
  cabin.rearView = new RearView(cabin);
}

const lit = '#fafcff';
const muted = '#9ab6c6';
const green = '#37e59e';
const amber = '#ffbe37';
const red = '#ff423c';

function text(ctx, value, x, y, size, color = lit) {
  ctx.fillStyle = color;
  ctx.font = 'bold ' + size + 'px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(value), x, y);
}

export function drawGT3R(cabin, state, lights, service) {
  const night = lights?.night && !service;
  const mode = lights?.mode ?? 0;
  const rpm = Math.round(state.rpm || 0);
  const shift = state.shiftRpm || (state.rpmMax || 9250) - 190;
  const wheels = state.wheels ?? [];
  const abs = wheels.some(w => w.absActive);
  const tc = wheels.some(w => w.tcActive);
  const screen = cabin.cluster.context;
  screen.fillStyle = '#070c12';
  screen.fillRect(0, 0, 512, 208);
  for (let i = 0; i < 16; i++) {
    const active = rpm >= shift - (15 - i) * 195;
    const color = i < 7 ? green : i < 12 ? amber : red;
    screen.fillStyle = state.revLimit ? red : active ? color : '#273340';
    screen.fillRect(9 + i * 31, 8, 27, 17);
  }
  screen.fillStyle = rpm >= shift ? '#b61816' : '#1b2b39';
  screen.fillRect(185, 34, 142, 165);
  text(screen, state.gear ?? 'N', 256, 122, 146, state.gear === 'R' ? amber : lit);
  text(screen, speedValue(Math.abs(state.speedKmh ?? (state.speed || 0) * 3.6), state.displayUnits), 94, 107, 66);
  text(screen, rpm, 420, 108, 54);
  text(screen, state.displayUnits === 'mph' ? 'MPH' : 'KM/H', 94, 51, 24, muted);
  text(screen, 'RPM', 420, 51, 24, muted);
  text(screen, abs ? 'ABS' : service ? 'PIT' : mode === 2 ? 'HIGH' : mode ? 'LOW' : 'OFF',
    92, 178, 27, abs ? amber : mode === 2 ? '#5aaaff' : mode ? green : muted);
  text(screen, state.revLimit ? 'LIMIT' : rpm >= shift ? 'SHIFT' : tc ? 'TC' : 'GT3 R',
    420, 178, 26, state.revLimit || rpm >= shift ? red : tc ? amber : muted);
  if (lights?.gt?.Left.emissiveIntensity) text(screen, '◀', 28, 52, 28, green);
  if (lights?.gt?.Right.emissiveIntensity) text(screen, '▶', 484, 52, 28, green);
  cabin.cluster.texture.needsUpdate = true;
  cabin.raceDisplay.color.setScalar(night ? 0.48 : 1);

  // Low-glare night illumination, white cabin light during service.
  const key = service ? 2 : night ? 1 : 0;
  if (key !== cabin.lightSetting) {
    cabin.lightSetting = key;
    for (const mat of cabin.raceTrim) {
      mat.emissive.setHex(service ? 0xe9f6ff : 0x4f548e);
      mat.emissiveIntensity = service ? 0.23 : night ? 0.105 : 0;
    }
    for (const mat of cabin.raceButtons) mat.emissiveIntensity = night ? 0.68 : 0.18;
    cabin.racePanelMaterial.color.setScalar(night ? 0.54 : 0.88);
  }

  const panel = cabin.racePanel.context;
  panel.fillStyle = '#080e14';
  panel.fillRect(0, 0, 512, 320);
  text(panel, 'TYRES   °C', 123, 37, 29, muted);
  for (let i = 0; i < 4; i++) {
    const value = wheels[i]?.temperature;
    const x = 14 + (i % 2) * 115, y = 64 + Math.floor(i / 2) * 90;
    panel.fillStyle = '#162331';
    panel.fillRect(x, y, 105, 81);
    text(panel, Number.isFinite(value) ? Math.round(value) : '–', x + 52, y + 42, 45,
      value > 95 ? amber : value >= 65 ? green : '#81caff');
  }
  for (const [i, label] of ['ABS', 'TC', 'RAIN', service ? 'PIT' : mode === 2 ? 'HIGH' : 'LOW'].entries()) {
    const on = [abs, tc, lights?.rainOn, service || mode > 0][i];
    const x = 256 + 125 * (i % 2), y = 16 + Math.floor(i / 2) * 113;
    panel.fillStyle = on ? i < 2 ? amber : i === 2 ? red : '#57bdff' : '#26323b';
    panel.fillRect(x, y, 116, 105);
    text(panel, label, x + 58, y + 53, 34, on ? '#090d12' : muted);
  }
  for (const [i, value] of [state.throttle, state.brake].entries()) {
    const y = 250 + i * 34;
    text(panel, i ? 'BRK' : 'THR', 50, y + 12, 24);
    panel.fillStyle = '#21313c';
    panel.fillRect(91, y, 405, 24);
    panel.fillStyle = i ? red : green;
    panel.fillRect(91, y, Math.round(405 * (value || 0)), 24);
  }
  cabin.racePanel.texture.needsUpdate = true;
}

// Rear-facing camera feed. Render only in the driver's seat and reuse the
// main view's shadow maps. Keep light count stable by clipping past the car.
export class RearView {
  constructor(cabin, sideFace = mirrorFace) {
    this.frame = new T.FramebufferTexture(288, 48);
    this.frame.minFilter = this.frame.magFilter = T.LinearFilter;
    cabin.textures.push(this.frame);
    this.camera = new T.PerspectiveCamera(22, 6, 0.16, 160);
    this.glass = cabin.mirrorGlass;
    // The framebuffer already contains display colours. Copy RGBA to RGBA
    // and sample directly to avoid a second colour conversion.
    this.feed = new T.ShaderMaterial({
      uniforms: { frame: { value: this.frame } },
      vertexShader: `varying vec2 vUV;
        void main() { vUV = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D frame;
        varying vec2 vUV;
        void main() { gl_FragColor = texture2D(frame, vUV); }`,
    });
    cabin.materials.push(this.feed);
    // A single wide render supplies all three mirrors. The camera faces +Z,
    // so the car's left side is on the right of its texture.
    const crop = (face, centre, span) => {
      const uv = face.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, centre + (0.5 - uv.getX(i)) * span);
      return face;
    };
    const centre = new T.PlaneGeometry(0.184, 0.044).rotateX(-0.12).translate(0, 1.168, -0.246);
    cabin.updateMatrix();
    const toCabin = cabin.matrix.clone().invert();
    const sides = [-1, 1].map(side => crop(sideFace(side, 0.004)
      .applyMatrix4(toCabin), 0.5 - side * 0.27, 0.35));
    this.screen = cabin.mesh(mergeGeometries([crop(centre, 0.5, 2 / 3), ...sides]), this.glass);
    this.reset();
  }

  reset() {
    this.screen.material = this.glass;
    this.wait = 0.2;
    this.age = 0;
  }

  update(renderer, scene, state, dt, low) {
    // Leave the first few frames to the cabin. Fall back to the same reflective
    // glass as the other cars if the main view is already missing 30 fps.
    if (this.failed || !(dt > 0)) return;
    this.age += dt;
    if (dt > 0.035) {
      // Keep the last image across an isolated hitch so the mirror doesn't flicker.
      if (this.age > 0.35) this.reset();
      return;
    }
    this.wait -= dt;
    if (this.wait > 0) return;
    this.age = 0;
    this.wait = 1 / (low ? 6 : 12);
    this.camera.position.set(0, 1.07, 2.32).applyQuaternion(state.quaternion).add(state.position);
    this.camera.quaternion.copy(state.quaternion);
    this.camera.rotateY(Math.PI);
    this.camera.rotateX(-0.05);
    this.screen.visible = false;
    try {
      this.screen.material = renderInset(renderer, scene, this.camera, this.frame) ? this.feed : this.glass;
    } catch (error) {
      // A failed optional mirror must never prevent the forward view from drawing.
      this.failed = true;
      this.reset();
      console.warn('Rear view unavailable', error);
    } finally {
      this.screen.visible = true;
    }
  }
}
