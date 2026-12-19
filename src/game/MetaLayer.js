import { CARS, getCar } from '../vehicle/cars.js';
import { getMode, getNeon, getPaint, MODES } from '../config.js';
import { CAR_UNLOCKS, RIM_OPTIONS, SMOKE_OPTIONS, medalTargets } from '../meta/catalog.js';
import { MAPS } from '../world/maps.js';
import { LEGACY_MAP, modeOfTrack, trackKey } from '../meta/trackKey.js';
import { nextUnfinishedTrack } from '../meta/trackLock.js';
import { loanerBoard, recordLoaner, submitLoaner, loanerReplay } from '../net/WeeklyLoaner.js';
import { loanerExit, weeklyEvent } from '../net/loanerRules.js';
import { DriftHighlight } from './replayDirector.js';
import { measureGhost, costlySector } from './PaperPractice.js';
import { GhostRecorder } from '../ghost/GhostRecorder.js';
import { GhostPlayer } from '../ghost/GhostPlayer.js';
import { loadLocalGhost, saveLocalGhost } from '../ghost/ghostStore.js';
import { decodeGhost, encodeGhost } from '../ghost/ghostCodec.js';
import { GhostCar } from '../render/GhostCar.js';
import { buildPaceGhost } from '../ghost/paceGhost.js';
import { RouteProgress, formatRaceTime } from './PartyRace.js';
import * as THREE from 'three';
import { track } from '../net/telemetry.js';

import { rewardAccess } from '../platform/rewardAccess.js';

/** Garage look of a car you have not unlocked yet. */
const LOCKED_PAINT = Object.freeze({ color: 0x2b2c2f, metalness: 0.15, roughness: 0.72, clearcoat: 0.1 });

const ghostPosition = new THREE.Vector3();
const ghostQuaternion = new THREE.Quaternion();
const SPLIT_BUCKETS = 100;

/**
 * Builds a 0..100% progress -> elapsed-seconds lookup table for a recorded ghost on a timed route.
 * Computed once at run start so live Trackmania-style +/- split deltas cost zero locates per frame.
 */
export function buildGhostSplitTable(ghostData, world, mode) {
  if (!ghostData || !world || !mode || mode.id === 'roam' || mode.id === 'drift') return null;
  const route = world.routes?.[mode.route];
  if (!route) return null;
  const count = Math.max(0, Math.floor(ghostData.count || 0));
  if (count < 2 || !ghostData.positions?.length) return null;
  const rate = ghostData.rate > 0 ? ghostData.rate : 10;
  const tracker = new RouteProgress(world, route, mode.laps || 1);
  if (!(tracker.total > 0)) return null;

  const times = new Float32Array(SPLIT_BUCKETS + 1);
  times.fill(NaN);
  times[0] = 0;
  let maxPct = 0;
  let prevPct = 0;
  let prevTime = 0;
  for (let i = 0; i < count; i += 1) {
    const x = ghostData.positions[i * 3];
    const y = ghostData.positions[i * 3 + 1];
    const z = ghostData.positions[i * 3 + 2];
    const d = tracker.update(x, z, y);
    if (!Number.isFinite(d)) continue;
    const pct = Math.max(0, Math.min(SPLIT_BUCKETS, (d / tracker.total) * SPLIT_BUCKETS));
    const t = i / rate;
    if (pct > maxPct) {
      const startB = Math.floor(maxPct) + 1;
      const endB = Math.floor(pct);
      for (let b = startB; b <= endB; b += 1) {
        const alpha = (b - prevPct) / Math.max(1e-6, pct - prevPct);
        times[b] = prevTime + (t - prevTime) * Math.max(0, Math.min(1, alpha));
      }
      maxPct = pct;
    }
    prevPct = pct;
    prevTime = t;
  }
  const endT = Number.isFinite(ghostData.time) && ghostData.time > 0 ? ghostData.time : (count - 1) / rate;
  for (let b = Math.floor(maxPct) + 1; b <= SPLIT_BUCKETS; b += 1) {
    times[b] = endT;
  }
  return times;
}

/** Interpolates ghost elapsed time at `progress` (0..1); returns null if unavailable. */
export function ghostTimeAtProgress(table, progress) {
  if (!table || !Number.isFinite(progress)) return null;
  const scaled = Math.max(0, Math.min(SPLIT_BUCKETS, progress * SPLIT_BUCKETS));
  const lo = Math.floor(scaled);
  const hi = Math.min(SPLIT_BUCKETS, lo + 1);
  const a = table[lo];
  const b = table[hi];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a + (b - a) * (scaled - lo);
}

/**
 * Everything around the driving that gives it a point: the career (XP, Credits, upgrades,
 * car/map/feature unlocks, medals, achievements, daily challenge, cosmetics), ghost replays,
 * live ghost split deltas, and the online leaderboard and players when a network client is attached.
 */
export class MetaLayer {
  constructor({ career, hud, scene, wheelLayout, game, mapId = LEGACY_MAP }) {
    this.career = career;
    this.hud = hud;
    this.mapId = mapId;
    this.lobby = trackKey(mapId, 'mountain');
    career.setMap?.(mapId);
    hud.setMap?.(mapId);
    this.scene = scene;
    this.game = game;
    this.wheelLayout = wheelLayout;
    this.recorder = new GhostRecorder({ rate: 10 });
    this.ghost = null;
    this.ghostSplitTable = null;
    this.ghostDelta = null;
    this.ghostCar = null;
    this.ghostVisible = true;
    this.pendingGhost = null;
    this.leaderboard = null;
    this.net = null;
    this.room = null;
    this.partyRoom = null;
    this.onlineTimer = 0;
    this.connection = 'offline';
    this.online = null;
    this.timeOfDay = 'day';
    this.bindHud();
  }

