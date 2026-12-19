// Bloodmoon Crimson: `node tests/pixel.test.mjs` (exit code 1 on failure).
// The code-authored 2.8 km pixel-realm lap closes on itself at PIXEL_START, keeps gentle grades and a drivable castle
// hairpin, never crosses itself, keeps its landmarks and collision obstacles off the road, registers its events,
// gates, medals, unlock and rivals, builds the same way every time, and its palettes and Oklab snap (PixelPass's JS
// mirror) behave. A scripted centreline driver (as in tests/paper.test.mjs) laps it and checks the medal times.
import { readFile } from 'node:fs/promises';
import { PerspectiveCamera, ShaderLib } from 'three';
import { World } from '../src/world/World.js';
import { MAPS } from '../src/world/maps.js';
import { PIXEL_START } from '../src/world/Pixel.js';
import { Vehicle } from '../src/vehicle/Vehicle.js';
import { CONFIG, PAINT_OPTIONS, modesForWorld } from '../src/config.js';
import { RaceSession } from '../src/game/RaceSession.js';
import { TRACK_MEDAL_TARGETS, MEDAL_TARGETS, MEDAL_TIERS, MAP_UNLOCKS, RIVALS, RIVAL_TIERS } from '../src/meta/catalog.js';
import { trackKey } from '../src/meta/trackKey.js';
import { ROUTE_GATES } from '../server/src/routeGates.js';
import { resolveAtmospherePreset } from '../src/render/Atmosphere.js';
import { PIXEL_PALETTES, PIXEL_RAMPS, PALETTE_MAX, hexToOklab, nearestEntry, paletteFor } from '../src/render/pixel/palettes.js';
import { buildPaletteLut, pixelScale, PixelPass } from '../src/render/pixel/PixelPass.js';
import { PixelScene } from '../src/render/PixelScene.js';

