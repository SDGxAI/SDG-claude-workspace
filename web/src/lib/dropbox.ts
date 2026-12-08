import "server-only";
import JSZip from "jszip";
import sharp from "sharp";
import { BRIEFING_MAX_BYTES, formatBytes } from "@/lib/briefing";

/**
 * Fotos und Videos aus einem geteilten Dropbox-Link holen. Dropbox liefert
 * einen geteilten Ordner mit „dl=1“ als ZIP und eine geteilte Datei direkt –
 * ohne Anmeldung, solange der Link für „Jeder mit dem Link“ freigegeben ist.
 */

/** Größter Ordner, der in einem Rutsch geholt wird (Standard 300 MB, einstellbar mit DROPBOX_MAX_MB). */
export const DROPBOX_MAX_BYTES = (Number(process.env.DROPBOX_MAX_MB) > 0 ? Number(process.env.DROPBOX_MAX_MB) : 300) * 1024 * 1024;
/** So viele Dateien übernimmt ein Abruf höchstens. */
export const DROPBOX_MAX_FILES = 40;

const IMAGE_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
  bmp: "image/bmp",
  heic: "image/heic",
  heif: "image/heif",
};
/** Bildformate, die jeder Browser zeigt – alles andere wird beim Holen umgewandelt. */
const WEB_IMAGES = new Set(["jpg", "jpeg", "png", "webp", "gif", "svg"]);
const VIDEO_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
  avi: "video/x-msvideo",
};

export interface DropboxFile {
  name: string;
  type: string;
  bytes: Buffer;
}

export interface DropboxResult {
  files: DropboxFile[];
  /** Was nicht übernommen wurde – jeweils mit Grund, zum Anzeigen. */
  skipped: string[];
}

export class DropboxError extends Error {}

const NOT_PUBLIC =
  "Dropbox gibt die Dateien nicht heraus. Bitte in Dropbox auf „Teilen“ → „Link kopieren“ gehen und den Zugriff auf „Jeder mit dem Link“ stellen (ohne Passwort, Herunterladen erlaubt).";

