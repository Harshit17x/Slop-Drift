import * as THREE from 'three';
import {
  CONFIG, MODES, MULTIPLAYER_COMING_SOON, SURFACE_PROPS, detectInitialQuality, getMode, getPaint, isSoftwareRenderer, getQualityPreset, modesForWorld, neonLevel, nextAutoQuality,
  hasSavedSettings, loadRecords, loadSettings, normalizeSettings, saveRecords, saveSettings,
} from '../config.js';
import { clamp } from './math.js';
import { rewardAccess } from '../platform/rewardAccess.js';
import { bendAhead, drivingCue } from '../game/roadCoach.js';
import { RoadPasses } from '../audio/driveCues.js';
import { MillExit, millKey } from '../game/MillExit.js';
import { formatSpeed, localizeUnits } from '../ui/units.js';
import { loadSkinTexture, setCarPaintQuality } from '../render/carPaintShader.js';
import { nextFrame } from './yield.js';
import { prefetchMap } from './prefetch.js';
import { World } from '../world/World.js';
import { DEFAULT_MAP, getMap, loadMapData, MAPS } from '../world/maps.js';
import { RENDER_SCALE, TOUCH_PIXEL_CAP, createRenderScale, pixelRatioBounds, stepRenderScale } from './renderScale.js';
import { mergeProfiles } from '../platform/progressStorage.js';
import { attachCloudSave, cloudSaveAttached, saveStore, savesAreCloudOnly, setRacing, suspendForAccountChange } from '../platform/saveStore.js';
import { endRun, startRun, track } from '../net/telemetry.js';
import { challengeSetup, challengeUrl, challengeParams, compareChallenge, storeChallenge, storedChallenge, takeChallenge } from '../game/challenge.js';
import { DriftLesson, LESSON_STEPS } from '../game/driftLesson.js';
import { GhostPlayer } from '../ghost/GhostPlayer.js';
import { weeklyEvent, LOANER_ASSISTS } from '../net/WeeklyLoaner.js';
import { ReplayClip } from '../game/ReplayClip.js';
import { lapWindow, planShots, shotAt, shotCamera } from '../game/replayDirector.js';
import { Vehicle } from '../vehicle/Vehicle.js';
import { GhostCar } from '../render/GhostCar.js';
import { PaperPractice, HandlingTask, paperSectors, describeSector, TASKS } from '../game/PaperPractice.js';
import { DriftScorer } from '../vehicle/DriftScorer.js';
import { OFF_TRACK_RESET, RaceSession } from '../game/RaceSession.js';
import { synthWaves } from '../audio/engineSynth.js';
import { upgradeSound } from '../audio/upgradeSound.js';
import { AudioEngine } from '../audio/AudioEngine.js';
import { Input } from '../input/Input.js';
import { ControllerHaptics } from '../input/ControllerHaptics.js';
import { Hud, formatDelta, formatTime } from '../ui/Hud.js';
import { TerrainView } from '../render/TerrainView.js';
import { WASHOUT, inWashout } from '../world/jungleStage.js';
import { BRIDGE } from '../world/Jungle.js';
import { RoadView } from '../render/RoadView.js';
import { Scenery } from '../render/Scenery.js';
import { ClipZones } from '../render/ClipZones.js';
import { SpeedTraps } from '../render/SpeedTraps.js';
import { Atmosphere, paperSunDirection } from '../render/Atmosphere.js';
import { warmCockpit } from '../render/cockpitPass.js';
import { CarVisual } from '../render/CarVisual.js';
import { CarReflections } from '../render/CarReflections.js';
import { CameraRig, cameraModesFor } from '../render/CameraRig.js';
import { Effects } from '../render/Effects.js';
import { SpeedBlur } from '../render/SpeedBlur.js';
import { CarDamage } from '../render/CarDamage.js';
import { Career, formatTarget } from '../meta/Career.js';
import { extraTimeSecondsFor, raceTimeLimitFor, trackTimeOfDay } from '../meta/catalog.js';
import { trackKey } from '../meta/trackKey.js';
import { MetaLayer } from '../game/MetaLayer.js';
import { NetClient } from '../net/NetClient.js';
import { Leaderboard } from '../net/Leaderboard.js';
import { RemotePlayers } from '../render/RemotePlayers.js';
import { patchUnderglowTree, underglowFrame } from '../render/underglowLight.js';
import { loadCarModels, hasCarModel, trimCarModels } from '../render/ModelCar.js';
import { CARS, getCar } from '../vehicle/cars.js';
import { applyCarUpgrades, effectiveClassInfo } from '../vehicle/upgradeTuning.js';
import { allTracksFinished, isRoamOpen, isTrackOpen, nextUnfinishedTrack, trackBefore } from '../meta/trackLock.js';
import { PartyRace, syncPartyClock } from '../game/PartyRace.js';
import { Traffic, NEAR_MISS_BONUS } from '../game/Traffic.js';
import { CrazyGamesPlatform } from '../platform/CrazyGames.js';

// Parks the car (menu, countdown). Handbrake only: holding the brake pedal at a standstill would
// select reverse, and the race would then start in R.
const REV_PREVIEW = Object.freeze({ revPreview: true });
const HOLD = Object.freeze({ throttle: 0, brake: 0, steer: 0, handbrake: true, boost: false, shift: 0 });

/**
 * Owns the frame loop and the game state machine:
 *   loading -> menu -> countdown -> running <-> paused -> finished -> menu
 * Everything else (world, vehicle, session, views, HUD, audio) is a collaborator it wires together.
 */
/** Forward gears as numbers for comparing shifts ('N' and 'R' rank lowest). */
function gearRank(gear) {
  const n = Number(gear);
  return Number.isFinite(n) ? n : 0;
}

const HOLLOW_TOD_KEY = 'slop-drift-hollow-tod';
// PaperRazzi's in-map look switch (Game.cyclePaperTimeOfDay): Atmosphere's look → the next one, and its toast.
const PAPER_LOOK_NEXT = Object.freeze({ day: 'sunset', sunset: 'night', night: 'day' });
const PAPER_LOOK_LABEL = Object.freeze({ day: 'Day', sunset: 'Dusk', night: 'Night' });
// Paper Vale's bloom per look (Game.tuneBloomForMap); LiveBloom's shared looks are 0.16/0.35/0.97 and 0.4/0.45/0.8.
const PAPER_BLOOM = Object.freeze({
  day: Object.freeze({ strength: 0.12, radius: 0.35, threshold: 0.98 }),
  sunset: Object.freeze({ strength: 0.2, radius: 0.4, threshold: 0.94 }),
  night: Object.freeze({ strength: 0.5, radius: 0.5, threshold: 0.74 }),
});
/** Career save key (src/meta/Career.js STORAGE_KEY). */
const CAREER_KEY = 'slop-drift-profile-v1';
function readHollowTodOverride() {
  return saveStore.getItem(HOLLOW_TOD_KEY) || null;
}
function writeHollowTodOverride(tod) {
  if (tod) saveStore.setItem(HOLLOW_TOD_KEY, tod);
  else saveStore.removeItem(HOLLOW_TOD_KEY);
}

/** Cache key for a built car: the same car on a different wheel layout (upgrades) is a different build. */
function carVisualKey(carId, layout) {
  return `${carId}|${layout.map((w) => `${w.x.toFixed(3)},${w.y.toFixed(3)},${w.z.toFixed(3)}`).join(';')}`;
}

const IS_CRAZY_BUILD = typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__;

function mapHour(map, world, hour) {
  if (map?.id === 'tokyo') return 'night';
  if (map?.id === 'sakura') return 'sunset';
  if (map?.id === 'fujimi' || world?.apex || world?.lunar) return 'day';
  return hour;
}

function syncMusicVolume(game, settings = game.settings) {
  game.audio?.setMusicVolume?.(game.state === 'running' ? settings.drivingMusicVolume : settings.musicVolume);
}