let failures = 0;
let passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? `  (${detail})` : ''}`);
}

async function buildPixelWorld() {
  const world = new World(MAPS.pixel.config);
  await world.build();
  return world;
}

// ------------------------------------------------------------------ registration and build
const map = MAPS.pixel;
check('pixel is registered as a playable map named Bloodmoon Crimson, with the look switch', Boolean(map) && map.id === 'pixel'
  && map.label === 'Bloodmoon Crimson' && map.looks === true && map.routes.includes('loop') && map.assets === null);
const preview = await readFile(new URL(map.preview));
check('map select uses a full-HD lossless Bloodmoon Crimson still', preview.toString('hex', 0, 8) === '89504e470d0a1a0a'
  && preview.readUInt32BE(16) >= 1920 && preview.readUInt32BE(20) >= 1080);
const world = await buildPixelWorld();
const road = world.roads[0];
check('the world builds with one road, a loop route and world.pixel', world.built === true && world.roads.length === 1
  && Boolean(world.routes.loop) && Boolean(world.pixel), `${world.roads.length} road(s)`);

// ------------------------------------------------------------------ the lap
check('one closed lap, 2.6-3.0 km', road.closed && road.length > 2600 && road.length < 3000, `${Math.round(road.length)} m`);
check('the lap starts at PIXEL_START', Math.hypot(road.px[0] - PIXEL_START.x, road.pz[0] - PIXEL_START.z) < 3);
let maxGrade = 0;
let tightest = Infinity;
for (let i = 0; i < road.count; i++) {
  maxGrade = Math.max(maxGrade, Math.abs(road.grade[i]));
  tightest = Math.min(tightest, 1 / Math.max(1e-6, Math.abs(road.curvature[i])));
}
check('grades stay gentle (under 9 %)', maxGrade < 0.09, `${(maxGrade * 100).toFixed(1)} %`);
check('the castle hairpin is tight but drivable (radius 18-35 m)', tightest > 18 && tightest < 35, `${tightest.toFixed(1)} m`);
let closest = Infinity;
for (let i = 0; i < road.count; i += 2) {
  for (let j = i + 2; j < road.count; j += 2) {
    const ds = Math.min(Math.abs(j - i), road.count - Math.abs(j - i)) * road.spacing;
    if (ds < 150) continue;
    closest = Math.min(closest, Math.hypot(road.px[i] - road.px[j], road.pz[i] - road.pz[j]));
  }
}
check('the lap never comes back within 40 m of itself', closest > 40, `${closest.toFixed(1)} m`);
let worstStep = 0;
for (let i = 0; i < road.count; i += 3) {
  const f = road.frameAt(i * road.spacing, {});
  for (const lateral of [-30, 30]) {
    const x = f.x + f.rx * lateral, z = f.z + f.rz * lateral;
    worstStep = Math.max(worstStep, Math.abs(world.grid.heightAt(x, z) - road.py[i]));
  }
}
check('the ground 30 m either side stays within 12 m of the road', worstStep < 12, `${worstStep.toFixed(1)} m`);

// ------------------------------------------------------------------ landmarks and scenery
const at = {};
const asphaltGap = (x, z) => (road.locate(x, z, at) ? at.distance - at.halfWidth : Infinity);
const { castle, falls, pond } = world.pixel;
check('the castle, falls and pond sit well off the road', asphaltGap(castle.x, castle.z) > 60 && asphaltGap(falls.x, falls.z) > 45
  && asphaltGap(pond.x, pond.z) > 14, [castle, falls, pond].map((p) => asphaltGap(p.x, p.z).toFixed(0)).join(' / '));

const scene = new PixelScene({ world, quality: { trees: 1, shadowMapSize: 0 } });
const thin = new PixelScene({ world, quality: { trees: 0.3, shadowMapSize: 0 } });
// Exercise the installed Three.js chunk so a renamed spotlight call cannot silently drop the limit.
const shader = { ...ShaderLib.toon };
scene.group.getObjectByName('pixel:blocks').material.onBeforeCompile(shader);
check('toon scenery softens spotlights before applying the surface colour',
  /getSpotLightInfo\([^;]+;\s*directLight\.color \/=/.test(shader.fragmentShader));
const obstacles = scene.obstacles;
let reaching = 0;
for (let i = 0; i < obstacles.length; i += 3) if (asphaltGap(obstacles[i], obstacles[i + 1]) < obstacles[i + 2] + 0.5) reaching++;
check('collision obstacles exist and none reaches onto the road', obstacles.length / 3 > 300 && reaching === 0, `${obstacles.length / 3} obstacles, ${reaching} reaching`);
check('collision obstacles are identical at every quality', thin.obstacles.length === obstacles.length && thin.obstacles.every((v, i) => v === obstacles[i]));
let instances = 0;
let draws = 0;
scene.group.traverse((node) => { if (node.isInstancedMesh) { instances += node.count; draws++; } });
// The set pieces (village market, pasture, castle gatehouse, brook, camp, stones) and the verge's grass raised the
// count; statics share one mesh per shape, so draws fell. Budget: about 8k instances, 45 draws.
check('the scenery stays inside its budget (<= 8k instances, <= 45 draws)', instances <= 8000 && draws <= 45, `${instances} instances, ${draws} draws`);
let threw = null;
try { for (const look of ['night', 'dawn', 'day', 'sunset']) scene.setTimeOfDay(look); scene.update(null, 1 / 60, false, null, null); } catch (e) { threw = e; }
check('setTimeOfDay and update run for every look', !threw, threw?.message);
scene.setTimeOfDay('night');
const nightGlow = scene.mushrooms[0].emissiveIntensity;
scene.setTimeOfDay('day');
check('fireflies and mushroom glow come out at night only', scene.fireflies.uniforms.uLevel.value === 0 && nightGlow > scene.mushrooms[0].emissiveIntensity);
scene.dispose();
thin.dispose();

// ------------------------------------------------------------------ looks and palettes
const looks = ['day', 'sunset', 'night'].map((name) => resolveAtmospherePreset(name, 'pixel'));
check('three distinct atmosphere looks; dawn shows as dusk', new Set(looks.map((p) => p.sun)).size === 3
  && JSON.stringify(resolveAtmospherePreset('dawn', 'pixel')) === JSON.stringify(looks[1]) && looks[2].moon === true && !looks[0].moon);
check('each look has its own palette, within the shader\'s array', ['day', 'sunset', 'night'].every((k) => PIXEL_PALETTES[k].length > 32
  && PIXEL_PALETTES[k].length <= PALETTE_MAX) && paletteFor('dawn') === PIXEL_PALETTES.sunset, Object.values(PIXEL_PALETTES).map((p) => p.length).join('/'));
const unordered = Object.entries(PIXEL_RAMPS).filter(([, ramp]) => ramp.some((hex, i) => i > 0 && hexToOklab(hex)[0] <= hexToOklab(ramp[i - 1])[0]));
check('every ramp runs dark to light', unordered.length === 0, unordered.map(([k]) => k).join(','));
const snapsToSelf = Object.values(PIXEL_PALETTES).every((palette) => palette.every((entry) => nearestEntry(entry.hex, palette).hex === entry.hex));
check('every palette colour snaps to itself (Oklab nearest)', snapsToSelf);
const red = nearestEntry(0xd01010, PIXEL_PALETTES.day).hex;
const green = nearestEntry(0x20c020, PIXEL_PALETTES.day).hex;
check('car paints keep their hue (red stays red, green stays green)', ((red >> 16) & 255) > 2 * ((red >> 8) & 255) && ((green >> 8) & 255) > ((green >> 16) & 255),
  `red -> #${red.toString(16)}, green -> #${green.toString(16)}`);
