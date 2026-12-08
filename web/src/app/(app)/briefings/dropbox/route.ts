import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentProfile } from "@/lib/auth";
import { DropboxError, fetchDropbox, fileStem } from "@/lib/dropbox";
import { fetchDropboxFolder } from "@/lib/dropboxApi";
import type { BriefingFile } from "@/types/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Ein Ordner mit vielen Fotos und Videos braucht etwas Zeit.
export const maxDuration = 300;

const MAX_FILES = 60;

/**
 * Fotos und Videos aus Dropbox ins Briefing holen – über einen geteilten Link
 * (`link`) oder, für Admins, direkt aus einem Ordner der verbundenen Dropbox
 * (`folder`, Pfad im Startordner). Mit `briefingId` werden sie an ein
 * bestehendes Briefing gehängt, ohne (neues Briefing) nur abgelegt und
 * zurückgegeben.
 */
export async function POST(request: NextRequest) {
  const me = await getCurrentProfile();
  if (!me) return Response.json({ error: "Bitte melde dich erneut an." }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { link?: unknown; folder?: unknown; briefingId?: unknown; noKids?: unknown; have?: unknown };
  const link = typeof body.link === "string" ? body.link.trim().slice(0, 1000) : "";
  const briefingId = typeof body.briefingId === "string" ? body.briefingId : null;
  const folder = typeof body.folder === "string" ? body.folder.slice(0, 1000) : null;
  if (folder !== null && !me.is_admin) {
    return Response.json({ error: "Aus einem Dropbox-Ordner holen können nur Admins. Bitte einen geteilten Link einfügen." }, { status: 403 });
  }
  if (folder === null && !link) return Response.json({ error: "Bitte den Dropbox-Link einfügen." }, { status: 400 });
  if (body.noKids !== true) {
    return Response.json({ error: "Bitte bestätige, dass in dem Dropbox-Ordner keine Fotos oder Videos mit Kindern liegen." }, { status: 400 });
  }

  const admin = createAdminClient();
  let existing: BriefingFile[] = [];
  if (briefingId) {
    // RLS: nur eigene Briefings bzw. als Admin alle.
    const { data: row } = await (await createClient()).from("briefings").select("created_by, status, files").eq("id", briefingId).maybeSingle();
    if (!row) return Response.json({ error: "Briefing nicht gefunden." }, { status: 404 });
    if (!me.is_admin && !(row.created_by === me.id && row.status !== "erledigt")) {
      return Response.json({ error: "Dieses Briefing kannst du nicht mehr ändern." }, { status: 403 });
    }
    existing = (row.files ?? []) as BriefingFile[];
  }
  // Beim neuen Briefing nennt das Formular, was schon hochgeladen ist.
  const have = Array.isArray(body.have) ? body.have.filter((n): n is string => typeof n === "string").slice(0, MAX_FILES) : [];
  const known = new Set([...existing.map((f) => f.name), ...have].map(fileStem));
  const room = MAX_FILES - existing.length - have.length;
  if (room <= 0) return Response.json({ error: `Ein Briefing fasst höchstens ${MAX_FILES} Dateien.` }, { status: 400 });

  try {
    const got =
      folder !== null
        ? await fetchDropboxFolder(folder, { known, room, timeoutMs: 150_000 })
        : await fetchDropbox(link, { known, room, timeoutMs: 150_000 });
    const bucket = admin.storage.from("briefings");
    const added: BriefingFile[] = [];
    const skipped = [...got.skipped];
    for (const f of got.files) {
      const safe = f.name.normalize("NFKD").replace(/[^\w.-]+/g, "_").slice(-80) || "datei";
      const path = `${me.id}/${crypto.randomUUID()}-${safe}`;
      const { error } = await bucket.upload(path, f.bytes, { contentType: f.type });
      if (error) skipped.push(`${f.name}: ließ sich nicht speichern${/size|large|413/i.test(error.message) ? " (zu groß für den Speicher)" : ""}.`);
      else added.push({ path, name: f.name, type: f.type, size: f.bytes.byteLength });
    }
    if (briefingId && added.length) {
      // Frisch lesen, damit ein gleichzeitiger Abruf nichts überschreibt.
      const { data: now } = await admin.from("briefings").select("files").eq("id", briefingId).maybeSingle();
      const files = [...((now?.files ?? existing) as BriefingFile[]), ...added].slice(0, MAX_FILES);
      const { error } = await admin.from("briefings").update({ files, updated_at: new Date().toISOString() }).eq("id", briefingId);
      if (error) {
        await bucket.remove(added.map((f) => f.path));
        return Response.json({ error: "Die Dateien konnten nicht ins Briefing eingetragen werden. Bitte erneut versuchen." }, { status: 500 });
      }
      revalidatePath("/briefings");
      revalidatePath(`/briefings/${briefingId}`);
    }
    return Response.json({ files: added, skipped });
  } catch (err) {
    if (err instanceof DropboxError) return Response.json({ error: err.message }, { status: 422 });
    const timeout = (err as Error)?.name === "TimeoutError" || (err as Error)?.name === "AbortError";
    return Response.json(
      { error: timeout ? "Dropbox hat zu lange gebraucht. Bitte noch einmal versuchen oder einen kleineren Ordner verlinken." : "Der Abruf aus Dropbox ist fehlgeschlagen. Bitte noch einmal versuchen." },
      { status: 502 },
    );
  }
}
