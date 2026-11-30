// Settings page. Everything is stored in chrome.storage.local;
// background.js applies changes automatically.

const $ = id => document.getElementById(id);
const send = msg => chrome.runtime.sendMessage(msg);
const get = keys => chrome.storage.local.get(keys);
const set = obj => chrome.storage.local.set(obj);
const t = (...a) => I18n.t(...a);

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter(c => c != null));
  return e;
}

function showMsg(id, text, ok) {
  const m = $(id);
  m.textContent = text;
  m.className = 'msg ' + (ok ? 'ok' : 'err');
}

function fmtDate(ts) {
  return ts ? new Date(ts).toLocaleString(I18n.locale(), { dateStyle: 'short', timeStyle: 'short' }) : '–';
}

const num = n => I18n.num(n);

// ---------- tabs ----------

document.querySelectorAll('nav button').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('nav button, section').forEach(x => x.classList.remove('active'));
    btn.classList.add('active');
    $(btn.dataset.tab).classList.add('active');
    history.replaceState(null, '', '#' + btn.dataset.tab);
  });
});
const startTab = document.querySelector(`nav button[data-tab="${location.hash.slice(1)}"]`);
if (startTab) startTab.click();

// ---------- global switch ----------

$('enabled').addEventListener('change', e => set({ enabled: e.target.checked }));

// ---------- built-in lists ----------

async function renderBuiltin() {
  const info = await send({ type: 'getInfo' });
  const { disabledLists = [], enabledLists = [] } = await get(['disabledLists', 'enabledLists']);
  const box = $('builtinLists');
  box.replaceChildren();
  for (const list of info.lists) {
    const on = list.defaultOff ? enabledLists.includes(list.id) : !disabledLists.includes(list.id);
    const input = el('input', { type: 'checkbox', checked: on });
    input.addEventListener('change', async () => {
      // lists that are off by default are remembered in enabledLists, all others in disabledLists
      const key = list.defaultOff ? 'enabledLists' : 'disabledLists';
      const { [key]: cur = [] } = await get(key);
      const add = list.defaultOff ? input.checked : !input.checked;
      await set({ [key]: add ? [...new Set([...cur, list.id])] : cur.filter(id => id !== list.id) });
    });
    box.append(el('div', { className: 'item' },
      el('div', { className: 'main' },
        el('div', { className: 'name' }, list.name),
        el('div', { className: 'desc' },
          t('listStats', translatedDesc(list), num(list.rules), num(list.hide))),
        info.listUpdates?.[list.id] ? el('div', { className: 'desc' },
          t('listUpdateInfo', fmtDate(info.listUpdates[list.id].updated),
            num(info.listUpdates[list.id].added), num(info.listUpdates[list.id].removed))) : null),
      el('label', { className: 'switch' }, input, el('span'))));
  }
  $('listsInfo').textContent = t('listsInfo',
    info.listsUpdated ? new Date(info.listsUpdated).toLocaleDateString(I18n.locale()) : t('unknown'));
  $('ruleStat').textContent = t('ruleStat', num(info.dynamicRules), num(info.maxDynamicRules));
  const sl = info.scriptletUpdates;
  $('scriptletStat').textContent = sl?.updated
    ? t('scriptletUpdateInfo', fmtDate(sl.updated), num(sl.sites))
    : t('scriptletUpdateNone');
}

// ---------- lists by URL ----------

async function renderSubs() {
  const { subscriptions = [] } = await get('subscriptions');
  const box = $('subList');
  box.replaceChildren();
  if (!subscriptions.length) {
    box.append(el('div', { className: 'empty' }, t('subsEmpty')));
    return;
  }
  for (const sub of subscriptions) {
    const remove = el('button', { className: 'remove', title: t('remove'), textContent: '✕' });
    remove.addEventListener('click', async () => {
      const { subscriptions: cur = [] } = await get('subscriptions');
      await set({ subscriptions: cur.filter(s => s.url !== sub.url) });
    });
    box.append(el('div', { className: 'item' },
      el('div', { className: 'main' },
        el('div', { className: 'name' }, sub.title || sub.url),
        el('div', { className: 'desc' }, t('subStats', sub.url, num(sub.used), fmtDate(sub.updated))),
        sub.error ? el('div', { className: 'error' }, t('subError', sub.error)) : null),
      remove));
  }
}

