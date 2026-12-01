import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import sharp from "sharp";
import type Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentProfile } from "@/lib/auth";
import { askClaudeLong } from "@/lib/ai/claude";
import { createProject } from "@/lib/actions/projects";
import { aiTextToPlain } from "@/lib/briefing";
import { buildSystem, buildTask, parseAnswer, repairTask, type BuildAnswer } from "@/lib/minicms/author";
import { checkPage, type PageCheck } from "@/lib/minicms/lint";
import { storeForBrand } from "@/lib/minicms/rules";
import type { BriefingFile } from "@/types/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Eine ganze Seite zu schreiben dauert ein paar Minuten.
export const maxDuration = 300;

const MAX_IMAGES = 12;
const MAX_VIDEOS = 3;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
/** Solange noch so viel Zeit bleibt, behebt Claude Regelverstöße in einem weiteren Durchgang. */
const REPAIR_UNTIL_MS = 150_000;
const MAX_REPAIRS = 2;
const DEADLINE_MS = 285_000;

type Admin = ReturnType<typeof createAdminClient>;

interface Photo {
  name: string;
  url: string;
  data: string;
}

/**
 * Fotos des Briefings für die Seite bereitstellen: web-taugliche Fassung in
 * den Bilder-Speicher (öffentliche Adresse für die Seite) und eine kleine
 * Fassung, die Claude ansehen kann. Ein Foto, das sich nicht lesen lässt,
 * fällt einfach weg.
 */
async function preparePhotos(admin: Admin, briefingId: string, files: BriefingFile[]): Promise<Photo[]> {
  const images = files.filter((f) => f.type.startsWith("image/") && f.size <= MAX_IMAGE_BYTES).slice(0, MAX_IMAGES);
  const done = await Promise.all(
    images.map(async (f, i): Promise<Photo | null> => {
      try {
        const { data } = await admin.storage.from("briefings").download(f.path);
        if (!data) return null;
        const input = Buffer.from(await data.arrayBuffer());
        const meta = await sharp(input).metadata();
        const web = sharp(input).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true });
        const alpha = !!meta.hasAlpha;
        const bytes = alpha ? await web.png({ compressionLevel: 9 }).toBuffer() : await web.jpeg({ quality: 84, mozjpeg: true }).toBuffer();
        const base = f.name.replace(/\.[a-z0-9]+$/i, "").normalize("NFKD").replace(/[^\w-]+/g, "_").slice(0, 40) || "foto";
        const path = `briefing-${briefingId}/${i + 1}-${base}.${alpha ? "png" : "jpg"}`;
        const bucket = admin.storage.from("ki-assets");
        const { error } = await bucket.upload(path, bytes, { contentType: alpha ? "image/png" : "image/jpeg", upsert: true });
        if (error) return null;
        const view = await sharp(input)
          .rotate()
          .resize({ width: 1100, height: 1100, fit: "inside", withoutEnlargement: true })
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: 70 })
          .toBuffer();
        return { name: f.name, url: bucket.getPublicUrl(path).data.publicUrl, data: view.toString("base64") };
      } catch {
        return null;
      }
    }),
  );
  return done.filter((p): p is Photo => !!p);
}

/**
 * Videos des Briefings für die Seite bereitstellen. Das MiniCMS spielt nur
 * MP4 ab – andere Formate bleiben im Briefing und werden als offen gemeldet.
 */
async function prepareVideos(admin: Admin, briefingId: string, files: BriefingFile[]): Promise<{ name: string; url: string }[]> {
  const videos = files.filter((f) => f.type === "video/mp4" || (f.type.startsWith("video/") && /\.mp4$/i.test(f.name))).slice(0, MAX_VIDEOS);
  const done = await Promise.all(
    videos.map(async (f, i) => {
      try {
        const { data } = await admin.storage.from("briefings").download(f.path);
        if (!data) return null;
        const base = f.name.replace(/\.[a-z0-9]+$/i, "").normalize("NFKD").replace(/[^\w-]+/g, "_").slice(0, 40) || "video";
        const path = `briefing-${briefingId}/video-${i + 1}-${base}.mp4`;
        const bucket = admin.storage.from("ki-assets");
        const { error } = await bucket.upload(path, Buffer.from(await data.arrayBuffer()), { contentType: "video/mp4", upsert: true });
        return error ? null : { name: f.name, url: bucket.getPublicUrl(path).data.publicUrl };
      } catch {
        return null;
      }
    }),
  );
  return done.filter((v): v is { name: string; url: string } => !!v);
}

