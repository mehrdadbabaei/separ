// "Addresses of this page": shows every request a tab has made and lets the
// user block (or allow) a domain or a single address with one click.
// Opened from the popup as requests.html?tab=<tabId>.

const $ = id => document.getElementById(id);
const t = (...a) => I18n.t(...a);
const tabId = Number(new URLSearchParams(location.search).get('tab'));

let view = 'domains';
let data = { pageHost: '', entries: [], customFilters: [] };

// Words that typically appear in addresses of (video) ads
const SUSPICIOUS = /(^|[\/._?&=-])(vast|vmap|vpaid|preroll|midroll|postroll|adserver|adsystem|adtag|ads?|advert\w*|banner\w*|imasdk|doubleclick|pagead|sponsor\w*|tracking|tracker|pixel)([\/._?&=-]|\d|$)/i;

// "a.b.example.co.uk" -> "example.co.uk", "cdn.example.com" -> "example.com"
function baseDomain(host) {
  const p = host.split('.');
  if (p.length <= 2) return host;
  const twoPart = p[p.length - 2].length <= 3 && p[p.length - 1].length === 2; // co.uk, com.au ...
  return p.slice(twoPart ? -3 : -2).join('.');
}

const pageBase = () => baseDomain(data.pageHost.replace(/^www\./, ''));
const isOwn = host => baseDomain(host) === pageBase();
const typeLabel = type => { const k = 'type_' + type; const s = t(k); return s === k ? type : s; };


// The rules this page creates. They never contain the name of the visited
// site (privacy), so a block or allow applies on all sites.
const domainRule = (host, allow) => `${allow ? '@@' : ''}||${host}^`;
function urlRule(url) {
  const u = new URL(url);
  return `||${u.host}${u.pathname}`;
}
const ruleExists = rule => data.customFilters.includes(rule);

// ---------- actions ----------

async function addRule(rule) {
  await chrome.runtime.sendMessage({ type: 'addFilter', line: rule });
  showMsg(t('reqRuleAdded', rule));
  await refresh();
}

async function removeRule(rule) {
  await chrome.runtime.sendMessage({ type: 'removeFilter', line: rule });
  showMsg(t('reqRuleRemoved', rule));
  await refresh();
}

function showMsg(text) {
  $('msgText').textContent = text;
  $('msg').classList.add('show');
}

async function reloadTab() {
  $('msg').classList.remove('show');
  try { await chrome.tabs.reload(tabId); } catch { /* tab closed */ }
  setTimeout(refresh, 1500);
}

// ---------- rendering ----------

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter(c => c != null && c !== false));
  return e;
}
const badge = (cls, text) => el('span', { className: 'badge ' + cls, textContent: text });

function actionButton(rule, allowRule, blocked, host) {
  // Answered with an empty stand-in file -> offer to undo that
  if (host && (data.decoyHosts || []).includes(host.replace(/^www\./, ''))) {
    const b = el('button', { className: 'btn', textContent: t('reqUndo') });
    b.onclick = async () => {
      await chrome.runtime.sendMessage({ type: 'removeDecoy', host });
      showMsg(t('reqDecoyRemoved', host));
      await refresh();
    };
    return b;
  }
  // Own rule exists -> offer to undo it
  if (ruleExists(rule)) {
    const b = el('button', { className: 'btn', textContent: t('reqUndo') });
    b.onclick = () => removeRule(rule);
    return b;
  }
  if (allowRule && ruleExists(allowRule)) {
    const b = el('button', { className: 'btn', textContent: t('reqUndo') });
    b.onclick = () => removeRule(allowRule);
    return b;
  }
  // Blocked by a list -> for pages that break: stand-in file (keeps ads away) or allow
  if (blocked && allowRule) {
    const allow = el('button', { className: 'btn', textContent: t('reqAllow'), title: t('reqAllowTitle') });
    allow.onclick = () => addRule(allowRule);
    if (!host) return allow;
    const decoy = el('button', { className: 'btn', textContent: t('reqDecoy'), title: t('reqDecoyTitle') });
    decoy.onclick = async () => {
      await chrome.runtime.sendMessage({ type: 'addDecoy', host });
      showMsg(t('reqDecoyAdded', host));
      await refresh();
    };
    return el('span', { className: 'btns' }, decoy, ' ', allow);
  }
  const b = el('button', { className: 'btn block', textContent: t('reqBlock') });
  b.onclick = () => addRule(rule);
  return b;
}

function filtered() {
  const q = $('search').value.trim().toLowerCase();
  return data.entries.filter(e =>
    (!$('onlyThird').checked || !isOwn(e.host)) &&
    (!$('onlySus').checked || SUSPICIOUS.test(e.url)) &&
    (!q || e.url.toLowerCase().includes(q)));
}

