import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { DROPBOX_MAX_BYTES, DropboxError, collectMedia, isMediaName, type DropboxResult, type MediaEntry } from "@/lib/dropbox";

/**
 * Feste Verbindung zu Dropbox: Ein Admin verbindet SDG Sites einmal mit einem
 * Dropbox-Konto. Danach holt SDG Sites Fotos und Videos direkt aus einem
 * Ordner – ohne dass jemand einen Link teilen muss.
 *
 * Dafür braucht es eine eigene Dropbox-App (Schlüssel in DROPBOX_APP_KEY und
 * DROPBOX_APP_SECRET). Die Verbindung selbst (verschlüsseltes Erneuerungs-
 * Token, Konto, Startordner) liegt als Datei im privaten Speicher „intern“ –
 * so braucht es keine neue Datenbank-Tabelle.
 */

const BUCKET = "intern";
const FILE = "dropbox.json";
const API = "https://api.dropboxapi.com";
const CONTENT = "https://content.dropboxapi.com";

export const DROPBOX_STATE_COOKIE = "sites_dropbox_oauth";

export interface DropboxApp {
  key: string;
  secret: string;
}

export interface DropboxConnection {
  /** Erneuerungs-Token, verschlüsselt mit dem App-Secret. */
  refresh: string;
  account: string;
  email: string;
  /** Wurzel des Kontos (bei Team-Konten der Team-Bereich). */
  rootNs: string;
  /** Startordner: nur darin wird gesucht und geholt. "" = ganze Dropbox. */
  base: string;
  connectedAt: string;
}

export interface DropboxFolder {
  name: string;
  /** Pfad relativ zum Startordner, z. B. "/BIG/Kawaii". */
  path: string;
}

export interface DropboxListing {
  /** Aktueller Ordner relativ zum Startordner ("" = der Startordner selbst). */
  path: string;
  folders: DropboxFolder[];
  /** Fotos und Videos direkt in diesem Ordner. */
  media: number;
}

/** Schlüssel der Dropbox-App – oder null, wenn sie im Hosting noch fehlen. */
export function dropboxApp(): DropboxApp | null {
  const key = process.env.DROPBOX_APP_KEY?.trim();
  const secret = process.env.DROPBOX_APP_SECRET?.trim();
  return key && secret ? { key, secret } : null;
}

/** Adresse, an die Dropbox nach der Freigabe zurückleitet (muss in der Dropbox-App eingetragen sein). */
export function dropboxRedirectUri(origin: string): string {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  return `${site || origin.replace(/\/$/, "")}/api/dropbox/callback`;
}

export function dropboxAuthorizeUrl(app: DropboxApp, redirectUri: string, state: string): string {
  const u = new URL("https://www.dropbox.com/oauth2/authorize");
  u.searchParams.set("client_id", app.key);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("token_access_type", "offline");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  return u.toString();
}

// ---------- Verschlüsselung des Tokens ----------

const keyOf = (secret: string) => createHash("sha256").update(`sdg-sites-dropbox:${secret}`).digest();

