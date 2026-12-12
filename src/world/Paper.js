// Paper Vale: a pop-up storybook countryside. A 2.5 km rolling lap authored in code like Sakura Touge: a village
// straight, a mill bend, orchard esses, a climb to the windmill hairpin, a pasture crest and a long descent past the
// pond back into the village.
//
// The lap reuses Sakura's program tracer (straights and arcs with a height change each, closed by a solved S-bend).
// The ground stays gentle, as a paper diorama's does: low rolling meadow blended into the road's own profile, so the
// height reads from the layered card hills the scene stands around it, not from sculpted terrain.
import { lerp, smoothstep } from '../core/math.js';
import { Noise2D } from './noise.js';
import { traceSakura } from './Sakura.js';

const INFLUENCE = 70; // metres the road's height reaches into the meadow
const STAMP_STRIDE = 3;

/** Where the lap begins: at the south end of the village straight, heading north (-Z). */
export const PAPER_START = Object.freeze({ x: -380, z: 330, heading: 270, height: 20 });

/**
 * The lap as a program (see SAKURA_PROGRAM for the format). Net sweep is +360 degrees, so the closing S-bend only
 * has to shift the road sideways back onto the start line.
 */
export const PAPER_PROGRAM = Object.freeze([
  Object.freeze({ id: 'village straight', line: 420, dh: 2 }),
  Object.freeze({ id: 'mill bend', arc: 55, sweep: 90, dh: 1 }),
  Object.freeze({ id: 'orchard run', line: 240, dh: 5 }),
  Object.freeze({ id: 'esses a', arc: 110, sweep: -35, dh: 2 }),
  Object.freeze({ id: 'esses b', arc: 110, sweep: 70, dh: 3 }),
  Object.freeze({ id: 'esses c', arc: 110, sweep: -35, dh: 2 }),
  Object.freeze({ id: 'hill sweep', arc: 150, sweep: 45, dh: 8 }),
  Object.freeze({ id: 'windmill climb', line: 200, dh: 10 }),
  Object.freeze({ id: 'windmill hairpin', arc: 26, sweep: 135, dh: 3 }),
  Object.freeze({ id: 'crest', line: 180, dh: -3 }),
  Object.freeze({ id: 'pasture bend', arc: 140, sweep: -60, dh: -5 }),
  Object.freeze({ id: 'pasture', line: 160, dh: -4 }),
  Object.freeze({ id: 'descent', line: 260, dh: -12 }),
  Object.freeze({ id: 'pond bend', arc: 75, sweep: 150, dh: -6 }),
]);

/** The lap as buildMapRoads expects it: flat x/z pairs, one height per point, closed. */
export function paperLoop() {
  const trace = traceSakura(PAPER_PROGRAM, PAPER_START);
  const points = [];
  for (let i = 0; i < trace.xs.length; i += 1) points.push(trace.xs[i], trace.zs[i]);
  return { name: 'loop', closed: true, points, heights: trace.heights, marks: trace.marks, length: trace.length };
}

/** The meadow: a soft tilt up toward the windmill hill in the east and a shallow dip where the pond sits. */
function meadow(x, z) {
  const hill = 34 * Math.exp(-(((x - 430) / 260) ** 2 + ((z - 40) / 300) ** 2));
  const rise = 0.018 * (x + 400);
  const pond = -9 * Math.exp(-(((x + 230) / 90) ** 2 + ((z - 560) / 70) ** 2));
  return 18 + rise + hill + pond;
}

