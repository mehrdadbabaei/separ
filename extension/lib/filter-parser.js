// Parser for filter rules in Adblock Plus / uBlock syntax.
// Used for own filters (settings page, element picker) and for lists added by URL.
// Same logic as tools/update_filters.py, only the parts Chrome can use:
//   ||ads.example.com^            block a domain
//   ||example.com/banner/*$image  block addresses (with options)
//   @@||example.com^              allow
//   example.com##.banner          hide elements on example.com
//   ##.banner                     hide elements everywhere
//   example.com#@#.banner         do not hide this on example.com

(function (global) {
  // "$redirect=" resources -> Separ's stand-in files (same as tools/update_filters.py)
  const REDIRECTS = {
    'noopjs': 'noop.js', 'noop.js': 'noop.js', 'noop-0.1s.mp3': 'noop.txt', 'noopmp3-0.1s': 'noop.txt',
    'nooptext': 'noop.txt', 'noop.txt': 'noop.txt', 'noopframe': 'noop.html', 'noop.html': 'noop.html',
    '1x1.gif': 'noop.gif', '1x1-transparent.gif': 'noop.gif', '2x2.png': 'noop.gif', '2x2-transparent.png': 'noop.gif',
    '3x2.png': 'noop.gif', '3x2-transparent.png': 'noop.gif', '32x32.png': 'noop.gif', '32x32-transparent.png': 'noop.gif',
    'googlesyndication_adsbygoogle.js': 'adsbygoogle.js', 'googlesyndication.com/adsbygoogle.js': 'adsbygoogle.js',
    'googletagservices_gpt.js': 'gpt.js', 'googletagservices.com/gpt.js': 'gpt.js',
    'google-analytics_analytics.js': 'analytics.js', 'google-analytics.com/analytics.js': 'analytics.js',
    'google-analytics_ga.js': 'analytics.js', 'google-analytics.com/ga.js': 'analytics.js',
    'googletagmanager_gtm.js': 'gtm.js', 'googletagmanager.com/gtm.js': 'gtm.js',
    'amazon_apstag.js': 'apstag.js', 'amazon-adsystem.com/aax2/apstag.js': 'apstag.js',
    'nobab.js': 'nobab.js', 'nobab2.js': 'nobab.js', 'bab-defuser.js': 'nobab.js', 'fuckadblock.js-3.2.0': 'nobab.js',
    'nofab.js': 'nobab.js', 'popads.js': 'noop-popads.js', 'popads-dummy.js': 'noop-popads.js'
  };
  const REDIRECT_TYPES = { js: ['script'], gif: ['image'], html: ['sub_frame'], txt: ['xmlhttprequest', 'other'] };

  const TYPE_MAP = {
    script: 'script', image: 'image', stylesheet: 'stylesheet', css: 'stylesheet',
    object: 'object', xmlhttprequest: 'xmlhttprequest', xhr: 'xmlhttprequest',
    subdocument: 'sub_frame', frame: 'sub_frame', ping: 'ping', media: 'media',
    font: 'font', websocket: 'websocket', other: 'other'
  };
  const DOMAIN_RE = /^[a-z0-9.-]+$/;
  const PROCEDURAL = [':-abp-', ':has-text(', ':contains(', ':xpath(', ':matches-css', ':upward(',
    ':remove(', ':style(', ':min-text-length(', ':watch-attr(', ':matches-path(', ':matches-attr(',
    ':others(', ':if(', ':if-not(', ':nth-ancestor(', ':matches-media(', ':remove-attr(', ':remove-class('];

  // wild = true also accepts "name.*" (any ending, e.g. amazon.de, amazon.co.uk).
  // Only element hiding can use that; Chrome's network rules cannot.
  function splitDomains(value, sep, wild = false) {
    const inc = [], exc = [];
    for (let d of value.split(sep)) {
      d = d.trim().toLowerCase();
      const neg = d.startsWith('~');
      d = d.replace(/^~/, '');
      const isWild = d.endsWith('.*');
      const name = isWild ? d.slice(0, -2) : d;
      if (!name || !DOMAIN_RE.test(name) || (isWild && !wild)) return null;
      (neg ? exc : inc).push(d);
    }
    return { inc, exc };
  }

  function validSelector(sel) {
    return sel && !PROCEDURAL.some(p => sel.includes(p)) && !sel.includes('{') && !sel.includes('}');
  }

  // Returns a DNR rule (without id), {generichide: domain} or null
  function convertNetwork(line) {
    const allow = line.startsWith('@@');
    if (allow) line = line.slice(2);
    let pattern = line, opts = '';
    const dollar = line.lastIndexOf('$');
    if (dollar > 0 && !line.startsWith('/')) {
      pattern = line.slice(0, dollar);
      opts = line.slice(dollar + 1);
    }
    if (pattern.length > 1 && pattern.startsWith('/') && pattern.endsWith('/')) return null; // regex
    if (!/^[\x20-\x7e]*$/.test(pattern) || pattern.includes('||*') || pattern.includes(' ') ||
        pattern === '|' || pattern === '||') return null;

    const cond = {};
    let action = { type: allow ? 'allow' : 'block' };
    let priority = allow ? 2 : 1;
    let types = [], exTypes = [], documentOpt = false, generichide = false, popup = false;

    for (const opt of opts.split(',').filter(Boolean)) {
      const eq = opt.indexOf('=');
      const name = (eq >= 0 ? opt.slice(0, eq) : opt).trim().toLowerCase();
      const value = eq >= 0 ? opt.slice(eq + 1) : '';
      const neg = name.startsWith('~');
      const base = name.replace(/^~/, '');
      if (TYPE_MAP[base]) (neg ? exTypes : types).push(TYPE_MAP[base]);
      else if (base === 'third-party' || base === '3p') cond.domainType = neg ? 'firstParty' : 'thirdParty';
      else if (base === 'first-party' || base === '1p') cond.domainType = neg ? 'thirdParty' : 'firstParty';
      else if (base === 'domain' || base === 'from') {
        const parts = splitDomains(value, '|');
        if (!parts) return null;
        if (parts.inc.length) cond.initiatorDomains = parts.inc;
        if (parts.exc.length) cond.excludedInitiatorDomains = parts.exc;
      }
      else if (base === 'match-case') cond.isUrlFilterCaseSensitive = true;
      else if (base === 'important') priority = 3;
      else if (base === 'popup' || base === 'popunder') {
        // Like AdGuard: only NEW tabs with this address are closed (background.js).
        // A main_frame rule would also block the address in the current tab.
        if (neg || allow) return null;
        popup = true;
      }
      else if ((base === 'document' || base === 'doc') && !neg) documentOpt = true;
      else if ((base === 'generichide' || base === 'ghide') && !neg) generichide = true;
      // "redirect-rule" only means: if another rule blocks it anyway, answer with a
      // stand-in. As a plain redirect it would replace every matching request.
      else if (base === 'redirect-rule') return null;
      else if (base === 'redirect') {
        // answer with a harmless stand-in instead of blocking (anti ad blocker detection)
        const res = value.split(':')[0].trim();
        if (allow || !REDIRECTS[res]) return null;
        action = { type: 'redirect', redirect: { extensionPath: '/data/decoy/' + REDIRECTS[res] } };
        priority = Math.max(priority, 2);
      }
      else if (base === 'all') { /* nothing */ }
      else return null; // option Chrome cannot do
    }

    if (generichide) {
      const m = allow && pattern.match(/^\|\|([a-z0-9.-]+)\^?$/);
      return m ? { generichide: m[1] } : null;
    }
    if (documentOpt) {
      if (!allow) types.push('main_frame');
      else { action = { type: 'allowAllRequests' }; types = ['main_frame', 'sub_frame']; exTypes = []; }
    }
    if (pattern !== '' && pattern !== '*') cond.urlFilter = pattern;
    else if (!cond.initiatorDomains) return null; // would match everything
    let popupCond = null;
    if (popup) {
      popupCond = {};
      for (const k of ['urlFilter', 'initiatorDomains', 'excludedInitiatorDomains']) if (cond[k]) popupCond[k] = cond[k];
      if (!types.length && !documentOpt) return { popup: popupCond };
    }
    if (action.type === 'redirect' && !types.length) {
      types = [...(REDIRECT_TYPES[action.redirect.extensionPath.split('.').pop()] || ['script'])];
    }
    if (types.length) cond.resourceTypes = [...new Set(types)].sort();
    if (exTypes.length && !types.length) cond.excludedResourceTypes = [...new Set(exTypes)].sort();
    // "Block everything on site X" (no address pattern): wins over the empty decoy answers (priority 2)
    const prio = action.type === 'block' && !cond.urlFilter && priority === 1 ? 2 : priority;
    const rule = { priority: prio, action, condition: cond };
    return popupCond ? { popup: popupCond, rule } : rule;
  }

  // ||domain^ rules that differ only in the domain become one rule with requestDomains
  function mergeDomainRules(rules) {
    const groups = new Map(), rest = [];
    for (const rule of rules) {
      const m = (rule.condition.urlFilter || '').match(/^\|\|([a-z0-9.-]+)\^$/);
      if (!m) { rest.push(rule); continue; }
      const cond = { ...rule.condition };
      delete cond.urlFilter;
      const key = JSON.stringify([rule.priority, rule.action, cond]);
      if (!groups.has(key)) groups.set(key, { rule, cond, domains: new Set() });
      groups.get(key).domains.add(m[1]);
    }
    const merged = [];
    for (const { rule, cond, domains } of groups.values()) {
      const list = [...domains].sort();
      for (let i = 0; i < list.length; i += 1000) {
        merged.push({ priority: rule.priority, action: rule.action,
          condition: { ...cond, requestDomains: list.slice(i, i + 1000) } });
      }
    }
    return merged.concat(rest);
  }

  function parseFilters(text) {
    const network = [], seen = new Set(), popupDomains = new Set(), popupFilters = [];
    const generic = new Set(), specific = {}, exceptions = {}, generichide = new Set();
    let used = 0, skipped = 0;
    const add = (map, key, sel) => { (map[key] = map[key] || []).push(sel); };

    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (line.includes('$$') || line.includes('$@$') || /#@?[$?%]+#|#@?\+js/.test(line)) { skipped++; continue; }

      if (line.includes('#@#')) {
        const [doms, sel] = [line.slice(0, line.indexOf('#@#')), line.slice(line.indexOf('#@#') + 3)];
        const parts = doms ? splitDomains(doms, ',', true) : { inc: [], exc: [] };
        if (!parts || !validSelector(sel)) { skipped++; continue; }
        (parts.inc.length ? parts.inc : ['*']).forEach(d => add(exceptions, d, sel));
        used++;
        continue;
      }
      if (line.includes('##')) {
        const [doms, sel] = [line.slice(0, line.indexOf('##')), line.slice(line.indexOf('##') + 2)];
        if (!validSelector(sel) || sel.startsWith('+js') || sel.startsWith('^')) { skipped++; continue; }
        if (!doms) { generic.add(sel); used++; continue; }
        const parts = splitDomains(doms, ',', true);
        if (!parts) { skipped++; continue; }
        parts.inc.forEach(d => add(specific, d, sel));
        parts.exc.forEach(d => add(exceptions, d, sel));
        used++;
        continue;
      }
      if (line.includes('#')) { skipped++; continue; }

      let rule = convertNetwork(line);
      if (!rule) { skipped++; continue; }
      used++;
      if (rule.popup) {
        const m = (rule.popup.urlFilter || '').match(/^\|\|([a-z0-9.-]+)\^$/);
        if (m && Object.keys(rule.popup).length === 1) popupDomains.add(m[1]);
        else popupFilters.push(rule.popup);
        if (!rule.rule) continue;
        rule = rule.rule;
      }
      if (rule.generichide) { generichide.add(rule.generichide); continue; }
      const key = JSON.stringify(rule);
      if (!seen.has(key)) { seen.add(key); network.push(rule); }
    }

    const merged = mergeDomainRules(network).sort((a, b) => b.priority - a.priority);
    return {
      network: merged,
      cosmetic: { generic: [...generic], specific, exceptions, generichide: [...generichide] },
      popup: { domains: [...popupDomains], filters: popupFilters },
      used, skipped
    };
  }

  // ---------- scriptlet rules (data only: name + arguments) ----------
  // Same as tools/update_filters.py. Only names that content/scriptlets.js knows
  // are kept; the code that runs them is part of the extension.
  const SCRIPTLETS = new Set([
    'set-constant', 'set', 'abort-on-property-read', 'aopr', 'abort-on-property-write', 'aopw',
    'abort-current-script', 'acs', 'abort-current-inline-script', 'acis', 'no-window-open-if', 'nowoif',
    'prevent-window-open', 'window.open-defuser', 'no-setTimeout-if', 'nostif', 'setTimeout-defuser',
    'prevent-setTimeout', 'no-setInterval-if', 'nosiif', 'setInterval-defuser', 'prevent-setInterval',
    'addEventListener-defuser', 'aeld', 'prevent-addEventListener', 'prevent-fetch', 'no-fetch-if',
    'no-xhr-if', 'prevent-xhr', 'json-prune', 'remove-node-text', 'rmnt', 'remove-attr', 'ra',
    'remove-class', 'rc', 'abort-on-stack-trace', 'aost', 'set-cookie', 'set-local-storage-item',
    'nowebrtc', 'noeval-if', 'noeval', 'silent-noeval', 'nano-setInterval-booster', 'nano-sib',
    'nano-setTimeout-booster', 'nano-stb', 'adjust-setInterval', 'adjust-setTimeout',
    'prevent-eval-if', 'set-session-storage-item', 'set-attr', 'prevent-element-src-loading',
    'xml-prune', 'm3u-prune', 'trusted-replace-node-text', 'replace-node-text', 'rpnt',
    'json-prune-fetch-response', 'json-prune-xhr-response'
  ]);

  // Domain list of a rule; entries Chrome cannot use ("site.*") are left out
  function looseDomains(value) {
    const inc = [];
    for (let d of value.split(',')) {
      d = d.trim().toLowerCase();
      if (d.startsWith('~')) continue;
      if (d && DOMAIN_RE.test(d)) inc.push(d.replace(/^www\./, ''));
    }
    return inc;
  }

  // uBlock syntax: "name, arg1, arg2" (backslash-comma = comma inside an argument)
  function parseUboArgs(body) {
    const parts = [];
    let cur = '';
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === '\\' && body[i + 1] === ',') { cur += ','; i++; continue; }
      if (c === ',') { parts.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    parts.push(cur.trim());
    let name = parts[0].replace(/^['"]|['"]$/g, '');
    if (name.endsWith('.js')) name = name.slice(0, -3);
    const args = parts.slice(1).map(a => (a.length > 1 && a[0] === a[a.length - 1] && (a[0] === '"' || a[0] === "'") ? a.slice(1, -1) : a));
    return [name, ...args];
  }

  // AdGuard syntax: 'name', 'arg 1', "arg, 2"
  function parseAgArgs(body) {
    const parts = [];
    let i = 0;
    while (i < body.length) {
      while (i < body.length && (body[i] === ' ' || body[i] === ',')) i++;
      if (i >= body.length) break;
      const q = body[i];
      if (q !== "'" && q !== '"') return null;
      i++;
      let cur = '';
      while (i < body.length && body[i] !== q) {
        // Only an escaped quote loses its backslash; "\d", "\/" etc. stay (regular expressions)
        if (body[i] === '\\' && body[i + 1] === q) { cur += q; i += 2; continue; }
        cur += body[i++];
      }
      if (i >= body.length) return null;
      i++;
      parts.push(cur);
    }
    if (!parts.length) return null;
    let name = parts[0];
    if (name.startsWith('ubo-')) name = name.slice(4);
    if (name.endsWith('.js')) name = name.slice(0, -3);
    return [name, ...parts.slice(1)];
  }

  // -> { domain: [[name, ...args], ...] }
  function parseScriptlets(text) {
    const out = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue; // comments
      let m = line.match(/^([^#]+)##\+js\((.+)\)$/), rule = null;
      if (m) rule = parseUboArgs(m[2]);
      else if ((m = line.match(/^([^#]+)#%#\/\/scriptlet\((.+)\)\s*$/))) rule = parseAgArgs(m[2]);
      if (!rule || !SCRIPTLETS.has(rule[0])) continue;
      for (const d of looseDomains(m[1])) {
        const list = out[d] || (out[d] = []);
        if (!list.some(r => JSON.stringify(r) === JSON.stringify(rule))) list.push(rule);
      }
    }
    return out;
  }

  global.FilterParser = { parseFilters, parseScriptlets };
})(typeof self !== 'undefined' ? self : window);
