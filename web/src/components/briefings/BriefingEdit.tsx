"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updateBriefing } from "@/lib/actions/briefings";

export interface EditableBriefing {
  id: string;
  title: string;
  articleNumber: string | null;
  goLive: string | null;
  productInfo: string;
  important: string | null;
  ownText: string | null;
  wantsAiText: boolean;
  inspirationNote: string | null;
  hasAiText: boolean;
}

const input =
  "mt-1 w-full rounded-xl border border-neutral-200 bg-white px-3.5 py-2.5 text-[15px] text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-sdg-red focus:ring-4 focus:ring-sdg-red/10";
const label = "block text-sm font-medium text-neutral-700";

/** Briefing nachträglich anpassen und ergänzen – z. B. wenn neue Infos kommen. */
export function BriefingEdit({ briefing }: { briefing: EditableBriefing }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState(briefing.title);
  const [articleNumber, setArticleNumber] = useState(briefing.articleNumber ?? "");
  const [goLive, setGoLive] = useState(briefing.goLive ?? "");
  const [productInfo, setProductInfo] = useState(briefing.productInfo);
  const [important, setImportant] = useState(briefing.important ?? "");
  const [ownText, setOwnText] = useState(briefing.ownText ?? "");
  const [inspirationNote, setInspirationNote] = useState(briefing.inspirationNote ?? "");

  async function save() {
    setBusy(true);
    setError("");
    const res = await updateBriefing(briefing.id, { title, articleNumber, goLive, productInfo, important, ownText, inspirationNote }).catch(() => ({
      ok: false as const,
      error: "Speichern fehlgeschlagen. Bitte erneut versuchen.",
    }));
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="w-full rounded-full border border-neutral-200 bg-white px-4 py-2.5 text-sm font-semibold text-neutral-700 shadow-sm transition hover:border-neutral-300 hover:bg-neutral-50"
      >
        ✏️ Briefing anpassen oder ergänzen
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button aria-label="Schließen" onClick={() => !busy && setOpen(false)} className="absolute inset-0 bg-neutral-900/30 backdrop-blur-sm" />
          <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="border-b border-neutral-100 px-6 py-5">
              <h2 className="text-lg font-bold text-neutral-900">Briefing anpassen</h2>
              <p className="mt-0.5 text-sm text-neutral-500">Neue Infos einfach dazuschreiben – Claude baut die Seite aus dem, was hier steht.</p>
            </div>
            <div className="space-y-4 overflow-y-auto px-6 py-5">
              <label className={label}>
                Produkt oder Aktion
                <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} className={input} />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={label}>
                  Artikelnummer
                  <input
                    value={articleNumber}
                    onChange={(e) => setArticleNumber(e.target.value)}
                    maxLength={60}
                    placeholder="für den Kauf-Button"
                    className={input}
                  />
                </label>
                <label className={label}>
                  Wunschtermin
                  <input type="date" value={goLive} onChange={(e) => setGoLive(e.target.value)} className={input} />
                </label>
              </div>
              <label className={label}>
                Produktinfos
                <textarea value={productInfo} onChange={(e) => setProductInfo(e.target.value)} rows={8} maxLength={8000} className={input} />
              </label>
              <label className={label}>
                Was ist der Marke wichtig?
                <textarea value={important} onChange={(e) => setImportant(e.target.value)} rows={2} maxLength={1000} className={input} />
              </label>
              <label className={label}>
                {briefing.wantsAiText ? "Eigener Text der Marke (optional)" : "Text der Marke"}
                <textarea value={ownText} onChange={(e) => setOwnText(e.target.value)} rows={5} maxLength={20000} className={input} />
              </label>
              <label className={label}>
                Was gefällt an den Vorbildern?
                <textarea value={inspirationNote} onChange={(e) => setInspirationNote(e.target.value)} rows={2} maxLength={1000} className={input} />
              </label>
              {briefing.hasAiText && (
                <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  Zu diesem Briefing gibt es schon einen Seitentext. Ändern sich die Produktinfos, den Text danach bitte neu erstellen – sonst baut
                  Claude die Seite mit dem alten Text.
                </p>
              )}
              {error && <p className="rounded-2xl bg-sdg-red-light px-4 py-3 text-sm text-sdg-red-dark">{error}</p>}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-6 py-4">
              <button onClick={() => setOpen(false)} disabled={busy} className="rounded-full px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-100">
                Abbrechen
              </button>
              <button
                onClick={save}
                disabled={busy}
                className="rounded-full bg-sdg-red px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sdg-red-dark disabled:opacity-60"
              >
                {busy ? "Speichert …" : "Speichern"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
