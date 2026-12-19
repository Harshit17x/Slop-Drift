// Paper Vale: `node tests/paper.test.mjs` (exit code 1 on failure).
// The code-authored 2.5 km countryside lap closes on itself at PAPER_START, keeps gentle grades and a drivable
// windmill hairpin, never crosses itself, sits on a meadow that matches the road, keeps its landmarks off the
// tarmac, registers its events, gates, medals, unlock and rivals, and builds the same way every time. A scripted
// centreline driver (a Node port of tests/autopilot.js) laps it with the real Vehicle and checks the medal times.
import { World } from '../src/world/World.js';
import { MAPS } from '../src/world/maps.js';
import { PAPER_START, PAPER_PROGRAM } from '../src/world/Paper.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { CONFIG, SURFACE, PAINT_OPTIONS, modesForWorld } from '../src/config.js';
import { RaceSession } from '../src/game/RaceSession.js';
import { TRACK_MEDAL_TARGETS, MEDAL_TARGETS, MEDAL_TIERS, MAP_UNLOCKS, RIVALS, RIVAL_TIERS } from '../src/meta/catalog.js';
import { trackKey } from '../src/meta/trackKey.js';
import { ROUTE_GATES } from '../server/src/routeGates.js';
import { createPaperFields } from '../src/world/paperFields.js';
import { PaperScene } from '../src/render/PaperScene.js';
import { fieldBorders } from '../src/render/paper/fieldBorders.js';
import { lookFor, LOOKS } from '../src/render/paper/looks.js';
import * as WIND from '../src/render/paper/wind.js';
import { petalLevel, PETAL_LOOKS } from '../src/render/paper/petals.js';
import { resolveAtmospherePreset } from '../src/render/Atmosphere.js';
import { paperLookKey, displayFogColor } from '../src/render/PaperSky.js';

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  (${detail})` : ''}`);
}

async function buildPaperWorld() {
  const world = new World(MAPS.paper.config);
  await world.build();
  return world;
}

// ------------------------------------------------------------------ registration and build
const map = MAPS.paper;
check('paper is registered as a playable map', Boolean(map) && map.id === 'paper' && map.routes.includes('loop') && map.assets === null);
const world = await buildPaperWorld();
const road = world.roads[0];
check('the world builds with one road, a loop route and world.paper', world.built === true && world.roads.length === 1
  && Boolean(world.routes.loop) && Boolean(world.paper), `${world.roads.length} road(s)`);

// ------------------------------------------------------------------ the patchwork fields (ground shader vs scenery)
{
  // The ground shader (TerrainView / terrainMaterial) finds a point's field with a 3x3 lattice search; paperFields
  // .sample (which the scenery's hedgerows, walls and crops use) searches 5x5. They must agree everywhere.
  const fields = createPaperFields(world.paper.seed);
  let n = 0, owner = 0, edgeBad = 0, maxEdgeErr = 0;
  for (let x = -768; x <= 768; x += 3.7) for (let z = -768; z <= 768; z += 4.1) {
    n++;
    const ref = fields.sample(x, z);
    const ci = Math.floor(x / fields.cell), cj = Math.floor(z / fields.cell);
    const sites = [];
    let best = null, bd = Infinity;
    for (let k = 0; k < 9; k++) {
      const site = fields.siteAt(ci + (k % 3) - 1, cj + Math.floor(k / 3) - 1);
      sites.push(site);
      const d = (site.x - x) ** 2 + (site.z - z) ** 2;
      if (d < bd) { bd = d; best = site; }
    }
    if (best !== ref.site) { owner++; continue; }
    if (ref.edge < 4) {
      let edge = Infinity;
      for (const site of sites) {
        if (site === best) continue;
        edge = Math.min(edge, ((site.x - x) ** 2 + (site.z - z) ** 2 - bd) / (2 * Math.hypot(site.x - best.x, site.z - best.z)));
      }
      const err = Math.abs(edge - ref.edge);
      maxEdgeErr = Math.max(maxEdgeErr, err);
      if (err > 1e-6) edgeBad++;
    }
  }
  check('the ground shader\'s 3x3 field search finds the same field (and border distance) as paperFields.sample\'s 5x5',
    owner === 0 && edgeBad === 0, `${n} samples, ${owner} owner mismatches, ${edgeBad} border mismatches, max err ${maxEdgeErr.toExponential(1)}`);

  // the scenery's field borders (hedgerows, drystone walls) lie on the borders the ground draws
  const borders = fieldBorders(fields, -500, -400, 600, 700);
  let off = 0, tested = 0;
  for (const b of borders) for (const t of [0.25, 0.5, 0.75]) {
    tested++;
    const smp = fields.sample(b.ax + (b.bx - b.ax) * t, b.az + (b.bz - b.az) * t);
    if (smp.edge > 0.05) off++;
  }
  check('field borders (hedgerows and walls) lie on the patchwork\'s borders', borders.length > 100 && off === 0, `${borders.length} borders, ${off}/${tested} samples off`);
}

