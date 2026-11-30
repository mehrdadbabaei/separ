// "Site broken?" assistant (side panel, fix.html?tab=<tabId>).
// Finds out step by step which part of the blocker breaks a site:
//  1. everything off for this site      -> works? otherwise the blocker is not the cause
//  2. only element hiding off           -> works? then element hiding is the cause
//  3. network: the blocked addresses of the page are allowed half by half
//     (binary search) until the one address is found that the site needs
//  4. check whether element hiding can stay on together with that address
// At the end only the smallest exception is saved.

const $ = id => document.getElementById(id);
const t = (...a) => I18n.t(...a);
const tabId = Number(new URLSearchParams(location.search).get('tab'));
let site = '';
let stepNo = 0;
let finished = false;

// ---------- helpers ----------

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter(c => c != null && c !== false));
  return e;
}

function show(...nodes) { $('card').replaceChildren(...nodes.filter(n => n != null)); }

function working(text) {
  show(el('p', { className: 'text' }, el('span', { className: 'spinner' }), text));
}

// Ask the user a yes/no question; resolves true/false
function ask(stepText, info) {
  stepNo++;
  return new Promise(resolve => {
    const yes = el('button', { className: 'yes', textContent: t('fixYes') });
    const no = el('button', { textContent: t('fixNo') });
    yes.onclick = () => resolve(true);
    no.onclick = () => resolve(false);
    show(
      el('div', { className: 'step' }, t('fixStep', stepNo)),
      el('p', { className: 'text' }, stepText),
      info || null,
      el('div', { className: 'question' }, t('fixQuestion')),
      el('div', { className: 'buttons' }, yes, no));
  });
}

// Apply a test mode for this site and reload the page
async function testMode(mode, text) {
  working(text);
  await chrome.runtime.sendMessage({ type: 'fixSet', tabId, site, ...mode });
  await reloadAndWait();
}

function reloadAndWait() {
  return new Promise(resolve => {
    let done = false;
    const finish = () => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(listener); setTimeout(resolve, 1500); };
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.reload(tabId).catch(finish);
    setTimeout(finish, 20000); // pages that never finish loading
  });
}

async function blockedHosts() {
  const log = await chrome.runtime.sendMessage({ type: 'getRequestLog', tabId });
  const hosts = new Set((log?.entries || []).filter(e => e.status === 'blocked').map(e => e.host));
  return [...hosts].sort();
}

const codeList = hosts => el('ul', {}, ...hosts.map(h => el('li', {}, el('code', { textContent: h }))));

// ---------- result screens ----------

function result(kind, hosts = []) {
  const texts = {
    notUs: t('fixResultNotUs'),
    cosmetic: t('fixResultCosmetic'),
    hosts: t('fixResultHosts'),
    hostsCosmetic: t('fixResultHostsCosmetic'),
    decoy: t('fixResultDecoy'),
    decoyCosmetic: t('fixResultDecoyCosmetic'),
    all: t('fixResultAll')
  };
  const nodes = [el('div', { className: 'step' }, t('fixDone')), el('p', { className: 'text' }, texts[kind])];
  if (hosts.length) nodes.push(codeList(hosts));

  if (kind === 'notUs') {
    const ok = el('button', { className: 'primary', textContent: t('fixClose') });
    ok.onclick = () => endSession(true);
    nodes.push(el('div', { className: 'buttons' }, ok));
  } else {
    const save = el('button', { className: 'primary', textContent: t('fixSave') });
    const discard = el('button', { textContent: t('fixDiscard') });
    save.onclick = async () => {
      save.disabled = discard.disabled = true;
      await chrome.runtime.sendMessage({ type: 'fixSave', site, kind, hosts });
      finished = true;
      await reloadAndWait();
      show(el('div', { className: 'step' }, t('fixDone')), el('p', { className: 'text' }, t('fixSaved')));
      $('cancel').textContent = t('fixClose');
    };
    discard.onclick = () => endSession(true);
    nodes.push(el('div', { className: 'buttons' }, save, discard));
  }
  show(...nodes);
}

async function endSession(reload) {
  finished = true;
  await chrome.runtime.sendMessage({ type: 'fixClear' });
  if (reload) await chrome.tabs.reload(tabId).catch(() => {});
  window.close();
}

