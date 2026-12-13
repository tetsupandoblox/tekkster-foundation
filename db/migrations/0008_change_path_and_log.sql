-- 0008_change_path_and_log.sql — Ostiarch phase 1, Task 2 (ostiarch-design §5.1, §5.6, §6.2a, §6.5).
-- The one way anything about access changes, and the record of every change.
--   1. foundation.change_log: append-only, and tamper-evident. Each line carries a fingerprint of itself and of the line
--      before it (a chain). Nobody may change or remove a line, master included. verify_change_log() walks the chain.
--   2. foundation.request_change(kind, app, detail): the one change path (§6.5). It asks can() itself, makes the change,
--      and writes exactly one log line, all in the caller's one transaction; a refused change writes nothing at all.
--      Ostiarch calls its public doorway with the signed-in person's own session (§6.4).
--   3. foundation.declare(app, declaration): each app's migrations add their own capability and role names (§6.2a).
--      Only that app's own database owner may call it, and only for that app.
-- Who may raise whose power (Review Focus 1, 5): nobody raises their own role (stepping yourself DOWN to a lower role is
-- allowed, the owner's Ruling NN of 12 Dec: it grants nothing and can't lock anyone out); App owner is never set or taken
-- away, only handed over; nobody gives a role ranked above their own, nor takes one from someone ranked above them; nobody
-- gives a role (to themselves or anyone) that holds powers they don't hold in that app ("you can't give what you don't have",
-- fix round 1: rank alone doesn't bound capabilities); manage_roles works only on roles ranked below the caller's own (so a
-- role can't add to itself); the platform owner counts as rank 100 in every app.
-- A first role in an app for someone else, by member ID, only for someone the caller may already see (final review C1):
-- anyone else is added by email (whitelist). It asks 0009's may_see_member when it runs, so set_role needs 0009 applied
-- (P2 applies 0007-0009 as one step; without 0009 it fails closed, "function does not exist").
-- manage_guest_list and manage_apps are never ticked onto any role (final review M3): they stay the App owner's.
-- Every check here is written so that "unknown" (null) refuses: a condition that is null is never read as "allowed".
-- Everything that writes the log, or reads who may do what, runs at READ COMMITTED only (see require_read_committed).
-- SUNSET(leaving-supabase): the grants and revokes name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. The change log ───────────────────────────────────────────────────────────────────────────────────
create table foundation.change_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default clock_timestamp(),
  actor     uuid,
  kind      text not null,
  app       text,
  subject   uuid,
  detail    jsonb not null default '{}',
  prev_hash text not null,
  hash      text not null
);
-- Locked like 0007's tables: no rights for anyone, forced row rules, one rule for foundation_owner (who owns the table
-- and every function that writes it, live). It is reached only through the functions below.
alter table foundation.change_log enable row level security;
alter table foundation.change_log force row level security;
revoke all on foundation.change_log from public, anon, authenticated, service_role;
revoke all on sequence foundation.change_log_id_seq from public, anon, authenticated, service_role;
create policy change_log_owner_only on foundation.change_log for all to foundation_owner using (true) with check (true);