$('subAdd').addEventListener('click', async () => {
  const url = $('subUrl').value.trim();
  if (!/^https?:\/\/.+/.test(url)) return showMsg('subMsg', t('subInvalidUrl'), false);
  $('subAdd').disabled = true;
  showMsg('subMsg', t('subLoading'), true);
  const res = await send({ type: 'addSubscription', url });
  $('subAdd').disabled = false;
  if (res?.error) return showMsg('subMsg', res.error, false);
  $('subUrl').value = '';
  showMsg('subMsg', t('subAdded', res.title, num(res.used)), true);
});

$('subUpdate').addEventListener('click', async () => {
  $('subUpdate').disabled = true;
  await send({ type: 'updateSubscriptions' });
  $('subUpdate').disabled = false;
});

// ---------- allowlist ----------

async function renderAllow() {
  const { allowlist = [] } = await get('allowlist');
  const box = $('allowList');
  box.replaceChildren();
  if (!allowlist.length) {
    box.append(el('div', { className: 'empty' }, t('allowEmpty')));
    return;
  }
  for (const domain of [...allowlist].sort()) {
    const remove = el('button', { className: 'remove', title: t('remove'), textContent: '✕' });
    remove.addEventListener('click', async () => {
      const { allowlist: cur = [] } = await get('allowlist');
      await set({ allowlist: cur.filter(d => d !== domain) });
    });
    box.append(el('div', { className: 'item' }, el('div', { className: 'main name' }, domain), remove));
  }
}

async function addAllow() {
  let value = $('allowInput').value.trim().toLowerCase();
  try { if (value.includes('/')) value = new URL(value.includes('://') ? value : 'https://' + value).hostname; } catch {}
  value = value.replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(value)) return;
  const { allowlist = [] } = await get('allowlist');
  if (!allowlist.includes(value)) await set({ allowlist: [...allowlist, value] });
  $('allowInput').value = '';
}
$('allowAdd').addEventListener('click', addAllow);
$('allowInput').addEventListener('keydown', e => { if (e.key === 'Enter') addAllow(); });

// ---------- simple domain lists (cosmetic off, pop-up killer) ----------

// Renders a list stored under `key` with a remove button per entry
async function renderDomainList(boxId, key, emptyKey, extraButton) {
  const { [key]: list = [] } = await get(key);
  const box = $(boxId);
  box.replaceChildren();
  if (!list.length) { box.append(el('div', { className: 'empty' }, t(emptyKey))); return; }
  for (const domain of [...list].sort()) {
    const remove = el('button', { className: 'remove', title: t('remove'), textContent: '✕' });
    remove.addEventListener('click', async () => {
      const { [key]: cur = [] } = await get(key);
      await set({ [key]: cur.filter(d => d !== domain) });
    });
    box.append(el('div', { className: 'item' }, el('div', { className: 'main name' }, domain),
      extraButton ? extraButton(domain) : null, remove));
  }
}

async function renderPopups() {
  const { popupKiller = true, popupLog = [] } = await get(['popupKiller', 'popupLog']);
  $('popupKiller').checked = popupKiller;

  // Blocked domain -> "allow" moves it to the allowed list
  await renderDomainList('autoBlockedList', 'autoBlocked', 'popupBlockedEmpty', domain => {
    const b = el('button', { className: 'btn', textContent: t('popupAllowBtn') });
    b.addEventListener('click', async () => {
      const { autoBlocked = [], popupAllow = [] } = await get(['autoBlocked', 'popupAllow']);
      await set({ autoBlocked: autoBlocked.filter(d => d !== domain), popupAllow: [...new Set([...popupAllow, domain])] });
    });
    return b;
  });
  await renderDomainList('popupAllowList', 'popupAllow', 'popupAllowEmpty');

  const box = $('popupLogList');
  box.replaceChildren();
  if (!popupLog.length) { box.append(el('div', { className: 'empty' }, t('popupLogEmpty'))); return; }
  for (const e of popupLog) {
    box.append(el('div', { className: 'item' }, el('div', { className: 'main' },
      el('div', { className: 'name' }, e.domain),
      el('div', { className: 'desc' }, t('popupLogEntry', fmtDate(e.time))))));
  }
}

$('popupKiller').addEventListener('change', e => set({ popupKiller: e.target.checked }));

// ---------- extras: switches, shortcuts ----------

const SETTING_DEFAULTS = { cookieReject: true, videoAdSkip: true, antiAdblock: true, stripParams: true, syncEnabled: false };

