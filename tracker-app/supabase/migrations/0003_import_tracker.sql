-- =====================================================================
-- public.import_tracker(payload, dry_run)
--
-- The ONLY way document data enters the app. Called by an admin after they
-- upload the updated Excel file (the browser parses the file and sends JSON).
--
--   payload = {
--     file_name, due_soon_days,
--     projects : [{code, name, client, category}],          -- Excel "Projects" tab
--     statuses : [{name, court, sort_order}],               -- Excel "Lists" tab
--     rows     : [{ord, project, doc_ref, title, revision, copy_type, doc_type,
--                  sub_area, transmittal_no, submission_date, issued_for,
--                  comments_due_date, response_date, status, reply_due_date,
--                  reply_date, update_target_date, owner, members, remarks}]
--   }
--
--   dry_run = true  -> validates and returns the counts, writes NOTHING.
--   dry_run = false -> replaces the document snapshot with the file's content:
--                      added / changed / removed rows, status changes are
--                      written to status_history, and the upload is logged.
--
--   Returns {ok:false, errors:[...]} when the file has problems (nothing written).
-- =====================================================================
create function public.import_tracker(payload jsonb, dry_run boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid       uuid := auth.uid();
  v_name      text;
  v_have_st   boolean := jsonb_array_length(coalesce(payload -> 'statuses', '[]'::jsonb)) > 0;
  v_due       int := nullif(payload ->> 'due_soon_days', '')::int;
  v_total     int;
  v_err_n     int;
  v_first     boolean := false;
  v_added     int := 0;
  v_updated   int := 0;
  v_removed   int := 0;
  v_changes   int := 0;
  v_newproj   int := 0;
begin
  if not public.is_admin() then
    raise exception 'Only admins can import data.';
  end if;
  select coalesce(nullif(full_name, ''), email) into v_name from public.profiles where id = v_uid;

  drop table if exists _pr, _st, _in, _in2, _err;
  create temp table _err (msg text) on commit drop;

  create temp table _pr on commit drop as
  select nullif(trim(x ->> 'code'), '')   as code,
         trim(x ->> 'name')               as name,
         nullif(trim(x ->> 'client'), '') as client,
         case when upper(trim(x ->> 'category')) in ('ACTIVE', 'INACTIVE', 'SPARES')
              then upper(trim(x ->> 'category')) else 'ACTIVE' end as category
  from jsonb_array_elements(coalesce(payload -> 'projects', '[]'::jsonb)) x
  where nullif(trim(x ->> 'name'), '') is not null;

  create temp table _st on commit drop as
  select trim(t.x ->> 'name') as name,
         lower(trim(t.x ->> 'court')) as court,
         coalesce((t.x ->> 'sort_order')::int, t.n::int) as sort_order
  from jsonb_array_elements(coalesce(payload -> 'statuses', '[]'::jsonb)) with ordinality as t(x, n)
  where nullif(trim(t.x ->> 'name'), '') is not null;

  create temp table _in on commit drop as
  select (x ->> 'ord')::int                         as ord,
         trim(x ->> 'project')                      as project_name,
         trim(x ->> 'doc_ref')                      as doc_ref,
         trim(x ->> 'title')                        as title,
         nullif(trim(x ->> 'revision'), '')         as revision,
         nullif(trim(x ->> 'copy_type'), '')        as copy_type,
         nullif(trim(x ->> 'doc_type'), '')         as doc_type,
         nullif(trim(x ->> 'sub_area'), '')         as sub_area,
         nullif(trim(x ->> 'transmittal_no'), '')   as transmittal_no,
         nullif(x ->> 'submission_date', '')::date  as submission_date,
         nullif(trim(x ->> 'issued_for'), '')       as issued_for,
         nullif(x ->> 'comments_due_date', '')::date as comments_due_date,
         nullif(x ->> 'response_date', '')::date    as response_date,
         trim(x ->> 'status')                       as status,
         nullif(x ->> 'reply_due_date', '')::date   as reply_due_date,
         nullif(x ->> 'reply_date', '')::date       as reply_date,
         nullif(x ->> 'update_target_date', '')::date as update_target_date,
         nullif(trim(x ->> 'owner'), '')            as owner,
         nullif(trim(x ->> 'members'), '')          as members,
         nullif(trim(x ->> 'remarks'), '')          as remarks
  from jsonb_array_elements(coalesce(payload -> 'rows', '[]'::jsonb)) x;

  select count(*) into v_total from _in;

  -- ------------------------------------------------------------ validation
  if v_total = 0 then
    insert into _err values ('No document rows were found in the file, so nothing was imported.');
  end if;
  insert into _err select format('Row %s: Project is empty', ord)        from _in where coalesce(project_name, '') = '';
  insert into _err select format('Row %s: Document Ref. No. is empty', ord) from _in where coalesce(doc_ref, '') = '';
  insert into _err select format('Row %s: Document Title is empty', ord) from _in where coalesce(title, '') = '';
  insert into _err select format('Row %s: Status is empty', ord)         from _in where coalesce(status, '') = '';
  insert into _err
    select format('Row %s: project "%s" is not in the Projects tab of the Excel file', ord, project_name)
    from _in
    where coalesce(project_name, '') <> ''
      and project_name not in (select name from _pr union select name from public.projects);
  insert into _err
    select format('Row %s: status "%s" is not in the Lists tab of the Excel file', ord, status)
    from _in
    where coalesce(status, '') <> ''
      and status not in (select name from _st union select name from public.statuses where not v_have_st);
  insert into _err select format('Status "%s": whose court must be Client, EGIS or Closed', name)
    from _st where court not in ('client', 'egis', 'closed');

  select count(*) into v_err_n from _err;
  if v_err_n > 0 then
    return jsonb_build_object(
      'ok', false,
      'error_count', v_err_n,
      'errors', (select coalesce(jsonb_agg(msg), '[]'::jsonb) from (select msg from _err limit 100) e)
    );
  end if;

  -- ------------------------------------------------- apply (or preview)
  begin
    select not exists (select 1 from public.documents) into v_first;
    select count(*) into v_newproj from _pr where name not in (select name from public.projects);

    insert into public.projects (code, name, client, category)
    select code, name, client, category from _pr
    on conflict (name) do update
      set code = excluded.code, client = excluded.client, category = excluded.category;

    if v_have_st then
      insert into public.statuses (name, court, sort_order)
      select name, court, sort_order from _st
      on conflict (name) do update set court = excluded.court, sort_order = excluded.sort_order;
    end if;
    if v_due between 0 and 60 then
      update public.settings set due_soon_days = v_due where id;
    end if;

    create temp table _in2 on commit drop as
    select i.*, p.id as project_id,
           p.id::text || '|' || lower(i.doc_ref) || '|' || coalesce(lower(i.revision), '') || '|'
             || coalesce(lower(i.transmittal_no), '') || '|'
             || (row_number() over (
                   partition by p.id, lower(i.doc_ref), coalesce(lower(i.revision), ''), coalesce(lower(i.transmittal_no), '')
                   order by i.ord))::text as row_key
    from _in i join public.projects p on p.name = i.project_name;

    select count(*) into v_added   from _in2 where row_key not in (select row_key from public.documents);
    select count(*) into v_removed from public.documents where row_key not in (select row_key from _in2);
    select count(*) into v_updated
      from public.documents d join _in2 i using (row_key)
      where (d.project_id, d.doc_ref, d.title, d.revision, d.copy_type, d.doc_type, d.sub_area, d.transmittal_no,
             d.submission_date, d.issued_for, d.comments_due_date, d.response_date, d.status, d.reply_due_date,
             d.reply_date, d.update_target_date, d.owner, d.members, d.remarks)
            is distinct from
            (i.project_id, i.doc_ref, i.title, i.revision, i.copy_type, i.doc_type, i.sub_area, i.transmittal_no,
             i.submission_date, i.issued_for, i.comments_due_date, i.response_date, i.status, i.reply_due_date,
             i.reply_date, i.update_target_date, i.owner, i.members, i.remarks);
    select count(*) into v_changes
      from public.documents d join _in2 i using (row_key)
      where d.status is distinct from i.status;

    -- 1) history for status changes (before the update overwrites the old status)
    insert into public.status_history (document_id, changed_by, changed_by_name, old_status, new_status)
    select d.id, v_uid, v_name, d.status, i.status
    from public.documents d join _in2 i using (row_key)
    where d.status is distinct from i.status;

    -- 2) update existing rows
    update public.documents d set
      project_id = i.project_id, doc_ref = i.doc_ref, title = i.title, revision = i.revision,
      copy_type = i.copy_type, doc_type = i.doc_type, sub_area = i.sub_area, transmittal_no = i.transmittal_no,
      submission_date = i.submission_date, issued_for = i.issued_for, comments_due_date = i.comments_due_date,
      response_date = i.response_date, status = i.status, reply_due_date = i.reply_due_date,
      reply_date = i.reply_date, update_target_date = i.update_target_date, owner = i.owner,
      members = i.members, remarks = i.remarks, sort_order = i.ord,
      updated_at = case
        when (d.project_id, d.doc_ref, d.title, d.revision, d.copy_type, d.doc_type, d.sub_area, d.transmittal_no,
              d.submission_date, d.issued_for, d.comments_due_date, d.response_date, d.status, d.reply_due_date,
              d.reply_date, d.update_target_date, d.owner, d.members, d.remarks)
             is distinct from
             (i.project_id, i.doc_ref, i.title, i.revision, i.copy_type, i.doc_type, i.sub_area, i.transmittal_no,
              i.submission_date, i.issued_for, i.comments_due_date, i.response_date, i.status, i.reply_due_date,
              i.reply_date, i.update_target_date, i.owner, i.members, i.remarks)
        then now() else d.updated_at end
    from _in2 i
    where d.row_key = i.row_key;

    -- 3) insert new rows (+ history, except on the very first load = baseline)
    with ins as (
      insert into public.documents (row_key, project_id, doc_ref, title, revision, copy_type, doc_type, sub_area,
        transmittal_no, submission_date, issued_for, comments_due_date, response_date, status, reply_due_date,
        reply_date, update_target_date, owner, members, remarks, sort_order)
      select row_key, project_id, doc_ref, title, revision, copy_type, doc_type, sub_area,
        transmittal_no, submission_date, issued_for, comments_due_date, response_date, status, reply_due_date,
        reply_date, update_target_date, owner, members, remarks, ord
      from _in2
      where row_key not in (select row_key from public.documents)
      returning id, status
    )
    insert into public.status_history (document_id, changed_by, changed_by_name, old_status, new_status)
    select id, v_uid, v_name, null, status from ins where not v_first;

    -- 4) remove rows that are no longer in the Excel file
    delete from public.documents where row_key not in (select row_key from _in2);

    -- 5) drop statuses no longer in the file (only if unused)
    if v_have_st then
      delete from public.statuses s
      where s.name not in (select name from _st)
        and not exists (select 1 from public.documents d where d.status = s.name);
    end if;

    if dry_run then
      raise exception 'dry run' using errcode = 'P0099';   -- rolls back everything above
    end if;
  exception
    when sqlstate 'P0099' then
      null;
  end;

  if not dry_run then
    insert into public.import_log (imported_by, imported_by_name, file_name, total_rows, added, updated, removed, status_changes)
    values (v_uid, v_name, payload ->> 'file_name', v_total, v_added, v_updated, v_removed, v_changes);
  end if;

  return jsonb_build_object(
    'ok', true, 'dry_run', dry_run, 'first_load', v_first,
    'total', v_total, 'added', v_added, 'updated', v_updated, 'removed', v_removed,
    'status_changes', v_changes, 'new_projects', v_newproj
  );
end $$;

revoke all on function public.import_tracker(jsonb, boolean) from public, anon;
grant execute on function public.import_tracker(jsonb, boolean) to authenticated;
