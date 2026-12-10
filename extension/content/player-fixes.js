// Fixes for common video players, on all sites (MAIN world, before the page's scripts).
//
// KVS player ("kt_player"), used by many video sites: its settings can contain a
// "popunder_url". On the first click on Play the player then opens the page again
// in a NEW tab and sends the current tab to that ad address. Here the setting is
// emptied right before the player starts, so there is no pop-under at all.

(() => {
  const AD_KEYS = ['popunder_url'];

  const clean = settings => {
    if (!settings || typeof settings !== 'object') return;
    for (const key of AD_KEYS) {
      if (key in settings) {
        try { settings[key] = ''; } catch { /* read-only: ignore */ }
      }
    }
  };

  // kt_player(id, swf, width, height, flashvars): clean the settings when it is called
  const wrap = () => {
    const fn = window.kt_player;
    if (typeof fn !== 'function' || fn.__separ) return;
    const wrapped = function (...args) {
      args.forEach(clean);
      return fn.apply(this, args);
    };
    wrapped.__separ = true;
    try { wrapped.prototype = fn.prototype; } catch { /* ignore */ }
    try { window.kt_player = wrapped; } catch { /* ignore */ }
  };

  // The player script is loaded by the page itself; the page calls kt_player() in
  // a later inline script. New nodes are checked while the page is being built
  // (cheap: only a type check), then the watcher stops.
  const observer = new MutationObserver(() => { wrap(); clean(window.flashvars); });
  observer.observe(document, { childList: true, subtree: true });
  const stop = () => { wrap(); clean(window.flashvars); observer.disconnect(); };
  document.addEventListener('DOMContentLoaded', stop, { once: true });
  window.addEventListener('load', wrap, { once: true }); // player script loaded late
})();

// Embedded players of other sites (a video frame inside a streaming page): a click
// on them opens an ad in a new tab. If that tab is refused or closed at once, their
// ad code notices and sends the player frame itself to the ad instead - the video is
// gone. The ad addresses have made-up names under throw-away endings that change
// all the time. So inside such a frame:
//  - a pop-up to such an address is not opened at all, the ad code gets a stand-in
//    that looks like an open window
//  - the frame cannot be sent to such an address, the video stays
// Only in frames of ANOTHER site than the page; frames of the big platforms
// (login, payment, shared posts) are left alone.
(() => {
  if (window === window.top) return;
  const TRUSTED = ['google.com', 'youtube.com', 'youtube-nocookie.com', 'facebook.com', 'instagram.com', 'twitter.com',
    'x.com', 'linkedin.com', 'reddit.com', 'tiktok.com', 'pinterest.com', 'vimeo.com', 'spotify.com', 'soundcloud.com',
    'disqus.com', 'paypal.com', 'stripe.com', 'klarna.com', 'apple.com', 'microsoft.com', 'live.com', 'github.com',
    'amazon.com', 'amazon.de', 'recaptcha.net', 'hcaptcha.com', 'cloudflare.com', 'telegram.org'];
  const CHEAP_ENDING = /\.(cfd|qpon|cyou|sbs|icu|top|xyz|click|buzz|rest|lat|bond|monster|quest|lol|pics|mom)$/i;
  // "a.b.example.co.uk" -> "example.co.uk"
  const site = host => {
    const p = String(host || '').toLowerCase().split('.');
    if (p.length <= 2) return p.join('.');
    const twoPart = p[p.length - 2].length <= 3 && p[p.length - 1].length === 2;
    return p.slice(twoPart ? -3 : -2).join('.');
  };
  const hostOf = (url, base) => { try { return new URL(url, base).hostname; } catch { return ''; } };

  // An empty helper frame has no address of its own: it counts as its parent's site
  const own = site(location.hostname || hostOf(window.origin));
  const origins = location.ancestorOrigins;
  const top = origins && origins.length ? site(hostOf(origins[origins.length - 1])) : '';
  if (!own || !top || own === top || TRUSTED.includes(own)) return;

  // Ad address: a third site under a throw-away ending
  const isAd = url => {
    const host = hostOf(url, location.href);
    const to = site(host);
    return !!host && to !== own && to !== top && CHEAP_ENDING.test(host);
  };

  // Stand-in for the window that was not opened: every call does nothing
  const standIn = () => {
    const nothing = new Proxy(function () {}, {
      get(target, key) {
        if (key === 'closed') return false;
        if (key === 'opener' || key === 'frameElement') return null;
        if (key === 'length') return 0;
        if (key === Symbol.toPrimitive) return () => '';
        if (key === 'toString' || key === 'valueOf') return () => '';
        if (key === 'then') return undefined;
        return nothing;
      },
      set() { return true; },
      apply() { return nothing; }
    });
    return nothing;
  };

  const realOpen = window.open;
  if (typeof realOpen === 'function') {
    const guarded = new Proxy(realOpen, {
      apply(target, thisArg, args) {
        if (isAd(String(args[0] == null ? '' : args[0]))) return standIn();
        return Reflect.apply(target, thisArg, args);
      }
    });
    try {
      Object.defineProperty(window, 'open', { configurable: true, enumerable: true, get: () => guarded, set() {} });
    } catch { try { window.open = guarded; } catch { /* ignore */ } }
  }

  // The frame itself is being sent to an ad address: stop that, the video stays
  try {
    window.navigation.addEventListener('navigate', event => {
      if (event.cancelable && event.navigationType !== 'traverse' && isAd(event.destination.url)) event.preventDefault();
    });
  } catch { /* browser without the Navigation API */ }
})();