// ---------- the test sequence ----------

async function run() {
  // 1. Everything off
  await testMode({ allowAll: true, cosmetic: false }, t('fixTestingAll'));
  if (!await ask(t('fixStepAll'))) return result('notUs');

  // 2. Only element hiding off, network blocking on
  await testMode({ allowAll: false, cosmetic: false }, t('fixTestingCosmetic'));
  if (await ask(t('fixStepCosmetic'))) return result('cosmetic');

  // 3. Network: find the needed address among the blocked ones
  const candidates = await blockedHosts();
  if (!candidates.length) return result('all');

  // 3a. First try decoys: the page gets empty files instead of the ad scripts.
  //     It believes the ads were loaded, but no ads or pop-ups appear.
  await testMode({ allowAll: false, cosmetic: false, decoyHosts: candidates }, t('fixTestingDecoy', candidates.length));
  if (await ask(t('fixStepDecoy', candidates.length), codeList(candidates))) {
    const needed = await bisect(candidates, 'decoy');
    if (needed) {
      await testMode({ allowAll: false, cosmetic: true, decoyHosts: needed }, t('fixTestingFinal'));
      if (await ask(t('fixStepFinalDecoy'), codeList(needed))) return result('decoy', needed);
      return result('decoyCosmetic', needed);
    }
  }

  // 3b. Decoys are not enough: really allow the needed address
  const needed = await bisect(candidates, 'allow');
  if (!needed) return result('all');

  // 4. Can element hiding stay on?
  await testMode({ allowAll: false, cosmetic: true, allowHosts: needed }, t('fixTestingFinal'));
  if (await ask(t('fixStepFinal'), codeList(needed))) return result('hosts', needed);
  return result('hostsCosmetic', needed);
}

// Test mode for a set of addresses: decoy (empty files) or allow (the real files)
const hostsMode = (mode, hosts) => (mode === 'decoy'
  ? { allowAll: false, cosmetic: false, decoyHosts: hosts }
  : { allowAll: false, cosmetic: false, allowHosts: hosts });

// Binary search over the blocked addresses (element hiding stays off meanwhile)
async function bisect(list, mode) {
  if (list.length === 1) return list;
  const half = list.slice(0, Math.ceil(list.length / 2));
  const rest = list.slice(half.length);
  const testing = n => t(mode === 'decoy' ? 'fixTestingDecoy' : 'fixTestingHosts', n);
  const step = (n, total) => t(mode === 'decoy' ? 'fixStepDecoyPart' : 'fixStepHosts', n, total);

  await testMode(hostsMode(mode, half), testing(half.length));
  if (await ask(step(half.length, list.length), codeList(half))) return bisect(half, mode);

  await testMode(hostsMode(mode, rest), testing(rest.length));
  if (await ask(step(rest.length, list.length), codeList(rest))) return bisect(rest, mode);

  // Neither half alone helps: the site needs addresses from both halves
  if (mode === 'decoy') return list; // all of them together worked already
  await testMode(hostsMode(mode, list), testing(list.length));
  if (await ask(step(list.length, list.length), codeList(list))) return list;
  return null;
}

// ---------- start ----------

(async () => {
  await I18n.load();
  I18n.apply();
  $('cancel').onclick = () => endSession(true);

  const tab = await chrome.tabs.get(tabId).catch(() => null);
  try { site = new URL(tab.url).hostname.replace(/^www\./, ''); } catch { /* no site */ }
  if (!tab || !site || !tab.url.startsWith('http')) {
    show(el('p', { className: 'text' }, t('fixNoSite')));
    return;
  }
  $('site').textContent = site;

  const start = el('button', { className: 'primary', textContent: t('fixStart') });
  start.onclick = () => run().catch(e => show(el('p', { className: 'text' }, String(e))));
  show(el('p', { className: 'text' }, t('fixIntro')), el('div', { className: 'buttons' }, start));
})();

// Panel closed in the middle: switch the test mode off again
window.addEventListener('pagehide', () => {
  if (!finished) chrome.runtime.sendMessage({ type: 'fixClear' });
});