// ------------------------------------------------------------------ the scenery layout (no WebGL: build: false plans only)
{
  const full = new PaperScene({ world, quality: { trees: 1, shadowMapSize: 0 }, build: false });
  const thin = new PaperScene({ world, quality: { trees: 0.3, shadowMapSize: 0 }, build: false });
  const same = full.obstacles.length === thin.obstacles.length && full.obstacles.every((v, i) => v === thin.obstacles[i]);
  check('collision obstacles are identical at every quality (only thinnable decor thins)', same && full.obstacles.length > 3000,
    `${full.obstacles.length / 3} obstacles at trees 1, ${thin.obstacles.length / 3} at 0.3`);

  let instances = 0, thinInstances = 0;
  for (const k of full.kinds.values()) instances += k.placements.length;
  for (const k of thin.kinds.values()) thinInstances += k.placements.length;
  check('scenery stays inside its instance budget (<= 12k at trees 1) and thins at low quality', instances <= 12000 && thinInstances < instances,
    `${instances} at trees 1, ${thinInstances} at 0.3`);
  check('scenery kinds stay inside the draw-call budget (<= 70 kinds, ~1-2 draws each)', full.kinds.size <= 70, `${full.kinds.size} kinds`);

  // nothing stands on the asphalt (the bunting spans the street on poles: its poles are what stand)
  const SPANS = new Set(['bunting', 'cloud', 'balloon', 'castle']);
  let onRoad = [];
  for (const k of full.kinds.values()) {
    if (SPANS.has(k.id) || k.spec.always) continue;
    for (const pl of k.placements) if (full.asphaltGap(pl.x, pl.z, 12) < 0.5) onRoad.push(`${k.id}@${Math.round(pl.s)}`);
  }
  check('no scenery piece stands on the asphalt', onRoad.length === 0, onRoad.slice(0, 6).join(', '));
  let obsOnRoad = 0;
  for (let i = 0; i < full.obstacles.length; i += 3) if (full.asphaltGap(full.obstacles[i], full.obstacles[i + 1], 12) < full.obstacles[i + 2]) obsOnRoad++;
  check('no collision obstacle reaches onto the asphalt', obsOnRoad === 0, `${obsOnRoad} obstacles`);
  const glow = full.glowSpots.length, flies = full.fireflySpots.length / 3;
  check('night dressing is planned: lantern glows and fireflies', glow > 50 && flies > 300 && flies < 4000, `${glow} glow spots, ${flies} fireflies`);

  // the time-of-day contract: callable before build, stored and applied later; dawn wears the dusk look
  let threw = null;
  try { full.setTimeOfDay('night'); full.setTimeOfDay('dawn'); full.setNight(true); } catch (e) { threw = e; }
  check('setTimeOfDay is safe before build and remembers the look', !threw && full.lookWanted === 'sunset', threw ? threw.message : full.lookWanted);
  check('every time of day maps to a look (dawn -> sunset)', lookFor('day') === 'day' && lookFor('sunset') === 'sunset' && lookFor('dawn') === 'sunset'
    && lookFor('night') === 'night' && ['day', 'sunset', 'night'].every((k) => LOOKS[k]));
  const again = new PaperScene({ world, quality: { trees: 1, shadowMapSize: 0 }, build: false });
  check('the scenery layout is deterministic', again.obstacles.length === full.obstacles.length && again.obstacles.every((v, i) => v === full.obstacles[i]));
}

