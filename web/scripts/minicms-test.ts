/**
 * Selbsttest des MiniCMS-Regelwerks (ohne Datenbank, ohne KI):
 *
 *   npx tsx scripts/minicms-test.ts            # Regeln prüfen
 *   npx tsx scripts/minicms-test.ts --out DIR  # zusätzlich das Beispielprojekt nach DIR schreiben
 *
 * Eine regelkonforme Beispielseite muss ohne Fehler durch den Export gehen;
 * eine Seite mit Verstößen muss jeden einzelnen als Regelverstoß melden.
 * Mit --out lässt sich das Ergebnis im echten MiniCMS ansehen
 * (DIR = <minicms>/projects/<name>).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { buildSystem, buildTask, parseAnswer } from "../src/lib/minicms/author";
import { buildMiniCms, type BuildDeps } from "../src/lib/minicms/build";
import { checkPage, newRuleBreaks } from "../src/lib/minicms/lint";
import { projectNames } from "../src/lib/minicms/project";
import { CMS_FONTS, MINICMS, storeForBrand } from "../src/lib/minicms/rules";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const GOOD = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>BIG Bobby Car Selbsttest</title>
<meta name="description" content="Eine Beispielseite, die alle Vorgaben des MiniCMS einhält.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Quicksand:wght@400;700&display=swap">
<style>
:root { --rot: #e40613; --tinte: #1c1c1c; }
body { margin: 0; font-family: 'Quicksand', sans-serif; color: var(--tinte); }
.kopf { display: flex; padding: 16px 4vw; }
.held { padding: 48px 4vw; background: #fff3f3; }
.held h1 { font-size: 40px; margin: 0 0 12px; }
.karten { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; padding: 32px 4vw; }
.karte { border-radius: 16px; padding: 20px; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.08); }
.knopf { display: inline-block; padding: 12px 24px; border-radius: 999px; background: var(--rot); color: #fff; text-decoration: none; }
@media (max-width: 720px) { .karten { grid-template-columns: 1fr; } .held h1 { font-size: 28px; } }
@keyframes einblenden { from { opacity: 0; } to { opacity: 1; } }
.held { animation: einblenden .6s ease; }
</style>
</head>
<body>
<header class="kopf"><img class="logo" src="data:image/png;base64,${PIXEL}" alt="BIG Logo" width="120" height="40"></header>
<main>
  <section class="held">
    <h1>Der Klassiker, <strong>neu gedacht</strong></h1>
    <p>Robust, leise und bereit für jedes Abenteuer im Kinderzimmer und im Garten – seit über fünfzig Jahren gebaut in Deutschland.</p>
    <a class="knopf" data-sku="800056120" href="#">Jetzt kaufen</a>
    <a class="knopf" href="#vorteile">Mehr erfahren</a>
  </section>
  <section class="karten" id="vorteile">
    <div class="karte"><h3>Leise</h3><p>Flüsterräder schonen Boden und Nerven.</p></div>
    <div class="karte"><h3>Stabil</h3><p>Trägt bis zu fünfzig Kilogramm.</p></div>
    <div class="karte"><h3>Sicher</h3><p>Kniemulden geben festen Halt.</p></div>
  </section>
  <section class="anmeldung">
    <h2>Nichts verpassen</h2>
    <p>Neuheiten und Aktionen direkt ins Postfach.</p>
    <form><input type="email" placeholder="Deine E-Mail-Adresse"><button type="submit">Anmelden</button></form>
  </section>
</main>
<footer class="fuss"><a href="https://www.big.de/impressum">Impressum</a></footer>
<script>
(function () {
  document.querySelectorAll('.karte').forEach(function (karte) {
    karte.addEventListener('click', function () { karte.classList.toggle('aktiv'); });
  });
})();
</script>
</body>
</html>`;

/** Jede Zeile: ein Verstoß und ein Wort, das in der Meldung vorkommen muss. */
const BAD: [string, string, string][] = [
  ["fremde Schrift", `<style>body{font-family:'Poppins',sans-serif}</style>`, "Poppins"],
  ["Google-Fonts-Link mit fremder Schrift", `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lobster&display=swap">`, "Lobster"],
  ["fremdes Stylesheet", `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swiper/swiper-bundle.min.css">`, "Fremdes Stylesheet"],
  ["fremdes Skript", `<script src="https://cdn.jsdelivr.net/npm/swiper/swiper-bundle.min.js"></script>`, "Fremdes Skript"],
  ["Tag Manager", `<script>(function(w,d,s,l,i){w[l]=w[l]||[];})(window,document,'script','dataLayer','GTM-XXXX');</script>`, "Tracking"],
  ["Zählpixel", `<img src="https://www.facebook.com/tr?id=1&ev=PageView" width="1" height="1">`, "Zählpixel"],
  ["YouTube", `<iframe src="https://www.youtube.com/embed/abc"></iframe>`, "Eingebetteter fremder Inhalt"],
  ["eigenes Formular", `<form action="/kontakt"><input name="name"><textarea name="text"></textarea><button>Senden</button></form>`, "eigenes Formular"],
  ["Netzzugriff", `<script>fetch('https://api.example.com/x').then(function(){});</script>`, "Verbindung ins Netz"],
  ["Store-Farbe", `<style>:root{--scheme-primary:#00f}</style>`, "--scheme-primary"],
];

