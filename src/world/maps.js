// The playable maps. 'alpine' is generated entirely in code; 'mussoorie' is authored in Blender
// (tools/blender/mussoorie) and exported to src/assets/maps/mussoorie.
import { WORLD } from './worldConfig.js';

/**
 * World config for an authored map: the procedural defaults with the parts the map replaces.
 * Roads, terrain and the plaza come from the map data; these numbers only shape carving,
 * erosion, scenery and shading.
 */
const MUSSOORIE_WORLD = Object.freeze({
  ...WORLD,
  seed: 1827,
  map: 'mussoorie',
  mountain: Object.freeze({
    ...WORLD.mountain,
    valleyFloor: 0,
    waterLevel: 30,
    // Mussoorie sits at about 2,000 m: no snow cap, forest up to the top of Lal Tibba.
    snowLine: 100000,
    treeLine: 100000,
    lake: null,
    // Grass on the steep banks between the Nag Tibba switchback legs instead of bare rock:
    // within `radius` of the named plaza, only near-vertical faces stay rock.
    grassBank: Object.freeze({ plaza: 'nagtibba', radius: 600 }),
  }),
  erosion: Object.freeze({ ...WORLD.erosion, droplets: 45000, strength: 0.4 }),
  road: Object.freeze({ ...WORLD.road, halfWidth: 4.2, hairpinExtraWidth: 1.5, sink: 0 }),
  // Displayed altitude in metres: Lal Tibba reads about 2,250 m.
  altitude: Object.freeze({ scale: 1 / 0.55, offset: 1650 }),
});

// The server (Cloudflare Worker) imports this file only for map ids, where import.meta.url may be
// missing; asset URLs are then null instead of throwing at load. The literal new URL(...) form is
// what Vite looks for to bundle the files, so keep it inline.
const HAS_URL = typeof import.meta.url === 'string';

/**
 * Metadata for the homepage map picker. `routes` mirrors the routes World.build makes from each
 * map's roads and is used to count the events that map can run; `preview` is a still drone shot and
 * `clip` a short silent flyover, both captured from the built world in the game.
 */
