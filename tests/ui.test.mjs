// Headless logic tests for the UI layer: node tests/ui.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Hud, itemPage, formatTime, formatDelta, formatInt, recordKind, formatTarget, medalFor, validateName, normalizePartyCode, isPartyCode, paintColor, untilUtcMidnight } from '../src/ui/Hud.js';
import { applyDeadzone, isFormField, KEY_BINDINGS, PAD_BUTTONS } from '../src/input/Input.js';
import { normalizeTrack } from '../src/ui/Minimap.js';
import { DEFAULT_MAP, MAPS } from '../src/world/maps.js';
import * as THREE from 'three';
import { MODES, MULTIPLAYER_COMING_SOON, NEON_OPTIONS, DEFAULT_SETTINGS, PAINT_OPTIONS, SKIN_OPTIONS, SURFACE, getSkin, modesForWorld, normalizeSettings, detectInitialQuality, getQualityPreset, nextAutoQuality, QUALITY_PRESETS } from '../src/config.js';
import { buildGhostSplitTable, ghostTimeAtProgress } from '../src/game/MetaLayer.js';
import { Effects } from '../src/render/Effects.js';
import { underglowFrame } from '../src/render/underglowLight.js';
import { trimCarModels } from '../src/render/ModelCar.js';
import { patchCarPaint, setCarPaintUniforms, loadSkinTexture, computeCarPaintBounds, PAINT_MODES, SKIN_FINISHES } from '../src/render/carPaintShader.js';
import { CARS } from '../src/vehicle/cars.js';
import {
  CAR_SORT_MODES, HUB_TABS, MAP_SUBTITLES, TITLE_BACKDROP_URL, boostDialSvg,
  carRatingRows, driveUnitSvg, dynoGraphSvg, eventCategoryBadge, forzaMapHubMarkup, garageHubMarkup,
  homeHubMarkup, hubHeaderMarkup, mapSubtitleMarkup, rimShowcaseSvg, sortCars, tuningPartSvg,
} from '../src/ui/GarageUi.js';
import { RIM_OPTIONS } from '../src/meta/catalog.js';
import { computeDynoTelemetry } from '../src/vehicle/upgradeTuning.js';
import { TitleFx, computeDriftPose, formatRecTime } from '../src/ui/TitleFx.js';
import { buildHeroBoughs, buildTexturedGrassGeometry, buildTexturedShrubGeometry } from '../src/render/Scenery.js';
import { classifyLandmarkSurface, Landmarks } from '../src/render/Landmarks.js';
import { resolveAtmospherePreset } from '../src/render/Atmosphere.js';

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log(`ok - ${name}`); };

test('driving assist defaults, legacy saves, and all six independent combinations', () => {
  assert.equal(DEFAULT_SETTINGS.handling, 'balanced');
  assert.equal(normalizeSettings({}).handling, 'balanced');
  assert.equal(normalizeSettings({}).driftAssist, true);
  assert.equal(normalizeSettings({ handling: 'Balanced' }).handling, 'balanced');
  assert.equal(normalizeSettings({ handling: 'Arcade' }).handling, 'full');
  assert.equal(normalizeSettings({ handling: 'Sim' }).handling, 'none');
  assert.equal(normalizeSettings({ driftAssist: 0.6 }).driftAssist, true);
  assert.equal(normalizeSettings({ driftAssist: 0 }).driftAssist, false);
  for (const handling of ['none', 'balanced', 'full']) {
    for (const driftAssist of [true, false]) {
      const saved = JSON.parse(JSON.stringify(normalizeSettings({ handling, driftAssist })));
      assert.equal(normalizeSettings(saved).handling, handling);
      assert.equal(normalizeSettings(saved).driftAssist, driftAssist);
    }
  }
});

test('formatTime', () => {
  assert.equal(formatTime(0), '0:00.00');
  assert.equal(formatTime(5.25), '0:05.25');
  assert.equal(formatTime(65.009), '1:05.00');
  assert.equal(formatTime(599.999), '9:59.99');
  assert.equal(formatTime(3600), '60:00.00');
  assert.equal(formatTime(null), '--:--.--');
  assert.equal(formatTime(-3), '0:00.00');
});

test('formatDelta', () => {
  assert.equal(formatDelta(1.234), '+1.23');
  assert.equal(formatDelta(-0.5), '−0.50');
  assert.equal(formatDelta(undefined), '');
});

test('formatInt groups thousands without locale', () => {
  assert.equal(formatInt(0), '0');
  assert.equal(formatInt(999), '999');
  assert.equal(formatInt(1000), '1,000');
  assert.equal(formatInt(1234567.6), '1,234,568');
  assert.equal(formatInt(-48210), '-48,210');
});

test('Drift Attack SCORE and TOTAL track bank plus live points through release and wipeout', () => {
  // Drive the real HUD writers without mounting a browser or drawing the minimap.
  const slot = () => ({
    set(value) { this.value = value; },
    setKey(key, format) { this.set(format(key)); },
  });
  const rows = [0, 1, 2].map(() => ({
    v: slot(), k: slot(), show: slot(), good: slot(), el: { classList: { remove() {}, toggle() {} } },
  }));
  const v = new Proxy({ rows }, { get: (obj, name) => obj[name] ??= slot() });
  const hud = Object.assign(Object.create(Hud.prototype), {
    v, settings: {}, records: { drift: { score: 1800 } }, speedFx: 0,
    rpmMax: 7000, gaugeMax: 7560, tachLit: 0, touchTank: 0, offRoadBack: null,
  });
  const session = { modeId: 'drift', modeLabel: 'Drift Attack', timeLeft: 60, laps: 0 };
  function display(bank, score, multiplierExact, comboTimer = 1.6) {
    hud.update({ session, drift: { bank, score, active: score > 0, multiplier: 1, multiplierExact, comboTimer, comboWindow: 1.6 } });
    assert.equal(rows[0].k.value, 'SCORE');
    assert.equal(rows[0].v.value, formatInt(bank + score));
    assert.equal(rows[1].v.value, '1,800');
    assert.equal(v.driftScore.value, rows[0].v.value);
    assert.equal(v.driftBank.value, formatInt(bank));
    assert.equal(v.driftLive.value, formatInt(score));
    assert.equal(v.driftOn.value, true);
  }
  display(0, 267, 1.14);
  display(267, 0, 1.64);
  assert.equal(v.driftMult.value, '×1.6');
  display(267, 50, 1.99);
  assert.equal(v.driftMult.value, '×1.9');
  display(267, 0, 1, 0);
  display(267, 50, 2);
  assert.equal(v.driftMult.value, '×2.0');
  display(267, 50, 5);
  assert.equal(v.driftMult.value, '×5.0');
  display(267, 50, undefined);
  assert.equal(v.driftMult.value, '×1.0');
});