// ------------------------------------------------------------------ wind, wake and petals (the shader's JS mirror)
{
  const { gustAt, GUST_SPEED, wakeWobble, wakeReach, heightWeight, uprightWeight, WakeTrail, WIND_LOOKS, WIND_KINDS, windDir,
    TRAIL_SPACING, WAKE_INNER, WAKE_RADIUS } = WIND;
  let lo = Infinity, hi = -Infinity, travels = true;
  const dx = 0.8, dz = 0.6;
  for (let x = -400; x <= 400; x += 37) for (let z = -400; z <= 400; z += 41) for (const t of [0, 3.3, 17]) {
    const g = gustAt(x, z, t, dx, dz);
    lo = Math.min(lo, g); hi = Math.max(hi, g);
    // the same gust is found GUST_SPEED * 2 s further downwind 2 s later
    if (Math.abs(gustAt(x + dx * GUST_SPEED * 2, z + dz * GUST_SPEED * 2, t + 2, dx, dz) - g) > 1e-6) travels = false;
  }
  check('gusts stay bounded (0.1..1) and vary across the vale', lo >= 0.1 && hi <= 1 && hi - lo > 0.5, `${lo.toFixed(2)}..${hi.toFixed(2)}`);
  check('gust waves travel downwind', travels && GUST_SPEED > 10 && GUST_SPEED < 80, `${GUST_SPEED.toFixed(1)} m/s`);

  let decays = Math.abs(wakeWobble(0) - 1) < 1e-9, crosses = false;
  for (let a = 0.02; a < 3; a += 0.02) { if (wakeWobble(a) < 0) crosses = true; if (a > 1.5 && Math.abs(wakeWobble(a)) > 0.04) decays = false; }
  check('the wake is a damped spring: full at once, springs back past rest, settles within ~1.5 s', decays && crosses);
  check('the wake reaches only nearby pieces and scales with speed', wakeReach(WAKE_INNER - 1, 30) === 1 && wakeReach(WAKE_RADIUS + 0.1, 60) === 0
    && wakeReach(8, 30) < wakeReach(6, 30) && wakeReach(6, 0) === 0 && wakeReach(6, 10) < wakeReach(6, 30) && wakeReach(1, 300) === 1.5);
  check('sway grows toward the top of a piece and folded (flat) pieces stay still', heightWeight(0, 5) === 0 && heightWeight(5, 5) === 1
    && heightWeight(2.5, 5) === 0.25 && uprightWeight(1) === 1 && uprightWeight(0) === 0 && uprightWeight(0.5) === 0);

  const trail = new WakeTrail(8), pts0 = trail.points.slice();
  for (let f = 0; f < 120; f++) trail.update(1 / 60, f * 0.5, 0, 30);
  const P = trail.points;
  let ordered = true;
  for (let k = 1; k < 8; k++) if (!(P[k].z > P[k - 1].z && Math.abs(P[k].z - P[k - 1].z - TRAIL_SPACING) < 0.02 && P[k].x < P[k - 1].x)) ordered = false;
  check('the wake trail keeps the car\'s last points newest first, TRAIL_SPACING apart, in fixed storage',
    ordered && P.length === 8 && P.every((p) => pts0.includes(p)) && P[0].w === 30, P.map((p) => p.z.toFixed(2)).join(' '));
  trail.setActive(3);
  for (let f = 0; f < 30; f++) trail.update(1 / 60, 100, 0, 20);
  check('a shorter trail (Low quality) parks the unused points far away', P.slice(3).every((p) => p.x > 1e5 && p.z >= 99) && P[0].x === 100);
  trail.clear();
  check('clearing the trail (teleport) forgets the car', P.every((p) => p.x > 1e5));

  check('the breeze is calmer at night than at dusk, and at dusk than by day', WIND_LOOKS.night.strength < WIND_LOOKS.sunset.strength
    && WIND_LOOKS.sunset.strength < WIND_LOOKS.day.strength && WIND_LOOKS.night.gust < WIND_LOOKS.day.gust);
  let maxTurn = 0;
  const d0 = windDir(0);
  for (let t = 0; t < 2000; t += 7) { const d = windDir(t); maxTurn = Math.max(maxTurn, Math.acos(Math.min(1, d.x * d0.x + d.z * d0.z))); if (Math.abs(Math.hypot(d.x, d.z) - 1) > 1e-9) maxTurn = 99; }
  check('the wind veers slowly, within ~40 degrees of its heading', maxTurn > 0.2 && maxTurn < 1.25, `${(maxTurn * 180 / Math.PI).toFixed(0)} deg`);

  const scene = new PaperScene({ world, quality: { trees: 1, effects: 1, shadowMapSize: 0 }, build: false });
  const unknown = Object.keys(WIND_KINDS).filter((id) => !scene.kinds.has(id));
  const rigid = ['cottageBrick', 'church', 'barn', 'silo', 'wall', 'rockA', 'rockB', 'sheep', 'haystack', 'fence', 'castle', 'well', 'bale'].filter((id) => WIND_KINDS[id]);
  const soft = ['bushSage', 'flowers', 'tuft', 'hedgerow', 'bunting', 'lamp', 'treeSage', 'pineOlive', 'reeds', 'lavender'].filter((id) => !(WIND_KINDS[id]?.wake > 0 || WIND_KINDS[id]?.sway > 0));
  check('soft pieces bend in the wind and wake; buildings, walls, rocks and sheep do not', !unknown.length && !rigid.length && !soft.length,
    [...unknown, ...rigid, ...soft].join(', '));
  const low = new PaperScene({ world, quality: { trees: 0.35, effects: 0.45, shadowMapSize: 0 }, build: false });
  const medium = new PaperScene({ world, quality: { trees: 0.65, effects: 0.75, shadowMapSize: 1024 }, build: false });
  check('Medium and Low move for less (sway only: no card flutter or wake), fewer petals (none on Low)', low.windLow && medium.windLow
    && !scene.windLow && low.trail.n === 3 && scene.trail.n === 8 && low.petalCount() === 0
    && medium.petalCount() < scene.petalCount() && scene.petalCount() <= 90, `${low.petalCount()} / ${medium.petalCount()} / ${scene.petalCount()} petals`);
  check('lower quality draws decor, folded pieces and shadow casters less far', low.drawScale < medium.drawScale && medium.drawScale < scene.drawScale
    && low.foldNear < medium.foldNear && medium.foldNear < scene.foldNear && medium.shadowNear < scene.shadowNear);

  check('petals are a light accent: none when slow or at night, rising with speed, fewer at dusk',
    petalLevel(PETAL_LOOKS.day, 0) === 0 && petalLevel(PETAL_LOOKS.day, 12) === 0 && petalLevel(PETAL_LOOKS.day, 35) === 1
    && petalLevel(PETAL_LOOKS.day, 28) > petalLevel(PETAL_LOOKS.day, 20)
    && petalLevel(PETAL_LOOKS.night, 40) === 0 && petalLevel(PETAL_LOOKS.sunset, 40) < petalLevel(PETAL_LOOKS.day, 40));
}

