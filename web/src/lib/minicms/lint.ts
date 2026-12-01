import { checkProject } from "./check";
import { convertPage } from "./convert";
import { bannerColors, checkStore, configJson, metaTwig, metaUnits, nest, projectNames } from "./project";
import { Issues, type Issue, type MiniCmsFile } from "./types";

/**
 * Sofort-Prüfung einer Seite gegen das MiniCMS – dieselbe Umwandlung und
 * dieselben Regeln wie beim Export, nur ohne Bilder zu laden und ohne zu
 * übersetzen. Läuft in Millisekunden und wird überall dort genutzt, wo eine
 * Seite entsteht oder sich ändert (Claude, KI-Editor, Upload, Projektseite).
 * So fällt ein Regelverstoß beim Bauen auf und nicht erst bei der Übergabe.
 */
export interface PageCheck {
  /** Ordnername, den das Projekt im MiniCMS bekommt. */
  name: string;
  issues: Issue[];
  /** Regelverstöße – blockieren die Übergabe. */
  rules: Issue[];
  /** Regelverstöße, die sich in der Seite selbst beheben lassen (also ohne den fehlenden Store). */
  fixable: Issue[];
  /** Offene Inhalte (Platzhalter, fehlende Artikelnummern …). */
  open: Issue[];
}

export function checkPage(html: string, title: string, brand: string | null): PageCheck {
  const issues = new Issues();
  const names = projectNames(title, brand);
  checkStore(names, brand, issues);
  const storeIssue = issues.list[0]?.text;

  try {
    const conv = convertPage({ html, name: names.name, token: names.token, issues });
    const units = [...metaUnits({ meta: conv.meta, units: conv.units, title, brand, issues }), ...conv.units];
    const pairs: [string, string][] = [];
    units.forEach((u) => u.keys.forEach((k, j) => pairs.push([k, u.de[j]])));
    const lang = conv.sourceLang;
    const files: MiniCmsFile[] = [
      // Bilder kommen erst beim Export dazu – hier reicht ein gültiger Dateiname
      { path: "content.twig", content: conv.twig.replace(/__SDG_ASSET_(\d+)__/g, "public/bild_$1.png") },
      { path: "content.css", content: conv.css },
      { path: "content.js", content: conv.js },
      { path: `translations/${lang}.json`, content: JSON.stringify(nest(pairs, issues)) },
      { path: "meta.json.twig", content: metaTwig(bannerColors(conv.css)) },
      { path: "config.json", content: configJson(names.store) },
    ];
    checkProject(files, issues, [lang]);
  } catch (err) {
    issues.error(`Die Seite konnte nicht geprüft werden (${(err as Error).message}).`, "technik");
  }

  const list = issues.sorted();
  const rules = list.filter((i) => i.level === "error" && i.kind === "regel");
  return {
    name: names.name,
    issues: list,
    rules,
    fixable: rules.filter((i) => i.text !== storeIssue),
    open: list.filter((i) => i.level !== "info" && i.kind !== "regel"),
  };
}

/** Regelverstöße, die eine Änderung NEU in die Seite gebracht hat. */
export function newRuleBreaks(before: PageCheck, after: PageCheck): Issue[] {
  const known = new Set(before.rules.map((i) => i.text));
  return after.rules.filter((i) => !known.has(i.text));
}
