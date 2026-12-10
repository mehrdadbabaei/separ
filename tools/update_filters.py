"""Downloads the filter lists below and converts them for the extension.

Output (in the folder extension/):
  rules/<id>.json         - network rules per list for Chrome's declarativeNetRequest
  data/cosmetic-data.js   - list info + element hiding selectors, loaded by background.js
  manifest.json           - the rulesets are registered there automatically

Run again at any time to get the newest lists:
  py -I tools\\update_filters.py
"""

import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path
from urllib.parse import urljoin
from datetime import date

# Order matters: if Chrome's rule limit is reached, rules from the last lists are dropped first.
# (id, name, description, urls). Each list becomes its own ruleset rules/<id>.json,
# so it can be switched on/off in the settings page.
LISTS = [
    ("easylist", "EasyList", "Werbung auf internationalen Seiten",
     ["https://easylist.to/easylist/easylist.txt"]),
    ("easylist_de", "EasyList Germany", "Werbung auf deutschen Seiten",
     ["https://easylist.to/easylistgermany/easylistgermany.txt"]),
    ("adguard_base", "AdGuard Base", "Große internationale Werbeliste von AdGuard",
     ["https://filters.adtidy.org/extension/ublock/filters/2.txt",
      # mirror: filters.adtidy.org refuses requests from inside the extension
      "https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/ublock/filters/2.txt"]),
    ("persian", "PersianBlocker", "Werbung auf persischen Seiten",
     ["https://codeberg.org/KhodeKiaa/PersianBlocker/raw/branch/main/PersianBlocker.txt",
      "https://raw.githubusercontent.com/MasterKia/PersianBlocker/main/PersianBlocker.txt"]),
    ("easyprivacy", "EasyPrivacy", "Tracker und Analyse-Skripte",
     ["https://easylist.to/easylist/easyprivacy.txt"]),
    ("trackers_extra", "Tracker & Telemetrie", "Weitere Werbe- und Tracking-Adressen, auch von Apps und Geräteherstellern",
     # domain-only list: about 100,000 domains fit into about 100 merged rules
     ["https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/light.txt",
      "https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/adblock/light.txt"]),
    ("cookies", "Cookie-Banner", "Cookie-Hinweise und Zustimmungs-Popups",
     ["https://secure.fanboy.co.nz/fanboy-cookiemonster.txt",
      "https://easylist-downloads.adblockplus.org/fanboy-cookiemonster.txt"]),
    ("malware", "URLhaus Malware", "Seiten, die Schadsoftware verbreiten",
     # "agh" = domain-only version: thousands of domains fit into a few merged rules
     ["https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-agh-online.txt",
      "https://curbengh.github.io/malware-filter/urlhaus-filter-agh-online.txt"]),
    ("phishing", "Phishing-Schutz", "Gefälschte Seiten, die Passwörter oder Bankdaten stehlen",
     ["https://malware-filter.gitlab.io/malware-filter/phishing-filter-agh.txt",
      "https://curbengh.github.io/phishing-filter/phishing-filter-agh.txt"]),
    ("adult", "Erwachsenen-Inhalte (18+)", "Pornografie und andere Seiten für Erwachsene (standardmäßig aus)",
     ["https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/nsfw.txt",
      "https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/adblock/nsfw.txt"]),
    ("ublock", "uBlock-Filter", "Popups und Werbung auf Streaming-, Download- und Erwachsenen-Seiten",
     ["https://ublockorigin.github.io/uAssets/filters/filters.txt",
      "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt"]),
    ("ublock_quick", "uBlock-Schnellkorrekturen", "Aktuelle Korrekturen gegen Adblock-Erkennung auf bestimmten Seiten",
     ["https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt",
      "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt"]),
    ("annoyances", "Störendes", "Newsletter-Popups, „App öffnen“-Banner, Chat-Blasen, Benachrichtigungs-Abfragen",
     ["https://filters.adtidy.org/extension/ublock/filters/14.txt",
      "https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/ublock/filters/14.txt"]),
]

# Lists against dangerous sites: a page itself (not only parts of it) is
# blocked and the warning page blocked.html is shown instead.
SECURITY_LISTS = {"malware", "phishing"}
WARNING_PAGE = "/pages/blocked.html"

