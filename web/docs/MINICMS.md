# Mini-CMS der D2S – das Regelwerk in SDG Sites

Jede Landingpage aus SDG Sites geht an die Agentur D2S und läuft dort in ihrem
Mini-CMS. Die Vorgaben des Mini-CMS sind deshalb **verbindlich** – für Claude,
für den KI-Editor, für hochgeladene Seiten und für den Export.

**Grundsatz:** Verlangt ein Wunsch etwas, das das Mini-CMS verbietet, wird es
nicht gebaut – auch nicht teilweise und nicht als Umgehung. Stattdessen sagt
SDG Sites, was nicht geht, welche Vorgabe es verbietet und dass nur die D2S
das ändern kann.

**Übergabe:** An die D2S geht ausschließlich, was über **Exportieren → Für die
Agentur (MiniCMS)** erzeugt wurde. Das ZIP gibt es erst, wenn kein Fehler mehr
offen ist.

## Woher die Regeln kommen

| Was | Wo |
| --- | --- |
| Fakten aus dem Mini-CMS (Stores, Schriften, Dateitypen, Sprachen, Twig-Sandbox) | `src/lib/minicms/rules.generated.json` – automatisch erzeugt, nie von Hand ändern |
| Erzeugt mit | `node scripts/minicms-regeln.mjs` (liest eine Kopie des Mini-CMS, Standard `/srv/minicms`, Stand `origin/main`) |
| Regelwerk und Bauanleitung für Claude | `src/lib/minicms/rules.ts` |
| Sofort-Prüfung einer Seite | `src/lib/minicms/lint.ts` |
| Umwandlung ins Mini-CMS-Format und Export-Prüfung | `src/lib/minicms/convert.ts`, `css.ts`, `js.ts`, `check.ts`, `build.ts` |

Ändert die D2S ihr Mini-CMS (neue Schrift, neuer Store, neuer Dateityp), ändert
sich nur die Fakten-Datei. Auf dem Server prüft das täglich
`scripts/minicms-regeln-sync.sh` und öffnet bei einer Änderung einen Pull
Request. Im öffentlichen Repository stehen nur diese Fakten – kein Code und
kein Text der D2S.

## Wo die Regeln greifen

| Schritt | Was passiert |
| --- | --- |
| **Briefing** | Zeigt vor dem Bauen, was noch fehlt (Fotos, Artikelnummer). Für eine Marke ohne Store im Mini-CMS lässt sich keine Seite bauen. |
| **Briefing → „Mit Claude umsetzen“** | Claude bekommt Briefing, Fotos und die Bauanleitung. Die fertige Seite wird sofort geprüft; Verstöße behebt Claude in weiteren Durchgängen. Eine Seite mit Regelverstoß wird gar nicht erst angelegt. Wünsche, die das Mini-CMS verbietet, werden nicht gebaut und mit Begründung aufgelistet. |
| **KI-Editor** | Kennt die Regeln. Verbotene Wünsche lehnt er mit Begründung ab. Bringt eine Änderung trotzdem einen Verstoß in die Seite, wird sie nicht gespeichert. |
| **Claude von außen (Update-Schlüssel)** und **hochgeladene Dateien** | Die Regeln sind über `GET /api/ingest?regeln=1` abrufbar. Eine Seite mit Regelverstoß wird abgelehnt (Antwort 422, Verstöße im Feld `minicms`) und nicht gespeichert. |
| **Projektseite** | Die Ampel „Mini-CMS“ neben dem Titel zeigt jederzeit, ob die Seite passt und was offen ist. |
| **Export** | Wandelt die Seite um, lädt Bilder, übersetzt nach EN/FR und prüft alles noch einmal als Sicherheitsnetz. Weil kein Regelverstoß mehr in eine Seite gelangt, bleibt hier nur Rot, was bewusst offen gelassen wurde (Platzhalter, Blindtext) oder beim Export selbst ausfällt (Bild, Übersetzung). |

## Checkliste: Das muss eine Seite einhalten

Die Seite in SDG Sites ist **eine HTML-Datei**. Der Export macht daraus das
Projekt für das Mini-CMS. Damit dabei nichts verloren geht, gilt:

### Aufbau

- [ ] Eine HTML-Datei, `lang="de"`, ein `<style>`, höchstens ein `<script>` am Ende.
- [ ] `<title>` und `<meta name="description">` sind gesetzt (werden zu `meta.json.twig`).
- [ ] Kopfzeile, Fußzeile und Navigation stehen als `<header>`/`<footer>`/`<nav>` direkt im `<body>` – im Shop blendet das Mini-CMS sie aus.
- [ ] Alle Texte auf Deutsch, keine Sprachauswahl (DE/EN/FR liefert der Export).
- [ ] Die Seite funktioniert von 320 px bis zur Shop-Breite (1200–1280 px) und auch zweimal auf derselben Seite.

