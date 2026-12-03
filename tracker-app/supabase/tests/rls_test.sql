-- Security + import tests. Run via run_tests.sh (local Postgres, fake Supabase auth).
-- Every public.t(label, condition) must pass or the whole run stops.

create function public.mkrow(o int, p text, ref text, st text, rev text default 'A') returns jsonb
language sql as $$
  select jsonb_build_object('ord', o, 'project', p, 'doc_ref', ref, 'title', 'Title ' || ref, 'revision', rev,
    'status', st, 'submission_date', '2026-11-01', 'comments_due_date', '2026-11-15', 'owner', 'Joel', 'members', 'Jonathan');
$$;

-- ------------------------------------------------------------------ users
do $$
declare n int; ok boolean;
begin
  insert into auth.users (id, email) values
    ('00000000-0000-0000-0000-0000000000a1', 'a1@x.com'), ('00000000-0000-0000-0000-0000000000a2', 'a2@x.com'),
    ('00000000-0000-0000-0000-0000000000a3', 'a3@x.com'), ('00000000-0000-0000-0000-0000000000a4', 'a4@x.com'),
    ('00000000-0000-0000-0000-0000000000a5', 'a5@x.com'), ('00000000-0000-0000-0000-0000000000a6', 'a6@x.com'),
    ('00000000-0000-0000-0000-0000000000b1', 'internal@x.com'),
    ('00000000-0000-0000-0000-0000000000c1', 'external@x.com'),
    ('00000000-0000-0000-0000-0000000000d1', 'inactive@x.com');
  perform public.t('new auth users get a profile', (select count(*) from profiles) = 9);
  perform public.t('new profiles start INACTIVE', (select count(*) from profiles where active) = 0);

  update profiles set role = 'admin', active = true where email in ('a1@x.com','a2@x.com','a3@x.com','a4@x.com','a5@x.com');
  perform public.t('5 admins can be activated', (select count(*) from profiles where role = 'admin' and active) = 5);

  ok := false;
  begin
    update profiles set role = 'admin', active = true where email = 'a6@x.com';
  exception when others then ok := sqlerrm like '%maximum of 5%';
  end;
  perform public.t('6th admin is rejected', ok);

  update profiles set active = true, is_external = false where email = 'internal@x.com';
  update profiles set active = true, is_external = true  where email = 'external@x.com';
end $$;

-- --------------------------------------------------------- projects & access
do $$
declare p1 uuid; p2 uuid;
begin
  select id into p1 from projects where name = 'TCS for C5 South Link Expressway';
  select id into p2 from projects where name = '2026 NLEX FOE Spares';
  perform public.t('seed projects loaded', (select count(*) from projects) = 26);
  insert into project_access values (p1, '00000000-0000-0000-0000-0000000000b1'), (p2, '00000000-0000-0000-0000-0000000000b1'),
                                    (p1, '00000000-0000-0000-0000-0000000000c1');
  insert into project_links (project_id, excel_url, folder_url, external_visible) values
    (p1, 'https://example.sharepoint.com/file1.xlsx', 'https://example.sharepoint.com/folder1', false),
    (p2, 'https://example.sharepoint.com/file2.xlsx', 'https://example.sharepoint.com/folder2', false);
end $$;

-- ------------------------------------------------------------------ import
do $$
declare r jsonb; ok boolean; n int;
        pn1 text := 'TCS for C5 South Link Expressway'; pn2 text := '2026 NLEX FOE Spares'; pn3 text := 'Intercompany Agreement for Inhabit Singapore';
        sts jsonb := '[{"name":"Submitted","court":"Client"},{"name":"Pending Response from client","court":"Client"},{"name":"Approved","court":"Closed"},{"name":"Revised and Resubmit","court":"EGIS"},{"name":"Replied","court":"EGIS"},{"name":"No revision needed","court":"Closed"},{"name":"Approved with comments","court":"EGIS"},{"name":"Cancelled","court":"Closed"}]';
        rows1 jsonb; rows2 jsonb;
