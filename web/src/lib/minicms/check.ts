import Twig from "twig";
import { ASK_D2S, MEDIA_LABEL, MINICMS, mediaExtAllowed } from "./rules";
import type { Issues, MiniCmsFile } from "./types";

/**
 * Automatische Kontrolle des fertigen Projekts – dieselben Punkte, auf die
 * die Agentur bzw. die D2S schaut. Rendert die Vorlage einmal mit
 * nachgebauten MiniCMS-Funktionen (Twig.js), um Syntaxfehler und fehlende
 * Übersetzungen zu finden.
 */

/** Twig-Befehle und -Filter, die die Sandbox des MiniCMS zulässt. */
const TWIG_TAGS = new Set([...MINICMS.sandbox.tags, ...MINICMS.sandbox.tags.map((t) => `end${t}`), "else", "elseif"]);
const TWIG_FILTERS = new Set(MINICMS.sandbox.filters);

/** Befehle und Filter einer Vorlage, die die Sandbox ablehnen würde. */
function outsideSandbox(source: string): string[] {
  const bad = new Set<string>();
  for (const m of source.matchAll(/\{%-?\s*([a-z_]+)/gi)) {
    if (!TWIG_TAGS.has(m[1])) bad.add(`{% ${m[1]} %}`);
  }
  for (const m of source.matchAll(/\{[{%]([\s\S]*?)[}%]\}/g)) {
    const code = m[1].replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''");
    for (const f of code.matchAll(/\|\s*([a-z_]+)/gi)) {
      if (!TWIG_FILTERS.has(f[1])) bad.add(`| ${f[1]}`);
    }
  }
  return [...bad];
}

let sharedReady = false;
let missing: Set<string> | null = null;
let dict: Record<string, unknown> = {};

function lookup(key: string): string | undefined {
  const v = key.split(".").reduce<unknown>((o, p) => (o && typeof o === "object" ? (o as Record<string, unknown>)[p] : undefined), dict);
  return typeof v === "string" ? v : undefined;
}

function setup() {
  if (sharedReady) return;
  sharedReady = true;
  Twig.cache(false);
  Twig.extendFilter("trans", (value: string) => {
    const v = lookup(String(value));
    if (v === undefined) missing?.add(String(value));
    return v ?? "";
  });
  Twig.twig({
    id: "@shared/buttonlink.twig",
    allowInlineIncludes: true,
    data: "<a class='minicms_button {% block button_extra_classes %}{% endblock %}' href='{% block link %}{% endblock %}'>{% block button_text %}{% endblock %}</a>",
  });
  Twig.twig({
    id: "@shared/newsletter.twig",
    allowInlineIncludes: true,
    data: "<form>{% block newsletter_headline %}{% endblock %}{% block newsletter_description %}{% endblock %}</form>",
  });
}

function text(files: MiniCmsFile[], path: string): string {
  const f = files.find((x) => x.path === path);
  return f && typeof f.content === "string" ? f.content : "";
}

function flatKeys(obj: unknown, prefix = ""): string[] {
  if (!obj || typeof obj !== "object") return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => flatKeys(v, prefix ? `${prefix}.${k}` : k));
}

/**
 * `langList`: die Sprachen, die das Projekt mitbringt. Der Export prüft alle
 * Pflichtsprachen; die Sofort-Prüfung einer Seite (lint.ts) nur die Quelle.
 */
