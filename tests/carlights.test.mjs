// Car lights: `node tests/carlights.test.mjs` (exit code 1 on failure).
// Lamps are fitted where the model's lamp parts are; low beam dips, high beam reaches further; tails
// light with the headlights or at night; brake lamps are about 5x the tails; reversing lamps light white.
import * as THREE from 'three';
import { patchUnderglow, underglowFrame } from '../src/render/underglowLight.js';
import { getNeon, getQualityPreset } from '../src/config.js';
import { CarLights } from '../src/render/CarLights.js';
import { ModelCar } from '../src/render/ModelCar.js';
import { ProceduralCar } from '../src/render/ProceduralCar.js';
import { NitroJets } from '../src/render/NitroJets.js';

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  (${detail})` : ''}`);
}

// A stand-in car: a body box, two headlamp lenses at the front (-Z), two tail lamps at the rear (+Z).
const model = new THREE.Group();
model.chassis = new THREE.Group();
model.add(model.chassis);
const paint = new THREE.MeshStandardMaterial();
const lens = new THREE.MeshStandardMaterial({ emissiveIntensity: 0.4 });
const tail = new THREE.MeshStandardMaterial();
model.lensMaterials = [lens];
model.tailMaterial = tail;
model.reverseLampMaterial = new THREE.MeshStandardMaterial();
const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.2, 4.2), paint);
body.position.y = 0.7;
model.chassis.add(body);
for (const side of [-1, 1]) {
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.05), lens);
  head.position.set(side * 0.62, 0.68, -2.12);
  const rear = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.05), tail);
  rear.position.set(side * 0.6, 0.85, 2.12);
  model.chassis.add(head, rear);
}

const lights = new CarLights(model, 'tokyo');
const [left, right] = lights.beams;
check('a beam sits at each headlamp', Math.abs(left.position.x + 0.62) < 0.05 && Math.abs(right.position.x - 0.62) < 0.05
  && Math.abs(left.position.y - 0.68) < 0.05 && left.position.z < -2.1, `${left.position.x.toFixed(2)}, ${left.position.y.toFixed(2)}, ${left.position.z.toFixed(2)}`);
check('a 90s car gets warm halogen beams', left.color.getHex() === 0xffe2b4);

const dt = 1 / 60;
const run = (state, seconds = 0.5) => { for (let t = 0; t < seconds; t += dt) lights.update(state, dt); };
const idle = { braking: false, reversing: false, night: false };

run(idle);
check('daytime, lamps off: beams dark, tails unlit', left.intensity === 0 && tail.emissiveIntensity < 0.3);
check('off keeps both shader light slots with zero intensity', lights.beams.every(light => light.visible && light.intensity === 0));
lights.setHeadlights(1);
run(idle);
const low = { lens: lens.emissiveIntensity, intensity: left.intensity, angle: left.angle, distance: left.distance, dip: left.position.y - left.target.position.y };
check('low beam: on, aimed down', low.intensity > 0 && low.dip > 0.5, `dips ${low.dip.toFixed(2)} m over ${(left.position.z - left.target.position.z).toFixed(0)} m`);
check('tails light with the headlights', tail.emissiveIntensity > 0.8);
const tailOn = tail.emissiveIntensity;
lights.setHeadlights(2);
check('high beam: brighter, narrower, reaches further, near level', left.intensity > low.intensity && left.angle < low.angle
  && left.distance > low.distance && left.position.y - left.target.position.y < low.dip);
const lensHigh = lens.emissiveIntensity;
check('high beam brightens the low lens without excessive emission',
  low.lens > lens.userData.idleEmissive && lens.emissiveIntensity > low.lens && lens.emissiveIntensity < 2);
check('headlamp halos stay local to the lens', lights.halos.head.every((s) => s.scale.x < 0.8 && s.material.opacity < 0.4));
check('the switch cycles high -> off -> low', lights.cycle() === 0 && lights.cycle() === 1);

run({ ...idle, braking: true });
check('brake lamps about 5x the tails', tail.emissiveIntensity / tailOn > 4.5, `${(tail.emissiveIntensity / tailOn).toFixed(1)}x`);
check('the high-mounted stop lamp lights only when braking', lights.highStop.emissiveIntensity > 4);
check('braking throws red light behind the car', lights.tailGlow.intensity > 60);
run(idle);
check('brake released: back to tail level', Math.abs(tail.emissiveIntensity - tailOn) < 0.05 && lights.highStop.emissiveIntensity < 0.05);

