import sharp from "sharp";
import { checkProject } from "./check";
import { collectAssetUrls, convertPage } from "./convert";
import { bannerColors, checkStore, configJson, metaTwig, metaUnits, nest, projectNames, slugify } from "./project";
import { MEDIA_LABEL, MINICMS, mediaExtAllowed } from "./rules";
import { Issues, type Asset, type Issue, type MiniCmsFile, type TextUnit } from "./types";

/**
 * MiniCMS-Export als Ganzes: Seite umbauen, Bilder als Dateien (nur die
 * Dateitypen, die das MiniCMS ausliefert), Texte in DE/EN/FR, meta.json.twig,
 * config.json, favicon.png/uclogo.png, Readme – und am Ende die automatische
 * Prüfung. Store, Schriften und Dateitypen kommen aus rules.ts, also direkt
 * aus dem MiniCMS der D2S.
 */

const LANGS = ["de", "en", "fr"] as const;
type Lang = (typeof LANGS)[number];

export interface BuildDeps {
  fetchAsset: (url: string) => Promise<Asset | null>;
  /** Übersetzt Einheiten; Ergebnis je Einheit gleich viele Teile – oder null. */
  translate: (units: TextUnit[], from: string, to: Lang) => Promise<(string[] | null)[]>;
}

export interface BuildResult {
  name: string;
  files: MiniCmsFile[];
  issues: Issue[];
  /** true = es gibt offene Fehler; das Projekt darf so nicht an die D2S gehen. */
  blocked: boolean;
}

async function normalizeAsset(asset: Asset, issues: Issues): Promise<Asset> {
  let ext = asset.ext.toLowerCase().replace("jpeg", "jpg");
  if (mediaExtAllowed(ext)) return { bytes: asset.bytes, ext };
  if (["webp", "avif", "gif", "bmp", "tif", "tiff", "heic", "heif"].includes(ext)) {
    if (ext === "gif")
      issues.warn(`Ein GIF wurde als Standbild übernommen – das MiniCMS liefert nur ${MEDIA_LABEL} aus. Bewegte Bilder bitte als MP4 einbauen.`, "inhalt");
    const img = sharp(asset.bytes, { animated: false });
    const meta = await img.metadata();
    if (meta.hasAlpha) {
      ext = "png";
      return { bytes: new Uint8Array(await img.png({ compressionLevel: 9 }).toBuffer()), ext };
    }
    ext = "jpg";
    return { bytes: new Uint8Array(await img.jpeg({ quality: 86, mozjpeg: true }).toBuffer()), ext };
  }
  return { bytes: asset.bytes, ext };
}

