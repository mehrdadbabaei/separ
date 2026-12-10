// Popup: switch for this site, switch for everything, element picker, settings.

const $ = id => document.getElementById(id);

async function init() {
  await I18n.load();
  I18n.apply();
  const t = I18n.t;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let host = null;
  try {
    const url = new URL(tab.url);
    if (url.protocol === 'http:' || url.protocol === 'https:') host = url.hostname;
  } catch { /* no url */ }

  const state = await chrome.runtime.sendMessage({ type: 'getState', host });

  $('globalToggle').checked = state.enabled;
  $('globalToggle').addEventListener('change', async e => {
    await chrome.storage.local.set({ enabled: e.target.checked });
    reloadAndClose(tab);
  });

  $('options').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });

  // Pause
  const paused = !!state.pausedUntil;
  $('pauseButtons').classList.toggle('hidden', paused || !state.enabled);
  $('resume').classList.toggle('hidden', !paused);
  $('pauseText').classList.toggle('paused', paused);
  $('pauseText').textContent = !paused ? '' : state.pausedUntil === 'session'
    ? t('pausedSession')
    : t('pausedUntil', new Date(state.pausedUntil).toLocaleTimeString(I18n.locale(), { hour: '2-digit', minute: '2-digit' }));
  const pause = minutes => async () => {
    await chrome.runtime.sendMessage({ type: 'pause', minutes });
    reloadAndClose(tab);
  };
  $('pause5').addEventListener('click', pause(5));
  $('pauseSession').addEventListener('click', pause('session'));
  $('resume').addEventListener('click', pause(0));
  $('today').textContent = t('blockedToday', I18n.num(state.blockedToday));

  if (!host) {
    $('siteBox').classList.add('hidden');
    $('noSite').classList.remove('hidden');
    $('pick').disabled = true;
    $('requests').disabled = true;
    $('fix').disabled = true;
    return;
  }

  $('host').textContent = host.replace(/^www\./, '');
  $('count').textContent = await blockedCount(tab.id);

  const active = state.enabled && !state.siteAllowed && !paused;
  $('siteToggle').checked = active;
  $('siteToggle').disabled = !state.enabled;
  $('status').textContent = !state.enabled
    ? t('statusOffAll')
    : paused ? t('statusPaused')
    : state.siteAllowed ? t('statusOffSite') : t('statusOn');
  $('status').classList.toggle('on', active);
  $('countBox').classList.toggle('hidden', !active);

  // Element hiding is off on this site (saved by the repair assistant)
  $('cosmeticBox').classList.toggle('hidden', !(active && state.cosmeticOff));
  $('cosmeticOn').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'cosmeticOn', host });
    await chrome.tabs.reload(tab.id);
    window.close();
  });

  $('siteToggle').addEventListener('change', async () => {
    await chrome.runtime.sendMessage({ type: 'toggleSite', host });
    reloadAndClose(tab);
  });

  // "Site broken?" assistant: opens in the side panel next to the page
  // (no await before sidePanel.open, it must run directly in the click)
  $('fix').addEventListener('click', () => {
    const path = `pages/fix.html?tab=${tab.id}`;
    const inWindow = () => chrome.windows.create({ url: chrome.runtime.getURL(path), type: 'popup', width: 420, height: 680 })
      .then(() => window.close());
    if (chrome.sidePanel?.open) {
      chrome.sidePanel.setOptions({ tabId: tab.id, path, enabled: true });
      chrome.sidePanel.open({ tabId: tab.id }).then(() => window.close(), inWindow);
    } else {
      inWindow();
    }
  });

  $('requests').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL(`pages/requests.html?tab=${tab.id}`) });
    window.close();
  });

  $('pick').disabled = !active;
  $('pick').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'startPicker', tabId: tab.id });
    window.close();
  });
}

// Number of blocked requests in this tab. getBadgeText() only returns a
// placeholder for the automatic counter, so the matched rules are asked
// directly (allowed for the active tab thanks to the activeTab permission).
async function blockedCount(tabId) {
  try {
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
    return I18n.num(rulesMatchedInfo.length);
  } catch {
    const badge = await chrome.action.getBadgeText({ tabId });
    return /^\d+$/.test(badge) ? badge : '–';
  }
}

// Reload the tab so the change applies to the whole page
function reloadAndClose(tab) {
  setTimeout(() => { chrome.tabs.reload(tab.id); window.close(); }, 400);
}

init();
