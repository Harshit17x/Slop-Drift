/**
 * CrazyGames SDK v3 Wrapper
 * Documentation: https://docs.crazygames.com/sdk/html5/v3/
 *
 * Handles game lifecycle events (loading, gameplay start/stop, happytime)
 * and advertisements (midgame and rewarded ads) with built-in cooldowns
 * and safe fallback for non-CrazyGames environments (local, Vercel, etc.).
 */
import { track } from '../net/telemetry.js';

/**
 * Ads switch (vite.config.js, CG_ADS=1). Off for the Basic Launch upload, where CrazyGames disables ads and
 * rejects ad buttons that do nothing: no rewarded offers, no midgame breaks, no banners. On for Full Launch.
 */
export const ADS_ENABLED = typeof __CG_ADS__ === 'undefined' ? true : Boolean(__CG_ADS__);

/**
 * Open (is-live) or collapse a banner container. A collapsed slot has no size, frame or tint (hud.css), so a
 * banner that never renders (no fill, ad blocker, SDK error, standalone build) leaves nothing on screen.
 * id null: every slot.
 */
function setBannerSlot(id, live) {
  if (typeof document === 'undefined') return;
  const slots = id ? [document.getElementById(id)] : document.querySelectorAll('.sdh-banner-slot');
  for (const slot of slots) slot?.classList.toggle('is-live', Boolean(live));
}

export class CrazyGamesPlatform {
  constructor() {
    this.sdk = null;
    this.initialized = false;
    this.environment = 'standalone';
    this.lastAdTime = 0;
    // CrazyGames recommends at least 3 minutes between midgame ads
    this.adCooldown = 180000;
    // Short grace period for first race onboarding before first interstitial break.
    this.sessionStart = Date.now();
    this.firstAdDelay = 150000;
    // Allow healthy session monetization cadence without hurting retry flow.
    this.maxMidgameAds = 8;
    this.midgameAdsShown = 0;
    // Set after a new record, medal or level-up: the very next interstitial is skipped (see suppressNextAd).
    this.skipNextAd = false;
    // Ad blocker found or ads disabled for this player: rewarded buttons hide instead of failing silently.
    this.adsBlocked = false;
    this.adActive = false;
    this._userAccountAvailable = null;
    this._muteListeners = new Set();
    this._authListeners = new Set();
    this._sdkAuthListener = null;
    this._settingsListener = null;
    this._loadingState = null; // 'start' | 'stop'
    this._gameplayState = null; // 'start' | 'stop'
    this._gameplayTimes = { start: -Infinity, stop: -Infinity };
    this._lastHappy = -Infinity;
    this._gameplayTimer = null;
    this._gameplaySent = null; // 'start' | 'stop'
  }

  /**
   * Initializes the CrazyGames SDK if present on window.
   */
  init() {
    // main.js starts the SDK before the game is built (saves come from it); Game.init awaits the same start.
    this._initPromise ||= this._init();
    return this._initPromise;
  }

