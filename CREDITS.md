# Credits / Quellenangaben

Separ – Ad Blocker is licensed under the **GNU General Public License v3.0 or later** (see `LICENSE`).

The extension contains converted versions of the following filter lists. Many thanks to their authors.
Each list keeps its own license; the converted files are in `rules/` and `cosmetic-data.js`.

| List | Authors | Source | License |
|---|---|---|---|
| EasyList | The EasyList authors | https://easylist.to | GPL-3.0 / CC BY-SA 3.0 |
| EasyList Germany | The EasyList Germany authors | https://easylist.to | GPL-3.0 / CC BY-SA 3.0 |
| EasyPrivacy | The EasyList authors | https://easylist.to | GPL-3.0 / CC BY-SA 3.0 |
| Fanboy's Cookiemonster List (EasyList Cookie List) | Fanboy, The EasyList authors | https://secure.fanboy.co.nz | GPL-3.0 / CC BY-SA 3.0 |
| AdGuard Base filter | AdGuard Software Ltd. | https://github.com/AdguardTeam/AdguardFilters | GPL-3.0 |
| AdGuard Annoyances filter | AdGuard Software Ltd. | https://github.com/AdguardTeam/AdguardFilters | GPL-3.0 |
| uBlock filters, uBlock quick fixes | Raymond Hill and the uBlock Origin contributors | https://github.com/uBlockOrigin/uAssets | GPL-3.0 |
| PersianBlocker | MasterKia / KhodeKiaa and contributors | https://codeberg.org/KhodeKiaa/PersianBlocker | AGPL-3.0 |
| URLhaus Malicious URL Blocklist | curben, data by abuse.ch URLhaus | https://gitlab.com/malware-filter/urlhaus-filter | MIT (data: CC0) |
| HaGeZi's NSFW list (adult content, off by default) | HaGeZi | https://github.com/hagezi/dns-blocklists | GPL-3.0 |
| Phishing URL Blocklist | curben, data by PhishTank, OpenPhish, PhishStats | https://gitlab.com/malware-filter/phishing-filter | MIT (data: see source) |

Scriptlets and stand-in resources follow the uBlock Origin / AdGuard conventions;
the implementations in `extension/content/scriptlets.js` and `extension/data/decoy/` are Separ's own.

The lists are updated automatically by the extension from the sources above.
`tools/update_filters.py` rebuilds the built-in copies.