// Lamps as ACES leaves them (paler, darker than their emissive): a lit tail light, a window and a lantern, a headlight.
const lampsHold = Object.values(PIXEL_PALETTES).every((palette) => {
  const tail = nearestEntry(0xf11316, palette).hex;
  return ((tail >> 16) & 255) > 3 * ((tail >> 8) & 255) && PIXEL_RAMPS.lantern.includes(nearestEntry(0xd8bf55, palette).hex)
    && PIXEL_RAMPS.lantern.includes(nearestEntry(0xcb891c, palette).hex) && [16, 8, 0].every((s) => ((nearestEntry(0xf0f2f4, palette).hex >> s) & 255) >= 0xe0);
});
check('lamps keep their colour in every look (red tail, amber windows and lanterns, white headlights)', lampsHold);
check('one physical pixel per art pixel through 1080p on all presets',
  ['Low', 'Medium', 'High', 'Ultra'].every((tier) => pixelScale(1080, 1920, tier) === 1)
  && pixelScale(300) === 1 && pixelScale(1920, 1080) === 1);
check('native QHD on High and 4K on Ultra, integer fallback for larger or constrained buffers',
  pixelScale(1440) === 1 && pixelScale(2160) === 2 && pixelScale(2160, 3840, 'Ultra') === 1
  && pixelScale(1080, 1920, 'Low', true) === 2 && pixelScale(720, 1280, 'Low', true) === 1);
// Mirror a browser zoom or a dense display. Both the scene and palette targets must equal the drawing buffer.
const canvas = { width: 1, height: 1, style: {} };
const renderer = {
  domElement: canvas, info: { autoReset: true, reset() {} },
  getPixelRatio: () => 1,
  setDrawingBufferSize(w, h, ratio) { canvas.width = Math.floor(w * ratio); canvas.height = Math.floor(h * ratio); },
  getDrawingBufferSize: (size) => size.set(canvas.width, canvas.height),
  getRenderTarget: () => null, setRenderTarget() {}, render() {},
};
const pixelPass = new PixelPass(renderer);
const native = [1, 1.25, 1.5, 2, 3].every((dpr) => {
  pixelPass.resize(1920 / dpr, 1080 / dpr, dpr, 'High');
  pixelPass.render({ children: [] }, new PerspectiveCamera());
  return pixelPass.scale === 1 && canvas.width === 1920 && canvas.height === 1080
    && [pixelPass.target, pixelPass.art].every((t) => t.width === 1920 && t.height === 1080);
});
check('browser scaling and the art pass never multiply cell sizes', native);
pixelPass.resize(1919.5, 1079.5, 2, 'High');
check('an odd oversize viewport crops the partial pixel at the edge', pixelPass.scale === 2
  && canvas.width === 1920 && canvas.height === 1080 && canvas.style.width === '1920px' && canvas.style.height === '1080px');