  attachNetwork({ leaderboard = null, net = null } = {}) {
    this.leaderboard = leaderboard;
    this.net = net;
    this.updateConnection();
    if (net) {
      net.onIdentityClaimed = () => {
        this.career.rollPlayerId();
        this.syncNetProfile();
      };
      net.onStatus(() => this.updateConnection());
      net.onRoster((peers) => this.updateRoster(peers));
      net.join(this.lobby);
    }
    this.pollOnline();
    this.onlineTimer = setInterval(() => this.pollOnline(), 60000);
    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden && this.net?.status !== 'connected') {
        this.pollOnline();
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  updateConnection() {
    const net = this.net;
    if (!net || net.mode === 'offline') this.connection = 'offline';
    else if (net.mode === 'local') this.connection = 'local';
    else this.connection = net.status === 'connected' ? 'online' : net.status === 'connecting' ? 'connecting' : 'offline';
    this.refreshProfile();
  }

  updateRoster(peers) {
    const list = [{ id: this.career.profile.id, name: this.career.profile.name, level: this.career.level, modeLabel: this.roomLabel(), isMe: true }];
    for (const [id, peer] of peers || []) {
      const modeId = peer.modeId;
      const label = (!modeId || modeId === 'menu') ? 'Menu' : (getMode(modeId, this.mapId)?.label || 'Driving');
      list.push({ id, name: peer.name, level: peer.level, modeLabel: label, isMe: false });
    }
    this.hud.setPlayers(list);
    this.online = list.length;
    this.refreshProfile();
  }

  roomLabel() {
    return this.room ? getMode(this.room, this.mapId).label : 'Menu';
  }

  async pollOnline() {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.net?.status === 'connected') {
      this.online = (this.net.peers?.size ?? 0) + 1;
      this.refreshProfile();
      return;
    }
    if (!this.net || this.game.state === 'running' || this.game.state === 'countdown') return;
    try {
      const { total } = await this.net.online();
      this.online = Number.isFinite(total) ? total : null;
      this.refreshProfile();
    } catch {
      // Presence is decoration; ignore failures.
    }
  }

  trackKey(modeId) {
    return trackKey(this.mapId, modeId);
  }

  /** In-place map switch: same career, network and HUD, new map keys and lobby. */
  setMap(mapId) {
    this.hideGhost();
    this.pendingGhost = null;
    this.room = null;
    this.mapId = mapId;
    this.lobby = trackKey(mapId, 'mountain');
    this.career.setMap?.(mapId);
    this.hud.setMap?.(mapId);
    if (this.net && !this.partyRoom) {
      this.net.join(this.lobby);
      this.net.setMode('menu');
    }
  }

  joinRoom(modeId) {
    this.room = modeId;
    if (this.net && !this.partyRoom && this.net.modeId !== this.lobby) {
      this.net.join(this.lobby);
    }
    this.net?.setMode(modeId);
    this.updateRoster(this.net?.peers);
  }

  leaveRoom() {
    this.room = null;
    this.net?.setMode('menu');
    this.updateRoster(this.net?.peers);
  }

  enterParty(roomName, options) {
    this.partyRoom = roomName;
    this.net?.join(roomName, options);
    this.net?.setMode(this.room || 'menu');
    this.updateRoster(this.net?.peers);
  }

  exitParty() {
    if (!this.partyRoom) return;
    this.partyRoom = null;
    this.net?.join(this.lobby);
    this.net?.setMode(this.room || 'menu');
    this.updateRoster(this.net?.peers);
  }

  // ------------------------------------------------------------------ HUD

