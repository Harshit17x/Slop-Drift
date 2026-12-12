// URLs of the GLBs the map scenery loads, kept here so the loader can start downloading them
// (core/prefetch.js) before the scenery modules themselves are imported.

export const TOKYO_TOWER_URL = new URL('../assets/maps/tokyo-tower.glb', import.meta.url).href;
export const FUJIMI_SCENERY_URL = new URL('../assets/maps/fujimi/fujimi.glb', import.meta.url).href;
export const APEX_PYLON_URL = new URL('../assets/maps/apex-pylon.glb', import.meta.url).href;
export const HOLLOW_COUPE_URL = new URL('../assets/maps/hollow-coupe.glb', import.meta.url).href;
