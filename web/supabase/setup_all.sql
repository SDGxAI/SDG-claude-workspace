-- SDG Landingpage-Editor: Komplettes Datenbank-Setup (alle Schritte in einem)
-- Einmalig im Supabase SQL Editor eines FRISCHEN Projekts ausführen.
-- Reihenfolge entspricht den Migrationen 0001-0006.

-- =====================================================================
-- migrations/0001_init.sql
-- =====================================================================
-- SDG Landingpage-Editor: Basis-Schema
-- Führe diese Datei einmalig im Supabase SQL Editor aus (Dashboard ->
-- SQL Editor -> New query -> Inhalt einfügen -> Run).

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------

create type project_role as enum ('editor', 'reviewer', 'viewer');
create type project_status as enum ('entwurf', 'in_review', 'live');
create type comment_status as enum ('offen', 'erledigt');

-- ---------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------

create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  is_admin boolean not null default false,
  status text not null default 'eingeladen' check (status in ('eingeladen', 'aktiv')),
  created_at timestamptz not null default now()
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  brand text not null,
  status project_status not null default 'entwurf',
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table project_members (
  project_id uuid not null references projects (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  role project_role not null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table pages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects (id) on delete cascade,
  template_html text not null,
  detected_elements jsonb not null default '[]'::jsonb,
  content_state jsonb not null default '{}'::jsonb,
  original_filename text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table snapshots (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references pages (id) on delete cascade,
  label text not null,
  content_state jsonb not null,
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table comments (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references pages (id) on delete cascade,
  parent_id uuid references comments (id) on delete cascade,
  author_id uuid references profiles (id) on delete set null,
  body text not null,
  x_pct numeric not null,
  y_pct numeric not null,
  status comment_status not null default 'offen',
  created_at timestamptz not null default now()
);

create index projects_brand_idx on projects (brand);
create index projects_created_at_idx on projects (created_at);
create index project_members_user_id_idx on project_members (user_id);
create index pages_project_id_idx on pages (project_id);
create index snapshots_page_id_idx on snapshots (page_id);
create index comments_page_id_idx on comments (page_id);

-- ---------------------------------------------------------------------
-- updated_at automatisch aktualisieren
-- ---------------------------------------------------------------------

create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger set_projects_updated_at
  before update on projects
  for each row execute function set_updated_at();

create trigger set_pages_updated_at
  before update on pages
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- profiles automatisch aus auth.users befüllen
-- ---------------------------------------------------------------------

create or replace function handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, status)
  values (new.id, new.email, 'eingeladen')
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

create or replace function handle_user_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
  set
    email = new.email,
    status = case
      when new.email_confirmed_at is not null then 'aktiv'
      else status
    end
  where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_updated
  after update on auth.users
  for each row execute function handle_user_update();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------

alter table profiles enable row level security;
alter table projects enable row level security;
alter table project_members enable row level security;
alter table pages enable row level security;
alter table snapshots enable row level security;
alter table comments enable row level security;

-- Hilfsfunktion: ist die eingeloggte Person Admin ODER Mitglied des
-- Projekts mit mindestens der angegebenen Rolle? (editor > reviewer > viewer)
create or replace function is_project_member(p_project_id uuid, p_min_role project_role default null)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select
    exists (select 1 from profiles where id = auth.uid() and is_admin)
    or exists (
      select 1 from project_members
      where project_id = p_project_id
        and user_id = auth.uid()
        and (
          p_min_role is null
          or (p_min_role = 'viewer' and role in ('viewer', 'reviewer', 'editor'))
          or (p_min_role = 'reviewer' and role in ('reviewer', 'editor'))
          or (p_min_role = 'editor' and role = 'editor')
        )
    );
$$;

create or replace function is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from profiles where id = auth.uid() and is_admin);
$$;

-- profiles: alle eingeloggten Personen dürfen die Liste sehen (E-Mails für
-- Rechteverwaltung & Kommentar-Autor:innen); Schreiben nur für Admin oder
-- über die serverseitigen Trigger oben.
create policy "profiles_select_authenticated"
  on profiles for select
  using (auth.uid() is not null);

create policy "profiles_update_admin"
  on profiles for update
  using (is_admin())
  with check (true);

-- projects: sehen darf jedes Mitglied (oder Admin); anlegen/ändern/löschen
-- ist Admin-only.
create policy "projects_select_member"
  on projects for select
  using (is_project_member(id));

create policy "projects_insert_admin"
  on projects for insert
  with check (is_admin());

create policy "projects_update_admin"
  on projects for update
  using (is_admin());

create policy "projects_delete_admin"
  on projects for delete
  using (is_admin());

-- project_members: sehen darf jedes Mitglied des Projekts; verwalten nur Admin.
create policy "project_members_select_member"
  on project_members for select
  using (is_project_member(project_id));

create policy "project_members_insert_admin"
  on project_members for insert
  with check (is_admin());

create policy "project_members_update_admin"
  on project_members for update
  using (is_admin());

create policy "project_members_delete_admin"
  on project_members for delete
  using (is_admin());

-- pages: sehen darf jedes Mitglied; bearbeiten (Inhalt speichern) mind. Editor;
-- löschen (z. B. Projekt umbauen) bleibt Admin vorbehalten.
create policy "pages_select_member"
  on pages for select
  using (is_project_member(project_id));

create policy "pages_insert_editor"
  on pages for insert
  with check (is_project_member(project_id, 'editor'));

create policy "pages_update_editor"
  on pages for update
  using (is_project_member(project_id, 'editor'));

create policy "pages_delete_admin"
  on pages for delete
  using (is_admin());

-- snapshots: nur für Editor/Admin sichtbar und erstellbar (Reviewer/Viewer
-- haben in der App keine Snapshot-Funktion, das erzwingt die Policy zusätzlich).
create policy "snapshots_select_editor"
  on snapshots for select
  using (
    exists (
      select 1 from pages p
      where p.id = snapshots.page_id
        and is_project_member(p.project_id, 'editor')
    )
  );

create policy "snapshots_insert_editor"
  on snapshots for insert
  with check (
    exists (
      select 1 from pages p
      where p.id = snapshots.page_id
        and is_project_member(p.project_id, 'editor')
    )
  );

-- comments: sehen darf jedes Mitglied; schreiben mind. Reviewer; ändern/löschen
-- eigene Kommentare oder (z. B. zum Erledigt-Setzen) Editor/Admin.
create policy "comments_select_member"
  on comments for select
  using (
    exists (
      select 1 from pages p
      where p.id = comments.page_id
        and is_project_member(p.project_id)
    )
  );

create policy "comments_insert_reviewer"
  on comments for insert
  with check (
    author_id = auth.uid()
    and exists (
      select 1 from pages p
      where p.id = comments.page_id
        and is_project_member(p.project_id, 'reviewer')
    )
  );

create policy "comments_update_own_or_editor"
  on comments for update
  using (
    author_id = auth.uid()
    or exists (
      select 1 from pages p
      where p.id = comments.page_id
        and is_project_member(p.project_id, 'editor')
    )
  );

create policy "comments_delete_own_or_editor"
  on comments for delete
  using (
    author_id = auth.uid()
    or exists (
      select 1 from pages p
      where p.id = comments.page_id
        and is_project_member(p.project_id, 'editor')
    )
  );

-- =====================================================================
-- migrations/0002_storage.sql
-- =====================================================================
-- SDG Landingpage-Editor: Storage für Bild-Uploads
-- Einmalig im Supabase SQL Editor ausführen (nach 0001_init.sql).

-- Privater Bucket für Projektbilder (nur über signierte URLs erreichbar).
insert into storage.buckets (id, name, public)
values ('project-images', 'project-images', false)
on conflict (id) do nothing;

-- Zugriff wird über denselben is_project_member-Check wie die übrigen
-- Tabellen geregelt: der erste Ordner im Objektpfad ist die project_id.

create policy "project_images_select"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'project-images'
    and is_project_member(((storage.foldername(name))[1])::uuid)
  );

