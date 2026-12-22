-- 0012_close_the_doors.sql — foundation 0.8.2. Each section stands alone, numbered, and says what is true after it.
--   1. The server (service_role) holds no right on the guest list, on the table (foundation.members) or the view
--      (public.members). It reads and changes guests only through the foundation's own functions.
--   2. The change path accepts only a direct call: request_change runs only when the statement the caller sent is itself
--      the call, with nothing in between, and only while public holds no function named request_change but the
--      foundation's own doorway, and none that stands in for one of Postgres's own that the call uses.
--   3. The change path's lock is the log's own: every change locks foundation.change_log in EXCLUSIVE mode to the end of
--      its transaction (take_change_lock), and only the log's owner may lock it so.
--   4. In Ostiarch itself (the app foundation), only the platform owner gives someone else a role with powers (any
--      capability other than use), and only the platform owner ticks a capability on for a role.
--   5. Someone with no role in an app gets one refusal about it, the same whether the app is real, retired or doesn't
--      exist. Only the platform owner hears that an app doesn't exist.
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
-- And one more, with its own words: d. public holds exactly one function named request_change, and it is the
-- foundation's own doorway: (text, text, jsonb), owned by schema foundation's owner (require_direct_change, below).
-- While any other exists, every change is refused.
-- And e, with its own words: public holds no function that would be picked in place of one of Postgres's own that the
-- API's statement uses without naming its schema. That is one name, json_agg (why only that one: require_direct_change,
-- below). While one exists, every change is refused; a function of any other name in public changes nothing.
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
-- Every type it names is written with its schema, as every table and function in it is.
create or replace function foundation.require_direct_change()
returns void language plpgsql set search_path = '' as $$
declare
  stack pg_catalog.text;
begin
  get diagnostics stack = pg_context;
  if pg_trigger_depth() <> 0
     or not foundation.direct_change_text(current_query())
     or stack is distinct from E'PL/pgSQL function foundation.require_direct_change() line 5 at GET DIAGNOSTICS\n'
                               'SQL function "request_change" statement 2\n'
                               'SQL function "request_change" statement 1' then
    raise exception using errcode = '42501', message = 'Not allowed: a change must be asked for directly, not from inside another statement.';
  end if;
  -- d. public holds exactly one function named request_change, and it is the foundation's: the doorway's own signature
  --    (text, text, jsonb), owned by whoever owns schema foundation (as the identity check's "every public function with
  --    a doorway's name belongs to the foundation" asks). Any other, of any signature or kind, stops every change until
  --    it is removed. Below the get diagnostics line, so the stack above is unchanged.
  if (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'request_change') <> 1
     or not exists (select 1 from pg_catalog.pg_proc p
                     where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'request_change' and p.prokind = 'f'
                       and pg_catalog.oidvectortypes(p.proargtypes) = 'text, text, jsonb'
                       and p.proowner = (select n.nspowner from pg_catalog.pg_namespace n where n.nspname = 'foundation')) then
    raise exception using errcode = '42501', message = 'Not allowed: no change is taken while public holds a function named request_change other than the foundation''s own. Once it is removed, changes work again.';
  end if;
  -- e. public holds no function that stands in for one of Postgres's own in the API's statement. The statement names
  --    json_to_record, json_agg, current_setting and two operators (->, and the = of nullif) without a schema. Postgres's
  --    json_agg takes any type, so one in public that names the type would be picked. The others are asked for with exactly
  --    the types Postgres's own take, so theirs always win (tried on scratch, 22 Dec 2026). Any signature or kind counts.
  --    If the API's statement ever names another function that takes any type, its name joins this line.
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'json_agg') then
    raise exception using errcode = '42501', message = 'Not allowed: no change is taken while public holds a function that stands in for one of Postgres''s own. Once it is removed, changes work again.';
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

-- ── 4. Who may give power in Ostiarch ──────────────────────────────────────────────────────────────────────
-- In the platform's own app (foundation, shown as Ostiarch), giving someone else a role with powers, or ticking a
-- capability on for any role, is the platform owner's alone. A role "with powers" holds some capability other than use,
-- as its capabilities stand when it is given; a role holding only use is Member-like, and an Ostiarch Admin still gives it.
-- Unchanged: stepping yourself down, taking a role away, unticking a capability, and every other app.
-- The platform owner is foundation.is_platform_owner() (0007), as every other rule asks it.

