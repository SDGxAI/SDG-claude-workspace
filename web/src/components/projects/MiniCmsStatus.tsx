"use client";

import { useCallback, useEffect, useState } from "react";
import { miniCmsStatus, type MiniCmsStatus as Status } from "@/lib/actions/minicms";

/**
 * Ampel am Projekt: Hält die Seite die Vorgaben des MiniCMS der D2S ein?
 * Wird nach dem Laden der Seite geprüft (bremst die Anzeige nicht) und nach
 * jeder Änderung neu. Ein Klick zeigt, was noch nicht passt.
 */
export function MiniCmsStatus({ projectId, stamp }: { projectId: string; stamp: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setStatus(await miniCmsStatus(projectId).catch(() => null));
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load, stamp]);

  if (!status) {
    return loading ? <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-500">Mini-CMS wird geprüft …</span> : null;
  }

  const bad = status.rules.length;
  const todo = status.open.length;
  const pill = bad
    ? "bg-red-50 text-red-700 hover:bg-red-100"
    : todo
      ? "bg-amber-50 text-amber-800 hover:bg-amber-100"
      : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100";
  const text = bad
    ? `Mini-CMS: ${bad} ${bad === 1 ? "Verstoß" : "Verstöße"}`
    : todo
      ? `Mini-CMS ✓ · ${todo} offen`
      : "Mini-CMS ✓";

  return (
    <div className="relative">
      <button
        onClick={() => {
          setOpen((o) => !o);
          if (!open) void load();
        }}
        className={`rounded-full px-3 py-1 text-xs font-semibold transition ${pill}`}
        title="Prüfung gegen die Vorgaben des Mini-CMS der D2S"
      >
        {text}
        {loading ? " …" : ""}
      </button>
      {open && (
        <div className="absolute left-0 z-20 mt-2 w-[min(34rem,90vw)] rounded-2xl border border-neutral-200 bg-white p-4 text-sm shadow-xl">
          <div className="flex items-start justify-between gap-3">
            <p className="font-semibold text-neutral-900">
              {bad
                ? "Die Seite verstößt gegen das Mini-CMS"
                : todo
                  ? "Die Seite hält die Vorgaben ein – es ist noch etwas offen"
                  : "Die Seite hält alle Vorgaben des Mini-CMS ein"}
            </p>
            <button onClick={() => setOpen(false)} aria-label="Schließen" className="rounded-lg px-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700">
              ✕
            </button>
          </div>
          {bad > 0 && (
            <>
              <p className="mt-1 text-neutral-500">So kann sie nicht an die D2S gehen. Bitte auf der Seite beheben – der KI-Editor hilft dabei.</p>
              <ul className="mt-3 space-y-1.5 rounded-2xl border border-red-200 bg-red-50/60 p-3 leading-snug text-neutral-800">
                {status.rules.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </>
          )}
          {todo > 0 && (
            <>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">Noch offen vor der Übergabe</p>
              <ul className="mt-2 space-y-1.5 rounded-2xl border border-amber-200 bg-amber-50/60 p-3 leading-snug text-neutral-800">
                {status.open.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-3 text-xs text-neutral-400">
            Ordner im Mini-CMS: {status.name} · geprüft gegen den Stand {status.stand}. Bilder und Übersetzungen prüft der Export.
          </p>
        </div>
      )}
    </div>
  );
}
