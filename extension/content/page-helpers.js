// Page helpers, run on every site (all frames) while the ad blocker is on:
//  1. cookie banners: click "reject" / "only necessary" instead of only hiding the banner
//  2. video ads in common players (JW Player, Video.js/IMA, ad iframes): mute + fast-forward, click "skip"
//  3. "please disable your ad blocker" walls: remove them and make the page scrollable again
// Which helpers are on is read from the settings (popup/settings page).

(async () => {
  if (window.__sabHelpers) return;
  window.__sabHelpers = true;

  let settings;
  try {
    settings = await chrome.storage.local.get({ cookieReject: true, videoAdSkip: true, antiAdblock: true });
  } catch { return; }

  const host = location.hostname;
  const isTop = window === window.top;
  const visible = el => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const textOf = el => (el.innerText || el.textContent || el.getAttribute('aria-label') || el.value || '').replace(/\s+/g, ' ').trim();

  // Runs fn now and on page changes - at most once per second and only when the
  // browser is idle, so busy pages (video sites) are not slowed down.
  // Attribute changes only count for likely banners/overlays, not for every element.
  const RELEVANT = /modal|overlay|popup|dialog|adblock|consent|cookie|gdpr|banner|notice|wall/i;
  const idle = window.requestIdleCallback || (cb => setTimeout(cb, 50));
  function watch(fn, ms) {
    let timer = null;
    const run = () => idle(() => { timer = null; try { fn(); } catch { /* never break the page */ } }, { timeout: 1500 });
    run();
    const obs = new MutationObserver(records => {
      if (timer) return;
      const relevant = records.some(r => r.type === 'childList'
        ? r.addedNodes.length > 0
        : r.target.parentElement === document.body || RELEVANT.test((r.target.id || '') + ' ' + (typeof r.target.className === 'string' ? r.target.className : '')));
      if (relevant) timer = setTimeout(run, 1000);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    if (ms) setTimeout(() => obs.disconnect(), ms);
    return obs;
  }

  // ---------- 1. cookie banners ----------
  if (settings.cookieReject) {
    // Known consent tools and their "reject" buttons
    const KNOWN = [
      '#onetrust-reject-all-handler',
      '#CybotCookiebotDialogBodyButtonDecline',
      '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll',
      '#didomi-notice-disagree-button',
      '.didomi-continue-without-agreeing',
      '.qc-cmp2-summary-buttons button[mode="secondary"]',
      '.cky-btn-reject',
      '.cmplz-btn.cmplz-deny',
      '#cmpbntnotxt', '.cmpboxbtnno',
      '.iubenda-cs-reject-btn',
      '.osano-cm-denyAll',
      '.cm-btn-decline', '.cn-decline',
      '#truste-consent-required',
      '.sp_choice_type_REJECT_ALL',
      '.fc-cta-do-not-consent',
      '#tarteaucitronAllDenied2',
      'a._brlbs-refuse-btn', '[data-cookie-refuse]', '._brlbs-btn-accept-only-essential',
      '.cc-deny', '.cc-btn.cc-deny',
      '[data-testid="uc-deny-all-button"]',
      '#gdpr-reject-all', '.gdpr-reject-all',
      'button[data-cookiefirst-action="reject"]',
      '.moove-gdpr-infobar-reject-btn',
      '#CookieBoxSaveButton[data-essential]',
      // Google ("Bevor Sie zu Google weitergehen") and YouTube consent pages
      'button#W0wltc',
      'form[action*="consent.youtube.com"] button[aria-label*="ablehnen" i]',
      'form[action*="consent.youtube.com"] button[aria-label*="reject" i]',
      'form[action*="consent.google"] button[aria-label*="ablehnen" i]',
      'form[action*="consent.google"] button[aria-label*="reject" i]'
    ];
    // Button texts that mean "reject" / "only necessary" (German, English, French, Spanish, Persian)
    const REJECT = new RegExp('^(' + [
      '(alle\\s+)?(cookies\\s+)?ablehnen', 'ablehnen\\s+und\\s+(schließen|fortfahren)',
      'nur\\s+(technisch\\s+)?(notwendige|essenzielle|essentielle|erforderliche|funktionale)(\\s+cookies)?(\\s+(akzeptieren|zulassen|erlauben|verwenden|nutzen))?',
      '(weiter|fortfahren)\\s+ohne\\s+(zustimmung|einwilligung|akzeptieren)',
      '(alle\\s+)?(unwesentlichen?|nicht\\s+(notwendigen?|erforderlichen?|essenziellen?)|optionalen?|zusätzlichen?|weiteren?)\\s+cookies\\s+ablehnen',
      '(reject|decline|refuse)\\s+(all\\s+)?(non-?essential|optional|unnecessary|additional)\\s+cookies',
      'reject(\\s+all)?(\\s+cookies)?', 'decline(\\s+all)?(\\s+cookies)?', 'deny(\\s+all)?', 'refuse(\\s+all)?',
      '(use\\s+|accept\\s+|allow\\s+)?(only\\s+)?(strictly\\s+)?(necessary|essential)(\\s+cookies)?(\\s+only)?',
      'continue\\s+without\\s+(accepting|agreeing|consent)', 'i\\s+do\\s+not\\s+accept',
      'tout\\s+refuser', 'refuser(\\s+tout)?', 'continuer\\s+sans\\s+accepter',
      'rechazar(\\s+todo|\\s+todas)?', 'denegar',
      'رد(\\s+کردن)?(\\s+همه)?', 'نپذیرفتن', 'فقط\\s+ضروری'
    ].join('|') + ')$', 'i');
    const CONTAINER = /cookie|consent|gdpr|privacy|datenschutz|cmp|notice|banner/i;
    // The other button of a consent window ("accept all", "agree", ...)
    const ACCEPT = /^(alle\s+)?(cookies\s+)?(akzeptieren|annehmen|zustimmen|erlauben|zulassen)|^(ich\s+)?(stimme\s+zu|bin\s+einverstanden)|^einverstanden|^(accept|agree|allow|i\s+agree|got\s+it|ok)|^(tout\s+)?accepter|^aceptar|^پذیرفتن|^قبول/i;
    const DIALOG = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog, form[action*="consent"]';
    // Big consent windows often use made-up class names (Google: "KxvlWc"): there
    // a window/dialog with a "reject" AND an "accept" button counts as consent window
    const hasAccept = (box, b) => {
      for (const other of box.querySelectorAll('button, a, [role="button"], input[type="submit"]')) {
        if (other === b) continue;
        const t = (other.textContent || other.getAttribute('aria-label') || other.value || '').replace(/\s+/g, ' ').trim();
        if (t && t.length <= 60 && ACCEPT.test(t)) return true;
      }
      return false;
    };
    const COOKIE_TEXT = /cookie|datenschutz|privacy|einwilligung|consent|tracking|privatsphäre|کوکی/i;
    const looksLikeConsentDialog = b => {
      const dlg = b.closest(DIALOG);
      if (dlg && hasAccept(dlg, b)) return true;
      // Banners without a dialog role (e.g. x.com: a bar with made-up class names):
      // the nearest box around the button that also has an "accept" button, and
      // whose text talks about cookies / privacy
      let n = b.parentElement;
      for (let i = 0; n && n !== document.body && i < 8; i++, n = n.parentElement) {
        if (!hasAccept(n, b)) continue;
        const text = (n.innerText || n.textContent || '').slice(0, 3001);
        return text.length <= 3000 && COOKIE_TEXT.test(text);
      }
      return false;
    };
    let clicked = false;

    // Note: the banner may already be hidden by the cookie filter list, so
    // visibility is not required here - clicking "reject" still tells the
    // site the choice and stops the banner from coming back.
    const findIn = root => {
      for (const sel of KNOWN) {
        const b = root.querySelector(sel);
        if (b && b.isConnected) return b;
      }
      // Generic: a "reject" button inside something that looks like a consent banner
      for (const b of root.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')) {
        const text = (b.textContent || b.getAttribute('aria-label') || b.value || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 60 || !REJECT.test(text)) continue;
        let n = b, ctx = false;
        for (let i = 0; n && i < 10; i++, n = n.parentElement || n.getRootNode()?.host) {
          if (CONTAINER.test((n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '') + ' ' + (n.getAttribute?.('aria-label') || ''))) { ctx = true; break; }
        }
        if (ctx || looksLikeConsentDialog(b) || (!isTop && visible(b))) return b; // inside a consent iframe a visible button counts
      }
      return null;
    };

    const tryReject = () => {
      if (clicked) return;
      const roots = [document];
      // Consent windows inside a shadow DOM (Usercentrics, consentmanager "#cmpwrapper", ...)
      for (const h of document.querySelectorAll('#usercentrics-root, #usercentrics-cmp-ui, [id*="consent"], [id*="cmp"], [id*="cookie"], [class*="consent"], [class*="cookie"], [id*="privacy"], [id*="gdpr"]')) {
        if (h.shadowRoot) roots.push(h.shadowRoot);
      }
      for (const h of document.body ? document.body.children : []) {
        if (h.shadowRoot && !roots.includes(h.shadowRoot) && /cmp|consent|cookie|privacy|gdpr/i.test(h.tagName + ' ' + h.id)) roots.push(h.shadowRoot);
      }
      for (const root of roots) {
        const b = findIn(root);
        if (b) { clicked = true; b.click(); return; }
      }
    };
    watch(tryReject, 20000);

    // Sourcepoint "accept or pay" windows (many German news sites): they often
    // have no reject button at all. Like uBlock/AdGuard: hide the window and
    // make the page scrollable again. Nothing is accepted.
    if (isTop) {
      const style = document.createElement('style');
      style.textContent =
        'div[id^="sp_message_container_"]{display:none!important}' +
        'html.sp-message-open,html.sp-message-open body{overflow:auto!important;position:static!important;height:auto!important}';
      (document.head || document.documentElement).appendChild(style);
    }
  }

  // ---------- 2. video ads ----------
  if (settings.videoAdSkip && !/(^|\.)youtube\.com$/.test(host)) {
    const AD_FRAME = /(^|\.)(imasdk\.googleapis\.com|doubleclick\.net|googlesyndication\.com|innovid\.com|springserve\.com|spotxchange\.com|spotx\.tv|teads\.tv|aniview\.com|connatix\.com|primis\.tech|vidoomy\.com|fwmrm\.net|freewheel\.tv|adnxs\.com|smartadserver\.com|vliplatform\.com|ex\.co|adsrvr\.org|undertone\.com|unrulymedia\.com|jwpltx\.com)$/;
    const inAdFrame = AD_FRAME.test(host);
    const AD_STATE = '.vjs-ad-playing, .vjs-ad-loading, .jw-flag-ads, .ima-ad-container, .fp-ad-container, .fp-is-ad, ' +
                     '[class*="ad-playing"], [class*="ad-showing"], [class*="ads-playing"], .bmpui-ui-ads-status, .plyr--ad';
    const SKIP = '.jw-skip:not(.jw-skip-disabled), .videoAdUiSkipButton, [class*="skip-ad"]:not([disabled]), ' +
                 '[class*="ad-skip"]:not([disabled]), [class*="skipAd"], [class*="SkipAd"], button[aria-label*="Skip"], button[aria-label*="überspringen"]';
    const changed = new Map(); // video -> original { muted, rate }

    const speed = v => {
      if (!changed.has(v)) changed.set(v, { muted: v.muted, rate: v.playbackRate });
      v.muted = true;
      try { v.playbackRate = 16; } catch { v.playbackRate = 4; }
    };

    const videos = document.getElementsByTagName('video'); // live list, cheap to check
    const check = () => {
      if (!videos.length && !changed.size) return; // no video on the page: nothing to do
      const adVideos = new Set();
      if (inAdFrame) document.querySelectorAll('video').forEach(v => adVideos.add(v));
      for (const c of document.querySelectorAll(AD_STATE)) {
        c.querySelectorAll('video').forEach(v => adVideos.add(v));
        // JW Player / contrib-ads: the main video element plays the ad itself
        const player = c.closest('.jwplayer, .video-js, .plyr, .fp-player') || c;
        if (c.matches('.jw-flag-ads, .vjs-ad-playing, .plyr--ad, .fp-is-ad')) player.querySelectorAll('video').forEach(v => adVideos.add(v));
      }
      adVideos.forEach(v => { if (!v.paused || v.autoplay) speed(v); });
      // Ad finished: give sound and speed back
      for (const [v, orig] of changed) {
        if (!adVideos.has(v)) { v.muted = orig.muted; v.playbackRate = orig.rate; changed.delete(v); }
      }
      if (adVideos.size || inAdFrame) {
        for (const b of document.querySelectorAll(SKIP)) if (visible(b)) b.click();
      }
    };
    setInterval(check, 700);
  }

  // ---------- 3. "disable your ad blocker" walls ----------
  if (settings.antiAdblock) { // also inside embedded video players (iframes)
    const MENTIONS = /ad\s?-?block(er|ing)?|werbe\s?-?blocker|werbeblock|adblock|ublock|bloqueur\s+de\s+pub|bloqueador\s+de\s+anuncios|مسدود\s*کننده\s*تبلیغ/i;
    const ASKS = /deaktivier|ausschalt|abschalt|pausier|whitelist|allowlist|erlaub|freigeb|disable|turn\s+off|pause|support\s+us|unterstütz|désactiv|desactiv|غیرفعال/i;
    let removed = 0;

    const coversScreen = el => {
      const r = el.getBoundingClientRect();
      return r.width >= innerWidth * 0.8 && r.height >= innerHeight * 0.8;
    };

    const unlockScroll = () => {
      for (const el of [document.documentElement, document.body]) {
        if (!el) continue;
        if (getComputedStyle(el).overflow === 'hidden' || getComputedStyle(el).overflowY === 'hidden') {
          el.style.setProperty('overflow', 'auto', 'important');
        }
        if (getComputedStyle(el).position === 'fixed' && el === document.body) el.style.setProperty('position', 'static', 'important');
      }
      // Blurred page content behind the wall
      for (const el of document.querySelectorAll('body > *')) {
        if (/blur/.test(getComputedStyle(el).filter)) el.style.setProperty('filter', 'none', 'important');
      }
    };

    const check = () => {
      if (removed > 5) return;
      const candidates = document.querySelectorAll(
        '[role="dialog"], [aria-modal="true"], [class*="modal"], [class*="Modal"], [class*="overlay"], [class*="Overlay"], ' +
        '[class*="popup"], [class*="adblock"], [id*="adblock"], [class*="AdBlock"], [id*="modal"], body > div, body > section, body > aside');
      for (const el of candidates) {
        const cs = getComputedStyle(el);
        if (cs.position !== 'fixed' && cs.position !== 'absolute' && el.getAttribute('aria-modal') !== 'true') continue;
        if (!visible(el)) continue;
        const text = textOf(el);
        if (!text || text.length > 3000 || !MENTIONS.test(text) || !ASKS.test(text)) continue;
        // Remove the wall and a dark full-screen background next to it
        const parent = el.parentElement;
        el.remove();
        removed++;
        if (parent) {
          for (const sib of parent.children) {
            const s = getComputedStyle(sib);
            if ((s.position === 'fixed' || s.position === 'absolute') && coversScreen(sib) && textOf(sib).length < 30) sib.remove();
          }
        }
        unlockScroll();
      }
    };
    watch(check, 60000);
  }
})();