# Lists that block whole sites and show the warning page with their own text
PAGE_BLOCK = {"malware": WARNING_PAGE, "phishing": WARNING_PAGE, "adult": WARNING_PAGE + "?reason=adult"}
# Lists that are switched off until the user turns them on in the settings
DEFAULT_OFF = {"adult"}

# Extra sources in AdGuard's own syntax ("example.com#%#//scriptlet('name', 'arg')").
# The AdGuard extension uses these "chromium-mv3" versions; they contain more
# scriptlets than the uBlock versions above, and AdGuard's German filter is not
# in the lists above at all. Only scriptlets (and for "de" also the element
# hiding) are taken from here, no network rules (the rule limit is full).
AG_REG = "https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium-mv3/filters/"
AG_EXTRA = [
    ("AdGuard Base", "adguard_base", ["https://filters.adtidy.org/extension/chromium-mv3/filters/2.txt", AG_REG + "2.txt"], False),
    ("AdGuard Deutsch", "easylist_de", ["https://filters.adtidy.org/extension/chromium-mv3/filters/6.txt", AG_REG + "6.txt"], True),
    ("AdGuard Tracking", "easyprivacy", ["https://filters.adtidy.org/extension/chromium-mv3/filters/3.txt", AG_REG + "3.txt"], False),
    ("AdGuard Quick Fixes", "adguard_base", ["https://filters.adtidy.org/extension/chromium-mv3/filters/24.txt", AG_REG + "24.txt"], False),
]
AG_SCRIPTLET_RE = re.compile(r"^([^#]+)#%#//scriptlet\((.+)\)\s*$")

OUT_DIR = Path(__file__).resolve().parent.parent / "extension"
LOCAL_LISTS = {}  # list id -> local file (instead of downloading)
MAX_RULES = 29000  # Chrome guarantees 30,000 static rules; ad_rules.json uses a few
SCRIPTLET_BUCKETS = 32  # scriptlet data is split into this many packages

TYPE_MAP = {
    "script": "script", "image": "image", "stylesheet": "stylesheet",
    "object": "object", "xmlhttprequest": "xmlhttprequest", "xhr": "xmlhttprequest",
    "subdocument": "sub_frame", "frame": "sub_frame", "ping": "ping",
    "media": "media", "font": "font", "websocket": "websocket", "other": "other",
}
# Options that change nothing for us or cannot be expressed -> skip the whole rule
UNSUPPORTED = {
    "csp", "rewrite", "removeparam",
    "header", "badfilter", "inline-script", "inline-font", "webrtc", "sitekey",
    "denyallow", "replace", "permissions", "to", "method", "urltransform",
    "elemhide", "ehide", "specifichide", "shide", "genericblock", "empty", "mp4",
    "cname", "strict1p", "strict3p", "urlskip",
}
DOMAIN_RE = re.compile(r"^[a-z0-9.-]+$")

# "$redirect=" resources of uBlock/AdGuard -> Separ's stand-in files (extension/data/decoy)
REDIRECTS = {
    "noopjs": "noop.js", "noop.js": "noop.js", "noop-0.1s.mp3": "noop.txt", "noopmp3-0.1s": "noop.txt",
    "nooptext": "noop.txt", "noop.txt": "noop.txt", "noopframe": "noop.html", "noop.html": "noop.html",
    "1x1.gif": "noop.gif", "1x1-transparent.gif": "noop.gif", "2x2.png": "noop.gif", "2x2-transparent.png": "noop.gif",
    "3x2.png": "noop.gif", "3x2-transparent.png": "noop.gif", "32x32.png": "noop.gif", "32x32-transparent.png": "noop.gif",
    "googlesyndication_adsbygoogle.js": "adsbygoogle.js", "googlesyndication.com/adsbygoogle.js": "adsbygoogle.js",
    "googletagservices_gpt.js": "gpt.js", "googletagservices.com/gpt.js": "gpt.js",
    "google-analytics_analytics.js": "analytics.js", "google-analytics.com/analytics.js": "analytics.js",
    "google-analytics_ga.js": "analytics.js", "google-analytics.com/ga.js": "analytics.js",
    "googletagmanager_gtm.js": "gtm.js", "googletagmanager.com/gtm.js": "gtm.js",
    "amazon_apstag.js": "apstag.js", "amazon-adsystem.com/aax2/apstag.js": "apstag.js",
    "nobab.js": "nobab.js", "nobab2.js": "nobab.js", "bab-defuser.js": "nobab.js", "fuckadblock.js-3.2.0": "nobab.js",
    "nofab.js": "nobab.js", "popads.js": "noop-popads.js", "popads-dummy.js": "noop-popads.js",
}
REDIRECT_TYPES = {"js": ["script"], "gif": ["image"], "html": ["sub_frame"], "txt": ["xmlhttprequest", "other"]}

