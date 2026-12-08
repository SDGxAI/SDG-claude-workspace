import { NextResponse, type NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/auth";
import { DropboxError } from "@/lib/dropbox";
import {
  DROPBOX_STATE_COOKIE,
  connectDropbox,
  dropboxApp,
  dropboxRedirectUri,
  loadDropboxConnection,
  saveDropboxConnection,
} from "@/lib/dropboxApi";

export const dynamic = "force-dynamic";

/** Rückkehr von Dropbox nach der Freigabe: Verbindung speichern. */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const back = (params: Record<string, string>) => {
    const url = new URL(`${origin}/admin/dropbox`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = NextResponse.redirect(url);
    res.cookies.set(DROPBOX_STATE_COOKIE, "", { path: "/api/dropbox", maxAge: 0 });
    return res;
  };

  const me = await getCurrentProfile();
  if (!me) return NextResponse.redirect(`${origin}/login`);
  if (!me.is_admin) return NextResponse.redirect(`${origin}/projects`);
  const app = dropboxApp();
  if (!app) return back({});

  const q = request.nextUrl.searchParams;
  if (q.get("error")) return back({ error: "Die Freigabe wurde in Dropbox abgebrochen." });
  const state = request.cookies.get(DROPBOX_STATE_COOKIE)?.value;
  const code = q.get("code");
  if (!code || !state || state !== q.get("state")) {
    return back({ error: "Die Freigabe konnte nicht bestätigt werden. Bitte noch einmal auf „Mit Dropbox verbinden“ klicken." });
  }

  try {
    const fresh = await connectDropbox(app, code, dropboxRedirectUri(origin));
    // Derselbe Dropbox-Bereich wie vorher? Dann bleibt der Startordner erhalten.
    const before = await loadDropboxConnection();
    const base = before && before.rootNs === fresh.rootNs ? before.base : "";
    if (!(await saveDropboxConnection({ ...fresh, base }))) {
      return back({ error: "Die Verbindung ließ sich nicht speichern. Bitte noch einmal versuchen." });
    }
    return back({ ok: "1" });
  } catch (err) {
    return back({ error: err instanceof DropboxError ? err.message : "Die Verbindung zu Dropbox ist fehlgeschlagen. Bitte noch einmal versuchen." });
  }
}