run({ ...idle, reversing: true });
check('reversing lamps and white light behind when in reverse', lights.reverses.every((m) => m.emissiveIntensity > 3) && lights.reverseLight.intensity > 100);
run(idle);
lights.setHeadlights(0);
run({ ...idle, night: true });
check('at night the tails stay lit with the headlights off', tail.emissiveIntensity > 0.8);
lights.dispose();

// ProceduralCar underglow honors custom bounds while preserving defaults.
{
  const prevDoc = globalThis.document;
  try {
    const noop = () => {};
    const ctx = { fillStyle: '', font: '', textAlign: '', textBaseline: '', beginPath: noop, roundRect: noop, fill: noop, fillText: noop, fillRect: noop };
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };

    const defaultCar = new ProceduralCar();
    check('ProceduralCar preserves default underglow sideX = width/2 - 0.17', Math.abs(defaultCar.glowStrips[0][0].x + (1.8 / 2 - 0.17)) < 1e-6);
    defaultCar.setUnderglow(getNeon('cyan')).setUnderglowLevel(1);
    check('neon has no visible tube mesh', !defaultCar.getObjectByName('UnderglowStrips'));
    for (const [surface, material, lib] of [
      ['asphalt', new THREE.MeshStandardMaterial(), THREE.ShaderLib.standard],
      ['pixel paving', new THREE.MeshLambertMaterial(), THREE.ShaderLib.lambert],
    ]) {
      const shader = { ...lib, uniforms: {} };
      patchUnderglow(material).onBeforeCompile(shader);
      check(surface + ' skips unlit spotlights', shader.fragmentShader.includes('if ( max3( spotLight.color ) > 0.0 )'));
      check(surface + ' shades the headlight peak and the reflected neon',
        shader.fragmentShader.includes('directLight.color *= cutoff * nearFade')
        && shader.fragmentShader.includes('underglowIrradiance( vGlowWorld'));
      const frame = () => {
        underglowFrame.begin();
        underglowFrame.push(defaultCar);
        underglowFrame.end();
      };
      for (const tier of ['Low', 'Medium', 'High', 'Ultra']) {
        underglowFrame.setMaxCars(getQualityPreset('Auto', tier).underglowCars);
        defaultCar.setUnderglowLevel(1);
        frame();
        const u = shader.uniforms;
        const start = u.uGlowA.value[0].clone();
        const power = u.uGlowColor.value[0].b;
        check(surface + ' receives local neon on ' + tier, u.uGlowCount.value === 1 && power > 0);
        defaultCar.position.x += 1;
        defaultCar.setBodyDynamics({ roll: 0.08, squat: -0.03 });
        defaultCar.updateUnderglow(0.15, 0);
        frame();
        check(tier + ' glow moves and dims on liftoff', u.uGlowA.value[0].distanceTo(start) > 0.9
          && u.uGlowUp.value[0].x < 0 && u.uGlowColor.value[0].b < power);
        defaultCar.setBodyDynamics();
        defaultCar.updateUnderglow(0.15, 1);
        defaultCar.setUnderglowLevel(0);
        frame();
        check(tier + ' neon switch clears light', u.uGlowCount.value === 0);
      }
      material.dispose();
    }
    defaultCar.dispose();

    const customCar = new ProceduralCar({
      wheelLayout: [
        { x: -0.775, y: 0.352, z: -1.2931 },
        { x: 0.775, y: 0.352, z: -1.2931 },
        { x: -0.764, y: 0.365, z: 1.2931 },
        { x: 0.764, y: 0.365, z: 1.2931 },
      ],
      underglow: {
        sideX: 0.94,
        runStartZ: -0.7931,
        runEndZ: 0.7931,
        frontZ: -2.06,
        rearZ: 2.04,
        frontHalfWidth: 0.56,
        rearHalfWidth: 0.54,
      },
    });
    const [leftStrip, , frontStrip, rearStrip] = customCar.glowStrips;
    check('ProceduralCar underglow honors custom sideX and runZ',
      Math.abs(leftStrip[0].x + 0.94) < 1e-6 && Math.abs(leftStrip[0].z + 0.7931) < 1e-6 && Math.abs(leftStrip[1].z - 0.7931) < 1e-6);
    check('ProceduralCar underglow honors custom front/rearZ and halfWidths',
      Math.abs(frontStrip[0].z + 2.06) < 1e-6 && Math.abs(frontStrip[1].x - 0.56) < 1e-6
      && Math.abs(rearStrip[0].z - 2.04) < 1e-6 && Math.abs(rearStrip[1].x - 0.54) < 1e-6);
    customCar.dispose();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
}