  bindHud() {
    const { hud, career } = this;
    hud.onRename = (name) => {
      const firstLaunch = career.needsName;
      const renamed = career.setName(name);
      if (!renamed) career.keepName();
      if (firstLaunch) track('name_submit', { custom: Boolean(renamed) });
      this.refreshProfile();
    };
    hud.onFavoriteCar = (carId) => {
      career.toggleFavoriteCar(carId);
      hud.setGarage(career.garage());
    };
    hud.onPreviewNumber = value => this.game.car?.model?.setNumber(value);
    hud.onCosmetic = (slot, value) => {
      if (career.setCosmetic(slot, value)) {
        const preview = slot !== 'car' && hud.isGarageShowcaseActive() ? hud.selectedCarId() : null;
        this.applyLook(this.game.car, preview);
        this.syncNetProfile();
        this.game.partyRace?.pushView?.();
      }
      hud.setGarage(career.garage());
    };
    hud.onPreviewCar = (carId) => this.previewGarageCar(carId);
    hud.onBuyUpgrade = (carId, slotId) => {
      const res = career.buyUpgrade(carId, slotId);
      if (res.ok) {
        hud.tuneZoom = true;
        this.game.audio?.purchase?.();
        this.game.applyActiveVehicleTuning?.();
        this.flushEvents();
        this.refreshAll();
        this.applyLook(this.game.car, carId);
        if (this.game.car.carId === carId) this.game.car.highlightUpgrade(slotId, res.upgrades[slotId]);
        else hud.toast(`${res.stage.label} installed!`, 'good');
      } else {
        const msg = res.reason === 'level-locked' ? `Reach Level ${res.level} for this stage`
          : res.reason === 'insufficient-credits' ? `Need ${res.cost?.toLocaleString('en-US')} CR`
            : res.reason === 'car-locked' ? 'Unlock this car first'
              : 'Already maxed out';
        hud.toast(msg, 'warn');
      }
    };
    hud.onBuyCarEarly = (carId) => {
      const res = career.buyCarEarly(carId);
      if (res.ok) {
        this.game.audio?.purchase?.();
        this.applyLook(this.game.car);
        this.syncNetProfile();
        this.flushEvents();
        this.refreshAll();
        this.game.partyRace?.pushView?.();
        hud.toast(`${getCar(carId).label} unlocked early!`, 'good');
      } else {
        hud.toast(res.reason === 'insufficient-credits' ? 'Not enough Chai Credits yet' : 'Cannot unlock yet', 'warn');
      }
    };
    hud.onBuyMap = (mapId) => {
      const res = career.buyMap(mapId);
      if (res.ok) {
        this.game.audio?.purchase?.();
        this.syncNetProfile();
        this.flushEvents();
        this.refreshAll();
        this.game.partyRace?.pushView?.();
        hud.toast(`${MAPS[mapId]?.label || mapId} unlocked!`, 'good');
      } else {
        const msg = res.reason === 'level-too-low'
          ? `Reach Level ${res.level} first`
          : res.reason === 'insufficient-credits'
            ? `Need ${res.cost?.toLocaleString('en-US')} CR`
            : 'Cannot unlock yet';
        hud.toast(msg, 'warn');
      }
    };
    hud.onTestDriveCar = (carId) => {
      const activateTrial = () => {
        if (!career.startTrialCar(carId)) return;
        hud.applyTestDrive?.(carId);
        this.applyLook(this.game.car);
        this.refreshAll();
        this.game.partyRace?.pushView?.();
        hud.toast(`Test Drive active: ${getCar(carId).label} for 1 run!`, 'good');
      };
      this.game.runRewardedAd({
        onReward: activateTrial,
        onFinish: () => this.refreshProfile(),
      });
    };
    hud.onDoubleRewards = () => {
      const applyDouble = () => {
        const bonus = career.claimAdDoubleBonus();
        if (!bonus) return;
        this.game.audio?.purchase?.();
        this.refreshAll();
        this.flushEvents(); // level-up / mastery toasts now, not on the next run
        hud.applyAdDoubleBonus?.(bonus);
        hud.toast(`2x Bonus! +${bonus.xpBonus} XP · +${bonus.crBonus} CR`, 'good');
      };
      this.game.runRewardedAd({
        onReward: applyDouble,
        onFinish: () => this.refreshProfile(),
      });
    };
    hud.onStartDaily = () => {
      const daily = career.daily();
      // The modifier is for this challenge only: Game.enterMenu puts the player's own time of day back.
      this.game.beginRun(daily.modeId, daily.timeOfDay ? { timeOfDay: daily.timeOfDay } : {});
    };
    hud.onDuel = (rivalId) => this.startDuel(rivalId);
    hud.onRaceGhost = () => {
      const data = this.personalGhost(this.game.mode.id);
      if (!data) return hud.toast('No saved best for this event', 'info');
      this.duel = null;
      this.pendingGhost = { data, kind: 'pb', playerId: career.profile.id };
      this.ghostVisible = true;
      this.game.beginRun(this.game.mode.id, { retry: true });
    };
    hud.onToggleGhost = () => {
      this.ghostVisible = !this.ghostVisible;
      this.ghostCar?.setVisible(this.ghostVisible && Boolean(this.ghost));
      if (this.ghost) hud.setGhost({ name: this.ghost.data.name || 'Ghost', kind: this.ghost.kind, visible: this.ghostVisible });
    };
    hud.onOpenLeaderboard = (modeId) => this.loadLeaderboard(modeId);
    hud.onLeaderboardRequest = (modeId) => this.loadLeaderboard(modeId);
    hud.onRaceLeaderboardGhost = (modeId, playerId) => this.raceLeaderboardGhost(modeId, playerId);
    hud.onWatchLoaner = async (key, playerId) => {
      const event = weeklyEvent();
      if (key !== event.key || this.game.state !== 'menu' || this.game.partyRace?.inParty) return;
      if (!career.isMapUnlocked(event.mapId)) return hud.toast('Unlock the event region first', 'info');
      const text = await loanerReplay(this.game.loanerBoard, event, playerId);
      const ghost = text && decodeGhost(text);
      if (!ghost || ghost.modeId !== trackKey(event.mapId, event.modeId)) return hud.toast('Replay unavailable', 'info');
      if (this.game.state !== 'menu' || hud.lbWindow !== 'loaner') return;
      if (event.mapId !== this.mapId && !await this.game.switchMap(event.mapId)) return;
      const exit = event.kind === 'score' && loanerExit(ghost, event.mapId);
      const segment = exit ? { start: Math.max(0, Math.min(exit.start, exit.end - 3)), end: exit.end } : null;
      if (this.game.startReplay(ghost, { label: 'Weekly · ' + ghost.name, from: 'leaderboard', modeId: event.modeId, segment })) {
        this.game.replay.loaner = true;
        this.career.weeklyLoaner = true;
        this.applyLook(this.game.car);
      }
    };
    hud.onWatchReplay = (source, info) => this.watchReplay(source, info);
    hud.onReplayExit = () => this.game.stopReplay();
    hud.onCheckInClaim = (doubled = false) => {
      const claim = () => {
        const res = career.claimCheckIn({ doubled });
        if (!res) return;
        this.game.audio?.purchase?.();
        this.refreshAll();
        this.flushEvents();
        const extra = res.carUnlocked ? ` · ${res.carUnlocked.label} unlocked!` : '';
        hud.toast(`Day ${res.day} claimed! +${res.creditsGained} CR${res.xpGained ? ` · +${res.xpGained} XP` : ''}${extra}`, 'good');
      };
      if (doubled) this.game.runRewardedAd({ onReward: claim, onFinish: () => this.refreshProfile() });
      else claim();
    };
    hud.onCheckInRescue = () => {
      this.game.runRewardedAd({
        onReward: () => {
          const status = career.rescueCheckInStreak();
          if (status) {
            this.refreshAll();
            hud.toast(`Streak restored! Ready for Day ${status.currentDay}`, 'good');
          }
        },
        onFinish: () => this.refreshProfile(),
      });
    };
    hud.onGarageAdCredits = () => {
      const offer = career.adCreditOffer();
      if (!offer.ready) {
        hud.toast('Daily ad credit limit reached. Come back tomorrow!', 'info');
        return;
      }
      this.game.runRewardedAd({
        onReward: () => {
          const res = career.claimAdCredits();
          if (!res) return;
          this.game.audio?.purchase?.();
          this.refreshAll();
          hud.toast(`+${res.amount} CR added! (${res.remaining} left today)`, 'good');
        },
        onFinish: () => this.refreshProfile(),
      });
    };
    hud.onTryPaint = (paintId) => {
      if (!paintId) return;
      this.game.runRewardedAd({
        onReward: () => {
          if (!career.startTrialPaint(paintId)) return;
          this.applyLook(this.game.car);
          this.refreshAll();
          hud.toast(`Wrap trial active for 1 run!`, 'good');
        },
        onFinish: () => this.refreshProfile(),
      });
    };
  }

