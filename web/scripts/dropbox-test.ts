/**
 * Prüft die feste Dropbox-Verbindung gegen eine nachgebaute Dropbox-
 * Schnittstelle (kein Netz, keine Schlüssel nötig):
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/dropbox-test.ts
 */
import sharp from "sharp";
import { DropboxError, dropboxLinkIn, toPageAsset } from "../src/lib/dropbox";
import { ownImageUrls, palette } from "../src/lib/page/look";
import { DropboxApi, cleanPath, connectDropbox, findFolder, folderMedia, insideBase, listFolders, openToken, sealToken } from "../src/lib/dropboxApi";

let failed = 0;
const ok = (cond: boolean, text: string) => {
  console.log(`  ${cond ? "ok  " : "FEHLER"}  ${text}`);
  if (!cond) failed++;
};

const BASE = "/Team-Ordner „ECOM“/SDG Landing Pages";
type Entry = { ".tag": "file" | "folder"; name: string; path_lower: string; path_display: string; size?: number };

async function main() {
  const jpg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c00" } }).jpeg().toBuffer();
  const tif = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#0c0" } }).tiff().toBuffer();
  const mp4 = Buffer.from("0000001866747970", "hex");

  const tree: Record<string, Buffer | null> = {
    ["/Team-Ordner „ECOM“"]: null,
    [BASE]: null,
    [`${BASE}/BIG`]: null,
    [`${BASE}/BIG/Kawaii`]: null,
    [`${BASE}/BIG/Kawaii/Fotos`]: null,
    [`${BASE}/BIG/Kawaii/hero.jpg`]: jpg,
    [`${BASE}/BIG/Kawaii/Fotos/Seite – grün.tif`]: tif,
    [`${BASE}/BIG/Kawaii/Fotos/spot.mp4`]: mp4,
    [`${BASE}/BIG/Kawaii/Briefing.docx`]: Buffer.from("x"),
    [`${BASE}/BIG/Kawaii/.DS_Store`]: Buffer.from("x"),
    [`${BASE}/BIG/Cubba`]: null,
    [`${BASE}/BIG/Cubba/mit Personen`]: null,
    [`${BASE}/BIG/Cubba/mit Personen/kind.jpg`]: jpg,
    [`${BASE}/BIG/Cubba/ohne Personen`]: null,
    [`${BASE}/BIG/Cubba/ohne Personen/cubba_front.jpg`]: jpg,
    [`${BASE}/BIG/Cubba/ohne Personen/cubba_seite.tif`]: tif,
    [`${BASE}/BIG/Cubba/ohne Personen/clip.mov`]: mp4,
    [`${BASE}/BIG/Cubba/ohne Personen/Rohdaten`]: null,
    [`${BASE}/BIG/Cubba/ohne Personen/Rohdaten/roh.jpg`]: jpg,
    [`${BASE}/BIG/Bobby-Car Classic`]: null,
    [`${BASE}/Dickie Toys`]: null,
    ["/Privat"]: null,
  };
  const entry = (path: string): Entry => ({
    ".tag": tree[path] === null ? "folder" : "file",
    name: path.split("/").pop()!,
    path_lower: path.toLowerCase(),
    path_display: path,
    ...(tree[path] ? { size: tree[path]!.byteLength } : {}),
  });
  const children = (path: string, recursive: boolean) =>
    Object.keys(tree)
      .filter((p) => p.toLowerCase().startsWith(`${path.toLowerCase()}/`) && (recursive || !p.slice(path.length + 1).includes("/")))
      .map(entry);

  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  let accessCount = 0;
  let expireNext = false;
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? "");
    calls.push({ url, headers, body });
    if (url.endsWith("/oauth2/token")) {
      const p = new URLSearchParams(body);
      if (p.get("client_id") !== "key" || p.get("client_secret") !== "secret") return json({ error: "invalid_client" }, 401);
      if (p.get("grant_type") === "authorization_code") {
        if (p.get("code") !== "code-1" || p.get("redirect_uri") !== "https://sites.example/api/dropbox/callback") return json({ error: "invalid_grant" }, 400);
        return json({ access_token: "access-0", refresh_token: "refresh-1", expires_in: 14400 });
      }
      if (p.get("refresh_token") !== "refresh-1") return json({ error: "invalid_grant" }, 400);
      return json({ access_token: `access-${++accessCount}`, expires_in: 14400 });
    }
    if (url.endsWith("/users/get_current_account")) {
      return json({ name: { display_name: "Test Konto" }, email: "test@example.com", root_info: { root_namespace_id: "777" } });
    }
    // alles Weitere braucht ein gültiges Zugangs-Token und die Wurzel des Team-Bereichs
    if (headers.authorization !== `Bearer access-${accessCount}` || expireNext) {
      expireNext = false;
      return json({ error_summary: "expired_access_token/" }, 401);
    }
    if (!/^[\x20-\x7e]*$/.test(headers["dropbox-api-path-root"] ?? "") || JSON.parse(headers["dropbox-api-path-root"]).root !== "777") return json({ error_summary: "path_root" }, 422);
    if (url.endsWith("/files/list_folder")) {
      const args = JSON.parse(body) as { path: string; recursive: boolean };
      if (args.path !== "" && tree[Object.keys(tree).find((p) => p.toLowerCase() === args.path.toLowerCase()) ?? ""] !== null)
        return json({ error_summary: "path/not_found/..", error: { ".tag": "path" } }, 409);
      const all = children(args.path, args.recursive);
      // absichtlich in zwei Seiten, um das Weiterblättern zu prüfen
      return json({ entries: all.slice(0, 2), cursor: `c:${args.path}:${args.recursive}`, has_more: all.length > 2 });
    }
    if (url.endsWith("/files/list_folder/continue")) {
      const [, path, recursive] = /^c:(.*):(true|false)$/.exec((JSON.parse(body) as { cursor: string }).cursor)!;
      return json({ entries: children(path, recursive === "true").slice(2), cursor: "end", has_more: false });
    }
    if (url.endsWith("/files/download")) {
      const arg = headers["dropbox-api-arg"];
      if (!/^[\x20-\x7e]*$/.test(arg)) return json({ error_summary: "bad header" }, 400);
      const path = (JSON.parse(arg) as { path: string }).path;
      const hit = Object.keys(tree).find((p) => p.toLowerCase() === path.toLowerCase());
      if (!hit || !tree[hit]) return json({ error_summary: "path/not_found/" }, 409);
      return new Response(new Uint8Array(tree[hit]!), { status: 200 });
    }
    return json({ error_summary: "unknown" }, 400);
  }) as typeof fetch;

  console.log("Verbinden");
  const app = { key: "key", secret: "secret" };
  const conn = await connectDropbox(app, "code-1", "https://sites.example/api/dropbox/callback");
  ok(conn.account === "Test Konto" && conn.rootNs === "777", "Konto und Wurzel des Team-Bereichs werden gelesen");
  ok(!conn.refresh.includes("refresh-1") && openToken(conn.refresh, "secret") === "refresh-1", "Erneuerungs-Token wird verschlüsselt gespeichert");
  ok(openToken(conn.refresh, "anderes") === null && openToken(sealToken("a", "s"), "s") === "a", "… und lässt sich nur mit dem App-Secret lesen");
  let denied = false;
  await connectDropbox(app, "falsch", "https://sites.example/api/dropbox/callback").catch((e) => (denied = e instanceof DropboxError));
  ok(denied, "Falscher Freigabe-Code wird abgelehnt");

  console.log("Pfade");
  ok(cleanPath("BIG//Kawaii/") === "/BIG/Kawaii" && cleanPath("") === "" && cleanPath("/a/../b") === null, "Pfade werden gesäubert, „..“ ist nicht erlaubt");
  ok(insideBase(BASE, "/BIG") === `${BASE}/BIG` && insideBase(BASE, "../Privat") === null, "Ein Pfad kann den Startordner nicht verlassen");

  console.log("Ordner durchklicken");
  const api = new DropboxApi(app, "refresh-1", conn.rootNs);
  const top = await listFolders(api, BASE, "");
  ok(top.folders.map((f) => f.path).join() === "/BIG,/Dickie Toys", "Startordner zeigt seine Unterordner (nicht „Privat“)");
  const kawaii = await listFolders(api, BASE, "/BIG/Kawaii");
  ok(kawaii.folders.length === 1 && kawaii.folders[0].path === "/BIG/Kawaii/Fotos" && kawaii.media === 1, "Unterordner und Zahl der Fotos/Videos stimmen (mit Weiterblättern)");
  const root = await listFolders(api, "", "");
  ok(root.folders.some((f) => f.name === "Privat") && root.folders.some((f) => f.name === "Team-Ordner „ECOM“"), "Zum Festlegen des Startordners ist die ganze Dropbox sichtbar");
  let missing = "";
  await listFolders(api, BASE, "/Gibt es nicht").catch((e) => (missing = e instanceof DropboxError ? e.message : ""));
  ok(/gibt es in Dropbox nicht/.test(missing), "Fehlender Ordner gibt eine verständliche Meldung");

  console.log("Fotos und Videos holen");
  expireNext = true; // abgelaufenes Zugangs-Token → wird einmal erneuert
  const got = await folderMedia(api, BASE, "/BIG/Kawaii");
  const names = got.files.map((f) => `${f.name}|${f.type}`);
  ok(names.join() === "Seite – grün.jpg|image/jpeg,spot.mp4|video/mp4,hero.jpg|image/jpeg", `Alle Fotos und Videos aus dem Ordner samt Unterordnern (${names.join()})`);
  ok(got.skipped.some((s) => /1 andere Datei/.test(s)), "Andere Dateien werden genannt, versteckte ignoriert");
  ok(accessCount >= 2, "Abgelaufenes Zugangs-Token wird erneuert");
  ok(calls.every((c) => Object.values(c.headers).every((v) => /^[\x20-\x7e]*$/.test(v))), "Kopfzeilen enthalten nur ASCII (Umlaute und „“ als \\u…)");
  const again = await folderMedia(api, BASE, "/BIG/Kawaii", { known: new Set(["hero", "spot", "seite – grün"]) });
  ok(again.files.length === 0 && again.skipped.some((s) => /schon im Briefing/.test(s)), "Schon vorhandene Dateien werden nicht doppelt geholt");
  const one = await folderMedia(api, BASE, "/BIG/Kawaii", { room: 1 });
  ok(one.files.length === 1 && one.skipped.some((s) => /kein Platz/.test(s)), "Die Platzgrenze des Briefings gilt");
  const before = calls.length;
  const late = await folderMedia(api, BASE, "/BIG/Kawaii", { timeoutMs: -1 });
  ok(late.files.length === 0 && late.skipped.some((s) => /Zeit hat nicht gereicht/.test(s)) && calls.slice(before).every((c) => !c.url.endsWith("/files/download")), "Nach Ablauf der Zeit wird nichts mehr geladen");

  console.log("KI-Editor: Ordner aus einem Satz finden");
  const said = await findFolder(api, BASE, "teste jetzt ob der dropbox zugang geht unter dem ordner landingpages big und dann cubba ohne personen");
  ok(said.path === "/BIG/Cubba/ohne Personen" && said.media === 3 && said.names.join(" / ") === "BIG / Cubba / ohne Personen", `„… big und dann cubba ohne personen“ → ${said.names.join(" / ")}`);
  const half = await findFolder(api, BASE, "nimm die Bilder aus Dropbox BIG Cubba");
  ok(half.path === "/BIG/Cubba" && half.media === 0 && half.subfolders.join() === "mit Personen,ohne Personen", "Ohne Unterordner bleibt es beim Ordner und nennt die Unterordner (holt nicht „mit Personen“ mit)");
  const glued = await findFolder(api, BASE, "fotos aus der dropbox vom bobbycar classic bitte");
  ok(glued.path === "/BIG" || glued.names.length === 0, "Ein Ordner wird nur genommen, wenn die Ebenen davor genannt sind");
  const glued2 = await findFolder(api, BASE, "dropbox: big, bobbycar classic");
  ok(glued2.path === "/BIG/Bobby-Car Classic", "Zusammengeschriebene Namen werden erkannt („bobbycar classic“ → „Bobby-Car Classic“)");
  const none = await findFolder(api, BASE, "hol die Bilder aus Dropbox");
  ok(none.names.length === 0 && none.subfolders.join() === "BIG,Dickie Toys", "Ohne Ordnernamen wird nichts geraten – die vorhandenen Ordner werden genannt");
  const direct = await folderMedia(api, BASE, said.path, { direct: true, room: 12 });
  ok(direct.files.map((f) => f.name).join() === "clip.mov,cubba_front.jpg,cubba_seite.jpg", "Geholt wird nur, was direkt im Ordner liegt (kein Unterordner „Rohdaten“)");
  const assets = await Promise.all(direct.files.map(toPageAsset));
  ok(assets[0] === null && assets[1]?.ext === "jpg" && assets[1]?.width === 8 && assets[2]?.type === "image/jpeg", "Fotos werden web-tauglich mit Maßen, ein MOV-Video wird nicht übernommen (nur MP4)");
  ok(
    dropboxLinkIn("teste es mal über den link https://www.dropbox.com/scl/fo/abc/xyz?rlkey=1&dl=0 danke") === "https://www.dropbox.com/scl/fo/abc/xyz?rlkey=1&dl=0" &&
      dropboxLinkIn("siehe https://evil.example/dropbox.com/scl/fo/abc") === null,
    "Ein Dropbox-Link in der Anweisung wird erkannt, fremde Adressen nicht",
  );

  console.log("KI-Editor: Bilder ansehen und Farben messen");
  // „Produkt“: rote Fläche (#e4002b) mit gelbem Streifen (#ffd100) auf weißem Grund, als JPEG
  const product = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#ffffff" } })
    .composite([
      { input: { create: { width: 240, height: 200, channels: 3, background: "#e4002b" } }, left: 80, top: 50 },
      { input: { create: { width: 240, height: 40, channels: 3, background: "#ffd100" } }, left: 80, top: 130 },
    ])
    .jpeg({ quality: 90 })
    .toBuffer();
  const colors = await palette(product);
  const close = (a: string, b: string) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 6);
  const red = colors.find((c) => close(c.hex, "#e4002b"));
  const yellow = colors.find((c) => close(c.hex, "#ffd100"));
  ok(!!red && !!yellow && colors.length <= 4, `Farben des Produkts werden aus den Bildpunkten gemessen (${colors.map((c) => `${c.hex} ${Math.round(c.share * 100)}%`).join(", ")})`);
  ok(!!red && Math.abs(red.share - 0.33) < 0.04 && colors[0].hex.startsWith("#f"), "Flächenanteile stimmen, der weiße Hintergrund ist als solcher erkennbar");
  const cutout = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: { create: { width: 50, height: 50, channels: 4, background: "#0057b8" } }, left: 25, top: 25 }])
    .png()
    .toBuffer();
  const cut = await palette(cutout);
  ok(cut.length === 1 && close(cut[0].hex, "#0057b8") && cut[0].share > 0.95, "Bei freigestellten Bildern zählt der durchsichtige Hintergrund nicht mit");
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co";
  const found = ownImageUrls([
    `<img src="https://abc.supabase.co/storage/v1/object/public/ki-assets/p1/a.jpg"><img src="https://evil.example/x.png">`,
    `.hero{background:url(https://abc.supabase.co/storage/v1/object/public/ki-assets/p1/hero.webp?v=2)} url('https://abc.supabase.co/storage/v1/object/public/ki-assets/p1/a.jpg') https://abc.supabase.co/storage/v1/object/public/ki-assets/p1/film.mp4`,
  ]);
  ok(found.join() === "https://abc.supabase.co/storage/v1/object/public/ki-assets/p1/a.jpg,https://abc.supabase.co/storage/v1/object/public/ki-assets/p1/hero.webp", "Angesehen werden nur Bilder aus dem eigenen Speicher (aus Seite und CSS, ohne Doppelte und Videos)");

  console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen.` : "\nAlle Prüfungen bestanden.");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