// ModelCar (Strada contract) + CarLights('strada') integration.
{
  const template = new THREE.Group();
  const body = new THREE.Group();
  body.name = 'body';
  template.add(body);

  const paintMat = new THREE.MeshStandardMaterial({ name: 'Strada_Paint' });
  const glassMat = new THREE.MeshPhysicalMaterial({ name: 'Strada_Glass', transparent: true, opacity: 0.4, side: THREE.FrontSide });
  const lensMat = new THREE.MeshStandardMaterial({ name: 'Strada_Headlamp_Lens' });
  const tailMat = new THREE.MeshStandardMaterial({ name: 'Strada_Tail_Lamp' });
  const revMat = new THREE.MeshStandardMaterial({ name: 'Strada_Reverse_Lamp' });
  const carbonMat = new THREE.MeshStandardMaterial({ name: 'Strada_Carbon' });
  const rimMat = new THREE.MeshStandardMaterial({ name: 'Strada_Rim' });
  const caliperMat = new THREE.MeshStandardMaterial({ name: 'Strada_Caliper' });

  // Lower opaque body shell + opaque deck spoiler lip around y=0.926, z=2.04 + sloped engine glass above y=0.935.
  const lowerShell = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.75, 4.1), paintMat);
  lowerShell.position.set(0, 0.48, 0.0);
  const deckLip = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.16), carbonMat);
  deckLip.position.set(0, 0.895, 1.96);
  const slopedGlass = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.02, 0.7), glassMat);
  slopedGlass.position.set(0, 1.03, 1.25);
  slopedGlass.rotation.x = 0.28;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.8), paintMat);
  roof.position.set(0, 1.12, 0.35);
  body.add(lowerShell, deckLip, slopedGlass, roof);

  for (const side of [-1, 1]) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.09, 0.05), lensMat);
    head.position.set(side * 0.62, 0.65, -2.06);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.09, 0.04), tailMat);
    tail.position.set(side * 0.51, 0.768, 2.04);
    const rev = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.03), revMat);
    rev.position.set(side * 0.25, 0.768, 2.04);
    body.add(head, tail, rev);
  }

  const extCabin = new THREE.Group();
  extCabin.name = 'Strada_ExteriorCabin';
  extCabin.add(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.4, 1.0), new THREE.MeshStandardMaterial({ name: 'Strada_Alcantara' })));
  template.add(extCabin);

  const corners = [
    ['FL', -0.775, 0.352, -1.2931],
    ['FR', 0.775, 0.352, -1.2931],
    ['RL', -0.764, 0.365, 1.2931],
    ['RR', 0.764, 0.365, 1.2931],
  ];
  for (const [tag, x, y, z] of corners) {
    const w = new THREE.Group();
    w.name = `wheel_${tag}`;
    w.position.set(x, y, z);
    w.add(new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 8).rotateZ(Math.PI / 2), rimMat));
    const cal = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.1), caliperMat);
    cal.name = `caliper_${tag}`;
    cal.position.set(x, y, z);
    template.add(w, cal);
  }

  const carDef = {
    id: 'strada',
    underglow: { sideX: 0.94, frontZ: -2.06, rearZ: 2.04, runStartZ: -0.7931, runEndZ: 0.7931, frontHalfWidth: 0.56, rearHalfWidth: 0.54 },
    finish: {
      Strada_Paint: { role: 'paint', paintMode: 'solid', color: 0xffffff, metalness: 0.38, roughness: 0.16, clearcoat: 0.94 },
      Strada_Glass: { color: 0x16222a, transparent: true, opacity: 0.40 },
      Strada_Headlamp_Lens: { role: 'lens', color: 0xf4f8ff, emissive: 0xe6f0ff, emissiveIntensity: 0.85 },
      Strada_Tail_Lamp: { role: 'tail', color: 0x7c080c, emissive: 0xff1618, emissiveIntensity: 0.68 },
      Strada_Reverse_Lamp: { role: 'reverse', color: 0xdbe2ec, emissive: 0xf4f6ff, emissiveIntensity: 0 },
      Strada_Carbon: { color: 0x202226, roughness: 0.34 },
      Strada_Rim: { role: 'rim', color: 0xd8dde4, metalness: 0.90, roughness: 0.18 },
      Strada_Caliper: { color: 0xd6a61e, metalness: 0.30, roughness: 0.32 },
    },
  };

  const stradaModel = new ModelCar({
    car: carDef,
    template,
    width: 1.93,
    chassisOffsetY: 0,
    underglowY: 0.045,
    underglow: carDef.underglow,
  });

  check('ModelCar registers Strada_ExteriorCabin on chassis',
    stradaModel.chassis.children.some((c) => c.name === 'Strada_ExteriorCabin'));
  check('ModelCar registers role=reverse onto reverseLampMaterial',
    stradaModel.reverseLampMaterial?.name === 'Strada_Reverse_Lamp');
  let glassSideOk = true;
  stradaModel.chassis.traverse((o) => {
    if (o.isMesh && o.material?.name === 'Strada_Glass' && o.material.side !== THREE.FrontSide) glassSideOk = false;
  });
  check('ModelCar preserves FrontSide on Strada_Glass', glassSideOk);
  check('ModelCar forwards underglow bounds to glowStrips',
    Math.abs(stradaModel.glowStrips[0][0].x + 0.94) < 1e-6 && Math.abs(stradaModel.glowStrips[2][0].z + 2.06) < 1e-6);

  const flPivot = stradaModel.wheelPivots.get('frontLeft');
  const flWheel = stradaModel.wheels.get('frontLeft');
  const flCaliper = flPivot.children.find((c) => c.name === 'caliper_FL');
  const caliperInsideWheel = flWheel.children.some((c) => c.name === 'caliper_FL');
  stradaModel.setWheelSpin('frontLeft', 1.25);
  stradaModel.setSteering(0.32);
  check('ModelCar mounts calipers onto pivot (not inside spinning wheel)',
    Boolean(flCaliper) && !caliperInsideWheel && flCaliper.position.length() < 1e-6
    && flCaliper.rotation.x === 0 && Math.abs(flWheel.rotation.x + 1.25) < 1e-6 && Math.abs(flPivot.rotation.y) > 0.1);

  const meshCount = (root) => {
    let n = 0;
    root.traverse((o) => { if (o.isMesh) n += 1; });
    return n;
  };
  const meshesBefore = meshCount(stradaModel.chassis);
  const sLights = new CarLights(stradaModel, 'strada');
  const meshesAfter = meshCount(stradaModel.chassis);

  const highBar = stradaModel.chassis.children.find((c) => c.isMesh && c.material === sLights.highStop);
  check('CarLights(strada) places highStop onto opaque decklip/spoiler (not glass)',
    sLights.highStop !== null && Boolean(highBar) && (sLights.halos.high?.length === 1)
    && highBar.position.y >= 0.85 && highBar.position.y <= 0.96 && highBar.position.z > 1.95,
    highBar ? `y=${highBar.position.y.toFixed(3)}, z=${highBar.position.z.toFixed(3)}` : 'missing');
  check('CarLights(strada) skips fallback reverse boxes when role=reverse mesh exists',
    sLights.hasMeshWith(sLights.reverses) && meshesAfter === meshesBefore + 1,
    `meshes ${meshesBefore} -> ${meshesAfter}`);

  const sRun = (st, sec = 0.5) => { for (let t = 0; t < sec; t += dt) sLights.update(st, dt); };
  sLights.setHeadlights(2);
  sRun({ braking: true, reversing: false, night: false });
  check('CarLights(strada) lights LED lenses, tailMaterial, and highStop',
    sLights.beams[0].color.getHex() === 0xf1f5ff && stradaModel.lensMaterials[0].emissiveIntensity === lensHigh
    && stradaModel.tailMaterial.emissiveIntensity > 4 && sLights.highStop.emissiveIntensity > 4);
  sRun({ braking: false, reversing: true, night: false });
  check('CarLights(strada) drives reverseLampMaterial on reverse',
    stradaModel.reverseLampMaterial.emissiveIntensity > 3);

  sLights.dispose();
  stradaModel.dispose();
}