  publicProfile() {
    const profile = this.career.profile;
    return {
      id: profile.id,
      name: profile.name,
      level: this.career.level,
      cosmetics: { ...profile.cosmetics, car: this.career.activeCarId?.() ?? profile.cosmetics.car },
    };
  }

  isRewardedReady() {
    return rewardAccess(this.game.platform) !== 'unavailable';
  }

  refreshProfile() {
    const rewardedReady = this.isRewardedReady();
    this.hud.setProfile({
      name: this.career.profile.name,
      level: this.career.levelInfo(),
      credits: this.career.credits ?? 0,
      connection: this.connection,
      online: this.online,
      // Rewarded buttons only show when an ad can actually play (no blocker seen, ads enabled).
      adDoubleReady: Boolean(rewardAccess(this.game.platform) === 'ad' && this.career.lastReward && !this.career.lastReward.claimed && (this.career.lastReward.xpGained > 0 || this.career.lastReward.creditsGained > 0)),
      trialCar: this.career.trialCar || null,
      // Until the first finished race the hub shows only what a newcomer needs (Hud.renderProfile).
      rookie: (this.career.profile.stats?.finishes || 0) === 0,
      // Off CrazyGames a test drive is free; on CrazyGames it needs a rewarded ad that can play.
      testDriveReady: rewardedReady,
      rewardAccess: rewardAccess(this.game.platform),
      avatarUrl: this.game.platformUser?.profilePictureUrl || null,
      loggedIn: Boolean(this.game.platformUser),
      canLogin: Boolean(this.game.platform?.userAvailable && !this.game.platformUser),
      weekendActive: Boolean(this.career.isWeekendEvent?.()),
      freeRoamUsed: { ...(this.career.profile.freeRoamUsed || {}) },
      medals: { ...(this.career.profile.medals || {}) },
    });
    this.syncNetProfile();
  }

  syncNetProfile() {
    const profile = this.publicProfile();
    const key = `${profile.id}|${profile.name}|${profile.level}|${profile.cosmetics.paint}|${profile.cosmetics.rim}|${profile.cosmetics.number}|${profile.cosmetics.neon}|${profile.cosmetics.car}`;
    if (key === this.sentProfileKey) return;
    this.sentProfileKey = key;
    this.net?.updateProfile?.(profile);
    this.leaderboard?.updateProfile?.(profile);
  }

  refreshAll() {
    const { hud, career } = this;
    const rewardedReady = this.isRewardedReady();
    this.refreshProfile();
    hud.setMedals(career.medalBoard());
    hud.setDaily(career.daily());
    hud.setRivals?.(career.rivals(undefined, this.game.records));
    hud.setAchievements(career.achievements());
    hud.setGarage({
      ...career.garage(),
      adCredits: career.adCreditOffer(),
      rewardedReady,
    });
    hud.setCheckIn?.(career.checkInStatus(), {
      rewardedReady,
      canAutoOpen: (career.profile.stats?.finishes || 0) >= 1,
    });
  }

  applyLook(car, overrideCarId = null) {
    const cosmetics = this.career.profile.cosmetics;
    const activeCarId = overrideCarId || this.career.activeCarId?.() || cosmetics.car;
    if (car === this.game.car && this.game.setCar) {
      this.game.setCar(activeCarId);
      car = this.game.car;
      // During a cold garage selection the previous body stays visible until the GLB arrives.
      if (car?.model?.userData?.visualCarId && car.model.userData.visualCarId !== activeCarId) return;
    }
    this.paintCar(car, overrideCarId);
  }

  paintCar(car, overrideCarId) {
    const cosmetics = this.career.profile.cosmetics;
    const activeCarId = overrideCarId || this.career.activeCarId?.() || cosmetics.car;
    // A locked car previewed in the garage stays matte grey-black (no rims colour, no neon) until it is yours.
    if (overrideCarId && !this.career.isCarUnlocked?.(overrideCarId) && this.career.trialCar !== overrideCarId) {
      car.setLook({ paint: LOCKED_PAINT, engineStage: 0, tyreStage: 0, nitroStage: 0, chassisStage: 0, rimColor: 0x1b1c1e, number: cosmetics.number, neon: getNeon('off') });
      return;
    }
    const upgrades = car === this.game?.car && this.game.fixedGT ? null : this.career.carUpgrades?.(activeCarId);
    const rim = RIM_OPTIONS.find((entry) => entry.id === cosmetics.rim) || RIM_OPTIONS[0];
    car.setLook({
      paint: getPaint(this.career.activePaintId?.() || cosmetics.paint),
      rim,
      rimColor: rim.color,
      number: cosmetics.number,
      neon: getNeon(cosmetics.neon === 'factory' ? getCar(activeCarId).neon || 'off' : cosmetics.neon),
      engineStage: upgrades?.engine || 0,
      tyreStage: upgrades?.tires || 0,
      nitroStage: upgrades?.nitro || 0,
      chassisStage: upgrades?.chassis || 0,
    });
    if (car === this.game?.car) {
      const smoke = SMOKE_OPTIONS.find(s => s.value === cosmetics.smoke);
      this.game.effects?.setSmokeColor?.(smoke?.color ?? null);
    }
  }

