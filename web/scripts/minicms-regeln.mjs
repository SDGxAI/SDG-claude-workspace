#!/usr/bin/env node
/**
 * Liest die verbindlichen Fakten aus einer Kopie des MiniCMS der D2S und
 * schreibt sie nach src/lib/minicms/rules.generated.json.
 *
 *   node scripts/minicms-regeln.mjs [Pfad zum MiniCMS] [Git-Stand]
 *
 * Standard: /srv/minicms, Stand origin/main (der neueste Stand der D2S, ohne
 * die Arbeitskopie anzufassen). Übernommen werden nur Fakten (Namen, Listen) –
 * kein Code und kein Text der D2S. Mit MINICMS_OUT lässt sich ein anderer
 * Zielpfad angeben (nutzt der tägliche Abgleich).
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cms = process.argv[2] || process.env.MINICMS_DIR || "/srv/minicms";
const ref = process.argv[3] || process.env.MINICMS_REF || "origin/main";
const out = process.env.MINICMS_OUT || join(dirname(fileURLToPath(import.meta.url)), "../src/lib/minicms/rules.generated.json");

const git = (...args) =>
  execFileSync("git", ["-c", `safe.directory=${cms}`, "-C", cms, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const show = (path) => git("show", `${ref}:${path}`);
const list = (dir) =>
  git("ls-tree", "--name-only", ref, `${dir}/`)
    .split("\n")
    .filter(Boolean)
    .map((p) => p.slice(dir.length + 1));
const need = (value, what) => {
  if (!value || (Array.isArray(value) && value.length === 0)) {
    throw new Error(`MiniCMS: ${what} nicht gefunden – hat die D2S den Aufbau geändert?`);
  }
  return value;
};
const quoted = (code) => [...code.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);

const mini = show("Mini.php");
const index = show("public/index.php");
const schema = JSON.parse(show("config.schema.json"));

// Stores: das Muster in config.schema.json
const storePattern = /^\^\((.*)\)\$$/.exec(schema.properties?.store?.pattern ?? "");
const stores = need(storePattern?.[1]?.split("|"), "Stores");

// Sprachen und Dateitypen
const langs = need(quoted(/const LANGS\s*=\s*\[([^\]]*)\]/.exec(mini)?.[1] ?? ""), "Sprachen");
const mediaExts = need(quoted(/ALLOWED_EXTS\s*=\s*\[([^\]]*)\]/.exec(show("Helpers/Media.php"))?.[1] ?? ""), "Dateitypen");

// Schriften: Stylesheets unter d2s_managed, die das CMS selbst einbindet
const managed = "public/publish/d2s_managed";
const fonts = [];
for (const file of list(managed).filter((f) => f.endsWith(".css") && f !== "helpers.css")) {
  const shadow = mini.includes(`/d2s_managed/${file}`);
  const standalone = index.includes(`/d2s_managed/${file}`);
  if (!shadow && !standalone) continue;
  const css = show(`${managed}/${file}`);
  if (!/@font-face/i.test(css)) continue;
  const families = new Set([...css.matchAll(/font-family:\s*["']?([^;"']+)["']?\s*;/gi)].map((m) => m[1].trim()));
  for (const family of families) fonts.push({ family, file, shadow, standalone });
}
need(fonts, "Schriften");
fonts.sort((a, b) => a.family.localeCompare(b.family));

// Twig-Sandbox
const policy = /function _get_sandbox_policy[\s\S]*?return new SecurityPolicy/.exec(mini)?.[0] ?? "";
const policyList = (name) =>
  need(quoted(new RegExp(`\\$${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(policy)?.[1] ?? ""), `Sandbox ${name}`);
const methods = {};
const methodBlock = /\$methods\s*=\s*\[([\s\S]*?)\n\t\t\];/.exec(policy)?.[1] ?? "";
for (const m of methodBlock.matchAll(/(\w+)::class\s*=>\s*\[([^\]]*)\]/g)) {
  methods[m[1].toLowerCase()] = quoted(m[2]);
}
need(Object.keys(methods), "Sandbox methods");

const names = (dir) => [...new Set(list(`${managed}/${dir}`).filter((f) => /\.(png|ico)$/.test(f)).map((f) => f.replace(/\.\w+$/, "")))];

const facts = {
  _hinweis: "Automatisch erzeugt aus dem MiniCMS der D2S (scripts/minicms-regeln.mjs). Nicht von Hand ändern.",
  stand: {
    commit: git("rev-parse", "--short", ref).trim(),
    datum: git("log", "-1", "--format=%cs", ref).trim(),
  },
  stores,
  langs,
  pflichtSprachen: ["de", "en", "fr"].filter((l) => langs.includes(l)),
  mediaExts,
  fonts,
  sandbox: {
    tags: policyList("tags"),
    filters: policyList("filters"),
    functions: policyList("functions"),
    methods,
  },
  sharedComponents: list("shared/components")
    .filter((f) => f.endsWith(".twig"))
    .map((f) => f.replace(/\.twig$/, "")),
  configKeys: Object.keys(schema.properties ?? {}),
  storeLogos: names("logos"),
  storeFavicons: names("favicons"),
};

writeFileSync(out, JSON.stringify(facts, null, 2) + "\n");
console.log(
  `MiniCMS-Regeln geschrieben (Stand ${facts.stand.commit}, ${facts.stand.datum}): ${stores.length} Stores, ${fonts.length} Schriften, Dateitypen ${mediaExts.join("/")}.`,
);