begin
  rows1 := jsonb_build_array(
    public.mkrow(1, pn1, 'DOC-001', 'Submitted'), public.mkrow(2, pn1, 'DOC-002', 'Approved'),
    public.mkrow(3, pn2, 'DOC-003', 'Pending Response from client'), public.mkrow(4, pn3, 'DOC-004', 'Submitted'),
    public.mkrow(5, pn1, 'DOC-001', 'Revised and Resubmit'));      -- same ref+rev appears twice (duplicate in Excel)
  rows2 := jsonb_build_array(
    public.mkrow(1, pn1, 'DOC-001', 'Approved'),                    -- status change
    public.mkrow(2, pn1, 'DOC-002', 'Approved'),
    public.mkrow(4, pn3, 'DOC-004', 'Submitted'),
    public.mkrow(5, pn1, 'DOC-001', 'Revised and Resubmit'),
    public.mkrow(6, pn2, 'DOC-005', 'Submitted'));                  -- new; DOC-003 removed

  -- first load as admin a1
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  r := public.import_tracker(jsonb_build_object('file_name', 'test.xlsx', 'due_soon_days', 5, 'statuses', sts, 'rows', rows1));
  perform public.as_super();
  perform public.t('first import ok', (r ->> 'ok')::boolean and (r ->> 'first_load')::boolean);
  perform public.t('first import loads 5 rows (duplicates kept)', (r ->> 'added')::int = 5 and (select count(*) from documents) = 5);
  perform public.t('first load writes NO history (baseline)', (select count(*) from status_history) = 0);
  perform public.t('court values are normalised', (select court from statuses where name = 'Revised and Resubmit') = 'egis');
  perform public.t('due_soon_days updated from file', (select due_soon_days from settings) = 5);
  perform public.t('import is logged', (select count(*) from import_log where file_name = 'test.xlsx' and total_rows = 5) = 1);

  -- dry run changes nothing
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  r := public.import_tracker(jsonb_build_object('file_name', 'test2.xlsx', 'statuses', sts, 'rows', rows2), true);
  perform public.as_super();
  perform public.t('dry run reports counts', (r ->> 'ok')::boolean and (r ->> 'dry_run')::boolean and (r ->> 'added')::int = 1
                    and (r ->> 'removed')::int = 1 and (r ->> 'status_changes')::int = 1 and (r ->> 'updated')::int = 1);
  perform public.t('dry run writes nothing', (select count(*) from documents) = 5
                    and (select count(*) from status_history) = 0
                    and exists (select 1 from documents where doc_ref = 'DOC-003')
                    and (select count(*) from import_log) = 1);

  -- real second import
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  r := public.import_tracker(jsonb_build_object('file_name', 'test2.xlsx', 'statuses', sts, 'rows', rows2));
  perform public.as_super();
  perform public.t('second import counts', (r ->> 'added')::int = 1 and (r ->> 'removed')::int = 1 and (r ->> 'updated')::int = 1
                    and (r ->> 'status_changes')::int = 1 and not (r ->> 'first_load')::boolean);
  perform public.t('removed row is gone, new row present', not exists (select 1 from documents where doc_ref = 'DOC-003')
                    and exists (select 1 from documents where doc_ref = 'DOC-005'));
  perform public.t('status change + new doc are in history', (select count(*) from status_history) = 2
                    and exists (select 1 from status_history where old_status = 'Submitted' and new_status = 'Approved')
                    and exists (select 1 from status_history where old_status is null and new_status = 'Submitted'));
  perform public.t('history records who', (select count(*) from status_history where changed_by_name = 'a1@x.com') = 2);
  perform public.t('unchanged rows are untouched', (select count(*) from documents) = 5);

  -- re-importing the same file changes nothing
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  r := public.import_tracker(jsonb_build_object('file_name', 'test2.xlsx', 'statuses', sts, 'rows', rows2));
  perform public.as_super();
  perform public.t('re-import is a no-op', (r ->> 'added')::int = 0 and (r ->> 'removed')::int = 0 and (r ->> 'updated')::int = 0
                    and (select count(*) from status_history) = 2);

  -- validation failures write nothing
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  r := public.import_tracker(jsonb_build_object('rows', jsonb_build_array(public.mkrow(1, pn1, 'X-1', 'Not A Status'))));
  perform public.t('unknown status rejected', not (r ->> 'ok')::boolean and r -> 'errors' ->> 0 like '%Not A Status%');
  r := public.import_tracker(jsonb_build_object('rows', jsonb_build_array(public.mkrow(1, 'No Such Project', 'X-1', 'Submitted'))));
  perform public.t('unknown project rejected', not (r ->> 'ok')::boolean and r -> 'errors' ->> 0 like '%No Such Project%');
  r := public.import_tracker(jsonb_build_object('rows', '[]'::jsonb));
  perform public.t('empty file rejected (cannot wipe data)', not (r ->> 'ok')::boolean);
  r := public.import_tracker(jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('ord', 1, 'project', pn1, 'doc_ref', '', 'title', '', 'status', ''))));
  perform public.t('missing required fields reported', not (r ->> 'ok')::boolean and (r ->> 'error_count')::int = 3);
  perform public.as_super();
  perform public.t('failed imports changed nothing', (select count(*) from documents) = 5 and (select count(*) from import_log) = 3);
