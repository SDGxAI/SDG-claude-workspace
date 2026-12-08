"use server";

import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/auth";
import { DropboxError } from "@/lib/dropbox";
import {
  browseDropbox,
  cleanPath,
  loadDropboxConnection,
  saveDropboxConnection,
  type DropboxListing,
} from "@/lib/dropboxApi";

/** Ordner in der verbundenen Dropbox – nur für Admins. */

export type BrowseResult = { ok: true; listing: DropboxListing } | { ok: false; error: string };

const fail = (err: unknown, fallback: string) => ({ ok: false as const, error: err instanceof DropboxError ? err.message : fallback });

/** Unterordner zum Durchklicken. „base“ = im Startordner, „root“ = ganze Dropbox (Startordner festlegen). */
export async function listDropboxFolders(path: string, scope: "base" | "root" = "base"): Promise<BrowseResult> {
  const me = await getCurrentProfile();
  if (!me?.is_admin) return { ok: false, error: "Nur Admins können Ordner in Dropbox auswählen." };
  try {
    return { ok: true, listing: await browseDropbox(String(path ?? "").slice(0, 1000), scope === "root" ? "root" : "base") };
  } catch (err) {
    return fail(err, "Dropbox ist gerade nicht erreichbar. Bitte noch einmal versuchen.");
  }
}

/** Startordner festlegen: Nur darin wird später gesucht und geholt. */
export async function setDropboxBase(path: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await getCurrentProfile();
  if (!me?.is_admin) return { ok: false, error: "Nur Admins können das ändern." };
  const base = cleanPath(String(path ?? "").slice(0, 1000));
  const conn = await loadDropboxConnection();
  if (base === null || !conn) return { ok: false, error: "Der Ordner ließ sich nicht festlegen." };
  try {
    await browseDropbox(base, "root"); // gibt es den Ordner?
  } catch (err) {
    return fail(err, "Der Ordner ließ sich nicht öffnen.");
  }
  if (!(await saveDropboxConnection({ ...conn, base }))) return { ok: false, error: "Der Ordner ließ sich nicht speichern." };
  revalidatePath("/admin/dropbox");
  return { ok: true };
}

export async function disconnectDropbox(): Promise<{ ok: boolean }> {
  const me = await getCurrentProfile();
  if (!me?.is_admin) return { ok: false };
  const ok = await saveDropboxConnection(null);
  revalidatePath("/admin/dropbox");
  return { ok };
}
