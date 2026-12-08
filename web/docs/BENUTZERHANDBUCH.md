# Kurzanleitung – SDG Sites

Willkommen! Diese Anleitung erklärt in wenigen Schritten, wie du mit dem
Editor arbeitest. Technisches Vorwissen ist nicht nötig.

## Anmelden

Du bekommst von deiner:m Admin eine Einladungs-E-Mail. Klicke auf den Link,
lege ein Passwort fest (mindestens 8 Zeichen) – fertig. Danach meldest du
dich jederzeit unter der App-Adresse mit E-Mail und Passwort an.

## Die Rollen

Pro Projekt hast du eine von drei Rollen (legt der Admin fest):

- **Editor** – darf Farben, Texte und Bilder bearbeiten
- **Reviewer** – darf Kommentare/Feedback geben, aber nicht bearbeiten
- **Viewer** – darf alles ansehen, aber nichts ändern und nicht kommentieren

## Projekte

Auf der Startseite siehst du deine Projekte als Kacheln. Du kannst nach
Marke filtern und nach Datum/Marke sortieren. Eine orangefarbene Markierung
zeigt, wenn es offene Kommentare gibt. Klicke eine Kachel an, um das Projekt
zu öffnen.

## Bearbeiten (nur Editor/Admin)

Alles passiert direkt auf der Projektseite – die Seite läuft in ihrem eigenen
Fenster, rechts daneben stehen KI und Kommentare.

- **Der erste Wurf** entsteht in Claude. Unter der Seite findest du „Mit
  Claude verbinden": Damit holt sich Claude immer den aktuellen Stand der
  Seite (inklusive aller Änderungen aus SDG Sites) und schiebt die neue
  Fassung zurück.
- **✏️ Bearbeiten** einschalten und dann
  - auf einen **Text** klicken und einfach tippen (Enter speichert, Esc
    verwirft),
  - auf ein **Bild** klicken: „Bild ersetzen" und die **Ecken** wählen
    (eckig bis rund). Bilder mit echten Menschen immer auf diesem Weg von
    Hand einsetzen – nicht über die KI.
- **✨ Mit KI ändern** (rechts oben): Schreibe, was sich ändern soll. Mit
  „🎯 Stelle wählen" zeigst du der KI die Stelle – dann ist sie am
  schnellsten. Jede KI-Änderung lässt sich mit „Zurücknehmen" rückgängig
  machen.
- **✨ Umsetzen** an einem Kommentar: Die KI setzt genau diesen Kommentar an
  seiner Stelle um.