export function checkProject(files: MiniCmsFile[], issues: Issues, langList: string[] = MINICMS.pflichtSprachen): void {
  setup();
  const twig = text(files, "content.twig");
  // Kommentare zählen nicht – dort darf z. B. „@font-face“ erwähnt sein
  const css = text(files, "content.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const first = langList[0];

  // Übersetzungen: gleiche Schlüssel, nichts leer
  const langs: Record<string, Record<string, unknown>> = {};
  for (const lang of langList) {
    try {
      langs[lang] = JSON.parse(text(files, `translations/${lang}.json`) || "{}");
    } catch {
      issues.error(`translations/${lang}.json ist kein gültiges JSON.`, "technik");
      langs[lang] = {};
    }
  }
  const deKeys = flatKeys(langs[first]);
  for (const lang of langList.slice(1)) {
    const keys = new Set(flatKeys(langs[lang]));
    const miss = deKeys.filter((k) => !keys.has(k));
    if (miss.length) issues.error(`In ${lang}.json fehlen ${miss.length} Texte (z. B. ${miss[0]}).`, "technik");
    const extra = [...keys].filter((k) => !deKeys.includes(k));
    if (extra.length) issues.error(`In ${lang}.json stehen ${extra.length} Texte, die es in ${first}.json nicht gibt (z. B. ${extra[0]}).`, "technik");
  }
  for (const lang of langList) {
    dict = langs[lang];
    const empty = flatKeys(langs[lang]).filter((k) => !lookup(k)?.trim());
    if (empty.length) issues.error(`In ${lang}.json sind ${empty.length} Texte leer (z. B. ${empty[0]}).`);
  }

  // Nur Twig, das die Sandbox des MiniCMS zulässt
  const meta = text(files, "meta.json.twig");
  const forbidden = outsideSandbox(twig + meta);
  if (forbidden.length)
    issues.rule(`Die Vorlage nutzt Twig, das die Sandbox des MiniCMS nicht zulässt (${forbidden.slice(0, 4).join(", ")}). ${ASK_D2S}`);

  // meta.json.twig muss in jeder Sprache gültiges JSON ergeben
  if (meta) {
    for (const lang of langList) {
      dict = langs[lang];
      try {
        const rendered = Twig.twig({ data: meta, rethrow: true }).render({});
        const parsed = JSON.parse(rendered) as Record<string, unknown>;
        for (const key of ["title", "description"]) {
          if (typeof parsed[key] !== "string" || !(parsed[key] as string).trim()) issues.error(`meta.json.twig liefert in ${lang.toUpperCase()} keinen Wert für „${key}“.`, "technik");
        }
      } catch (err) {
        issues.error(`meta.json.twig ergibt in ${lang.toUpperCase()} kein gültiges JSON (${(err as { message?: string }).message ?? String(err)}).`, "technik");
      }
    }
  }

  // config.json: nur bekannte Angaben, Store aus der Liste der D2S, kein eigenes Tracking
  const configText = text(files, "config.json");
  if (configText) {
    try {
      const config = JSON.parse(configText) as Record<string, unknown>;
      const unknown = Object.keys(config).filter((k) => !MINICMS.configKeys.includes(k));
      if (unknown.length) issues.rule(`config.json enthält Angaben, die das MiniCMS nicht kennt (${unknown.join(", ")}).`);
      if (config.store !== undefined && (typeof config.store !== "string" || !MINICMS.stores.includes(config.store)))
        issues.rule(`config.json: Den Store „${String(config.store ?? "")}“ gibt es im MiniCMS nicht (erlaubt: ${MINICMS.stores.join(", ")}). ${ASK_D2S}`);
      if ((config.matomo_id ?? -1) !== -1 || (config.facebook_id ?? 0) !== 0)
        issues.rule(`config.json: Tracking-Kennungen vergibt nur die D2S – matomo_id muss -1 und facebook_id 0 bleiben. ${ASK_D2S}`);
    } catch {
      issues.error("config.json ist kein gültiges JSON.", "technik");
    }
  }

  // Vorlage rendern (Shop-Ansicht und Standalone)
  dict = langs[first];
  try {
    const template = Twig.twig({ data: twig, allowInlineIncludes: true, rethrow: true });
    for (const standalone of [true, false]) {
      missing = new Set();
      template.render({
        media: { get_asset_link: (p: string) => `/assets/${p}` },
        product: { get_url: (sku: string) => `https://shop.example/${sku}` },
        standalone: { is_standalone: () => standalone },
      });
      if (missing.size) issues.error(`Die Vorlage nutzt Texte, die in den Übersetzungen fehlen (${[...missing].slice(0, 3).join(", ")}).`);
    }
  } catch (err) {
    issues.error(`Die Twig-Vorlage ist fehlerhaft: ${(err as { message?: string }).message ?? String(err)}`, "technik");
  } finally {
    missing = null;
  }

  // Regeln aus AGENTS.md
  const withoutSvg = twig.replace(/<svg[\s\S]*?<\/svg>/gi, "");
  if (/\sid="/i.test(withoutSvg)) issues.error("Im Markup stehen noch IDs – das Projekt muss mehrfach einbettbar sein.");
  if (/data:[a-z]+\/[a-z0-9.+-]+[;,]/i.test(twig + css)) issues.error("Es sind noch eingebettete Dateien (data:-Adressen) enthalten.");
  if (/supabase\.co/i.test(twig + css + text(files, "content.js"))) issues.error("Es zeigen noch Adressen auf den SDG-Sites-Speicher (Supabase).");
  if (/<script/i.test(twig)) issues.error("In der Vorlage steht noch ein <script>.");
  if (/@font-face/i.test(css)) issues.error("Im CSS stehen noch eigene Schriften (@font-face).");
  for (const m of css.matchAll(/@media\s+([^{]+)\{/gi)) {
    if (!/prefers-reduced-motion/i.test(m[1])) issues.error(`Im CSS steht @media ${m[1].trim()} – erlaubt ist nur prefers-reduced-motion.`);
  }
  if (/url\(\s*['"]?https?:/i.test(css)) issues.warn("Das CSS lädt etwas von einer fremden Adresse.");

  const media = files.filter((f) => f.path.startsWith("public/"));
  for (const f of media) {
    const ext = /\.([a-z0-9]+)$/i.exec(f.path)?.[1] ?? "";
    if (!mediaExtAllowed(ext)) issues.rule(`Dateityp nicht erlaubt: ${f.path}. Das MiniCMS liefert nur ${MEDIA_LABEL} aus. ${ASK_D2S}`);
  }
  const size = media.reduce((s, f) => s + (typeof f.content === "string" ? f.content.length : f.content.byteLength), 0);
  if (size > 8 * 1024 * 1024) issues.warn(`Die Bilder sind zusammen ${(size / 1024 / 1024).toFixed(1)} MB groß – bitte prüfen, ob kleinere Dateien reichen.`);
}