pixelPass.dispose();
check('a map switch releases Bloodmoon Crimson canvas sizing', !canvas.style.width && !canvas.style.height && !canvas.style.imageRendering);
// PixelPass's 32^3 LUT lists 8 candidates per cell; the shader picks among them exactly, so the true nearest must be there.
let lutSeed = 7;
const lutMisses = Object.values(PIXEL_PALETTES).reduce((sum, palette) => {
  const lut = buildPaletteLut(palette, 32);
  const cell = (v) => Math.min(31, Math.floor((v / 255) * 32));
  for (let i = 0; i < 2048; i++) {
    lutSeed = (lutSeed * 1664525 + 1013904223) >>> 0;
    const hex = lutSeed >>> 8;
    const o = ((cell(hex & 255) * 32 + cell((hex >> 8) & 255)) * 32 + cell(hex >> 16)) * 8;
    if (!lut.subarray(o, o + 8).includes(palette.indexOf(nearestEntry(hex, palette)))) sum++;
  }
  return sum;
}, 0);
check('palette LUT keeps the Oklab nearest among its candidates', lutMisses <= 2, `${lutMisses} of 6144 random colours missed`);

// ------------------------------------------------------------------ events, gates and career
const modes = modesForWorld(world);
const pose = () => ({ position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } });
check('sprint, circuit, drift and roam are offered with realm names', ['sprint', 'circuit', 'drift', 'roam'].every((id) => modes.some((m) => m.id === id))
  && modes.find((m) => m.id === 'sprint').label === 'Quest Sprint');
for (const [modeId, laps] of [['sprint', 1], ['circuit', 2]]) {
  const mode = modes.find((m) => m.id === modeId);
  const session = new RaceSession({ world, mode });
  check(`${modeId}: a race session builds with ${laps} lap(s)`, session.kind === 'laps' && session.totalLaps === laps && session.cpCount >= 6, `${session.cpCount} checkpoints`);
  // Same computation as server/scripts/route-gates.mjs.
  const gates = [];
  for (let i = 0; i <= session.cpCount; i += 1) {
    let s = session.route.startS + session.dir * session._gateD(i);
    if (session.closed) s = ((s % session.L) + session.L) % session.L;
    const f = road.frameAt(s, {});
    gates.push([f.x, f.y, f.z]);
  }
  const stored = ROUTE_GATES[trackKey('pixel', modeId)];
  let worst = Infinity;
  if (stored && stored.gates.length === gates.length) {
    worst = 0;
    for (let i = 0; i < gates.length; i++) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(gates[i][k] - stored.gates[i][k]));
  }
  check(`${modeId}: gates match server/src/routeGates.js within 0.2 m`, Boolean(stored) && stored.laps === laps && worst <= 0.2,
    stored ? `worst ${worst.toFixed(3)} m` : 'missing');
}
check('Bloodmoon Crimson requires level 15 and 4300 CR', MAP_UNLOCKS.pixel?.level === 15 && MAP_UNLOCKS.pixel?.cost === 4300);
for (const modeId of ['sprint', 'circuit']) {
  const t = TRACK_MEDAL_TARGETS[trackKey('pixel', modeId)];
  check(`${modeId}: time medals ordered bronze > silver > gold > author`, t?.kind === 'time'
    && MEDAL_TIERS.every((tier, k) => Number.isFinite(t[tier]) && (k === 0 || t[tier] < t[MEDAL_TIERS[k - 1]])));
}
check('drift medals are the shared ones', TRACK_MEDAL_TARGETS[trackKey('pixel', 'drift')] === MEDAL_TARGETS.drift);
const rivals = RIVALS.filter((r) => r.mapId === 'pixel');
check('three pixel rivals: one rookie, one challenger, one boss', rivals.length === 3 && rivals.every((r) => r.id.startsWith('pix-') && RIVAL_TIERS[r.tier])
  && ['rookie', 'challenger', 'boss'].every((tier) => rivals.filter((r) => r.tier === tier).length === 1));
check('every pixel rival races a timed event in a real paint', rivals.every((r) => PAINT_OPTIONS.some((p) => p.id === r.paint)
  && TRACK_MEDAL_TARGETS[trackKey('pixel', r.modeId)]?.kind === 'time'));

