import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Box3, MathUtils, Vector3 } from 'three';
import { CONFIG, SURFACE, SURFACE_PROPS } from '../src/config.js';
import { CarVisual } from '../src/render/CarVisual.js';
import { loadCarModels } from '../src/render/ModelCar.js';
import { getCar } from '../src/vehicle/cars.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';

const CAR = getCar('vortice');
const DT = CONFIG.physics.fixedDt;
const RUN_UP = 10;
const LOWER_SHELL_HEIGHT = .24;
const SECTION_LENGTH = .25;
const MIN_CLEARANCE = .002;
const INPUT = { throttle: .2 };
// Height, half-length and entry speed. The steepest crest exposed a nose strike
// on touchdown that a stationary drop and hard braking both missed.
const CRESTS = [
  [.52, 12, 24], [.55, 12, 24], [.58, 12, 24], [.65, 12, 24], [.68, 14, 26],
  [.72, 15, 100 / 3.6], [.75, 13, 24], [.85, 14, 24], [.90, 15, 100 / 3.6],
  [1, 13, 24], [1, 13, 100 / 3.6],
];

function road(surface, height, halfLength) {
  const { grip, rolling, roughness } = SURFACE_PROPS[surface];
  const k = Math.PI / halfLength;
  return {
    waterLevel: -Infinity,
    heightAt(x, z) {
      const d = -z - RUN_UP;
      return d > 0 && d < 2 * halfLength ? height * .5 * (1 - Math.cos(k * d)) : 0;
    },
    sampleGround(x, z, out) {
      out.y = this.heightAt(x, z);
      const slope = out.y > 0 ? height * .5 * k * Math.sin(k * (-z - RUN_UP)) : 0;
      out.nx = 0;
      out.ny = 1 / Math.hypot(1, slope);
      out.nz = slope * out.ny;
      out.surface = surface;
      out.grip = grip;
      out.rolling = rolling;
      out.roughness = roughness;
      return out;
    },
  };
}

// Sample the full width of the actual splitter, sills and diffuser. The contact
// points used by the physics are deliberately lower than the visible mesh.
function lowerShell(chassis, body) {
  chassis.updateWorldMatrix(true, true);
  const points = [];
  const local = chassis.matrixWorld.clone().invert();
  body.traverseVisible(node => {
    if (!node.isMesh) return;
    const position = node.geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const point = new Vector3().fromBufferAttribute(position, i)
        .applyMatrix4(node.matrixWorld).applyMatrix4(local);
      if (point.y < LOWER_SHELL_HEIGHT) points.push(point);
    }
  });
  assert.ok(points.some(p => p.z < -2.47) && points.some(p => p.z > 2.1));
  // Narrow longitudinal sections keep the bounding boxes tight on an incline.
  const sections = new Map();
  for (const point of points) {
    const key = Math.floor(point.z / SECTION_LENGTH);
    if (!sections.has(key)) sections.set(key, { points: [], box: new Box3() });
    const section = sections.get(key);
    section.points.push(point);
    section.box.expandByPoint(point);
  }
  return sections;
}

test('Vortice lands over moving crests without clipping the road on asphalt or gravel', async t => {
  // Load just this GLB from disk and let CarVisual drive the real shell transforms.
  const { ProgressEvent, document } = globalThis;
  t.after(() => {
    if (!ProgressEvent) delete globalThis.ProgressEvent;
    if (!document) delete globalThis.document;
  });
  globalThis.ProgressEvent ??= class {};
  t.mock.method(globalThis, 'fetch', async request => {
    const url = new URL(request.url ?? request);
    assert.equal(url.href, CAR.model);
    return new Response(await readFile(url));
  });
  await loadCarModels([CAR.id]);
  const ctx = new Proxy({}, { get: () => () => ctx });
  globalThis.document ??= { createElement: () => ({ getContext: () => ctx }) };
  const point = new Vector3(), bounds = new Box3();
  const world = {};
  const { wheelLayout } = new Vehicle({ tuning: CAR.tuning });
  const visual = new CarVisual({ carId: CAR.id, world, wheelLayout, deferCockpit: true });
  t.after(() => visual.dispose());
  const { chassis, bodyMesh } = visual.model;
  const sections = lowerShell(chassis, bodyMesh);
  let worst = Infinity;
  for (const surface of [SURFACE.ASPHALT, SURFACE.GRAVEL]) {
    for (const [height, halfLength, speed] of CRESTS) {
      Object.assign(world, road(surface, height, halfLength));
      const v = new Vehicle({ world, tuning: CAR.tuning });
      visual.resetBodyMotion();
      v.velocity.copy(v.forward).multiplyScalar(speed);
      v.prevVelocity.copy(v.velocity);
      v.syncWheelSpeeds();
      let airborne = false, minimum = Infinity;
      for (let i = 0; i < 4 / DT; i++) {
        const s = v.step(DT, INPUT);
        airborne ||= s.wheelsOnGround === 0;
        visual.sync(s, DT);
        chassis.updateWorldMatrix(true, false);
        // The road has one peak and no lateral slope. A section cannot lower the minimum
        // if its lowest corner already clears the highest ground by at least that much.
        for (const { box, points } of sections.values()) {
          bounds.copy(box).applyMatrix4(chassis.matrixWorld);
          const peakZ = MathUtils.clamp(-RUN_UP - halfLength, bounds.min.z, bounds.max.z);
          if (bounds.min.y - world.heightAt(0, peakZ) >= minimum) continue;
          for (const p of points) {
            point.copy(p).applyMatrix4(chassis.matrixWorld);
            minimum = Math.min(minimum, point.y - world.heightAt(point.x, point.z));
          }
        }
      }
      const label = `${SURFACE_PROPS[surface].name} ${height} m crest at ${speed * 3.6} km/h`;
      const end = v.getState();
      assert.ok(airborne && end.wheelsOnGround === 4 && end.up.y > .99 && end.forwardSpeed > 0, label);
      assert.ok(minimum > MIN_CLEARANCE, `${label}, minimum clearance ${minimum * 1000} mm`);
      worst = Math.min(worst, minimum);
    }
  }
  t.diagnostic(`Lowest shell clearance ${(worst * 1000).toFixed(2)} mm over ${CRESTS.length * 2} jumps`);
});