# Scriptlets that content/scriptlets.js knows (names and short names)
SCRIPTLETS = {
    "set-constant", "set", "abort-on-property-read", "aopr", "abort-on-property-write", "aopw",
    "abort-current-script", "acs", "abort-current-inline-script", "acis", "no-window-open-if", "nowoif",
    "prevent-window-open", "window.open-defuser", "no-setTimeout-if", "nostif", "setTimeout-defuser",
    "prevent-setTimeout", "no-setInterval-if", "nosiif", "setInterval-defuser", "prevent-setInterval",
    "addEventListener-defuser", "aeld", "prevent-addEventListener", "prevent-fetch", "no-fetch-if",
    "no-xhr-if", "prevent-xhr", "json-prune", "remove-node-text", "rmnt", "remove-attr", "ra",
    "remove-class", "rc", "abort-on-stack-trace", "aost", "set-cookie", "set-local-storage-item",
    "nowebrtc", "noeval-if", "noeval", "silent-noeval", "nano-setInterval-booster", "nano-sib",
    "nano-setTimeout-booster", "nano-stb", "adjust-setInterval", "adjust-setTimeout",
    "prevent-eval-if", "set-session-storage-item", "set-attr", "prevent-element-src-loading",
    "xml-prune", "m3u-prune", "trusted-replace-node-text", "replace-node-text", "rpnt",
    "json-prune-fetch-response", "json-prune-xhr-response",
}


def parse_ag_scriptlet(body):
    """AdGuard syntax: 'name', 'arg 1', "arg, 2" -> [name, args...] (or None)"""
    parts, i = [], 0
    while i < len(body):
        while i < len(body) and body[i] in " ,":
            i += 1
        if i >= len(body):
            break
        q = body[i]
        if q not in "'\"":
            return None
        i += 1
        cur = ""
        while i < len(body) and body[i] != q:
            # only an escaped quote loses its backslash; "\d", "\/" etc. stay (regular expressions)
            if body[i] == "\\" and i + 1 < len(body) and body[i + 1] == q:
                cur += q; i += 2; continue
            cur += body[i]; i += 1
        if i >= len(body):
            return None
        i += 1
        parts.append(cur)
    if not parts:
        return None
    name = parts[0]
    if name.startswith("ubo-"):
        name = name[4:]
    if name.endswith(".js"):
        name = name[:-3]
    return [name] + parts[1:]


def add_ag_extra(text, scriptlets, cosmetic=None):
    """Scriptlets in AdGuard syntax (+ element hiding into `cosmetic`). Returns the number of scriptlets."""
    count = 0
    for raw in text.splitlines():
        line = raw.strip()
        m = AG_SCRIPTLET_RE.match(line)
        if not m:
            continue
        rule = parse_ag_scriptlet(m.group(2))
        parts = split_domains_loose(m.group(1), ",")
        if not rule or not parts or rule[0] not in SCRIPTLETS:
            continue
        for d in parts[0]:
            d = re.sub(r"^www\.", "", d)
            if rule not in scriptlets.setdefault(d, []):
                scriptlets[d].append(rule)
                count += 1
    if cosmetic is not None:
        _, extra = parse_list(text, set(), None)
        cosmetic["generic"] = sorted(set(cosmetic["generic"]) | set(extra["generic"]))
        for key in ("specific", "exceptions"):
            for d, sels in extra[key].items():
                cosmetic[key][d] = sorted(set(cosmetic[key].get(d, [])) | set(sels))
        cosmetic["generichide"] = sorted(set(cosmetic["generichide"]) | set(extra["generichide"]))
    return count