export class Game {
  /**
   * @param {HTMLElement} root
   * @param {{platform?: CrazyGamesPlatform}} [options]  platform: an SDK wrapper main.js already started, so the
   *   CrazyGames save is attached before anything is read from it.
   */
  constructor(root, { platform = null } = {}) {
    this.carReflections = new CarReflections();
    this.root = root;
    const hadSavedSettings = hasSavedSettings();
    this.settings = loadSettings();
    if (!hadSavedSettings && IS_CRAZY_BUILD) {
      this.settings = { ...this.settings, startGate: false };
    }
    /** Phones and tablets: menus draw at ~30 fps (onFrame) and motion blur starts off (a full extra screen pass). */
    this.touchDevice = Boolean(globalThis.matchMedia?.('(pointer: coarse)')?.matches);
    if (!hadSavedSettings && this.touchDevice) this.settings = { ...this.settings, motionBlur: false };
    // Resolve access before loading records, prefetching assets or constructing the world.
    this.career = new Career({ mapId: DEFAULT_MAP });
    this.linkedChallenge = takeChallenge();
    const requested = this.linkedChallenge?.map;
    const saved = this.settings.map;
    const startMap = this.career.isMapUnlocked(requested) ? requested
      : this.career.isMapUnlocked(saved) ? saved : DEFAULT_MAP;
    if (startMap !== saved) this.settings = saveSettings({ ...this.settings, map: startMap });
    if (this.settings.map === 'hollow') {
      const override = readHollowTodOverride();
      this.settings = { ...this.settings, timeOfDay: override || 'night' };
    }
    this.records = loadRecords(this.settings.map); // this map's records, keyed by mode id
    this.platform = platform || new CrazyGamesPlatform();
    // Ad-block detection lands late; refresh all views so every rewarded CTA hides as soon as it does.
    this.platform.onAdblock = () => this.meta?.refreshAll?.();
    this.state = 'loading';
    this.mode = MODES[0];
    this.session = null;
    this.nitro = 0; // earned by drifting
    this.countdown = 0;
    this.countdownShown = '';
    this.goTimer = 0;
    this.stuckTimer = 0;
    this.headlightsWanted = 0; // 0 off, 1 low beam, 2 high beam (H)
    this.debugVisible = false;
    this.garageOrbit = { yaw: 0, pitch: 0.08, dragging: false };
    this.garageRev = null;
    this.partOrbit = { yaw: 0, pitch: 0 };
    this.engineFocus = new THREE.Vector3();
    this.engineOrbit = { yaw: -.42, pitch: .62, dragging: false };
    /** Home: the car turns in place under a fixed camera; drag adds to the spin. */
    this.homeSpin = { yaw: 0, dragging: false };
    this.lastTime = 0;
    this.fps = 60;
    this.pose = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } };
    this.location = {};
    this.controls = { throttle: 0, brake: 0, steer: 0, steerPull: 0, analogSteer: false, handbrake: false, boost: false, shift: 0 };
    this.audioFlags = { drifting: false, boosting: false, paused: false };
    this.hudFrame = {
      speedKmh: 0, gear: 'N', rpm: 0, rpmMax: 7200, throttle: 0, brake: 0, boost: 100, boosting: false,
      surface: 'asphalt', position: { x: 0, z: 0 }, heading: 0, altitude: 0, grade: 0,
      drift: null, session: null, ghostDelta: null, camera: 'CHASE', debug: '',
    };
    this.onFrame = this.onFrame.bind(this);
    this.onResize = this.onResize.bind(this);
    this._cloudAttached = false;
    this.platformUser = null;
    this.adBlocking = false;
    this.sessionFinishes = 0;
    this.disposed = false;
    this.courseClips = [];
    this.courseTraps = [];
    // Stop local inputs on focus loss. Party time stays tied to the shared GO timestamp.
    // CrazyGames: focus loss is the platform's to report, so these pauses send no gameplayStop (pause({ focusLoss })).
    this.onVisibility = () => {
      if (document.hidden && this.clip?.rec) {
        this.clip.clear();
        if (this.replay) this.replay.exportStart = null;
        this.hud.setExport('idle');
      }
      if (document.hidden) this.haptics?.silence?.();
      if (!document.hidden) return;
      this.pause({ focusLoss: true });
    };
    this.onWindowBlur = () => {
      this.haptics?.silence?.();
      this.pause({ focusLoss: true });
    };
  }

  // ---------------------------------------------------------------- startup

  async init() {
    this.platform.loadingStart();
    const platformReady = this.platform.init().catch(() => {});
    this.createRenderer();
    this.hud = new Hud(this.root, { settings: this.settings, modes: MODES, records: this.records });
    this.hud.lowPowerLoading = this.autoQuality === 'Low';
    this.hud.setStageMode?.('3d');
    this.hud.showLoading(0, 'Starting up');
    this.input = new Input({ root: this.root, touchRoot: this.hud.touchRoot });
    this.input.onMouseLookUnavailable = () => this.hud.toast('Mouse capture unavailable. Hold the right mouse button to look around.', 'info');
    this.haptics = new ControllerHaptics({
      enabled: this.settings.vibration,
      intensity: this.settings.vibrationStrength,
    });
    this.input.onGamepadDisconnect = (pad) => this.haptics?.onPadDisconnected?.(pad);
    this.input.onInputDeviceChange = (device) => {
      if (device !== 'gamepad') this.haptics?.silence?.();
    };
    this.audio = new AudioEngine(this.settings);
    this.platform.addMuteListener((muted) => this.audio.setPlatformMuted(muted));
    this.platform.addAuthListener?.((user) => this.applyPlatformIdentity(user));
    this.bindHud();
    this.bindAudioUnlock();
    await nextFrame();

    // Seconds spent in each loading stage, shown in the debug panel.
    this.loadTimings = [];
    let stageLabel = 'Starting up';
    let stageStart = performance.now();
    const mark = (label) => {
      const now = performance.now();
      if (label !== stageLabel) {
        this.loadTimings.push([stageLabel, Math.round(now - stageStart)]);
        stageLabel = label;
        stageStart = now;
      }
    };

    // Keep the GPU-aware Auto choice from createRenderer, including software renderers.
    this.autoSample = { time: 0, frames: 0 };
    this.renderScale = createRenderScale();
    this.contextLost = false;
    const progress = (fraction, label) => {
      mark(label);
      this.hud.showLoading(fraction, label);
    };
    // Start the map's downloads (scenery GLBs, code chunks, the car) now so they overlap the world build.
    prefetchMap(getMap(this.settings.map), this.startCarId());
    loadSkinTexture(getPaint(this.career.activePaintId?.() || this.career.profile.cosmetics.paint).skinUrl);
    await this.loadWorld(this.settings.map, progress);
    // The SDK has had the whole world build to start; give it a little longer, and also attach whenever init settles later.
    await Promise.race([platformReady, new Promise((resolve) => setTimeout(resolve, 2500))]);
    this.useCloudSave();
    this.usePlatformName();
    platformReady.then(() => this.whenInMenu(() => {
      // A slow SDK: its save and account arrive now. Never mid-race (career/settings would reload under it).
      if (this.disposed) return;
      if (!this._cloudAttached) this.useCloudSave();
      this.usePlatformName();
      this.meta?.refreshAll?.();
      if (this.state === 'menu') this.startFreshPlayer();
      if (!MULTIPLAYER_COMING_SOON && this.platform.isInstantMultiplayer && this.state === 'menu' && !this.partyRace?.inParty && !this.linkedChallenge) {
        if (this.partyRace?.net && this.partyRace.createParty?.()) this.hud.openParty?.();
      }
    }));
    // CrazyGames delivers challenge links as invite params, which exist only once its SDK is up.
    const invited = takeChallenge(this.platform) || this.linkedChallenge;
    const lockedInvite = invited && !this.career.isMapUnlocked(invited.map);
    this.linkedChallenge = lockedInvite ? null : invited;
    if (this.linkedChallenge && invited.map !== this.map.id) {
      // Only the world is built so far: build the invited map's world instead (no page reload).
      this.settings = { ...this.settings, map: invited.map };
      saveSettings(this.settings);
      this.records = loadRecords(invited.map);
      this.hud.setRecords(this.records);
      prefetchMap(getMap(invited.map), this.startCarId());
      await this.loadWorld(invited.map, progress);
    }
    if (this.linkedChallenge) {
      track('challenge_open', { map: this.linkedChallenge.map, mode: this.linkedChallenge.mode, named: Boolean(this.linkedChallenge.by) });
    }
    this.challenge = this.playableChallenge();
    this.lesson = new DriftLesson(saveStore, { experienced: (this.career.profile.stats?.finishes || 0) >= 3 });

    await this.buildMapViews(progress);
    mark('Ready');
    let gpu = '';
    try {
      const gl = this.renderer.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).slice(0, 120);
    } catch { /* telemetry only */ }
    track('boot', { map: this.map.id, quality: this.autoQuality, gpu, stages: this.loadTimings });
    await this.finishMap();
    this.enterMenu();
    this.onResize();
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.hud.showLoading(0.99, 'Preparing graphics');
    await this.prewarmShaders();
    warmCockpit(this.renderer, this.scene, this.car.cockpit);
    this.hud.showLoading(1, 'Ready');
    await nextFrame();
    this.platform.loadingStop();
    const partyBooted = MULTIPLAYER_COMING_SOON ? false : this.partyRace?.boot();
    // After loading: Home, the car turning in place behind the main menu. Its "next" card carries the title
    // intent (a friend's challenge, a new player's first race, today's challenge or the next event).
    this.hud.setTitleIntent?.(this.titleIntent());
    this.hud.hideLoading();
    if (!partyBooted) {
      this.hud.setHubTab?.('home');
      // Cut straight to the home shot: blending from the camera's loading-time spot flies through the hillside.
      this.cameraRig.blendTime = 1;
      this.cameraRig.snap();
    }
    this.lastTime = performance.now();
    this.frameHandle = requestAnimationFrame(this.onFrame);
    this.freshStartAllowed = !partyBooted;
    this.startFreshPlayer();
    if (lockedInvite) this.hud.toast(`${MAPS[invited.map].label} requires ${this.career.mapRequirementText(invited.map)}`, 'info');
    return this;
  }

  /**
   * A player with no finished race skips the main menu: the game opens on the grid of their first event
   * (or a friend's challenge they followed a link for). Returns whether a run started.
   */
  startFreshPlayer() {
    // Once per session, and never after the player has started something themself (or joined a party).
    if (!this.freshStartAllowed || this.playerActed || this.state !== 'menu') return false;
    // CrazyGames: only once the account save is in, or a returning player on a slow SDK looks brand new.
    // The late attach (init's platformReady task) asks again.
    if (IS_CRAZY_BUILD && !cloudSaveAttached()) return false;
    this.freshStartAllowed = false;
    if ((this.career?.profile.stats?.finishes || 0) > 0) return false;
    const intent = this.titleIntent();
    if (intent.id === 'challenge') this.startChallenge();
    else if (intent.id === 'first') this.startFirstDrive();
    else if (this.map.id === 'hollow' && this.takeFreeRoam()) this.startFirstDrive();
    else return false;
    track('title_roam', { intent: intent.id, auto: true });
    return true;
  }

  /** Run now in the menu (or while loading), else the next time the player is back in the menu. */
  whenInMenu(task) {
    if (this.state === 'menu' || this.state === 'loading') task();
    else (this.menuTasks ||= []).push(task);
  }


  // ---------------------------------------------------------------- the map (rebuilt in place on a switch)

  /** Survey data and terrain/roads for an unlocked map. */
  async loadWorld(mapId, progress) {
    this.map = getMap(mapId);
    // A map with its own opening light keeps its look separate from the other maps' saved hour.
    if (this.map.defaultTimeOfDay) {
      this.sharedTimeOfDay ??= this.settings.timeOfDay;
      this.settings = { ...this.settings, map: mapId, timeOfDay: this.map.defaultTimeOfDay };
    } else if (this.sharedTimeOfDay) {
      // Party travel can call switchMap directly without the map picker's applySettings step.
      this.settings = { ...this.settings, map: mapId, timeOfDay: this.sharedTimeOfDay };
      this.sharedTimeOfDay = null;
    }
    let mapData = null;
    if (this.map.assets) {
      progress(0.01, 'Reading the survey');
      try {
        mapData = await loadMapData(this.map);
      } catch (error) {
        // An asset failure must not put a new driver on a locked Alpine track.
        const fallback = this.career.isMapUnlocked('alpine') ? 'alpine' : DEFAULT_MAP;
        if (mapId === fallback) throw new Error(`Could not load ${this.map.label}. Reload to try again.`, { cause: error });
        console.warn(`Could not load ${this.map.label}, opening ${MAPS[fallback].label}`, error);
        this.settings.map = fallback;
        this.records = loadRecords(fallback);
        this.hud.setRecords(this.records);
        return this.loadWorld(fallback, progress);
      }
    }
    this.world = new World(this.map.config, mapData);
    await this.world.build((fraction, label) => progress(fraction * 0.72, label));
    // Only the events this map has roads for (no Nag Tibba events on Alpine).
    this.modes = modesForWorld(this.world);
    this.hud.setModes(this.modes);
  }

  /** Everything drawn for the current world, plus the player's car. Views are built one per frame. */
  async buildMapViews(progress) {
    const activeQuality = getQualityPreset(this.settings.quality, this.autoQuality);
    const stages = [
      ['Shaping the terrain', async () => { if(this.map.id==='tokyo'||this.map.id==='fujimi') return; this.terrain = new TerrainView({ world: this.world, quality: activeQuality, pause: nextFrame }); await this.terrain.ready; this.scene.add(this.terrain.group); }],
      ['Filling the lake', async () => {
        if (this.world.lunar) return;
        const { WaterView } = await import('../render/WaterView.js');
        this.water = new WaterView({ world: this.world });
        this.scene.add(this.water.group);
      }],
      ['Paving the roads', async () => { const RoadRenderer=this.world.apex?(await import('../render/ApexCircuitSurface.js')).ApexCircuitSurface:RoadView; this.roads = new RoadRenderer({ world: this.world, quality: activeQuality, anisotropy: activeQuality.anisotropy ?? 8 }); this.scene.add(this.roads.group); }],
      ['Building the town', async () => {
        if (!this.map.assets?.props) return;
        const { Landmarks } = await import('../render/Landmarks.js');
        this.landmarks = new Landmarks({ world: this.world, quality: activeQuality });
        try {
          await this.landmarks.load(this.map.assets.props);
          this.scene.add(this.landmarks.group);
        } catch (error) {
          console.error('Could not load the map buildings', error);
          this.landmarks = null;
        }
      }],
      ['Building roadside scenery', async () => {
        let Forest;
        if (this.map.id === 'tokyo') ({ TokyoCity: Forest } = await import('../render/TokyoCity.js'));
        else if (this.map.id === 'fujimi') ({ FujimiScene: Forest } = await import('../render/FujimiScene.js'));
        else if (this.map.id === 'hollow') ({ HollowCreekTown: Forest } = await import('../render/HollowCreekTown.js'));
        else if (this.map.id === 'sakura') ({ SakuraScene: Forest } = await import('../render/SakuraScene.js'));
        else if (this.map.id === 'paper') ({ PaperScene: Forest } = await import('../render/PaperScene.js'));
        else if (this.map.id === 'lunar') ({ LunarScene: Forest } = await import('../render/LunarScene.js'));
        else if (this.map.id === 'clay') ({ ClayScene: Forest } = await import('../render/ClayScene.js'));
        else if (this.map.id === 'pixel') {
          ({ PixelScene: Forest } = await import('../render/PixelScene.js'));
          const { PixelPass } = await import('../render/pixel/PixelPass.js');
          this.pixelPass = new PixelPass(this.renderer);
        }
        else if (this.world.bridge) ({ JungleCanopy: Forest } = await import('../render/JungleCanopy.js'));
        else if (this.world.apex) ({ApexPark:Forest}=await import('../render/ApexPark.js'));
        else Forest = Scenery;
        this.scenery = new Forest({ world: this.world, quality: activeQuality, cutRock:this.terrain?.cutRock, roads:this.roads, renderer: this.renderer });
        this.scene.add(this.scenery.group);
        if (this.scenery.ready) await this.scenery.ready;
        if (this.scenery.towerReady) await this.scenery.towerReady;
        if (this.map.id === 'hollow') await this.scenery.loadCoupe(this.world);
      }],
      ['Lighting the sky', () => { this.atmosphere = new Atmosphere({ scene: this.scene, renderer: this.renderer, world: this.world, quality: activeQuality,cityPanorama:this.scenery.panorama, timeOfDay: mapHour(this.map, this.world, this.settings.timeOfDay) }); if (this.map.id === 'paper') this.prewarmPaperLooks(); }],
      // Only the equipped car's model (they are megabytes each); other cars load on demand when selected or seen online.
      ['Warming the engine', async () => {
        const startCarId = this.startCarId();
        await loadCarModels([startCarId]);
        this.createVehicle(startCarId);
      }],
    ];
    for (let i = 0; i < stages.length; i += 1) {
      progress(0.72 + (0.26 * i) / stages.length, stages[i][0]);
      await nextFrame();
      await stages[i][1]();
    }
  }

  /** The car the player starts a map in. */
  startCarId() {
    return this.career.activeCarId?.() || this.career.profile.cosmetics.car;
  }

  /** Map-specific game systems; the network, career layer and party race are made once and re-pointed. */
  async finishMap() {
    this.hud.setMap(this.map.id);
    this.hud.setTrack(this.world.getMapData());
    if (this.meta) this.meta.setMap(this.map.id);
    else this.meta = new MetaLayer({ career: this.career, hud: this.hud, scene: this.scene, wheelLayout: this.vehicle.wheelLayout, game: this, mapId: this.map.id });
    this.traffic = Traffic.forMap(this.map, this.scene, this.vehicle.wheelLayout);
    if (this.map.id === 'tokyo') {
      const { TokyoNight } = await import('../game/TokyoNight.js');
      this.adventure = new TokyoNight(this);
    }
    if (this.map.id === 'hollow') {
      const { HollowAdventure } = await import('../game/HollowAdventure.js');
      this.adventure = new HollowAdventure(this);
    }
    if (this.world.apex) {
      const {ApexPractice} = await import('../game/ApexPractice.js');
      this.apexPractice = new ApexPractice(this);
      // Opt-in race weekend (practice, qualifying, grid race, cup) beside the three solo loops. Its setup
      // panel lives in the Events tab; the AI grid models load in the background.
      const {ApexMeeting} = await import('../game/ApexMeeting.js');
      this.apexMeeting = new ApexMeeting(this);
    }
    this.buildCourseProps();
    if (!this.leaderboard) this.createNetwork();
    else this.partyRace?.setMap?.(this.map.id);
    this.applySettings(this.settings, { save: false });
    this.meta.refreshAll();
    this.refreshMapQuests();
  }

  /**
   * Free the current map: each system's own dispose (timers, DOM, audio), then every scene root it left,
   * with its GPU geometry, materials and textures. Shared resources a later map reuses (car models, skins)
   * are simply uploaded again by three.js when next drawn.
   */
  teardownMap() {
    this.carReflections?.dispose();
    const safely = (fn) => { try { fn(); } catch (error) { console.warn('[map switch] teardown step failed', error); } };
    // Snapshot the roots first: some dispose() calls detach their group, which would hide it from the sweep.
    const keep = new Set([this.remotePlayers?.group, this.meta?.ghostCar?.group].filter(Boolean));
    const roots = this.scene.children.filter((root) => !keep.has(root));
    for (const clips of this.courseClips) safely(() => clips.dispose?.());
    for (const traps of this.courseTraps) safely(() => traps.dispose?.());
    this.courseClips = [];
    this.courseTraps = [];
    safely(() => this.dropCarVisuals());
    for (const key of ['apexMeeting', 'adventure', 'traffic', 'damage', 'effects', 'car', 'scenery', 'pixelPass', 'landmarks', 'roads', 'water', 'terrain', 'atmosphere']) {
      const system = this[key];
      if (!system) continue;
      safely(() => (key === 'traffic' ? system.clear() : system.dispose?.()));
      this[key] = null;
    }
    this.apexPractice = null;
    const seen = new Set();
    const free = (resource) => {
      if (!resource || seen.has(resource)) return;
      seen.add(resource);
      resource.dispose?.();
    };
    for (const root of roots) {
      root.traverse((node) => {
        free(node.geometry);
        for (const material of [].concat(node.material || [])) {
          if (seen.has(material)) continue;
          for (const value of Object.values(material)) if (value?.isTexture) free(value);
          for (const uniform of Object.values(material.uniforms || {})) if (uniform?.value?.isTexture) free(uniform.value);
          free(material);
        }
        if (node.isLight) node.shadow?.map?.dispose();
      });
      root.removeFromParent();
    }
    this.scene.fog = null;
    this.scene.environment = null;
    this.scene.background = null;
    this.session = null;
    this.finishReplay = null;
    this.world = null;
  }

  /**
   * Drive to another map without reloading the page: the WebGL context, compiled shaders, decoded audio,
   * CrazyGames ad session and the multiplayer connection all survive. Resolves true on success.
   */
  switchMap(mapId) {
    const map = MAPS[mapId];
    if (!map || !this.career.isMapUnlocked(mapId)) return Promise.resolve(false);
    if (this.switching) return this.switching;
    if (map.id === this.map?.id) return Promise.resolve(true);
    const from = this.map?.id;
    const started = performance.now();
    this.switching = (async () => {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = null;
      if (this.session) this.enterMenu();
      this.state = 'loading';
      this.input.setDrivingEnabled(false);
      this.haptics?.silence?.();
      this.audio.silence();
      this.hud.showLoading(0, `Driving to ${map.label}`);
      await nextFrame();
      try {
        // A preview can still be linking in the GPU process when the player
        // leaves the garage. Let it finish before freeing the map's materials.
        await this._waitForCompiles();
        if (this.disposed) return false;
        this.teardownMap();
        this.records = loadRecords(map.id);
        this.hud.setRecords(this.records);
        const progress = (fraction, label) => this.hud.showLoading(fraction, label);
        prefetchMap(map, this.startCarId());
        await this.loadWorld(map.id, progress);
        if (map.id === 'hollow') this.settings = { ...this.settings, timeOfDay: readHollowTodOverride() || 'night' };
        this.challenge = this.playableChallenge();
        await this.buildMapViews(progress);
        await this.finishMap();
        this.enterMenu();
        this.onResize();
        await this.prewarmShaders();
        warmCockpit(this.renderer, this.scene, this.car.cockpit);
        this.hud.showLoading(1, 'Ready');
        await nextFrame();
        this.hud.hideLoading();
        track('map_switch', { from, map: this.map.id, ms: Math.round(performance.now() - started) });
        return true;
      } catch (error) {
        // A half-built map is not playable: fall back to the old behaviour and load it fresh.
        console.error('[map switch] failed, reloading', error);
        track('map_switch_failed', { from, map: mapId, message: String(error?.message || error).slice(0, 200) });
        saveSettings({ ...this.settings, map: mapId });
        window.location.reload();
        return false;
      } finally {
        this.switching = null;
        this.lastTime = performance.now();
        if (!this.disposed && !this.frameHandle) this.frameHandle = requestAnimationFrame(this.onFrame);
      }
    })();
    return this.switching;
  }

  createRenderer() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas';
    this.root.prepend(this.canvas);
    // MSAA is fixed when the context is made, so probe the GPU on a throwaway context first: a software
    // renderer or a small texture limit must not get an antialiased drawing buffer.
    let softwareGpu = false;
    try {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (probe) {
        this.autoQuality = detectInitialQuality({ getContext: () => probe });
        softwareGpu = isSoftwareRenderer({ getContext: () => probe });
        probe.getExtension('WEBGL_lose_context')?.loseContext();
      }
    } catch { /* keep the hardware-hint guess */ }
    const earlyPreset = getQualityPreset(this.settings.quality, this.autoQuality);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: earlyPreset.antialias !== false && !softwareGpu,
      powerPreference: this.autoQuality === 'Low' ? 'default' : 'high-performance',
    });
    this.autoQuality = detectInitialQuality(this.renderer);
    const activeQuality = getQualityPreset(this.settings.quality, this.autoQuality);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = activeQuality.shadowMapSize > 0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft was removed in r180: three swaps it on the first frame and recompiles every shader
    this.onContextLost = (event) => {
      event.preventDefault();
      this.contextLost = true;
      track('context_lost', { state: this.state });
      cancelAnimationFrame(this.frameHandle);
      this.haptics?.silence?.();
      this.audio?.silence();
      this.hud?.toast('Graphics context paused — restoring…', 'info');
    };
    this.onContextRestored = () => {
      this.carReflections?.invalidate();
      this.contextLost = false;
      if (this.switching) return; // switchMap restarts the loop once the new map is built
      this.applyQuality();
      this.prewarmShaders();
      this.lastTime = performance.now();
      this.frameHandle = requestAnimationFrame(this.onFrame);
    };
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.speedBlur = new SpeedBlur();
    this.scene = new THREE.Scene();
  }

  createVehicle(initialCarId = 'hatch') {
    this.vehicle = new Vehicle({ world: this.world, assists: this.settings });
    this.drift = new DriftScorer();
    this.carId = getCar(initialCarId).id;
    this.carModelLoading = null;
    this.hud.setCarLoading?.(false);
    this.applyActiveVehicleTuning();
    this.syncEngineProfile();
    const wheelLayout = this.vehicle.wheelLayout.map((w) => ({ ...w }));
    this.car = new CarVisual({ wheelLayout, carId: this.carId, world: this.world });
    setCarPaintQuality(this.car.model, getQualityPreset(this.settings.quality, this.autoQuality), this.map?.id);
    this.garageShot = null;
    this.bonnetAngle = 0;
    this.carVisuals = new Map();
    if (this.car.model.userData.visualReady) this.carVisuals.set(carVisualKey(this.carId, wheelLayout), this.car);
    this.scene.add(this.car.group);
    this.cameraRig = new CameraRig({ world: this.world });
    this.cameraRig.cockpitEye = this.car.cockpitEye;
    this.effects = new Effects(this.scene, { pixel: this.map?.id === 'pixel', lunar: this.map?.id === 'lunar' });
    this.damage = new CarDamage({ scene: this.scene, world: this.world, effects: this.effects });
    this.damage.attach(this.car);
  }

  /**
   * Multiplayer and leaderboards. With VITE_API_HOST set (see server/README.md) they go through the
   * Cloudflare Worker; without it, tabs of this browser see each other and leaderboards are local.
   */
  createNetwork() {
    const host = import.meta.env?.VITE_API_HOST || '';
    const profile = this.meta.publicProfile();
    this.leaderboard = new Leaderboard({ host, profile });
    this.loanerBoard = MULTIPLAYER_COMING_SOON ? null : this.leaderboard;
    if (MULTIPLAYER_COMING_SOON) {
      this.net = null;
      this.remotePlayers = null;
      this.meta.attachNetwork({ net: null, leaderboard: this.leaderboard });
      this.netExtras = { braking: false, boosting: false, drifting: false };
      this.partyRace = null;
      return;
    }
    this.net = new NetClient({ host, profile });
    this.remotePlayers = new RemotePlayers({ scene: this.scene, net: this.net, wheelLayout: this.vehicle.wheelLayout });
    this.remotePlayers.setNeonLevel(neonLevel(this.atmosphere?.timeOfDay || this.settings.timeOfDay));
    this.meta.attachNetwork({ net: this.net, leaderboard: this.leaderboard });
    this.netExtras = { braking: false, boosting: false, drifting: false };
    // Race with friends via code (private party rooms).
    this.partyRace = new PartyRace({ game: this, net: this.net, hud: this.hud, meta: this.meta, mapId: this.map.id });
  }

  bindHud() {
    const hud = this.hud;
    hud.onLoaner = async (key) => {
      const event = weeklyEvent();
      if (this.career.trialCar || this.career.trialPaint) return hud.toast('Finish your current trial first', 'info');
      if (event.key !== key) return hud.toast('Week changed · Reopen the loaner board', 'info');
      if (this.partyRace?.inParty || this.state !== 'menu') return hud.toast('Return to the solo menu first', 'info');
      if (!this.career.isMapUnlocked(event.mapId)) return hud.toast('Unlock ' + MAPS[event.mapId].label + ' first', 'info');
      if (this.map.id !== event.mapId && !await this.switchMap(event.mapId)) return;
      if (!isTrackOpen(this.modes, this.records, event.modeId)) return hud.toast('Open this track in solo first', 'info');
      this.beginRun(event.modeId, { weekly: event });
    };
    hud.onStart = (modeId) => {
      // Picked tracks open in order: the map's first track has to be finished once before the rest.
      if (!this.world?.apex && !isTrackOpen(this.modes || [], this.records, modeId)) {
        this.hud.toast(`Finish ${trackBefore(this.modes || [], modeId)?.label || 'the track before'} first to open this track`, 'warn');
        return;
      }
      if (modeId === 'roam' && !this.takeFreeRoam()) return;
      track('mode_pick', { map: this.map.id, mode: modeId, from: this.state });
      this.maybeShowMidgameAd(() => this.beginRun(modeId), { allowFromMenu: true });
    };
    hud.onStartQuest = (questId) => this.startQuest(questId);
    hud.onPaperPractice = () => this.openPractice();
    hud.onPause = () => this.pause();
    hud.onResume = () => this.resume();
    hud.onExtendTime = () => this.extendRunTime();
    hud.onRestart = () => {
      if (this.paperPractice) return this.retryPractice();
      if (this.partyRace?.inParty && this.partyRace?.state) {
        if (this.partyRace.state.phase === 'results') {
          if (this.partyRace.isHost) this.partyRace.rematch();
          else this.partyRace.backToRoom();
          return;
        }
        if (this.partyRace.runActive || this.partyRace.state.phase === 'racing' || this.partyRace.state.phase === 'countdown') {
          this.hud.toast('Party race in progress — waiting in party room', 'info');
          this.partyRace.backToRoom();
          return;
        }
      }
      this.maybeShowMidgameAd(() => this.beginRun(this.mode.id, { retry: true }));
    };
    // CrazyGames forbids midgame ads on navigation buttons: ads only on Retry / Next.
    hud.onMenu = () => this.enterMenu();
    hud.onRespawn = () => {
      if (this.state === 'paused') this.resume();
      this.respawn();
    };
    hud.onCamera = () => this.cameraRig.cycle();
    // CrazyGames forbids outbound links: a shared result points at the game's CrazyGames page instead.
    hud.captureFrame = () => this.captureFrame();
    this.clip = new ReplayClip((status, audible) => hud.setExport(status, audible));
    hud.onExport = (action) => {
      if (!this.replay) return;
      if (action === 'stop') this.clip.stop();
      else if (action === 'cancel') {
        this.clip.clear();
        this.replay.exportStart = null;
        hud.setExport('idle');
      } else if (action === 'save') this.clip.download();
      else if (this.clip.start(action === 'vertical', {
        volume: this.audio.muted ? 0 : this.audio.volume * this.settings.engineVolume,
        synth: this.audioProfile?.synth,
      })) {
        this.cameraRig.resetMotion();
        const r = this.replay;
        // Re-export a saved clip in the other orientation from the same mark.
        // Highlights always begin at their entry. Full laps start at the playhead.
        r.exportStart ??= r.segment || r.end - r.time < .5 ? r.start : r.time;
        r.time = r.exportStart;
        r.player.poseAt(r.time, r.last, r.pose.quaternion);
        for (const wheel of r.state.wheels) wheel.spinAngle = 0;
        r.shot = null;
      }
    };
    // CrazyGames menu banner: shown on eligible menus (Hud.activeBannerId) and cleared before races/ads.
    hud.onBannerVisible = (nextId, prevId) => {
      if (prevId) this.platform?.hideBanner?.(prevId);
      if (nextId) this.platform?.showBanner?.(nextId);
    };
    hud.onPlatformLogin = async () => {
      const user = await this.platform?.showAuthPrompt?.();
      if (user) this.applyPlatformIdentity(user);
    };
    // A shared result links straight into the same event with the time to beat (src/game/challenge.js).
    // CrazyGames forbids outbound links, so there it is a CrazyGames invite link carrying the same params.
    hud.getShareUrl = (run) => (typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__
      ? this.platform?.inviteLink?.(challengeParams(run)) ?? null
      : challengeUrl(import.meta.env?.DEV ? new URL('/', location.href) : 'https://www.slopdrift.xyz/', run));
    hud.onFullscreen = () => this.toggleFullscreen();
    // The homepage map picker: a different map means a different world, built in place (switchMap).
    hud.onSelectMap = (mapId) => this.selectMap(mapId);
    hud.onTitleStart = (tab = 'garage') => {
      track('title_start', { tab, intent: this.titleIntent().id });
      this.audio.unlock();
      this.audio.ui();
      this.hud.hideLoading();
      this.hud.setHubTab?.(tab);
      this.cameraRig?.startBlend();
    };
    // The big title button does what its label says (titleIntent): the friend's challenge, a new player's
    // first race, or free roam. No name dialog first: players get 'Driver 1234' and name themselves after a finish.
    hud.onTitleRoam = () => {
      const intent = this.titleIntent();
      track('title_roam', { intent: intent.id });
      this.audio.unlock();
      this.audio.ui();
      this.hud.hideLoading();
      if (intent.id === 'challenge') this.startChallenge();
      else if (intent.id === 'first') this.startFirstDrive();
      else if (intent.id === 'daily') this.hud.onStartDaily();
      else if (intent.id === 'next') this.beginRun(intent.modeId);
      else if (this.takeFreeRoam()) this.beginRun('roam');
    };
    hud.onToggleStartGate = (enabled) => {
      this.applySettings({ ...this.settings, startGate: Boolean(enabled) });
    };
    hud.onHubTabChange = (tab) => {
      if (tab === 'garage') this.warmGarageCars();
      if (tab !== 'garage') this.meta?.applyLook?.(this.car);
      this.cameraRig?.startBlend();
    };
    hud.onGarageRev = () => this.startGarageRev();
    hud.onGarageOrbit = (dx, dy, dragging) => {
      if (hud.tuningFocus && !hud.inspectEngine) {
        const part = this.partOrbit;
        part.yaw = clamp(part.yaw - dx * .006, -.52, .52);
        part.pitch = clamp(part.pitch + dy * .004, -.18, .28);
        return;
      }
      const orbit = hud.inspectEngine ? this.engineOrbit : this.garageOrbit;
      orbit.dragging = Boolean(dragging);
      if (hud.inspectEngine) {
        orbit.yaw = clamp(orbit.yaw - dx * .007, -1.85, .49);
        orbit.pitch = clamp(orbit.pitch + dy * .005, .32, .96);
      } else {
        orbit.yaw -= dx * .008;
        orbit.pitch = clamp(orbit.pitch + dy * .005, -.08, .45);
      }
    };
    hud.onHomeSpin = (dx, dragging) => {
      this.homeSpin.dragging = Boolean(dragging);
      this.homeSpin.yaw += dx * 0.012;
    };
    hud.onCycleTimeOfDay = () => this.cyclePaperTimeOfDay();
    hud.onGaragePreviewTime = (timeOfDay) => {
      this.applyTimeOfDay(timeOfDay);
      this.audio.ui();
    };
    hud.onGaragePreviewLights = () => {
      this.headlightsWanted = this.car.headlightsOn ? 0 : 1;
      this.car.setHeadlights(this.headlightsWanted);
      this.carReflections?.invalidate();
      this.audio.ui();
      return this.car.headlightsOn;
    };
    hud.onOpenSettings = () => {};
    // The HUD closes its own settings panel; put the screen underneath back.
    hud.onCloseSettings = (source) => this.restoreAfterSettings(source);
    hud.onSettingsChange = (settings) => this.applySettings(settings);
    hud.onAudioPreview = (settings) => {
      this.audio.setVolume(settings.volume);
      syncMusicVolume(this, settings);
      this.audio.setMix(settings);
    };
    hud.onHapticsPreview = (settings, pulse = false) => {
      this.haptics?.setEnabled?.(settings.vibration);
      this.haptics?.setIntensity?.(settings.vibrationStrength);
      if (pulse && settings.vibration && settings.vibrationStrength > 0) {
        this.haptics?.preview?.(this.input?.getActiveGamepad?.());
      }
    };
    hud.onApplySettings = (settings) => {
      const source = this.state === 'paused' ? 'pause' : 'menu';
      const changed = Object.fromEntries(Object.entries(settings).filter(([key, value]) => this.settings[key] !== value && typeof value !== 'object'));
      if (Object.keys(changed).length) track('settings_change', { changed, from: source });
      this.applySettings(settings);
      this.restoreAfterSettings(source);
    };
  }

  restoreAfterSettings(source) {
    if (this.qualityTimer || this.pendingQuality) this.applyQuality();
    // hideSettings already restored the underlying panel. Don't force another
    // layout, redraw an unrelated map or reset the driver's current selection.
    if (this.hud.screen === source && !this.hud.sub) {
      if (this.hud.isGarageShowcaseActive?.()) this.warmGarageCars();
      return;
    }
    if (source === 'pause' && this.state === 'paused') this.hud.showPause('', this.partyRace?.runActive);
    else this.hud.showMenu();
  }

  /** Browsers only start audio after a user gesture. */
  bindAudioUnlock() {
    this.audioGestures = new AbortController();
    const unlock = async () => {
      if (await this.audio.unlock() && !this.audio.music?.paused) this.audioGestures.abort();
    };
    for (const event of ['pointerup', 'keydown']) {
      window.addEventListener(event, unlock, { signal: this.audioGestures.signal });
    }
  }

  // ---------------------------------------------------------------- settings

  applySettings(settings, { save = true } = {}) {
    const previous = this.settings;
    const prevTimeOfDay = previous?.timeOfDay;
    this.settings = normalizeSettings(settings);
    if (save && this.career && !this.career.isMapUnlocked(this.settings.map)) {
      this.settings.map = this.map?.id || DEFAULT_MAP;
    }
    if (save) {
      if (this.sharedTimeOfDay && this.settings.map !== this.map.id) {
        if (!['sakura', 'hollow'].includes(this.settings.map)) this.settings.timeOfDay = this.sharedTimeOfDay;
        this.sharedTimeOfDay = null;
      }
      saveSettings(this.sharedTimeOfDay ? { ...this.settings, timeOfDay: this.sharedTimeOfDay } : this.settings);
      if (this.map?.id === 'hollow' && this.settings.timeOfDay !== prevTimeOfDay) {
        writeHollowTodOverride(this.settings.timeOfDay);
      }
    }
    // A different map means a different world: rebuilt in place (switchMap applies the rest when done).
    if (save && this.map && this.settings.map !== this.map.id) {
      this.switchMap(this.settings.map);
      return;
    }
    // Map creation and cloud hydration apply everything. Live edits only touch the
    // affected systems, keeping the current garage preview and manual lamp switch.
    if (save && previous?.quality !== this.settings.quality && this.hud?.settingsOpen) {
      this.queueQuality();
    } else if (!save || previous?.quality !== this.settings.quality) {
      this.applyQuality();
    }
    if (!save || prevTimeOfDay !== this.settings.timeOfDay) {
      if (this.atmosphere) {
        // Paper Vale follows the player's choice (its Atmosphere shows dawn as dusk); stages never override it.
        this.atmosphere.setTimeOfDay(mapHour(this.map, this.world, this.settings.timeOfDay));
      }
      const isNight = Boolean(this.atmosphere?.isNight);
      // Some maps override the saved hour (Tokyo, for example, always runs at night).
      const timeOfDay = this.atmosphere?.timeOfDay || this.settings.timeOfDay;
      if (this.map?.looks) this.syncPaperTimeOfDay?.();
      this.roads?.setNight?.(isNight);
      this.landmarks?.setNight?.(isNight, timeOfDay === 'sunset' || timeOfDay === 'dawn');
      if (this.atmosphere) {
        this.terrain?.setSun?.(this.atmosphere.sunDirection, this.atmosphere.sunColor, this.atmosphere.ambientColor);
        if (isNight) {
          this.water?.setSun?.(this.atmosphere.sunDirection, this.atmosphere.sunColor, this.atmosphere.ambientColor);
        } else {
          this.water?.setSun?.();
        }
      }
      if (this.car) {
        if (!save) this.meta?.applyLook(this.car);
        // At night the low beams come on by themselves; the driver can still pick high beam (H).
        this.car.setHeadlights(this.headlightsWanted || (isNight ? 1 : 0));
        this.carReflections?.invalidate();
        this.car.setNight(isNight);
        this.car.setNeon({ level: neonLevel(timeOfDay) });
        this.applyCarReflections(this.car);
      }
      this.liveBloom?.setNight?.(isNight);
      this.tuneBloomForMap?.();
      if (this.hud) {
        this.hud.headlightsOn = Boolean(this.car?.headlightsOn);
        this.hud.syncGarageLightsButton?.();
      }
      this.remotePlayers?.setNeonLevel?.(neonLevel(timeOfDay));
      this.remotePlayers?.setNight?.(isNight, timeOfDay === 'sunset' || timeOfDay === 'dawn');
    }
    this.vehicle?.setAssists?.(this.weekly ? LOANER_ASSISTS : this.settings);
    this.input?.setManualShift?.(!this.weekly && this.settings.transmission === 'manual');
    this.input?.setTouchSteer?.(this.settings.touchSteer);
    this.audio?.setVolume?.(this.settings.volume);
    syncMusicVolume(this);
    this.audio?.setMix?.(this.settings);
    this.audio?.setMuted?.(this.settings.muted);
    this.haptics?.setEnabled?.(this.settings.vibration);
    this.haptics?.setIntensity?.(this.settings.vibrationStrength);
    if (this.cameraRig) {
      this.cameraRig.shakeEnabled = this.settings.cameraShake;
      this.cameraRig.compactChase = this.settings.compactChase;
      this.cameraRig.speedFovStrength = this.settings.speedFovStrength;
      this.cameraRig.launchInertia = this.settings.launchInertia;
    }
    if (settings !== this.hud?.settings || !save) this.hud?.setSettings?.(this.settings);
  }

  isRewardedReady() {
    return rewardAccess(this.platform) !== 'unavailable';
  }

  selectMap(mapId) {
    const map = MAPS[mapId];
    if (!map || (this.state !== 'menu' && this.state !== 'finished')) return false; // 'finished': Drive it on a new-map unlock
    if (map.id === this.map?.id) {
      this.hud.toast(`Already driving ${map.label}`, 'good');
      return false;
    }
    if (!this.career.isMapUnlocked(map.id)) {
      this.hud.toast(`${map.label} requires ${this.career.mapRequirementText(map.id)}`, 'warn');
      return false;
    }
    const finishSwitch = () => {
      if (map.id === 'hollow') writeHollowTodOverride(null);
      track('map_select', { from: this.map?.id, map: map.id });
      this.applySettings({ ...this.settings, map: map.id, ...(map.id === 'hollow' ? { timeOfDay: 'night' } : map.id === 'sakura' ? { timeOfDay: 'sunset' } : {}) });
    };
    this.maybeShowMidgameAd(finishSwitch, { allowFromMenu: true });
    return true;
  }

  /**
   * Paper Vale: tell the paper pieces, the printed ground and the road which look to wear ('day' | 'sunset' |
   * 'night'; dawn arrives as 'sunset'). Each is a cheap uniform change on their side; sent whenever the look changes
   * and once for every freshly built world (the views are compared, so a rebuilt map is told again).
   */
  syncPaperTimeOfDay() {
    const name = this.atmosphere?.timeOfDay;
    if (!name) return;
    const sent = this.paperTimeSent || (this.paperTimeSent = { name: '', scenery: null, terrain: null, roads: null });
    if (sent.name === name && sent.scenery === this.scenery && sent.terrain === this.terrain && sent.roads === this.roads) return;
    this.scenery?.setTimeOfDay?.(name);
    this.pixelPass?.setLook(name);
    this.terrain?.setTimeOfDay?.(name);
    this.roads?.setTimeOfDay?.(name);
    sent.name = name;
    sent.scenery = this.scenery;
    sent.terrain = this.terrain;
    sent.roads = this.roads;
  }

  /**
   * Paper Vale's cream card sits close to white, so the shared bloom would halo the paper itself: by day and dusk it
   * keys a little higher, and at night it stays soft enough that only lanterns, windows, lamps and the moon glow.
   * Other maps keep LiveBloom's own day/night looks.
   */
  tuneBloomForMap() {
    const bloom = this.liveBloom?.bloom;
    if (bloom && this.map?.id === 'clay' && this.atmosphere?.isNight) {
      bloom.strength = 0.22;
      bloom.threshold = 0.87;
      return;
    }
    if (!bloom || this.map?.id !== 'paper') return;
    const look = this.atmosphere?.isNight ? PAPER_BLOOM.night : this.atmosphere?.timeOfDay === 'sunset' ? PAPER_BLOOM.sunset : PAPER_BLOOM.day;
    bloom.strength = look.strength;
    bloom.radius = look.radius;
    bloom.threshold = look.threshold;
  }

  /**
   * PaperRazzi's in-map look switch (HUD sun/moon button, pause menu, L key): Day → Dusk → Night → Day. It writes the
   * normal Time of day setting, so Settings and the garage follow, and the paper sky and lights crossfade (0.6 s).
   * A look picked mid-run is the player's own: it stays after the run.
   */
  /**
   * PaperRazzi: bake the terrain's hill shade for all three looks behind the loading screen (each bake is 20-30 ms and
   * TerrainView caches them), so the first L press or sun-button tap mid-race never hitches. The shade the terrain
   * shows is put back afterwards.
   */
  prewarmPaperLooks() {
    const terrain = this.terrain;
    if (!terrain?.bakePaperSunShade) return;
    const direction = new THREE.Vector3();
    for (const look of ['day', 'sunset', 'night']) terrain.bakePaperSunShade(paperSunDirection(look, direction));
    if (terrain.sunDirection.lengthSq() > 0) terrain.bakePaperSunShade(terrain.sunDirection);
    else terrain.sunShadeData.fill(255);
    terrain.sunShadeTexture.needsUpdate = true;
  }

  cyclePaperTimeOfDay() {
    if (!this.map?.looks || !this.atmosphere) return;
    const next = PAPER_LOOK_NEXT[this.atmosphere.timeOfDay] || 'day';
    this.ownTimeRestore = null;
    this.applySettings({ ...this.settings, timeOfDay: next });
    this.hud.toast(PAPER_LOOK_LABEL[next], 'info', { race: 'show' });
    this.audio?.ui?.();
  }

  /** Switch time of day and remember it (the daily challenge can ask for night). */
  applyTimeOfDay(name) {
    if (!this.world.apex && this.settings.timeOfDay !== name) this.applySettings({ ...this.settings, timeOfDay: name });
  }

  /**
   * A run's own hour (the track's, or the daily challenge's); null puts the player's own setting back.
   * The player's choice is remembered in ownTimeRestore and comes back in the menu (enterMenu).
   */
  applyRunTimeOfDay(name, { explicit = false } = {}) {
    if (this.world.apex || ['tokyo', 'fujimi', 'hollow', 'sakura', 'lunar'].includes(this.map.id)) return;
    // PaperRazzi keeps the player's own look: stage hours never change it, only an explicit run hour (the daily
    // challenge's dusk or night) does, for that run.
    if (this.map.looks && !explicit) name = null;
    const own = this.ownTimeRestore ?? this.settings.timeOfDay;
    const want = name || own;
    this.ownTimeRestore = want === own ? null : own;
    this.applyTimeOfDay(want);
  }

  // ---------------------------------------------------------------- state changes

  openPractice() {
    if (!this.world.paper || this.partyRace?.inParty || this.weekly) return this.hud.toast('Leave the event for solo PaperRazzi practice', 'info');
    const trial = this.career.trialCar;
    if ((this.career.run || this.paperPractice) && (trial || this.career.trialPaint)) return this.hud.toast('Finish the active trial first', 'info');
    const sectors = paperSectors(this.world);
    const setup = challengeSetup(this.career.activeCarId(), this.career.carUpgrades(this.career.activeCarId()));
    const reference = this.meta.sectorReference(setup);
    const review = this.paperReview?.car === setup.car && this.paperReview.kit === setup.kit ? this.paperReview : null;
    const worst = review && sectors.find(sec => sec.id === review.id);
    const id = trial || this.career.activeCarId();
    const label = getCar(id).label;
    const detail = [trial ? 'Use one trial run with ' + label + '? Your own car returns after this attempt.' : label + ' · No records, XP or payouts.',
      this.taskCue(id),
      worst ? worst.name + ' · +' + review.loss.toFixed(2) + ' s vs previous best lap\n' + describeSector(review.sample, review.reference, this.settings.units)
        : '20–30 s drills start at ' + formatSpeed(79.2, this.settings.units) + '. The computer rival drives a full, non-contact lap.',
      this.career.run ? 'Starting practice ends the current run.' : ''].filter(Boolean);
    const choose = practice => this.beginRun('sprint', { practice, reference, retry: true, timeOfDay: 'day' });
    const actions = sectors.map(sec => [sec.name + (sec === worst ? ' · Try this' : ''), () => choose(sec.id)]);
    actions.push(['Club rival', () => choose('club')], ['Quick rival', () => choose('quick')], ['Back', () => {}]);
    this.hud.practicePicker({ heading: 'Corner practice', detail: detail.join('\n'), actions });
  }

  taskCue(id = this.carId) {
    return this.settings.units === 'mph' ? TASKS[id].replace('0.5 m', '1.6 ft') : TASKS[id];
  }

  retryPractice() {
    const p = this.paperPractice;
    if (p.trial) return this.enterMenu();
    this.beginRun('sprint', { practice: p.id, reference: { [p.id]: p.reference }, previous: p.attempt || p.previous, retry: true, timeOfDay: 'day' });
  }

  endPractice() {
    if (!this.paperPractice) return;
    this.paperPractice.visual?.dispose();
    this.paperPractice = null;
    this.hud.practiceWindow?.close();
    this.hud.showHowTo(false);
    this.meta.consumeTrial();
    if (this.career.clearTrialPaint?.()) this.meta.applyLook(this.car);
  }

  updatePractice(dt, state, drift) {
    const p = this.paperPractice;
    this.session.update(dt, state, drift);
    const outcome = p.update(dt, state, this.session, this.settings.units, this.controls);
    if (p.rival) {
      const rival = p.rival.state;
      p.visual.setPose(rival.position, rival.quaternion, rival.steerAngle, p.age);
      p.visual.update(this.cameraRig.camera, state.position);
    }
    this.effects.emit(dt, state);
    this.audioFlags.drifting = drift.active;
    this.audioFlags.boosting = false;
    this.audio.update(dt, state, this.audioFlags);
    if (state.shifted) this.audio.shift();
    if (!outcome) return state;
    p.finished = true;
    this.pause();
    this.hud.practicePicker({
      heading: p.name, detail: outcome + '\n' + (p.trial ? 'Trial finished. Return to your own car.' : p.rival ? 'Non-contact · No ranked rewards' : this.taskCue()),
      actions: p.trial ? [['Main menu', () => this.enterMenu()]] :
        [['Try again', () => this.retryPractice()], ['Choose a turn', () => this.openPractice()],
         ['Storybook Sprint', () => this.beginRun('sprint')], ['Main menu', () => this.enterMenu()]],
    });
    return state;
  }

  enterMenu() {
    this.endPractice();
    this.partyRun = false;
    if (!this.mode?.practice && this.session && ['running', 'countdown', 'paused'].includes(this.state)) {
      track('run_quit', { map: this.map.id, mode: this.mode?.id, from: this.state, elapsed: Math.round(this.session.elapsed ?? 0) });
    }
    endRun();
    setRacing(false);
    if (this.accountReloadPending) { this.reloadForAccount(); return; }
    this.lesson?.stopRun();
    this.finishReplay = null;
    this.hud.setDriving?.(false, 'menu');
    if (this.ownTimeRestore) {
      const own = this.ownTimeRestore;
      this.ownTimeRestore = null;
      this.applyTimeOfDay(own);
    }
    this.platform?.gameplayStop();
    this.partyRace?.onLeaveRun();
    if (this.weekly) {
      this.weekly = null;
      this.career.weeklyLoaner = false;
      this.vehicle.setAssists(this.settings);
      this.input.setManualShift?.(this.settings.transmission === 'manual');
      this.meta.applyLook(this.car);
      this.applyActiveVehicleTuning();
      this.meta.syncNetProfile();
    }
    this.meta?.leaveRun();
    this.meta?.leaveRoom();
    this.traffic?.clear();
    this.state = 'menu';
    syncMusicVolume(this);
    this.session = null;
    this.apexPractice?.reset();
    if (this.apexMeeting?.service) this.apexMeeting.reset();
    this.audio.silence();
    this.haptics?.silence?.();
    this.input.setTouchStaged?.(false);
    this.input.setDrivingEnabled(false);
    this.roads.setRoute(null);
    this.hud.setCountdown('');
    this.hud.setRecords(this.records);
    this.hud.showMenu();
    const route = this.world.routes.loop;
    this.vehicle.teleport(this.world.getSpawn('loop', route.startS - 8, this.pose));
    this.car.resetBodyMotion();
    this.carReflections?.invalidate();
    this.drift.reset();
    this.effects.clear();
    this.damage.reset();
    this.cameraRig.startBlend();
    this.hud.setTitleIntent?.(this.titleIntent()); // the Home card follows progress (unlocks, free roam)
    const tasks = this.menuTasks || [];
    this.menuTasks = [];
    for (const task of tasks) task();
  }

  /**
   * Start an event. A mode whose route this map lacks (e.g. a Nag Tibba event on Alpine, from an old
   * link or daily) is refused with a toast and nothing changes. Returns whether the run started.
   * @param {string} modeId
   * @param {{startAt?: number, party?: boolean, retry?: boolean}} [options]
   *   startAt: epoch ms (local clock) the green light must show at; the countdown runs until then
   *   instead of the usual 3 s (party races start everyone together). party: this is a party round.
   *   retry: a restart of the same event, with the short CONFIG.race.retrySeconds countdown.
   */
  beginRun(modeId, options = {}) {
    if (!this.career.isMapUnlocked(this.map.id)) return false;
    if (this.accountReloadPending) { this.reloadForAccount(); return false; }
    this.playerActed = true;
    const meeting = modeId === 'apex-meeting' ? this.apexMeeting : null;
    if (meeting && !meeting.grid.template) {
      // The weekend's AI grid models are still loading: start as soon as they are in.
      this.hud.toast('Preparing the grid…', 'info');
      meeting.grid.ready.then(() => { if (meeting === this.apexMeeting) this.beginRun(modeId, options); }).catch(() => this.hud.toast('The race grid could not load', 'warn'));
      return false;
    }
    const listed = this.modes?.find(mode => mode.id === modeId);
    if (this.world.apex && !listed && !meeting) return false;
    const base = meeting ? meeting.mode() : listed || getMode(modeId);
    if (options.practice && (!this.world.paper || modeId !== 'sprint' || this.partyRace?.inParty || this.weekly ||
      !['mill', 'orchard', 'windmill', 'quick', 'club'].includes(options.practice))) return false;
    this.endPractice();
    const practice = options.practice ? new PaperPractice(this.world, base, options.practice, options.reference) : null;
    this.paperPractice = practice;
    if (practice) {
      if (this.career.run) this.meta.leaveRun();
      this.meta.leaveRoom();
      this.meta.hideGhost();
      practice.trial = Boolean(this.career.trialCar || this.career.trialPaint);
      if (practice.rival) {
        practice.visual = new GhostCar({ name: practice.name, detail: 'Computer · Non-contact' });
        practice.visual.setVisible(true);
        this.scene.add(practice.visual.group);
      }
    }
    const mode = practice ? { ...base, practice: true, label: practice.name + ' · Unranked' } : base;
    const route = this.world.routes[mode.route];
    if (!route) {
      this.hud.toast(`${mode.label} is not on ${this.map.label}`, 'warn');
      return false;
    }
    this.partyRun = Boolean(options.party);
    this.weekly = options.weekly || (options.retry && this.weekly?.modeId === modeId ? { ...this.weekly, invalid: false } : null);
    this.career.weeklyLoaner = Boolean(this.weekly);
    this.vehicle.setAssists(this.weekly ? LOANER_ASSISTS : this.settings);
    this.input.setManualShift?.(!this.weekly && this.settings.transmission === 'manual');
    startRun();
    this.finishReplay = null;
    this.hud.setDriving?.(true);
    if (!practice) track('run_start', { map: this.map.id, mode: modeId, car: this.carId });
    this.enterMobileLandscape();
    this.startingRun = true;
    try {
      this.meta?.applyLook?.(this.car);
    } finally {
      this.startingRun = false;
    }
    // Leave the garage with the installed rims and brakes, even on the first rendered frame.
    this.car.inspectPart(null);
    if (this.bonnetAngle) this.car.model.setBonnet(0);
    this.bonnetAngle = 0;
    this.warmToken = (this.warmToken || 0) + 1;
    if (this.isLowQuality()) this.trimGarageCars([]);
    if (this.garageRev) {
      this.audio.silence();
      this.garageRev = null;
    }
    this.applyActiveVehicleTuning();
    this.syncEngineProfile();
    if (!practice) this.partyRace?.onRunStart(modeId, options);
    this.audio.unlock();
    this.mode = mode;
    // Party races keep the shared sky; everything else runs at the track's (or the daily challenge's) hour.
    if (!meeting && !options.party) this.applyRunTimeOfDay(options.timeOfDay || trackTimeOfDay(mode.id), { explicit: Boolean(options.timeOfDay) });
    const soloTimed = !meeting && !options.party && !mode.practice;
    const raceTimeLimit = soloTimed ? raceTimeLimitFor(trackKey(this.map.id, mode.id), this.carRank()) : null;
    this.session = new RaceSession({
      world: this.world,
      mode: practice?.rival ? { ...mode, practice: false } : this.mode,
      records: practice || this.weekly || this.partyRun ? {} : meeting ? (meeting.sessionType === 'timeTrial' ? meeting.trialRecords(mode.route) : {}) : this.records,
      raceTimeLimit,
    });
    this.hud.runSetup = challengeSetup(this.carId, this.vehicle.tuning.upgrades);
    if (practice?.sector) {
      practice.task = new HandlingTask(this.carId, this.vehicle.tuning.inertiaBox.width);
      practice.previous = options.previous;
    }
    const spawn = practice?.sector ? this.world.getSpawn('loop', practice.sector.start, this.pose) : this.session.getStartPose(this.pose);
    if(mode.id==='roam' && this.world.sites){
      const p=this.world.sites.garage;
      Object.assign(spawn.position,{x:p.x-4*p.rx,y:this.world.heightAt(p.x-4*p.rx,p.z-4*p.rz),z:p.z-4*p.rz});
      const angle=Math.atan2(p.rx,p.rz);Object.assign(spawn.quaternion,{x:0,y:Math.sin(angle/2),z:0,w:Math.cos(angle/2)});
    }
    this.vehicle.teleport(spawn);
    this.car.resetBodyMotion();
    this.carReflections?.invalidate();
    this.scenery?.runStart?.(route.roadId, mode.id === 'roam');
    this.adventure?.runStart(modeId);
    this.apexPractice?.reset();
    if (meeting) {
      meeting.start(this.mode, Boolean(options.party));
      this.meta.leaveRun(); // weekend sessions keep their own timing and ghosts, outside career rewards
      meeting.beginTrial();
    } else if (!practice) {
      if (this.apexMeeting?.service) this.apexMeeting.reset();
      this.meta.beginRun(this.mode.id, this.atmosphere.timeOfDay);
    }
    if (!practice) this.meta.joinRoom(this.mode.id);
    this.drift.reset();
    this.effects.clear();
    this.damage.reset();
    const { upgrades } = this.vehicle.tuning;
    this.nitro = 0; // earned by drifting (CONFIG.nitro)
    this.fujimiClipsHit = new Set();
    this.roadPasses?.reset();
    for (const provider of this.clipProviders || []) provider.reset();
    this.millExit?.reset();
    this.scenery?.resetMill?.();
    this.hud.millSpeed?.('');
    if (this.millExit) this.millKey = millKey(this.session, this.carId, upgrades || {}, this.settings);
    for (const traps of this.courseTraps || []) traps.reset?.();
    this.trapPreview = (target, key) => {
      const best = this.career?.profile?.speedTraps?.[key];
      const launch = best ? 'Launch best · ' + formatSpeed(best, this.settings.units) : 'Standing start · Set a launch best';
      this.hud.toast(target ? 'Flying lap · ' + formatSpeed(target, this.settings.units) : launch, 'info', { race: 'keep' });
    };
    if (!practice && this.traffic && this.settings.traffic && !this.weekly) {
      this.traffic.start(this.world, mode, `${this.map.id}:${mode.id}`);
      this.traffic.update(0, { position: { x: Infinity, z: Infinity }, speed: 0 });
    } else {
      this.traffic?.clear();
    }
    this.stuckTimer = 0;
    this.world.bridge?.reset();
    this.world.washout?.reset();
    this.roads.setRoute(this.mode.id === 'roam' ? null : route);
    // The world is already compiled. Only the route gates and a newly selected interior are new.
    if (!this.car.cockpit) {
      const cockpit = this.car.ensureCockpit();
      this.car.setQuality(getQualityPreset(this.settings.quality, this.autoQuality));
      this.prewarmShaders(cockpit);
    }
    warmCockpit(this.renderer, this.scene, this.car.cockpit);
    if (this.roads.gates?.children.length) this.prewarmShaders(this.roads.gates);
    this.hud.setActiveRoad(this.world.lunar && mode.id === 'roam' ? null : route.roadId);
    this.hud.showRace();
    if (practice) {
      this.lesson?.stopRun();
      this.hud.showHowTo(false);
      this.hud.drivingCue(practice.rival ? 'Computer rival · One lap · Non-contact' : this.taskCue());
    } else this.startHowTo();
    // Free roam is the calm, explore-the-mountain HUD; timed events get full telemetry.
    this.hud.setHudMode?.(this.mode.id === 'roam' ? 'calm' : 'race');
    // Diorama is a deliberate per-map choice: keep it across runs while this map offers it; other views reset to chase.
    const keepDiorama = this.cameraRig.mode === 'diorama' && cameraModesFor(this.world).includes('diorama');
    if (!keepDiorama) this.cameraRig.setMode('chase');
    this.cameraRig.snap();
    this.countdownShown = '';
    // CrazyGames save: from here until the run ends the data module is written at most every 30 s.
    setRacing(true);
    if (this.mode.id === 'roam') {
      // Nothing to time, so no countdown: you are driving the moment it loads.
      this.state = 'running';
      syncMusicVolume(this);
      this.platform?.gameplayStart();
      this.countdown = 0;
      this.input.setDrivingEnabled(true);
      return true;
    }
    this.input.setDrivingEnabled(false);
    this.input.setTouchStaged?.(true);
    this.state = 'countdown';
    syncMusicVolume(this);
    this.countdownStartAt = Number.isFinite(options?.startAt) ? options.startAt : null;
    this.countdown = this.countdownStartAt === null
      ? (options.retry ? CONFIG.race.retrySeconds : CONFIG.race.countdownSeconds)
      : Math.max(0, (this.countdownStartAt - Date.now()) / 1000);
    return true;
  }

  // A cached voice identifies the actual engine and nitrous build, even when
  // changing a single part on the same car. Browsing alone never starts audio.
  syncEngineProfile(upgrades = this.vehicle.tuning.upgrades) {
    const profile = upgradeSound(getCar(this.fixedGT ? 'gt' : this.carId), upgrades);
    if (this.audioProfile === profile) return;
    this.audio.setProfile(profile);
    this.audioProfile = profile;
  }

  startGarageRev() {
    const stage = this.hud.garageRevStage;
    if (this.state !== 'menu' || stage == null || !this.hud.isGarageShowcaseActive() ||
        this.hud.settingsOpen || this.car.carId !== this.carId || this.hud.shownCarId !== this.carId) return;
    if (this.audio.muted || !this.audio.volume || !this.settings.engineVolume) {
      this.hud.toast('Turn on engine audio in Settings to hear the rev');
      return;
    }
    const upgrades = { ...this.vehicle.tuning.upgrades, engine: stage };
    const car = getCar(this.carId);
    const { idleRpm, redlineRpm, peakTorque } = applyCarUpgrades(car, upgrades).drivetrain;
    const response = 3.8 * peakTorque / car.tuning.drivetrain.peakTorque;
    if (this.garageRev) this.audio.silence();
    this.audio.unlock();
    this.syncEngineProfile(upgrades);
    this.garageRev = { carId: this.carId, stage, response, time: 0, throttle: 0, rpm: idleRpm,
      idleRpm, rpmMax: redlineRpm, gear: 'N', speed: 0 };
  }

  // Run a short, unloaded throttle blip on the audio graph without applying
  // torque to the parked vehicle or altering its gearbox or race telemetry.
  updateGarageRev(dt, inspecting) {
    const rev = this.garageRev;
    if (!rev) return;
    if (!inspecting || rev.carId !== this.carId || rev.stage !== this.hud.garageRevStage || rev.time >= 2.8) {
      if (this.state === 'menu') this.audio.silence();
      this.garageRev = null;
      return;
    }
    rev.time += dt;
    rev.throttle = rev.time < .12 || rev.time > 1.03 ? 0 : .94;
    const target = rev.idleRpm + rev.throttle * (rev.rpmMax - rev.idleRpm);
    rev.rpm = THREE.MathUtils.damp(rev.rpm, target, rev.throttle ? rev.response : 2.1, dt);
    this.car.model.spinFan?.(dt, rev.rpm);
    this.audio.update(dt, rev, REV_PREVIEW);
  }

  /** Apply stock + garage upgrade tuning for the currently equipped car. */
  applyActiveVehicleTuning(fixedGT = false) {
    const car = getCar(fixedGT ? 'gt' : this.carId);
    const saved = fixedGT ? null : this.career?.carUpgrades?.(car.id);
    this.vehicle.setTuning(applyCarUpgrades(car, saved));
    const { upgrades, nitro } = this.vehicle.tuning;
    this.input.setNitroAvailable?.(nitro.enabled);
    this.hud.setFittedUpgrades?.(upgrades, nitro.enabled);
    // The fixed-spec weekend overrides the driver's build only for that event.
    if (fixedGT) this.hud.runSetup = challengeSetup('gt', upgrades);
    if (fixedGT || this.fixedGT) {
      this.fixedGT = fixedGT;
      this.syncEngineProfile();
      this.car?.setLook({ engineStage: upgrades.engine, tyreStage: upgrades.tires,
        chassisStage: upgrades.chassis, nitroStage: upgrades.nitro });
    }
  }

  /**
   * Drive another car (an id from src/vehicle/cars.js): its own physics tuning, body and interior.
   * The caller (MetaLayer.applyLook) paints it afterwards.
   */
  setCar(carId) {
    const car = getCar(carId);
    const ready = hasCarModel(car.id);
    const changed = this.carId !== car.id;
    if (changed) this.warmToken = (this.warmToken || 0) + 1;
    if (changed || ready) {
      this.carRequest = null;
      this.carModelLoading = null;
      this.hud.setCarLoading?.(false);
    }
    if (!ready && this.carModelLoading !== car.id) {
      const request = {};
      this.carRequest = request;
      this.carModelLoading = car.id;
      this.hud.setCarLoading?.(true, car);
      const current = () => !this.disposed && this.carRequest === request && this.carId === car.id;
      loadCarModels([car.id]).then(() => {
        if (!current()) return;
        // Keep a failed preview retryable. Driving still has the playable fallback.
        if (!hasCarModel(car.id)) return;
        this.buildCarVisual();
        this.meta?.paintCar(this.car, car.id);
      }).catch(error => {
        if (current()) console.warn('[garage] car preview failed', error);
      }).finally(() => {
        if (!current()) return;
        this.carRequest = null;
        this.carModelLoading = null;
        const loaded = this.car.carId === car.id && this.car.model.userData.visualReady;
        this.hud.setCarLoading?.(false, loaded ? null : car);
      });
    }
    if (changed) {
      this.carId = car.id;
      const pose = this.vehicle.getState();
      this.applyActiveVehicleTuning();
      this.vehicle.teleport({ position: pose.position, quaternion: pose.quaternion });
      if (this.state !== 'menu') this.syncEngineProfile();
    }
    if (ready && this.car.carId === car.id && this.car.model.userData.visualReady) {
      if (changed && !this.startingRun) this.warmGarageCars();
      return;
    }
    if (!ready) {
      // Don't build and upload a throwaway hatch for each tap. Leave the previous
      // exterior in place until the requested GLB arrives. Driving still gets a fallback.
      if (this.hud.isGarageShowcaseActive?.() && !this.startingRun) return;
      if (this.car.model.userData.visualCarId === car.id) return;
    }
    this.buildCarVisual();
  }

  /**
   * Show the CarVisual for this.carId, keeping lights and neon. Built cars are kept (carVisuals) and swapped
   * back in: rebuilding a model car and re-uploading its textures stalled the garage 0.3-0.6 s per switch.
   */
  buildCarVisual() {
    const old = this.car;
    this.carVisuals ??= new Map();
    const layout = this.vehicle.wheelLayout.map((w) => ({ ...w }));
    const key = carVisualKey(this.carId, layout);
    let next = this.carVisuals.get(key);
    const fresh = !next;
    if (fresh) {
      next = new CarVisual({ wheelLayout: layout, carId: this.carId, world: this.world, deferCockpit: this.state === 'menu' && !this.startingRun });
      if (next.model.userData.visualReady) this.carVisuals.set(key, next);
    }
    const quality = getQualityPreset(this.settings.quality, this.autoQuality);
    next.setQuality(quality);
    setCarPaintQuality(next.model, quality, this.map?.id);
    if (fresh) this.prewarmShaders(next.group);
    old.inspectPart?.(null);
    old.model?.setBonnet?.(0);
    this.bonnetAngle = 0;
    this.garageShot = null;
    this.car = next;
    this.scene.add(next.group);
    next.setHeadlights(old.headlightMode);
    next.setNight(old.night);
    next.setNeon({ level: old.neonLevel, on: old.neonWanted });
    if (old !== next) {
      old.group.removeFromParent();
      if (![...this.carVisuals.values()].includes(old)) old.dispose();
    }
    this.damage?.attach(next);
    this.cameraRig.cockpitEye = next.cockpitEye;
    this.applyCarReflections(next);
    if (!this.hud.isGarageShowcaseActive?.()) this.trimGarageCars();
    if (this.state === 'menu' && !this.startingRun) this.warmGarageCars(); // the next ‹ › neighbours, while the player looks
  }

  /** Build a smooth outdoor sky-dome reflection probe once as a fallback when no scene environment exists yet. */
  ensureCarReflectionEnv() {
    if (this.carReflectionTarget) return this.carReflectionTarget.texture;
    if (!this.renderer) return null;
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const skyScene = new THREE.Scene();
      const domeGeo = new THREE.SphereGeometry(20, 24, 16);
      const pos = domeGeo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const col = new THREE.Color();
      const zenith = new THREE.Color(0x88b4e6);
      const horizon = new THREE.Color(0xf6ebd8);
      const ground = new THREE.Color(0x5c4c3a);
      for (let i = 0; i < pos.count; i += 1) {
        const ny = pos.getY(i) / 20;
        if (ny >= 0) col.copy(horizon).lerp(zenith, Math.pow(ny, 0.65));
        else col.copy(horizon).lerp(ground, Math.min(1, Math.pow(-ny, 0.55)));
        colors[i * 3] = col.r;
        colors[i * 3 + 1] = col.g;
        colors[i * 3 + 2] = col.b;
      }
      domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
      skyScene.add(new THREE.Mesh(domeGeo, domeMat));
      this.carReflectionTarget = pmrem.fromScene(skyScene, 0.04);
      domeGeo.dispose();
      domeMat.dispose();
      pmrem.dispose();
      return this.carReflectionTarget.texture;
    } catch {
      return null;
    }
  }

  /** Ensure a fallback sky-dome environment map exists on the scene so clearcoated car models reflect smoothly. */
  applyCarReflections() {
    if (!this.scene || this.scene.environment) return;
    const fallback = this.ensureCarReflectionEnv();
    if (fallback) {
      this.scene.environment = fallback;
      this.scene.environmentIntensity = 1;
    }
  }

  /** Free every kept car except the one on screen (teardownMap disposes that one with the scene). */
  dropCarVisuals() {
    for (const visual of this.carVisuals?.values() || []) if (visual !== this.car) visual.dispose();
    this.carVisuals?.clear();
    this.carRequest = null;
    this.carModelLoading = null;
    this.hud.setCarLoading?.(false);
    this.warmToken = (this.warmToken || 0) + 1; // stop any build still queued for the old map
  }

  /**
   * Free roam from the menus: one free run per map, then open for good once every track there is finished.
   * Returns false (with a toast) when it is locked; story missions start roam directly and do not use the run.
   */
  takeFreeRoam() {
    if (this.world?.apex) return true;
    const modes = this.modes || [];
    if (!isRoamOpen(modes, this.records, this.career?.profile.freeRoamUsed?.[this.map.id])) {
      this.hud.toast(`Free roam opens for good once you finish every track on ${this.map.label}`, 'warn');
      return false;
    }
    if (!allTracksFinished(modes, this.records)) {
      this.career?.useFreeRoam?.(this.map.id);
      this.meta?.refreshProfile?.();
    }
    return true;
  }

  /** Class rank of the car being driven, upgrades included: race time limits scale with it (carTimeFactor). */
  carRank() {
    return effectiveClassInfo(getCar(this.carId), this.career?.carUpgrades?.(this.carId)).rank;
  }

  isLowQuality() {
    return (this.settings.quality === 'Auto' ? this.autoQuality : this.settings.quality) === 'Low';
  }

  /** Low-memory devices retain the current exterior and at most two adjacent cars. */
  trimGarageCars(neighbours = null) {
    if (!this.touchDevice && !this.isLowQuality() && this.autoQuality !== 'Low') return;
    const keep = new Set([this.carId, this.car?.carId, this.carModelLoading, ...(neighbours || [])]);
    for (const entry of this.remotePlayers?.cars?.values() || []) keep.add(entry.carId);
    for (const [key, visual] of this.carVisuals || []) {
      if (visual === this.car) continue;
      if (neighbours ? !keep.has(visual.carId) : this.carVisuals.size > 3) {
        this.carVisuals.delete(key);
        visual.dispose();
      } else keep.add(visual.carId);
    }
    trimCarModels(keep);
  }

  /** Fetch both neighbours immediately. Only build one exterior per idle turn. */
  warmGarageCars() {
    if (!this.hud.isGarageShowcaseActive?.()) return;
    const order = this.hud.carsByLock?.(this.hud.garage?.favorites || []) || CARS;
    const at = Math.max(0, order.findIndex((car) => car.id === this.carId));
    const ids = [...new Set([1, -1].map((dir) => order[(at + dir + order.length) % order.length]?.id))]
      .filter((id) => id && id !== this.carId);
    const token = (this.warmToken || 0) + 1;
    this.warmToken = token;
    const world = this.world;
    const current = () => token === this.warmToken && !this.disposed && this.world === world
      && this.state === 'menu' && this.hud.isGarageShowcaseActive?.();
    const idle = (fn) => typeof requestIdleCallback === 'function'
      ? requestIdleCallback(fn, { timeout: 1200 }) : setTimeout(fn, 180);
    this.trimGarageCars(ids);
    if (this.atmosphere?.paperSky && this.atmosphere.probeOptions.size <= 128) {
      const looks = ['night', 'sunset', 'day'].filter(key => !this.atmosphere.paperEnvironments.has(key));
      const bake = () => {
        if (!current() || this.contextLost) return;
        this.atmosphere.paperEnvironment(looks.shift());
        if (looks.length) idle(bake);
      };
      if (looks.length) idle(bake);
    }
    const pending = ids.filter((id) => ![...this.carVisuals.values()].some((v) => v.carId === id));
    const build = async (id) => {
      if (!current() || this.contextLost) return;
      if (hasCarModel(id) && this.carId !== id) {
        // The first synthesis of a new engine's harmonics also costs a frame on a phone.
        const car = getCar(id);
        const tuning = applyCarUpgrades(car, this.career?.carUpgrades?.(id));
        if (car.sound?.synth) idle(() => { if (current()) synthWaves(upgradeSound(car, tuning.upgrades).synth); });
        const { wheelLayout } = new Vehicle({ world, tuning });
        const key = carVisualKey(id, wheelLayout);
        if (!this.carVisuals.has(key)) {
          const visual = new CarVisual({ wheelLayout, carId: id, world, deferCockpit: true });
          const quality = getQualityPreset(this.settings.quality, this.autoQuality);
          visual.setQuality(quality);
          setCarPaintQuality(visual.model, quality, this.map?.id);
          this.meta?.applyLook(visual, id);
          this.carVisuals.set(key, visual);
          await this.prewarmShaders(visual.group);
          if (current() && this.carVisuals.get(key) === visual) this.warmCarTextures(visual, current, idle);
        }
      }
    };
    for (const id of pending) {
      loadCarModels([id]).then(() => {
        if (current()) idle(() => build(id).catch(error => console.warn('[garage] preview unavailable', error)));
      });
    }
  }

  /** compileAsync prepares materials but doesn't upload their images. Spread the
   * larger GLB maps over idle turns, skipping textures already used by this renderer. */
  warmCarTextures(visual, current, idle) {
    const textures = new Set();
    for (const material of visual.model.ownMaterials || []) {
      for (const value of Object.values(material)) {
        if (value?.isTexture && value.image && value.version > 0) textures.add(value);
      }
    }
    const queue = [...textures];
    const upload = () => {
      if (!current() || this.contextLost || this.car === visual) return;
      this.renderer.initTexture(queue.shift());
      if (queue.length) idle(upload);
    };
    if (queue.length) idle(upload);
  }

  /** Three traverses all materials, including hidden ones, but gathers visible lights
   * from BOTH arguments. An off-scene preview replaces the active car, so count only
   * the scene's lights. Otherwise we compile for two cars and stall on first draw. */
  prewarmShaders(root = this.scene) {
    patchUnderglowTree(root);
    if (root === this.scene && this.settings.motionBlur) {
      this.renderer.compileAsync(this.speedBlur.pass, this.speedBlur.camera).catch(() => {});
    }
    const visible = root.visible;
    if (root !== this.scene && !root.parent) root.visible = false;
    try {
      return this.compilePrograms(root).catch(() => {});
    } finally {
      root.visible = visible;
    }
  }

  // Three links programs at compile time but defers looking up shader uniforms until
  // first use. Resolve new programs once ready, while the loading screen is up or the
  // next car is still off stage. Skip programs released by a newer selection.
  compilePrograms(root) {
    const renderer = this.renderer;
    const programs = renderer.info?.programs;
    const start = programs?.length || 0;
    const ready = renderer.compileAsync(root, this.cameraRig.camera, this.scene);
    const added = programs?.slice(start) || [];
    const warmup = ready.then(() => {
      if (this.contextLost || this.disposed || renderer.info?.programs !== programs) return;
      for (const program of added) {
        if (programs.includes(program) && program.isReady?.()) program.getUniforms?.();
      }
    });
    const pending = this.compiling ??= new Set();
    pending.add(warmup);
    return warmup.finally(() => pending.delete(warmup));
  }

  async _waitForCompiles() {
    // A second preview can start while the first batch is linking.
    while (this.compiling?.size) await Promise.allSettled(this.compiling);
  }

  /**
   * CrazyGames: saves live only in the SDK data module (src/platform/saveStore.js). Attach it, then re-read
   * career, settings, records and the tutorial from it. Progress made before a slow SDK attached is merged
   * into the account's save rather than lost. (A later change of account reloads the game: switchAccount.)
   */
  useCloudSave() {
    if (this._cloudAttached || this.disposed) return;
    if (!savesAreCloudOnly()) return; // web build: localStorage, already read at startup
    const cloud = this.platform.dataStorage;
    if (!cloud) return;
    const playing = JSON.stringify(this.career.profile);
    if (!attachCloudSave(cloud)) return;
    this._cloudAttached = true;
    // Progress from before the attach (slow SDK init) or from the guest session (a login) joins the account's
    // save; the higher-XP copy leads and unlocks from both are kept (mergeProfiles).
    const account = saveStore.getItem(CAREER_KEY);
    if (account !== playing) saveStore.setItem(CAREER_KEY, account ? mergeProfiles(account, playing) : playing);
    this.career.load();
    if (this.map?.id) {
      this.records = loadRecords(this.map.id);
      this.hud?.setRecords?.(this.records);
    }
    const syncedSettings = loadSettings();
    if (syncedSettings) {
      if (this.sharedTimeOfDay) {
        this.sharedTimeOfDay = syncedSettings.timeOfDay;
        syncedSettings.timeOfDay = this.settings.timeOfDay;
      }
      this.applySettings({ ...syncedSettings, map: this.map?.id || syncedSettings.map }, { save: false });
      this.hud?.setSettings?.(this.settings);
    }
    this.lesson?.reload?.();
    this.meta?.refreshProfile?.();
    if (!this.career.run) {
      this.career.knownUnlocks = this.career.progressionUnlockedIds();
      if (this.meta && this.car && this.state === 'menu') {
        this.meta.refreshAll();
        this.meta.applyLook(this.car);
        this.applyActiveVehicleTuning();
      }
    }
  }

  /** Build speed traps across every map, plus universal drift clipping zones where scenery lacks them. */
  buildCourseProps() {
    const mainRoads = (this.world?.roads || []).filter((road) => road.curvature && road.length >= 600).slice(0, 3);
    this.courseTraps = [];
    for (let i = 0; i < mainRoads.length; i += 1) {
      const road = mainRoads[i];
      const prefix = `${this.map?.id || 'map'}:r${road.id ?? i}`;
      const traps = new SpeedTraps(road, { prefix, count: i === 0 ? 3 : 2 });
      if (traps.mesh) this.scene.add(traps.mesh);
      this.courseTraps.push(traps);
    }
    this.courseClips = [];
    if (!this.scenery?.clipZone) {
      for (const road of this.world?.lunar ? mainRoads : mainRoads.slice(0, 2)) {
        const clips = new ClipZones(road, this.map?.id);
        if (clips.mesh) this.scene.add(clips.mesh);
        this.courseClips.push(clips);
      }
    }
    this.millExit = this.world.paper && this.map?.id === 'paper' ? new MillExit(this.world) : null;
    this.clipProviders = this.scenery?.clips || (this.scenery?.clipPasses ? [this.scenery.clipPasses] : this.courseClips);
    this.roadPasses = new RoadPasses(this.world.roads, this.clipProviders, this.scenery?.mill?.tabs);
    // Contracts follow the same providers that score hits, including authored and third-road gates.
    if (this.career) {
      const routes = this.world.routes || {};
      const available = this.modes?.filter(m => !m.practice && this.clipProviders.some(c =>
        c.zones.length && c.road.id === routes[m.route]?.roadId));
      const first = available?.find(m => this.world.apex || isTrackOpen(this.modes, this.records || {}, m.id));
      this.career.clipRoute = first?.label || (available?.length ? 'Unlock ' + available[0].label : null);
    }
  }

  checkCourseClips(state, drift, box, dt) {
    let paid = null;
    for (const clips of this.courseClips) paid = clips.check(state, drift, this.session, box, dt) || paid;
    return paid;
  }

  checkCourseTraps(state) {
    if (this.mode?.practice || this.weekly || this.partyRun) return;
    let hit = null;
    for (const traps of this.courseTraps) hit = traps.check(state, this.session, this.trapPreview) || hit;
    if (!hit) return;
    const res = this.career?.recordSpeedTrap(hit);
    const units = this.settings.units;
    const speed = formatSpeed(hit.speedKmh, units);
    const label = hit.launch ? 'START · ' + speed : speed + (res?.clearedNow ? ' ★ TARGET' : '');
    this.hud.flashStyleCallout?.({ kind: 'speedTrap', label: label.toUpperCase(), bonus: res?.credits || 0 });
    this.audio.stylePing?.('transition');
    this.haptics?.cue?.('clip');
    const target = hit.launch ? 'Flying lap for target' : 'Target ' + formatSpeed(hit.targetKmh, units);
    const pb = res?.prevKmh ? ' · ' + formatSpeed(hit.speedKmh - res.prevKmh, units, true) : '';
    this.hud.toast(`${hit.name}${res?.isPb ? ' PB' : ''} · ${speed}${pb} · ${target}${res?.credits ? ' · +' + res.credits + ' CR' : ''}`, res?.isPb ? 'good' : 'info', { race: 'keep' });
  }

  refreshMapQuests() {
    if (!this.hud?.setMapQuests) return;
    this.hud.setMapQuests(this.adventure?.questsSummary?.() || null);
  }

  startQuest(questId) {
    this.adventure?.launchQuest?.(questId);
  }

  /**
   * First launch: once the driver has a name, go straight into a short scored event (a clear goal, a
   * medal and XP inside two minutes, then "Next event" on the results) rather than open free roam.
   */
  startFirstDrive() {
    if(this.map.id==='hollow'){this.beginRun('roam');this.hud.toast('Garage radio opens the Hollow Creek dispatch board.', 'info');return;}
    // A sprint first: speed and scenery with a low skill floor. Drift comes once the handling has clicked.
    const first = ['sprint', 'drift'].find((id) => this.modes.some((mode) => mode.id === id));
    if (!first) {
      this.beginRun('roam');
      this.hud.toast('Explore the mountain. P opens the events board.', 'info');
      return;
    }
    this.beginRun(first);
    const bronze = this.career.targetsFor(first)?.bronze;
    this.hud.toast(first === 'drift'
      ? `First challenge: slide through the corners with the handbrake. ${bronze ? `Score ${bronze.toLocaleString('en-US')} for bronze.` : ''}`
      : 'First challenge: one lap against the clock. Beat the bronze time to earn your first medal.', 'info');
  }

  /**
   * Sync the CrazyGames player account (username + avatar). The driver name can't be edited on CrazyGames:
   * logged in it is the account's username, logged out a random guest name. A change of account after
   * startup (login, logout, another account) reloads the game on that account's save (switchAccount).
   */
  applyPlatformIdentity(user, { fromPrompt = false } = {}) {
    if (this.disposed || !IS_CRAZY_BUILD) return; // the web build has no CrazyGames account: the player names themself
    const prevName = this.platformUser?.username || null;
    const nextName = user?.username || null;
    const known = this.identityKnown;
    this.platformUser = user || null;
    // The first account seen with the save attached is the one this session runs on; only later changes switch.
    if (cloudSaveAttached()) this.identityKnown = true;
    if (known && nextName !== prevName) {
      this.switchAccount({ login: Boolean(nextName && !prevName) });
      return;
    }
    if (this.career?.useAccountName?.(nextName) && nextName) {
      track('name_submit', { custom: false, from: fromPrompt ? 'platform_prompt' : 'platform' });
    }
    this.meta?.refreshProfile?.();
  }

  /**
   * The CrazyGames account changed. A guest who logs in brings this session's career and records into the
   * account's save (merged, nothing lost); after a logout or a switch to another account nothing carries over.
   * Saving then stops and the game reloads, so every system reads the new account's save; during a run the
   * reload waits for the next menu or restart.
   */
  switchAccount({ login }) {
    if (this.accountReloadPending) return;
    if (login) {
      saveStore.setItem(CAREER_KEY, JSON.stringify(this.career.profile));
      saveRecords(this.records, this.map.id);
    }
    suspendForAccountChange({ merge: login });
    this.accountReloadPending = true;
    if (this.state === 'menu') this.reloadForAccount();
    else this.hud?.toast?.('CrazyGames account changed. The game reloads with its save after this run.', 'info');
  }

  reloadForAccount() {
    this.hud?.showLoading?.(0, 'Loading your save');
    globalThis.location?.reload();
  }

  async usePlatformName() {
    if (this.namingFromPlatform) return;
    this.namingFromPlatform = true;
    try {
      const user = await this.platform?.getUserDetails?.();
      // undefined: the lookup failed. Keep the current name rather than treating it as a logout.
      if (user !== undefined) this.applyPlatformIdentity(user);
    } finally {
      this.namingFromPlatform = false;
    }
  }

  // ---------------------------------------------------------------- replays

  /**
   * A replay player for a recorded run (a decoded ghost): it poses the car from the ghost over [start, end] and
   * directs the camera (src/game/replayDirector.js). Nothing is simulated; the race and career are untouched.
   * loop: start again at the end (the replay behind the results) instead of finishing (Watch replay).
   */
  makeReplay(ghost, { start = 0, end = null, loop = false } = {}) {
    if (!ghost?.count) return null;
    const player = new GhostPlayer(ghost);
    const to = Math.min(player.duration, end ?? player.duration);
    const from = Math.max(0, Math.min(start, to));
    if (!(to - from > 2)) return null;
    const pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    // Resting suspension (compression is metres from rest, about ±0.03 while driving); no contact, so no tyre effects.
    const wheels = Array.from({ length: 4 }, () => ({ compression: 0, spinAngle: 0, contact: false, contactPoint: new THREE.Vector3() }));
    return {
      player, start: from, end: to, loop,
      time: from,
      shots: planShots(to - from, ghost.count).map((shot) => ({ ...shot, start: shot.start + from, end: shot.end + from })),
      shot: null,
      pose,
      look: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() },
      last: new THREE.Vector3(),
      state: { position: pose.position, quaternion: pose.quaternion, forward: new THREE.Vector3(0, 0, -1), speed: 0, speedKmh: 0, steerAngle: 0, brake: 0, gear: 3, boosting: false, wheels },
    };
  }

  /**
   * Watch a recorded run full screen (this run, your best, or a leaderboard ghost). P or Back returns to where
   * it was started (results or leaderboard).
   * @param {object} ghost  GhostData from ghostCodec.decodeGhost or GhostRecorder.finish
   * @param {{label?: string, from?: 'finish'|'leaderboard', modeId?: string}} [options]
   */
  startReplay(ghost, { label = '', from = 'finish', modeId = null, segment = null } = {}) {
    if (this.state !== 'finished' && this.state !== 'menu') return false;
    const r = this.makeReplay(ghost, segment || {});
    if (!r) return false;
    Object.assign(r, { from, modeId, label, segment: Boolean(segment), returnState: this.state });
    this.cameraRig.resetMotion();
    this.replay = r;
    this.state = 'replay';
    this.input.setDrivingEnabled(false);
    this.haptics?.silence?.();
    this.audio.silence();
    this.meta?.hideGhost?.();
    this.hud.showReplay?.({ label, duration: r.end - r.start });
    this.hud.setExport?.(this.clip?.supported ? 'idle' : 'unsupported');
    track('replay_start', { from, map: this.map.id, mode: modeId, seconds: Math.round(r.end - r.start) });
    return true;
  }

  /**
   * After a finish, the lap just driven plays behind the results instead of the camera circling a parked car:
   * the best lap of a multi-lap event, the whole run otherwise. It waits a moment so the finish itself (and the
   * share card's frame) shows first, and stops as soon as the results are left.
   */
  startFinishReplay(ghost, laps) {
    const window = lapWindow(laps, ghost?.count ? (ghost.count - 1) / ghost.rate : 0);
    this.finishReplay = window ? this.makeReplay(ghost, { ...window, loop: true }) : null;
    if (this.finishReplay) this.finishReplay.delay = 1.4;
  }

  /** Advance a replay by dt and return the car state to draw. */
  updateReplay(r, dt) {
    r.time += dt;
    if (r.time >= r.end + 0.8) {
      if (!r.loop && (this.clip?.rec || this.clip?.file)) {
        this.clip.stop();
        r.time = r.end;
      } else if (!r.loop) { this.stopReplay(); return this.vehicle.getState(); }
      else {
        this.cameraRig.resetMotion();
        r.time = r.start;
        r.shot = null; // a hard cut back to the opening shot
      }
    }
    const t = Math.min(r.time, r.end);
    const result = r.player.poseAt(t, r.pose.position, r.pose.quaternion);
    const s = r.state;
    const moved = r.pose.position.distanceTo(r.last);
    s.speed = dt > 0 && moved < 60 ? moved / dt : s.speed;
    s.speedKmh = s.speed * 3.6;
    s.steerAngle = result.steer;
    s.forward.set(0, 0, -1).applyQuaternion(r.pose.quaternion);
    for (const wheel of s.wheels) wheel.spinAngle += (s.speed * dt) / 0.33;
    r.last.copy(r.pose.position);
    if (r === this.replay) this.hud.setReplayClock?.(t - r.start, r.end - r.start);
    return s;
  }

  /** Camera for a replay. shiftRight > 0 frames the car right of centre (clear of the results panel). */
  aimReplayCamera(r, dt, shiftRight = 0) {
    if (!r) return;
    const shot = shotAt(r.shots, r.time);
    const cut = shot !== r.shot;
    r.shot = shot;
    const poseAt = (t) => {
      r.player.poseAt(Math.max(r.start, Math.min(t, r.end)), r.look.position, r.look.quaternion);
      return r.look;
    };
    const view = shotCamera(shot, poseAt, Math.min(r.time, r.end));
    this.cameraRig.aim(dt, view.eye, view.target, view.fov, cut, shiftRight);
  }

  stopReplay() {
    const r = this.replay;
    if (!r) return;
    this.replay = null;
    this.clip?.clear();
    this.state = r.returnState;
    if (r.loaner) {
      this.career.weeklyLoaner = false;
      this.meta.applyLook(this.car);
    }
    this.cameraRig.snap();
    this.cameraRig.startBlend();
    if (this.finishReplay) this.finishReplay.shot = null; // pick the background replay's shot up cleanly
    this.hud.endReplay?.(r.from, r.modeId);
  }

  /** The stored challenge, if this map can run its event. */
  playableChallenge() {
    const challenge = storedChallenge();
    return challenge && challenge.map === this.map.id && this.modes?.some((mode) => mode.id === challenge.mode) ? challenge : null;
  }

  challengeTarget(challenge = this.challenge) {
    if (!challenge || (challenge.time == null && challenge.score == null)) return '';
    return challenge.time != null ? formatTime(challenge.time) : `${Math.round(challenge.score).toLocaleString('en-US')} pts`;
  }

  /** What the title screen's main button does now, with its label and hint. */
  /**
   * What the Home "next" card offers. label/hint are the long form; title, goals (two or three short chips),
   * reward and streak are what the card actually shows.
   */
  titleIntent() {
    const modeLabel = (id) => this.modes?.find((mode) => mode.id === id)?.label || getMode(id)?.label || id;
    const up = (text) => String(text || '').toUpperCase();
    if (this.challenge) {
      const who = this.challenge.by || 'A friend';
      const target = this.challengeTarget();
      const setup = this.challenge.setup;
      const setupHint = setup ? ` · ${getCar(setup.car).label} · Engine/tyres/nitro/chassis ${setup.kit.split('').join('/')} · Your setup stays equipped.` : '';
      return {
        id: 'challenge', label: 'TAKE THE CHALLENGE',
        hint: target ? `${who} set ${target} in ${modeLabel(this.challenge.mode)} on ${this.map.label}. Beat it.${setupHint}` : `${who} sent you ${modeLabel(this.challenge.mode)} on ${this.map.label}.`,
        title: up(modeLabel(this.challenge.mode)), goals: [target ? `BEAT ${target}` : 'BEAT THEIR RUN', `FROM ${up(who).slice(0, 14)}`, ...(setup ? [up(getCar(setup.car).label) + ' · ' + setup.kit] : [])],
      };
    }
    if ((this.career?.profile.stats?.finishes || 0) === 0 && this.map.id !== 'hollow') {
      const first = ['sprint', 'drift'].find((id) => this.modes?.some((mode) => mode.id === id));
      if (first) {
        return {
          id: 'first', label: 'FIRST RACE',
          hint: first === 'sprint' ? `One run against the clock on ${this.map.label}. Beat the bronze time for your first medal.` : `A two-minute drift challenge on ${this.map.label}.`,
          title: up(modeLabel(first)), goals: first === 'sprint' ? ['1 LAP', 'BEAT BRONZE'] : ['2 MIN', 'DRIFT FOR POINTS'],
        };
      }
    }
    if (this.map.id === 'lunar' || this.map.id === 'paper') {
      const stage = nextUnfinishedTrack(this.modes, this.records);
      if (stage) return {
        id: 'next', label: 'NEXT STAGE', modeId: stage.id, title: up(stage.label),
        hint: stage.tagline, goals: [this.map.id === 'paper' ? 'UNFINISHED' : `STAGE ${this.modes.indexOf(stage) + 1}`, stage.timeLimit ? 'DRIFT' : 'TIME TRIAL'],
      };
    }
    // Today's challenge first, then the next unmedalled event.
    const daily = this.career?.daily?.();
    if (daily && !daily.done && this.modes?.some((mode) => mode.id === daily.modeId)) {
      const streak = daily.streak > 0 ? `Day ${daily.streak + 1} streak · ` : '';
      const goals = [];
      if (Number.isFinite(daily.target)) goals.push(daily.kind === 'score' ? `${formatTarget('score', daily.target)} PTS` : `UNDER ${formatTarget('time', daily.target)}`);
      if (daily.clean) goals.push('NO RESETS');
      if (daily.timeOfDay) goals.push(up(daily.timeOfDay === 'sunset' ? 'dusk' : daily.timeOfDay));
      return {
        id: 'daily', label: 'TODAY’S CHALLENGE', hint: `${streak}${daily.text} · +${daily.xp} XP`, modeId: daily.modeId,
        title: up(daily.modeLabel || modeLabel(daily.modeId)), goals, reward: `+${daily.xp} XP`, streak: (daily.streak || 0) + 1,
      };
    }
    const next = this.career?.nextEvent?.(null);
    if (next && this.modes?.some((mode) => mode.id === next) && !this.career.profile.medals[this.career.trackKey(next)]) {
      const target = this.career.nextMedal(next);
      return {
        id: 'next', label: 'NEXT EVENT', hint: `${modeLabel(next)}${target ? ` · ${target.text} for your first medal` : ''}`, modeId: next,
        title: up(modeLabel(next)), goals: target ? [up(target.text)] : ['FIRST MEDAL'],
      };
    }
    // Free roam spent and tracks still to finish: point at the next unfinished track instead.
    if (!isRoamOpen(this.modes || [], this.records, this.career?.profile?.freeRoamUsed?.[this.map.id])) {
      const track = nextUnfinishedTrack(this.modes, this.records);
      if (track) return { id: 'next', label: 'NEXT EVENT', hint: `${track.label} · finish every track to open free roam`, modeId: track.id, title: up(track.label), goals: ['NEXT TRACK'] };
    }
    return { id: 'roam', label: 'FREE ROAM', hint: 'Free roam the mountain, or pick a race from Garage & Events', title: 'FREE ROAM', goals: ['NO CLOCK', up(this.map.label)] };
  }

  startChallenge() {
    const challenge = this.challenge;
    if (!challenge || (challenge.until && Number(challenge.until) <= Date.now())) {
      storeChallenge(null);
      this.challenge = null;
      this.hud.toast('Challenge unavailable or expired', 'warn');
      return;
    }
    if (!isTrackOpen(this.modes, this.records, challenge.mode)) {
      this.hud.toast('Finish ' + (trackBefore(this.modes, challenge.mode)?.label || 'the previous track') + ' to open the challenge', 'info');
      this.hud.showMenu();
      return;
    }
    if (!this.beginRun(challenge.mode)) return;
    const target = this.challengeTarget(challenge);
    if (target) this.hud.toast(`Beat ${challenge.by ? `${challenge.by}’s` : 'the'} ${target}`, 'info');
  }

  /**
   * @param {{focusLoss?: boolean}} [opts]  focusLoss: the tab or iframe lost focus. The game still freezes, but
   *   CrazyGames asks for no gameplayStop then; resuming re-sends nothing because the SDK still thinks play is on.
   */
  pause({ focusLoss = false } = {}) {
    if (this.state !== 'running' && this.state !== 'countdown') return;
    if (!focusLoss) this.platform?.gameplayStop();
    this.pausedFrom = this.state;
    this.state = 'paused';
    syncMusicVolume(this);
    this.input.setTouchStaged?.(false);
    this.input.setDrivingEnabled(false);
    this.haptics?.silence?.();
    this.audio.silence();
    this.hud.showPause(this.partyRace?.runActive ? 'Your car is paused. The shared clock keeps running.' : this.mode.id === 'drift' ? 'The clock and your combo are frozen.' : '', this.partyRace?.runActive);
  }

  onTimeExpired(event) {
    if (this.state !== 'running') return;
    this.platform?.gameplayStop();
    this.pausedFrom = 'running';
    this.state = 'paused';
    syncMusicVolume(this);
    this.input.setTouchStaged?.(false);
    this.input.setDrivingEnabled(false);
    this.haptics?.silence?.();
    this.audio.silence();
    const key = trackKey(this.map.id, this.mode.id);
    const extraSeconds = extraTimeSecondsFor(key);
    const canExtend = !this.weekly && Boolean(event?.canExtend) && this.isRewardedReady();
    track('race_timeout', { map: this.map.id, mode: this.mode.id, used: event?.used || 0, canExtend });
    this.hud.showTimeoutPause?.({ extraSeconds, canExtend, access: rewardAccess(this.platform), used: event?.used || 0, maxUses: this.session?.maxTimeExtensions ?? 1, progress: this.session?.hud?.progress });
  }

  extendRunTime() {
    if (this.weekly || this.state !== 'paused' || !this.session?.timedOut) return;
    const extraSeconds = extraTimeSecondsFor(trackKey(this.map.id, this.mode.id));
    this.runRewardedAd({
      onReward: () => {
        if (!this.session?.extendTime?.(extraSeconds)) return;
        track('race_time_extend', { map: this.map.id, mode: this.mode.id, extraSeconds, extensions: this.session.timeExtensions });
        this.hud.toast?.(`+${extraSeconds}s added! Push to the finish!`, 'good');
        this.resume();
      },
    });
  }

  resume() {
    if (this.state !== 'paused' || this.session?.timedOut) return;
    if (this.paperPractice?.finished) return this.retryPractice();
    // An ad or an iOS interruption can leave the AudioContext suspended; this click is a fresh gesture.
    this.audio.unlock();
    this.state = this.pausedFrom || 'running';
    syncMusicVolume(this);
    if (this.state === 'running') this.platform?.gameplayStart();
    if (!this.paperPractice && this.session && !this.meta.room) this.meta.joinRoom(this.mode.id);
    this.hud.showRace();
    if (this.lesson?.showing) this.hud.showHowTo(true);
    if (this.paperPractice) this.hud.drivingCue(this.paperPractice.rival ? 'Computer rival · One lap · Non-contact' : this.taskCue());
    this.input.setDrivingEnabled(this.state === 'running');
    if (this.state === 'countdown') this.input.setTouchStaged?.(true);
  }

  finish(result) {
    this.state = 'finished';
    syncMusicVolume(this);
    this.sessionFinishes += 1;
    this.platform?.gameplayStop();
    this.input.setDrivingEnabled(false);
    this.haptics?.cue?.('finish');
    this.audio.finish();
    if (!this.weekly && !this.partyRun && this.world.paper && result.modeId === 'sprint' && result.isRecord && this.records.sprint) {
      this.records.sprint.setup = this.hud.runSetup;
    }
    if (!this.weekly && !this.partyRun) saveRecords(this.records, this.map.id);
    else result = { ...result, isRecord: false, bestTime: null, bestScore: null };
    this.hud.setRecords(this.records);
    this.hud.setCountdown('');
    this.adventure?.finishRace();
    const meeting = this.mode?.id === 'apex-meeting' ? this.apexMeeting : null;
    meeting?.finish();
    const rewards = meeting ? null : this.meta.finish(result);
    this.hud.setDriving?.(false, 'finish');
    this.lesson?.stopRun();
    const versus = !this.weekly && !this.partyRun && compareChallenge(this.challenge, { mapId: this.map.id, modeId: this.mode?.id, time: result?.time, score: result?.score });
    track('finish', {
      map: this.map.id, mode: this.mode?.id, medal: rewards?.medal?.tier || null, record: Boolean(result?.isRecord),
      xp: rewards?.xpGained ?? null, level: this.career.levelInfo?.().level ?? null, ...(versus ? { challenge: versus.beat ? 'beat' : 'missed' } : {}),
    });
    endRun();
    if (versus) {
      const who = this.challenge.by ? `${this.challenge.by}’s` : 'the';
      const target = this.challengeTarget();
      if (versus.beat) {
        this.hud.toast(`You beat ${who} ${target}. Share it back.`, 'good');
        storeChallenge(null);
        this.challenge = null;
      } else {
        const gap = this.challenge.time != null ? `${Math.abs(versus.gap).toFixed(2)} s` : `${Math.round(Math.abs(versus.gap)).toLocaleString('en-US')} pts`;
        this.hud.toast(`${who[0].toUpperCase()}${who.slice(1)} ${target} still stands: ${gap} to find`, 'info');
      }
    }
    if (result?.isRecord || rewards?.medal?.tier === 'gold') {
      this.platform?.happytime();
    }
    // A record, a new medal or a level-up is where a player decides to keep going: no interstitial straight after.
    if (result?.isRecord || rewards?.medal?.isNew || (rewards?.after?.level ?? 0) > (rewards?.before?.level ?? 0)) {
      this.platform?.suppressNextAd?.();
    }
    this.hud.showFinish(result, rewards, { inParty: Boolean(this.partyRace?.inParty && this.partyRace?.state), askName: this.career.needsName, canReplay: Boolean(this.meta.lastRunGhost?.count), canHighlight: Boolean(this.meta.highlightWindow) });
    meeting?.showClassification();
    this.partyRace?.onFinish(result);
    this.cameraRig.startBlend();
    this.startFinishReplay(this.meta.lastRunGhost, result?.laps);
    setRacing(false); // the race's records, rewards and ghost reach the CrazyGames save now, in one write
  }

  /**
   * An ad is requested: block the UI and input until it ends. Sound is left alone here; CrazyGames wants it
   * muted only once the ad really starts (onAdStarted) and back on when it finishes or fails (off: unmutes).
   */
  setAdBlocking(on) {
    const flag = Boolean(on);
    if (this.adBlocking === flag) return;
    this.adBlocking = flag;
    this.hud?.setAdBlocking?.(flag);
    this.input?.setDrivingEnabled?.(!flag && this.state === 'running');
    if (flag) {
      this.haptics?.silence?.();
      this.platform?.clearAllBanners?.();
      if (this.state === 'running') this.platform?.gameplayStop?.();
    } else {
      this.audio?.setAdMuted?.(false);
      this.lastTime = performance.now();
      if (this.state === 'running') this.platform?.gameplayStart?.();
    }
  }

  /** The ad is playing (SDK adStarted): now mute. */
  onAdStarted() {
    this.setAdBlocking(true);
    this.audio?.setAdMuted?.(true);
  }

  maybeShowMidgameAd(action, { allowFromMenu = false } = {}) {
    const eligible = this.state === 'finished' || (allowFromMenu && this.state === 'menu' && this.sessionFinishes >= 1);
    if (eligible && this.platform?.requestMidgameAd) {
      this.platform.requestMidgameAd({
        onBeforeRequest: () => this.setAdBlocking(true),
        onStart: () => this.onAdStarted(),
        onFinish: () => {
          this.setAdBlocking(false);
          action();
        },
      });
      return;
    }
    action();
  }

  runRewardedAd({ onReward, onUnavailable, onFinish } = {}) {
    const access = rewardAccess(this.platform);
    if (access !== 'ad') {
      if (access === 'unavailable') {
        if (onUnavailable) onUnavailable('unavailable');
        else this.hud?.toast?.('No ad available right now. Try again in a bit.', 'info');
        onFinish?.();
        return;
      }
      onReward?.();
      onFinish?.();
      return;
    }
    if (this.adBlocking || this.platform.adActive) return;
    let settled = false;
    this.platform.requestRewardedAd({
      onBeforeRequest: () => this.setAdBlocking(true),
      onStart: () => this.onAdStarted(),
      onReward: () => {
        if (settled) return;
        settled = true;
        this.setAdBlocking(false);
        onReward?.();
      },
      onFinish: () => {
        settled = true;
        this.setAdBlocking(false);
        onFinish?.();
      },
      onUnavailable: (code) => {
        settled = true;
        this.setAdBlocking(false);
        if (onUnavailable) onUnavailable(code);
        else this.hud?.toast?.('No ad available right now. Try again in a bit.', 'info');
      },
    });
  }

  respawn() {
    if (this.paperPractice) return this.retryPractice();
    if (!this.session || this.state !== 'running') return;
    const bridge = this.world.bridge;
    const cut = this.world.washout;
    const loc = cut && this.world.locate(this.vehicle.getState().position.x, this.vehicle.getState().position.z, this.location);
    const retryJump = cut && (cut.missed || (loc.roadId === 0 && inWashout(loc.s)));
    const pose = retryJump ? this.world.getSpawn('loop', WASHOUT.retry, this.pose) : bridge?.falling || bridge?.loaded
      ? this.world.getSpawn('loop', BRIDGE.recovery, this.pose)
      : this.adventure?.recoveryPose(this.pose) ?? this.session.getRespawnPose(this.pose);
    bridge?.reset();
    cut?.reset();
    this.vehicle.teleport(pose);
    this.car.resetBodyMotion();
    this.carReflections?.invalidate();
    this.effects.resetTyres();
    this.session.addRespawn();
    this.lesson?.resetAttempt?.();
    if (this.lesson?.showing) this.hud.setCoachStep?.(this.lesson.step);
    this.meta.respawn(this.session.hud.elapsed, this.vehicle.getState());
    this.drift.reset({ preserveBank: true });
    this.roadPasses?.reset();
    for (const provider of this.clipProviders || []) provider.reset(true);
    this.millExit?.reset();
    this.scenery?.resetMill?.();
    this.hud.millSpeed?.('');
    this.damage.repair();
    this.cameraRig.snap();
    this.haptics?.silence?.();
    this.audio.respawn();
    this.stuckTimer = 0;
    if (!this.slogan()) this.hud.toast('Back on the road', 'warn');
  }

  /**
   * Phones: go fullscreen and hold landscape when a drive starts (racing needs the width). Android
   * Chrome allows the orientation lock only in fullscreen; iOS Safari has neither, so the HUD's
   * "turn your phone" prompt covers it. Must run inside the tap that started the drive.
   */
  enterMobileLandscape() {
    // CrazyGames sets the orientation itself and forbids the game taking over fullscreen.
    if (IS_CRAZY_BUILD || !globalThis.matchMedia?.('(pointer: coarse)').matches || document.fullscreenElement) return;
    const request = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    request?.then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  }

  toggleFullscreen() {
    if (IS_CRAZY_BUILD) return; // the F key too: fullscreen belongs to the CrazyGames page
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  }

  // ---------------------------------------------------------------- per-frame

  handleGlobalInput(input) {
    if (this.hud.practiceWindow?.open) return;
    if (input.fullscreen) this.toggleFullscreen();
    if (input.mute) {
      // Saved with the settings so a reload stays quiet.
      const muted = !this.settings.muted;
      this.applySettings({ ...this.settings, muted });
      if (this.audio._platformMuted) {
        this.hud.toast(muted ? 'Game muted · CrazyGames audio also muted' : 'CrazyGames host audio is muted', 'info');
      } else {
        this.hud.toast(muted ? 'Sound muted · M to unmute' : 'Sound on', 'info');
      }
    }
    if (input.debug) {
      this.debugVisible = !this.debugVisible;
      this.hud.setDebugVisible(this.debugVisible);
    }
    if (input.pause) {
      if (this.state === 'replay') this.stopReplay();
      else if (this.state === 'paused') this.resume();
      else this.pause();
    }
    if (this.state !== 'running' && this.state !== 'countdown') return;
    if (input.camera) this.cameraRig.cycle();
    if (input.signal && (this.car.lights?.gt || this.car.lights?.aux)) {
      this.car.lights.toggleSignal(input.signal);
      const signal = this.car.lights.signal;
      this.hud.toast(signal === 2 ? 'Hazards' : signal < 0 ? 'Left signal' : signal > 0 ? 'Right signal' : 'Signals off', 'info');
    }
    if (input.headlights) {
      // The lamp switch: off, dipped (low) beam, main (high) beam.
      this.headlightsWanted = this.car.cycleHeadlights();
      this.hud.headlightsOn = this.car.headlightsOn;
      this.hud.syncGarageLightsButton?.();
      this.hud.toast(['Headlights off', 'Low beam', 'High beam'][this.headlightsWanted], 'info');
      this.audio.ui();
    }
    if (input.neon) {
      if (this.car.hasNeon) {
        this.car.setNeon({ on: !this.car.neonWanted });
        this.hud.toast?.(this.car.neonWanted ? 'Underglow on' : 'Underglow off');
      } else {
        this.hud.toast?.('No underglow fitted. Pick a neon colour in the Garage');
      }
      this.audio.ui();
    }
    if (input.respawn) this.respawn();
    if (input.transmission && !this.weekly) {
      const transmission = this.settings.transmission === 'auto' ? 'manual' : 'auto';
      this.applySettings({ ...this.settings, transmission });
      this.hud.toast(transmission === 'manual' ? 'Manual gearbox (Q / E)' : 'Automatic gearbox', 'info');
    }
  }

  updateCountdown(dt) {
    // A shared start time follows the wall clock (it keeps counting through a pause or a slow frame).
    if (this.countdownStartAt !== null && this.countdownStartAt !== undefined) this.countdown = (this.countdownStartAt - Date.now()) / 1000;
    else this.countdown -= dt;
    const shown = this.countdown > 0 ? String(Math.ceil(this.countdown)) : 'GO';
    if (shown !== this.countdownShown) {
      this.countdownShown = shown;
      this.hud.setCountdown(shown);
      this.audio.countdown(shown === 'GO' ? 'GO' : Number(shown));
      this.haptics?.cue?.(shown === 'GO' ? 'go' : 'countdown');
    }
    if (this.countdown <= 0) {
      this.state = 'running';
      syncMusicVolume(this);
      this.platform?.gameplayStart(); // CrazyGames: gameplay starts at GO, not during the countdown
      this.goTimer = 0.9;
      if (!this.paperPractice) this.cameraRig?.launch?.();
      this.input.setDrivingEnabled(true);
    }
    const state = this.vehicle.step(dt, HOLD);
    if (this.paperPractice?.sector && this.state === 'running') {
      this.vehicle.velocity.copy(state.forward).multiplyScalar(22);
      this.vehicle.syncWheelSpeeds();
    }
    if (!this.paperPractice) this.sendNetState(state, false, false);
    return state;
  }

  /** Tell other players where we are (the client rate-limits itself to ~6 Hz, 1 Hz when parked). */
  sendNetState(state, boosting, drifting) {
    const extras = this.netExtras;
    extras.braking = state.brake > 0.05;
    extras.boosting = boosting;
    extras.drifting = drifting;
    this.net?.sendState(state, extras, performance.now());
  }

  updateRunning(dt, input) {
    if (this.partyRace?.runActive && syncPartyClock(this.session, this.countdownStartAt, dt)) {
      // A suspended drift round expired. Finish at its last score without an extra input frame.
      const state = this.vehicle.getState();
      const events = this.session.update(0, state, null);
      for (const event of events) this.handleSessionEvent(event);
      return state;
    }
    const controls = this.controls;
    const { upgrades, nitro: nitroStats } = this.vehicle.tuning;
    const meeting = this.mode?.id === 'apex-meeting' ? this.apexMeeting : null;
    const boosting = nitroStats.enabled && input.boost && input.throttle > 0.1 && this.nitro > 0.5;
    this.boosting = boosting; // Drift School's nitro step (tickHowTo)
    // Crash damage: a crushed nose loses power, bent front suspension pulls to one side.
    controls.throttle = input.throttle * this.damage.powerFactor;
    controls.brake = input.brake;
    controls.steer = input.steer;
    controls.steerPull = this.damage.steerPull;
    controls.analogSteer = input.analogSteer;
    controls.handbrake = input.handbrake;
    this.boostHeld = Boolean(input.boost);
    controls.boost = boosting;
    controls.shift = this.weekly ? 0 : input.shift;
    meeting?.inputs(controls, this.vehicle.getState()); // pit limiter and flag speed caps

    const bridge = this.world.bridge;
    if (bridge) {
      const wasLoaded = bridge.loaded;
      bridge.step(dt, this.vehicle.getState(), controls);
      if (bridge.loaded && !wasLoaded) this.hud.toast('Loose planks · ease off and steer straight', 'warn');
      if (bridge.broken && !bridge.dropTime) {
        this.hud.toast('The ropes gave way!', 'warn');
        this.haptics?.cue?.('bridgeSnap');
      }
    }
    const state = this.vehicle.step(dt, controls);
    if (this.world.adventure) {
      const note = this.world.adventure.update(dt, state);
      if (note) this.hud.toast(note, 'info');
    }
    if (this.world.washout) {
      const note = localizeUnits(this.world.washout.update(dt, state), this.settings.units);
      if (note) this.hud.toast(note, 'info');
      if (this.world.washout.fallTime > 0.55) {
        this.respawn();
        this.hud.toast('Short landing · build speed on the run-up', 'warn');
        return this.vehicle.getState();
      }
    }
    let drift = this.drift.update(dt, state, controls);
    if (this.paperPractice) return this.updatePractice(dt, state, drift);
    // Drift clipping zones across mountain, Fujimi, city, jungle, hollow & GP courses.
    const box = this.vehicle.tuning?.inertiaBox;
    const clip = this.scenery.clipZone?.(state, drift, this.session, box, dt) || this.checkCourseClips(state, drift, box, dt);
    if (clip) {
      this.drift.score += clip.bonus;
      const pending = this.millExit?.tracking && clip.precise && clip.s <= this.millExit.end;
      const label = pending ? 'Mill · exit pending' : clip.precise ? 'Outside · ' + clip.name : 'Corner';
      this.hud.flashStyleCallout?.({ kind: 'clip', label, bonus: clip.bonus });
      if (clip.precise && !this.mode?.practice && !this.weekly) this.career?.onClip?.();
      this.audio.stylePing?.('transition');
      if (clip.precise) this.haptics?.cue?.('clip');
      if (clip.precise && !this.mode?.practice && !this.weekly && this.map?.id === 'fujimi' && this.fujimiClipsHit && this.scenery.zones) {
        this.fujimiClipsHit.add(clip.name);
        if (this.fujimiClipsHit.size >= this.scenery.zones.length) this.meta?.career?.onFujimiAllClips?.();
      }
    }
    this.checkCourseTraps(state);

    const pass = this.traffic?.update(this.session.hud.elapsed, state);
    if (pass === 'nearMiss') {
      // Near miss: points into the running drift (or straight into the bank), combo kept alive, a nitro top-up.
      if (drift.active) this.drift.score += NEAR_MISS_BONUS;
      else this.drift.bank += NEAR_MISS_BONUS;
      if (this.drift.comboTimer > 0) this.drift.comboTimer = this.drift.comboWindow;
      if (nitroStats.enabled) this.nitro = Math.min(nitroStats.capacity, this.nitro + 15);
      this.hud.flashStyleCallout?.({ kind: 'nearMiss', label: 'NEAR MISS', bonus: NEAR_MISS_BONUS });
      this.audio.stylePing?.('transition');
      this.haptics?.cue?.('nearMiss');
      this.career?.onNearMiss?.();
    } else if (pass === 'crash') {
      const speed = state.speed;
      this.vehicle.velocity.multiplyScalar(0.35);
      const hit = this.traffic.lastHit;
      if (hit) {
        // Push apart and dent the side that met the traffic car.
        let nx = state.position.x - hit.x;
        let nz = state.position.z - hit.z;
        const n = Math.hypot(nx, nz) || 1;
        nx /= n; nz /= n;
        this.vehicle.velocity.x += nx * 3;
        this.vehicle.velocity.z += nz * 3;
        const contact = {
          ...state,
          impact: Math.max(8, speed * 0.6),
          impactPoint: { x: state.position.x - nx * 1.2, y: state.position.y, z: state.position.z - nz * 1.2 },
          impactNormal: { x: nx, z: nz },
        };
        this.damage.hit(contact);
        this.effects.emitImpact(contact);
      }
      this.vehicle.syncWheelSpeeds();
      if (drift.active) this.drift.endDrift('wipeout');
      this.haptics?.impact?.(Math.max(8, speed * 0.6));
      this.hud.toast('Crashed into traffic · combo lost', 'warn');
    }

    // Clips and traffic can change the bank or live slide even on the finish tick.
    if (clip || pass) drift = this.drift.snapshot();
    if (pass === 'crash') this.millExit?.reset();
    const exit = this.millExit?.step(dt, state, drift, clip, this.session);
    if (exit) {
      const compatible = this.millKey === millKey(this.session, this.carId, upgrades || {}, this.settings);
      if (!this.mode?.practice && !this.weekly && !this.partyRun && compatible) exit.deltaKmh = this.career?.recordMillExit?.(this.millKey, exit.speedKmh);
      if (exit.bonus) {
        this.drift.bankDrift('exit', exit.bonus);
        drift = this.drift.snapshot();
        if (nitroStats.enabled) this.nitro = Math.min(nitroStats.capacity, this.nitro + 25);
        this.scenery.celebrateMill?.(this.isLowQuality() || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        if (!this.mode?.practice && !this.weekly) {
          this.career?.completeMastery?.('paper');
          this.onMillExit?.(exit);
        }
      }
      const comparison = this.weekly ? 'Loaner' : !compatible ? 'Setup changed' : this.mode?.practice ? 'Practice' : exit.deltaKmh == null ? 'Baseline'
        : formatSpeed(exit.deltaKmh, this.settings.units, true) + ' vs best';
      this.hud.millSpeed?.('Mill · ' + formatSpeed(exit.speedKmh, this.settings.units) + '\n' + comparison
        + (exit.bonus ? '\nClean exit +' + exit.bonus : ''));
    }
    this._lastDrift = drift;
    if (drift.event || drift.styleEvent) {
      this.haptics?.driftEvent?.(drift.event, drift.styleEvent);
    }
    if (drift.outcome) {
      this.hud.driftOutcome?.(drift.outcome, drift.lastDriftScore);
      this.audio.driftOutcome?.(drift.outcome);
    } else if (drift.styleEvent) {
      this.hud.flashStyleCallout?.(drift.styleEvent);
      this.audio.stylePing?.(drift.styleEvent.kind);
      if (drift.styleEvent.kind === 'wallTap') {
        this.effects.sparkShower(state, 16, 1.1);
        if (nitroStats.enabled) this.nitro = Math.min(nitroStats.capacity, this.nitro + 12);
      }
    }

    if (boosting) this.nitro = Math.max(0, this.nitro - nitroStats.drainPerSecond * dt);
    else if (nitroStats.enabled) this.nitro = Math.min(nitroStats.capacity, this.nitro + (nitroStats.refillPerSecond + (drift.active ? nitroStats.driftRefill : 0)) * dt);

    // No toast per drift: the combo meter already shows the banked points and a wipeout.

    const events = this.session.update(dt, state, drift);
    this.roadPasses?.update(state, this.session._loc, dt, this.audio);
    // Finish and timeout skip meta.frame below. Settle this step before the run closes.
    if (this.session.finished || this.session.timedOut) {
      if (!this.weekly && drift.bankEvent) this.career.creditDriftBank(drift.bankEvent);
      this.drift.comboPoints = 0;
    }
    if (meeting) meeting.update(dt, state);
    else this.apexPractice?.update(dt,state);
    for (let i = 0; i < events.length; i += 1) this.handleSessionEvent(events[i]);
    if (this.state === 'running') this.meta.frame(dt, state, drift, this.session.hud.elapsed, this.cameraRig.camera, this.session.hud);

    this.effects.emit(dt, state);
    this.damage.update(dt, state);
    if (state.impact > 9) this.slogan();
    this.sendNetState(state, boosting, drift.active);
    if(this.state==='running')this.adventure?.update(dt,state,drift);
    this.audioFlags.drifting = drift.active;
    this.audioFlags.boosting = boosting;
    this.audio.update(dt, state, this.audioFlags);
    if (state.shifted) {
      this.audio.shift();
      // Upshift at the redline: camera tilt.
      if (gearRank(state.gear) > gearRank(this.lastGear) && this.lastRpmN > 0.8) this.cameraRig.shiftKick?.(Math.min(1, (this.lastRpmN - 0.8) * 5));
      if (this.state === 'running') this.haptics?.shift?.(gearRank(state.gear) - gearRank(this.lastGear), this.lastRpmN > 0.88);
    }
    if (this.state === 'running') {
      if (state.impact > 1.5) this.haptics?.impact?.(state.impact);
      if (state.landing > 2) this.haptics?.landing?.(state.landing);
    }
    this.lastGear = state.gear;
    this.lastRpmN = state.rpmMax > 0 ? state.rpm / state.rpmMax : 0;
    if(this.state==='running')this.adventure?.checkBounds(dt,state);
    this.checkStuck(dt, state);
    return state;
  }

  handleSessionEvent(event) {
    if (event.type === 'gateMissed') this.hud.toast('Missed a checkpoint off track · run will not count', 'warn');
    if (event.type === 'apexLimit') this.hud.toast('Track limits · lap invalid' + (event.penalty ? ' · +' + event.penalty + ' s total' : ''), 'warn');
    this.meta.sessionEvent(event);
    if (event.type === 'checkpoint') {
      this.audio.checkpoint();
      this.haptics?.cue?.('checkpoint');
      const split = Number.isFinite(event.split) ? event.split : null;
      if (this.hud.showCheckpoint) {
        this.hud.showCheckpoint({ index: event.index, total: event.total, split, label: this.world.apex && (event.index===3 || event.index===7) ? 'SECTOR '+(event.index===3?1:2) : 'CHECKPOINT', km: this.distanceToNextGate(event) });
      } else {
        this.hud.toast(`Checkpoint ${event.index + 1}/${event.total}${split === null ? '' : `  ${formatDelta(split)}`}`, split !== null && split > 0 ? 'warn' : 'good', { race: 'drop' });
      }
    } else if (event.type === 'lap') {
      this.audio.checkpoint();
      this.haptics?.cue?.('lap');
      this.hud.toast(`Lap ${event.lap}  ${formatTime(event.time)}${event.isBest ? '  best lap' : ''}`, 'good');
    } else if (event.type === 'timeOut') {
      this.onTimeExpired(event);
    } else if (event.type === 'finish') {
      this.finish(event.result);
    }
  }

  /** Kilometres from the car to the next gate (or the finish) along the route, for the milestone. */
  distanceToNextGate(event) {
    const route = this.session.route;
    const road = this.world.roads[route.roadId];
    const gates = route.checkpoints;
    const nextS = event.index + 1 < gates.length ? gates[event.index + 1] : route.finishS;
    const position = this.vehicle.getState().position;
    const here = this.world.locate(position.x, position.z, this.location, route.roadId, position.y).s;
    let metres = (nextS - here) * route.direction;
    if (route.closed) metres = ((metres % road.length) + road.length) % road.length;
    return Math.max(0, metres) / 1000;
  }

  /** A BRO-style slogan board: free roam only, at most every 45 s, so it stays a treat rather than noise. */
  slogan() {
    const now = performance.now();
    if (!this.hud.showSlogan || this.mode?.id !== 'roam' || now - (this.lastSlogan || -Infinity) < 45000) return false;
    this.lastSlogan = now;
    this.hud.showSlogan();
    return true;
  }

  /** Put the car back on the road if it ends up on its roof, in the lake, or far out of bounds. */
  checkStuck(dt, state) {
    const drowned = state.position.y < this.world.waterAt(state.position.x,state.position.z) - 0.9;
    const flipped = state.upsideDown && state.speed < 3;
    if (drowned || flipped) this.stuckTimer += dt;
    else this.stuckTimer = 0;
    if (this.stuckTimer > (drowned ? 1.2 : 2.2) && this.state === 'running') this.respawn();
    // Races (not free roam or practice): five seconds off the road and the car goes back on track,
    // so a cut across the hillside never pays.
    else if (this.state === 'running' && this.mode?.id !== 'roam' && !this.mode?.practice
      && (this.session?.hud?.offRoadFor || 0) >= OFF_TRACK_RESET) {
      this.respawn();
      this.hud.toast('Off track too long · back on the road', 'warn');
    }
  }

  updateHud(state) {
    const frame = this.hudFrame;
    const session = this.session;
    frame.speedKmh = state.speedKmh;
    frame.gear = state.gear;
    frame.rpm = state.rpm;
    frame.rpmMax = state.rpmMax;
    frame.throttle = state.throttle;
    frame.brake = state.brake;
    const { nitro } = this.vehicle.tuning;
    frame.boost = nitro.enabled ? (this.nitro / nitro.capacity) * 100 : null;
    frame.boosting = state.boosting;
    frame.ghostDelta = this.meta?.ghostDelta ?? null;
    frame.surface = SURFACE_PROPS[state.surface]?.name || 'asphalt';
    frame.position.x = state.position.x;
    frame.position.z = state.position.z;
    frame.heading = Math.atan2(state.forward.x, -state.forward.z);
    frame.altitude = this.world.displayAltitude(state.position.y);
    const location = this.world.locate(state.position.x, state.position.z, this.location, -1, state.position.y);
    if (location.roadId >= 0 && location.distance < location.halfWidth + 6) {
      const along = location.tx * state.forward.x + location.tz * state.forward.z;
      frame.grade = location.grade * 100 * (along >= 0 ? 1 : -1);
    } else {
      frame.grade = (state.forward.y / Math.max(0.2, Math.hypot(state.forward.x, state.forward.z))) * 100;
    }
    frame.drift = this.drift.snapshot();
    frame.session = session ? session.hud : null;
    frame.camera = this.cameraRig.label;
    if (this.debugVisible) {
      const info = this.renderer.info.render;
      frame.debug = `${this.fps.toFixed(0)} fps   ${info.calls} calls   ${(info.triangles / 1000).toFixed(0)}k tris\n`
        + `state ${this.state}   mode ${this.mode.id}\n`
        + `pos ${state.position.x.toFixed(0)}, ${state.position.y.toFixed(1)}, ${state.position.z.toFixed(0)}\n`
        + `speed ${formatSpeed(state.speedKmh, this.settings.units)}   slip ${(state.slipAngle * 57.3).toFixed(1)} deg\n`
        + `wheels ${state.wheelsOnGround}   surface ${frame.surface}   g ${state.gLong.toFixed(2)} / ${state.gLat.toFixed(2)}`;
    }
    if (session) this.hud.update(frame);
  }

  onFrame(now) {
    // No frames over a map that is being torn down or built (switchMap restarts the loop when done).
    if (this.contextLost || this.switching) {
      this.frameHandle = null;
      return;
    }
    this.frameHandle = requestAnimationFrame(this.onFrame);
    if (this.adBlocking) {
      this.lastTime = now;
      return;
    }
    // Phones in the menus: every other frame (~30 fps) halves GPU work and heat; the skipped time folds into
    // the next frame's dt. Racing always runs at the full rate.
    if (this.touchDevice && this.state === 'menu' && now - this.lastTime < 30) return;
    const rawMs = now - this.lastTime;
    const realStep = clamp(rawMs / 1000, 0, 0.1);
    const dt = this.state === 'replay' ? this.clip.step(realStep) : realStep;
    this.lastTime = now;
    if (this.state === 'running' && this.usesDynamicResolution() && stepRenderScale(this.renderScale, rawMs, this.renderScaleMin)) this.applyPixelRatio();
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;

    const input = this.input.update();
    this.handleGlobalInput(input);
    if (this.state === 'replay' && this.clip?.rec?.encoder && dt === 0) return;
    this.adventure?.visibility();
    this.apexMeeting?.visibility();

    let state;
    const paused = this.state === 'paused';
    if (this.state === 'running') {
      state = this.updateRunning(dt, input);
      this.sampleAutoQuality(dt);
      this.tickHowTo(dt, state);
    }
    else if (this.state === 'countdown') state = this.updateCountdown(dt);
    else if (this.state === 'replay') state = this.updateReplay(this.replay, dt);
    else if (paused) state = this.vehicle.getState();
    else state = this.vehicle.step(dt, HOLD);
    // Behind the results: the lap just driven, once the short pause after the finish is over.
    const finishReplay = this.state === 'finished' && this.finishReplay && (this.finishReplay.delay -= dt) <= 0 ? this.finishReplay : null;
    if (finishReplay) state = this.updateReplay(finishReplay, dt);

    if (this.goTimer > 0) {
      this.goTimer -= dt;
      if (this.goTimer <= 0) this.hud.setCountdown('');
    }
    if (this.state !== 'paused' && !this.adBlocking && !this.contextLost) {
      this.haptics?.update?.(
        dt,
        this.input?.getActiveGamepad?.(),
        Boolean(this.input?.padActive),
        this.state === 'running' ? state : null,
        this.state === 'running' ? { drift: this._lastDrift, boosting: this.boosting } : null,
      );
    }
    if (this.garageRev) this.updateGarageRev(dt, this.state === 'menu'
      && this.hud.isGarageShowcaseActive() && !this.hud.settingsOpen);
    // The loading screen is opaque: drawing the world under it only costs frames. The live title is the exception.
    if (this.hud.loadingActive && !this.hud.titleLive) return;
    if (this.hud.settingsOpen && (this.pendingQuality || this.qualityTimer)) return;
    // Same for Drive Now, whose region picture covers the whole view (it cost ~12 ms a frame for nothing).
    if (this.state === 'menu' && this.hud.coversWorld?.()) return;

    // The camera starts outside during a blend. Keep the wheels and shell in view until it reaches the cabin.
    const enteringCabin = !this.cameraRig.needsSnap && this.cameraRig.blendTime < 0.55;
    this.car.setInteriorView(this.cameraRig.mode === 'cockpit' && !enteringCabin && (this.state === 'running' || this.state === 'countdown' || paused));
    state.displayUnits = this.settings.units;
    this.car.sync(state, paused ? 0 : dt, this.nitro / this.vehicle.tuning.nitro.capacity,
      this.world.apex?.wetness ?? (this.map?.id === 'jungle' ? 1 : 0), this.apexMeeting?.service?.phase === 'service',
      this.cameraRig.mode === 'hood');
    if (this.state !== 'menu' && this.hud.inspectEngine) this.hud.setEngineView(false);
    const garage = this.state === 'menu' && this.hud.isGarageShowcaseActive?.();
    const engineOpen = garage && this.hud.inspectEngine && Boolean(this.car.model.bonnet);
    const part = garage && !engineOpen && this.hud.shownCarId === this.car.carId ? this.hud.tuningFocus : null;
    const shot = engineOpen ? 'hood' : part;
    if (shot !== this.garageShot) {
      if (garage) this.cameraRig.startBlend();
      this.partOrbit.yaw = this.partOrbit.pitch = 0;
      this.tyreViewAngle = 0;
      this.garageShot = shot;
    }
    this.car.inspectPart(part, part ? this.hud.tunePreviewStage : null);
    if (this.car.model.bonnet) {
      const target = engineOpen || part === 'engine' ? 1 : 0;
      const current = this.bonnetAngle || 0;
      if (current !== target) {
        this.bonnetAngle = this.state === 'menu' ? current + clamp(target - current, -dt * 2, dt * 2) : 0;
        this.car.model.setBonnet(THREE.MathUtils.smoothstep(this.bonnetAngle, 0, 1));
      }
    } else this.bonnetAngle = 0;
    if (this.state === 'menu') {
      if (this.hud.isHomeActive?.()) {
        if (!this.homeSpin.dragging) this.homeSpin.yaw += dt * 0.35;
        this.car.spinInPlace?.(this.homeSpin.yaw);
        this.cameraRig.home(dt, state);
      } else if (engineOpen) {
        const aspect = this.cameraRig.camera.aspect;
        const rearLid = getCar(this.car.carId).modelNodes?.lid === 'rear';
        this.engineFocus.copy(state.position).addScaledVector(state.forward, rearLid ? -1.29 : 1.39);
        this.cameraRig.showcase(dt, this.engineFocus, {
          baseYaw: Math.atan2(state.forward.x, -state.forward.z) + (rearLid ? Math.PI : 0),
          yawOffset: this.engineOrbit.yaw, pitchOffset: this.engineOrbit.pitch,
          radius: aspect <= 1 ? Math.max(3.2, 2.53 / aspect) : 3.1,
          fov: 40, shiftRight: 0, shiftUp: aspect <= 1 ? .12 : .09,
          maxElevation: 1.12,
        });
      } else if (part && this.hud.garageFrame) {
        // Turn the steering for the wide-angle kit after syncing the car, only in the garage.
        if (part === 'tires') {
          const angle = this.car.parts?.tyreStage >= 2 ? -.26 : 0;
          this.tyreViewAngle = THREE.MathUtils.damp(this.tyreViewAngle || 0, angle, 12, dt);
          for (const key of ['frontRight','frontLeft']) this.car.model.wheelPivots.get(key).rotation.y += this.tyreViewAngle;
        }
        this.cameraRig.inspectPart(dt, this.car, part, this.partOrbit, this.hud.garageFrame);
      } else if (garage) {
        if (!this.garageOrbit.dragging) this.garageOrbit.yaw += dt * 0.09;
        const baseYaw = Math.atan2(state.forward.x, -state.forward.z);
        const aspect = this.cameraRig.camera.aspect;
        // Fit a rotating car between the arrows, lighting controls and the active tray.
        // The visible vertical span at the focus is 2 * radius * tan(fov / 2).
        const frame = this.hud.garageFrame;
        const extraHeight = Math.max(0, this.vehicle.tuning.inertiaBox.height - 1.3);
        // A steep orbit exposes more of the length of the car from above.
        const overhead = Math.max(0, this.garageOrbit.pitch - .08) * 3.4;
        const span = frame && Math.max(6.4, 5.15 / frame.width, (2.08 + extraHeight + overhead) / frame.height);
        const fov = aspect <= 1 ? 52 : 44;
        this.cameraRig.showcase(dt, state.position, {
          baseYaw,
          yawOffset: this.garageOrbit.yaw,
          pitchOffset: this.garageOrbit.pitch,
          // Leave room between the lighting row, car arrows and the bottom tray.
          ...(frame ? {
            radius: span / (2 * Math.tan(fov * Math.PI / 360)), fov,
            shiftRight: frame.x * span,
            // The target is above the chassis origin. Lift the near bumper clear of the tray at steep pitches.
            shiftUp: frame.y * span - .46 - overhead * .43 + extraHeight / 2,
            pitchOffset: this.garageOrbit.pitch - .06,
          } : aspect <= 1 ? { radius: Math.max(7.5, 6.35 / aspect), shiftRight: 0, shiftUp: 0.42, fov: 52 }
            : getCar(this.car.carId).bonnet && !this.shortScreen ? { radius: 7.98, shiftRight: 1.94, shiftUp: -.748, pitchOffset: this.garageOrbit.pitch - .065 }
            : this.shortScreen ? { radius: 8.6, shiftRight: 1.12 * aspect, shiftUp: -0.62, fov: 44 } : {}),
        });
      } else {
        this.cameraRig.orbit(dt, state.position, { radius: 11, height: 3.4, speed: 0.1 });
      }
    } else if (finishReplay) this.aimReplayCamera(finishReplay, dt, this.hud.screen === 'finish' ? -0.3 : 0); // results sit on the right: keep the car left of centre
    else if (this.state === 'finished') this.cameraRig.orbit(dt, state.position, { radius: 8, height: 2.6, speed: 0.22 });
    else if (this.state === 'replay') this.aimReplayCamera(this.replay, dt);
    else if (!paused) this.cameraRig.follow(dt, state, input);

    if(this.world.apex)this.renderer.toneMappingExposure=this.atmosphere.preset.exposure;
    const photoCamera=this.apexMeeting?.photoCamera() || this.adventure?.previewCamera?.(state);
    const camera = photoCamera || this.cameraRig.camera;
    if(this.map.id==='tokyo')this.renderer.toneMappingExposure=this.atmosphere.preset.exposure*(photoCamera?Number(this.adventure.exposure.value):1);
    if (this.state !== 'running') this.meta.idle(camera, state.position);
    if (!paused) this.remotePlayers?.update(dt, camera, performance.now());
    underglowFrame.begin();
    underglowFrame.push(this.car.model);
    this.remotePlayers?.pushUnderglow(underglowFrame, camera.position);
    underglowFrame.end();
    if (!paused) {
      this.effects.update(dt);
      this.water?.update(dt, camera);
    }
    this.effects.setLight(this.atmosphere.ambientColor);
    this.effects.setViewport(this.renderer.domElement.height, camera.fov);
    this.atmosphere.update(paused ? 0 : dt, camera, state.position, dt); // the paper sky fades and twinkles while paused too
    this.carReflections?.update(this, state, camera, garage, dt);
    this.terrain?.update(camera);
    this.scenery.update(camera.position, paused ? 0 : dt, this.atmosphere.isNight, state.position, camera);
    const propDt = paused ? 0 : dt;
    for (const clips of this.courseClips) clips.update(propDt);
    for (const traps of this.courseTraps) traps.update(propDt);
    this.landmarks?.update?.(camera);
    this.roads.jungle?.update(camera.position);
    if (this.state !== 'replay') this.updateHud(state);
    if (this.car.interior && !photoCamera && !paused && !input.lookBack) {
      this.car.cockpit?.rearView?.update(this.renderer, this.scene, state, dt, this.isLowQuality());
    }
    // The weekend's depth-of-field photo renders itself; everything else draws normally.
    // Bloodmoon Crimson draws the frame as pixel art (render/pixel/PixelPass.js).
    if (this.pixelPass) {
      // Cars stay as they are on every map: drawn at full resolution over the pixel world, not into it.
      const cars = (this.pixelCars ||= []);
      cars.length = 0;
      cars.push(this.car?.group, this.meta?.ghostCar?.group, this.remotePlayers?.group);
      this.pixelPass.render(this.scene, camera, cars, this.atmosphere.fogColor);
    }
    else if (!this.apexMeeting?.renderPhoto(camera)) this.renderer.render(this.scene, camera);
    // Bloom and the speed blur each cost a full-frame copy + passes: drop them while dynamic resolution
    // is already cutting pixels.
    const blurAffordable = !this.usesDynamicResolution() || this.renderScale.scale >= 1;
    if (blurAffordable && !this.pixelPass) this.liveBloom?.apply(); // Bloodmoon Crimson draws its glow in pixels (PixelPass)
    if (this.state === 'running' && this.settings.motionBlur && blurAffordable && !photoCamera && !this.pixelPass) { // blur would smear the pixels
      this.speedBlur.render(this.renderer, camera, state, this.cameraRig.mode === 'cockpit', dt, this.settings.halfBlur);
    } else this.speedBlur.boostEnvelope = 0;
    if (this.clip?.rec && dt > 0) {
      if (this.audio.muted && this.clip.rec.sound) this.clip.rec.sound.volume = 0;
      this.clip.frame(this.canvas, state.speed);
      if (this.replay && this.replay.time >= this.replay.end - 1e-6) this.clip.stop();
    }
    if (this.frameCaptures?.length) this.flushFrameCaptures();
  }

  /**
   * Resolve with a 2D copy of the next rendered frame (the share card's backdrop), or null if no frame comes
   * (hidden tab, lost context). The copy must happen right after render: WebGL clears the buffer once shown.
   */
  captureFrame(maxWidth = 1600) {
    return new Promise((resolve) => {
      const entry = { resolve, maxWidth };
      (this.frameCaptures ||= []).push(entry);
      setTimeout(() => {
        const i = this.frameCaptures.indexOf(entry);
        if (i >= 0) { this.frameCaptures.splice(i, 1); resolve(null); }
      }, 1500);
    });
  }

  flushFrameCaptures() {
    const source = this.renderer.domElement;
    for (const { resolve, maxWidth } of this.frameCaptures.splice(0)) {
      try {
        const scale = Math.min(1, maxWidth / source.width);
        const copy = document.createElement('canvas');
        copy.width = Math.round(source.width * scale);
        copy.height = Math.round(source.height * scale);
        copy.getContext('2d').drawImage(source, 0, 0, copy.width, copy.height);
        resolve(copy);
      } catch {
        resolve(null);
      }
    }
  }

  /** The drift-school coach (src/game/driftLesson.js) on a new player's first runs. */
  startHowTo() {
    const on = !this.weekly && !this.mode?.practice && Boolean(this.lesson?.startRun());
    if (!on) this.lesson?.stopRun();
    if (on) {
      this.hud.setCoachControls?.(Boolean(this.input.padActive), false);
      this.hud.setCoachStep?.(this.lesson.step);
      track('lesson_show', { step: LESSON_STEPS[this.lesson.step]?.id, runs: this.lesson.runs, mode: this.mode?.id });
    }
    this.hud.showHowTo(on);
  }

  tickHowTo(dt, state) {
    if (!this.lesson?.showing || this.state !== 'running') return;
    const noKit = !this.vehicle.tuning.nitro.enabled;
    this.hud.setCoachKit?.(!noKit);
    const s = this.session;
    const loc = s._loc;
    const dir = s.dir;
    const onRoad = loc.roadId === s.roadId && Math.abs(loc.lateral) <= loc.halfWidth;
    const forward = (state.velocity.x * loc.tx + state.velocity.z * loc.tz) * dir > 1;
    const bend = bendAhead(this.world.roads[s.roadId], loc.s, dir, state.speed);
    const recovering = !onRoad || s.offRoad || s.wrongWay || (!forward && state.speed > 3);
    const previousStep = this.lesson.step;
    const change = this.lesson.update({
      dt, speedKmh: state.speedKmh, airborne: state.airborne, upsideDown: state.upsideDown,
      boosting: this.boosting, boostHeld: this.boostHeld, noKit, onRoad, forward,
      straight: !bend || bend.seconds > 1.5, offRoad: !onRoad || s.offRoad, wrongWay: s.wrongWay || (!forward && state.speed > 3),
    }, this.drift.snapshot());
    const device = this.input.padActive ? 'pad' : this.input.touchActive ? 'touch' : 'keyboard';
    const step = this.lesson.step;
    if (step !== previousStep) this.hud.setCoachStep?.(step);
    this.hud.setCoachControls?.(device === 'pad', bend?.right);
    const needsCue = recovering || (step === 1 && bend) || step === 2 || step === 3;
    this.hud.drivingCue?.(needsCue ? drivingCue(step, bend, device, recovering, noKit) : '');
    if (!change) return;
    track(change.done ? 'lesson_done' : 'lesson_step', { step: LESSON_STEPS[change.step].id, runs: this.lesson.runs });
    this.audio.ui?.();
    if (change.done) {
      this.lesson.stopRun();
      setTimeout(() => { if (!this.disposed && !this.lesson.showing && this.session === s) this.hud.showHowTo(false); }, 2600);
    }
  }

  /** Show the chosen radio immediately. Collapse rapid taps before reallocating
   * shadow maps and bloom targets. A change across Low also needs new programs.
   * Compile them against the new light count before presenting the first frame. */
  queueQuality() {
    this.pendingQuality = null;
    clearTimeout(this.qualityTimer);
    this.qualityTimer = setTimeout(() => {
      this.qualityTimer = null;
      if (this.disposed || this.switching || this.contextLost) return;
      const shadows = getQualityPreset(this.settings.quality, this.autoQuality).shadowMapSize > 0;
      const sun = this.atmosphere?.sun;
      if (!sun || shadows === this.renderer.shadowMap.enabled || !this.hud.settingsOpen) {
        this.applyQuality();
        return;
      }
      const old = sun.castShadow;
      const enabled = this.renderer.shadowMap.enabled;
      this.renderer.shadowMap.enabled = sun.castShadow = shadows;
      try {
        const pending = this.compilePrograms(this.scene);
        this.pendingQuality = pending;
        const finish = () => {
          if (this.pendingQuality === pending && !this.disposed && !this.switching && !this.contextLost) this.applyQuality();
        };
        pending.then(finish, finish);
      } catch {
        // Let the regular render path compile if precompilation isn't available.
        this.qualityTimer = setTimeout(() => this.applyQuality(), 0);
      } finally {
        sun.castShadow = old;
        this.renderer.shadowMap.enabled = enabled;
      }
    }, 140);
  }

  /** The graphics preset (settings.quality, or the level Auto resolved to) applied to every view. */
  applyQuality() {
    clearTimeout(this.qualityTimer);
    this.qualityTimer = this.pendingQuality = null;
    const quality = getQualityPreset(this.settings.quality, this.autoQuality);
    if (this.speedBlur?.uniforms?.economical) {
      this.speedBlur.uniforms.economical.value = quality.shadowMapSize === 0;
    }
    this.applyPixelRatio(quality);
    const shadows = quality.shadowMapSize > 0;
    if (this.renderer && this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
    }
    underglowFrame.setMaxCars(quality.underglowCars ?? 6);
    this.setLiveBloom(quality.bloom === true && !this.pixelPass); // Bloodmoon Crimson has its own glow targets
    this.terrain?.setQuality?.(quality);
    this.scenery?.setQuality?.(quality);
    this.roads?.setQuality?.(quality);
    this.landmarks?.setQuality?.(quality);
    // Keep Bloodmoon Crimson's shadow map at 2048 so the native art buffer has room even on Ultra.
    this.atmosphere?.setQuality?.(this.map?.id === 'pixel' && quality.shadowMapSize > 2048 ? { ...quality, shadowMapSize: 2048 } : quality);
    this.effects?.setQuality?.(quality);
    this.car?.setQuality?.(quality);
    if (this.car?.model) setCarPaintQuality(this.car.model, quality, this.map?.id);
    this.remotePlayers?.setQuality?.(quality, this.map?.id);
    // Fujimi's Mount Fuji stands 3.4 km out: keep it inside the far plane on Low too.
    this.cameraRig?.setQuality?.(this.map?.id === 'fujimi' ? { ...quality, farClip: Math.max(quality?.farClip ?? 0, 5200) } : quality);
    this.trimGarageCars?.();
  }

  /** High/Ultra glow on lights and neon (render/LiveBloom.js). Loaded on first use; off on Low/Medium. */
  setLiveBloom(on) {
    if (!on) {
      this.bloomWanted = false;
      this.liveBloom?.dispose();
      this.liveBloom = null;
      return;
    }
    if (this.liveBloom || this.bloomWanted) return;
    this.bloomWanted = true;
    import('../render/LiveBloom.js').then(({ LiveBloom }) => {
      if (!this.bloomWanted || this.liveBloom || this.disposed) return;
      this.liveBloom = new LiveBloom(this.renderer);
      this.liveBloom.setNight(Boolean(this.atmosphere?.isNight));
      this.tuneBloomForMap?.();
      this.onResize();
    }).catch((error) => {
      this.bloomWanted = false;
      console.warn('[bloom] unavailable', error);
    });
  }

  usesDynamicResolution() {
    // Fractional steps would stretch the pixel grid. Bloodmoon Crimson uses whole-number steps in PixelPass.resize.
    if (this.map?.id === 'pixel') return false;
    return this.settings.quality === 'Auto' ||
      (['apex', 'paper', 'clay'].includes(this.map?.id) && ['Low','Medium'].includes(this.settings.quality));
  }

  /** Preserve the native interface while reducing the 3D buffer under sustained load. */
  applyPixelRatio(quality = getQualityPreset(this.settings.quality, this.autoQuality)) {
    if (!this.renderer) return;
    if (this.pixelPass) {
      if (this.settings.quality !== 'Auto') this.pixelPass.constrained = false;
      this.onResize();
      return;
    }
    // Phones on Auto: at most 1.5 render pixels per CSS pixel. Their GPUs are the bottleneck and 2-3x density
    // would cost 4-9x the pixels; a quality the player picked by hand is left alone.
    const cap = this.touchDevice && this.settings.quality === 'Auto' ? Math.min(TOUCH_PIXEL_CAP, quality.pixelRatio) : quality.pixelRatio;
    const device = window.devicePixelRatio || 1;
    this.seenDevicePixelRatio = device;
    // Dynamic resolution stops at the sharpness floor (renderScale.js): Auto drops detail before it goes blurry.
    const { full, floor, minScale } = pixelRatioBounds(device, cap);
    this.renderScaleMin = minScale;
    if (this.renderScale && this.renderScale.scale < minScale) this.renderScale.scale = minScale;
    const scale = this.usesDynamicResolution() ? (this.renderScale?.scale ?? 1) : 1;
    const dpr = Math.max(floor, full * scale);
    if (Math.abs(this.renderer.getPixelRatio() - dpr) < 1e-3) return;
    this.renderer.setPixelRatio(dpr);
    this.onResize();
  }

  /**
   * Auto quality: average the frame rate over sampling windows of driving and step down smoothly
   * when sustained FPS drops under 40 fps (or two steps if critically slow < 22 fps). Stalls
   * over 0.25 s (tab switches, loading hitches) are ignored.
   */
  sampleAutoQuality(dt) {
    if (this.settings.quality !== 'Auto' || dt > 0.25 || dt <= 0) return;
    const sample = this.autoSample;
    // Resolution drops first, but only to the sharpness floor; then the preset steps down.
    if (this.usesDynamicResolution() && this.renderScale.scale > (this.renderScaleMin ?? RENDER_SCALE.min)) {
      sample.time = 0;
      sample.frames = 0;
      return;
    }
    sample.time += dt;
    sample.frames += 1;
    if (sample.time < 3.5) return;
    const avgFps = sample.frames / sample.time;
    let next = nextAutoQuality(this.autoQuality, avgFps);
    if (avgFps < 22) next = nextAutoQuality(next, avgFps);
    sample.time = 0;
    sample.frames = 0;
    // Try native resolution even on weaker GPUs. Only reduce the budget after Low itself struggles.
    if (this.pixelPass && this.autoQuality === 'Low' && avgFps < 30 && !this.pixelPass.constrained) {
      this.pixelPass.constrained = true;
      this.onResize();
    }
    if (next === this.autoQuality) return;
    this.autoQuality = next;
    this.renderScale = createRenderScale();
    this.applyQuality();
    this.hud.toast(`Graphics lowered to ${next} for smoother driving`, 'info');
  }

  onResize() {
    if (!this.renderer || !this.root) return;
    this.shortScreen = this.root.clientHeight <= 540;
    if (this.pixelPass) {
      const { width, height } = this.root.getBoundingClientRect(); // CSS pixels may be fractional at browser zoom
      const tier = this.settings.quality === 'Auto' ? this.autoQuality : this.settings.quality;
      this.pixelPass.resize(width, height, window.devicePixelRatio || 1, tier);
      this.cameraRig?.resize(this.canvas.width, this.canvas.height);
      return;
    }
    // The screen's density changed (window dragged to another display, browser zoom, ChromeOS display size):
    // re-pick the pixel ratio, which resizes again.
    const device = globalThis.devicePixelRatio || 1;
    if (this.seenDevicePixelRatio && Math.abs(device - this.seenDevicePixelRatio) > 1e-3) {
      this.seenDevicePixelRatio = device;
      const before = this.renderer.getPixelRatio();
      this.applyPixelRatio();
      if (Math.abs(this.renderer.getPixelRatio() - before) > 1e-3) return;
    }
    const width = Math.max(1, this.root.clientWidth || window.innerWidth);
    const height = Math.max(1, this.root.clientHeight || window.innerHeight);
    // setPixelRatio already resizes the canvas. Writing the same dimensions again
    // clears the backing store, including on duplicate visualViewport resize events.
    const dpr = this.renderer.getPixelRatio();
    if (this.canvas.width !== Math.floor(width * dpr) || this.canvas.height !== Math.floor(height * dpr)) {
      this.renderer.setSize(width, height, false);
    }
    this.liveBloom?.setSize();
    this.cameraRig?.resize(width, height);
  }

  dispose() {
    this.carReflections?.dispose();
    this.paperPractice?.visual?.dispose();
    this.paperPractice = null;
    this.disposed = true;
    clearTimeout(this.qualityTimer);
    cancelAnimationFrame(this.frameHandle);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    window.visualViewport?.removeEventListener('resize', this.onResize);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const clips of this.courseClips) clips.dispose?.();
    for (const traps of this.courseTraps) traps.dispose?.();
    if (this.onContextLost) this.canvas?.removeEventListener('webglcontextlost', this.onContextLost);
    if (this.onContextRestored) this.canvas?.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.platform?.dispose();
    this.haptics?.dispose?.();
    this.input?.destroy();
    this.meta?.dispose();
    this.partyRace?.dispose();
    this.remotePlayers?.dispose();
    this.net?.dispose();
    this.adventure?.dispose();
    this.apexMeeting?.dispose();
    this.audioGestures?.abort();
    this.clip?.clear();
    this.audio?.dispose();
    this.damage?.dispose();
    this.speedBlur?.dispose();
    this.liveBloom?.dispose();
    this.pixelPass?.dispose();
    this.effects?.dispose();
    this.dropCarVisuals();
    this.car?.dispose();
    this.scenery?.dispose();
    this.roads?.dispose();
    this.water?.dispose();
    this.terrain?.dispose();
    this.atmosphere?.dispose();
    this.carReflectionTarget?.dispose?.();
    this.carReflectionTarget = null;
    this.hud?.destroy();
    this.renderer?.dispose();
    this.canvas?.remove();
  }
}
