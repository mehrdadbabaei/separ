// Background script of the ad blocker.
//
// Blocking happens in three ways:
// 1. Network rules (declarativeNetRequest)
//    - static rulesets: rules/own.json + rules/<list>.json (built-in lists)
//    - dynamic rules: sites switched off, own filters, lists added by URL
// 2. Element hiding: CSS injected into every page when it starts loading
// 3. Site filters: youtube.js and x.js run inside those sites
//
// All settings live in chrome.storage.local (see DEFAULTS). The popup and the
// settings page change the storage; this script reacts to the change.

importScripts('data/cosmetic-data.js', 'lib/filter-parser.js', 'lib/i18n.js'); // FILTER_LISTS, COSMETIC, FilterParser, I18n
// Private list: only fingerprints (hashes) of domains, made by tools/build_private.py.
// The file may be missing (it is not on GitHub) - then the private list is simply empty.
try { importScripts('data/private-list.js'); } catch { self.PRIVATE_LIST = { salt: '', hashes: [] }; }
// Sites that have scriptlet rules (counter-scripts against ad blocker detection)
try { importScripts('data/scriptlet-domains.js'); } catch { self.SCRIPTLET_BUCKETS = []; }
if (!self.SCRIPTLET_WILD) self.SCRIPTLET_WILD = [];
// The scriptlet engine, for newer rules from the list update (injectScriptletUpdates)
importScripts('content/scriptlets.js'); // self.separScriptletEngine
// Pop-up rules ($popup) of the lists: only for NEW tabs, see checkPopup()
try { importScripts('data/popup-rules.js'); } catch { self.POPUP_RULES = {}; }

const OWN_RULESET = 'ad_rules';
const ALLOW_PRIORITY = 1000;      // site switched off: beats every block rule
const CUSTOM_PRIORITY_BONUS = 10; // own filters beat list rules
const SUBSCRIPTION_MAX_AGE = 3 * 24 * 60 * 60 * 1000; // lists added by URL: update every 3 days

const DEFAULTS = {
  enabled: true,
  disabledLists: [],   // ids of built-in lists that are switched off
  enabledLists: [],    // ids of lists that are off by default (e.g. adult content) but switched on
  allowlist: [],       // domains where the blocker is off
  customFilters: '',   // own filter rules (text, one per line)
  subscriptions: [],   // [{url, title, updated, error, network, cosmetic, used}]
  language: 'auto',    // 'auto' (browser language), 'de' or 'en'
  popupKiller: true,   // close pop-up ads on random-looking domains
  autoBlocked: [],     // domains the popup killer has blocked
  popupAllow: [],      // domains the user allowed after the popup killer closed them
  cosmeticOff: [],     // (old versions) sites where element hiding is off - now only as hashes, see below
  // Privacy: site names are never stored in plain text. Site-specific data is
  // kept under a hash of the site name (with a random per-install salt).
  hashSalt: '',        // random, created on first start
  cosmeticOffHashed: [], // hashes of sites where element hiding is off
  hiddenElements: {},  // hash of site -> selectors hidden with the element picker
  hiddenFilters: [],   // own filters moved into the hidden list: only hashes of the domains
  decoyHosts: [],      // ad domains that get an empty stand-in file instead of being blocked
  cookieReject: true,  // click "reject" in cookie banners
  videoAdSkip: true,   // fast-forward video ads in common players
  antiAdblock: true,   // remove "please disable your ad blocker" walls
  stripParams: true,   // remove tracking parameters (utm_..., fbclid, ...) from addresses
  syncEnabled: false   // copy settings to the Chrome account (chrome.storage.sync)
};

// Settings copied between devices when sync is on (small enough for storage.sync)
const SYNC_KEYS = ['enabled', 'disabledLists', 'enabledLists', 'allowlist', 'customFilters', 'language', 'popupKiller',
  'autoBlocked', 'popupAllow', 'cookieReject', 'videoAdSkip', 'antiAdblock', 'stripParams',
  'hashSalt', 'cosmeticOffHashed', 'hiddenElements', 'hiddenFilters', 'decoyHosts'];

// Tracking parameters removed from page addresses
const TRACKING_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  'utm_name', 'utm_cid', 'utm_reader', 'utm_referrer', 'utm_social', 'utm_brand', 'fbclid', 'gclid', 'dclid',
  'gbraid', 'wbraid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid', 'yclid', '_hsenc', '_hsmi', 'mkt_tok',
  'oly_anon_id', 'oly_enc_id', 'vero_id', 'ttclid', 'twclid', 'li_fat_id', 's_cid', 'ref_src', 'wickedid',
  'rb_clickid', '__s', 'ns_mchannel', 'ns_source', 'ns_campaign', 'ns_linkname', 'ns_fee'];

const SITE_SCRIPTS = [
  { id: 'youtube-ad-filter', domains: ['youtube.com'], js: ['content/youtube.js'], world: 'MAIN' },
  { id: 'x-ad-filter', domains: ['x.com', 'twitter.com'], js: ['content/x.js'], world: 'ISOLATED' },
  { id: 'x-data-filter', domains: ['x.com', 'twitter.com'], js: ['content/x-data.js'], world: 'MAIN' }
];

// Own selectors (in addition to the lists)
const OWN_SELECTORS = [
  '.adsbygoogle',
  '[data-ad-client]',
  '[data-ad-slot]',
  '[id^="google_ads_iframe"]',
  'iframe[src*="doubleclick.net"]',
  'iframe[src*="googlesyndication.com"]',
  'iframe[src*="amazon-adsystem.com"]',
  '[id^="taboola-"]',
  '.trc_related_container',
  '.OUTBRAIN',
  '.ad-container',
  '.advertisement',
  // Tiles that advertise live cams between the normal video tiles
  '[id*="LiveAd"]',
  '.webcam_item_wrapper',
  '[class*="webcam_stripchat"]',
  // promo line pinned to the top of the page (class names carry changing random parts)
  '[class*="promoMessagesWrapper"]', '[class*="promoMessagePinned"]',
  // the same line in a variant without those names: found by its close button
  'aside:has([data-role="promo-message-close"])', 'div:has(> [data-role="promo-message-close"])',
  // ... and by its coloured promo button, for variants without a close button.
  // Seen as: aside > a.root-xxxxx > div > (texts, promo button, close button)
  'aside:has([style*="--promo-button"])', 'aside > a:has([style*="--promo-button"])',
  '[data-role^="promo-message"]', 'aside:has([data-role^="promo-message"])',
  // ad box next to the related videos, filled from an address with a made-up name
  '.gfpl-wrapper', '.gfpl-content', '[class^="gfpl-"]',
  // Amazon product page: the banner strip under the category bar
  // (Prime Video promotion or a sponsored brand, in several variants)
  '[id^="desktop-dp-ilm_feature_div"]',
  '[id^="mobile-dp-ilm_feature_div"]',
  '[data-feature-name$="dp-ilm"]',
  '[class*="universal-detail-ilm-card"]',
  '[data-card-metrics-id*="detail-ilm"]',
  '[id^="ape_Detail_"][id*="detail-ilm"]',
  // YouTube: whole grid tile, so no empty space is left behind
  'ytd-rich-item-renderer:has(ytd-ad-slot-renderer)',
  'ytd-rich-item-renderer:has(ytd-in-feed-ad-layout-renderer)',
  'ytd-rich-section-renderer:has(ytd-statement-banner-renderer)',
  'ytd-rich-section-renderer:has(ytd-ad-slot-renderer)',
  'ytd-search-pyv-renderer',
  'ytd-brand-video-singleton-renderer',
  'ytd-brand-video-shelf-renderer',
  'ytd-ad-slot-renderer',
  'ytd-in-feed-ad-layout-renderer',
  'ytd-promoted-sparkles-web-renderer',
  'ytd-promoted-video-renderer',
  'ytd-display-ad-renderer',
  'ytd-banner-promo-renderer',
  'ytd-statement-banner-renderer',
  'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
  '#player-ads',
  '#masthead-ad',
  '.ytp-ad-overlay-container',
  // YouTube "ad blockers are not allowed" dialog and its dark background
  'tp-yt-paper-dialog:has(ytd-enforcement-message-view-model)',
  'ytd-enforcement-message-view-model',
  'body:has(ytd-enforcement-message-view-model) tp-yt-iron-overlay-backdrop'
];
const OWN_CSS = OWN_SELECTORS.map(sel => `${sel}{display:none!important}`).join('\n');

// ---------- state ----------

let state = { ...DEFAULTS };
let fix = null;           // temporary test mode of the "site broken?" assistant (storage.session)
let pausedUntil = 0;      // pause button: timestamp, or Infinity = until the browser restarts
let dangerAllow = [];     // dangerous sites the user opened anyway (this browser session only)
let listUpdates = {};     // newer versions of the built-in lists, see "automatic list updates"
let listUpdatesLoaded = false;
let cosmeticIndex = null; // built from the enabled lists, see buildCosmeticIndex()

// The updated lists are large (several MB). They are kept in the extension's own
// cache, not in chrome.storage: every write there is sent to all open extension
// pages, and sending megabytes made the browser freeze.
const LIST_CACHE = 'separ-list-updates';
const LIST_CACHE_KEY = 'https://separ.invalid/list-updates.json';

async function readListUpdates() {
  let data = null;
  try {
    const res = await (await caches.open(LIST_CACHE)).match(LIST_CACHE_KEY);
    if (res) data = await res.json();
  } catch {}
  if (!data) {
    // Older versions kept them in storage.local: move them over once
    const { listUpdates: old } = await chrome.storage.local.get('listUpdates');
    if (old) {
      data = old;
      await writeListUpdates(old).catch(() => {});
      await chrome.storage.local.remove('listUpdates');
    }
  }
  data = data || {};
  // Updates belong to one version of the built-in lists; a new version replaces them
  if (Object.values(data).some(u => u.base !== self.FILTER_LISTS_UPDATED)) data = {};
  return data;
}

async function writeListUpdates(data) {
  await writeCache(LIST_CACHE_KEY, data);
}

async function writeCache(key, data) {
  const cache = await caches.open(LIST_CACHE);
  await cache.put(key, new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } }));
}

// Newer scriptlet rules (data only), see buildScriptletUpdates()
const SCRIPTLET_CACHE_KEY = 'https://separ.invalid/scriptlet-updates.json';
let scriptletUpdates = { rules: {} };

async function readScriptletUpdates() {
  try {
    const res = await (await caches.open(LIST_CACHE)).match(SCRIPTLET_CACHE_KEY);
    const data = res && await res.json();
    if (data && data.base === self.FILTER_LISTS_UPDATED && data.rules) return data;
  } catch {}
  return { rules: {} };
}
let ready = loadState();
// Only the settings, not all rules: element hiding must not wait until every
// network rule is set up (that can take a few seconds when the browser starts).
const stateReady = ready;

async function loadState() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  state = { ...DEFAULTS, ...stored };

  // Take over the on/off switch of older versions (was in storage.sync)
  if (stored.enabled === undefined) {
    const { adBlockerEnabled } = await chrome.storage.sync.get('adBlockerEnabled');
    if (adBlockerEnabled === false) {
      state.enabled = false;
      await chrome.storage.local.set({ enabled: false });
    }
  }
  try {
    const ses = await chrome.storage.session.get(['fixSession', 'pausedUntil', 'dangerAllow']);
    fix = ses.fixSession || null;
    pausedUntil = ses.pausedUntil === 'session' ? Infinity : (ses.pausedUntil || 0);
    dangerAllow = ses.dangerAllow || [];
  } catch { fix = null; }
  if (!state.hashSalt) {
    state.hashSalt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    await chrome.storage.local.set({ hashSalt: state.hashSalt });
  }
  await migratePrivacy();
  hiddenSet = new Set(state.hiddenFilters);
  privateHostCache.clear();
  await migratePrivacy2();
  if (!listUpdatesLoaded) {
    listUpdates = await readListUpdates();
    scriptletUpdates = await readScriptletUpdates();
    listUpdatesLoaded = true;
  }
  cosmeticIndex = null;
  popupDomainCache = null;
  await I18n.load();
  createContextMenu();
}