  /** Visually showcase any car in the 3D Garage (including locked ones) without equipping it to drive. */
  previewGarageCar(carId) {
    if (!carId || !this.game.car) return;
    this.applyLook(this.game.car, carId);
  }

  // ------------------------------------------------------------------ leaderboard

  async loadLeaderboard(modeId) {
    const { hud } = this;
    if (!MODES.some((mode) => mode.id === modeId) || modeId === 'roam' || !medalTargets(this.trackKey(modeId))) return;
    const request = this.boardRequest = {};
    if (hud.lbWindow === 'loaner') {
      hud.setLeaderboard(modeId, { status: 'loading', entries: [] });
      const data = await loanerBoard(this.game.loanerBoard, this.career.profile);
      if (this.boardRequest === request && hud.lbWindow === 'loaner') hud.setLeaderboard(modeId, data);
      return;
    }
    if (hud.lbWindow === 'local') {
      hud.setLeaderboard(modeId, { status: 'local', explicit: true,
        entries: this.leaderboard?.localTop?.(this.trackKey(modeId), 50) || this.localBoard(modeId).entries });
      return;
    }
    hud.setLeaderboard(modeId, { status: 'loading', entries: [] });
    try {
      const window = hud.lbWindow === 'week' ? 'week' : 'all';
      const key = this.trackKey(modeId);
      const response = this.leaderboard ? await this.leaderboard.top(key, 50, window) : this.localBoard(modeId);
      if (request !== this.boardRequest || key !== this.trackKey(modeId)) return;
      if (response?.status === 'online' && window === 'all') {
        const me = (response.entries || []).find((e) => e.isMe);
        if (me && Number.isFinite(me.rank)) {
          const { prevRank, dropped } = this.career.recordLeaderboardRank?.(key, me.rank) || {};
          if (dropped) {
            hud.toast(`Overtaken on ${getMode(modeId, this.mapId).label}! Dropped #${prevRank} → #${me.rank}`, 'warn');
          }
        }
      }
      hud.setLeaderboard(modeId, { status: response.status, entries: response.entries, configured: Boolean(this.leaderboard?.host), window: response.status === 'online' ? window : 'all' });
    } catch {
      if (request === this.boardRequest) hud.setLeaderboard(modeId, { ...this.localBoard(modeId), configured: true });
    }
  }

  localBoard(modeId) {
    const record = this.game.records[modeId];
    const profile = this.career.profile;
    const isScore = modeId === 'drift';
    const value = isScore ? record?.score : record?.time;
    if (!Number.isFinite(value)) return { status: 'local', entries: [] };
    return {
      status: 'local',
      entries: [{
        rank: 1, playerId: profile.id, name: profile.name, level: this.career.level,
        time: isScore ? null : value, score: isScore ? value : null,
        hasGhost: Boolean(loadLocalGhost(this.trackKey(modeId))), at: Date.now(), isMe: true,
      }],
    };
  }

  sectorReference(setup) {
    const prior = this.game.records?.sprint?.setup;
    if (!this.game.world?.paper || !prior || prior.car !== setup?.car || prior.kit !== setup?.kit) return {};
    return measureGhost(this.game.world, this.personalGhost('sprint'));
  }

  personalGhost(modeId) {
    const record = this.game.records?.[modeId];
    if (!record) return null;
    const key = this.trackKey(modeId);
    const data = loadLocalGhost(key);
    if (!data || data.modeId !== key || data.count < 2 || !Number.isFinite(data.time) || data.time <= 0) return null;
    return (modeId === 'drift' ? data.score === record.score : Math.abs(data.time - record.time) < 0.005) ? data : null;
  }

  async boardGhost(modeId, playerId) {
    const key = this.trackKey(modeId);
    const board = this.hud.leaderboards?.[modeId];
    const offer = this.ahead?.key === key && this.ahead.row.playerId === playerId && this.game.state === 'finished' ? this.ahead.row : null;
    const row = offer || board?.entries?.find(e => e.playerId === playerId);
    if (row && !row.hasGhost) return null;
    let data;
    try {
      if (playerId === this.career.profile.id && board?.status !== 'online') data = this.personalGhost(modeId);
      else {
        const text = await this.leaderboard?.ghost(key, playerId);
        data = text && decodeGhost(text);
      }
    } catch { return null; }
    if (key !== this.trackKey(modeId) || !data || data.modeId !== key || data.count < 2 || !(data.time > 0)) return null;
    if (row && (modeId === 'drift' ? data.score !== row.score : !(Math.abs(data.time - row.time) < 0.01))) return null;
    return data;
  }

  async raceLeaderboardGhost(modeId, playerId) {
    if (playerId !== this.career.profile.id && this.career.isFeatureUnlocked && !this.career.isFeatureUnlocked('ghosts')) {
      this.hud.toast(`Ghost Rivals unlock at ${this.career.featureRequirementText('ghosts') || 'Level 3'}`, 'info');
      return;
    }
    const data = await this.boardGhost(modeId, playerId);
    if (!data) {
      this.hud.toast('That ghost is not available', 'warn');
      return;
    }
    this.pendingGhost = { data, kind: playerId === this.career.profile.id ? 'pb' : 'leaderboard', playerId };
    this.ghostVisible = true;
    this.game.beginRun(modeId);
  }