export const MAPS = Object.freeze({
  apex: Object.freeze({
    id:'apex', label:'APEX Grand Prix', tagline:'International Motorsport Park · Forest, ridge and stadium',
    highlights:['Skyline Ridge','Thunder Bowl','Endurance pit lane'],
    routes:['loop','gp','bowl'], assets:null,
    preview: HAS_URL ? new URL('../assets/maps/previews/apex.jpg',import.meta.url).href : null,
    config:{...WORLD,map:'apex',seed:62025,grid:{size:513,cell:8},
      mountain:{...WORLD.mountain,waterLevel:12,valleyFloor:20,snowLine:580,treeLine:470,lake:null},
      road:{...WORLD.road,halfWidth:7,shoulder:5,verge:3,vergeDrop:.14,railOffset:4,railHeight:1.22,
        bedMargin:3,bankGain:5,maxBank:.075}}
  }),
  mussoorie: Object.freeze({
    roadTraffic: true,
    id: 'mussoorie',
    label: 'Mussoorie',
    tagline: 'Mall Road, Camel\'s Back and the Landour climb',
    highlights: Object.freeze(['Town streets', 'Landour ridge', 'Nag Tibba hairpins']),
    routes: Object.freeze(['loop', 'climb', 'descent', 'peak', 'peakdown']),
    preview: HAS_URL ? new URL('../assets/maps/previews/mussoorie.jpg', import.meta.url).href : null,
    clip: HAS_URL ? new URL('../assets/maps/previews/mussoorie.mp4', import.meta.url).href : null,
    config: MUSSOORIE_WORLD,
    assets: Object.freeze({
      json: HAS_URL ? new URL('../assets/maps/mussoorie/map.json', import.meta.url).href : null,
      terrain: HAS_URL ? new URL('../assets/maps/mussoorie/terrain.bin', import.meta.url).href : null,
      props: HAS_URL ? new URL('../assets/maps/mussoorie/props.glb', import.meta.url).href : null,
    }),
  }),
  tokyo: Object.freeze({
    roadTraffic: true,
    id:'tokyo', label:'Tokyo: After Hours', tagline:'東京・深夜 · Neon streets, bay tunnels and rooftop drift',
    highlights:['Shibuya Crossing','B2–7F Midnight Parkade','Minato Tower'],
    routes:['loop','shibuya','express','bay','parkade','parkdown','underground','tour'], assets:null,
    preview: HAS_URL ? new URL('../assets/maps/previews/tokyo.jpg', import.meta.url).href : null,
    config:{...WORLD,map:'tokyo',seed:81086,grid:{size:257,cell:40},
      mountain:{...WORLD.mountain,waterLevel:-30,valleyFloor:0,lake:null},
      road:{...WORLD.road,shoulder:.45,verge:.5,vergeDrop:.12,railHeight:1.4}},
  }),
  fujimi: Object.freeze({
    id: 'fujimi', label: 'Fujimi Rally', tagline: '富士見 · A compact bayside drift and rally course under Mount Fuji',
    highlights: Object.freeze(['Waterfront straight to Fuji', 'Container Snake', '8 clipping zones']),
    routes: Object.freeze(['loop']),
    preview: HAS_URL ? new URL('../assets/maps/previews/fujimi.jpg', import.meta.url).href : null,
    // Authored in Blender (tools/blender/fujimi): the layout is the map data, the GLB is the scenery.
    assets: Object.freeze({
      json: HAS_URL ? new URL('../assets/maps/fujimi/layout.json', import.meta.url).href : null,
      scenery: HAS_URL ? new URL('../assets/maps/fujimi/fujimi.glb', import.meta.url).href : null,
    }),
    config: Object.freeze({ ...WORLD, map: 'fujimi', seed: 2611, grid: Object.freeze({ size: 129, cell: 16 }),
      mountain: Object.freeze({ ...WORLD.mountain, waterLevel: -30, valleyFloor: 0, lake: null }),
      road: Object.freeze({ ...WORLD.road, halfWidth: 7, hairpinExtraWidth: 0, maxBank: 0, shoulder: 0.6, railOffset: 0.55,
        verge: 0.5, vergeDrop: 0.05, railHeight: 1.1 }) }),
  }),
  sakura: Object.freeze({
    id: 'sakura', label: 'Sakura Touge',
    tagline: '桜峠 · Blossom Circuit · Golden-hour drift on a Japanese mountain touge',
    highlights: Object.freeze(['Torii straight', 'Pagoda hairpins', 'Gravel canopy cut']),
    routes: Object.freeze(['loop']),
    preview: HAS_URL ? new URL('../assets/maps/previews/sakura.jpg', import.meta.url).href : null,
    previewAlt: 'Vermilion torii line a mountain road under a canopy of cherry blossom',
    assets: null,
    config: Object.freeze({ ...WORLD, map: 'sakura', seed: 73421,
      grid: Object.freeze({ size: 513, cell: 3 }),
      mountain: Object.freeze({ ...WORLD.mountain, valleyFloor: 10, waterLevel: -40, snowLine: 10000, treeLine: 10000, lake: null }),
      road: Object.freeze({ ...WORLD.road, halfWidth: 4.8, hairpinExtraWidth: 2.2, shoulder: 1.2, verge: 1.6,
        vergeDrop: 0.28, bedMargin: 5, maxBank: 0.14, bankGain: 3, maxGrade: 0.11 }),
      // A touge on Fuji's lower flank: the HUD reads about 900-1000 m.
      altitude: Object.freeze({ scale: 1, offset: 860 }) }),
  }),
  paper: Object.freeze({
    id: 'paper', label: 'PaperRazzi', looks: true,
    tagline: 'A pop-up storybook countryside folded from printed card',
    highlights: Object.freeze(['Village green', 'Windmill hairpin', 'Sheep pasture']),
    routes: Object.freeze(['loop']),
    preview: HAS_URL ? new URL('../assets/maps/previews/paper.jpg', import.meta.url).href : null,
    previewAlt: 'A paper-cut country road winds between pop-up cottages, crossed-card trees and a windmill',
    assets: null,
    // Authored in code (src/world/Paper.js); the scenery is src/render/PaperScene.js.
    config: Object.freeze({ ...WORLD, map: 'paper', seed: 50417,
      grid: Object.freeze({ size: 513, cell: 3 }),
      mountain: Object.freeze({ ...WORLD.mountain, valleyFloor: 0, waterLevel: -40, snowLine: 10000, treeLine: 10000, lake: null }),
      road: Object.freeze({ ...WORLD.road, halfWidth: 5, hairpinExtraWidth: 2, shoulder: 1.2, verge: 1.6,
        vergeDrop: 0.12, bedMargin: 5, maxBank: 0.08, bankGain: 3, maxGrade: 0.09 }),
      altitude: Object.freeze({ scale: 1, offset: 180 }) }),
  }),
  lunar: Object.freeze({
    id: 'lunar', label: 'Earthrise',
    tagline: 'Three lunar circuits · Banked craters, jumps and hairpins',
    highlights: Object.freeze(['Kepler Bowl', 'Far Side Run', 'Tycho Switchbacks']),
    routes: Object.freeze(['loop', 'farside', 'tycho']), assets: null,
    preview: HAS_URL ? new URL('../assets/maps/previews/lunar.webp', import.meta.url).href : null,
    previewAlt: 'A rally hatch slides past lunar craters under a survey ship and a blue Earth',
    config: Object.freeze({ ...WORLD, map: 'lunar', seed: 19690720,
      grid: Object.freeze({ size: 641, cell: 3 }),
      mountain: Object.freeze({ ...WORLD.mountain, valleyFloor: 0, waterLevel: -200, snowLine: 10000, treeLine: -1000, lake: null }),
      road: Object.freeze({ ...WORLD.road, halfWidth: 6.2, hairpinExtraWidth: 1.8, shoulder: 1.5, verge: 1.6,
        vergeDrop: 0.14, bedMargin: 5, maxBank: 0.18, bankGain: 12, maxGrade: 0.105 }),
    }),
  }),
  clay: Object.freeze({
    id: 'clay', label: 'Doughnut Meadows', looks: true, defaultTimeOfDay: 'day',
    tagline: 'A hand-sculpted clay circuit · 70% moderate, 30% tough',
    highlights: Object.freeze(['Orchard Rise', 'Windmill Ridge', 'Ribbon Bends']),
    routes: Object.freeze(['loop']), assets: null,
    preview: HAS_URL ? new URL('../assets/maps/previews/clay.jpg', import.meta.url).href : null,
    previewAlt: 'A race car on a clay road through an orchard village under hot-air balloons',
    config: Object.freeze({ ...WORLD, map: 'clay', seed: 22579,
      grid: Object.freeze({ size: 513, cell: 3 }),
      mountain: Object.freeze({ ...WORLD.mountain, valleyFloor: 0, waterLevel: -40, snowLine: 10000, treeLine: 10000, lake: null }),
      road: Object.freeze({ ...WORLD.road, halfWidth: 5.2, hairpinExtraWidth: 1.6, shoulder: 1.2, verge: 1.6,
        vergeDrop: 0.12, bedMargin: 5, maxBank: 0.08, bankGain: 3, maxGrade: 0.09 }),
      altitude: Object.freeze({ scale: 1, offset: 190 }) }),
  }),
  pixel: Object.freeze({
    // `looks`: the in-race Day / Dusk / Night switch (L key, HUD sun button), shared with PaperRazzi.
    id: 'pixel', label: 'Bloodmoon Crimson', looks: true, defaultTimeOfDay: 'sunset',
    tagline: 'A pixel-art realm of castles, waterfalls and glowing mushrooms',
    highlights: Object.freeze(['Castle hairpin', 'Waterfall bend', 'Mushroom glade']),
    routes: Object.freeze(['loop']),
    preview: HAS_URL ? new URL('../assets/maps/previews/pixel.png', import.meta.url).href : null,
    previewAlt: 'A race car faces a torchlit arch on a cobblestone road through a pixel-art village at dusk',
    assets: null,
    // Authored in code (src/world/Pixel.js); the scenery is src/render/PixelScene.js, the look src/render/pixel/.
    config: Object.freeze({ ...WORLD, map: 'pixel', seed: 40961,
      grid: Object.freeze({ size: 513, cell: 3 }),
      mountain: Object.freeze({ ...WORLD.mountain, valleyFloor: 0, waterLevel: -40, snowLine: 10000, treeLine: 10000, lake: null }),
      road: Object.freeze({ ...WORLD.road, halfWidth: 5, hairpinExtraWidth: 2, shoulder: 1.2, verge: 1.6,
        vergeDrop: 0.12, bedMargin: 5, maxBank: 0.08, bankGain: 3, maxGrade: 0.09 }),
      altitude: Object.freeze({ scale: 1, offset: 240 }) }),
  }),
  hollow: Object.freeze({
    roadTraffic: true,
    id: 'hollow', label: 'Hollow Creek', tagline: 'Three circuits through a town abandoned to the fog',
    highlights: ['Clock Square', 'Signal Tunnel', 'East Wharf'],
    routes: ['loop','quarter','vanishing'], assets: null,
    preview: HAS_URL ? new URL('../assets/maps/previews/hollow.jpg', import.meta.url).href : null,
    config: Object.freeze({...WORLD, map:'hollow',seed:3927,grid:{size:513,cell:6},
      mountain:{...WORLD.mountain,waterLevel:-18,valleyFloor:0,lake:null,snowLine:9999,treeLine:9999},
      road:{...WORLD.road,halfWidth:5.5,shoulder:.7,bedMargin:4}}),
  }),
  jungle: Object.freeze({
    id: 'jungle', label: 'Monsoon Run',
    tagline: 'A five-kilometre rally through the rainforest',
    highlights: ['Rope bridge · 40 km/h', 'Flood Cut · 110 km/h', 'Cloud Ridge'],
    routes: Object.freeze(['loop']), assets: null,
    preview: HAS_URL ? new URL('../assets/maps/previews/jungle.jpg', import.meta.url).href : null,
    previewAlt: 'A wet rut winds between ferns and overhanging trees on Monsoon Run',
    config: Object.freeze({ ...WORLD, map: 'jungle', seed: 63291,
      grid: Object.freeze({ size: 577, cell: 4 }),
      mountain: Object.freeze({ ...WORLD.mountain, valleyFloor: 0, waterLevel: 4, treeLine: 900, snowLine: 1100, lake: null }),
      road: Object.freeze({ ...WORLD.road, halfWidth: 3.3, hairpinExtraWidth: 0.9, shoulder: 0.55, bedMargin: 6 }),
    }),
  }),
  alpine: Object.freeze({
    roadTraffic: true,
    id: 'alpine',
    label: 'Alpine Peak',
    tagline: 'The original procedural mountain',
    highlights: Object.freeze(['Snow summit', 'Lakeside loop', 'Open sweepers']),
    routes: Object.freeze(['loop', 'climb', 'descent']),
    preview: HAS_URL ? new URL('../assets/maps/previews/alpine.jpg', import.meta.url).href : null,
    clip: HAS_URL ? new URL('../assets/maps/previews/alpine.mp4', import.meta.url).href : null,
    config: WORLD,
    assets: null,
  }),
});

