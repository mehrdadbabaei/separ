// Scriptlets: small counter-scripts from the filter lists (uBlock / AdGuard
// syntax "example.com##+js(name, args...)"). They run inside the page (MAIN
// world) before the page's own scripts and switch off ad blocker detection,
// pop-up openers and similar things on that one site.
// The built-in rules come from data/scriptlets/bNN.js (window.__sepSL), which is
// read once and removed again, so the page cannot see it.
// Newer rules from the weekly list update are passed by background.js, which
// starts the same engine directly with the data (one call, as early as possible).

(function (global) {
// The whole engine is one self-contained function (background.js sends it to
// pages with chrome.scripting.executeScript, so it must not use outside names)
function separScriptletEngine(DATA) {
  if (!DATA) return;

  // Rules for this host and its parent domains
  const host = location.hostname.replace(/^www\./, '');
  const parts = host.split('.');
  const todo = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const list = DATA[parts.slice(i).join('.')];
    if (list) todo.push(...list);
  }
  // Rules written as "name.*": the site under any ending (name.com, name.co.uk ...)
  const cuts = [1];
  if (parts.length > 2 && parts[parts.length - 1].length === 2 &&
      ['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne'].includes(parts[parts.length - 2])) cuts.push(2);
  for (const cut of cuts) {
    const rest = parts.slice(0, parts.length - cut);
    for (let i = 0; i < rest.length; i++) {
      const list = DATA[rest.slice(i).join('.') + '.*'];
      if (list) todo.push(...list);
    }
  }
  if (!todo.length) return;

  // ---------- helpers ----------
  const toRegex = s => {
    if (!s) return /^/;
    const m = s.match(/^\/(.+)\/([gimsu]*)$/);
    if (m) { try { return new RegExp(m[1], m[2]); } catch { return /(?!)/; } }
    return new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  };
  const VALUES = {
    undefined: undefined, false: false, true: true, null: null, '': '', noopFunc: function () {},
    trueFunc: () => true, falseFunc: () => false, emptyObj: {}, emptyArr: [], emptyStr: '',
    yes: 'yes', no: 'no', '-1': -1, '0': 0, '1': 1, '': ''
  };
  const toValue = v => {
    if (v in VALUES) return typeof VALUES[v] === 'object' && VALUES[v] ? (Array.isArray(VALUES[v]) ? [] : {}) : VALUES[v];
    if (/^\d+$/.test(v)) return Number(v);
    if (/^'.*'$/.test(v)) return v.slice(1, -1);
    return undefined;
  };
  const errorName = 'SeparStop' + Math.random().toString(36).slice(2);
  const stop = () => { throw new ReferenceError(errorName); };
  // Hide our errors from the console / error handlers
  window.addEventListener('error', e => { if (String(e.message).includes(errorName)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

  // Defines a property along a dotted path ("a.b.c"), also when the parents appear later
  function trapChain(path, onDefine) {
    const keys = path.split('.');
    const walk = (owner, i) => {
      const key = keys[i];
      if (i === keys.length - 1) { onDefine(owner, key); return; }
      let value = owner[key];
      if (value instanceof Object) { walk(value, i + 1); return; }
      // Another rule (or youtube.js) already watches this property: keep its
      // getter/setter and add ours behind it, so all rules work together
      const old = Object.getOwnPropertyDescriptor(owner, key);
      if (old && old.get && old.set && old.configurable) {
        try {
          Object.defineProperty(owner, key, {
            configurable: true,
            get: old.get,
            set(v) {
              old.set.call(this, v);
              const cur = old.get.call(this);
              if (cur instanceof Object) walk(cur, i + 1);
            }
          });
        } catch { /* not configurable */ }
        return;
      }
      try {
        Object.defineProperty(owner, key, {
          configurable: true,
          get: () => value,
          set: v => { value = v; if (v instanceof Object) walk(v, i + 1); }
        });
      } catch { /* not configurable */ }
    };
    walk(window, 0);
  }

  const S = {
    // set-constant(path, value): a property always has this value
    'set-constant'(path, value) {
      const v = toValue(value);
      if (v === undefined && value !== 'undefined') return;
      trapChain(path, (owner, key) => {
        try { Object.defineProperty(owner, key, { configurable: false, get: () => v, set: () => {} }); } catch {}
      });
    },
    // abort-on-property-read(path): reading the property stops the script
    'abort-on-property-read'(path) {
      trapChain(path, (owner, key) => {
        try { Object.defineProperty(owner, key, { configurable: false, get: stop, set: () => {} }); } catch {}
      });
    },
    // abort-on-property-write(path): setting the property stops the script
    'abort-on-property-write'(path) {
      trapChain(path, (owner, key) => {
        try { Object.defineProperty(owner, key, { configurable: false, get: () => undefined, set: stop }); } catch {}
      });
    },
    // abort-current-script(path, search): stop a script that reads path and contains search
    'abort-current-script'(path, search) {
      const re = toRegex(search);
      const thisScript = document.currentScript;
      trapChain(path, (owner, key) => {
        let value = owner[key];
        const check = () => {
          const s = document.currentScript;
          if (s && s !== thisScript && re.test(s.src || s.textContent)) stop();
        };
        try {
          Object.defineProperty(owner, key, {
            configurable: true,
            get() { check(); return value; },
            set(v) { check(); value = v; }
          });
        } catch {}
      });
    },
    // no-window-open-if(search): block window.open (pop-ups) for matching addresses
    'no-window-open-if'(search = '') {
      const not = search.startsWith('!');
      const re = toRegex(not ? search.slice(1) : search);
      window.open = new Proxy(window.open, {
        apply(target, thisArg, args) {
          const match = re.test(String(args[0] || ''));
          if (match !== not) return null;
          return Reflect.apply(target, thisArg, args);
        }
      });
    },
    // no-setTimeout-if(search, delay) / no-setInterval-if
    'no-setTimeout-if'(search = '', delay = '') { timerDefuser('setTimeout', search, delay); },
    'no-setInterval-if'(search = '', delay = '') { timerDefuser('setInterval', search, delay); },
    // addEventListener-defuser(type, search, ['elements', where]): ignore matching event listeners.
    // "elements" limits the rule to listeners set on the window, the document or on
    // elements matching a selector. Without that limit a rule like (click, [native code])
    // would switch off every bound click handler of the page, e.g. a video player's menus.
    'addEventListener-defuser'(type = '', search = '', ...extra) {
      const reType = toRegex(type), reFn = toRegex(search);
      let where = '';
      for (let i = 0; i + 1 < extra.length; i += 2) if (extra[i] === 'elements') where = String(extra[i + 1] || '');
      const onTarget = el => {
        if (!where) return true;
        if (where === 'window') return el === window;
        if (where === 'document') return el === document;
        try { return el instanceof Element && el.matches(where); } catch { return false; }
      };
      EventTarget.prototype.addEventListener = new Proxy(EventTarget.prototype.addEventListener, {
        apply(target, thisArg, args) {
          if (reType.test(String(args[0])) && reFn.test(String(args[1])) && onTarget(thisArg)) return undefined;
          return Reflect.apply(target, thisArg, args);
        }
      });
    },
    // prevent-fetch(props, responseBody): matching fetch() calls get an empty answer.
    // AdGuard's version answers "{}" by default (pages often read the answer as
    // JSON; an empty text then breaks them, e.g. x.com), uBlock's no-fetch-if "".
    'prevent-fetch'(props = '', body = 'emptyObj') { fetchBlocker(props, body); },
    'no-fetch-if'(props = '', body = '') { fetchBlocker(props, body); },
    // no-xhr-if(props): matching XMLHttpRequests are answered empty
    'no-xhr-if'(props = '') {
      const re = toRegex(props.replace(/^url:/, ''));
      const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
      const blocked = new WeakSet();
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        if (props === '*' || re.test(String(url))) blocked.add(this);
        return open.call(this, method, url, ...rest);
      };
      XMLHttpRequest.prototype.send = function (...args) {
        if (!blocked.has(this)) return send.apply(this, args);
        Object.defineProperties(this, { readyState: { value: 4 }, status: { value: 200 }, responseText: { value: '' }, response: { value: '' } });
        setTimeout(() => { this.dispatchEvent(new Event('readystatechange')); this.dispatchEvent(new Event('load')); this.dispatchEvent(new Event('loadend')); }, 1);
      };
    },
    // json-prune(paths): remove properties from parsed JSON (e.g. ad data)
    'json-prune'(paths = '', needed = '') {
      const prune = makePruner(paths, needed);
      JSON.parse = new Proxy(JSON.parse, { apply: (t, th, a) => prune(Reflect.apply(t, th, a)) });
      Response.prototype.json = new Proxy(Response.prototype.json, { apply: (t, th, a) => Reflect.apply(t, th, a).then(prune) });
    },
    // json-prune-fetch-response / json-prune-xhr-response(paths, needed, urlPattern):
    // remove keys from JSON answers of matching addresses before the page reads them
    'json-prune-fetch-response'(paths = '', needed = '', urlPattern = '') {
      if (!paths) return;
      const prune = makePruner(paths, needed);
      responseFilter(urlPattern, text => {
        let data;
        try { data = JSON.parse(text); } catch { return text; }
        const before = JSON.stringify(data);
        const after = JSON.stringify(prune(data));
        return after === before ? text : after;
      });
    },
    // remove-node-text(nodeName, search): remove matching text nodes (inline ad scripts)
    'remove-node-text'(nodeName = '', search = '') {
      const reNode = toRegex(nodeName), reText = toRegex(search);
      const clean = node => {
        if (node.nodeType === 3 && node.parentNode && reNode.test(node.parentNode.nodeName.toLowerCase()) && reText.test(node.textContent)) setScriptText(node.parentNode, '');
        else if (node.nodeType === 1 && reNode.test(node.nodeName.toLowerCase()) && reText.test(node.textContent)) setScriptText(node, '');
      };
      new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(clean)))
        .observe(document, { childList: true, subtree: true });
    },
    // replace-node-text(nodeName, textMatch, pattern, replacement): change the text of
    // matching inline scripts BEFORE they run, e.g. switch off an ad blocker
    // "punishment" or rename the player's ad settings ("adv_" -> "noadv_")
    'replace-node-text'(nodeName = '', textMatch = '', pattern = '', replacement = '') {
      if (!pattern) return;
      const reNode = toRegex(nodeName), reText = toRegex(textMatch);
      const m = pattern.match(/^\/(.+)\/([gimsu]*)$/);
      let rePattern;
      try { rePattern = m ? new RegExp(m[1], m[2].includes('g') ? m[2] : m[2] + 'g') : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'); }
      catch { return; }
      const done = new WeakSet(); // each element only once (the new text may match again)
      const fix = node => {
        const el = node.nodeType === 3 ? node.parentNode : node;
        if (!el || el.nodeType !== 1 || done.has(el) || !reNode.test(el.nodeName.toLowerCase())) return;
        const text = el.textContent;
        if (!text || !reText.test(text)) return;
        done.add(el);
        const changed = text.replace(rePattern, replacement);
        if (changed !== text) setScriptText(el, changed);
      };
      document.querySelectorAll(nodeName && /^[a-z]+$/i.test(nodeName) ? nodeName : '*').forEach(fix);
      new MutationObserver(ms => ms.forEach(mu => mu.addedNodes.forEach(fix)))
        .observe(document, { childList: true, subtree: true });
    },
    // remove-attr(attrs, selector) / remove-class(classes, selector)
    'remove-attr'(attrs = '', selector = '') { domFixer(el => attrs.split('|').forEach(a => el.removeAttribute(a.trim())), selector || attrs.split('|').map(a => `[${a.trim()}]`).join(',')); },
    'remove-class'(classes = '', selector = '') { domFixer(el => classes.split('|').forEach(c => el.classList.remove(c.trim())), selector || classes.split('|').map(c => '.' + c.trim()).join(',')); },
    // abort-on-stack-trace(path, stack): stop when path is used from matching code
    'abort-on-stack-trace'(path, search) {
      const re = toRegex(search);
      trapChain(path, (owner, key) => {
        let value = owner[key];
        const check = () => { if (re.test(new Error().stack || '')) stop(); };
        try { Object.defineProperty(owner, key, { configurable: true, get() { check(); return value; }, set(v) { check(); value = v; } }); } catch {}
      });
    },
    // set-cookie(name, value)
    'set-cookie'(name, value) {
      if (!/^[\w.-]+$/.test(name)) return;
      const v = { true: 'true', false: 'false', yes: 'yes', no: 'no', ok: 'ok', '0': '0', '1': '1', accept: 'accept', reject: 'reject' }[value];
      if (v !== undefined) document.cookie = `${name}=${v}; path=/; max-age=31536000`;
    },
    // set-local-storage-item(key, value)
    'set-local-storage-item'(key, value) {
      const v = toValue(value);
      try { if (value === '$remove$') localStorage.removeItem(key); else if (v !== undefined) localStorage.setItem(key, String(v)); } catch {}
    },
    // nowebrtc: WebRTC is often used to get around ad blockers
    nowebrtc() {
      const Fake = function () { this.close = () => {}; this.createDataChannel = () => ({ close() {} }); this.createOffer = () => Promise.resolve({}); this.setLocalDescription = () => Promise.resolve(); };
      try { window.RTCPeerConnection = Fake; window.webkitRTCPeerConnection = Fake; } catch {}
    },
    // noeval-if(search): block eval() of matching code
    'noeval-if'(search = '') {
      const re = toRegex(search);
      window.eval = new Proxy(window.eval, { apply: (t, th, a) => (re.test(String(a[0])) ? undefined : Reflect.apply(t, th, a)) });
    },
    // nano-setTimeout-booster / nano-setInterval-booster: speed up countdown timers
    'nano-setTimeout-booster'(search = '', delay = '1000', boost = '0.05') { timerBooster('setTimeout', search, delay, boost); },
    'nano-setInterval-booster'(search = '', delay = '1000', boost = '0.05') { timerBooster('setInterval', search, delay, boost); },

    // ----- AdGuard scriptlets (names used in AdGuard's own lists) -----
    // prevent-window-open: new syntax (match, delay, replacement), old syntax ('0'|'1', match)
    'prevent-window-open'(a = '', b = '') {
      if (a === '1' || a === '0') return S['no-window-open-if'](a === '0' ? (b ? '!' + b : '') : b);
      S['no-window-open-if'](a);
    },
    // set-session-storage-item(key, value)
    'set-session-storage-item'(key, value) {
      const v = toValue(value);
      try { if (value === '$remove$') sessionStorage.removeItem(key); else if (v !== undefined) sessionStorage.setItem(key, String(v)); } catch {}
    },
    // set-attr(selector, attr, value)
    'set-attr'(selector = '', attr = '', value = '') {
      if (!selector || !/^[\w-]+$/.test(attr) || /^on/i.test(attr)) return;
      domFixer(el => el.setAttribute(attr, value), selector);
    },
    // prevent-element-src-loading(tag, match): script/img/iframe/link with a matching
    // address get a harmless empty source instead (the page thinks it loaded)
    'prevent-element-src-loading'(tag = '', match = '') {
      const EMPTY = { script: 'data:text/javascript,', img: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEAAAAALAAAAAABAAEAAAIBAAA=',
        iframe: 'data:text/html,', link: 'data:text/plain,' };
      const t = tag.toLowerCase();
      const proto = { script: HTMLScriptElement, img: HTMLImageElement, iframe: HTMLIFrameElement, link: HTMLLinkElement }[t];
      if (!proto || !match) return;
      const re = toRegex(match), prop = t === 'link' ? 'href' : 'src';
      const desc = Object.getOwnPropertyDescriptor(proto.prototype, prop);
      if (!desc || !desc.set) return;
      Object.defineProperty(proto.prototype, prop, {
        configurable: true, enumerable: true, get: desc.get,
        set(v) { return desc.set.call(this, re.test(String(v)) ? EMPTY[t] : v); }
      });
      const setAttr = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (name, v) {
        if (this instanceof proto && String(name).toLowerCase() === prop && re.test(String(v))) v = EMPTY[t];
        return setAttr.call(this, name, v);
      };
    },
    // xml-prune(selector, needed, urlPattern): remove parts of XML answers (video ads: VAST)
    'xml-prune'(selector = '', needed = '', urlPattern = '') {
      if (!selector) return;
      const xp = selector.match(/^xpath\((.+)\)$/);
      responseFilter(urlPattern, text => {
        if (!/^\s*</.test(text)) return text;
        if (needed && !text.includes(needed.replace(/^xpath\(.*\)$/, ''))) return text;
        try {
          const doc = new DOMParser().parseFromString(text, 'text/xml');
          if (doc.querySelector('parsererror')) return text;
          let nodes = [];
          if (xp) {
            const r = doc.evaluate(xp[1], doc, null, XPathResult.UNORDERED_NODE_SNAPSHOT_TYPE, null);
            for (let i = 0; i < r.snapshotLength; i++) nodes.push(r.snapshotItem(i));
          } else nodes = [...doc.querySelectorAll(selector)];
          if (!nodes.length) return text;
          nodes.forEach(n => n.nodeType === 2 ? n.ownerElement.removeAttribute(n.nodeName) : n.remove());
          return new XMLSerializer().serializeToString(doc);
        } catch { return text; }
      });
    },
    // m3u-prune(match, urlPattern): remove ad pieces from video playlists (.m3u8)
    'm3u-prune'(match = '', urlPattern = '') {
      if (!match) return;
      const re = toRegex(match);
      responseFilter(urlPattern, text => {
        if (!text.startsWith('#EXTM3U')) return text;
        const lines = text.split('\n'), out = [];
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i])) {
            if (out.length && /^#EXTINF/.test(out[out.length - 1])) out.pop();
            continue;
          }
          out.push(lines[i]);
        }
        return out.join('\n');
      });
    }
  };

  // Sets the text of an element. Pages with "Trusted Types" (e.g. YouTube) only
  // accept script text that went through a policy, so we use our own one.
  let ttPolicy;
  function setScriptText(el, text) {
    if (el.nodeName === 'SCRIPT' && window.trustedTypes && window.trustedTypes.createPolicy) {
      try {
        if (ttPolicy === undefined) ttPolicy = window.trustedTypes.createPolicy('separ-scriptlets', { createScript: s => s });
        el.textContent = ttPolicy.createScript(text);
        return;
      } catch { ttPolicy = ttPolicy || null; }
    }
    try { el.textContent = text; } catch { /* page does not allow it */ }
  }

  // Returns a function that deletes the given dotted key paths from an object
  // (only if all "needed" paths exist)
  // Removes parts of JSON data. Path syntax of the filter lists:
  //   a.b.c    plain path
  //   *        any key,  []  any list entry,  {}  any key of an object
  //   [-]      remove the LIST ENTRY that contains the rest of the path
  //   {-}      remove the KEY whose value contains the rest of the path
  //   $...     JSONPath (see jsonPathRefs)
  // "needed": the data is only touched when all of these paths exist.
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function walkPath(owner, chain, remove) {
    for (;;) {
      if (typeof owner !== 'object' || owner === null) return false;
      const pos = chain.indexOf('.');
      if (pos === -1) {
        if (!remove) return chain === '*' ? Object.keys(owner).length > 0 : own(owner, chain);
        let changed = false;
        if (chain === '*') { for (const key of Object.keys(owner)) { delete owner[key]; changed = true; } }
        else if (own(owner, chain)) { delete owner[chain]; changed = true; }
        return changed;
      }
      const prop = chain.slice(0, pos), next = chain.slice(pos + 1);
      let found = false;
      if (prop === '[-]' && Array.isArray(owner)) {
        for (let i = owner.length - 1; i >= 0; i--) {
          if (!walkPath(owner[i], next, false)) continue;
          if (remove) owner.splice(i, 1);
          found = true;
        }
        return found;
      }
      if (prop === '{-}') {
        for (const key of Object.keys(owner)) {
          if (!walkPath(owner[key], next, false)) continue;
          if (remove) delete owner[key];
          found = true;
        }
        return found;
      }
      if ((prop === '[]' && Array.isArray(owner)) || prop === '{}' || prop === '*') {
        for (const key of Object.keys(owner)) {
          if (walkPath(owner[key], next, remove)) found = true;
        }
        return found;
      }
      if (!own(owner, prop)) return false;
      owner = owner[prop]; chain = next;
    }
  }

  // JSONPath, the part the lists use: $  .name  .*  [*]  ["a","b"]  [0]  ..name
  // and filters [?(@.path)], [?(@.path==value)], joined with && or ||, negated with !.
  // Returns the matched places as [parent, key, value].
  function jsonPathRefs(root, path) {
    const steps = [];
    let i = 1;
    const closing = from => { // index of the "]" that closes the "[" at "from"
      let depth = 0, quote = '';
      for (let j = from; j < path.length; j++) {
        const c = path[j];
        if (quote) { if (c === quote) quote = ''; continue; }
        if (c === '"' || c === "'") quote = c;
        else if (c === '[') depth++;
        else if (c === ']' && --depth === 0) return j;
      }
      return -1;
    };
    while (i < path.length) {
      let deep = false;
      if (path.startsWith('..', i)) { deep = true; i += 2; }
      else if (path[i] === '.') i++;
      if (path[i] === '[') {
        const j = closing(i);
        if (j === -1) return null;
        const inner = path.slice(i + 1, j).trim();
        i = j + 1;
        if (inner[0] === '?') steps.push({ deep, filter: inner.slice(1).trim().replace(/^\((.*)\)$/, '$1') });
        else if (inner === '*') steps.push({ deep, any: true });
        else {
          const names = [];
          inner.replace(/"([^"]*)"|'([^']*)'|(-?\d+)/g, (m, a, b, c) => { names.push(a !== undefined ? a : b !== undefined ? b : c); return m; });
          if (!names.length) return null;
          steps.push({ deep, names });
        }
      } else {
        const m = /^[^.[]+/.exec(path.slice(i));
        if (!m) return null;
        i += m[0].length;
        steps.push(m[0] === '*' ? { deep, any: true } : { deep, names: [m[0]] });
      }
    }
    const literal = text => {
      text = text.trim();
      if (/^(["']).*\1$/.test(text)) return text.slice(1, -1);
      if (text === 'true') return true;
      if (text === 'false') return false;
      if (text === 'null') return null;
      return isNaN(Number(text)) ? text : Number(text);
    };
    const reach = (value, sub) => { // every value a small "@.a.*.b" path reaches
      let list = [value];
      for (const part of sub.match(/\.\*|\[\*\]|\.[^.[\]]+|\[\d+\]|\[(?:"[^"]*"|'[^']*')\]/g) || []) {
        const next = [];
        const key = part === '.*' || part === '[*]' ? null : part[0] === '.' ? part.slice(1) : part.slice(1, -1).replace(/^["']|["']$/g, '');
        for (const v of list) {
          if (!v || typeof v !== 'object') continue;
          if (key === null) next.push(...Object.values(v));
          else if (own(v, key)) next.push(v[key]);
        }
        list = next;
      }
      return list;
    };
    const term = (value, text) => {
      const m = /^\s*(!?)\s*@?((?:\.\*|\[\*\]|\.[^.[\]=!*^$~\s]+|\[\d+\]|\[(?:"[^"]*"|'[^']*')\])*)\s*(?:(==|!=|\*=|\^=|\$=)\s*(.+))?$/.exec(text);
      if (!m) return false;
      const values = reach(value, m[2]);
      let ok;
      if (!m[3]) ok = values.some(v => v !== undefined);
      else {
        const want = literal(m[4]);
        ok = values.some(v => m[3] === '==' ? v === want : m[3] === '!=' ? v !== want
          : typeof v === 'string' && (m[3] === '*=' ? v.includes(want) : m[3] === '^=' ? v.startsWith(want) : v.endsWith(want)));
      }
      return m[1] ? !ok : ok;
    };
    const passes = (value, filter) => filter.split('||').some(part => part.split('&&').every(t => term(value, t)));
    const below = (value, out, depth = 0) => { // the value and everything inside it
      if (!value || typeof value !== 'object' || depth > 80) return;
      out.push(value);
      for (const v of Object.values(value)) below(v, out, depth + 1);
    };
    let refs = [[null, null, root]];
    for (const step of steps) {
      const next = [];
      for (const ref of refs) {
        const bases = [];
        if (step.deep) below(ref[2], bases); else bases.push(ref[2]);
        for (const base of bases) {
          if (!base || typeof base !== 'object') continue;
          if (step.names) { for (const n of step.names) if (own(base, n)) next.push([base, n, base[n]]); }
          else for (const key of Object.keys(base)) {
            if (step.any || passes(base[key], step.filter)) next.push([base, key, base[key]]);
          }
        }
      }
      refs = next;
      if (!refs.length) break;
    }
    return refs.filter(r => r[0]);
  }

  function makePruner(paths, needed) {
    paths = String(paths).trim();
    const jsonPath = paths[0] === '$';
    const del = jsonPath ? [paths] : paths.split(/\s+/).filter(Boolean);
    const need = String(needed || '').split(/\s+/).filter(Boolean);
    return o => {
      if (!o || typeof o !== 'object') return o;
      try {
        if (need.length && !need.every(p => walkPath(o, p, false))) return o;
        if (jsonPath) {
          const refs = jsonPathRefs(o, paths) || [];
          // list entries from the back, so the positions of the others stay right
          const inLists = refs.filter(r => Array.isArray(r[0])).sort((a, b) => Number(b[1]) - Number(a[1]));
          for (const [parent, key] of inLists) parent.splice(Number(key), 1);
          for (const [parent, key] of refs) if (!Array.isArray(parent)) delete parent[key];
        } else {
          for (const p of del) walkPath(o, p, true);
        }
      } catch { /* never break the page */ }
      return o;
    };
  }

  // Changes the text of fetch()/XMLHttpRequest answers whose address matches
  const textFilters = [];
  function responseFilter(urlPattern, fn) {
    textFilters.push({ re: urlPattern ? toRegex(urlPattern) : /^/, fn });
    if (textFilters.length > 1) return; // hooks are installed once
    const apply = (url, text) => {
      for (const f of textFilters) if (f.re.test(url)) text = f.fn(text);
      return text;
    };
    const origFetch = window.fetch;
    window.fetch = new Proxy(origFetch, {
      apply(target, thisArg, args) {
        const url = String(args[0] && args[0].url || args[0] || '');
        const p = Reflect.apply(target, thisArg, args);
        if (!textFilters.some(f => f.re.test(url))) return p;
        return p.then(res => res.clone().text().then(text => {
          const changed = apply(url, text);
          if (changed === text) return res;
          return new Response(changed, { status: res.status, statusText: res.statusText, headers: res.headers });
        }).catch(() => res));
      }
    });
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      const u = String(url);
      if (textFilters.some(f => f.re.test(u))) {
        this.addEventListener('readystatechange', () => {
          if (this.readyState !== 4) return;
          const type = this.responseType;
          if (type && type !== 'text') return;
          let text;
          try { text = this.responseText; } catch { return; }
          const changed = apply(u, text);
          if (changed === text) return;
          Object.defineProperty(this, 'responseText', { value: changed, configurable: true });
          Object.defineProperty(this, 'response', { value: changed, configurable: true });
          if (this.responseXML !== undefined) {
            try { Object.defineProperty(this, 'responseXML', { value: new DOMParser().parseFromString(changed, 'text/xml'), configurable: true }); } catch {}
          }
        }, { capture: true });
      }
      return open.call(this, method, url, ...rest);
    };
  }

  function fetchBlocker(props, body) {
    const BODIES = { emptyObj: '{}', emptyArr: '[]', emptyStr: '', '': '', true: 'true', false: 'false', null: 'null' };
    const text = body in BODIES ? BODIES[body] : '';
    const re = toRegex(props.replace(/^url:/, ''));
    window.fetch = new Proxy(window.fetch, {
      apply(target, thisArg, args) {
        const url = String(args[0] && args[0].url || args[0] || '');
        if (props === '*' || props === '' || re.test(url)) {
          return Promise.resolve(new Response(text, { status: 200, statusText: 'OK',
            headers: { 'Content-Type': text && text !== '' ? 'application/json' : 'text/plain' } }));
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  function timerDefuser(name, search, delay) {
    const not = search.startsWith('!');
    const re = toRegex(not ? search.slice(1) : search);
    const wantDelay = delay === '' ? null : Number(delay.replace(/^!/, ''));
    window[name] = new Proxy(window[name], {
      apply(target, thisArg, args) {
        const code = String(args[0]);
        const delayOk = wantDelay === null || Number(args[1]) === wantDelay;
        if (delayOk && re.test(code) !== not) return 0;
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  function timerBooster(name, search, delay, boost) {
    const re = toRegex(search);
    const d = delay === '*' ? null : Number(delay) || 1000;
    const factor = Math.min(Math.max(Number(boost) || 0.05, 0.001), 50);
    window[name] = new Proxy(window[name], {
      apply(target, thisArg, args) {
        if (re.test(String(args[0])) && (d === null || Number(args[1]) === d)) args[1] = Number(args[1]) * factor;
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  // Applies fix to matching elements now and after page changes (at most every
  // 300 ms, new elements only - so busy pages are not slowed down)
  function domFixer(fix, selector) {
    let pending = false;
    const run = () => { pending = false; try { document.querySelectorAll(selector).forEach(fix); } catch {} };
    run();
    new MutationObserver(() => { if (!pending) { pending = true; setTimeout(run, 300); } })
      .observe(document, { childList: true, subtree: true });
  }

  // Short names used in the lists
  const ALIAS = {
    'set': 'set-constant', 'aopr': 'abort-on-property-read', 'aopw': 'abort-on-property-write',
    'acs': 'abort-current-script', 'acis': 'abort-current-script', 'abort-current-inline-script': 'abort-current-script',
    'nowoif': 'no-window-open-if', 'window.open-defuser': 'no-window-open-if',
    'nostif': 'no-setTimeout-if', 'setTimeout-defuser': 'no-setTimeout-if', 'prevent-setTimeout': 'no-setTimeout-if',
    'nosiif': 'no-setInterval-if', 'setInterval-defuser': 'no-setInterval-if', 'prevent-setInterval': 'no-setInterval-if',
    'aeld': 'addEventListener-defuser', 'prevent-addEventListener': 'addEventListener-defuser',
    'prevent-xhr': 'no-xhr-if',
    'rmnt': 'remove-node-text', 'ra': 'remove-attr', 'rc': 'remove-class', 'aost': 'abort-on-stack-trace',
    'nano-sib': 'nano-setInterval-booster', 'nano-stb': 'nano-setTimeout-booster',
    'adjust-setInterval': 'nano-setInterval-booster', 'adjust-setTimeout': 'nano-setTimeout-booster',
    'set-local-storage-item': 'set-local-storage-item', 'noeval': 'noeval-if', 'silent-noeval': 'noeval-if',
    'prevent-eval-if': 'noeval-if',
    'trusted-replace-node-text': 'replace-node-text', 'rpnt': 'replace-node-text',
    'json-prune-xhr-response': 'json-prune-fetch-response'
  };

  for (const [name, ...args] of todo) {
    const fn = S[ALIAS[name] || name];
    if (!fn) continue;
    try { fn(...args); } catch { /* one broken rule must not stop the others */ }
  }
}

if (typeof window === 'undefined') {
  // loaded in background.js: only provide the engine
  global.separScriptletEngine = separScriptletEngine;
  return;
}
const data = window.__sepSL;
try { delete window.__sepSL; } catch { window.__sepSL = undefined; }
separScriptletEngine(data);
})(typeof self !== 'undefined' ? self : this);