  // ------------------------------------------------------------------ runs

  beginRun(modeId, timeOfDay) {
    this.timeOfDay = timeOfDay;
    this.ahead = null;
    this.highlight = new DriftHighlight();
    this.highlightWindow = null;
    if (this.career.run) this.career.abandonRun();
    if (this.game.weekly) {
      this.duel = this.pendingGhost = null;
      this.hideGhost();
      this.recorder.start(this.trackKey(modeId), this.career.profile.name, this.career.profile.cosmetics.paint);
      return;
    }
    this.career.beginRun({
      modeId,
      timeOfDay,
      carId: this.career.activeCarId?.() || this.career.profile.cosmetics?.car,
      settings: this.game.settings,
    });
    if (this.duel && this.duel.modeId !== modeId) this.duel = null;
    if (this.duel) {
      this.career.run.rivalId = this.duel.id;
      this.duel.clock = 0;
      this.duel.lastElapsed = 0;
      this.duel.finishedAt = null;
    }
    this.recorder.discard();
    const profile = this.career.profile;
    const key = this.trackKey(modeId);
    this.sectorBest = !this.game.partyRun && this.mapId === 'paper' && modeId === 'sprint' ? this.sectorReference(this.hud.runSetup) : null;
    if (modeId !== 'roam') this.recorder.start(key, profile.name, profile.cosmetics.paint);

    let choice = this.pendingGhost && this.pendingGhost.data.modeId === key ? this.pendingGhost : null;
    this.pendingGhost = null;
    if (!choice && modeId !== 'roam' && !this.duel) {
      const data = this.personalGhost(modeId);
      if (data) choice = { data, kind: 'pb', playerId: profile.id };
    }
    if (!choice && modeId !== 'roam' && !this.duel) {
      const mode = getMode(modeId);
      const route = this.game.world?.routes?.[mode.route];
      const targets = medalTargets(key);
      if (route && targets?.kind === 'time' && Number.isFinite(targets.bronze)) {
        const pace = buildPaceGhost(this.game.world, route, mode.laps || 1, targets.bronze, {
          name: 'Bronze Pace',
          paint: 'arctic-splinter',
          modeId: key,
        });
        if (pace) choice = { data: pace, kind: 'pace' };
      }
    }
    // A duel always shows the rival's car, whatever the ghost unlock or toggle says.
    if (this.duel) {
      choice = { data: this.duel.ghost, kind: 'rival' };
      this.ghostVisible = true;
    }
    this.setGhost(choice, modeId);
  }

  /** Race a rival: their pace ghost drives the event and crosses the line at their time. */
  startDuel(rivalId) {
    const rival = this.career.rivals(undefined, this.game.records).find((r) => r.id === rivalId);
    if (!rival || rival.state === 'locked') {
      this.hud.toast('Beat the rival before this one first', 'warn');
      return;
    }
    const mode = getMode(rival.modeId);
    const route = this.game.world?.routes?.[mode.route];
    const ghost = route && buildPaceGhost(this.game.world, route, mode.laps || 1, rival.time, {
      name: rival.name, paint: rival.paint, modeId: this.trackKey(rival.modeId),
    });
    if (!ghost) {
      this.hud.toast('This duel is not available on this map', 'warn');
      return;
    }
    this.duel = { id: rival.id, modeId: rival.modeId, ghost, catchUp: rival.catchUp, easeOff: rival.easeOff };
    this.hud.toast(`Pace ghost · ${rival.name} · base ${formatRaceTime(rival.time)} · responds to the gap · first across wins`, 'info');
    this.game.beginRun(rival.modeId);
  }

  setGhost(choice, modeId = null) {
    this.ghost = choice ? { ...choice, player: new GhostPlayer(choice.data) } : null;
    this.ghostDelta = null;
    if (!this.ghost) {
      this.ghostSplitTable = null;
      this.ghostCar?.setVisible(false);
      this.hud.setGhost(null);
      return;
    }
    const mode = modeId ? getMode(modeId) : this.game.mode;
    this.ghostSplitTable = buildGhostSplitTable(this.ghost.data, this.game.world, mode);
    const data = this.ghost.data;
    const label = this.ghost.kind === 'pb' ? 'Your best' : data.name || 'Ghost';
    if (!this.ghostCar) {
      this.ghostCar = new GhostCar({ paintColor: data.paint || 'pearl', name: label, wheelLayout: this.wheelLayout });
      this.scene.add(this.ghostCar.group);
    } else {
      this.ghostCar.setColor(data.paint || 'pearl');
    }
    this.ghostCar.setLabel(label, formatGhostDetail(data));
    this.ghostCar.setVisible(this.ghostVisible);
    this.hud.setGhost({ name: label, kind: this.ghost.kind, visible: this.ghostVisible });
  }

  frame(dt, state, drift, elapsed, camera, sessionHud = null) {
    if (!this.game.weekly) this.career.trackFrame(dt, state, drift);
    else if (sessionHud?.offRoad || sessionHud?.wrongWay) this.game.weekly.invalid = true;
    if (this.career.multiplayer && this.career.run && !this.career.profile.achievements.multiplayer
      && this.game.state === 'running' && this.room && Math.abs(state.speed) > 1
      && this.net?.hasMovingPeer(this.room)) this.career.onMultiplayer();
    if (this.recorder.active) {
      this.recorder.sample(elapsed, state);
      this.highlight?.sample(elapsed, state, drift, sessionHud);
    }
    if (this.ghost?.kind === 'rival' && this.duel) {
      this.stepRival(dt, elapsed, sessionHud);
      this.updateGhost(this.duel.clock, camera, state.position);
      this.flushEvents();
      return;
    }
    this.updateGhost(elapsed, camera, state.position);
    if (this.ghostSplitTable && sessionHud && elapsed > 0.2 && Number.isFinite(sessionHud.progress)) {
      const ghostTime = ghostTimeAtProgress(this.ghostSplitTable, sessionHud.progress);
      this.ghostDelta = ghostTime !== null ? elapsed - ghostTime : null;
    } else {
      this.ghostDelta = null;
    }
    this.flushEvents();
  }