  async _init() {
    if (typeof window === 'undefined' || !window.CrazyGames?.SDK) {
      console.info('[CrazyGames] SDK script not detected; running in standalone mode.');
      return;
    }
    try {
      this.sdk = window.CrazyGames.SDK;
      await this.sdk.init();
      this.environment = this.sdk.environment || 'crazygames';
      if (this.environment === 'disabled') {
        this.initialized = false;
        this.adsBlocked = true;
        console.warn('[CrazyGames] SDK environment is disabled on this domain; running isolated.');
        return;
      }
      this.initialized = true;
      console.info('[CrazyGames] Initialized. Environment:', this.environment);
      // Detection is best effort (the docs say so); the game works either way, rewarded buttons just hide.
      Promise.resolve(this.sdk.ad?.hasAdblock?.()).then((blocked) => { if (blocked === true) { this.adsBlocked = true; this.onAdblock?.(); } }).catch(() => {});

      // SDK v3 exposes user.isUserAccountAvailable() asynchronously (fallback to boolean for test mocks).
      const accountCheck = this.sdk.user?.isUserAccountAvailable;
      if (typeof accountCheck === 'function') {
        try {
          this._userAccountAvailable = Boolean(await accountCheck.call(this.sdk.user));
        } catch {
          this._userAccountAvailable = false;
        }
      } else {
        this._userAccountAvailable = accountCheck !== undefined ? Boolean(accountCheck) : false;
      }

      // Flush deferred lifecycle events if init completed after startup/menu calls.
      if (this._loadingState === 'start') {
        try { this.sdk.game?.loadingStart?.(); } catch {}
      } else if (this._loadingState === 'stop') {
        try { this.sdk.game?.loadingStart?.(); } catch {}
        try { this.sdk.game?.loadingStop?.(); } catch {}
      }
      if (this._gameplayState === 'start') {
        this.flushGameplay();
      }

      // Enforce CrazyGames SDK v3 muteAudio setting and subscribe to live toggles.
      const notifyMute = (muted) => {
        const flag = Boolean(muted);
        for (const cb of this._muteListeners) {
          try { cb(flag); } catch {}
        }
      };
      if (this.sdk.game?.settings && 'muteAudio' in this.sdk.game.settings) {
        notifyMute(this.sdk.game.settings.muteAudio);
      }
      if (typeof this.sdk.game?.addSettingsChangeListener === 'function') {
        this._settingsListener = (settings) => {
          if (settings && 'muteAudio' in settings) notifyMute(settings.muteAudio);
        };
        this.sdk.game.addSettingsChangeListener(this._settingsListener);
      } else if (typeof this.sdk.audio?.addMuteListener === 'function') {
        this.sdk.audio.addMuteListener(notifyMute);
      }
      this._attachSdkAuthListener();
    } catch (err) {
      console.warn('[CrazyGames] SDK init error:', err);
    }
  }

  /** Tell CrazyGames loading has started */
  loadingStart() {
    if (this._loadingState === 'start' || this._loadingState === 'stop') return;
    this._loadingState = 'start';
    if (!this.initialized) return;
    try {
      this.sdk?.game?.loadingStart();
    } catch {}
  }

  /** Tell CrazyGames loading has finished and the game is interactive */
  loadingStop() {
    if (this._loadingState === 'stop') return;
    const hadStart = this._loadingState === 'start';
    this._loadingState = 'stop';
    if (!this.initialized) return;
    try {
      if (!hadStart) this.sdk?.game?.loadingStart?.();
      this.sdk?.game?.loadingStop();
    } catch {}
  }

  /** Call when player enters active driving / gameplay */
  gameplayStart() {
    if (this._gameplayState === 'start') return;
    this._gameplayState = 'start';
    this.flushGameplay();
  }

  /** Call when player leaves gameplay (pause, menu, crash, or race finish) */
  gameplayStop() {
    if (this._gameplayState !== 'start') return;
    this._gameplayState = 'stop';
    this.flushGameplay();
  }

  // Coalesce rapid menu changes. The SDK throttles repeat calls to each endpoint.
  flushGameplay() {
    clearTimeout(this._gameplayTimer);
    const state = this._gameplayState;
    if (!this.initialized || state === this._gameplaySent || (state === 'stop' && !this._gameplaySent)) return;
    const now = performance.now(), delay = 1050 - (now - this._gameplayTimes[state]);
    if (delay > 0) {
      this._gameplayTimer = setTimeout(() => this.flushGameplay(), delay);
      return;
    }
    try {
      if (state === 'start') this.sdk.game?.gameplayStart?.();
      else this.sdk.game?.gameplayStop?.();
      this._gameplaySent = state;
      this._gameplayTimes[state] = now;
    } catch {}
  }

  dispose() {
    clearTimeout(this._gameplayTimer);
    clearTimeout(this.bannerTimer);
    if (this._settingsListener) this.sdk?.game?.removeSettingsChangeListener?.(this._settingsListener);
    if (this._sdkAuthListener) {
      try { this.sdk?.user?.removeAuthListener?.(this._sdkAuthListener); } catch {}
      this._sdkAuthListener = null;
    }
    this._muteListeners.clear();
    this._authListeners.clear();
  }