async function renderExtras() {
  const values = await get(SETTING_DEFAULTS);
  document.querySelectorAll('input[data-setting]').forEach(input => { input.checked = !!values[input.dataset.setting]; });
  const info = await send({ type: 'getInfo' });
  const box = $('shortcutList');
  box.replaceChildren();
  for (const c of info.commands || []) {
    if (c.name === '_execute_action') continue;
    box.append(el('div', { className: 'item' },
      el('div', { className: 'main name' }, c.description),
      c.shortcut ? el('kbd', { textContent: c.shortcut }) : el('span', { className: 'desc', textContent: t('shortcutNone') })));
  }
}

document.querySelectorAll('input[data-setting]').forEach(input => {
  input.addEventListener('change', () => set({ [input.dataset.setting]: input.checked }));
});
$('shortcutsBtn').addEventListener('click', () => send({ type: 'openShortcuts' }));

// ---------- statistics ----------

async function renderStats() {
  const stats = await send({ type: 'getStats' });
  const days = stats?.days || {};
  const total = Object.values(days).reduce((s, d) => s + d.blocked, 0);
  const popups = Object.values(days).reduce((s, d) => s + (d.popups || 0), 0);
  const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayKey = dayKey(new Date());
  const mb = total * (stats?.kbPerRequest || 25) / 1024;
  const minutes = total * (stats?.msPerRequest || 40) / 60000;

  const tile = (v, l) => el('div', { className: 'tile' }, el('div', { className: 'v', textContent: v }), el('div', { className: 'l', textContent: l }));
  $('statTiles').replaceChildren(
    tile(num(days[todayKey]?.blocked || 0), t('statsToday')),
    tile(num(total), t('statsTotal')),
    tile(num(popups), t('statsPopups')),
    tile(`≈ ${mb.toLocaleString(I18n.locale(), { maximumFractionDigits: 1 })} MB`, t('statsData')),
    tile(`≈ ${minutes.toLocaleString(I18n.locale(), { maximumFractionDigits: 1 })} min`, t('statsTime')));
  $('statNote').textContent = t('statsNote', stats?.since ? new Date(stats.since).toLocaleDateString(I18n.locale()) : '–');

  // last 14 days as bars
  const keys = [];
  for (let i = 13; i >= 0; i--) keys.push(dayKey(new Date(Date.now() - i * 86400000)));
  const max = Math.max(1, ...keys.map(k => days[k]?.blocked || 0));
  $('statBars').replaceChildren(...keys.map(k => {
    const v = days[k]?.blocked || 0;
    const bar = el('div', { className: 'bar', title: `${k}: ${num(v)}` }, el('span', { textContent: k.slice(8) + '.' }));
    bar.style.height = Math.max(2, Math.round(v / max * 100)) + '%';
    return bar;
  }));

}

$('statReset').addEventListener('click', async () => { await send({ type: 'resetStats' }); renderStats(); });

// ---------- list updates ----------

$('listsUpdate').addEventListener('click', async () => {
  $('listsUpdate').disabled = true;
  showMsg('listsMsg', t('listsUpdating'), true);
  const res = await send({ type: 'updateLists' });
  $('listsUpdate').disabled = false;
  if (res?.errors?.length) showMsg('listsMsg', t('listsUpdateErrors', res.errors.join('; ')), false);
  else showMsg('listsMsg', t('listsUpdated', num(res?.updated || 0)), true);
  renderBuiltin();
});

// ---------- site-specific data stored as hashes ----------
// The site names are not stored, so only the numbers can be shown.

async function renderPrivateLists() {
  const { hiddenElements = {}, cosmeticOffHashed = [] } = await get(['hiddenElements', 'cosmeticOffHashed']);
  const sites = Object.keys(hiddenElements).length;
  const elements = Object.values(hiddenElements).reduce((n, l) => n + l.length, 0);
  $('hiddenInfo').textContent = t('hiddenInfo', num(elements), num(sites));
  $('hiddenClear').hidden = !sites;
  $('cosmeticOffInfo').textContent = t('cosmeticOffInfo', num(cosmeticOffHashed.length));
  $('cosmeticOffClear').hidden = !cosmeticOffHashed.length;

  const { hiddenFilters = [] } = await get('hiddenFilters');
  $('hiddenListInfo').textContent = t('hiddenListInfo', num(hiddenFilters.length));
  $('hiddenListClear').hidden = !hiddenFilters.length;
}
$('hiddenClear').addEventListener('click', () => set({ hiddenElements: {} }));