Änderungen werden **automatisch gespeichert** (oben rechts steht kurz
„Gespeichert ✓"). Unter **🕘 Versionen** liegen die Sicherungen: vor jeder
KI-Änderung, vor jedem Import aus Claude und einmal je Bearbeitungs-Sitzung.
Dort kannst du ältere Stände ansehen und wiederherstellen.

## Feedback geben (Reviewer/Editor/Admin)

Klicke auf **💬 Kommentieren** und dann auf die Stelle der Seite, die du
meinst – es erscheint ein nummerierter Pin, und du kannst deinen Kommentar
schreiben. Der Pin hängt fest an diesem Element und bleibt dort, auch wenn
sich die Seite ändert oder du zwischen Desktop und Mobil wechselst. Rechts
siehst du alle Kommentare, kannst antworten und Kommentare als „erledigt"
markieren. Ein Klick auf einen Kommentar springt zur Stelle.

## Briefings (alle)

Unter **Briefings** reicht eine Marke in wenigen Minuten ein, was sie für eine
neue Seite braucht: Marke und Produkt, ein paar Stichpunkte zum Produkt,
einen eigenen Text (oder „Bitte für uns schreiben" – dann erstellen wir einen
SEO- und GEO-optimierten Text mit KI), Fotos und Videos sowie Links zu Seiten
als Inspiration.

**Wichtig:** Keine Fotos oder Videos hochladen, auf denen Kinder zu sehen
sind. Solche Aufnahmen (und Dateien über 50 MB) bitte als Transferlink in das
gelbe Feld eintragen.

**Fotos und Videos aus Dropbox holen:** Statt Dateien einzeln hochzuladen,
reicht ein Dropbox-Link. In Dropbox beim Ordner (oder bei einer Datei) auf
„Teilen“ → „Link kopieren“ gehen, den Link im Briefing bei **Aus Dropbox
holen** einfügen und auf „Holen“ klicken. Alle Fotos und Videos aus dem Ordner
kommen ins Briefing – beim Einreichen genauso wie später in einem bestehenden
Briefing. Der Link muss für „Jeder mit dem Link“ freigegeben sein. Grenzen:
300 MB je Ordner, 40 Dateien je Abruf, Videos bis 50 MB; am besten einen
Ordner nur für diese Seite anlegen. Auch hier gilt: keine Aufnahmen mit
Kindern. „Mit Claude umsetzen“ nutzt bis zu 12 Fotos und 3 Videos (nur MP4).

**Direkt aus einem Dropbox-Ordner holen** (Admins): Ist SDG Sites mit Dropbox
verbunden, braucht es keinen Link. Im Briefing bei **Aus Dropbox holen** auf
„Ordner wählen“ → „Dropbox-Ordner öffnen“ klicken, zum Ordner durchklicken und
„Aus diesem Ordner holen“ wählen. Alle Fotos und Videos darin – auch aus
Unterordnern – kommen ins Briefing; es gelten dieselben Grenzen wie beim Link.
SDG Sites liest nur und ändert nichts in Dropbox.

**Dropbox im KI-Editor:** Auch bei **Mit KI ändern** auf der Projektseite
lassen sich Fotos und Videos aus Dropbox holen. Entweder einen geteilten
Dropbox-Link in die Anweisung einfügen – oder (Admins, mit verbundener Dropbox)
den Ordner nennen, so wie er in Dropbox heißt, zum Beispiel: „Nimm die Bilder
aus Dropbox, BIG, Cubba, ohne Personen und setze sie in die Platzhalter.“ SDG
Sites zeigt, welchen Ordner es gefunden hat, und fragt nach der Bestätigung,
dass keine Aufnahmen mit Kindern dabei sind. Geholt wird nur, was direkt in
diesem Ordner liegt (höchstens 12 Dateien, Videos nur als MP4). Die KI sieht
sich die Fotos an und baut sie an die passenden Stellen.

**Die KI sieht sich Bilder an:** Geht es in der Anweisung um Farben („nimm
die genauen Farben vom Produkt“) oder muss die KI wissen, was auf einem Bild
ist, sieht sie sich die Fotos der Seite an (höchstens 8). Die Farben werden
dabei direkt aus den Bildpunkten gemessen und als HEX-Werte übernommen; die KI
nennt die verwendeten Werte in ihrer Antwort. Pantone-Nummern lassen sich aus
einem Foto nicht ablesen – wer sie braucht, schreibt sie (oder die HEX-Werte
aus dem Styleguide) in die Anweisung.

**Dropbox verbinden** (Admins, einmalig): Unter **Verwaltung → Dropbox** steht
die Anleitung. Kurz: bei Dropbox eine App anlegen („Scoped access“, „Full
Dropbox“, Berechtigungen `account_info.read`, `files.metadata.read`,
`files.content.read`), die dort angezeigte Adresse als „Redirect URI“
eintragen, „App key“ und „App secret“ in Vercel als `DROPBOX_APP_KEY` und
`DROPBOX_APP_SECRET` hinterlegen und neu deployen. Danach auf „Mit Dropbox
verbinden“ klicken, mit dem Dropbox-Konto anmelden, das die Landingpage-Ordner
sieht, und den **Startordner** festlegen – nur darin kann SDG Sites holen.

Admins bekommen bei jedem neuen Briefing eine Mitteilung und eine E-Mail. In
der Detailansicht können sie den Status setzen und mit **Text erstellen** den
KI-Text erzeugen.

**Briefing anpassen oder ergänzen:** Kommen neue Infos dazu, lässt sich das
Briefing jederzeit ändern – Admins immer, die Marke selbst, solange es nicht
erledigt ist.

**Mit Claude umsetzen** (Admins): Ein Klick, und Claude baut aus dem Briefing
die Seite – mit den Fotos aus dem Briefing und genau nach den Vorgaben des
Mini-CMS der Agentur. Das dauert zwei bis vier Minuten. Danach steht die Seite
unter **Projekte**. Wünsche, die im Mini-CMS nicht möglich sind (z. B. ein
YouTube-Video, eine eigene Schrift, Tracking), baut Claude nicht – und sagt,
warum und dass dafür die Agentur gefragt werden muss. Unter „Optionen“ lassen
sich zusätzliche Wünsche für die Umsetzung mitgeben. Fehlt im Briefing noch
etwas (Fotos, Artikelnummer), steht das über dem Knopf – am besten erst
ergänzen, dann entsteht die Seite ohne Platzhalter und lässt sich direkt
exportieren.

## Exportieren

- **Als HTML herunterladen** – alle, die das Projekt sehen dürfen (auch
  Viewer): eine einzelne Datei mit allen Bildern darin, die sich per
  Doppelklick im Browser öffnen lässt.
- **Als ZIP-Archiv** – nur Admins: die HTML-Datei plus einen Ordner mit den
  Bildern.
- **Für die Agentur (MiniCMS)** – nur Admins: das fertige Projekt für das
  Mini-CMS der Agentur (Twig, CSS, JavaScript, Texte in Deutsch, Englisch und
  Französisch, Bilder). Vor dem Download prüft SDG Sites alles gegen die
  Vorgaben der Agentur. **Solange rote Punkte offen sind, gibt es kein ZIP.**
  Nur dieses ZIP geht an die Agentur.

## Mini-CMS-Ampel

Neben dem Titel jedes Projekts steht die Ampel **Mini-CMS**. Grün: Die Seite
hält die Vorgaben der Agentur ein. Gelb: Es ist noch etwas offen (z. B. ein
Platzhalterbild). Rot: Die Seite verstößt gegen eine Vorgabe und kann so nicht
an die Agentur gehen. Ein Klick zeigt, was zu tun ist. Auch der KI-Editor
kennt die Vorgaben und lehnt Wünsche ab, die im Mini-CMS nicht möglich sind.
Die ganze Liste steht in `web/docs/MINICMS.md`.

## Fragen?

Wende dich an deine:n Admin – diese Person kann Einladungen verschicken und
Rollen anpassen.
