"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DropboxFolderPicker } from "@/components/DropboxFolderPicker";
import type { BriefingFile } from "@/types/database";

/**
 * Fotos und Videos aus Dropbox holen – im neuen Briefing (dann meldet
 * `onFiles` die Dateien ans Formular) oder in einem bestehenden
 * (`briefingId`). Mit `folders` (Admins, SDG Sites ist mit Dropbox verbunden)
 * lässt sich der Ordner direkt auswählen; sonst reicht ein geteilter Link.
 */
export function BriefingDropbox({
  briefingId,
  have,
  onFiles,
  folders = false,
}: {
  briefingId?: string;
  /** Ordner direkt in der verbundenen Dropbox auswählen (nur Admins). */
  folders?: boolean;
  /** Namen der Dateien, die das Formular schon hat (damit nichts doppelt kommt). */
  have?: string[];
  onFiles?: (files: BriefingFile[]) => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"folder" | "link">(folders ? "folder" : "link");
  // Die Ordnerliste wird erst geladen, wenn jemand sie öffnet.
  const [browsing, setBrowsing] = useState(false);
  const [link, setLink] = useState("");
  const [noKids, setNoKids] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ count: number; skipped: string[] } | null>(null);

  async function run(folder?: string) {
    if (busy) return;
    setError("");
    setResult(null);
    if (folder === undefined && !link.trim()) return setError("Bitte den Dropbox-Link einfügen.");
    if (!noKids) return setError("Bitte bestätige zuerst, dass keine Aufnahmen mit Kindern dabei sind.");
    setBusy(true);
    try {
      const res = await fetch("/briefings/dropbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(folder === undefined ? { link, briefingId, noKids, have } : { folder, briefingId, noKids, have }),
      });
      const json = (await res.json().catch(() => null)) as { files?: BriefingFile[]; skipped?: string[]; error?: string } | null;
      if (!res.ok || !json?.files) return setError(json?.error ?? "Der Abruf aus Dropbox ist fehlgeschlagen. Bitte noch einmal versuchen.");
      setResult({ count: json.files.length, skipped: json.skipped ?? [] });
      onFiles?.(json.files);
      if (json.files.length && folder === undefined) setLink("");
      if (briefingId) router.refresh();
    } catch {
      setError("Die Verbindung ist abgebrochen. Bitte noch einmal versuchen.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4">
      <p className="font-semibold text-sky-950">📦 Aus Dropbox holen</p>
      {folders && (
        <div className="mt-3 inline-flex rounded-full bg-white p-1 text-sm shadow-sm">
          {(["folder", "link"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-full px-3.5 py-1.5 font-medium transition ${mode === m ? "bg-sdg-red text-white" : "text-neutral-600 hover:text-neutral-900"}`}
            >
              {m === "folder" ? "Ordner wählen" : "Link einfügen"}
            </button>
          ))}
        </div>
      )}
      <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm text-sky-950">
        <input type="checkbox" checked={noKids} onChange={(e) => setNoKids(e.target.checked)} className="mt-0.5 h-4 w-4 accent-sdg-red" />
        <span>
          Ich bestätige: In dem Dropbox-Ordner sind <strong>keine Fotos oder Videos mit Kindern</strong>.
        </span>
      </label>
      {mode === "folder" ? (
        <div className="mt-3">
          <p className="mb-2 text-sm text-sky-950/80">
            Ordner anklicken, bis du im richtigen bist. Alle Fotos und Videos darin – auch aus Unterordnern – kommen ins Briefing.
          </p>
          {browsing ? (
            <DropboxFolderPicker pickLabel={busy ? "Wird geholt …" : "Aus diesem Ordner holen"} busy={busy} onPick={(path) => void run(path)} />
          ) : (
            <button
              type="button"
              onClick={() => setBrowsing(true)}
              className="rounded-full bg-sdg-red px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sdg-red-dark"
            >
              Dropbox-Ordner öffnen
            </button>
          )}
        </div>
      ) : (
        <>
        <p className="mt-3 text-sm text-sky-950/80">
          In Dropbox beim Ordner (oder einer Datei) auf „Teilen“ → „Link kopieren“ gehen und den Link hier einfügen. Alle Fotos und Videos
          daraus kommen ins Briefing.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              void run();
            }}
            placeholder="https://www.dropbox.com/scl/fo/…"
            disabled={busy}
            className="w-full rounded-xl border border-sky-200 bg-white px-3.5 py-2.5 text-[15px] text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-sdg-red focus:ring-4 focus:ring-sdg-red/10"
          />
          <button
            type="button"
            onClick={() => run()}
            disabled={busy}
            className="shrink-0 rounded-full bg-sdg-red px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sdg-red-dark disabled:opacity-50"
          >
            {busy ? "Wird geholt …" : "Holen"}
          </button>
        </div>
        </>
      )}
      {busy && <p className="mt-3 text-xs text-sky-950/70">Das kann bei vielen oder großen Dateien ein bis zwei Minuten dauern. Bitte das Fenster offen lassen.</p>}
      {error && <p className="mt-3 rounded-xl bg-sdg-red-light px-3 py-2 text-sm text-sdg-red-dark">{error}</p>}
      {result && (
        <div className="mt-3 rounded-xl bg-white px-3 py-2 text-sm text-neutral-800">
          <p className="font-medium">
            {result.count ? `✓ ${result.count} ${result.count === 1 ? "Datei" : "Dateien"} aus Dropbox geholt.` : "Es wurde nichts Neues geholt."}
          </p>
          {result.skipped.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-neutral-600">
              {result.skipped.map((s) => (
                <li key={s}>Nicht übernommen – {s}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
