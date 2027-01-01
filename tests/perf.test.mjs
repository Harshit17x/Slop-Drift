// Performance guards: `node tests/perf.test.mjs` (exit code 1 on failure).
// Dynamic resolution steps down on slow frames, recovers when calm and backs off when it flip-flops;
// the renderer never asks three.js for the removed PCFSoft shadows (that recompiled every shader on frame one).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Group, SpotLight } from 'three';
import { WaterView } from '../src/render/WaterView.js';
import { TerrainGrid } from '../src/world/TerrainGrid.js';
import { createNoiseTexture, createPaperFibreTexture } from '../src/render/terrainMaterial.js';
import { PIXEL_FLOOR, RENDER_SCALE, TOUCH_PIXEL_CAP, createRenderScale, pixelRatioBounds, stepRenderScale } from '../src/core/renderScale.js';
import { Game } from '../src/core/Game.js';
import { SIDE, TILES } from '../src/ui/garageTiles.js';
import { RIM_OPTIONS } from '../src/meta/catalog.js';
import { DEFAULT_SETTINGS, PAINT_OPTIONS, QUALITY_PRESETS, isSoftwareRenderer } from '../src/config.js';

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  (${detail})` : ''}`);
}
const run = (state, ms, seconds) => { let changed = 0; for (let t = 0; t < seconds * 1000; t += ms) changed += stepRenderScale(state, ms) ? 1 : 0; return changed; };

const s = createRenderScale();
run(s, 16.7, 5);
check('steady 60 fps keeps full resolution', s.scale === 1);
run(s, 30, 1.05);
check('one slow second steps down', s.scale < 1 && s.scale >= 0.8, `${s.scale}`);
run(s, 40, 10);
check('sustained slow frames stop at the floor', s.scale === RENDER_SCALE.min, `${s.scale}`);
check('stalls over 250 ms are ignored', !stepRenderScale(s, 900) && s.scale === RENDER_SCALE.min);
run(s, 16.7, 3.5);
check('not back up before four calm seconds', s.scale === RENDER_SCALE.min);
run(s, 16.7, 1.1);
check('steps back up once calm', s.scale > RENDER_SCALE.min, `${s.scale}`);
run(s, 30, 1.05);
check('a drop right after a step up doubles the wait', s.calmNeeded === RENDER_SCALE.calmStart * 2, `${s.calmNeeded}`);

// Sharpness floor (CrazyGames QA: "blurry and pixelated on Chromebook or mobile").
{
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  // A 1366x768 Chromebook (1x) on Medium: full 1x, never under 0.85 of a CSS pixel.
  let b = pixelRatioBounds(1, QUALITY_PRESETS.Medium.pixelRatio);
  check('1x screen renders at 1x and stops at 0.85', near(b.full, 1) && near(b.floor, PIXEL_FLOOR.standard) && near(b.minScale, 0.85), JSON.stringify(b));
  // A 1080p Chromebook (1.25x) on Low: native 1.25x, floor one full CSS pixel.
  b = pixelRatioBounds(1.25, QUALITY_PRESETS.Low.pixelRatio);
  check('1.25x Chromebook on Low renders native and never under 1 CSS px', near(b.full, 1.25) && near(b.floor, 1) && near(b.minScale, 0.8), JSON.stringify(b));
  // A 3x phone on Auto: capped at 1.5, floor 1.
  b = pixelRatioBounds(3, Math.min(TOUCH_PIXEL_CAP, QUALITY_PRESETS.High.pixelRatio));
  check('3x phone renders at 1.5 and stops at 1 CSS px', near(b.full, 1.5) && near(b.floor, 1), JSON.stringify(b));
  // Zoomed-out browser (0.8x): nothing to drop.
  b = pixelRatioBounds(0.8, 2);
  check('a sub-1x screen keeps its own density', near(b.full, 0.8) && near(b.floor, 0.8) && near(b.minScale, 1), JSON.stringify(b));
  const f = createRenderScale();
  for (let t = 0; t < 20000; t += 40) stepRenderScale(f, 40, 0.85);
  check('slow frames stop at the given floor, not the old 0.6', near(f.scale, 0.85), `${f.scale}`);
  check('every preset keeps MSAA on', Object.values(QUALITY_PRESETS).every((q) => q.antialias !== false));
  check('every preset renders at least one pixel per CSS pixel', Object.values(QUALITY_PRESETS).every((q) => q.pixelRatio >= 1));
  const gl = (name, maxTex = 8192) => ({ getContext: () => ({ MAX_TEXTURE_SIZE: 1, getParameter: (k) => (k === 1 ? maxTex : name), getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 2 }) }) });
  check('a software renderer gets no MSAA', isSoftwareRenderer(gl('Google SwiftShader')) && isSoftwareRenderer(gl('llvmpipe (LLVM 15)')));
  check('Chromebook and phone GPUs keep MSAA', !isSoftwareRenderer(gl('Mesa Intel(R) UHD Graphics 600')) && !isSoftwareRenderer(gl('Mali-G72')) && !isSoftwareRenderer(gl('Adreno (TM) 610')));
  check('a tiny texture limit gets no MSAA', isSoftwareRenderer(gl('Some GPU', 2048)));
}

// Dry maps must not pay for depth sampling, ripple textures or a shader during prewarm.
{
  const grid = new TerrainGrid({ size: 3, cell: 1 });
  const world = { grid, waterLevel: 0, config: { seed: 7 } };
  const scene = new Group();
  const dry = new WaterView({ world });
  scene.add(dry.group);
  dry.setSun();
  dry.update(0.1);
  check('dry terrain skips water resources', !dry.hasWater && !dry.group.children.length && !dry.depthTexture && !dry.noiseTexture);
  dry.dispose();
  check('a dry map still detaches its water group', !scene.children.length);

  grid.heights[4] = -5;
  grid.updateRange();
  const wet = new WaterView({ world });
  wet.setSun();
  wet.update(0.1);
  check('a submerged valley keeps its water surface and ripples', wet.hasWater && wet.mesh.visible
    && wet.depthTexture.image.data.some(v => v > 0) && wet.material.uniforms.uTime.value === 0.1);
  wet.dispose();
}