// ------------------------------------------------------------------ the paper sky and light looks
{
  const dawn = resolveAtmospherePreset('dawn', 'paper'), dusk = resolveAtmospherePreset('sunset', 'paper');
  check('paper dawn wears the dusk light preset', JSON.stringify(dawn) === JSON.stringify(dusk));
  check('paperLookKey maps day, sunset, dawn and night', paperLookKey('day') === 'day' && paperLookKey('sunset') === 'sunset'
    && paperLookKey('dawn') === 'sunset' && paperLookKey('night') === 'night' && paperLookKey('bogus') === 'day');
  let outOfRange = 0, tried = 0;
  for (const name of ['day', 'sunset', 'night']) {
    const preset = resolveAtmospherePreset(name, 'paper');
    for (const exposure of [preset.exposure, 0.2, 1, 2.5]) for (const hex of [preset.fogColor, 0xffffff, 0x000000, 0xff0000, 0x00ffff]) {
      tried++;
      const c = displayFogColor({ r: ((hex >> 16) & 255) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255 }, exposure);
      if (![c.r, c.g, c.b].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) outOfRange++;
    }
  }
  check('displayFogColor keeps every channel within 0..1', outOfRange === 0, `${outOfRange}/${tried} out of range`);
}

// ------------------------------------------------------------------ the lap
check('one closed lap of about 2.5 km (2.4-2.6 km)', road.closed && road.length > 2400 && road.length < 2600, `${Math.round(road.length)} m`);
const closure = Math.hypot(road.px[0] - road.px[road.count - 1], road.pz[0] - road.pz[road.count - 1]);
check('the lap closes on itself', closure < 2.5, `${closure.toFixed(2)} m gap`);
check('loop route with checkpoints', world.routes.loop.checkpoints.length >= 6 && world.routes.loop.closed, `${world.routes.loop.checkpoints.length}`);

