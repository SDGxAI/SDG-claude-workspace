# SDG Sites – Hinweise für Claude

Die Anwendung liegt in `web/` (Next.js 14, Supabase, Hosting bei Vercel). Mit
ihr entstehen Landingpages der SIMBA-DICKIE-GROUP, die an die Agentur D2S
gehen und dort in ihrem Mini-CMS laufen.

## Das Mini-CMS der D2S ist verbindlich

1. **Regeln vor Wünschen.** Verstößt ein Wunsch gegen das Mini-CMS (eigene
   Schrift, fremdes Skript oder CDN, Tracking, Google Tag Manager, YouTube
   oder Karten, eigenes Formular, Marke ohne Store …), wird er **nicht**
   umgesetzt – auch nicht teilweise oder als Übergangslösung. Stattdessen
   sagen: was nicht geht, welche Vorgabe es verbietet, und dass nur die D2S
   das ändern kann.
2. **Übergabe nur über „Exportieren → Für die Agentur (MiniCMS)“.** Nichts
   geht von Hand an die Agentur. Der Export sperrt, solange Fehler offen sind
   – diese Sperre wird nicht gelockert.
3. **Eine Quelle für die Regeln.** Alles, was eine Seite baut oder ändert,
   bezieht die Vorgaben aus `web/src/lib/minicms/rules.ts`. Die Fakten
   (Stores, Schriften, Dateitypen, Twig-Sandbox) stehen in
   `rules.generated.json` und werden mit `node scripts/minicms-regeln.mjs`
   direkt aus dem Mini-CMS gelesen – nie von Hand ändern, nie aus dem
   Gedächtnis ergänzen.
4. **Bei Abweichungen gilt das Mini-CMS.** Prüfungen in `web/src/lib/minicms/`
   sind Nachbauten. Wer sie ändert, liest vorher im Mini-CMS nach (`AGENTS.md`,
   `config.schema.json`, `Helpers/Media.php`, `Mini.php`). Ist keine Kopie des
   Mini-CMS erreichbar, die Prüfung nicht lockern, sondern nachfragen.
5. **Kein Code und kein Text der D2S in dieses Repository** – es ist
   öffentlich. Erlaubt sind nur die Fakten aus der Fakten-Datei.

Die ganze Checkliste: `web/docs/MINICMS.md`.

## Prüfen vor jedem Pull Request

```bash
cd web
npx tsc --noEmit -p .
npx next lint
npx tsx scripts/minicms-test.ts
NODE_OPTIONS=--conditions=react-server npx tsx scripts/dropbox-test.ts
```

Der letzte Befehl prüft das Regelwerk: Eine regelkonforme Beispielseite muss
ohne Fehler durch den Export gehen, jeder Verstoß muss gemeldet werden.

Der vierte Befehl prüft die feste Dropbox-Verbindung gegen eine nachgebaute
Dropbox-Schnittstelle und die Farbmessung für den KI-Editor (nur nötig, wenn
sich `web/src/lib/dropbox*.ts` oder `web/src/lib/page/look.ts` ändert).
