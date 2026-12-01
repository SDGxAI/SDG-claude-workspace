import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { ingestHtmlIntoProject } from "@/lib/ingest/apply";
import { cleanHtml } from "@/lib/page/html";
import { loadPage } from "@/lib/page/store";
import { checkPage } from "@/lib/minicms/lint";
import { authorRules, MINICMS } from "@/lib/minicms/rules";

// Braucht Node (cheerio, service_role) und darf nicht statisch werden.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extractToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const header = req.headers.get("x-ingest-token");
  return header?.trim() || null;
}

/**
 * Claude-Schnittstelle (lesen): liefert den AKTUELLEN Stand der Seite als
 * HTML – inklusive aller Änderungen, die in Sites gemacht wurden. So arbeitet
 * Claude immer auf dem neuesten Stand weiter statt auf einer alten Fassung.
 *
 * Mit „?regeln=1“ kommen stattdessen die verbindlichen Vorgaben des MiniCMS
 * der D2S, nach denen jede Seite gebaut sein muss.
 */
export async function GET(req: NextRequest) {
  const token = extractToken(req);
  if (!token) return new NextResponse("Kein Update-Schlüssel übergeben.", { status: 401 });
  if (req.nextUrl.searchParams.has("regeln")) {
    const { data: known } = await createAdminClient().from("projects").select("id").eq("ingest_token", token).maybeSingle();
    if (!known) return new NextResponse("Ungültiger Update-Schlüssel.", { status: 401 });
    return new NextResponse(
      `${authorRules()}\n\nStand des MiniCMS: ${MINICMS.stand.commit} (${MINICMS.stand.datum}).\n` +
        `Nach jedem Hochladen prüft SDG Sites die Seite; die Antwort nennt Verstöße im Feld "minicms". Verstöße müssen behoben werden – eine Seite mit Verstößen geht nicht an die Agentur.\n`,
      { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }
  const { data: project } = await createAdminClient()
    .from("projects")
    .select("id")
    .eq("ingest_token", token)
    .maybeSingle();
  if (!project) return new NextResponse("Ungültiger Update-Schlüssel.", { status: 401 });
  const page = await loadPage(project.id);
  if (!page) return new NextResponse("Dieses Projekt hat noch keine Seite.", { status: 404 });
  return new NextResponse(cleanHtml(page.html), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * Claude-Schnittstelle: ersetzt die aktuelle Seite eines Projekts durch neues
 * HTML. Authentifizierung über den geheimen Update-Schlüssel des Projekts
 * (Header „Authorization: Bearer <schlüssel>" oder „x-ingest-token").
 *
 * Body (JSON): { "html": "<html>…", "filename"?: "…", "label"?: "…" }
 */
export async function POST(req: NextRequest) {
  const token = extractToken(req);
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "Kein Update-Schlüssel übergeben." },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Ungültiger JSON-Body." },
      { status: 400 },
    );
  }

  const data = body as { html?: unknown; filename?: unknown; label?: unknown };
  const html = typeof data.html === "string" ? data.html : "";
  const filename = typeof data.filename === "string" ? data.filename : undefined;
  const label = typeof data.label === "string" ? data.label : undefined;
  if (!html.trim()) {
    return NextResponse.json(
      { ok: false, error: "Feld „html“ fehlt oder ist leer." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  const { data: project } = await admin
    .from("projects")
    .select("id, title, brand")
    .eq("ingest_token", token)
    .maybeSingle();
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Ungültiger Update-Schlüssel." },
      { status: 401 },
    );
  }

  const { data: page } = await admin
    .from("pages")
    .select("id")
    .eq("project_id", project.id)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (!page) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Dieses Projekt hat noch keine Seite. Bitte zuerst einmalig eine Seite anlegen.",
      },
      { status: 409 },
    );
  }

  // Eine Seite, die gegen das MiniCMS verstößt, wird nicht angenommen – so
  // kann kein Regelverstoß in ein Projekt gelangen.
  const check = checkPage(cleanHtml(html), project.title, project.brand);
  if (check.fixable.length) {
    const rules = check.fixable.map((i) => i.text);
    return NextResponse.json(
      {
        ok: false,
        error: `Nicht übernommen: Die Seite verstößt in ${rules.length} ${rules.length === 1 ? "Punkt" : "Punkten"} gegen das MiniCMS der D2S. Bitte beheben und erneut hochladen. Was das MiniCMS verbietet, wird nicht umgangen – sag dem Team, welche Regel es verbietet und dass dafür die D2S gefragt werden muss. Die Regeln: GET /api/ingest?regeln=1.`,
        minicms: { ok: false, ordner: check.name, verstoesse: rules, offen: check.open.map((i) => i.text) },
      },
      { status: 422 },
    );
  }

  const result = await ingestHtmlIntoProject(admin, {
    pageId: page.id,
    projectId: project.id,
    html,
    filename,
    source: "claude",
    label: label ?? null,
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 500 });
  }

  revalidatePath(`/projects/${project.id}`);

  const rules = check.rules.map((i) => i.text);
  return NextResponse.json({
    ok: true,
    project: project.title,
    projectId: project.id,
    savedVersion: result.versionNo,
    minicms: { ok: rules.length === 0, ordner: check.name, verstoesse: rules, offen: check.open.map((i) => i.text) },
    message: rules.length
      ? `Seite aktualisiert. Offen bleibt: ${rules.join(" ")}`
      : "Seite aktualisiert. Sie hält die Vorgaben des MiniCMS ein.",
  });
}
