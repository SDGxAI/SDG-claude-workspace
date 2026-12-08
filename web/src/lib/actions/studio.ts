"use server";

import { revalidatePath } from "next/cache";
import { getProjectAccess } from "@/lib/access";
import { getCurrentProfile as getCurrentProfileSafe } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { askClaude, defaultModel, listModels, parseJson } from "@/lib/ai/claude";
import {
  aiView,
  appendCss,
  applyPatches,
  cleanHtml,
  load,
  pageCss,
  pickFragment,
  replaceFragment,
  type Patch,
} from "@/lib/page/html";
import { loadPage, savePage } from "@/lib/page/store";
import { lookAtImages, ownImageUrls, type SeenImage } from "@/lib/page/look";
import { checkPage, newRuleBreaks } from "@/lib/minicms/lint";
import { editorRules } from "@/lib/minicms/rules";
import type { CommentAnchor } from "@/types/database";
import type { StudioAsset } from "@/lib/actions/studioDropbox";

/**
 * Bearbeiten direkt auf der Projektseite: Änderungen von Hand (Text, Bild,
 * Ecken) und per KI. Alles setzt an den Kennungen der Elemente an, deshalb
 * wird immer nur die betroffene Stelle angefasst – nie die ganze Seite.
 */

type Fail = { ok: false; error: string };
const NO_ACCESS: Fail = { ok: false, error: "Keine Berechtigung zum Bearbeiten dieser Seite." };
const NO_PAGE: Fail = { ok: false, error: "Seite nicht gefunden." };

/** Änderungen von Hand speichern. */
export async function patchPage(
  projectId: string,
  patches: Patch[],
): Promise<{ ok: true } | Fail> {
  const access = await getProjectAccess(projectId);
  if (!access?.canEdit) return NO_ACCESS;
  if (!Array.isArray(patches) || patches.length === 0 || patches.length > 50) {
    return { ok: false, error: "Ungültige Änderung." };
  }
  const page = await loadPage(projectId);
  if (!page) return NO_PAGE;
  const $ = load(page.html);
  const missing = applyPatches($, patches);
  if (missing.length === patches.length) {
    return { ok: false, error: "Diese Stelle gibt es nicht mehr – bitte die Seite neu laden." };
  }
  const saved = await savePage(page.id, $.html(), "auto", access.userId);
  return saved.ok ? { ok: true } : saved;
}

export interface AiEdit {
  sid: string;
  /** Neues HTML des Elements (leer = entfernt). */
  html: string;
}

export type AiEditResult =
  | { ok: true; edits: AiEdit[]; css: string; summary: string; versionNo: number | null }
  | Fail;

const SYSTEM = `You edit one SIMBA-DICKIE-GROUP marketing landing page.
You get an INSTRUCTION (usually German), the page CSS (read-only context) and an HTML EXCERPT. Every element in the excerpt carries a data-sid attribute.

Answer with JSON: {"edits":[{"sid":"…","html":"…"}],"css":"…","summary":"…","needs_whole_page":false,"needs_images":false,"blocked":""}

${editorRules()}

Rules:
- Each edit replaces the element with that data-sid – its complete outer HTML – by "html". Pick the SMALLEST element that covers the change. Never return a large container when only a small part changes.
- Keep the data-sid attributes of every element you keep. Do not invent data-sid values for new elements.
- Insert: replace a neighbouring element by itself plus the new HTML. Delete: "html": "".
- Match the page's existing classes, structure and tone. Put new or overriding style rules into "css" (it is appended to the page stylesheet, so it wins over older rules); use inline styles only for one-off tweaks.
- Change nothing the instruction does not ask for. Keep tokens like __ASSET_0__ unchanged. No <script>.
- Never invent image URLs and never add photos of people. If a new image is needed, add a neutral placeholder block and say so in the summary – the team replaces it by hand. The only exception are FILES FROM DROPBOX (next rule).
- FILES FROM DROPBOX: If the instruction ends with a list "FILES FROM DROPBOX", the team supplied these files for this page; you can look at the images. Use exactly the given URLs and no others. Images: <img> with a short German alt text that describes what you see, width and height from the given size, loading="lazy". Videos: <video controls playsinline preload="metadata"> with one of the supplied images as poster, never autoplay with sound. Put them where the instruction says; without a place, replace placeholder blocks or placeholder images whose surrounding text fits the picture. Do not use a file twice and do not force a file in that does not fit – name unused files in the summary. If a supplied image shows a child, do NOT use it and say so in the summary.
- "summary": one short German sentence saying what you changed.
- If the instruction concerns parts of the page that are not in the excerpt, return no edits and set "needs_whole_page": true.
- IMAGES: You only see pictures when they are attached after the excerpt. If the instruction can only be done by looking at the pictures on the page (colours of the product, what a picture shows, texts that must match a picture) and none are attached, return no edits and set "needs_images": true – never answer that you cannot see images.
- When pictures are attached, each comes with its colours measured from the pixels. For "the product's colours" pick the measured HEX values that belong to the product you see (not the background or shadows) and use exactly these values – do not estimate. Name the HEX values you used in the summary. Pantone names cannot be read from a photo: if Pantone is asked for, use the measured HEX values and say that exact Pantone numbers have to come from the brand's style guide.
- If the instruction is unclear or nothing has to change, return no edits and explain why in "summary" (German).
- "blocked": empty string unless a MiniCMS rule forbids what the instruction asks for (see above).`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["edits", "css", "summary", "needs_whole_page", "needs_images", "blocked"],
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sid", "html"],
        properties: { sid: { type: "string" }, html: { type: "string" } },
      },
    },
    css: { type: "string" },
    summary: { type: "string" },
    needs_whole_page: { type: "boolean" },
    needs_images: { type: "boolean" },
    blocked: { type: "string" },
  },
};

