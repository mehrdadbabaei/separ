# Microsoft Edge Add-ons – Einreichen

Das Paket ist dasselbe wie für Chrome. Die langen Beschreibungstexte stehen in
`store/STORE-EINTRAG.md`; für Edge nur die unten genannte Stelle ändern.

Die Feldnamen im Partner Center können leicht abweichen – sie sind hier aus dem
Gedächtnis notiert, nicht am Formular geprüft.

---

## 1. Konto
- https://partner.microsoft.com/dashboard/microsoftedge → mit Microsoft-Konto anmelden
- Als Einzelentwickler für das „Microsoft Edge"-Programm registrieren (kostenlos).

## 2. Paket
- Datei: `dist/separ-<version>.zip` (ab 4.13.11: Texte in der Erweiterung nennen
  „Browser" statt „Chrome")
- Erstellt mit `powershell -ExecutionPolicy Bypass -File tools\build_store.ps1`

## 3. Verfügbarkeit
- Sichtbarkeit: Öffentlich
- Märkte: alle

## 4. Eigenschaften
- **Kategorie:** Privacy & Security (falls nicht vorhanden: Productivity)
- **Datenschutzerklärung nötig:** Ja → `https://mehrdadbabaei.github.io/separ/privacy.html`
- **Website:** https://github.com/mehrdadbabaei/separ
- **Support:** https://github.com/mehrdadbabaei/separ/issues
- **Inhalte für Erwachsene:** Nein

## 5. Store-Eintrag (je Sprache: English, Deutsch, فارسی)
- **Beschreibung:** Text aus `STORE-EINTRAG.md`, mit einer Änderung:
  - English: „optional sync via your Chrome account" → „optional sync via your browser account"
  - Deutsch: „optional Sync über dein Chrome-Konto" → „optional Sync über dein Browser-Konto"
- **Logo (300 × 300):** `docs/images/icon300.png`
- **Kleine Werbekachel (440 × 280):** `docs/images/promo-small-440x280.png`
- **Screenshots (1280 × 800):** `docs/images/screenshot-1-*.png` bis `screenshot-5-*.png`
- **Suchbegriffe** (höchstens 7, kurz halten):
  - ad blocker
  - popup blocker
  - tracker blocker
  - cookie banner
  - privacy
  - Werbeblocker
  - adblock

Keine Namen von Filterlisten oder anderen Produkten in Beschreibung und
Suchbegriffen (gleiche Lehre wie bei der Chrome-Ablehnung wegen Keyword-Spam).

## 6. Hinweise für die Prüfung („Notes for certification")
Englisch, zum Einfügen:

> Separ is an ad blocker built on Manifest V3 (declarativeNetRequest). No account
> or login is needed to test it: install, open any news site, and the popup shows
> the number of blocked requests.
>
> All executable code is part of the package. The weekly update downloads filter
> lists only. They contain data: addresses, CSS selectors, and for counter-scripts
> the name of a function and its parameters. The functions themselves are in
> content/scriptlets.js in the package; unknown names are ignored. No downloaded
> text is ever executed (no eval, no new Function, no remote script tags).
>
> The extension collects no user data. Everything is processed locally.

## 7. Nach der Freigabe
- Link zum Edge-Eintrag in `README.md` und `docs/index.html` ergänzen.
- Jede neue Version muss in beiden Stores getrennt hochgeladen werden.
