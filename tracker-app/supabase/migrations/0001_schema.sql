-- =====================================================================
-- Document Submission & Response Tracker (web viewer)  -  schema + security
-- Run in the Supabase SQL editor (or `supabase db push`).
--
-- Design
--   * The Excel tracker is the SOURCE OF TRUTH. The web app is VIEW-ONLY.
--     Data enters only through public.import_tracker(), which an admin
--     calls after uploading the updated Excel file in the app.
--   * Row Level Security (RLS) is ON for every table. The browser only holds
--     the public "anon" key, so these rules ARE the access control.
--   * Roles: admin (max 5 active) | user (internal or external).
--   * A non-admin sees only the projects an admin granted (project_access).
--   * Links to the Excel file / folder live in project_links and can be
--     hidden from external users per project.
--   * Every auth user gets an INACTIVE profile (no access) until an admin
--     invites / activates them.
-- =====================================================================

create type public.user_role as enum ('admin', 'user');

-- ---------------------------------------------------------------- tables
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text not null,
  full_name    text,
  company      text,
  role         public.user_role not null default 'user',
  active       boolean not null default false,
  is_external  boolean not null default true,
  created_at   timestamptz not null default now()
);
create unique index profiles_email_key on public.profiles (lower(email));

create table public.projects (
  id          uuid primary key default gen_random_uuid(),
  code        text,
  name        text not null unique,
  client      text,
  category    text not null default 'ACTIVE' check (category in ('ACTIVE', 'INACTIVE', 'SPARES')),
  created_at  timestamptz not null default now()
);

create table public.project_links (
  project_id        uuid primary key references public.projects (id) on delete cascade,
  excel_url         text check (excel_url  is null or excel_url  ~* '^https?://'),
  folder_url        text check (folder_url is null or folder_url ~* '^https?://'),
  external_visible  boolean not null default false
);

create table public.project_access (
  project_id  uuid not null references public.projects (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  primary key (project_id, user_id)
);
create index project_access_user_idx on public.project_access (user_id);

-- Status list (mirrors the Excel "Lists" tab). court = whose turn: client | egis | closed
create table public.statuses (
  name        text primary key,
  court       text not null check (court in ('client', 'egis', 'closed')),
  sort_order  int  not null default 100
);

create table public.settings (
  id              boolean primary key default true check (id),
  due_soon_days   int not null default 7 check (due_soon_days between 0 and 60)
);

create table public.documents (
  id                  uuid primary key default gen_random_uuid(),
  row_key             text not null unique,           -- stable identity used to diff uploads
  project_id          uuid not null references public.projects (id) on delete restrict,
  doc_ref             text not null,
  title               text not null,
  revision            text,
  copy_type           text,
  doc_type            text,
  sub_area            text,
  transmittal_no      text,
  submission_date     date,
  issued_for          text,
  comments_due_date   date,          -- client must comment by
  response_date       date,          -- client actually responded
  status              text not null references public.statuses (name) on update cascade,
  reply_due_date      date,          -- EGIS must reply by
  reply_date          date,          -- EGIS actually replied
  update_target_date  date,
  owner               text,
  members             text,
  remarks             text,
  sort_order          int not null default 0,
  updated_at          timestamptz not null default now()
);
create index documents_project_idx on public.documents (project_id);

create table public.status_history (
  id               bigint generated always as identity primary key,
  document_id      uuid not null references public.documents (id) on delete cascade,
  changed_at       timestamptz not null default now(),
  changed_by       uuid,
  changed_by_name  text,
  old_status       text,
  new_status       text not null
);
create index status_history_doc_idx on public.status_history (document_id, changed_at desc);

create table public.import_log (
  id                bigint generated always as identity primary key,
  imported_at       timestamptz not null default now(),
  imported_by       uuid,
  imported_by_name  text,
  file_name         text,
  total_rows        int not null,
  added             int not null,
  updated           int not null,
  removed           int not null,
  status_changes    int not null
);

-- ------------------------------------------------------ helper functions
-- SECURITY DEFINER so the checks work without recursing through RLS.
create function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active);
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and role = 'admin');
$$;