let low = Infinity;
let high = -Infinity;
let maxGrade = 0;
let tightest = Infinity;
let tightestS = 0;
for (let i = 0; i < road.count; i++) {
  low = Math.min(low, road.py[i]);
  high = Math.max(high, road.py[i]);
  maxGrade = Math.max(maxGrade, Math.abs(road.grade[i]));
  const radius = 1 / Math.max(1e-6, Math.abs(road.curvature[i]));
  if (radius < tightest) { tightest = radius; tightestS = i * road.spacing; }
}
check('max grade under 9 %', maxGrade < 0.09, `${(maxGrade * 100).toFixed(1)} %`);
check('tightest corner radius at least 24 m', tightest >= 24, `${tightest.toFixed(1)} m at ${Math.round(tightestS)} m`);
check('rolling, not mountainous: 20-50 m of relief', high - low > 20 && high - low < 50, `${(high - low).toFixed(1)} m, ${low.toFixed(0)}-${high.toFixed(0)} m`);
const authored = PAPER_PROGRAM.reduce((sum, seg) => sum + (seg.line || Math.abs(seg.sweep) * Math.PI / 180 * seg.arc), 0);
check('the authored program accounts for most of the lap (closing S-bend is short)', authored < road.length && road.length - authored < 250,
  `${Math.round(authored)} m authored, ${Math.round(road.length - authored)} m closing`);

// No self-crossing: parts of the lap more than 120 m apart along the road stay more than 40 m apart on the ground.
let closest = Infinity;
let closestAt = null;
const stride = 2;
for (let i = 0; i < road.count; i += stride) {
  for (let j = i + stride; j < road.count; j += stride) {
    const gap = Math.min(j - i, road.count - (j - i)) * road.spacing;
    if (gap < 120) continue;
    const d = Math.hypot(road.px[i] - road.px[j], road.pz[i] - road.pz[j]);
    if (d < closest) { closest = d; closestAt = [i, j]; }
  }
}
check('no two separate parts of the road come within 40 m (no self-crossing)', closest > 40,
  `closest ${closest.toFixed(1)} m between ${Math.round(closestAt[0] * road.spacing)} m and ${Math.round(closestAt[1] * road.spacing)} m`);

// ------------------------------------------------------------------ start / finish
const startGap = Math.hypot(road.px[0] - PAPER_START.x, road.pz[0] - PAPER_START.z);
const f0 = road.frameAt(0, {});
const headingDeg = ((Math.atan2(f0.tz, f0.tx) * 180) / Math.PI + 360) % 360;
const headingErr = Math.abs(((headingDeg - PAPER_START.heading + 540) % 360) - 180);
check('start/finish sits on PAPER_START', startGap < 1 && Math.abs(road.py[0] - PAPER_START.height) < 1.5,
  `${startGap.toFixed(2)} m off, height ${road.py[0].toFixed(1)} vs ${PAPER_START.height}`);
check('start/finish faces PAPER_START.heading (north, -Z)', headingErr < 3 && world.routes.loop.direction === 1, `${headingDeg.toFixed(1)} deg`);

// ------------------------------------------------------------------ terrain
const grid = world.grid;
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (let i = 0; i < road.count; i++) {
  minX = Math.min(minX, road.px[i]); maxX = Math.max(maxX, road.px[i]);
  minZ = Math.min(minZ, road.pz[i]); maxZ = Math.max(maxZ, road.pz[i]);
}
check('the lap sits inside the terrain grid with margin', minX > -grid.half + 60 && maxX < grid.half - 60 && minZ > -grid.half + 60 && maxZ < grid.half - 60,
  `x ${minX.toFixed(0)}..${maxX.toFixed(0)}, z ${minZ.toFixed(0)}..${maxZ.toFixed(0)} of +/-${grid.half}`);
let finite = true;
let gMin = Infinity;
let gMax = -Infinity;
for (let i = 0; i < grid.heights.length; i++) {
  const h = grid.heights[i];
  if (!Number.isFinite(h)) finite = false;
  gMin = Math.min(gMin, h); gMax = Math.max(gMax, h);
}
check('terrain heights are finite and gentle (0-80 m)', finite && gMin > 0 && gMax < 80 && Math.abs(gMin - grid.minHeight) < 1e-3 && Math.abs(gMax - grid.maxHeight) < 1e-3,
  `${gMin.toFixed(1)}..${gMax.toFixed(1)} m`);
check('the road stays inside the terrain height range', low >= gMin - 0.5 && high <= gMax + 0.5, `road ${low.toFixed(1)}..${high.toFixed(1)}`);