// Settings are loaded several times right after installing: the menu calls run
// one after another, and an entry that already exists is only renamed.
let menuQueue = Promise.resolve();
function createContextMenu() {
  menuQueue = menuQueue.then(() => new Promise(resolve => {
    const props = { title: I18n.t('contextMenu'), contexts: ['page', 'frame', 'image', 'link', 'video'] };
    chrome.contextMenus.update('pick-element', props, () => {
      if (!chrome.runtime.lastError) return resolve(); // already there
      chrome.contextMenus.create({ id: 'pick-element', ...props }, () => {
        void chrome.runtime.lastError; // created at the same moment elsewhere: fine
        resolve();
      });
    });
  }));
  return menuQueue;
}

// Switched on and not paused
function isActive() {
  return state.enabled && !(pausedUntil && Date.now() < pausedUntil);
}

// Is a built-in list switched on? Lists marked "defaultOff" only when the user turned them on.
function listOn(list) {
  return list.defaultOff ? state.enabledLists.includes(list.id) : !state.disabledLists.includes(list.id);
}

function parsedCustom() {
  return FilterParser.parseFilters(state.customFilters || '');
}

// ---------- helpers ----------

// "a.b.example.com" -> ["a.b.example.com", "b.example.com", "example.com", "com"]
function hostSuffixes(host) {
  const parts = host.split('.');
  return parts.map((_, i) => parts.slice(i).join('.'));
}

// Keys for filter rules written as "name.*" (the site under any ending).
// www.amazon.co.uk -> www.amazon.*, amazon.*  (the ending is "uk" or "co.uk")
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne']);
function wildcardKeys(host) {
  const parts = host.split('.');
  const keys = new Set();
  const cuts = [1];
  if (parts.length > 2 && parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2])) cuts.push(2);
  for (const cut of cuts) {
    const rest = parts.slice(0, parts.length - cut);
    rest.forEach((_, i) => keys.add(rest.slice(i).join('.') + '.*'));
  }
  return [...keys];
}

function normalizeHost(host) {
  return (host || '').toLowerCase().replace(/^www\./, '');
}

// true if host is one of the domains in list (or a subdomain of one)
function hostIn(host, list) {
  const set = new Set(list);
  return hostSuffixes((host || '').toLowerCase()).some(s => set.has(s));
}

function isAllowlisted(host) {
  return hostIn(host, state.allowlist) || (fix?.allowAll && hostIn(host, [fix.site]));
}

// ---------- privacy: site names only as hashes ----------

const hashCache = new Map();
async function siteHash(domain) {
  const key = state.hashSalt + ':' + normalizeHost(domain);
  if (hashCache.has(key)) return hashCache.get(key);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  hashCache.set(key, hex);
  return hex;
}

// Hashes of the host and all its parent domains (a.b.example.com, b.example.com, example.com ...)
async function hostHashes(host) {
  return Promise.all(hostSuffixes(normalizeHost(host)).map(siteHash));
}

// Moves site names that older versions stored in plain text into hashes (runs once)
async function migratePrivacy() {
  const { privacyMigrated } = await chrome.storage.local.get('privacyMigrated');
  if (privacyMigrated) return;
  const updates = { privacyMigrated: true };

  // Own filters: "site##selector" -> hiddenElements, "@@||x^$domain=site" -> "@@||x^",
  // assistant comments with the site name are removed
  const hidden = { ...state.hiddenElements };
  const kept = [];
  for (const line of (state.customFilters || '').split(/\r?\n/)) {
    const t = line.trim();
    if (/^!\s*(Seite-reparieren-Assistent|Fix-this-site assistant|دستیار تعمیر سایت)\s*:/.test(t)) continue;
    const hide = t.match(/^([a-z0-9.-]+(?:,[a-z0-9.-]+)*)##(.+)$/i);
    if (hide) {
      for (const d of hide[1].split(',')) {
        const h = await siteHash(d);
        hidden[h] = [...new Set([...(hidden[h] || []), hide[2]])];
      }
      continue;
    }
    kept.push(line.replace(/^(@@\|\|[^$\s]+\^?)\$domain=[a-z0-9.|-]+$/i, '$1'));
  }
  updates.customFilters = kept.join('\n');
  updates.hiddenElements = hidden;

  // "Element hiding off" sites
  const offHashes = new Set(state.cosmeticOffHashed);
  for (const d of state.cosmeticOff) offHashes.add(await siteHash(d));
  updates.cosmeticOffHashed = [...offHashes];
  updates.cosmeticOff = [];

  // Pop-up history: keep only the ad domain and the time
  const { popupLog = [], stats } = await chrome.storage.local.get(['popupLog', 'stats']);
  updates.popupLog = popupLog.map(e => ({ id: e.id, domain: e.domain, time: e.time }));
  // Statistics: no list of sites any more
  if (stats?.sites) { delete stats.sites; updates.stats = stats; }

  Object.assign(state, updates);
  await chrome.storage.local.set(updates);
}

// Removes "domain=<site>" from the options of network rules, so own filters
// contain no site names: "||x^$domain=a.com" -> "||x^",
// "||x^$third-party,domain=a.com" -> "||x^$third-party"
function stripDomainOption(line) {
  const m = line.match(/^(@@)?([^#!\s][^$]*)\$(.+)$/);
  if (!m || line.includes('##') || line.includes('#@#')) return line;
  const opts = m[3].split(',').filter(o => !/^~?(domain|from)=/i.test(o.trim()));
  return (m[1] || '') + m[2] + (opts.length ? '$' + opts.join(',') : '');
}

async function migratePrivacy2() {
  const { privacyMigrated2 } = await chrome.storage.local.get('privacyMigrated2');
  if (privacyMigrated2) return;
  const lines = (state.customFilters || '').split(/\r?\n/).map(stripDomainOption);
  const unique = [...new Set(lines.filter(l => l.trim()))];
  const customFilters = unique.length ? unique.join('\n') + '\n' : '';
  state.customFilters = customFilters;
  await chrome.storage.local.set({ customFilters, privacyMigrated2: true });
  await chrome.storage.local.remove('reqSiteOnly');
}

// Element hiding (and the site filters) off for this host?
async function isCosmeticOff(host) {
  if (fix && fix.cosmetic === false && hostIn(host, [fix.site])) return true;
  if (hostIn(host, state.cosmeticOff)) return true;
  if (!state.cosmeticOffHashed.length) return false;
  const set = new Set(state.cosmeticOffHashed);
  return (await hostHashes(host)).some(h => set.has(h));
}

// Switches element hiding back on for a site (it was switched off by the
// "repair this page" assistant).
async function cosmeticOn(host) {
  const hashes = new Set(await hostHashes(host));
  const left = state.cosmeticOffHashed.filter(h => !hashes.has(h));
  const plain = state.cosmeticOff.filter(d => !hostIn(host, [d]));
  if (left.length === state.cosmeticOffHashed.length && plain.length === state.cosmeticOff.length) return;
  await chrome.storage.local.set({ cosmeticOffHashed: left, cosmeticOff: plain });
}

// One CSS rule per selector. Chrome sorts such rules by their last part (class,
// id, tag) and only checks the few that can match an element - fast.
// (Big ":is(...)" groups cannot be sorted: Chrome had to check every one of them
// for every element on every page change, which made pages up to 45 times slower
// and could freeze the browser for a moment.) An invalid selector only drops its
// own rule; selectors that could break the following rules are left out.
function safeSelector(sel) {
  if (/[{};@]|\/\*|\n/.test(sel)) return false;
  let round = 0, square = 0, quote = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') round++; else if (c === ')') round--;
    else if (c === '[') square++; else if (c === ']') square--;
    if (round < 0 || square < 0) return false;
  }
  return !quote && round === 0 && square === 0;
}

function buildCss(selectors) {
  let css = '';
  for (const sel of selectors) if (safeSelector(sel)) css += sel + '{display:none!important}\n';
  return css;
}

// ---------- element hiding ----------

function buildCosmeticIndex() {
  const generic = new Set();
  const specific = new Map(), exceptions = new Map();
  const generichide = new Set();
  const addAll = (map, obj) => {
    for (const [d, sels] of Object.entries(obj || {})) {
      if (!map.has(d)) map.set(d, []);
      map.get(d).push(...sels);
    }
  };
  const addSource = (c) => {
    if (!c) return;
    (c.generic || []).forEach(s => generic.add(s));
    addAll(specific, c.specific);
    addAll(exceptions, c.exceptions);
    (c.generichide || []).forEach(d => generichide.add(d));
  };

  for (const list of FILTER_LISTS) {
    if (listOn(list)) addSource(listUpdates[list.id]?.cosmetic || COSMETIC[list.id]);
  }
  for (const sub of state.subscriptions) addSource(sub.cosmetic);
  addSource(parsedCustom().cosmetic);

  cosmeticIndex = { generic, genericCss: buildCss([...generic]), specific, exceptions, generichide };
}

async function cssForHost(host) {
  if (!cosmeticIndex) buildCosmeticIndex();
  const idx = cosmeticIndex;
  const excluded = new Set(idx.exceptions.get('*') || []);
  const specific = [];
  let noGeneric = false;

  for (const s of [...hostSuffixes(host), ...wildcardKeys(host)]) {
    (idx.exceptions.get(s) || []).forEach(sel => excluded.add(sel));
    (idx.specific.get(s) || []).forEach(sel => specific.push(sel));
    if (idx.generichide.has(s)) noGeneric = true;
  }

  const parts = [OWN_CSS];
  if (!noGeneric) {
    parts.push(excluded.size === 0
      ? idx.genericCss
      : buildCss([...idx.generic].filter(sel => !excluded.has(sel))));
  }
  // Elements the user hid with the picker (stored under the site's hash)
  if (Object.keys(state.hiddenElements).length) {
    for (const h of await hostHashes(host)) (state.hiddenElements[h] || []).forEach(sel => specific.push(sel));
  }
  const own = specific.filter(sel => !excluded.has(sel));
  if (own.length) parts.push(buildCss(own));
  return parts.join('\n');
}

async function injectCss(tabId, frameId, url) {
  await stateReady;
  if (!isActive() || !url || !url.startsWith('http')) return;
  let host;
  try { host = new URL(url).hostname; } catch { return; }
  if (isAllowlisted(host)) return;
  // Frames inside a site count as that site (so the assistant's test mode also covers them)
  const tab = frameId === 0 ? null : await chrome.tabs.get(tabId).catch(() => null);
  const topHost = tab?.url ? (() => { try { return new URL(tab.url).hostname; } catch { return host; } })() : host;
  if (await isCosmeticOff(host) || await isCosmeticOff(topHost)) return;
  const css = await cssForHost(host);
  await chrome.scripting.insertCSS({
    target: { tabId, frameIds: [frameId] },
    css,
    origin: 'USER'
  }).catch(() => { /* frame already gone or not accessible */ });
}

chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url }) => {
  injectCss(tabId, frameId, url);
});

// ---------- network rules ----------

// Called after loadState() (never await `ready` in here: `ready` waits for this function).
// Runs one after another: two settings changes at the same moment must not
// update the rules and registered scripts at the same time.
let applyQueue = Promise.resolve();
function applyRules() {
  applyQueue = applyQueue.then(applyRulesNow, applyRulesNow);
  return applyQueue;
}

