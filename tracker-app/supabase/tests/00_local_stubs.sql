-- LOCAL TEST ONLY. Fakes the pieces of Supabase that the migrations rely on
-- (auth schema, auth.uid(), the anon / authenticated roles). Never run this on Supabase.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon')          then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;

-- test helpers
create table public.test_results (label text, ok boolean);
grant all on public.test_results to public;
create function public.t(label text, ok boolean) returns void language plpgsql as $$
begin
  insert into public.test_results values (label, coalesce(ok, false));
  if not coalesce(ok, false) then raise exception 'FAIL: %', label; end if;
end $$;
create function public.as_user(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), true);
  perform set_config('role', 'authenticated', true);
end $$;
create function public.as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'anon', true);
end $$;
create function public.as_super() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