const ground = {};
let offAsphalt = 0;
let maxGap = 0;
let poke = 0;
for (let i = 0; i < road.count; i += 2) {
  world.sampleGround(road.px[i], road.pz[i], ground);
  if (ground.surface !== SURFACE.ASPHALT) offAsphalt++;
  maxGap = Math.max(maxGap, Math.abs(ground.y - road.py[i]));
  for (const lateral of [-0.8, 0, 0.8]) {
    const x = road.px[i] + road.rx[i] * road.halfWidth[i] * lateral;
    const z = road.pz[i] + road.rz[i] * road.halfWidth[i] * lateral;
    world.sampleGround(x, z, ground);
    if (grid.heightAt(x, z) > ground.y + 0.25) poke++;
  }
}
check('the centreline is asphalt all the way round', offAsphalt === 0, `${offAsphalt} samples off`);
check('ground under the centreline matches the road profile', maxGap < 0.35, `max gap ${maxGap.toFixed(2)} m`);
check('terrain stays below the asphalt across the lane', poke === 0, `${poke} points`);

// Beside the road the meadow blends into the road profile: no cliffs at the verge.
let vergeStep = 0;
for (let i = 0; i < road.count; i += 4) {
  for (const side of [-1, 1]) {
    const off = road.halfWidth[i] + 8;
    const h = grid.heightAt(road.px[i] + road.rx[i] * off * side, road.pz[i] + road.rz[i] * off * side);
    vergeStep = Math.max(vergeStep, Math.abs(h - road.py[i]));
  }
}
check('the meadow 8 m past the edge stays within 4 m of the road', vergeStep < 4, `max ${vergeStep.toFixed(2)} m`);

// ------------------------------------------------------------------ landmarks
function clearance(p) {
  let d = Infinity;
  for (let i = 0; i < road.count; i++) d = Math.min(d, Math.hypot(road.px[i] - p.x, road.pz[i] - p.z));
  return d;
}
const { windmill, pond } = world.paper;
const windmillClear = clearance(windmill);
const pondClear = clearance(pond);
check('the windmill stands at least 20 m off the road', windmillClear >= 20, `${windmillClear.toFixed(1)} m`);
check('the pond lies at least 20 m off the road', pondClear >= 20, `${pondClear.toFixed(1)} m`);
check('landmarks sit inside the grid', [windmill, pond].every((p) => Math.abs(p.x) < grid.half - 30 && Math.abs(p.z) < grid.half - 30));
const marks = world.paper.marks;
check('segment marks cover the lap in order', Math.abs(marks.length - road.length) < 1e-6
  && PAPER_PROGRAM.every((seg, k) => marks[seg.id] > marks[`${seg.id}.from`] && (k === 0 || marks[`${seg.id}.from`] >= marks[PAPER_PROGRAM[k - 1].id] - 1e-6))
  && marks[PAPER_PROGRAM[PAPER_PROGRAM.length - 1].id] < road.length);
check('sector labels exported', world.labels.length === 6 && world.getMapData().labels.length === 6, `${world.labels.length}`);
check('no obstacles on a paper road', world.staticObstacles.length === 0);

// ------------------------------------------------------------------ modes
const modes = modesForWorld(world);
const labelOf = (id) => modes.find((m) => m.id === id)?.label;
check('sprint, circuit, drift and roam are offered', ['sprint', 'circuit', 'drift', 'roam'].every((id) => modes.some((m) => m.id === id)),
  modes.map((m) => m.id).join(','));
check('the modes carry the Paper Vale labels', labelOf('sprint') === 'Storybook Sprint' && labelOf('circuit') === 'Two-Page Circuit'
  && labelOf('drift') === 'Pop-up Drift Attack' && labelOf('roam') === 'Free Unfold');
check('every offered mode runs on a route the world has', modes.every((m) => Boolean(world.routes[m.route])));

// ------------------------------------------------------------------ race sessions and server gates
const pose = () => ({ position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } });
for (const [modeId, laps] of [['sprint', 1], ['circuit', 2]]) {
  const mode = modes.find((m) => m.id === modeId);
  let session = null;
  let error = '';
  try { session = new RaceSession({ world, mode }); } catch (e) { error = e.message; }
  check(`${modeId}: a race session builds with ${laps} lap(s)`, Boolean(session) && session.kind === 'laps' && session.totalLaps === laps && session.cpCount >= 6,
    error || `${session.cpCount} checkpoints`);
  if (!session) continue;
  // Same computation as server/scripts/route-gates.mjs.
  const gates = [];
  for (let i = 0; i <= session.cpCount; i += 1) {
    let s = session.route.startS + session.dir * session._gateD(i);
    if (session.closed) s = ((s % session.L) + session.L) % session.L;
    const f = road.frameAt(s, {});
    gates.push([f.x, f.y, f.z]);
  }
  const stored = ROUTE_GATES[trackKey('paper', modeId)];
  let worst = Infinity;
  if (stored && stored.gates.length === gates.length) {
    worst = 0;
    for (let i = 0; i < gates.length; i++) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(gates[i][k] - stored.gates[i][k]));
  }
  check(`${modeId}: gates match server/src/routeGates.js within 0.2 m`, Boolean(stored) && stored.laps === laps && worst <= 0.2,
    stored ? `${gates.length} vs ${stored.gates.length} gates, worst ${worst.toFixed(3)} m` : 'missing');
  const start = session.getStartPose(pose());
  check(`${modeId}: the start pose is on the road behind the line`, Math.hypot(start.position.x - road.px[0], start.position.z - road.pz[0]) < 60);
}

