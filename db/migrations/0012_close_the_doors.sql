-- 0012_close_the_doors.sql — foundation 0.8.2. Each section stands alone, numbered, and says what is true after it.
--   1. The server (service_role) holds no right on the guest list, on the table (foundation.members) or the view
--      (public.members). It reads and changes guests only through the foundation's own functions.
--   2. The change path accepts only a direct call: request_change runs only when the statement the caller sent is itself
--      the call, with nothing in between.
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