async function applyRulesNow() {
  const allIds = [OWN_RULESET, ...FILTER_LISTS.map(l => l.id)];
  const enable = isActive() ? [OWN_RULESET, ...FILTER_LISTS.filter(listOn).map(l => l.id)] : [];
  const disable = allIds.filter(id => !enable.includes(id));
  await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: enable, disableRulesetIds: disable });

  // Dynamic rules: built from scratch every time
  const rules = [];
  if (isActive()) {
    if (state.allowlist.length) {
      rules.push({
        priority: ALLOW_PRIORITY,
        action: { type: 'allowAllRequests' },
        condition: { requestDomains: state.allowlist, resourceTypes: ['main_frame', 'sub_frame'] }
      });
    }
    for (const r of parsedCustom().network) {
      rules.push({ ...r, priority: r.priority + CUSTOM_PRIORITY_BONUS });
    }
    for (const sub of state.subscriptions) rules.push(...(sub.network || []));

    // Domains found by the popup killer: their scripts, frames etc. are blocked
    // everywhere. Pages (main_frame) are not: as pop-ups they are closed by the
    // popup killer, but opened normally in the current tab they still work
    // (like AdGuard does with $popup rules).
    if (state.autoBlocked.length) {
      rules.push({
        priority: 1,
        action: { type: 'block' },
        condition: { requestDomains: state.autoBlocked,
          resourceTypes: ['sub_frame', 'script', 'image', 'xmlhttprequest', 'media', 'ping', 'other'] }
      });
    }

    // Remove tracking parameters from page addresses
    // (one simple rule per parameter: a single regular expression for all of
    // them is too large for Chrome)
    if (state.stripParams) {
      const action = { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: TRACKING_PARAMS } } } };
      const tokens = ['utm_', ...TRACKING_PARAMS.filter(p => !p.startsWith('utm_')).map(p => p + '=')];
      for (const tok of tokens) {
        for (const sep of ['?', '&']) {
          rules.push({ priority: 1, action, condition: { urlFilter: sep + tok, resourceTypes: ['main_frame', 'sub_frame'] } });
        }
      }
    }

    // Dangerous sites the user opened anyway (until the browser restarts)
    if (dangerAllow.length) {
      rules.push({ priority: ALLOW_PRIORITY + 1, action: { type: 'allow' },
        condition: { requestDomains: dangerAllow, resourceTypes: ['main_frame', 'sub_frame'] } });
    }

    // Newer versions of the built-in lists: only the added rules (removed ones are
    // switched off in the static rulesets, see applyListUpdates)
    for (const [id, upd] of Object.entries(listUpdates)) {
      const list = FILTER_LISTS.find(l => l.id === id);
      if (list && listOn(list)) rules.push(...(upd.added || []));
    }

    // Temporary test mode of the "site broken?" assistant
    // Decoys: the page gets an empty file instead of the ad script. It thinks the
    // ad was loaded (so no "ad blocker detected"), but nothing is shown.
    if (state.decoyHosts.length) rules.push(...decoyRules(state.decoyHosts, null));

    if (fix?.site) {
      if (fix.decoyHosts?.length) rules.push(...decoyRules(fix.decoyHosts, fix.site));
      if (fix.allowAll) {
        rules.push({ priority: ALLOW_PRIORITY, action: { type: 'allowAllRequests' },
          condition: { requestDomains: [fix.site], resourceTypes: ['main_frame', 'sub_frame'] } });
      }
      if (fix.allowHosts?.length) {
        rules.push({ priority: ALLOW_PRIORITY - 1, action: { type: 'allow' },
          condition: { requestDomains: fix.allowHosts, initiatorDomains: [fix.site] } });
      }
    }
  }
  const max = chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES || 5000;
  await syncDynamicRules(rules.slice(0, max));

  await applyListUpdates();
  await registerSiteScripts();
  await applyPrivateRules();
  cosmeticIndex = null;
}

// Redirect rules that answer requests to the given ad domains with empty files.
// Pages (main_frame) are not touched: pop-ups of these domains stay blocked.
function decoyRules(hosts, site) {
  const files = { script: 'noop.js', image: 'noop.gif', sub_frame: 'noop.html', xmlhttprequest: 'noop.txt',
                  media: 'noop.txt', ping: 'noop.txt', other: 'noop.txt', stylesheet: 'noop.txt' };
  return Object.entries(files).map(([type, file]) => ({
    priority: ALLOW_PRIORITY - 3,
    action: { type: 'redirect', redirect: { extensionPath: '/data/decoy/' + file } },
    condition: { requestDomains: hosts, resourceTypes: [type], ...(site ? { initiatorDomains: [site] } : {}) }
  }));
}

// Same text for the same rule, no matter in which order the fields are
function stableKey(value) {
  if (Array.isArray(value)) return '[' + value.map(stableKey).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).filter(k => k !== 'id').sort()
      .map(k => JSON.stringify(k) + ':' + stableKey(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

// Only changes what is different: removing and adding thousands of rules on
// every settings change took 20-40 seconds and made the browser freeze.
async function syncDynamicRules(wanted) {
  const old = await chrome.declarativeNetRequest.getDynamicRules();
  const oldByKey = new Map();
  for (const r of old) {
    const k = stableKey(r);
    if (!oldByKey.has(k)) oldByKey.set(k, []);
    oldByKey.get(k).push(r.id);
  }
  const toAdd = [];
  for (const r of wanted) {
    const ids = oldByKey.get(stableKey(r));
    if (ids?.length) ids.pop(); // already there, keep it
    else toAdd.push(r);
  }
  const removeRuleIds = [...oldByKey.values()].flat();
  if (removeRuleIds.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
  if (!toAdd.length) return;

  const removed = new Set(removeRuleIds);
  const used = new Set(old.map(r => r.id).filter(id => !removed.has(id)));
  let next = 1;
  const withIds = toAdd.map(r => {
    while (used.has(next)) next++;
    used.add(next);
    return { ...r, id: next };
  });
  await addRulesSafely(withIds);
}

// Adds rules in chunks. If a chunk contains an invalid rule, its rules are
// added one by one so only the broken rule is left out.
async function addRulesSafely(rules) {
  for (let i = 0; i < rules.length; i += 1000) {
    const chunk = rules.slice(i, i + 1000);
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ addRules: chunk });
    } catch (e) {
      for (const rule of chunk) {
        try { await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [rule] }); }
        catch (err) { console.warn('Rule skipped:', JSON.stringify(rule), err.message); }
      }
    }
  }
}

const PAGE_HELPERS_ID = 'page-helpers';
const PLAYER_FIXES_ID = 'player-fixes';
const SCRIPTLETS_IDS = self.SCRIPTLET_BUCKETS.map((_, i) => 'scriptlets-' + i);

let scriptsSignature = null; // what the registered scripts were built from

// Registered without "persistAcrossSessions": with it, Chrome writes all ~30,000
// site patterns to disk, which took 20 seconds and froze the browser. Without it,
// registering takes a fraction of a second; after a browser restart it happens
// again in onStartup.
// Sites where Separ's page scripts must not run (switched off by the user / assistant)
function scriptOffSites() {
  const off = [...state.allowlist, ...state.cosmeticOff];
  if (fix?.site && (fix.allowAll || fix.cosmetic === false)) off.push(fix.site);
  return off;
}

async function registerSiteScripts() {
  const ids = [...SITE_SCRIPTS.map(s => s.id), PAGE_HELPERS_ID, PLAYER_FIXES_ID, ...SCRIPTLETS_IDS];
  // "*.example.com" also matches example.com itself
  const toPatterns = d => [`*://*.${d}/*`];
  const off = scriptOffSites();
  const changedSites = Object.keys(scriptletUpdates.rules || {});
  const signature = JSON.stringify([isActive(), off.slice().sort(),
    !!(state.cookieReject || state.videoAdSkip || state.antiAdblock), scriptletUpdates.updated || 0]);

  const registered = (await chrome.scripting.getRegisteredContentScripts({ ids })).map(s => s.id);
  // Nothing changed (and the scripts are still registered): nothing to do
  if (signature === scriptsSignature && (registered.length > 0) === isActive()) return;
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered });
  scriptsSignature = signature;
  if (!isActive()) return;

  const excludeMatches = off.flatMap(toPatterns);
  await chrome.scripting.registerContentScripts(SITE_SCRIPTS.map(s => ({
    id: s.id,
    matches: s.domains.flatMap(toPatterns),
    ...(excludeMatches.length ? { excludeMatches } : {}),
    js: s.js,
    world: s.world,
    runAt: 'document_start',
    allFrames: true,
    persistAcrossSessions: false
  })));

  // Scriptlets from the filter lists: only on the sites that have rules.
  // They run inside the page before its own scripts (document_start, MAIN world).
  // The rules are split into packages (data/scriptlets/bNN.js); each site only loads its package.
  // Sites with newer rules are left out here; they get them in injectScriptletUpdates()
  const packageExcludes = excludeMatches.concat(changedSites.flatMap(toPatterns));
  const packages = self.SCRIPTLET_BUCKETS.map((domains, i) => domains.length && {
    id: SCRIPTLETS_IDS[i], matches: domains.flatMap(toPatterns), ...(packageExcludes.length ? { excludeMatches: packageExcludes } : {}),
    js: ['data/scriptlets/b' + String(i).padStart(2, '0') + '.js', 'content/scriptlets.js'],
    world: 'MAIN', runAt: 'document_start', allFrames: true, persistAcrossSessions: false
  }).filter(Boolean);
  if (packages.length) {
    try { await chrome.scripting.registerContentScripts(packages); }
    catch (e) { console.warn('Scriptlets could not be registered:', e.message); }
  }

  // Video players with built-in pop-unders (e.g. KVS "popunder_url"): on all sites,
  // inside the page and before its scripts
  await chrome.scripting.registerContentScripts([{
    id: PLAYER_FIXES_ID,
    matches: ['http://*/*', 'https://*/*'],
    ...(excludeMatches.length ? { excludeMatches } : {}),
    js: ['content/player-fixes.js'],
    world: 'MAIN', runAt: 'document_start', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: false
  }]).catch(e => console.warn('Player fixes could not be registered:', e.message));

  // Cookie banners, video ads, ad blocker walls: one script for all sites,
  // it reads which of the three helpers are switched on itself.
  if (state.cookieReject || state.videoAdSkip || state.antiAdblock) {
    await chrome.scripting.registerContentScripts([{
      id: PAGE_HELPERS_ID,
      matches: ['http://*/*', 'https://*/*'],
      ...(excludeMatches.length ? { excludeMatches } : {}),
      js: ['content/page-helpers.js'],
      runAt: 'document_idle',
      allFrames: true,
      persistAcrossSessions: false
    }]);
  }
}

// ---------- lists added by URL ----------

async function fetchSubscription(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const parsed = FilterParser.parseFilters(text);
  const title = (text.match(/^!\s*Title:\s*(.+)$/mi) || [])[1] || new URL(url).hostname;
  return { url, title: title.trim(), updated: Date.now(), error: null,
           network: parsed.network, cosmetic: parsed.cosmetic, popup: parsed.popup, used: parsed.used };
}

async function updateSubscriptions(onlyOld) {
  await ready;
  const subs = [];
  for (const sub of state.subscriptions) {
    if (onlyOld && sub.updated && Date.now() - sub.updated < SUBSCRIPTION_MAX_AGE) { subs.push(sub); continue; }
    try { subs.push(await fetchSubscription(sub.url)); }
    catch (e) { subs.push({ ...sub, error: e.message }); }
  }
  await chrome.storage.local.set({ subscriptions: subs });
}

chrome.alarms.create('update-subscriptions', { periodInMinutes: 12 * 60 });
chrome.alarms.onAlarm.addListener(a => {
  if (a.name === 'update-subscriptions') updateSubscriptions(true);
});

// ---------- element picker ----------

async function startPicker(tabId) {
  await ready;
  // Hand the texts in the chosen language to the picker first
  await chrome.scripting.executeScript({
    target: { tabId },
    func: strings => { window.__sabStrings = strings; },
    args: [{ ...I18n.strings('picker'), rtl: I18n.isRtl() }]
  });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content/picker.js'] });
}