function baseName(url: string, i: number): string {
  if (/^data:/i.test(url)) return `bild_${i + 1}`;
  const last = decodeURIComponent(url.split(/[?#]/)[0].split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "");
  return slugify(last).slice(0, 40) || `bild_${i + 1}`;
}

/**
 * favicon.png und uclogo.png aus dem Logo der Seite: Das Logo wird zum PNG
 * für den Consent-Dialog, das Browser-Symbol kommt aus dem <link rel="icon">
 * der Seite – oder, wenn es keins gibt, ebenfalls aus dem Logo.
 */
async function projectIcons(
  logo: string | null,
  favicon: string | null,
  deps: BuildDeps,
): Promise<{ favicon: Uint8Array | null; uclogo: Uint8Array | null }> {
  const png = async (url: string | null, size: number): Promise<Uint8Array | null> => {
    if (!url) return null;
    try {
      const got = await deps.fetchAsset(url);
      if (!got || got.ext === "mp4") return null;
      const out = await sharp(got.bytes, { density: 300 })
        .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png({ compressionLevel: 9 })
        .toBuffer();
      return new Uint8Array(out);
    } catch {
      return null;
    }
  };
  const [uclogo, icon] = await Promise.all([png(logo, 512), png(favicon ?? logo, 192)]);
  return { favicon: icon, uclogo };
}

function readme(opts: {
  name: string;
  store: string | null;
  title: string;
  skus: { sku: string; label: string }[];
  issues: Issue[];
  media: string[];
}): string {
  const open = opts.issues.filter((i) => i.level === "warn");
  return `# ${opts.title}

MiniCMS-Projekt \`${opts.name}\` (Store \`${opts.store ?? "–"}\`), erzeugt mit SDG Sites
am ${new Date().toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })}.
Geprueft gegen den Stand ${MINICMS.stand.commit} (${MINICMS.stand.datum}) des MiniCMS.

## Dateien

| Datei | Inhalt |
| --- | --- |
| \`content.twig\` | Markup, alle Texte ueber \`| trans\`, alle Medien ueber \`media.get_asset_link()\` |
| \`content.css\` | Styles, Klassen mit Praefix \`${opts.name}__\` |
| \`content.js\` | ES-Modul, Bootstrap ueber \`import.meta.url\` (\`top_el_ref\`, \`top_el_ref_shadow_inner_dst\`) |
| \`translations/{de,en,fr}.json\` | Texte, identischer Key-Satz in allen drei Sprachen |
| \`meta.json.twig\` | Titel, SEO-Keywords, Beschreibung, Bannerfarben |
| \`config.json\` | Store \`${opts.store ?? "–"}\`, \`matomo_id\` -1 und \`facebook_id\` 0 (Tracking vergibt die D2S) |
| \`favicon.png\`, \`uclogo.png\` | Browser-Symbol und Logo fuer den Consent-Dialog (sofern die Seite ein Logo hat) |
| \`public/\` | Medien (${opts.media.length} Dateien, nur ${MEDIA_LABEL}) |

## Produktlinks

${
  opts.skus.length
    ? `Alle Produktlinks kommen aus der Shop-API ueber \`product.get_url(sku)\`.
Liefert die API keinen Link, entfaellt der Button bzw. die Verlinkung –
es gibt keinen Fallback und keine Produkt-URLs in den Uebersetzungen.

| SKU | Stelle |
| --- | --- |
${opts.skus.map((s) => `| \`${s.sku}\` | ${s.label.replace(/\|/g, "/")} |`).join("\n")}`
    : "Die Seite enthaelt keine Produktlinks."
}

## Umsetzung der MiniCMS-Vorgaben

- keine IDs im Markup; Sprungziele und Skripte nutzen \`data-${opts.name.replace(/_/g, "-")}-id\`
- wiederkehrende Bausteine (Karten, Listen) als \`{% for %}\`-Schleifen
- Newsletter ueber \`@shared/newsletter.twig\` (sofern die Seite ein Anmeldeformular hat)
- Kopf-/Fusszeile nur \`standalone.is_standalone()\`
- Layout ueber \`@container\` statt \`@media\` (\`@media\` nur fuer \`prefers-reduced-motion\`), \`vw\` als \`cqi\`
- Custom Properties auf \`:root, :host\`; \`--scheme-primary\` wird nicht ueberschrieben
- nur Schriften, die das MiniCMS bereitstellt (\`/d2s_managed/\`); keine eigenen Schriftdateien
- keine data:-URIs, kein Tracking, keine Fremd-Skripte, kein CDN, keine eingebetteten Fremdinhalte
- \`content.js\` registriert nichts global und arbeitet nur im Shadow-Root;
  \`document\`/\`window\` sind im Seitencode auf das Projekt begrenzt
${
  open.length
    ? `
## Offen

${open.map((i) => `- ${i.text}`).join("\n")}
`
    : ""
}`;
}

export async function buildMiniCms(opts: {
  html: string;
  title: string;
  brand: string | null;
  deps: BuildDeps;
}): Promise<BuildResult> {
  const issues = new Issues();
  const names = projectNames(opts.title, opts.brand);
  const { name, store, token } = names;
  checkStore(names, opts.brand, issues);

  const conv = convertPage({ html: opts.html, name, token, issues });

  // Texte für meta.json.twig
  const units = [...metaUnits({ meta: conv.meta, units: conv.units, title: opts.title, brand: opts.brand, issues }), ...conv.units];

  // Nur Bilder holen, die die Vorlage wirklich nutzt
  const urls = collectAssetUrls(opts.html);
  const used = [...new Set([...`${conv.twig}`.matchAll(/__SDG_ASSET_(\d+)__/g)].map((m) => Number(m[1])))];

  const source = LANGS.includes(conv.sourceLang as Lang) ? (conv.sourceLang as Lang) : "de";
  const targets = LANGS.filter((l) => l !== source);

  const [assets, icons, translated] = await Promise.all([
    Promise.all(
      used.map(async (i) => {
        const url = urls[i];
        try {
          const got = await opts.deps.fetchAsset(url);
          return { i, url, asset: got ? await normalizeAsset(got, issues) : null };
        } catch {
          return { i, url, asset: null };
        }
      }),
    ),
    projectIcons(conv.logo, conv.favicon, opts.deps),
    Promise.all(targets.map(async (lang) => ({ lang, out: await opts.deps.translate(units, source, lang) }))),
  ]);

  // Dateinamen in public/
  const files: MiniCmsFile[] = [];
  const paths = new Map<number, string>();
  const taken = new Set<string>();
  for (const { i, url, asset } of assets.sort((a, b) => a.i - b.i)) {
    const ext = asset?.ext ?? (/\.([a-z0-9]{3,4})(\?|$)/i.exec(url)?.[1].toLowerCase() ?? "png");
    let base = baseName(url, i);
    for (let n = 2; taken.has(`${base}.${ext}`); n++) base = `${baseName(url, i)}_${n}`;
    taken.add(`${base}.${ext}`);
    const path = `public/${base}.${ext}`;
    paths.set(i, path);
    if (asset) files.push({ path, content: asset.bytes });
    else issues.error(`Datei konnte nicht geladen werden: ${url.slice(0, 70)} – fehlt jetzt als ${path}.`, "technik");
  }
  const twig = conv.twig.replace(/__SDG_ASSET_(\d+)__/g, (_m, n: string) => paths.get(Number(n)) ?? "public/fehlt.png");

  // Übersetzungen
  const byLang: Record<string, [string, string][]> = { de: [], en: [], fr: [] };
  units.forEach((u) => u.keys.forEach((k, j) => byLang[source].push([k, u.de[j]])));
  for (const { lang, out } of translated) {
    let failed = 0;
    units.forEach((u, ui) => {
      const t = out[ui];
      if (!t) failed++;
      u.keys.forEach((k, j) => byLang[lang].push([k, t?.[j] ?? u.de[j]]));
    });
    if (failed)
      issues.error(
        `${failed} Texte konnten nicht nach ${lang.toUpperCase()} übersetzt werden und stehen dort noch auf ${source.toUpperCase()}. Bitte den Export noch einmal starten.`,
        "technik",
      );
  }

  files.unshift(
    { path: "content.twig", content: twig },
    { path: "content.css", content: conv.css },
    { path: "content.js", content: conv.js },
    ...LANGS.map((lang) => ({ path: `translations/${lang}.json`, content: JSON.stringify(nest(byLang[lang], issues), null, 1) + "\n" })),
    { path: "meta.json.twig", content: metaTwig(bannerColors(conv.css)) },
    { path: "config.json", content: configJson(store) },
  );

  // Browser-Symbol und Logo für den Consent-Dialog
  if (icons.favicon) files.push({ path: "favicon.png", content: icons.favicon });
  if (icons.uclogo) files.push({ path: "uclogo.png", content: icons.uclogo });
  if (!icons.favicon || !icons.uclogo) {
    const missing = [!icons.favicon && "favicon.png", !icons.uclogo && "uclogo.png"].filter(Boolean).join(" und ");
    const fallback = !!store && MINICMS.storeLogos.includes(store) && MINICMS.storeFavicons.includes(store);
    issues.warn(
      fallback
        ? `${missing}: nicht mitgeliefert – das MiniCMS nimmt dafür das Standard-Logo des Stores.`
        : `${missing}: nicht mitgeliefert, weil auf der Seite kein Marken-Logo gefunden wurde (ein Bild mit „logo“ im Namen in der Kopfzeile). Bitte das Logo auf der Seite ergänzen oder die Dateien der D2S mitgeben.`,
      "inhalt",
    );
  }
  issues.info("Bannerfarben in meta.json.twig wurden aus den Farben der Seite gewählt – bitte kurz prüfen.");

  checkProject(files, issues);

  files.push({
    path: "Readme.md",
    content: readme({
      name,
      store,
      title: opts.title,
      skus: conv.skus,
      issues: issues.list,
      media: files.filter((f) => f.path.startsWith("public/")).map((f) => f.path),
    }),
  });

  return { name, files, issues: issues.sorted(), blocked: issues.errors.length > 0 };
}