  /** Call on milestone / celebratory moments (new record, gold medal, achievement) */
  happytime() {
    const now = performance.now();
    if (!this.initialized || now - this._lastHappy < 1050) return;
    this._lastHappy = now;
    try {
      this.sdk?.game?.happytime();
    } catch {}
  }

  /**
   * Listen for CrazyGames site-wide mute/unmute toggles from the player.
   * Also invokes immediately if SDK settings already specify muteAudio.
   * @param {(muted: boolean) => void} callback
   */
  addMuteListener(callback) {
    if (typeof callback !== 'function') return;
    this._muteListeners.add(callback);
    if (this.initialized && this.sdk?.game?.settings && 'muteAudio' in this.sdk.game.settings) {
      try { callback(Boolean(this.sdk.game.settings.muteAudio)); } catch {}
    }
  }

  /**
   * The SDK's data module (saves follow the player's CrazyGames account) when it is available, else null.
   * Only a synchronous getItem/setItem pair is accepted; anything else leaves progress in localStorage.
   */
  get dataStorage() {
    const data = this.initialized ? this.sdk?.data : null;
    return data && typeof data.getItem === 'function' && typeof data.setItem === 'function' ? data : null;
  }

  /** Rewarded ads can be offered: on CrazyGames, with no ad blocker seen and ads not disabled. */
  get rewardedAvailable() {
    return ADS_ENABLED && this.initialized && this.environment !== 'disabled' && !this.adsBlocked && typeof this.sdk?.ad?.requestAd === 'function';
  }

  /** Whether CrazyGames ads are enabled in this build (false for Basic Launch). */
  get adsEnabled() {
    return ADS_ENABLED;
  }

  /** Whether CrazyGames user accounts are available in this session. */
  get userAvailable() {
    if (!this.initialized || this.environment === 'disabled') return false;
    if (this._userAccountAvailable !== null) return Boolean(this._userAccountAvailable);
    const flag = this.sdk?.user?.isUserAccountAvailable;
    return typeof flag === 'function' ? false : Boolean(flag);
  }

  /** Whether CrazyGames launched the game in instant multiplayer mode. */
  get isInstantMultiplayer() {
    return Boolean(this.initialized && this.environment !== 'disabled' && this.sdk?.game?.isInstantMultiplayer);
  }

  _normalizeUser(user) {
    if (!user || typeof user !== 'object') return null;
    const username = typeof user.username === 'string' && user.username ? user.username : null;
    const profilePictureUrl = typeof user.profilePictureUrl === 'string' && user.profilePictureUrl ? user.profilePictureUrl : null;
    if (!username && !profilePictureUrl) return null;
    return { username, profilePictureUrl };
  }

  _attachSdkAuthListener() {
    if (this._sdkAuthListener || !this.userAvailable || typeof this.sdk?.user?.addAuthListener !== 'function') return;
    if (this._authListeners.size === 0) return;
    this._sdkAuthListener = (user) => {
      const normalized = this._normalizeUser(user);
      for (const cb of this._authListeners) {
        try { cb(normalized); } catch {}
      }
    };
    try {
      this.sdk.user.addAuthListener(this._sdkAuthListener);
    } catch {
      this._sdkAuthListener = null;
    }
  }

  /** Subscribe to CrazyGames mid-session login events. */
  addAuthListener(callback) {
    if (typeof callback !== 'function') return;
    this._authListeners.add(callback);
    this._attachSdkAuthListener();
  }

  /** Fetch logged-in CrazyGames account details (`username`, `profilePictureUrl`), or null if guest. */
  /** The account, null for a guest, or undefined when the lookup failed (don't treat that as a logout). */
  async getUserDetails() {
    if (!this.userAvailable) return null;
    try {
      const user = await this.sdk.user.getUser();
      return this._normalizeUser(user);
    } catch {
      return undefined;
    }
  }