function render() {
  const entries = filtered();
  const tbody = $('tbody');
  tbody.replaceChildren();
  $('page').textContent = data.pageHost || '';

  const blockedCount = data.entries.filter(e => e.status === 'blocked').length;
  $('summary').textContent = t('reqSummary', I18n.num(data.entries.length), I18n.num(blockedCount), I18n.num(entries.length));

  $('empty').hidden = entries.length > 0;
  $('empty').textContent = data.entries.length ? t('reqNoMatch') : t('reqEmpty');

  if (view === 'domains') {
    $('thead').replaceChildren(el('tr', {},
      el('th', { textContent: t('reqColDomain') }), el('th', { textContent: t('reqColRequests') }),
      el('th', { textContent: t('reqColTypes') }), el('th')));

    const groups = new Map();
    for (const e of entries) {
      if (!groups.has(e.host)) groups.set(e.host, { host: e.host, count: 0, types: new Set(), blocked: 0, total: 0, sus: false });
      const g = groups.get(e.host);
      g.count += e.count || 1; g.total++;
      g.types.add(typeLabel(e.type));
      if (e.status === 'blocked') g.blocked++;
      if (SUSPICIOUS.test(e.url)) g.sus = true;
    }
    const sorted = [...groups.values()].sort((a, b) =>
      (b.sus - a.sus) || (a.blocked === a.total) - (b.blocked === b.total) || b.count - a.count);

    for (const g of sorted) {
      const allBlocked = g.blocked === g.total;
      const rule = domainRule(g.host, false);
      tbody.append(el('tr', { className: (allBlocked ? 'blocked ' : '') + (g.sus && !allBlocked ? 'sus' : '') },
        el('td', { className: 'addr' }, g.host,
          isOwn(g.host) && badge('b-own', t('reqOwnSite')),
          allBlocked && badge('b-blocked', t('reqBlocked')),
          (data.decoyHosts || []).includes(g.host.replace(/^www./, '')) && badge('b-rule', t('reqDecoyBadge')),
          !allBlocked && g.blocked > 0 && badge('b-blocked', t('reqPartlyBlocked', g.blocked)),
          g.sus && !allBlocked && badge('b-sus', t('reqSuspicious')),
          (ruleExists(rule) || ruleExists(domainRule(g.host, true))) && badge('b-rule', t('reqOwnRule'))),
        el('td', { className: 'num', textContent: I18n.num(g.count) }),
        el('td', { className: 'types', textContent: [...g.types].join(', ') }),
        el('td', { className: 'act' }, actionButton(rule, domainRule(g.host, true), allBlocked, g.host))));
    }
  } else {
    $('thead').replaceChildren(el('tr', {},
      el('th', { textContent: t('reqColAddress') }), el('th', { textContent: t('reqColTypes') }),
      el('th', { textContent: t('reqColStatus') }), el('th')));

    const sorted = [...entries].sort((a, b) => b.time - a.time);
    for (const e of sorted) {
      const sus = SUSPICIOUS.test(e.url);
      const rule = urlRule(e.url);
      tbody.append(el('tr', { className: (e.status === 'blocked' ? 'blocked ' : '') + (sus && e.status !== 'blocked' ? 'sus' : '') },
        el('td', { className: 'addr', title: e.url }, e.url.length > 180 ? e.url.slice(0, 180) + '…' : e.url,
          sus && e.status !== 'blocked' && badge('b-sus', t('reqSuspicious')),
          ruleExists(rule) && badge('b-rule', t('reqOwnRule'))),
        el('td', { className: 'types', textContent: typeLabel(e.type) }),
        el('td', { className: 'types', textContent: t('status_' + e.status) }),
        el('td', { className: 'act' }, actionButton(rule, null, e.status === 'blocked'))));
    }
  }
}

// Resource list of the page itself (all frames). Used in addition to the
// background log, so the list also works when Chrome does not give the
// extension the webRequest permission. Contains only loaded addresses.
const INITIATOR_TYPES = {
  script: 'script', img: 'image', image: 'image', css: 'stylesheet', link: 'stylesheet',
  xmlhttprequest: 'xmlhttprequest', fetch: 'xmlhttprequest', beacon: 'ping',
  video: 'media', audio: 'media', track: 'media', iframe: 'sub_frame', frame: 'sub_frame'
};

async function pageResources() {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => ({
        page: location.href,
        top: window === window.top,
        resources: performance.getEntriesByType('resource').map(e => ({ url: e.name, type: e.initiatorType, time: performance.timeOrigin + e.startTime }))
      })
    });
    return results.map(r => r.result).filter(Boolean);
  } catch {
    return []; // page not accessible (e.g. browser page) or tab closed
  }
}

async function refresh() {
  const res = await chrome.runtime.sendMessage({ type: 'getRequestLog', tabId });
  if (res && !res.error) data = res;

  const frames = await pageResources();
  const top = frames.find(f => f.top);
  if (top && !data.pageHost) data.pageHost = new URL(top.page).hostname;
  const known = new Map(data.entries.map(e => [e.url, e]));
  for (const f of frames) {
    for (const r of f.resources) {
      if (!r.url.startsWith('http') || known.has(r.url)) continue;
      const entry = { url: r.url, host: new URL(r.url).hostname, type: INITIATOR_TYPES[r.type] || 'other',
                      count: 1, status: 'loaded', time: r.time };
      known.set(r.url, entry);
      data.entries.push(entry);
    }
  }
  render();
}

// ---------- start ----------

(async () => {
  await I18n.load();
  I18n.apply();
  if (!tabId) { $('empty').hidden = false; $('empty').textContent = t('reqNoTab'); return; }

  $('reload').onclick = reloadTab;
  $('msgReload').onclick = reloadTab;
  $('viewDomains').onclick = () => { view = 'domains'; $('viewDomains').classList.add('active'); $('viewUrls').classList.remove('active'); render(); };
  $('viewUrls').onclick = () => { view = 'urls'; $('viewUrls').classList.add('active'); $('viewDomains').classList.remove('active'); render(); };
  ['search', 'onlyThird', 'onlySus'].forEach(id => $(id).addEventListener('input', render));


  await refresh();
  // Keep the list up to date while the page loads more (e.g. when the video starts)
  setInterval(() => { if (!document.hidden) refresh(); }, 2000);
})();