### Gestaltung (CSS)

- [ ] Nur Schriften, die das Mini-CMS bereitstellt (aktuell: Archivo, Brevia, Buntype, Mouse Memoirs, Quicksand, Roboto, Roboto Flex). Keine eigenen Schriftdateien, kein `@font-face`, kein `@import`.
- [ ] Für die Vorschau ist ein Google-Fonts-Link erlaubt, der **nur** diese Schriften lädt – er fällt beim Export weg.
- [ ] Kein CSS-Framework (Tailwind, Bootstrap …).
- [ ] Umbrüche nur mit `min-width`/`max-width` (werden zu Container-Abfragen). Keine Druck-, Dark-Mode- oder Geräte-Abfragen.
- [ ] `--scheme-primary` und `--scheme-primary-hover` werden nicht gesetzt – die Farbe gibt der Store vor.

### Verhalten (JavaScript)

- [ ] Nur eigenes, kleines JavaScript in der Seite. Keine Bibliotheken, kein `import`/`export`, nichts Globales.
- [ ] Keine Verbindung ins Netz (`fetch`, XHR, WebSocket, Beacon).

### Nicht möglich – dafür die D2S fragen

- [ ] Fremde Skripte oder Stylesheets, CDNs.
- [ ] Eingebettete fremde Inhalte: YouTube, Vimeo, Karten, Social-Media- oder Chat-Bausteine.
- [ ] Tracking jeder Art: Analytics, Pixel, Heatmaps. **Google Tag Manager lehnt die D2S grundsätzlich ab.** Matomo und Facebook richtet nur die D2S ein (`matomo_id` bleibt -1, `facebook_id` bleibt 0).
- [ ] Captchas und eigene Formulare. Erlaubt ist nur die Newsletter-Anmeldung (ein E-Mail-Feld) – sie wird durch den Baustein der D2S ersetzt.
- [ ] Eine Schrift, die im Mini-CMS fehlt: Schriftdateien (woff2 und otf) an die D2S schicken. Sobald sie dort eingebaut ist, erkennt SDG Sites sie von selbst.
- [ ] Eine Marke ohne Store im Mini-CMS (aktuell: Noris, SIMBA-DICKIE-GROUP).

### Bilder, Videos, Links

- [ ] Bilder als JPG, PNG oder SVG; Videos als MP4 mit Vorschaubild. Andere Bildformate wandelt der Export um; GIF-Animationen und WebM gehen nicht.
- [ ] Keine Platzhalter und kein Blindtext mehr auf der Seite.
- [ ] Kauf-Buttons tragen die Artikelnummer: `<a data-sku="800056120" href="#">`. Den Link zum Produkt holt das Mini-CMS aus dem Shop.
- [ ] Ein Marken-Logo in der Kopfzeile (Bild mit „logo“ im Namen) – daraus entstehen `favicon.png` und `uclogo.png`.

## Was der Export selbst erledigt

Klassen bekommen das Projekt-Präfix, IDs werden zu `data-`-Attributen, `@media`
wird zu `@container`, `vw` zu `cqi`, Variablen stehen auf `:root, :host`,
Texte wandern in `translations/{de,en,fr}.json`, Bilder nach `public/` und
werden über `media.get_asset_link()` eingebunden, gleich aufgebaute Bausteine
werden zu Schleifen, `content.js` wird ein ES-Modul, das nur im Shadow-Root
arbeitet. Dazu kommen `config.json`, `meta.json.twig`, `favicon.png`,
`uclogo.png` und ein Readme für die D2S.

## Prüfen

```bash
npx tsx scripts/minicms-test.ts
```

Eine regelkonforme Beispielseite muss ohne Fehler durch den Export gehen, und
jeder Verstoß muss gemeldet werden. Auf dem Server lässt sich das Ergebnis im
echten Mini-CMS ansehen:

```bash
npx tsx scripts/minicms-test.ts --out /srv/minicms/projects/big_bobby_car_selbsttest
```

Danach im Mini-CMS `cd public && php -S localhost:8000` starten und
`?t=big_bobby_car_selbsttest&lang=de` (auch `en`, `fr`) öffnen. Den
Testordner anschließend wieder löschen.

## Regeln ändern

Die Regeln macht die D2S, nicht SDG Sites. Wer etwas braucht, das hier als
„nicht möglich“ steht, fragt die D2S. Erlaubt sie es und baut es ins Mini-CMS
ein, kommt die Änderung über die Fakten-Datei an. Wird eine Prüfung im Code
angepasst, vorher im Mini-CMS nachlesen (`AGENTS.md`, `config.schema.json`,
`Helpers/Media.php`, `Mini.php`) – bei Abweichungen gilt das Mini-CMS.