/** Aus dem geteilten Link die Adresse zum Herunterladen machen – oder null, wenn es kein Dropbox-Link ist. */
export function dropboxDownloadUrl(link: string): string | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`);
  } catch {
    return null;
  }
  if (!/^(www\.)?dropbox\.com$/i.test(u.hostname)) return null;
  if (!/^\/(scl\/fo|scl\/fi|sh|s)\//.test(u.pathname)) return null;
  u.protocol = "https:";
  u.searchParams.set("dl", "1");
  return u.toString();
}

const dropboxHost = (host: string) => /(^|\.)dropbox\.com$|\.dropboxusercontent\.com$/i.test(host);

/** Herunterladen – Weiterleitungen nur innerhalb von Dropbox, mit Größengrenze. */
async function download(url: string, deadline: number): Promise<{ bytes: Buffer; type: string; name: string }> {
  let res: Response | null = null;
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(current);
    if (u.protocol !== "https:" || !dropboxHost(u.hostname)) throw new DropboxError(NOT_PUBLIC);
    res = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(Math.max(5_000, deadline - Date.now())) });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) break;
    await res.body?.cancel().catch(() => undefined);
    current = new URL(next, current).toString();
    res = null;
  }
  if (!res) throw new DropboxError(NOT_PUBLIC);
  if (res.status === 404 || res.status === 410) throw new DropboxError("Diesen Dropbox-Link gibt es nicht (mehr). Bitte den Link neu kopieren.");
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!res.ok || !res.body || type === "text/html") {
    await res.body?.cancel().catch(() => undefined);
    throw new DropboxError(NOT_PUBLIC);
  }
  const tooBig = () =>
    new DropboxError(
      `Der Dropbox-Ordner ist größer als ${formatBytes(DROPBOX_MAX_BYTES)}. Bitte einen Unterordner verlinken, in dem nur die Fotos und Videos für diese Seite liegen.`,
    );
  if (Number(res.headers.get("content-length")) > DROPBOX_MAX_BYTES) {
    await res.body.cancel().catch(() => undefined);
    throw tooBig();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > DROPBOX_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooBig();
    }
    chunks.push(value);
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  let name = /filename="([^"]+)"/i.exec(disposition)?.[1] ?? "";
  try {
    if (star) name = decodeURIComponent(star);
  } catch {
    /* dann eben der einfache Name */
  }
  if (!name) name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "") || "datei";
  return { bytes: Buffer.concat(chunks), type, name };
}

const extOf = (name: string) => /\.([a-z0-9]{2,5})$/i.exec(name)?.[1].toLowerCase() ?? "";
const baseOf = (path: string) => path.split("/").pop() ?? path;
/** Dateiname ohne Endung, klein – daran erkennt der Abruf, was das Briefing schon hat. */
export const fileStem = (name: string) => name.replace(/\.[a-z0-9]+$/i, "").toLowerCase();

/** Ein Bild so ablegen, dass es jeder Browser zeigt und es in den Speicher passt. */
async function fitImage(name: string, bytes: Buffer): Promise<DropboxFile | null> {
  const ext = extOf(name);
  if (WEB_IMAGES.has(ext) && bytes.byteLength <= BRIEFING_MAX_BYTES) return { name, type: IMAGE_TYPES[ext], bytes };
  try {
    const img = sharp(bytes, { animated: false }).rotate().resize({ width: 4000, height: 4000, fit: "inside", withoutEnlargement: true });
    const alpha = !!(await sharp(bytes).metadata()).hasAlpha;
    const out = alpha ? await img.png({ compressionLevel: 9 }).toBuffer() : await img.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    if (out.byteLength > BRIEFING_MAX_BYTES) return null;
    return { name: name.replace(/\.[a-z0-9]+$/i, "") + (alpha ? ".png" : ".jpg"), type: alpha ? "image/png" : "image/jpeg", bytes: out };
  } catch {
    return null;
  }
}

/**
 * Fotos und Videos hinter einem geteilten Dropbox-Link holen. `known` sind
 * die Namen (fileStem) der Dateien, die das Briefing schon hat – sie werden
 * nicht doppelt geholt; `room` ist die Zahl der Dateien, die noch Platz haben.
 */
export async function fetchDropbox(
  link: string,
  opts: { known?: Set<string>; room?: number; timeoutMs?: number } = {},
): Promise<DropboxResult> {
  const url = dropboxDownloadUrl(link);
  if (!url) throw new DropboxError("Das ist kein Dropbox-Link. Bitte in Dropbox auf „Teilen“ → „Link kopieren“ gehen und den Link hier einfügen.");
  const got = await download(url, Date.now() + (opts.timeoutMs ?? 120_000));

  // Ordner kommen als ZIP, einzelne Dateien direkt.
  let entries: { path: string; size: number; read: () => Promise<Buffer> }[];
  const isZip = got.bytes.subarray(0, 4).toString("latin1") === "PK\u0003\u0004" && (got.type.includes("zip") || extOf(got.name) === "zip");
  if (isZip) {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(got.bytes);
    } catch {
      throw new DropboxError("Der Dropbox-Ordner ließ sich nicht lesen. Bitte noch einmal versuchen.");
    }
    entries = Object.values(zip.files)
      .filter((f) => !f.dir)
      .map((f) => ({
        path: f.name,
        size: (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0,
        read: () => f.async("nodebuffer"),
      }));
  } else {
    entries = [{ path: got.name, size: got.bytes.byteLength, read: async () => got.bytes }];
  }

  return collectMedia(entries, { known: opts.known, room: opts.room });
}

/** Eine Datei aus Dropbox, die erst beim Übernehmen gelesen wird. */
export interface MediaEntry {
  path: string;
  size: number;
  read: () => Promise<Buffer>;
}

/** Ist das nach dem Dateinamen ein Foto oder Video? */
export const isMediaName = (name: string) => !!(IMAGE_TYPES[extOf(name)] || VIDEO_TYPES[extOf(name)]);

/**
 * Aus einer Liste von Dateien die Fotos und Videos übernehmen – für den
 * geteilten Link (ZIP) und die feste Verbindung (Ordner) dieselben Regeln.
 * `maxBytes` begrenzt, wie viel insgesamt geladen wird; `deadline` ist der
 * Zeitpunkt, ab dem nichts Neues mehr angefangen wird.
 */
export async function collectMedia(
  entries: MediaEntry[],
  opts: { known?: Set<string>; room?: number; maxBytes?: number; deadline?: number } = {},
): Promise<DropboxResult> {
  const media = entries
    .filter((e) => !/(^|\/)(__MACOSX\/|\.)/.test(e.path) && !baseOf(e.path).startsWith("."))
    .sort((a, b) => a.path.localeCompare(b.path, "de", { numeric: true }));
  const room = Math.min(DROPBOX_MAX_FILES, opts.room ?? DROPBOX_MAX_FILES);
  const files: DropboxFile[] = [];
  const skipped: string[] = [];
  let other = 0;
  let overflow = 0;
  let twice = 0;
  let heavy = 0;
  let late = 0;
  let loaded = 0;
  for (const entry of media) {
    const name = baseOf(entry.path).slice(-200);
    const ext = extOf(name);
    if (!IMAGE_TYPES[ext] && !VIDEO_TYPES[ext]) {
      other++;
      continue;
    }
    if (opts.known?.has(fileStem(name))) {
      twice++;
      continue;
    }
    if (files.length >= room) {
      overflow++;
      continue;
    }
    if (VIDEO_TYPES[ext] && entry.size > BRIEFING_MAX_BYTES) {
      skipped.push(`${name}: Video ist größer als ${formatBytes(BRIEFING_MAX_BYTES)}.`);
      continue;
    }
    if (opts.maxBytes && loaded + entry.size > opts.maxBytes) {
      heavy++;
      continue;
    }
    if (opts.deadline && Date.now() > opts.deadline) {
      late++;
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = await entry.read();
    } catch (err) {
      if (err instanceof DropboxError && files.length === 0) throw err;
      skipped.push(`${name}: ließ sich nicht aus Dropbox laden.`);
      continue;
    }
    loaded += bytes.byteLength;
    if (VIDEO_TYPES[ext]) {
      files.push({ name, type: VIDEO_TYPES[ext], bytes });
      continue;
    }
    const image = await fitImage(name, bytes);
    if (image) files.push(image);
    else skipped.push(`${name}: Bild ließ sich nicht lesen.`);
  }
  if (twice) skipped.push(`${twice} ${twice === 1 ? "Datei war" : "Dateien waren"} schon im Briefing.`);
  if (overflow) skipped.push(`${overflow} weitere ${overflow === 1 ? "Datei" : "Dateien"}: Es ist kein Platz mehr (höchstens ${DROPBOX_MAX_FILES} pro Abruf, 60 je Briefing).`);
  if (heavy) skipped.push(`${heavy} weitere ${heavy === 1 ? "Datei" : "Dateien"}: Der Ordner ist größer als ${formatBytes(opts.maxBytes ?? DROPBOX_MAX_BYTES)}. Bitte einen Unterordner wählen oder noch einmal holen.`);
  if (late) skipped.push(`${late} weitere ${late === 1 ? "Datei" : "Dateien"}: Die Zeit hat nicht gereicht. Bitte noch einmal holen – was schon da ist, wird übersprungen.`);
  if (other) skipped.push(`${other} ${other === 1 ? "andere Datei" : "andere Dateien"} (keine Fotos oder Videos).`);
  return { files, skipped };
}

/** Erster Dropbox-Link in einem Text (z. B. in einer Anweisung an die KI) – oder null. */
export function dropboxLinkIn(text: string): string | null {
  const hit = /https?:\/\/(?:www\.)?dropbox\.com\/[^\s<>"']+/i.exec(text);
  return hit && dropboxDownloadUrl(hit[0]) ? hit[0] : null;
}

export interface PageAsset {
  name: string;
  kind: "image" | "video";
  type: string;
  ext: string;
  bytes: Buffer;
  width?: number;
  height?: number;
}

/**
 * Eine Datei aus Dropbox für den Einbau in eine Seite aufbereiten: Fotos
 * web-tauglich (höchstens 2000 px, JPG oder PNG), SVG unverändert, Videos nur
 * als MP4 (anderes spielt das Mini-CMS nicht ab). null = nicht verwendbar.
 */
export async function toPageAsset(file: DropboxFile): Promise<PageAsset | null> {
  const ext = extOf(file.name);
  if (file.type.startsWith("video/")) {
    return ext === "mp4" || file.type === "video/mp4" ? { name: file.name, kind: "video", type: "video/mp4", ext: "mp4", bytes: file.bytes } : null;
  }
  if (ext === "svg") return { name: file.name, kind: "image", type: "image/svg+xml", ext: "svg", bytes: file.bytes };
  try {
    const alpha = !!(await sharp(file.bytes).metadata()).hasAlpha;
    const img = sharp(file.bytes, { animated: false }).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true });
    const { data, info } = alpha
      ? await img.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
      : await img.jpeg({ quality: 84, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return {
      name: file.name,
      kind: "image",
      type: alpha ? "image/png" : "image/jpeg",
      ext: alpha ? "png" : "jpg",
      bytes: data,
      width: info.width,
      height: info.height,
    };
  } catch {
    return null;
  }
}
