/** Gemeinsame Typen des MiniCMS-Exports. */

export type IssueLevel = "error" | "warn" | "info";

/**
 * Art eines Punktes: „regel“ = verstößt gegen eine Vorgabe des MiniCMS (kann
 * die KI selbst beheben), „inhalt“ = es fehlt noch etwas von uns (Bild, Text,
 * Artikelnummer), „technik“ = beim Export ist etwas schiefgegangen.
 */
export type IssueKind = "regel" | "inhalt" | "technik";

export interface Issue {
  level: IssueLevel;
  text: string;
  kind?: IssueKind;
}

/** Sammelt Hinweise für die Prüfung vor dem Versand (doppelte fallen weg). */
export class Issues {
  readonly list: Issue[] = [];
  private seen = new Set<string>();

  private add(level: IssueLevel, text: string, kind?: IssueKind) {
    const key = `${level}|${text}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push(kind ? { level, text, kind } : { level, text });
  }
  error(text: string, kind?: IssueKind) {
    this.add("error", text, kind);
  }
  /** Verstoß gegen eine MiniCMS-Vorgabe – blockiert die Übergabe. */
  rule(text: string) {
    this.add("error", text, "regel");
  }
  warn(text: string, kind?: IssueKind) {
    this.add("warn", text, kind);
  }
  info(text: string) {
    this.add("info", text);
  }
  get errors() {
    return this.list.filter((i) => i.level === "error");
  }
  get warnings() {
    return this.list.filter((i) => i.level === "warn");
  }
  /** Nach Dringlichkeit sortiert (Fehler zuerst). */
  sorted(): Issue[] {
    const order = { error: 0, warn: 1, info: 2 } as const;
    return [...this.list].sort((a, b) => order[a.level] - order[b.level]);
  }
}

export interface Asset {
  bytes: Uint8Array;
  /** Dateiendung ohne Punkt, klein (png, jpg, webp, svg, mp4 …). */
  ext: string;
}

/** Ein zusammenhängender Text (z. B. ein Absatz mit Fettdruck) – Teile in Reihenfolge. */
export interface TextUnit {
  keys: string[];
  de: string[];
}

export type TargetLang = "en" | "fr";

export interface MiniCmsFile {
  path: string;
  content: string | Uint8Array;
}