async function addFilterLine(line) {
  await ready;
  const text = (state.customFilters || '').replace(/\s*$/, '');
  await chrome.storage.local.set({ customFilters: (text ? text + '\n' : '') + line + '\n' });
}

async function removeFilterLine(line) {
  await ready;
  const lines = (state.customFilters || '').split(/\r?\n/);
  const kept = lines.filter(l => l.trim() !== line.trim());
  await chrome.storage.local.set({ customFilters: kept.join('\n') });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'pick-element' && tab?.id) startPicker(tab.id);
});

// ---------- request log ("addresses of this page") ----------
// Every request of a tab is noted (only in memory and in the session storage,
// never sent anywhere), so the user can see what a page loads and block it.

const MAX_LOG_ENTRIES = 1500;
const requestLogs = new Map(); // tabId -> { pageUrl, pageHost, entries: Map(url -> entry) }
const dirtyTabs = new Set();
let logsLoaded = chrome.storage.session.get(null).then(all => {
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith('log_')) continue;
    requestLogs.set(Number(key.slice(4)), {
      pageUrl: value.pageUrl, pageHost: value.pageHost,
      entries: new Map(value.entries.map(e => [e.url, e]))
    });
  }
}).catch(() => {});

function logFor(tabId) {
  if (!requestLogs.has(tabId)) requestLogs.set(tabId, { pageUrl: '', pageHost: '', entries: new Map() });
  return requestLogs.get(tabId);
}

// Private (incognito) tabs: nothing about them is saved anywhere - no
// statistics, no pop-up history, the address list stays in memory only.
const incognitoTabs = new Set();
chrome.tabs.query({}).then(tabs => tabs.forEach(t => { if (t.incognito) incognitoTabs.add(t.id); })).catch(() => {});
chrome.tabs.onCreated.addListener(t => { if (t.incognito) incognitoTabs.add(t.id); });
chrome.tabs.onRemoved.addListener(tabId => incognitoTabs.delete(tabId));
const isIncognito = tabId => incognitoTabs.has(tabId);

function noteRequest(details, status) {
  if (details.tabId < 0 || !details.url.startsWith('http')) return;
  const log = logFor(details.tabId);
  if (details.type === 'main_frame') {
    // New page in this tab: start a new list
    log.pageUrl = details.url;
    log.pageHost = new URL(details.url).hostname;
    log.entries.clear();
  }
  let entry = log.entries.get(details.url);
  if (!entry) {
    if (log.entries.size >= MAX_LOG_ENTRIES) return;
    entry = { url: details.url, host: new URL(details.url).hostname, type: details.type, count: 0, status: 'pending', time: Date.now() };
    log.entries.set(details.url, entry);
  }
  if (status === 'start') entry.count++;
  else entry.status = status;
  dirtyTabs.add(details.tabId);
}

// chrome.webRequest only exists when Chrome has granted the "webRequest"
// permission. Without it the rest of the ad blocker must keep working, and the
// address page falls back to reading the page's own resource list.
const webRequestAvailable = !!chrome.webRequest?.onBeforeRequest;
if (webRequestAvailable) {
  const LOG_FILTER = { urls: ['<all_urls>'] };
  chrome.webRequest.onBeforeRequest.addListener(d => { noteRequest(d, 'start'); checkPrivate(d.url); }, LOG_FILTER);
  chrome.webRequest.onCompleted.addListener(d => noteRequest(d, 'loaded'), LOG_FILTER);
  chrome.webRequest.onErrorOccurred.addListener(d => {
    const blocked = d.error === 'net::ERR_BLOCKED_BY_CLIENT';
    noteRequest(d, blocked ? 'blocked' : 'failed');
    if (blocked && d.tabId >= 0) countBlocked(d.tabId);
  }, LOG_FILTER);
} else {
  console.info('webRequest not available - address list uses the page resource list instead.');
}

// Without webRequest, blocked requests can still be seen this way (only for
// unpacked extensions with declarativeNetRequestFeedback). Matches of allow
// rules are left out: the allowlist rule and @@ rules have priority >= 2.
if (!webRequestAvailable && chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async ({ request, rule }) => {
    if (rule.rulesetId === '_dynamic') {
      const [r] = await chrome.declarativeNetRequest.getDynamicRules({ ruleIds: [rule.ruleId] });
      if (r && r.action.type !== 'block') return;
    }
    noteRequest(request, 'start');
    noteRequest(request, 'blocked');
    if (request.tabId >= 0) countBlocked(request.tabId);
  });
}

// Save changed logs every 2 seconds, so they survive a restart of this worker
setInterval(() => {
  for (const tabId of dirtyTabs) {
    const log = requestLogs.get(tabId);
    if (log && !isIncognito(tabId)) {
      chrome.storage.session.set({ ['log_' + tabId]: {
        pageUrl: log.pageUrl, pageHost: log.pageHost, entries: [...log.entries.values()]
      } }).catch(() => {});
    }
  }
  dirtyTabs.clear();
}, 2000);

chrome.tabs.onRemoved.addListener(tabId => {
  requestLogs.delete(tabId);
  chrome.storage.session.remove('log_' + tabId).catch(() => {});
});

// ---------- private list ----------
// The app only contains salted hashes of these domains, never the names. When a
// page loads an address whose domain matches a fingerprint, that domain is
// blocked from then on with a session rule: session rules are kept in memory
// only and are gone when the browser closes, so the name is never written to disk.

const privateHashes = new Set(self.PRIVATE_LIST?.hashes || []);
const privateHostCache = new Map(); // host -> { block, allow } (matched domains or '')
let privateLearned = [];            // domains to block, found this browser session (memory only)
let allowLearned = [];              // domains to allow, found this browser session (memory only)
const privateLoaded = chrome.storage.session.get(['privateLearned', 'allowLearned'])
  .then(r => { privateLearned = r.privateLearned || []; allowLearned = r.allowLearned || []; }).catch(() => {});

async function sha24(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}
const privateFingerprint = domain => sha24(self.PRIVATE_LIST.salt + ':' + domain);

// Own hidden list ("Eigene Filter" -> button): hashes made with this
// installation's salt. kind = 'block' (||x^) or 'allow' (@@||x^)
const hiddenFingerprint = (kind, domain) => sha24('hidden:' + state.hashSalt + ':' + kind + ':' + domain);
let hiddenSet = new Set();
const hasPrivate = () => privateHashes.size > 0 || hiddenSet.size > 0;

// Which of the host's domains (host or a parent domain) is on the hidden lists?
async function privateMatch(host) {
  const none = { block: '', allow: '' };
  if (!hasPrivate() || !host) return none;
  host = normalizeHost(host);
  if (privateHostCache.has(host)) return privateHostCache.get(host);
  const found = { block: '', allow: '' };
  for (const suffix of hostSuffixes(host)) {
    if (!suffix.includes('.')) continue;
    if (!found.block && ((privateHashes.size && privateHashes.has(await privateFingerprint(suffix))) ||
        (hiddenSet.size && hiddenSet.has(await hiddenFingerprint('block', suffix))))) found.block = suffix;
    if (!found.allow && hiddenSet.size && hiddenSet.has(await hiddenFingerprint('allow', suffix))) found.allow = suffix;
  }
  if (privateHostCache.size > 5000) privateHostCache.clear();
  privateHostCache.set(host, found);
  return found;
}

async function checkPrivate(url) {
  if (!hasPrivate() || !url.startsWith('http')) return;
  let host;
  try { host = new URL(url).hostname; } catch { return; }
  const { block, allow } = await privateMatch(host);
  if (!block && !allow) return;
  await privateLoaded;
  let changed = false;
  if (block && !privateLearned.includes(block)) { privateLearned.push(block); changed = true; }
  if (allow && !allowLearned.includes(allow)) { allowLearned.push(allow); changed = true; }
  if (!changed) return;
  await chrome.storage.session.set({ privateLearned, allowLearned }).catch(() => {});
  await applyPrivateRules();
}

// Session rules for the domains found so far (removed while Separ is off or paused)
async function applyPrivateRules() {
  await privateLoaded;
  const old = await chrome.declarativeNetRequest.getSessionRules();
  const types = ['main_frame', 'sub_frame', 'script', 'image', 'xmlhttprequest', 'media', 'ping', 'stylesheet', 'font', 'websocket', 'other'];
  const rules = [];
  if (isActive() && privateLearned.length) {
    rules.push({ id: 1, priority: 2, action: { type: 'block' }, condition: { requestDomains: privateLearned, resourceTypes: types } });
  }
  if (isActive() && allowLearned.length) {
    // like an own @@ rule: stronger than every list rule
    rules.push({ id: 2, priority: ALLOW_PRIORITY - 2, action: { type: 'allow' }, condition: { requestDomains: allowLearned, resourceTypes: types } });
  }
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: old.map(r => r.id), addRules: rules })
    .catch(e => console.warn('Private rules:', e.message));
}

