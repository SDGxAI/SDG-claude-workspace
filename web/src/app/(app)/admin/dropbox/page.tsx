import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth";
import { PageContainer } from "@/components/PageContainer";
import { dropboxApp, dropboxRedirectUri, loadDropboxConnection } from "@/lib/dropboxApi";
import { DropboxSettings } from "./DropboxSettings";

export const dynamic = "force-dynamic";

const card = "rounded-3xl border border-white bg-white/80 p-6 shadow-sm";
const code = "rounded-lg bg-neutral-100 px-1.5 py-0.5 font-mono text-[13px] text-neutral-800";

/** Verwaltung → Dropbox: SDG Sites einmal mit Dropbox verbinden und den Startordner festlegen. */
export default async function DropboxPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const me = await getCurrentProfile();
  if (!me?.is_admin) redirect("/projects");
  const { ok, error } = await searchParams;

  const app = dropboxApp();
  const conn = app ? await loadDropboxConnection() : null;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? ""}`;
  const redirectUri = dropboxRedirectUri(origin);

  return (
    <PageContainer>
      <div className="mx-auto max-w-3xl space-y-5">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-neutral-900">Dropbox</h1>
          <p className="mt-1 text-neutral-600">
            Ist SDG Sites mit Dropbox verbunden, holt ihr Fotos und Videos im Briefing direkt aus einem Ordner – ohne Link.
          </p>
        </div>

        {ok && <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">✓ SDG Sites ist jetzt mit Dropbox verbunden.</p>}
        {error && <p className="rounded-2xl bg-sdg-red-light px-4 py-3 text-sm text-sdg-red-dark">{error}</p>}

        {!app && (
          <div className={card}>
            <h2 className="text-lg font-bold text-neutral-900">Einmalige Einrichtung</h2>
            <p className="mt-1 text-sm text-neutral-600">Das macht jemand mit Zugang zu Dropbox und zu Vercel. Es dauert etwa zehn Minuten.</p>
            <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-neutral-800">
              <li>
                Auf <span className={code}>dropbox.com/developers/apps</span> eine App anlegen: „Scoped access“, „Full Dropbox“, Name z. B. „SDG Sites“.
              </li>
              <li>
                Im Reiter „Permissions“ anhaken und speichern: <span className={code}>account_info.read</span>,{" "}
                <span className={code}>files.metadata.read</span>, <span className={code}>files.content.read</span>.
              </li>
              <li>
                Im Reiter „Settings“ unter „Redirect URIs“ eintragen: <span className={`${code} break-all`}>{redirectUri}</span>
              </li>
              <li>
                „App key“ und „App secret“ in Vercel als Umgebungsvariablen <span className={code}>DROPBOX_APP_KEY</span> und{" "}
                <span className={code}>DROPBOX_APP_SECRET</span> eintragen und neu deployen.
              </li>
              <li>Danach erscheint hier der Knopf „Mit Dropbox verbinden“.</li>
            </ol>
            <p className="mt-4 text-sm text-neutral-500">
              Bis dahin funktioniert im Briefing der Weg über einen geteilten Dropbox-Link.
            </p>
          </div>
        )}

        {app && !conn && (
          <div className={card}>
            <h2 className="text-lg font-bold text-neutral-900">Noch nicht verbunden</h2>
            <p className="mt-1 text-sm text-neutral-600">
              Melde dich mit dem Dropbox-Konto an, das eure Landingpage-Ordner sieht. SDG Sites liest nur – es ändert und löscht nichts in Dropbox.
            </p>
            <a href="/api/dropbox/auth" className="mt-4 inline-block rounded-full bg-sdg-red px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-sdg-red-dark">
              Mit Dropbox verbinden
            </a>
            <p className="mt-3 text-xs text-neutral-500">
              In der Dropbox-App muss diese Adresse als „Redirect URI“ stehen: <span className="break-all font-mono">{redirectUri}</span>
            </p>
          </div>
        )}

        {app && conn && (
          <div className={card}>
            <h2 className="text-lg font-bold text-neutral-900">Verbunden</h2>
            <p className="mt-1 text-sm text-neutral-600">
              Konto: <strong className="text-neutral-900">{conn.account || conn.email}</strong>
              {conn.account && conn.email ? ` (${conn.email})` : ""}
              {conn.connectedAt ? ` · seit ${new Date(conn.connectedAt).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })}` : ""}
            </p>
            <div className="mt-5">
              <DropboxSettings base={conn.base} />
            </div>
          </div>
        )}
      </div>
    </PageContainer>
  );
}
