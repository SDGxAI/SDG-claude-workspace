"use server";

import { getProjectAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { DropboxError, dropboxLinkIn, fetchDropbox, toPageAsset, type DropboxResult } from "@/lib/dropbox";
import { DropboxNotConnected, fetchDropboxFolder, findDropboxFolder } from "@/lib/dropboxApi";

/**
 * Dropbox im KI-Editor („Mit KI ändern“): Nennt die Anweisung einen
 * Dropbox-Link oder einen Ordner in der verbundenen Dropbox, werden die Fotos
 * und Videos daraus geholt und der KI zum Einbauen mitgegeben.
 */

type Fail = { ok: false; error: string };

export type DropboxSource = { kind: "link"; link: string } | { kind: "folder"; path: string };

export type DropboxLookup = { ok: true; source: DropboxSource; label: string; count: number | null } | Fail;

/** Eine Datei aus Dropbox, die schon im Bilder-Speicher der Seite liegt. */
export interface StudioAsset {
  name: string;
  kind: "image" | "video";
  url: string;
  width?: number;
  height?: number;
}

/** So viele Dateien holt der KI-Editor höchstens auf einmal. */
const MAX_FILES = 12;
const MAX_VIDEOS = 3;
const LINK_HINT = "Du kannst stattdessen einen geteilten Dropbox-Link in die Anweisung einfügen (in Dropbox: „Teilen“ → „Link kopieren“, Zugriff „Jeder mit dem Link“).";

const list = (names: string[]) => names.slice(0, 12).map((n) => `„${n}“`).join(", ") + (names.length > 12 ? " …" : "");

/** Was meint die Anweisung? Link → direkt; sonst den genannten Ordner in der verbundenen Dropbox suchen. */
export async function dropboxLookup(projectId: string, instruction: string): Promise<DropboxLookup> {
  const access = await getProjectAccess(projectId);
  if (!access?.canEdit) return { ok: false, error: "Keine Berechtigung zum Bearbeiten dieser Seite." };
  const link = dropboxLinkIn(instruction);
  if (link) return { ok: true, source: { kind: "link", link }, label: "geteilter Dropbox-Link", count: null };
  if (!access.isAdmin) return { ok: false, error: `Aus einem Dropbox-Ordner holen können nur Admins. ${LINK_HINT}` };
  try {
    const found = await findDropboxFolder(instruction.slice(0, 2000));
    if (!found.names.length) {
      return {
        ok: false,
        error: found.subfolders.length
          ? `Ich habe in Dropbox keinen Ordner gefunden, der zu deiner Anweisung passt. Im Startordner gibt es: ${list(found.subfolders)}. Bitte nenne die Ordner so, wie sie in Dropbox heißen – zum Beispiel „Dropbox, BIG, Cubba, ohne Personen“.`
          : "Im Startordner der Dropbox gibt es keine Unterordner. Bitte unter Verwaltung → Dropbox den Startordner prüfen.",
      };
    }
    const label = found.names.join(" / ");
    if (!found.media) {
      return {
        ok: false,
        error: found.subfolders.length
          ? `Im Dropbox-Ordner „${label}“ liegen keine Fotos oder Videos direkt, aber diese Unterordner: ${list(found.subfolders)}. Bitte nenne den Unterordner mit.`
          : `Im Dropbox-Ordner „${label}“ liegen keine Fotos oder Videos.`,
      };
    }
    return { ok: true, source: { kind: "folder", path: found.path }, label: `Ordner „${label}“`, count: found.media };
  } catch (err) {
    if (err instanceof DropboxNotConnected) return { ok: false, error: `${err.message} ${LINK_HINT}` };
    return { ok: false, error: err instanceof DropboxError ? err.message : "Dropbox ist gerade nicht erreichbar. Bitte noch einmal versuchen." };
  }
}

/**
 * Fotos und Videos aus Dropbox holen und in den Bilder-Speicher der Seite
 * legen. `noKids` ist die Bestätigung, dass keine Aufnahmen mit Kindern
 * dabei sind – ohne sie wird nichts geholt.
 */
export async function dropboxImport(
  projectId: string,
  source: DropboxSource,
  noKids: boolean,
): Promise<{ ok: true; assets: StudioAsset[]; skipped: string[] } | Fail> {
  const access = await getProjectAccess(projectId);
  if (!access?.canEdit) return { ok: false, error: "Keine Berechtigung zum Bearbeiten dieser Seite." };
  if (noKids !== true) return { ok: false, error: "Bitte bestätige zuerst, dass keine Aufnahmen mit Kindern dabei sind." };
  if (source?.kind === "folder" && !access.isAdmin) return { ok: false, error: "Aus einem Dropbox-Ordner holen können nur Admins." };

  let got: DropboxResult;
  try {
    got =
      source?.kind === "folder"
        ? await fetchDropboxFolder(String(source.path).slice(0, 1000), { room: MAX_FILES, timeoutMs: 30_000, direct: true })
        : await fetchDropbox(String(source?.link ?? "").slice(0, 1000), { room: MAX_FILES, timeoutMs: 30_000 });
  } catch (err) {
    if (err instanceof DropboxError) return { ok: false, error: err.message };
    const timeout = (err as Error)?.name === "TimeoutError" || (err as Error)?.name === "AbortError";
    return {
      ok: false,
      error: timeout
        ? "Dropbox hat zu lange gebraucht. Bitte einen kleineren Ordner nehmen (nur die Dateien für diese Stelle) und noch einmal versuchen."
        : "Der Abruf aus Dropbox ist fehlgeschlagen. Bitte noch einmal versuchen.",
    };
  }

  const skipped = [...got.skipped];
  const bucket = createAdminClient().storage.from("ki-assets");
  let videos = 0;
  const done = await Promise.all(
    got.files.map(async (file): Promise<StudioAsset | null> => {
      const asset = await toPageAsset(file);
      if (!asset) {
        skipped.push(file.type.startsWith("video/") ? `${file.name}: Das Mini-CMS spielt nur MP4-Videos ab.` : `${file.name}: Bild ließ sich nicht lesen.`);
        return null;
      }
      if (asset.kind === "video" && ++videos > MAX_VIDEOS) {
        skipped.push(`${file.name}: höchstens ${MAX_VIDEOS} Videos auf einmal.`);
        return null;
      }
      const base = asset.name.replace(/\.[a-z0-9]+$/i, "").normalize("NFKD").replace(/[^\w-]+/g, "_").slice(0, 40) || "datei";
      const path = `${projectId}/dropbox/${crypto.randomUUID().slice(0, 8)}-${base}.${asset.ext}`;
      const { error } = await bucket.upload(path, asset.bytes, { contentType: asset.type });
      if (error) {
        skipped.push(`${file.name}: ließ sich nicht speichern.`);
        return null;
      }
      return { name: asset.name, kind: asset.kind, url: bucket.getPublicUrl(path).data.publicUrl, width: asset.width, height: asset.height };
    }),
  );
  const assets = done.filter((a): a is StudioAsset => !!a);
  if (!assets.length) return { ok: false, error: `Aus Dropbox kam nichts Verwendbares.${skipped.length ? ` ${skipped.join(" ")}` : ""}` };
  return { ok: true, assets, skipped };
}