-- put_square (0008's, with one test added, in the branch for someone else's square). One place covers whitelist,
-- set_role and decide_request: each gives a role through here. Your own square is the other branch, so stepping down is
-- untouched; taking a role away (p_role null) is not asked.
create or replace function foundation.put_square(p_app text, p_member uuid, p_role text, p_me uuid)
returns void language plpgsql set search_path = '' as $$
declare
  mine integer := foundation.caller_rank(p_app);
  now_role text;
  now_rank integer;
  new_rank integer;
  lacking text;
begin
  perform foundation.require_current_guest(p_member);
  if p_me is null then
    raise exception using errcode = '42501', message = 'Not allowed: only a current guest can change a role.';
  end if;
  select r.role, ro.rank into now_role, now_rank
    from foundation.role_assignments r join foundation.roles ro on ro.app = r.app and ro.role = r.role
   where r.member_id = p_member and r.app = p_app;
  if p_role is not null then
    select ro.rank into new_rank from foundation.roles ro where ro.app = p_app and ro.role = p_role;
    if new_rank is null then
      raise exception using errcode = '22023', message = 'There is no role named ' || p_role || ' in ' || p_app || '.';
    end if;
  end if;
  if coalesce(p_member = p_me, false) then
    -- Your own square: only down.
    if coalesce(now_role = 'app_owner', false) then
      raise exception using errcode = '42501',
        message = 'Not allowed: an App owner can''t step down: hand ' || p_app || ' over to someone else first (transfer_app_owner); you then become its Admin.';
    end if;
    if p_role is null then
      raise exception using errcode = '42501',
        message = 'Not allowed: you can''t remove your own role in ' || p_app || '. To leave every app, use "Leave the guest list" on My account; to lose only this one, ask someone else with manage_people in ' || p_app || '.';
    end if;
    if not coalesce(new_rank < now_rank, false) or coalesce(p_role = 'app_owner', false) then
      raise exception using errcode = '42501',
        message = 'Not allowed: you can only step yourself down, to a role ranked below your current one in ' || p_app || '. Raising your own role, or moving to one of the same rank, needs someone else with manage_people there.';
    end if;
  else
    if coalesce(p_role = 'app_owner', false) or coalesce(now_role = 'app_owner', false) then
      raise exception using errcode = '42501',
        message = 'Not allowed: the App owner is handed over, never set or taken away (transfer_app_owner, by the App owner of ' || p_app || ' or the platform owner).';
    end if;
    if coalesce(new_rank, 0) > mine or coalesce(now_rank, 0) > mine then
      raise exception using errcode = '42501',
        message = 'Not allowed: that role is ranked above your own in ' || p_app || ' (manage_people gives and takes roles up to your own rank).';
    end if;
    -- In Ostiarch itself, a role with any capability other than use goes to someone else only from the platform owner.
    if coalesce(p_app = 'foundation', false) and p_role is not null
       and exists (select 1 from foundation.role_capabilities rc where rc.app = p_app and rc.role = p_role and rc.capability <> 'use')
       and not coalesce(foundation.is_platform_owner(), false) then
      raise exception using errcode = '42501',
        message = 'Not allowed: only the platform owner can give someone a role with powers in Ostiarch.';
    end if;
  end if;
  -- You can't give what you don't have: every capability the new role holds in this app must be one the caller holds.
  if p_role is not null then
    select string_agg(rc.capability, ', ' order by rc.capability) into lacking
      from foundation.role_capabilities rc
     where rc.app = p_app and rc.role = p_role and not coalesce(foundation.can(p_app, rc.capability), false);
    if lacking is not null then
      raise exception using errcode = '42501',
        message = 'Not allowed: that role has powers you don''t have in ' || p_app || ' (' || lacking || '). You can only give a role whose powers you hold yourself.';
    end if;
  end if;
  if p_role is null then
    delete from foundation.role_assignments r where r.member_id = p_member and r.app = p_app;
  else
    insert into foundation.role_assignments (member_id, app, role, set_at, set_by) values (p_member, p_app, p_role, now(), p_me)
      on conflict (member_id, app) do update set role = excluded.role, set_at = excluded.set_at, set_by = excluded.set_by;
  end if;
end $$;