test('recordKind per mode', () => {
  const kinds = Object.fromEntries(MODES.map((m) => [m.id, recordKind(m)]));
  assert.deepEqual(kinds, { sprint: 'time', farside: 'time', tycho: 'time', circuit: 'time', climb: 'time', descent: 'time', drift: 'score', peak: 'time', peakdown: 'time', gp:'time', ridge:'time', international:'time', bowl:'time', academy:'time', quarter:'time', vanishing:'time', shibuya:'time', express:'time', bay:'time', parkade:'time', parkdown:'time', underground:'time', tour:'time', roam: 'none' });
});

test('applyDeadzone rescales', () => {
  assert.equal(applyDeadzone(0.1, 0.12), 0);
  assert.equal(applyDeadzone(-0.12, 0.12), 0);
  assert.equal(applyDeadzone(1, 0.12), 1);
  assert.equal(applyDeadzone(-1, 0.12), -1);
  assert.ok(Math.abs(applyDeadzone(0.56, 0.12) - 0.5) < 1e-9);
  assert.equal(applyDeadzone(NaN, 0.12), 0);
});

test('isFormField', () => {
  assert.equal(isFormField({ nodeType: 1, tagName: 'INPUT' }), true);
  assert.equal(isFormField({ nodeType: 1, tagName: 'SELECT' }), true);
  assert.equal(isFormField({ nodeType: 1, tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isFormField({ nodeType: 1, tagName: 'BUTTON' }), false);
  assert.equal(isFormField(null), false);
});

test('bindings keep the documented keys', () => {
  assert.deepEqual(KEY_BINDINGS.handbrake, ['Space']);
  assert.deepEqual(KEY_BINDINGS.pause, ['KeyP']);
  assert.equal(KEY_BINDINGS.pause.includes('Escape'), false);
  assert.deepEqual(KEY_BINDINGS.shiftUp, ['KeyE']);
  assert.deepEqual(KEY_BINDINGS.shiftDown, ['KeyQ']);
  assert.equal(PAD_BUTTONS.throttle, 7);
  assert.equal(PAD_BUTTONS.brake, 6);
});

test('normalizeTrack computes bounds when missing', () => {
  const t = normalizeTrack({ roads: [{ id: 0, closed: false, points: [-10, 5, 20, -7] }, { id: 1, points: [1] }] });
  assert.deepEqual(t.bounds, { minX: -10, maxX: 20, minZ: -7, maxZ: 5 });
  assert.equal(t.roads.length, 1);
});

test('formatTarget', () => {
  assert.equal(formatTarget('time', 168), '2:48.0');
  assert.equal(formatTarget('time', 92.96), '1:33.0');
  assert.equal(formatTarget('score', 8000), '8,000');
  assert.equal(formatTarget('time', NaN), '');
});

test('medalFor uses MEDAL_TARGETS direction', () => {
  assert.equal(medalFor('sprint', 155), 'gold');
  assert.equal(medalFor('sprint', 149), 'author');
  assert.equal(medalFor('sprint', 300), null);
  assert.equal(medalFor('drift', 5000), 'silver');
  assert.equal(medalFor('drift', 100), null);
  assert.equal(medalFor('roam', 1), null);
  // Per map: a Mussoorie sprint time is judged against the Mussoorie targets.
  assert.equal(medalFor('sprint', 155, 'alpine'), 'gold');
  assert.equal(medalFor('sprint', 155, 'mussoorie'), null);
  assert.equal(medalFor('sprint', 88, 'mussoorie'), 'gold');
});

test('validateName', () => {
  assert.equal(validateName('  Ridge   Runner '), 'Ridge Runner');
  assert.equal(validateName('a'), null);
  assert.equal(validateName('x'.repeat(17)), null);
  assert.equal(validateName('drift_mum-2'), 'drift_mum-2');
  assert.equal(validateName('bad!name'), null);
});

test('party code input sanitising', () => {
  assert.equal(normalizePartyCode(' k7-mpq9z '), 'K7MPQ');
  assert.equal(normalizePartyCode('a0b1c'), 'ABC');
  assert.equal(normalizePartyCode(null), '');
  assert.equal(isPartyCode('K7MPQ'), true);
  assert.equal(isPartyCode('K7MP'), false);
  assert.equal(isPartyCode('K7MP0'), false);
});

test('paintColor only passes safe colours', () => {
  assert.equal(paintColor(0xc8321e), '#c8321e');
  assert.equal(paintColor('#2A6FB0'), '#2A6FB0');
  assert.equal(paintColor('red;background:url(x)'), null);
  assert.equal(paintColor(undefined), null);
});

test('startGate and controller vibration settings normalize cleanly', () => {
  assert.equal(DEFAULT_SETTINGS.startGate, true);
  assert.equal(normalizeSettings({}).startGate, true);
  assert.equal(normalizeSettings({ startGate: false }).startGate, false);
  assert.equal(DEFAULT_SETTINGS.vibration, true);
  assert.equal(DEFAULT_SETTINGS.vibrationStrength, 1);
  assert.equal(normalizeSettings({}).vibration, true);
  assert.equal(normalizeSettings({}).vibrationStrength, 1);
  assert.equal(normalizeSettings({ vibration: false, vibrationStrength: 0.45 }).vibration, false);
  assert.equal(normalizeSettings({ vibrationStrength: 0.45 }).vibrationStrength, 0.45);
  assert.equal(normalizeSettings({ vibrationStrength: -2 }).vibrationStrength, 0);
  assert.equal(normalizeSettings({ vibrationStrength: 3 }).vibrationStrength, 1);
});

test('Auto quality is the default, resolves to a preset and only steps down when slow', () => {
  assert.equal(DEFAULT_SETTINGS.quality, 'Auto');
  assert.equal(normalizeSettings({ quality: 'Auto' }).quality, 'Auto');
  assert.equal(normalizeSettings({ quality: 'Low' }).quality, 'Low');
  assert.equal(normalizeSettings({ quality: 'Potato' }).quality, 'Auto');
  assert.equal(getQualityPreset('Auto', 'Medium'), QUALITY_PRESETS.Medium);
  assert.equal(getQualityPreset('Low', 'Ultra'), QUALITY_PRESETS.Low);
  assert.equal(nextAutoQuality('High', 30), 'Medium');
  assert.equal(nextAutoQuality('High', 55), 'High');
  assert.equal(nextAutoQuality('Low', 10), 'Low');
});

test('GarageUi car metadata, sorting, ratings and drivetrain SVG', () => {
  assert.ok(HUB_TABS.some((t) => t.id === 'garage') && HUB_TABS.some((t) => t.id === 'map'));
  assert.ok(CAR_SORT_MODES.some((m) => m.id === 'favorites'));
  const byClass = sortCars(CARS, 'class', []);
  assert.equal(byClass[0].id, 'gt');
  const byFav = sortCars(CARS, 'favorites', ['thar']);
  assert.equal(byFav[0].id, 'thar');
  const byName = sortCars(CARS, 'name', []);
  assert.equal(byName[0].id, 'thar'); // Hill 4x4 < Rally Hatch < Tokyo Sedan < Track GT3
  assert.ok(!CARS.some((c) => /porsche|911|992/i.test(`${c.label} ${c.titleLines.join(' ')} ${c.blurb}`)));
  const tokyo = CARS.find((c) => c.id === 'tokyo');
  assert.ok(tokyo && tokyo.classBand === 'a' && tokyo.model?.endsWith('tokyo.glb') && tokyo.thumbnail?.endsWith('car-tokyo.webp'));
  for (const car of CARS) {
    const rows = carRatingRows(car);
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r) => r.value > 0 && r.value <= 10));
    const svg = driveUnitSvg(car.drivetrain);
    assert.ok(svg.includes('<svg') && svg.includes('var(--marigold)'));
  }
  assert.equal(eventCategoryBadge(MODES.find((m) => m.id === 'drift')).tag, 'DRIFT ZONE');
  assert.equal(eventCategoryBadge(MODES.find((m) => m.id === 'roam')).tag, 'FREE ROAM');
  for (const slot of ['engine', 'tires', 'nitro', 'chassis']) {
    const partSvg = tuningPartSvg(slot, 1);
    assert.ok(partSvg.includes('<svg') && partSvg.includes('sdh-part-svg'), `missing part svg for ${slot}`);
  }
  const tel = computeDynoTelemetry(CARS[0], { engine: 1, tires: 1, nitro: 0, chassis: 0 }, 'engine');
  assert.ok(dynoGraphSvg(tel).includes('<svg') && dynoGraphSvg(tel).includes('TORQUE NM') && dynoGraphSvg(tel).includes('POWER HP'));
  assert.ok(boostDialSvg(tel.switches.dialNorm).includes('<svg') && boostDialSvg(tel.switches.dialNorm).includes('sdh-dial-svg'));
  const markup = garageHubMarkup();
  assert.ok(markup.includes('GARAGE <em>//</em> TUNING') && markup.includes('data-g="tunePins"'));
  assert.ok(markup.includes('data-act="tune-view"') && markup.includes('FULL CAR'));
  assert.ok(!markup.includes('data-g="tuneDyno"'), 'tuning buys straight from the part cards; no dyno side panel');
  assert.ok(markup.includes('data-act="garage-ad-credits"'), 'the ad credits button stays in the tuning tray');
});