/** Blend the road's heights into the ground (`wild`, the meadow by default) with a smooth falloff. Bloodmoon Crimson reuses it. */
export function shapeTerrain(world, wild = meadow) {
  const grid = world.grid;
  const road = world.roads[0];
  const { size, cell, half } = grid;
  const weights = new Float32Array(size * size);
  const sums = new Float32Array(size * size);
  for (let i = 0; i < road.count; i += STAMP_STRIDE) {
    const cx = road.px[i];
    const cz = road.pz[i];
    const ch = road.py[i];
    const ix0 = Math.max(0, Math.floor((cx - INFLUENCE + half) / cell));
    const ix1 = Math.min(size - 1, Math.ceil((cx + INFLUENCE + half) / cell));
    const iz0 = Math.max(0, Math.floor((cz - INFLUENCE + half) / cell));
    const iz1 = Math.min(size - 1, Math.ceil((cz + INFLUENCE + half) / cell));
    for (let iz = iz0; iz <= iz1; iz += 1) {
      const dz = iz * cell - half - cz;
      const row = iz * size;
      for (let ix = ix0; ix <= ix1; ix += 1) {
        const dx = ix * cell - half - cx;
        const d2 = dx * dx + dz * dz;
        if (d2 > INFLUENCE * INFLUENCE) continue;
        const w = (1 - Math.sqrt(d2) / INFLUENCE) ** 2;
        weights[row + ix] += w;
        sums[row + ix] += w * ch;
      }
    }
  }
  const noise = new Noise2D(world.config.seed);
  const detail = (x, z) => noise.fbm(x / 260, z / 260, 3) * 6;
  for (let iz = 0; iz < size; iz += 1) {
    const z = grid.coordinate(iz);
    const row = iz * size;
    for (let ix = 0; ix < size; ix += 1) {
      const x = grid.coordinate(ix);
      const i = row + ix;
      const weight = weights[i];
      const t = weight > 0 ? smoothstep(0.2, 0.85, weight) : 0;
      const ground = wild(x, z) + detail(x, z);
      grid.heights[i] = weight > 0 ? lerp(ground, sums[i] / weight, t) : ground;
    }
  }
  grid.updateRange();
}

/** Point `lateral` metres right of the centreline at chainage `s`. */
function beside(road, s, lateral) {
  const f = road.frameAt(s, {});
  return { x: f.x + f.rx * lateral, z: f.z + f.rz * lateral };
}

/** Build the PaperRazzi world (formerly Paper Vale): the lap, its meadow and the named places the scene dresses. */
export async function buildPaper(world, stage) {
  await stage(0.05, 'Unfolding PaperRazzi');
  const loop = paperLoop();
  world.buildMapRoads({ roads: [loop] });
  const road = world.roads[0];
  const scale = road.length / loop.length;
  const marks = Object.fromEntries(Object.entries(loop.marks).map(([key, value]) => [key, value * scale]));
  marks.length = road.length;

  await stage(0.25, 'Smoothing the paper meadow');
  shapeTerrain(world);

  await stage(0.5, 'Printing the road');
  await world.grid.carve(world.roads, [], world.config.road);

  const mid = (key) => (marks[`${key}.from`] + marks[key]) / 2;
  world.paper = {
    marks,
    // Landmarks the scene builds; positions sit off the road so nothing lands on the tarmac.
    village: { from: marks.start + 30, to: marks['village straight'] - 40 },
    windmill: beside(road, mid('windmill hairpin'), -48),
    pond: beside(road, mid('pond bend'), -62),
    orchard: { from: marks['orchard run.from'], to: marks['esses c'] },
    pasture: { from: marks['crest.from'], to: marks.pasture },
    seed: world.config.seed + 41,
  };
  world.staticObstacles = [];
  world.setObstacles([]);

  world.buildRoutes();
  const labels = [
    ['Village green', marks.start + 120],
    ['Mill bend', mid('mill bend')],
    ['Orchard esses', marks['esses b.from']],
    ['Windmill hairpin', mid('windmill hairpin')],
    ['Sheep pasture', mid('pasture bend')],
    ['Pond bend', mid('pond bend')],
  ];
  for (const [name, s] of labels) {
    const point = road.frameAt(s, {});
    world.labels.push({ name, x: point.x, z: point.z });
  }
  world.built = true;
  await stage(0.9, 'Popping up the countryside');
  return world;
}