create policy "project_images_insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'project-images'
    and is_project_member(((storage.foldername(name))[1])::uuid, 'editor')
  );

create policy "project_images_update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'project-images'
    and is_project_member(((storage.foldername(name))[1])::uuid, 'editor')
  );

create policy "project_images_delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'project-images'
    and is_project_member(((storage.foldername(name))[1])::uuid, 'editor')
  );

-- =====================================================================
-- migrations/0003_project_creation.sql
-- =====================================================================
-- Projekte dürfen jetzt von allen angemeldeten Nutzer:innen angelegt werden
-- (nicht mehr nur Admins). Wer ein Projekt anlegt, wird automatisch Editor
-- dieses Projekts. Einmalig im Supabase SQL Editor ausführen.

-- Alte Admin-only-Insert-Policy ersetzen
drop policy if exists "projects_insert_admin" on projects;

create policy "projects_insert_authenticated"
  on projects for insert
  to authenticated
  with check (auth.uid() = created_by);

-- Ersteller:in automatisch als Editor des neuen Projekts eintragen
create or replace function handle_new_project()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.created_by is not null then
    insert into project_members (project_id, user_id, role)
    values (new.id, new.created_by, 'editor')
    on conflict (project_id, user_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_project_created on projects;
create trigger on_project_created
  after insert on projects
  for each row execute function handle_new_project();

-- =====================================================================
-- migrations/0004_direct_user_creation.sql
-- =====================================================================
-- Ermöglicht das direkte Anlegen von Nutzer:innen in der App (mit vom
-- Admin vergebenem Passwort) und das Erzwingen einer Passwortänderung beim
-- ersten Login. Einmalig im Supabase SQL Editor ausführen.

alter table profiles
  add column if not exists must_change_password boolean not null default false;

-- =====================================================================
-- migrations/0005_avatars.sql
-- =====================================================================
-- Profilbilder: Spalte avatar_url + öffentlicher Storage-Bucket "avatars".
-- Einmalig im Supabase SQL Editor ausführen.

alter table profiles
  add column if not exists avatar_url text;

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

-- Jede:r darf nur im eigenen Ordner ({user_id}/...) hoch-/umladen und löschen.
-- Lesen ist öffentlich (public bucket), daher keine Select-Policy nötig.

drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- =====================================================================
-- migrations/0006_user_brands.sql
-- =====================================================================
-- Nutzer:innen können auf bestimmte Marken (Firmen) beschränkt werden.
-- Ist mindestens eine Marke gesetzt, sieht/bearbeitet die Person NUR Projekte
-- dieser Marke(n) - unabhängig von einer Projekt-Zuweisung. Ist keine Marke
-- gesetzt, gilt keine Marken-Einschränkung. Admins sind nie eingeschränkt.
-- Einmalig im Supabase SQL Editor ausführen.

alter table profiles
  add column if not exists brands text[] not null default '{}';

-- is_project_member um die Marken-Einschränkung erweitern. Diese Funktion
-- wird von allen Zugriffsregeln (Projekte, Seiten, Snapshots, Kommentare,
-- Bild-Storage) genutzt, daher wirkt die Einschränkung überall.
create or replace function is_project_member(p_project_id uuid, p_min_role project_role default null)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select
    exists (select 1 from profiles where id = auth.uid() and is_admin)
    or exists (
      select 1
      from project_members pm
      join projects pr on pr.id = pm.project_id
      join profiles pf on pf.id = auth.uid()
      where pm.project_id = p_project_id
        and pm.user_id = auth.uid()
        and (
          p_min_role is null
          or (p_min_role = 'viewer' and pm.role in ('viewer', 'reviewer', 'editor'))
          or (p_min_role = 'reviewer' and pm.role in ('reviewer', 'editor'))
          or (p_min_role = 'editor' and pm.role = 'editor')
        )
        and (cardinality(pf.brands) = 0 or pr.brand = any(pf.brands))
    );
$$;


-- =====================================================================
-- 0007_page_versions.sql  (Versionsverlauf)
-- =====================================================================

create table if not exists page_versions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references pages (id) on delete cascade,
  version_no int not null,
  label text,
  source text not null default 'editor'
    check (source in ('manual', 'editor', 'claude', 'umsetzen', 'import')),
  template_html text not null,
  detected_elements jsonb not null default '[]'::jsonb,
  content_state jsonb not null default '{}'::jsonb,
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists page_versions_page_id_idx on page_versions (page_id);
create unique index if not exists page_versions_page_no_idx
  on page_versions (page_id, version_no);

create or replace function next_page_version_no(p_page_id uuid)
returns int
language sql
security definer
set search_path = public
as $$
  select coalesce(max(version_no), 0) + 1
  from page_versions
  where page_id = p_page_id;
$$;

alter table page_versions enable row level security;

create policy "page_versions_select_member"
  on page_versions for select
  using (
    exists (
      select 1 from pages p
      where p.id = page_versions.page_id
        and is_project_member(p.project_id)
    )
  );

create policy "page_versions_insert_editor"
  on page_versions for insert
  with check (
    exists (
      select 1 from pages p
      where p.id = page_versions.page_id
        and is_project_member(p.project_id, 'editor')
    )
  );

create policy "page_versions_delete_editor"
  on page_versions for delete
  using (
    exists (
      select 1 from pages p
      where p.id = page_versions.page_id
        and is_project_member(p.project_id, 'editor')
    )
  );

-- =====================================================================
-- 0008_ingest_token.sql  (Update-Schlüssel für Claude-Schnittstelle)
-- =====================================================================

alter table projects add column if not exists ingest_token text;

create unique index if not exists projects_ingest_token_idx
  on projects (ingest_token)
  where ingest_token is not null;

-- =====================================================================
-- 0009_notifications.sql  (Mitteilungen)
-- =====================================================================

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  type text not null,
  body text not null,
  project_id uuid references projects (id) on delete cascade,
  comment_id uuid references comments (id) on delete set null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_idx
  on notifications (user_id, read, created_at desc);

alter table notifications enable row level security;

create policy "notifications_select_own"
  on notifications for select
  using (user_id = auth.uid());

create policy "notifications_update_own"
  on notifications for update
  using (user_id = auth.uid());

create policy "notifications_delete_own"
  on notifications for delete
  using (user_id = auth.uid());

-- =====================================================================
-- 0010_comments_snapshot.sql  (Kommentare je Version)
-- =====================================================================

alter table page_versions
  add column if not exists comments_snapshot jsonb not null default '[]'::jsonb;

-- =====================================================================
-- 0011_page_drafts.sql  (KI-Bearbeiten / Entwurf)
-- =====================================================================

create table if not exists page_drafts (
  page_id uuid primary key references pages (id) on delete cascade,
  html text not null,
  messages jsonb not null default '[]'::jsonb,
  updated_by uuid references profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table page_drafts enable row level security;

drop policy if exists "page_drafts_all_editor" on page_drafts;
create policy "page_drafts_all_editor"
  on page_drafts for all
  using (
    exists (
      select 1 from pages p
      where p.id = page_drafts.page_id
        and is_project_member(p.project_id, 'editor')
    )
  )
  with check (
    exists (
      select 1 from pages p
      where p.id = page_drafts.page_id
        and is_project_member(p.project_id, 'editor')
    )
  );

alter table page_versions drop constraint if exists page_versions_source_check;
alter table page_versions
  add constraint page_versions_source_check
  check (source in ('manual', 'editor', 'claude', 'umsetzen', 'import', 'ki'));

-- =====================================================================
-- 0012_ki_assets.sql  (öffentlicher Bilder-Bucket für KI-Bearbeiten)
-- =====================================================================

insert into storage.buckets (id, name, public)
values ('ki-assets', 'ki-assets', true)
on conflict (id) do nothing;

drop policy if exists "ki_assets_insert" on storage.objects;
create policy "ki_assets_insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'ki-assets');

drop policy if exists "ki_assets_read" on storage.objects;
create policy "ki_assets_read"
  on storage.objects for select
  using (bucket_id = 'ki-assets');

alter table profiles add column if not exists name text;

create table if not exists user_brand_roles (
  user_id uuid not null references profiles (id) on delete cascade,
  brand text not null,
  role project_role not null,
  created_at timestamptz not null default now(),
  primary key (user_id, brand)
);

alter table user_brand_roles enable row level security;

drop policy if exists "ubr_select" on user_brand_roles;
create policy "ubr_select" on user_brand_roles for select
  using (user_id = auth.uid() or is_admin());
drop policy if exists "ubr_insert" on user_brand_roles;
create policy "ubr_insert" on user_brand_roles for insert with check (is_admin());
drop policy if exists "ubr_update" on user_brand_roles;
create policy "ubr_update" on user_brand_roles for update using (is_admin());
drop policy if exists "ubr_delete" on user_brand_roles;
create policy "ubr_delete" on user_brand_roles for delete using (is_admin());

-- Zugriff auf ein Projekt: Admin, ODER passende Marken-Rolle, ODER (Alt-Weg)
-- eine explizite Projekt-Mitgliedschaft.
create or replace function is_project_member(p_project_id uuid, p_min_role project_role default null)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select
    is_admin()
    or exists (
      select 1 from user_brand_roles ubr
      join projects pr on pr.id = p_project_id
      where ubr.user_id = auth.uid() and ubr.brand = pr.brand
        and (
          p_min_role is null
          or (p_min_role = 'viewer'   and ubr.role in ('viewer','reviewer','editor'))
          or (p_min_role = 'reviewer' and ubr.role in ('reviewer','editor'))
          or (p_min_role = 'editor'   and ubr.role = 'editor')
        )
    )
    or exists (
      select 1 from project_members pm
      where pm.project_id = p_project_id and pm.user_id = auth.uid()
        and (
          p_min_role is null
          or (p_min_role = 'viewer'   and pm.role in ('viewer','reviewer','editor'))
          or (p_min_role = 'reviewer' and pm.role in ('reviewer','editor'))
          or (p_min_role = 'editor'   and pm.role = 'editor')
        )
    );
$$;

-- Effektive Rolle der eingeloggten Person für ein Projekt (höchste Rolle aus
-- Marken-Rolle und Projekt-Mitgliedschaft), 'editor' für Admins, sonst NULL.
create or replace function effective_project_role(p_project_id uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select case when is_admin() then 'editor'
  else (
    select r.role from (
      select ubr.role::text as role,
        case ubr.role when 'editor' then 3 when 'reviewer' then 2 else 1 end as rank
      from user_brand_roles ubr join projects pr on pr.id = p_project_id
      where ubr.user_id = auth.uid() and ubr.brand = pr.brand
      union all
      select pm.role::text,
        case pm.role when 'editor' then 3 when 'reviewer' then 2 else 1 end
      from project_members pm
      where pm.project_id = p_project_id and pm.user_id = auth.uid()
    ) r order by r.rank desc limit 1
  ) end;
$$;


-- =====================================================================
-- 0014_presence.sql  (Anwesenheit)
-- =====================================================================

alter table profiles add column if not exists last_seen_at timestamptz;


-- =====================================================================
-- 0015_shopify.sql  (Shopify-Anbindung)
-- =====================================================================

create table if not exists shopify_connections (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  shop_domain text not null,
  -- Variante A: App aus dem Dev Dashboard (Client-ID + Secret → Token je 24 h)
  client_id text,
  client_secret text,
  -- Variante B: ältere, direkt im Shopify-Admin angelegte App (shpat_…)
  access_token text,
  -- Passwort der Onlineshop-Seite (solange der Shop nicht live ist)
  storefront_password text,
  -- Zwischengespeichertes Token aus Variante A
  cached_token text,
  cached_token_expires_at timestamptz,
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- RLS an, aber KEINE Policies: Zugriff ausschließlich serverseitig über den
-- Admin-Client (service_role). So gelangen Secrets nie in den Browser.
alter table shopify_connections enable row level security;

-- ---------------------------------------------------------------------
-- Projekte aus Shopify
-- ---------------------------------------------------------------------
alter table projects add column if not exists source text not null default 'file';
alter table projects drop constraint if exists projects_source_check;
alter table projects
  add constraint projects_source_check check (source in ('file', 'shopify'));

alter table projects
  add column if not exists shopify_connection_id uuid
    references shopify_connections (id) on delete set null;
alter table projects add column if not exists shopify_theme_id text;
alter table projects add column if not exists shopify_theme_name text;
alter table projects add column if not exists shopify_path text;
alter table projects add column if not exists shopify_template text;
-- Originalinhalt jeder Theme-Datei, bevor Sites sie zum ersten Mal geändert hat.
alter table projects
  add column if not exists shopify_baseline jsonb not null default '{}'::jsonb;

-- Inhalt der von Sites geänderten Theme-Dateien im jeweiligen Stand.
alter table pages
  add column if not exists shopify_files jsonb not null default '{}'::jsonb;
alter table page_versions add column if not exists shopify_files jsonb;
alter table page_drafts add column if not exists shopify_files jsonb;

-- Quelle „shopify" für Versionen (neu aus dem Shop geladen) zulassen.
alter table page_versions drop constraint if exists page_versions_source_check;
alter table page_versions
  add constraint page_versions_source_check
  check (source in ('manual', 'editor', 'claude', 'umsetzen', 'import', 'ki', 'shopify'));


-- =====================================================================
-- 0016_comment_paths.sql  (Kommentare auf Shop-Unterseiten)
-- =====================================================================

alter table comments add column if not exists page_path text;

-- =====================================================================
-- 0017_comment_anchor.sql  (Kommentare hängen am Element)
-- =====================================================================

alter table comments add column if not exists anchor jsonb;

-- =====================================================================
-- 0018_briefings.sql  (Briefings der Marken)
-- =====================================================================

create table if not exists briefings (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  title text not null,
  article_number text,
  go_live date,
  product_info text not null,
  important text,
  own_text text,
  wants_ai_text boolean not null default true,
  files jsonb not null default '[]'::jsonb,
  kids_transfer_link text,
  inspiration_urls text[] not null default '{}',
  inspiration_note text,
  status text not null default 'neu' check (status in ('neu', 'in_arbeit', 'erledigt')),
  ai_text jsonb,
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table briefings add column if not exists important text;
alter table briefings add column if not exists article_number text;

create index if not exists briefings_created_idx on briefings (created_at desc);

alter table briefings enable row level security;

-- Eigene Briefings sehen; Admins sehen alle.
drop policy if exists "briefings_select" on briefings;
create policy "briefings_select" on briefings for select
  using (created_by = auth.uid() or is_admin());

-- Jede:r Angemeldete darf ein Briefing einreichen (nur im eigenen Namen).
drop policy if exists "briefings_insert" on briefings;
create policy "briefings_insert" on briefings for insert
  with check (created_by = auth.uid());

-- Status und KI-Text pflegen nur Admins.
drop policy if exists "briefings_update" on briefings;
create policy "briefings_update" on briefings for update
  using (is_admin()) with check (is_admin());

-- Löschen: Admins immer, Einreichende solange noch nicht bearbeitet.
drop policy if exists "briefings_delete" on briefings;
create policy "briefings_delete" on briefings for delete
  using (is_admin() or (created_by = auth.uid() and status = 'neu'));

-- Privater Speicher für Fotos und Videos. Hochladen und Abrufen laufen über
-- zeitlich begrenzte Links, die nur der Server ausstellt.
insert into storage.buckets (id, name, public)
values ('briefings', 'briefings', false)
on conflict (id) do nothing;

-- =====================================================================
-- 0019_storage_overview.sql  (Speicher-Übersicht, Größe je Version)
-- =====================================================================

alter table page_versions add column if not exists size_bytes integer
  generated always as (
    octet_length(template_html)
    + coalesce(octet_length(detected_elements::text), 0)
    + coalesce(octet_length(content_state::text), 0)
    + coalesce(octet_length(comments_snapshot::text), 0)
    + coalesce(octet_length(shopify_files::text), 0)
  ) stored;

-- Speicher-Übersicht (nur Admins): Datenbankgröße, Dateien je Speicher und
-- Verbrauch je Projekt.
create or replace function storage_overview()
returns jsonb
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  result jsonb;
begin
  if not is_admin() then
    raise exception 'Nur für Admins';
  end if;

  select jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'buckets', (
      select coalesce(jsonb_agg(jsonb_build_object('bucket', b.bucket_id, 'bytes', b.bytes, 'files', b.files) order by b.bytes desc), '[]'::jsonb)
      from (
        select bucket_id, coalesce(sum((metadata->>'size')::bigint), 0) as bytes, count(*) as files
        from storage.objects
        group by bucket_id
      ) b
    ),
    'projects', (
      select coalesce(jsonb_agg(row_to_json(p)), '[]'::jsonb)
      from (
        select
          pr.id,
          pr.title,
          pr.brand,
          (select coalesce(sum(octet_length(pg.template_html)), 0) from pages pg where pg.project_id = pr.id) as page_bytes,
          (select count(*) from page_versions v join pages pg on pg.id = v.page_id where pg.project_id = pr.id) as versions,
          (select coalesce(sum(v.size_bytes), 0) from page_versions v join pages pg on pg.id = v.page_id where pg.project_id = pr.id) as versions_bytes,
          (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
            where o.bucket_id in ('ki-assets', 'project-images') and o.name like pr.id::text || '/%') as image_bytes
        from projects pr
      ) p
    )
  ) into result;

  return result;
end;
$$;

revoke all on function storage_overview() from public;
grant execute on function storage_overview() to authenticated;

-- 0020_briefing_project.sql  (Briefing mit der daraus gebauten Seite verknüpfen)

alter table briefings add column if not exists project_id uuid references projects (id) on delete set null;