  /**
   * The logged-in CrazyGames username, or null (logged out, no account system, or an error).
   * CrazyGames names are 6-20 letters, digits, '.' and '_'.
   */
  async username() {
    return (await this.getUserDetails())?.username ?? null;
  }

  /** Prompt guest users to sign in or register on CrazyGames. Returns user details or null if cancelled/unavailable. */
  async showAuthPrompt() {
    if (!this.userAvailable || typeof this.sdk?.user?.showAuthPrompt !== 'function') return null;
    try {
      const user = await this.sdk.user.showAuthPrompt();
      const normalized = this._normalizeUser(user);
      if (normalized) {
        for (const cb of this._authListeners) {
          try { cb(normalized); } catch {}
        }
      }
      return normalized;
    } catch (err) {
      track('cg_auth_prompt', { outcome: String(err?.code || err || 'cancelled').slice(0, 40) });
      return null;
    }
  }

  /**
   * Show a responsive banner in the element with this id (menus only; never during a race or on results).
   * CrazyGames allows one refresh per container every 20 s: a quick re-show waits out the rest of it.
   */
  showBanner(id) {
    if (this.bannerWanted && this.bannerWanted !== id) {
      this.hideBanner(this.bannerWanted);
    }
    this.bannerWanted = id;
    if (!ADS_ENABLED || !this.initialized || this.environment === 'disabled' || this.adActive || typeof this.sdk?.banner?.requestResponsiveBanner !== 'function') return;
    const wait = (this.bannerAt || -Infinity) + 20000 - Date.now();
    clearTimeout(this.bannerTimer);
    if (wait > 0) {
      this.bannerTimer = setTimeout(() => { if (this.bannerWanted === id) this.showBanner(id); }, wait);
      return;
    }
    this.bannerAt = Date.now();
    // The slot is collapsed and unstyled until now (hud.css): open it so the SDK sees a visible container of the
    // right size, and close it again if no banner comes, so an empty slot never shows an outline or a gap.
    setBannerSlot(id, true);
    Promise.resolve(this.sdk.banner.requestResponsiveBanner(id)).then(() => {
      if (this.bannerWanted !== id) setBannerSlot(id, false);
    }, (error) => {
      setBannerSlot(id, false);
      track('ad_error', { type: 'banner', code: String(error?.code || error).slice(0, 60) });
    });
    track('ad_request', { type: 'banner' });
  }

  hideBanner(id) {
    if (this.bannerWanted === id) this.bannerWanted = null;
    clearTimeout(this.bannerTimer);
    setBannerSlot(id, false);
    if (!this.initialized) return;
    try { this.sdk?.banner?.clearBanner?.(id); } catch { /* already gone */ }
  }

  /** Clear all active CrazyGames banners (e.g. before playing midgame or rewarded ads). */
  clearAllBanners() {
    this.bannerWanted = null;
    clearTimeout(this.bannerTimer);
    setBannerSlot(null, false);
    if (!this.initialized) return;
    try { this.sdk?.banner?.clearAllBanners?.(); } catch { /* ignore */ }
  }

  /** A celebration moment (record, medal, level-up): don't follow it with an interstitial. */
  suppressNextAd() {
    this.skipNextAd = true;
  }

  /** Read an invite query parameter via SDK when running inside CrazyGames. */
  getInviteParam(key) {
    if (!this.initialized) return null;
    try {
      return this.sdk?.game?.getInviteParam?.(key) ?? null;
    } catch {
      return null;
    }
  }

  /** Generate a shareable CrazyGames multiplayer invite URL when supported by environment. */
  async inviteLink(params = {}) {
    if (!this.initialized || this.sdk?.environment !== 'crazygames' || typeof this.sdk?.game?.inviteLink !== 'function') {
      return null;
    }
    try {
      return await this.sdk.game.inviteLink(params);
    } catch {
      return null;
    }
  }