// ------------------------------------------------------------------ career data
check('PaperRazzi requires level 3 and 350 CR', MAP_UNLOCKS.paper?.level === 3 && MAP_UNLOCKS.paper?.cost === 350, JSON.stringify(MAP_UNLOCKS.paper));
for (const modeId of ['sprint', 'circuit']) {
  const t = TRACK_MEDAL_TARGETS[trackKey('paper', modeId)];
  check(`${modeId}: time medals ordered bronze > silver > gold > author`, t?.kind === 'time'
    && MEDAL_TIERS.every((tier, k) => Number.isFinite(t[tier]) && (k === 0 || t[tier] < t[MEDAL_TIERS[k - 1]])),
    t ? MEDAL_TIERS.map((tier) => t[tier]).join(' > ') : 'missing');
}
const drift = TRACK_MEDAL_TARGETS[trackKey('paper', 'drift')];
check('drift: score medals ordered and shared with the other maps', drift === MEDAL_TARGETS.drift
  && MEDAL_TIERS.every((tier, k) => k === 0 || drift[tier] > drift[MEDAL_TIERS[k - 1]]));
check('only offered events carry medals', Object.keys(TRACK_MEDAL_TARGETS).filter((key) => key.startsWith('paper.'))
  .every((key) => modes.some((m) => trackKey('paper', m.id) === key)));

const rivals = RIVALS.filter((r) => r.mapId === 'paper');
check('three paper rivals, all pap-*', rivals.length === 3 && rivals.every((r) => r.id.startsWith('pap-'))
  && RIVALS.filter((r) => r.id.startsWith('pap-')).length === 3, rivals.map((r) => r.id).join(','));
check('one rookie, one challenger and one boss', ['rookie', 'challenger', 'boss'].every((tier) => rivals.filter((r) => r.tier === tier).length === 1)
  && rivals.every((r) => Boolean(RIVAL_TIERS[r.tier])));
check('every paper rival races a timed event with medals', rivals.every((r) => {
  const mode = modes.find((m) => m.id === r.modeId);
  return mode && mode.laps > 0 && TRACK_MEDAL_TARGETS[trackKey('paper', r.modeId)]?.kind === 'time';
}), rivals.map((r) => r.modeId).join(','));
check('every paper rival has a name, bio and a real paint', rivals.every((r) => r.name && r.bio && PAINT_OPTIONS.some((p) => p.id === r.paint)));

// ------------------------------------------------------------------ determinism
const again = await buildPaperWorld();
const twin = again.roads[0];
let roadSame = twin.count === road.count && twin.length === road.length;
for (let i = 0; roadSame && i < road.count; i++) {
  roadSame = twin.px[i] === road.px[i] && twin.py[i] === road.py[i] && twin.pz[i] === road.pz[i];
}
let gridSame = again.grid.heights.length === grid.heights.length;
for (let i = 0; gridSame && i < grid.heights.length; i++) gridSame = again.grid.heights[i] === grid.heights[i];
check('two builds give identical road samples', roadSame);
check('two builds give identical terrain', gridSame);
check('two builds place the landmarks identically', again.paper.windmill.x === windmill.x && again.paper.windmill.z === windmill.z
  && again.paper.pond.x === pond.x && again.paper.pond.z === pond.z);

// ------------------------------------------------------------------ a car on the road
const DT = CONFIG.physics.fixedDt;
const HOLD = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, shift: 0 };
const settle = new Vehicle({ world });
const spawn = world.getSpawn('loop', world.routes.loop.startS);
settle.teleport(spawn);
let rest;
for (let i = 0; i < Math.round(2 / DT); i++) rest = settle.step(DT, HOLD);
check('a car at the start settles on four wheels', rest.wheelsOnGround === 4 && Math.abs(settle.position.y - spawn.position.y) < 0.6,
  `y ${settle.position.y.toFixed(2)} vs road ${spawn.position.y.toFixed(2)}`);