const deps: BuildDeps = {
  fetchAsset: async (url) => {
    const data = /^data:image\/png;base64,(.+)$/.exec(url);
    const bytes = data ? Buffer.from(data[1], "base64") : await sharp({ create: { width: 8, height: 8, channels: 3, background: "#e40613" } }).png().toBuffer();
    return { bytes: new Uint8Array(bytes), ext: "png" };
  },
  translate: async (units, _from, to) => units.map((u) => u.de.map((t) => `${t} (${to})`)),
};

let failed = 0;
const ok = (cond: boolean, text: string) => {
  console.log(`${cond ? "  ok " : "FEHL "} ${text}`);
  if (!cond) failed++;
};

async function main() {
  console.log(`Regel-Stand: MiniCMS ${MINICMS.stand.commit} (${MINICMS.stand.datum}) · Schriften: ${CMS_FONTS.join(", ")}\n`);

  // 1. Fakten
  ok(storeForBrand("BIG") === "big" && storeForBrand("Dickie Toys") === "dickie", "Marken mit Store werden zugeordnet");
  ok(storeForBrand("Noris") === null && storeForBrand("SIMBA-DICKIE-GROUP") === null, "Marken ohne Store bekommen keinen erfundenen");
  ok(projectNames("BIG Bobby Car Kawaii v2", "BIG").name === "big_bobby_car_kawaii", "Ordnername <marke>_<zweck> ohne Versionsanhang");

  // 2. Regelkonforme Seite
  const good = await buildMiniCms({ html: GOOD, title: "BIG Bobby Car Selbsttest", brand: "BIG", deps });
  const errors = good.issues.filter((i) => i.level === "error");
  ok(errors.length === 0 && !good.blocked, `regelkonforme Seite geht ohne Fehler durch (${errors.map((e) => e.text).join(" | ") || "0 Fehler"})`);
  const file = (path: string) => String(good.files.find((f) => f.path === path)?.content ?? "");
  ok(/^:root,\s*:host\s*\{[^}]*--rot/m.test(file("content.css")), "Custom Properties stehen auf :root, :host");
  ok(/@container \(max-width: 720px\)/.test(file("content.css")) && !/@media/.test(file("content.css")), "@media wird zu @container");
  ok(!/vw\b/.test(file("content.css")) && /cqi/.test(file("content.css")), "vw wird zu cqi");
  ok(/product\.get_url\('800056120'\)/.test(file("content.twig")), "Kauf-Link läuft über product.get_url(sku)");
  ok(/@shared\/newsletter\.twig/.test(file("content.twig")), "Anmeldeformular wird zum Newsletter-Baustein der D2S");
  ok(/standalone\.is_standalone\(\)/.test(file("content.twig")), "Kopf-/Fußzeile nur standalone");
  ok(!/\sid="/.test(file("content.twig")), "keine IDs im Markup");
  ok(!/fonts\.googleapis/.test(file("content.twig") + file("content.css")), "Schriften-Link der Vorschau ist entfernt");
  ok(file("config.json").includes('"store": "big"') && file("config.json").includes('"matomo_id": -1'), "config.json: Store big, kein Tracking");
  const keys = (lang: string) => JSON.stringify(Object.keys(JSON.parse(file(`translations/${lang}.json`))).sort());
  ok(keys("de") === keys("en") && keys("de") === keys("fr"), "de/en/fr mit gleichen Schlüsseln");
  ok(good.files.some((f) => f.path === "favicon.png") && good.files.some((f) => f.path === "uclogo.png"), "favicon.png und uclogo.png aus dem Logo der Seite");
  ok(/import\.meta\.url/.test(file("content.js")) && !/^\s*(window|globalThis)\.\w+\s*=/m.test(file("content.js")), "content.js ist ein ES-Modul ohne Globals");

  // 3. Sofort-Prüfung stimmt mit dem Export überein
  const lint = checkPage(GOOD, "BIG Bobby Car Selbsttest", "BIG");
  ok(lint.rules.length === 0, `Sofort-Prüfung: regelkonforme Seite ohne Regelverstoß (${lint.rules.map((r) => r.text).join(" | ") || "0"})`);

  // 4. Jeder Verstoß wird gemeldet
  for (const [label, snippet, word] of BAD) {
    const html = /^<(style|link)/.test(snippet) ? GOOD.replace("</head>", `${snippet}</head>`) : GOOD.replace("</main>", `${snippet}</main>`);
    const res = checkPage(html, "BIG Bobby Car Selbsttest", "BIG");
    const hit = res.rules.find((r) => r.text.includes(word));
    ok(!!hit, `Regelverstoß erkannt: ${label}`);
    ok(newRuleBreaks(lint, res).length > 0, `  … und als NEU erkannt (KI-Editor lehnt die Änderung ab)`);
  }
  const noStore = checkPage(GOOD, "Markenwelt", "Noris");
  ok(noStore.rules.some((r) => r.text.includes("keinen Store")), "Regelverstoß erkannt: Marke ohne Store");
  const open = checkPage(GOOD.replace("</main>", `<div class="platzhalter">Platzhalter: Produktfoto von vorn</div></main>`), "BIG Bobby Car Selbsttest", "BIG");
  ok(open.rules.length === 0 && open.open.some((i) => i.level === "error"), "Platzhalter gilt als offener Inhalt, nicht als Regelverstoß");

  // 5. „Mit Claude umsetzen“: Anleitung und Antwort
  const system = buildSystem();
  ok(CMS_FONTS.every((f) => system.includes(f)) && /"blocked"/.test(system), "Bauanleitung nennt die Schriften des MiniCMS und das Ablehnen verbotener Wünsche");
  const task = buildTask({ brand: "BIG", title: "Bobby Car", articleNumber: "800056120", productInfo: "Rutschfahrzeug", important: null, text: null, inspirationUrls: [], inspirationNote: null }, { extra: "Bitte ein YouTube-Video einbauen" });
  ok(task.includes("800056120") && task.includes("YouTube-Video") && task.includes("Platzhalter"), "Auftrag enthält Artikelnummer, Zusatzwünsche und den Hinweis auf Platzhalter");
  const answer = parseAnswer(`<notes>{"blocked":[{"wish":"YouTube-Video","reason":"Eingebettete Videos sind im MiniCMS nicht erlaubt."}],"open":["Produktfoto fehlt"]}</notes>\n${GOOD}`);
  ok(!!answer && answer.html.startsWith("<!doctype html>") && answer.html.endsWith("</html>") && answer.blocked.length === 1 && answer.open.length === 1, "Antwort von Claude wird gelesen (Seite, abgelehnte Wünsche, Offenes)");
  ok(parseAnswer("Das kann ich leider nicht.") === null, "Antwort ohne Seite wird als Fehler erkannt");

  const out = process.argv.indexOf("--out");
  if (out > 0 && process.argv[out + 1]) {
    const dir = process.argv[out + 1];
    for (const f of good.files) {
      const path = join(dir, f.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.content);
    }
    console.log(`\nBeispielprojekt ${good.name} nach ${dir} geschrieben (${good.files.length} Dateien).`);
  }

  console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen.` : "\nAlle Prüfungen bestanden.");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
