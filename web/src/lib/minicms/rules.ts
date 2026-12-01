import facts from "./rules.generated.json";

/**
 * Das Regelwerk des MiniCMS der D2S – die EINE Stelle, an der SDG Sites die
 * Vorgaben kennt. Alles, was eine Seite baut oder verändert (Briefing →
 * Claude, KI-Editor, Upload, Export), bezieht die Regeln von hier.
 *
 * Die Fakten (Stores, Schriften, Dateitypen, Twig-Sandbox) stammen aus
 * rules.generated.json und werden mit `node scripts/minicms-regeln.mjs` direkt
 * aus dem MiniCMS gelesen. Ändert die D2S etwas, ändert sich die Datei – nie
 * dieser Code.
 */

export const MINICMS = facts;

/** Wird an jede Regel-Meldung gehängt: Wer das ändern kann. */
export const ASK_D2S = "Das lässt sich nur mit der D2S klären.";

/**
 * Marke in SDG Sites → Store im MiniCMS. Nur Marken mit eigenem Store der
 * D2S; für alle anderen gibt es (noch) keinen – dann ist die D2S zu fragen.
 */
const STORE_BY_BRAND: Record<string, string> = {
  AquaPlay: "aquaplay",
  BIG: "big",
  Carson: "carson",
  Corolle: "corolle",
  "Dickie Toys": "dickie",
  Eichhorn: "eichhorn",
  "Jada Toys": "jada",
  Majorette: "majorette",
  Schipper: "schipper",
  Schuco: "schuco",
  Simba: "simba",
  Smoby: "smoby",
  Tamiya: "tamiya",
  Zoch: "zoch",
};

/** Store einer Marke – oder null, wenn das MiniCMS dafür keinen kennt. */
export function storeForBrand(brand: string | null | undefined): string | null {
  const store = STORE_BY_BRAND[brand ?? ""];
  return store && facts.stores.includes(store) ? store : null;
}

const FONT_NAMES = new Set(facts.fonts.map((f) => f.family.toLowerCase()));

/** Schriften, die das MiniCMS bereitstellt (alle anderen fehlen dort). */
export const CMS_FONTS: string[] = facts.fonts.map((f) => f.family);