export function sealToken(token: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyOf(secret), iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function openToken(sealed: string, secret: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", keyOf(secret), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ---------- Verbindung speichern und lesen ----------

let cached: { at: number; value: DropboxConnection | null } | null = null;

export async function loadDropboxConnection(): Promise<DropboxConnection | null> {
  if (cached && Date.now() - cached.at < 30_000) return cached.value;
  const { data } = await createAdminClient().storage.from(BUCKET).download(FILE);
  let value: DropboxConnection | null = null;
  if (data) {
    try {
      const json = JSON.parse(await data.text()) as Partial<DropboxConnection>;
      if (json.refresh && json.rootNs) {
        value = {
          refresh: json.refresh,
          account: json.account ?? "",
          email: json.email ?? "",
          rootNs: json.rootNs,
          base: json.base ?? "",
          connectedAt: json.connectedAt ?? "",
        };
      }
    } catch {
      value = null;
    }
  }
  cached = { at: Date.now(), value };
  return value;
}

export async function saveDropboxConnection(conn: DropboxConnection | null): Promise<boolean> {
  const admin = createAdminClient();
  cached = null;
  if (!conn) {
    const { error } = await admin.storage.from(BUCKET).remove([FILE]);
    return !error;
  }
  const { data: bucket } = await admin.storage.getBucket(BUCKET);
  if (!bucket) await admin.storage.createBucket(BUCKET, { public: false });
  const { error } = await admin.storage
    .from(BUCKET)
    .upload(FILE, JSON.stringify(conn), { contentType: "application/json", upsert: true });
  return !error;
}

// ---------- Zugriff auf die Dropbox-Schnittstelle ----------

const EXPIRED = "Die Verbindung zu Dropbox ist abgelaufen oder wurde in Dropbox entfernt. Bitte unter Verwaltung → Dropbox neu verbinden.";
const NOT_FOUND = "Diesen Ordner gibt es in Dropbox nicht (mehr). Bitte einen anderen wählen.";

/** JSON für eine HTTP-Kopfzeile: Sonderzeichen als \uXXXX (so verlangt es Dropbox). */
const headerJson = (value: unknown) =>
  JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

async function tokenRequest(app: DropboxApp, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, client_id: app.key, client_secret: app.secret }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new DropboxError(res.status === 400 || res.status === 401 ? EXPIRED : "Dropbox ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.");
  return json;
}

const accessTokens = new Map<string, { token: string; until: number }>();

export class DropboxApi {
  constructor(
    private app: DropboxApp,
    private refreshToken: string,
    private rootNs: string,
  ) {}

  private async token(force = false): Promise<string> {
    const hit = accessTokens.get(this.refreshToken);
    if (!force && hit && hit.until > Date.now() + 60_000) return hit.token;
    const json = await tokenRequest(this.app, { grant_type: "refresh_token", refresh_token: this.refreshToken });
    const token = String(json.access_token ?? "");
    if (!token) throw new DropboxError(EXPIRED);
    accessTokens.set(this.refreshToken, { token, until: Date.now() + (Number(json.expires_in) || 3600) * 1000 });
    return token;
  }

  private async request(url: string, init: (token: string) => RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, { ...init(await this.token(attempt > 0)), signal: AbortSignal.timeout(60_000) });
      if (res.status === 401 && attempt === 0) continue; // Zugangs-Token abgelaufen → einmal erneuern
      if (res.ok) return res;
      const text = await res.text().catch(() => "");
      if (res.status === 401) throw new DropboxError(EXPIRED);
      if (res.status === 409 && /not_found|not_folder|malformed_path/.test(text)) throw new DropboxError(NOT_FOUND);
      if (res.status === 429) throw new DropboxError("Dropbox ist gerade ausgelastet. Bitte in einer Minute noch einmal versuchen.");
      if (res.status === 403 || /missing_scope/.test(text))
        throw new DropboxError("Der Dropbox-App fehlt eine Berechtigung. Bitte in der Dropbox-App files.metadata.read und files.content.read anhaken und neu verbinden.");
      throw new DropboxError(`Dropbox meldet einen Fehler (${res.status}). Bitte noch einmal versuchen.`);
    }
  }

  private pathRoot() {
    return headerJson({ ".tag": "root", root: this.rootNs });
  }

  private async rpc<T>(endpoint: string, args: unknown): Promise<T> {
    const res = await this.request(`${API}/2/${endpoint}`, (token) => ({
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Dropbox-API-Path-Root": this.pathRoot() },
      body: JSON.stringify(args),
    }));
    return (await res.json()) as T;
  }

  /** Inhalt eines Ordners (Pfad ab der Wurzel des Kontos, "" = Wurzel). */
  async list(path: string, recursive: boolean, max = 3000): Promise<{ entries: ApiEntry[]; more: boolean }> {
    type Page = { entries: ApiEntry[]; cursor: string; has_more: boolean };
    let page = await this.rpc<Page>("files/list_folder", { path, recursive, limit: 1000, include_non_downloadable_files: false });
    const entries = [...page.entries];
    while (page.has_more && entries.length < max) {
      page = await this.rpc<Page>("files/list_folder/continue", { cursor: page.cursor });
      entries.push(...page.entries);
    }
    return { entries, more: page.has_more };
  }

  async download(path: string): Promise<Buffer> {
    const res = await this.request(`${CONTENT}/2/files/download`, (token) => ({
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Dropbox-API-Arg": headerJson({ path }), "Dropbox-API-Path-Root": this.pathRoot() },
    }));
    return Buffer.from(await res.arrayBuffer());
  }
}