// ModelCar RIG_WHEEL_NODES centers wheel X alongside Y/Z.
{
  const rigTemplate = new THREE.Group();
  const rigBody = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.0, 4.0), new THREE.MeshStandardMaterial());
  rigBody.name = 'Body';
  rigTemplate.add(rigBody);

  const addRigWheel = (steerName, wheelName, xOffset = 0) => {
    if (steerName) {
      const steer = new THREE.Group();
      steer.name = steerName;
      steer.position.set(-0.75, 0.35, -1.3);
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 8).rotateZ(Math.PI / 2).translate(xOffset, 0, 0), new THREE.MeshStandardMaterial());
      w.name = wheelName;
      steer.add(w);
      rigTemplate.add(steer);
    } else {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 8).rotateZ(Math.PI / 2).translate(xOffset, 0, 0), new THREE.MeshStandardMaterial());
      w.name = wheelName;
      w.position.set(0.75, 0.35, 1.3);
      rigTemplate.add(w);
    }
  };
  addRigWheel('Steer_FL', 'Wheel_FL', 0.12);
  addRigWheel('Steer_FR', 'Wheel_FR', 0);
  addRigWheel(null, 'Wheel_RL', 0);
  addRigWheel(null, 'Wheel_RR', 0);

  const rigCar = new ModelCar({ car: { id: 'rigtest', finish: {} }, template: rigTemplate });
  const flPivot = rigCar.wheelPivots.get('frontLeft');
  const flWheel = rigCar.wheels.get('frontLeft');
  const flMesh = flWheel.children[0];
  check('ModelCar RIG_WHEEL_NODES centers off-axis X on pivot and wheel mesh',
    Math.abs(flPivot.position.x - (-0.75 + 0.12)) < 1e-4 && Math.abs(flMesh.position.x + 0.12) < 1e-4,
    `pivot.x=${flPivot.position.x.toFixed(3)}, mesh.x=${flMesh.position.x.toFixed(3)}`);
  rigCar.dispose();
}