end $$;

-- ------------------------------------------------- who can call the import
do $$
declare ok boolean;
begin
  perform public.as_user('00000000-0000-0000-0000-0000000000b1');
  ok := false;
  begin perform public.import_tracker('{"rows":[]}'::jsonb);
  exception when others then ok := sqlerrm like '%Only admins%'; end;
  perform public.as_super();
  perform public.t('non-admin cannot import', ok);

  perform public.as_anon();
  ok := false;
  begin perform public.import_tracker('{"rows":[]}'::jsonb);
  exception when others then ok := sqlerrm like '%permission denied%'; end;
  perform public.as_super();
  perform public.t('anonymous cannot import', ok);

  update profiles set active = false, role = 'user' where email = 'a2@x.com';
  perform public.as_user('00000000-0000-0000-0000-0000000000a2');
  ok := false;
  begin perform public.import_tracker('{"rows":[]}'::jsonb);
  exception when others then ok := sqlerrm like '%Only admins%'; end;
  perform public.as_super();
  perform public.t('deactivated admin cannot import', ok);
  update profiles set role = 'admin', active = true where email = 'a2@x.com';
end $$;

-- ------------------------------------------------------------- visibility
do $$
declare n int;
begin
  perform public.as_user('00000000-0000-0000-0000-0000000000b1');   -- internal: P1 + P2
  perform public.t('internal user sees only granted documents', (select count(*) from documents) = 4);
  perform public.t('internal user sees only granted projects', (select count(*) from projects) = 2);
  perform public.t('internal user sees links', (select count(*) from project_links) = 2);
  perform public.t('internal user sees only own profile', (select count(*) from profiles) = 1);
  perform public.t('internal user sees own grants only', (select count(*) from project_access) = 2);
  perform public.t('history limited to visible documents', (select count(*) from status_history) = 2);
  perform public.t('internal user reads statuses/settings/import log', (select count(*) from statuses) = 8
                    and (select count(*) from settings) = 1 and (select count(*) from import_log) >= 2);

  perform public.as_user('00000000-0000-0000-0000-0000000000c1');   -- external: P1 only
  perform public.t('external user sees only P1 documents', (select count(*) from documents) = 3
                    and (select count(*) from documents where doc_ref = 'DOC-005') = 0);
  perform public.t('external user sees only P1 project', (select count(*) from projects) = 1);
  perform public.t('external user does NOT see links by default', (select count(*) from project_links) = 0);
  perform public.t('external history limited to P1', (select count(*) from status_history) = 1);

  perform public.as_user('00000000-0000-0000-0000-0000000000d1');   -- inactive
  perform public.t('inactive user sees nothing', (select count(*) from documents) = 0 and (select count(*) from projects) = 0
                    and (select count(*) from statuses) = 0 and (select count(*) from settings) = 0
                    and (select count(*) from import_log) = 0 and (select count(*) from project_links) = 0);

  perform public.as_user('00000000-0000-0000-0000-0000000000a1');   -- admin
  perform public.t('admin sees everything', (select count(*) from documents) = 5 and (select count(*) from projects) = 26
                    and (select count(*) from profiles) = 9 and (select count(*) from project_access) = 3);

  -- admin makes P1 links visible to externals
  update project_links set external_visible = true
   where project_id = (select id from projects where name = 'TCS for C5 South Link Expressway');
  perform public.as_user('00000000-0000-0000-0000-0000000000c1');
  perform public.t('external sees links once admin allows it', (select count(*) from project_links) = 1);
  perform public.as_super();
end $$;

do $$
declare ok boolean; n int;
begin
  perform public.as_anon();
  ok := false;
  begin perform count(*) from documents; exception when others then ok := sqlerrm like '%permission denied%'; end;
  perform public.as_super();
  perform public.t('anonymous cannot read documents', ok);
end $$;