// Moves the domain rules (||x^ and @@||x^) from "Eigene Filter" into the hidden
// list. Only hashes are stored; the rules work right away for this browser
// session, after a restart from the first time a page loads the domain.
async function hideCustomFilters() {
  const keep = [], block = [], allow = [];
  for (const line of (state.customFilters || '').split(/\r?\n/)) {
    const m = line.trim().match(/^(@@)?\|\|([a-z0-9.-]+\.[a-z0-9-]+)\^?(\$[^#]*)?$/i);
    if (m && !/(^|[$,])~?domain=/i.test(m[3] || '')) (m[1] ? allow : block).push(normalizeHost(m[2]));
    else keep.push(line);
  }
  if (!block.length && !allow.length) {
    return { moved: 0, left: keep.filter(l => l.trim() && !l.trim().startsWith('!')).length };
  }
  const hashes = new Set(state.hiddenFilters);
  for (const d of block) hashes.add(await hiddenFingerprint('block', d));
  for (const d of allow) hashes.add(await hiddenFingerprint('allow', d));
  await privateLoaded;
  privateLearned = [...new Set([...privateLearned, ...block])];
  allowLearned = [...new Set([...allowLearned, ...allow])];
  await chrome.storage.session.set({ privateLearned, allowLearned }).catch(() => {});
  const text = keep.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  await chrome.storage.local.set({ hiddenFilters: [...hashes], customFilters: text ? text + '\n' : '' });
  return { moved: new Set([...block, ...allow]).size };
}

// Without the webRequest permission: at least check every page and frame that is opened
chrome.webNavigation.onBeforeNavigate.addListener(({ url }) => { if (!webRequestAvailable) checkPrivate(url); });

// ---------- popup killer ----------
// Pop-up ads open a new tab that (often after a few redirects) lands on a
// domain with a made-up name like "lomavirepusa.example". Those names change
// all the time, so filter lists are always behind. Here they are recognized
// by their shape, the tab is closed and the domain is blocked from then on.

// "a.b.example.co.uk" -> "example.co.uk"
function baseDomain(host) {
  const p = host.split('.');
  if (p.length <= 2) return host;
  const twoPart = p[p.length - 2].length <= 3 && p[p.length - 1].length === 2; // co.uk, com.au ...
  return p.slice(twoPart ? -3 : -2).join('.');
}

// Does the main part of the domain look made up?
//  - pronounceable gibberish: consonant/vowel almost always alternating ("lomavirepusa")
//  - letter/number mix: "ad4x9z2k1q"
function looksRandom(host) {
  const label = baseDomain(host).split('.')[0].toLowerCase();
  if (/^(?=(?:.*\d){3})(?=.*[a-z])[a-z0-9]{10,}$/.test(label)) return true;
  if (!/^[a-z]{11,}$/.test(label)) return false;
  const vowel = c => 'aeiouy'.includes(c);
  let alternations = 0, vowels = 0;
  for (let i = 0; i < label.length; i++) {
    if (vowel(label[i])) vowels++;
    if (i > 0 && vowel(label[i]) !== vowel(label[i - 1])) alternations++;
  }
  const altRatio = alternations / (label.length - 1);
  const vowelRatio = vowels / label.length;
  return altRatio >= 0.85 && vowelRatio >= 0.35 && vowelRatio <= 0.6;
}

const popupWatch = new Map(); // new tabId -> { sourceTabId, sourceHost, until }
const POPUP_WATCH_MS = 8000;

// ---------- tab-under ----------
// Trick of some sites: a click opens the content in a NEW tab and at the same
// time sends the OLD tab to an ad page. If that ad page is blocked (or looks like
// a pop-up ad), the old tab is brought back to the page it showed before.

const TAB_UNDER_MS = 10000;
const HIJACK_MS = 5000;          // "content moved to the new tab, old tab sent elsewhere"
const recentOpeners = new Map(); // tabId -> { time, newTabId } of the last tab it opened
const lastGoodUrl = new Map();   // tabId -> last page that loaded normally
const restoring = new Map();     // tabId -> time a restore started (no loops)

chrome.webNavigation.onCompleted.addListener(({ tabId, frameId, url }) => {
  if (frameId === 0 && url.startsWith('http')) lastGoodUrl.set(tabId, url);
});
chrome.tabs.onRemoved.addListener(tabId => {
  recentOpeners.delete(tabId); lastGoodUrl.delete(tabId); restoring.delete(tabId); restoredFrom.delete(tabId);
});
// Chrome stops the background script after a while without events, which empties
// the list above. When it starts again (e.g. through the click that opens the new
// tab), the open tabs still show their pages: take them from there. Kept only in memory.
chrome.tabs.query({ status: 'complete' }).then(tabs => {
  for (const t of tabs) {
    if (t.url?.startsWith('http') && !lastGoodUrl.has(t.id)) lastGoodUrl.set(t.id, t.url);
  }
}).catch(() => {});

const sinceOpened = tabId => Date.now() - (recentOpeners.get(tabId)?.time || 0);
const isTabUnder = tabId => sinceOpened(tabId) < TAB_UNDER_MS;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const siteOf = url => { try { return baseDomain(new URL(url).hostname); } catch { return ''; } };

// Pages often send the old tab away a moment BEFORE the new tab shows up.
// So a short wait for the new tab before deciding.
async function becomesTabUnder(tabId) {
  for (let i = 0; i < 6 && !isTabUnder(tabId); i++) await sleep(250);
  return isTabUnder(tabId);
}

// Brings the old tab back. Two cases:
//  - the new tab shows ANOTHER page of the same site (e.g. the clicked video):
//    that page is opened in the old tab and the new tab is closed. So the
//    click works as it should, in the same tab.
//  - the new tab shows the same page again: "Back" in the old tab (keeps the
//    video position and scrolling) and the copy is closed.
async function restoreTab(tabId, back = lastGoodUrl.get(tabId)) {
  if (Date.now() - (restoring.get(tabId) || 0) < 3000) return;
  restoring.set(tabId, Date.now());
  const opened = recentOpeners.get(tabId);
  recentOpeners.delete(tabId);
  if (back) {
    restoredFrom.set(tabId, { back, time: Date.now() });
    lastGoodUrl.set(tabId, back); // the ad page is not a "good" page
  }
  if (opened && Date.now() - opened.time < TAB_UNDER_MS && back) {
    const newUrl = await newTabUrl(opened.newTabId);
    if (newUrl && await takeOverNewTab(tabId, opened.newTabId, newUrl, back)) return;
  }
  const landed = new Promise(resolve => {
    const done = d => {
      if (d.tabId !== tabId || d.frameId !== 0) return;
      chrome.webNavigation.onCommitted.removeListener(done);
      resolve(d.url);
    };
    chrome.webNavigation.onCommitted.addListener(done);
    setTimeout(() => { chrome.webNavigation.onCommitted.removeListener(done); resolve(null); }, 3000);
  });
  let wentBack = true;
  try { await chrome.tabs.goBack(tabId); } catch { wentBack = false; }
  const url = wentBack ? await landed : null;
  if (back && (!url || siteOf(url) !== siteOf(back))) {
    await chrome.tabs.update(tabId, { url: back }).catch(() => {});
  }
}

const restoredFrom = new Map(); // tabId -> { back, time } of the last restore
// Same page = same address apart from the "#" part. The part after "?" counts:
// many sites show each video as "watch?id=123" on the same path.
const samePage = (a, b) => {
  try {
    const x = new URL(a), y = new URL(b);
    x.hash = ''; y.hash = '';
    return x.href === y.href;
  } catch { return false; }
};

// The address of a new tab may only be known a moment after it was opened
async function newTabUrl(newTabId, url = '') {
  for (let i = 0; i < 8; i++) {
    const tab = await chrome.tabs.get(newTabId).catch(() => null);
    if (!tab) return '';
    const u = tab.pendingUrl || tab.url || url || '';
    if (u.startsWith('http')) return u;
    await sleep(250);
  }
  return '';
}

// Closes the new tab of the trick and shows its content in the old tab.
// Returns true when the old tab was sent to the new tab's page (no "Back" needed).
async function takeOverNewTab(oldTabId, newTabId, newUrl, back) {
  if (siteOf(newUrl) !== siteOf(back)) return false; // a different site: not ours to touch
  popupWatch.delete(newTabId);
  await chrome.tabs.remove(newTabId).catch(() => {});
  if (samePage(newUrl, back)) {
    await chrome.tabs.update(oldTabId, { active: true }).catch(() => {});
    return false; // same page: the old tab only has to go back
  }
  restoredFrom.set(oldTabId, { back: newUrl, time: Date.now() });
  lastGoodUrl.set(oldTabId, newUrl);
  await chrome.tabs.update(oldTabId, { url: newUrl, active: true }).catch(() => {});
  return true;
}

// The page sent the old tab away first and opened the new tab only afterwards:
// the old tab is already back, now the new tab is taken over.
async function closeDuplicate(oldTabId, newTabId, url) {
  const info = restoredFrom.get(oldTabId);
  if (!info || Date.now() - info.time > TAB_UNDER_MS || !newTabId) return;
  const u = await newTabUrl(newTabId, url);
  if (u) await takeOverNewTab(oldTabId, newTabId, u, info.back);
}

// The old tab was sent to an ad address that Separ blocked: Chrome would show
// "blocked" there. A page script should never leave the user stuck on that, so
// the tab goes back – also without a new tab, as long as a normal page of another
// site was open in this tab before.
chrome.webNavigation.onErrorOccurred.addListener(async ({ tabId, frameId, url, error }) => {
  if (frameId !== 0 || popupWatch.has(tabId) || error === 'net::ERR_ABORTED') return;
  await ready;
  if (!isActive()) return;
  const prev = lastGoodUrl.get(tabId);
  if (error === 'net::ERR_BLOCKED_BY_CLIENT' && prev && siteOf(prev) !== siteOf(url)) { restoreTab(tabId, prev); return; }
  // Other errors (e.g. an ad domain that no longer exists): only in a tab-under
  if (prev && siteOf(prev) === siteOf(url)) return;
  if (await becomesTabUnder(tabId)) restoreTab(tabId, prev);
});

chrome.webNavigation.onCommitted.addListener(async ({ tabId, frameId, url, transitionType, transitionQualifiers }) => {
  if (frameId !== 0 || popupWatch.has(tabId)) return;
  // Separ's warning page (dangerous site): only when it is a tab-under, a click by
  // the user on a dangerous link has to show the warning.
  const warning = url.startsWith(chrome.runtime.getURL('pages/blocked.html'));
  if (!warning && !url.startsWith('http')) return;
  if (['typed', 'auto_bookmark', 'generated', 'reload', 'keyword'].includes(transitionType)) return;
  if (transitionQualifiers?.includes('forward_back')) return;
  const prev = lastGoodUrl.get(tabId);
  if (!warning && (!prev || siteOf(url) === siteOf(prev))) return; // stays on the same site: fine
  if (!(await becomesTabUnder(tabId))) return;
  await ready;
  if (!isActive()) return;
  if (warning) { restoreTab(tabId, prev); return; }
  // Clearly a pop-up ad domain
  let host = '';
  try { host = new URL(url).hostname; } catch { return; }
  if (looksRandom(host) || hostIn(host, state.autoBlocked) || matchesPopupRule(url, siteOf(prev)) ||
      (await privateMatch(host)).block) {
    restoreTab(tabId, prev);
    return;
  }
  // The page itself moved into the new tab (same site) and the old tab was sent
  // to another site at the same moment: that is the tab-under trick.
  const opened = recentOpeners.get(tabId);
  if (sinceOpened(tabId) > HIJACK_MS || !opened?.newTabId) return;
  const newTab = await chrome.tabs.get(opened.newTabId).catch(() => null);
  const newUrl = newTab?.pendingUrl || newTab?.url || '';
  if (newUrl && siteOf(newUrl) === siteOf(prev)) restoreTab(tabId, prev);
});

chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, sourceFrameId, tabId, url }) => {
  // the source tab might be sent to an ad next (tab-under)
  recentOpeners.set(sourceTabId, { time: Date.now(), newTabId: tabId });
  // The old tab was already brought back (the page sent it away first)
  if (restoredFrom.has(sourceTabId)) closeDuplicate(sourceTabId, tabId, url);
  await ready;
  if (!isActive() || !state.popupKiller) return;
  const source = await chrome.tabs.get(sourceTabId).catch(() => null);
  let sourceHost = '';
  try { sourceHost = new URL(source?.url || '').hostname; } catch { /* unknown source */ }
  if (sourceHost && isAllowlisted(sourceHost)) return;
  // Opened by an embedded frame of another site (e.g. a video player)?
  let frameHost = '';
  if (sourceFrameId) {
    const frame = await chrome.webNavigation.getFrame({ tabId: sourceTabId, frameId: sourceFrameId }).catch(() => null);
    try { frameHost = new URL(frame?.url || '').hostname; } catch { /* frame without an address */ }
    if (!sourceHost || baseDomain(frameHost) === baseDomain(sourceHost) || isAllowlisted(frameHost)) frameHost = '';
  }
  popupWatch.set(tabId, { sourceTabId, sourceHost, frameHost, sites: new Set(), until: Date.now() + POPUP_WATCH_MS });
  checkPopup(tabId, url);
});

// Every address the new tab goes through in its first seconds is checked
chrome.webNavigation.onBeforeNavigate.addListener(({ tabId, frameId, url }) => {
  if (frameId === 0 && popupWatch.has(tabId)) checkPopup(tabId, url);
});

// Pop-up to a domain that is already blocked: close it instead of showing an error page
chrome.webNavigation.onErrorOccurred.addListener(({ tabId, frameId, url, error }) => {
  const watch = popupWatch.get(tabId);
  if (frameId === 0 && watch && error === 'net::ERR_BLOCKED_BY_CLIENT') {
    let host = '';
    try { host = new URL(url).hostname; } catch { /* ignore */ }
    if (!watch.sourceHost || baseDomain(host) !== baseDomain(watch.sourceHost)) closePopup(tabId, url, false);
  }
});

chrome.tabs.onRemoved.addListener(tabId => popupWatch.delete(tabId));

// ---------- pop-up rules ($popup) ----------
// Like AdGuard: an address with a $popup rule is only closed when it opens in a
// NEW tab. Opened in the current tab (e.g. the video page itself) it works.