test('challenge and garage pages keep the selection on resize, wrap and handle empty filters', () => {
  assert.deepEqual(itemPage(9, 4, 3), { page: 0, pages: 3, start: 0 });
  assert.deepEqual(itemPage(9, 2, 3), { page: 1, pages: 5, start: 2 });
  assert.deepEqual(itemPage(9, 2, 3, 1), { page: 2, pages: 5, start: 4 });
  assert.deepEqual(itemPage(9, 2, 0, -1), { page: 4, pages: 5, start: 8 });
  assert.deepEqual(itemPage(9, 2, 8, 1), { page: 0, pages: 5, start: 0 });
  assert.deepEqual(itemPage(0, 2, 8), { page: 0, pages: 1, start: 0 });
});

test('loading screen backdrop, map subtitles and 3D TitleFx drift helpers', () => {
  assert.ok(TITLE_BACKDROP_URL.endsWith('title-backdrop.webp'));
  assert.ok(MAP_SUBTITLES.mussoorie.includes('Mussoorie'));
  assert.ok(mapSubtitleMarkup('alpine', { label: 'Alpine Peak' }).includes('Alpine Peak'));
  assert.ok(mapSubtitleMarkup('jungle', { label: 'Monsoon Run' }).includes('Monsoon Run'));
  assert.equal(formatRecTime(12.34), '00:00:12.3');
  const p0 = computeDriftPose(0);
  const p1 = computeDriftPose(1.5);
  assert.ok(Number.isFinite(p0.x) && Number.isFinite(p0.z) && p0.slip > 0.3 && p0.steer < 0);
  assert.notEqual(p0.orbit, p1.orbit);
  const fx = new TitleFx();
  fx.start();
  fx.setMap('alpine');
  fx.setCar('gt', { paint: { color: 0xff5b36 }, rimColor: 0xf2b01e });
  fx.stop();
  fx.destroy();
});

test('Alpine foliage atlas geometries keep valid UV quadrants and indexed triangles', () => {
  const b0 = buildHeroBoughs({ height: 15, trunkHeight: 1.6, layers: 5, baseRadius: 2.9, topRadius: 1.0, quadrant: 0 });
  const b1 = buildHeroBoughs({ height: 11.4, trunkHeight: 1.8, layers: 4, baseRadius: 3.2, topRadius: 1.3, quadrant: 1 });
  const gr = buildTexturedGrassGeometry();
  const sh = buildTexturedShrubGeometry();
  for (const g of [b0, b1, gr, sh]) {
    const pos = g.attributes.position.array;
    const uv = g.attributes.uv.array;
    assert.ok(pos.length > 0 && g.index.count > 0);
    for (let i = 0; i < pos.length; i += 1) assert.ok(Number.isFinite(pos[i]));
    for (let i = 0; i < uv.length; i += 1) assert.ok(uv[i] >= 0 && uv[i] <= 1);
    g.dispose();
  }
});

