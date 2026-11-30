// Translations (German / English).
// The texts live in _locales/<lang>/messages.json. The language is the browser
// language, or the one chosen in the settings (storage key "language").
// chrome.i18n itself cannot switch languages, so the files are loaded here.

(function (global) {
  const SUPPORTED = ['de', 'en', 'fa'];
  const RTL = ['fa'];
  let dict = {};
  let lang = 'en';

  function browserLang() {
    const ui = (chrome.i18n.getUILanguage() || 'en').toLowerCase().slice(0, 2);
    return SUPPORTED.includes(ui) ? ui : 'en';
  }

  async function load() {
    let chosen = 'auto';
    try { ({ language: chosen = 'auto' } = await chrome.storage.local.get('language')); } catch { /* default */ }
    lang = SUPPORTED.includes(chosen) ? chosen : browserLang();
    const res = await fetch(chrome.runtime.getURL(`_locales/${lang}/messages.json`));
    const json = await res.json();
    dict = {};
    for (const [key, value] of Object.entries(json)) dict[key] = value.message;
    return lang;
  }

  // t('subAdded', 'EasyList', 42) -> replaces $1, $2, ...
  function t(key, ...subs) {
    let msg = dict[key];
    if (msg == null) return key;
    subs.forEach((s, i) => { msg = msg.split('$' + (i + 1)).join(String(s)); });
    return msg;
  }

  // Fills elements marked with data-i18n (text), data-i18n-html (trusted own
  // texts with links/code), data-i18n-placeholder and data-i18n-title.
  function apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach(e => { e.textContent = t(e.dataset.i18n); });
    root.querySelectorAll('[data-i18n-html]').forEach(e => { e.innerHTML = t(e.dataset.i18nHtml); });
    root.querySelectorAll('[data-i18n-placeholder]').forEach(e => { e.placeholder = t(e.dataset.i18nPlaceholder); });
    root.querySelectorAll('[data-i18n-title]').forEach(e => { e.title = t(e.dataset.i18nTitle); });
    if (root.documentElement) {
      root.documentElement.lang = lang;
      root.documentElement.dir = RTL.includes(lang) ? 'rtl' : 'ltr';
    }
  }

  const locale = () => ({ de: 'de-DE', fa: 'fa-IR' }[lang] || 'en-US');
  const isRtl = () => RTL.includes(lang);
  const num = n => (n || 0).toLocaleString(locale());

  // All texts of one group, e.g. strings('picker') -> { pickerTitle: ..., ... }
  function strings(prefix) {
    return Object.fromEntries(Object.entries(dict).filter(([k]) => k.startsWith(prefix)));
  }

  global.I18n = { load, t, apply, locale, num, strings, isRtl, get lang() { return lang; } };
})(typeof self !== 'undefined' ? self : window);