// ------------------------------------------------------------------ determinism
const again = await buildPixelWorld();
let same = again.roads[0].count === road.count && again.grid.heights.length === world.grid.heights.length;
for (let i = 0; same && i < road.count; i++) same = again.roads[0].py[i] === road.py[i] && again.roads[0].px[i] === road.px[i];
for (let i = 0; same && i < world.grid.heights.length; i++) same = again.grid.heights[i] === world.grid.heights[i];
check('two builds give identical roads and terrain', same);

// ------------------------------------------------------------------ a car on the road
const DT = CONFIG.physics.fixedDt;
const HOLD = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, shift: 0 };
const settle = new Vehicle({ world });
const spawn = world.getSpawn('loop', world.routes.loop.startS);
settle.teleport(spawn);
let rest;
for (let i = 0; i < Math.round(2 / DT); i++) rest = settle.step(DT, HOLD);
check('a car at the start settles on four wheels', rest.wheelsOnGround === 4 && Math.abs(settle.position.y - spawn.position.y) < 0.6);

/** Scripted centreline driver (tests/paper.test.mjs): pure pursuit, speed limited by the sharpest curvature ahead. */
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
  for (let frame = 0; frame < 60 * 600; frame++) {
    world.locate(state.position.x, state.position.z, loc, route.roadId, state.position.y);
    const f = road.frameAt(loc.s + route.direction * (7 + state.speed * 0.45), ahead);
    const dx = f.x - state.position.x;
    const dz = f.z - state.position.z;
    const lx = dx * state.right.x + dz * state.right.z;
    const lz = dx * state.forward.x + dz * state.forward.z;
    let curvature = 0;
    for (let k = 5; k <= 25 + state.speed * 1.6; k += 5) curvature = Math.max(curvature, Math.abs(road.frameAt(loc.s + route.direction * k, probe).curvature));
    const vmax = Math.min(targetSpeed, Math.sqrt(lateralAccel / Math.max(curvature, 1e-4)));
    input.steer = Math.max(-1, Math.min(1, (2.4 * lx) / Math.max(2, lz)));
    input.throttle = state.speed < vmax ? 1 : 0;
    input.brake = state.speed > vmax + 1.5 ? Math.min(1, (state.speed - vmax) / 5) : 0;
    state = car.step(1 / 60, input);
    if (loc.roadId < 0 || Math.abs(loc.lateral) > loc.halfWidth) offEdge++;
    minUp = Math.min(minUp, state.up.y);
    for (const event of session.update(1 / 60, state)) if (event.type === 'finish') return { time: event.result.time, offEdge, minUp };
  }
  return { time: NaN, offEdge, minUp };
}

const fmt = (r) => `${r.time.toFixed(1)} s, ${r.offEdge} frames past the edge, min up ${r.minUp.toFixed(2)}`;
const sprintMedals = TRACK_MEDAL_TARGETS[trackKey('pixel', 'sprint')];
const circuitMedals = TRACK_MEDAL_TARGETS[trackKey('pixel', 'circuit')];
const clean = driveLap('sprint', { lateralAccel: 9 });
check('the centreline driver laps the sprint cleanly', Number.isFinite(clean.time) && clean.offEdge === 0 && clean.minUp > 0.95, fmt(clean));
check('sprint Gold sits within 10 % of the driver\'s fast clean lap', Math.abs(sprintMedals.gold / clean.time - 1) < 0.1,
  `gold ${sprintMedals.gold} s vs ${clean.time.toFixed(1)} s`);
const limit = driveLap('sprint', { lateralAccel: 10 });
check('sprint Author is quicker than the driver at the limit', sprintMedals.author < limit.time && limit.time < sprintMedals.gold,
  `author ${sprintMedals.author} s < ${limit.time.toFixed(1)} s < gold ${sprintMedals.gold} s`);
const circuit = driveLap('circuit', { lateralAccel: 9 });
check('circuit Gold sits within 10 % of the driver\'s two clean laps', Number.isFinite(circuit.time) && circuit.offEdge === 0
  && Math.abs(circuitMedals.gold / circuit.time - 1) < 0.1, `gold ${circuitMedals.gold} s vs ${fmt(circuit)}`);

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