-- apply_role_capability (0008's, with one test added after the M3 block): in foundation, ticking a capability on needs the
-- platform owner. Taking one away (on: false) is unchanged.
create or replace function foundation.apply_role_capability(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  given text;
  cap text;
  role_rank integer;
begin
  perform foundation.require_capability(p_app, 'manage_roles');
  perform foundation.require_details('role_capability', p_detail, array['role', 'capability', 'on']);
  given := p_detail ->> 'role';
  cap := p_detail ->> 'capability';
  if jsonb_typeof(p_detail -> 'on') is distinct from 'boolean' then
    raise exception using errcode = '22023', message = 'role_capability''s "on" is true or false.';
  end if;
  select ro.rank into role_rank from foundation.roles ro where ro.app = p_app and ro.role = given;
  if role_rank is null then
    raise exception using errcode = '22023', message = 'There is no role named ' || coalesce(given, '(none)') || ' in ' || p_app || '.';
  end if;
  if given = 'app_owner' then
    raise exception using errcode = '42501', message = 'Not allowed: the App owner holds every capability of the app; its row is never changed.';
  end if;
  if role_rank >= foundation.caller_rank(p_app) then
    raise exception using errcode = '42501',
      message = 'Not allowed: manage_roles changes only roles ranked below your own in ' || p_app || '.';
  end if;
  if not exists (select 1 from foundation.capabilities c where c.app = p_app and c.capability = cap) then
    raise exception using errcode = '22023', message = coalesce(cap, '(none)') || ' is not a registered capability of ' || p_app || '.';
  end if;
  -- M3 owner-only powers: begin
  -- manage_guest_list and manage_apps are the platform's App owner's alone (final review M3). remove_from_guest_list has no
  -- rank guard, so a role ticked with it could remove peer Admins. Never ticked onto any role; unticking is not asked.
  if (p_detail -> 'on') = 'true'::jsonb and cap in ('manage_guest_list', 'manage_apps') then
    raise exception using errcode = '42501',
      message = 'Not allowed: ' || cap || ' stays the App owner''s; it is never ticked onto another role.';
  end if;
  -- M3 owner-only powers: end
  -- In Ostiarch itself, ticking any capability on, for any role, is the platform owner's alone. Unticking is not asked.
  if coalesce(p_app = 'foundation', false) and (p_detail -> 'on') = 'true'::jsonb and not coalesce(foundation.is_platform_owner(), false) then
    raise exception using errcode = '42501',
      message = 'Not allowed: only the platform owner can tick a capability on for a role in Ostiarch.';
  end if;
  if (p_detail -> 'on') = 'true'::jsonb then
    if not coalesce(foundation.can(p_app, cap), false) then
      raise exception using errcode = '42501',
        message = 'Not allowed: you can''t give a role ' || cap || ' in ' || p_app || ', because you don''t hold it yourself.';
    end if;
    insert into foundation.role_capabilities (app, role, capability) values (p_app, given, cap) on conflict do nothing;
  else
    delete from foundation.role_capabilities rc where rc.app = p_app and rc.role = given and rc.capability = cap;
  end if;
  return foundation.log_change('role_capability', p_app, null, jsonb_build_object('role', given, 'capability', cap, 'on', p_detail -> 'on'));
end $$;

-- Nobody but their owner calls these. (create or replace keeps a function's rights; taken back again anyway, so this
-- section says on its own who may call what.)
revoke execute on function foundation.put_square(text, uuid, text, uuid), foundation.apply_role_capability(text, jsonb)
  from public, anon, authenticated, service_role;

-- ── 5. One answer about apps you aren't in ─────────────────────────────────────────────────────────────────
-- Someone with no role in an app gets the same refusal, in the same words and with the same error code, whether the app
-- is real, retired or doesn't exist: the question "do you have a role there?" (or, for a hand-over, "may you hand it
-- over?") is asked before anything about the app itself. Only the platform owner hears that an app doesn't exist.
-- Someone with a role there still gets the helpful words (a retired app, already asked, declined, no such role).
-- Three functions, re-created from their newest versions with only their order changed (and one refusal added):
--   request_problem (0011's): "you have a role there" now comes right after "never Ostiarch", before "the app exists";
--   apply_transfer_app_owner (0008's): "may you hand it over" now comes before "the app exists" (naming no app at all is
--     still told so first, to anyone);
--   apply_set_role (0008's): your own square, in an app you have no role in, is refused in one set of words before any
--     role is looked up.
-- The other kinds already answer so: each asks a capability, a role or the caller's own request first.

-- request_problem (0011's, with "only in an app you have a role in" moved up to follow the foundation rule; every other
-- line unchanged). Its order, about the ASKER: a current guest; only Admin; never foundation; a role in the app; the app
-- exists and is active; ranked below its Admin; one waiting request; 7 days after a decline. Writes nothing. my_account
-- asks it too (may_request): only the order of the refusals changed, so it says yes and no exactly as before.
create or replace function foundation.request_problem(p_app text, p_role text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  admin_rank integer;
  waiting_since timestamptz;
  declined_at timestamptz;
begin
  if me is null then
    return jsonb_build_object('code', '42501', 'words', 'Not allowed: only a current guest can ask for a change.');
  end if;
  if not coalesce(p_role = 'admin', false) then
    return jsonb_build_object('code', '22023', 'words', 'Only Admin rights can be asked for: request_role takes the role admin.');
  end if;
  -- foundation is never asked for: begin
  if coalesce(p_app = 'foundation', false) then
    return jsonb_build_object('code', '42501',
      'words', 'Not allowed: Ostiarch''s Admin is appointed directly by the platform owner, never asked for.');
  end if;
  -- foundation is never asked for: end
  if not exists (select 1 from foundation.role_assignments r where r.member_id = me and r.app = p_app) then
    return jsonb_build_object('code', '42501',
      'words', 'Not allowed: you can ask for Admin rights only in an app you have a role in.');
  end if;
  if p_app is null or not exists (select 1 from foundation.apps a where a.id = p_app and a.status = 'active') then
    return jsonb_build_object('code', '22023', 'words', 'request_role needs the id of an app that exists and is not retired.');
  end if;
  select ro.rank into admin_rank from foundation.roles ro where ro.app = p_app and ro.role = 'admin';
  if not coalesce(foundation.caller_rank(p_app) < admin_rank, false) then
    return jsonb_build_object('code', '42501',
      'words', 'Not allowed: only someone whose role in ' || p_app || ' ranks below Admin can ask to be its Admin.');
  end if;
  -- one waiting request: begin
  select q.asked_at into waiting_since from foundation.role_requests q
   where q.member_id = me and q.app = p_app and q.status = 'waiting' and foundation.request_still_needed(q.id);
  if waiting_since is not null then
    return jsonb_build_object('code', '22023',
      'words', 'You already asked on ' || coalesce(foundation.when_words(waiting_since), 'an unknown date') || '; it''s waiting.');
  end if;
  -- one waiting request: end
  select q.decided_at into declined_at from foundation.role_requests q
   where q.member_id = me and q.app = p_app and q.status = 'declined'
   order by q.decided_at desc nulls last, q.id desc limit 1;
  if coalesce(declined_at + interval '7 days' > now(), false) then
    return jsonb_build_object('code', '22023',
      'words', 'Your request was declined on ' || coalesce(foundation.when_words(declined_at), 'an unknown date')
        || '. You can ask again from ' || coalesce(foundation.when_words(declined_at + interval '7 days'), 'an unknown date') || '.');
  end if;
  return null;
end $$;

-- apply_transfer_app_owner (0008's, with "may you hand it over" before "the app exists"; every other line unchanged).
-- Naming no app is refused first, as before, to anyone. Then whoever isn't the app's App owner or the platform owner is
-- refused in the same words whether the app exists or not; only the platform owner goes on to hear that it doesn't.
create or replace function foundation.apply_transfer_app_owner(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  old_owner uuid;
  who uuid;
  allowed boolean;
begin
  if p_app is null then
    raise exception using errcode = '22023', message = 'transfer_app_owner needs the id of an app that exists.';
  end if;
  select r.member_id into old_owner from foundation.role_assignments r where r.app = p_app and r.role = 'app_owner';
  -- An app with no App owner makes old_owner null, and "me = null" is null, not false: it must read as "not the owner".
  allowed := me is not null and (coalesce(me = old_owner, false) or (p_app <> 'foundation' and coalesce(foundation.is_platform_owner(), false)));
  if not coalesce(allowed, false) then
    raise exception using errcode = '42501', message = case when p_app = 'foundation'
      then 'Not allowed: only the platform owner hands the platform over.'
      else 'Not allowed: only the App owner of ' || p_app || ', or the platform owner, hands it over.' end;
  end if;
  if not exists (select 1 from foundation.apps a where a.id = p_app) then
    raise exception using errcode = '22023', message = 'transfer_app_owner needs the id of an app that exists.';
  end if;
  perform foundation.require_details('transfer_app_owner', p_detail, array['member']);
  who := (p_detail ->> 'member')::uuid;
  perform foundation.require_current_guest(who);
  -- C1 hand-over rule: begin
  -- Same hole as a first role by ID (final review C1, again): the old App owner becomes this app's Admin and the new one has a
  -- role here, so handing an app to any guest's ID would let her read that guest's email. So unless she is the platform owner,
  -- she hands an app only to someone she may already see (may_see_member, 0009). The words name no address.
  if not coalesce(foundation.is_platform_owner(), false) and not coalesce(foundation.may_see_member(who), false) then
    raise exception using errcode = '42501',
      message = 'Not allowed: you can hand an app only to someone already in one of your apps. Ask the platform owner to hand it over.';
  end if;
  -- C1 hand-over rule: end
  if who = old_owner then
    raise exception using errcode = '22023', message = 'That person is already the App owner of ' || p_app || '.';
  end if;
  if old_owner is not null then
    update foundation.role_assignments r set role = 'admin', set_at = now(), set_by = me where r.member_id = old_owner and r.app = p_app;
  end if;
  insert into foundation.role_assignments (member_id, app, role, set_at, set_by) values (who, p_app, 'app_owner', now(), me)
    on conflict (member_id, app) do update set role = excluded.role, set_at = excluded.set_at, set_by = excluded.set_by;
  return foundation.log_change('transfer_app_owner', p_app, who, jsonb_build_object('from', old_owner));
end $$;

-- apply_set_role (0008's, with one test added after the previous role is read; every other line unchanged). Your own
-- square, in an app you have no role in, is refused in one set of words, before put_square looks up any role: the same
-- whether the app is real, retired or doesn't exist. Someone with a role there goes on to put_square's own rules.
create or replace function foundation.apply_set_role(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  who uuid;
  was text;
begin
  if not coalesce(jsonb_typeof(p_detail) = 'object' and (p_detail ->> 'member') = me::text, false) then
    perform foundation.require_capability(p_app, 'manage_people');
  end if;
  perform foundation.require_details('set_role', p_detail, array['member', 'role']);
  who := (p_detail ->> 'member')::uuid;
  select r.role into was from foundation.role_assignments r where r.member_id = who and r.app = p_app;
  -- No role of your own here: begin
  if was is null and coalesce(who = me, false) then
    raise exception using errcode = '42501',
      message = 'Not allowed: you have no role in ' || coalesce(p_app, '(no app named)') || ' to change.';
  end if;
  -- No role of your own here: end
  -- C1 first-square rule: begin
  -- A first role in this app for someone else, by member ID (final review C1). Every guest can read every guest's ID
  -- (member_directory), so without this any Admin could pull any guest into their app, and then read their email there.
  -- So it is given only to someone the caller may already see: may_see_member (0009), the email gate itself: the platform
  -- owner, or manage_people in an app the person has a role in (with no square here, that is another app). Anyone else is
  -- added by typing their email (whitelist), which never says whether they were already a guest. put_square is left alone,
  -- so whitelisting is unaffected. An unknown ID is still 22023 (require_current_guest first). The words name no address.
  if was is null and (p_detail ->> 'role') is not null and not coalesce(who = me, false) then
    perform foundation.require_current_guest(who);
    if not coalesce(foundation.may_see_member(who), false) then
      raise exception using errcode = '42501',
        message = 'Not allowed: to give someone their first role in ' || p_app || ', whitelist them by email.';
    end if;
  end if;
  -- C1 first-square rule: end
  perform foundation.put_square(p_app, who, p_detail ->> 'role', me);
  return foundation.log_change('set_role', p_app, who, jsonb_build_object('role', p_detail -> 'role', 'from_role', was));
end $$;

-- Nobody but their owner calls these. (create or replace keeps a function's rights; taken back again anyway, so this
-- section says on its own who may call what.)
revoke execute on function foundation.request_problem(text, text), foundation.apply_transfer_app_owner(text, jsonb),
  foundation.apply_set_role(text, jsonb)
  from public, anon, authenticated, service_role;
