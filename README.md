<p align="center">
  <img src="docs/images/icon512.png" width="112" alt="Separ icon">
</p>

<h1 align="center">Separ – Ad Blocker</h1>

<p align="center">
  Blocks ads, trackers, pop-ups and cookie banners – and helps when a site breaks.<br>
  <em>Separ (سپر) is Persian for “shield”.</em><br><br>
  <a href="https://mehrdadbabaei.github.io/separ/">Website</a> ·
  <a href="https://mehrdadbabaei.github.io/separ/privacy.html">Privacy</a> ·
  <a href="https://paypal.me/mehrdadbabaei">Support ❤️</a>
</p>

<p align="center">
  <img src="docs/images/screenshot-1-popup.png" width="49%" alt="Popup">
  <img src="docs/images/screenshot-2-fix.png" width="49%" alt="Fix this site assistant">
  <img src="docs/images/screenshot-3-addresses.png" width="49%" alt="Addresses of this page">
  <img src="docs/images/screenshot-4-popup-killer.png" width="49%" alt="Pop-up killer">
</p>

## Features

| | |
|---|---|
| 🧠 **Pop-up killer** | Recognizes pop-up ads on made-up domains like `lomavirepusa.example`, closes them and blocks them from then on |
| 🔧 **Fix this site** | Finds out step by step which rule breaks a site and only allows exactly that – ads stay blocked |
| 📋 **Addresses of this page** | See everything a page loads, block or allow it with one click |
| 🛡️ **Protection** | Malware and phishing sites are stopped with a warning page |
| 📚 **Filter lists** | EasyList, EasyList Germany, AdGuard Base, PersianBlocker, EasyPrivacy, cookie banners, annoyances – updated weekly |
| 🎬 **Video & social** | YouTube and X ads, video ads in common players are skipped |
| 🍪 **Extras** | Cookie banners rejected automatically, ad blocker walls removed, tracking parameters stripped from links |
| ⚙️ **Control** | Per-site switch, pause, element picker, own filters, lists by URL, statistics, backup, sync, keyboard shortcuts |
| 🌍 **Languages** | English, Deutsch, فارسی |

## Installation

- **Chrome Web Store:** coming soon
- **Manually:** download this repository, open `chrome://extensions`, turn on *Developer mode*, click *Load unpacked* and choose the folder **`extension`**.

## Project structure

```
extension/        the Chrome extension (this folder is loaded / packed)
  manifest.json
  background.js   blocking, element hiding, pop-up killer, assistant, statistics, sync
  pages/          popup, settings, addresses, assistant, warning page
  content/        scripts that run in web pages (YouTube, X, picker, page helpers)
  lib/            translations and filter parser
  data/           element hiding data of the filter lists (generated)
  rules/          network rules of the filter lists (generated) + own.json
  icons/
  _locales/       de, en, fa
lists/            private list (private.txt, never uploaded) – built into the app only as hashes
docs/             website (GitHub Pages) and privacy policy
  images/         icon, screenshots, promo tile
store/            texts for the Chrome Web Store listing
tools/            scripts: filter lists, icons, store images, store ZIP
```

## Development

| Command | What it does |
|---|---|
| `py -I tools\update_filters.py` | Downloads the filter lists and rebuilds `extension/rules` and `extension/data` |
| `powershell -ExecutionPolicy Bypass -File tools\make_icons.ps1` | Draws the icons |
| `powershell -ExecutionPolicy Bypass -File tools\make_store_images.ps1 -Shots <folder>` | Builds screenshots and promo tile |
| `powershell -ExecutionPolicy Bypass -File tools\build_store.ps1` | Builds `dist/separ-<version>.zip` for the Chrome Web Store |

## Privacy

Separ collects no data. Everything is processed locally in your browser – see the [privacy policy](https://mehrdadbabaei.github.io/separ/privacy.html).

## Support

If Separ is useful to you, you can support the development: **[paypal.me/mehrdadbabaei](https://paypal.me/mehrdadbabaei)**

## License

[GPL-3.0](LICENSE). The included filter lists keep their own licenses, see [CREDITS.md](CREDITS.md).

---

<details>
<summary><b>Deutsch</b></summary>

**Separ** blockiert Werbung, Tracker, Popups und Cookie-Banner – und hilft, wenn eine Seite dadurch nicht mehr funktioniert.
Besonderheiten: Popup-Killer für Werbung mit erfundenen Domainnamen, „Seite reparieren“-Assistent, Adressliste jeder Seite,
Schutz vor Malware und Phishing, Filterlisten aktualisieren sich wöchentlich selbst. Oberfläche auf Deutsch, Englisch und Persisch.

Manuell installieren: Repository herunterladen, `chrome://extensions` öffnen, *Entwicklermodus* einschalten,
*Entpackte Erweiterung laden* und den Ordner **`extension`** wählen.
</details>

<details>
<summary><b>فارسی</b></summary>

<div dir="rtl">

**سپر** تبلیغات، ردیاب‌ها، پاپ‌آپ‌ها و بنرهای کوکی را مسدود می‌کند – و وقتی سایتی خراب شود کمک می‌کند.
ویژگی‌ها: پاپ‌آپ‌کش، دستیار «تعمیر این سایت»، فهرست آدرس‌های هر صفحه، محافظت در برابر بدافزار و فیشینگ، فهرست PersianBlocker برای سایت‌های فارسی.

نصب دستی: مخزن را دانلود کن، `chrome://extensions` را باز کن، *حالت توسعه‌دهنده* را روشن کن، *Load unpacked* را بزن و پوشه **`extension`** را انتخاب کن.

</div>
</details>
