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
