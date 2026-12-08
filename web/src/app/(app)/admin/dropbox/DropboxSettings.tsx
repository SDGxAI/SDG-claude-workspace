"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DropboxFolderPicker } from "@/components/DropboxFolderPicker";
import { disconnectDropbox, setDropboxBase } from "@/lib/actions/dropbox";

/** Startordner festlegen und Verbindung trennen. */
export function DropboxSettings({ base }: { base: string }) {
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function pick(path: string) {
    setError("");
    start(async () => {
      const res = await setDropboxBase(path);
      if (!res.ok) return setError(res.error);
      setChoosing(false);
      router.refresh();
    });
  }

  function disconnect() {
    if (!window.confirm("Verbindung zu Dropbox wirklich trennen? Bereits geholte Dateien bleiben in den Briefings.")) return;
    start(async () => {
      await disconnectDropbox();
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-neutral-900">Startordner</p>
        <p className="mt-1 text-sm text-neutral-600">
          Nur in diesem Ordner und seinen Unterordnern kann SDG Sites Fotos und Videos holen. Am besten der Ordner, in dem eure
          Landingpage-Inhalte liegen.
        </p>
        <p className="mt-2 rounded-xl bg-neutral-50 px-3 py-2 font-mono text-sm text-neutral-800">{base || "Ganze Dropbox (kein Startordner festgelegt)"}</p>
      </div>
      {choosing ? (
        <div className="space-y-2">
          <DropboxFolderPicker scope="root" pickLabel="Diesen Ordner als Startordner nehmen" busy={pending} onPick={pick} />
          <button type="button" onClick={() => setChoosing(false)} className="text-sm text-neutral-500 hover:text-neutral-800">
            Abbrechen
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setChoosing(true)}
            className="rounded-full border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold text-neutral-700 shadow-sm hover:bg-neutral-50"
          >
            Startordner {base ? "ändern" : "festlegen"}
          </button>
          <a href="/api/dropbox/auth" className="rounded-full border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold text-neutral-700 shadow-sm hover:bg-neutral-50">
            Mit anderem Konto verbinden
          </a>
          <button type="button" onClick={disconnect} disabled={pending} className="rounded-full px-4 py-2 text-sm font-semibold text-sdg-red hover:bg-sdg-red-light disabled:opacity-50">
            Verbindung trennen
          </button>
        </div>
      )}
      {error && <p className="rounded-xl bg-sdg-red-light px-3 py-2 text-sm text-sdg-red-dark">{error}</p>}
    </div>
  );
}