  /**
   * Rubber-banded rival: their replay clock runs faster while you lead (catchUp) and, for the easier
   * tiers, a touch slower when they are far ahead (easeOff), so the duel stays close but still has to be won.
   */
  stepRival(dt, elapsed, sessionHud) {
    const duel = this.duel;
    const total = duel.ghost.time;
    const atYou = sessionHud && Number.isFinite(sessionHud.progress) ? ghostTimeAtProgress(this.ghostSplitTable, sessionHud.progress) : null;
    // Seconds the rival leads by at your position (+ = you are behind), on the rival's own clock.
    const lead = atYou === null || elapsed < 0.5 ? 0 : duel.clock - atYou;
    let rate = 1;
    // They push back while it is close; a clean lead of 2.5 s or more is yours to keep (no sandbagging reward).
    if (lead < 0 && lead > -2.5) rate = 1 + Math.min(duel.catchUp, -lead * 0.08);
    else if (lead > 2.5) rate = 1 - Math.min(duel.easeOff, (lead - 2.5) * 0.02);
    duel.clock = Math.min(total, duel.clock + dt * rate);
    if (duel.finishedAt === null && duel.clock >= total) duel.finishedAt = elapsed;
    duel.lastElapsed = elapsed;
    this.ghostDelta = atYou === null || elapsed < 0.2 ? null : lead;
  }

  /** When the rival crossed (or, still racing, will cross) the line, on the run clock. */
  rivalFinishTime(elapsed) {
    const duel = this.duel;
    if (!duel) return null;
    // The player's finish event fires before frame() on the final tick.
    if (duel.finishedAt == null && duel.lastElapsed != null && elapsed > duel.lastElapsed) {
      this.stepRival(elapsed - duel.lastElapsed, elapsed, { progress: 1 });
    }
    return duel.finishedAt ?? elapsed + Math.max(0, duel.ghost.time - duel.clock);
  }

  updateGhost(elapsed, camera, focus) {
    if (!this.ghost || !this.ghostCar) return;
    const pose = this.ghost.player.poseAt(Math.max(0, elapsed), ghostPosition, ghostQuaternion);
    this.ghostCar.setPose(ghostPosition, ghostQuaternion, pose.steer, elapsed);
    this.ghostCar.setVisible(this.ghostVisible);
    this.ghostCar.update(camera, focus);
  }

  idle(camera, focus) {
    if (this.ghost && this.ghostCar) this.updateGhost(0, camera, focus);
    this.flushEvents();
  }

  flushEvents() {
    const events = this.career.drainEvents();
    for (let i = 0; i < events.length; i += 1) this.hud.notify(events[i]);
    if (events.length) this.refreshProfile();
  }

  sessionEvent(event) {
    if (!this.game.weekly) this.career.onSessionEvent(event);
  }

  respawn(elapsed, state) {
    this.highlight?.reset(elapsed);
    if (!this.game.weekly) this.career.onRespawn();
    if (this.recorder.active) this.recorder.markTeleport(elapsed, state);
  }

  finish(result) {
    if (this.game.weekly) {
      this.lastRunGhost = this.recorder.finish(result.time, result.score);
      const event = this.game.weekly;
      const text = this.lastRunGhost && encodeGhost(this.lastRunGhost);
      const exit = event.kind === 'score' && text && loanerExit(decodeGhost(text), this.mapId);
      this.highlightWindow = exit ? { start: Math.max(0, Math.min(exit.start, exit.end - 3)), end: exit.end } : null;
      const setup = this.hud.runSetup;
      const weekly = recordLoaner(this.career.profile, { ...event, mapId: this.mapId,
        setup, highlight: { best: exit, linked: exit }, result });
      if (text && weekly.value && this.game.loanerBoard) {
        weekly.pending = true;
        submitLoaner(this.game.loanerBoard, event, setup, result, weekly.value, text).then(message => {
          if (event === this.game.weekly && this.game.state === 'finished') this.hud.setLoanerResult(message);
        });
      }
      return { weekly };
    }
    const modeId = result.modeId;
    const extended = Boolean(result.timeExtended);
    const beatGhost = !extended && this.ghost?.kind === 'leaderboard' && (modeId === 'drift' ? result.score > this.ghost.data.score : result.time < this.ghost.data.time);
    if (beatGhost) this.career.onBeatGhost();
    if (this.duel && this.career.run?.rivalId && !extended) this.career.run.rivalFinish = this.rivalFinishTime(result.time);
    const rewards = this.career.finishRun(result, { settings: this.game.settings, carId: this.game.carId });
    if (rewards) rewards.upNext = this.upNext(modeId);
    const ghost = this.recorder.active ? this.recorder.finish(result.time, result.score) : null;
    // Kept for the results screen's Watch replay (this run, whether or not it was a record).
    this.lastRunGhost = ghost;
    this.highlightWindow = this.highlight?.window(ghost);
    if (this.sectorBest) {
      const current = ghost && !extended && !result.respawns ? measureGhost(this.game.world, ghost) : {};
      const worst = costlySector(current, this.sectorBest);
      this.game.paperReview = worst && { ...worst, ...this.hud.runSetup, sample: current[worst.id], reference: this.sectorBest[worst.id] };
    }
    if (ghost && !extended && !this.game.partyRun) {
      if (result.isRecord) saveLocalGhost(this.trackKey(modeId), ghost);
      // Every ranked finish goes up, not just records: it may be this week's best (the server keeps only improvements).
      this.submit(modeId, result, ghost);
    }
    if (rewards) rewards.canRaceBest = Boolean(this.personalGhost(modeId));
    const trialCarEnded = rewards?.trialEnded || this.career.clearTrialCar();
    const trialPaintEnded = rewards?.trialPaintEnded || this.career.clearTrialPaint?.();
    if (trialCarEnded || trialPaintEnded) {
      this.applyLook(this.game.car);
      this.syncNetProfile();
    }
    this.hideGhost();
    this.flushEvents();
    this.refreshAll();
    return rewards;
  }