/**
 * „Mit Claude umsetzen“: baut aus einem Briefing die Landingpage – von Anfang
 * an nach den Vorgaben des MiniCMS – und legt sie als Projekt an. Die Antwort
 * ist ein Strom aus JSON-Zeilen (Fortschritt, am Ende das Ergebnis).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getCurrentProfile();
  if (!me?.is_admin) return Response.json({ error: "Nur Admins können ein Briefing umsetzen." }, { status: 403 });

  const body = (await request.json().catch(() => ({}))) as { extra?: unknown; model?: unknown };
  const extra = typeof body.extra === "string" ? body.extra.slice(0, 4000) : "";
  const model = typeof body.model === "string" && /^claude[\w.-]*$/.test(body.model) ? body.model : undefined;

  const { data: b } = await (await createClient()).from("briefings").select("*").eq("id", id).maybeSingle();
  if (!b) return Response.json({ error: "Briefing nicht gefunden." }, { status: 404 });
  if (!storeForBrand(b.brand)) {
    return Response.json(
      { error: `Für die Marke ${b.brand} gibt es im Mini-CMS keinen Store – eine Seite dafür ließe sich nicht an die D2S übergeben. Das lässt sich nur mit der D2S klären.` },
      { status: 422 },
    );
  }

  const started = Date.now();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          /* Verbindung ist zu – die Arbeit läuft trotzdem zu Ende. */
        }
      };
      const fail = (error: string) => {
        send({ t: "error", error });
        controller.close();
      };

      try {
        const admin = createAdminClient();
        const files = (b.files ?? []) as BriefingFile[];
        if (files.length) send({ t: "status", text: "Fotos und Videos werden vorbereitet …" });
        const [photos, videos] = await Promise.all([preparePhotos(admin, b.id, files), prepareVideos(admin, b.id, files)]);
        const used = new Set(videos.map((v) => v.name));
        const unusedVideos = files.filter((f) => f.type.startsWith("video/") && !used.has(f.name));

        const task = buildTask(
          {
            brand: b.brand,
            title: b.title,
            articleNumber: b.article_number,
            productInfo: b.product_info,
            important: b.important,
            text: b.ai_text ? aiTextToPlain(b.ai_text) : b.own_text,
            inspirationUrls: b.inspiration_urls ?? [],
            inspirationNote: b.inspiration_note,
          },
          { extra, imageCount: photos.length, videoCount: videos.length },
        );
        const content: Anthropic.Beta.BetaContentBlockParam[] = [{ type: "text", text: task }];
        photos.forEach((p, i) => {
          content.push({ type: "text", text: `Foto ${i + 1} („${p.name}“) – Adresse: ${p.url}` });
          content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: p.data } });
        });
        videos.forEach((v, i) => content.push({ type: "text", text: `Video ${i + 1} („${v.name}“, MP4) – Adresse: ${v.url}` }));

        let lastSent = 0;
        const progress = (chars: number) => {
          if (chars - lastSent < 1500) return;
          lastSent = chars;
          send({ t: "progress", chars });
        };
        const write = async (input: typeof content | string, status: string): Promise<BuildAnswer | string> => {
          send({ t: "status", text: status });
          lastSent = 0;
          const res = await askClaudeLong({
            system: buildSystem(),
            content: input,
            maxTokens: 32000,
            model,
            effort: "medium",
            timeoutMs: Math.max(30_000, DEADLINE_MS - (Date.now() - started)),
            onText: progress,
          });
          if (!res.ok) return res.error;
          if (res.truncated) return "Die Seite ist zu lang geworden und wurde abgeschnitten. Bitte das Briefing kürzen oder die Seite in Abschnitten aufbauen.";
          return parseAnswer(res.text) ?? "Claude hat keine vollständige Seite geliefert. Bitte erneut versuchen.";
        };

        const first = await write(content, "Claude schreibt die Seite …");
        if (typeof first === "string") return fail(first);
        let answer = first;
        let check: PageCheck = checkPage(answer.html, b.title, b.brand);

        // Regelverstöße behebt Claude selbst, solange die Zeit reicht.
        for (let round = 0; round < MAX_REPAIRS && check.rules.length && Date.now() - started < REPAIR_UNTIL_MS; round++) {
          const next = await write(repairTask(answer.html, check.rules), "Die Seite wird an die Mini-CMS-Regeln angepasst …");
          if (typeof next === "string") break;
          const recheck = checkPage(next.html, b.title, b.brand);
          if (recheck.rules.length <= check.rules.length) {
            answer = { html: next.html, blocked: [...answer.blocked, ...next.blocked], open: next.open.length ? next.open : answer.open };
            check = recheck;
          }
        }
        // Eine Seite, die gegen das MiniCMS verstößt, wird gar nicht erst angelegt.
        if (check.rules.length) {
          return fail(
            `Die Seite wurde nicht angelegt, weil sie noch gegen das Mini-CMS verstößt: ${check.rules.map((i) => i.text).join(" ")} Bitte noch einmal „Mit Claude umsetzen“ klicken; steht der Grund im Briefing oder in den Zusatzwünschen, ihn dort entfernen.`,
          );
        }

        send({ t: "status", text: "Die Seite wird angelegt …" });
        const created = await createProject({ title: b.title, brand: b.brand, html: answer.html, filename: "claude-briefing.html" });
        if (!created.ok) return fail(created.error);

        // Briefing als „In Arbeit“ markieren und (falls die Spalte da ist) mit der Seite verknüpfen.
        const stamp = { status: "in_arbeit" as const, updated_at: new Date().toISOString() };
        const linked = await admin.from("briefings").update({ ...stamp, project_id: created.projectId }).eq("id", b.id);
        if (linked.error) await admin.from("briefings").update(stamp).eq("id", b.id);
        revalidatePath("/briefings");
        revalidatePath(`/briefings/${b.id}`);

        const seen = new Set<string>();
        send({
          t: "done",
          projectId: created.projectId,
          name: check.name,
          blocked: answer.blocked.filter((x) => !seen.has(x.reason) && seen.add(x.reason)),
          open: [
            ...new Set([
              ...check.open.map((i) => i.text),
              ...answer.open,
              ...unusedVideos.map((f) =>
                /\.mp4$/i.test(f.name) || f.type === "video/mp4"
                  ? `Video „${f.name}“ ist nicht auf der Seite (höchstens ${MAX_VIDEOS} Videos je Seite).`
                  : `Video „${f.name}“ ist nicht auf der Seite: Das Mini-CMS spielt nur MP4 ab – bitte als MP4 ins Briefing legen.`,
              ),
            ]),
          ],
          photos: photos.length,
          videos: videos.length,
        });
        controller.close();
      } catch (err) {
        fail(`Die Umsetzung ist fehlgeschlagen (${(err as Error).message}).`);
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
  });
}