def parse_scriptlet(body):
    """'name, arg1, arg2' (uBlock syntax, backslash-comma = comma inside an argument) -> [name, args...]"""
    parts, cur, i = [], "", 0
    while i < len(body):
        c = body[i]
        if c == "\\" and i + 1 < len(body) and body[i + 1] == ",":
            cur += ","; i += 2; continue
        if c == ",":
            parts.append(cur.strip()); cur = ""; i += 1; continue
        cur += c; i += 1
    parts.append(cur.strip())
    name = parts[0].strip("'\"")
    if name.endswith(".js"):
        name = name[:-3]
    # only ONE layer of quotes: '"text"' means the text WITH the double quotes
    args = [a[1:-1] if len(a) > 1 and a[0] == a[-1] and a[0] in "'\"" else a for a in parts[1:]]
    return [name] + args
PROCEDURAL = (":-abp-", ":has-text(", ":contains(", ":xpath(", ":matches-css",
              ":upward(", ":remove(", ":style(", ":min-text-length(", ":watch-attr(",
              ":matches-path(", ":matches-attr(", ":others(", ":if(", ":if-not(",
              ":nth-ancestor(", ":matches-media(", ":remove-attr(", ":remove-class(")


def fetch(url, depth=0):
    """Loads a list; '!#include file.txt' lines (same folder) are loaded as well."""
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 filter-updater"})
    with urllib.request.urlopen(req, timeout=60) as r:
        text = r.read().decode("utf-8", errors="replace")
    if depth >= 3:
        return text
    out = []
    for line in text.splitlines():
        m = re.match(r"^!#include\s+([\w./-]+)\s*$", line.strip())
        if m and "://" not in m.group(1) and ".." not in m.group(1):
            out.append(fetch(urljoin(url, m.group(1)), depth + 1))
        else:
            out.append(line)
    return "\n".join(out)


def split_domains(value, sep, wild=False):
    """wild=True also accepts "name.*" (any ending, e.g. amazon.de, amazon.co.uk).
    Only element hiding can use that; Chrome's network rules cannot."""
    inc, exc = [], []
    for d in value.split(sep):
        d = d.strip().lower()
        neg = d.startswith("~")
        d = d.lstrip("~")
        is_wild = d.endswith(".*")
        name = d[:-2] if is_wild else d
        if not name or not DOMAIN_RE.match(name) or (is_wild and not wild):
            return None  # wildcard / unusual domain -> skip rule
        (exc if neg else inc).append(d)
    return inc, exc


def split_domains_loose(value, sep):
    """Like split_domains, but unusual entries are only left out instead of
    dropping the whole rule. "site.*" (any ending) is kept as it is.
    None if no domain is left."""
    inc, exc = [], []
    for d in value.split(sep):
        d = d.strip().lower()
        neg = d.startswith("~")
        d = d.lstrip("~")
        if d and DOMAIN_RE.match(d[:-2] if d.endswith(".*") and len(d) > 2 else d):
            (exc if neg else inc).append(d)
    return (inc, exc) if inc else None


