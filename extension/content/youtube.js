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
  //    If a filter-list rule already watches the property, we keep its
  //    getter/setter and clean the data before handing it on.
  for (const name of ['ytInitialPlayerResponse', 'ytInitialData']) {
    let value;
    const old = Object.getOwnPropertyDescriptor(window, name);
    try {
      if (old && old.get && old.set && old.configurable) {
        Object.defineProperty(window, name, {
          configurable: true,
          get: old.get,
          set(v) { old.set.call(this, stripAds(v)); }
        });
      } else {
        Object.defineProperty(window, name, {
          configurable: true,
          get: () => value,
          set: (v) => { value = stripAds(v); }
        });
      }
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

  // 5. Server-stitched ads ("SSAP"): YouTube sews the ad into the video stream
  //    itself, so there is no ad data to remove. The player announces each
  //    piece of the stream (ad or video) as an object { namespace: 'ssap',
  //    id, start, end } (milliseconds) that it adds to a list with push().
  //    We note these pieces to know where the real video starts.
  let ssapPieces = [];
  let ssapUrl = location.href;
  const origPush = Array.prototype.push;
  Array.prototype.push = wrap(Array.prototype.push, (orig, thisArg, args) => {
    const item = args[0];
    if (item && typeof item === 'object' && item !== window && item.namespace === 'ssap' &&
        typeof item.start === 'number' && item.end && item.id) {
      if (ssapUrl !== location.href) { ssapPieces = []; ssapUrl = location.href; }
      if (item.start === 0 && !ssapPieces.some(p => p.id === item.id)) ssapPieces = []; // new video
      if (!ssapPieces.some(p => p.id === item.id)) Reflect.apply(origPush, ssapPieces, [item]);
    }
    return Reflect.apply(orig, thisArg, args);
  });

  // Jumps over a stitched ad. Returns true if it did.
  function skipStitchedAd(video, adShowing) {
    if (ssapUrl !== location.href) { ssapPieces = []; ssapUrl = location.href; }
    if (!video || ssapPieces.length < 2 || !isFinite(video.duration)) return false;
    const now = video.currentTime * 1000;
    const last = ssapPieces[ssapPieces.length - 1];
    // Ads before the video: the last piece is the video and ends with the stream
    if (Math.round(video.duration) === Math.round(last.end / 1000) && now < last.start - 500) {
      video.currentTime = last.start / 1000;
      return true;
    }
    // Ad in the middle: jump to the end of the short piece that is playing
    if (adShowing) {
      const piece = ssapPieces.find(p => p.start <= now && now < p.end - 300 && p.end - p.start < 180000);
      if (piece) { video.currentTime = piece.end / 1000 + 0.05; return true; }
    }
    return false;
  }

  // 6. Fallback: skip ads that still play
  let mutedByUs = false;

  function skipAd() {
    removeEnforcementDialog();
    const player = document.querySelector('#movie_player');
    if (!player) return;
    const video = player.querySelector('video');
    const adShowing = player.classList.contains('ad-showing');

    if (skipStitchedAd(video, adShowing)) return;

    if (!adShowing) {
      // Ad is over: give the sound back
      if (mutedByUs && video) video.muted = false;
      mutedByUs = false;
      return;
    }

    if (video) {
      if (!video.muted) { video.muted = true; mutedByUs = true; }
      // A separate ad video is short. A long one is the real video with the
      // ad sewn in: jumping to its end would skip the whole video.
      if (isFinite(video.duration) && video.duration < 300 && !ssapPieces.length) video.currentTime = video.duration;
    }
    const skip = player.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern');
    if (skip) skip.click();
  }

  setInterval(skipAd, 300);
})();