-- ------------------------------------------------------ view-only enforced
do $$
declare ok boolean; n int; uid uuid; stmt text; label text; p3 uuid;
begin
  foreach uid in array array['00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c1']::uuid[] loop
    for stmt, label in
      select * from (values
        ('insert into documents (row_key, project_id, doc_ref, title, status) select ''k'', id, ''Z'', ''Z'', ''Submitted'' from projects limit 1', 'insert document'),
        ('update documents set title = ''hacked''', 'update document'),
        ('delete from documents', 'delete document'),
        ('insert into status_history (document_id, new_status) select id, ''Approved'' from documents limit 1', 'write history'),
        ('update status_history set new_status = ''x''', 'edit history'),
        ('insert into import_log (total_rows, added, updated, removed, status_changes) values (1,1,1,1,1)', 'forge import log'),
        ('update statuses set court = ''closed''', 'edit statuses'),
        ('update settings set due_soon_days = 60', 'edit settings')
      ) v(s, l)
    loop
      perform public.as_user(uid);
      ok := false;
      begin execute stmt; exception when others then ok := sqlerrm like '%permission denied%'; end;
      perform public.as_super();
      perform public.t('non-admin cannot ' || label, ok);
    end loop;

    -- RLS-protected admin tables: attempts must be rejected or touch 0 rows
    select id into p3 from projects where name = 'Intercompany Agreement for Inhabit Singapore';
    perform public.as_user(uid);
    ok := false;
    begin
      insert into project_access (project_id, user_id) values (p3, uid);
    exception when others then ok := sqlerrm like '%row-level security%'; end;
    perform public.as_super();
    perform public.t('non-admin cannot grant themselves access', ok);

    perform public.as_user(uid);
    ok := false;
    begin insert into projects (name) values ('Sneaky'); exception when others then ok := sqlerrm like '%row-level security%'; end;
    perform public.as_super();
    perform public.t('non-admin cannot create projects', ok);

    perform public.as_user(uid);
    update profiles set role = 'admin', active = true where id = uid;
    get diagnostics n = row_count;
    perform public.as_super();
    perform public.t('non-admin cannot promote themselves', n = 0 and (select role from profiles where id = uid) = 'user');

    perform public.as_user(uid);
    update project_links set excel_url = 'https://evil.example' ;
    get diagnostics n = row_count;
    delete from project_access;
    perform public.as_super();
    perform public.t('non-admin cannot edit links or revoke access', n = 0 and (select count(*) from project_access where user_id = uid) >= 1
                      and (select count(*) from project_links where excel_url like '%evil%') = 0);
  end loop;
end $$;

-- ----------------------------------------------------------- admin powers
do $$
declare n int; p3 uuid;
begin
  select id into p3 from projects where name = 'Intercompany Agreement for Inhabit Singapore';
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  insert into project_access values (p3, '00000000-0000-0000-0000-0000000000b1');
  perform public.as_user('00000000-0000-0000-0000-0000000000b1');
  perform public.t('admin grant takes effect immediately', (select count(*) from documents) = 5);
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  delete from project_access where project_id = p3 and user_id = '00000000-0000-0000-0000-0000000000b1';
  perform public.as_user('00000000-0000-0000-0000-0000000000b1');
  perform public.t('admin revoke takes effect immediately', (select count(*) from documents) = 4);

  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  update profiles set active = false where email = 'internal@x.com';
  perform public.as_user('00000000-0000-0000-0000-0000000000b1');
  perform public.t('deactivated user loses all access', (select count(*) from documents) = 0 and (select count(*) from projects) = 0);
  perform public.as_user('00000000-0000-0000-0000-0000000000a1');
  update profiles set active = true where email = 'internal@x.com';

  insert into projects (name, category) values ('New project by admin', 'ACTIVE');
  perform public.t('admin can create projects', exists (select 1 from projects where name = 'New project by admin'));
  perform public.as_super();
end $$;

-- ------------------------------------------------------------ admin guard
do $$
declare ok boolean;
begin
  update profiles set active = false where email in ('a2@x.com', 'a3@x.com', 'a4@x.com', 'a5@x.com');
  perform public.t('admins can be removed while one remains', (select count(*) from profiles where role = 'admin' and active) = 1);
  ok := false;
  begin update profiles set role = 'user' where email = 'a1@x.com';
  exception when others then ok := sqlerrm like '%last active admin%'; end;
  perform public.t('last admin cannot be demoted', ok);
  ok := false;
  begin update profiles set active = false where email = 'a1@x.com';
  exception when others then ok := sqlerrm like '%last active admin%'; end;
  perform public.t('last admin cannot be deactivated', ok);
  ok := false;
  begin delete from auth.users where email = 'a1@x.com';
  exception when others then ok := sqlerrm like '%last active admin%'; end;
  perform public.t('last admin cannot be deleted', ok);
end $$;
