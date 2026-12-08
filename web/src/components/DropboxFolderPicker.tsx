"use client";

import { useCallback, useEffect, useState } from "react";
import { listDropboxFolders } from "@/lib/actions/dropbox";

interface Listing {
  path: string;
  folders: { name: string; path: string }[];
  media: number;
}

/**
 * Ordner in der verbundenen Dropbox durchklicken und einen auswählen.
 * `scope` „base“ bleibt im Startordner, „root“ zeigt die ganze Dropbox.
 */
export function DropboxFolderPicker({
  scope = "base",
  pickLabel,
  busy = false,
  onPick,
}: {
  scope?: "base" | "root";
  pickLabel: string;
  busy?: boolean;
  onPick: (path: string) => void;
}) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const open = useCallback(
    async (path: string) => {
      setLoading(true);
      setError("");
      const res = await listDropboxFolders(path, scope).catch(() => null);
      if (!res || !res.ok) setError(res?.error ?? "Dropbox ist gerade nicht erreichbar. Bitte noch einmal versuchen.");
      else setListing(res.listing);
      setLoading(false);
    },
    [scope],
  );

  useEffect(() => {
    void open("");
  }, [open]);

  const parts = (listing?.path ?? "").split("/").filter(Boolean);
  const crumb = (i: number) => `/${parts.slice(0, i + 1).join("/")}`;
  const top = scope === "root" ? "Ganze Dropbox" : "Startordner";

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white">
      <div className="flex flex-wrap items-center gap-1 border-b border-neutral-100 px-3 py-2 text-sm">
        <button type="button" onClick={() => open("")} className="rounded-lg px-1.5 py-0.5 font-medium text-sdg-red hover:bg-sdg-red-light">
          {top}
        </button>
        {parts.map((p, i) => (
          <span key={crumb(i)} className="flex items-center gap-1">
            <span className="text-neutral-300">/</span>
            {i === parts.length - 1 ? (
              <span className="px-1.5 py-0.5 font-semibold text-neutral-900">{p}</span>
            ) : (
              <button type="button" onClick={() => open(crumb(i))} className="rounded-lg px-1.5 py-0.5 text-sdg-red hover:bg-sdg-red-light">
                {p}
              </button>
            )}
          </span>
        ))}
      </div>

      <div className="max-h-64 overflow-y-auto p-1.5">
        {loading && <p className="px-2 py-3 text-sm text-neutral-500">Ordner werden geladen …</p>}
        {!loading && error && <p className="m-1 rounded-xl bg-sdg-red-light px-3 py-2 text-sm text-sdg-red-dark">{error}</p>}
        {!loading && !error && listing && listing.folders.length === 0 && (
          <p className="px-2 py-3 text-sm text-neutral-500">Hier gibt es keine Unterordner.</p>
        )}
        {!loading &&
          !error &&
          listing?.folders.map((f) => (
            <button
              key={f.path}
              type="button"
              onClick={() => open(f.path)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm text-neutral-800 hover:bg-neutral-50"
            >
              <span aria-hidden>📁</span>
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-neutral-300">›</span>
            </button>
          ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 px-3 py-2.5">
        <p className="text-xs text-neutral-500">
          {listing && !error
            ? listing.media
              ? `${listing.media} ${listing.media === 1 ? "Foto/Video" : "Fotos/Videos"} direkt in diesem Ordner`
              : "Keine Fotos oder Videos direkt in diesem Ordner"
            : ""}
        </p>
        <button
          type="button"
          disabled={busy || loading || !!error || !listing}
          onClick={() => listing && onPick(listing.path)}
          className="rounded-full bg-sdg-red px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sdg-red-dark disabled:opacity-50"
        >
          {pickLabel}
        </button>
      </div>
    </div>
  );
}