def convert_network(line):
    allow = line.startswith("@@")
    if allow:
        line = line[2:]
    pattern, opts = line, ""
    if "$" in line and not line.startswith("/"):
        pattern, opts = line.rsplit("$", 1)
    if pattern.startswith("/") and pattern.endswith("/") and len(pattern) > 1:
        return None  # regex rules are skipped
    if not pattern.isascii() or "||*" in pattern or " " in pattern or pattern in ("|", "||"):
        return None

    cond, action = {}, {"type": "allow" if allow else "block"}
    priority = 2 if allow else 1
    types, ex_types = [], []
    document = generichide = popup = False

    for opt in filter(None, opts.split(",")):
        name, _, value = opt.partition("=")
        name = name.strip().lower()
        neg = name.startswith("~")
        base = name.lstrip("~")
        if base in UNSUPPORTED:
            return None
        if base in TYPE_MAP:
            (ex_types if neg else types).append(TYPE_MAP[base])
        elif base in ("third-party", "3p"):
            cond["domainType"] = "firstParty" if neg else "thirdParty"
        elif base in ("first-party", "1p"):
            cond["domainType"] = "thirdParty" if neg else "firstParty"
        elif base == "domain" or base == "from":
            parts = split_domains(value, "|")
            if parts is None:
                return None
            inc, exc = parts
            if inc:
                cond["initiatorDomains"] = inc
            if exc:
                cond["excludedInitiatorDomains"] = exc
        elif base == "match-case":
            cond["isUrlFilterCaseSensitive"] = True
        elif base == "important":
            priority = 3
        elif base in ("popup", "popunder"):
            # Pop-up / pop-under ads. Like AdGuard: only NEW tabs are closed, the
            # same address opened normally in the current tab is NOT blocked.
            # (A static main_frame rule would block it everywhere.)
            if neg or allow:
                return None
            popup = True
        elif base in ("document", "doc"):
            if neg:
                return None
            document = True
        elif base in ("generichide", "ghide"):
            if neg:
                return None
            generichide = True
        elif base == "redirect-rule":
            # "Only if another rule blocks it anyway, answer with a stand-in." Chrome's
            # rules cannot say that; as a plain redirect it would replace every
            # matching request (all images of a site turned into 1x1 dots).
            return None
        elif base == "redirect":
            # Answer with a harmless stand-in instead of blocking (anti ad blocker detection)
            res = value.split(":", 1)[0].strip()
            if allow or res not in REDIRECTS:
                return None
            action = {"type": "redirect", "redirect": {"extensionPath": "/data/decoy/" + REDIRECTS[res]}}
            priority = max(priority, 2)
        elif base == "all":
            pass
        else:
            return None

    if generichide:
        return ("generichide", pattern) if allow else None
    if document:
        if not allow:
            types.append("main_frame")
        else:
            action = {"type": "allowAllRequests"}
            types = ["main_frame", "sub_frame"]
            ex_types = []

    if pattern not in ("", "*"):
        cond["urlFilter"] = pattern
    elif "initiatorDomains" not in cond:
        return None  # would match everything
    if popup:
        pop = {k: v for k, v in cond.items() if k in ("urlFilter", "initiatorDomains", "excludedInitiatorDomains")}
        if not types and not document:
            return ("popup", pop, None)
        rest = {"priority": priority, "action": action,
                "condition": dict(cond, resourceTypes=sorted(set(types))) if types else cond}
        return ("popup", pop, rest)
    if action["type"] == "redirect" and not types:
        ext = action["redirect"]["extensionPath"].rsplit(".", 1)[-1]
        types = list(REDIRECT_TYPES.get(ext, ["script"]))
    if types:
        cond["resourceTypes"] = sorted(set(types))
    if ex_types and not types:
        cond["excludedResourceTypes"] = sorted(set(ex_types))
    # "Block everything on site X" (no address pattern, e.g. on ad blocker test
    # pages): wins over the empty decoy answers, which have priority 2
    if action["type"] == "block" and "urlFilter" not in cond and priority == 1:
        priority = 2
    return {"priority": priority, "action": action, "condition": cond}


DOMAIN_FILTER_RE = re.compile(r"^\|\|([a-z0-9.-]+)\^$")


def merge_domain_rules(rules):
    """Rules like ||ads.example.com^ that differ only in the domain are merged into
    one rule with a requestDomains list. This turns thousands of rules into a few."""
    groups, rest = {}, []
    for rule in rules:
        m = DOMAIN_FILTER_RE.match(rule["condition"].get("urlFilter", ""))
        if not m:
            rest.append(rule)
            continue
        cond = {k: v for k, v in rule["condition"].items() if k != "urlFilter"}
        key = json.dumps([rule["priority"], rule["action"], cond], sort_keys=True)
        groups.setdefault(key, (rule, cond, set()))[2].add(m.group(1))
    merged = []
    for rule, cond, domains in groups.values():
        domains = sorted(domains)
        for i in range(0, len(domains), 1000):
            merged.append({"priority": rule["priority"], "action": rule["action"],
                           "condition": dict(cond, requestDomains=domains[i:i + 1000])})
    print(f"Domainregeln zusammengefasst: {sum(len(g[2]) for g in groups.values())} -> {len(merged)}")
    return merged + rest


