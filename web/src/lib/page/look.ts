import "server-only";
import sharp from "sharp";

/**
 * Bilder einer Seite für die KI aufbereiten: eine kleine Fassung zum Ansehen
 * und die Farben, direkt aus den Bildpunkten gemessen. So kann die KI sagen,
 * was auf einem Bild ist, und die Farben des Produkts genau übernehmen –
 * statt sie zu schätzen.
 */

export interface SeenImage {
  /** Zeile für die KI: Adresse und gemessene Farben. */
  text: string;
  /** JPEG, base64. */
  data: string;
}

const MAX_BYTES = 20 * 1024 * 1024;

/** Adressen der Bilder im eigenen Speicher, in der Reihenfolge der Texte (zuerst genannte zuerst). */
export function ownImageUrls(texts: string[], limit = 8): string[] {
  const own = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/`;
  const out: string[] = [];
  for (const text of texts) {
    for (const m of text.matchAll(/https:\/\/[^\s"'()<>\\]+?\.(?:jpe?g|png|webp)(?=[\s"'()<>\\?#]|$)/gi)) {
      if (m[0].startsWith(own) && !out.includes(m[0])) out.push(m[0]);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/**
 * Die Farben eines Bildes mit ihrem Flächenanteil – aus den Bildpunkten
 * gezählt. Ähnliche Töne (Schattierungen) werden zusammengefasst,
 * durchsichtige Stellen zählen nicht mit.
 */
export async function palette(bytes: Buffer | Uint8Array, max = 8): Promise<{ hex: string; share: number }[]> {
  const { data, info } = await sharp(bytes, { animated: false })
    .rotate()
    .resize({ width: 120, height: 120, fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  let total = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const hit = buckets.get(key);
    if (hit) {
      hit.r += r;
      hit.g += g;
      hit.b += b;
      hit.n++;
    } else buckets.set(key, { r, g, b, n: 1 });
    total++;
  }
  if (!total) return [];
  // Größte zuerst; ein Ton, der nah an einem größeren liegt, zählt zu diesem.
  const groups: { r: number; g: number; b: number; n: number }[] = [];
  for (const c of [...buckets.values()].sort((a, b) => b.n - a.n)) {
    const [r, g, b] = [c.r / c.n, c.g / c.n, c.b / c.n];
    const near = groups.find((k) => Math.abs(k.r - r) + Math.abs(k.g - g) + Math.abs(k.b - b) < 48);
    if (near) near.n += c.n;
    else groups.push({ r, g, b, n: c.n });
  }
  return groups
    .sort((a, b) => b.n - a.n)
    .map((c) => ({ hex: hex(c.r, c.g, c.b), share: c.n / total }))
    .filter((c) => c.share >= 0.015)
    .slice(0, max);
}

/** Ein Bild holen und für die KI aufbereiten – null, wenn es sich nicht lesen lässt. */
async function see(url: string, label: string): Promise<SeenImage | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok || Number(res.headers.get("content-length")) > MAX_BYTES) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.byteLength > MAX_BYTES) return null;
    const [colors, view] = await Promise.all([
      palette(bytes),
      sharp(bytes, { animated: false })
        .rotate()
        .resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 72 })
        .toBuffer(),
    ]);
    const measured = colors.map((c) => `${c.hex} ${Math.max(1, Math.round(c.share * 100))}%`).join(", ");
    return {
      text: `${label} – URL: ${url}\nColours measured from its pixels (share of the picture, background included): ${measured || "none"}`,
      data: view.toString("base64"),
    };
  } catch {
    return null;
  }
}

/** Mehrere Bilder gleichzeitig aufbereiten; `labels` benennt einzelne Adressen (sonst „Image on the page“). */
export async function lookAtImages(urls: string[], labels: Record<string, string> = {}): Promise<SeenImage[]> {
  const seen = await Promise.all(urls.map((url) => see(url, labels[url] ?? "Image on the page")));
  return seen.filter((s): s is SeenImage => !!s);
}
