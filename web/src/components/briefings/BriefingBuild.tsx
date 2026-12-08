"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getAiModels } from "@/lib/actions/studio";

interface Result {
  projectId: string;
  name: string;
  blocked: { wish: string; reason: string }[];
  open: string[];
  photos: number;
  videos?: number;
}

function List({ title, items, tone }: { title: string; items: string[]; tone: "red" | "amber" }) {
  if (!items.length) return null;
  const box = tone === "red" ? "border-red-200 bg-red-50/70 text-red-900" : "border-amber-200 bg-amber-50/70 text-amber-900";
  return (
    <div className={`rounded-2xl border p-3 text-sm ${box}`}>
      <p className="font-semibold">{title}</p>
      <ul className="mt-1.5 list-disc space-y-1 pl-4 leading-snug">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * „Mit Claude umsetzen“: Claude baut aus dem Briefing die Landingpage – von
 * Anfang an nach den Vorgaben des MiniCMS. Wünsche, die dort nicht gehen,
 * setzt Claude nicht um und sagt, warum.
 */
export function BriefingBuild({
  briefingId,
  projectId,
  blocker,
  missing,
}: {
  briefingId: string;
  projectId: string | null;
  blocker: string | null;
  missing: string[];
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<"idle" | "running" | "done" | "error">("idle");
  const [status, setStatus] = useState("");
  const [chars, setChars] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [extra, setExtra] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<{ id: string; label: string }[] | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => void (timer.current && clearInterval(timer.current)), []);

  async function loadModels() {
    if (models) return;
    setModels((await getAiModels().catch(() => ({ models: [] }))).models);
  }

  async function run() {
    if (blocker) return;
    if (
      missing.length &&
      !window.confirm(`Im Briefing fehlt noch:\n\n${missing.map((m) => `• ${m}`).join("\n")}\n\nBesser erst das Briefing ergänzen. Trotzdem jetzt bauen?`)
    )
      return;
    if ((projectId || result) && !window.confirm("Aus diesem Briefing gibt es schon eine Seite. Trotzdem eine weitere Seite anlegen?")) return;
    setPhase("running");
    setStatus("Wird vorbereitet …");
    setChars(0);
    setSeconds(0);
    setError("");
    setResult(null);
    timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    const stop = (message: string) => {
      setError(message);
      setPhase("error");
    };
    try {
      const res = await fetch(`/briefings/${briefingId}/umsetzen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ extra, model: model || undefined }),
      });
      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => null);
        return stop(json?.error ?? "Die Umsetzung konnte nicht gestartet werden.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as { t: string; text?: string; chars?: number; error?: string } & Partial<Result>;
          if (event.t === "status") setStatus(event.text ?? "");
          else if (event.t === "progress") setChars(event.chars ?? 0);
          else if (event.t === "error") {
            finished = true;
            stop(event.error ?? "Die Umsetzung ist fehlgeschlagen.");
          } else if (event.t === "done") {
            finished = true;
            setResult(event as Result);
            setPhase("done");
            router.refresh();
          }
        }
      }
      if (!finished) stop("Die Umsetzung hat zu lange gedauert und wurde abgebrochen. Bitte noch einmal versuchen – oder unter „Optionen“ ein schnelleres Modell wählen.");
    } catch {
      stop("Die Verbindung ist abgebrochen. Bitte unter „Projekte“ nachsehen, ob die Seite schon angelegt wurde.");
    } finally {
      if (timer.current) clearInterval(timer.current);
    }
  }

  const page = result?.projectId ?? projectId;

  return (
    <section className="rounded-3xl border border-white bg-white/90 p-6 shadow-sm">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Seite bauen</h2>

      {page && phase !== "running" && (
        <Link
          href={`/projects/${page}`}
          className="mt-3 flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
        >
          <span>{result ? "Seite angelegt ✓" : "Seite zu diesem Briefing"}</span>
          <span>Öffnen →</span>
        </Link>
      )}

      {phase === "running" ? (
        <div className="mt-4 rounded-2xl bg-neutral-50 p-4 text-center">
          <span className="mx-auto block h-8 w-8 animate-spin rounded-full border-4 border-neutral-200 border-t-sdg-red" />
          <p className="mt-3 text-sm font-semibold text-neutral-800">{status}</p>
          <p className="mt-1 text-xs text-neutral-500">
            {seconds} s{chars ? ` · ${chars.toLocaleString("de-DE")} Zeichen geschrieben` : ""} · dauert zwei bis vier Minuten
          </p>
          <p className="mt-2 text-xs text-neutral-400">Bitte das Fenster offen lassen.</p>
        </div>
      ) : (
        <>
          {blocker && <p className="mt-3 rounded-2xl border border-red-200 bg-red-50/70 px-4 py-3 text-sm leading-snug text-red-900">{blocker}</p>}
          {!blocker && missing.length > 0 && (
            <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm leading-snug text-amber-900">
              <p className="font-semibold">Fehlt noch im Briefing</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          )}
          <button
            onClick={run}
            disabled={!!blocker}
            className="mt-3 w-full rounded-full bg-sdg-red px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sdg-red-dark disabled:cursor-not-allowed disabled:opacity-40"
          >
            ✨ Mit Claude umsetzen
          </button>
          <p className="mt-2 text-xs text-neutral-500">
            Claude baut aus diesem Briefing die Seite – genau nach den Vorgaben des Mini-CMS der D2S. Was dort nicht geht, wird nicht gebaut,
            und du erfährst warum.
          </p>
          <details className="mt-3 text-sm" onToggle={(e) => (e.currentTarget.open ? void loadModels() : undefined)}>
            <summary className="cursor-pointer text-xs font-medium text-neutral-500 hover:text-neutral-800">Optionen</summary>
            <label className="mt-3 block text-xs font-medium text-neutral-600">
              Zusätzliche Wünsche für diese Umsetzung
              <textarea
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                rows={3}
                maxLength={4000}
                placeholder="z. B. große Bildbühne oben, drei Vorteile als Kacheln, FAQ am Ende"
                className="mt-1 w-full rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-sdg-red focus:ring-4 focus:ring-sdg-red/10"
              />
            </label>
            <label className="mt-3 block text-xs font-medium text-neutral-600">
              KI-Modell
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-sdg-red"
              >
                <option value="">Automatisch (gründlichstes Modell)</option>
                {(models ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </details>
        </>
      )}

      {phase === "error" && <p className="mt-3 rounded-2xl bg-sdg-red-light px-4 py-3 text-sm text-sdg-red-dark">{error}</p>}

      {result && phase === "done" && (
        <div className="mt-4 space-y-3">
          {!result.blocked.length && (
            <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              Die Seite hält alle Vorgaben des Mini-CMS ein{result.photos ? ` und nutzt ${result.photos} Fotos${result.videos ? ` und ${result.videos} ${result.videos === 1 ? "Video" : "Videos"}` : ""} aus dem Briefing` : ""}.
            </p>
          )}
          <List
            title="Nicht umgesetzt – im Mini-CMS nicht möglich"
            tone="red"
            items={result.blocked.map((b) => (b.wish ? `„${b.wish}“: ${b.reason}` : b.reason))}
          />
          <List title="Noch offen, bevor die Seite an die D2S geht" tone="amber" items={result.open} />
        </div>
      )}
    </section>
  );
}