const popupRegexCache = new Map();
// Adblock pattern ("||ads.example.com/pop^*") -> regular expression
function patternRegex(pattern) {
  let re = popupRegexCache.get(pattern);
  if (re) return re;
  let src = pattern, start = '', end = '';
  if (src.startsWith('||')) { start = '^[a-z][a-z0-9+.-]*://([^/?#]*\.)?'; src = src.slice(2); }
  else if (src.startsWith('|')) { start = '^'; src = src.slice(1); }
  if (src.endsWith('|')) { end = '$'; src = src.slice(0, -1); }
  src = src.replace(/[.+?${}()[\]\\|]/g, '\\$&').replace(/\*/g, '.*').replace(/\^/g, '(?:[^a-zA-Z0-9_.%-]|$)');
  try { re = new RegExp(start + src + end, 'i'); } catch { re = /(?!)/; }
  popupRegexCache.set(pattern, re);
  return re;
}

function popupSets() {
  const sets = [];
  for (const list of FILTER_LISTS) {
    if (listOn(list) && self.POPUP_RULES[list.id]) sets.push(self.POPUP_RULES[list.id]);
  }
  for (const sub of state.subscriptions) if (sub.popup) sets.push(sub.popup);
  sets.push(parsedCustom().popup || { domains: [], filters: [] });
  return sets;
}

let popupDomainCache = null; // Set of all $popup domains of the enabled lists
function matchesPopupRule(url, sourceHost) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  const sets = popupSets();
  if (!popupDomainCache) popupDomainCache = new Set(sets.flatMap(s => s.domains || []));
  if (hostSuffixes(host).some(h => popupDomainCache.has(h))) return true;
  const src = sourceHost ? hostSuffixes(sourceHost.toLowerCase()) : [];
  for (const set of sets) {
    for (const f of set.filters || []) {
      if (f.initiatorDomains && !src.some(h => f.initiatorDomains.includes(h))) continue;
      if (f.excludedInitiatorDomains && src.some(h => f.excludedInitiatorDomains.includes(h))) continue;
      if (!f.urlFilter || patternRegex(f.urlFilter).test(url)) return true;
    }
  }
  return false;
}

function checkPopup(tabId, url) {
  const watch = popupWatch.get(tabId);
  if (!watch) return;
  if (Date.now() > watch.until) { popupWatch.delete(tabId); return; }
  let host;
  try { host = new URL(url).hostname; } catch { return; }
  if (!url.startsWith('http')) return;
  if (watch.sourceHost && baseDomain(host) === baseDomain(watch.sourceHost)) return; // same site
  if (hostIn(host, state.popupAllow)) return;
  // $popup rule of a list, or a domain the popup killer found before
  if (matchesPopupRule(url, watch.sourceHost) || hostIn(host, state.autoBlocked)) {
    closePopup(tabId, url, false);
    return;
  }
  // The private list comes first: its domains are closed without being named or saved
  privateMatch(host).then(match => {
    if (!popupWatch.has(tabId)) return;
    if (match.allow) return;
    if (match.block) closePopup(tabId, url, false, true);
    else if (looksRandom(host)) closePopup(tabId, url, true);
    else if (fromEmbeddedAd(watch, host)) closePopup(tabId, url, false);
  });
}

// Embedded players of other sites open ad pop-ups on a click. Their addresses
// have normal-looking names that change all the time, so neither the lists nor
// looksRandom() catch them. What gives them away: the pop-up was opened by a
// frame of ANOTHER site than the page, goes to a third site, and either sits
// under a throw-away ending or is passed on from site to site right away.
// Frames of the big platforms (login, payment, shared posts) are left alone.
const CHEAP_ENDING = /\.(cfd|qpon|cyou|sbs|icu|top|xyz|click|buzz|rest|lat|bond|monster|quest|lol|pics|mom)$/i;
const TRUSTED_FRAMES = new Set(['google.com', 'youtube.com', 'youtube-nocookie.com', 'facebook.com', 'instagram.com',
  'twitter.com', 'x.com', 'linkedin.com', 'reddit.com', 'tiktok.com', 'pinterest.com', 'vimeo.com', 'spotify.com',
  'soundcloud.com', 'disqus.com', 'paypal.com', 'stripe.com', 'klarna.com', 'apple.com', 'microsoft.com', 'live.com',
  'github.com', 'amazon.com', 'amazon.de', 'recaptcha.net', 'hcaptcha.com', 'cloudflare.com', 'telegram.org']);
function fromEmbeddedAd(watch, host) {
  if (!watch.frameHost || TRUSTED_FRAMES.has(baseDomain(watch.frameHost))) return false;
  const site = baseDomain(host);
  if (site === baseDomain(watch.frameHost)) return false;
  watch.sites.add(site);
  return CHEAP_ENDING.test(host) || watch.sites.size > 1;
}

async function closePopup(tabId, url, learn, hidden = false) {
  const watch = popupWatch.get(tabId);
  popupWatch.delete(tabId);
  const host = new URL(url).hostname;
  const domain = baseDomain(host);
  const privateTab = isIncognito(tabId) || (watch?.sourceTabId != null && isIncognito(watch.sourceTabId));
  await chrome.tabs.remove(tabId).catch(() => {});

  // Remember: block from now on (only the ad domain, nothing about the visited site)
  if (learn && !state.autoBlocked.includes(domain)) {
    await chrome.storage.local.set({ autoBlocked: [...state.autoBlocked, domain] });
  }
  // Only the ad domain and the time are saved - not the visited site or the full
  // address. The address is kept in memory for "undo".
  const entry = { id: Date.now() + '-' + tabId, domain, time: Date.now() };
  popupUrls.set(entry.id, url);
  if (hidden) {
    // from the private list: the domain is not shown and not saved anywhere
    statsDelta.popups++;
    if (watch?.sourceTabId != null) showPopupNotice(watch.sourceTabId, { ...entry, domain: '' }, true).catch(() => {});
    return;
  }
  if (privateTab) {
    privatePopups.set(entry.id, entry); // private tab: no statistics, no history
  } else {
    statsDelta.popups++;
    const { popupLog = [] } = await chrome.storage.local.get('popupLog');
    await chrome.storage.local.set({ popupLog: [entry, ...popupLog].slice(0, 50) });
  }

  // Small notice with "undo" in the tab the pop-up came from
  if (watch?.sourceTabId != null) showPopupNotice(watch.sourceTabId, entry).catch(() => {});
}