  consumeTrial() {
    if (this.career.clearTrialCar()) {
      this.applyLook(this.game.car);
      this.syncNetProfile();
    }
  }

  upNext(modeId) {
    const stage = (this.mapId === 'lunar' || this.mapId === 'paper') && nextUnfinishedTrack(this.game.modes, this.game.records, modeId);
    const nextId = stage?.id ?? (this.mapId === 'paper' ? null : this.career.nextEvent(modeId));
    const mode = nextId ? this.game.modes?.find((entry) => entry.id === nextId) : null;
    return { modeId: mode ? mode.id : null, modeLabel: mode?.label || null, daily: this.career.daily(), unlock: this.career.nextUnlock(), nextMap: this.career.nextMap?.() || null, testDrive: this.testDriveOffer() };
  }

  /** The cheapest locked car once the player has half its price: worth a one-run test drive (rewarded ad on CrazyGames). */
  testDriveOffer() {
    if (this.career.trialCar) return null;
    const next = CARS
      .filter((car) => !this.career.isCarUnlocked(car.id) && CAR_UNLOCKS[car.id]?.earlyCost)
      .sort((a, b) => CAR_UNLOCKS[a.id].earlyCost - CAR_UNLOCKS[b.id].earlyCost)[0];
    if (!next || (this.career.credits ?? 0) < CAR_UNLOCKS[next.id].earlyCost / 2) return null;
    return { carId: next.id, label: next.label, cost: CAR_UNLOCKS[next.id].earlyCost };
  }

  async submit(modeId, result, ghost) {
    if (!this.leaderboard) return;
    try {
      const key = this.trackKey(modeId);
      const response = await this.leaderboard.submit(key, result, encodeGhost(ghost));
      if (response?.accepted && response.improved && response.status === 'online' && Number.isFinite(response.rank)) {
        this.career.recordLeaderboardRank?.(key, response.rank);
        this.hud.toast(`Global rank #${response.rank} on ${getMode(modeId, this.mapId).label}`, 'good');
        await this.offerGhostAhead(modeId, key, response.rank, result);
      }
    } catch {
      // Leaderboards are best effort; the local record and ghost are already saved.
    }
  }

  /** Watch a run with the replay camera: this run from the results, or a leaderboard entry's ghost. */
  async watchReplay(source, { modeId, playerId = null, name = null, highlight = false } = {}) {
    let ghost = null;
    let label = '';
    const mode = getMode(modeId, this.mapId);
    if (source === 'finish') {
      ghost = this.lastRunGhost;
      label = `${this.career.profile.name} · ${mode?.label || ''}`;
    } else {
      ghost = await this.boardGhost(modeId, playerId);
      label = `${name || 'Driver'} · ${mode?.label || ''}`;
    }
    if (!ghost || !this.game.startReplay(ghost, { label, from: source, modeId, segment: highlight ? this.highlightWindow : null })) {
      this.hud.toast('No replay for this run yet', 'info');
    }
  }

  /** Close to the top (ranks 2-10): the finish screen's ghost button races the driver one place ahead. */
  async offerGhostAhead(modeId, key, rank, result) {
    if (this.career.isFeatureUnlocked && !this.career.isFeatureUnlocked('ghosts')) return;
    if (rank < 2 || rank > 10 || this.game.state !== 'finished') return;
    if (this.career.isFeatureUnlocked && !this.career.isFeatureUnlocked('ghosts')) return;
    const board = await this.leaderboard.top(key, 10);
    const ahead = board?.entries?.[rank - 2];
    if (board?.status !== 'online' || key !== this.trackKey(modeId) || !ahead || ahead.isMe || !ahead.hasGhost || this.game.state !== 'finished') return;
    const timed = ahead.time != null;
    const gap = timed ? result.time - ahead.time : ahead.score - result.score;
    if (!Number.isFinite(gap) || gap <= 0) return;
    this.ahead = { key, row: ahead };
    this.hud.offerGhostAhead?.({ modeId, playerId: ahead.playerId, name: ahead.name, rank: rank - 1, gap, timed });
  }

  leaveRun() {
    this.duel = null;
    const summary = this.career.run ? this.career.abandonRun() : null;
    this.recorder.discard();
    if (summary?.trialEnded || this.career.clearTrialCar()) {
      this.applyLook(this.game.car);
      this.syncNetProfile();
    }
    this.hideGhost();
    this.flushEvents();
    this.refreshAll();
  }

  hideGhost() {
    this.ghost = null;
    this.ghostSplitTable = null;
    this.ghostDelta = null;
    this.ghostCar?.setVisible(false);
    this.hud.setGhost(null);
  }

  dispose() {
    clearInterval(this.onlineTimer);
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function' && this._onVisibilityChange) {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    this.ghostCar?.dispose();
    this.ghostCar = null;
  }
}

function formatGhostDetail(data) {
  if (modeOfTrack(data.modeId) === 'drift') return `${Math.round(data.score).toLocaleString('en-US')} pts`;
  const minutes = Math.floor(data.time / 60);
  return `${minutes}:${(data.time - minutes * 60).toFixed(2).padStart(5, '0')}`;
}