def add_warning_redirects(rules, page=WARNING_PAGE):
    """For dangerous sites: also catch the page itself (main_frame) and show
    the extension's warning page instead of Chrome's plain error page."""
    extra = []
    for rule in rules:
        cond = rule["condition"]
        if rule["action"]["type"] != "block" or "resourceTypes" in cond:
            continue
        page_cond = {k: v for k, v in cond.items() if k != "excludedResourceTypes"}
        page_cond["resourceTypes"] = ["main_frame"]
        extra.append({"priority": 5, "action": {"type": "redirect", "redirect": {"extensionPath": page}},
                      "condition": page_cond})
    return rules + extra


def add_popup(popups, cond):
    """Pop-up rules for background.js: plain ||domain^ rules as a domain list,
    the rest as small conditions (urlFilter + initiator domains)."""
    m = DOMAIN_FILTER_RE.match(cond.get("urlFilter", ""))
    if m and len(cond) == 1:
        popups["domains"].add(m.group(1))
    else:
        key = json.dumps(cond, sort_keys=True)
        if key not in popups["seen"]:
            popups["seen"].add(key)
            popups["filters"].append(cond)


def valid_selector(sel):
    return sel and not any(p in sel for p in PROCEDURAL) and "{" not in sel and "}" not in sel


def parse_list(text, seen, scriptlets=None, popups=None):
    network = []
    generic, specific, exceptions, generichide = [], {}, {}, set()
    if True:
        for raw in text.splitlines():
            line = raw.strip()
            if not line or line.startswith(("!", "[")):
                continue
            # Scriptlets: "example.com##+js(name, args)" -> run on that site
            m = re.match(r"^([^#]+)##\+js\((.+)\)$", line)
            if m and scriptlets is not None:
                rule = parse_scriptlet(m.group(2))
                parts = split_domains_loose(m.group(1), ",")
                if parts and rule[0] in SCRIPTLETS:
                    for d in parts[0]:
                        d = re.sub(r"^www\.", "", d)
                        if rule not in scriptlets.setdefault(d, []):
                            scriptlets[d].append(rule)
                continue
            # AdGuard/uBlock extras we cannot use: HTML filtering, scriptlets, CSS injection
            if "$$" in line or "$@$" in line or re.search(r"#@?[$?%]+#|#@?\+js", line):
                continue
            if "#@#" in line:
                doms, sel = line.split("#@#", 1)
                parts = split_domains(doms, ",", wild=True) if doms else ([], [])
                if parts and valid_selector(sel):
                    for d in parts[0] or ["*"]:
                        exceptions.setdefault(d, []).append(sel)
                continue
            if "##" in line:
                doms, sel = line.split("##", 1)
                if not valid_selector(sel) or sel.startswith(("+js", "^")):
                    continue
                if not doms:
                    generic.append(sel)
                    continue
                parts = split_domains(doms, ",", wild=True)
                if not parts:
                    continue
                inc, exc = parts
                for d in inc:
                    specific.setdefault(d, []).append(sel)
                for d in exc:
                    exceptions.setdefault(d, []).append(sel)
                continue
            if "#" in line:
                continue  # any other special syntax; network rules have no '#'
            rule = convert_network(line)
            if rule is None:
                continue
            if isinstance(rule, tuple) and rule[0] == "popup":
                if popups is not None:
                    add_popup(popups, rule[1])
                if rule[2] is None:
                    continue
                rule = rule[2]
            if isinstance(rule, tuple):  # generichide exception
                m = re.match(r"^\|\|([a-z0-9.-]+)\^?$", rule[1])
                if m:
                    generichide.add(m.group(1))
                continue
            key = json.dumps(rule, sort_keys=True)
            if key not in seen:
                seen.add(key)
                network.append(rule)

    cosmetic = {
        "generic": sorted(set(generic)),
        "specific": {d: sorted(set(s)) for d, s in specific.items()},
        "exceptions": {d: sorted(set(s)) for d, s in exceptions.items()},
        "generichide": sorted(generichide),
    }
    return network, cosmetic


