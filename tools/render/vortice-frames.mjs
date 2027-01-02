// Run in a disposable browser profile after opening the production build on
// Mussoorie. Call setupVorticeFrames('High') or setupVorticeFrames('Ultra'),
// then sample(true) or sample(false)
// on its result with W down. Reload afterwards to restore normal animation.
const RATE = 60;
const WARMUP = 36;
const FRAMES = 96;
const MODEL = 'vortice';
const PAINT = 'vortice-ember';
const LOAD_TIMEOUT_MS = 60000;
const QUALITY_LAYERS = { High: 1, Ultra: 2 };

export async function setupVorticeFrames(quality) {
  const game = globalThis.__SLOP_DRIFT__;
  if (game.map.id !== 'mussoorie' || !QUALITY_LAYERS[quality]) throw new Error('Expected Mussoorie High or Ultra');
  const { renderer, career, carReflections: probe } = game;
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  if (!info) throw new Error('Cannot verify hardware renderer');
  const gpu = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  if (/swiftshader|llvmpipe|software/i.test(gpu)) throw new Error('Software renderer ' + gpu);
  const next = () => new Promise(resolve => requestAnimationFrame(resolve));
  const average = data => data.reduce((total, x) => total + x, 0) / data.length;
  const p95 = data => [...data].sort((a, b) => a - b)[Math.ceil(.95 * data.length) - 1];
  game.settings = { ...game.settings, quality, traffic: false };
  game.applyQuality();
  game.onResize();
  career.startTrialCar(MODEL);
  career.startTrialPaint(PAINT);
  game.setCar(MODEL);
  const deadline = performance.now() + LOAD_TIMEOUT_MS;
  while (game.carModelLoading || !game.liveBloom) {
    if (performance.now() > deadline) throw new Error('Car or bloom did not load');
    await next();
  }
  if (game.car.carId !== MODEL || !game.car.model.userData.visualReady) throw new Error('Missing car');
  cancelAnimationFrame(game.frameHandle);

  // Count actual draw submissions inside the probe separately from the main pass.
  const render = renderer.render;
  if (!renderer.info.autoReset) throw new Error('Expected per-render statistics');
  let faces = 0, calls = 0, triangles = 0;
  renderer.render = function (...args) {
    const result = render.apply(this, args);
    if (probe.target && this.getRenderTarget() === probe.target) {
      faces++;
      calls += this.info.render.calls;
      triangles += this.info.render.triangles;
    }
    return result;
  };

  const startTime = game.lastTime;
  function reset(enabled) {
    // Leaving a run consumes the previous trial, so equip Ember afterwards.
    if (career.run) game.meta.leaveRun();
    probe.invalidate();
    game.carReflections = enabled ? probe : null;
    career.startTrialCar(MODEL);
    career.startTrialPaint(PAINT);
    game.beginRun('roam', { timeOfDay: 'day', retry: true });
    if (game.carId !== MODEL || career.activePaintId() !== PAINT || game.state !== 'running') {
      throw new Error(JSON.stringify([game.carId, career.activePaintId(), game.state]));
    }
    // Reuse the same clock origin so rounding cannot add a physics tick between runs.
    game.lastTime = startTime;
    for (const material of game.car.model.paintMaterials) {
      material.userData.flakeLayers = enabled ? QUALITY_LAYERS[quality] : 0;
      material.needsUpdate = true;
    }
  }
  reset(true);

  function step() {
    // Drive equal distances in both passes, independent of GPU throughput.
    game.onFrame(game.lastTime + 1000 / RATE);
    cancelAnimationFrame(game.frameHandle);
  }
  async function sample(enabled, frames = FRAMES) {
    reset(enabled);
    for (let i = 0; i < WARMUP; i++) {
      await next();
      step();
    }
    const start = game.vehicle.position.toArray();
    const layers = game.car.model.paintMaterials[0].userData.flakeLayers;
    const mix = game.car.model.paintMaterials[0].userData.carPaintUniforms.uLiveMix.value;
    if (layers !== (enabled ? QUALITY_LAYERS[quality] : 0) || (mix > 0) !== enabled) {
      throw new Error('Effects mismatch ' + JSON.stringify({ enabled, layers, mix }));
    }
    faces = calls = triangles = 0;
    const elapsed = [], cpu = [];
    let previous = await next();
    for (let i = 0; i < frames; i++) {
      const before = performance.now();
      step();
      cpu.push(performance.now() - before);
      const now = await next();
      elapsed.push(now - previous);
      previous = now;
    }
    const end = game.vehicle.position.toArray();
    const speed = game.vehicle.velocity.length() * 3.6;
    if (speed < 1 || !game.controls.throttle || game.contextLost || Boolean(faces) !== enabled) {
      throw new Error('Invalid run ' + JSON.stringify({ speed, faces, controls: game.controls }));
    }
    return {
      enabled, quality, layers, mix, start, end, speed, frames, faces, calls, triangles,
      mean: average(elapsed), p95: p95(elapsed), submit: average(cpu), elapsed, cpu,
    };
  }
  return { gpu, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, sample, reset };
}