/**
 * Scripted centreline driver (tests/autopilot.js in Node): pure pursuit on the centreline with a speed limit from the
 * sharpest curvature ahead. `lateralAccel` sets how hard it corners, `targetSpeed` caps the straights.
 * Times the lap with a real RaceSession from the start pose, at 60 Hz with game-default assists.
 */
function driveLap(modeId, { lateralAccel, targetSpeed = 45 }) {
  const mode = modes.find((m) => m.id === modeId);
  const session = new RaceSession({ world, mode });
  const car = new Vehicle({ world });
  car.setAssists({ driftAssist: true, abs: true, transmission: 'auto' });
  let state = car.teleport(session.getStartPose(pose()));
  const route = world.routes[mode.route];
  const loc = {};
  const ahead = {};
  const probe = {};
  const input = { ...HOLD };
  let offEdge = 0;
  let minUp = 1;
  let airborne = 0;
  let maxAir = 0;
  for (let frame = 0; frame < 60 * 600; frame++) {
    world.locate(state.position.x, state.position.z, loc, route.roadId, state.position.y);
    const f = road.frameAt(loc.s + route.direction * (7 + state.speed * 0.45), ahead);
    const dx = f.x - state.position.x;
    const dz = f.z - state.position.z;
    const lx = dx * state.right.x + dz * state.right.z;
    const lz = dx * state.forward.x + dz * state.forward.z;
    let curvature = 0;
    for (let k = 5; k <= 25 + state.speed * 1.6; k += 5) {
      curvature = Math.max(curvature, Math.abs(road.frameAt(loc.s + route.direction * k, probe).curvature));
    }
    const vmax = Math.min(targetSpeed, Math.sqrt(lateralAccel / Math.max(curvature, 1e-4)));
    input.steer = Math.max(-1, Math.min(1, (2.4 * lx) / Math.max(2, lz)));
    input.throttle = state.speed < vmax ? 1 : 0;
    input.brake = state.speed > vmax + 1.5 ? Math.min(1, (state.speed - vmax) / 5) : 0;
    state = car.step(1 / 60, input);
    if (loc.roadId < 0 || Math.abs(loc.lateral) > loc.halfWidth) offEdge++;
    minUp = Math.min(minUp, state.up.y);
    airborne = state.wheelsOnGround === 0 ? airborne + 1 / 60 : 0;
    maxAir = Math.max(maxAir, airborne);
    for (const event of session.update(1 / 60, state)) {
      if (event.type === 'finish') return { time: event.result.time, offEdge, minUp, maxAir };
    }
  }
  return { time: NaN, offEdge, minUp, maxAir };
}

const fmt = (r) => `${r.time.toFixed(1)} s, ${r.offEdge} frames past the edge, min up ${r.minUp.toFixed(2)}, air ${r.maxAir.toFixed(2)} s`;
const sprintMedals = TRACK_MEDAL_TARGETS[trackKey('paper', 'sprint')];
const circuitMedals = TRACK_MEDAL_TARGETS[trackKey('paper', 'circuit')];
const clean = driveLap('sprint', { lateralAccel: 9 });
check('the centreline driver laps the sprint cleanly (on the road, upright, grounded)', Number.isFinite(clean.time) && clean.offEdge === 0
  && clean.minUp > 0.95 && clean.maxAir < 0.4, fmt(clean));
check('sprint Gold sits within 10 % of the driver\'s fast clean lap', Math.abs(sprintMedals.gold / clean.time - 1) < 0.1,
  `gold ${sprintMedals.gold} s vs ${clean.time.toFixed(1)} s`);
const limit = driveLap('sprint', { lateralAccel: 10 });
check('sprint Author is quicker than the driver at the limit', Number.isFinite(limit.time) && sprintMedals.author < limit.time && limit.time < sprintMedals.gold,
  `author ${sprintMedals.author} s < ${limit.time.toFixed(1)} s < gold ${sprintMedals.gold} s`);
check('the server\'s plausibility floor (author x 0.85) stays well under the driver at the limit', sprintMedals.author * 0.85 < limit.time * 0.9,
  `${(sprintMedals.author * 0.85).toFixed(1)} s floor`);
const circuit = driveLap('circuit', { lateralAccel: 9 });
check('circuit Gold sits within 10 % of the driver\'s fast clean two laps', Number.isFinite(circuit.time) && circuit.offEdge === 0
  && Math.abs(circuitMedals.gold / circuit.time - 1) < 0.1, `gold ${circuitMedals.gold} s vs ${fmt(circuit)}`);

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