def main():
    seen, budget = set(), MAX_RULES
    scriptlets = {}
    rules_dir = OUT_DIR / "rules"
    rules_dir.mkdir(exist_ok=True)
    meta, cosmetic_all, resources = [], {}, []
    popup_all = {}
    scriptlets_by_list = {}  # list id -> {domain: [rules]} (uBlock syntax)
    ag_own = {}              # AdGuard's own rules (AdGuard syntax) of AdGuard Base / Quick Fixes
    ag_more = {}             # AdGuard German / Tracking (AdGuard syntax)

    for list_id, name, desc, urls in LISTS:
        text = None
        if list_id in LOCAL_LISTS:
            text = LOCAL_LISTS[list_id].read_text(encoding="utf-8")
            urls_to_try = []
        else:
            urls_to_try = urls
        for url in urls_to_try:
            try:
                text = fetch(url)
                break
            except Exception as e:  # try the next mirror
                print(f"  {url}: {e}")
        if text is None:
            print(f"WARNUNG: {name} konnte nicht geladen werden und wird übersprungen.")
            continue

        # scriptlets of the adult *blocking* list are not needed (that list only blocks sites)
        popups = {"domains": set(), "filters": [], "seen": set()}
        list_scriptlets = scriptlets_by_list.setdefault(list_id, {})
        network, cosmetic = parse_list(text, seen, None if list_id in DEFAULT_OFF else list_scriptlets, popups)
        if popups["domains"] or popups["filters"]:
            popup_all[list_id] = {"domains": sorted(popups["domains"]), "filters": popups["filters"]}
        network = merge_domain_rules(network)
        if list_id in PAGE_BLOCK:
            network = add_warning_redirects(network, PAGE_BLOCK[list_id])
        network.sort(key=lambda r: -r["priority"])  # allow rules first
        if len(network) > budget:
            print(f"  Hinweis: Regel-Limit erreicht, {len(network) - budget} Regeln von {name} entfallen.")
            network = network[:max(budget, 0)]
        budget -= len(network)
        for i, rule in enumerate(network, 1):
            rule["id"] = i
        (rules_dir / f"{list_id}.json").write_text(
            json.dumps(network, separators=(",", ":")), encoding="utf-8")
        resources.append({"id": list_id, "enabled": list_id not in DEFAULT_OFF, "path": f"rules/{list_id}.json"})
        cosmetic_all[list_id] = cosmetic
        hide = len(cosmetic["generic"]) + sum(len(v) for v in cosmetic["specific"].values())
        meta.append({"id": list_id, "name": name, "description": desc, "urls": urls,
                     "security": list_id in SECURITY_LISTS, "warningPage": PAGE_BLOCK.get(list_id),
                     "defaultOff": list_id in DEFAULT_OFF, "rules": len(network), "hide": hide})
        print(f"{name}: {len(network)} Netzwerkregeln, {hide} Ausblend-Regeln")

    for name, target, urls, with_cosmetic in AG_EXTRA:
        text = None
        for url in urls:
            try:
                text = fetch(url)
                break
            except Exception as e:
                print(f"  {url}: {e}")
        if text is None or target not in cosmetic_all:
            print(f"WARNUNG: {name} konnte nicht geladen werden und wird übersprungen.")
            continue
        own = target == "adguard_base"
        n = add_ag_extra(text, ag_own if own else ag_more, cosmetic_all[target] if with_cosmetic else None)
        print(f"{name}: {n} zusätzliche Skript-Regeln" + (" + Ausblend-Regeln" if with_cosmetic else ""))

    # Final scriptlets per site. Where AdGuard has its own rules for a site, only
    # AdGuard's rules are used there (like in AdGuard): the uBlock versions of some
    # rules are rougher (e.g. "rmnt" empties a whole page script, AdGuard only
    # cuts out one piece) and can break the site.
    def add_rules(domain, rules):
        for rule in rules:
            if rule not in scriptlets.setdefault(domain, []):
                scriptlets[domain].append(rule)
    for d, rules in ag_own.items():
        add_rules(d, rules)
    for by_domain in scriptlets_by_list.values():
        for d, rules in by_domain.items():
            if d not in ag_own:
                add_rules(d, rules)
    for d, rules in ag_more.items():
        add_rules(d, rules)

    (OUT_DIR / "data" / "cosmetic-data.js").write_text(
        "// Generated by tools/update_filters.py - do not edit by hand.\n"
        "self.FILTER_LISTS = " + json.dumps(meta, ensure_ascii=True) + ";\n"
        "self.FILTER_LISTS_UPDATED = " + json.dumps(date.today().isoformat()) + ";\n"
        "self.COSMETIC = " + json.dumps(cosmetic_all, separators=(",", ":"), ensure_ascii=True) + ";\n",
        encoding="utf-8")

    (OUT_DIR / "data" / "popup-rules.js").write_text(
        "// Generated by tools/update_filters.py - pop-up rules ($popup), only for NEW tabs.\n"
        "self.POPUP_RULES = " + json.dumps(popup_all, separators=(",", ":"), ensure_ascii=True) + ";\n",
        encoding="utf-8")
    print("Popup-Regeln: " + ", ".join(f"{k}: {len(v['domains'])} Domains + {len(v['filters'])} Muster"
                                       for k, v in popup_all.items()))

    # Scriptlets: split into 32 small packages, so a site only loads the rules of
    # its package (data/scriptlets/bNN.js), + the domain list per package for background.js
    sl_dir = OUT_DIR / "data" / "scriptlets"
    sl_dir.mkdir(exist_ok=True)
    for old in sl_dir.glob("b*.js"):
        old.unlink()
    for old in (OUT_DIR / "data" / "scriptlet-data.js",):
        if old.exists():
            old.unlink()
    # Rules that insert code which rewrites its own script tag ("document.currentScript")
    # fail on pages with Trusted Types (e.g. YouTube) and then stop the page's script:
    # AdGuard switched them off for its own extension, so do we.
    dropped = 0
    for domain in list(scriptlets):
        keep = [r for r in scriptlets[domain]
                if not (r[0] in ("trusted-replace-node-text", "replace-node-text", "rpnt")
                        and any("currentScript" in a for a in r[1:]))]
        dropped += len(scriptlets[domain]) - len(keep)
        if keep:
            scriptlets[domain] = keep
        else:
            del scriptlets[domain]
    if dropped:
        print(f"Skript-Regeln mit Selbst-Umschreibung entfernt: {dropped}")
    # Rules for "site.*" (the site under any ending) get their own package
    wild = {d: r for d, r in scriptlets.items() if d.endswith(".*")}
    # (plain data; background.js hands it to the page when the site is opened)
    (sl_dir / "wild.json").write_text(json.dumps(wild, separators=(",", ":"), ensure_ascii=True), encoding="utf-8")
    buckets = [{} for _ in range(SCRIPTLET_BUCKETS)]
    for domain, rules in scriptlets.items():
        if domain in wild:
            continue
        buckets[int(hashlib.md5(domain.encode()).hexdigest(), 16) % SCRIPTLET_BUCKETS][domain] = rules
    for i, bucket in enumerate(buckets):
        (sl_dir / f"b{i:02d}.js").write_text(
            "window.__sepSL = " + json.dumps(bucket, separators=(",", ":"), ensure_ascii=True) + ";\n",
            encoding="utf-8")
    (OUT_DIR / "data" / "scriptlet-domains.js").write_text(
        "// Generated by tools/update_filters.py - sites with scriptlet rules, per package.\n"
        "self.SCRIPTLET_BUCKETS = " + json.dumps([sorted(b) for b in buckets], separators=(",", ":")) + ";\n"
        "self.SCRIPTLET_WILD = " + json.dumps(sorted(d[:-2] for d in wild), separators=(",", ":")) + ";\n",
        encoding="utf-8")
    print(f"Scriptlets: {sum(len(v) for v in scriptlets.values())} Regeln für {len(scriptlets)} Seiten")

    # Register the rulesets in manifest.json (own rules.json stays first)
    manifest_path = OUT_DIR / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["declarative_net_request"]["rule_resources"] = (
        [{"id": "ad_rules", "enabled": True, "path": "rules/own.json"}] + resources)
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    old_single = OUT_DIR / "rules_easylist.json"
    if old_single.exists():
        old_single.unlink()
    print(f"Fertig: {MAX_RULES - budget} Netzwerkregeln insgesamt. "
          "Danach die Erweiterung in chrome://extensions neu laden.")


if __name__ == "__main__":
    sys.exit(main())