// Byte-for-byte reference from the original per-pixel noise calculations.
{
  const digest = texture => {
    const hex = createHash('sha256').update(texture.image.data).digest('hex');
    texture.dispose();
    return hex;
  };
  check('terrain noise keeps its seeded pattern', digest(createNoiseTexture(7)) === 'c4a4a931d18d3ebb348398a9207b0d4f81eca37ec1a26a335b940e5ab96f508b');
  check('paper fibre keeps its seeded pattern', digest(createPaperFibreTexture(11)) === 'bc6f75d7d7e8fbefd2fb057135ae460faa75a9e03de5e2adab7b0909bbe79625');
}

// Visible lights count towards shader variants even when a car is only being warmed.
{
  const scene = new Group();
  const preview = new Group();
  scene.add(new SpotLight(), new SpotLight());
  preview.add(new SpotLight(), new SpotLight());
  let count = 0;
  const game = Object.assign(Object.create(Game.prototype), {
    settings: {}, scene, cameraRig: {},
    renderer: {
      async compileAsync(root, camera, target) {
        const visit = node => { if (node.isSpotLight) count++; };
        target.traverseVisible(visit);
        if (root !== target) root.traverseVisible(visit);
      },
    },
  });
  await game.prewarmShaders(preview);
  check('preview compiles for one active pair of beams and restores visibility', count === 2 && preview.visible);
}

// Switching maps must keep preview materials alive through the last uniform lookup.
{
  const first = Promise.withResolvers();
  const last = Promise.withResolvers();
  const programs = [];
  const events = [];
  const game = Object.assign(Object.create(Game.prototype), {
    cameraRig: {},
    renderer: {
      info: { programs },
      compileAsync(job) {
        programs.push({ isReady: () => true, getUniforms: () => events.push('uniforms') });
        return job.promise;
      },
    },
  });
  const failed = game.compilePrograms(first).catch(() => events.push('failed'));
  const drained = game._waitForCompiles().then(() => events.push('teardown'));
  const preview = game.compilePrograms(last);
  first.reject(new Error('cancelled preview'));
  await failed;
  check('a failed preview leaves the next compile protected', events.join() === 'failed');
  last.resolve();
  await Promise.all([preview, drained]);
  check('map teardown follows uniform lookup and releases completed work',
    events.join() === 'failed,uniforms,teardown' && !game.compiling.size);
}

// Audio and input preferences shouldn't reallocate the WebGL canvas, reset lamps or change the preview.
{
  let work = 0;
  const expensive = () => { work++; };
  const game = Object.assign(Object.create(Game.prototype), {
    settings: DEFAULT_SETTINGS, applyQuality: expensive, onResize: expensive,
    meta: { applyLook: expensive }, atmosphere: { setTimeOfDay: expensive },
  });
  game.applySettings({ ...game.settings, muted: !game.settings.muted });
  check('mute avoids graphics, car and atmosphere work', !work && game.settings.muted !== DEFAULT_SETTINGS.muted);
  const applied = [];
  game.hud = { settingsOpen: true };
  game.renderer = { shadowMap: { enabled: true } };
  game.applyQuality = () => applied.push(game.settings.quality);
  for (const quality of ['High', 'Low', 'Ultra', 'Medium']) game.applySettings({ ...game.settings, quality });
  await new Promise(resolve => setTimeout(resolve, 200));
  check('rapid quality taps apply only the last preset', applied.join() === 'Medium');
  game.hud = { screen: 'menu', showMenu: expensive };
  game.restoreAfterSettings('menu');
  check('Done avoids drawing the restored menu twice', !work);
}

{
  const released = [];
  const carVisuals = new Map(['gt', 'strada', 'hatch', 'tokyo'].map(carId =>
    [carId, { carId, dispose() { released.push(carId); } }]));
  const game = Object.assign(Object.create(Game.prototype), {
    touchDevice: true, carVisuals, carId: 'hatch', car: carVisuals.get('hatch'),
  });
  game.trimGarageCars(['strada', 'tokyo']);
  check('phone garage retains only current and adjacent cars', carVisuals.size === 3 && released.join() === 'gt');
  game.trimGarageCars([]);
  check('driving can release spare previews without disposing the current car', carVisuals.size === 1 && carVisuals.has('hatch'));
}

{
  const keys = [...PAINT_OPTIONS.filter(p => p.skinUrl).map(p => 'paint:' + p.id),
    ...RIM_OPTIONS.filter(r => r.imageUrl).map(r => 'rim:' + r.id)];
  const tiles = keys.map(k => TILES[k]);
  const sheet = readFileSync(new URL('../src/assets/ui/garage-swatches.webp', import.meta.url));
  check('each paint and rim image has its own tile within the garage sheet',
    tiles.every(i => Number.isInteger(i) && i >= 0 && i < SIDE ** 2) && new Set(tiles).size === keys.length);
  check('garage thumbnails ship as a small WebP', sheet.toString('ascii', 8, 12) === 'WEBP' && sheet.length < 200 * 1024);
}

for (const file of ['src/core/Game.js', 'src/ui/TitleFx.js']) {
  check(`${file} avoids the removed PCFSoftShadowMap`, !/shadowMap\.type\s*=\s*THREE\.PCFSoftShadowMap/.test(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')));
}

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