interface AiAnswer {
  edits?: { sid?: unknown; html?: unknown }[];
  css?: unknown;
  summary?: unknown;
  needs_whole_page?: unknown;
  needs_images?: unknown;
  blocked?: unknown;
}

const MAX_PAGE_CHARS = 300_000;

/**
 * Änderung per KI: entweder ein Kommentar („Umsetzen“) oder eine freie
 * Anweisung, optional an einer gewählten Stelle. Die KI sieht nur den
 * Abschnitt rund um die Stelle und liefert die geänderten Elemente zurück –
 * das geht in Sekunden. Betrifft die Anweisung mehr, wird automatisch mit der
 * ganzen Seite wiederholt.
 */
export async function aiEdit(input: {
  projectId: string;
  commentId?: string;
  instruction?: string;
  sid?: string | null;
  model?: string;
  /** Dateien, die gerade aus Dropbox geholt wurden (siehe studioDropbox.ts). */
  assets?: StudioAsset[];
}): Promise<AiEditResult> {
  const access = await getProjectAccess(input.projectId);
  if (!access?.canEdit) return NO_ACCESS;
  const page = await loadPage(input.projectId);
  if (!page) return NO_PAGE;

  let instruction = (input.instruction ?? "").trim();
  let title = instruction;
  let sid = input.sid ?? null;
  if (input.commentId) {
    const admin = createAdminClient();
    const { data: rows } = await admin
      .from("comments")
      .select("*")
      .eq("page_id", page.id)
      .or(`id.eq.${input.commentId},parent_id.eq.${input.commentId}`)
      .order("created_at");
    const main = (rows ?? []).find((c) => c.id === input.commentId);
    if (!main) return { ok: false, error: "Kommentar nicht gefunden." };
    title = main.body;
    const replies = (rows ?? []).filter((c) => c.parent_id).map((c) => `- ${c.body}`);
    instruction =
      `Feedback zur Seite, bitte umsetzen:\n${main.body}` +
      (replies.length ? `\n\nAntworten dazu (neuere gelten):\n${replies.join("\n")}` : "") +
      (instruction ? `\n\nZusatz: ${instruction}` : "");
    sid = main.anchor?.sid ?? null;
  }
  if (!instruction) return { ok: false, error: "Bitte beschreiben, was geändert werden soll." };

  // Dateien aus Dropbox: nur Adressen aus dem Bilder-Speicher dieser Seite.
  const own = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ki-assets/${input.projectId}/dropbox/`;
  const assets = (Array.isArray(input.assets) ? input.assets : [])
    .filter((a) => a && typeof a.url === "string" && a.url.startsWith(own) && !/[\s"'<>]/.test(a.url))
    .slice(0, 16);
  if (assets.length) {
    instruction +=
      "\n\nFILES FROM DROPBOX:\n" +
      assets
        .map((a, i) => {
          const name = String(a.name ?? "").replace(/\s+/g, " ").slice(0, 120);
          const size = a.width && a.height ? `, ${Number(a.width)}×${Number(a.height)} px` : "";
          return `${i + 1}. ${a.kind === "video" ? "Video (MP4)" : "Image"} „${name}“${size} – URL: ${a.url}`;
        })
        .join("\n");
  }
  // Fragt die Anweisung nach Farben oder kommen Dateien aus Dropbox, sieht sich
  // die KI die Bilder gleich an – sonst erst, wenn sie selbst darum bittet.
  let look = assets.length > 0 || /farb|colou?r|pantone|\bhex\b/i.test(instruction);
  const model = /^claude[\w.-]*$/.test(input.model ?? "") ? input.model : undefined;

  const $ = load(page.html);
  const css = pageCss($);

  // Bilder zum Ansehen: zuerst die aus Dropbox, dann die aus dem Ausschnitt,
  // dann die übrigen der Seite (höchstens 8, nur aus dem eigenen Speicher).
  const seen = new Map<string, Promise<SeenImage[]>>();
  const pictures = (excerpt: string) => {
    const labels = Object.fromEntries(assets.map((a, i) => [a.url, `File ${i + 1} from Dropbox („${String(a.name ?? "").slice(0, 120)}“)`]));
    const urls = ownImageUrls([assets.filter((a) => a.kind === "image").map((a) => a.url).join(" "), excerpt, $("body").html() ?? "", css]);
    const key = urls.join(" ");
    if (!seen.has(key)) seen.set(key, lookAtImages(urls, labels));
    return seen.get(key)!;
  };

  const ask = async (scopeSid: string | null, withImages: boolean) => {
    const frag = scopeSid ? pickFragment($, scopeSid) : null;
    const view = aiView(frag ? frag.html : ($("body").html() ?? ""));
    const images = withImages ? await pictures(view.html) : [];
    if (view.html.length > MAX_PAGE_CHARS) {
      return {
        ok: false as const,
        error:
          "Die Seite ist für eine Änderung am Stück zu groß. Bitte die Stelle auf der Seite wählen (🎯) oder einen Kommentar an der Stelle umsetzen.",
      };
    }
    const res = await askClaude({
      system: SYSTEM,
      user:
        `INSTRUCTION:\n${instruction}\n` +
        (frag && scopeSid ? `(It refers to the element with data-sid="${scopeSid}".)\n` : "") +
        `\nPAGE CSS (read-only):\n${css}\n\n` +
        `HTML EXCERPT${frag ? "" : " (whole page body)"}:\n${view.html}` +
        (withImages
          ? images.length
            ? `\n\nATTACHED PICTURES (${images.length}) follow.`
            : "\n\n(No pictures could be attached: the page has no photos in the Sites image storage.)"
          : ""),
      maxTokens: frag ? 8000 : 16000,
      model,
      schema: SCHEMA,
      images,
    });
    if (!res.ok) return res;
    if (res.truncated) {
      return {
        ok: false as const,
        error: "Die Änderung war zu umfangreich für einen Schritt. Bitte in kleinere Schritte aufteilen.",
      };
    }
    const answer = parseJson<AiAnswer>(res.text);
    if (!answer) {
      return { ok: false as const, error: "Die KI hat kein verwertbares Ergebnis geliefert. Bitte erneut versuchen." };
    }
    return { ok: true as const, answer, restore: view.restore, scoped: !!frag };
  };

  let res = await ask(sid, look);
  // Höchstens zwei Nachfragen: ganze Seite statt Ausschnitt und/oder Bilder ansehen.
  for (let again = 0; again < 2 && res.ok; again++) {
    const wide = res.scoped && res.answer.needs_whole_page === true;
    const see = !look && res.answer.needs_images === true;
    if (!wide && !see) break;
    look = look || see;
    res = await ask(wide || !res.scoped ? null : sid, look);
  }
  if (!res.ok) return res;

  const { answer, restore } = res;
  const summary = typeof answer.summary === "string" ? answer.summary.trim() : "";
  // Die KI hat abgelehnt, weil das MiniCMS den Wunsch nicht zulässt.
  const blocked = typeof answer.blocked === "string" ? answer.blocked.trim() : "";
  if (blocked) return { ok: false, error: `Im Mini-CMS nicht möglich: ${blocked}` };
  const before = cleanHtml($.html());
  const edits: AiEdit[] = [];
  for (const e of Array.isArray(answer.edits) ? answer.edits : []) {
    if (typeof e?.sid !== "string" || typeof e.html !== "string") continue;
    const html = replaceFragment($, e.sid, restore(e.html));
    if (html !== null) edits.push({ sid: e.sid, html });
  }
  const newCss = typeof answer.css === "string" ? answer.css.trim() : "";
  if (newCss) appendCss($, newCss);
  if (edits.length === 0 && !newCss) {
    return {
      ok: false,
      error: summary
        ? `Nichts geändert – ${summary}`
        : "Die KI hat keine passende Stelle gefunden. Bitte die Anweisung genauer fassen.",
    };
  }

  // Sicherheitsnetz: Bringt die Änderung trotzdem einen Regelverstoß in die
  // Seite, wird sie nicht gespeichert.
  const { data: project } = await createAdminClient().from("projects").select("title, brand").eq("id", input.projectId).maybeSingle();
  if (project) {
    const after = checkPage(cleanHtml($.html()), project.title, project.brand);
    // Der Stand davor wird nur geprüft, wenn danach überhaupt etwas nicht passt.
    const broken = after.rules.length ? newRuleBreaks(checkPage(before, project.title, project.brand), after) : [];
    if (broken.length) {
      return { ok: false, error: `Nicht übernommen – die Änderung verstößt gegen das Mini-CMS: ${broken.map((i) => i.text).join(" ")}` };
    }
  }

  const saved = await savePage(page.id, $.html(), {
    source: input.commentId ? "umsetzen" : "ki",
    label: `Vor KI-Änderung: ${title.replace(/\s+/g, " ").slice(0, 80)}`,
    userId: access.userId,
  });
  if (!saved.ok) return saved;
  revalidatePath(`/projects/${input.projectId}`);
  return { ok: true, edits, css: newCss, summary: summary || "Geändert.", versionNo: saved.versionNo };
}

/** Aktuelles HTML der Seite (z. B. nach dem Wiederherstellen einer Version). */
export async function currentHtml(projectId: string): Promise<{ ok: true; html: string } | Fail> {
  const access = await getProjectAccess(projectId);
  if (!access?.role) return NO_ACCESS;
  const page = await loadPage(projectId);
  return page ? { ok: true, html: page.html } : NO_PAGE;
}

/** KI-Änderung zurücknehmen: Stand der Sicherung zurückholen, Sicherung löschen. */
export async function undoAi(
  projectId: string,
  versionNo: number,
): Promise<{ ok: true; html: string } | Fail> {
  const access = await getProjectAccess(projectId);
  if (!access?.canEdit) return NO_ACCESS;
  const page = await loadPage(projectId);
  if (!page) return NO_PAGE;
  const admin = createAdminClient();
  const { data: version } = await admin
    .from("page_versions")
    .select("id, template_html, detected_elements, content_state")
    .eq("page_id", page.id)
    .eq("version_no", versionNo)
    .maybeSingle();
  if (!version) return { ok: false, error: "Die Sicherung gibt es nicht mehr." };
  const { error } = await admin
    .from("pages")
    .update({
      template_html: version.template_html,
      detected_elements: version.detected_elements,
      content_state: version.content_state,
    })
    .eq("id", page.id);
  if (error) return { ok: false, error: "Zurücknehmen fehlgeschlagen." };
  await admin.from("page_versions").delete().eq("id", version.id);
  revalidatePath(`/projects/${projectId}`);
  return currentHtml(projectId);
}

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};

/**
 * Bild-Upload vorbereiten: Das Bild geht vom Browser DIREKT in den Speicher
 * (keine Größengrenze des Hostings) und bekommt eine dauerhafte Adresse.
 */
export async function prepareImageUpload(
  projectId: string,
  contentType: string,
  size: number,
): Promise<{ ok: true; path: string; token: string; url: string } | Fail> {
  const access = await getProjectAccess(projectId);
  if (!access?.canEdit) return NO_ACCESS;
  const ext = IMAGE_TYPES[contentType];
  if (!ext) return { ok: false, error: "Nicht unterstütztes Bildformat (erlaubt: JPG, PNG, WebP, GIF, SVG)." };
  if (size > 25 * 1024 * 1024) return { ok: false, error: "Bild ist zu groß (max. 25 MB)." };
  const bucket = createAdminClient().storage.from("ki-assets");
  const { data, error } = await bucket.createSignedUploadUrl(`${projectId}/${crypto.randomUUID()}.${ext}`);
  if (error || !data) {
    return {
      ok: false,
      error: `Upload konnte nicht vorbereitet werden${error?.message ? ` (${error.message})` : ""}.`,
    };
  }
  return { ok: true, path: data.path, token: data.token, url: bucket.getPublicUrl(data.path).data.publicUrl };
}

/** Ältere Kommentare nachträglich an ihr Element heften (einmalig). */
export async function saveAnchors(
  projectId: string,
  anchors: { id: string; anchor: CommentAnchor }[],
): Promise<void> {
  const access = await getProjectAccess(projectId);
  if (!access?.canEdit) return;
  const page = await loadPage(projectId);
  if (!page) return;
  const admin = createAdminClient();
  await Promise.all(
    anchors.slice(0, 200).map(({ id, anchor }) =>
      admin
        .from("comments")
        .update({ anchor: { sid: String(anchor.sid), dx: Number(anchor.dx) || 0, dy: Number(anchor.dy) || 0 } })
        .eq("id", id)
        .eq("page_id", page.id),
    ),
  );
}

/** KI-Modelle für die Auswahl – wird erst geladen, wenn die Seite schon steht. */
export async function getAiModels(): Promise<{ models: { id: string; label: string }[]; defaultModel: string }> {
  const access = await getCurrentProfileSafe();
  if (!access) return { models: [], defaultModel: "" };
  const [models, model] = await Promise.all([listModels(), defaultModel()]);
  return { models, defaultModel: model };
}
