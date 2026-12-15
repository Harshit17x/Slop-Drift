const IS_CRAZY_BUILD = typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__;

// Standalone web has no SDK. A portal whose SDK is still loading never grants free rewards.
export function rewardAccess(platform, hosted = IS_CRAZY_BUILD) {
  if (!platform?.initialized) return hosted ? 'unavailable' : 'free';
  return platform.rewardedAvailable && typeof platform.requestRewardedAd === 'function' ? 'ad' : 'unavailable';
}
