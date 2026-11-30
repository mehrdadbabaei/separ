// Warning page for dangerous sites (malware / phishing lists).
// The blocked address is asked from background.js, which remembers the last
// navigation of each tab.

const $ = id => document.getElementById(id);

(async () => {
  await I18n.load();
  I18n.apply();
  // ?reason=adult: blocked by the adult content list, not because it is dangerous
  if (new URLSearchParams(location.search).get('reason') === 'adult') {
    document.body.classList.add('adult');
    for (const [id, key] of [['title', 'adultTitle'], ['text', 'adultText'], ['small', 'adultSmall']]) {
      document.getElementById(id).textContent = I18n.t(key);
    }
    document.title = I18n.t('adultTitle');
    document.getElementById('back').textContent = I18n.t('adultBack');
  }
  const { url } = await chrome.runtime.sendMessage({ type: 'getBlockedUrl' }) || {};
  $('url').textContent = url || '';

  $('back').onclick = () => {
    if (history.length > 2) history.go(-2); // -1 would be the dangerous page again
    else window.close();
  };
  $('proceed').hidden = !url;
  $('proceed').onclick = async () => {
    await chrome.runtime.sendMessage({ type: 'allowDangerous', url });
    location.replace(url);
  };
})();