test('Mussoorie Landmarks surface classifier and Atmosphere Himalayan lighting presets', () => {
  assert.equal(classifyLandmarkSurface('MSR_whitewash', 'P_Cottage_A').kind, 'plaster');
  assert.deepEqual(classifyLandmarkSurface('MSR_whitewash', 'P_Cottage_A').offset, [0, 0.5]);
  assert.equal(classifyLandmarkSurface('MSR_cream', 'P_ClockTower').kind, 'stone');
  assert.equal(classifyLandmarkSurface('MSR_cream', 'P_Temple').kind, 'stone');
  assert.equal(classifyLandmarkSurface('MSR_tin_red', 'P_Cottage_B').kind, 'corrugated');
  assert.deepEqual(classifyLandmarkSurface('MSR_tin_red', 'P_Cottage_B').offset, [0.5, 0.5]);
  assert.equal(classifyLandmarkSurface('MSR_timber', 'P_ShopRow').kind, 'timber');
  assert.equal(classifyLandmarkSurface('MSR_glass', 'P_PicturePalace').kind, 'glass');

  const lmk = new Landmarks({ world: { placements: [] }, quality: { shadowMapSize: 1024 } });
  lmk.setNight(false, true);
  assert.equal(lmk.night, false);
  assert.equal(lmk.warmGlow, true);
  lmk.setNight(true);
  assert.equal(lmk.night, true);
  lmk.dispose();

  const alpineDay = resolveAtmospherePreset('day', 'alpine');
  const musDay = resolveAtmospherePreset('day', 'mussoorie');
  const musSunset = resolveAtmospherePreset('sunset', 'mussoorie');
  const musNight = resolveAtmospherePreset('night', 'mussoorie');
  assert.equal(alpineDay.skyElevation, 47);
  assert.ok(musDay.skyElevation < 30 && musDay.rayleigh > alpineDay.rayleigh && musDay.clouds > alpineDay.clouds);
  assert.ok(musSunset.envIntensity > alpineDay.envIntensity && musSunset.rayleigh > musDay.rayleigh);
  assert.equal(musNight.moon, true);
});

test('Custom car wrap skins catalog and conformal PPF shader uniforms', () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  assert.equal(SKIN_OPTIONS, PAINT_OPTIONS);
  assert.equal(SKIN_OPTIONS.length, 29);
  assert.deepEqual(SKIN_OPTIONS.filter(skin => !skin.skinUrl).map(skin => skin.id).sort(),
    ['legend-7', 'minato-gold', 'saltline', 'vortice-ember']);
  const ember = getSkin('vortice-ember');
  assert.equal(ember, CARS.find(car => car.id === 'vortice').factoryPaint);
  assert.equal(ember.finishTag, 'METALLIC');
  assert.ok(ember.flake > 0 && ember.clearcoat > 0 && ember.metalness > 0);
  for (const skin of SKIN_OPTIONS) {
    assert.ok(skin.label && Number.isFinite(skin.color) && skin.finishTag);
    if (!skin.skinUrl) continue;
    assert.ok(skin.skinUrl && skin.skinUrl.endsWith('.webp'), `missing webp skinUrl for ${skin.id}`);
    const relSkin = skin.skinUrl.slice(skin.skinUrl.indexOf('/src/assets/skins/') + 1);
    assert.ok(fs.existsSync(path.join(rootDir, relSkin)), `missing asset on disk for ${skin.id}: ${relSkin}`);
  }
  assert.equal(getSkin('violet').label, 'Midnight Sakura');
  assert.equal(getSkin('prism-holo').iridescence, 1.0);
  assert.equal(getSkin('chameleon').iridescence, 1.0);
  assert.equal(getSkin('stealth-gunmetal').finishMode, SKIN_FINISHES.SATIN);
  assert.equal(getSkin('ruby-carbon').finishMode, SKIN_FINISHES.CARBON);
  assert.equal(getSkin('emerald-carbon').finishMode, SKIN_FINISHES.CARBON);
  assert.equal(getSkin('gold-rush').finishMode, SKIN_FINISHES.BRUSHED);

  // Rims showcase: 12 rims, Gemini WebP assets on disk, bespoke SVG spoke icons, and expanded neons
  assert.equal(RIM_OPTIONS.length, 12);
  let rimAssetCount = 0;
  for (const rim of RIM_OPTIONS) {
    assert.ok(rim.id && rim.label && Number.isFinite(rim.color) && rim.spokeStyle && rim.finishTag);
    const svg = rimShowcaseSvg(rim.spokeStyle, rim.color, { centerLock: Boolean(rim.centerLock) });
    assert.ok(svg.includes('<svg') && svg.includes('sdh-rim-svg'), `missing rim SVG icon for ${rim.id}`);
    if (rim.imageUrl) {
      rimAssetCount += 1;
      const relRim = rim.imageUrl.slice(rim.imageUrl.indexOf('/src/assets/rims/') + 1);
      assert.ok(fs.existsSync(path.join(rootDir, relRim)), `missing rim asset on disk for ${rim.id}: ${relRim}`);
    }
  }
  assert.equal(rimAssetCount, 8);
  assert.equal(NEON_OPTIONS.length, 18);
  assert.ok(NEON_OPTIONS.some((n) => n.id === 'cyber-dual' && n.altColor != null && n.pulse));
  assert.ok(NEON_OPTIONS.some((n) => n.id === 'pursuit' && n.altColor != null && n.strobe));
  assert.ok(garageHubMarkup().includes('data-g="rimShowcase"'));

  const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.2, 4.6));
  const bounds = computeCarPaintBounds([boxMesh]);
  assert.deepEqual(bounds.min.map((v) => +v.toFixed(2)), [-1.0, -0.6, -2.3]);
  assert.deepEqual(bounds.size.map((v) => +v.toFixed(2)), [2.0, 1.2, 4.6]);
  boxMesh.geometry.dispose();

  const mat = new THREE.MeshPhysicalMaterial();
  patchCarPaint(mat, { mode: PAINT_MODES.SOLID_PAINT, carBoundsMin: bounds.min, carBoundsSize: bounds.size });
  assert.ok(mat.userData.carPaintUniforms.uSkinMap.value?.isTexture);
  assert.equal(mat.userData.carPaintUniforms.uSkinMix.value, 0);
  assert.ok(Math.abs(mat.userData.carPaintUniforms.uCarBoundsSize.value.z - 4.6) < 1e-4);
  setCarPaintUniforms(mat, { paint: getSkin('chameleon') });
  assert.equal(mat.userData.carPaintUniforms._wantedSkinUrl, getSkin('chameleon').skinUrl);
  assert.equal(mat.userData.carPaintUniforms.uSkinIridescence.value, 1.0);
  assert.equal(loadSkinTexture(null), null);
  mat.dispose();
});

