// A clockwise lap from the orchard village over the mill ridge and home through the vale.
// The climb and descent each have a technical section. The lengths include the short
// links between corners, so there is room to unwind the steering before changing sides.
import { traceSakura } from './Sakura.js';
import { shapeTerrain } from './Paper.js';

const START = { x: -355, z: 0, heading: 270, height: 21 };

// Each sector ends at the last named leg except the vale, which includes the closing S.
// Radii and distances are metres. Positive sweeps turn right.
const SECTORS = [
  { name: 'Orchard Rise', difficulty: 'moderate', legs: [
    { id: 'village', line: 220, dh: 2 },
    { id: 'orchard entry', arc: 130, sweep: 55, dh: 4 },
    { id: 'orchard kink', arc: 122, sweep: -35, dh: 4 },
    { id: 'orchard exit', arc: 104, sweep: 70, dh: 7 },
    { id: 'approach', line: 66, dh: 4 },
  ] },
  { name: 'Pinchpoint', difficulty: 'tough', legs: [
    { id: 'pinch right', arc: 32, sweep: 147, dh: 3 },
    { id: 'switchback', line: 85, dh: 5 },
    { id: 'pinch left', arc: 30, sweep: -162, dh: 4 },
    { id: 'climb', line: 80, dh: 5 },
    { id: 'pinch exit', arc: 37, sweep: 60, dh: 1 },
    { id: 'saddle', line: 38, dh: 1 },
  ] },
  { name: 'Windmill Ridge', difficulty: 'moderate', legs: [
    { id: 'mill rise', arc: 135, sweep: -45, dh: 4 },
    { id: 'crest', line: 68, dh: 2 },
    { id: 'mill sweep', arc: 130, sweep: 90, dh: -4 },
    { id: 'descent', line: 86.4, dh: -5 },
    { id: 'ridge left', arc: 95, sweep: -39, dh: -3 },
    { id: 'ridge right', arc: 95, sweep: 39, dh: -3 },
  ] },
  { name: 'Ribbon Bends', difficulty: 'tough', legs: [
    { id: 'braking zone', line: 42, dh: -2 },
    { id: 'ribbon entry', arc: 40, sweep: 83, dh: -2 },
    { id: 'upper link', line: 54, dh: -2 },
    { id: 'ribbon left', arc: 33, sweep: -133, dh: -2 },
    { id: 'lower link', line: 61, dh: -3 },
    { id: 'ribbon right', arc: 36, sweep: 125, dh: -4 },
    { id: 'chicane approach', line: 48, dh: -1 },
    { id: 'chicane left', arc: 46, sweep: -38, dh: -1 },
    { id: 'chicane right', arc: 40, sweep: 53, dh: -2 },
  ] },
  { name: 'Sunflower Vale', difficulty: 'moderate', legs: [
    { id: 'vale', line: 95, dh: -4 },
    { id: 'sunflower left', arc: 93, sweep: -52, dh: -4 },
    { id: 'sunflower right', arc: 93, sweep: 52, dh: -3 },
    { id: 'hollow', line: 79, dh: -2 },
    { id: 'home bend', arc: 79, sweep: 90, dh: -5 },
  ] },
];

export function clayLoop() {
  const trace = traceSakura(SECTORS.flatMap(sector => sector.legs), START);
  const points = [];
  for (let i = 0; i < trace.xs.length; i++) points.push(trace.xs[i], trace.zs[i]);
  return { name: 'loop', closed: true, points, heights: trace.heights, marks: trace.marks, length: trace.length };
}

// Soft overlapping domes frame the village straight and leave the valley open
// to the right of the crest. The two long ridges follow the climb and descent.
function countryside(x, z) {
  const hill = (cx, cz, w, d) => Math.exp(-(((x - cx) / w) ** 2 + ((z - cz) / d) ** 2));
  return 18
    + 49 * hill(100, -240, 325, 265)
    + 31 * hill(325, 165, 205, 260)
    + 26 * hill(-120, 45, 95, 125)
    + 44 * hill(-535, -335, 116, 150)
    + 76 * hill(-330, -642, 168, 162)
    + 61 * hill(285, -592, 198, 145)
    + 82 * hill(612, 22, 149, 270)
    + 58 * hill(368, 590, 155, 120)
    + 43 * hill(-530, 415, 140, 168);
}

export async function buildClay(world, stage) {
  await stage(0.05, 'Rolling out the clay');
  const loop = clayLoop();
  world.buildMapRoads({ roads: [loop] });
  const road = world.roads[0];
  // Road resampling slightly shortens the arcs. Keep scene anchors and
  // difficulty boundaries in the same distance units as frameAt and the HUD.
  const scale = road.length / loop.length;
  const marks = Object.fromEntries(Object.entries(loop.marks).map(([key, s]) => [key, s * scale]));
  marks.length = road.length;
  const sectors = SECTORS.map(({ name, difficulty, legs }, i) => ({
    name, difficulty,
    from: marks[legs[0].id + '.from'],
    to: i === SECTORS.length - 1 ? road.length : marks[legs.at(-1).id],
  }));
  world.clay = { seed: world.config.seed + 41, marks, sectors, village: { from: 0, to: marks.village } };

  await stage(0.25, 'Shaping the hills');
  shapeTerrain(world, countryside);
  await stage(0.5, 'Pressing the bends');
  await world.grid.carve(world.roads, [], world.config.road);
  world.setObstacles([]);
  world.buildRoutes();
  for (const { name, from, to } of sectors) {
    const { x, z } = road.frameAt((from + to) / 2, {});
    world.labels.push({ name, x, z });
  }
  world.built = true;
  await stage(0.9, 'Planting the orchard');
  return world;
}
