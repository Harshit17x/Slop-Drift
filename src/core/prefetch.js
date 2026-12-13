// Start a map's downloads before its world is built.
//
// Loading used to run as one chain: the world build (CPU) finished before the first scenery GLB, code
// chunk or car model was even requested. prefetchMap() fires every request the map will need at once,
// so they download while the world builds; the build stages then find them done or in flight.
//
// Nothing here is awaited or required: each later loader still loads its own file and handles errors.
// Files go through three's FileLoader, which shares an in-flight request with the GLTFLoader that asks
// for the same URL later (and once it has finished, the browser's HTTP cache serves it).

import { FileLoader } from 'three';
import { loadCarModels } from '../render/ModelCar.js';
import { APEX_PYLON_URL, FUJIMI_SCENERY_URL, HOLLOW_COUPE_URL, TOKYO_TOWER_URL } from '../render/sceneryAssets.js';

const ignore = () => {};

/** Per map: the lazily imported code chunks and the GLBs its scenery loads. Keep in step with Game.buildMapViews. */
const MAP_PREFETCH = {
  tokyo: {
    modules: () => [import('../world/Tokyo.js'), import('../render/TokyoCity.js'), import('../game/TokyoNight.js')],
    files: [TOKYO_TOWER_URL],
  },
  fujimi: {
    modules: () => [import('../world/Fujimi.js'), import('../render/FujimiScene.js')],
    files: [FUJIMI_SCENERY_URL, TOKYO_TOWER_URL],
  },
  hollow: {
    modules: () => [import('../render/HollowCreekTown.js'), import('../game/HollowAdventure.js')],
    files: [HOLLOW_COUPE_URL],
  },
  lunar: {
    modules: () => [import('../world/Lunar.js'), import('../render/LunarScene.js')],
  },
  sakura: {
    modules: () => [import('../world/Sakura.js'), import('../render/SakuraScene.js')],
  },
  paper: {
    modules: () => [import('../world/Paper.js'), import('../render/PaperScene.js')],
  },
  jungle: {
    modules: () => [import('../render/JungleCanopy.js')],
  },
  apex: {
    modules: () => [import('../world/Apex.js'), import('../render/ApexCircuitSurface.js'), import('../render/ApexPark.js'), import('../game/ApexPractice.js'), import('../game/ApexMeeting.js')],
    files: [APEX_PYLON_URL],
  },
};

const fileLoader = typeof fetch === 'function' ? new FileLoader().setResponseType('arraybuffer') : null;

/** Begin downloading `url` (no-op outside a browser); a later GLTFLoader.load of it joins this request. */
export function prefetchFile(url) {
  if (!url || !fileLoader) return;
  fileLoader.load(url, ignore, undefined, ignore);
}

/**
 * Fire off everything `map` and car `carId` will need. Returns immediately.
 * @param {{id:string, assets?:{props?:string|null}|null}} map
 * @param {string} [carId]
 */
export function prefetchMap(map, carId) {
  if (typeof window === 'undefined' || !map) return;
  const plan = MAP_PREFETCH[map.id];
  if (map.id !== 'lunar') import('../render/WaterView.js').catch(ignore);
  for (const chunk of plan?.modules?.() || []) chunk.catch(ignore);
  for (const url of plan?.files || []) prefetchFile(url);
  if (map.assets?.props) {
    prefetchFile(map.assets.props);
    import('../render/Landmarks.js').catch(ignore);
  }
  // loadCarModels shares its download with the build stage's call and never rejects.
  if (carId) loadCarModels([carId]);
}