interface ApiEntry {
  ".tag": "file" | "folder" | "deleted";
  name: string;
  path_lower?: string;
  path_display?: string;
  size?: number;
}

/** Nach der Freigabe: Code gegen das Erneuerungs-Token tauschen und das Konto lesen. */
export async function connectDropbox(app: DropboxApp, code: string, redirectUri: string): Promise<Omit<DropboxConnection, "base">> {
  const json = await tokenRequest(app, { grant_type: "authorization_code", code, redirect_uri: redirectUri });
  const refresh = String(json.refresh_token ?? "");
  const access = String(json.access_token ?? "");
  if (!refresh || !access) throw new DropboxError("Dropbox hat keine dauerhafte Freigabe erteilt. Bitte noch einmal verbinden.");
  const res = await fetch(`${API}/2/users/get_current_account`, {
    method: "POST",
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
    body: "null",
    signal: AbortSignal.timeout(20_000),
  });
  const me = (await res.json().catch(() => ({}))) as {
    name?: { display_name?: string };
    email?: string;
    root_info?: { root_namespace_id?: string };
  };
  const rootNs = me.root_info?.root_namespace_id;
  if (!res.ok || !rootNs)
    throw new DropboxError("Das Dropbox-Konto ließ sich nicht lesen. Bitte in der Dropbox-App die Berechtigung account_info.read anhaken und neu verbinden.");
  return {
    refresh: sealToken(refresh, app.secret),
    account: me.name?.display_name ?? "",
    email: me.email ?? "",
    rootNs,
    connectedAt: new Date().toISOString(),
  };
}

// ---------- Pfade ----------

/** Pfad säubern: führender Schrägstrich, keine leeren Teile, kein „..“. null = ungültig. */
export function cleanPath(path: string): string | null {
  const parts = path.split("/").map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => p === "." || p === ".." || p.includes("\\"))) return null;
  return parts.length ? `/${parts.join("/")}` : "";
}

/** Pfad innerhalb des Startordners → Pfad ab der Wurzel des Kontos. */
export function insideBase(base: string, relative: string): string | null {
  const rel = cleanPath(relative);
  return rel === null ? null : `${base}${rel}`;
}

// ---------- Was SDG Sites damit macht ----------

export class DropboxNotConnected extends DropboxError {}

async function open(): Promise<{ api: DropboxApi; conn: DropboxConnection }> {
  const app = dropboxApp();
  const conn = app ? await loadDropboxConnection() : null;
  const refresh = app && conn ? openToken(conn.refresh, app.secret) : null;
  if (!app || !conn || !refresh)
    throw new DropboxNotConnected("SDG Sites ist noch nicht mit Dropbox verbunden. Das richtet ein Admin unter Verwaltung → Dropbox ein.");
  return { api: new DropboxApi(app, refresh, conn.rootNs), conn };
}

/**
 * Unterordner eines Ordners zum Durchklicken. `scope` „base“ bleibt im
 * Startordner (zum Holen), „root“ zeigt die ganze Dropbox (zum Festlegen des
 * Startordners).
 */
export async function browseDropbox(relative: string, scope: "base" | "root"): Promise<DropboxListing> {
  const { api, conn } = await open();
  return listFolders(api, scope === "base" ? conn.base : "", relative);
}

/** Alle Fotos und Videos eines Ordners (mit Unterordnern) holen – dieselben Regeln wie beim geteilten Link. */
export async function fetchDropboxFolder(
  relative: string,
  opts: { known?: Set<string>; room?: number; timeoutMs?: number; direct?: boolean } = {},
): Promise<DropboxResult> {
  const { api, conn } = await open();
  return folderMedia(api, conn.base, relative, opts);
}

