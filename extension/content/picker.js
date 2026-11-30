// Element picker: lets the user click an element on the page to block it.
// Injected into the current tab by background.js (popup button or right-click menu).

(() => {
  if (window.__sabPickerActive) return;
  window.__sabPickerActive = true;

  // Texts in the chosen language, passed in by background.js before this file runs
  const S = window.__sabStrings || {};
  const tx = (key, fallback) => S[key] || fallback;
  const html = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const Z = 2147483647;
  const root = document.createElement('div');
  root.style.cssText = `all:initial;position:fixed;inset:0;z-index:${Z};pointer-events:none;`;
  const shadow = root.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
      .box { position: fixed; background: rgba(15,118,110,.25); outline: 2px solid #0f766e;
             pointer-events: none; transition: all .05s; }
      .panel { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%);
               width: min(560px, calc(100vw - 32px)); background: #1f2328; color: #f0f0f0;
               border-radius: 10px; padding: 12px 14px; box-shadow: 0 6px 24px rgba(0,0,0,.4);
               pointer-events: auto; font-size: 13px; }
      .title { font-weight: 600; margin-bottom: 6px; }
      .hint { color: #aab; margin-bottom: 8px; }
      input { width: 100%; padding: 6px 8px; border-radius: 6px; border: 1px solid #444;
              background: #111; color: #fff; font-family: Consolas, monospace; font-size: 12px; }
      .row { display: flex; gap: 8px; margin-top: 10px; align-items: center; }
      .count { flex: 1; color: #aab; }
      button { border: 0; border-radius: 6px; padding: 7px 12px; cursor: pointer; font-size: 13px; }
      .primary { background: #0f766e; color: #fff; }
      .primary:disabled { opacity: .4; cursor: default; }
      .secondary { background: #3a3f45; color: #fff; }
    </style>
    <div class="box" hidden></div>
    <div class="panel" dir="${S.rtl ? 'rtl' : 'ltr'}">
      <div class="title">${html(tx('pickerTitle', 'Block element'))}</div>
      <div class="hint">${html(tx('pickerHint', 'Click the ad. Esc cancels.'))}</div>
      <input class="sel" placeholder="${html(tx('pickerPlaceholder', ''))}" spellcheck="false">
      <div class="row">
        <span class="count"></span>
        <button class="secondary bigger" title="${html(tx('pickerBiggerTitle', ''))}">${html(tx('pickerBigger', 'Larger'))}</button>
        <button class="secondary cancel">${html(tx('pickerCancel', 'Cancel'))}</button>
        <button class="primary block" disabled>${html(tx('pickerBlock', 'Block'))}</button>
      </div>
    </div>`;
  (document.body || document.documentElement).appendChild(root);

  const box = shadow.querySelector('.box');
  const panel = shadow.querySelector('.panel');
  const input = shadow.querySelector('.sel');
  const count = shadow.querySelector('.count');
  const blockBtn = shadow.querySelector('.block');
  let hovered = null, chosen = null;

  // Class names that look generated (random letters/numbers) are left out,
  // because they change with every page load.
  const looksRandom = s => /\d{3,}|[a-z]+[A-Z][a-z]+[A-Z]|^[a-zA-Z0-9_-]{12,}$|__|^css-|^sc-|^jsx-/.test(s);
  const esc = s => CSS.escape(s);

  function part(el) {
    let s = el.tagName.toLowerCase();
    if (el.id && !looksRandom(el.id)) return `${s}#${esc(el.id)}`;
    const classes = [...el.classList].filter(c => !looksRandom(c)).slice(0, 3);
    if (classes.length) s += classes.map(c => '.' + esc(c)).join('');
    return s;
  }

  function selectorFor(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement && parts.length < 5) {
      const p = part(node);
      parts.unshift(p);
      const sel = parts.join(' > ');
      try {
        if (p.includes('#') || document.querySelectorAll(sel).length === 1) return sel;
      } catch { /* keep going */ }
      node = node.parentElement;
    }
    // Still not unique: add the position of the element
    if (el.parentElement) {
      const idx = [...el.parentElement.children].filter(c => c.tagName === el.tagName).indexOf(el) + 1;
      const base = parts.join(' > ');
      return `${base}:nth-of-type(${idx})`;
    }
    return parts.join(' > ');
  }

  function show(el) {
    if (!el) { box.hidden = true; return; }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    box.hidden = false;
  }

  function updateCount() {
    try {
      const n = document.querySelectorAll(input.value).length;
      count.textContent = n === 1 ? tx('pickerCountOne', '1') : tx('pickerCountMany', '$1').split('$1').join(n);
      blockBtn.disabled = n === 0;
    } catch {
      count.textContent = tx('pickerInvalid', '!');
      blockBtn.disabled = true;
    }
  }

  function choose(el) {
    chosen = el;
    input.value = selectorFor(el);
    show(el);
    updateCount();
  }

  function isOwn(e) { return e.composedPath().includes(root); }

  function onMove(e) {
    if (chosen || isOwn(e)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (el && el !== hovered && el !== root) { hovered = el; show(el); }
  }

  function onClick(e) {
    if (isOwn(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (el && el !== root) choose(el);
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }

  function close() {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    root.remove();
    window.__sabPickerActive = false;
  }

  shadow.querySelector('.cancel').addEventListener('click', close);
  shadow.querySelector('.bigger').addEventListener('click', () => {
    const base = chosen || hovered;
    if (base && base.parentElement && base.parentElement !== document.body) choose(base.parentElement);
  });
  input.addEventListener('input', () => {
    updateCount();
    try { show(document.querySelector(input.value)); } catch { show(null); }
  });
  blockBtn.addEventListener('click', async () => {
    const selector = input.value.trim();
    if (!selector) return;
    await chrome.runtime.sendMessage({ type: 'pickerAdd', host: location.hostname, selector });
    close();
  });
  panel.addEventListener('click', e => e.stopPropagation());

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
})();