// New players start on PaperRazzi (a saved map choice always wins: config.normalizeSettings).
export const DEFAULT_MAP = 'paper';

export function getMap(id) {
  return MAPS[id] || MAPS[DEFAULT_MAP];
}

/**
 * Turn the exported files into what World.build needs.
 * @param {object} json  Parsed map.json.
 * @param {ArrayBuffer} terrainBuffer  terrain.bin: uint16 heights, rows north to south.
 */
export function parseMapData(json, terrainBuffer) {
  const { size, min, max } = json.grid;
  const raw = new Uint16Array(terrainBuffer);
  if (raw.length !== size * size) throw new Error(`terrain.bin has ${raw.length} samples, expected ${size * size}`);
  const heights = new Float32Array(raw.length);
  const scale = (max - min) / 65535;
  for (let i = 0; i < raw.length; i += 1) heights[i] = min + raw[i] * scale;
  return { ...json, heights };
}

/** Browser loader. Node tests read the files themselves and call parseMapData. */
export async function loadMapData(map) {
  if (!map.assets) return null;
  const [json, terrain] = await Promise.all([
    fetch(map.assets.json).then((response) => {
      if (!response.ok) throw new Error(`map.json: HTTP ${response.status}`);
      return response.json();
    }),
    // A flat authored map (Fujimi) has no terrain file: its layout is the whole map data.
    !map.assets.terrain ? null : fetch(map.assets.terrain).then((response) => {
      if (!response.ok) throw new Error(`terrain.bin: HTTP ${response.status}`);
      return response.arrayBuffer();
    }),
  ]);
  return terrain ? parseMapData(json, terrain) : json;
}