test('theme.css font urls exist in src/ui/fonts and public/assets/fonts', () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const css = fs.readFileSync(path.join(rootDir, 'src/ui/theme.css'), 'utf8');
  const fontRefs = [...new Set([...css.matchAll(/url\("\.\/fonts\/([^"]+)"\)/g)].map((m) => m[1]))];
  assert.ok(fontRefs.length >= 14);
  for (const file of fontRefs) {
    assert.ok(fs.existsSync(path.join(rootDir, 'src/ui/fonts', file)), `missing src/ui/fonts/${file}`);
    assert.ok(fs.existsSync(path.join(rootDir, 'public/assets/fonts', file)), `missing public/assets/fonts/${file}`);
  }
});

test('Drive Now shares region cards across layouts and steps in visible order', () => {
  const markup = forzaMapHubMarkup();
  const ids = [...markup.matchAll(/data-act="map-preview" data-map="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids.sort(), Object.keys(MAPS).sort());
  assert.equal(markup.match(/data-act="region-step"/g)?.length, 2);
  assert.ok(!markup.includes('data-region-select'));

  // Alpine is active, Mussoorie is open and PaperRazzi is locked.
  const card = (map, order) => ({
    dataset: { map }, style: { order }, classList: { contains: () => map === 'alpine' },
  });
  const cards = [card('mussoorie', '2'), card('paper', '103'), card('alpine', '1')];
  const hud = { el: { querySelectorAll: () => cards }, previewMap(id) { this.preview = id; } };
  Hud.prototype.stepRegion.call(hud, 1);
  assert.equal(hud.preview, 'mussoorie');
  Hud.prototype.stepRegion.call(hud, -1);
  assert.equal(hud.preview, 'paper');
  let focused;
  cards[2].focus = () => { focused = 'alpine'; };
  Hud.prototype.stepRegion.call(hud, 1, cards[1]);
  assert.equal(hud.preview, 'alpine');
  assert.equal(focused, 'alpine');
});

test('hud.css keeps map chooser, tabs, and garage responsive on phone portrait, phone landscape, and narrow tabs', () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const hudCss = fs.readFileSync(path.join(rootDir, 'src/ui/hud.css'), 'utf8');
  assert.ok(hudCss.includes('100dvh'), 'uses dynamic viewport height for mobile browser chrome');
  assert.ok(hudCss.includes('@media (max-width: 1080px)'), 'tablet and narrow-tab breakpoint present');
  assert.ok(hudCss.includes('@media (max-height: 540px)'), 'phone landscape and short-tab breakpoint present');
  assert.ok(hudCss.includes('touch-action: none'), '3D garage stage handles touch orbit without page scroll');
  assert.ok(hudCss.includes('.sdh-forza-drone .sdh-map-shot { width: 100%; height: 100%;'), 'drone preview fits container');
  assert.ok(hudCss.includes('.sdh-map-buy'), 'map unlock CTA styling present');
});

test('adaptive hardware quality detection, underglow slot caps, and idle Effects fast path', () => {
  assert.equal(detectInitialQuality({ capabilities: { maxTextureSize: 2048 } }), 'Low');
  assert.equal(
    detectInitialQuality({
      capabilities: { maxTextureSize: 8192 },
      getContext: () => ({
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }),
        getParameter: () => 'Google SwiftShader Subzero',
      }),
    }),
    'Low',
  );
  assert.equal(QUALITY_PRESETS.Low.underglowCars, 1);
  assert.equal(QUALITY_PRESETS.Low.wildlife, false);
  assert.equal(QUALITY_PRESETS.High.underglowCars, 6);

  underglowFrame.setMaxCars(0);
  underglowFrame.begin();
  assert.equal(underglowFrame.full, true);
  assert.equal(underglowFrame.push({ writeUnderglow: () => true }), false);
  underglowFrame.end();
  underglowFrame.setMaxCars(6);

  const fx = new Effects(new THREE.Scene());
  fx.setQuality(QUALITY_PRESETS.Low);
  const posAttr = fx.particles.geometry.attributes.position;
  const ver0 = posAttr.version;
  fx.update(1 / 60);
  assert.equal(posAttr.version, ver0, 'idle Effects.update skips GPU buffer uploads');
  fx.spawn('smoke', 0, 1, 0, 0, 0, 0);
  assert.equal(fx.particlesAlive, 1);
  fx.update(1 / 60);
  assert.equal(posAttr.version, ver0 + 1, 'active particle updates upload once');
  fx.update(10);
  assert.equal(fx.particlesAlive, 0);
  const verDone = posAttr.version;
  fx.update(1 / 60);
  assert.equal(posAttr.version, verDone, 'settled Effects returns to zero GPU uploads');
  fx.dispose();
  trimCarModels(['hatch']);
});

test('each grounded tyre emits its surface palette on slides and landings', () => {
  const fx = new Effects(new THREE.Scene());
  const forward = new THREE.Vector3(0, 0, -1);
  const state = { speed: 22, velocity: forward.clone().multiplyScalar(22), forward, right: new THREE.Vector3(1, 0, 0), landing: 5 };
  const palettes = [
    [[SURFACE.ASPHALT, SURFACE.CONCRETE, SURFACE.COBBLE, SURFACE.KERB], [0.78, 0.78, 0.78]],
    [[SURFACE.MUD], [0.22, 0.125, 0.055]], [[SURFACE.DIRT, SURFACE.HARDPACK], [0.62, 0.52, 0.4]],
    [[SURFACE.GRAVEL, SURFACE.ROCK], [0.57, 0.55, 0.51]], [[SURFACE.GRASS], [0.36, 0.42, 0.24]],
    [[SURFACE.WATER], [0.75, 0.86, 0.95]], [[SURFACE.SNOW], [0.95, 0.97, 1]], [[SURFACE.WOOD], null],
  ];
  const colors = new Map(palettes.flatMap(([surfaces, rgb]) => surfaces.map(surface => [surface, rgb])));
  for (const surface of Object.values(SURFACE)) {
    state.wheels = [surface, SURFACE.ASPHALT, SURFACE.MUD, SURFACE.SNOW].map((type, i) => ({
      contact: i !== 3, slip: 2, surface: type, contactPoint: { x: i * 10, y: 0, z: 0 }, contactNormal: { x: 0, y: 1, z: 0 },
    }));
    const start = fx.cursor;
    fx.emit(0.1, state);
    const emitted = new Set();
    for (let p = start; p < fx.cursor; p++) {
      const wheel = Math.round(fx.positions[p * 3] / 10) || 0;
      const rgb = colors.get(state.wheels[wheel].surface);
      assert.deepEqual(fx.colors.slice(p * 4, p * 4 + 3), Float32Array.from(rgb));
      emitted.add(wheel);
    }
    assert.deepEqual(emitted, new Set(surface === SURFACE.WOOD ? [1, 2] : [0, 1, 2]));
  }
  fx.dispose();
});

test('live ghost split table interpolation', () => {
  const fakeWorld = {
    roads: [{ length: 100 }],
    routes: { climb: { roadId: 0, closed: false, direction: 1, startS: 0, finishS: 100, length: 100 } },
    locate: (x) => ({ roadId: 0, s: Math.max(0, Math.min(100, x)) }),
  };
  const ghostData = {
    count: 11,
    rate: 1,
    time: 10,
    positions: Float32Array.from({ length: 11 * 3 }, (_, idx) => (idx % 3 === 0 ? Math.floor(idx / 3) * 10 : 0)),
  };
  const table = buildGhostSplitTable(ghostData, fakeWorld, { id: 'climb', route: 'climb', laps: 1 });
  assert.ok(table && Math.abs(ghostTimeAtProgress(table, 0.5) - 5) < 0.05);
  assert.equal(buildGhostSplitTable(ghostData, fakeWorld, { id: 'drift', route: 'climb', laps: 0 }), null);
});

test('race, pause and timeout titles follow the region when the event layout stays the same', () => {
  const hud = Object.create(Hud.prototype);
  const field = () => ({ set(value) { this.raw = value; } });
  hud.v = {
    modeLabel: field(), lap: field(), progressOn: field(),
    rows: Array.from({ length: 3 }, () => ({
      k: field(), v: field(), show: field(), el: { classList: { remove() {}, toggle() {} } },
    })),
  };
  const pauseMode = {};
  const timeoutMode = {};
  const timeout = {
    classList: { toggle() {} },
    querySelector: selector => selector === '[data-to="mode"]' ? timeoutMode : null,
  };
  const elements = { '.sdh-pause-mode': pauseMode, '.sdh-pause-copy': {}, '.sdh-timeout': timeout };
  hud.q = selector => elements[selector];
  hud.syncPauseSteer = hud.applyScreen = () => {};

  for (const id of ['sprint', 'circuit', 'drift', 'roam']) {
    for (const map of ['paper', 'lunar', 'paper']) {
      hud.mapId = map;
      hud.modes = modesForWorld({ config: { map }, routes: { loop: {} } });
      const mode = hud.modes.find((m) => m.id === id);
      const session = { modeId: id, laps: mode.laps, timeLeft: mode.laps ? 100 : mode.timeLimit };
      if (map === 'lunar') session.modeLabel = mode.label;
      hud.setModeLayout(session);
      assert.equal(hud.v.modeLabel.raw, mode.label);
      hud.showPause();
      assert.equal(pauseMode.textContent, mode.label);
      if (mode.laps) {
        hud.showTimeoutPause({ canExtend: false });
        assert.equal(timeoutMode.textContent, mode.label);
      }
    }
  }
});

test('quiet driving: career pop-ups wait for the run to end, and the finish ticket is not doubled', () => {
  // Just the notification state of a Hud: no DOM needed.
  const hud = Object.create(Hud.prototype);
  Object.assign(hud, { heldNotify: [], notifyQueue: [], driving: false, recentToasts: new Map(), shown: [] });
  hud.el = { classList: { toggle() {} } };
  hud.pumpNotify = function () { this.shown.push(...this.notifyQueue.splice(0)); };
  const ach = (title, xp = 20) => ({ type: 'achievement', title, xp });

  hud.setDriving(true);
  hud.notify(ach('Off the Line'));
  hud.notify({ type: 'levelUp', title: 'Level 2' });
  hud.notify({ type: 'daily', title: 'Daily challenge done', xp: 200 });
  assert.equal(hud.shown.length, 0, 'nothing pops while driving');
  hud.setDriving(false, 'finish');
  assert.deepEqual(hud.shown.map((e) => e.title), ['Off the Line', 'Daily challenge done'], 'after a finish: achievements and the rest come in; the level bar is on the ticket');

  // Mid-race only warnings show; highlights marked 'keep' wait for the results screen.
  hud.shown = [];
  hud.hudMode = 'race';
  hud.toastsEl = { querySelectorAll: () => [], appendChild() { hud.toasted = (hud.toasted || 0) + 1; }, children: [], style: {} };
  hud.later = () => {};
  hud.q = () => null;
  const realDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ classList: { add() {} } }) };
  hud.setDriving(true);
  hud.toast('Lap 1  1:02.31', 'good');
  hud.toast('Speed trap cleared · +40 CR', 'good', { race: 'keep' });
  assert.equal(hud.toasted || 0, 0, 'race: good and info notices stay off the road');
  hud.toast('Off track too long', 'warn');
  assert.equal(hud.toasted, 1, 'race: warnings still show');
  globalThis.document = realDocument;
  hud.setDriving(false, 'finish');
  assert.deepEqual(hud.shown.map((e) => e.title), ['Speed trap cleared · +40 CR'], 'the kept highlight shows after the finish');
  hud.hudMode = 'calm';

  hud.shown = [];
  hud.setDriving(true);
  for (const name of ['Clean Sheet', 'Hill Runner', 'Night Owl']) hud.notify(ach(name, 50));
  hud.setDriving(false, 'menu');
  assert.equal(hud.shown.length, 1, 'quitting to the menu: one summary card, not three');
  assert.equal(hud.shown[0].title, '3 achievements');
  assert.equal(hud.shown[0].xp, 150);

  hud.shown = [];
  hud.notify(ach('In the garage'));
  assert.equal(hud.shown.length, 1, 'outside a run pop-ups show straight away');
});

