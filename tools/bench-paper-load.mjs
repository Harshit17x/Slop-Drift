// Run with node tools/bench-paper-load.mjs. Times the CPU work reproducible in
// Node, excluding downloads, canvas printing, shader compilation and rendering.
import { Vector3 } from 'three';
import { paperSunDirection } from '../src/render/Atmosphere.js';
import { PaperScene } from '../src/render/PaperScene.js';
import { TerrainView } from '../src/render/TerrainView.js';
import { createPaperFibreTexture } from '../src/render/terrainMaterial.js';
import { WaterView } from '../src/render/WaterView.js';
import { MAPS } from '../src/world/maps.js';
import { World } from '../src/world/World.js';

async function measure() {
  const start = performance.now();
  const world = new World(MAPS.paper.config);
  await world.build();
  const built = performance.now();
  const terrain = new TerrainView({ world });
  await terrain.ready;
  const baked = performance.now();
  const water = new WaterView({ world });
  const filled = performance.now();
  const direction = new Vector3();
  for (const look of ['day', 'sunset', 'night']) {
    terrain.bakePaperSunShade(paperSunDirection(look, direction));
  }
  const lit = performance.now();
  new PaperScene({ world, quality: { trees: 1, shadowMapSize: 0 }, build: false });
  const planned = performance.now();
  // RoadView uses a second paper texture with its own seed.
  const roadFibre = createPaperFibreTexture(world.config.seed + 3);
  const end = performance.now();
  roadFibre.dispose();
  water.dispose();
  terrain.dispose();
  return {
    world: built - start, terrain: baked - built, water: filled - baked,
    lighting: lit - filled, layout: planned - lit, roadFibre: end - planned,
    total: end - start,
  };
}

const runs = [];
for (let i = 0; i < 9; i++) runs.push(await measure());
console.log('PaperRazzi CPU stages in ms (9 runs)');
const summary = {};
for (const stage of Object.keys(runs[0])) {
  const values = runs.map(run => run[stage]).sort((a, b) => a - b);
  summary[stage] = { first: runs[0][stage].toFixed(2), median: values[4].toFixed(2) };
}
console.table(summary);
