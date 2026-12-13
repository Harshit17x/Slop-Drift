// Earthrise. The northbound grid and home straight both face the Earth.
import { World } from './World.js';
import { smoothstep } from '../core/math.js';
import { Noise2D, createRandom } from './noise.js';
import { traceSakura } from './Sakura.js';
import { gradeLimitedProfile, Road } from './Road.js';

const LAP = 5000;
const START = { x: -560, z: 50, heading: 270, height: 50 };

// Distances, radii and height changes in metres. Positive angles turn right.
// Long constant-radius arcs leave time to hold a slide on the inside walls.
const LEGS = [
  { id: 'grid', line: 228, dh: 2 },
  { id: 'drop', line: 207, dh: -19 },
  { id: 'caldera', arc: 108, sweep: 180, dh: -5 },
  { id: 'climb', line: 180, dh: 16 },
  { id: 'hook', arc: 58, sweep: -155, dh: 7 },
  { id: 'rise', line: 152, dh: 11 },
  { id: 'relay', arc: 78, sweep: 65, dh: 5 },
  { id: 'array', line: 205, dh: 8 },
  { id: 'left', arc: 105, sweep: -52, dh: 3 },
  { id: 'ridge', line: 75, dh: 1 },
  { id: 'right', arc: 94, sweep: 52, dh: -4 },
  { id: 'shadow', line: 190, dh: -10 },
  { id: 'east', arc: 124, sweep: 90, dh: -12 },
  { id: 'descent', line: 275, dh: -23 },
  { id: 'geminiA', arc: 66, sweep: 140, dh: -3 },
  { id: 'saddle', line: 160, dh: 6 },
  { id: 'geminiB', arc: 55, sweep: -158, dh: -5 },
  { id: 'exit', line: 116, dh: 11 },
  { id: 'kink', arc: 108, sweep: 18, dh: 3 },
  { id: 'approach', line: 355, dh: 27 },
  { id: 'horizon', arc: 112, sweep: 90, dh: 6 },
  { id: 'south', line: 228, dh: -17 },
  { id: 'essesIn', arc: 85, sweep: 48, dh: -5 },
  { id: 'essesOut', arc: 85, sweep: -48, dh: -3 },
  { id: 'plain', line: 180, dh: -9 },
  { id: 'slalomIn', arc: 68, sweep: -65, dh: 2 },
  { id: 'slalomOut', arc: 72, sweep: 65, dh: 4 },
  { id: 'home', line: 98, dh: 7 },
  { id: 'earthrise', arc: 104, sweep: 90, dh: 9 },
];

// Far Side follows the high rim to the southeast. Three arcs return the car
// to its original heading and line before the long jump straight.
const FAR_SIDE = [
  { id: 'launch', line: 274, dh: -17 },
  { id: 'copernicus', arc: 155, sweep: 180, dh: 13 },
  { id: 'entry', line: 96, dh: 7 },
  { id: 'weaveIn', arc: 125, sweep: -32, dh: 3 },
  { id: 'weave', arc: 125, sweep: 64, dh: 10 },
  { id: 'weaveOut', arc: 125, sweep: -32, dh: 3 },
  { id: 'rim', line: 370 - 500 * Math.sin(32 * Math.PI / 180), dh: 2 },
  { id: 'lookout', arc: 125, sweep: 90, dh: -10 },
  { id: 'runway', line: 375, dh: 12 },
  { id: 'landing', line: 375, dh: -23 },
  { id: 'return', arc: 99, sweep: 180, dh: -10 },
  { id: 'radio', line: 446, dh: 9 },
  { id: 'base', arc: 119, sweep: -90, dh: 1 },
];

// Tycho fits inside the original lap. The hairpins tighten on alternating
// sides of the ridge, followed by a downhill slalom back to the start.
const TYCHO = [
  { id: 'launch', line: 175, dh: 6 },
  { id: 'entry', arc: 60, sweep: 90, dh: 4 },
  { id: 'ridge', line: 480, dh: 22 },
  { id: 'pinA', arc: 42, sweep: 180, dh: -2 },
  { id: 'cut', line: 325, dh: -20 },
  { id: 'pinB', arc: 47, sweep: -180, dh: -3 },
  { id: 'ravine', line: 350, dh: -14 },
  { id: 'bowl', arc: 84, sweep: 180, dh: 7 },
  { id: 'dip', line: 116, dh: 6 },
  { id: 'slalomIn', arc: 90, sweep: 36, dh: 2 },
  { id: 'slalom', arc: 90, sweep: -72, dh: -7 },
  { id: 'slalomOut', arc: 90, sweep: 36, dh: -3 },
  { id: 'brake', line: 338 - 360 * Math.sin(36 * Math.PI / 180), dh: -2 },
  { id: 'base', arc: 111, sweep: 90, dh: 4 },
];

