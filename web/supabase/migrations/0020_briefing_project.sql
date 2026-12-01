-- SDG Sites: Briefing mit der daraus gebauten Seite verknüpfen
-- Führe diese Datei einmalig im Supabase SQL Editor aus (nach 0019).
--
-- „Mit Claude umsetzen“ legt aus einem Briefing ein Projekt an. Mit dieser
-- Spalte merkt sich das Briefing, welche Seite daraus entstanden ist, und
-- zeigt den Link dorthin. Ohne die Spalte funktioniert das Umsetzen trotzdem –
-- nur der Link am Briefing fehlt.

alter table briefings add column if not exists project_id uuid references projects (id) on delete set null;