export function isCmsFont(family: string): boolean {
  return FONT_NAMES.has(family.trim().replace(/^['"]|['"]$/g, "").toLowerCase());
}

/** Dateitypen für Bilder und Videos, die das MiniCMS ausliefert. */
export const MEDIA_EXTS: string[] = facts.mediaExts.filter((e) => ["png", "jpg", "svg", "mp4", "mkv"].includes(e));

export function mediaExtAllowed(ext: string): boolean {
  return MEDIA_EXTS.includes(ext.toLowerCase());
}

/** Lesbare Liste, z. B. „JPG, PNG, SVG, MP4“. */
export const MEDIA_LABEL = MEDIA_EXTS.map((e) => e.toUpperCase()).join(", ");

/** Tracking, Tag-Manager, Pixel – im Projekt nie erlaubt (Consent liegt bei der D2S). */
export const TRACKING_RE =
  /googletagmanager|google-analytics|\bgtag\s*\(|\bdataLayer\b|\bfbq\s*\(|connect\.facebook\.net|facebook\.com\/tr\b|\b_paq\b|matomo|piwik|hotjar|clarity\.ms|doubleclick|googleadservices|googlesyndication|analytics\.tiktok|\bttq\.|snap\.licdn|px\.ads\.linkedin|\bhs-scripts\b|plausible\.io|\bumami\b|recaptcha|hcaptcha|turnstile/i;

/** Skript spricht mit dem Netz – jede Verbindung braucht die Freigabe der D2S. */
export const NETWORK_RE = /\bfetch\s*\(|\bXMLHttpRequest\b|\bsendBeacon\s*\(|\bnew\s+WebSocket\b|\bnew\s+EventSource\b|\bimportScripts\s*\(/;

/**
 * Bauanleitung für Claude: So muss eine Seite geschrieben sein, damit sie im
 * MiniCMS ohne Abstriche läuft. Gilt beim Erstellen aus einem Briefing und
 * für alles, was Claude von außen hochlädt.
 */
export function authorRules(): string {
  const fonts = CMS_FONTS.join(", ");
  return `MINICMS RULES – binding, no exceptions.
The page is handed to the agency D2S and embedded by their MiniCMS inside a shadow root, standalone and inside the brand shop. SDG Sites converts your single HTML file into the MiniCMS project automatically, so write it exactly as described here. A wish that breaks a rule is NOT built – not partly, not "for now", not as a workaround.

Structure
- One self-contained HTML file, <html lang="de">. <head>: <title>, <meta name="description">, optional <meta name="keywords">, exactly one <style>. <body>: the content and at most one inline <script> at the very end.
- Site-wide header, footer and navigation (logo bar, imprint/privacy links) are <header>/<footer>/<nav> elements placed directly in <body>. The CMS shows them only on the standalone page; inside the shop they disappear, so the page must work without them.
- All visible text in German. No language switcher – the CMS provides the languages (${facts.pflichtSprachen.join(", ")}), translations are produced at export.
- The same page can be embedded more than once on one host page. Nothing may assume it is the only instance.

CSS
- Plain CSS with your own descriptive class names. No framework or utility library (Tailwind, Bootstrap …), no @import.
- Fonts: only ${fonts} (the CMS provides them), always followed by a generic fallback. No @font-face, no font files. For the preview ONE Google Fonts <link> limited to these families is tolerated (it is dropped at export). Any other font: not possible until D2S has installed it.
- Responsive layout only with plain min-width/max-width media queries (they become container queries). No print, dark-mode, orientation or device queries. The page must work from 320px width up to the shop's content width of 1200–1280px; limit the content to a sensible max-width.
- Custom properties on :root. Never define --scheme-primary or --scheme-primary-hover.

JavaScript (optional, keep it small)
- Vanilla, inline, wrapped in an IIFE. No import/export, no libraries, no globals on window, no network access of any kind (fetch, XHR, WebSocket, beacon).
- Find elements with querySelectorAll and set up each one separately.

Not possible in the MiniCMS (if the briefing or a wish asks for it, do not build it and name it under "blocked")
- External scripts or stylesheets, CDNs, web fonts from other sources.
- Embedded third-party content: iframes, YouTube/Vimeo players, maps, social plugins, chat widgets.
- Tracking of any kind: analytics, pixels, Google Tag Manager, heatmaps. Matomo and Facebook are set up by D2S only.
- Captchas and own forms. The only form allowed is a newsletter sign-up, written as a heading, a short paragraph and a <form> with one <input type="email"> and a submit button – it is replaced by D2S's own newsletter component.

Media
- Images JPG, PNG or SVG; video as <video> with an MP4 source and a poster image. No GIF animations, no WebM.
- Use ONLY the image addresses given to you. Where an image is missing, put a clearly visible block <div class="platzhalter">Platzhalter: …</div> with a short German note on what belongs there. Never invent image addresses, never hotlink stock photos.

Links
- Buy or shop buttons: <a class="…" data-sku="ARTICLENUMBER" href="#">…</a>. The CMS looks up the product page from the article number; without one there is no buy button. Never hard-code a shop address.
- In-page jumps with #anchors are fine.`;
}

/** Kurzfassung für den KI-Editor (kleine Änderungen an einer bestehenden Seite). */
export function editorRules(): string {
  return `MINICMS RULES – binding. The page is delivered to the agency D2S and runs in their MiniCMS. Never add any of the following, even if the instruction asks for it:
- external scripts or stylesheets, CDNs, iframes or embedded third-party content (YouTube, Vimeo, maps, social or chat widgets)
- tracking of any kind (analytics, pixels, Google Tag Manager), captchas, own forms (only a newsletter sign-up with one e-mail field is possible)
- fonts other than ${CMS_FONTS.join(", ")}; no @font-face, no @import
- print, dark-mode, orientation or device media queries (only plain min-width/max-width); --scheme-primary / --scheme-primary-hover
- hard-coded shop addresses on buy buttons (use data-sku="ARTICLENUMBER" href="#"), invented image addresses, GIF animations or WebM video
If the instruction needs one of these, make NO edits and put a short German explanation into "blocked": what is not possible, which MiniCMS rule forbids it, and that only D2S can change that. Do not build a workaround or a partial version.`;
}