// Moves the domain rules from the text field into the hidden list
$('hideFilters').addEventListener('click', async () => {
  // save what is typed first, so nothing gets lost
  await set({ customFilters: $('customText').value });
  if (!confirm(t('hideConfirm'))) return;
  const res = await send({ type: 'hideCustomFilters' });
  $('customText').value = (await get('customFilters')).customFilters || '';
  showMsg('hideMsg', res?.moved ? t('hideDone', num(res.moved)) : t('hideNothing'), !!res?.moved);
});
$('hiddenListClear').addEventListener('click', async () => {
  if (!confirm(t('hiddenListClearConfirm'))) return;
  await send({ type: 'clearHiddenFilters' });
});
$('cosmeticOffClear').addEventListener('click', () => set({ cosmeticOffHashed: [] }));

// ---------- own filters ----------

async function renderCustom() {
  const { customFilters = '' } = await get('customFilters');
  // Do not overwrite while the user is typing
  if (document.activeElement !== $('customText')) $('customText').value = customFilters;
}

$('customSave').addEventListener('click', async () => {
  const text = $('customText').value;
  const res = await send({ type: 'testFilters', text });
  await set({ customFilters: text });
  showMsg('customMsg',
    res.skipped ? t('customSavedSkipped', num(res.used), num(res.skipped)) : t('customSaved', num(res.used)),
    !res.skipped);
});

// ---------- backup ----------

$('exportBtn').addEventListener('click', async () => {
  const data = await get(['allowlist', 'customFilters', 'disabledLists', 'enabledLists', 'subscriptions', 'hashSalt', 'hiddenElements', 'cosmeticOffHashed']);
  const backup = {
    app: 'simple-ad-blocker', version: 2,
    allowlist: data.allowlist || [],
    customFilters: data.customFilters || '',
    disabledLists: data.disabledLists || [],
    enabledLists: data.enabledLists || [],
    // site-specific data only as hashes, together with the salt they were made with
    hashSalt: data.hashSalt || '',
    hiddenElements: data.hiddenElements || {},
    cosmeticOffHashed: data.cosmeticOffHashed || [],
    subscriptions: (data.subscriptions || []).map(s => s.url)
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `adblocker-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
});

$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'simple-ad-blocker') throw new Error(t('importNotBackup'));
    await set({
      allowlist: Array.isArray(data.allowlist) ? data.allowlist : [],
      customFilters: typeof data.customFilters === 'string' ? data.customFilters : '',
      disabledLists: Array.isArray(data.disabledLists) ? data.disabledLists : [],
      enabledLists: Array.isArray(data.enabledLists) ? data.enabledLists : [],
      ...(data.hashSalt ? { hashSalt: data.hashSalt,
        hiddenElements: data.hiddenElements && typeof data.hiddenElements === 'object' ? data.hiddenElements : {},
        cosmeticOffHashed: Array.isArray(data.cosmeticOffHashed) ? data.cosmeticOffHashed : [] } : {})
    });
    const { subscriptions = [] } = await get('subscriptions');
    for (const url of data.subscriptions || []) {
      if (!subscriptions.some(s => s.url === url)) await send({ type: 'addSubscription', url });
    }
    showMsg('backupMsg', t('importDone'), true);
  } catch (err) {
    showMsg('backupMsg', t('importFailed', err.message), false);
  }
  e.target.value = '';
});

// ---------- start ----------

async function renderAll() {
  const { enabled = true } = await get('enabled');
  $('enabled').checked = enabled;
  await Promise.all([renderBuiltin(), renderSubs(), renderAllow(), renderCustom(), renderPopups(),
    renderPrivateLists(), renderExtras(), renderStats(), renderDomainList('decoyList', 'decoyHosts', 'decoyEmpty')]);
}

let renderTimer = 0;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  // Rule counts change a moment later, when background.js has applied the rules.
  // Several changes in a row only redraw the page once.
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderAll, 600);
});

// Translated list description (falls back to the text from the list data)
function translatedDesc(list) {
  const key = 'listDesc_' + list.id;
  const text = t(key);
  return text === key ? list.description : text;
}

// ---------- language ----------

$('language').addEventListener('change', async e => {
  await set({ language: e.target.value });
  location.reload();
});

(async () => {
  await I18n.load();
  I18n.apply();
  const { language = 'auto' } = await get('language');
  $('language').value = language;
  renderAll();
})();
