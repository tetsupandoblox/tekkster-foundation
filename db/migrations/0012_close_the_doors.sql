-- 0012_close_the_doors.sql — foundation 0.8.2. Each section stands alone, numbered, and says what is true after it.
--   1. The server (service_role) holds no right on the guest list, on the table (foundation.members) or the view
--      (public.members). It reads and changes guests only through the foundation's own functions.
--   2. The change path accepts only a direct call: request_change runs only when the statement the caller sent is itself
--      the call, with nothing in between.
--   3. The change path's lock is the log's own: every change locks foundation.change_log in EXCLUSIVE mode to the end of
--      its transaction (take_change_lock), and only the log's owner may lock it so.
-- 0001-0011 are applied live and never change.
-- SUNSET(leaving-supabase): the statements name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. The server holds no right on the guest list ─────────────────────────────────────────────────────────
-- A correction to 0008 (its section 6, lines 700-703): 0008 said the server keeps its rights through the view; from here
-- it does not. The server holds no right on the guest list, table or view, column rights included. The foundation's own
-- functions, as their owner, read and change it. The identity check pins this from 0.8.2 (check 7b).
-- "all" covers every right the owner gave, MAINTAIN included, and each column right with it.
-- Postgres 17 or newer: MAINTAIN is a Postgres 17 right, named here and in the check below (live is 17.12).
revoke all on foundation.members from service_role;
revoke all on public.members from service_role;
-- Visitors and signed-in people hold no MAINTAIN on the guest list either (0008's list predates Postgres 17).
revoke maintain on foundation.members from public, anon, authenticated;
revoke maintain on public.members from public, anon, authenticated;
-- As in 0008: if a right here was given by anyone but the owner, stop, with nothing applied, naming it; whoever gave it
-- takes it back, then this runs again. Signed-in people still read (their own row, by the read rule), so SELECT is asked
-- about the server only.
do $check$
declare
  held text;
begin
  select string_agg(r || ' ' || p || ' on ' || t, ', ' order by t, r, p) into held
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) r,
         unnest(array['foundation.members', 'public.members']) t,
         unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
   where (p <> 'SELECT' or r = 'service_role')
     and (has_table_privilege(r, t, p) or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') and has_any_column_privilege(r, t, p)));
  if held is not null then
    raise exception 'foundation 0012: the server must hold no right on the guest list, and nobody but its owner may change it directly, but these rights are still held (given by someone other than the table owner): %. Take them back as whoever gave them, then run this again.', held;
  end if;
end $check$;

-- ── 2. The change path accepts only a direct call ──────────────────────────────────────────────────────────
-- A change is asked for in one of two shapes, and request_change now refuses anything else (42501): the statement the
-- caller sent must itself be the call, with no trigger, function, rule or table rule in between.
-- Three tests, and all three must hold:
--   a. no trigger is running (pg_trigger_depth() is 0);
--   b. the statement's text (current_query()) starts in one of the two shapes and calls "public"."request_change"(
--      (direct_change_text, below);
--   c. the call stack is exactly a direct call's: this check, inside the inner request_change's statement 2, inside the
--      doorway's statement 1. Nothing more, nothing less. (Postgres names a SQL function without its schema here, so the
--      stack alone can't tell two functions of the same name apart: b does.)
-- If Supabase's API ever words its call differently, every change is refused: see docs/database.md, "If every change in
-- Ostiarch is refused". The repair replaces direct_change_text only.

-- Does this statement text call public.request_change directly? Two shapes are accepted, matched from the start up to
-- the call and never past it:
--   - Supabase's API (PostgREST 12+, as captured on scratch on 20 Dec 2026): a placeholder ($1) or a constant (1) may stand
--     where the captured text has one, so every number, placeholder and quoted constant is read as one "?" first;
--   - select public.request_change( at the very start (the foundation's own scripts and suites).
-- The exact name: request_change2( or a table called request_change is not a call.
create or replace function foundation.direct_change_text(p_text text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    p_text ~ '^select public\.request_change\('
    or starts_with(regexp_replace(p_text, '\$[0-9]+|\m[0-9]+\M|''(?:[^'']|'''')*''', '?', 'g'),
         'WITH pgrst_source AS (SELECT pgrst_call.pgrst_scalar FROM (SELECT ? AS json_data) pgrst_payload, LATERAL (SELECT "kind", "app", "detail" FROM json_to_record(pgrst_payload.json_data) AS _("kind" text, "app" text, "detail" jsonb) LIMIT ?) pgrst_body , LATERAL (SELECT "public"."request_change"('),
    false)
$$;

-- Refuses (42501) unless the change was asked for directly. Called by request_change only, right after the isolation
-- check. Each test sits on its own line. The stack below is a direct call's, as Postgres 17 words it in English (measured
-- on scratch, 20 Dec 2026): this check (line 5 is the get diagnostics line, so keep the lines above it as they are),
-- inside the inner request_change's statement 2, inside the doorway's statement 1. Anything in between adds a line.
create or replace function foundation.require_direct_change()
returns void language plpgsql set search_path = '' as $$
declare
  stack text;
begin
  get diagnostics stack = pg_context;
  if pg_trigger_depth() <> 0
     or not foundation.direct_change_text(current_query())
     or stack is distinct from E'PL/pgSQL function foundation.require_direct_change() line 5 at GET DIAGNOSTICS\n'
                               'SQL function "request_change" statement 2\n'
                               'SQL function "request_change" statement 1' then
    raise exception using errcode = '42501', message = 'Not allowed: a change must be asked for directly, not from inside another statement.';
  end if;
end $$;

-- The one change path, re-created (0011's, with require_direct_change after the isolation check; every other line unchanged).
-- Refuses other isolation levels, then anything not asked for directly, then strangers (before the lock, so nobody who
-- isn't a guest can queue on it). Takes the log's lock, so two changes never interleave; then hands the request to its
-- kind. Setting values are designed, not built (§5.10): refused. Any other kind: refused.
create or replace function foundation.request_change(kind text, app text, detail jsonb)
returns bigint language sql security definer set search_path = '' as $$
  select foundation.require_read_committed();
  select foundation.require_direct_change();
  select foundation.refuse_change('Not allowed: only a current guest can ask for a change.') where foundation.caller_member_id() is null;
  select pg_advisory_xact_lock(hashtext('foundation.change_log'));
  select case $1
    when 'whitelist' then foundation.apply_whitelist($2, $3)
    when 'set_role' then foundation.apply_set_role($2, $3)
    when 'remove_from_guest_list' then foundation.apply_remove_from_guest_list($2, $3)
    when 'leave' then foundation.apply_leave($2, $3)
    when 'new_role' then foundation.apply_new_role($2, $3)
    when 'role_capability' then foundation.apply_role_capability($2, $3)
    when 'add_app' then foundation.apply_add_app($2, $3)
    when 'transfer_app_owner' then foundation.apply_transfer_app_owner($2, $3)
    when 'set_app_address' then foundation.apply_set_app_address($2, $3)
    when 'request_role' then foundation.apply_request_role($2, $3)
    when 'cancel_request' then foundation.apply_cancel_request($2, $3)
    when 'leave_app' then foundation.apply_leave_app($2, $3)
    when 'decide_request' then foundation.apply_decide_request($2, $3)
    when 'abstain_request' then foundation.apply_abstain_request($2, $3)
    when 'setting' then foundation.refuse_change('App settings can''t be changed yet: not yet (design §5.10).')
    else foundation.refuse_change('Not allowed: unknown kind of change.')
  end
$$;

-- Nobody but their owner calls these. (create or replace keeps a function's rights; taken back again anyway, so this
-- section says on its own who may call what.) The doorway public.request_change is 0008's, unchanged.
revoke execute on function foundation.direct_change_text(text), foundation.require_direct_change(),
  foundation.request_change(text, text, jsonb)
  from public, anon, authenticated, service_role;

-- ── 3. The change path's lock is the log's own ─────────────────────────────────────────────────────────────
-- Every change takes one lock, held to the end of its transaction, so two changes never interleave and the log's ids
-- follow its chain. From here that lock is on the log's table itself: EXCLUSIVE mode, which every other writer of the
-- log waits for and a plain read does not. Only the log's owner may take a lock of that kind on the table: nobody else
-- holds a right on it (0008 took every right back; MAINTAIN, which also lets its holder lock a table, is named again
-- below). Taken by request_change (strangers are refused before it), by log_change and by apply_declare.
-- Note for whoever reads pg_locks: the lock shows as ExclusiveLock on foundation.change_log, not as an advisory lock.
create or replace function foundation.take_change_lock()
returns void language sql set search_path = '' as $$
  lock table foundation.change_log in exclusive mode
$$;

-- The one writer (0008's, with only the lock line changed). Its callers hold foundation.take_change_lock() before calling it.
create or replace function foundation.log_change(kind text, app text, subject uuid, detail jsonb)
returns bigint language sql set search_path = '' as $$
  select foundation.require_read_committed();
  select foundation.take_change_lock();
  insert into foundation.change_log (actor, kind, app, subject, detail)
  values (case when $1 = 'declare' then null else foundation.caller_member_id() end, $1, $2, $3, coalesce($4, '{}'::jsonb))
  returning id;
$$;

-- declare() (0008's, with only the lock line changed).
create or replace function foundation.apply_declare(p_app text, p_declaration jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  owner_role text := p_app || '_owner';
  stepped text := current_setting('role');
  item jsonb;
  item_name text;
  item_label text;
  item_rank integer;
  default_role text;
  added integer := 0;
  added_roles jsonb := '[]';
  added_caps jsonb := '[]';
  allowed boolean := false;
begin
  perform foundation.require_read_committed();
  -- Nested, so pg_has_role never runs for a role that doesn't exist; a null anywhere reads as "not allowed".
  -- SUNSET(leaving-supabase): session_user is the login the connection was made with; if a pooler reports it in another form, this names the wrong role (register entry 10).
  if owner_role is not null and exists (select 1 from pg_catalog.pg_roles r where r.rolname = owner_role) then
    allowed := coalesce(pg_has_role(session_user, owner_role::name, 'MEMBER'), false)
      and (stepped = 'none' or coalesce(pg_has_role(stepped::name, owner_role::name, 'MEMBER'), false));
  end if;
  if not coalesce(allowed, false) then
    raise exception using errcode = '42501',
      message = 'Not allowed: only ' || coalesce(owner_role, 'an app''s own database owner') || ' declares names for ' || coalesce(p_app, 'an app') || '.';
  end if;
  if not exists (select 1 from foundation.apps a where a.id = p_app) then
    raise exception using errcode = '22023', message = 'There is no app ' || p_app || ' to declare for.';
  end if;
  if jsonb_typeof(p_declaration) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'A declaration is an object: capabilities, roles, parts, settings.';
  end if;
  if exists (select 1 from jsonb_object_keys(p_declaration) k where not (k = any (array['capabilities', 'roles', 'parts', 'settings']))) then
    raise exception using errcode = '22023', message = 'A declaration has only capabilities, roles, parts and settings.';
  end if;
  if jsonb_typeof(coalesce(p_declaration -> 'parts', '[]')) <> 'array' or jsonb_array_length(coalesce(p_declaration -> 'parts', '[]')) > 0 then
    raise exception using errcode = '42501', message = 'Not allowed: parts can''t be declared yet: not yet (design §6.2a; a later phase).';
  end if;
  if jsonb_typeof(coalesce(p_declaration -> 'settings', '[]')) <> 'array' or jsonb_array_length(coalesce(p_declaration -> 'settings', '[]')) > 0 then
    raise exception using errcode = '42501', message = 'Not allowed: settings can''t be declared yet: not yet (design §5.10).';
  end if;
  perform foundation.take_change_lock();
  -- Roles first, so a capability's default roles may name one declared alongside it.
  for item in select e from jsonb_array_elements(coalesce(p_declaration -> 'roles', '[]')) e loop
    item_name := item ->> 'name';
    item_label := trim(item ->> 'label');
    item_rank := (item ->> 'rank')::integer;
    if item_name = any (array['app_owner', 'admin', 'member']) then
      raise exception using errcode = '42501', message = 'Not allowed: ' || item_name || ' is a built-in role; declare adds only an app''s own names.';
    end if;
    if item_name is null or item_name !~ '^[a-z][a-z0-9_]*$' or item_label is null or item_label = '' or item_rank is null or item_rank >= 100 then
      raise exception using errcode = '22023', message = 'Each declared role needs a name (lower case, digits, _), a label and a rank below 100.';
    end if;
    insert into foundation.roles (app, role, label, rank) values (p_app, item_name, item_label, item_rank) on conflict do nothing;
    if found then
      added := added + 1;
      added_roles := added_roles || to_jsonb(item_name);
    end if;
  end loop;
  for item in select e from jsonb_array_elements(coalesce(p_declaration -> 'capabilities', '[]')) e loop
    item_name := item ->> 'name';
    item_label := trim(item ->> 'label');
    if item_name = any (array['use', 'manage_people', 'manage_roles', 'read_log', 'manage_apps', 'manage_guest_list']) then
      raise exception using errcode = '42501', message = 'Not allowed: ' || item_name || ' is a built-in capability; declare adds only an app''s own names.';
    end if;
    if item_name is null or item_name !~ '^[a-z][a-z0-9_]*$' or item_label is null or item_label = '' then
      raise exception using errcode = '22023', message = 'Each declared capability needs a name (lower case, digits, _) and a label.';
    end if;
    insert into foundation.capabilities (app, capability, label) values (p_app, item_name, item_label) on conflict do nothing;
    if found then
      added := added + 1;
      insert into foundation.role_capabilities (app, role, capability) values (p_app, 'app_owner', item_name);
      for default_role in select distinct d from jsonb_array_elements_text(coalesce(item -> 'defaultRoles', '[]')) d loop
        if not exists (select 1 from foundation.roles ro where ro.app = p_app and ro.role = default_role) then
          raise exception using errcode = '22023', message = 'defaultRoles names no role of ' || p_app || ': ' || default_role || '.';
        end if;
        insert into foundation.role_capabilities (app, role, capability) values (p_app, default_role, item_name) on conflict do nothing;
      end loop;
      added_caps := added_caps || jsonb_build_object('name', item_name, 'defaultRoles', coalesce(item -> 'defaultRoles', '[]'));
    end if;
  end loop;
  if added > 0 then
    perform foundation.log_change('declare', p_app, null, jsonb_build_object('roles', added_roles, 'capabilities', added_caps));
  end if;
  return added;
end $$;

-- The one change path (section 2's, with only the lock line changed). Same order: other isolation levels, then anything
-- not asked for directly, then strangers, all refused before the lock; then the lock; then the kind.
create or replace function foundation.request_change(kind text, app text, detail jsonb)
returns bigint language sql security definer set search_path = '' as $$
  select foundation.require_read_committed();
  select foundation.require_direct_change();
  select foundation.refuse_change('Not allowed: only a current guest can ask for a change.') where foundation.caller_member_id() is null;
  select foundation.take_change_lock();
  select case $1
    when 'whitelist' then foundation.apply_whitelist($2, $3)
    when 'set_role' then foundation.apply_set_role($2, $3)
    when 'remove_from_guest_list' then foundation.apply_remove_from_guest_list($2, $3)
    when 'leave' then foundation.apply_leave($2, $3)
    when 'new_role' then foundation.apply_new_role($2, $3)
    when 'role_capability' then foundation.apply_role_capability($2, $3)
    when 'add_app' then foundation.apply_add_app($2, $3)
    when 'transfer_app_owner' then foundation.apply_transfer_app_owner($2, $3)
    when 'set_app_address' then foundation.apply_set_app_address($2, $3)
    when 'request_role' then foundation.apply_request_role($2, $3)
    when 'cancel_request' then foundation.apply_cancel_request($2, $3)
    when 'leave_app' then foundation.apply_leave_app($2, $3)
    when 'decide_request' then foundation.apply_decide_request($2, $3)
    when 'abstain_request' then foundation.apply_abstain_request($2, $3)
    when 'setting' then foundation.refuse_change('App settings can''t be changed yet: not yet (design §5.10).')
    else foundation.refuse_change('Not allowed: unknown kind of change.')
  end
$$;

-- Nobody but their owner calls these. (create or replace keeps a function's rights; taken back again anyway, so this
-- section says on its own who may call what.)
revoke execute on function foundation.take_change_lock(), foundation.log_change(text, text, uuid, jsonb),
  foundation.apply_declare(text, jsonb), foundation.request_change(text, text, jsonb)
  from public, anon, authenticated, service_role;
-- MAINTAIN (Postgres 17) on the log for visitors, signed-in people and the server: 0008's list predates it.
revoke maintain on foundation.change_log from public, anon, authenticated, service_role;
-- As in section 1: if a right that lets its holder lock the log against writers was given by anyone but the owner, stop,
-- with nothing applied, naming it. (REFERENCES and TRIGGER count too: adding a foreign key or a trigger to the log locks it.)
do $check$
declare
  held text;
begin
  select string_agg(r || ' ' || p, ', ' order by r, p) into held
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) r,
         unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
   where has_table_privilege(r, 'foundation.change_log', p);
  if held is not null then
    raise exception 'foundation 0012: nobody but its owner may lock the change log against writers, but these rights on foundation.change_log are still held (given by someone other than the table owner): %. Take them back as whoever gave them, then run this again.', held;
  end if;
end $check$;
