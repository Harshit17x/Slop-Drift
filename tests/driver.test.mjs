import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as T from 'three';
import { getPaint } from '../src/config.js';
import { CARS } from '../src/vehicle/cars.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { warmCockpit } from '../src/render/cockpitPass.js';
import { CameraRig } from '../src/render/CameraRig.js';
import { CarVisual } from '../src/render/CarVisual.js';
import { CarDamage } from '../src/render/CarDamage.js';
import { loadCarModels } from '../src/render/ModelCar.js';

// Exercise the real GLB layouts without a browser or a network connection.
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
globalThis.ProgressEvent ??= class {};
const originalFetch = globalThis.fetch;
globalThis.fetch = async request => {
  const url = new URL(request.url ?? request);
  if (url.protocol === 'blob:') return originalFetch(request);
  assert.equal(url.protocol, 'file:');
  return new Response(await readFile(url));
};
await loadCarModels(CARS.filter(car => car.model).map(car => car.id));
globalThis.fetch = originalFetch;
const ctx = new Proxy({}, { get: () => () => ctx });
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };

const dt = 1/60;
for (const car of CARS) {
  const vehicle = new Vehicle({ tuning: car.tuning });
  const visual = new CarVisual({ carId: car.id, deferCockpit: true, wheelLayout: vehicle.wheelLayout });
  assert.equal(visual.carId,car.id);
  const driver = visual.model.driver;
  assert.equal(visual.cockpit,null);
  assert.equal(driver.parent,visual.model.chassis);
  assert.equal(Math.sign(driver.head.position.x), car.id === 'thar' ? 1 : -1);
  const damage = new CarDamage({ scene: new T.Scene() });
  damage.attach(visual);
  assert.ok(!damage.meshes.some(({mesh}) => driver.getObjectById(mesh.id)));

  // Use the actual compressed shell. Small triangles used to quantize
  // accumulated normals to zero all over the car on the first hit.
  visual.setLook({ paint: getPaint('ember') });
  const paint = visual.model.bodyMaterial;
  const u = paint.userData.carPaintUniforms;
  visual.setNight(true);
  assert.equal(u.uNightFill.value, 1);
  visual.setHeadlights(false);
  assert.equal(u.uNightFill.value, 1);
  const shell = damage.meshes.find(({ mesh }) => mesh.material === paint && mesh.geometry.attributes.position.count > 1000);
  assert.ok(shell, car.id);
  const original = shell.mesh.geometry;
  visual.model.updateWorldMatrix(true, true);
  const point = new T.Vector3().fromBufferAttribute(original.attributes.position, 0).applyMatrix4(shell.mesh.matrixWorld);
  for (let hit = 0; hit < 2; hit++) {
    damage.hit({ impact: 9, impactPoint: point, impactNormal: new T.Vector3(0, 0, 1), velocity: new T.Vector3() });
    assert.ok(Number.isFinite(shell.mesh.geometry.boundingSphere.radius));
    assert.ok(shell.offsets.some(x => x > 0));
    assert.equal(shell.original, original);
    const n = shell.mesh.geometry.attributes.normal;
    const originalN = original.attributes.normal;
    const v = new T.Vector3();
    for (let i = 0; i < n.count; i++) {
      if (shell.offsets[i]) continue;
      v.fromBufferAttribute(n, i);
      assert.ok(Math.abs(v.x - originalN.getX(i)) < 1e-6 && Math.abs(v.y - originalN.getY(i)) < 1e-6
        && Math.abs(v.z - originalN.getZ(i)) < 1e-6, car.id + ' untouched panel normal ' + i);
    }
    assert.equal(shell.mesh.material, paint);
    assert.equal(u._wantedSkinUrl, getPaint('ember').skinUrl);
  }
  damage.repair();
  assert.equal(shell.mesh.geometry, original);
  damage.dispose();
  visual.setNight(false);
  assert.equal(u.uNightFill.value, 0);

  const state = { ...vehicle.getState(), steerAngle:.15, gear:2 };
  const step = n => { for (let i=0;i<n;i++) visual.sync(state,dt); };
  step(20);
  const {motion} = driver;
  assert.ok(driver.arms[0].hand.position.y > driver.arms[1].hand.position.y);
  assert.ok(driver.head.rotation.y < 0);
  const initialTurn = motion.turn;
  visual.setInteriorView(true);
  const cockpit = visual.cockpit;
  assert.ok(cockpit.visible && !driver.visible);
  assert.equal(cockpit.motion,motion);
  step(1);
  assert.ok(Math.abs(-cockpit.wheel.rotation.z-initialTurn)<.001);
  assert.equal(motion.timer,0,'camera change does not trigger a shift');

  // Sweep both locks, checking contact in the plane of the tilted rim and
  // continuous shoulder-to-wrist reach even when the other hand is sliding.
  const held = new T.Vector3();
  for (const angle of [-1,1,0]) {
    state.steerAngle = angle;
    for (let i=0;i<48;i++) {
      step(1);
      let contacts = 0;
      for (const {hand,fore,side} of cockpit.arms) {
        const wrist = new T.Vector3(side*.018,-.058,.068).applyQuaternion(hand.quaternion).add(hand.position);
        const end = new T.Vector3(0,0,.30*fore.scale.z).applyQuaternion(fore.quaternion).add(fore.position);
        assert.ok(wrist.distanceTo(end)<1e-6);
        held.copy(hand.position).sub(cockpit.wheelMount.position)
          .applyQuaternion(cockpit.wheelMount.quaternion.clone().invert());
        if (Math.abs(held.z)<1e-5 && Math.abs(held.length()-.172)<.002) contacts++;
        assert.ok(hand.morphTargetInfluences.every(x=>x>=0 && x<=1));
      }
      assert.ok(contacts >= (motion.fixedGrips ? 2 : 1),car.id);
    }
  }

  state.gear = 3;
  step(5);
  if (cockpit.paddles) {
    assert.ok(cockpit.arms[1].hand.morphTargetInfluences[1]>.9);
    assert.ok(cockpit.paddles[1].rotation.x<0 && cockpit.paddles[0].rotation.x===0);
  }
  step(7);
  if (driver.sequential) {
    const knob = cockpit.knobLocal.clone().applyQuaternion(cockpit.shiftStick.quaternion).add(cockpit.shifter.position);
    assert.ok(cockpit.arms[1].hand.position.distanceTo(knob)<1e-6);
  } else assert.equal(motion.shift,0);
  state.handbrake = true;
  step(25);
  assert.equal(motion.brake,driver.sequential ? 1 : 0);
  if (driver.sequential) {
    const lever = cockpit.leverTopLocal.clone().applyQuaternion(cockpit.handbrakeLever.quaternion).add(cockpit.handbrake.position);
    assert.ok(cockpit.arms[1].hand.position.distanceTo(lever)<1e-6);
  }
  visual.setInteriorView(false);
  assert.ok(!cockpit.visible && driver.visible);
  state.handbrake = false;
  step(25);
  assert.equal(motion.brake,0);
  assert.equal(driver.arms[1].hand.position.x,driver.mount.position.x+driver.radius);
  if (cockpit.rearView) {
    const view = cockpit.rearView;
    const scene = new T.Scene();
    const lamp = new T.SpotLight();
    scene.add(visual.group, lamp);
    const viewport = new T.Vector4(0, 0, 640, 360);
    const scissor = new T.Vector4(15, 10, 120, 100);
    let draws = 0, copies = 0;
    const renderer = {
      domElement: { width: 1280, height: 720 },
      shadowMap: { autoUpdate: true, needsUpdate: true },
      getRenderTarget: () => null, getPixelRatio: () => 2,
      getViewport: out => out.copy(viewport), getScissor: out => out.copy(scissor),
      setViewport: (x, ...args) => x.isVector4 ? viewport.copy(x) : viewport.set(x, ...args),
      setScissor: (x, ...args) => x.isVector4 ? scissor.copy(x) : scissor.set(x, ...args),
      getScissorTest() { return this.test; }, setScissorTest(on) { this.test = on; }, test: false,
      render(world, camera) {
        assert.equal(world, scene);
        assert.ok(this.test && !this.shadowMap.autoUpdate && !this.shadowMap.needsUpdate);
        if (camera === view.camera) {
          assert.ok(!view.screen.visible && viewport.z * 2 === view.frame.image.width);
        } else {
          assert.ok(cockpit.visible && lamp.layers.test(camera.layers) && view.screen.layers.test(camera.layers));
        }
        draws++;
      },
      copyFramebufferToTexture(frame) { assert.equal(frame, view.frame); copies++; },
    };
    warmCockpit(renderer, scene, cockpit);
    warmCockpit(renderer, scene, cockpit);
    assert.equal(draws, 1, 'warm only once');
    assert.ok(!cockpit.visible && lamp.layers.mask === 1 && view.screen.layers.mask === 1);
    visual.setInteriorView(true);
    const tick = (count, step) => { for (let i = 0; i < count; i++) view.update(renderer, scene, state, step, false); };
    tick(10, 0.1);
    assert.equal(copies, 0, 'skip the extra scene render on slow frames');
    tick(60, dt);
    assert.ok(copies > 0 && copies <= 12 && view.screen.material === view.feed);
    tick(1, 0.05);
    assert.equal(view.screen.material, view.feed, 'keep the image through an isolated slow frame');
    tick(5, 0.1);
    assert.equal(view.screen.material, view.glass);
    const warn = console.warn;
    try {
      console.warn = () => {};
      renderer.copyFramebufferToTexture = () => { throw new Error('copy unavailable'); };
      tick(30, dt);
    } finally { console.warn = warn; }
    const afterError = draws;
    tick(30, dt);
    assert.ok(view.failed && view.screen.visible && view.screen.material === view.glass && draws === afterError);
    assert.deepEqual(viewport.toArray(), [0, 0, 640, 360]);
    assert.deepEqual(scissor.toArray(), [15, 10, 120, 100]);
    assert.ok(!renderer.test && renderer.shadowMap.autoUpdate && renderer.shadowMap.needsUpdate);
  }
  // Inspect the mounted part on each real model, then return to driving with no previews attached to the shot.
  visual.setInteriorView(false);
  visual.setLook({rimColor:0xcccccc, chassisStage:0});
  const {model} = visual;
  assert.ok(model.bonnet, car.id + ' needs an opening engine cover');
  const rear = car.id === 'gt' || car.id === 'strada';
  const front = visual.parts.faces.find(f => f.key === 'frontRight');
  const rig = new CameraRig({world:{heightAt:()=>0}});
  const frame = {x:.28,y:-.05,width:.9,height:.35};
  rig.camera.aspect = 16/9;
  for (const slot of ['engine','tires','chassis','nitro']) {
    visual.inspectPart(slot);
    model.setBonnet(slot === 'engine' ? 1 : 0);
    assert.equal(model.engineBay.visible, slot === 'engine');
    const angle = model.bonnet.rotation.x * (rear ? -1 : 1);
    assert.ok(slot === 'engine' ? angle > 1 : angle === 0);
    assert.equal(front.face.visible, slot !== 'chassis');
    rig.snap();
    rig.inspectPart(dt, visual, slot, {yaw:0,pitch:0}, frame);
    assert.ok(rig.camera.position.toArray().every(Number.isFinite));
    if (slot === 'engine') {
      // Trace the actual inspection shot. A visible bay behind an uncut shell would fail this.
      rig.camera.updateMatrixWorld();
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2(2*frame.x/rig.camera.aspect, -2*frame.y), rig.camera);
      const centreMesh = () => {
        model.updateWorldMatrix(true, true);
        const visible = [];
        model.traverseVisible(n => { if (n.isMesh) visible.push(n); });
        return ray.intersectObjects(visible, false)[0]?.object;
      };
      const engine = centreMesh();
      assert.ok(engine && model.engineBay.getObjectById(engine.id), car.id + ' engine must be in view');
      assert.ok(!model.bonnet.getObjectById(engine.id));
      model.setBonnet(0);
      const closed = centreMesh();
      assert.ok(closed && !model.engineBay.getObjectById(closed.id));
      model.setBonnet(.5);
      assert.ok(Math.abs(model.bonnet.rotation.x) < angle);
      model.setBonnet(1);
      assert.equal(centreMesh()?.id, engine.id, 'reuse the same engine on reopening');
      model.setBonnet(0);
      assert.equal(centreMesh()?.id, closed.id, 'restore the original body');
    }
    if (slot === 'chassis') {
      assert.ok(visual.parts.brakePreview.visible);
      visual.parts.setStage(2);
      assert.ok(!visual.parts.brakePreview.visible && front.disc.visible && front.caliper.visible);
    }
    if (slot === 'nitro') {
      rig.camera.updateMatrixWorld();
      const centre = visual.nitrousStand.localToWorld(new T.Vector3(0,.44,0)).project(rig.camera);
      assert.ok(Math.abs(centre.x * rig.camera.aspect * .5 - frame.x) < .01);
      assert.ok(Math.abs(-centre.y * .5 - frame.y) < .01);
    }
  }
  assert.ok(visual.nitrousStand.visible);
  visual.inspectPart(null);
  visual.setInteriorView(true);
  visual.setInteriorView(false);
  assert.ok(!visual.nitrousStand.visible && !visual.model.engineBay?.visible && front.face.visible);
  visual.dispose();
  console.log(car.label, 'driver and control poses passed');
}