  /**
   * Requests a midgame (interstitial) ad.
   * Ensures game audio is silenced and game state paused during ad.
   *
   * @param {Object} options
   * @param {() => void} [options.onBeforeRequest] Triggered right before dispatching to the SDK
   * @param {() => void} [options.onStart] Triggered when the ad begins (pause audio & game)
   * @param {() => void} [options.onFinish] Triggered when the ad ends or errors (resume audio & game)
   */
  async requestMidgameAd({ onBeforeRequest, onStart, onFinish } = {}) {
    const now = Date.now();
    // Enforce cooldown and verify initialization
    if (!ADS_ENABLED || !this.initialized || this.environment === 'disabled' || !this.sdk?.ad?.requestAd) {
      onFinish?.();
      return;
    }

    // A suppression applies to this break only, even when cooldown would have skipped it anyway.
    const skip = this.skipNextAd;
    this.skipNextAd = false;
    if (now - this.lastAdTime < this.adCooldown || now - this.sessionStart < this.firstAdDelay) {
      onFinish?.();
      return;
    }
    if (skip || this.midgameAdsShown >= this.maxMidgameAds) {
      onFinish?.();
      return;
    }

    await this._runAdRequest('midgame', {
      onBeforeRequest,
      onStart: () => {
        this.midgameAdsShown += 1;
        onStart?.();
      },
      onFinish: (played) => {
        // Only a played ad starts the cooldown; an error or no-fill must not cost the next break.
        if (played) this.lastAdTime = Date.now();
        onFinish?.();
      },
    });
  }

  /**
   * Requests a rewarded ad (e.g. for bonus reward, nitro, or cosmetic unlock).
   *
   * @param {Object} options
   * @param {() => void} [options.onBeforeRequest] Triggered right before dispatching to the SDK
   * @param {() => void} [options.onStart]
   * @param {() => void} [options.onReward] Triggered only if player watched the ad
   * @param {() => void} [options.onFinish] Triggered when ad closes (whether rewarded or not)
   * @param {(code: string) => void} [options.onUnavailable] No ad could play (ad blocker, unfilled, cooldown...)
   */
  async requestRewardedAd({ onBeforeRequest, onStart, onReward, onFinish, onUnavailable } = {}) {
    if (!this.rewardedAvailable) {
      onUnavailable?.('unavailable');
      onFinish?.();
      return;
    }

    await this._runAdRequest('rewarded', {
      onBeforeRequest,
      onStart,
      onReward,
      onFinish: (played) => {
        if (played) this.lastAdTime = Date.now();
        onFinish?.();
      },
      onError: (code) => {
        if (code === 'adblock' || code === 'adsDisabled') this.adsBlocked = true;
        onUnavailable?.(code);
      },
    });
  }

  /**
   * Internal unified ad runner that locks UI, clears banners, and resolves once on finish or error.
   */
  async _runAdRequest(type, { onBeforeRequest, onStart, onReward, onFinish, onError } = {}) {
    if (this.adActive) {
      onError?.('busy');
      onFinish?.();
      return;
    }
    this.adActive = true;
    this.clearAllBanners?.();
    onBeforeRequest?.();

    let handled = false;
    const finishOnce = (played = false) => {
      if (handled) return;
      handled = true;
      this.adActive = false;
      onFinish?.(played);
    };

    try {
      track('ad_request', { type });
      await this.sdk.ad.requestAd(type, {
        adStarted: () => {
          if (handled) return;
          track('ad_start', { type });
          onStart?.();
        },
        adFinished: () => {
          if (handled) return;
          track('ad_finish', { type });
          try {
            onReward?.();
          } finally {
            finishOnce(true);
          }
        },
        adError: (error) => {
          if (handled) return;
          const code = String(error?.code || error || 'other');
          console.warn(`[CrazyGames] ${type} ad error:`, error);
          track('ad_error', { type, code: code.slice(0, 60) });
          onError?.(error?.code || 'other');
          finishOnce(false);
        },
      });
    } catch (err) {
      if (handled) return;
      console.warn(`[CrazyGames] ${type} ad request rejected:`, err);
      track('ad_error', { type, code: 'rejected' });
      onError?.('rejected');
      finishOnce(false);
    }
  }
}
