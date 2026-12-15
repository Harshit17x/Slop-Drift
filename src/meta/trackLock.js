// Track lock: on each map the tracks open one at a time, in the order the picker lists them. The first is open;
// each next one opens when the track before it has been finished once. Free roam gives one free run per map,
// then opens for good once every track on that map has been finished. Applies to the Drive Now picker and the event cards (Game.js hud.onStart);
// story missions, the daily challenge, rivals, friend challenges and party races start regardless.

/** The map's first real track (not free roam), in the order the picker lists them. */
export function firstTrack(modes = []) {
  return modes.find((mode) => mode && mode.id !== 'roam' && !mode.practice) || null;
}

/** Extended runs can complete a stage without setting a ranked time. */
export function isTrackFinished(record) {
  return Boolean(record && (record.finished === true || Number.isFinite(record.time) || Number.isFinite(record.score)));
}

/** The map's tracks in unlock order (free roam and practice sessions are not part of the ladder). */
export function trackLadder(modes = []) {
  return modes.filter((mode) => mode && mode.id !== 'roam' && !mode.practice);
}

/** Continue from the result just earned, or resume the earliest unfinished stage on a return visit. */
export function nextUnfinishedTrack(modes, records, afterId = null) {
  const ladder = trackLadder(modes);
  const finished = mode => isTrackFinished(records?.[mode.id]);
  const i = ladder.findIndex(mode => mode.id === afterId);
  if (i >= 0 && finished(ladder[i]) && ladder[i + 1] && !finished(ladder[i + 1])) return ladder[i + 1];
  return ladder.find(mode => !finished(mode)) || null;
}

/** The track that has to be finished before `modeId` opens, or null when it is open from the start. */
export function trackBefore(modes, modeId) {
  const ladder = trackLadder(modes);
  const index = ladder.findIndex((mode) => mode.id === modeId);
  const prerequisite = ladder[index]?.requires;
  return prerequisite ? ladder.find(mode => mode.id === prerequisite) : index > 0 ? ladder[index - 1] : null;
}

/**
 * @param {Array<{id:string}>} modes  The loaded map's events.
 * @param {Object<string, {time?:number, score?:number}>} records  Best runs on that map, by mode id.
 * @param {string} modeId
 */
export function isTrackOpen(modes, records, modeId) {
  const before = trackBefore(modes, modeId);
  return !before || isTrackFinished(records?.[before.id]);
}

/** Every track on the map's ladder has been finished at least once. */
export function allTracksFinished(modes, records) {
  const ladder = trackLadder(modes);
  return ladder.length > 0 && ladder.every((mode) => isTrackFinished(records?.[mode.id]));
}

/**
 * Free roam on a map: open while its one free run is unused, and for good once every track is finished.
 * @param {boolean} trialUsed  the map's free run has been taken (Career.profile.freeRoamUsed[mapId])
 */
export function isRoamOpen(modes, records, trialUsed) {
  return !trialUsed || allTracksFinished(modes, records);
}
