import { ASK_D2S, MINICMS, storeForBrand } from "./rules";
import type { Issues, TextUnit } from "./types";

/**
 * Gemeinsame Bausteine eines MiniCMS-Projekts (Name, config.json,
 * meta.json.twig, Übersetzungsdateien) – genutzt vom Export (build.ts) und
 * von der Sofort-Prüfung (lint.ts). Ohne Bildverarbeitung, überall nutzbar.
 */

export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export interface ProjectNames {
  /** Ordnername `<marke>_<zweck>`: klein, nur Unterstriche, ohne Versionsanhang. */
  name: string;
  /** Store im MiniCMS – null, wenn es für die Marke keinen gibt. */
  store: string | null;
  token: string;
}

export function projectNames(title: string, brand: string | null): ProjectNames {
  const store = storeForBrand(brand);
  const brandSlug = slugify(brand ?? "");
  const prefix = store ?? (brandSlug || "sdg");
  let slug = slugify(title) || "landingpage";
  if (brandSlug && slug.startsWith(`${brandSlug}_`)) slug = slug.slice(brandSlug.length + 1);
  if (slug.startsWith(`${prefix}_`)) slug = slug.slice(prefix.length + 1);
  // Versionsanhänge (_v2, _final, _neu) sind im MiniCMS nicht erlaubt
  slug = slug.replace(/(_(v\d+|final|neu|new|kopie|copy))+$/g, "") || "landingpage";
  const name = `${prefix}_${slug}`.slice(0, 48).replace(/_+$/, "");
  return { name, store, token: name };
}

/** Meldung, wenn es für die Marke keinen Store gibt (sonst nichts). */
export function checkStore(names: ProjectNames, brand: string | null, issues: Issues): void {
  if (names.store) return;
  issues.rule(
    `Für die Marke ${brand ?? "–"} gibt es im MiniCMS keinen Store (vorhanden: ${MINICMS.stores.join(", ")}). Ohne Store kann die D2S die Seite keinem Shop zuordnen. ${ASK_D2S}`,
  );
}

export function configJson(store: string | null): string {
  return `{\n${store ? `\t"store": "${store}",\n` : ""}\t"matomo_id": -1,\n\t"facebook_id": 0\n}\n`;
}

export function metaTwig(colors: { accent: string; ink: string }): string {
  return `{
\t"title": "{{ 'title' | trans | escape('js') }}",
\t"seo_keywords": "{{ 'seo_keywords' | trans | escape('js') }}",
\t"description": "{{ 'description' | trans | escape('js') }}",
\t"banner_bg": "#ffffff",
\t"banner_btn_fg": "${colors.ink}",
\t"banner_btn_bg": "${colors.accent}",
\t"banner_btn_text": "#ffffff",
\t"logo_img_alt": "{{ 'banner_logo' | trans | escape('js') }}"
}
`;
}

/** Texte für meta.json.twig (Titel, Suchbegriffe, Beschreibung, Logo-Text). */
export function metaUnits(opts: {
  meta: { title: string; description: string; keywords: string };
  units: TextUnit[];
  title: string;
  brand: string | null;
  issues: Issues;
}): TextUnit[] {
  const firstLong = opts.units.map((u) => u.de.join(" ")).find((t) => t.length > 80) ?? "";
  const description = opts.meta.description || firstLong.slice(0, 160);
  if (!opts.meta.description) opts.issues.info("Die Seite hatte keine Meta-Beschreibung – sie wurde aus dem ersten längeren Text übernommen.");
  return [
    { keys: ["title"], de: [opts.meta.title || opts.title] },
    { keys: ["seo_keywords"], de: [opts.meta.keywords || [opts.brand, opts.title].filter(Boolean).join(", ")] },
    { keys: ["description"], de: [description || opts.title] },
    { keys: ["banner_logo"], de: [opts.brand ? `${opts.brand} Logo` : opts.title] },
  ];
}

/** Flache Schlüssel („hero.t1“) zu verschachteltem JSON. */
export function nest(pairs: [string, string][], issues: Issues): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [key, value] of pairs) {
    const parts = key.split(".");
    let node = root;
    for (const p of parts.slice(0, -1)) {
      if (typeof node[p] === "string") {
        issues.error(`Interner Fehler: Text-Schlüssel ${key} überschneidet sich.`, "technik");
        node[p] = {};
      }
      node[p] = (node[p] as Record<string, unknown>) ?? {};
      node = node[p] as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = value;
  }
  return root;
}

function hexToHsl(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return [0, s, l];
}

/** Bannerfarben für die Standalone-Seite aus den Farben der Seite. */
export function bannerColors(css: string): { accent: string; ink: string } {
  const counts = new Map<string, number>();
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const c = `#${m[1].toLowerCase()}`;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const accent = sorted.find((c) => {
    const [, s, l] = hexToHsl(c);
    return s > 0.4 && l > 0.25 && l < 0.65;
  });
  const ink = sorted.find((c) => hexToHsl(c)[2] < 0.3);
  return { accent: accent ?? "#e40613", ink: ink ?? "#222222" };
}