export async function listFolders(api: DropboxApi, base: string, relative: string): Promise<DropboxListing> {
  const full = insideBase(base, relative);
  if (full === null) throw new DropboxError(NOT_FOUND);
  const rel = cleanPath(relative) ?? "";
  const { entries } = await api.list(full, false, 2000);
  const folders = entries
    .filter((e) => e[".tag"] === "folder" && !e.name.startsWith("."))
    .map((e) => ({ name: e.name, path: `${rel}/${e.name}` }))
    .sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
  const media = entries.filter((e) => e[".tag"] === "file" && isMediaName(e.name)).length;
  return { path: rel, folders, media };
}

export async function folderMedia(
  api: DropboxApi,
  base: string,
  relative: string,
  opts: { known?: Set<string>; room?: number; timeoutMs?: number; direct?: boolean } = {},
): Promise<DropboxResult> {
  const full = insideBase(base, relative);
  if (full === null) throw new DropboxError(NOT_FOUND);
  // `direct`: nur Dateien direkt im Ordner, keine Unterordner.
  const { entries, more } = await api.list(full, !opts.direct);
  const prefix = full.toLowerCase();
  const files: MediaEntry[] = entries
    .filter((e) => e[".tag"] === "file" && (e.path_display ?? e.path_lower))
    .map((e) => {
      const path = e.path_display ?? e.path_lower!;
      return {
        // Für die Reihenfolge und Meldungen reicht der Pfad ab dem gewählten Ordner.
        path: path.toLowerCase().startsWith(prefix) ? path.slice(prefix.length + 1) : path,
        size: e.size ?? 0,
        read: () => api.download(e.path_lower ?? path),
      };
    });
  const result = await collectMedia(files, {
    known: opts.known,
    room: opts.room,
    maxBytes: DROPBOX_MAX_BYTES,
    deadline: Date.now() + (opts.timeoutMs ?? 150_000),
  });
  if (more) result.skipped.push("Der Ordner enthält sehr viele Dateien – es wurden nur die ersten 3.000 Einträge durchsucht. Bitte einen Unterordner wählen.");
  return result;
}

// ---------- Ordner aus einem Satz heraus finden ----------

/** Für den Vergleich: klein, ohne Akzente und Sonderzeichen („Bobby-Car“ → „bobby car“). */
const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export interface FoundFolder {
  /** Pfad im Startordner. */
  path: string;
  /** Ordnernamen vom Startordner aus, zum Anzeigen. */
  names: string[];
  /** Fotos und Videos direkt im Ordner. */
  media: number;
  subfolders: string[];
}

/**
 * Den Ordner finden, den jemand in einem Satz nennt („nimm die Bilder aus
 * Dropbox, BIG, Cubba, ohne Personen“): Vom Startordner aus wird Ebene für
 * Ebene der Unterordner genommen, dessen Name im Satz vorkommt.
 */
export async function findFolder(api: DropboxApi, base: string, sentence: string): Promise<FoundFolder> {
  const words = ` ${plain(sentence)} `;
  const glued = words.replace(/ /g, "");
  let path = "";
  const names: string[] = [];
  let listing = await listFolders(api, base, "");
  for (let depth = 0; depth < 8; depth++) {
    let best: { name: string; path: string; score: number } | null = null;
    for (const f of listing.folders) {
      const n = plain(f.name);
      if (n.length < 2) continue;
      // ganzes Wort (bzw. Wortfolge) – oder zusammengeschrieben, wenn der Name lang genug ist
      const score = words.includes(` ${n} `) ? 1000 + n.length : n.length >= 5 && glued.includes(n.replace(/ /g, "")) ? n.length : 0;
      if (score && (!best || score > best.score)) best = { ...f, score };
    }
    if (!best) break;
    path = best.path;
    names.push(best.name);
    listing = await listFolders(api, base, path);
  }
  return { path, names, media: listing.media, subfolders: listing.folders.map((f) => f.name) };
}

/** Wie findFolder, mit der gespeicherten Verbindung. */
export async function findDropboxFolder(sentence: string): Promise<FoundFolder> {
  const { api, conn } = await open();
  return findFolder(api, conn.base, sentence);
}