create function public.is_external() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_external from public.profiles where id = auth.uid() and active), true);
$$;

create function public.has_access(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1
    from public.project_access pa
    join public.profiles p on p.id = pa.user_id
    where pa.project_id = pid and pa.user_id = auth.uid() and p.active
  );
$$;

-- ---------------------------------------------------------------- triggers
-- 1) every new auth user gets an INACTIVE profile
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, company)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'company')
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2) at most 5 active admins, and never zero
create function public.guard_admins() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(727005);
  if tg_op in ('INSERT', 'UPDATE') and new.role = 'admin' and new.active then
    select count(*) into n from public.profiles where role = 'admin' and active and id <> new.id;
    if n >= 5 then
      raise exception 'Admin limit reached: a maximum of 5 active admins is allowed.';
    end if;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.role = 'admin' and old.active then
    if tg_op = 'DELETE' or not (new.role = 'admin' and new.active) then
      select count(*) into n from public.profiles where role = 'admin' and active and id <> old.id;
      if n = 0 then
        raise exception 'Cannot remove the last active admin.';
      end if;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger guard_admins
  before insert or update or delete on public.profiles
  for each row execute function public.guard_admins();

-- ------------------------------------------------------ row level security
alter table public.profiles       enable row level security;
alter table public.projects       enable row level security;
alter table public.project_links  enable row level security;
alter table public.project_access enable row level security;
alter table public.statuses       enable row level security;
alter table public.settings       enable row level security;
alter table public.documents      enable row level security;
alter table public.status_history enable row level security;
alter table public.import_log     enable row level security;

-- profiles: you see yourself; admins see and manage everyone
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- projects: only those you have access to; admins manage
create policy projects_select on public.projects for select to authenticated using (public.has_access(id));
create policy projects_admin_insert on public.projects for insert to authenticated with check (public.is_admin());
create policy projects_admin_update on public.projects for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy projects_admin_delete on public.projects for delete to authenticated using (public.is_admin());

-- links: need project access AND (internal user OR link marked visible to externals)
create policy links_select on public.project_links for select to authenticated
  using (public.is_admin() or (public.has_access(project_id) and (external_visible or not public.is_external())));
create policy links_admin_insert on public.project_links for insert to authenticated with check (public.is_admin());
create policy links_admin_update on public.project_links for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy links_admin_delete on public.project_links for delete to authenticated using (public.is_admin());

-- project_access: you see your own grants; admins manage all
create policy access_select on public.project_access for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy access_admin_insert on public.project_access for insert to authenticated with check (public.is_admin());
create policy access_admin_delete on public.project_access for delete to authenticated using (public.is_admin());

-- statuses / settings: any active user reads (written only by import_tracker)
create policy statuses_select on public.statuses for select to authenticated using (public.is_active());
create policy settings_select on public.settings for select to authenticated using (public.is_active());

-- documents + history: read-only, only for projects you can access
create policy documents_select on public.documents for select to authenticated
  using (public.has_access(project_id));
create policy history_select on public.status_history for select to authenticated
  using (exists (select 1 from public.documents d where d.id = document_id));

-- import log: any active user can see when data was last refreshed
create policy import_log_select on public.import_log for select to authenticated using (public.is_active());

-- ----------------------------------------------------------------- grants
revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
grant update on public.profiles to authenticated;                                  -- RLS: admin only
grant insert, update, delete on public.projects, public.project_links to authenticated;  -- RLS: admin only
grant insert, delete on public.project_access to authenticated;                    -- RLS: admin only

-- ------------------------------------------------------------ seed values
insert into public.statuses (name, court, sort_order) values
  ('Submitted',                    'client', 1),
  ('Pending Response from client', 'client', 2),
  ('Approved',                     'closed', 3),
  ('Revised and Resubmit',         'egis',   4),
  ('Replied',                      'egis',   5),
  ('No revision needed',           'closed', 6),
  ('Approved with comments',       'egis',   7),
  ('Cancelled',                    'closed', 8);

insert into public.settings (id, due_soon_days) values (true, 7);