function circuit(world, name, legs, start, craterIds) {
  const trace = traceSakura(legs, start);
  const scale = name === 'loop' ? LAP / trace.length : 1;
  const length = trace.length * scale;
  const marks = Object.fromEntries(Object.entries(trace.marks).map(([name, s]) => [name, s * scale]));
  const flat = [];
  for (let i = 0; i < trace.xs.length; i++) flat.push(trace.xs[i] * scale, trace.zs[i] * scale);
  const config = world.config.road;
  const { points, profile } = World.resamplePolyline(flat, trace.heights, true, config.spacing);
  const heights = gradeLimitedProfile(profile, config.spacing, config.maxGrade, true);
  // Add the short crests after the broad grade filter, before Road computes
  // contact normals. The regular suspension and gravity do the rest.
  const crests = name === 'loop' ? [marks.grid, LAP - 135] : name === 'farside' ? [marks.runway] : [];
  for (const crest of crests) {
    for (let i = 0; i < heights.length; i++) {
      const u = (i * length / heights.length - crest) / 24;
      if (Math.abs(u) < 1) heights[i] += 0.57 * (1 + Math.cos(u * Math.PI));
    }
  }
  const road = new Road({ id: world.roads.length, name, closed: true, points, heights, config });
  const bowls = craterIds.map(id => {
    const leg = legs.find(leg => leg.id === id);
    const s = (marks[id + '.from'] + marks[id]) / 2;
    const f = road.frameAt(s, {});
    const r = leg.arc * scale * Math.sign(leg.sweep) / Math.hypot(f.rx, f.rz);
    return { x: f.x + r * f.rx, z: f.z + r * f.rz, y: f.y, radius: leg.arc * scale, s };
  });
  world.roads.push(road);
  return { marks, crests, bowls };
}

// Stamp only the affected part of the grid for each impact. Large craters
// match the arc centres, with the road between a recessed floor and a high rim.
function stamp(grid, x, z, radius, visit) {
  const { half, cell, size } = grid;
  const x0 = Math.max(0, Math.floor((x + half - radius) / cell));
  const z0 = Math.max(0, Math.floor((z + half - radius) / cell));
  const x1 = Math.min(size - 1, Math.ceil((x + half + radius) / cell));
  const z1 = Math.min(size - 1, Math.ceil((z + half + radius) / cell));
  for (let j = z0; j <= z1; j++) {
    for (let i = x0; i <= x1; i++) {
      const dx = grid.coordinate(i) - x, dz = grid.coordinate(j) - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) visit(j * size + i, Math.sqrt(d2), dx, dz);
    }
  }
}

async function surface(world) {
  const { grid, lunar, config } = world;
  const { heights } = grid;
  const noise = new Noise2D(config.seed);
  const random = createRandom(config.seed);
  await grid.fill((x, z) => {
    const edge = smoothstep(620, grid.half, Math.max(Math.abs(x), Math.abs(z)));
    const ridges = 1 - Math.abs(noise.fbm(x / 130, z / 130, 5));
    return 40 + 42 * noise.fbm(x / 180, z / 180) + 7 * noise.fbm(x / 25, z / 25, 3)
      + edge * (20 + 125 * ridges * ridges);
  });
  for (const { x, z, y, radius } of Object.values(lunar).flatMap(track => track.bowls)) {
    stamp(grid, x, z, radius * 1.9, (index, d, dx, dz) => {
      const r = d / radius;
      const floor = -0.32 * (1 - smoothstep(0.38, 1, r));
      const rim = 0.35 * smoothstep(1, 1.47, r) * (1 - smoothstep(1.47, 1.9, r));
      const target = y + radius * (floor + rim) + (3 + rim * 28) * noise.fbm(dx / 24, dz / 24, 4);
      heights[index] += (target - heights[index]) * (1 - smoothstep(1.5, 1.9, r));
    });
  }
  for (let i = 0; i < 680; i++) {
    const radius = 8 + 46 * random() ** 4;
    const x = (2 * random() - 1) * grid.half, z = (2 * random() - 1) * grid.half;
    stamp(grid, x, z, radius * 1.4, (index, d) => {
      const r = d / radius;
      heights[index] += radius * (0.09 * Math.max(0, 1 - Math.abs(r - 1) * 3)
        - 0.26 * (1 - smoothstep(0.15, 1, r)));
    });
  }
  // Ease the road plane into the slopes before the exact roadbed is carved.
  const closest = new Float32Array(heights.length).fill(Infinity);
  const bed = new Float32Array(heights.length);
  for (const road of world.roads) for (let i = 0; i < road.count; i += 2) {
    stamp(grid, road.px[i], road.pz[i], 62, (index, d, dx, dz) => {
      if (d >= closest[index]) return;
      closest[index] = d;
      bed[index] = road.py[i] + (road.rx[i] * dx + road.rz[i] * dz) * road.bank[i];
    });
  }
  for (let i = 0; i < heights.length; i++) {
    if (closest[i] < 62) heights[i] = bed[i] + (heights[i] - bed[i]) * smoothstep(12, 49, closest[i]);
  }
  await grid.carve(world.roads, [], config.road);
}

export async function buildLunar(world, stage) {
  await stage(0.05, 'Plotting the lunar circuit');
  world.lunar = {
    loop: circuit(world, 'loop', LEGS, START, ['caldera', 'geminiA', 'geminiB']),
    farside: circuit(world, 'farside', FAR_SIDE, { x: 480, z: 492, heading: 270, height: 72 }, ['copernicus', 'return']),
    tycho: circuit(world, 'tycho', TYCHO, { x: -435, z: 190, heading: 270, height: 44 }, ['bowl']),
  };
  await stage(0.25, 'Carving the impact basins');
  await surface(world);
  await stage(0.8, 'Setting the beacons');
  world.buildRoutes(world.roads);
  world.setObstacles([]);
  const { marks, bowls } = world.lunar.loop;
  for (const [name, s] of [['Tranquility Base', 100], ['Kepler Bowl', bowls[0].s], ['Relay Ridge', marks.ridge],
    ['Gemini Craters', marks.saddle], ['Horizon Bend', marks.horizon], ['Earthrise', marks.earthrise]]) {
    const { x, z } = world.roads[0].frameAt(s, {});
    world.labels.push({ name, x, z });
  }
  for (const [name, track] of [['Far Side', 'farside'], ['Tycho', 'tycho']]) {
    const { x, z } = world.lunar[track].bowls[0];
    world.labels.push({ name, x, z });
  }
  world.built = true;
  return world;
}
