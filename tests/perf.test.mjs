// Performance guards: `node tests/perf.test.mjs` (exit code 1 on failure).
// Dynamic resolution steps down on slow frames, recovers when calm and backs off when it flip-flops;
// the renderer never asks three.js for the removed PCFSoft shadows (that recompiled every shader on frame one).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Group } from 'three';
import { WaterView } from '../src/render/WaterView.js';
import { TerrainGrid } from '../src/world/TerrainGrid.js';
import { createNoiseTexture, createPaperFibreTexture } from '../src/render/terrainMaterial.js';
import { PIXEL_FLOOR, RENDER_SCALE, TOUCH_PIXEL_CAP, createRenderScale, pixelRatioBounds, stepRenderScale } from '../src/core/renderScale.js';
import { QUALITY_PRESETS, isSoftwareRenderer } from '../src/config.js';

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

for (const file of ['src/core/Game.js', 'src/ui/TitleFx.js']) {
  check(`${file} avoids the removed PCFSoftShadowMap`, !/shadowMap\.type\s*=\s*THREE\.PCFSoftShadowMap/.test(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')));
}

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
