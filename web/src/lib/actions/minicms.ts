"use server";

import { getProjectAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanHtml } from "@/lib/page/html";
import { loadPage } from "@/lib/page/store";
import { checkPage } from "@/lib/minicms/lint";
import { MINICMS } from "@/lib/minicms/rules";

export interface MiniCmsStatus {
  /** Ordnername im MiniCMS. */
  name: string;
  /** Verstöße gegen die Vorgaben des MiniCMS – so geht die Seite nicht an die D2S. */
  rules: string[];
  /** Offene Inhalte (Platzhalter, fehlende Artikelnummern …). */
  open: string[];
  /** Stand des MiniCMS, gegen den geprüft wurde. */
  stand: string;
}

/** Sofort-Prüfung der aktuellen Seite gegen das MiniCMS (für die Anzeige am Projekt). */
export async function miniCmsStatus(projectId: string): Promise<MiniCmsStatus | null> {
  const access = await getProjectAccess(projectId);
  if (!access?.role) return null;
  const [{ data: project }, page] = await Promise.all([
    createAdminClient().from("projects").select("title, brand, source").eq("id", projectId).maybeSingle(),
    loadPage(projectId),
  ]);
  if (!project || !page || project.source === "shopify") return null;
  const check = checkPage(cleanHtml(page.html), project.title, project.brand);
  return {
    name: check.name,
    rules: check.rules.map((i) => i.text),
    open: check.open.map((i) => i.text),
    stand: `${MINICMS.stand.commit} vom ${MINICMS.stand.datum.split("-").reverse().join(".")}`,
  };
}
