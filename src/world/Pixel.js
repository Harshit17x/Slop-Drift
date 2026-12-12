// Bloodmoon Crimson: a pixel-art fantasy realm (docs/picsell.md). A 2.8 km lap authored in code like PaperRazzi, driven
// anticlockwise: the village straight south into the tightening home bend, a meadow climb past the mushroom glade,
// the falls straight and waterfall bend, the gatehouse chicane into the castle hairpin, a downhill run into the
// castle drop, then the castle road, the forest esses and a long easy S home. Two demanding sections (home bend;
// chicane, hairpin and drop), the rest flowing. The lap reuses Sakura's program tracer and Paper's road-to-ground
// blend; the ground is a broad hill under the castle, a ridge for the falls to drop from and a dip for the pond.
import { traceSakura } from './Sakura.js';
import { shapeTerrain } from './Paper.js';

/** Where the lap begins: at the north end of the village straight, heading south (+Z). */
export const PIXEL_START = Object.freeze({ x: -400, z: -40, heading: 90, height: 22 });

/** The lap as a program (see SAKURA_PROGRAM for the format). Net sweep is -360 degrees; a gentle S closes it. */
export const PIXEL_PROGRAM = Object.freeze([
  Object.freeze({ id: 'village straight', line: 440, dh: -2 }),
  Object.freeze({ id: 'home bend', arc: 90, sweep: -50, dh: -1 }),
  Object.freeze({ id: 'home tightener', arc: 40, sweep: -70, dh: -1 }),
  Object.freeze({ id: 'meadow climb', line: 300, dh: 10 }),
  Object.freeze({ id: 'mushroom glade', line: 110, dh: 4 }),
  Object.freeze({ id: 'glade bend', arc: 120, sweep: -60, dh: 5 }),
  Object.freeze({ id: 'falls straight', line: 220, dh: 6 }),
  Object.freeze({ id: 'waterfall bend', arc: 90, sweep: 90, dh: 6 }),
  Object.freeze({ id: 'rampart run', line: 40, dh: 1 }),
  Object.freeze({ id: 'chicane a', arc: 30, sweep: 40, dh: 0 }),
  Object.freeze({ id: 'chicane b', arc: 30, sweep: -80, dh: 1 }),
  Object.freeze({ id: 'chicane c', arc: 30, sweep: 40, dh: 0 }),
  Object.freeze({ id: 'gate run', line: 50, dh: 2 }),
  Object.freeze({ id: 'castle hairpin', arc: 25, sweep: -140, dh: 0 }),
  Object.freeze({ id: 'castle descent', line: 200, dh: -10 }),
  Object.freeze({ id: 'castle sweep', arc: 110, sweep: -15, dh: -1 }),
  Object.freeze({ id: 'castle drop', arc: 50, sweep: -25, dh: -1 }),
  Object.freeze({ id: 'castle road', line: 270, dh: -11 }),
  Object.freeze({ id: 'esses c', arc: 100, sweep: 35, dh: -2 }),
  Object.freeze({ id: 'esses b', arc: 100, sweep: -70, dh: -2 }),
  Object.freeze({ id: 'esses a', arc: 100, sweep: 35, dh: -2 }),
  Object.freeze({ id: 'forest bend', arc: 60, sweep: -90, dh: -1 }),
]);

/** The lap as buildMapRoads expects it: flat x/z pairs, one height per point, closed. */
export function pixelLoop() {
  // traceSakura's closing S assumes a northbound start, so trace the lap turned half round and turn it back.
  const trace = traceSakura(PIXEL_PROGRAM, { ...PIXEL_START, x: -PIXEL_START.x, z: -PIXEL_START.z, heading: PIXEL_START.heading + 180 });
  const points = [];
  for (let i = 0; i < trace.xs.length; i += 1) points.push(-trace.xs[i], -trace.zs[i]);
  return { name: 'loop', closed: true, points, heights: trace.heights, marks: trace.marks, length: trace.length };
}

/** Point `lateral` metres right of the centreline at chainage `s`. */
function beside(road, s, lateral) {
  const f = road.frameAt(s, {});
  return { x: f.x + f.rx * lateral, z: f.z + f.rz * lateral };
}

const bump = (x, z, c, rx, rz = rx) => Math.exp(-(((x - c.x) / rx) ** 2 + ((z - c.z) / rz) ** 2));

/** Build the Bloodmoon Crimson world: the lap, its ground and the named places the scene dresses. */
export async function buildPixel(world, stage) {
  await stage(0.05, 'Loading the realm');
  const loop = pixelLoop();
  world.buildMapRoads({ roads: [loop] });
  const road = world.roads[0];
  const scale = road.length / loop.length;
  const marks = Object.fromEntries(Object.entries(loop.marks).map(([key, value]) => [key, value * scale]));
  marks.length = road.length;
  const mid = (key) => (marks[`${key}.from`] + marks[key]) / 2;

  // Landmarks sit off the road so nothing lands on the tarmac. The hairpin turns left, so its outside is to the right;
  // the waterfall bend turns right, so the falls and pond sit on its outside to the left.
  const castle = beside(road, mid('castle hairpin'), 95);
  const falls = beside(road, mid('waterfall bend'), -78);
  const pond = beside(road, mid('waterfall bend'), -40);

  await stage(0.25, 'Raising the castle hill');
  const ground = (x, z) => 18
    + 34 * bump(x, z, castle, 330)   // the broad hill the climb runs up
    + 26 * bump(x, z, castle, 70)    // the castle's own knoll
    + 30 * bump(x, z, falls, 70, 70) // the ridge the falls drop from
    - 7 * bump(x, z, pond, 22);      // the pond's bowl
  shapeTerrain(world, ground);

  await stage(0.5, 'Laying the road');
  await world.grid.carve(world.roads, [], world.config.road);

  world.pixel = {
    marks,
    village: { from: marks.start + 30, to: marks['village straight'] - 40 },
    forest: { from: marks['castle road.from'], to: marks['esses a'] },
    castle,
    falls,
    pond,
    glade: { from: marks['mushroom glade.from'], to: marks['glade bend'] },
    seed: world.config.seed + 41,
  };
  world.staticObstacles = [];
  world.setObstacles([]);

  world.buildRoutes();
  const labels = [
    ['Village', marks.start + 120],
    ['Gatehouse chicane', marks['chicane b']],
    ['Whispering esses', marks['esses b.from']],
    ['Castle hairpin', mid('castle hairpin')],
    ['Waterfall bend', mid('waterfall bend')],
    ['Mushroom glade', mid('mushroom glade')],
  ];
  for (const [name, s] of labels) {
    const point = road.frameAt(s, {});
    world.labels.push({ name, x: point.x, z: point.z });
  }
  world.built = true;
  await stage(0.9, 'Placing the pixels');
  return world;
}