test('Mussoorie is the default map and valid map preferences survive normalization', () => {
  assert.equal(DEFAULT_MAP, 'mussoorie');
  assert.equal(MAPS.paper.label, 'PaperRazzi');
  assert.equal(DEFAULT_SETTINGS.map, 'mussoorie');
  assert.equal(normalizeSettings({}).map, 'mussoorie');
  assert.equal(normalizeSettings({ map: 'nowhere' }).map, 'mussoorie');
  assert.equal(normalizeSettings({ map: 'paper' }).map, 'paper');
  assert.equal(normalizeSettings({ map: 'alpine' }).map, 'alpine');
});

test('the PaperRazzi Day/Dusk/Night key (L) is free of every driving binding', () => {
  for (const [action, keys] of Object.entries(KEY_BINDINGS)) assert.ok(!keys.includes('KeyL'), `${action} uses KeyL`);
});

console.log(`\n${passed} passed`);

test('daily rewards countdown runs to the next UTC midnight', () => {
  assert.equal(untilUtcMidnight(Date.UTC(2026, 11, 1, 18, 48, 0)), '5h 12m');
  assert.equal(untilUtcMidnight(Date.UTC(2026, 11, 1, 23, 50, 0)), '10m');
});

test('hud.css and apex.css enforce mobile portrait and short landscape overflow safeguards', () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const hudCss = fs.readFileSync(path.join(rootDir, 'src/ui/hud.css'), 'utf8');
  const apexCss = fs.readFileSync(path.join(rootDir, 'src/game/apex.css'), 'utf8');

  const safeguardsIdx = hudCss.indexOf('MOBILE & RESPONSIVE OVERFLOW SAFEGUARDS');
  assert.ok(safeguardsIdx !== -1, 'mobile safeguards section present at tail of hud.css');
  const tail = hudCss.slice(safeguardsIdx);

  // Desktop 2-col .sdh-forza-grid must not win over <=1080px responsive rule
  const desktopForzaIdx = hudCss.lastIndexOf('grid-template-columns: minmax(19em, 1fr)');
  assert.ok(desktopForzaIdx !== -1, 'found baseline desktop .sdh-forza-grid rule');
  const tabletMediaIdx = hudCss.lastIndexOf('@media (max-width: 1080px)');
  assert.ok(tabletMediaIdx > safeguardsIdx && tabletMediaIdx > desktopForzaIdx, '1080px media query overrides desktop .sdh-forza-grid');
  assert.match(tail, /@media \(max-width: 1080px\)[\s\S]*?\.sdh \.sdh-forza-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);

  // Root & dialog scroll containment
  assert.match(tail, /\.sdh\s*\{[\s\S]*?max-width:\s*100vw;[\s\S]*?overflow:\s*hidden;/);
  assert.match(tail, /\.sdh \.sdh-dialog-card\s*\{[\s\S]*?max-height:\s*calc\(100dvh - 20px\);[\s\S]*?overflow-y:\s*auto;/);

  // Narrow portrait & check-in modal rules
  assert.match(tail, /@media \(max-width: 760px\)[\s\S]*?\.sdh \.sdh-hub-pills[\s\S]*?flex-wrap:\s*wrap/);
  assert.match(tail, /@media \(max-width: 760px\)[\s\S]*?\.sdh \.sdh-hub-driver-meta\s*\{[\s\S]*?display:\s*flex;/);
  assert.match(tail, /@media \(max-width: 760px\)[\s\S]*?\.sdh \.sdh-home-next\s*\{[\s\S]*?min-width:\s*0;/);
  assert.match(tail, /@media \(max-width: 760px\)[\s\S]*?\.sdh \.sdh-garage-view\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(tail, /@media \(max-width: 560px\)[\s\S]*?\.sdh \.sdh-checkin-track[\s\S]*?repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(tail, /@media \(max-width: 480px\)[\s\S]*?\.sdh \.sdt-steer\s*\{\s*width:\s*clamp\(132px,\s*38vw,\s*190px\);/);
  assert.match(tail, /@media \(max-width: 390px\)[\s\S]*?\.sdh \.sdh-checkin-track[\s\S]*?repeat\(2,\s*minmax\(0,\s*1fr\)\)/);

  // Short phone landscape menu scrolling & side-by-side layout when wide enough
  assert.match(tail, /@media \(max-height: 540px\)[\s\S]*?\.sdh \.sdh-home-left[\s\S]*?overflow-y:\s*auto;/);
  assert.match(tail, /@media \(max-height: 540px\) and \(min-width: 540px\)/);
  assert.match(tail, /@media \(max-aspect-ratio: 1\/1\), \(max-width: 539px\)[\s\S]*?\.sdh \.sdh-home-view[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.doesNotMatch(hudCss, /@media \(max-height: 540px\)\s*\{[^}]*\.sdh-home-logo[^}]*display:\s*none/);

  // Overlay containment in apex.css
  assert.ok(apexCss.includes('max-width:min(320px,calc(100vw - 24px))'), 'apex photo panel caps width within narrow mobile screens');

  // Tuning cards and comparisons stay visible at the compact breakpoints.
  assert.match(hudCss, /GARAGE \/\/ TUNING SHOP OVERHAUL[\s\S]*?\.sdh-tune-stats[\s\S]*?\.sdh-upg-card/);
  assert.match(hudCss, /@media \(max-width: 760px\), \(max-aspect-ratio: 1\/1\)[\s\S]*?\.sdh \.sdh-garage-view\.is-tuning \.sdh-tune-dyno/);

  assert.doesNotMatch(hudCss, /\.sdh-upg-art[^{]*\{[^}]*display:\s*none/);
  // CrazyGames ad veil is outside .sdh-loading and Events grid maintains >=300px banner column on tablet
  const hudSrc = fs.readFileSync(path.join(rootDir, 'src/ui/Hud.js'), 'utf8');
  const garageSrc = fs.readFileSync(path.join(rootDir, 'src/ui/GarageUi.js'), 'utf8');
  const loadingEnd = hudSrc.indexOf('</div>\n      <div class="sdh-ad-veil"');
  assert.ok(loadingEnd !== -1, 'sdh-ad-veil sits outside .sdh-loading wrapper');
  assert.ok(hudCss.includes('minmax(328px, 0.9fr)'), 'Events left panel preserves >=300px inner width for 300x250 banner');
  assert.ok(hudSrc.includes('IS_CG_ADS'), 'all banner slots gate on IS_CG_ADS (__CG_ADS__)');
  // CrazyGames review: no banner on Drive Now (map/stage select), a screen players leave within seconds.
  assert.ok(!garageSrc.includes('sdh-banner-slot') && !hudSrc.includes('sd-banner-map'), 'Drive Now carries no banner');
  assert.ok(hudSrc.includes("toggle('muted', 'Mute audio'"), 'settings includes clickable mute audio toggle');
  assert.ok(hudSrc.includes("toggle('vibration', 'Controller vibration'"), 'settings includes controller vibration toggle');
  assert.ok(hudSrc.includes("slider('vibrationStrength', 'Vibration intensity'"), 'settings includes vibration intensity slider');
  assert.ok(hudSrc.includes('<div class="sdh-nitro"><span class="sdh-k">${ICON.nitro}<span>N₂O</span></span>'), 'HUD nitro bar includes N2O SVG icon');
  assert.match(hudCss, /\.sdh \.sdh-banner-slot\s*\{[\s\S]*?max-width:\s*min\(100%,\s*300px\);[\s\S]*?height:\s*250px;[\s\S]*?flex:\s*none;/);
  assert.match(hudCss, /@media \(max-width: 760px\), \(max-height: 560px\)\s*\{[\s\S]*?\.sdh \.sdh-banner-slot,[\s\S]*?height:\s*50px;/);
  assert.equal(MULTIPLAYER_COMING_SOON, true, 'multiplayer is flagged as Coming Soon');
  assert.ok(hudCss.includes('.sdh.is-mp-soon') && hudCss.includes('.sdh-party-soon'), 'hud.css styles multiplayer Coming Soon view');
  assert.ok(hudCss.includes('.sdh-rim-svg-badge') && hudCss.includes('.sdh-rim-showcase') && hudCss.includes('.sdh-cos-swatch.is-neon.is-dual'), 'hud.css styles rim showcase icons and dual neons');
  const headerHtml = hubHeaderMarkup('t', '<span></span>');
  const homeHtml = homeHubMarkup();
  assert.ok(headerHtml.includes('SOON') && !headerHtml.includes('sdh-hub-convoy'), 'hub header marks Driver Club SOON and hides convoy button');
  assert.ok(homeHtml.includes('DRIVER CLUB <em class="sdh-soon-badge">SOON</em>'), 'home menu marks Driver Club SOON');
  const partyPanelHtml = Hud.prototype.partyMarkup.call({ uid: 't' });
  assert.ok(partyPanelHtml.includes('COMING SOON') && partyPanelHtml.includes('sdh-party-soon') && !partyPanelHtml.includes('sdh-party-create'), 'Driver Club panel renders Coming Soon card');
});

test('Hud.applyScreen syncs banner only after panel is marked open and views updated', () => {
  const mkCls = () => {
    const set = new Set();
    return {
      toggle: (c, f) => (f === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : (f ? set.add(c) : set.delete(c))),
      has: (c) => set.has(c),
    };
  };
  const menuPanel = { classList: mkCls(), toggleAttribute() {}, setAttribute() {}, querySelector: () => null };
  const lbPanel = { classList: mkCls(), toggleAttribute() {}, setAttribute() {}, querySelector: () => null };
  const mapView = { dataset: { hubView: 'map' }, hidden: true };
  const eventsView = { dataset: { hubView: 'events' }, hidden: true };
  let openStateOnBannerCall = null;
  let viewHiddenOnBannerCall = null;
  const hud = Object.create(Hud.prototype);
  Object.assign(hud, {
    screen: 'menu',
    sub: 'leaderboard',
    hubTab: 'map',
    currentPanel: null,
    adBlocking: false,
    loadingActive: false,
    dialogOpen: false,
    checkinOpen: false,
    bannerId: null,
    bannerVisible: false,
    el: {
      dataset: {},
      classList: mkCls(),
      contains: () => false,
      querySelectorAll: (sel) => (sel === '.sdh-panel' ? [menuPanel, lbPanel] : sel === '[data-hub-view]' ? [mapView, eventsView] : []),
    },
    raceEl: { toggleAttribute() {} },
    q: (sel) => (sel === '[data-panel="menu"]' ? menuPanel : sel === '[data-panel="leaderboard"]' ? lbPanel : null),
    renderHubChrome() {},
    pauseMapClip() {},
    activeBannerId: () => (hud.sub === 'leaderboard' ? 'sd-banner-leaderboard' : null),
    onBannerVisible: (nextId) => {
      if (nextId === 'sd-banner-leaderboard') {
        openStateOnBannerCall = lbPanel.classList.has('is-open');
        viewHiddenOnBannerCall = mapView.hidden;
      }
    },
  });
  hud.applyScreen(false);
  assert.equal(openStateOnBannerCall, true, 'panel receives is-open before banner request fires');
  assert.equal(viewHiddenOnBannerCall, false, 'hub views update hidden state before banner request fires');
});

test('returning to the equipped car only previews it unless cancelling a trial', () => {
  const calls = [];
  const hud = Object.assign(Object.create(Hud.prototype), {
    garage: { selected: { car: 'hatch' } },
    garageCarEntry: id => ({ unlocked: id === 'hatch' }),
    onPreviewCar: id => calls.push(['preview', id]),
    onCosmetic: (slot, id) => calls.push([slot, id]),
    renderGarageShowcase() {},
  });
  hud.selectCarInGarage('gt');
  hud.selectCarInGarage('hatch');
  hud.garage.trialCar = 'gt';
  hud.selectCarInGarage('hatch');
  assert.deepEqual(calls, [['preview', 'gt'], ['preview', 'hatch'], ['car', 'hatch']]);
});
