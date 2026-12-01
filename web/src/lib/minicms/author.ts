import { authorRules } from "./rules";
import type { Issue } from "./types";

/**
 * „Mit Claude umsetzen“: Anleitung, mit der Claude aus einem Briefing eine
 * Landingpage schreibt, die von Anfang an den Vorgaben des MiniCMS
 * entspricht – und das Lesen der Antwort. Reine Funktionen (auch der Knopf
 * „Für Claude kopieren“ nutzt dieselbe Anleitung).
 */

export interface BuildBriefing {
  brand: string;
  title: string;
  articleNumber: string | null;
  productInfo: string;
  important: string | null;
  /** Fertiger Seitentext (KI-Text oder Text der Marke) – wird übernommen. */
  text: string | null;
  inspirationUrls: string[];
  inspirationNote: string | null;
}

/** Wunsch, den Claude nicht umgesetzt hat, weil das MiniCMS ihn verbietet. */
export interface Blocked {
  wish: string;
  reason: string;
}

export interface BuildAnswer {
  html: string;
  blocked: Blocked[];
  open: string[];
}

const FORMAT = `Answer format – exactly these two parts and nothing else:
<notes>{"blocked":[{"wish":"…","reason":"…"}],"open":["…"]}</notes>
<!DOCTYPE html>
… the complete page …
</html>

"blocked": every wish from the briefing or the extra wishes that you did NOT build because a MiniCMS rule forbids it. "wish" quotes the wish briefly; "reason" is one German sentence: what is not possible, which rule forbids it, and that only D2S can change it.
"open": short German notes on what is still missing for a finished page (images, article number, facts).
Both lists are empty arrays if there is nothing to report. No markdown fences, no text before <notes> or after </html>.`;

export function buildSystem(): string {
  return `You build marketing landing pages for the toy brands of the SIMBA DICKIE GROUP. From a briefing you write ONE complete, polished page: modern, warm and family-friendly, with a strong opening section, clearly separated sections, generous spacing and a design that fits the brand. It has to look finished, not like a wireframe.

${authorRules()}

Content
- Use only facts from the briefing. Never invent technical data, prices, awards, test results or quotes.
- If a text for the page is supplied, use it (headline, sections, FAQ, meta title and description); do not rewrite its statements.
- Where the briefing lacks something the page needs, write a short visible "[bitte ergänzen: …]" at that spot and name it under "open".
- No environmental claims (nachhaltig, umweltfreundlich, klimaneutral, grün …) unless the briefing substantiates them concretely. No unsubstantiated safety claims or superlatives.
- Keep the page compact: quality over length.

${FORMAT}`;
}

/** Der Auftrag aus dem Briefing (ohne Bilder – die kommen als eigene Blöcke dazu). */
export function buildTask(b: BuildBriefing, opts: { extra?: string; imageCount?: number; videoCount?: number } = {}): string {
  const lines = [
    `Marke: ${b.brand}`,
    `Produkt / Aktion: ${b.title}`,
    b.articleNumber ? `Artikelnummer (für Kauf-Buttons, data-sku): ${b.articleNumber}` : "Artikelnummer: keine angegeben – also kein Kauf-Button.",
    "",
    "Produktinfos:",
    b.productInfo,
    b.important ? `\nWas der Marke wichtig ist: ${b.important}` : "",
    b.text ? `\nText für die Seite (übernehmen):\n\n${b.text}` : "",
    b.inspirationUrls.length || b.inspirationNote
      ? `\nInspiration der Marke (nur als Anhaltspunkt für Stil und Aufbau – nichts von dort laden oder kopieren): ${b.inspirationUrls.join(", ")}${b.inspirationNote ? ` – ${b.inspirationNote}` : ""}`
      : "",
    opts.extra?.trim() ? `\nZusätzliche Wünsche für diese Umsetzung:\n${opts.extra.trim()}` : "",
    "",
    opts.imageCount
      ? `Bilder: Es folgen ${opts.imageCount} Fotos der Marke, jedes mit seiner Adresse. Verwende sie passend zum Inhalt und nur mit genau diesen Adressen. Braucht die Seite ein weiteres Bild, setze einen Platzhalter.`
      : "Bilder: Es liegen keine Fotos vor. Setze an jeder Bildstelle einen gut sichtbaren Platzhalter – die echten Fotos tragen wir danach in SDG Sites ein.",
    opts.videoCount
      ? `Videos: Danach ${opts.videoCount === 1 ? "folgt 1 Video" : `folgen ${opts.videoCount} Videos`} der Marke (MP4), jedes mit Dateiname und Adresse. Du kannst sie nicht ansehen – der Dateiname sagt, was sie zeigen. Baue jedes als <video controls playsinline preload="metadata"> mit genau dieser Adresse ein und setze als poster eines der Fotos, das dazu passt. Kein Autoplay mit Ton.`
      : "",
  ];
  return lines.filter((l) => l !== "").join("\n");
}

/** Anleitung zum Kopieren in ein Claude-Fenster (ohne die Oberfläche von SDG Sites). */
export function copyPrompt(b: BuildBriefing): string {
  return `${buildSystem()}\n\n---\n\n${buildTask(b)}`;
}

/** Zweiter Durchgang: Claude behebt die Regelverstöße, die die Prüfung gefunden hat. */
export function repairTask(html: string, rules: Issue[]): string {
  return `Die automatische Prüfung gegen das MiniCMS hat in deiner Seite diese Regelverstöße gefunden:

${rules.map((r) => `- ${r.text}`).join("\n")}

Behebe genau diese Punkte und ändere sonst nichts. Lässt sich ein Punkt nur beheben, indem ein Wunsch entfällt, dann lass ihn weg und nenne ihn unter "blocked". Gib die vollständige Seite im selben Antwortformat zurück.

Deine Seite:

${html}`;
}

export function parseAnswer(text: string): BuildAnswer | null {
  const start = text.search(/<!doctype html|<html[\s>]/i);
  const end = text.toLowerCase().lastIndexOf("</html>");
  if (start < 0 || end < start) return null;
  const html = text.slice(start, end + "</html>".length);
  let blocked: Blocked[] = [];
  let open: string[] = [];
  const notes = /<notes>([\s\S]*?)<\/notes>/i.exec(text.slice(0, start));
  if (notes) {
    try {
      const data = JSON.parse(notes[1]) as { blocked?: unknown; open?: unknown };
      if (Array.isArray(data.blocked)) {
        blocked = data.blocked
          .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
          .filter((x) => typeof x.reason === "string" && x.reason.trim())
          .map((x) => ({ wish: String(x.wish ?? "").slice(0, 200), reason: String(x.reason).slice(0, 500) }));
      }
      if (Array.isArray(data.open)) open = data.open.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.slice(0, 300));
    } catch {
      /* Notizen sind Beiwerk – die Seite zählt. */
    }
  }
  return { html, blocked, open };
}