// At reserve, a held kit produces isolated backfires and occasional pairs.
for (const fps of [20, 60, 120]) {
  for (const [randomValue, expected] of [[.25, 2], [.75, 1]]) {
    const jets = new NitroJets([[0, .35, 2]], () => randomValue);
    let pulses = 0;
    for (let frame = 0; frame < fps / 2; frame++) {
      const visible = jets.visible;
      jets.update(1 / fps, true, .12);
      if (!visible && jets.visible) pulses++;
    }
    check(`reserve gives ${expected} distinct flash(es) at ${fps} FPS`, pulses === expected);
    for (let frame = 0; frame < fps; frame++) {
      jets.update(1 / fps, false);
      if (frame > fps * .12 && jets.visible) throw Error('A released kit fired again');
    }
    jets.update(1 / fps, true);
    check('boost re-engages immediately after release', jets.visible);
    const age = jets.material.uniforms.age.value;
    jets.update(0, true);
    check('paused exhaust holds its phase', jets.material.uniforms.age.value === age);
    jets.dispose();
  }
}

for (const fps of [20, 60, 120]) {
  const jets = new NitroJets([[0, .35, 2]], () => .5);
  const countPulses = (charge, seconds) => {
    let pulses = 0;
    for (let i = 0; i < fps * seconds; i++) {
      const age = jets.material.uniforms.age.value;
      jets.update(1 / fps, true, charge);
      if (jets.material.uniforms.age.value < age) pulses++;
    }
    return pulses;
  };
  const full = countPulses(1, 2);
  const reserve = countPulses(.15, 2);
  check(`sustained boost flutters at speed, then drops to reserve pops at ${fps} FPS`, full === 15 && reserve >= 2 && reserve <= 4);
  jets.dispose();
}

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
