// YouTube ad filter. Runs in the page itself (world: MAIN) at document_start.
// YouTube delivers video ads from its own servers inside the player data,
// so domain rules cannot catch them. This script removes the ad entries
// from that data and skips any ad that still gets through.
// It is only registered while the ad blocker is switched on (see background.js).

(() => {
  // Video ads: keys in the player data
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams', 'enforcementMessageViewModel'];

  // Ads in the home page / search / sidebar: list entries of these types
  const AD_RENDERERS = ['adSlotRenderer', 'promotedSparklesWebRenderer', 'promotedVideoRenderer',
    'displayAdRenderer', 'searchPyvRenderer', 'bannerPromoRenderer', 'statementBannerRenderer',
    'brandVideoShelfRenderer', 'brandVideoSingletonRenderer',
    // The "Ad blockers are not allowed on YouTube" dialog is also sent as data
    'enforcementMessageViewModel'];

  function isAdEntry(item) {
    if (!item || typeof item !== 'object') return false;
    // Entry can be the ad itself or wrapped, e.g. richItemRenderer.content.adSlotRenderer
    const inner = item.richItemRenderer?.content || item.richSectionRenderer?.content || item;
    return AD_RENDERERS.some(key => key in inner || key in item);
  }

  // Walks through the whole data and removes ad entries from every list.
  function prune(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 60) return;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (isAdEntry(node[i])) node.splice(i, 1);
        else prune(node[i], depth + 1);
      }
      return;
    }
    for (const key of AD_KEYS) {
      if (key in node) delete node[key];
    }
    for (const key in node) {
      const value = node[key];
      // e.g. masthead: { adSlotRenderer: ... } -> remove the whole masthead entry
      if (value && typeof value === 'object' && !Array.isArray(value) && isAdEntry(value)) delete node[key];
      else prune(value, depth + 1);
    }
  }

  function stripAds(obj) {
    try { prune(obj); } catch (e) { /* never break YouTube */ }
    return obj;
  }

  const looksLikeAdData = text =>
    typeof text === 'string' &&
    /adPlacements|adSlots|playerAds|adSlotRenderer|promoted|displayAdRenderer|searchPyvRenderer|bannerPromoRenderer|statementBannerRenderer|brandVideo|enforcementMessage/.test(text);

  // Replaces a built-in function so that it still looks built-in to the page
  // (a Proxy keeps the original name and "[native code]" text).
  const wrap = (target, handler) => new Proxy(target, { apply: handler });

  // 1. Data embedded in the page: player data and page content (home page feed)
  for (const name of ['ytInitialPlayerResponse', 'ytInitialData']) {
    let value;
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => value,
        set: (v) => { value = stripAds(v); }
      });
    } catch (e) { /* property already defined */ }
  }

  // 2. Data parsed from text (only checked when it contains ad markers)
  JSON.parse = wrap(JSON.parse, (orig, thisArg, args) => {
    const result = Reflect.apply(orig, thisArg, args);
    return looksLikeAdData(args[0]) ? stripAds(result) : result;
  });

  // 3. Data loaded via fetch (scrolling, navigation inside YouTube)
  Response.prototype.json = wrap(Response.prototype.json, (orig, thisArg, args) =>
    Reflect.apply(orig, thisArg, args).then(stripAds));

  // 4. If the "ad blockers are not allowed" dialog still appears: remove it
  //    and continue the video it paused.
  function removeEnforcementDialog() {
    const msg = document.querySelector('ytd-enforcement-message-view-model');
    if (!msg) return;
    (msg.closest('tp-yt-paper-dialog') || msg).remove();
    document.querySelectorAll('tp-yt-iron-overlay-backdrop').forEach(b => b.remove());
    document.body.style.removeProperty('overflow');
    const video = document.querySelector('#movie_player video');
    if (video && video.paused && video.currentTime > 0) video.play().catch(() => {});
  }

  // 5. Fallback: skip ads that still play
  let mutedByUs = false;

  function skipAd() {
    removeEnforcementDialog();
    const player = document.querySelector('#movie_player');
    if (!player) return;
    const video = player.querySelector('video');

    if (!player.classList.contains('ad-showing')) {
      // Ad is over: give the sound back
      if (mutedByUs && video) video.muted = false;
      mutedByUs = false;
      return;
    }

    if (video) {
      if (!video.muted) { video.muted = true; mutedByUs = true; }
      if (isFinite(video.duration)) video.currentTime = video.duration;
    }
    const skip = player.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern');
    if (skip) skip.click();
  }

  setInterval(skipAd, 300);
})();