async function showPopupNotice(tabId, entry, hidden = false) {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [hidden ? I18n.t('popupClosedHidden') : I18n.t('popupClosed', entry.domain), hidden ? '' : I18n.t('popupUndo'),
           entry.id, I18n.isRtl() ? 'rtl' : 'ltr'],
    func: (text, undoLabel, id, dir) => {
      const host = document.createElement('div');
      host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;right:16px;bottom:16px;';
      const root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>
        .t{font:13px system-ui,"Segoe UI",sans-serif;background:#1f2328;color:#f0f0f0;padding:10px 12px;border-radius:10px;
           box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center;max-width:420px}
        b{color:#2dd4bf} button{border:0;border-radius:6px;padding:5px 10px;background:#3a3f45;color:#fff;cursor:pointer;font:inherit}
      </style><div class="t" dir="${dir}"><span><b>🛡</b> ${text.replace(/</g, '&lt;')}</span><button>${undoLabel}</button></div>`;
      root.querySelector('button').onclick = () => { chrome.runtime.sendMessage({ type: 'popupUndo', id }); host.remove(); };
      (document.body || document.documentElement).appendChild(host);
      setTimeout(() => host.remove(), 7000);
    }
  });
}

const privatePopups = new Map(); // pop-ups closed in private tabs (memory only, for "undo")
const popupUrls = new Map();     // id -> address of the closed pop-up (memory only, for "undo")

async function popupUndo(id, sender) {
  const { popupLog = [] } = await chrome.storage.local.get('popupLog');
  const entry = popupLog.find(e => e.id === id) || privatePopups.get(id);
  if (!entry) return;
  privatePopups.delete(id);
  await chrome.storage.local.set({
    autoBlocked: state.autoBlocked.filter(d => d !== entry.domain),
    popupAllow: [...new Set([...state.popupAllow, entry.domain])],
    popupLog: popupLog.filter(e => e.id !== id)
  });
  // Open it again in the same window (a private window stays private)
  const url = popupUrls.get(id);
  popupUrls.delete(id);
  if (url) await chrome.tabs.create({ url, ...(sender?.tab ? { windowId: sender.tab.windowId } : {}) });
}

// ---------- "site broken?" assistant ----------
// The assistant (pages/fix.html in the side panel) switches parts of the blocker off
// for one site for a moment (storage.session "fixSession"), reloads the page
// and asks whether it works now. At the end it saves the smallest exception.

async function setFixSession(session) {
  if (session) await chrome.storage.session.set({ fixSession: session });
  else await chrome.storage.session.remove('fixSession');
}

async function saveFixResult(site, kind, hosts) {
  const updates = {};
  if (kind === 'all') {
    updates.allowlist = [...new Set([...state.allowlist, site])];
  }
  if (kind === 'decoy' || kind === 'decoyCosmetic') {
    // ad domains (no site names) answered with empty files from now on
    updates.decoyHosts = [...new Set([...state.decoyHosts, ...hosts])];
  }
  if (kind === 'cosmetic' || kind === 'hostsCosmetic' || kind === 'decoyCosmetic') {
    // stored as hash, the site name is not saved
    updates.cosmeticOffHashed = [...new Set([...state.cosmeticOffHashed, await siteHash(site)])];
  }
  if (kind === 'hosts' || kind === 'hostsCosmetic') {
    // The needed address is allowed without naming the site. Video ads that
    // come through it are fast-forwarded by the page helpers.
    const existing = new Set((state.customFilters || '').split(/\r?\n/).map(l => l.trim()));
    const lines = hosts.map(h => `@@||${h}^`).filter(l => !existing.has(l));
    const text = (state.customFilters || '').replace(/\s*$/, '');
    if (lines.length) updates.customFilters = (text ? text + '\n' : '') + lines.join('\n') + '\n';
  }
  await setFixSession(null);
  await chrome.storage.local.set(updates);
}

chrome.tabs.onRemoved.addListener(async tabId => {
  if (fix?.tabId === tabId) await setFixSession(null);
});

// ---------- pause ----------

async function setPause(minutes) {
  // minutes = 0: resume, Infinity: until the browser restarts (session storage is cleared then)
  if (!minutes) await chrome.storage.session.remove('pausedUntil');
  else await chrome.storage.session.set({ pausedUntil: minutes === Infinity ? 'session' : Date.now() + minutes * 60000 });
  if (minutes && minutes !== Infinity) chrome.alarms.create('resume', { when: Date.now() + minutes * 60000 + 500 });
  else chrome.alarms.clear('resume');
  await (ready = loadState().then(applyRules));
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'resume') setPause(0); });

// ---------- statistics ----------
// Counts blocked requests per day and per site (only on this computer).
// Saved data and time are estimates: on average a blocked ad/tracker request
// would have loaded about 25 KB and taken about 40 ms.

const STATS_KB_PER_REQUEST = 25;
const STATS_MS_PER_REQUEST = 40;
let statsDelta = { blocked: 0, popups: 0 };

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function countBlocked(tabId) {
  if (isIncognito(tabId)) return; // private tabs are never counted
  statsDelta.blocked++; // only the number per day - no site names
}

async function flushStats() {
  if (!statsDelta.blocked && !statsDelta.popups) return;
  const delta = statsDelta;
  statsDelta = { blocked: 0, popups: 0 };
  const { stats = { days: {}, since: Date.now() } } = await chrome.storage.local.get('stats');
  const day = stats.days[today()] || (stats.days[today()] = { blocked: 0, popups: 0 });
  day.blocked += delta.blocked;
  day.popups += delta.popups;

  delete stats.sites; // older versions kept site names here
  // Keep 90 days
  stats.days = Object.fromEntries(Object.entries(stats.days).sort().slice(-90));
  await chrome.storage.local.set({ stats });
}
setInterval(flushStats, 5000);

// ---------- warning page for dangerous sites ----------

const lastNavigation = new Map(); // tabId -> address the tab wanted to open
chrome.webNavigation.onBeforeNavigate.addListener(({ tabId, frameId, url }) => {
  if (frameId === 0 && url.startsWith('http')) lastNavigation.set(tabId, url);
});

async function allowDangerous(url) {
  const host = new URL(url).hostname;
  dangerAllow = [...new Set([...dangerAllow, host])];
  await chrome.storage.session.set({ dangerAllow });
  await applyRules();
}

// ---------- sync with the Chrome account ----------
// customFilters can be larger than one storage.sync item (8 KB), so it is
// split into pieces customFilters_0, customFilters_1, ...

let applyingSync = false;
const SYNC_CHUNK = 7000;

async function pushSync() {
  if (!state.syncEnabled || applyingSync) return;
  const data = {};
  for (const k of SYNC_KEYS) if (k !== 'customFilters') data[k] = state[k];
  const text = state.customFilters || '';
  const pieces = [];
  for (let i = 0; i < text.length; i += SYNC_CHUNK) pieces.push(text.slice(i, i + SYNC_CHUNK));
  pieces.forEach((p, i) => { data['customFilters_' + i] = p; });
  data.customFiltersPieces = pieces.length;
  data.syncTime = Date.now();
  try {
    const old = await chrome.storage.sync.get('customFiltersPieces');
    await chrome.storage.sync.set(data);
    for (let i = pieces.length; i < (old.customFiltersPieces || 0); i++) await chrome.storage.sync.remove('customFilters_' + i);
  } catch (e) {
    console.warn('Sync failed:', e.message);
  }
}

async function pullSync(merge) {
  const data = await chrome.storage.sync.get(null);
  if (!data.syncTime) return pushSync(); // nothing in the account yet
  let custom = '';
  for (let i = 0; i < (data.customFiltersPieces || 0); i++) custom += data['customFilters_' + i] || '';
  const updates = {};
  for (const k of SYNC_KEYS) {
    const remote = k === 'customFilters' ? custom : data[k];
    if (remote === undefined) continue;
    if (merge && Array.isArray(remote)) updates[k] = [...new Set([...(state[k] || []), ...remote])];
    else if (merge && k === 'customFilters') {
      const lines = new Set((state.customFilters || '').split(/\r?\n/).filter(Boolean));
      updates[k] = [...lines, ...remote.split(/\r?\n/).filter(l => l && !lines.has(l))].join('\n') + '\n';
    } else updates[k] = remote;
  }
  applyingSync = true;
  try { await chrome.storage.local.set(updates); } finally { setTimeout(() => { applyingSync = false; }, 1000); }
  if (merge) setTimeout(pushSync, 1500);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.syncTime && state.syncEnabled && !applyingSync) pullSync(false);
});

// ---------- keyboard shortcuts ----------

chrome.commands.onCommand.addListener(async (command, tab) => {
  await ready;
  if (command === 'pick-element' && tab?.id) startPicker(tab.id).catch(() => {});
  if (command === 'toggle-pause') {
    const paused = pausedUntil && Date.now() < pausedUntil;
    await setPause(paused ? 0 : Infinity);
    if (tab?.id) chrome.tabs.reload(tab.id);
  }
});

// ---------- automatic list updates ----------
// The built-in lists are part of the extension (static rulesets). Once a week
// the newest version is downloaded and compared with the built-in one:
//  - rules that are new are added as dynamic rules
//  - rules that were removed are switched off in the static ruleset
//  - element hiding data is replaced completely
// So the lists stay current without a new version of the extension.

const LIST_UPDATE_INTERVAL = 7 * 24 * 60 * 60 * 1000;
const MAX_ADDED_PER_LIST = 6000; // also brings back rules that did not fit into the built-in rulesets

async function fetchListText(urls, depth = 0) {
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      let text = await res.text();
      if (depth < 3) {
        const parts = [];
        for (const line of text.split(/\r?\n/)) {
          const m = line.trim().match(/^!#include\s+([\w./-]+)$/);
          parts.push(m && !m[1].includes('..') ? await fetchListText([new URL(m[1], url).href], depth + 1) : line);
        }
        text = parts.join('\n');
      }
      return text;
    } catch (e) {
      if (url === urls[urls.length - 1]) throw e;
    }
  }
  return '';
}

// Rule without id, with sorted domain lists -> comparable text
function ruleKey(rule) {
  const { id, ...rest } = rule;
  return JSON.stringify(rest, (k, v) => (Array.isArray(v) ? [...v].sort() : v));
}

// Rules that only differ in requestDomains are compared domain by domain
function domainGroupKey(rule) {
  const cond = { ...rule.condition };
  delete cond.requestDomains;
  return JSON.stringify([rule.priority, rule.action, cond], (k, v) => (Array.isArray(v) ? [...v].sort() : v));
}

async function staticRules(listId) {
  const res = await fetch(chrome.runtime.getURL(`rules/${listId}.json`));
  return res.json();
}

async function updateOneList(list, allStaticKeys, allStaticDomains) {
  const text = await fetchListText(list.urls || [list.url]);
  const parsed = FilterParser.parseFilters(text);
  let fresh = parsed.network;
  const warningPage = list.warningPage || (list.security ? '/pages/blocked.html' : null);
  if (warningPage) {
    // like tools/update_filters.py: also show the warning page for the site itself
    fresh = fresh.concat(fresh.filter(r => r.action.type === 'block' && !r.condition.resourceTypes).map(r => {
      const { excludedResourceTypes, ...cond } = r.condition;
      return { priority: 5, action: { type: 'redirect', redirect: { extensionPath: warningPage } },
               condition: { ...cond, resourceTypes: ['main_frame'] } };
    }));
  }
  const builtin = await staticRules(list.id);

  const added = [], disable = [];
  // Domain rules
  const freshGroups = new Map();
  for (const r of fresh) {
    if (!r.condition.requestDomains) continue;
    const k = domainGroupKey(r);
    if (!freshGroups.has(k)) freshGroups.set(k, { rule: r, domains: new Set() });
    r.condition.requestDomains.forEach(d => freshGroups.get(k).domains.add(d));
  }
  const builtinGroups = new Map();
  for (const r of builtin) {
    if (!r.condition.requestDomains) continue;
    const k = domainGroupKey(r);
    if (!builtinGroups.has(k)) builtinGroups.set(k, []);
    builtinGroups.get(k).push(r);
  }
  for (const [k, { rule, domains }] of freshGroups) {
    const known = allStaticDomains.get(k) || new Set();
    const newDomains = [...domains].filter(d => !known.has(d));
    for (let i = 0; i < newDomains.length; i += 1000) {
      added.push({ ...rule, condition: { ...rule.condition, requestDomains: newDomains.slice(i, i + 1000) } });
    }
  }
  for (const [k, rules] of builtinGroups) {
    const keep = freshGroups.get(k)?.domains || new Set();
    for (const r of rules) {
      const gone = r.condition.requestDomains.filter(d => !keep.has(d));
      if (!gone.length) continue;
      // switch the old rule off and add its remaining domains again
      disable.push(r.id);
      const rest = r.condition.requestDomains.filter(d => keep.has(d));
      if (rest.length) added.push({ ...r, id: undefined, condition: { ...r.condition, requestDomains: rest } });
    }
  }
  // All other rules
  const freshKeys = new Set();
  for (const r of fresh) {
    if (r.condition.requestDomains) continue;
    const k = ruleKey(r);
    freshKeys.add(k);
    if (!allStaticKeys.has(k)) added.push(r);
  }
  for (const r of builtin) {
    if (!r.condition.requestDomains && !freshKeys.has(ruleKey(r))) disable.push(r.id);
  }

  return {
    base: self.FILTER_LISTS_UPDATED, updated: Date.now(),
    added: added.slice(0, MAX_ADDED_PER_LIST).map(({ id, ...r }) => r),
    disable: disable.slice(0, 1000),
    cosmetic: parsed.cosmetic,
    // only for updateLists(), not stored with the list update
    scriptlets: list.defaultOff ? null : FilterParser.parseScriptlets(text)
  };
}

// ---------- scriptlet rule updates ----------
// Scriptlet rules are data (name + arguments); the code that runs them
// (content/scriptlets.js) is part of the extension. Chrome does not allow
// extensions to load new code, but new DATA is fine. So: the newest rules are
// read from the lists, merged exactly like tools/update_filters.py does it, and
// compared with the built-in ones. Only sites whose rules changed are kept.

const AG_SCRIPTLET_SOURCES = [ // AdGuard's own syntax ("#%#//scriptlet(...)"), see tools/update_filters.py
  { own: true, urls: ['https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium-mv3/filters/2.txt'] },
  { own: false, urls: ['https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium-mv3/filters/6.txt'] },
  { own: false, urls: ['https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium-mv3/filters/3.txt'] },
  { own: true, urls: ['https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium-mv3/filters/24.txt'] }
];
const MAX_SCRIPTLET_UPDATES = 5000; // sites
const REWRITE_SCRIPTLETS = new Set(['trusted-replace-node-text', 'replace-node-text', 'rpnt']);

const sameRule = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function addScriptletRules(target, domain, rules) {
  const list = target[domain] || (target[domain] = []);
  for (const r of rules) if (!list.some(x => sameRule(x, r))) list.push(r);
}

async function loadBuiltinScriptlets() {
  const all = {};
  for (let i = 0; i < self.SCRIPTLET_BUCKETS.length; i++) {
    const text = await (await fetch(chrome.runtime.getURL('data/scriptlets/b' + String(i).padStart(2, '0') + '.js'))).text();
    Object.assign(all, JSON.parse(text.slice(text.indexOf('=') + 1).trim().replace(/;$/, '')));
  }
  return all;
}

async function buildScriptletUpdates(byList) {
  const agOwn = {}, agMore = {};
  for (const src of AG_SCRIPTLET_SOURCES) {
    const parsed = FilterParser.parseScriptlets(await fetchListText(src.urls));
    for (const [d, rules] of Object.entries(parsed)) addScriptletRules(src.own ? agOwn : agMore, d, rules);
  }
  // Where AdGuard has its own rules for a site, only those are used (like the build script)
  const fresh = {};
  for (const [d, rules] of Object.entries(agOwn)) addScriptletRules(fresh, d, rules);
  for (const list of FILTER_LISTS) {
    for (const [d, rules] of Object.entries(byList.get(list.id) || {})) {
      if (!(d in agOwn)) addScriptletRules(fresh, d, rules);
    }
  }
  for (const [d, rules] of Object.entries(agMore)) addScriptletRules(fresh, d, rules);

  // Only ADDS: new sites and new rules come in, built-in rules always stay.
  // (The copies of the lists Separ can download are sometimes a few hours older
  // than the ones the build used; removing rules here would make things worse.)
  const builtin = await loadBuiltinScriptlets();
  const changed = {};
  for (const [d, rules] of Object.entries(fresh)) {
    const old = builtin[d] || [];
    // Rules that rewrite page scripts are never taken from a download: their
    // argument can be code, and downloaded text must never run as code.
    const added = rules.filter(r => !REWRITE_SCRIPTLETS.has(r[0]) && !old.some(o => sameRule(o, r)));
    if (added.length) changed[d] = old.concat(added);
  }
  // A changed site is taken out of the built-in scripts completely (with its
  // subdomains): subdomains with built-in rules of their own get them from here
  for (const d of Object.keys(builtin)) {
    if (!(d in changed) && hostSuffixes(d).slice(1).some(x => x in changed)) changed[d] = builtin[d];
  }
  const keys = Object.keys(changed);
  if (keys.length > MAX_SCRIPTLET_UPDATES) throw new Error(keys.length + ' Seiten, zu viele');
  return changed;
}

// Runs the changed rules on a page: Separ's own scriptlet engine, with the new data.
// (The built-in scripts are switched off for these sites, see registerSiteScripts.)
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url }) => {
  if (!url.startsWith('http')) return;
  if (Object.keys(scriptletUpdates.rules).length) injectScriptletUpdates(tabId, frameId, url);
  if (WILD_NAMES.size) injectWildScriptlets(tabId, frameId, url);
});

// Scriptlet rules written for "name.*" (the site under any ending, e.g.
// name.com, name.to). Chrome cannot register a script for "any ending",
// so these rules are handed to the page here when such a site is opened.
const WILD_NAMES = new Set(self.SCRIPTLET_WILD);
const wildRules = WILD_NAMES.size
  ? fetch(chrome.runtime.getURL('data/scriptlets/wild.json')).then(r => r.json()).catch(() => ({}))
  : Promise.resolve({});

async function injectWildScriptlets(tabId, frameId, url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return; }
  const keys = wildcardKeys(host).filter(k => WILD_NAMES.has(k.slice(0, -2)));
  if (!keys.length) return;
  await stateReady;
  if (!isActive() || hostIn(host, scriptOffSites())) return;
  const rules = await wildRules;
  try {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, world: 'MAIN', injectImmediately: true,
      func: self.separScriptletEngine, args: [Object.fromEntries(keys.map(k => [k, rules[k] || []]))] });
  } catch { /* tab closed or page not scriptable */ }
}

async function injectScriptletUpdates(tabId, frameId, url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return; }
  const rules = scriptletUpdates.rules;
  const keys = hostSuffixes(host).filter(h => rules[h]?.length);
  if (!keys.length) return;
  await stateReady;
  if (!isActive() || hostIn(host, scriptOffSites())) return;
  try {
    // One call: the engine itself (from content/scriptlets.js) with the new data
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, world: 'MAIN', injectImmediately: true,
      func: self.separScriptletEngine, args: [Object.fromEntries(keys.map(k => [k, rules[k]]))] });
  } catch { /* tab closed or page not scriptable */ }
}

async function updateLists(force) {
  await ready;
  const due = FILTER_LISTS.filter(l => force || !listUpdates[l.id] ||
    Date.now() - listUpdates[l.id].updated > LIST_UPDATE_INTERVAL);
  if (!due.length) return { updated: 0 };

  // Everything that is already built in (all lists), so overlaps are not added twice
  const allStaticKeys = new Set();
  const allStaticDomains = new Map();
  for (const list of FILTER_LISTS) {
    for (const r of await staticRules(list.id)) {
      if (r.condition.requestDomains) {
        const k = domainGroupKey(r);
        if (!allStaticDomains.has(k)) allStaticDomains.set(k, new Set());
        r.condition.requestDomains.forEach(d => allStaticDomains.get(k).add(d));
      } else allStaticKeys.add(ruleKey(r));
    }
  }

  const next = { ...listUpdates };
  const errors = [];
  const scriptletsByList = new Map();
  for (const list of due) {
    try {
      const { scriptlets, ...upd } = await updateOneList(list, allStaticKeys, allStaticDomains);
      next[list.id] = upd;
      if (scriptlets) scriptletsByList.set(list.id, scriptlets);
    }
    catch (e) { errors.push(`${list.name}: ${e.message}`); }
  }
  listUpdates = next;
  await writeListUpdates(next);

  // Scriptlet rules: only when every list was loaded now (they are merged across lists)
  if (FILTER_LISTS.filter(l => !l.defaultOff).every(l => scriptletsByList.has(l.id))) {
    try {
      const rules = await buildScriptletUpdates(scriptletsByList);
      scriptletUpdates = { base: self.FILTER_LISTS_UPDATED, updated: Date.now(), rules };
      await writeCache(SCRIPTLET_CACHE_KEY, scriptletUpdates);
    } catch (e) { errors.push('Skript-Regeln: ' + e.message); }
  }
  await chrome.storage.local.set({ listUpdateErrors: errors, listsChecked: Date.now() });
  await (ready = loadState().then(applyRules));
  return { updated: due.length - errors.length, errors };
}

// Switches removed rules off in the static rulesets
async function applyListUpdates() {
  if (!chrome.declarativeNetRequest.updateStaticRules) return; // older Chrome
  for (const list of FILTER_LISTS) {
    const want = listUpdates[list.id]?.disable || [];
    try {
      const current = await chrome.declarativeNetRequest.getDisabledRuleIds({ rulesetId: list.id });
      const enableRuleIds = current.filter(id => !want.includes(id));
      const disableRuleIds = want.filter(id => !current.includes(id));
      if (enableRuleIds.length || disableRuleIds.length) {
        await chrome.declarativeNetRequest.updateStaticRules({ rulesetId: list.id, enableRuleIds, disableRuleIds });
      }
    } catch (e) {
      console.warn('Static rules of', list.id, 'could not be changed:', e.message);
    }
  }
}

chrome.alarms.create('update-lists', { periodInMinutes: 24 * 60, delayInMinutes: 5 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'update-lists') updateLists(false).catch(() => {}); });

// ---------- messages from popup, settings page and picker ----------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    await ready;
    switch (msg.type) {
      case 'getState': {
        await flushStats();
        const { stats } = await chrome.storage.local.get('stats');
        return {
          enabled: state.enabled,
          siteAllowed: msg.host ? isAllowlisted(msg.host) : false,
          cosmeticOff: msg.host ? await isCosmeticOff(normalizeHost(msg.host)) : false,
          pausedUntil: pausedUntil === Infinity ? 'session' : (pausedUntil > Date.now() ? pausedUntil : 0),
          blockedToday: stats?.days?.[today()]?.blocked || 0
        };
      }
      case 'pause':
        await setPause(msg.minutes === 'session' ? Infinity : Number(msg.minutes) || 0);
        return { ok: true };
      case 'getStats':
        await flushStats();
        return { ...(await chrome.storage.local.get('stats')).stats, kbPerRequest: STATS_KB_PER_REQUEST, msPerRequest: STATS_MS_PER_REQUEST };
      case 'resetStats':
        statsDelta = { blocked: 0, popups: 0 };
        await chrome.storage.local.set({ stats: { days: {}, since: Date.now() } });
        return { ok: true };
      case 'updateLists':
        return await updateLists(true);
      case 'getBlockedUrl':
        return { url: sender.tab ? lastNavigation.get(sender.tab.id) || '' : '' };
      case 'allowDangerous':
        await allowDangerous(msg.url);
        return { ok: true };
      case 'openShortcuts':
        await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
        return { ok: true };
      case 'toggleSite': {
        const host = normalizeHost(msg.host);
        const allowed = isAllowlisted(host);
        const allowlist = allowed
          ? state.allowlist.filter(d => !hostSuffixes(host).includes(d))
          : [...state.allowlist, host];
        await chrome.storage.local.set({ allowlist });
        return { siteAllowed: !allowed };
      }
      case 'cosmeticOn':
        await cosmeticOn(normalizeHost(msg.host));
        return { ok: true };
      case 'startPicker':
        await startPicker(msg.tabId);
        return { ok: true };
      case 'pickerAdd': {
        const host = normalizeHost(msg.host);
        // stored under the hash of the site, not its name
        const h = await siteHash(host);
        const hidden = { ...state.hiddenElements, [h]: [...new Set([...(state.hiddenElements[h] || []), msg.selector])] };
        await chrome.storage.local.set({ hiddenElements: hidden });
        // Hiding something by hand means the user wants element hiding here again
        await cosmeticOn(host);
        // Hide it on this page right away
        if (sender.tab) {
          await chrome.scripting.insertCSS({
            target: { tabId: sender.tab.id },
            css: `${msg.selector}{display:none!important}`,
            origin: 'USER'
          }).catch(() => {});
        }
        return { ok: true };
      }
      case 'addSubscription': {
        if (state.subscriptions.some(s => s.url === msg.url)) return { error: I18n.t('errAlreadyAdded') };
        try {
          const sub = await fetchSubscription(msg.url);
          await chrome.storage.local.set({ subscriptions: [...state.subscriptions, sub] });
          return { ok: true, title: sub.title, used: sub.used };
        } catch (e) {
          return { error: I18n.t('errLoadList', e.message) };
        }
      }
      case 'updateSubscriptions':
        await updateSubscriptions(false);
        return { ok: true };
      case 'getRequestLog': {
        await logsLoaded;
        const log = requestLogs.get(msg.tabId);
        const filters = (state.customFilters || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        return {
          pageUrl: log?.pageUrl || '', pageHost: log?.pageHost || '',
          entries: log ? [...log.entries.values()] : [],
          customFilters: filters,
          decoyHosts: state.decoyHosts,
          webRequestAvailable
        };
      }
      case 'popupUndo':
        await popupUndo(msg.id, sender);
        return { ok: true };
      case 'fixSet':
        await setFixSession({ tabId: msg.tabId, site: normalizeHost(msg.site), allowAll: !!msg.allowAll,
                              cosmetic: msg.cosmetic !== false, allowHosts: msg.allowHosts || [],
                              decoyHosts: msg.decoyHosts || [] });
        await (ready = loadState().then(applyRules));
        return { ok: true };
      case 'fixClear':
        await setFixSession(null);
        await (ready = loadState().then(applyRules));
        return { ok: true };
      case 'hideCustomFilters':
        return await hideCustomFilters();
      case 'clearHiddenFilters': {
        await privateLoaded;
        privateLearned = [];
        allowLearned = [];
        await chrome.storage.session.set({ privateLearned, allowLearned }).catch(() => {});
        await chrome.storage.local.set({ hiddenFilters: [] });
        return { ok: true };
      }
      case 'addDecoy':
        await chrome.storage.local.set({ decoyHosts: [...new Set([...state.decoyHosts, normalizeHost(msg.host)])] });
        return { ok: true };
      case 'removeDecoy':
        await chrome.storage.local.set({ decoyHosts: state.decoyHosts.filter(h => h !== normalizeHost(msg.host)) });
        return { ok: true };
      case 'fixSave':
        await saveFixResult(normalizeHost(msg.site), msg.kind, msg.hosts || []);
        return { ok: true };
      case 'addFilter':
        await addFilterLine(msg.line);
        return { ok: true };
      case 'removeFilter':
        await removeFilterLine(msg.line);
        return { ok: true };
      case 'testFilters': {
        const p = FilterParser.parseFilters(msg.text || '');
        return { used: p.used, skipped: p.skipped };
      }
      case 'getInfo':
        return {
          lists: FILTER_LISTS,
          listsUpdated: self.FILTER_LISTS_UPDATED || null,
          dynamicRules: (await chrome.declarativeNetRequest.getDynamicRules()).length,
          scriptletUpdates: { sites: Object.keys(scriptletUpdates.rules || {}).length, updated: scriptletUpdates.updated || null },
          listUpdates: Object.fromEntries(Object.entries(listUpdates).map(([id, u]) =>
            [id, { updated: u.updated, added: u.added.length, removed: u.disable.length }])),
          ...(await chrome.storage.local.get(['listsChecked', 'listUpdateErrors'])),
          commands: await chrome.commands.getAll(),
          maxDynamicRules: chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES || 5000
        };
    }
    return null;
  })().then(sendResponse, e => sendResponse({ error: e.message }));
  return true; // answer comes asynchronously
});

// ---------- start ----------

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !Object.keys(changes).some(k => k in DEFAULTS)) return;
  const syncTurnedOn = changes.syncEnabled?.newValue === true;
  ready = loadState().then(applyRules).then(() => {
    if (syncTurnedOn) return pullSync(true);           // first time: merge both sides
    if (Object.keys(changes).some(k => SYNC_KEYS.includes(k))) return pushSync();
  });
});

chrome.runtime.onInstalled.addListener(() => {
  ready.then(applyRules); // loadState() also creates the right-click menu
});

chrome.runtime.onStartup.addListener(() => ready.then(applyRules));

// Number of blocked requests on the extension icon
chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