-- A line's fingerprint (the Global Constraints' formula, exactly): the line before's fingerprint, then every field of
-- this line, joined by '|', the time in UTC to the microsecond. SHA-256, as hex.
create or replace function foundation.change_log_hash(l foundation.change_log)
returns text language sql stable set search_path = '' as $$
  select encode(sha256(convert_to(l.prev_hash || '|' || l.id || '|' || to_char(l.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
    || '|' || coalesce(l.actor::text, '') || '|' || l.kind || '|' || coalesce(l.app, '') || '|' || coalesce(l.subject::text, '')
    || '|' || l.detail::text, 'UTF8')), 'hex')
$$;

-- Every new line is chained to the last one, whoever writes it: its fingerprints are never taken from the writer.
-- The writer holds the log's lock already (log_change), so "the last line" can't change underneath it.
create or replace function foundation.change_log_chain()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.prev_hash := coalesce((select l.hash from foundation.change_log l order by l.id desc limit 1), repeat('0', 64));
  new.hash := foundation.change_log_hash(new);
  return new;
end $$;
create trigger change_log_chain before insert on foundation.change_log
  for each row execute function foundation.change_log_chain();

-- Append-only, for everyone: the table's owner and master included (§5.6). Its honest limit: master, or the log's
-- owner, could switch this trigger off and rewrite the whole chain; verify_change_log() then finds any line that
-- was changed without rewriting everything after it.
create or replace function foundation.change_log_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '42501',
    message = 'The change log is append-only: no line is ever changed or removed, by anyone (' || lower(tg_op) || ' refused).';
end $$;
create trigger change_log_append_only before update or delete or truncate on foundation.change_log
  for each statement execute function foundation.change_log_append_only();

-- The isolation level this transaction runs at. Its own tiny function so a test can stand in for the other levels:
-- a transaction's level can't be changed once it has run a query, and the suite runs inside one.
create or replace function foundation.isolation_level()
returns text language sql stable set search_path = '' as $$
  select current_setting('transaction_isolation')
$$;

-- The change log's chain, and every question "may this person do that?", are only sound at READ COMMITTED. Under
-- REPEATABLE READ or SERIALIZABLE the transaction's picture predates the previous writer's commit: after taking the
-- log's lock it would read a stale last line (and fork the chain), and read stale roles. So those levels are refused,
-- plainly, before anything is read or written (SQLSTATE 25001, not 42501: nobody is being told "no", the caller is
-- asked to run it differently). Callers in this repo: the app runner and db:foundation (plain begin: READ COMMITTED);
-- db:roles runs at REPEATABLE READ but never calls request_change, declare or log_change.
create or replace function foundation.require_read_committed()
returns void language plpgsql stable set search_path = '' as $$
begin
  if foundation.isolation_level() is distinct from 'read committed' then
    raise exception using errcode = '25001',
      message = 'Run this at READ COMMITTED: the change log and the permission checks are not sound at ' || coalesce(foundation.isolation_level(), 'an unknown isolation level') || '.';
  end if;
end $$;

-- The one writer. Writes are serialised by one lock, held to the end of the writer's transaction (taken before the
-- line's id is drawn, so ids follow the chain). The actor is the signed-in caller; a declaration has none.
create or replace function foundation.log_change(kind text, app text, subject uuid, detail jsonb)
returns bigint language sql set search_path = '' as $$
  select foundation.require_read_committed();
  select pg_advisory_xact_lock(hashtext('foundation.change_log'));
  insert into foundation.change_log (actor, kind, app, subject, detail)
  values (case when $1 = 'declare' then null else foundation.caller_member_id() end, $1, $2, $3, coalesce($4, '{}'::jsonb))
  returning id;
$$;

-- Walks the chain from the first line: ok, how many lines were checked, and the first line whose fingerprint or
-- link to the line before doesn't hold (null when all do). For the preflight and the owner; nobody else calls it.
-- Its honest limit: deleting the LAST line can't be detected, because nothing outside this table anchors the head of
-- the chain (every line but the last is still followed by the line that vouches for it).
create or replace function foundation.verify_change_log()
returns table (ok boolean, checked bigint, first_bad bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  l foundation.change_log;
  prev text := repeat('0', 64);
  n bigint := 0;
  bad bigint;
begin
  for l in select * from foundation.change_log c order by c.id loop
    n := n + 1;
    if bad is null and (l.prev_hash is distinct from prev or l.hash is distinct from foundation.change_log_hash(l)) then
      bad := l.id;
    end if;
    prev := l.hash;
  end loop;
  return query select bad is null, n, bad;
end $$;

-- ── 2. The checks every change shares ───────────────────────────────────────────────────────────────────
-- "Not allowed" names the capability that was missing, never a person.
create or replace function foundation.require_capability(p_app text, p_capability text)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not coalesce(foundation.can(p_app, p_capability), false) then
    raise exception using errcode = '42501',
      message = 'Not allowed: this needs ' || p_capability || ' in ' || coalesce(p_app, '(no app named)') || '.';
  end if;
end $$;

-- Each kind takes exactly its own details, no more and no fewer.
create or replace function foundation.require_details(p_kind text, p_detail jsonb, p_keys text[])
returns void language plpgsql set search_path = '' as $$
begin
  if jsonb_typeof(p_detail) is distinct from 'object' then
    raise exception using errcode = '22023', message = p_kind || ' takes its details as an object: ' || array_to_string(p_keys, ', ') || '.';
  end if;
  if exists (select 1 from jsonb_object_keys(p_detail) k where not (k = any (p_keys)))
     or exists (select 1 from unnest(p_keys) w where not (p_detail ? w)) then
    raise exception using errcode = '22023', message = p_kind || ' takes exactly these details: ' || array_to_string(p_keys, ', ') || '.';
  end if;
end $$;

-- The caller's rank in an app: the platform owner counts as 100 everywhere; no square, 0.
create or replace function foundation.caller_rank(p_app text)
returns integer language sql stable set search_path = '' as $$
  select case when foundation.is_platform_owner() then 100
              else coalesce((select ro.rank from foundation.role_assignments r
                               join foundation.roles ro on ro.app = r.app and ro.role = r.role
                              where r.member_id = foundation.caller_member_id() and r.app = p_app), 0) end
$$;

create or replace function foundation.require_current_guest(p_member uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if p_member is null or not exists (select 1 from foundation.members m where m.id = p_member and m.left_at is null) then
    raise exception using errcode = '22023', message = 'That member ID is not a current guest.';
  end if;
end $$;

-- Give someone a role in an app, or (p_role null) take their square away. The rules for every caller:
-- Your own square (Ruling NN, 12 Dec): only DOWN, to a role of that app ranked strictly below the one you hold there. An App
-- owner never steps down (they hand over: transfer_app_owner); nobody removes their own square here (leaving is "Leave the
-- guest list"). Raising your own role, or moving it to one of the same rank, is refused. No capability is asked for this:
-- stepping down grants nothing (apply_set_role skips manage_people for it).
-- Anyone else's square: never to or from App owner (that is handed over, §5.1); never a role ranked above your own, and never
-- someone whose current role is ranked above your own. (An Admin may therefore make or unmake a peer Admin: the approved
-- design says "above"; Task 11b's "at or above" was put back in fix round 1.)
-- For both (stepping down, or giving someone a role): the role's capabilities in the app must all be ones the caller holds
-- there, because rank and capabilities are independent (a lower-ranked role can be ticked with more than a higher one).
-- The App owner and the platform owner hold every capability, so they are unaffected. Taking a role away (null) is not asked.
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

-- ── 3. One function per kind of change (each runs inside request_change, with its owner's rights) ───────

-- whitelist {email, name, role}: manage_people in the app. The address is trimmed and lower-cased. The person is
-- made if new, or reused if already a guest (their name is then left alone); the reply is the same either way, and
-- every detail is checked before anyone is looked up, so nothing about other apps leaks (§5.1).
-- The address is matched as lower(trim(email)): 0001's check (email = lower(trim(email))) only exists where 0001 made the
-- table itself; an adopted table (VehicleComparo's, live) carries no such guarantee, and a legacy capitalised row
-- must be found, not duplicated.
create or replace function foundation.apply_whitelist(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  addr text;
  person_name text;
  given text;
  who uuid;
begin
  perform foundation.require_capability(p_app, 'manage_people');
  perform foundation.require_details('whitelist', p_detail, array['email', 'name', 'role']);
  addr := lower(trim(p_detail ->> 'email'));
  person_name := trim(p_detail ->> 'name');
  given := p_detail ->> 'role';
  if addr is null or position('@' in addr) <= 1 then
    raise exception using errcode = '22023', message = 'whitelist needs an email address.';
  end if;
  if person_name is null or person_name = '' then
    raise exception using errcode = '22023', message = 'whitelist needs the person''s name (used only if they are new to the guest list).';
  end if;
  if given is null then
    raise exception using errcode = '22023', message = 'whitelist always gives a role in the app: name one.';
  end if;
  -- More than one current row can match when a legacy table holds the same address in two capitalisations.
  -- Picking one would be arbitrary (and could give the square to the wrong row), so refuse and name no address.
  -- 23505 (unique_violation): the guest list holds a duplicate; it is not a permission problem (not 42501).
  if (select count(*) from foundation.members m where lower(trim(m.email)) = addr and m.left_at is null) > 1 then
    raise exception using errcode = '23505', message = 'Two guest-list rows differ only in capitals: tidy them before whitelisting this address.';
  end if;
  select m.id into who from foundation.members m where lower(trim(m.email)) = addr and m.left_at is null;
  -- Your own address: whitelisting never changes your own role (stepping down is set_role, logged with from_role).
  if coalesce(who = me, false) then
    raise exception using errcode = '42501', message = 'Not allowed: whitelisting never changes your own role. To step yourself down, change your own role instead.';
  end if;
  if who is null then
    insert into foundation.members (email, name) values (addr, person_name) returning id into who;
  end if;
  perform foundation.put_square(p_app, who, given, me);
  return foundation.log_change('whitelist', p_app, who, jsonb_build_object('role', given));
end $$;

-- set_role {member, role | null}: manage_people in the app; the rules are put_square's. The line records the role the
-- person had before as from_role (null when they had no square in the app), so the Log can say "Member → Admin".
-- The previous role is read before put_square changes it; a key name apart from transfer_app_owner's `from` (a member ID).
-- Your own square needs no capability (Ruling NN): put_square lets it only go down. "Your own" is decided on the exact text
-- of your member ID; any other spelling of it is asked for manage_people, and put_square still applies the own-square rules.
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

-- remove_from_guest_list {member}: manage_guest_list in foundation (the platform owner's alone, §5.1). Through the
-- existing leaving logic; an App owner of any app is refused there (0007) until the app is handed over. Logged
-- first, so the line still names its actor if the caller removes themselves; a refusal takes the line with it.
create or replace function foundation.apply_remove_from_guest_list(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  who uuid;
  line bigint;
begin
  perform foundation.require_capability('foundation', 'manage_guest_list');
  perform foundation.require_details('remove_from_guest_list', p_detail, array['member']);
  if p_app is not null and p_app <> 'foundation' then
    raise exception using errcode = '22023', message = 'remove_from_guest_list is for the whole guest list: name no app.';
  end if;
  who := (p_detail ->> 'member')::uuid;
  perform foundation.require_current_guest(who);
  line := foundation.log_change('remove_from_guest_list', null, who, '{}');
  perform foundation.leave_guest_list(who);
  return line;
end $$;

-- leave {}: the caller leaves the guest list themselves, and only themselves (controller's ruling A). Logged first,
-- naming them, with no address; an App owner is refused by 0007's rule, and then nothing is logged.
create or replace function foundation.apply_leave(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  line bigint;
begin
  if me is null then
    raise exception using errcode = '42501', message = 'Not allowed: only a current guest can leave the guest list.';
  end if;
  if p_detail is distinct from '{}'::jsonb then
    raise exception using errcode = '42501', message = 'Not allowed: leave takes no details; you can only leave yourself.';
  end if;
  if p_app is not null then
    raise exception using errcode = '22023', message = 'leave is from the whole guest list: name no app.';
  end if;
  line := foundation.log_change('leave', null, me, '{}');
  perform foundation.leave_guest_list(me);
  return line;
end $$;

-- new_role {role, label, rank}: manage_roles in the app. Ranked below 100 (only the App owner is 100) and below the
-- caller's own rank.
create or replace function foundation.apply_new_role(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  given text;
  label_text text;
  given_rank integer;
begin
  perform foundation.require_capability(p_app, 'manage_roles');
  perform foundation.require_details('new_role', p_detail, array['role', 'label', 'rank']);
  given := p_detail ->> 'role';
  label_text := trim(p_detail ->> 'label');
  given_rank := (p_detail ->> 'rank')::integer;
  if given is null or given !~ '^[a-z][a-z0-9_]*$' or label_text is null or label_text = '' or given_rank is null then
    raise exception using errcode = '22023', message = 'new_role needs a role key (lower case, digits, _), a label and a rank.';
  end if;
  if given_rank >= 100 or given_rank >= foundation.caller_rank(p_app) then
    raise exception using errcode = '42501',
      message = 'Not allowed: a new role is ranked below 100 (the App owner''s) and below your own rank in ' || p_app || '.';
  end if;
  if exists (select 1 from foundation.roles ro where ro.app = p_app and ro.role = given) then
    raise exception using errcode = '22023', message = 'There is already a role named ' || given || ' in ' || p_app || '.';
  end if;
  insert into foundation.roles (app, role, label, rank) values (p_app, given, label_text, given_rank);
  return foundation.log_change('new_role', p_app, null, jsonb_build_object('role', given, 'label', label_text, 'rank', given_rank));
end $$;

-- role_capability {role, capability, on}: manage_roles in the app. Never the App owner's row; only roles ranked
-- below the caller's own; only a registered capability. Ticking one ON needs the caller to hold it themselves (an
-- Admin never hands out power they don't have; the App owner and platform owner hold every registered capability).
-- Taking one away (on: false) needs no such rule: it only lowers a role ranked below the caller's, which never raises power.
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

-- add_app {id, name, address}: manage_apps in foundation. The row, its three roles, the four built-in capabilities,
-- the default ticks (as 0007's), and the caller its App owner. Its database area stays a db:roles step (§6.1).
create or replace function foundation.apply_add_app(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  new_id text;
  app_name text;
begin
  perform foundation.require_capability('foundation', 'manage_apps');
  perform foundation.require_details('add_app', p_detail, array['id', 'name', 'address']);
  new_id := p_detail ->> 'id';
  app_name := trim(p_detail ->> 'name');
  if new_id is null or new_id !~ '^[a-z][a-z0-9_]*$' or app_name is null or app_name = '' then
    raise exception using errcode = '22023', message = 'add_app needs an id (lower case, digits, _) and a name.';
  end if;
  if p_app is not null and p_app <> new_id then
    raise exception using errcode = '22023', message = 'add_app names its app in its details: give no other app.';
  end if;
  if exists (select 1 from foundation.apps a where a.id = new_id) then
    raise exception using errcode = '22023', message = 'There is already an app with the id ' || new_id || '.';
  end if;
  insert into foundation.apps (id, name, address) values (new_id, app_name, p_detail ->> 'address');
  insert into foundation.roles (app, role, label, rank)
  values (new_id, 'app_owner', 'App owner', 100), (new_id, 'admin', 'Admin', 50), (new_id, 'member', 'Member', 10);
  insert into foundation.capabilities (app, capability, label)
  values (new_id, 'use', 'Use the app'), (new_id, 'manage_people', 'Manage people'), (new_id, 'manage_roles', 'Manage roles'),
         (new_id, 'read_log', 'Read the log');
  insert into foundation.role_capabilities (app, role, capability)
  values (new_id, 'member', 'use'), (new_id, 'admin', 'use'), (new_id, 'admin', 'manage_people'), (new_id, 'admin', 'read_log'),
         (new_id, 'app_owner', 'use'), (new_id, 'app_owner', 'manage_people'), (new_id, 'app_owner', 'manage_roles'),
         (new_id, 'app_owner', 'read_log');
  insert into foundation.role_assignments (member_id, app, role, set_at, set_by) values (me, new_id, 'app_owner', now(), me);
  return foundation.log_change('add_app', new_id, null, jsonb_build_object('name', app_name, 'address', p_detail -> 'address'));
end $$;

-- transfer_app_owner {member}: by the app's current App owner, or the platform owner; for foundation (the platform
-- itself), by the current platform owner only. The old App owner becomes Admin of the app.
create or replace function foundation.apply_transfer_app_owner(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  old_owner uuid;
  who uuid;
  allowed boolean;
begin
  if p_app is null or not exists (select 1 from foundation.apps a where a.id = p_app) then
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

-- Volatile on purpose: an immutable function with a constant argument may be run while the query is planned, and
-- then request_change's CASE would refuse every kind.
create or replace function foundation.refuse_change(p_message text)
returns bigint language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '42501', message = p_message;
end $$;

-- ── 4. The one change path (§6.5) ───────────────────────────────────────────────────────────────────────
-- Refuses other isolation levels, then strangers (before the lock, so nobody who isn't a guest can queue on it). Takes
-- the log's lock, so two changes never interleave; then hands the request to its kind. Setting values
-- are designed, not built (§5.10): refused. Any other kind: refused.
create or replace function foundation.request_change(kind text, app text, detail jsonb)
returns bigint language sql security definer set search_path = '' as $$
  select foundation.require_read_committed();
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
    when 'setting' then foundation.refuse_change('App settings can''t be changed yet: not yet (design §5.10).')
    else foundation.refuse_change('Not allowed: unknown kind of change.')
  end
$$;

-- The public doorway: signed-in visitors only (Ostiarch, with the person's own session). Never anon, the server or the apps.
create or replace function public.request_change(kind text, app text, detail jsonb)
returns bigint language sql security definer set search_path = '' as $$
  select foundation.request_change($1, $2, $3)
$$;
revoke execute on function public.request_change(text, text, jsonb) from public, anon, service_role;
grant execute on function public.request_change(text, text, jsonb) to authenticated;

-- ── 5. declare(): an app adds its own names (§6.2a) ─────────────────────────────────────────────────────
-- Only <app>_owner, for <app>: the session's login must be a member of it (live: <app>_deploy), and so must the role the
-- session stepped into, if any (the runner steps into <app>_owner). Adds capability and role names only, never the
-- built-in ones; parts and settings are not yet (refused unless empty). A capability declared for the first time is
-- ticked for App owner and for its defaultRoles (the ruling recorded for the owner: nobody holds a brand-new name
-- yet, so this establishes, it doesn't raise). An existing capability's ticks are never changed here.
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
  perform pg_advisory_xact_lock(hashtext('foundation.change_log'));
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

create or replace function foundation.declare(app text, declaration jsonb)
returns integer language sql security definer set search_path = '' as $$
  select foundation.apply_declare($1, $2)
$$;

-- ── Who may call what ───────────────────────────────────────────────────────────────────────────────────
-- Nobody but their owner: the log's writer and reader, the inner change path, and every helper.
revoke execute on function foundation.change_log_hash(foundation.change_log), foundation.change_log_chain(), foundation.change_log_append_only(),
  foundation.log_change(text, text, uuid, jsonb), foundation.verify_change_log(), foundation.require_capability(text, text),
  foundation.require_details(text, jsonb, text[]), foundation.caller_rank(text), foundation.require_current_guest(uuid),
  foundation.put_square(text, uuid, text, uuid), foundation.apply_whitelist(text, jsonb), foundation.apply_set_role(text, jsonb),
  foundation.apply_remove_from_guest_list(text, jsonb), foundation.apply_leave(text, jsonb), foundation.apply_new_role(text, jsonb),
  foundation.apply_role_capability(text, jsonb), foundation.apply_add_app(text, jsonb), foundation.apply_transfer_app_owner(text, jsonb),
  foundation.refuse_change(text), foundation.isolation_level(), foundation.require_read_committed(), foundation.request_change(text, text, jsonb), foundation.apply_declare(text, jsonb),
  foundation.declare(text, jsonb) from public, anon, authenticated, service_role;
-- The bridge (src/db/bridges.ts, BRIDGES_0008): each app's own migrations declare through it; it refuses other apps.
grant execute on function foundation.declare(text, jsonb) to palimpath_owner, vehiclecomparo_owner;

-- ── The apps row: the foundation's public objects gain the doorway (as db/roles/ownership.ts does) ─────
update foundation.apps set public_objects = public_objects || array['request_change']
 where id = 'foundation' and not ('request_change' = any (public_objects));

-- ── 6. The guest list changes only through the change path (Task 11b) ───────────────────────────────────
-- Live, the guest list is VehicleComparo's old table, adopted by the foundation (0001). It came with every right for
-- signed-in people (Supabase's defaults) and VehicleComparo's three write rules (its 0002_access.sql: members_insert,
-- members_update, members_delete, each "public.can_administer()"); 0001 also granted add, change and remove on the
-- public.members view. After 0007, can_administer() is true for a foundation Admin, who could then add a guest, change a
-- guest's name or email (moving their squares to whoever signs in with the new address), or delete a guest outright:
-- no request_change, no log line. 0004 left these writes with the apps' rules "until step 2b"; this is that step.
-- From here the only ways to write foundation.members are the foundation's own: request_change (whitelist, leave,
-- remove_from_guest_list, and the role copy its squares keep), and the owner's maintenance path (master and
-- foundation_owner: the dashboard's table editor and the Mac scripts). Signed-in people still read, by the read rule.
-- The server (service_role) keeps its rights through the view (0002): it holds the secret key, never a visitor's
-- session, and the identity check pins those rights. A fresh database never had the three rules: hence "if exists".
drop policy if exists members_insert on foundation.members;
drop policy if exists members_update on foundation.members;
drop policy if exists members_delete on foundation.members;
-- VehicleComparo's guard trigger (its 0006_hardening.sql:57, rules in 0008_owner_role.sql, null-safe in 0016) rode the table
-- over to foundation.members. Its rules a-c fire for whoever is signed in, and inside request_change that is the caller, so
-- live it refuses: any guest leaving ("you can't remove or demote yourself"), the platform owner handing the foundation
-- over, and an Admin stepping themselves down in the foundation. request_change's own rules now cover what it policed (the
-- App owner hands over first, the last App owner never goes, ranks bound who gives what), and direct writes are revoked just
-- above: an app may not police the foundation's table. The trigger belongs to the table, so the table's owner drops it; its
-- function stays VehicleComparo's, untouched. A fresh database never had it: hence "if exists".
drop trigger if exists members_guard on foundation.members;
revoke insert, update, delete, truncate, references, trigger on foundation.members from public, anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.members from public, anon, authenticated;
-- A revoke takes back only what this owner granted. If anyone else ever granted one of these rights, stop here, with
-- nothing applied, rather than leave the door open: the right must be taken back by whoever gave it.
do $check$
declare
  held text;
begin
  select string_agg(r || ' ' || p || ' on ' || t, ', ' order by t, r, p) into held
    from unnest(array['public', 'anon', 'authenticated']) r,
         unnest(array['foundation.members', 'public.members']) t,
         unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
   where has_table_privilege(r, t, p) or (p in ('INSERT', 'UPDATE', 'REFERENCES') and has_any_column_privilege(r, t, p));
  if held is not null then
    raise exception 'foundation 0008: the guest list must change only through request_change, but these rights are still held (given by someone other than the table owner): %. Take them back as whoever gave them, then run this again.', held;
  end if;
end $check$;
